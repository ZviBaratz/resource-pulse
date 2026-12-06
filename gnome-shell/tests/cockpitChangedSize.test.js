// The size of the cockpit's `Changed` for its sessions source: the real source (service/sources/sessions.js) sampling
// herdrDesk.js's desk once a minute for over an hour, on fakes and a hand-driven clock, then written as the service
// writes it (lib/cockpitProtocol.js's buildChangedPayload). Every full sample of the service sends one, and the shell
// parses it, so a field added to each session is paid for that many times a minute. Nothing in the row depends on the
// host, so the size is held exactly: a change that moves it states the new figure here and in the guide.
import {test, assertEqual} from './harness.js';

import {
    SESSION_STATE_HISTORY_CELLS, buildChangedPayload,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import {
    MICROSECONDS_PER_SECOND, SESSIONS_WATCHED_INTERVAL_SECONDS,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import {SessionsSource} from '../extensions/resource-pulse@zvibaratz.github.io/service/sources/sessions.js';
import {DESK_SESSION_COUNT, deskAgent, deskSnapshot} from './herdrDesk.js';

/** The bytes of a `Changed` that carries the desk's sessions, each with a full hour of states. */
const SESSIONS_CHANGED_BYTES = 14_551;
const SECONDS_PER_MINUTE = 60;
/** The first sample's time, in seconds since the epoch: ten digits, as every real one has. */
const FIRST_SAMPLE_SECONDS = 1_800_000_000;
/** Enough samples, a minute apart, to fill every session's history. */
const SAMPLE_COUNT = SESSION_STATE_HISTORY_CELLS + 1;
/** Each session's transcript was written this much longer before the last sample than the one's before it. */
const IDLE_STEP_SECONDS = 137;
/** Each session's claude process holds about this much memory, as one in use does. */
const SESSION_MEMORY_KIB = 412_345;
const FIRST_CLAUDE_PID = 100_000;
const PROC_STATUS_PATH_PATTERN = /^\/proc\/\d+\/status$/;
/** A claude process's /proc/<pid>/stat line: pgrp and tpgid are equal, so it is in its terminal's foreground. */
const FOREGROUND_PROCESS_STAT = '1 (claude) S 1 1 1 34816 1 0 0 0 0 0 0 0 0 0 20 0 1 0 5000 0 0';

/**
 * Samples the desk once a minute until every history is full.
 *
 * @returns {Promise<object>} The last sample's sessions source, its interval set as the scheduler sets it.
 */
async function sessionsSourceAfterAnHour() {
    let nowSeconds = FIRST_SAMPLE_SECONDS;
    const lastSampleSeconds = FIRST_SAMPLE_SECONDS + (SAMPLE_COUNT - 1) * SECONDS_PER_MINUTE;
    const deskAgents = Array.from({length: DESK_SESSION_COUNT}, (_unused, agentIndex) => deskAgent({
        agentIndex, paneNumber: agentIndex + 1, sessionNumber: agentIndex + 1, openedAtSeconds: FIRST_SAMPLE_SECONDS,
    }));
    const agentIndexByPaneId = new Map(deskAgents.map((agent, agentIndex) => [agent.pane_id, agentIndex]));
    const herdrClient = {
        request(method, {pane_id: paneId} = {}) {
            if (method === 'session.snapshot')
                return Promise.resolve({type: 'session_snapshot', snapshot: deskSnapshot(deskAgents)});
            const claudeProcess = {pid: FIRST_CLAUDE_PID + agentIndexByPaneId.get(paneId), name: 'claude'};
            return Promise.resolve({process_info: {pane_id: paneId, foreground_processes: [claudeProcess]}});
        },
    };
    const source = new SessionsSource({
        configHome: '/nonexistent/config', homeDirectory: '/nonexistent/home', herdrClient,
        readFile: path => PROC_STATUS_PATH_PATTERN.test(path)
            ? `VmRSS:\t${SESSION_MEMORY_KIB} kB\nVmSwap:\t0 kB\n` : FOREGROUND_PROCESS_STAT,
        statFile: path => {
            const agentIndex = deskAgents.findIndex(agent => path.includes(agent.agent_session.value));
            return (lastSampleSeconds - agentIndex * IDLE_STEP_SECONDS) * MICROSECONDS_PER_SECOND;
        },
        listDirectory: () => [],
        nowUsec: () => nowSeconds * MICROSECONDS_PER_SECOND,
        monotonicUsec: () => nowSeconds * MICROSECONDS_PER_SECOND,
        logWriter: line => {
            throw new Error(`the source logged: ${line}`);
        },
        collectGarbage: () => {},
    });
    let sessions = await source.sample();
    while (nowSeconds < lastSampleSeconds) {
        nowSeconds += SECONDS_PER_MINUTE;
        sessions = await source.sample();
    }
    return {...sessions, intervalSeconds: SESSIONS_WATCHED_INTERVAL_SECONDS};
}

test(`cockpitChangedSize: a Changed of ${DESK_SESSION_COUNT} sessions, each with an hour of states, is ` +
    `${SESSIONS_CHANGED_BYTES} bytes`, async () => {
    const sessions = await sessionsSourceAfterAnHour();
    const changedText = buildChangedPayload({publishedAtUsec: sessions.sampledAtUsec, sources: {sessions}});
    // What makes the size the real one: every session has a row, with its memory, its idle age and a full history.
    const writtenRows = JSON.parse(changedText).sources.sessions.rows;
    const completeRows = writtenRows.filter(row => row.stateHistory.length === SESSION_STATE_HISTORY_CELLS &&
        row.memoryBytes !== null && row.idleSeconds !== null);
    assertEqual({
        rowCount: writtenRows.length, completeRowCount: completeRows.length,
        changedBytes: new TextEncoder().encode(changedText).length,
    }, {rowCount: DESK_SESSION_COUNT, completeRowCount: DESK_SESSION_COUNT, changedBytes: SESSIONS_CHANGED_BYTES});
});
