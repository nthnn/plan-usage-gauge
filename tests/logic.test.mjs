import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
    parseAccountEmail,
    parseApiErrorMessage,
    parseCredentials,
    parseTimestamp,
    parseUsage,
} from '../extension/plan-usage-gauge@local/lib/parse.js';
import {
    formatDuration,
    highestPercent,
    planLabel,
    severityOf,
} from '../extension/plan-usage-gauge@local/lib/format.js';

const summarize = windows => windows.map(w => [w.id, w.label, w.percent]);

test('parses the classic five_hour / seven_day shape', () => {
    const windows = parseUsage({
        five_hour: {utilization: 37.0, resets_at: '2026-12-17T18:30:00.943648+00:00'},
        seven_day: {utilization: 26, resets_at: '2026-12-21T09:00:00Z'},
        seven_day_opus: null,
        seven_day_sonnet: null,
        seven_day_oauth_apps: {utilization: 5, resets_at: null},
    });

    assert.deepEqual(summarize(windows), [
        ['session', '5-hour limit', 37],
        ['weekly', 'Weekly limit (all models)', 26],
    ]);
    assert.equal(windows[0].resetsAt, Date.parse('2026-12-17T18:30:00.943Z'));
    assert.equal(windows[1].resetsAt, Date.parse('2026-12-21T09:00:00Z'));
});

test('reads Fable from limits[] (weekly_scoped with scope.model.display_name)', () => {
    const windows = parseUsage({
        five_hour: {utilization: 2, resets_at: null},
        seven_day: {utilization: 88, resets_at: '2026-12-21T09:00:00Z'},
        seven_day_opus: null,
        seven_day_sonnet: null,
        limits: [
            {kind: 'session', percent: 2, resets_at: null, scope: null},
            {kind: 'weekly', percent: 88, resets_at: '2026-12-21T09:00:00Z', scope: null},
            {
                kind: 'weekly_scoped', group: 'weekly', percent: 55, severity: 'ok', is_active: true,
                resets_at: '2026-12-21T09:00:01+00:00',
                scope: {model: {id: null, display_name: 'Fable'}, surface: null},
            },
        ],
    });

    assert.deepEqual(summarize(windows), [
        ['session', '5-hour limit', 2],
        ['weekly', 'Weekly limit (all models)', 88],
        ['model:fable', 'Fable weekly limit', 55],
    ]);
    assert.equal(windows[2].resetsAt, Date.parse('2026-12-21T09:00:01Z'));
});

test('shows no Fable row when the API reports none', () => {
    const windows = parseUsage({
        five_hour: {utilization: 10, resets_at: null},
        seven_day: {utilization: 20, resets_at: null},
        limits: [{kind: 'weekly_scoped', percent: 20, resets_at: null, scope: null}],
    });

    assert.deepEqual(windows.map(w => w.id), ['session', 'weekly']);
});

test('falls back to limits[] when the legacy top-level windows are missing', () => {
    const windows = parseUsage({
        five_hour: null,
        limits: [
            {kind: 'session', percent: 12, resets_at: '2026-12-17T18:00:00Z', scope: null},
            {kind: 'weekly_all', percent: 40, resets_at: '2026-12-21T09:00:00Z', scope: null},
        ],
    });

    assert.deepEqual(summarize(windows), [
        ['session', '5-hour limit', 12],
        ['weekly', 'Weekly limit (all models)', 40],
    ]);
});

test('lists Fable first among model windows and does not duplicate legacy keys', () => {
    const windows = parseUsage({
        five_hour: {utilization: 1, resets_at: null},
        seven_day: {utilization: 2, resets_at: null},
        seven_day_sonnet: {utilization: 7, resets_at: null},
        seven_day_opus: {utilization: 9, resets_at: null},
        limits: [
            {kind: 'weekly_scoped', percent: 30, resets_at: null, scope: {model: {display_name: 'Opus'}}},
            {kind: 'weekly_scoped', percent: 60, resets_at: null, scope: {model: {display_name: 'Fable'}}},
        ],
    });

    assert.deepEqual(windows.slice(2).map(w => [w.id, w.percent]), [
        ['model:fable', 60],
        ['model:opus', 30],
        ['model:sonnet', 7],
    ]);
});

test('clamps percentages and ignores non-numeric values', () => {
    const windows = parseUsage({
        five_hour: {utilization: 140, resets_at: null},
        seven_day: {utilization: -3, resets_at: null},
        limits: [{kind: 'weekly_scoped', percent: 'lots', resets_at: null, scope: {model: {display_name: 'Fable'}}}],
    });

    assert.deepEqual(summarize(windows), [
        ['session', '5-hour limit', 100],
        ['weekly', 'Weekly limit (all models)', 0],
    ]);
});

test('tolerates unexpected bodies', () => {
    assert.deepEqual(parseUsage(null), []);
    assert.deepEqual(parseUsage('nope'), []);
    assert.deepEqual(parseUsage({}), []);
    assert.deepEqual(parseUsage({limits: [null, 3, 'x'], five_hour: 5}), []);
});

test('parseTimestamp accepts microseconds, offsets and rejects junk', () => {
    assert.equal(parseTimestamp('2025-11-04T04:59:59.943648+00:00'), Date.parse('2025-11-04T04:59:59.943Z'));
    assert.equal(parseTimestamp('2026-09-19T02:59:59Z'), Date.parse('2026-09-19T02:59:59Z'));
    assert.equal(parseTimestamp(null), null);
    assert.equal(parseTimestamp(42), null);
    assert.equal(parseTimestamp('tomorrow-ish'), null);
});

test('parseCredentials', () => {
    const credentials = parseCredentials({
        claudeAiOauth: {
            accessToken: 'test-access-token', refreshToken: 'r', expiresAt: 1790000000000,
            scopes: ['user:inference', 'user:profile'], subscriptionType: 'max', rateLimitTier: 'default_claude_max_5x',
        },
    });
    assert.equal(credentials.accessToken, 'test-access-token');
    assert.equal(credentials.expiresAt, 1790000000000);
    assert.deepEqual(credentials.scopes, ['user:inference', 'user:profile']);
    assert.equal(credentials.subscriptionType, 'max');
    assert.equal(credentials.rateLimitTier, 'default_claude_max_5x');
    assert.equal('refreshToken' in credentials, false, 'the refresh token must never be kept');

    assert.equal(parseCredentials({}), null);
    assert.equal(parseCredentials(null), null);
    assert.equal(parseCredentials({claudeAiOauth: {accessToken: ''}}), null);
    assert.equal(parseCredentials({claudeAiOauth: {}}), null);
    assert.equal(parseCredentials({apiKey: 'test-api-key'}), null);

    const minimal = parseCredentials({claudeAiOauth: {accessToken: 't'}});
    assert.deepEqual([minimal.expiresAt, minimal.scopes, minimal.subscriptionType, minimal.rateLimitTier], [null, null, null, null]);
});

test('parseAccountEmail and parseApiErrorMessage', () => {
    assert.equal(parseAccountEmail({oauthAccount: {emailAddress: 'me@example.com'}}), 'me@example.com');
    assert.equal(parseAccountEmail({oauthAccount: {}}), null);
    assert.equal(parseAccountEmail({}), null);

    assert.equal(parseApiErrorMessage('{"error":{"type":"permission_error","message":"missing scope user:profile"}}'),
        'missing scope user:profile');
    assert.equal(parseApiErrorMessage('<html>bad gateway</html>'), null);
    assert.equal(parseApiErrorMessage('{}'), null);
});

test('severityOf thresholds', () => {
    assert.equal(severityOf(0), 'normal');
    assert.equal(severityOf(74.9), 'normal');
    assert.equal(severityOf(75), 'warning');
    assert.equal(severityOf(89.9), 'warning');
    assert.equal(severityOf(90), 'critical');
    assert.equal(severityOf(100), 'critical');
});

test('formatDuration', () => {
    const minute = 60000;
    assert.equal(formatDuration(-5), 'now');
    assert.equal(formatDuration(0), 'now');
    assert.equal(formatDuration(30000), '1 min');
    assert.equal(formatDuration(59 * minute), '59 min');
    assert.equal(formatDuration(60 * minute), '1 h');
    assert.equal(formatDuration(134 * minute), '2 h 14 min');
    assert.equal(formatDuration(23 * 60 * minute + 59 * minute), '23 h 59 min');
    assert.equal(formatDuration(24 * 60 * minute), '1 d');
    assert.equal(formatDuration((3 * 24 + 4) * 60 * minute), '3 d 4 h');
});

test('planLabel and highestPercent', () => {
    assert.equal(planLabel('max', 'default_claude_max_5x'), 'Max 5×');
    assert.equal(planLabel('max', 'default_claude_max_20x'), 'Max 20×');
    assert.equal(planLabel('pro', null), 'Pro');
    assert.equal(planLabel('team', 'default_raven'), 'Team');
    assert.equal(planLabel(null, 'default_claude_max_5x'), null);
    assert.equal(planLabel('', null), null);

    assert.equal(highestPercent([]), 0);
    assert.equal(highestPercent([{percent: 12}, {percent: 61}, {percent: 40}]), 61);
});
