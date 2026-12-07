// A desk of Claude Code sessions as herdr's `session.snapshot` describes it: the agents, and the rest of a snapshot,
// which the cockpit service hardly reads. fakeHerdrDesk.js serves it on a socket and moves it on;
// cockpitChangedSize.test.js gives it to the sessions source as it stands. And the session file Claude Code would write
// for an agent, as text. Pure: no socket, no file, no clock.
//
// - The desk holds DESK_SESSION_COUNT claude agents over DESK_WORKSPACE_COUNT labelled workspaces, each with an
//   account token and a context token, every NEED_SINCE_EVERY_NTH_AGENT-th waiting on you by `need_since` and `ask`.
// - A snapshot also carries what herdr sends and the service does not read: the workspaces' worktrees, the tabs, the
//   panes (the agents' and PLAIN_PANE_COUNT others) and the tabs' layouts. With them a reply is about 90 KB, the size
//   herdr 0.9.1 sends for a desk this full, so the service reads it in two chunks, as it does there.

import {sessionFileText} from './claudeSessionFileTexts.js';

/** How many Claude Code sessions the desk holds. */
export const DESK_SESSION_COUNT = 42;
const DESK_WORKSPACE_COUNT = 31;
const DESK_TAB_COUNT = 47;
const PLAIN_PANE_COUNT = 10;
const PROJECT_DIRECTORY_COUNT = 12;
const NEED_SINCE_EVERY_NTH_AGENT = 7;
const PERCENT_RANGE = 100;
/** Each agent's context percent is its place times this, so the desk spreads over the range. */
const CONTEXT_PERCENT_STEP = 7;
const SESSION_NUMBER_DIGITS = 12;
/** The statuses an agent goes through, in order; agentIndex + state_change_seq is its place in the cycle. */
const STATUS_CYCLE = ['working', 'idle', 'blocked', 'idle', 'done', 'working'];
/** What a session's file says its status is, by herdr's for its pane. */
const SESSION_FILE_STATUS_BY_AGENT_STATUS = {working: 'busy', idle: 'idle', blocked: 'waiting', done: 'shell'};
/** The session file's status of a session at work: the sessions source looks for that session's transcript. */
const BUSY_SESSION_FILE_STATUS = SESSION_FILE_STATUS_BY_AGENT_STATUS.working;
/** A worktree's path up to its branch, and a repository's up to its number: as long as they run on a desk in use. */
const WORKTREE_PATH_PREFIX = '/home/someone/.worktrees/a-repository-name';
export const REPOSITORY_PATH_PREFIX = '/home/someone/Projects/a-repository-name';
const PANE_SCROLL = {offset_from_bottom: 0, max_offset_from_bottom: 4180, viewport_rows: 61};
const PANE_AREA = {x: 36, y: 1, width: 283, height: 62};
const ACCOUNT_NAMES = ['account-a', 'account-b', 'account-c'];
const CONTEXT_TOKEN_NAMES = ['ctx_ok', 'ctx_warn', 'ctx_crit'];

/**
 * @param {number} agentIndex - The agent's place on the desk.
 * @param {number} stateChangeSeq - How many times its status has changed, its first one included.
 * @returns {string} The agent's status then. STATUS_CYCLE repeats statuses, so it is read by place, never by status.
 */
export function deskStatusOf(agentIndex, stateChangeSeq) {
    return STATUS_CYCLE[(agentIndex + stateChangeSeq) % STATUS_CYCLE.length];
}

/**
 * @param {object} place - Which agent.
 * @param {number} place.agentIndex - Its place on the desk, from 0.
 * @param {number} place.paneNumber - Its pane's number.
 * @param {number} place.sessionNumber - Its session's number.
 * @param {number} place.openedAtSeconds - When it was opened, in seconds since the epoch: an agent that waits on you by
 *     `need_since` has waited since then.
 * @returns {object} The claude agent of that place, in herdr's snapshot shape.
 */
export function deskAgent({agentIndex, paneNumber, sessionNumber, openedAtSeconds}) {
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
        tokens.need_since = String(openedAtSeconds);
        tokens.ask = `Which of the two layouts for part ${agentIndex}?`;
    }
    return {
        agent: 'claude',
        agent_session: {agent: 'claude', kind: 'session', source: 'hook', value: sessionId},
        agent_status: deskStatusOf(agentIndex, 1),
        cwd, focused: false, foreground_cwd: cwd, pane_id: `${workspaceId}:p${paneNumber}`, revision: 1,
        state_change_seq: 1, tab_id: `${workspaceId}:t1`, terminal_id: `term-${paneNumber}`,
        terminal_title: `✳ ${terminalTitle}`, terminal_title_stripped: terminalTitle, tokens,
        workspace_id: workspaceId,
    };
}

/**
 * @param {object} agent - A desk agent.
 * @returns {boolean} Whether its session's file says it is at work.
 */
export function isSessionFileBusy(agent) {
    return SESSION_FILE_STATUS_BY_AGENT_STATUS[agent.agent_status] === BUSY_SESSION_FILE_STATUS;
}

/**
 * @param {object} agent - A desk agent.
 * @param {object} process - Its claude process, and the rest of what its file says.
 * @param {number} process.pid - The process.
 * @param {number} process.startTicks - When it started, in clock ticks after boot.
 * @param {number} process.statusSinceMs - When the agent's status began, in milliseconds since the epoch.
 * @param {string} [process.sessionId] - The session the file is of, when it is not the agent's own.
 * @returns {string} The text of the session file Claude Code would write for it.
 */
export function deskSessionFileText(agent, {pid, startTicks, statusSinceMs, sessionId = agent.agent_session.value}) {
    const status = SESSION_FILE_STATUS_BY_AGENT_STATUS[agent.agent_status];
    const waitingFor = status === 'waiting' ? 'permission prompt' : undefined;
    return sessionFileText({pid, sessionId, startTicks, status, statusSinceMs, waitingFor, cwd: agent.cwd});
}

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

/**
 * @param {Array<object>} deskAgents - The desk's agents, as deskAgent makes them.
 * @returns {object} herdr's snapshot of the desk with those agents.
 */
export function deskSnapshot(deskAgents) {
    const agentPanes = deskAgents.map(agent => ({...agent, scroll: PANE_SCROLL}));
    return {
        version: '0.9.1', protocol: 22, workspaces: deskWorkspaces, tabs: deskTabs,
        panes: [...agentPanes, ...deskPlainPanes], layouts: deskLayouts, agents: deskAgents,
    };
}
