// Compares the constants both languages hold, as the compiled sampler prints them (resource-pulse-sampler
// --print-constants), with lib/constants.js, lib/protocol.js, lib/cockpitProtocol.js, lib/sessionsProtocol.js and
// lib/checksProtocol.js. The sampler's own tunables, which no JavaScript reads, are in none of them. Run by
// scripts/test-resource-pulse-sampler-constants.sh, which gives the program's path:
//   gjs -m gnome-shell/tests/sampler-constants.js <path to resource-pulse-sampler>
// It prints one `CONSTANT-ROW <pass|fail> <NAME> <detail>` line per name, from either side, and a final
// `CONSTANT-TALLY names=<n>` line; an exit other than 0 and 1 means it could not run.
import Gio from 'gi://Gio';
import * as constants from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import * as protocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/protocol.js';
import * as cockpitProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import * as sessionsProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsProtocol.js';
import * as checksProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';

const COULD_NOT_RUN_EXIT_CODE = 2;
const FAILED_EXIT_CODE = 1;
const PRINT_CONSTANTS_FLAG = '--print-constants';

// Every name the Rust side must print, with the JavaScript value it must equal.
const JAVASCRIPT_CONSTANTS = {
    SAMPLE_INTERVAL_SECONDS: constants.SAMPLE_INTERVAL_SECONDS,
    APP_SCAN_INTERVAL_SECONDS: constants.APP_SCAN_INTERVAL_SECONDS,
    CARD_HISTORY_SAMPLES: constants.CARD_HISTORY_SAMPLES,
    PRESSURE_BAND_THRESHOLDS_PERCENT: constants.PRESSURE_BAND_THRESHOLDS_PERCENT,
    ERROR_LOG_REPEAT_INTERVAL_USEC: constants.ERROR_LOG_REPEAT_INTERVAL_USEC,
    LOG_PREFIX: constants.LOG_PREFIX,
    PROTOCOL_VERSION: protocol.PROTOCOL_VERSION,
    RESOURCE_PULSE_BUS_NAME: protocol.RESOURCE_PULSE_BUS_NAME,
    RESOURCE_PULSE_INTERFACE_NAME: protocol.RESOURCE_PULSE_INTERFACE_NAME,
    RESOURCE_PULSE_OBJECT_PATH: protocol.RESOURCE_PULSE_OBJECT_PATH,
    GET_STATE_METHOD_NAME: protocol.GET_STATE_METHOD_NAME,
    WATCH_DETAIL_METHOD_NAME: protocol.WATCH_DETAIL_METHOD_NAME,
    UNWATCH_DETAIL_METHOD_NAME: protocol.UNWATCH_DETAIL_METHOD_NAME,
    SAMPLE_SIGNAL_NAME: protocol.SAMPLE_SIGNAL_NAME,
    SESSIONS_PROTOCOL_VERSION: sessionsProtocol.SESSIONS_PROTOCOL_VERSION,
    SESSIONS_INTERFACE_NAME: sessionsProtocol.SESSIONS_INTERFACE_NAME,
    GET_SESSIONS_METHOD_NAME: sessionsProtocol.GET_SESSIONS_METHOD_NAME,
    WATCH_SESSIONS_METHOD_NAME: sessionsProtocol.WATCH_SESSIONS_METHOD_NAME,
    UNWATCH_SESSIONS_METHOD_NAME: sessionsProtocol.UNWATCH_SESSIONS_METHOD_NAME,
    SESSIONS_FOCUS_SESSION_METHOD_NAME: sessionsProtocol.SESSIONS_FOCUS_SESSION_METHOD_NAME,
    SESSIONS_CHANGED_SIGNAL_NAME: sessionsProtocol.SESSIONS_CHANGED_SIGNAL_NAME,
    CHECKS_PROTOCOL_VERSION: checksProtocol.CHECKS_PROTOCOL_VERSION,
    CHECKS_INTERFACE_NAME: checksProtocol.CHECKS_INTERFACE_NAME,
    GET_CHECKS_METHOD_NAME: checksProtocol.GET_CHECKS_METHOD_NAME,
    WATCH_CHECKS_METHOD_NAME: checksProtocol.WATCH_CHECKS_METHOD_NAME,
    UNWATCH_CHECKS_METHOD_NAME: checksProtocol.UNWATCH_CHECKS_METHOD_NAME,
    CHECKS_CHANGED_SIGNAL_NAME: checksProtocol.CHECKS_CHANGED_SIGNAL_NAME,
    CHECKS_LABEL_MAX_CHARS: checksProtocol.CHECKS_LABEL_MAX_CHARS,
    CHECKS_REASON_MAX_CHARS: checksProtocol.CHECKS_REASON_MAX_CHARS,
    CUT_MARK: checksProtocol.CUT_MARK,
    CHECKS_WAITING_MOST_LISTED: checksProtocol.CHECKS_WAITING_MOST_LISTED,
    CHECKS_MACHINES_MOST_LISTED: checksProtocol.CHECKS_MACHINES_MOST_LISTED,
    CHECKS_MACHINE_JOBS_MOST_LISTED: checksProtocol.CHECKS_MACHINE_JOBS_MOST_LISTED,
    CHECKS_HOUR_CELLS: checksProtocol.CHECKS_HOUR_CELLS,
    CHECKS_HOUR_LETTERS: checksProtocol.CHECKS_HOUR_LETTERS,
    SESSION_STATE_HISTORY_CELLS: cockpitProtocol.SESSION_STATE_HISTORY_CELLS,
    COCKPIT_NAME_MAX_CHARS: constants.COCKPIT_NAME_MAX_CHARS,
    COCKPIT_REDACTED_NAME: constants.COCKPIT_REDACTED_NAME,
    COCKPIT_ID_MAX_CHARS: constants.COCKPIT_ID_MAX_CHARS,
    COCKPIT_SESSION_ID_MAX_CHARS: constants.COCKPIT_SESSION_ID_MAX_CHARS,
    HERDR_SOCKET_RELATIVE_PATH: constants.HERDR_SOCKET_RELATIVE_PATH,
    SESSIONS_WATCHED_INTERVAL_SECONDS: constants.SESSIONS_WATCHED_INTERVAL_SECONDS,
    SESSIONS_UNWATCHED_INTERVAL_SECONDS: constants.SESSIONS_UNWATCHED_INTERVAL_SECONDS,
    BATTERY_CADENCE_MULTIPLIER: constants.BATTERY_CADENCE_MULTIPLIER,
    HERDR_REQUEST_TIMEOUT_MS: constants.HERDR_REQUEST_TIMEOUT_MS,
    HERDR_FOCUS_REQUEST_TIMEOUT_MS: constants.HERDR_FOCUS_REQUEST_TIMEOUT_MS,
    FOCUS_SESSION_REPLY_MARGIN_MS: constants.FOCUS_SESSION_REPLY_MARGIN_MS,
    PROCESS_ANCESTOR_MAX_DEPTH: constants.PROCESS_ANCESTOR_MAX_DEPTH,
    FOCUS_WINDOW_PID_CANDIDATES_MAX: constants.FOCUS_WINDOW_PID_CANDIDATES_MAX,
    DBUS_CALL_TIMEOUT_MS: constants.DBUS_CALL_TIMEOUT_MS,
    HERDR_ERROR_MESSAGE_MAX_CHARS: constants.HERDR_ERROR_MESSAGE_MAX_CHARS,
    HERDR_REPLY_MAX_BYTES: constants.HERDR_REPLY_MAX_BYTES,
    STAT_ONLY_PATH_FRAGMENTS: constants.STAT_ONLY_PATH_FRAGMENTS,
};

const BYTES_PER_MIB = 1024 * 1024;
// The names whose values differ on purpose, with both values, so that neither side can change one alone.
// HERDR_REPLY_MAX_BYTES: the cockpit service's herdr client, since removed, took a reply of up to 8 MiB. The sampler's
// unit is held to 16 MiB (MemoryHigh), which such a reply and what is read of it could reach; 1 MiB is over ten times a
// full desk's snapshot.
const DELIBERATELY_DIFFERENT_CONSTANTS = {
    HERDR_REPLY_MAX_BYTES: {javascript: 8 * BYTES_PER_MIB, program: BYTES_PER_MIB},
};

/**
 * Renders a JavaScript constant as the program prints it: a string as it is, a list as compact JSON, any other scalar
 * through String().
 *
 * @param {*} value - A constant of one of those modules of lib/.
 * @returns {string} The text the program must print after the `=`.
 */
function renderAsProgramPrints(value) {
    if (typeof value === 'string')
        return value;
    if (typeof value === 'object' && value !== null)
        return JSON.stringify(value);
    return String(value);
}

/**
 * Runs the program with --print-constants and parses its NAME=value lines.
 *
 * @param {string} programPath - Path of the compiled sampler.
 * @returns {Map<string, string>} Printed value by name; a name printed twice keeps the later value.
 */
function readProgramConstants(programPath) {
    const process = new Gio.Subprocess({
        argv: [programPath, PRINT_CONSTANTS_FLAG],
        flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    });
    process.init(null);
    const [, standardOutput] = process.communicate_utf8(null, null);
    if (process.get_exit_status() !== 0)
        throw new Error(`${programPath} ${PRINT_CONSTANTS_FLAG} exited ${process.get_exit_status()}`);
    const printed = new Map();
    for (const line of standardOutput.split('\n')) {
        if (line === '')
            continue;
        const separatorIndex = line.indexOf('=');
        if (separatorIndex < 1)
            throw new Error(`not a NAME=value line: ${line}`);
        printed.set(line.slice(0, separatorIndex), line.slice(separatorIndex + 1));
    }
    return printed;
}

/**
 * Prints one row.
 *
 * @param {boolean} passed - Whether the name agrees on both sides.
 * @param {string} name - The constant's name.
 * @param {string} detail - What differs, or what agrees.
 * @returns {void}
 */
function printRow(passed, name, detail) {
    print(`CONSTANT-ROW ${passed ? 'pass' : 'fail'} ${name} ${detail}`);
}

/**
 * Compares one name's two values: equal, or exactly the two DELIBERATELY_DIFFERENT_CONSTANTS gives for it.
 *
 * @param {string} name - A constant both sides have.
 * @param {*} javascriptValue - The JavaScript's value.
 * @param {string} programText - The program's, as it prints it.
 * @returns {{passed: boolean, detail: string}} Whether they are as they must be, and the values.
 */
function compareValues(name, javascriptValue, programText) {
    const javascriptText = renderAsProgramPrints(javascriptValue);
    const differing = DELIBERATELY_DIFFERENT_CONSTANTS[name];
    if (differing === undefined) {
        const areEqual = javascriptText === programText;
        const difference = `javascript ${javascriptText} but program ${programText}`;
        return {passed: areEqual, detail: areEqual ? javascriptText : difference};
    }
    const areAsMeant = javascriptText === String(differing.javascript) && programText === String(differing.program);
    const meaning = `javascript ${differing.javascript} and program ${differing.program} on purpose`;
    const difference = `javascript ${javascriptText} and program ${programText}, not ${meaning}`;
    return {passed: areAsMeant, detail: areAsMeant ? meaning : difference};
}

/**
 * Compares every name from either side and prints a row for each.
 *
 * @param {string} programPath - Path of the compiled sampler.
 * @returns {boolean} True when every name's two values are as they must be.
 */
function compareAll(programPath) {
    const printed = readProgramConstants(programPath);
    let everyNameAgrees = true;
    const names = new Set([...Object.keys(JAVASCRIPT_CONSTANTS), ...printed.keys()]);
    for (const name of names) {
        const inJavaScript = Object.hasOwn(JAVASCRIPT_CONSTANTS, name);
        const inProgram = printed.has(name);
        let passed = false;
        let detail;
        if (!inJavaScript)
            detail = 'the program prints it and the comparison does not list it';
        else if (!inProgram)
            detail = 'the program does not print it';
        else
            ({passed, detail} = compareValues(name, JAVASCRIPT_CONSTANTS[name], printed.get(name)));
        printRow(passed, name, detail);
        everyNameAgrees &&= passed;
    }
    print(`CONSTANT-TALLY names=${names.size}`);
    return everyNameAgrees;
}

const programPath = ARGV[0];
if (!programPath) {
    printerr('usage: gjs -m sampler-constants.js <path to resource-pulse-sampler>');
    imports.system.exit(COULD_NOT_RUN_EXIT_CODE);
}
let agrees;
try {
    agrees = compareAll(programPath);
} catch (error) {
    printerr(`cannot compare constants: ${error.message}`);
    imports.system.exit(COULD_NOT_RUN_EXIT_CODE);
}
imports.system.exit(agrees ? 0 : FAILED_EXIT_CODE);
