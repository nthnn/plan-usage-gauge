// Formatting helpers. Pure functions without GNOME imports, so they can be unit-tested with Node.

export const WARNING_PERCENT = 75;
export const CRITICAL_PERCENT = 90;

/** @returns {'normal'|'warning'|'critical'} */
export function severityOf(percent) {
    if (percent >= CRITICAL_PERCENT)
        return 'critical';
    return percent >= WARNING_PERCENT ? 'warning' : 'normal';
}

export function highestPercent(windows) {
    return windows.reduce((highest, window) => Math.max(highest, window.percent), 0);
}

/** "42 min", "2 h 14 min", "3 d 4 h". Rounds up, so a window never reads "0 min" while it is still open. */
export function formatDuration(milliseconds) {
    if (milliseconds <= 0)
        return 'now';

    const totalMinutes = Math.ceil(milliseconds / 60000);
    if (totalMinutes < 60)
        return `${totalMinutes} min`;

    const totalHours = Math.floor(totalMinutes / 60);
    if (totalHours < 24) {
        const minutes = totalMinutes % 60;
        return minutes === 0 ? `${totalHours} h` : `${totalHours} h ${minutes} min`;
    }

    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    return hours === 0 ? `${days} d` : `${days} d ${hours} h`;
}

/** "Max 5×", "Pro", ... from the credentials file. Returns null when the plan is unknown. */
export function planLabel(subscriptionType, rateLimitTier) {
    if (subscriptionType === null || subscriptionType === '')
        return null;

    const name = subscriptionType.charAt(0).toUpperCase() + subscriptionType.slice(1);
    const multiplier = /(\d+)x/.exec(rateLimitTier ?? '')?.[1];
    return multiplier === undefined ? name : `${name} ${multiplier}×`;
}
