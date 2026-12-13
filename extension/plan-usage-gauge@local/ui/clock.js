import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/** Formats times the way the desktop clock does (12 or 24 hour). */
export class ClockFormatter {
    constructor() {
        this._settings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
    }

    /** "18:30", or "Mon 09:00" when the time is not today. */
    format(milliseconds, nowMilliseconds) {
        const time = GLib.DateTime.new_from_unix_local(Math.floor(milliseconds / 1000));
        const now = GLib.DateTime.new_from_unix_local(Math.floor(nowMilliseconds / 1000));
        const clock = time.format(this._settings.get_string('clock-format') === '24h' ? '%H:%M' : '%-I:%M %p');

        return time.format('%Y%j') === now.format('%Y%j') ? clock : `${time.format('%a')} ${clock}`;
    }

    destroy() {
        this._settings = null;
    }
}
