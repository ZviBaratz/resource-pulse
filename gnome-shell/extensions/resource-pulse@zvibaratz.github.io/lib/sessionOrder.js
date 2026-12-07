// The order the cockpit draws sessions in: by urgency, the sessions waiting on you first. The cockpit service
// publishes its rows by memory, and keeps that order so that an older extension draws what it drew; the Sessions tile,
// on the desktop and in the dropdown, takes its rows through here, and a click on "N waiting on you" takes the user
// to the first row the waiting bay lists (longestWaitingSessionOf). Sessions fall into groups, as the guide describes
// them: a session waiting on you (isWaitingOnYou) in the waiting group, any other in its state's group
// (sessionGroupKeyOf); each group has an order of its own. Every reader of "waiting on you" takes it from here: the
// predicate, the group, and the wait's age (waitAgeOf). Pure: no Gio, no GLib and no Shell import, so it runs under
// plain gjs, and total over any rows: a value that is not a finite number is not known.

// The waiting row is drawn as the blocked row, so the measured sheets keep their `blocked` key for its group.
export const WAITING_GROUP_KEY = 'blocked';
/** The sessions' groups, from the most urgent: waiting on you first; `done` is not yet seen. */
export const SESSION_GROUP_ORDER = Object.freeze([WAITING_GROUP_KEY, 'working', 'done', 'idle', 'unknown']);
/** The groups whose sessions are ordered by memory, the largest first. */
const GROUPS_BY_LARGEST_MEMORY = Object.freeze(['working']);
/** herdr's state for a session blocked on you, which waits on you from a service older than the waiting facts. */
const BLOCKED_STATE = 'blocked';

/**
 * Whether a session waits on you: herdr says it is blocked, its pane carries need_since, or Claude Code's session file
 * says it waits. The service publishes the fact (lib/sessions.js); a row from a service older than it waits when
 * herdr's state is blocked.
 *
 * @param {{state: *, isWaitingOnYou?: *}} session - A session row.
 * @returns {boolean} The row's isWaitingOnYou when it is a boolean; otherwise whether its state is blocked.
 */
export function isWaitingOnYou(session) {
    if (typeof session.isWaitingOnYou === 'boolean')
        return session.isWaitingOnYou;
    return session.state === BLOCKED_STATE;
}

/**
 * @param {{state: *, isWaitingOnYou?: *}} session - A session row.
 * @returns {*} The key of the group the session is drawn in: WAITING_GROUP_KEY when it waits on you
 *     (isWaitingOnYou), whatever its state; otherwise its state.
 */
export function sessionGroupKeyOf(session) {
    return isWaitingOnYou(session) ? WAITING_GROUP_KEY : session.state;
}

/**
 * How long a session waiting on you has waited, as the waiting bay orders it and its age cell shows it.
 *
 * @param {{idleSeconds: *, idleFromProcessAge?: *, waitedSeconds?: *}} session - A session row.
 * @returns {{seconds: number|null, isFromProcessAge: boolean}} The wait the service dates (`waitedSeconds`) where
 *     it is known, never marked; else the idle age, marked where it was read from the process's age (an upper bound);
 *     null seconds (unmarked) when neither is known.
 */
export function waitAgeOf(session) {
    const waitedSeconds = knownNumberOrNull(session.waitedSeconds);
    if (waitedSeconds !== null)
        return {seconds: waitedSeconds, isFromProcessAge: false};
    return {seconds: knownNumberOrNull(session.idleSeconds), isFromProcessAge: session.idleFromProcessAge === true};
}

/**
 * @param {*} groupKey - A session's group key (sessionGroupKeyOf).
 * @returns {number} Its group's place in SESSION_GROUP_ORDER; past the last for a group it does not list.
 */
function groupIndexOf(groupKey) {
    const groupIndex = SESSION_GROUP_ORDER.indexOf(groupKey);
    return groupIndex === -1 ? SESSION_GROUP_ORDER.length : groupIndex;
}

/**
 * @param {*} value - A row's cell.
 * @returns {number|null} The cell when it is a finite number; otherwise null, not known.
 */
function knownNumberOrNull(value) {
    return Number.isFinite(value) ? value : null;
}

/**
 * The value a session is ordered by within its group, made so that a smaller one sorts first: the wait negated for the
 * waiting group (waitAgeOf, the longest first), the memory negated for a group by largest memory, else the idle age
 * (the most recently active first).
 *
 * @param {{state: *, idleSeconds: *, memoryBytes: *, isWaitingOnYou?: *, waitedSeconds?: *}} session - A session row.
 * @returns {number|null} The value; null when the session does not know the one value its group is ordered by.
 */
function groupOrderValueOf(session) {
    const groupKey = sessionGroupKeyOf(session);
    if (groupKey === WAITING_GROUP_KEY) {
        const waitSeconds = waitAgeOf(session).seconds;
        return waitSeconds == null ? null : -waitSeconds;
    }
    if (GROUPS_BY_LARGEST_MEMORY.includes(groupKey)) {
        const memoryBytes = knownNumberOrNull(session.memoryBytes);
        return memoryBytes == null ? null : -memoryBytes;
    }
    return knownNumberOrNull(session.idleSeconds);
}

/**
 * @param {*} name - A session's name.
 * @param {*} otherName - Another's.
 * @returns {number} Negative, zero or positive by plain string comparison, as the service breaks its own ties.
 */
function compareNames(name, otherName) {
    const nameText = String(name);
    const otherNameText = String(otherName);
    if (nameText === otherNameText)
        return 0;
    return nameText < otherNameText ? -1 : 1;
}

/**
 * @param {object} session - A session row.
 * @param {object} otherSession - Another session row.
 * @returns {number} Negative when `session` is the more urgent: the earlier group; within a group, by its value
 *     (groupOrderValueOf), a session whose value is not known last; then by name. Zero for a tie of names, which the
 *     stable sort leaves in the service's order.
 */
function compareByUrgency(session, otherSession) {
    const groupDifference = groupIndexOf(sessionGroupKeyOf(session)) - groupIndexOf(sessionGroupKeyOf(otherSession));
    if (groupDifference !== 0)
        return groupDifference;
    const value = groupOrderValueOf(session);
    const otherValue = groupOrderValueOf(otherSession);
    const isValueKnown = value != null;
    if (isValueKnown !== (otherValue != null))
        return isValueKnown ? -1 : 1;
    if (isValueKnown && value !== otherValue)
        return value - otherValue;
    return compareNames(session.name, otherSession.name);
}

/**
 * Orders sessions by urgency: waiting on you, working, done, idle, then unknown, a session waiting on you in the
 * first group whatever its state. Waiting on you puts the longest wait first (waitAgeOf: as the service dates it, else
 * the idle age); working the largest memory first; done, idle and unknown the most recently active first. A session
 * missing the one value its group is ordered by (its wait, its memory, its idle age) goes last in that group, and ties
 * are by name.
 *
 * @param {Array<{state: string, name: string, idleSeconds: number|null, memoryBytes: number|null,
 *     isWaitingOnYou?: boolean|null, waitedSeconds?: number|null}>} sessions - The sessions source's rows, in the
 *     service's order.
 * @returns {Array<object>} The same rows, in a new list, by urgency; the given list is left as it was.
 */
export function sessionsByUrgency(sessions) {
    return [...sessions].sort(compareByUrgency);
}

/**
 * The session that has waited on you longest, which a click on "N waiting on you" takes the user to: the first row the
 * waiting bay lists, in sessionsByUrgency's order. So its wait (waitAgeOf) is the longest among the waiting (an age read
 * from the process counts at its value), and a session whose wait is not known is taken only where no waiting session
 * knows its own, then by name.
 *
 * @param {Array<{state: string, name: string, idleSeconds: number|null, isWaitingOnYou?: boolean|null,
 *     waitedSeconds?: number|null}>} sessions - The sessions source's rows.
 * @returns {object|null} That session's row, or null with no session waiting.
 */
export function longestWaitingSessionOf(sessions) {
    return sessionsByUrgency(sessions).find(isWaitingOnYou) ?? null;
}
