// lib/sessions.js: the pure session rows, from a synthetic herdr snapshot and process facts.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as sessions from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessions.js';
import * as cockpitProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import * as agentsTrack from '../extensions/resource-pulse@zvibaratz.github.io/lib/agentsTrack.js';

const FIXTURE_DIRECTORY_URI = GLib.uri_resolve_relative(import.meta.url, 'fixtures/cockpit/', GLib.UriFlags.NONE);
const [FIXTURE_DIRECTORY] = GLib.filename_from_uri(FIXTURE_DIRECTORY_URI);
/** The rows' now: ten digits of whole seconds, as a need_since value is, so the fixture's need_since is 900 s before it. */
const NOW_SECONDS = 1_796_200_000;
const NOW_USEC = NOW_SECONDS * 1e6;
const SAMPLED_AT_USEC = NOW_USEC;
const INTERVAL_SECONDS = 5;
const BYTES_PER_GIB = 1024 ** 3;
const SECONDS_TO_USEC = 1e6;
/** How far the fixture's need_since (on the idle agent, Reports) is before NOW_SECONDS. */
const FIXTURE_NEED_SINCE_AGE_SECONDS = 900;
const SECONDS_PER_DAY = 86_400;
const REDACTED = '—';

/**
 * @param {string} relativePath - A path under gnome-shell/tests/fixtures/cockpit.
 * @returns {string} The file's text.
 */
function readFixture(relativePath) {
    const path = GLib.build_filenamev([FIXTURE_DIRECTORY, relativePath]);
    const [, contentBytes] = Gio.File.new_for_path(path).load_contents(null);
    return new TextDecoder().decode(contentBytes);
}

/**
 * @returns {object} The inputs of buildSessionsSource, built from the fixtures: five claude agents (working, blocked
 *     and idle, each named by its workspace label; done, named by its cwd; unknown, whose process vanished) and one
 *     codex agent. Memory falls 2, 1, 0.75, 0.25 GiB in that order (sum 4 GiB), null for the last. Each claude
 *     agent's state history ends in its state; the unknown one's is a single minute. The idle agent (Reports) carries
 *     need_since, FIXTURE_NEED_SINCE_AGE_SECONDS before now, and an ask; no other agent carries either.
 */
function fixtureInputs() {
    const snapshot = JSON.parse(readFixture('herdr-snapshot.json')).result.snapshot;
    const secondsAgo = seconds => NOW_USEC - seconds * SECONDS_TO_USEC;
    return {
        agents: snapshot.agents,
        // The real reader, so the fixture is held to herdr's live shape (workspaces keyed by `workspace_id`).
        workspaceLabelsById: sessions.workspaceLabelsByIdFromSnapshot(snapshot),
        transcriptMtimeUsecBySessionId: {
            'sess-aaa': secondsAgo(5), 'sess-bbb': secondsAgo(600), 'sess-ccc': secondsAgo(7200),
            'sess-ddd': secondsAgo(90_000),
        },
        processInfoByPaneId: {p_5: {pid: 4242, startedAtUsec: secondsAgo(300)}},
        memoryBytesByPaneId: {
            p_1: 2 * BYTES_PER_GIB, p_2: BYTES_PER_GIB, p_3: 0.75 * BYTES_PER_GIB, p_4: 0.25 * BYTES_PER_GIB, p_5: null,
        },
        stateHistoryBySessionKey: new Map([
            ['["p_1","sess-aaa"]', 'iiwww'], ['["p_2","sess-bbb"]', 'wwwbb'], ['["p_3","sess-ccc"]', 'ddiii'],
            ['["p_4","sess-ddd"]', 'wwddd'], ['["p_5","sess-eee"]', 'u'],
        ]),
        nowUsec: NOW_USEC,
        sampledAtUsec: SAMPLED_AT_USEC,
        intervalSeconds: INTERVAL_SECONDS,
        herdrRunning: true,
    };
}

test('sessions: herdr statuses map one-to-one and anything else is unknown', () => {
    for (const status of ['working', 'blocked', 'idle', 'done'])
        assertEqual(sessions.sessionStateFromAgentStatus(status), status);
    assertEqual(sessions.sessionStateFromAgentStatus(undefined), 'unknown');
    assertEqual(sessions.sessionStateFromAgentStatus('Working'), 'unknown');
});
test('sessions: the name falls through the workspace label, then the cwd; a rejected pick is the dash', () => {
    assertEqual(sessions.displayNameForSession({workspaceLabel: 'L', cwd: '/x/y'}), 'L');
    assertEqual(sessions.displayNameForSession({workspaceLabel: null, cwd: '/x/y'}), 'y');
    assertEqual(sessions.displayNameForSession({workspaceLabel: '', cwd: '/x/y'}), 'y');
    assertEqual(sessions.displayNameForSession({workspaceLabel: 'ghp_' + 'A'.repeat(36), cwd: '/x/y'}), '—');
});
test('sessions: the name is the dash when nothing names the session', () => {
    assertEqual(sessions.displayNameForSession({workspaceLabel: null, cwd: null}), '—');
    assertEqual(sessions.displayNameForSession({workspaceLabel: '', cwd: '/'}), '—');
});
test('sessions: idle age prefers the transcript and flags the process age', () => {
    assertEqual(sessions.idleAgeForSession({transcriptMtimeUsec: 90e6, processStartedAtUsec: 10e6, nowUsec: 100e6}), {idleSeconds: 10, idleFromProcessAge: false});
    assertEqual(sessions.idleAgeForSession({transcriptMtimeUsec: null, processStartedAtUsec: 10e6, nowUsec: 100e6}), {idleSeconds: 90, idleFromProcessAge: true});
    assertEqual(sessions.idleAgeForSession({transcriptMtimeUsec: null, processStartedAtUsec: null, nowUsec: 100e6}), {idleSeconds: null, idleFromProcessAge: false});
});
test('sessions: idle age rounds down to whole seconds and never goes negative', () => {
    assertEqual(sessions.idleAgeForSession({transcriptMtimeUsec: 98.6e6, processStartedAtUsec: null, nowUsec: 100e6}).idleSeconds, 1);
    assertEqual(sessions.idleAgeForSession({transcriptMtimeUsec: 101e6, processStartedAtUsec: null, nowUsec: 100e6}).idleSeconds, 0);
});
test('sessions: the transcript path mangles the cwd as Claude Code names its project directories', () => {
    assertEqual(sessions.transcriptPathCandidates({cwd: '/home/u/project', sessionId: 'abc', homeDirectory: '/home/u'})[0],
        '/home/u/.claude/projects/-home-u-project/abc.jsonl');
});
test('sessions: the transcript candidates end with the two roots the IO layer globs under', () => {
    assertEqual(sessions.transcriptPathCandidates({cwd: '/home/u/x', sessionId: 'abc', homeDirectory: '/home/u'}), [
        '/home/u/.claude/projects/-home-u-x/abc.jsonl', '/home/u/.claude/projects', '/home/u/.clauth/profiles',
    ]);
    assertEqual(sessions.transcriptPathCandidates({cwd: null, sessionId: 'abc', homeDirectory: '/home/u'}), []);
    assertEqual(sessions.transcriptPathCandidates({cwd: '/x', sessionId: null, homeDirectory: '/home/u'}), []);
});
test('sessions: memory is VmRSS plus VmSwap in bytes, null without VmRSS', () => {
    assertEqual(sessions.memoryBytesFromProcStatus(readFixture('proc-status-claude.txt')), (3_100_000 + 200_000) * 1024);
    assertEqual(sessions.memoryBytesFromProcStatus('Name:\tclaude\n'), null);
});
test('sessions: memory without VmSwap is VmRSS alone', () => {
    assertEqual(sessions.memoryBytesFromProcStatus('VmRSS:\t 100 kB\n'), 100 * 1024);
});
test('sessions: the source lists claude agents only, largest memory first, with counts and a total', () => {
    const source = sessions.buildSessionsSource(fixtureInputs());
    assertEqual(source.rows.map(r => r.state), ['working', 'blocked', 'idle', 'done', 'unknown']);
    assertEqual(source.counts, {working: 1, blocked: 1, idle: 1, done: 1, unknown: 1});
    assertEqual(source.rows.at(-1).memoryBytes, null);           // the process vanished: kept, null
    assertEqual(source.rows.at(-1).idleFromProcessAge, true);
    assertEqual(source.totalMemoryBytes, 4 * 1024 ** 3);
});
test('sessions: a row carries its names, ids, idle age, account and context percent', () => {
    const source = sessions.buildSessionsSource(fixtureInputs());
    assertEqual(source.rows.map(r => r.name), ['Home sync', 'Fix it', 'Reports', 'notes', 'ghost']);
    assertEqual(source.rows[0], {
        id: 'w_1:p_1', name: 'Home sync', state: 'working', idleSeconds: 5, idleFromProcessAge: false,
        memoryBytes: 2 * BYTES_PER_GIB, workspaceId: 'w_1', paneId: 'p_1', account: 'account-a', contextPercent: 62,
        stateHistory: 'iiwww', isWaitingOnYou: false, waitedSeconds: null, ask: null,
    });
    assertEqual(source.rows.map(r => r.contextPercent), [62, 80, 95, null, null]);
    assertEqual(source.rows.map(r => r.account), ['account-a', 'account-b', 'account-c', null, null]);
    assertEqual(source.rows.at(-1).idleSeconds, 300);
    assertEqual([source.sampledAtUsec, source.intervalSeconds, source.herdrRunning], [SAMPLED_AT_USEC, INTERVAL_SECONDS, true]);
});
test('sessions: the id falls back to the pane id, then the session id', () => {
    const [agent] = fixtureInputs().agents;
    const idFor = changes => sessions.buildSessionsSource({...fixtureInputs(), agents: [{...agent, ...changes}]}).rows[0].id;
    assertEqual(idFor({workspace_id: undefined}), 'p_1');
    assertEqual(idFor({workspace_id: undefined, pane_id: undefined}), 'sess-aaa');
});
test('sessions: rows with no known memory sort last, by name', () => {
    const inputs = fixtureInputs();
    inputs.memoryBytesByPaneId = {p_1: null, p_2: null, p_3: 5, p_4: null, p_5: null};
    assertEqual(sessions.buildSessionsSource(inputs).rows.map(r => r.name), ['Reports', 'Fix it', 'Home sync', 'ghost', 'notes']);
});
test('sessions: a secret-shaped account is published as the dash', () => {
    const inputs = fixtureInputs();
    inputs.agents[0].tokens.acct = 'ghp_' + 'A'.repeat(36);
    assertEqual(sessions.buildSessionsSource(inputs).rows[0].account, '—');
});
test('sessions: every row passes the protocol reader unchanged', () => {
    const source = sessions.buildSessionsSource(fixtureInputs());
    assertEqual(cockpitProtocol.parseSessionsSource(JSON.parse(JSON.stringify(source))), source);
});
test('sessions: each row carries the state history of its pane and Claude session; a row with none reads null', () => {
    const inputs = fixtureInputs();
    inputs.stateHistoryBySessionKey.delete('["p_4","sess-ddd"]');
    const historyByName = Object.fromEntries(
        sessions.buildSessionsSource(inputs).rows.map(row => [row.name, row.stateHistory]));
    const {stateHistoryBySessionKey: _histories, ...inputsWithoutHistories} = fixtureInputs();
    assertEqual({historyByName, withoutHistories: sessions.buildSessionsSource(inputsWithoutHistories).rows
        .map(row => row.stateHistory)}, {
        historyByName: {'Home sync': 'iiwww', 'Fix it': 'wwwbb', 'Reports': 'ddiii', 'notes': null, 'ghost': 'u'},
        withoutHistories: [null, null, null, null, null],
    });
});
test('sessions: a session\'s key pairs its pane and its Claude session id: a Claude restarted in its pane is a new ' +
    'key, while its row\'s id stays the pane\'s', () => {
    const [agent] = fixtureInputs().agents;
    const restartedAgent = {...agent, agent_session: {value: 'sess-new'}};
    const rowIdOf = someAgent => sessions.buildSessionsSource({...fixtureInputs(), agents: [someAgent]}).rows[0].id;
    assertEqual({
        key: sessions.sessionKeyOf(agent),
        restartedKey: sessions.sessionKeyOf(restartedAgent),
        noSessionKey: sessions.sessionKeyOf({pane_id: 'p_1'}),
        rowIds: [rowIdOf(agent), rowIdOf(restartedAgent)],
    }, {
        key: '["p_1","sess-aaa"]',
        restartedKey: '["p_1","sess-new"]',
        noSessionKey: '["p_1",null]',
        rowIds: ['w_1:p_1', 'w_1:p_1'],
    });
});

/**
 * @param {string} paneId - The pane of the fixture's agent to change.
 * @param {Object<string, *>} tokenChanges - Tokens to set on that agent; undefined removes one.
 * @returns {object} The sessions source built from the fixture with those tokens.
 */
function sourceWithAgentTokens(paneId, tokenChanges) {
    const inputs = fixtureInputs();
    const changedAgent = inputs.agents.find(agent => agent.pane_id === paneId);
    for (const [tokenName, value] of Object.entries(tokenChanges)) {
        if (value === undefined)
            delete changedAgent.tokens[tokenName];
        else
            changedAgent.tokens[tokenName] = value;
    }
    return sessions.buildSessionsSource(inputs);
}

/**
 * @param {Object<string, *>} tokenChanges - Tokens to set on the fixture's idle agent (Reports); undefined removes one.
 * @returns {object} Reports' row, built from the fixture with those tokens.
 */
function reportsRowWithTokens(tokenChanges) {
    return sourceWithAgentTokens('p_3', tokenChanges).rows.find(row => row.name === 'Reports');
}

/**
 * @param {object} row - A session row.
 * @returns {Array<*>} Its waiting facts: whether it waits on you, for how long, and its ask.
 */
function waitingFactsOf(row) {
    return [row.isWaitingOnYou, row.waitedSeconds, row.ask];
}

test('sessions: an idle session whose pane carries need_since waits on you, its wait counted from need_since, and ' +
    'is counted among the sessions waiting; its state stays idle and its ask is published without its marker', () => {
    const source = sessions.buildSessionsSource(fixtureInputs());
    const reports = source.rows.find(row => row.name === 'Reports');
    assertEqual({state: reports.state, facts: waitingFactsOf(reports), waitingCount: source.waitingCount,
        counts: source.counts}, {state: 'idle', facts: [true, FIXTURE_NEED_SINCE_AGE_SECONDS, 'Pick A or B?'],
        waitingCount: 2, counts: {working: 1, blocked: 1, idle: 1, done: 1, unknown: 1}});
});
test('sessions: a blocked session without need_since still waits on you, with no wait read from need_since (a reader ' +
    'takes its idle age); a session neither blocked nor carrying need_since waits on nobody, with no wait and no ask',
() =>
    assertEqual(Object.fromEntries(sessions.buildSessionsSource(fixtureInputs()).rows
        .map(row => [row.name, waitingFactsOf(row)])), {
        'Home sync': [false, null, null], 'Fix it': [true, null, null],
        'Reports': [true, FIXTURE_NEED_SINCE_AGE_SECONDS, 'Pick A or B?'], 'notes': [false, null, null],
        'ghost': [false, null, null],
    }));
test('sessions: with no need_since on any pane, as from a publisher older than the token, the sessions waiting are ' +
    'the blocked ones, no wait read, and their count is the blocked count', () => {
    const inputs = fixtureInputs();
    for (const agent of inputs.agents) {
        delete agent.tokens.need_since;
        delete agent.tokens.ask;
    }
    const source = sessions.buildSessionsSource(inputs);
    assertEqual({waiting: source.rows.filter(row => row.isWaitingOnYou).map(row => [row.state, row.waitedSeconds]),
        waitingCount: source.waitingCount, blockedCount: source.counts.blocked},
    {waiting: [['blocked', null]], waitingCount: 1, blockedCount: 1});
});
test('sessions: a need_since value that is not ten digits of seconds, more than 120 s after now or more than 7 days ' +
    'before it still counts the session as waiting, with no wait read (a reader takes its idle age); an empty one ' +
    'does not count it', () => {
    const unreadableValues = ['17961991', '179619910x', ' 1796199100', '1796199100.5', String(NOW_SECONDS + 121),
        String(NOW_SECONDS - 7 * SECONDS_PER_DAY - 1)];
    assertEqual({
        unreadable: unreadableValues.map(needSince => waitingFactsOf(reportsRowWithTokens({need_since: needSince,
            ask: undefined}))),
        oldestRead: reportsRowWithTokens({need_since: String(NOW_SECONDS - 7 * SECONDS_PER_DAY)}).waitedSeconds,
        empty: waitingFactsOf(reportsRowWithTokens({need_since: '', ask: undefined})),
        notText: waitingFactsOf(reportsRowWithTokens({need_since: NOW_SECONDS - 60, ask: undefined})),
    }, {
        unreadable: unreadableValues.map(() => [true, null, null]),
        oldestRead: 7 * SECONDS_PER_DAY,
        empty: [false, null, null],
        notText: [false, null, null],
    });
});
test('sessions: a need_since of whitespace alone is not empty, so it counts the session as waiting, with no wait ' +
    'read (a reader takes its idle age) and its ask published', () =>
    assertEqual([' ', '\t', '   '].map(needSince => waitingFactsOf(reportsRowWithTokens({need_since: needSince}))),
        [' ', '\t', '   '].map(() => [true, null, 'Pick A or B?'])));
test('sessions: an ask is published only while its pane carries need_since: a blocked session with an ask left from ' +
    'an earlier question, an idle one whose need_since is gone, and one whose need_since is empty publish none', () => {
    const blockedSource = sourceWithAgentTokens('p_2', {ask: '\u25b8 Pick A or B?'});
    const blockedRow = blockedSource.rows.find(row => row.name === 'Fix it');
    assertEqual({
        blockedLeftOver: waitingFactsOf(blockedRow),
        idleAnswered: waitingFactsOf(reportsRowWithTokens({need_since: undefined})),
        idleEmpty: waitingFactsOf(reportsRowWithTokens({need_since: ''})),
    }, {blockedLeftOver: [true, null, null], idleAnswered: [false, null, null], idleEmpty: [false, null, null]});
});
test('sessions: a working session whose pane carries need_since waits on you, its state staying working, and the ' +
    'agents track counts it both working and waiting', () => {
    const source = sourceWithAgentTokens('p_1', {need_since: String(NOW_SECONDS - 90), ask: 'Ship it?'});
    const homeSync = source.rows.find(row => row.name === 'Home sync');
    const reading = agentsTrack.sessionsReading(source);
    assertEqual({state: homeSync.state, facts: waitingFactsOf(homeSync), workingCount: reading.workingCount,
        isAmongWaiting: reading.blockedSessionKeys.includes(homeSync.id)},
    {state: 'working', facts: [true, 90, 'Ship it?'], workingCount: 1, isAmongWaiting: true});
});
test('sessions: a need_since up to 120 s after now (the publisher\'s clock ahead of ours) is a wait of 0 s, never a ' +
    'negative one', () =>
    assertEqual([60, 120].map(secondsAhead =>
        reportsRowWithTokens({need_since: String(NOW_SECONDS + secondsAhead)}).waitedSeconds), [0, 0]));
test('sessions: an ask is cut at 48 characters, counted in characters, with an ellipsis; only a leading marker is ' +
    'stripped, before the cut; an ask with no text, or not text, or none, publishes null', () =>
    assertEqual([
        'x'.repeat(48), 'x'.repeat(49), '😀'.repeat(49), `▸ ${'y'.repeat(48)}`, 'Pick A', 'a ▸ b', '▸ ', '', 42,
        undefined,
    ].map(ask => reportsRowWithTokens({ask}).ask), [
        'x'.repeat(48), `${'x'.repeat(47)}…`, `${'😀'.repeat(47)}…`, 'y'.repeat(48), 'Pick A', 'a ▸ b', null, null,
        null, null,
    ]));
test('sessions: an ask with a secret shape, anywhere in it and past the cut too, or with a control character, is ' +
    'published whole as the dash', () => {
    const secret = 'ghp_' + 'A1'.repeat(18);
    assertEqual([`▸ Use ${secret}?`, `${'x'.repeat(50)} ${secret}`, 'a\u001bb', '▸ a\u007fb']
        .map(ask => reportsRowWithTokens({ask}).ask), [REDACTED, REDACTED, REDACTED, REDACTED]);
});
test('sessions: a minute of the state history records the waiting letter for a session waiting on you by either ' +
    'half, and every other session\'s own state', () =>
    assertEqual(fixtureInputs().agents.filter(agent => agent.agent === 'claude')
        .map(agent => sessions.historyStateOfAgent(agent, null)),
    ['working', 'blocked', 'blocked', 'done', 'unknown']));

/**
 * @param {string} status - What the session's file says it does.
 * @param {number} statusAgeSeconds - For how long.
 * @param {object} [changes] - Other fields of the file's reading.
 * @returns {object} A session file's reading (lib/claudeSessionFiles.js parseSessionFile).
 */
function sessionFileReading(status, statusAgeSeconds, changes = {}) {
    return {sessionId: 'unused', pid: 1, startTimeTicks: 1, cwd: null, status, waitingFor: null,
        statusSinceUsec: NOW_USEC - statusAgeSeconds * SECONDS_TO_USEC, ...changes};
}

/**
 * @param {Object<string, object>} sessionFilesBySessionId - The fixture's sessions that have a file, and its reading.
 * @param {(inputs: object) => void} [changeInputs] - Changes the fixture's other inputs.
 * @returns {object} The sessions source built from the fixture with those files.
 */
function sourceWithSessionFiles(sessionFilesBySessionId, changeInputs = () => {}) {
    const inputs = {...fixtureInputs(), sessionFileBySessionId: new Map(Object.entries(sessionFilesBySessionId))};
    changeInputs(inputs);
    return sessions.buildSessionsSource(inputs);
}

/**
 * @param {object} source - A sessions source.
 * @param {string} name - A session's name.
 * @returns {object} Its row.
 */
function rowNamed(source, name) {
    return source.rows.find(row => row.name === name);
}

test('sessions: a session at rest is idle since its file\'s status began, whatever wrote its transcript since', () => {
    const idleSecondsWith = status => rowNamed(
        sourceWithSessionFiles({'sess-ddd': sessionFileReading(status, 300_000)}), 'notes').idleSeconds;
    assertEqual(['idle', 'shell', 'waiting'].map(idleSecondsWith), [300_000, 300_000, 300_000]);
});
test('sessions: a busy session is idle since its last output, its transcript\'s age, or since it became busy where ' +
    'that is later or no transcript is known; so is one in a status not known here', () => {
    const transcriptAges = {'sess-aaa': NOW_USEC - 5 * SECONDS_TO_USEC};
    const idleSecondsWith = (status, statusAgeSeconds, transcriptMtimeUsecBySessionId) => rowNamed(
        sourceWithSessionFiles({'sess-aaa': sessionFileReading(status, statusAgeSeconds)},
        inputs => Object.assign(inputs, {transcriptMtimeUsecBySessionId})), 'Home sync').idleSeconds;
    assertEqual([idleSecondsWith('busy', 480, transcriptAges), idleSecondsWith('busy', 2, transcriptAges),
        idleSecondsWith('busy', 480, {}), idleSecondsWith('compacting', 480, transcriptAges)], [5, 2, 480, 5]);
});
test('sessions: a session whose file dates no status is read by its transcript, as one without a file', () =>
    assertEqual(rowNamed(sourceWithSessionFiles(
        {'sess-ccc': sessionFileReading('idle', 0, {statusSinceUsec: null})}), 'Reports').idleSeconds, 7200));
test('sessions: a session whose file says it waits, waits on you whatever herdr\'s state, since that status began, ' +
    'and its row says what for; the row keeps herdr\'s state, and its minute records the waiting letter', () => {
    const waitingFile = sessionFileReading('waiting', 75, {waitingFor: 'permission prompt'});
    const source = sourceWithSessionFiles({'sess-aaa': waitingFile});
    const homeSync = rowNamed(source, 'Home sync');
    const [homeSyncAgent] = fixtureInputs().agents;
    assertEqual({state: homeSync.state, facts: waitingFactsOf(homeSync), waitingFor: homeSync.waitingFor,
        waitingCount: source.waitingCount, minute: sessions.historyStateOfAgent(homeSyncAgent, waitingFile)},
    {state: 'working', facts: [true, 75, null], waitingFor: 'permission prompt', waitingCount: 3, minute: 'blocked'});
});
test('sessions: a session waiting by need_since and by its file has waited since the earlier of the two; one whose ' +
    'file dates no wait, since need_since', () => {
    const waitedSecondsWith = sessionFile => rowNamed(
        sourceWithSessionFiles({'sess-ccc': sessionFile}), 'Reports').waitedSeconds;
    assertEqual([waitedSecondsWith(sessionFileReading('waiting', 60)),
        waitedSecondsWith(sessionFileReading('waiting', 1000)),
        waitedSecondsWith(sessionFileReading('waiting', 0, {statusSinceUsec: null})),
        waitedSecondsWith(sessionFileReading('idle', 1000))],
    [FIXTURE_NEED_SINCE_AGE_SECONDS, 1000, FIXTURE_NEED_SINCE_AGE_SECONDS, FIXTURE_NEED_SINCE_AGE_SECONDS]);
});
test('sessions: what a session waits for is guarded and cut as an ask is, and a row that waits for nothing said has ' +
    'no such field', () => {
    const waitingForWith = waitingFor => rowNamed(sourceWithSessionFiles(
        {'sess-aaa': sessionFileReading('waiting', 1, {waitingFor})}), 'Home sync');
    const secret = 'ghp_' + 'A1'.repeat(18);
    assertEqual(['x'.repeat(49), `allow ${secret}`, 'a\u001bb'].map(text => waitingForWith(text).waitingFor),
        [`${'x'.repeat(47)}…`, REDACTED, REDACTED]);
    assertEqual([Object.hasOwn(waitingForWith(null), 'waitingFor'),
        sessions.buildSessionsSource(fixtureInputs()).rows.some(row => Object.hasOwn(row, 'waitingFor'))],
    [false, false]);
});
test('sessions: a row that says what its session waits for passes the protocol reader unchanged', () => {
    const source = sourceWithSessionFiles({'sess-aaa': sessionFileReading('waiting', 1, {waitingFor: 'input needed'})});
    assertEqual(cockpitProtocol.parseSessionsSource(JSON.parse(JSON.stringify(source))), source);
});
