// The sessions source, pure: turns herdr's agent snapshot, Claude Code's session files, transcript mtimes and process
// facts (all read by the IO layer, service/sources/sessions.js) into the object parseSessionsSource in
// lib/cockpitProtocol.js rebuilds. No Gio, no GLib and no Shell import, so it runs under plain gjs.
//
// Names, ids and the mangling of a transcript path follow how Claude Code names its project directories; the sidebar
// tokens `acct` and `ctx_ok` / `ctx_warn` / `ctx_crit` are the card's own interface, read from a herdr pane's sidebar
// when the pane publishes them. So are `need_since` and `ask`. A session waits on you when any of three says so:
// herdr's state is blocked; its pane carries `need_since` (a question in prose waiting for an answer, since that time;
// `ask` is the question's first line); or its session file's status is waiting (a permission, a question or a dialog,
// since that status began; `waitingFor` says which). What a session lacks, a token or its file, is read from the others
// alone.
import {isSessionFileWaiting, restingSinceUsecOf} from './claudeSessionFiles.js';
import {guardDisplayName, guardFreeText} from './nameGuard.js';
import {COCKPIT_REDACTED_NAME, MICROSECONDS_PER_SECOND, SECONDS_PER_DAY} from './constants.js';
import {SESSION_STATES} from './cockpitProtocol.js';
import {isPlainObject, nonNegativeNumberOrNull, stringOrNull} from './jsonFields.js';

/** The `agent` value of the herdr snapshot entries that are Claude Code sessions. */
const CLAUDE_AGENT_NAME = 'claude';
/** The sidebar token carrying the account a session bills. */
const ACCOUNT_TOKEN_NAME = 'acct';
/** The sidebar tokens carrying the context usage, one per severity band; a session has at most one. */
const CONTEXT_TOKEN_NAMES = ['ctx_ok', 'ctx_warn', 'ctx_crit'];
/** The sidebar token whose presence says the session's question waits on you; its value is when it started waiting. */
const NEED_SINCE_TOKEN_NAME = 'need_since';
/** The sidebar token carrying the first line of what the session asks. */
const ASK_TOKEN_NAME = 'ask';
/** A need_since value read as a time: ten digits of whole seconds since the epoch. */
const NEED_SINCE_VALUE_PATTERN = /^\d{10}$/;
/** How far after now a need_since is still read, for a publisher whose clock runs ahead of ours. */
const NEED_SINCE_FUTURE_SKEW_SECONDS = 120;
/** How far before now a need_since is still read; an older one is not believed, and the reader takes the idle age. */
const NEED_SINCE_OLDEST_SECONDS = 7 * SECONDS_PER_DAY;
/** The marker an ask may open with, stripped before it is published. */
const ASK_MARKER = '▸ ';
/** The longest ask or waitingFor published, in characters (code points); a longer one is cut to fit CUT_MARK. */
const SHORT_TEXT_MAX_CHARS = 48;
/** What ends a text cut at SHORT_TEXT_MAX_CHARS. */
const CUT_MARK = '…';
/** herdr's state for a session blocked on you; the state history records its letter for any minute waited on you. */
const BLOCKED_STATE = 'blocked';
/** The number in a context token's value, as the hook formats it: a bar glyph, a space and "62%". */
const CONTEXT_PERCENT_PATTERN = /(\d+(?:\.\d+)?)\s*%/;
/** Matches every `/` and `.` of a cwd, which Claude Code turns into `-` in its project directory name. */
const PROJECT_DIRECTORY_MANGLE_PATTERN = /[/.]/g;
/** Where Claude Code keeps session transcripts, under the home directory. */
const CLAUDE_PROJECTS_RELATIVE_PATH = '.claude/projects';
/** Where clauth keeps per-profile runtime directories (each holds its own `projects/`), under the home directory. */
const CLAUTH_PROFILES_RELATIVE_PATH = '.clauth/profiles';
/** The VmRSS line of /proc/<pid>/status. */
const VM_RSS_PATTERN = /^VmRSS:\s+(\d+)\s*kB\s*$/m;
/** The VmSwap line of /proc/<pid>/status. */
const VM_SWAP_PATTERN = /^VmSwap:\s+(\d+)\s*kB\s*$/m;
/** /proc/<pid>/status counts memory in kibibytes. */
const BYTES_PER_KIB = 1024;

/** @typedef {import('./claudeSessionFiles.js').ClaudeSessionFile} ClaudeSessionFile */

/**
 * @param {*} agentStatus - The `agent_status` of a herdr snapshot agent; absent for an agent herdr has not classified.
 * @returns {string} The status itself when it is one of working, blocked, idle or done; otherwise 'unknown'.
 */
export function sessionStateFromAgentStatus(agentStatus) {
    const isKnownState = SESSION_STATES.includes(agentStatus) && agentStatus !== 'unknown';
    return isKnownState ? agentStatus : 'unknown';
}

/**
 * Whether a session waits on you: herdr says it is blocked (a dialog to answer), its pane carries a non-empty
 * `need_since` (a question in prose, which herdr reads as idle or done), or its session file says it waits.
 *
 * @param {object} agent - A claude agent of herdr's snapshot.
 * @param {ClaudeSessionFile|null} sessionFile - The session's file; null when it has none.
 * @returns {boolean} True when it waits on you by any of the three.
 */
function isAgentWaitingOnYou(agent, sessionFile) {
    const isBlocked = sessionStateFromAgentStatus(agent.agent_status) === BLOCKED_STATE;
    return isBlocked || hasNeedSince(agent.tokens) || isSessionFileWaiting(sessionFile);
}

/**
 * @param {*} tokens - A snapshot agent's sidebar tokens.
 * @returns {boolean} Whether they carry a non-empty `need_since`, whether or not its value reads as a time.
 */
function hasNeedSince(tokens) {
    const needSince = tokenText(tokens, NEED_SINCE_TOKEN_NAME);
    return needSince !== null && needSince !== '';
}

/**
 * The state a minute of a session's state history records (lib/sessionStateHistory.js).
 *
 * @param {object} agent - A claude agent of herdr's snapshot.
 * @param {ClaudeSessionFile|null} sessionFile - The session's file; null when it has none.
 * @returns {string} 'blocked', the waiting letter's state, when the session waits on you (isAgentWaitingOnYou);
 *     otherwise its own state (sessionStateFromAgentStatus).
 */
export function historyStateOfAgent(agent, sessionFile) {
    return isAgentWaitingOnYou(agent, sessionFile) ? BLOCKED_STATE : sessionStateFromAgentStatus(agent.agent_status);
}

/**
 * How long a session's question has waited on you, read from its pane's `need_since`.
 *
 * @param {*} tokens - A snapshot agent's sidebar tokens.
 * @param {number} nowUsec - The time the wait counts to, in microseconds since the epoch.
 * @returns {number|null} Whole seconds from need_since to now, rounded down and at least 0 (need_since may be up to
 *     NEED_SINCE_FUTURE_SKEW_SECONDS ahead); null without need_since, or when it does not read as a time: not ten
 *     digits, more than NEED_SINCE_FUTURE_SKEW_SECONDS after now, or more than NEED_SINCE_OLDEST_SECONDS before it.
 */
function waitedSecondsFromTokens(tokens, nowUsec) {
    const needSince = tokenText(tokens, NEED_SINCE_TOKEN_NAME);
    if (needSince === null || !NEED_SINCE_VALUE_PATTERN.test(needSince))
        return null;
    const needSinceSeconds = Number(needSince);
    const nowSeconds = nowUsec / MICROSECONDS_PER_SECOND;
    const isTooFarAhead = needSinceSeconds > nowSeconds + NEED_SINCE_FUTURE_SKEW_SECONDS;
    const isTooOld = needSinceSeconds < nowSeconds - NEED_SINCE_OLDEST_SECONDS;
    if (isTooFarAhead || isTooOld)
        return null;
    // A need_since within the skew ahead of now has waited no time yet, never a negative one.
    return Math.max(0, Math.floor(nowSeconds - needSinceSeconds));
}

/**
 * How long a session has waited on you: the longer of the two waits that are dated, by its pane's `need_since` and by
 * its session file, when it waits by both.
 *
 * @param {object} agent - A claude agent of herdr's snapshot.
 * @param {ClaudeSessionFile|null} sessionFile - The session's file; null when it has none.
 * @param {number} nowUsec - The time the wait counts to, in microseconds since the epoch.
 * @returns {number|null} Whole seconds; null when neither dates a wait, so that a reader takes the idle age.
 */
function waitedSecondsOf(agent, sessionFile, nowUsec) {
    const isFileWaitDated = isSessionFileWaiting(sessionFile) && sessionFile.statusSinceUsec !== null;
    const waits = [
        waitedSecondsFromTokens(agent.tokens, nowUsec),
        isFileWaitDated ? secondsSince(sessionFile.statusSinceUsec, nowUsec) : null,
    ].filter(waitedSeconds => waitedSeconds !== null);
    return waits.length === 0 ? null : Math.max(...waits);
}

/**
 * A short text of another program's, as it is published: through guardFreeText, then cut at SHORT_TEXT_MAX_CHARS
 * characters.
 *
 * @param {string} text - The text.
 * @returns {string} The text; COCKPIT_REDACTED_NAME whole when it carries a control character or a secret shape
 *     anywhere, past the cut too.
 */
function guardedShortText(text) {
    const guardedText = guardFreeText(text);
    const characters = [...guardedText];
    if (characters.length <= SHORT_TEXT_MAX_CHARS)
        return guardedText;
    const keptCharacters = characters.slice(0, SHORT_TEXT_MAX_CHARS - 1).join('');
    return `${keptCharacters}${CUT_MARK}`;
}

/**
 * The first line of a session's question, as it is published: its `ask` token with a leading ASK_MARKER stripped,
 * through guardedShortText.
 *
 * @param {*} tokens - A snapshot agent's sidebar tokens.
 * @returns {string|null} The ask; null when the token is absent, not text, or empty once its marker is stripped.
 */
function askFromTokens(tokens) {
    const askToken = tokenText(tokens, ASK_TOKEN_NAME);
    if (askToken === null)
        return null;
    const askText = askToken.startsWith(ASK_MARKER) ? askToken.slice(ASK_MARKER.length) : askToken;
    return askText === '' ? null : guardedShortText(askText);
}

/**
 * The name a session row shows: the first of the workspace label and the last path segment of the cwd that is a
 * non-empty string, through guardDisplayName.
 *
 * @param {object} names - What can name the session.
 * @param {string|null} names.workspaceLabel - The label of the session's herdr workspace.
 * @param {string|null} names.cwd - The session's working directory.
 * @returns {string} The guarded name; COCKPIT_REDACTED_NAME when nothing names the session or the pick is rejected.
 */
export function displayNameForSession({workspaceLabel, cwd}) {
    const candidates = [workspaceLabel, lastPathSegment(cwd)];
    const chosenName = candidates.find(candidate => typeof candidate === 'string' && candidate !== '');
    return chosenName === undefined ? COCKPIT_REDACTED_NAME : guardDisplayName(chosenName);
}

/**
 * How long a session has been idle. Its session file says it, for a session that does nothing of its own: since its
 * status began (restingSinceUsecOf), and not since its transcript was last written, which a backup or another tool can
 * do to a session idle for days. For a busy session it is the time since its last output, its transcript's age (Claude
 * appends to it while it works), or since it became busy where that is later. Without a session file it is the
 * transcript's age, else the age of its process, which is an upper bound and so flagged.
 *
 * @param {object} times - What is known about the session's activity.
 * @param {ClaudeSessionFile|null} [times.sessionFile] - The session's file; null when it has none.
 * @param {number|null} times.transcriptMtimeUsec - The transcript's modification time, in microseconds since the
 *     epoch; null when no transcript was found, or none was looked for.
 * @param {number|null} times.processStartedAtUsec - When the session's process started, in microseconds since the
 *     epoch; null when unknown.
 * @param {number} times.nowUsec - The current time, in microseconds since the epoch.
 * @returns {{idleSeconds: number|null, idleFromProcessAge: boolean}} Whole seconds, rounded down and at least 0;
 *     null seconds (and false) when no time is known.
 */
export function idleAgeForSession({sessionFile = null, transcriptMtimeUsec, processStartedAtUsec, nowUsec}) {
    const restingSinceUsec = restingSinceUsecOf(sessionFile);
    const lastOutputTimesUsec = [transcriptMtimeUsec, sessionFile?.statusSinceUsec].filter(Number.isFinite);
    const lastOutputUsec = lastOutputTimesUsec.length === 0 ? null : Math.max(...lastOutputTimesUsec);
    const lastActiveUsec = restingSinceUsec ?? lastOutputUsec;
    if (lastActiveUsec !== null)
        return {idleSeconds: secondsSince(lastActiveUsec, nowUsec), idleFromProcessAge: false};
    if (Number.isFinite(processStartedAtUsec))
        return {idleSeconds: secondsSince(processStartedAtUsec, nowUsec), idleFromProcessAge: true};
    return {idleSeconds: null, idleFromProcessAge: false};
}

/**
 * Where a session's transcript may be. The IO layer checks the first entry, then searches under the two roots:
 * every project directory of `.claude/projects`, and the `runtime-*` directories' `projects` of every
 * profile under `.clauth/profiles`, for `<sessionId>.jsonl`.
 *
 * @param {object} session - The session.
 * @param {string|null} session.cwd - The session's working directory.
 * @param {string|null} session.sessionId - The Claude session id.
 * @param {string} session.homeDirectory - The user's home directory.
 * @returns {string[]} The exact path (the cwd with every `/` and `.` replaced by `-` names the project directory),
 *     then `<home>/.claude/projects`, then `<home>/.clauth/profiles`; an empty list without a cwd or session id.
 */
export function transcriptPathCandidates({cwd, sessionId, homeDirectory}) {
    if (!cwd || !sessionId)
        return [];
    const claudeProjectsRoot = `${homeDirectory}/${CLAUDE_PROJECTS_RELATIVE_PATH}`;
    const projectDirectoryName = cwd.replace(PROJECT_DIRECTORY_MANGLE_PATTERN, '-');
    return [
        `${claudeProjectsRoot}/${projectDirectoryName}/${sessionId}.jsonl`,
        claudeProjectsRoot,
        `${homeDirectory}/${CLAUTH_PROFILES_RELATIVE_PATH}`,
    ];
}

/**
 * @param {string} text - The text of /proc/<pid>/status.
 * @returns {number|null} VmRSS plus VmSwap (when present), in bytes; null when VmRSS is absent.
 */
export function memoryBytesFromProcStatus(text) {
    const residentKib = kibFromStatusLine(text, VM_RSS_PATTERN);
    if (residentKib === null)
        return null;
    return (residentKib + (kibFromStatusLine(text, VM_SWAP_PATTERN) ?? 0)) * BYTES_PER_KIB;
}

/**
 * Reads the workspace labels out of herdr's snapshot, keyed as herdr keys them: by `workspace_id`.
 *
 * @param {*} snapshot - herdr's snapshot (the `snapshot` of session.snapshot's result).
 * @returns {Object<string, string>} Each workspace's label by its `workspace_id`; a workspace without both is left
 *     out, and a snapshot without a `workspaces` list gives none.
 */
export function workspaceLabelsByIdFromSnapshot(snapshot) {
    const workspaces = isPlainObject(snapshot) && Array.isArray(snapshot.workspaces) ? snapshot.workspaces : [];
    const workspaceLabelsById = {};
    workspaces.filter(isPlainObject).forEach(workspace => {
        const workspaceId = stringOrNull(workspace.workspace_id);
        const label = stringOrNull(workspace.label);
        if (workspaceId !== null && label !== null)
            workspaceLabelsById[workspaceId] = label;
    });
    return workspaceLabelsById;
}

/**
 * @param {object} agent - A claude agent of herdr's snapshot.
 * @returns {string} The session's key: its pane and its Claude session id, as one string (a JSON pair, so no id can
 *     collide with another's halves). A claude restarted in the same pane has a new session id, so a new key, while
 *     its row's id (sessionRowId) stays the pane's; one resumed under the same session id keeps the old process's
 *     facts until the next full sample. The IO layer keys its facts by it, and the state history too.
 */
export function sessionKeyOf(agent) {
    const sessionId = isPlainObject(agent.agent_session) ? stringOrNull(agent.agent_session.value) : null;
    return JSON.stringify([stringOrNull(agent.pane_id), sessionId]);
}

/**
 * Builds the sessions source, in the shape parseSessionsSource reads back.
 *
 * @param {object} inputs - Everything the IO layer gathered.
 * @param {Array<object>} inputs.agents - The `agents` of herdr's snapshot; those whose `agent` is not 'claude' are
 *     skipped.
 * @param {Object<string, string>} inputs.workspaceLabelsById - herdr workspace labels by workspace id.
 * @param {Map<string, ClaudeSessionFile>} [inputs.sessionFileBySessionId] - Each session's file (Claude Code's, read by
 *     lib/claudeSessionFiles.js) by session id; a session it does not hold, or no map at all, is read without one.
 * @param {Object<string, number|null>} inputs.transcriptMtimeUsecBySessionId - Transcript modification times by
 *     session id, in microseconds; a session with no transcript is missing or null.
 * @param {Object<string, {pid: number|null, startedAtUsec: number|null}>} inputs.processInfoByPaneId - The pane's
 *     Claude process, from herdr's `pane.process_info` reply: its pid and start time in microseconds since the epoch.
 * @param {Object<string, number|null>} inputs.memoryBytesByPaneId - The pane's Claude process memory in bytes; a
 *     process that vanished is missing or null.
 * @param {Map<string, string>} [inputs.stateHistoryBySessionKey] - Each session's state history (one letter a minute,
 *     lib/sessionStateHistory.js) by sessionKeyOf; a session it does not hold, or no map at all, publishes null.
 * @param {number} inputs.nowUsec - The current time, in microseconds since the epoch.
 * @param {number} inputs.sampledAtUsec - Copied into the source (the scheduler overwrites it).
 * @param {number} inputs.intervalSeconds - Copied into the source (the scheduler overwrites it).
 * @param {boolean} inputs.herdrRunning - Whether herdr answered.
 * @returns {object} `{sampledAtUsec, intervalSeconds, herdrRunning, totalMemoryBytes, counts, waitingCount, rows}`:
 *     one row per claude agent, largest memory first (unknown memory last, ties by name); `counts` per SESSION_STATES
 *     entry; `waitingCount` the rows waiting on you; `totalMemoryBytes` the sum of the known memory.
 */
export function buildSessionsSource(inputs) {
    const {agents, sampledAtUsec, intervalSeconds, herdrRunning} = inputs;
    const rows = agents
        .filter(agent => isPlainObject(agent) && agent.agent === CLAUDE_AGENT_NAME)
        .map(agent => buildSessionRow(agent, inputs))
        .sort(compareRowsByMemoryThenName);
    const knownMemoryBytes = rows.map(row => row.memoryBytes).filter(memoryBytes => memoryBytes !== null);
    return {
        sampledAtUsec,
        intervalSeconds,
        herdrRunning,
        totalMemoryBytes: knownMemoryBytes.reduce((sum, memoryBytes) => sum + memoryBytes, 0),
        counts: Object.fromEntries(SESSION_STATES.map(state => [state, rows.filter(row => row.state === state).length])),
        waitingCount: rows.filter(row => row.isWaitingOnYou).length,
        rows,
    };
}

/**
 * @param {object} agent - One claude agent of herdr's snapshot.
 * @param {object} inputs - The inputs of buildSessionsSource.
 * @returns {object} The agent's row. Its waiting facts: `isWaitingOnYou` (isAgentWaitingOnYou); `waitedSeconds`
 *     (waitedSecondsOf), null when the session does not wait on you or nothing dates its wait, so that a reader takes
 *     the idle age; `ask` (askFromTokens), null while the pane carries no need_since; and `waitingFor`, what its
 *     session file says it waits for (guardedShortText), which only a row that has it carries.
 */
function buildSessionRow(agent, inputs) {
    const workspaceId = stringOrNull(agent.workspace_id);
    const paneId = stringOrNull(agent.pane_id);
    const sessionId = isPlainObject(agent.agent_session) ? stringOrNull(agent.agent_session.value) : null;
    const sessionFile = inputs.sessionFileBySessionId?.get(sessionId) ?? null;
    const processInfo = ownValue(inputs.processInfoByPaneId, paneId);
    const idleAge = idleAgeForSession({
        sessionFile,
        transcriptMtimeUsec: ownValue(inputs.transcriptMtimeUsecBySessionId, sessionId) ?? null,
        processStartedAtUsec: isPlainObject(processInfo) ? processInfo.startedAtUsec ?? null : null,
        nowUsec: inputs.nowUsec,
    });
    const isWaitingOnYou = isAgentWaitingOnYou(agent, sessionFile);
    const waitingFor = sessionFile?.waitingFor ?? null;
    return {
        id: sessionRowId(workspaceId, paneId, sessionId),
        name: displayNameForSession({
            workspaceLabel: ownValue(inputs.workspaceLabelsById, workspaceId) ?? null,
            cwd: stringOrNull(agent.cwd),
        }),
        state: sessionStateFromAgentStatus(agent.agent_status),
        idleSeconds: idleAge.idleSeconds,
        idleFromProcessAge: idleAge.idleFromProcessAge,
        memoryBytes: nonNegativeNumberOrNull(ownValue(inputs.memoryBytesByPaneId, paneId)),
        workspaceId,
        paneId,
        account: accountFromTokens(agent.tokens),
        contextPercent: contextPercentFromTokens(agent.tokens),
        stateHistory: inputs.stateHistoryBySessionKey?.get(sessionKeyOf(agent)) ?? null,
        isWaitingOnYou,
        waitedSeconds: isWaitingOnYou ? waitedSecondsOf(agent, sessionFile, inputs.nowUsec) : null,
        // An ask belongs to the question need_since dates: one left on a pane without it is not published.
        ask: hasNeedSince(agent.tokens) ? askFromTokens(agent.tokens) : null,
        // Few rows wait at once, so the field is left out of the others, not sent as null in each.
        ...waitingFor === null ? {} : {waitingFor: guardedShortText(waitingFor)},
    };
}

/**
 * @param {string|null} workspaceId - The herdr workspace id.
 * @param {string|null} paneId - The herdr pane id.
 * @param {string|null} sessionId - The Claude session id.
 * @returns {string} `<workspaceId>:<paneId>`; the pane id alone without a workspace id; the session id without
 *     either; an empty string when none is known (parseSessionsSource then drops the row).
 */
function sessionRowId(workspaceId, paneId, sessionId) {
    if (paneId === null)
        return sessionId ?? '';
    return workspaceId === null ? paneId : `${workspaceId}:${paneId}`;
}

/**
 * @param {*} tokens - A snapshot agent's sidebar tokens (token name to value).
 * @param {string} tokenName - The token to read.
 * @returns {string|null} The token's value; null when absent or not text.
 */
function tokenText(tokens, tokenName) {
    return isPlainObject(tokens) ? stringOrNull(tokens[tokenName]) : null;
}

/**
 * @param {*} tokens - A snapshot agent's sidebar tokens.
 * @returns {string|null} The `acct` token through guardDisplayName; null when the agent has none.
 */
function accountFromTokens(tokens) {
    const account = tokenText(tokens, ACCOUNT_TOKEN_NAME);
    return account === null ? null : guardDisplayName(account);
}

/**
 * @param {*} tokens - A snapshot agent's sidebar tokens.
 * @returns {number|null} The percent in whichever `ctx_*` token is present, as the hook formats it ("▅ 62%"); null
 *     when none is present or its value holds no percent.
 */
function contextPercentFromTokens(tokens) {
    for (const tokenName of CONTEXT_TOKEN_NAMES) {
        const match = CONTEXT_PERCENT_PATTERN.exec(tokenText(tokens, tokenName) ?? '');
        if (match !== null)
            return Number(match[1]);
    }
    return null;
}

/**
 * @param {object} row - A session row.
 * @param {object} otherRow - Another session row.
 * @returns {number} Negative when `row` sorts first: more memory first, unknown memory last, ties by name.
 */
function compareRowsByMemoryThenName(row, otherRow) {
    const hasMemory = row.memoryBytes !== null;
    const otherHasMemory = otherRow.memoryBytes !== null;
    if (hasMemory !== otherHasMemory)
        return hasMemory ? -1 : 1;
    if (hasMemory && row.memoryBytes !== otherRow.memoryBytes)
        return otherRow.memoryBytes - row.memoryBytes;
    if (row.name === otherRow.name)
        return 0;
    return row.name < otherRow.name ? -1 : 1;
}

/**
 * @param {*} lookup - An object used as a map.
 * @param {string|null} key - The key to read.
 * @returns {*} The lookup's own value for the key; undefined when the key is null, or not an own key.
 */
function ownValue(lookup, key) {
    return key !== null && isPlainObject(lookup) && Object.hasOwn(lookup, key) ? lookup[key] : undefined;
}

/**
 * @param {*} path - A path.
 * @returns {string|null} The last non-empty segment of the path; null when it is not a path with one.
 */
function lastPathSegment(path) {
    if (typeof path !== 'string')
        return null;
    return path.split('/').filter(segment => segment !== '').pop() ?? null;
}

/**
 * @param {number} sinceUsec - A past time, in microseconds since the epoch.
 * @param {number} nowUsec - The current time, in the same unit.
 * @returns {number} Whole seconds from then to now, rounded down; 0 for a time in the future.
 */
function secondsSince(sinceUsec, nowUsec) {
    return Math.max(0, Math.floor((nowUsec - sinceUsec) / MICROSECONDS_PER_SECOND));
}

/**
 * @param {string} text - The text of /proc/<pid>/status.
 * @param {RegExp} linePattern - A pattern whose first group is a count of kibibytes.
 * @returns {number|null} The count; null when the line is absent.
 */
function kibFromStatusLine(text, linePattern) {
    const match = linePattern.exec(typeof text === 'string' ? text : '');
    return match === null ? null : Number(match[1]);
}
