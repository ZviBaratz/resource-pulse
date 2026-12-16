// A checks-gate of a row's own, for the rows that start the compiled sampler over one: a runtime directory and a state
// directory under a temporary directory, which the program is given as XDG_RUNTIME_DIR and XDG_STATE_HOME in place of
// the user's, so that no row ever reads the live gate's files. Its tickets are written as checks-gate writes them
// (https://github.com/ZviBaratz/checks-gate): one file per waiting call in `queue/`, named `<arrival>-<pid>`, replaced
// whole, and touched by its waiting call to say it is still there; and one file per other machine in `machines/`, one
// line of JSON, replaced whole by the machine's link at each line it hears. Each file is replaced as the gate and the
// link replace it: written whole under `.tmp-<writer's pid>` in the same folder, then renamed over its own name, so the
// only name it leaves besides its own is that one. It registers no rows.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {removeTree} from './fixtureTrees.js';

const DIRECTORY_MODE = 0o700;
/** The mode of a folder or file that refuses every look inside it or read of it, its owner's included. */
const REFUSING_MODE = 0o000;
const FILE_MODE = 0o600;
const RUNTIME_DIRECTORY_VARIABLE = 'XDG_RUNTIME_DIR';
const STATE_DIRECTORY_VARIABLE = 'XDG_STATE_HOME';
/** The gate's folder in the runtime directory, and its two folders. */
const GATE_RUNTIME_FOLDER_NAME = 'checks';
const QUEUE_FOLDER_NAME = 'queue';
const RUNS_FOLDER_NAME = 'runs';
const MACHINES_FOLDER_NAME = 'machines';
/** What every row's waiting call asks for, in MiB. */
const NEEDED_MIB = 1536;
const MICROSECONDS_PER_SECOND = 1_000_000;
/** What the gate and the link name a file they are still writing, before the writer's pid. */
const HALF_WRITTEN_NAME_PREFIX = '.tmp-';
/** The writer's pid, as the gate's shell writers give theirs: this process's. */
const WRITER_PID = new Gio.Credentials().get_unix_pid();

/** What every row's other machine reports beside its load: its limits, size and free memory, as its link writes. */
const MACHINE_FIGURES = Object.freeze({
    load_limit: 14, cpus: 16, mem_available_mib: 21504, slots_total: 2, waiting: 0,
});
/**
 * A machine's file, in the gate's format 1: answering, taking checks, one job started there directly.
 *
 * @param {object} machine - The machine.
 * @param {string} machine.name - Its ssh name, as the file is named.
 * @param {number} machine.checkedAtSeconds - When its link last heard from it, in seconds since 1970.
 * @param {number} machine.load1 - Its load over the last minute.
 * @param {number} machine.jobStartedAtSeconds - When its one job started, in seconds since 1970.
 * @returns {string} The file's text, one line of JSON.
 */
function machineText({name, checkedAtSeconds, load1, jobStartedAtSeconds}) {
    const job = {label: 'vitest', project: 'web', started_at: jobStartedAtSeconds,
        source: 'other', remote_run: null};
    const machine = {format: 1, machine: name, checked_at: checkedAtSeconds, reachable: true,
        state_at: checkedAtSeconds, accepting: true, refuses_because: null, load1, ...MACHINE_FIGURES, jobs: [job]};
    return `${JSON.stringify(machine)}\n`;
}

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

/**
 * Writes a file whole under its writer's half-written name in its folder, and leaves it there.
 *
 * @param {string} filePath - The file it is to become.
 * @param {string} fileText - What it holds.
 * @returns {() => void} Renames the half-written file over `filePath`, as the gate does once it is whole.
 */
function writeHalfWritten(filePath, fileText) {
    const halfWrittenPath = GLib.build_filenamev([GLib.path_get_dirname(filePath),
        `${HALF_WRITTEN_NAME_PREFIX}${WRITER_PID}`]);
    // Straight to that name: file_set_contents would write under a temporary name of its own first, `<name>.XXXXXX`,
    // which is a name a link could give a machine, so the program would serve it as one.
    GLib.file_set_contents_full(halfWrittenPath, fileText, GLib.FileSetContentsFlags.NONE, FILE_MODE);
    return () => Gio.File.new_for_path(halfWrittenPath).move(Gio.File.new_for_path(filePath),
        Gio.FileCopyFlags.OVERWRITE, null, null);
}

/**
 * Sets the mode of a file or folder.
 *
 * @param {string} path - Its path.
 * @param {number} mode - Its new mode.
 * @returns {void}
 */
function setMode(path, mode) {
    Gio.File.new_for_path(path)
        .set_attribute_uint32(Gio.FILE_ATTRIBUTE_UNIX_MODE, mode, Gio.FileQueryInfoFlags.NONE, null);
}

/** A gate under a temporary directory, until remove(). */
export class TemporaryGate {
    /** Makes the directories, and the gate's folders in the runtime one. */
    constructor() {
        this._rootPath = GLib.dir_make_tmp('resource-pulse-checks-gate-XXXXXX');
        this.runtimePath = GLib.build_filenamev([this._rootPath, 'run']);
        this.statePath = GLib.build_filenamev([this._rootPath, 'state']);
        this._gateRuntimePath = GLib.build_filenamev([this.runtimePath, GATE_RUNTIME_FOLDER_NAME]);
        this.queuePath = GLib.build_filenamev([this.runtimePath, GATE_RUNTIME_FOLDER_NAME, QUEUE_FOLDER_NAME]);
        const runsPath = GLib.build_filenamev([this.runtimePath, GATE_RUNTIME_FOLDER_NAME, RUNS_FOLDER_NAME]);
        this.machinesPath = GLib.build_filenamev([this.runtimePath, GATE_RUNTIME_FOLDER_NAME, MACHINES_FOLDER_NAME]);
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
        const renameIntoPlace = writeHalfWritten(ticketPath, ticketText({pid, label, reason}));
        renameIntoPlace();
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
     * Writes another machine's file whole, a file renamed into place, as its link does at each line it hears; makes the
     * gate's folder of machines the first time, as the link does.
     *
     * @param {object} machine - The machine.
     * @param {string} machine.name - Its ssh name, as the file is named.
     * @param {number} machine.checkedAtSeconds - When its link last heard from it, in seconds since 1970.
     * @param {number} machine.load1 - Its load over the last minute.
     * @param {number} machine.jobStartedAtSeconds - When its one job started, in seconds since 1970: the same at every
     *   rewrite of one machine, as a job's start is.
     * @returns {void}
     */
    writeMachine(machine) {
        const renameIntoPlace = this.writeHalfWrittenMachine(machine);
        renameIntoPlace();
    }

    /**
     * Writes another machine's file as its link does up to the rename, and leaves it half-written: whole under the
     * link's half-written name, beside the machine's own file if it has one. Makes the gate's folder of machines the
     * first time, as the link does. One file at a time: every file is half-written under the same name, as one link
     * writes one at a time, so rename it before the next.
     *
     * @param {object} machine - The machine, as writeMachine takes it.
     * @returns {() => void} Renames it over the machine's own file, as the link does next.
     */
    writeHalfWrittenMachine({name, checkedAtSeconds, load1, jobStartedAtSeconds}) {
        GLib.mkdir_with_parents(this.machinesPath, DIRECTORY_MODE);
        return writeHalfWritten(GLib.build_filenamev([this.machinesPath, name]),
            machineText({name, checkedAtSeconds, load1, jobStartedAtSeconds}));
    }

    /**
     * Makes the gate's folder in the runtime directory refuse every look inside it, as a folder whose mode was changed
     * does, or lets it be looked in again. Only its mode changes, which leaves its time and its folders' as they were.
     *
     * @param {boolean} isRefusing - Whether it refuses.
     * @returns {void}
     */
    setGateFolderRefusing(isRefusing) {
        setMode(this._gateRuntimePath, isRefusing ? REFUSING_MODE : DIRECTORY_MODE);
    }

    /**
     * Makes a ticket refuse every read, as a file whose mode was changed does, or lets it be read again. Only its mode
     * changes: its time, and its folder's, stay as they were.
     *
     * @param {string} ticketPath - The ticket's path, as writeTicket gave it.
     * @param {boolean} isRefusing - Whether it refuses.
     * @returns {void}
     */
    setTicketRefusing(ticketPath, isRefusing) {
        setMode(ticketPath, isRefusing ? REFUSING_MODE : FILE_MODE);
    }

    /**
     * Removes the gate and its directories, its folder let be looked in again first.
     *
     * @returns {void}
     */
    remove() {
        this.setGateFolderRefusing(false);
        removeTree(this._rootPath);
    }
}
