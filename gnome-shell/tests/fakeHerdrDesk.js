// A fake herdr serving a changing desk of Claude Code sessions, for scripts/test-resource-pulse-cockpit-memory.sh: the
// cockpit service's sessions source reads it at a hundred times its watched pace while the table reads the service's
// memory.
//
// Usage: gjs -m gnome-shell/tests/fakeHerdrDesk.js <socket path> <home directory> <snapshot count file>
//
// It speaks herdr's socket framing (service/herdrSocket.js's header): one JSON request line, one reply line, then the
// connection closes. It answers `session.snapshot` and `pane.process_info`; any other method is an invalid_request.
// - The desk holds DESK_SESSION_COUNT claude agents over DESK_WORKSPACE_COUNT labelled workspaces, each with an
//   account token and a context token, every NEED_SINCE_EVERY_NTH_AGENT-th waiting on you by `need_since` and `ask`.
// - A snapshot also carries what herdr sends and the service does not read: the workspaces' worktrees, the tabs, the
//   panes (the agents' and PLAIN_PANE_COUNT others) and the tabs' layouts. With them a reply is about 90 KB, the size
//   herdr 0.9.1 sends for a desk this full, so the service reads it in two chunks, as it does there.
// - Every STATUS_CHANGE_EVERY_SNAPSHOTS snapshots one agent's status moves on, round robin, so the sessions source
//   changes and the service publishes Changed, as on a desk in use.
// - Every SESSION_CHURN_EVERY_SNAPSHOTS snapshots one agent is replaced by a new pane and a new session, as when a
//   session ends and another starts, so the service's per-pane and per-session memory is forgotten and made anew.
//   Each session's transcript is a file under <home>/.claude/projects, removed with the session.
// - The projects directory holds IDLE_PROJECT_DIRECTORY_COUNT directories beside the desk's own, as a home in use for
//   months does, and the source searches them, one file name in each, at every sample that reads its sessions' facts,
//   for a transcript that is not at the path it tries first. Two kinds are not: MOVED_TRANSCRIPT_AGENT_INDEX's, which
//   is in one of those directories, and that of a session which replaced another, written only
//   TRANSCRIPT_DELAY_SNAPSHOTS snapshots after it, as when a session is opened and not prompted yet.
// - `pane.process_info` answers no foreground process for a desk pane, so the source asks again at every sample that
//   reads its sessions' facts: herdr's replies, the native memory a collection frees, come as often as they can.
// - The snapshot count goes to <snapshot count file> every SNAPSHOT_COUNT_WRITE_EVERY_SNAPSHOTS snapshots, as
//   `<snapshots> <process_info requests> <session churns>`, written whole and renamed into place.
// - It ends by itself at the first snapshot after <home directory> is gone: the table's exit removed it, and a
//   transcript written then would make it again.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const DESK_SESSION_COUNT = 42;
const DESK_WORKSPACE_COUNT = 31;
const DESK_TAB_COUNT = 47;
const PLAIN_PANE_COUNT = 10;
const PROJECT_DIRECTORY_COUNT = 12;
const IDLE_PROJECT_DIRECTORY_COUNT = 1200;
/** The agent whose transcript is elsewhere, and the idle project directory it is in, by number. */
const MOVED_TRANSCRIPT_AGENT_INDEX = DESK_SESSION_COUNT - 1;
const MOVED_TRANSCRIPT_DIRECTORY_NUMBER = 160;
const TRANSCRIPT_DELAY_SNAPSHOTS = 12;
const STATUS_CHANGE_EVERY_SNAPSHOTS = 3;
const SESSION_CHURN_EVERY_SNAPSHOTS = 20;
const SNAPSHOT_COUNT_WRITE_EVERY_SNAPSHOTS = 10;
const NEED_SINCE_EVERY_NTH_AGENT = 7;
const PERCENT_RANGE = 100;
/** Each agent's context percent is its place times this, so the desk spreads over the range. */
const CONTEXT_PERCENT_STEP = 7;
const MILLISECONDS_PER_SECOND = 1000;
const SESSION_NUMBER_DIGITS = 12;
const TRANSCRIPT_DIRECTORY_MODE = 0o700;
/** The statuses an agent goes through, in order; agentIndex + state_change_seq is its place in the cycle. */
const STATUS_CYCLE = ['working', 'idle', 'blocked', 'idle', 'done', 'working'];
/** A worktree's path up to its branch, and a repository's up to its number: as long as they run on a desk in use. */
const WORKTREE_PATH_PREFIX = '/home/someone/.worktrees/a-repository-name';
const REPOSITORY_PATH_PREFIX = '/home/someone/Projects/a-repository-name';
const PANE_SCROLL = {offset_from_bottom: 0, max_offset_from_bottom: 4180, viewport_rows: 61};
const PANE_AREA = {x: 36, y: 1, width: 283, height: 62};
const ACCOUNT_NAMES = ['account-a', 'account-b', 'account-c'];
const CONTEXT_TOKEN_NAMES = ['ctx_ok', 'ctx_warn', 'ctx_crit'];
/** As lib/sessions.js's transcriptPathCandidates names a project directory: every `/` and `.` of the cwd a `-`. */
const PROJECT_DIRECTORY_MANGLE_PATTERN = /[/.]/g;
const EXIT_STATUS_USAGE = 2;

const [socketPath, homeDirectory, snapshotCountPath] = ARGV;
if (!socketPath || !homeDirectory || !snapshotCountPath) {
    printerr('usage: gjs -m fakeHerdrDesk.js <socket path> <home directory> <snapshot count file>');
    System.exit(EXIT_STATUS_USAGE);
}

let nextPaneNumber = 1;
let nextSessionNumber = 1;
let snapshotCount = 0;
let processInfoCount = 0;
let sessionChurnCount = 0;
/** Where each session's transcript goes, by session id. */
const transcriptPathBySessionId = new Map();
/** The transcripts not written yet, oldest first: `{agent, dueSnapshotCount}` each. */
const delayedTranscripts = [];
const mainLoop = new GLib.MainLoop(null, false);

/**
 * @param {string} cwd - A session's working directory.
 * @returns {string} The project directory where the sessions source looks for its transcript first.
 */
function projectDirectoryOf(cwd) {
    return `${homeDirectory}/.claude/projects/${cwd.replace(PROJECT_DIRECTORY_MANGLE_PATTERN, '-')}`;
}

/**
 * @param {number} directoryNumber - An idle project directory's number, from 1.
 * @returns {string} Its path: a project no session of the desk works in.
 */
function idleProjectDirectory(directoryNumber) {
    return projectDirectoryOf(`${REPOSITORY_PATH_PREFIX}/an-idle-branch-${directoryNumber}`);
}

/**
 * Creates (or touches) a session's transcript, and its directory.
 *
 * @param {object} agent - A desk agent.
 * @returns {void}
 * @throws {GLib.Error} When the file cannot be written: the desk cannot be served as described.
 */
function writeTranscriptOf(agent) {
    const transcriptPath = transcriptPathBySessionId.get(agent.agent_session.value);
    GLib.mkdir_with_parents(GLib.path_get_dirname(transcriptPath), TRANSCRIPT_DIRECTORY_MODE);
    GLib.file_set_contents(transcriptPath, '{}\n');
}

/**
 * @param {number} agentIndex - The agent's place on the desk.
 * @param {number} stateChangeSeq - How many times its status has changed, its first one included.
 * @returns {string} The agent's status then. STATUS_CYCLE repeats statuses, so it is read by place, never by status.
 */
function statusOf(agentIndex, stateChangeSeq) {
    return STATUS_CYCLE[(agentIndex + stateChangeSeq) % STATUS_CYCLE.length];
}

/**
 * @param {number} agentIndex - The agent's place on the desk.
 * @returns {object} A new claude agent for that place, in herdr's snapshot shape, with a pane and a session never
 *     used before. Its transcript has a path and is not written yet.
 */
function newAgent(agentIndex) {
    const paneNumber = nextPaneNumber++;
    const sessionNumber = nextSessionNumber++;
    const workspaceId = `w${(agentIndex % DESK_WORKSPACE_COUNT) + 1}`;
    const terminalTitle = `Rework the parser of part ${sessionNumber}`;
    const sessionId = `00000000-0000-4000-8000-${String(sessionNumber).padStart(SESSION_NUMBER_DIGITS, '0')}`;
    const cwd = `${WORKTREE_PATH_PREFIX}/project-${agentIndex % PROJECT_DIRECTORY_COUNT}/tree-${agentIndex}`;
    const contextTokenName = CONTEXT_TOKEN_NAMES[agentIndex % CONTEXT_TOKEN_NAMES.length];
    const contextPercent = (agentIndex * CONTEXT_PERCENT_STEP) % PERCENT_RANGE;
    const tokens = {
        acct: ACCOUNT_NAMES[agentIndex % ACCOUNT_NAMES.length],
        [contextTokenName]: `▅ ${contextPercent}%`,
    };
    if (agentIndex % NEED_SINCE_EVERY_NTH_AGENT === 0) {
        tokens.need_since = String(Math.floor(Date.now() / MILLISECONDS_PER_SECOND));
        tokens.ask = `Which of the two layouts for part ${agentIndex}?`;
    }
    const agent = {
        agent: 'claude',
        agent_session: {agent: 'claude', kind: 'session', source: 'hook', value: sessionId},
        agent_status: statusOf(agentIndex, 1),
        cwd, focused: false, foreground_cwd: cwd, pane_id: `${workspaceId}:p${paneNumber}`, revision: 1,
        state_change_seq: 1, tab_id: `${workspaceId}:t1`, terminal_id: `term-${paneNumber}`,
        terminal_title: `✳ ${terminalTitle}`, terminal_title_stripped: terminalTitle, tokens,
        workspace_id: workspaceId,
    };
    const projectDirectory = agentIndex === MOVED_TRANSCRIPT_AGENT_INDEX
        ? idleProjectDirectory(MOVED_TRANSCRIPT_DIRECTORY_NUMBER) : projectDirectoryOf(cwd);
    transcriptPathBySessionId.set(sessionId, `${projectDirectory}/${sessionId}.jsonl`);
    return agent;
}

for (let directoryNumber = 1; directoryNumber <= IDLE_PROJECT_DIRECTORY_COUNT; directoryNumber++)
    GLib.mkdir_with_parents(idleProjectDirectory(directoryNumber), TRANSCRIPT_DIRECTORY_MODE);
const deskAgents = Array.from({length: DESK_SESSION_COUNT}, (_unused, agentIndex) => newAgent(agentIndex));
deskAgents.forEach(writeTranscriptOf);
const deskWorkspaces = Array.from({length: DESK_WORKSPACE_COUNT}, (_unused, workspaceIndex) => ({
    workspace_id: `w${workspaceIndex + 1}`, number: workspaceIndex + 1, label: `desk-${workspaceIndex + 1}`,
    focused: workspaceIndex === 0, pane_count: 2, tab_count: 1, active_tab_id: `w${workspaceIndex + 1}:t1`,
    agent_status: 'idle',
    worktree: {
        repo_key: `${REPOSITORY_PATH_PREFIX}-${workspaceIndex}/.git`, repo_name: `a-repository-name-${workspaceIndex}`,
        repo_root: `${REPOSITORY_PATH_PREFIX}-${workspaceIndex}`, is_linked_worktree: true,
        checkout_path: `${WORKTREE_PATH_PREFIX}/branch-${workspaceIndex}`,
    },
}));
const deskTabs = Array.from({length: DESK_TAB_COUNT}, (_unused, tabIndex) => {
    const workspaceId = `w${(tabIndex % DESK_WORKSPACE_COUNT) + 1}`;
    return {
        tab_id: `${workspaceId}:t${tabIndex + 1}`, workspace_id: workspaceId, number: tabIndex + 1,
        label: `a tab's label ${tabIndex + 1}`, focused: false, pane_count: 1, agent_status: 'idle',
    };
});
const deskLayouts = deskTabs.map(({tab_id: tabId, workspace_id: workspaceId}) => ({
    workspace_id: workspaceId, tab_id: tabId, zoomed: false, area: PANE_AREA, focused_pane_id: `${workspaceId}:p1`,
    panes: [{pane_id: `${workspaceId}:p1`, focused: true, rect: PANE_AREA}], splits: [],
}));
const deskPlainPanes = Array.from({length: PLAIN_PANE_COUNT}, (_unused, paneIndex) => ({
    pane_id: `w1:plain${paneIndex + 1}`, terminal_id: `term-plain-${paneIndex + 1}`, workspace_id: 'w1',
    tab_id: 'w1:t1', focused: false, cwd: WORKTREE_PATH_PREFIX, foreground_cwd: WORKTREE_PATH_PREFIX,
    terminal_title: 'bash', terminal_title_stripped: 'bash', agent_status: 'unknown', scroll: PANE_SCROLL, revision: 1,
}));

/** @returns {object} herdr's snapshot of the desk as it stands. */
function deskSnapshot() {
    const agentPanes = deskAgents.map(agent => ({...agent, scroll: PANE_SCROLL}));
    return {
        version: '0.9.1', protocol: 22, workspaces: deskWorkspaces, tabs: deskTabs,
        panes: [...agentPanes, ...deskPlainPanes], layouts: deskLayouts, agents: deskAgents,
    };
}

/**
 * Writes the counts to the snapshot count file, whole: to a file beside it, then renamed over it.
 *
 * @returns {void}
 */
function writeSnapshotCount() {
    const partialPath = `${snapshotCountPath}.partial`;
    GLib.file_set_contents(partialPath, `${snapshotCount} ${processInfoCount} ${sessionChurnCount}\n`);
    GLib.rename(partialPath, snapshotCountPath);
}

/**
 * Moves the desk on by one snapshot: a status change, a session churn and a delayed transcript when each is due, and
 * the count written when due. Once the home directory is gone it writes nothing and ends the program instead.
 *
 * @returns {void}
 */
function advanceDesk() {
    if (!GLib.file_test(homeDirectory, GLib.FileTest.IS_DIR)) {
        mainLoop.quit();
        return;
    }
    snapshotCount++;
    if (snapshotCount % STATUS_CHANGE_EVERY_SNAPSHOTS === 0) {
        const changedAgentIndex = (snapshotCount / STATUS_CHANGE_EVERY_SNAPSHOTS) % DESK_SESSION_COUNT;
        const changedAgent = deskAgents[changedAgentIndex];
        changedAgent.state_change_seq++;
        changedAgent.agent_status = statusOf(changedAgentIndex, changedAgent.state_change_seq);
        const isTranscriptDelayed = delayedTranscripts.some(delayed => delayed.agent === changedAgent);
        if (!isTranscriptDelayed)
            writeTranscriptOf(changedAgent);
    }
    if (snapshotCount % SESSION_CHURN_EVERY_SNAPSHOTS === 0) {
        const churnedAgentIndex = sessionChurnCount % DESK_SESSION_COUNT;
        const endedSessionId = deskAgents[churnedAgentIndex].agent_session.value;
        GLib.unlink(transcriptPathBySessionId.get(endedSessionId));
        transcriptPathBySessionId.delete(endedSessionId);
        const openedAgent = newAgent(churnedAgentIndex);
        deskAgents[churnedAgentIndex] = openedAgent;
        delayedTranscripts.push({agent: openedAgent, dueSnapshotCount: snapshotCount + TRANSCRIPT_DELAY_SNAPSHOTS});
        sessionChurnCount++;
    }
    while (delayedTranscripts.length > 0 && delayedTranscripts[0].dueSnapshotCount <= snapshotCount)
        writeTranscriptOf(delayedTranscripts.shift().agent);
    if (snapshotCount % SNAPSHOT_COUNT_WRITE_EVERY_SNAPSHOTS === 0)
        writeSnapshotCount();
}

/**
 * @param {object} request - A request line, parsed.
 * @returns {object} The reply's `result` or `error`, without its id.
 */
function answerFor(request) {
    switch (request.method) {
    case 'session.snapshot':
        advanceDesk();
        return {result: {type: 'session_snapshot', snapshot: deskSnapshot()}};
    case 'pane.process_info': {
        processInfoCount++;
        const paneId = request.params?.pane_id;
        if (!deskAgents.some(agent => agent.pane_id === paneId))
            return {error: {code: 'pane_not_found', message: 'pane not found'}};
        return {result: {type: 'pane_process_info', process_info: {pane_id: paneId, foreground_processes: []}}};
    }
    default:
        return {error: {code: 'invalid_request', message: 'unknown method'}};
    }
}

/**
 * Answers one connection's request line, then closes it.
 *
 * @param {Gio.SocketConnection} connection - A connection the socket took.
 * @returns {void}
 */
function answerConnection(connection) {
    const lineReader = new Gio.DataInputStream({base_stream: connection.get_input_stream()});
    lineReader.read_line_async(GLib.PRIORITY_DEFAULT, null, (_stream, readResult) => {
        let replyText = '';
        try {
            const [requestLine] = lineReader.read_line_finish_utf8(readResult);
            const request = JSON.parse(requestLine);
            replyText = JSON.stringify({id: request.id, ...answerFor(request)});
        } catch (error) {
            printerr(`fake herdr desk: cannot answer: ${error.message}`);
        }
        const replyBytes = new GLib.Bytes(new TextEncoder().encode(`${replyText}\n`));
        connection.get_output_stream().write_bytes_async(replyBytes, GLib.PRIORITY_DEFAULT, null,
            (outputStream, writeResult) => {
                try {
                    outputStream.write_bytes_finish(writeResult);
                } catch (error) {
                    printerr(`fake herdr desk: cannot reply: ${error.message}`);
                }
                connection.close(null);
            });
    });
}

const socketService = new Gio.SocketService();
socketService.add_address(Gio.UnixSocketAddress.new(socketPath), Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT,
    null);
socketService.connect('incoming', (_service, connection) => {
    answerConnection(connection);
    return true;
});
socketService.start();
mainLoop.run();
