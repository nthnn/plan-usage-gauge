import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

// The endpoint behind Claude Code's /usage command. It is undocumented and may change.
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const IO_TIMEOUT_SECONDS = 20;

export class UsageClient {
    constructor() {
        this._session = new Soup.Session({
            user_agent: 'plan-usage-gauge-gnome-extension/1.0',
            timeout: IO_TIMEOUT_SECONDS,
        });
    }

    /**
     * The access token is only used for this one request and never stored.
     *
     * @param {string} accessToken
     * @param {Gio.Cancellable} cancellable
     * @returns {Promise<{status: number, body: string, retryAfterSeconds: number|null}>}
     */
    async fetchUsage(accessToken, cancellable) {
        const message = Soup.Message.new('GET', USAGE_URL);
        const headers = message.get_request_headers();
        headers.append('Authorization', `Bearer ${accessToken}`);
        headers.append('anthropic-beta', 'oauth-2025-04-20');
        headers.append('Accept', 'application/json');

        const bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable);

        const retryAfter = Number.parseInt(message.get_response_headers().get_one('Retry-After') ?? '', 10);
        return {
            // Not get_status(): it throws for codes missing from Soup.Status, and 429 is one of them.
            status: message.status_code,
            body: new TextDecoder().decode(bytes.get_data()),
            retryAfterSeconds: Number.isNaN(retryAfter) ? null : retryAfter,
        };
    }

    destroy() {
        this._session.abort();
        this._session = null;
    }
}
