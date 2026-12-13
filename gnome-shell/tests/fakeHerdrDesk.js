// A fake herdr serving a changing desk of Claude Code sessions (herdrDesk.js) to the compiled sampler's sessions
// worker, for the table that reads its memory meanwhile (scripts/test-resource-pulse-sampler-memory.sh) and the one
// that counts what it does for each sample (scripts/test-resource-pulse-sampler-work.sh), each running the worker many
// times faster than its watched pace. The cockpit service's memory and work tables start it too: they date from when that service
// sampled the sessions. scripts/resource-pulse-desk-lib.sh starts it.
//
// Usage: gjs -m gnome-shell/tests/fakeHerdrDesk.js <socket path> <home directory> <snapshot count file> \
//          [<claude pid> <session pids>]
//
// It speaks herdr's socket framing (resource-pulse-sampler/src/sessions/herdr_protocol.rs): one JSON request line, one
// reply line, then the connection closes. It answers `session.snapshot` and `pane.process_info`; any other method is an
// invalid_request.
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
// - Claude Code's session files are under <home>/.claude/sessions, one a session, each written again when its session's
//   status moves on.
//   - Without <claude pid>, they are the files of sessions herdr does not show. The source stats them all and reads
//     each changed one, and still reads the desk's own sessions from herdr and their transcripts alone; and
//     `pane.process_info` answers with no foreground process, so it asks again at every sample that reads its sessions'
//     facts. The work that leaves memory to a collection comes as often as it can.
//   - With it, they are the desk's sessions' own, each with a live process of its own: the next of <session pids>, a
//     list separated by commas. Only FILELESS_AGENT_INDEX's session has none, as a teammate of an agent team has none;
//     `pane.process_info` answers for its pane with a claude process of <claude pid>. While that pid names a process in
//     its terminal's foreground, the source remembers the answer, as it does on a desk in use.
// - Each snapshot's desk goes to <snapshot count file>.desk, a line each: `<snapshot> <busy sessions with a file>
//   <session files written since the snapshot before>`, so that a reader can tell the work the desk's changes make.
// - The snapshot count goes to <snapshot count file> every SNAPSHOT_COUNT_WRITE_EVERY_SNAPSHOTS snapshots, as
//   `<snapshots> <process_info requests> <session churns>`, written whole and renamed into place. A count of snapshots
//   takes in the one being answered; a count of process_info requests, those before it.
// - It ends by itself at the first snapshot after <home directory> is gone: the table's exit removed it, and a
//   transcript written then would make it again.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {
    DESK_SESSION_COUNT, REPOSITORY_PATH_PREFIX, deskAgent, deskSessionFileText, deskSnapshot, deskStatusOf,
    isSessionFileBusy,
} from './herdrDesk.js';

const IDLE_PROJECT_DIRECTORY_COUNT = 1200;
/** The agent whose transcript is elsewhere, and the idle project directory it is in, by number. */
const MOVED_TRANSCRIPT_AGENT_INDEX = DESK_SESSION_COUNT - 1;
const MOVED_TRANSCRIPT_DIRECTORY_NUMBER = 160;
/** With <claude pid>, the agent whose session has no file. */
const FILELESS_AGENT_INDEX = DESK_SESSION_COUNT - 2;
/** Without <claude pid>, the first pid of the session files': no process is looked for by it. */
const FIRST_UNSEEN_SESSION_PID = 4_000_001;
const UNSEEN_SESSION_START_TICKS = 5000;
const TRANSCRIPT_DELAY_SNAPSHOTS = 12;
const STATUS_CHANGE_EVERY_SNAPSHOTS = 3;
const SESSION_CHURN_EVERY_SNAPSHOTS = 20;
const SNAPSHOT_COUNT_WRITE_EVERY_SNAPSHOTS = 10;
const MILLISECONDS_PER_SECOND = 1000;
const TRANSCRIPT_DIRECTORY_MODE = 0o700;
/** A pid on the command line: a positive whole number. */
const PID_PATTERN = /^[1-9][0-9]*$/;
const PID_SEPARATOR = ',';
/** In /proc/<pid>/stat, starttime's place among the fields after the command's closing parenthesis. */
const START_TIME_INDEX_AFTER_COMMAND = 19;
/** As the sampler names a project directory (sessions/transcript_paths.rs): every `/` and `.` of the cwd a `-`. */
const PROJECT_DIRECTORY_MANGLE_PATTERN = /[/.]/g;
const EXIT_STATUS_USAGE = 2;

const [socketPath, homeDirectory, snapshotCountPath, claudePidText, sessionPidsText] = ARGV;
const sessionPidTexts = sessionPidsText?.split(PID_SEPARATOR) ?? [];
const hasValidPids = sessionPidTexts.length >= DESK_SESSION_COUNT &&
    [claudePidText, ...sessionPidTexts].every(pidText => PID_PATTERN.test(pidText));
const arePidsValid = claudePidText === undefined || hasValidPids;
if (!socketPath || !homeDirectory || !snapshotCountPath || !arePidsValid) {
    printerr('usage: gjs -m fakeHerdrDesk.js <socket path> <home directory> <snapshot count file> ' +
        `[<claude pid> <session pids, at least ${DESK_SESSION_COUNT}, separated by commas>]`);
    System.exit(EXIT_STATUS_USAGE);
}

/** The pid the claude process of a pane is said to have; null when no pane has one. */
const claudePid = claudePidText === undefined ? null : Number(claudePidText);
/** The processes the desk's next sessions take, one each. */
const unusedSessionPids = sessionPidTexts.map(Number);
/** Each session's process, as its file names it: `{pid, startTicks}` by session id; none for one without a file. */
const processBySessionId = new Map();
let writtenSessionFileCount = 0;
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
 * @param {number} pid - A live process.
 * @returns {number} When it started, in clock ticks after boot.
 * @throws {GLib.Error} When there is no such process: the desk cannot be served as described.
 */
function startTicksOf(pid) {
    const [, statBytes] = GLib.file_get_contents(`/proc/${pid}/stat`);
    const statText = new TextDecoder().decode(statBytes);
    const fieldsAfterCommand = statText.slice(statText.lastIndexOf(')') + 1).trim().split(' ');
    return Number(fieldsAfterCommand[START_TIME_INDEX_AFTER_COMMAND]);
}

/**
 * @param {number} agentIndex - An agent's place on the desk.
 * @returns {{pid: number, startTicks: number}|null} The process its new session's file names (see the header); null for
 *     a session without a file.
 */
function processForSessionFile(agentIndex) {
    if (claudePid === null)
        return {pid: FIRST_UNSEEN_SESSION_PID + agentIndex, startTicks: UNSEEN_SESSION_START_TICKS};
    if (agentIndex === FILELESS_AGENT_INDEX)
        return null;
    const pid = unusedSessionPids.shift();
    return {pid, startTicks: startTicksOf(pid)};
}

/**
 * @param {object} agent - A desk agent.
 * @returns {string|null} Its session file's path; null when it has none.
 */
function sessionFilePathOf(agent) {
    const sessionProcess = processBySessionId.get(agent.agent_session.value);
    return sessionProcess === undefined ? null : `${sessionFilesDirectory}/${sessionProcess.pid}.json`;
}

/**
 * Writes a session's file, when it has one, its status beginning now.
 *
 * @param {object} agent - A desk agent.
 * @returns {void}
 * @throws {GLib.Error} When the file cannot be written: the desk cannot be served as described.
 */
function writeSessionFileOf(agent) {
    const sessionFilePath = sessionFilePathOf(agent);
    if (sessionFilePath === null)
        return;
    const sessionId = agent.agent_session.value;
    GLib.file_set_contents(sessionFilePath, deskSessionFileText(agent, {
        ...processBySessionId.get(sessionId), statusSinceMs: Date.now(),
        sessionId: claudePid === null ? `unseen-${sessionId}` : sessionId,
    }));
    writtenSessionFileCount++;
}

/**
 * @param {number} agentIndex - The agent's place on the desk.
 * @returns {object} A new claude agent for that place, in herdr's snapshot shape, with a pane and a session never
 *     used before. Its session file, when it has one, is written; its transcript has a path and is not written yet.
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
    const sessionProcess = processForSessionFile(agentIndex);
    if (sessionProcess !== null)
        processBySessionId.set(sessionId, sessionProcess);
    writeSessionFileOf(agent);
    return agent;
}

const sessionFilesDirectory = `${homeDirectory}/.claude/sessions`;
GLib.mkdir_with_parents(sessionFilesDirectory, TRANSCRIPT_DIRECTORY_MODE);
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
 * Adds the desk as this snapshot shows it to the desk's lines (see the header).
 *
 * @returns {void}
 * @throws {GLib.Error} When the line cannot be written.
 */
function writeDeskLine() {
    const busySessionCount =
        deskAgents.filter(agent => sessionFilePathOf(agent) !== null && isSessionFileBusy(agent)).length;
    const deskLine = `${snapshotCount} ${busySessionCount} ${writtenSessionFileCount}\n`;
    const deskLines = Gio.File.new_for_path(`${snapshotCountPath}.desk`).append_to(Gio.FileCreateFlags.NONE, null);
    deskLines.write_all(new TextEncoder().encode(deskLine), null);
    deskLines.close(null);
    writtenSessionFileCount = 0;
}

/**
 * Moves the desk on by one snapshot: a status change, a session churn and a delayed transcript when each is due, the
 * desk's line, and the count written when due. Once the home directory is gone it writes nothing and ends the program
 * instead.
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
        writeSessionFileOf(changedAgent);
        const isTranscriptDelayed = delayedTranscripts.some(delayed => delayed.agent === changedAgent);
        if (!isTranscriptDelayed)
            writeTranscriptOf(changedAgent);
    }
    if (snapshotCount % SESSION_CHURN_EVERY_SNAPSHOTS === 0) {
        const churnedAgentIndex = sessionChurnCount % DESK_SESSION_COUNT;
        const endedSessionId = deskAgents[churnedAgentIndex].agent_session.value;
        const endedSessionFilePath = sessionFilePathOf(deskAgents[churnedAgentIndex]);
        GLib.unlink(transcriptPathBySessionId.get(endedSessionId));
        transcriptPathBySessionId.delete(endedSessionId);
        if (endedSessionFilePath !== null)
            GLib.unlink(endedSessionFilePath);
        processBySessionId.delete(endedSessionId);
        const openedAgent = newAgent(churnedAgentIndex);
        deskAgents[churnedAgentIndex] = openedAgent;
        delayedTranscripts.push({agent: openedAgent, dueSnapshotCount: snapshotCount + TRANSCRIPT_DELAY_SNAPSHOTS});
        sessionChurnCount++;
    }
    while (delayedTranscripts.length > 0 && delayedTranscripts[0].dueSnapshotCount <= snapshotCount)
        writeTranscriptOf(delayedTranscripts.shift().agent);
    writeDeskLine();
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
