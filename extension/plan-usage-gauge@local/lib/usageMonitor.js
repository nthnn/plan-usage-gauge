// Watches the Claude Code login and polls the usage endpoint. Owns every timer, file monitor,
// HTTP session and cancellable it creates; destroy() releases all of them.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {planLabel} from './format.js';
import {CREDENTIALS_BASENAME, readAccountEmail, readCredentials, resolveConfigDir} from './credentials.js';
import {isCancelled} from './errors.js';
import {parseApiErrorMessage, parseUsage} from './parse.js';
import {UsageClient} from './usageClient.js';

// The usage endpoint rate-limits aggressively, so keep requests rare and back off on HTTP 429.
const AUTOMATIC_GAP_MS = 3 * 60_000;
const MANUAL_GAP_MS = 60_000;
const RATE_LIMIT_BACKOFF_MINUTES = [5, 10, 20, 30];
const SERVER_RETRY_SECONDS = 300;
const NETWORK_RETRY_SECONDS = 120;
const LOGIN_RECHECK_SECONDS = 60;
const HALF_WRITTEN_RETRY_SECONDS = 3;
const FILE_EVENT_DEBOUNCE_MS = 500;
const CREDENTIAL_PROBLEMS = ['expired', 'scope'];
const RECOVERABLE_PROBLEMS = [...CREDENTIAL_PROBLEMS, 'unauthorized'];

const INITIAL_STATE = Object.freeze({
    phase: 'checking', // 'checking' | 'logged-out' | 'logged-in'
    plan: null,
    email: null,
    windows: null, // last good usage; null until the first successful fetch
    fetchedAt: null,
    problem: null, // {kind, status?, retryAt?} while the last attempt failed or could not be made
    loading: false,
});

function credentialProblem(credentials, now) {
    if (credentials.expiresAt !== null && credentials.expiresAt <= now)
        return {kind: 'expired'};

    // Tokens from `claude setup-token` lack the scope the usage endpoint requires.
    if (credentials.scopes !== null && !credentials.scopes.includes('user:profile'))
        return {kind: 'scope'};

    return null;
}

export class UsageMonitor {
    constructor(settings, onUpdate) {
        this._settings = settings;
        this._onUpdate = onUpdate;
        this._client = new UsageClient();
        this._cancellable = new Gio.Cancellable();

        this._state = INITIAL_STATE;
        this._configDir = '';
        this._identity = null;
        this._lastAttemptAt = 0;
        this._backoffUntil = 0;
        this._rateLimitStep = 0;
        this._fetching = false;

        this._pollId = 0;
        this._debounceId = 0;
        this._fileMonitor = null;
        this._fileMonitorId = 0;
        this._settingsIds = [];
    }

    start() {
        this._settingsIds = [
            this._settings.connect('changed::config-dir', () => this._watchConfigDir()),
            this._settings.connect('changed::refresh-minutes', () => this._schedule(this._intervalSeconds())),
        ];
        this._watchConfigDir();
    }

    /** Asks for fresh data. Throttled, so it is safe to call whenever the menu opens. */
    refresh({manual}) {
        this._check({manual}).catch(error => console.error(`plan-usage-gauge: ${error.stack}`));
    }

    destroy() {
        this._cancellable.cancel();

        if (this._pollId !== 0)
            GLib.Source.remove(this._pollId);
        this._pollId = 0;

        if (this._debounceId !== 0)
            GLib.Source.remove(this._debounceId);
        this._debounceId = 0;

        this._stopFileMonitor();

        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settingsIds = [];

        this._client.destroy();
        this._client = null;
        this._settings = null;
    }

    _intervalSeconds() {
        return Math.max(3, this._settings.get_uint('refresh-minutes')) * 60;
    }

    _publish(patch) {
        this._state = {...this._state, ...patch};
        this._onUpdate(this._state);
    }

    _watchConfigDir() {
        this._stopFileMonitor();

        this._configDir = resolveConfigDir(this._settings.get_string('config-dir'));
        this._fileMonitor = Gio.File.new_for_path(this._configDir)
            .monitor_directory(Gio.FileMonitorFlags.NONE, this._cancellable);
        this._fileMonitorId = this._fileMonitor.connect('changed', (_monitor, file) => {
            if (file.get_basename() === CREDENTIALS_BASENAME)
                this._scheduleCredentialsCheck();
        });

        this._identity = null;
        this._backoffUntil = 0;
        this._rateLimitStep = 0;
        this._publish({...INITIAL_STATE});
        this.refresh({manual: false});
    }

    _stopFileMonitor() {
        if (this._fileMonitor === null)
            return;

        this._fileMonitor.disconnect(this._fileMonitorId);
        this._fileMonitor.cancel();
        this._fileMonitor = null;
    }

    _scheduleCredentialsCheck() {
        if (this._debounceId !== 0)
            GLib.Source.remove(this._debounceId);
        this._debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FILE_EVENT_DEBOUNCE_MS, () => {
            this._debounceId = 0;
            this._check({credentialsChanged: true}).catch(error => console.error(`plan-usage-gauge: ${error.stack}`));
            return GLib.SOURCE_REMOVE;
        });
    }

    _schedule(seconds) {
        if (this._pollId !== 0)
            GLib.Source.remove(this._pollId);
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._pollId = 0;
            this._check().catch(error => console.error(`plan-usage-gauge: ${error.stack}`));
            return GLib.SOURCE_REMOVE;
        });
    }

    _scheduleIfIdle(seconds) {
        if (this._pollId === 0)
            this._schedule(seconds);
    }

    async _check({manual = false, credentialsChanged = false} = {}) {
        let credentials;
        try {
            credentials = await readCredentials(this._configDir, this._cancellable);
        } catch (error) {
            if (!isCancelled(error))
                this._onUnreadableCredentials(error);
            return;
        }
        if (this._cancellable.is_cancelled())
            return;

        if (credentials === null) {
            this._setLoggedOut();
            return;
        }

        if (!await this._updateIdentity(credentials, credentialsChanged))
            return;

        const now = Date.now();
        const problem = credentialProblem(credentials, now);
        if (problem !== null) {
            this._publish({problem, loading: false});
            this._schedule(LOGIN_RECHECK_SECONDS);
            return;
        }
        if (CREDENTIAL_PROBLEMS.includes(this._state.problem?.kind))
            this._publish({problem: null});

        const waitMs = Math.max(
            this._lastAttemptAt + (manual ? MANUAL_GAP_MS : AUTOMATIC_GAP_MS) - now,
            manual ? 0 : this._backoffUntil - now);
        if (waitMs > 0) {
            this._scheduleIfIdle(Math.ceil(waitMs / 1000));
            return;
        }

        await this._fetch(credentials.accessToken);
    }

    /** @returns {Promise<boolean>} false when the monitor was destroyed while waiting */
    async _updateIdentity(credentials, credentialsChanged) {
        const plan = planLabel(credentials.subscriptionType, credentials.rateLimitTier);
        let email = this._state.email;

        if (this._state.phase !== 'logged-in' || credentialsChanged) {
            try {
                // A half-written account file reads as "no e-mail"; keep the one we already know.
                email = await readAccountEmail(this._configDir, this._cancellable) ?? email;
            } catch {
                return false;
            }
            if (this._cancellable.is_cancelled())
                return false;
        }

        if (credentialsChanged && this._state.problem !== null && RECOVERABLE_PROBLEMS.includes(this._state.problem.kind)) {
            this._lastAttemptAt = 0;
            this._backoffUntil = 0;
        }

        const identity = `${email}|${plan}`;
        if (identity === this._identity) {
            this._publish({phase: 'logged-in', plan, email});
            return true;
        }

        this._identity = identity;
        this._lastAttemptAt = 0;
        this._backoffUntil = 0;
        this._rateLimitStep = 0;
        this._publish({...INITIAL_STATE, phase: 'logged-in', plan, email});
        return true;
    }

    _setLoggedOut() {
        this._identity = null;
        this._backoffUntil = 0;
        this._rateLimitStep = 0;
        this._publish({...INITIAL_STATE, phase: 'logged-out'});
        this._schedule(LOGIN_RECHECK_SECONDS);
    }

    _onUnreadableCredentials(error) {
        // A SyntaxError means Claude Code is rewriting the file right now.
        if (this._state.phase === 'checking')
            this._publish({phase: 'logged-out'});
        this._schedule(error instanceof SyntaxError ? HALF_WRITTEN_RETRY_SECONDS : LOGIN_RECHECK_SECONDS);
    }

    async _fetch(accessToken) {
        if (this._fetching)
            return;

        this._fetching = true;
        this._lastAttemptAt = Date.now();
        const identity = this._identity;
        this._publish({loading: true});

        let response = null;
        let failed = false;
        try {
            response = await this._client.fetchUsage(accessToken, this._cancellable);
        } catch {
            failed = true;
        }
        this._fetching = false;

        if (this._cancellable.is_cancelled())
            return;

        if (identity !== this._identity) {
            // The account changed while this request was in flight, and its own fetch was skipped meanwhile.
            await this._check();
            return;
        }

        if (failed)
            this._fail({kind: 'network'}, NETWORK_RETRY_SECONDS);
        else
            this._handleResponse(response);
    }

    _handleResponse({status, body, retryAfterSeconds}) {
        const now = Date.now();

        if (status === 200)
            this._handleSuccess(body, now);
        else if (status === 429)
            this._handleRateLimit(retryAfterSeconds, now);
        else if (status === 403 && /scope/i.test(parseApiErrorMessage(body) ?? ''))
            this._fail({kind: 'scope', status}, this._intervalSeconds());
        else if (status === 401 || status === 403)
            this._fail({kind: 'unauthorized', status}, this._intervalSeconds());
        else if (status >= 500)
            this._fail({kind: 'server', status}, SERVER_RETRY_SECONDS);
        else
            this._fail({kind: 'unexpected', status}, this._intervalSeconds());
    }

    _handleSuccess(body, now) {
        let windows;
        try {
            windows = parseUsage(JSON.parse(body));
        } catch {
            this._fail({kind: 'unexpected', status: 200}, this._intervalSeconds());
            return;
        }

        this._rateLimitStep = 0;
        this._backoffUntil = 0;
        this._publish({windows, fetchedAt: now, problem: null, loading: false});
        this._schedule(this._intervalSeconds());
    }

    _handleRateLimit(retryAfterSeconds, now) {
        this._rateLimitStep = Math.min(this._rateLimitStep + 1, RATE_LIMIT_BACKOFF_MINUTES.length);
        const backoffSeconds = RATE_LIMIT_BACKOFF_MINUTES[this._rateLimitStep - 1] * 60;
        const delaySeconds = Math.max(backoffSeconds, retryAfterSeconds ?? 0);

        this._backoffUntil = now + delaySeconds * 1000;
        this._fail({kind: 'rate-limited', status: 429}, delaySeconds);
    }

    _fail(problem, retrySeconds) {
        this._publish({problem: {...problem, retryAt: Date.now() + retrySeconds * 1000}, loading: false});
        this._schedule(retrySeconds);
    }
}
