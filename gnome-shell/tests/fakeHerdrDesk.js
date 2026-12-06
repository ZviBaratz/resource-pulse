// A fake herdr serving a changing desk of Claude Code sessions (herdrDesk.js) to the cockpit service, for
// scripts/test-resource-pulse-cockpit-memory.sh, which reads the service's memory meanwhile, and
// scripts/test-resource-pulse-cockpit-work.sh, which counts what the service does for each sample. Both run the
// service's sessions source at a hundred times its watched pace.
//
// Usage: gjs -m gnome-shell/tests/fakeHerdrDesk.js <socket path> <home directory> <snapshot count file> [<claude pid>]
//
// It speaks herdr's socket framing (service/herdrSocket.js's header): one JSON request line, one reply line, then the
// connection closes. It answers `session.snapshot` and `pane.process_info`; any other method is an invalid_request.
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
// - `pane.process_info` answers, for a desk pane:
//   - without <claude pid>, no foreground process, so the source asks again at every sample that reads its sessions'
//     facts: herdr's replies, the native memory a collection frees, come as often as they can;
//   - with it, a claude process of that pid, the same for every pane. While the pid names a process in its terminal's
//     foreground, the source remembers each answer, as it does on a desk in use, and asks only for a new pane.
// - The snapshot count goes to <snapshot count file> every SNAPSHOT_COUNT_WRITE_EVERY_SNAPSHOTS snapshots, as
//   `<snapshots> <process_info requests> <session churns>`, written whole and renamed into place. A count of snapshots
//   takes in the one being answered; a count of process_info requests, those before it.
// - It ends by itself at the first snapshot after <home directory> is gone: the table's exit removed it, and a
//   transcript written then would make it again.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {DESK_SESSION_COUNT, REPOSITORY_PATH_PREFIX, deskAgent, deskSnapshot, deskStatusOf} from './herdrDesk.js';

const IDLE_PROJECT_DIRECTORY_COUNT = 1200;
/** The agent whose transcript is elsewhere, and the idle project directory it is in, by number. */
const MOVED_TRANSCRIPT_AGENT_INDEX = DESK_SESSION_COUNT - 1;
const MOVED_TRANSCRIPT_DIRECTORY_NUMBER = 160;
const TRANSCRIPT_DELAY_SNAPSHOTS = 12;
const STATUS_CHANGE_EVERY_SNAPSHOTS = 3;
const SESSION_CHURN_EVERY_SNAPSHOTS = 20;
const SNAPSHOT_COUNT_WRITE_EVERY_SNAPSHOTS = 10;
const MILLISECONDS_PER_SECOND = 1000;
const TRANSCRIPT_DIRECTORY_MODE = 0o700;
/** A pid on the command line: a positive whole number. */
const PID_PATTERN = /^[1-9][0-9]*$/;
/** As lib/sessions.js's transcriptPathCandidates names a project directory: every `/` and `.` of the cwd a `-`. */
const PROJECT_DIRECTORY_MANGLE_PATTERN = /[/.]/g;
const EXIT_STATUS_USAGE = 2;

const [socketPath, homeDirectory, snapshotCountPath, claudePidText] = ARGV;
const isClaudePidValid = claudePidText === undefined || PID_PATTERN.test(claudePidText);
if (!socketPath || !homeDirectory || !snapshotCountPath || !isClaudePidValid) {
    printerr('usage: gjs -m fakeHerdrDesk.js <socket path> <home directory> <snapshot count file> [<claude pid>]');
    System.exit(EXIT_STATUS_USAGE);
}

/** The pid every desk pane's claude process is said to have; null when no pane has one. */
const claudePid = claudePidText === undefined ? null : Number(claudePidText);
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
 * @returns {object} A new claude agent for that place, in herdr's snapshot shape, with a pane and a session never
 *     used before. Its transcript has a path and is not written yet.
 */
function newAgent(agentIndex) {
    const openedAtSeconds = Math.floor(Date.now() / MILLISECONDS_PER_SECOND);
    const agent = deskAgent({
        agentIndex, paneNumber: nextPaneNumber++, sessionNumber: nextSessionNumber++, openedAtSeconds,
    });
    const projectDirectory = agentIndex === MOVED_TRANSCRIPT_AGENT_INDEX
        ? idleProjectDirectory(MOVED_TRANSCRIPT_DIRECTORY_NUMBER) : projectDirectoryOf(agent.cwd);
    const sessionId = agent.agent_session.value;
    transcriptPathBySessionId.set(sessionId, `${projectDirectory}/${sessionId}.jsonl`);
    return agent;
}

for (let directoryNumber = 1; directoryNumber <= IDLE_PROJECT_DIRECTORY_COUNT; directoryNumber++)
    GLib.mkdir_with_parents(idleProjectDirectory(directoryNumber), TRANSCRIPT_DIRECTORY_MODE);
const deskAgents = Array.from({length: DESK_SESSION_COUNT}, (_unused, agentIndex) => newAgent(agentIndex));
deskAgents.forEach(writeTranscriptOf);

/**
 * @param {object} agent - A desk agent.
 * @returns {Array<object>} The foreground processes of its pane, in process_info's shape (see the header).
 */
function foregroundProcessesOf(agent) {
    if (claudePid === null)
        return [];
    return [{pid: claudePid, name: 'claude', argv: ['claude'], cmdline: 'claude', cwd: agent.cwd}];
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
        changedAgent.agent_status = deskStatusOf(changedAgentIndex, changedAgent.state_change_seq);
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
        return {result: {type: 'session_snapshot', snapshot: deskSnapshot(deskAgents)}};
    case 'pane.process_info': {
        processInfoCount++;
        const paneId = request.params?.pane_id;
        const agentOfPane = deskAgents.find(agent => agent.pane_id === paneId);
        if (agentOfPane === undefined)
            return {error: {code: 'pane_not_found', message: 'pane not found'}};
        const processInfo = {pane_id: paneId, foreground_processes: foregroundProcessesOf(agentOfPane)};
        return {result: {type: 'pane_process_info', process_info: processInfo}};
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
