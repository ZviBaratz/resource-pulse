// /proc/<pid>: its files' paths, and who a process is by its stat line. Pure: no Gio, no GLib and no Shell import, so
// it runs under plain gjs; the readers are the cockpit service's sources.

const PROC_ROOT = '/proc';
/**
 * In /proc/<pid>/stat, the fields after the command's closing parenthesis start at field 3 (state); pgrp is field 5,
 * tpgid (the controlling terminal's foreground process group) field 8 and starttime field 22, so indexes 0, 2, 5 and 19
 * among them. The command can hold spaces and parentheses, so the fields are split after the LAST closing parenthesis.
 */
const STATE_INDEX_AFTER_COMMAND = 0;
const PROCESS_GROUP_INDEX_AFTER_COMMAND = 2;
const TERMINAL_FOREGROUND_GROUP_INDEX_AFTER_COMMAND = 5;
const START_TIME_INDEX_AFTER_COMMAND = 19;
const PROC_PID_STAT_FIELD_SEPARATOR = /\s+/;
/** The state of a process that exited and that its parent has not reaped: /proc keeps its stat line until then. */
const ZOMBIE_STATE = 'Z';

/**
 * @param {*} pid - A value that may be a pid.
 * @returns {boolean} Whether it is one: a positive integer.
 */
export function isPid(pid) {
    return Number.isInteger(pid) && pid > 0;
}

/**
 * @param {number} pid - A process.
 * @returns {string} The path of its stat line, which says who it is (processIdentityFrom).
 */
export function procPidStatPath(pid) {
    return `${PROC_ROOT}/${pid}/stat`;
}

/**
 * @param {number} pid - A process.
 * @returns {string} The path of its status, which holds its memory.
 */
export function procPidStatusPath(pid) {
    return `${PROC_ROOT}/${pid}/status`;
}

/**
 * @param {string} pidStatText - The text of /proc/<pid>/stat.
 * @returns {{startTimeTicks: number, isInTerminalForeground: boolean}|null} The process's starttime in clock ticks
 *     after boot, and whether its process group is its terminal's foreground group (the group herdr's
 *     `foreground_processes` lists); null when the line is not that shape, or the process has exited.
 */
export function processIdentityFrom(pidStatText) {
    const commandEndIndex = pidStatText.lastIndexOf(')');
    if (commandEndIndex < 0)
        return null;
    const fieldsAfterCommand = pidStatText.slice(commandEndIndex + 1).trim().split(PROC_PID_STAT_FIELD_SEPARATOR);
    if (fieldsAfterCommand[STATE_INDEX_AFTER_COMMAND] === ZOMBIE_STATE)
        return null;
    const startTimeTicks = Number(fieldsAfterCommand[START_TIME_INDEX_AFTER_COMMAND]);
    if (!Number.isSafeInteger(startTimeTicks) || startTimeTicks < 0)
        return null;
    const processGroupId = Number(fieldsAfterCommand[PROCESS_GROUP_INDEX_AFTER_COMMAND]);
    const terminalForegroundGroupId = Number(fieldsAfterCommand[TERMINAL_FOREGROUND_GROUP_INDEX_AFTER_COMMAND]);
    // A process with no controlling terminal has tpgid -1, which no group id equals.
    const isInTerminalForeground = Number.isSafeInteger(processGroupId) && processGroupId > 0 &&
        processGroupId === terminalForegroundGroupId;
    return {startTimeTicks, isInTerminalForeground};
}
