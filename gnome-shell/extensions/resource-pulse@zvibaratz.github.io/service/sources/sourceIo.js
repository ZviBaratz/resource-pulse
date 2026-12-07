// The real IO the cockpit's sources default to, in one place: the file reader that refuses the stat-only paths, a
// directory's entry names, a file's modification time, and a read-only proxy on the system bus. Synchronous on
// purpose, as service/fileIo.js is: the cockpit service is its own process, never the shell, so a blocking read cannot
// stall the desktop. Every source takes these as injectable dependencies, so its rows run with fakes.
//
// The listing and the stat leave as little as they can to the garbage collector. A GFileInfo for each entry, or a
// GFile and a GLib.Error for each missing file, is native memory that stays until a collection, and malloc keeps the
// most that ever waited for one: searching 1245 project directories for a transcript at every full sample took about a
// quarter of the service's CPU, and held it 5 to 10 MiB higher (the guide's "The cockpit service's memory").
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    COCKPIT_LOG_PREFIX, MICROSECONDS_PER_SECOND, STAT_ONLY_LOCAL_DOTFILE_PATTERN, STAT_ONLY_PATH_FRAGMENTS,
} from '../../lib/constants.js';
import {readFileToEnd} from '../fileIo.js';

/** GLib.Dir.open's flags, which GLib reserves: always none. */
const NO_DIRECTORY_FLAGS = 0;
/** The attributes a modification-time stat asks for: whole seconds since the epoch, and the microseconds past them. */
const MODIFIED_SECONDS_ATTRIBUTE = 'time::modified';
const MODIFIED_MICROSECONDS_ATTRIBUTE = 'time::modified-usec';
const MODIFICATION_TIME_ATTRIBUTES = `${MODIFIED_SECONDS_ATTRIBUTE},${MODIFIED_MICROSECONDS_ATTRIBUTE}`;

/**
 * readFileRefusingSecrets's refusal of a stat-only path, typed so that a caller can tell it from a fault: its message
 * is `cockpit: refused to open <path>`.
 */
export class StatOnlyPathRefusedError extends Error {
    /**
     * @param {string} path - The path refused.
     */
    constructor(path) {
        super(`${COCKPIT_LOG_PREFIX} refused to open ${path}`);
        this.name = 'StatOnlyPathRefusedError';
    }
}

/**
 * @param {string} path - A path.
 * @returns {boolean} Whether the cockpit may stat the path but never open it: it holds a STAT_ONLY_PATH_FRAGMENTS
 *     entry, or a dotfile STAT_ONLY_LOCAL_DOTFILE_PATTERN matches.
 */
function isStatOnlyPath(path) {
    return STAT_ONLY_PATH_FRAGMENTS.some(fragment => path.includes(fragment)) ||
        STAT_ONLY_LOCAL_DOTFILE_PATTERN.test(path);
}

/**
 * Reads a whole file as UTF-8, unless its path is a stat-only one (isStatOnlyPath): such a path is refused before
 * anything opens it. The one file reader every cockpit source defaults to, so the "stat, never open"
 * rule has one enforcement point. It matches the path as given: a symlink elsewhere that points into a stat-only
 * directory is not caught, so it is a guard against a source's own mistakes, not a boundary.
 *
 * @param {string} path - Absolute path.
 * @returns {string} The file's contents.
 * @throws {StatOnlyPathRefusedError} For a stat-only path, which is never opened.
 * @throws {GLib.Error} When the file cannot be opened or read.
 */
export function readFileRefusingSecrets(path) {
    if (isStatOnlyPath(path))
        throw new StatOnlyPathRefusedError(path);
    return readFileToEnd(path);
}

/**
 * Names every entry of a directory, files and directories alike, without opening any of them; closes the listing
 * whatever happens. Read with GLib.Dir, which makes no object for an entry (see the header).
 *
 * @param {string} directoryPath - Absolute path.
 * @returns {string[]} The entry names, in listing order.
 * @throws {GLib.Error} When the directory cannot be listed (isNotFoundError is true when it does not exist).
 */
export function listEntryNames(directoryPath) {
    const directory = GLib.Dir.open(directoryPath, NO_DIRECTORY_FLAGS);
    try {
        const entryNames = [];
        for (let entryName = directory.read_name(); entryName !== null; entryName = directory.read_name())
            entryNames.push(entryName);
        return entryNames;
    } finally {
        // Release the directory's descriptor now, not whenever the garbage collector finalizes the listing.
        directory.close();
    }
}

/**
 * A file's modification time, from a stat: the file is never opened. A missing file is found missing by an existence
 * test, which makes no object and throws nothing (see the header).
 *
 * @param {string} path - Absolute path.
 * @returns {number|null} Microseconds since the epoch; null when the file does not exist or cannot be stat'ed.
 */
export function modificationTimeUsecOrNull(path) {
    return GLib.file_test(path, GLib.FileTest.EXISTS) ? listedFileModificationTimeUsecOrNull(path) : null;
}

/**
 * modificationTimeUsecOrNull for a file a listing just named, which is there but for one removed since: the stat alone,
 * with no existence test before it.
 *
 * @param {string} path - Absolute path.
 * @returns {number|null} Microseconds since the epoch, a link's own when its target is missing; null when the file is
 *     gone or cannot be stat'ed.
 */
export function listedFileModificationTimeUsecOrNull(path) {
    let fileInfo;
    try {
        fileInfo = Gio.File.new_for_path(path)
            .query_info(MODIFICATION_TIME_ATTRIBUTES, Gio.FileQueryInfoFlags.NONE, null);
    } catch (error) {
        if (error instanceof GLib.Error)
            return null;
        throw error;
    }
    // The two attributes, not get_modification_date_time: its GLib.DateTime is one more object to collect for each
    // file.
    return fileInfo.get_attribute_uint64(MODIFIED_SECONDS_ATTRIBUTE) * MICROSECONDS_PER_SECOND +
        fileInfo.get_attribute_uint32(MODIFIED_MICROSECONDS_ATTRIBUTE);
}

/**
 * @param {*} error - A caught value.
 * @returns {boolean} Whether it is "no such file or directory", as Gio says it (a read) or as GLib does (a listing).
 */
export function isNotFoundError(error) {
    return error instanceof GLib.Error &&
        (error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) ||
            error.matches(GLib.FileError, GLib.FileError.NOENT));
}

/**
 * A proxy on the system bus that never starts its service (DO_NOT_AUTO_START): it reports what the service
 * publishes while the service runs, and no name owner otherwise. Its properties load once and then follow
 * PropertiesChanged, so reading one is a cache read, never a call.
 *
 * @param {object} target - The object to proxy.
 * @param {string} target.busName - The service's well-known name.
 * @param {string} target.objectPath - The object's path.
 * @param {string} target.interfaceName - The interface whose properties are read.
 * @returns {Gio.DBusProxy|null} The proxy; null when the system bus cannot be reached.
 */
export function systemBusProxyOrNull({busName, objectPath, interfaceName}) {
    try {
        return Gio.DBusProxy.new_for_bus_sync(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.DO_NOT_AUTO_START, null,
            busName, objectPath, interfaceName, null);
    } catch (error) {
        if (error instanceof GLib.Error)
            return null;
        throw error;
    }
}
