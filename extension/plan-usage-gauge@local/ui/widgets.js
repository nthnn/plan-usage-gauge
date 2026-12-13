import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

const SEVERITY_CLASSES = {warning: 'pug-warning', critical: 'pug-critical'};

/** A vertical stack. St.BoxLayout's `vertical` property is gone in GNOME 51, a Clutter layout works everywhere. */
export function createColumn(params = {}) {
    return new St.Widget({
        layout_manager: new Clutter.BoxLayout({orientation: Clutter.Orientation.VERTICAL}),
        x_expand: true,
        ...params,
    });
}

export function createWrappedLabel(params) {
    const label = new St.Label({x_expand: true, ...params});
    label.clutter_text.line_wrap = true;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

/** @param {'normal'|'warning'|'critical'} severity */
export function setSeverityClass(actor, severity) {
    for (const [name, styleClass] of Object.entries(SEVERITY_CLASSES)) {
        if (name === severity)
            actor.add_style_class_name(styleClass);
        else
            actor.remove_style_class_name(styleClass);
    }
}
