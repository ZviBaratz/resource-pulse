// The sessions source's IO: herdr's snapshot, Claude Code's session files, and what only /proc, a transcript's mtime or
// herdr's `pane.process_info` says, gathered for lib/sessions.js's buildSessionsSource. Every read is injectable; the
// defaults are the real ones (service/sources/sourceIo.js and service/herdrSocket.js).
//
// Every sample starts with a `session.snapshot` request, then brings the session files up to date
// (service/sources/claudeSessionFiles.js): for each session, its status and since when, what it waits for, and its
// process. A sample is one of two kinds.
// - A FULL sample then reads each session's facts, one claude agent at a time: /proc/<pid>/status for the claude
//   process's memory, and for a busy session its transcript stat'ed, whose age is the time since its last output (the
//   exact path first, then where it was last found, then the two search roots, each directory listed at most once per
//   sample).
// - A SNAPSHOT TICK reads nothing more, but for the process of a session file that is new: it rebuilds the rows from
//   the snapshot (state, name, account, context), the session files and the last full sample's facts, and counts each
//   idle age to that full sample's time, not to now, so a tick that changes nothing drawn resolves the same object and
//   the scheduler publishes nothing (unless the tick starts a minute, which adds a cell to every state history).
// A sample is a tick while the last full sample is younger than SESSION_FACTS_MAX_AGE_SECONDS and holds facts for
// every claude session in the snapshot (the same pane and session id), and every session it read from a file still has
// one; otherwise it is full. At the watched pace
// (10 s) that makes every third sample full; at the unwatched pace (60 s), every sample. herdr not running forgets
// the facts. Every sample that resolves with rows, full or tick, also records each session's state in the source's
// state history (lib/sessionStateHistory.js), the waiting letter for a session waiting on you, whichever source says so
// (lib/sessions.js historyStateOfAgent), which herdr not running leaves as it was.
//
// A SESSION WITHOUT A FILE is read from herdr, /proc and its transcript alone: a teammate of an agent team, for which
// Claude Code writes none; any session of a Claude Code whose files this version cannot read; one whose file's process
// is gone; and one with two live processes or two panes, whose id does not tell a pane's file from the other's. Its
// transcript is stat'ed whatever its state. The process start time, its idle age's fallback when no transcript is
// found, comes from /proc/<pid>/stat's starttime and /proc/stat's btime: herdr's process_info carries no start time.
// Its pane's claude process is REMEMBERED across samples: herdr is asked (`pane.process_info`) for a pane that is new,
// whose remembered process exited, whose pid now names another process (its /proc/<pid>/stat starttime differs), whose
// process left its terminal's foreground group (its stat line's pgrp is no longer its tpgid), or whose answer is
// PROCESS_INFO_MAX_AGE_SECONDS old; otherwise the remembered answer stands. Asking every pane at every sample was 85 %
// of the cockpit service's CPU on 25 sessions (about 2.2 ms of CPU per request). A pane's foreground process is the
// session when its argv[0] (else argv0, else the name) has the basename `claude` or is a path under `/claude/versions/`
// (the versioned binary teammates run), or when the process is named `claude`. Its cwd, when herdr gives one, names the
// transcript's project directory.
//
// After a sample, garbage is collected (collectGarbage) when GARBAGE_COLLECTION_INTERVAL_SECONDS have passed since the
// last collection: herdr's replies arrive as GLib.Bytes, native memory that SpiderMonkey does not count towards a
// collection, so without one the service's memory climbed by about 400 KB per sample until the unit's MemoryHigh
// pushed it to swap. A collection cost about as much CPU as the rest of a full sample (about 7 ms; both measured
// before snapshot ticks, which cost about 4 ms), so the watched pace (10 s) collects every fifth sample, and the
// unwatched pace (60 s) after every sample.
//
// Once per COMPILED_CODE_DROP_INTERVAL_SECONDS the collection due also drops SpiderMonkey's compiled code
// (collectGarbageAndCode). SpiderMonkey keeps all of it, and the caches of its call sites, through a collection that
// compiled code asked for, and drops both in one that runs with no compiled code on the stack. sample() is soon
// compiled, so the collections it asks for keep them, and they piled up: by about 1 MiB over 14,400 samples of a copy
// at a hundred times the watched pace, as many as 40 hours of watching take. What is still in use has to be compiled
// again after a drop: in that copy one an hour cost about 1 % more CPU, and one every ten minutes 10 %.
import GLib from 'gi://GLib';
import System from 'system';

import {restingSinceUsecOf} from '../../lib/claudeSessionFiles.js';
import {COCKPIT_LOG_PREFIX, HERDR_REQUEST_TIMEOUT_MS, MICROSECONDS_PER_SECOND} from '../../lib/constants.js';
import {RateLimitedLogger, describeError} from '../../lib/errorLog.js';
import {isPlainObject, stringOrNull} from '../../lib/jsonFields.js';
import {isPid, procPidStatPath, procPidStatusPath, processIdentityFrom} from '../../lib/procPid.js';
import {
    buildSessionsSource, historyStateOfAgent, memoryBytesFromProcStatus, sessionKeyOf, transcriptPathCandidates,
    workspaceLabelsByIdFromSnapshot,
} from '../../lib/sessions.js';
import {SessionStateHistory, minuteIndexOfUsec} from '../../lib/sessionStateHistory.js';
import {SESSION_STATES} from '../../lib/cockpitProtocol.js';
import {HERDR_ERROR_CODES, HerdrSocketClient, herdrSocketPath} from '../herdrSocket.js';
import {ClaudeSessionFiles} from './claudeSessionFiles.js';
import {
    listEntryNames, listedFileModificationTimeUsecOrNull, modificationTimeUsecOrNull, readFileRefusingSecrets,
} from './sourceIo.js';

/** The source's name, as COCKPIT_SOURCE_NAMES lists it. */
const SOURCE_NAME = 'sessions';
const SNAPSHOT_METHOD = 'session.snapshot';
const PROCESS_INFO_METHOD = 'pane.process_info';
/** The `agent` of the snapshot agents that are Claude Code sessions. */
const CLAUDE_AGENT_NAME = 'claude';
/** The basename of Claude Code's launcher, and the name herdr reports for it. */
const CLAUDE_PROCESS_NAME = 'claude';
/** Part of the path of the versioned binary Claude Code runs teammates as (its process name is the bare version). */
const CLAUDE_VERSIONED_BINARY_PATH_FRAGMENT = '/claude/versions/';
/** herdr rejections that mean herdr is not running: no socket at all, or nothing answering on it. */
const HERDR_NOT_RUNNING_CODES = [HERDR_ERROR_CODES.NO_SOCKET, HERDR_ERROR_CODES.CONNECT_REFUSED];
/** Under a clauth profile, the directories whose `projects` hold transcripts start with this. */
const CLAUTH_RUNTIME_DIRECTORY_PREFIX = 'runtime-';
/** Under a clauth runtime directory, where its project directories are. */
const CLAUTH_RUNTIME_PROJECTS_DIRECTORY_NAME = 'projects';
const TRANSCRIPT_FILE_SUFFIX = '.jsonl';
/** /proc/stat: its btime line is the boot time, in seconds since the epoch. */
const PROC_STAT_PATH = '/proc/stat';
const BOOT_TIME_PATTERN = /^btime\s+(\d+)\s*$/m;
/** The clock ticks per second of /proc/<pid>/stat's starttime: USER_HZ, 100 on every Linux this runs on. */
const CLOCK_TICKS_PER_SECOND = 100;
/**
 * How old a pane's remembered claude process (its `pane.process_info` answer) may be before herdr is asked again even
 * though that process still lives. It bounds how long the source can disagree with herdr about which process is the
 * pane's foreground claude (a claude suspended to its shell keeps its pid and start time).
 */
export const PROCESS_INFO_MAX_AGE_SECONDS = 600;
const PROCESS_INFO_MAX_AGE_USEC = PROCESS_INFO_MAX_AGE_SECONDS * MICROSECONDS_PER_SECOND;
/**
 * How old the last full sample's facts (each session's transcript mtime, claude process and memory) may be for a sample
 * to reuse them and take the snapshot alone (see the header). Below 30 s by more than GLib's whole-second timer jitter,
 * so that at the watched pace (10 s) every third sample reads them again; at the unwatched pace (60 s) every sample
 * does. A full sample costs about four times a snapshot tick (measured with 37 sessions: 13.6 ms against 4 ms).
 */
export const SESSION_FACTS_MAX_AGE_SECONDS = 25;
const SESSION_FACTS_MAX_AGE_USEC = SESSION_FACTS_MAX_AGE_SECONDS * MICROSECONDS_PER_SECOND;
/**
 * The least time between two of the source's garbage collections (see the header). Below the unwatched pace (60 s)
 * by more than a sample's jitter, so that pace collects after every sample; the watched pace (10 s), every fifth.
 */
export const GARBAGE_COLLECTION_INTERVAL_SECONDS = 50;
const GARBAGE_COLLECTION_INTERVAL_USEC = GARBAGE_COLLECTION_INTERVAL_SECONDS * MICROSECONDS_PER_SECOND;
/** The least time between two of the source's collections that also drop compiled code (see the header). */
export const COMPILED_CODE_DROP_INTERVAL_SECONDS = 3600;
const COMPILED_CODE_DROP_INTERVAL_USEC = COMPILED_CODE_DROP_INTERVAL_SECONDS * MICROSECONDS_PER_SECOND;
/** _claudeProcessOfPane's answer for a pane it cannot ask about: no process and so no start time. */
const NO_CLAUDE_PROCESS = Object.freeze({claudeProcess: null, startTimeTicks: null});
/** buildSessionsSource's interval input: the scheduler stamps the effective interval over it. */
const PLACEHOLDER_INTERVAL_SECONDS = 0;
/** Template keys of this source's log lines, so each logs once per ERROR_LOG_REPEAT_INTERVAL_USEC whatever its text. */
const CONNECT_REFUSED_LOG_KEY = 'sessions: herdr: connect-refused';
const GARBAGE_COLLECTION_LOG_KEY = 'sessions: garbage collection';

/**
 * Has the main loop run, once, a full garbage collection that also drops compiled code. The callback is the native
 * System.gc itself, not a function that calls it, so no compiled code is on the stack when it runs (see the header):
 * only the script that started the main loop, which ran once and was never compiled. System.gc returns nothing, which
 * removes the source.
 *
 * @returns {void}
 */
function collectGarbageAndCodeFromMainLoop() {
    GLib.idle_add(GLib.PRIORITY_DEFAULT, System.gc);
}

/**
 * @param {Array<object>} foregroundProcesses - process_info's `foreground_processes`.
 * @returns {object|null} The first entry that is the Claude session's process by the rule in the header, else null.
 */
function claudeProcessAmong(foregroundProcesses) {
    if (!Array.isArray(foregroundProcesses))
        return null;
    return foregroundProcesses.find(process => {
        if (!isPlainObject(process))
            return false;
        const argv0 = stringOrNull(Array.isArray(process.argv) ? process.argv[0] : null) ??
            stringOrNull(process.argv0) ?? stringOrNull(process.name) ?? '';
        const argv0Basename = argv0.split('/').pop();
        return argv0Basename === CLAUDE_PROCESS_NAME || argv0.includes(CLAUDE_VERSIONED_BINARY_PATH_FRAGMENT) ||
            process.name === CLAUDE_PROCESS_NAME;
    }) ?? null;
}

/**
 * @param {string} procStatText - The text of /proc/stat.
 * @returns {number|null} The boot time in seconds since the epoch; null when the btime line is missing.
 */
function bootTimeSecondsFrom(procStatText) {
    const match = BOOT_TIME_PATTERN.exec(procStatText);
    return match === null ? null : Number(match[1]);
}

/**
 * @param {object} agent - A claude agent of herdr's snapshot.
 * @returns {string|null} Its Claude session id; null when herdr has none for it.
 */
function claudeSessionIdOf(agent) {
    return isPlainObject(agent.agent_session) ? stringOrNull(agent.agent_session.value) : null;
}

/**
 * @param {Map<string, *>} rememberedByKey - Something remembered across samples.
 * @param {Set<string>} keysSeen - The keys this sample found.
 * @returns {void}
 */
function forgetKeysOtherThan(rememberedByKey, keysSeen) {
    for (const key of [...rememberedByKey.keys()]) {
        if (!keysSeen.has(key))
            rememberedByKey.delete(key);
    }
}

/** The sessions source: the Claude sessions herdr runs, as lib/sessions.js builds them. */
export class SessionsSource {
    /**
     * @param {object} [dependencies] - The IO; each defaults to the real one.
     * @param {string} [dependencies.configHome] - The user's config home, where herdr's socket is.
     * @param {string} [dependencies.homeDirectory] - The user's home, under which the session files and the
     *     transcripts are.
     * @param {{request: (method: string, params?: object) => Promise<object>}} [dependencies.herdrClient] - herdr's
     *     API; rejections carry a HERDR_ERROR_CODES `code`.
     * @param {(path: string) => string} [dependencies.readFile] - Reads a file; throws when it cannot.
     * @param {(path: string) => (number|null)} [dependencies.statFile] - A file's modification time in microseconds
     *     since the epoch; null when it does not exist.
     * @param {(path: string) => (number|null)} [dependencies.statListedFile] - statFile for a file a listing just
     *     named.
     * @param {(path: string) => string[]} [dependencies.listDirectory] - A directory's entry names; throws when it
     *     cannot list it.
     * @param {() => number} [dependencies.nowUsec] - Wall-clock microseconds since the epoch (transcript mtimes are).
     * @param {(line: string) => void} [dependencies.logWriter] - Where this source's own journal lines go.
     * @param {() => void} [dependencies.collectGarbage] - Runs a full garbage collection; called after a sample at
     *     most once per GARBAGE_COLLECTION_INTERVAL_SECONDS.
     * @param {() => void} [dependencies.collectGarbageAndCode] - Runs, or has the main loop run, one that also drops
     *     compiled code; called in place of collectGarbage once per COMPILED_CODE_DROP_INTERVAL_SECONDS.
     * @param {() => number} [dependencies.monotonicUsec] - Monotonic microseconds, which time the collections, the age
     *     of the last full sample's facts and the session files' checks of their processes.
     */
    constructor({
        configHome = GLib.get_user_config_dir(),
        homeDirectory = GLib.get_home_dir(),
        herdrClient = new HerdrSocketClient({
            socketPath: herdrSocketPath(configHome), timeoutMs: HERDR_REQUEST_TIMEOUT_MS,
        }),
        readFile = readFileRefusingSecrets,
        statFile = modificationTimeUsecOrNull,
        statListedFile = listedFileModificationTimeUsecOrNull,
        listDirectory = listEntryNames,
        nowUsec = () => GLib.get_real_time(),
        logWriter = line => console.warn(line),
        collectGarbage = () => System.gc(),
        collectGarbageAndCode = collectGarbageAndCodeFromMainLoop,
        monotonicUsec = () => GLib.get_monotonic_time(),
    } = {}) {
        this._collectGarbage = collectGarbage;
        this._collectGarbageAndCode = collectGarbageAndCode;
        this._monotonicUsec = monotonicUsec;
        /** When the last collection ran, in monotonic microseconds; null before the first. */
        this._lastCollectionMonotonicUsec = null;
        /** When a collection that drops compiled code was last asked for, or, until one was, when the first collection
         *  ran, in monotonic microseconds; null before that. */
        this._lastCodeDropMonotonicUsec = null;
        /** Each pane's last claude process answer that can be recognised again: `{claudeProcess, startTimeTicks,
         *  askedAtUsec}` by pane id. Pruned to the panes of each sample that gathers its facts to the end; a sample
         *  that stops earlier (herdr not running, a rejected request) prunes nothing, which is safe because every
         *  remembered answer is checked again before it is used. */
        this._rememberedClaudeProcessByPaneId = new Map();
        /** The last full sample's facts, for snapshot ticks to reuse: `{facts, factsNowUsec, gatheredAtMonotonicUsec,
         *  sessionKeys, sessionIdsReadFromFile}`, where facts is _gatherSessionFacts's result, factsNowUsec the wall
         *  clock its idle ages count to, sessionKeys the sessionKeyOf of each claude agent it read, and
         *  sessionIdsReadFromFile the sessions whose facts lean on their file, which dates them. Null before the first
         *  full sample and after herdr was found not running. */
        this._lastFullSample = null;
        /** Each Claude session's state over the last hour, a cell a minute, by sessionKeyOf: kept for the service's
         *  life, recorded at every sample that resolves with rows, and kept while herdr is not running. */
        this._stateHistory = new SessionStateHistory();
        /** Where a search found a session's transcript, by session id, so it is searched for once; pruned
         *  to the sessions of each full sample that gathers its facts to the end. */
        this._foundTranscriptPathBySessionId = new Map();
        this._homeDirectory = homeDirectory;
        this._herdrClient = herdrClient;
        this._readFile = readFile;
        this._statFile = statFile;
        this._listDirectory = listDirectory;
        this._nowUsec = nowUsec;
        this._errorLog = new RateLimitedLogger({nowUsec, write: logWriter, prefix: COCKPIT_LOG_PREFIX});
        this._claudeSessionFiles = new ClaudeSessionFiles({
            homeDirectory, readFile, statListedFile, listDirectory, monotonicUsec, errorLog: this._errorLog,
            readProcessStartTicks: pid => this._readProcessIdentity(pid)?.startTimeTicks ?? null,
        });
    }

    /** @returns {string} 'sessions'. */
    get name() {
        return SOURCE_NAME;
    }

    /**
     * Samples the sessions. herdr not running (no socket, or a refused connection) is not a failure: it resolves a
     * source with herdrRunning false and no rows, and a refused connection is logged (rate-limited), since a herdr
     * that crashed leaves its socket behind.
     *
     * @returns {Promise<object>} The source in parseSessionsSource's shape; sampledAtUsec and intervalSeconds are
     *     placeholders the scheduler overwrites.
     * @throws {Error} (as a rejection) Any other herdr failure of the snapshot or a process_info request (timeout,
     *     malformed reply, closed client); a `pane.process_info` remote error (the pane closed meanwhile) only drops
     *     that pane's process facts.
     */
    async sample() {
        try {
            return await this._sampleOnce();
        } finally {
            // After the sample, whatever it did: its replies' GLib.Bytes are garbage now (see the header).
            this._collectGarbageWhenDue();
        }
    }

    /**
     * Collects the garbage when GARBAGE_COLLECTION_INTERVAL_SECONDS have passed since the last collection, or none ran
     * yet, and the compiled code with it when COMPILED_CODE_DROP_INTERVAL_SECONDS have passed since that was last asked
     * for, or since the first collection. A collection that fails is logged (rate-limited) and never thrown, as the
     * sampler's is: it runs after the sample, whose result or rejection must stand.
     *
     * @returns {void}
     */
    _collectGarbageWhenDue() {
        const nowMonotonicUsec = this._monotonicUsec();
        const isCollectionDue = this._lastCollectionMonotonicUsec === null ||
            nowMonotonicUsec - this._lastCollectionMonotonicUsec >= GARBAGE_COLLECTION_INTERVAL_USEC;
        if (!isCollectionDue)
            return;
        this._lastCollectionMonotonicUsec = nowMonotonicUsec;
        this._lastCodeDropMonotonicUsec ??= nowMonotonicUsec;
        const isCodeDropDue =
            nowMonotonicUsec - this._lastCodeDropMonotonicUsec >= COMPILED_CODE_DROP_INTERVAL_USEC;
        if (isCodeDropDue)
            this._lastCodeDropMonotonicUsec = nowMonotonicUsec;
        try {
            if (isCodeDropDue)
                this._collectGarbageAndCode();
            else
                this._collectGarbage();
        } catch (error) {
            this._errorLog.log(`sessions: garbage collection failed: ${describeError(error)}`,
                GARBAGE_COLLECTION_LOG_KEY);
        }
    }

    /**
     * One sample, as sample() describes it, without the collection after it.
     *
     * @returns {Promise<object>} sample()'s source.
     * @throws {Error} (as a rejection) sample()'s rejections.
     */
    async _sampleOnce() {
        const nowUsec = this._nowUsec();
        let snapshot;
        try {
            ({snapshot} = await this._herdrClient.request(SNAPSHOT_METHOD, {}));
        } catch (error) {
            if (!HERDR_NOT_RUNNING_CODES.includes(error?.code))
                throw error;
            if (error.code === HERDR_ERROR_CODES.CONNECT_REFUSED) {
                this._errorLog.log(`sessions: herdr: connect-refused, read as not running: ${describeError(error)}`,
                    CONNECT_REFUSED_LOG_KEY);
            }
            // A herdr that comes back may hold other panes and sessions: the next sample reads every fact again. The
            // state histories are kept: a session still there when herdr answers goes on, its missed minutes repeated.
            this._lastFullSample = null;
            return this._herdrNotRunningSource(nowUsec);
        }
        const agents = isPlainObject(snapshot) && Array.isArray(snapshot.agents) ? snapshot.agents : [];
        const claudeAgents = agents.filter(agent => isPlainObject(agent) && agent.agent === CLAUDE_AGENT_NAME);
        const nowMonotonicUsec = this._monotonicUsec();
        const sessionFileBySessionId = this._readSessionFiles(claudeAgents);
        const fullSample = this._reusableFullSample(claudeAgents, sessionFileBySessionId, nowMonotonicUsec) ??
            await this._takeFullSample(claudeAgents, {sessionFileBySessionId, nowUsec, nowMonotonicUsec});
        // Recorded once the facts are in, so a sample that rejects records nothing and its minute is repeated later. A
        // session waiting on you records the waiting letter, whatever herdr's state.
        this._stateHistory.record(minuteIndexOfUsec(nowUsec), new Map(claudeAgents.map(agent => {
            const sessionFile = sessionFileBySessionId.get(claudeSessionIdOf(agent)) ?? null;
            return [sessionKeyOf(agent), historyStateOfAgent(agent, sessionFile)];
        })));
        return buildSessionsSource({
            agents,
            workspaceLabelsById: workspaceLabelsByIdFromSnapshot(snapshot),
            sessionFileBySessionId,
            ...fullSample.facts,
            stateHistoryBySessionKey: this._stateHistory.lettersBySessionKey(),
            // Idle ages count to the full sample's time: a tick between full samples leaves them as drawn.
            nowUsec: fullSample.factsNowUsec,
            sampledAtUsec: nowUsec,
            intervalSeconds: PLACEHOLDER_INTERVAL_SECONDS,
            herdrRunning: true,
        });
    }

    /**
     * Brings the session files up to date, and finds the one of each of herdr's sessions.
     *
     * @param {Array<object>} claudeAgents - The snapshot's claude agents; with none, no file is looked at.
     * @returns {Map<string, import('../../lib/claudeSessionFiles.js').ClaudeSessionFile>} The file of each agent's
     *     session whose process lives, by session id. A session without one is not in it, nor one that two agents
     *     have: the file is one pane's, and the id does not say which.
     */
    _readSessionFiles(claudeAgents) {
        const sessionFileBySessionId = new Map();
        if (claudeAgents.length === 0)
            return sessionFileBySessionId;
        this._claudeSessionFiles.refresh();
        const sessionIds = claudeAgents.map(claudeSessionIdOf);
        const isOneAgents = sessionId => sessionIds.indexOf(sessionId) === sessionIds.lastIndexOf(sessionId);
        for (const sessionId of sessionIds.filter(isOneAgents)) {
            const sessionFile = this._claudeSessionFiles.liveFileOf(sessionId);
            if (sessionFile !== null)
                sessionFileBySessionId.set(sessionId, sessionFile);
        }
        return sessionFileBySessionId;
    }

    /**
     * The sessions source has no signal of its own: its cadence alone drives it.
     *
     * @param {() => void} _onChange - Unused.
     * @returns {void}
     */
    watchChanges(_onChange) {}

    /**
     * Closes the herdr client, abandoning any request in flight.
     *
     * @returns {void}
     */
    destroy() {
        this._herdrClient.close?.();
    }

    /**
     * @param {number} nowUsec - When the sample started.
     * @returns {object} The source while herdr is not running: no rows, every count 0, total memory unknown.
     */
    _herdrNotRunningSource(nowUsec) {
        return {
            sampledAtUsec: nowUsec,
            intervalSeconds: PLACEHOLDER_INTERVAL_SECONDS,
            herdrRunning: false,
            totalMemoryBytes: null,
            counts: Object.fromEntries(SESSION_STATES.map(state => [state, 0])),
            waitingCount: 0,
            rows: [],
        };
    }

    /**
     * @param {Array<object>} claudeAgents - The snapshot's claude agents.
     * @param {Map<string, object>} sessionFileBySessionId - _readSessionFiles's result.
     * @param {number} nowMonotonicUsec - When the sample started, on the monotonic clock.
     * @returns {object|null} The last full sample, when a snapshot tick can reuse it: younger than
     *     SESSION_FACTS_MAX_AGE_SECONDS, holding facts for every one of these agents (the same pane and session id),
     *     and none of them read from a file that is not there now, which alone dated a session at rest. Null when this
     *     sample must read the facts.
     */
    _reusableFullSample(claudeAgents, sessionFileBySessionId, nowMonotonicUsec) {
        const lastFullSample = this._lastFullSample;
        if (lastFullSample === null)
            return null;
        const factsAgeUsec = nowMonotonicUsec - lastFullSample.gatheredAtMonotonicUsec;
        if (factsAgeUsec < 0 || factsAgeUsec >= SESSION_FACTS_MAX_AGE_USEC)
            return null;
        const hasFactsForEveryAgent = claudeAgents.every(agent => lastFullSample.sessionKeys.has(sessionKeyOf(agent)));
        const hasLostAFile = claudeAgents.map(claudeSessionIdOf).some(sessionId =>
            lastFullSample.sessionIdsReadFromFile.has(sessionId) && !sessionFileBySessionId.has(sessionId));
        return hasFactsForEveryAgent && !hasLostAFile ? lastFullSample : null;
    }

    /**
     * Reads every claude session's facts and keeps them as the last full sample.
     *
     * @param {Array<object>} claudeAgents - The snapshot's claude agents.
     * @param {object} sample - The sample under way.
     * @param {Map<string, object>} sample.sessionFileBySessionId - _readSessionFiles's result; a session whose process
     *     turns out to be gone is taken out of it.
     * @param {number} sample.nowUsec - When it started, on the wall clock.
     * @param {number} sample.nowMonotonicUsec - When it started, on the monotonic clock.
     * @returns {Promise<object>} The new last full sample (see the constructor).
     * @throws {Error} (as a rejection) _gatherSessionFacts's rejections; the last full sample is then left as it was.
     */
    async _takeFullSample(claudeAgents, {sessionFileBySessionId, nowUsec, nowMonotonicUsec}) {
        const facts = await this._gatherSessionFacts(claudeAgents, sessionFileBySessionId, nowUsec);
        this._lastFullSample = {
            facts,
            factsNowUsec: nowUsec,
            gatheredAtMonotonicUsec: nowMonotonicUsec,
            sessionKeys: new Set(claudeAgents.map(sessionKeyOf)),
            sessionIdsReadFromFile: new Set(sessionFileBySessionId.keys()),
        };
        return this._lastFullSample;
    }

    /**
     * Reads each session's facts, from its session file's process where it has one, otherwise from its pane's; then
     * forgets what it remembers of the panes and sessions this sample did not see.
     *
     * @param {Array<object>} claudeAgents - The snapshot's claude agents.
     * @param {Map<string, object>} sessionFileBySessionId - _takeFullSample's.
     * @param {number} nowUsec - When the sample started.
     * @returns {Promise<object>} `{transcriptMtimeUsecBySessionId, processInfoByPaneId, memoryBytesByPaneId}`, as
     *     buildSessionsSource takes them.
     * @throws {Error} (as a rejection) A herdr failure other than a remote error.
     */
    async _gatherSessionFacts(claudeAgents, sessionFileBySessionId, nowUsec) {
        const listingsByPath = new Map();
        const reads = {
            listOncePerSample: directoryPath => this._listDirectoryOnce(directoryPath, listingsByPath),
            bootTime: {seconds: undefined},
            nowUsec,
        };
        const transcriptMtimeUsecBySessionId = {};
        const processInfoByPaneId = {};
        const memoryBytesByPaneId = {};
        for (const agent of claudeAgents) {
            const paneId = stringOrNull(agent.pane_id);
            const sessionId = claudeSessionIdOf(agent);
            let facts = this._factsFromSessionFile(sessionFileBySessionId.get(sessionId) ?? null, reads);
            if (facts === null) {
                sessionFileBySessionId.delete(sessionId);
                // Awaited inside the loop on purpose: herdr is asked one thing at a time.
                facts = await this._factsFromPane(agent, reads);
            }
            if (sessionId !== null)
                transcriptMtimeUsecBySessionId[sessionId] = facts.transcriptMtimeUsec;
            if (paneId === null)
                continue;
            processInfoByPaneId[paneId] = {pid: facts.pid, startedAtUsec: facts.startedAtUsec};
            memoryBytesByPaneId[paneId] = facts.memoryBytes;
        }
        forgetKeysOtherThan(this._rememberedClaudeProcessByPaneId, new Set(Object.keys(processInfoByPaneId)));
        forgetKeysOtherThan(this._foundTranscriptPathBySessionId, new Set(claudeAgents.map(claudeSessionIdOf)));
        return {transcriptMtimeUsecBySessionId, processInfoByPaneId, memoryBytesByPaneId};
    }

    /**
     * The facts of a session that has a file: its process is the file's, so herdr is not asked, and its transcript is
     * looked for only when the file does not say since when it rests.
     *
     * @param {import('../../lib/claudeSessionFiles.js').ClaudeSessionFile|null} sessionFile - The session's file.
     * @param {object} reads - The sample's: its `listOncePerSample` and its `bootTime` (_processStartedAtUsec).
     * @returns {{pid: number, startedAtUsec: number|null, memoryBytes: number, transcriptMtimeUsec: number|null}|null}
     *     The facts; null without a file, or when its process is gone, which the files are told.
     */
    _factsFromSessionFile(sessionFile, {listOncePerSample, bootTime}) {
        if (sessionFile === null)
            return null;
        const {pid, cwd, sessionId, startTimeTicks, statusSinceUsec} = sessionFile;
        const memoryBytes = this._processMemoryBytes(pid);
        this._claudeSessionFiles.noteProcessRead(pid, memoryBytes !== null);
        if (memoryBytes === null)
            return null;
        const isTranscriptNeeded = restingSinceUsecOf(sessionFile) === null;
        const transcriptMtimeUsec =
            isTranscriptNeeded ? this._findTranscriptMtimeUsec({cwd, sessionId}, listOncePerSample) : null;
        // The start time is only the idle age's fallback, for a file that dates no status and has no transcript.
        const startedAtUsec = statusSinceUsec === null && transcriptMtimeUsec === null
            ? this._processStartedAtUsec(startTimeTicks, bootTime) : null;
        return {pid, startedAtUsec, memoryBytes, transcriptMtimeUsec};
    }

    /**
     * The facts of a session without a file: its pane's claude process (remembered, or asked of herdr) and its
     * transcript.
     *
     * @param {object} agent - The session's claude agent.
     * @param {object} reads - The sample's: its `listOncePerSample`, its `bootTime` (_processStartedAtUsec) and its
     *     `nowUsec`.
     * @returns {Promise<{pid: number|null, startedAtUsec: number|null, memoryBytes: number|null,
     *     transcriptMtimeUsec: number|null}>} The facts, each null when not known.
     * @throws {Error} (as a rejection) A herdr failure other than a remote error.
     */
    async _factsFromPane(agent, {listOncePerSample, bootTime, nowUsec}) {
        const paneId = stringOrNull(agent.pane_id);
        const {claudeProcess, startTimeTicks} =
            paneId === null ? NO_CLAUDE_PROCESS : await this._claudeProcessOfPane(paneId, nowUsec);
        const pid = isPid(claudeProcess?.pid) ? claudeProcess.pid : null;
        const cwd = stringOrNull(claudeProcess?.cwd) ?? stringOrNull(agent.cwd);
        const transcriptMtimeUsec =
            this._findTranscriptMtimeUsec({cwd, sessionId: claudeSessionIdOf(agent)}, listOncePerSample);
        // The start time is only the idle age's fallback, so it is used only when no transcript was found.
        const startedAtUsec = pid !== null && transcriptMtimeUsec === null
            ? this._processStartedAtUsec(startTimeTicks, bootTime) : null;
        const memoryBytes = pid === null ? null : this._processMemoryBytes(pid);
        return {pid, startedAtUsec, memoryBytes, transcriptMtimeUsec};
    }

    /**
     * The pane's claude process: the remembered answer while it is current (_isRememberedAnswerCurrent), otherwise
     * herdr's, which is remembered when its process's start time could be read (so the next sample can recognise it).
     *
     * @param {string} paneId - A herdr pane.
     * @param {number} nowUsec - When the sample started.
     * @returns {Promise<{claudeProcess: object|null, startTimeTicks: number|null}>} The process (a process_info
     *     foreground entry, null when the pane has none) and its start time in clock ticks after boot (null when it
     *     has no pid or exited).
     * @throws {Error} (as a rejection) A herdr failure other than a remote error.
     */
    async _claudeProcessOfPane(paneId, nowUsec) {
        const rememberedAnswer = this._rememberedClaudeProcessByPaneId.get(paneId);
        if (rememberedAnswer !== undefined && this._isRememberedAnswerCurrent(rememberedAnswer, nowUsec))
            return rememberedAnswer;
        this._rememberedClaudeProcessByPaneId.delete(paneId);
        const claudeProcess = await this._requestClaudeProcess(paneId);
        const identity = isPid(claudeProcess?.pid) ? this._readProcessIdentity(claudeProcess.pid) : null;
        const startTimeTicks = identity?.startTimeTicks ?? null;
        const answer = {claudeProcess, startTimeTicks, askedAtUsec: nowUsec};
        if (startTimeTicks !== null)
            this._rememberedClaudeProcessByPaneId.set(paneId, answer);
        return answer;
    }

    /**
     * @param {{claudeProcess: object, startTimeTicks: number, askedAtUsec: number}} rememberedAnswer - A remembered
     *     answer (its process has a pid and had a start time).
     * @param {number} nowUsec - When the sample started.
     * @returns {boolean} Whether it still stands: younger than PROCESS_INFO_MAX_AGE_SECONDS; its pid still names the
     *     process herdr named (the same start time: an exited process has none, a reused pid a later one); and that
     *     process is still in its terminal's foreground group, where herdr found it.
     */
    _isRememberedAnswerCurrent({claudeProcess, startTimeTicks, askedAtUsec}, nowUsec) {
        const answerAgeUsec = nowUsec - askedAtUsec;
        // A wall clock that went back gives a negative age, which says nothing of how old the answer is.
        if (answerAgeUsec < 0 || answerAgeUsec >= PROCESS_INFO_MAX_AGE_USEC)
            return false;
        const identity = this._readProcessIdentity(claudeProcess.pid);
        return identity !== null && identity.startTimeTicks === startTimeTicks && identity.isInTerminalForeground;
    }

    /**
     * @param {string} paneId - A herdr pane.
     * @returns {Promise<object|null>} The pane's Claude process (a process_info foreground entry); null when herdr
     *     knows no such pane any more or none of its foreground processes is Claude.
     * @throws {Error} (as a rejection) A herdr failure other than a remote error.
     */
    async _requestClaudeProcess(paneId) {
        let processInfoResult;
        try {
            processInfoResult = await this._herdrClient.request(PROCESS_INFO_METHOD, {pane_id: paneId});
        } catch (error) {
            if (error?.code === HERDR_ERROR_CODES.REMOTE_ERROR)
                return null;
            throw error;
        }
        const processInfo = isPlainObject(processInfoResult) ? processInfoResult.process_info : null;
        return isPlainObject(processInfo) ? claudeProcessAmong(processInfo.foreground_processes) : null;
    }

    /**
     * Finds a session's transcript and stats it: the exact path first; when that misses, the path a search last found
     * it at; and only when that misses too, a search of `<root>/*\/<id>.jsonl` under Claude's projects, then
     * `<root>/*\/runtime-*\/projects/*\/<id>.jsonl` under clauth's profiles, whose first match in name order wins and
     * is remembered.
     *
     * @param {object} session - The session.
     * @param {string|null} session.cwd - Its working directory.
     * @param {string|null} session.sessionId - Its Claude session id.
     * @param {(directoryPath: string) => string[]} listOncePerSample - Lists a directory, at most once per sample.
     * @returns {number|null} The transcript's modification time in microseconds; null when none is found.
     */
    _findTranscriptMtimeUsec({cwd, sessionId}, listOncePerSample) {
        const candidates = transcriptPathCandidates({cwd, sessionId, homeDirectory: this._homeDirectory});
        if (candidates.length === 0)
            return null;
        const [exactPath, claudeProjectsRoot, clauthProfilesRoot] = candidates;
        const foundPath = this._foundTranscriptPathBySessionId.get(sessionId);
        for (const knownPath of foundPath === undefined ? [exactPath] : [exactPath, foundPath]) {
            const mtimeUsec = this._statFile(knownPath);
            if (Number.isFinite(mtimeUsec))
                return mtimeUsec;
        }
        this._foundTranscriptPathBySessionId.delete(sessionId);
        const transcriptFileName = `${sessionId}${TRANSCRIPT_FILE_SUFFIX}`;
        const projectDirectories =
            transcriptProjectDirectories(claudeProjectsRoot, clauthProfilesRoot, listOncePerSample);
        for (const projectDirectory of projectDirectories) {
            const transcriptPath = `${projectDirectory}/${transcriptFileName}`;
            const mtimeUsec = this._statFile(transcriptPath);
            if (Number.isFinite(mtimeUsec)) {
                this._foundTranscriptPathBySessionId.set(sessionId, transcriptPath);
                return mtimeUsec;
            }
        }
        return null;
    }

    /**
     * @param {string} directoryPath - A directory.
     * @param {Map<string, string[]>} listingsByPath - This sample's listings so far.
     * @returns {string[]} Its entry names in name order, listed on the first call of the sample and remembered for
     *     the rest of it; empty when it cannot be listed (a missing root is the common case).
     */
    _listDirectoryOnce(directoryPath, listingsByPath) {
        if (!listingsByPath.has(directoryPath)) {
            let entryNames;
            try {
                entryNames = [...this._listDirectory(directoryPath)].sort();
            } catch {
                // A directory the search cannot list holds no transcript it can find: the search goes on without it.
                entryNames = [];
            }
            listingsByPath.set(directoryPath, entryNames);
        }
        return listingsByPath.get(directoryPath);
    }

    /**
     * @param {number} pid - The Claude process.
     * @returns {number|null} Its VmRSS plus VmSwap in bytes; null when it vanished or its status cannot be read.
     */
    _processMemoryBytes(pid) {
        try {
            return memoryBytesFromProcStatus(this._readFile(procPidStatusPath(pid)));
        } catch {
            // The process exited since herdr or its session file named it: its memory is unknown, the row stays.
            return null;
        }
    }

    /**
     * @param {number} pid - A process.
     * @returns {{startTimeTicks: number, isInTerminalForeground: boolean}|null} processIdentityFrom of its
     *     /proc/<pid>/stat; null when it exited or the line is not the expected shape.
     */
    _readProcessIdentity(pid) {
        let pidStatText;
        try {
            pidStatText = this._readFile(procPidStatPath(pid));
        } catch {
            // The process exited: it has no identity left to recognise.
            return null;
        }
        return processIdentityFrom(pidStatText);
    }

    /**
     * @param {number|null} startTimeTicks - The Claude process's start time in clock ticks after boot; null when
     *     unknown.
     * @param {{seconds: number|null|undefined}} bootTime - This sample's boot time, read from /proc/stat on first
     *     use (undefined until then, null when it could not be read).
     * @returns {number|null} When the process started, in microseconds since the epoch; null when its start time or
     *     the boot time is unknown.
     */
    _processStartedAtUsec(startTimeTicks, bootTime) {
        if (startTimeTicks === null)
            return null;
        if (bootTime.seconds === undefined) {
            try {
                bootTime.seconds = bootTimeSecondsFrom(this._readFile(PROC_STAT_PATH));
            } catch {
                // Without the boot time no start time can be computed; the idle age stays unknown.
                bootTime.seconds = null;
            }
        }
        if (bootTime.seconds === null)
            return null;
        return (bootTime.seconds + startTimeTicks / CLOCK_TICKS_PER_SECOND) * MICROSECONDS_PER_SECOND;
    }
}

/**
 * The directories a transcript search looks in, listed lazily, so a search that matches early lists no further.
 *
 * @param {string} claudeProjectsRoot - Claude's projects directory.
 * @param {string} clauthProfilesRoot - clauth's profiles directory.
 * @param {(directoryPath: string) => string[]} listOncePerSample - Lists a directory in name order, at most once per
 *     sample.
 * @yields {string} Every `<claudeProjectsRoot>/<project>`, then every
 *     `<clauthProfilesRoot>/<profile>/runtime-*\/projects/<project>`, in name order.
 */
function* transcriptProjectDirectories(claudeProjectsRoot, clauthProfilesRoot, listOncePerSample) {
    for (const projectName of listOncePerSample(claudeProjectsRoot))
        yield `${claudeProjectsRoot}/${projectName}`;
    for (const profileName of listOncePerSample(clauthProfilesRoot)) {
        const profileDirectory = `${clauthProfilesRoot}/${profileName}`;
        const runtimeNames = listOncePerSample(profileDirectory)
            .filter(entryName => entryName.startsWith(CLAUTH_RUNTIME_DIRECTORY_PREFIX));
        for (const runtimeName of runtimeNames) {
            const projectsDirectory = `${profileDirectory}/${runtimeName}/${CLAUTH_RUNTIME_PROJECTS_DIRECTORY_NAME}`;
            for (const projectName of listOncePerSample(projectsDirectory))
                yield `${projectsDirectory}/${projectName}`;
        }
    }
}
