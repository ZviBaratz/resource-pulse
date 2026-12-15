// What the checks queue's tile says of the other machines (lib/checksMachineWords.js): each state of a machine's
// part, and what the pointer finds on it, from Checks1's `machines` list and a clock given by hand.
import {test, assertEqual} from './harness.js';
import {NOW_USEC, machineJob, minutesAgoUsec, otherMachine} from './checksFixtures.js';
// Read through the namespace, so a missing export fails its row rather than the whole run.
import * as machineWords from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksMachineWords.js';

/** When the silent machine last answered, and the time of day it is written as. */
const LAST_ANSWER_USEC = minutesAgoUsec(40);
const READING = Object.freeze({
    nowUsec: NOW_USEC, formatClock: usec => usec === LAST_ANSWER_USEC ? '13:41' : 'another time',
});

/**
 * @param {object} machine - A machine, as Checks1 lists it.
 * @param {object} [options] - More of the reading.
 * @returns {object} What its part says, the fields the tile draws.
 */
function partOf(machine, options = {}) {
    const words = machineWords.checksMachinePartWords?.(machine, {...READING, ...options});
    return words && {
        state: words.state, name: words.name, stateText: words.stateText, isStateRunning: words.isStateRunning,
        jobs: words.jobs, moreJobsText: words.moreJobsText, figuresText: words.figuresText,
    };
}

/**
 * @param {object} machine - A machine, as Checks1 lists it.
 * @param {object} [options] - More of the reading.
 * @returns {object} What the pointer finds on its part.
 */
function pointerOf(machine, options = {}) {
    const reading = {...READING, ...options};
    const words = machineWords.checksMachinePartWords?.(machine, reading);
    return machineWords.checksMachinePointerWords?.(machine, words, reading);
}

const VITEST_WORDS = {label: 'vitest', ageText: '4m', phaseText: null};

test('checks machine words: one job: its name, ▶ the job\'s label and age, then load and free memory', () => {
    assertEqual(partOf(otherMachine('buildbox')), {
        state: 'jobs', name: 'buildbox', stateText: null, isStateRunning: false, jobs: [VITEST_WORDS],
        moreJobsText: null, figuresText: 'load 6, 21G free',
    });
});

test('checks machine words: two jobs are both named, the earliest first; with room for one, the second is "+1"', () => {
    const machine = otherMachine('buildbox', {jobs: [machineJob('vitest', 4), machineJob('tsc', 1)]});
    assertEqual([partOf(machine).jobs, partOf(machine).moreJobsText, partOf(machine, {mostJobsNamed: 1}).jobs,
        partOf(machine, {mostJobsNamed: 1}).moreJobsText],
    [[VITEST_WORDS, {label: 'tsc', ageText: '1m', phaseText: null}], null, [VITEST_WORDS], '+1']);
});

test('checks machine words: nothing running is "idle"; nothing in its slots but taking no check is "busy", with ' +
    'the figures that say why; neither is amber', () => {
    const idle = partOf(otherMachine('buildbox', {jobs: [], load: 0, availableMemoryGib: 28}));
    const busy = partOf(otherMachine('buildbox', {jobs: [], isAccepting: false, refusesBecause: 'load', load: 15,
        availableMemoryGib: 9}));
    assertEqual([idle.state, idle.stateText, idle.figuresText, busy.state, busy.stateText, busy.figuresText],
        ['idle', 'idle', 'load 0, 28G free', 'busy', 'busy', 'load 15, 9G free']);
});

test('checks machine words: a check on its way says "preparing" in place of its age; one whose connection dropped ' +
    'keeps its age and says "reconnecting"', () => {
    const preparing = partOf(otherMachine('buildbox', {jobs: [machineJob('cargo test', 0, {phase: 'preparing'})]}));
    const reconnecting = partOf(otherMachine('buildbox', {jobs: [machineJob('vitest', 4, {phase: 'reconnecting'})]}));
    assertEqual([preparing.jobs, reconnecting.jobs], [
        [{label: 'cargo test', ageText: null, phaseText: 'preparing'}],
        [{label: 'vitest', ageText: '4m', phaseText: 'reconnecting'}],
    ]);
});

test('checks machine words: a machine that does not answer says "no answer since" its last answer, with no ' +
    'figures and no jobs; one that never answered says "no answer"', () => {
    const silent = partOf(otherMachine('buildbox', {isAnswering: false, lastAnswerAtUsec: LAST_ANSWER_USEC}));
    const never = partOf(otherMachine('buildbox', {isAnswering: false, lastAnswerAtUsec: null}));
    assertEqual([silent.state, silent.stateText, silent.jobs, silent.figuresText, never.stateText],
        ['silent', 'no answer since 13:41', [], null, 'no answer']);
});

test('checks machine words: jobs it cannot name are a count of its slots after a play mark, never a guessed ' +
    'label; with its slots not known, a count of jobs', () => {
    const unnamed = partOf(otherMachine('buildbox', {jobs: [machineJob(null, 3, {sessionId: null})]}));
    const noSlots = partOf(otherMachine('buildbox', {slotCount: null, jobs: [machineJob(null, 3),
        machineJob(null, 1)]}));
    assertEqual([unnamed.state, unnamed.stateText, unnamed.isStateRunning, unnamed.jobs, noSlots.stateText],
        ['unnamed-jobs', '1 of 2 slots', true, [], '2 jobs']);
});

test('checks machine words: a named job beside one it cannot name: the named one is named, the other counted', () => {
    const machine = otherMachine('buildbox', {jobs: [machineJob(null, 9), machineJob('vitest', 4)]});
    assertEqual([partOf(machine).jobs, partOf(machine).moreJobsText], [[VITEST_WORDS], '+1']);
});

test('checks machine words: the machine\'s tooltip: its slots in use, its load of how many cores and free memory, ' +
    'whether it takes another check now, and how many wait for a slot there', () => {
    const accepting = pointerOf(otherMachine('buildbox')).machineTooltipLines;
    const refusing = pointerOf(otherMachine('buildbox', {jobs: [], isAccepting: false, refusesBecause: 'load',
        load: 15, waitingCount: 2})).machineTooltipLines;
    const silent = pointerOf(otherMachine('buildbox', {isAnswering: false,
        lastAnswerAtUsec: LAST_ANSWER_USEC})).machineTooltipLines;
    assertEqual({accepting, refusing, silent}, {
        accepting: ['buildbox, 1 of 2 slots in use', 'load 6 of 16, 21 GiB free', 'takes another check now'],
        refusing: ['buildbox, 0 of 2 slots in use', 'load 15 of 16, 21 GiB free',
            'takes no check now: its load is over 14', '2 waiting for a slot'],
        silent: ['buildbox, no answer since 13:41'],
    });
});

test('checks machine words: a check sent there through checks: its label, machine, age and project, then "↗" and ' +
    'the session, which a click goes to; a job started there directly says so and takes no click', () => {
    const sent = pointerOf(otherMachine('buildbox', {jobs: [machineJob('vitest', 4, {project: 'web-checkout'})]}));
    const direct = pointerOf(otherMachine('buildbox', {jobs: [machineJob('vitest', 4, {project: 'web-checkout',
        isSentByChecks: false, sessionId: null, sessionName: null})]}));
    assertEqual([sent.jobs, direct.jobs], [
        [{tooltipLines: ['vitest on buildbox, running 4m', 'project web-checkout', '↗ web-checkout-flow'],
            sessionId: 'wT:p1'}],
        [{tooltipLines: ['vitest on buildbox, running 4m', 'project web-checkout', 'not sent through checks'],
            sessionId: null}],
    ]);
});

test('checks machine words: a job whose session is not known names none and takes no click', () => {
    const pointer = pointerOf(otherMachine('buildbox', {jobs: [machineJob('vitest', 4, {isSentByChecks: null,
        sessionId: null, sessionName: null, project: null})]}));
    assertEqual(pointer.jobs, [{tooltipLines: ['vitest on buildbox, running 4m'], sessionId: null}]);
});

test('checks machine words: "+N" stands for the jobs not named, those it cannot name included; "+N machines" for ' +
    'the machines with no part, each by its first tooltip line', () => {
    const machine = otherMachine('buildbox', {jobs: [machineJob('vitest', 4), machineJob('tsc', 1),
        machineJob(null, 0, {phase: 'preparing'})]});
    const homelab = otherMachine('homelab', {jobs: [], slotCount: 1});
    assertEqual({
        more: pointerOf(machine).moreJobsTooltipLines,
        noMore: pointerOf(otherMachine('buildbox')).moreJobsTooltipLines,
        machinesText: [0, 1, 3].map(count => machineWords.moreMachinesText?.(count)),
        machinesLines: machineWords.moreMachinesTooltipLines?.([homelab], READING.formatClock),
    }, {
        more: ['a job it does not name, preparing'], noMore: [],
        machinesText: [null, '+1 machine', '+3 machines'], machinesLines: ['homelab, 0 of 1 slots in use'],
    });
});

test('checks machine words: the ages change at most once a minute: the same machine read 20 s later says the ' +
    'same', () => {
    const machine = otherMachine('buildbox', {jobs: [machineJob('vitest', 4), machineJob('tsc', 1)]});
    const later = {nowUsec: NOW_USEC + 20_000_000};
    assertEqual(partOf(machine, later), partOf(machine));
});
