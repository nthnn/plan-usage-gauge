// Read-only access to the files the Claude Code CLI keeps in its config directory.
// Nothing here ever writes to them or refreshes the OAuth token: that stays Claude Code's job.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {isCancelled, isNotFound} from './errors.js';
import {parseAccountEmail, parseCredentials} from './parse.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');

export const CREDENTIALS_BASENAME = '.credentials.json';
const ACCOUNT_BASENAME = '.claude.json';

export function resolveConfigDir(override) {
    const configured = override.trim() || GLib.getenv('CLAUDE_CONFIG_DIR') || '';
    if (configured === '')
        return GLib.build_filenamev([GLib.get_home_dir(), '.claude']);

    return configured.startsWith('~') ? GLib.get_home_dir() + configured.slice(1) : configured;
}

async function readJson(path, cancellable) {
    const [contents] = await Gio.File.new_for_path(path).load_contents_async(cancellable);
    return JSON.parse(new TextDecoder().decode(contents));
}

/**
 * @param {string} configDir
 * @param {Gio.Cancellable} cancellable
 * @returns {Promise<object|null>} The OAuth credentials, or null when nobody is logged in.
 * @throws {SyntaxError} When the file is caught half-written; look again shortly.
 */
export async function readCredentials(configDir, cancellable) {
    try {
        return parseCredentials(await readJson(GLib.build_filenamev([configDir, CREDENTIALS_BASENAME]), cancellable));
    } catch (error) {
        if (isNotFound(error))
            return null;
        throw error;
    }
}

/** The e-mail address is only shown as a label, so any problem reading it just means "unknown". */
export async function readAccountEmail(configDir, cancellable) {
    const home = GLib.get_home_dir();
    const candidates = configDir === GLib.build_filenamev([home, '.claude'])
        ? [GLib.build_filenamev([home, ACCOUNT_BASENAME]), GLib.build_filenamev([configDir, ACCOUNT_BASENAME])]
        : [GLib.build_filenamev([configDir, ACCOUNT_BASENAME])];

    for (const path of candidates) {
        try {
            const email = parseAccountEmail(await readJson(path, cancellable));
            if (email !== null)
                return email;
        } catch (error) {
            if (isCancelled(error))
                throw error;
        }
    }
    return null;
}
