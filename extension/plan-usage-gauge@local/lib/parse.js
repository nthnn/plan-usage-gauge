// Parsing of the credentials file, the account file and the usage endpoint response.
// Pure functions without GNOME imports, so they can be unit-tested with Node.

const LEGACY_MODEL_KEYS = ['fable', 'opus', 'sonnet', 'haiku'];

export function parseTimestamp(value) {
    if (typeof value !== 'string')
        return null;

    // Some responses carry microseconds, which not every JS engine accepts.
    const milliseconds = Date.parse(value.replace(/(\.\d{3})\d+/, '$1'));
    return Number.isNaN(milliseconds) ? null : milliseconds;
}

function readWindow(raw) {
    if (raw === null || typeof raw !== 'object')
        return null;

    // The top-level windows report `utilization`, entries of `limits[]` report `percent`.
    const percent = [raw.utilization, raw.percent].find(value => typeof value === 'number' && Number.isFinite(value));
    if (percent === undefined)
        return null;

    return {percent: Math.min(100, Math.max(0, percent)), resetsAt: parseTimestamp(raw.resets_at)};
}

function scopedModelName(entry) {
    const name = entry.scope?.model?.display_name;
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : null;
}

function capitalize(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function modelWindows(body, limits) {
    const byKey = new Map();

    // Per-model weekly limits (Fable) are only reported in `limits[]`.
    for (const entry of limits) {
        const name = scopedModelName(entry);
        const window = name === null ? null : readWindow(entry);
        if (window !== null && !byKey.has(name.toLowerCase()))
            byKey.set(name.toLowerCase(), {name, ...window});
    }

    // Older accounts report them as seven_day_<model>.
    for (const key of LEGACY_MODEL_KEYS) {
        const window = readWindow(body[`seven_day_${key}`]);
        if (window !== null && !byKey.has(key))
            byKey.set(key, {name: capitalize(key), ...window});
    }

    const isFable = key => key === 'fable';
    return [...byKey.entries()]
        .sort(([a], [b]) => Number(isFable(b)) - Number(isFable(a)) || a.localeCompare(b))
        .map(([key, {name, percent, resetsAt}]) => ({
            id: `model:${key}`,
            label: `${name} weekly limit`,
            percent,
            resetsAt,
        }));
}

/**
 * @param {object} body Parsed JSON of GET /api/oauth/usage.
 * @returns {{id: string, label: string, percent: number, resetsAt: number|null}[]}
 *     Session window first, then the weekly window, then per-model weekly windows (Fable first).
 */
export function parseUsage(body) {
    if (body === null || typeof body !== 'object')
        return [];

    const limits = Array.isArray(body.limits)
        ? body.limits.filter(entry => entry !== null && typeof entry === 'object')
        : [];
    const unscoped = limits.filter(entry => scopedModelName(entry) === null);
    const windows = [];

    const session = readWindow(body.five_hour) ?? readWindow(unscoped.find(entry => entry.kind === 'session'));
    if (session !== null)
        windows.push({id: 'session', label: '5-hour limit', ...session});

    const weekly = readWindow(body.seven_day) ??
        readWindow(unscoped.find(entry => entry.kind === 'weekly' || entry.kind === 'weekly_all'));
    if (weekly !== null)
        windows.push({id: 'weekly', label: 'Weekly limit (all models)', ...weekly});

    return [...windows, ...modelWindows(body, limits)];
}

/** Extracts the human-readable message of an API error body, if there is one. */
export function parseApiErrorMessage(text) {
    try {
        const message = JSON.parse(text)?.error?.message;
        return typeof message === 'string' ? message : null;
    } catch {
        return null;
    }
}

/** Reads the `claudeAiOauth` entry of ~/.claude/.credentials.json. Returns null when nobody is logged in. */
export function parseCredentials(json) {
    const oauth = json?.claudeAiOauth;
    if (typeof oauth?.accessToken !== 'string' || oauth.accessToken === '')
        return null;

    return {
        accessToken: oauth.accessToken,
        expiresAt: typeof oauth.expiresAt === 'number' ? oauth.expiresAt : null,
        scopes: Array.isArray(oauth.scopes) ? oauth.scopes : null,
        subscriptionType: typeof oauth.subscriptionType === 'string' ? oauth.subscriptionType : null,
        rateLimitTier: typeof oauth.rateLimitTier === 'string' ? oauth.rateLimitTier : null,
    };
}

export function parseAccountEmail(json) {
    const email = json?.oauthAccount?.emailAddress;
    return typeof email === 'string' && email !== '' ? email : null;
}
