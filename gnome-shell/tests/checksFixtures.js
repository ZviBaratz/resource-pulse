// A made-up checks queue, shared by the rows of the Checks tile's words, its hour, its protocol, its client and the
// double: as a sampler publishes it, every field in the reader's order so a round trip compares equal. Registers no
// rows.
const MICROSECONDS_PER_MINUTE = 60_000_000;
/** A whole minute of the wall clock: the minute the queue below was read in starts here. */
export const READ_MINUTE_USEC = 29_900_000 * MICROSECONDS_PER_MINUTE;
/** When the queue below was read, and the clock the rows read it at: 30 s into that minute. */
export const NOW_USEC = READ_MINUTE_USEC + MICROSECONDS_PER_MINUTE / 2;
/** An hour with every kind of minute in it: sixty cells. */
export const MOVING_HOUR = 'rrrrererrrreeererrr..eereerrrrrrreerrrrreeerrrrrrrrrrrrrrrrr';

/**
 * A wall-clock time some minutes before NOW_USEC.
 *
 * @param {number} minutes - How many, possibly a fraction.
 * @returns {number} Microseconds since the epoch.
 */
export function minutesAgoUsec(minutes) {
    return NOW_USEC - minutes * MICROSECONDS_PER_MINUTE;
}

/**
 * A running check.
 *
 * @param {string} label - Its label.
 * @param {number} minutesRunning - How long it has run at NOW_USEC.
 * @param {object} [fields] - Fields to set otherwise.
 * @returns {object} The check.
 */
export function runningCheck(label, minutesRunning, fields = {}) {
    return {label, isExclusive: false, startedAtUsec: minutesAgoUsec(minutesRunning), neededMemoryBytes: 1_073_741_824,
        sessionId: 'wT:p1', sessionName: 'web-checkout-flow', ...fields};
}

/**
 * A waiting check.
 *
 * @param {string} label - Its label.
 * @param {number} minutesWaited - How long it has waited at NOW_USEC.
 * @param {object} [fields] - Fields to set otherwise.
 * @returns {object} The check.
 */
export function waitingCheck(label, minutesWaited, fields = {}) {
    return {label, isExclusive: false, arrivedAtUsec: minutesAgoUsec(minutesWaited), neededMemoryBytes: 536_870_912,
        sessionId: null, sessionName: null, ...fields};
}

/**
 * A job on another machine, as a sampler publishes it: a check sent there through checks, running.
 *
 * @param {string|null} label - Its label; null for one the machine cannot name.
 * @param {number} minutesRunning - How long it has run at NOW_USEC.
 * @param {object} [fields] - Fields to set otherwise.
 * @returns {object} The job.
 */
export function machineJob(label, minutesRunning, fields = {}) {
    return {label, project: 'web', startedAtUsec: minutesAgoUsec(minutesRunning), isSentByChecks: true,
        phase: 'running', sessionId: 'wT:p1', sessionName: 'web-checkout-flow', ...fields};
}

/**
 * Another machine, as a sampler publishes it: answering, taking checks, running one job.
 *
 * @param {string} name - Its name.
 * @param {object} [fields] - Fields to set otherwise.
 * @returns {object} The machine.
 */
export function otherMachine(name, fields = {}) {
    return {name, isAnswering: true, lastAnswerAtUsec: null, isAccepting: true, refusesBecause: null, load: 6,
        loadLimit: 14, cpuCount: 16, availableMemoryGib: 21, slotCount: 2, waitingCount: 0,
        jobs: [machineJob('vitest', 4)], ...fields};
}

/** The queue's first five, the longest wait first. */
export const WAITING_CHECKS = [
    waitingCheck('billing tables', 24.5), waitingCheck('pre-commit', 24), waitingCheck('just check', 22),
    waitingCheck('e2e smoke', 18), waitingCheck('cargo test', 17),
];

/**
 * A checks object: one check running, eighteen waiting (five listed), nothing held, no other machine.
 *
 * @param {object} [fields] - Fields to set otherwise.
 * @returns {object} The checks object.
 */
export function makeChecks(fields = {}) {
    return {
        isGateInstalled: true,
        running: [runningCheck('npm test', 17)],
        waiting: WAITING_CHECKS,
        waitingCount: 18,
        hold: null,
        latest: {label: 'release build', endedAtUsec: minutesAgoUsec(17)},
        hour: MOVING_HOUR,
        hourLastMinuteUsec: READ_MINUTE_USEC,
        machines: [],
        ...fields,
    };
}
