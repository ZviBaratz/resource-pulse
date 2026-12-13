// How the shell's clients read what a D-Bus call or signal brought: the one string it carries, and which failure it
// was. Shared by pulseClient.js, cockpitClient.js, samplerSessionsClient.js and samplerChecksClient.js. Gio and GLib
// only (no Shell, St, Clutter or Meta), so it runs under plain gjs.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/**
 * The one string a reply or a signal carries, when it is of the signature expected.
 *
 * @param {*} variant - A GLib.Variant, or anything else.
 * @param {string} signature - The signature expected: '(s)'.
 * @returns {string|null} The string; null for anything else.
 */
export function stringOfVariant(variant, signature) {
    if (!(variant instanceof GLib.Variant) || variant.get_type_string() !== signature)
        return null;
    const [text] = variant.deepUnpack();
    return text;
}

/**
 * Says whether a call failed only because it was cancelled (a client's destroy()).
 *
 * @param {*} error - The failure.
 * @returns {boolean} True for Gio's CANCELLED.
 */
export function isCancelledError(error) {
    return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

/**
 * Says whether a call was answered with a D-Bus error of one of some names, read from the error's name, never from its
 * text: how a client tells a service from before an interface (lib/sessionsProtocol.js SESSIONS_REFUSAL_ERROR_NAMES).
 *
 * @param {*} error - The failure, or null for none.
 * @param {ReadonlyArray<string>} errorNames - The D-Bus error names.
 * @returns {boolean} True for a remote error with one of the names.
 */
export function isRemoteErrorNamed(error, errorNames) {
    if (!(error instanceof GLib.Error) || !Gio.DBusError.is_remote_error(error))
        return false;
    return errorNames.includes(Gio.DBusError.get_remote_error(error));
}
