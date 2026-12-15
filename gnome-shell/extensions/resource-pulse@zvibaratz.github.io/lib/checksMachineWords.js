// What the checks queue's tile says of the other machines checks-gate links to: a part of its first line for each,
// after the laptop's own checks, decided here as finished words from Checks1's `machines` list
// (lib/checksProtocol.js), so the St glue only assigns them. Pure: no Gio, no GLib and no Shell import, so it runs
// under plain gjs with the clock given by hand.
//
// - A machine's part says what runs there: its jobs, each with its age or where it stands ("preparing"); "N of M
//   slots" for jobs it cannot name; "idle"; "busy" while it would take no check with none of its slots in use (work
//   outside them, a CI job say, fills it); or "no answer since 13:41" once its link has lost it. Its load and free
//   memory follow, while it answers.
// - Nothing here is amber: a machine out of reach is no fault of the laptop's queue, whose checks then run here.
// - What the pointer finds on a machine's part is said here too (checksMachinePointerWords): its name, state and
//   figures share one tooltip (slots in use, load of how many cores, free memory, whether it takes another check
//   now); each named job has its own, with a click to the session that sent it, where one did; "+N" stands for the
//   jobs it does not name. A job's session is known only for a check sent there through checks: the tile never
//   guesses one.
// - Ages come from the times the jobs carry and the clock handed in, as the laptop's checks' do
//   (lib/checksTileWords.js checkAgeText), so the words change at most once a minute with nothing new.
import {RemoteRunPhase} from './checksProtocol.js';
import {checkAgeText} from './checksTileWords.js';
import {namedSessionDestinationLine} from './clickDestinations.js';

/** The most other machines the first line gives a part of its own; the rest are counted in one "+N machines". */
export const MOST_MACHINES_NAMED = 2;
/** The most jobs a machine's part names, where it has room for them. */
export const MOST_MACHINE_JOBS_NAMED = 2;

/** What a machine's part says. */
export const MachinePartState = Object.freeze({
    JOBS: 'jobs', UNNAMED_JOBS: 'unnamed-jobs', IDLE: 'idle', BUSY: 'busy', SILENT: 'silent',
});

const IDLE_TEXT = 'idle';
const BUSY_TEXT = 'busy';
const NO_ANSWER_TEXT = 'no answer';
/** What a job sent from here says in place of its age, or after it, by where it stands. */
const PHASE_TEXT_IN_PLACE_OF_AGE = Object.freeze({
    [RemoteRunPhase.SENDING]: 'sending', [RemoteRunPhase.PREPARING]: 'preparing',
});
const PHASE_TEXT_AFTER_AGE = Object.freeze({[RemoteRunPhase.RECONNECTING]: 'reconnecting'});
/** The machine's tooltip, on whether it would take a check now, and why not. */
const ACCEPTING_TEXT = 'takes another check now';
const REFUSING_TEXT = 'takes no check now';
const REFUSAL_REASON_TEXT = Object.freeze({
    slots: 'its slots are full', memory: 'too little memory free',
});
/** A job's tooltip, for work started on the machine directly rather than sent there through checks. */
const NOT_SENT_TEXT = 'not sent through checks';
/** A "+N" tooltip's line for a job the machine cannot name. */
const UNNAMED_JOB_TEXT = 'a job it does not name';

/**
 * @typedef {object} MachineJobWords
 * @property {string} label - What runs.
 * @property {string|null} ageText - How long it has run; null while it is on its way ("preparing" in its place).
 * @property {string|null} phaseText - Where a check sent from here stands, where that is not simply running.
 */

/**
 * @typedef {object} MachinePartWords
 * @property {string} name - The machine's name.
 * @property {string} state - A MachinePartState.
 * @property {string|null} stateText - What follows the name where no job is named: "idle", "busy", "1 of 2 slots",
 *     "no answer since 13:41"; null where jobs are named.
 * @property {boolean} isStateRunning - Whether the state text stands for jobs running (drawn after a play mark).
 * @property {Array<MachineJobWords>} jobs - The jobs it names, the earliest started first.
 * @property {string|null} moreJobsText - "+1" for the jobs it does not; null for none.
 * @property {string|null} figuresText - "load 6, 21G free"; null for a machine that does not answer, or no figure.
 */

/**
 * The words of one machine's part of the first line.
 *
 * @param {import('./checksProtocol.js').Machine} machine - The machine, as Checks1 lists it.
 * @param {object} reading - How it is read.
 * @param {number} reading.nowUsec - The wall clock, in microseconds.
 * @param {(usec: number) => string} reading.formatClock - Writes a wall-clock time as a time of day.
 * @param {number} [reading.mostJobsNamed] - The most jobs to name.
 * @returns {MachinePartWords} The words.
 */
export function checksMachinePartWords(machine, {nowUsec, formatClock, mostJobsNamed = MOST_MACHINE_JOBS_NAMED}) {
    const part = {name: machine.name, isStateRunning: false, jobs: [], moreJobsText: null, figuresText: null};
    if (machine.isAnswering === false)
        return {...part, state: MachinePartState.SILENT, stateText: noAnswerText(machine, formatClock)};
    const figuresText = machineFiguresText(machine);
    const namedJobs = machine.jobs.filter(job => job.label !== null);
    if (machine.jobs.length > 0 && namedJobs.length === 0) {
        return {...part, state: MachinePartState.UNNAMED_JOBS, stateText: slotsInUseText(machine),
            isStateRunning: true, figuresText};
    }
    if (namedJobs.length > 0) {
        const shownJobs = namedJobs.slice(0, Math.max(1, mostJobsNamed));
        const moreCount = machine.jobs.length - shownJobs.length;
        return {
            ...part, state: MachinePartState.JOBS, stateText: null, figuresText,
            jobs: shownJobs.map(job => machineJobWords(job, nowUsec)),
            moreJobsText: moreCount > 0 ? `+${moreCount}` : null,
        };
    }
    const isRefusing = machine.isAccepting === false;
    return {
        ...part, state: isRefusing ? MachinePartState.BUSY : MachinePartState.IDLE,
        stateText: isRefusing ? BUSY_TEXT : IDLE_TEXT, figuresText,
    };
}

/**
 * @param {import('./checksProtocol.js').Machine} machine - A machine that does not answer.
 * @param {(usec: number) => string} formatClock - Writes a wall-clock time as a time of day.
 * @returns {string} "no answer since 13:41", the time of its last answer; "no answer" where it never answered.
 */
function noAnswerText({lastAnswerAtUsec}, formatClock) {
    return lastAnswerAtUsec === null ? NO_ANSWER_TEXT : `${NO_ANSWER_TEXT} since ${formatClock(lastAnswerAtUsec)}`;
}

/**
 * @param {import('./checksProtocol.js').Machine} machine - A machine.
 * @returns {string} "1 of 2 slots"; "1 job" or "2 jobs" where its slots are not known.
 */
function slotsInUseText({jobs, slotCount}) {
    if (slotCount !== null)
        return `${jobs.length} of ${slotCount} slots`;
    return jobs.length === 1 ? '1 job' : `${jobs.length} jobs`;
}

/**
 * @param {import('./checksProtocol.js').Machine} machine - A machine that answers.
 * @returns {string|null} "load 6, 21G free", each figure where it is known; null for neither.
 */
function machineFiguresText({load, availableMemoryGib}) {
    const loadText = load === null ? null : `load ${load}`;
    const freeText = availableMemoryGib === null ? null : `${availableMemoryGib}G free`;
    const figureTexts = [loadText, freeText].filter(text => text !== null);
    return figureTexts.length > 0 ? figureTexts.join(', ') : null;
}

/**
 * @param {import('./checksProtocol.js').MachineJob} job - A job the machine names.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {MachineJobWords} Its label, its age, and where it stands.
 */
function machineJobWords({label, startedAtUsec, phase}, nowUsec) {
    const phaseInPlaceOfAge = PHASE_TEXT_IN_PLACE_OF_AGE[phase] ?? null;
    if (phaseInPlaceOfAge !== null)
        return {label, ageText: null, phaseText: phaseInPlaceOfAge};
    return {label, ageText: checkAgeText(startedAtUsec, nowUsec), phaseText: PHASE_TEXT_AFTER_AGE[phase] ?? null};
}

/**
 * @typedef {object} MachinePointerWords
 * @property {string[]} machineTooltipLines - What its name, state and figures show.
 * @property {Array<{tooltipLines: string[], sessionId: string|null}>} jobs - Each named job's tooltip, and the
 *     session a click on it goes to (null for none), in the words' order.
 * @property {string[]} moreJobsTooltipLines - What "+N" stands for; none where every job is named.
 */

/**
 * What the pointer finds on a machine's part, read from the same machine and clock as its words.
 *
 * @param {import('./checksProtocol.js').Machine} machine - The machine.
 * @param {MachinePartWords} words - Its words, as the tile draws them.
 * @param {object} reading - How it is read, as for the words.
 * @param {number} reading.nowUsec - The wall clock, in microseconds.
 * @param {(usec: number) => string} reading.formatClock - Writes a wall-clock time as a time of day.
 * @returns {MachinePointerWords} The lines and clicks.
 */
export function checksMachinePointerWords(machine, words, {nowUsec, formatClock}) {
    const namedJobs = machine.jobs.filter(job => job.label !== null).slice(0, words.jobs.length);
    const otherJobs = machine.jobs.filter(job => !namedJobs.includes(job));
    const isMoreShown = words.moreJobsText !== null;
    return {
        machineTooltipLines: machineTooltipLines(machine, formatClock),
        jobs: namedJobs.map(job => ({
            tooltipLines: [machineJobFirstLine(job, machine.name, nowUsec), ...jobDetailLines(job)],
            sessionId: job.sessionId,
        })),
        moreJobsTooltipLines: isMoreShown ? otherJobs.map(job => machineJobFirstLine(job, machine.name, nowUsec)) : [],
    };
}

/**
 * @param {import('./checksProtocol.js').Machine} machine - The machine.
 * @param {(usec: number) => string} formatClock - Writes a wall-clock time as a time of day.
 * @returns {string[]} "buildbox, 1 of 2 slots in use", "load 6 of 16, 21 GiB free", whether it takes another check
 *     now and why not, and how many jobs wait for a slot there; for a machine that does not answer, that alone.
 */
function machineTooltipLines(machine, formatClock) {
    if (machine.isAnswering === false)
        return [`${machine.name}, ${noAnswerText(machine, formatClock)}`];
    const slotsLine = machine.slotCount === null
        ? `${machine.name}, ${machine.jobs.length} running`
        : `${machine.name}, ${machine.jobs.length} of ${machine.slotCount} slots in use`;
    return [slotsLine, ...machineFigureLines(machine), ...acceptingLines(machine), ...waitingLines(machine)];
}

/**
 * @param {import('./checksProtocol.js').Machine} machine - A machine that answers.
 * @returns {string[]} "load 6 of 16, 21 GiB free", each figure where known; none for neither.
 */
function machineFigureLines({load, cpuCount, availableMemoryGib}) {
    const loadText = load === null ? null : `load ${load}${cpuCount === null ? '' : ` of ${cpuCount}`}`;
    const freeText = availableMemoryGib === null ? null : `${availableMemoryGib} GiB free`;
    const figureTexts = [loadText, freeText].filter(text => text !== null);
    return figureTexts.length > 0 ? [figureTexts.join(', ')] : [];
}

/**
 * @param {import('./checksProtocol.js').Machine} machine - A machine that answers.
 * @returns {string[]} Whether it takes another check now, and where it does not, why; none where not said.
 */
function acceptingLines({isAccepting, refusesBecause, loadLimit}) {
    if (isAccepting === null)
        return [];
    if (isAccepting)
        return [ACCEPTING_TEXT];
    const reasonText = refusesBecause === 'load' && loadLimit !== null
        ? `its load is over ${loadLimit}` : REFUSAL_REASON_TEXT[refusesBecause] ?? null;
    return [reasonText === null ? REFUSING_TEXT : `${REFUSING_TEXT}: ${reasonText}`];
}

/**
 * @param {import('./checksProtocol.js').Machine} machine - A machine that answers.
 * @returns {string[]} "2 waiting for a slot"; none where none does.
 */
function waitingLines({waitingCount}) {
    return waitingCount !== null && waitingCount > 0 ? [`${waitingCount} waiting for a slot`] : [];
}

/**
 * @param {import('./checksProtocol.js').MachineJob} job - A job.
 * @param {string} machineName - The machine it runs on.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {string} "vitest on buildbox, running 4m", "cargo test on buildbox, preparing", "... running 4m,
 *     reconnecting"; for a job the machine does not name, "a job it does not name, running 4m".
 */
function machineJobFirstLine({label, startedAtUsec, phase}, machineName, nowUsec) {
    const subjectText = label === null ? UNNAMED_JOB_TEXT : `${label} on ${machineName}`;
    const phaseInPlaceOfAge = PHASE_TEXT_IN_PLACE_OF_AGE[phase] ?? null;
    if (phaseInPlaceOfAge !== null)
        return `${subjectText}, ${phaseInPlaceOfAge}`;
    const runningText = `running ${checkAgeText(startedAtUsec, nowUsec)}`;
    const phaseAfterAge = PHASE_TEXT_AFTER_AGE[phase] ?? null;
    return `${subjectText}, ${runningText}${phaseAfterAge === null ? '' : `, ${phaseAfterAge}`}`;
}

/**
 * @param {import('./checksProtocol.js').MachineJob} job - A named job.
 * @returns {string[]} "project web-checkout" where known, then "↗" and the session that sent it, or "not sent through
 *     checks" for work started there directly; nothing where neither is known.
 */
function jobDetailLines({project, isSentByChecks, sessionId, sessionName}) {
    const projectLines = project === null ? [] : [`project ${project}`];
    if (sessionId !== null)
        return [...projectLines, namedSessionDestinationLine(sessionName)];
    return isSentByChecks === false ? [...projectLines, NOT_SENT_TEXT] : projectLines;
}

/**
 * "+N machines": the machines the first line has no part for.
 *
 * @param {number} count - How many.
 * @returns {string|null} "+1 machine", "+2 machines"; null for none.
 */
export function moreMachinesText(count) {
    if (count <= 0)
        return null;
    return count === 1 ? '+1 machine' : `+${count} machines`;
}

/**
 * What "+N machines" stands for: each machine's first tooltip line.
 *
 * @param {Array<import('./checksProtocol.js').Machine>} machines - The machines it stands for.
 * @param {(usec: number) => string} formatClock - Writes a wall-clock time as a time of day.
 * @returns {string[]} One line each.
 */
export function moreMachinesTooltipLines(machines, formatClock) {
    return machines.map(machine => machineTooltipLines(machine, formatClock)[0]);
}
