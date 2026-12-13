import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UsageMonitor} from './lib/usageMonitor.js';
import {GaugeIndicator} from './ui/indicator.js';

export default class PlanUsageGaugeExtension extends Extension {
    enable() {
        this._settings = this.getSettings();

        this._indicator = new GaugeIndicator({
            extensionPath: this.path,
            settings: this._settings,
            onMenuOpened: () => this._monitor.refresh({manual: false}),
            onRefresh: () => this._monitor.refresh({manual: true}),
            onOpenSettings: () => this.openPreferences(),
        });
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        this._monitor = new UsageMonitor(this._settings, state => this._indicator.update(state));
        this._monitor.start();
    }

    disable() {
        this._monitor.destroy();
        this._monitor = null;

        this._indicator.destroy();
        this._indicator = null;

        this._settings = null;
    }
}
