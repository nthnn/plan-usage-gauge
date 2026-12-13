import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class PlanUsageGaugePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        window._settings = this.getSettings();

        const showPercentage = new Adw.SwitchRow({
            title: 'Show the highest usage next to the icon',
            subtitle: 'The icon turns amber at 75% and red at 90% either way.',
        });
        const display = new Adw.PreferencesGroup({title: 'Top bar'});
        display.add(showPercentage);

        const interval = new Adw.SpinRow({
            title: 'Refresh interval',
            subtitle: 'In minutes. Anthropic rate-limits this endpoint, so the minimum is 3.',
            adjustment: new Gtk.Adjustment({lower: 3, upper: 60, step_increment: 1, page_increment: 5}),
        });
        const configDir = new Adw.EntryRow({title: 'Claude Code config directory (empty = default)'});
        const data = new Adw.PreferencesGroup({title: 'Data'});
        data.add(interval);
        data.add(configDir);

        const page = new Adw.PreferencesPage();
        page.add(display);
        page.add(data);
        window.add(page);

        window._settings.bind('show-panel-percentage', showPercentage, 'active', Gio.SettingsBindFlags.DEFAULT);
        window._settings.bind('refresh-minutes', interval, 'value', Gio.SettingsBindFlags.DEFAULT);
        window._settings.bind('config-dir', configDir, 'text', Gio.SettingsBindFlags.DEFAULT);
    }
}
