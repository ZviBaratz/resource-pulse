// lib/claudeSessionFiles.js: what Claude Code's session files say, read from synthetic texts; and
// service/sources/claudeSessionFiles.js: the folder listed, stat'ed and read through fakes.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as claudeSessionFiles from
    '../extensions/resource-pulse@zvibaratz.github.io/lib/claudeSessionFiles.js';
import * as sessionFilesReader from
    '../extensions/resource-pulse@zvibaratz.github.io/service/sources/claudeSessionFiles.js';
import {RateLimitedLogger} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';
import {FAKE_CLAUDE_SESSIONS_FOLDER, FAKE_HOME, sessionFilePath, sessionFileText} from './claudeSessionFileTexts.js';
import {fakeFileSystem} from './fakeFileSystem.js';

const STATUS_SINCE_MS = 1_796_200_000_123;
const START_TICKS = 4000;
const LATER_START_TICKS = 9000;
const FIRST_MTIME_USEC = 1_796_200_000_200_000;
const SECOND_MTIME_USEC = FIRST_MTIME_USEC + 10_000_000;

test('claudeSessionFiles: only a pid\'s .json file is a session file, never a key file or a temporary one', () => {
    const names = [
        '1001.json', '1001.0a1b2c.key', '1001.json.tmp', '.1001.json', 'abc.json', '0.json', '01.json', 'json',
    ];
    assertEqual(names.filter(claudeSessionFiles.isSessionFileName), ['1001.json']);
});

test('claudeSessionFiles: a session file gives its session, process, status and the time its status began', () => {
    const text = sessionFileText({pid: 1001, sessionId: 'sess-one', startTicks: START_TICKS, status: 'waiting',
        statusSinceMs: STATUS_SINCE_MS, waitingFor: 'permission prompt', cwd: '/srv/one'});
    assertEqual(claudeSessionFiles.parseSessionFile(text), {
        sessionId: 'sess-one', pid: 1001, startTimeTicks: START_TICKS, cwd: '/srv/one', status: 'waiting',
        statusSinceUsec: STATUS_SINCE_MS * 1000, waitingFor: 'permission prompt',
    });
});

test('claudeSessionFiles: what a session is waiting for is read only while it waits', () => {
    const waitingForOf = fields => claudeSessionFiles.parseSessionFile(sessionFileText({pid: 1001, sessionId: 's',
        startTicks: START_TICKS, statusSinceMs: STATUS_SINCE_MS, ...fields})).waitingFor;
    assertEqual([
        waitingForOf({status: 'waiting', waitingFor: 'input needed'}),
        waitingForOf({status: 'busy', waitingFor: 'old'}), waitingForOf({status: 'waiting'}),
        waitingForOf({status: 'waiting', waitingFor: 7}),
        waitingForOf({status: 'waiting', waitingFor: ''}),
    ], ['input needed', null, null, null, null]);
});

test('claudeSessionFiles: a file that does not parse, or lacks its session, status or process, says nothing', () => {
    const fields = {pid: 1001, sessionId: 'sess-one', startTicks: START_TICKS, status: 'idle',
        statusSinceMs: STATUS_SINCE_MS};
    const without = changes => claudeSessionFiles.parseSessionFile(
        JSON.stringify({...JSON.parse(sessionFileText(fields)), ...changes}));
    assertEqual([
        claudeSessionFiles.parseSessionFile(''), claudeSessionFiles.parseSessionFile('{"pid":1001,"sess'),
        claudeSessionFiles.parseSessionFile('[]'), without({sessionId: undefined}), without({sessionId: ''}),
        without({status: undefined}), without({status: ''}), without({pid: undefined}), without({pid: 0}),
        without({pid: '1001'}), without({procStart: undefined}), without({procStart: 'soon'}), without({procStart: ''}),
    ], new Array(13).fill(null));
});

test('claudeSessionFiles: a missing or impossible status time is not known, the rest of the file still read', () => {
    const statusSinceOf = statusUpdatedAt => claudeSessionFiles.parseSessionFile(JSON.stringify({pid: 1001,
        sessionId: 's', procStart: '4000', status: 'idle', statusUpdatedAt})).statusSinceUsec;
    const statusSinceSeconds = STATUS_SINCE_MS / 1000;
    const statusSinceUsec = STATUS_SINCE_MS * 1000;
    assertEqual([undefined, String(STATUS_SINCE_MS), -STATUS_SINCE_MS, 0, statusSinceSeconds, statusSinceUsec]
        .map(statusSinceOf), new Array(6).fill(null), 'a time in another unit is as impossible as a negative one');
    assertEqual(statusSinceOf(STATUS_SINCE_MS), statusSinceUsec);
});

test('claudeSessionFiles: a session rests since its status began, when idle, waiting, or idle with a command still ' +
    'running; a busy session, or one in a status not known here, does not rest', () => {
    const restingSinceOf = status => claudeSessionFiles.restingSinceUsecOf({status, statusSinceUsec: 5});
    assertEqual(['idle', 'shell', 'waiting', 'busy', 'compacting'].map(restingSinceOf), [5, 5, 5, null, null]);
    assertEqual([claudeSessionFiles.restingSinceUsecOf({status: 'idle', statusSinceUsec: null}),
        claudeSessionFiles.restingSinceUsecOf(null)], [null, null]);
});

/**
 * @param {object} session - One session's file: sessionFileText's fields.
 * @returns {object} The folder's reader over a fake file system holding that one file and its live process, with what a
 *     row needs to change them: `{reader, fileSystem, files, mtimesUsec, directories, loggedLines, clock}`.
 */
function readerOverOneFile(session) {
    const path = sessionFilePath(session.pid);
    const files = {[path]: sessionFileText(session)};
    const mtimesUsec = {[path]: FIRST_MTIME_USEC};
    const directories = {[FAKE_CLAUDE_SESSIONS_FOLDER]: [`${session.pid}.json`, `${session.pid}.0a1b.key`]};
    const fileSystem = fakeFileSystem({files, mtimesUsec, directories});
    const loggedLines = [];
    const clock = {nowUsec: 1_000_000_000};
    const startTicksByPid = new Map([[session.pid, session.startTicks]]);
    const startTicksReads = [];
    const reader = new sessionFilesReader.ClaudeSessionFiles({
        homeDirectory: FAKE_HOME, readFile: fileSystem.readFile, statListedFile: fileSystem.statFile,
        listDirectory: fileSystem.listDirectory,
        readProcessStartTicks: pid => {
            startTicksReads.push(pid);
            return startTicksByPid.get(pid) ?? null;
        },
        errorLog: new RateLimitedLogger({nowUsec: () => clock.nowUsec, write: line => loggedLines.push(line)}),
        monotonicUsec: () => clock.nowUsec,
    });
    return {reader, fileSystem, files, mtimesUsec, directories, loggedLines, clock, startTicksByPid, startTicksReads};
}

const IDLE_SESSION = Object.freeze({pid: 1001, sessionId: 'sess-one', startTicks: START_TICKS, status: 'idle',
    statusSinceMs: STATUS_SINCE_MS, cwd: '/srv/one'});

test('ClaudeSessionFiles: the folder is listed and its session files stat\'ed at each refresh; a file is read again ' +
    'only once its modification time changed, and a key file is neither stat\'ed nor read', () => {
    const setup = readerOverOneFile(IDLE_SESSION);
    const path = sessionFilePath(1001);
    setup.reader.refresh();
    setup.reader.refresh();
    assertEqual([setup.fileSystem.listedPaths, setup.fileSystem.statPaths, setup.fileSystem.readPaths],
        [[FAKE_CLAUDE_SESSIONS_FOLDER, FAKE_CLAUDE_SESSIONS_FOLDER], [path, path], [path]]);
    setup.files[path] = sessionFileText({...IDLE_SESSION, status: 'busy'});
    setup.mtimesUsec[path] = SECOND_MTIME_USEC;
    setup.reader.refresh();
    assertEqual([setup.fileSystem.readPaths.length, setup.reader.liveFileOf('sess-one').status], [2, 'busy']);
});

test('ClaudeSessionFiles: a file gone from the folder is forgotten, and a session its process left for another', () => {
    const setup = readerOverOneFile(IDLE_SESSION);
    const path = sessionFilePath(1001);
    setup.reader.refresh();
    setup.files[path] = sessionFileText({...IDLE_SESSION, sessionId: 'sess-cleared'});
    setup.mtimesUsec[path] = SECOND_MTIME_USEC;
    setup.reader.refresh();
    assertEqual([setup.reader.liveFileOf('sess-one'), setup.reader.liveFileOf('sess-cleared')?.pid], [null, 1001]);
    setup.directories[FAKE_CLAUDE_SESSIONS_FOLDER] = [];
    setup.reader.refresh();
    assertEqual(setup.reader.liveFileOf('sess-cleared'), null);
});

test('ClaudeSessionFiles: a file removed between the listing that names it and its stat is forgotten', () => {
    const setup = readerOverOneFile(IDLE_SESSION);
    setup.reader.refresh();
    const beforeRemoval = setup.reader.liveFileOf('sess-one')?.pid;
    delete setup.mtimesUsec[sessionFilePath(1001)];
    setup.reader.refresh();
    assertEqual([beforeRemoval, setup.reader.liveFileOf('sess-one')], [1001, null]);
});

test('ClaudeSessionFiles: a file caught half written keeps its last reading and is read again at the next refresh, ' +
    'with no line in the journal', () => {
    const setup = readerOverOneFile(IDLE_SESSION);
    const path = sessionFilePath(1001);
    setup.reader.refresh();
    setup.files[path] = '{"pid":1001,"sess';
    setup.mtimesUsec[path] = SECOND_MTIME_USEC;
    setup.reader.refresh();
    assertEqual(setup.reader.liveFileOf('sess-one').status, 'idle');
    setup.files[path] = sessionFileText({...IDLE_SESSION, status: 'busy'});
    setup.reader.refresh();
    assertEqual([setup.reader.liveFileOf('sess-one').status, setup.loggedLines], ['busy', []]);
});

test('ClaudeSessionFiles: a file that still says nothing at the second read is dropped, logged once and not read ' +
    'again until it changes', () => {
    const setup = readerOverOneFile(IDLE_SESSION);
    const path = sessionFilePath(1001);
    setup.reader.refresh();
    setup.files[path] = '{"format":"another"}';
    setup.mtimesUsec[path] = SECOND_MTIME_USEC;
    for (let refreshNumber = 0; refreshNumber < 4; refreshNumber++)
        setup.reader.refresh();
    assertEqual([setup.reader.liveFileOf('sess-one'), setup.fileSystem.readPaths.length, setup.loggedLines.length],
        [null, 3, 1]);
    assertEqual(setup.loggedLines[0].includes('1001.json'), true, setup.loggedLines[0]);
});

test('ClaudeSessionFiles: a file written again before each refresh, and saying nothing each time, is dropped and ' +
    'logged at the second', () => {
    const setup = readerOverOneFile(IDLE_SESSION);
    const path = sessionFilePath(1001);
    setup.reader.refresh();
    setup.files[path] = '{"format":"another"}';
    const statusPerRefresh = [1, 2, 3].map(writeNumber => {
        setup.mtimesUsec[path] = FIRST_MTIME_USEC + writeNumber;
        setup.reader.refresh();
        return setup.reader.liveFileOf('sess-one')?.status ?? null;
    });
    assertEqual([statusPerRefresh, setup.loggedLines.length], [['idle', null, null], 1]);
});

test('ClaudeSessionFiles: a missing folder is no session at all, logged once each time it goes missing', () => {
    const setup = readerOverOneFile(IDLE_SESSION);
    setup.reader.refresh();
    const names = setup.directories[FAKE_CLAUDE_SESSIONS_FOLDER];
    delete setup.directories[FAKE_CLAUDE_SESSIONS_FOLDER];
    const TEN_MINUTES_USEC = 600_000_000;
    for (let refreshNumber = 0; refreshNumber < 3; refreshNumber++) {
        setup.reader.refresh();
        setup.clock.nowUsec += TEN_MINUTES_USEC;
    }
    assertEqual([setup.reader.liveFileOf('sess-one'), setup.loggedLines.length], [null, 1]);
    setup.directories[FAKE_CLAUDE_SESSIONS_FOLDER] = names;
    setup.reader.refresh();
    assertEqual(setup.reader.liveFileOf('sess-one')?.status, 'idle');
    delete setup.directories[FAKE_CLAUDE_SESSIONS_FOLDER];
    setup.reader.refresh();
    assertEqual(setup.loggedLines.length, 2, 'missing again');
});

test('ClaudeSessionFiles: a file is believed only while its pid names the process that wrote it, checked once and ' +
    'then only when a read of that process failed or none was noted for PROCESS_CONFIRMATION_MAX_AGE_SECONDS', () => {
    const setup = readerOverOneFile(IDLE_SESSION);
    setup.reader.refresh();
    assertEqual([setup.reader.liveFileOf('sess-one')?.pid, setup.reader.liveFileOf('sess-one')?.pid,
        setup.startTicksReads.length], [1001, 1001, 1], 'checked once');
    const maxAgeUsec = sessionFilesReader.PROCESS_CONFIRMATION_MAX_AGE_SECONDS * 1e6;
    setup.clock.nowUsec += maxAgeUsec - 1;
    setup.reader.noteProcessRead(1001, true);
    setup.clock.nowUsec += maxAgeUsec - 1;
    setup.reader.liveFileOf('sess-one');
    assertEqual(setup.startTicksReads.length, 1, 'a read noted since stands for the check');
    setup.clock.nowUsec += 1;
    setup.reader.liveFileOf('sess-one');
    assertEqual(setup.startTicksReads.length, 2, 'too old');
    setup.startTicksByPid.set(1001, LATER_START_TICKS);
    setup.reader.noteProcessRead(1001, false);
    assertEqual([setup.reader.liveFileOf('sess-one'), setup.startTicksReads.length], [null, 3], 'the pid was reused');
    setup.reader.refresh();
    assertEqual([setup.reader.liveFileOf('sess-one'), setup.startTicksReads.length], [null, 3],
        'a process that is gone stays gone: its file is not checked again while it says the same');
});

test('ClaudeSessionFiles: a file written again by another process of the same pid is checked against that one', () => {
    const setup = readerOverOneFile(IDLE_SESSION);
    const path = sessionFilePath(1001);
    setup.reader.refresh();
    setup.reader.liveFileOf('sess-one');
    setup.files[path] = sessionFileText({...IDLE_SESSION, startTicks: LATER_START_TICKS});
    setup.mtimesUsec[path] = SECOND_MTIME_USEC;
    setup.reader.refresh();
    assertEqual(setup.reader.liveFileOf('sess-one'), null, 'the process of that pid is still the first one');
    setup.startTicksByPid.set(1001, LATER_START_TICKS);
    setup.mtimesUsec[path] = SECOND_MTIME_USEC + 1;
    setup.reader.refresh();
    assertEqual(setup.reader.liveFileOf('sess-one')?.startTimeTicks, LATER_START_TICKS);
});

test('ClaudeSessionFiles: a process is forgotten with its file, so one listed again is checked again', () => {
    const setup = readerOverOneFile(IDLE_SESSION);
    const names = setup.directories[FAKE_CLAUDE_SESSIONS_FOLDER];
    for (const namesListed of [names, [], names]) {
        setup.directories[FAKE_CLAUDE_SESSIONS_FOLDER] = namesListed;
        setup.reader.refresh();
        setup.reader.liveFileOf('sess-one');
    }
    assertEqual(setup.startTicksReads, [1001, 1001]);
});

test('ClaudeSessionFiles: of a session\'s two files, the one whose process lives is taken, as after a crash and a ' +
    'resume; with both alive neither is, since the session id does not tell them apart', () => {
    const setup = readerOverOneFile({...IDLE_SESSION, status: 'waiting'});
    const resumedPath = sessionFilePath(2002);
    setup.files[resumedPath] = sessionFileText({...IDLE_SESSION, pid: 2002, startTicks: LATER_START_TICKS,
        status: 'busy', statusSinceMs: STATUS_SINCE_MS + 1});
    setup.mtimesUsec[resumedPath] = FIRST_MTIME_USEC;
    setup.directories[FAKE_CLAUDE_SESSIONS_FOLDER] = ['1001.json', '2002.json'];
    setup.startTicksByPid.set(2002, LATER_START_TICKS);
    setup.reader.refresh();
    const withBothAlive = setup.reader.liveFileOf('sess-one');
    // Its memory is not read while neither file is given, so nothing but liveFileOf can find that it exited.
    setup.startTicksByPid.delete(1001);
    assertEqual([withBothAlive, setup.reader.liveFileOf('sess-one')?.pid], [null, 2002]);
});
