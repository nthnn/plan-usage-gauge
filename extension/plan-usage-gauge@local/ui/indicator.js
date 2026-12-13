import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {highestPercent, severityOf} from '../lib/format.js';
import {ClockFormatter} from './clock.js';
import {UsageRow} from './usageRow.js';
import {createColumn, createWrappedLabel, setSeverityClass} from './widgets.js';

const USAGE_PAGE_URL = 'https://claude.ai/settings/usage';
const CLOCK_TICK_SECONDS = 30;
const LOGGED_OUT_OPACITY = 100;
const GREYSCALE_EFFECT = 'pug-greyscale';
const CUSTOM_ICON_DIR = 'plan-usage-gauge';
const CUSTOM_ICON_FILES = ['icon-symbolic.svg', 'icon.svg', 'icon.png'];

/** A user-supplied icon in ~/.config/plan-usage-gauge/ wins over the bundled generic one. */
function loadPanelIcon(extensionPath) {
    const customDir = GLib.build_filenamev([GLib.get_user_config_dir(), CUSTOM_ICON_DIR]);
    const candidates = [
        ...CUSTOM_ICON_FILES.map(name => GLib.build_filenamev([customDir, name])),
        GLib.build_filenamev([extensionPath, 'icons', 'terminal-gauge-symbolic.svg']),
    ];
    const path = candidates.find(candidate => GLib.file_test(candidate, GLib.FileTest.EXISTS));
    return new Gio.FileIcon({file: Gio.File.new_for_path(path)});
}

function describeProblem(problem, clock) {
    switch (problem.kind) {
    case 'expired':
        return 'The Claude Code login has expired. It renews itself the next time Claude Code runs.';
    case 'scope':
        return "This login can't read plan usage (it lacks the user:profile permission). Run /login in Claude Code to sign in again.";
    case 'unauthorized':
        return 'Anthropic rejected the stored login. Run /login in Claude Code to sign in again.';
    case 'rate-limited':
        return `Anthropic is rate-limiting usage requests. Trying again around ${clock.format(problem.retryAt, Date.now())}.`;
    case 'network':
        return "Couldn't reach Anthropic. Trying again shortly.";
    case 'server':
        return `Anthropic's usage service returned an error (HTTP ${problem.status}). Trying again shortly.`;
    default:
        return `Unexpected answer from the usage service (HTTP ${problem.status}).`;
    }
}

export const GaugeIndicator = GObject.registerClass(
class GaugeIndicator extends PanelMenu.Button {
    _init({extensionPath, settings, onMenuOpened, onRefresh, onOpenSettings}) {
        super._init(0.5, 'Plan Usage Gauge', false);

        this._settings = settings;
        this._onMenuOpened = onMenuOpened;
        this._clock = new ClockFormatter();
        this._greyscale = new Clutter.DesaturateEffect({factor: 1.0});
        this._state = null;
        this._rows = [];
        this._clockTickId = 0;

        this._buildPanelButton(extensionPath);
        this._buildMenu({onRefresh, onOpenSettings});

        this._settingsChangedId = settings.connect('changed::show-panel-percentage', () => this._syncPanelStatus());
        this._openStateChangedId = this.menu.connect('open-state-changed',
            (_menu, isOpen) => this._onOpenStateChanged(isOpen));
    }

    update(state) {
        this._state = state;
        this._render();
    }

    destroy() {
        this._stopClockTick();
        this._settings.disconnect(this._settingsChangedId);
        this.menu.disconnect(this._openStateChangedId);
        this._clock.destroy();
        this._rows = [];
        this._settings = null;

        super.destroy();
    }

    _buildPanelButton(extensionPath) {
        this._icon = new St.Icon({gicon: loadPanelIcon(extensionPath), style_class: 'system-status-icon pug-icon'});
        this._panelLabel = new St.Label({
            style_class: 'pug-panel-label',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });

        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        box.add_child(this._icon);
        box.add_child(this._panelLabel);
        this.add_child(box);
    }

    _buildMenu({onRefresh, onOpenSettings}) {
        this.menu.box.add_style_class_name('pug-menu');

        this._planBadge = new St.Label({style_class: 'pug-badge', y_align: Clutter.ActorAlign.CENTER, visible: false});
        this._refreshButton = new St.Button({
            style_class: 'icon-button pug-refresh',
            can_focus: true,
            accessible_name: 'Refresh usage',
            child: new St.Icon({icon_name: 'view-refresh-symbolic', icon_size: 16}),
        });
        this._refreshButton.connect('clicked', () => onRefresh());

        const titleRow = new St.BoxLayout({style_class: 'pug-title-row'});
        titleRow.add_child(new St.Label({
            text: 'Plan usage',
            style_class: 'pug-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        titleRow.add_child(this._planBadge);
        titleRow.add_child(this._refreshButton);

        this._email = new St.Label({style_class: 'pug-dim', visible: false});

        const header = createColumn({style_class: 'pug-card'});
        header.add_child(titleRow);
        header.add_child(this._email);
        this._addCard(header);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._banner = createWrappedLabel({style_class: 'pug-banner', visible: false});
        this._rowsBox = createColumn();
        this._message = createWrappedLabel({style_class: 'pug-message', visible: false});

        const body = createColumn({style_class: 'pug-card'});
        body.add_child(this._banner);
        body.add_child(this._rowsBox);
        body.add_child(this._message);
        this._addCard(body);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._updated = new St.Label({style_class: 'pug-dim', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        const usagePageButton = new St.Button({style_class: 'button pug-link', label: 'Usage page', can_focus: true});
        usagePageButton.connect('clicked', () => {
            this.menu.close();
            Gio.AppInfo.launch_default_for_uri(USAGE_PAGE_URL, global.create_app_launch_context(0, -1));
        });
        const settingsButton = new St.Button({style_class: 'button pug-link', label: 'Settings', can_focus: true});
        settingsButton.connect('clicked', () => {
            this.menu.close();
            onOpenSettings();
        });

        const footer = new St.BoxLayout({style_class: 'pug-card pug-footer', x_expand: true});
        footer.add_child(this._updated);
        footer.add_child(usagePageButton);
        footer.add_child(settingsButton);
        this._addCard(footer);
    }

    _addCard(actor) {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        item.add_child(actor);
        this.menu.addMenuItem(item);
    }

    _onOpenStateChanged(isOpen) {
        this._stopClockTick();
        if (!isOpen)
            return;

        this._onMenuOpened();
        this._render();
        this._clockTickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, CLOCK_TICK_SECONDS, () => {
            this._render();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopClockTick() {
        if (this._clockTickId !== 0)
            GLib.Source.remove(this._clockTickId);
        this._clockTickId = 0;
    }

    _render() {
        const state = this._state;
        const now = Date.now();
        const loggedIn = state.phase === 'logged-in';

        this._renderIcon(loggedIn);
        this._planBadge.text = state.plan ?? '';
        this._planBadge.visible = loggedIn && state.plan !== null;
        this._email.text = state.email ?? '';
        this._email.visible = loggedIn && state.email !== null;
        this._refreshButton.visible = loggedIn;

        this._renderBody(state, now);
        this._updated.text = this._updatedText(state, now);
        this._syncPanelStatus();
    }

    /** Greyed out (dimmed and desaturated) while nobody is logged in. */
    _renderIcon(loggedIn) {
        if (loggedIn) {
            this._icon.opacity = 255;
            this._icon.remove_effect_by_name(GREYSCALE_EFFECT);
            return;
        }

        this._icon.opacity = LOGGED_OUT_OPACITY;
        if (this._icon.get_effect(GREYSCALE_EFFECT) === null)
            this._icon.add_effect_with_name(GREYSCALE_EFFECT, this._greyscale);
    }

    _renderBody(state, now) {
        const hasWindows = state.phase === 'logged-in' && state.windows !== null && state.windows.length > 0;
        const problemText = state.phase === 'logged-in' && state.problem !== null
            ? describeProblem(state.problem, this._clock)
            : null;

        this._rowsBox.visible = hasWindows;
        if (hasWindows)
            this._syncRows(state.windows, now);

        this._banner.visible = hasWindows && problemText !== null;
        this._banner.text = hasWindows && problemText !== null ? problemText : '';

        const message = hasWindows ? null : this._messageFor(state, problemText);
        this._message.visible = message !== null;
        this._message.text = message ?? '';
    }

    _messageFor(state, problemText) {
        if (state.phase === 'checking')
            return 'Checking the Claude Code login…';
        if (state.phase === 'logged-out')
            return 'Nobody is logged in to the Claude Code CLI. Run claude and sign in with /login; this icon lights up as soon as the login is detected.';
        if (problemText !== null)
            return problemText;

        return state.windows === null ? 'Loading usage…' : 'No plan limits are reported for this account.';
    }

    _syncRows(windows, now) {
        const sameRows = windows.length === this._rows.length && windows.every((window, index) => window.id === this._rows[index].id);
        if (!sameRows) {
            for (const row of this._rows)
                row.destroy();

            this._rows = windows.map(window => {
                const row = new UsageRow(window.id);
                this._rowsBox.add_child(row.actor);
                return row;
            });
        }

        this._rows.forEach((row, index) => row.update(windows[index], now, this._clock));
    }

    _updatedText(state, now) {
        if (state.phase !== 'logged-in')
            return '';
        if (state.loading)
            return 'Updating…';

        return state.fetchedAt === null ? '' : `Updated ${this._clock.format(state.fetchedAt, now)}`;
    }

    /** Tints the icon (and the optional percentage) as the highest limit gets close to 100%. */
    _syncPanelStatus() {
        if (this._state === null)
            return;

        const windows = this._state.phase === 'logged-in' ? this._state.windows : null;
        const hasWindows = windows !== null && windows.length > 0;
        const highest = hasWindows ? highestPercent(windows) : 0;
        const severity = severityOf(highest);

        setSeverityClass(this._icon, severity);
        setSeverityClass(this._panelLabel, severity);
        this._panelLabel.text = `${Math.round(highest)}%`;
        this._panelLabel.visible = hasWindows && this._settings.get_boolean('show-panel-percentage');
    }
});
