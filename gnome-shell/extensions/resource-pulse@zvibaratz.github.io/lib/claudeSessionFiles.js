// What Claude Code's session files say, pure: one `<pid>.json` per running session under ~/.claude/sessions, which
// Claude Code writes for its own bookkeeping. They carry what herdr does not: when a session's status began, and what a
// waiting session waits for. No Gio, no GLib and no Shell import, so it runs under plain gjs.
//
// Claude Code documents the folder and not the files' format, so a file is believed only as far as it reads: one that
// does not parse, or lacks its session, status or process, says nothing, and the sessions source then does without it.
// The folder also holds `<pid>.<hash>.key` files, which are never stat'ed nor opened (isSessionFileName).
import {isPlainObject, nonNegativeNumberOrNull, parseJsonObject, stringOrNull} from './jsonFields.js';
import {isPid} from './procPid.js';

/** Where Claude Code keeps its session files, under the home directory. */
export const CLAUDE_SESSIONS_RELATIVE_PATH = '.claude/sessions';
/** A session file's name: its process's pid. */
const SESSION_FILE_NAME_PATTERN = /^[1-9]\d*\.json$/;
/** `procStart`, when the process started, as Claude Code writes it: /proc/<pid>/stat's starttime, as text. */
const PROCESS_START_PATTERN = /^\d+$/;
const MICROSECONDS_PER_MILLISECOND = 1000;
/**
 * The times `statusUpdatedAt` can be, in milliseconds since the epoch: 13 digits, so from 2001 to 2286. A time in
 * seconds or microseconds has another number of digits, and reads as not known instead of as an absurd age.
 */
const EARLIEST_STATUS_TIME_MS = 1e12;
const STATUS_TIMES_END_MS = 1e13;
/** The status of a session that waits for an answer: a permission, a question, a dialog. */
const WAITING_STATUS = 'waiting';
/**
 * The statuses in which a session does nothing of its own since the status began: `idle`; `shell`, idle with a command
 * still running in the background; and `waiting`. The other one is `busy`.
 */
const RESTING_STATUSES = ['idle', 'shell', WAITING_STATUS];

/**
 * @typedef {object} ClaudeSessionFile
 * @property {string} sessionId - The Claude session id, as herdr's `agent_session.value` carries it.
 * @property {number} pid - The Claude Code process.
 * @property {number} startTimeTicks - When that process started, in clock ticks after boot: the file is believed only
 *     while its pid names a process with this start time.
 * @property {string|null} cwd - The session's working directory, which names its transcript's project directory.
 * @property {string} status - busy, idle, shell or waiting, or one a later Claude Code adds.
 * @property {number|null} statusSinceUsec - When that status began, in microseconds since the epoch; null when not
 *     known.
 * @property {string|null} waitingFor - What a waiting session waits for, such as 'permission prompt', as the file says
 *     it (unguarded); null when it does not wait or does not say.
 */

/**
 * @param {string} entryName - An entry of the sessions folder.
 * @returns {boolean} Whether it is a session file, by its name: never a key file.
 */
export function isSessionFileName(entryName) {
    return SESSION_FILE_NAME_PATTERN.test(entryName);
}

/**
 * @param {string} text - A session file's text.
 * @returns {ClaudeSessionFile|null} What it says; null when it is not a JSON object, or lacks its session id, its
 *     status, its pid or its process's start time.
 */
export function parseSessionFile(text) {
    const value = parseJsonObject(text);
    if (value === null)
        return null;
    const sessionId = stringOrNull(value.sessionId) ?? '';
    const status = stringOrNull(value.status) ?? '';
    const processStart = stringOrNull(value.procStart) ?? '';
    if (sessionId === '' || status === '' || !isPid(value.pid) || !PROCESS_START_PATTERN.test(processStart))
        return null;
    const statusUpdatedAtMs = nonNegativeNumberOrNull(value.statusUpdatedAt) ?? 0;
    const isStatusDated = statusUpdatedAtMs >= EARLIEST_STATUS_TIME_MS && statusUpdatedAtMs < STATUS_TIMES_END_MS;
    const waitingFor = status === WAITING_STATUS ? stringOrNull(value.waitingFor) : null;
    return {
        sessionId,
        pid: value.pid,
        startTimeTicks: Number(processStart),
        cwd: stringOrNull(value.cwd),
        status,
        statusSinceUsec: isStatusDated ? statusUpdatedAtMs * MICROSECONDS_PER_MILLISECOND : null,
        waitingFor: waitingFor === '' ? null : waitingFor,
    };
}

/**
 * @param {ClaudeSessionFile|null} sessionFile - A session's file; null when it has none.
 * @returns {boolean} Whether it says the session waits for an answer.
 */
export function isSessionFileWaiting(sessionFile) {
    return isPlainObject(sessionFile) && sessionFile.status === WAITING_STATUS;
}

/**
 * Since when a session does nothing of its own.
 *
 * @param {ClaudeSessionFile|null} sessionFile - A session's file; null when it has none.
 * @returns {number|null} When its status began, in microseconds since the epoch, when that status is one of
 *     RESTING_STATUSES; null for a busy session, a status not known here, a time not known, or no file.
 */
export function restingSinceUsecOf(sessionFile) {
    const isResting = isPlainObject(sessionFile) && RESTING_STATUSES.includes(sessionFile.status);
    return isResting ? sessionFile.statusSinceUsec : null;
}
