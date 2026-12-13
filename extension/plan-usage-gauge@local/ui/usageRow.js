import St from 'gi://St';

import {BarLevel} from 'resource:///org/gnome/shell/ui/barLevel.js';

import {formatDuration, severityOf} from '../lib/format.js';
import {createColumn, setSeverityClass} from './widgets.js';

function captionFor({resetsAt}, now, clock) {
    if (resetsAt === null)
        return 'No active window';
    if (resetsAt <= now)
        return 'Window has reset';

    return `Resets in ${formatDuration(resetsAt - now)} · ${clock.format(resetsAt, now)}`;
}

/** One limit: title, percentage, bar and reset time. */
export class UsageRow {
    constructor(id) {
        this.id = id;

        this._title = new St.Label({style_class: 'pug-row-title', x_expand: true});
        this._percent = new St.Label({style_class: 'pug-row-percent'});
        this._bar = new BarLevel({style_class: 'pug-bar', x_expand: true});
        this._caption = new St.Label({style_class: 'pug-dim pug-row-caption'});

        const head = new St.BoxLayout();
        head.add_child(this._title);
        head.add_child(this._percent);

        this.actor = createColumn({style_class: 'pug-row'});
        this.actor.add_child(head);
        this.actor.add_child(this._bar);
        this.actor.add_child(this._caption);
    }

    update(window, now, clock) {
        this._title.text = window.label;
        this._percent.text = `${Math.round(window.percent)}%`;
        this._bar.value = window.percent / 100;
        setSeverityClass(this._bar, severityOf(window.percent));
        this._caption.text = captionFor(window, now, clock);
    }

    destroy() {
        this.actor.destroy();
    }
}
