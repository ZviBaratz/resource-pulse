// The sessions source's golden: the inputs of sessions.test.js, and what lib/sessions.js and lib/cockpitProtocol.js
// give for them, with cases beyond them where the compiled sampler could differ: snapshots JSON.parse and its reader
// read each in their own way, the ends of every pattern, the protocol's bounds, and sums and orders of doubles and
// text. A row added to sessions.test.js needs its case added here too. Written by write-sessions-goldens.js.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as sessions from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessions.js';
import * as cockpitProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import {isPlainObject} from '../extensions/resource-pulse@zvibaratz.github.io/lib/jsonFields.js';
import {SHAPE_SAMPLES, committablePieces} from './secretShapeSamples.js';

const COCKPIT_FIXTURES_URI = GLib.uri_resolve_relative(import.meta.url, 'fixtures/cockpit/', GLib.UriFlags.NONE);
const [COCKPIT_FIXTURES_DIRECTORY] = GLib.filename_from_uri(COCKPIT_FIXTURES_URI);

// sessions.test.js's inputs.
const NOW_SECONDS = 1_796_200_000;
const NOW_USEC = NOW_SECONDS * 1e6;
const INTERVAL_SECONDS = 5;
const SECONDS_TO_USEC = 1e6;
const SECONDS_PER_DAY = 86_400;
const BYTES_PER_GIB = 1024 ** 3;
const SECRET = SHAPE_SAMPLES['github-token'];

/**
 * @param {string} fileName - A file under gnome-shell/tests/fixtures/cockpit.
 * @returns {string} Its text.
 */
function readCockpitFixture(fileName) {
    const file = Gio.File.new_for_path(GLib.build_filenamev([COCKPIT_FIXTURES_DIRECTORY, fileName]));
    const [, contentBytes] = file.load_contents(null);
    return new TextDecoder().decode(contentBytes);
}

/**
 * @param {number} seconds - An age.
 * @returns {number} The time that long before now, in microseconds.
 */
function secondsAgo(seconds) {
    return NOW_USEC - seconds * SECONDS_TO_USEC;
}

/**
 * @param {(snapshot: object) => void} [changeSnapshot] - Changes the fixture's snapshot.
 * @returns {string} herdr's snapshot of the fixture, so changed, as JSON text.
 */
function fixtureSnapshotText(changeSnapshot = () => {}) {
    const {snapshot} = JSON.parse(readCockpitFixture('herdr-snapshot.json')).result;
    changeSnapshot(snapshot);
    return JSON.stringify(snapshot);
}

/**
 * @param {string} paneId - A pane of the fixture.
 * @param {Object<string, *>} tokens - Tokens to set on its agent.
 * @returns {string} The fixture's snapshot with them, as JSON text.
 */
function fixtureSnapshotTextWithTokens(paneId, tokens) {
    return fixtureSnapshotText(snapshot => {
        Object.assign(snapshot.agents.find(agent => agent.pane_id === paneId).tokens, tokens);
    });
}

/** What sessions.test.js gives the fixture's sessions besides the snapshot: five claude agents' facts and histories. */
const FIXTURE_INPUTS = Object.freeze({
    transcriptMtimeUsecBySessionId: {
        'sess-aaa': secondsAgo(5), 'sess-bbb': secondsAgo(600), 'sess-ccc': secondsAgo(7200),
        'sess-ddd': secondsAgo(90_000),
    },
    processStartedAtUsecByPaneId: {p_5: secondsAgo(300)},
    memoryBytesByPaneId: {
        p_1: 2 * BYTES_PER_GIB, p_2: BYTES_PER_GIB, p_3: 0.75 * BYTES_PER_GIB, p_4: 0.25 * BYTES_PER_GIB, p_5: null,
    },
    stateHistoryBySessionKey: {
        '["p_1","sess-aaa"]': 'iiwww', '["p_2","sess-bbb"]': 'wwwbb', '["p_3","sess-ccc"]': 'ddiii',
        '["p_4","sess-ddd"]': 'wwddd', '["p_5","sess-eee"]': 'u',
    },
});

/**
 * @param {string} status - What a session's file says it does.
 * @param {number} statusAgeSeconds - For how long.
 * @param {object} [changes] - Other fields of the file's reading.
 * @returns {{status: string, statusSinceUsec: number|null, waitingFor: string|null}} What the rows read of the file.
 */
function sessionFileReading(status, statusAgeSeconds, changes = {}) {
    return {status, statusSinceUsec: secondsAgo(statusAgeSeconds), waitingFor: null, ...changes};
}

/**
 * One sample's inputs, and what the JavaScript gives for them.
 *
 * @param {string} snapshotText - herdr's snapshot, as JSON text.
 * @param {object} [inputs] - What else the sample gathered; what is left out was not found.
 * @param {Object<string, object>} [inputs.sessionFileBySessionId] - Each session file's reading (sessionFileReading).
 * @param {Object<string, number|null>} [inputs.transcriptMtimeUsecBySessionId] - As buildSessionsSource takes it.
 * @param {Object<string, number|null>} [inputs.processStartedAtUsecByPaneId] - When each pane's process started.
 * @param {Object<string, number|null>} [inputs.memoryBytesByPaneId] - As buildSessionsSource takes it.
 * @param {Object<string, string>} [inputs.stateHistoryBySessionKey] - Each session's letters.
 * @param {number} [inputs.nowUsec] - The time the ages count to.
 * @param {number} [inputs.sampledAtUsec] - When the sample was taken.
 * @param {number} [inputs.intervalSeconds] - The seconds between samples.
 * @returns {object} The inputs that are not empty, the snapshot's text in pieces a file may hold, with
 *     `isSnapshotAnObject`, whether that text is a JSON object; `outputText`, the JSON text of the source as the bus
 *     carries it; and for each claude agent in the snapshot's order, as the JSON text of a list, `sessionKeysText`
 *     (sessionKeyOf) and `historyStatesText` (historyStateOfAgent).
 */
function sourceCase(snapshotText, {
    sessionFileBySessionId = {}, transcriptMtimeUsecBySessionId = {}, processStartedAtUsecByPaneId = {},
    memoryBytesByPaneId = {}, stateHistoryBySessionKey = {}, nowUsec = NOW_USEC, sampledAtUsec = nowUsec,
    intervalSeconds = INTERVAL_SECONDS,
} = {}) {
    const snapshot = JSON.parse(snapshotText);
    const agents = isPlainObject(snapshot) && Array.isArray(snapshot.agents) ? snapshot.agents : [];
    const claudeAgents = agents.filter(agent => isPlainObject(agent) && agent.agent === 'claude');
    const processInfoByPaneId = Object.fromEntries(Object.entries(processStartedAtUsecByPaneId)
        .map(([paneId, startedAtUsec]) => [paneId, {pid: 4242, startedAtUsec}]));
    const source = sessions.buildSessionsSource({
        agents,
        workspaceLabelsById: sessions.workspaceLabelsByIdFromSnapshot(snapshot),
        sessionFileBySessionId: new Map(Object.entries(sessionFileBySessionId)),
        transcriptMtimeUsecBySessionId, processInfoByPaneId, memoryBytesByPaneId,
        stateHistoryBySessionKey: new Map(Object.entries(stateHistoryBySessionKey)),
        nowUsec, sampledAtUsec, intervalSeconds, herdrRunning: true,
    });
    const historyStates = claudeAgents.map(agent => {
        const sessionId = isPlainObject(agent.agent_session) ? agent.agent_session.value : null;
        return sessions.historyStateOfAgent(agent, sessionFileBySessionId[sessionId] ?? null);
    });
    return {
        snapshotTextPieces: committablePieces(snapshotText),
        isSnapshotAnObject: isPlainObject(snapshot),
        sessionFileBySessionId: nonEmptyOrLeftOut(Object.fromEntries(Object.entries(sessionFileBySessionId)
            .map(([sessionId, sessionFile]) => [sessionId, sessionFileInPieces(sessionFile)]))),
        transcriptMtimeUsecBySessionId: nonEmptyOrLeftOut(transcriptMtimeUsecBySessionId),
        processStartedAtUsecByPaneId: nonEmptyOrLeftOut(processStartedAtUsecByPaneId),
        memoryBytesByPaneId: nonEmptyOrLeftOut(memoryBytesByPaneId),
        stateHistoryBySessionKey: nonEmptyOrLeftOut(stateHistoryBySessionKey),
        nowUsec, sampledAtUsec, intervalSeconds,
        outputText: publishedTextOf(source),
        sessionKeysText: JSON.stringify(claudeAgents.map(sessions.sessionKeyOf)),
        historyStatesText: JSON.stringify(historyStates),
    };
}

/**
 * @param {object} source - A sessions source.
 * @returns {string} Its JSON text under `sources.sessions`, as buildChangedPayload writes it.
 * @throws {Error} When the payload does not hold that text, so the golden would not be what the bus carries.
 */
function publishedTextOf(source) {
    const text = JSON.stringify(cockpitProtocol.parseSessionsSource(source));
    const payload = cockpitProtocol.buildChangedPayload({publishedAtUsec: NOW_USEC, sources: {sessions: source}});
    if (payload !== `{"publishedAtUsec":${NOW_USEC},"sources":{"sessions":${text}}}`)
        throw new Error(`buildChangedPayload does not write the source as parseSessionsSource reads it: ${payload}`);
    return text;
}

/**
 * @param {object} lookup - One of a sample's inputs by id.
 * @returns {object|undefined} The lookup; undefined for an empty one, which the file then leaves out.
 */
function nonEmptyOrLeftOut(lookup) {
    return Object.keys(lookup).length === 0 ? undefined : lookup;
}

/**
 * @param {{status: string, statusSinceUsec: number|null, waitingFor: string|null}} sessionFile - A file's reading.
 * @returns {object} The reading with what it waits for in pieces a file may hold.
 */
function sessionFileInPieces({status, statusSinceUsec, waitingFor}) {
    return {status, statusSinceUsec, waitingForPieces: waitingFor === null ? null : committablePieces(waitingFor)};
}

/** An agent of one session, with only the fields a row reads. */
const ONE_AGENT = Object.freeze({
    agent: 'claude', agent_session: {value: 's'}, agent_status: 'idle', cwd: '/srv/reports', pane_id: 'p',
    tokens: {}, workspace_id: 'w',
});

/**
 * @param {object} changes - Fields to set on ONE_AGENT; an undefined one is left out.
 * @param {Array<object>} [workspaces] - The snapshot's workspaces.
 * @returns {string} A snapshot of that one agent, as JSON text.
 */
function oneAgentSnapshotText(changes, workspaces = []) {
    return JSON.stringify({agents: [{...ONE_AGENT, ...changes}], workspaces});
}

/**
 * @returns {object[]} The fixture's cases: the rows of sessions.test.js that read the whole desk.
 */
function fixtureCases() {
    const {'["p_4","sess-ddd"]': _left, ...historiesWithoutNotes} = FIXTURE_INPUTS.stateHistoryBySessionKey;
    const withoutQuestions = fixtureSnapshotText(snapshot => snapshot.agents.forEach(agent => {
        delete agent.tokens.need_since;
        delete agent.tokens.ask;
    }));
    const fixtureWithFiles = (sessionFileBySessionId, changes = {}) =>
        sourceCase(fixtureSnapshotText(), {...FIXTURE_INPUTS, sessionFileBySessionId, ...changes});
    return [
        sourceCase(fixtureSnapshotText(), FIXTURE_INPUTS),
        sourceCase(fixtureSnapshotText()),
        sourceCase(fixtureSnapshotText(), {...FIXTURE_INPUTS,
            memoryBytesByPaneId: {p_1: null, p_2: null, p_3: 5, p_4: null, p_5: null}}),
        sourceCase(fixtureSnapshotText(), {...FIXTURE_INPUTS, stateHistoryBySessionKey: historiesWithoutNotes}),
        sourceCase(withoutQuestions, FIXTURE_INPUTS),
        sourceCase(fixtureSnapshotTextWithTokens('p_1', {acct: `ghp_${'A'.repeat(36)}`}), FIXTURE_INPUTS),
        sourceCase(fixtureSnapshotTextWithTokens('p_2', {ask: '▸ Pick A or B?'}), FIXTURE_INPUTS),
        sourceCase(fixtureSnapshotTextWithTokens('p_1', {need_since: String(NOW_SECONDS - 90), ask: 'Ship it?'}),
            FIXTURE_INPUTS),
        fixtureWithFiles({'sess-aaa': sessionFileReading('waiting', 75, {waitingFor: 'permission prompt'})}),
        fixtureWithFiles({'sess-aaa': sessionFileReading('waiting', 1, {waitingFor: 'input needed'})}),
        fixtureWithFiles({'sess-ccc': sessionFileReading('idle', 0, {statusSinceUsec: null})}),
        ...['idle', 'shell', 'waiting'].map(status =>
            fixtureWithFiles({'sess-ddd': sessionFileReading(status, 300_000)})),
        // Beyond the tests: a snapshot tick's two times, at another pace.
        fixtureWithFiles({}, {sampledAtUsec: NOW_USEC + 10_123_456, intervalSeconds: 60}),
    ];
}

/**
 * @returns {object[]} One session's waiting facts: its need_since, its ask, and its session file.
 */
function waitingCases() {
    const needSince = String(NOW_SECONDS - 900);
    const ask = '▸ Pick A or B?';
    const needSinceValues = ['17961991', '179619910x', ' 1796199100', '1796199100.5', String(NOW_SECONDS + 121),
        String(NOW_SECONDS - 7 * SECONDS_PER_DAY - 1), String(NOW_SECONDS - 7 * SECONDS_PER_DAY), '',
        NOW_SECONDS - 60, ' ', '\t', '   ', undefined, String(NOW_SECONDS + 60), String(NOW_SECONDS + 120),
        // Beyond the tests: the text's end is its last character, and a digit is an ASCII one.
        `${NOW_SECONDS}\n`, '\uff11796199100', '01796199100'];
    const asks = ['x'.repeat(48), 'x'.repeat(49), '\u{1f600}'.repeat(49), `▸ ${'y'.repeat(48)}`, 'Pick A',
        'a ▸ b', '▸ ', '', 42, undefined, `▸ Use ${SECRET}?`, `${'x'.repeat(50)} ${SECRET}`, 'a\u001bb',
        '▸ a\u007fb',
        // Beyond the tests: one marker alone is stripped, one without its space is not one, and the cut counts what
        // draws nothing.
        '▸ ▸ b', '▸b', `▸ ${'z'.repeat(49)}`, `${'\u200b'.repeat(40)}${'v'.repeat(9)}`];
    const waitingForTexts = ['x'.repeat(49), `allow ${SECRET}`, 'a\u001bb', null, 'permission prompt'];
    const files = [
        ...[60, 1000].map(ageSeconds => sessionFileReading('waiting', ageSeconds)),
        sessionFileReading('waiting', 0, {statusSinceUsec: null}), sessionFileReading('idle', 1000),
        sessionFileReading('waiting', -5), sessionFileReading('waiting', 12.75),
    ];
    return [
        ...needSinceValues.flatMap(value => [{need_since: value}, {need_since: value, ask}]),
        ...asks.map(value => ({need_since: needSince, ask: value})),
    ].map(tokens => sourceCase(oneAgentSnapshotText({tokens}))).concat(
        files.map(file => sourceCase(oneAgentSnapshotText({tokens: {need_since: needSince, ask}}),
            {sessionFileBySessionId: {s: file}})),
        waitingForTexts.map(waitingFor => sourceCase(oneAgentSnapshotText({agent_status: 'working'}),
            {sessionFileBySessionId: {s: sessionFileReading('waiting', 1, {waitingFor})}})),
        // A fraction of a second, on either side of the publisher's clock.
        [-120.5, 119.5, 0.25].map(aheadSeconds => sourceCase(oneAgentSnapshotText({tokens: {need_since: needSince}}),
            {nowUsec: (NOW_SECONDS - 900 - aheadSeconds) * SECONDS_TO_USEC})));
}

/**
 * @returns {object[]} One session's idle age, from its file, its transcript and its process.
 */
function idleAgeCases() {
    const transcriptAges = {s: secondsAgo(5)};
    const inputsOf = (status, statusAgeSeconds, transcriptMtimeUsecBySessionId) => ({transcriptMtimeUsecBySessionId,
        sessionFileBySessionId: {s: sessionFileReading(status, statusAgeSeconds)}});
    return [
        inputsOf('busy', 480, transcriptAges), inputsOf('busy', 2, transcriptAges), inputsOf('busy', 480, {}),
        inputsOf('compacting', 480, transcriptAges),
        {nowUsec: 100e6, transcriptMtimeUsecBySessionId: {s: 90e6}, processStartedAtUsecByPaneId: {p: 10e6}},
        {nowUsec: 100e6, processStartedAtUsecByPaneId: {p: 10e6}},
        {nowUsec: 100e6},
        {nowUsec: 100e6, transcriptMtimeUsecBySessionId: {s: 98.6e6}},
        {nowUsec: 100e6, transcriptMtimeUsecBySessionId: {s: 101e6}},
        // Beyond the tests: facts that are null, a process from the future, a transcript from before the epoch, and
        // an age no safe integer holds.
        {transcriptMtimeUsecBySessionId: {s: null}, processStartedAtUsecByPaneId: {p: null}},
        {processStartedAtUsecByPaneId: {p: NOW_USEC + 1}},
        {transcriptMtimeUsecBySessionId: {s: -1.5}},
        {transcriptMtimeUsecBySessionId: {s: -1e25}},
    ].map(inputs => sourceCase(oneAgentSnapshotText({}), inputs));
}

/**
 * @returns {object[]} One session's names and ids: what names it, what its row's id falls back to, and the protocol's
 *     bounds on an id.
 */
function nameAndIdCases() {
    const labelled = label => [{workspace_id: 'w', label}];
    const named = [
        [{cwd: '/x/y'}, labelled('L')], [{cwd: '/x/y'}, []], [{cwd: '/x/y'}, labelled('')],
        [{cwd: '/x/y'}, labelled(`ghp_${'A'.repeat(36)}`)], [{cwd: null}, []], [{cwd: '/'}, labelled('')],
        // Beyond the tests.
        [{cwd: '/a//b//'}, []], [{cwd: 'relative'}, []], [{cwd: ''}, []], [{cwd: 7}, labelled(7)],
        [{cwd: `/x/${'d'.repeat(65)}`}, []], [{cwd: '/x/\u{1f600}'}, []], [{cwd: '/x/a"b\\c'}, []],
        [{cwd: '/x/y', workspace_id: 'toString'}, []],
        [{cwd: '/x/y'}, [{workspace_id: 'w', label: 'first'}, {workspace_id: 'w', label: 'last'}]],
        [{cwd: '/x/y'}, [null, 5, ['w', 'L'], {workspace_id: 'w'}, {label: 'L'}, {workspace_id: 'v', label: 'V'}]],
    ];
    const longId = length => 'i'.repeat(length);
    const identified = [
        {workspace_id: undefined}, {workspace_id: undefined, pane_id: undefined}, {agent_session: undefined},
        {agent_session: {value: 'sess-new'}},
        // Beyond the tests.
        {pane_id: undefined}, {workspace_id: undefined, pane_id: undefined, agent_session: undefined}, {pane_id: ''},
        {workspace_id: undefined, pane_id: ''}, {agent_session: 's'}, {agent_session: {value: 5}},
        {agent_session: {value: 'a"\\\n\u0001\u2028\u{1f600}'}},
        {workspace_id: longId(128), pane_id: longId(128)}, {workspace_id: longId(129), pane_id: longId(127)},
        {workspace_id: longId(129), pane_id: longId(128)}, {workspace_id: longId(120), pane_id: longId(129)},
        {workspace_id: undefined, pane_id: longId(257)}, {workspace_id: undefined, pane_id: longId(258)},
        {workspace_id: '\u{1f600}'.repeat(128)}, {workspace_id: '\u{1f600}'.repeat(129)},
    ];
    const statuses = ['working', 'blocked', 'done', undefined, 'Working', 'unknown', null, 5];
    return [
        ...named.map(([changes, workspaces]) => sourceCase(oneAgentSnapshotText(changes, workspaces))),
        ...identified.map(changes => sourceCase(oneAgentSnapshotText(changes),
            {stateHistoryBySessionKey: {'["p","s"]': 'w', '["p",null]': 'd', '[null,"s"]': 'i'}})),
        ...statuses.map(agent_status => sourceCase(oneAgentSnapshotText({agent_status}))),
    ];
}

/**
 * @returns {object[]} One session's sidebar tokens: its context percent and its account.
 */
function tokenCases() {
    const contextTexts = ['▅ 62%', '12.5 %', '1.2.5%', '7', '%', '1 2%', '0.30%', '007%', '.5%', '5.%', '5.x 6%',
        '1.5.5 7%', '12%34%', '62\u00a0%', '62\ufeff%', '62\u0085%', '\u0663%', '-5%', '0%', '1e3%',
        `${'9'.repeat(21)}%`, `${'9'.repeat(400)}%`, `0.${'0'.repeat(7)}1%`,
        // Halfway between two texts of the fewest digits.
        '100.000030517578125%', '1125899906842625.25%'];
    const tokenSets = [
        ...contextTexts.map(ctx_ok => ({ctx_ok})),
        {ctx_ok: 'none', ctx_warn: '80%', ctx_crit: '95%'}, {ctx_crit: '95%'}, {ctx_ok: 62, ctx_crit: '95%'},
        ...['', 'a\u001bb', 'account', 5, null].map(acct => ({acct})), 'acct', null, ['acct'], undefined,
    ];
    return tokenSets.map(tokens => sourceCase(oneAgentSnapshotText({tokens})));
}

/**
 * @returns {object[]} Several sessions' order and total, where doubles and text can order or add in another way.
 */
function orderCases() {
    const desk = names => JSON.stringify({agents: names.map((name, index) =>
        ({...ONE_AGENT, pane_id: `p${index}`, cwd: `/x/${name}`}))});
    const memoryOf = values => ({memoryBytesByPaneId: Object.fromEntries(values.map((bytes, index) =>
        [`p${index}`, bytes]))});
    return [
        sourceCase(desk(['b', 'a', 'B', 'a', '\uff5e', '\u{1f600}', '\u00e9'])),
        sourceCase(desk(['c', 'b', 'a']), memoryOf([1024, 1024, 1024])),
        sourceCase(desk(['a', 'b', 'c', 'd']), memoryOf([0.1, 0.2, 0.3, 0.7])),
        sourceCase(desk(['a', 'b', 'c']), memoryOf([1, 2 ** 53, 1])),
        sourceCase(desk(['a', 'b', 'c', 'd']), memoryOf([-1, 0, 1e21, 1e-7])),
    ];
}

/**
 * @returns {object[]} Snapshots JSON.stringify would not write, or herdr would not send, each where JSON.parse and the
 *     sampler's reader could differ.
 */
function rawSnapshotCases() {
    const agent = JSON.stringify(ONE_AGENT);
    const nestedList = `${'['.repeat(200)}${']'.repeat(200)}`;
    return [
        'null', '[]', '5', '""', '{}', '{"agents":null}', `{"agents":${agent}}`, '{"agents":5}', '{"agents":-5}',
        '{"agents":1.5}', '{"agents":true}', '{"agents":"claude"}', '{"agents":[]}',
        `{"agents":[null,5,-5,0.5,true,"claude",[${agent}],${agent},{"agent":"codex"},{"agent":["claude"]},{}]}`,
        `{"agents":[${agent}],"agents":[]}`, `{"agents":[],"agents":[${agent}]}`, `{"agents":[${agent}],"agents":null}`,
        '{"agents":[{"agent":"codex","agent":"claude","pane_id":"a","pane_id":"b"}]}',
        '{"agents":[{"agent":"claude","pane_id":"p","tokens":{"acct":"a","acct":5},"tokens":{"ctx_ok":"1%"}}]}',
        `{"agents":[${agent}],"workspaces":{"w":"L"}}`, `{"agents":[${agent}],"workspaces":[{"workspace_id":"w",` +
            '"label":"a","label":"b"}],"skipped":1e400}',
        `{"agents":[${agent}],"workspaces":[{"workspace_id":"w","label":"a"}],"workspaces":[]}`,
        `\n{ "workspaces" : [ { "label" : "\\u0041\\ud83d\\ude00\\/" , "workspace_id" : "w" } ] ,\r\n\t"agents" : [ ${
            agent} ] }\n`,
        `{"agents":[{"agent":"claude","pane_id":"p","terminal_title":"\\ud800","nested":${nestedList},"n":1e400,` +
            '"tokens":{"mdl":"\\udc00","other":{"a":[{}]}},"agent_session":{"kind":1e400,"value":"s"}}]}',
    ].map(snapshotText => sourceCase(snapshotText));
}

/**
 * @returns {object[]} Each session's working directory, id and home, with the JSON text of transcriptPathCandidates's
 *     list.
 */
function transcriptPathCases() {
    const home = '/home/u';
    return [['/home/u/project', 'abc', home], ['/home/u/x', 'abc', home], [null, 'abc', home], ['/x', null, home],
        // Beyond the tests: both characters Claude Code turns into a dash, what it leaves, and empty texts.
        ['/srv/a.b/..c d_e/\u00e9', 'id-1', '/h.ome'], ['', 'abc', home], ['/x', '', home],
    ].map(([cwd, sessionId, homeDirectory]) => ({cwd, sessionId, homeDirectory, outputText: JSON.stringify(
        sessions.transcriptPathCandidates({cwd, sessionId, homeDirectory}))}));
}

/**
 * @returns {object[]} Texts of /proc/<pid>/status, with the JSON text of memoryBytesFromProcStatus's answer.
 */
function procStatusCases() {
    return [
        readCockpitFixture('proc-status-claude.txt'), 'Name:\tclaude\n', 'VmRSS:\t 100 kB\n',
        // Beyond the tests: where each line starts and ends, and what its count may look like.
        '', 'VmRSS:\t 100 kB', 'VmRSS: 100kB', 'VmRSS:100 kB', 'VmRSS: 100 KB', 'VmRSS: 100 kBx', 'VmRSS: 100 kB x',
        'VmRSS: kB', 'VmRSS: 1.5 kB', 'VmRSS: -1 kB', 'VmRSS: 007 kB', ' VmRSS: 100 kB', 'XVmRSS: 100 kB',
        'VmRSS:\n100\nkB\n\nx', 'VmRSS: 100 kB \n x', 'a\rVmRSS: 100 kB\rb', 'a\u2028VmRSS: 100 kB\u2029b',
        'a\u0085VmRSS: 100 kB', 'VmRSS: 100 kB\u0085', 'VmRSS:\u00a0100\ufeffkB',
        'VmRSS: x kB\nVmRSS: 5 kB\nVmRSS: 6 kB',
        'VmSwap: 5 kB\n', 'VmSwap: 5 kB\nVmRSS: 1 kB\n', 'VmRSS: 1 kB\nVmSwap: none\n', 'VmRSS: 0 kB\n',
        'VmRSS: 9007199254740993 kB\n', 'VmRSS: 123456789012345678901234567890 kB',
    ].map(text => ({text, outputText: JSON.stringify(sessions.memoryBytesFromProcStatus(text))}));
}

/**
 * The source the cockpit service publishes while herdr is not running: no session, and the total not known. A copy of
 * its `_herdrNotRunningSource` (service/sources/sessions.js), so a change there needs making here too.
 *
 * @returns {{sampledAtUsec: number, intervalSeconds: number, outputText: string}} Its two numbers, and its JSON text.
 */
function herdrNotRunningCase() {
    const timing = {sampledAtUsec: NOW_USEC, intervalSeconds: INTERVAL_SECONDS};
    const counts = Object.fromEntries(cockpitProtocol.SESSION_STATES.map(state => [state, 0]));
    const source = {...timing, herdrRunning: false, totalMemoryBytes: null, counts, waitingCount: 0, rows: []};
    return {...timing, outputText: publishedTextOf(source)};
}

/**
 * @returns {object} The sessions source's golden.
 */
export function sessionsSourceGolden() {
    return {
        description: 'lib/sessions.js: each sample\'s inputs with the sessions source the bus carries, its ' +
            'sessions\' keys and the states its minute records; where a transcript may be; and a process\'s memory',
        sources: [...fixtureCases(), ...waitingCases(), ...idleAgeCases(), ...nameAndIdCases(), ...tokenCases(),
            ...orderCases(), ...rawSnapshotCases()],
        herdrNotRunning: herdrNotRunningCase(),
        transcriptPaths: transcriptPathCases(),
        procStatusTexts: procStatusCases(),
    };
}
