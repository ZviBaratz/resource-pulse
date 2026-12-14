// A checks-gate of a row's own, for the rows that start the compiled sampler over one: a runtime directory and a state
// directory under a temporary directory, which the program is given as XDG_RUNTIME_DIR and XDG_STATE_HOME in place of
// the user's, so that no row ever reads the live gate's files. Its tickets are written as checks-gate writes them
// (https://github.com/ZviBaratz/checks-gate): one file per waiting call in `queue/`, named `<arrival>-<pid>`, replaced
// whole, and touched by its waiting call to say it is still there. It registers no rows.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {removeTree} from './fixtureTrees.js';

const DIRECTORY_MODE = 0o700;
const RUNTIME_DIRECTORY_VARIABLE = 'XDG_RUNTIME_DIR';
const STATE_DIRECTORY_VARIABLE = 'XDG_STATE_HOME';
/** The gate's folder in the runtime directory, and its two folders. */
const GATE_RUNTIME_FOLDER_NAME = 'checks';
const QUEUE_FOLDER_NAME = 'queue';
const RUNS_FOLDER_NAME = 'runs';
/** What every row's waiting call asks for, in MiB. */
const NEEDED_MIB = 1536;
const MICROSECONDS_PER_SECOND = 1_000_000;

/**
 * A ticket's text, in the gate's format 1.
 *
 * @param {object} ticket - The ticket.
 * @param {number} ticket.pid - Its waiting `checks` process.
 * @param {string} ticket.label - Its label.
 * @param {string} ticket.reason - Why it waits.
 * @returns {string} The file's text.
 */
function ticketText({pid, label, reason}) {
    return `format=1\npid=${pid}\nstart_time=1\nkind=heavy\nlabel=${label}\nneed_mib=${NEEDED_MIB}\n` +
        `reason=${reason}\nwaits_on=memory\nsince=1\nhead_waits_since=\n`;
}

/** A gate under a temporary directory, until remove(). */
export class TemporaryGate {
    /** Makes the directories, and the gate's folders in the runtime one. */
    constructor() {
        this._rootPath = GLib.dir_make_tmp('resource-pulse-checks-gate-XXXXXX');
        this.runtimePath = GLib.build_filenamev([this._rootPath, 'run']);
        this.statePath = GLib.build_filenamev([this._rootPath, 'state']);
        this.queuePath = GLib.build_filenamev([this.runtimePath, GATE_RUNTIME_FOLDER_NAME, QUEUE_FOLDER_NAME]);
        const runsPath = GLib.build_filenamev([this.runtimePath, GATE_RUNTIME_FOLDER_NAME, RUNS_FOLDER_NAME]);
        for (const folderPath of [this.queuePath, runsPath, this.statePath])
            GLib.mkdir_with_parents(folderPath, DIRECTORY_MODE);
    }

    /** @returns {object} The variables the program is to find the gate by, by name. */
    get environment() {
        return {[RUNTIME_DIRECTORY_VARIABLE]: this.runtimePath, [STATE_DIRECTORY_VARIABLE]: this.statePath};
    }

    /**
     * Writes a ticket whole, a file renamed into place, as the gate does.
     *
     * @param {object} ticket - The ticket.
     * @param {number} ticket.arrivalUsec - When its call arrived, wall-clock microseconds.
     * @param {number} ticket.pid - Its waiting `checks` process.
     * @param {string} ticket.label - Its label.
     * @param {string} ticket.reason - Why it waits.
     * @returns {string} The ticket's path.
     */
    writeTicket({arrivalUsec, pid, label, reason}) {
        const ticketPath = GLib.build_filenamev([this.queuePath, `${arrivalUsec}-${pid}`]);
        GLib.file_set_contents(ticketPath, ticketText({pid, label, reason}));
        return ticketPath;
    }

    /**
     * Touches a ticket, as its waiting call does every few seconds: its time moves on, its folder's does not.
     *
     * @param {string} ticketPath - From writeTicket.
     * @returns {void}
     */
    touchTicket(ticketPath) {
        const nowSeconds = Math.floor(GLib.get_real_time() / MICROSECONDS_PER_SECOND);
        Gio.File.new_for_path(ticketPath).set_attribute_uint64(Gio.FILE_ATTRIBUTE_TIME_MODIFIED, nowSeconds,
            Gio.FileQueryInfoFlags.NONE, null);
    }

    /**
     * Removes the gate and its directories.
     *
     * @returns {void}
     */
    remove() {
        removeTree(this._rootPath);
    }
}
