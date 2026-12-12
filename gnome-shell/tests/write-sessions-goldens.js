// Writes the sessions model's golden files: each case's inputs, and the text the JavaScript gives for them. The cases
// copy the inputs of claudeSessionFiles.test.js and sessionStateHistory.test.js here, of sessions.test.js in
// sessionsSourceGolden.js and of nameGuard.test.js in nameGuardGolden.js (a row added to a test needs its case added
// too), with cases beyond them: texts that pin where JSON.parse and the compiled sampler's JSON reader could differ,
// file names that pin the name's pattern, and runs of samples that pin the history's order. The sampler's port of those
// modules (resource-pulse-sampler/src/sessions/) is held to them byte for byte by
// resource-pulse-sampler/tests/sessions_golden.rs, and scripts/test-resource-pulse-sampler.sh writes them again and
// fails on any difference, so the JavaScript and the committed files cannot drift apart.
// gnome-shell/tests/golden/README.md says what each file holds.
//   gjs -m gnome-shell/tests/write-sessions-goldens.js <directory to write into>
// Exit 1, with the error, when a file would hold the shape of a credential; exit 2 when it could not write.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as claudeSessionFiles from '../extensions/resource-pulse@zvibaratz.github.io/lib/claudeSessionFiles.js';
import * as sessionStateHistory from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionStateHistory.js';
import {sessionFileText} from './claudeSessionFileTexts.js';
import {nameGuardGolden} from './nameGuardGolden.js';
import {isCommittable} from './secretShapeSamples.js';
import {sessionsSourceGolden} from './sessionsSourceGolden.js';

const COULD_NOT_WRITE_EXIT_CODE = 2;
/** How the files are laid out: indented JSON with two spaces and a final newline, so a diff shows what changed. */
const JSON_INDENT_SPACES = 2;
/** Matches each UTF-16 unit the files hold as an escape: all but printable ASCII and the indentation's line ends. */
const ESCAPED_UNIT_PATTERN = /[^\n -~]/g;
const UNICODE_ESCAPE_DIGITS = 4;

// claudeSessionFiles.test.js's inputs.
const STATUS_SINCE_MS = 1_796_200_000_123;
const START_TICKS = 4000;
/** The fields of the test's idle session file. */
const IDLE_SESSION_FIELDS = Object.freeze({pid: 1001, sessionId: 'sess-one', startTicks: START_TICKS, status: 'idle',
    statusSinceMs: STATUS_SINCE_MS});

// sessionStateHistory.test.js's inputs.
const MINUTE_USEC = 60e6;
const FIRST_MINUTE = 29_000_000;
const KEY_A = '["p1","s1"]';
const KEY_B = '["p2","s2"]';
const CELLS_PER_HOUR = 60;
const UNBUILDABLE_GAP_MINUTES = 2 ** 40;

/**
 * @param {object} changes - Fields to set on the test's idle session file; an undefined one is left out.
 * @returns {string} The file's text.
 */
function idleFileTextWith(changes) {
    return JSON.stringify({...JSON.parse(sessionFileText(IDLE_SESSION_FIELDS)), ...changes});
}

/**
 * @param {*} statusUpdatedAt - The file's statusUpdatedAt; undefined leaves it out.
 * @returns {string} A file with only the fields the reader needs, and that time.
 */
function fileTextWithStatusTime(statusUpdatedAt) {
    return JSON.stringify({pid: 1001, sessionId: 's', procStart: '4000', status: 'idle', statusUpdatedAt});
}

/**
 * @returns {string[]} Every session file text the rows of claudeSessionFiles.test.js parse, and the texts beyond them
 *     (rawSessionFileTexts).
 */
function sessionFileTexts() {
    const waitingFields = {pid: 1001, sessionId: 's', startTicks: START_TICKS, statusSinceMs: STATUS_SINCE_MS};
    return [
        sessionFileText({pid: 1001, sessionId: 'sess-one', startTicks: START_TICKS, status: 'waiting',
            statusSinceMs: STATUS_SINCE_MS, waitingFor: 'permission prompt', cwd: '/srv/one'}),
        sessionFileText({...waitingFields, status: 'waiting', waitingFor: 'input needed'}),
        sessionFileText({...waitingFields, status: 'busy', waitingFor: 'old'}),
        sessionFileText({...waitingFields, status: 'waiting'}),
        sessionFileText({...waitingFields, status: 'waiting', waitingFor: 7}),
        sessionFileText({...waitingFields, status: 'waiting', waitingFor: ''}),
        '', '{"pid":1001,"sess', '[]', '{"format":"another"}',
        ...[
            {sessionId: undefined}, {sessionId: ''}, {status: undefined}, {status: ''}, {pid: undefined}, {pid: 0},
            {pid: '1001'}, {procStart: undefined}, {procStart: 'soon'}, {procStart: ''},
        ].map(idleFileTextWith),
        ...[undefined, String(STATUS_SINCE_MS), -STATUS_SINCE_MS, 0, STATUS_SINCE_MS / 1000, STATUS_SINCE_MS * 1000,
            STATUS_SINCE_MS].map(fileTextWithStatusTime),
        ...['idle', 'shell', 'waiting', 'busy', 'compacting'].map(status => idleFileTextWith({status})),
        idleFileTextWith({statusUpdatedAt: undefined}),
        sessionFileText({...IDLE_SESSION_FIELDS, startTicks: 9000, pid: 2002, status: 'busy',
            statusSinceMs: STATUS_SINCE_MS + 1}),
        ...rawSessionFileTexts(),
    ];
}

/**
 * @returns {string[]} Texts JSON.stringify would not write, each where JSON.parse and the sampler's reader could
 *     differ: a name given twice, number spellings, whitespace, the ends of the status times, values of another type,
 *     and what a field nobody reads may hold.
 */
function rawSessionFileTexts() {
    const required = '"pid":1001,"sessionId":"s","procStart":"4000","status":"idle"';
    const nestedList = `${'['.repeat(200)}${']'.repeat(200)}`;
    return [
        '{"pid":1001,"sessionId":"a","sessionId":5,"procStart":"4000","status":"idle"}',
        '{"pid":1001,"sessionId":5,"sessionId":"a","procStart":"4000","status":"idle"}',
        '{"pid":1001.0,"sessionId":"s","procStart":"4000","status":"idle"}',
        '{"pid":1.001e3,"sessionId":"s","procStart":"4000","status":"idle"}',
        '{"pid":4294967295,"sessionId":"s","procStart":"4000","status":"idle"}',
        '\n { "pid" : 1001 ,\r\n\t"sessionId":"s", "procStart":"4000", "status":"idle" }\n',
        '{"pid":1001,"sessionId":"s","procStart":"0004000","status":"idle"}',
        '{"pid":1001,"sessionId":"s","procStart":"4000 ","status":"idle"}',
        ...['1e12', '999999999999.9', '9999999999999', '1e13', '1796200000123.456'].map(statusUpdatedAt =>
            `{${required},"statusUpdatedAt":${statusUpdatedAt}}`),
        '{"pid":[1001],"sessionId":"s","procStart":"4000","status":"idle"}',
        '{"pid":1001,"sessionId":{"value":"s"},"procStart":"4000","status":"idle"}',
        `{${required},"cwd":{"path":"/srv"},"statusUpdatedAt":"1796200000123"}`,
        '{"pid":1001,"sessionId":"s","procStart":"4000","status":"waiting","waitingFor":["permission prompt"]}',
        `{${required},"name":"\\ud800","skipped":1e400,"nested":${nestedList}}`,
        `{${required}} `,
        `{${required}},`,
    ];
}

/**
 * @returns {object} The session files' golden: each name and whether it is a session file, and each text and what
 *     parseSessionFile, isSessionFileWaiting and restingSinceUsecOf give for it, as JSON text.
 */
function claudeSessionFilesGolden() {
    const names = ['1001.json', '1001.0a1b2c.key', '1001.json.tmp', '.1001.json', 'abc.json', '0.json', '01.json',
        'json', '2002.json', '1001.0a1b.key',
        // Beyond the tests: a name's end is the text's end, its digits are ASCII, and it has at least one.
        '1.json\n', '\uff11.json', '.json'];
    return {
        description: 'lib/claudeSessionFiles.js: which folder entries are session files, and what each text says',
        fileNames: names.map(name => ({name, outputText: JSON.stringify(claudeSessionFiles.isSessionFileName(name))})),
        files: sessionFileTexts().map(text => {
            const reading = claudeSessionFiles.parseSessionFile(text);
            return {text, outputText: JSON.stringify({
                reading,
                isWaiting: claudeSessionFiles.isSessionFileWaiting(reading),
                restingSinceUsec: claudeSessionFiles.restingSinceUsecOf(reading),
            })};
        }),
    };
}

/**
 * @param {Array<[number, Object<string, string|null>]>} samples - Each sample's minute and each session's state;
 *     null stands for a state that is not text.
 * @returns {{samples: Array, outputText: string}} The samples, and the letters by session key after the last, as the
 *     JSON text of a list of [key, letters] pairs in the history's order.
 */
function stateHistoryCase(samples) {
    const history = new sessionStateHistory.SessionStateHistory();
    for (const [minuteIndex, stateBySessionKey] of samples) {
        const states = Object.entries(stateBySessionKey).map(([key, state]) => [key, state ?? undefined]);
        history.record(minuteIndex, new Map(states));
    }
    return {
        samples: samples.map(([minuteIndex, stateBySessionKey]) => [minuteIndex, Object.entries(stateBySessionKey)]),
        outputText: JSON.stringify([...history.lettersBySessionKey()]),
    };
}

/**
 * @returns {object} The state history's golden: each test's samples, and two runs beyond them, with the letters after
 *     them; and each minute.
 */
function sessionStateHistoryGolden() {
    const hourOfSamples = Array.from({length: CELLS_PER_HOUR + 1},
        (_, offset) => [FIRST_MINUTE + offset, {[KEY_A]: offset === 0 ? 'blocked' : 'working'}]);
    return {
        description: 'lib/sessionStateHistory.js: the letters each run of samples leaves, and each time\'s minute',
        histories: [
            [[FIRST_MINUTE, {[KEY_A]: 'working'}]],
            [[FIRST_MINUTE, {[KEY_A]: 'working'}], [FIRST_MINUTE, {[KEY_A]: 'blocked'}]],
            [[FIRST_MINUTE, {[KEY_A]: 'working'}], [FIRST_MINUTE + 1, {[KEY_A]: 'done'}]],
            [[FIRST_MINUTE, {[KEY_A]: 'working'}], [FIRST_MINUTE + 4, {[KEY_A]: 'idle'}]],
            hourOfSamples,
            [[FIRST_MINUTE, {[KEY_A]: 'idle'}], [FIRST_MINUTE + 1, {[KEY_A]: 'working'}],
                [FIRST_MINUTE + 1 + 500, {[KEY_A]: 'done'}]],
            [[FIRST_MINUTE, {[KEY_A]: 'working'}], [FIRST_MINUTE + UNBUILDABLE_GAP_MINUTES, {[KEY_A]: 'done'}]],
            [[FIRST_MINUTE, {[KEY_A]: 'working', [KEY_B]: 'idle'}], [FIRST_MINUTE + 1, {[KEY_B]: 'idle'}],
                [FIRST_MINUTE + 2, {[KEY_A]: 'blocked', [KEY_B]: 'idle'}]],
            [[FIRST_MINUTE, {[KEY_A]: 'working'}], [FIRST_MINUTE + 1, {[KEY_A]: 'idle'}],
                [FIRST_MINUTE - 30, {[KEY_A]: 'blocked'}], [FIRST_MINUTE + 2, {[KEY_A]: 'done'}]],
            [[FIRST_MINUTE, {a: 'working', b: 'blocked', c: 'idle', d: 'done', e: 'unknown', f: 'asleep', g: null}]],
            [[FIRST_MINUTE, {[KEY_A]: 'working', [KEY_B]: 'idle'}],
                [FIRST_MINUTE + 1, {[KEY_A]: 'blocked', [KEY_B]: 'idle'}],
                [FIRST_MINUTE + 1, {[KEY_A]: 'working', [KEY_B]: 'idle'}]],
            // Beyond the tests: sessions kept stay in the history's order, whatever the sample's, and a new one comes
            // after them.
            [[FIRST_MINUTE, {[KEY_A]: 'working', [KEY_B]: 'idle'}],
                [FIRST_MINUTE + 1, {[KEY_B]: 'done', [KEY_A]: 'idle'}]],
            [[FIRST_MINUTE, {[KEY_A]: 'working'}], [FIRST_MINUTE + 1, {c: 'blocked', [KEY_A]: 'idle'}]],
        ].map(stateHistoryCase),
        minutes: [0, MINUTE_USEC - 1, MINUTE_USEC, FIRST_MINUTE * MINUTE_USEC + 59e6].map(usec =>
            ({usec, outputText: JSON.stringify(sessionStateHistory.minuteIndexOfUsec(usec))})),
    };
}

/** Each golden file's name, and what writes it. */
const GOLDENS_BY_FILE_NAME = {
    'claude-session-files.json': claudeSessionFilesGolden,
    'name-guard.json': nameGuardGolden,
    'session-state-history.json': sessionStateHistoryGolden,
    'sessions-source.json': sessionsSourceGolden,
};

/**
 * @param {object} golden - A golden file's content.
 * @returns {string} The file's text: indented JSON in printable ASCII, so no file holds a character nobody can see.
 */
function goldenFileText(golden) {
    const escapeOf = unit => `\\u${unit.charCodeAt(0).toString(16).padStart(UNICODE_ESCAPE_DIGITS, '0')}`;
    const jsonText = JSON.stringify(golden, null, JSON_INDENT_SPACES);
    return `${jsonText.replace(ESCAPED_UNIT_PATTERN, escapeOf)}\n`;
}

/**
 * Writes every golden file into a directory.
 *
 * @param {string} directoryPath - The directory; made when missing.
 * @returns {void}
 * @throws {Error} When a file would hold the shape of a credential.
 */
function writeGoldens(directoryPath) {
    GLib.mkdir_with_parents(directoryPath, 0o755);
    for (const [fileName, buildGolden] of Object.entries(GOLDENS_BY_FILE_NAME)) {
        const text = goldenFileText(buildGolden());
        if (!isCommittable(text))
            throw new Error(`${fileName} would hold the shape of a credential: write that text as its pieces`);
        const file = Gio.File.new_for_path(GLib.build_filenamev([directoryPath, fileName]));
        file.replace_contents(new TextEncoder().encode(text), null, false, Gio.FileCreateFlags.NONE, null);
    }
}

const [directoryPath] = ARGV;
if (directoryPath === undefined) {
    printerr('usage: gjs -m write-sessions-goldens.js <directory to write into>');
    imports.system.exit(COULD_NOT_WRITE_EXIT_CODE);
}
try {
    writeGoldens(directoryPath);
} catch (error) {
    if (!(error instanceof GLib.Error))
        throw error;
    printerr(`write-sessions-goldens: ${error.message}`);
    imports.system.exit(COULD_NOT_WRITE_EXIT_CODE);
}
