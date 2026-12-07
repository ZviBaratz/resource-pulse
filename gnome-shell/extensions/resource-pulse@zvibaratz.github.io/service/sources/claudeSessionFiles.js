// The sessions source's reader of Claude Code's session files (~/.claude/sessions/<pid>.json; lib/claudeSessionFiles.js
// reads each one's text). Every read is injectable, and the source gives its own.
//
// refresh(), at every sample, lists the folder, stats each session file and reads those whose modification time
// changed. Claude Code writes a file in place, so the folder's own time says nothing, and a read can catch a file half
// written: a file that says nothing keeps its last reading and is read once more at the next refresh, and only then is
// it dropped and logged. A desk of 37 sessions took about 0.4 ms a refresh, against about 4 ms for a snapshot tick.
// There is no file monitor: the source's cadence alone drives it, so a session's status changing does not wake the
// service.
//
// A file outlives a Claude Code that crashed, and its pid may then name another process, so liveFileOf believes a file
// only while its pid names a process with the file's start time. That is read from /proc once for a process, and stands
// while the source goes on reading that process's memory (noteProcessRead): an exit fails such a read, and a pid is not
// reused between two of them.
import {
    CLAUDE_SESSIONS_RELATIVE_PATH, isSessionFileName, parseSessionFile,
} from '../../lib/claudeSessionFiles.js';
import {MICROSECONDS_PER_SECOND} from '../../lib/constants.js';
import {describeError} from '../../lib/errorLog.js';

/**
 * How long a process stays confirmed as its file's after the last read that found it: longer than the slowest pace's
 * interval (the unwatched 60 s, tripled on battery), so only a pause in the sampling has it checked again.
 */
export const PROCESS_CONFIRMATION_MAX_AGE_SECONDS = 600;
const PROCESS_CONFIRMATION_MAX_AGE_USEC = PROCESS_CONFIRMATION_MAX_AGE_SECONDS * MICROSECONDS_PER_SECOND;
/** The template key of the line for a file that says nothing: a changed format logs one line, not one for each file. */
const UNREADABLE_FILE_LOG_KEY = 'sessions: unreadable session file';

/** @typedef {import('../../lib/claudeSessionFiles.js').ClaudeSessionFile} ClaudeSessionFile */

/**
 * @typedef {object} RememberedFile
 * @property {number|null} readMtimeUsec - The modification time its reading stands for; null to read it again at the
 *     next refresh, whatever its time.
 * @property {number|null} failedMtimeUsec - The modification time at which a read last said nothing; null when the last
 *     read succeeded.
 * @property {ClaudeSessionFile|null} sessionFile - Its last good reading; null when there is none to believe.
 */

/**
 * @param {ClaudeSessionFile} sessionFile - A session's file.
 * @param {ClaudeSessionFile} otherFile - Another file of the same session.
 * @returns {number} Negative when `sessionFile`'s status is the newer; a time not known sorts last.
 */
function compareByNewestStatus(sessionFile, otherFile) {
    return (otherFile.statusSinceUsec ?? 0) - (sessionFile.statusSinceUsec ?? 0);
}

/**
 * @param {ClaudeSessionFile[]} sessionFiles - Session files, in order.
 * @returns {Map<string, ClaudeSessionFile[]>} Those of each session id, in that order.
 */
function groupedBySessionId(sessionFiles) {
    const sessionFilesBySessionId = new Map();
    for (const sessionFile of sessionFiles) {
        const filesOfSession = sessionFilesBySessionId.get(sessionFile.sessionId);
        if (filesOfSession === undefined)
            sessionFilesBySessionId.set(sessionFile.sessionId, [sessionFile]);
        else
            filesOfSession.push(sessionFile);
    }
    return sessionFilesBySessionId;
}

/** Claude Code's session files, kept as last read. */
export class ClaudeSessionFiles {
    /**
     * @param {object} dependencies - The IO.
     * @param {string} dependencies.homeDirectory - The user's home, under which the folder is.
     * @param {(path: string) => string} dependencies.readFile - Reads a file; throws when it cannot.
     * @param {(path: string) => (number|null)} dependencies.statListedFile - The modification time, in microseconds
     *     since the epoch, of a file a listing just named; null when it is gone.
     * @param {(path: string) => string[]} dependencies.listDirectory - A directory's entry names; throws when it cannot
     *     list it.
     * @param {(pid: number) => (number|null)} dependencies.readProcessStartTicks - A process's start time in clock
     *     ticks after boot; null when there is no such process.
     * @param {import('../../lib/errorLog.js').RateLimitedLogger} dependencies.errorLog - Where its journal lines go.
     * @param {() => number} dependencies.monotonicUsec - Monotonic microseconds.
     */
    constructor({
        homeDirectory, readFile, statListedFile, listDirectory, readProcessStartTicks, errorLog, monotonicUsec,
    }) {
        this._folderPath = `${homeDirectory}/${CLAUDE_SESSIONS_RELATIVE_PATH}`;
        this._readFile = readFile;
        this._statListedFile = statListedFile;
        this._listDirectory = listDirectory;
        this._readProcessStartTicks = readProcessStartTicks;
        this._errorLog = errorLog;
        this._monotonicUsec = monotonicUsec;
        /** Whether the last listing failed: a host without the folder logs that once, not at every sample. */
        this._isFolderMissing = false;
        /** @type {Map<string, RememberedFile>} By file name; holds only the files of the last listing. */
        this._rememberedFileByName = new Map();
        /** @type {Map<string, ClaudeSessionFile[]>} The files that read, by session id, the newest status first. */
        this._sessionFilesBySessionId = new Map();
        /** The processes found to be their file's: `{startTimeTicks, confirmedAtUsec}` by pid. */
        this._confirmedProcessByPid = new Map();
    }

    /**
     * Brings the files up to date with the folder (see the header). Nothing it cannot list or read throws: a missing
     * folder leaves no file, logged once until it is there again.
     *
     * @returns {void}
     */
    refresh() {
        const rememberedFileByName = new Map();
        for (const fileName of this._listSessionFileNames()) {
            const rememberedFile = this._refreshedFile(fileName);
            if (rememberedFile !== null)
                rememberedFileByName.set(fileName, rememberedFile);
        }
        this._rememberedFileByName = rememberedFileByName;
        const sessionFiles = [...rememberedFileByName.values()]
            .map(({sessionFile}) => sessionFile).filter(sessionFile => sessionFile !== null);
        this._sessionFilesBySessionId = groupedBySessionId(sessionFiles.sort(compareByNewestStatus));
        this._forgetProcessesWithoutFile(new Set(sessionFiles.map(({pid}) => pid)));
    }

    /**
     * @param {string|null} sessionId - A Claude session id.
     * @returns {ClaudeSessionFile|null} The session's file as of the last refresh: of those whose process lives, the
     *     one whose status is the newest (a session resumed after a crash has two files); null when there is none.
     */
    liveFileOf(sessionId) {
        const sessionFiles = this._sessionFilesBySessionId.get(sessionId) ?? [];
        return sessionFiles.find(sessionFile => this._isProcessLive(sessionFile)) ?? null;
    }

    /**
     * Notes a read of a file's process by the source, which stands for a check of it.
     *
     * @param {number} pid - The process of a file liveFileOf gave.
     * @param {boolean} wasRead - Whether /proc still held it. If not, its file is checked before it is believed again.
     * @returns {void}
     */
    noteProcessRead(pid, wasRead) {
        const confirmedProcess = this._confirmedProcessByPid.get(pid);
        if (!wasRead)
            this._confirmedProcessByPid.delete(pid);
        else if (confirmedProcess !== undefined)
            confirmedProcess.confirmedAtUsec = this._monotonicUsec();
    }

    /**
     * @returns {string[]} The names of the folder's session files; empty when it cannot be listed.
     */
    _listSessionFileNames() {
        let entryNames;
        try {
            entryNames = this._listDirectory(this._folderPath);
        } catch (error) {
            if (!this._isFolderMissing) {
                this._errorLog.log(`sessions: Claude Code's session files cannot be listed, so the sessions are read ` +
                    `without them: ${describeError(error)}`);
            }
            this._isFolderMissing = true;
            return [];
        }
        this._isFolderMissing = false;
        return entryNames.filter(isSessionFileName);
    }

    /**
     * @param {string} fileName - A session file the listing named.
     * @returns {RememberedFile|null} The file as it is to be remembered: as before when its modification time is the
     *     one last read, otherwise read again; null when it is gone since the listing.
     */
    _refreshedFile(fileName) {
        const path = `${this._folderPath}/${fileName}`;
        const mtimeUsec = this._statListedFile(path);
        if (mtimeUsec === null)
            return null;
        const rememberedFile = this._rememberedFileByName.get(fileName);
        if (rememberedFile?.readMtimeUsec === mtimeUsec)
            return rememberedFile;
        const sessionFile = this._readSessionFile(path);
        if (sessionFile !== null)
            return {readMtimeUsec: mtimeUsec, failedMtimeUsec: null, sessionFile};
        if (rememberedFile?.failedMtimeUsec !== mtimeUsec) {
            // Perhaps caught half written: its last reading stands for one more sample.
            return {readMtimeUsec: null, failedMtimeUsec: mtimeUsec, sessionFile: rememberedFile?.sessionFile ?? null};
        }
        this._errorLog.log(`sessions: a Claude Code session file says nothing this version reads: ${path}`,
            UNREADABLE_FILE_LOG_KEY);
        return {readMtimeUsec: mtimeUsec, failedMtimeUsec: mtimeUsec, sessionFile: null};
    }

    /**
     * @param {string} path - A session file.
     * @returns {ClaudeSessionFile|null} What it says; null when it cannot be read or says nothing.
     */
    _readSessionFile(path) {
        let text;
        try {
            text = this._readFile(path);
        } catch {
            // Gone since it was stat'ed (its session ended), or not readable: either way it says nothing.
            return null;
        }
        return parseSessionFile(text);
    }

    /**
     * @param {ClaudeSessionFile} sessionFile - A session's file.
     * @returns {boolean} Whether its pid names the process that wrote it: confirmed within
     *     PROCESS_CONFIRMATION_MAX_AGE_SECONDS, or found so in /proc now, which confirms it.
     */
    _isProcessLive({pid, startTimeTicks}) {
        const nowUsec = this._monotonicUsec();
        const confirmedProcess = this._confirmedProcessByPid.get(pid);
        const isConfirmed = confirmedProcess !== undefined && confirmedProcess.startTimeTicks === startTimeTicks &&
            nowUsec - confirmedProcess.confirmedAtUsec < PROCESS_CONFIRMATION_MAX_AGE_USEC;
        if (isConfirmed)
            return true;
        this._confirmedProcessByPid.delete(pid);
        if (this._readProcessStartTicks(pid) !== startTimeTicks)
            return false;
        this._confirmedProcessByPid.set(pid, {startTimeTicks, confirmedAtUsec: nowUsec});
        return true;
    }

    /**
     * @param {Set<number>} pidsWithFile - The pids of the files there are.
     * @returns {void}
     */
    _forgetProcessesWithoutFile(pidsWithFile) {
        for (const pid of [...this._confirmedProcessByPid.keys()]) {
            if (!pidsWithFile.has(pid))
                this._confirmedProcessByPid.delete(pid);
        }
    }
}
