// A checks gate read from a file, for the nested harness's replay service (replay-service.js, `start --replay --checks
// fixture`): the run's state/checks-fixture.json, which `start` and the harness's `checks <state>` request write, holds
// a checks object as lib/checksProtocol.js reads it, or null. It is read as the sampler program reads the same file
// under --checks-fixture (resource-pulse-sampler/src/checks/checks_fixture.rs):
// - each read looks at the file's modification time first, and reads the file again only when that time is not the
//   one of the reading it holds;
// - a file that cannot be read, or holds neither an object nor null, keeps the reading before, is logged once until it
//   serves again, and its time is not taken as read, so the next look reads it again.
// Before its first good read it holds null: the checks could not be read. Only Gio and GLib: no extension import.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/** The file attributes a look asks for: the modification time, in seconds and its microseconds. */
const MODIFIED_TIME_ATTRIBUTES = 'time::modified,time::modified-usec';
const MODIFIED_SECONDS_ATTRIBUTE = 'time::modified';
const MODIFIED_MICROSECONDS_ATTRIBUTE = 'time::modified-usec';
const MICROSECONDS_PER_SECOND = 1_000_000;

/**
 * Says whether a parsed JSON value is a plain object (not null, not a list).
 *
 * @param {*} value - The value.
 * @returns {boolean} True for a plain object.
 */
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A checks gate whose checks are a file's. */
export class ChecksFileGate {
    /**
     * Holds nothing read until the first read.
     *
     * @param {string} filePath - The file.
     * @param {(problem: string) => void} reportProblem - Logs a problem with the file; called once until it serves.
     */
    constructor(filePath, reportProblem) {
        this._file = Gio.File.new_for_path(filePath);
        this._filePath = filePath;
        this._reportProblem = reportProblem;
        this._checks = null;
        this._readingModifiedUsec = null;
        this._lastProblem = null;
        /** How many times a read looked at the file's time, and how many of those read the file. */
        this.lookCount = 0;
        this.fileReadCount = 0;
    }

    /**
     * The checks as they are now: the file read again when its modification time changed, else the reading held.
     *
     * @returns {object|null} The checks object, or null for checks that could not be read.
     */
    read() {
        this.lookCount++;
        const modifiedUsec = this._modifiedUsec();
        if (modifiedUsec !== null && modifiedUsec === this._readingModifiedUsec)
            return this._checks;
        this.fileReadCount++;
        let fileText;
        try {
            const [, fileBytes] = GLib.file_get_contents(this._filePath);
            fileText = new TextDecoder().decode(fileBytes);
        } catch (error) {
            this._noteProblem(`cannot read ${this._filePath}: ${error.message}`);
            return this._checks;
        }
        let checks;
        try {
            checks = JSON.parse(fileText);
        } catch {
            checks = undefined;
        }
        if (checks !== null && !isPlainObject(checks)) {
            this._noteProblem(`${this._filePath} holds neither a checks object nor null`);
            return this._checks;
        }
        this._checks = checks;
        this._readingModifiedUsec = modifiedUsec;
        this._lastProblem = null;
        return this._checks;
    }

    /**
     * The file's modification time, in microseconds; null when it cannot be stat'ed.
     *
     * @returns {number|null} The time.
     */
    _modifiedUsec() {
        let fileInfo;
        try {
            fileInfo = this._file.query_info(MODIFIED_TIME_ATTRIBUTES, Gio.FileQueryInfoFlags.NONE, null);
        } catch {
            return null;
        }
        const modifiedSeconds = fileInfo.get_attribute_uint64(MODIFIED_SECONDS_ATTRIBUTE);
        const modifiedMicroseconds = fileInfo.get_attribute_uint32(MODIFIED_MICROSECONDS_ATTRIBUTE);
        return modifiedSeconds * MICROSECONDS_PER_SECOND + modifiedMicroseconds;
    }

    /**
     * Logs a problem with the file unless it is the one logged last.
     *
     * @param {string} problem - What is wrong.
     * @returns {void}
     */
    _noteProblem(problem) {
        if (problem === this._lastProblem)
            return;
        this._lastProblem = problem;
        this._reportProblem(`${problem}; the checks read before are kept`);
    }
}
