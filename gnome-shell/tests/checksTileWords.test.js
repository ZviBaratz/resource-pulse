// What the Checks tile says in each state of the queue (lib/checksTileWords.js), read at a clock given by hand.
import {test, assertEqual} from './harness.js';
import {
    MOVING_HOUR, NOW_USEC, WAITING_CHECKS, makeChecks, minutesAgoUsec, runningCheck, waitingCheck,
} from './checksFixtures.js';
// Read through the namespace, so a missing export fails its row rather than the whole run.
import * as checksTileWordsModule from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksTileWords.js';

const SECONDS_PER_MINUTE = 60;
const MICROSECONDS_PER_SECOND = 1_000_000;
const HEARD_AT_USEC = 1_794_000_000_000_000;
/** The second line of makeChecks()'s queue, four checks named. */
const EIGHTEEN_WAITING = {
    waitingNumberText: '18', waitingText: 'checks waiting',
    waiting: [
        {label: 'billing tables', ageText: '24m'}, {label: 'pre-commit', ageText: '24m'},
        {label: 'just check', ageText: '22m'}, {label: 'e2e smoke', ageText: '18m'},
    ],
    moreWaitingText: '+14 more',
};
/** A first line with nothing in it but what a row sets. */
const EMPTY_FIRST_LINE = {
    state: null, isAmber: false, running: [], moreRunningText: null, leadText: null, detailText: null,
    hour: MOVING_HOUR,
};
const NONE_WAITING = {waitingNumberText: null, waitingText: 'none waiting', waiting: [], moreWaitingText: null};
const NO_SECOND_LINE = {waitingNumberText: null, waitingText: null, waiting: [], moreWaitingText: null};

/**
 * The tile's words at NOW_USEC, from a sampler that is heard.
 *
 * @param {object|null} checks - The checks object.
 * @param {object} [options] - What to set otherwise.
 * @returns {object|null} The words.
 */
function wordsOf(checks, options = {}) {
    return checksTileWordsModule.checksTileWords(checks, {
        nowUsec: NOW_USEC, isSamplerSilent: false, samplerHeardAtUsec: HEARD_AT_USEC,
        formatClock: usec => usec === HEARD_AT_USEC ? '13:41' : 'another time', ...options,
    });
}

/**
 * A queue that nothing moves: no check running, and the checks waiting.
 *
 * @param {number} heldSeconds - How long nothing has run at NOW_USEC.
 * @param {string|null} waitsOn - What the first check waits on.
 * @returns {object} The checks object.
 */
function heldChecks(heldSeconds, waitsOn) {
    const sinceUsec = minutesAgoUsec(heldSeconds / SECONDS_PER_MINUTE);
    return makeChecks({running: [], hold: {sinceUsec, waitsOn, reason: 'memory: needs 10240 MiB available'}});
}

test('checks tile words: a check running: its label and how long it has run, the hour, how many wait, the next ' +
    'four with how long each has waited since it arrived, and how many more', () => {
    assertEqual(wordsOf(makeChecks()), {
        ...EMPTY_FIRST_LINE, state: 'running',
        running: [{label: 'npm test', aloneText: null, ageText: '17m'}], ...EIGHTEEN_WAITING,
    });
});

test('checks tile words: a check that runs alone says "alone"', () => {
    const measurement = runningCheck('nested perf pair', 31, {isExclusive: true});
    assertEqual(wordsOf(makeChecks({running: [measurement]})), {
        ...EMPTY_FIRST_LINE, state: 'running',
        running: [{label: 'nested perf pair', aloneText: 'alone', ageText: '31m'}], ...EIGHTEEN_WAITING,
    });
});

test('checks tile words: two checks running are both named, in the sampler\'s order, each with its age', () => {
    const running = [runningCheck('npm test', 17), runningCheck('just check', 2)];
    const words = wordsOf(makeChecks({running}));
    assertEqual([words.state, words.running, words.moreRunningText], ['running', [
        {label: 'npm test', aloneText: null, ageText: '17m'}, {label: 'just check', aloneText: null, ageText: '2m'},
    ], null]);
});

test('checks tile words: running checks past the limit are counted, not named: a third of three, and the second of ' +
    'two where the line has room for one', () => {
    const running = [runningCheck('npm test', 17), runningCheck('just check', 2), runningCheck('vitest', 1)];
    const ofThree = wordsOf(makeChecks({running}));
    const ofTwoInANarrowLine = wordsOf(makeChecks({running: running.slice(0, 2)}), {mostRunningNamed: 1});
    assertEqual([ofThree, ofTwoInANarrowLine].map(words =>
        [words.running.map(check => check.label), words.moreRunningText]),
    [[['npm test', 'just check'], '+1'], [['npm test'], '+1']]);
});

test('checks tile words: between two checks, up to 60 s: "next:" and the first one\'s label, and no amber', () => {
    assertEqual(wordsOf(heldChecks(59, 'memory')), {
        ...EMPTY_FIRST_LINE, state: 'between', leadText: 'next: billing tables', ...EIGHTEEN_WAITING,
    });
});

test('checks tile words: nothing running for 60 s and over with checks waiting: held, for how long and why, and no ' +
    'amber before five minutes', () => {
    assertEqual([heldChecks(60, 'memory'), heldChecks(3 * SECONDS_PER_MINUTE, 'window'),
        heldChecks(5 * SECONDS_PER_MINUTE - 1, 'memory')].map(checks => wordsOf(checks)), [
        {...EMPTY_FIRST_LINE, state: 'held', leadText: 'held 1m', detailText: 'waiting for memory',
            ...EIGHTEEN_WAITING},
        {...EMPTY_FIRST_LINE, state: 'held', leadText: 'held 3m', detailText: 'a window is open', ...EIGHTEEN_WAITING},
        {...EMPTY_FIRST_LINE, state: 'held', leadText: 'held 4m', detailText: 'waiting for memory',
            ...EIGHTEEN_WAITING},
    ]);
});

test('checks tile words: held for five minutes turns amber', () => {
    assertEqual([5, 12].map(minutes => wordsOf(heldChecks(minutes * SECONDS_PER_MINUTE, 'memory'))), ['5m', '12m']
        .map(ageText => ({...EMPTY_FIRST_LINE, state: 'held', isAmber: true, leadText: `held ${ageText}`,
            detailText: 'waiting for memory', ...EIGHTEEN_WAITING})));
});

test('checks tile words: a long queue that moves is never amber: forty waiting, the first for five hours, and a ' +
    'check running for three', () => {
    const waiting = Array.from({length: 40}, (_, index) => waitingCheck(`check ${index}`, 300 - index));
    const words = wordsOf(makeChecks({running: [runningCheck('npm test', 180)], waiting, waitingCount: 64}));
    assertEqual([words.isAmber, words.running[0].ageText, words.waitingNumberText, words.waiting[0].ageText,
        words.moreWaitingText], [false, '3h', '64', '5h', '+60 more']);
});

test('checks tile words: a hold with no reason the tile has words for says only how long', () => {
    const detailTexts = ['turn', 'run', 'unknown', null]
        .map(waitsOn => wordsOf(heldChecks(12 * SECONDS_PER_MINUTE, waitsOn)))
        .map(words => [words.leadText, words.detailText]);
    assertEqual(detailTexts, Array(4).fill(['held 12m', null]));
});

test('checks tile words: nothing running, checks waiting and no start of the hold: "next:", never held, so no ' +
    'age is made up', () => {
    const withoutHold = wordsOf(makeChecks({running: [], hold: null}));
    const withoutItsStart = wordsOf(makeChecks({running: [],
        hold: {sinceUsec: null, waitsOn: 'memory', reason: null}}));
    assertEqual([withoutHold, withoutItsStart].map(({state, isAmber, leadText}) => [state, isAmber, leadText]),
        Array(2).fill(['between', false, 'next: billing tables']));
});

test('checks tile words: idle: the last check and how long ago it ended, and none waiting', () => {
    const latest = {label: 'just check', endedAtUsec: minutesAgoUsec(7)};
    assertEqual(wordsOf(makeChecks({running: [], waiting: [], waitingCount: 0, latest})), {
        ...EMPTY_FIRST_LINE, state: 'idle', leadText: 'no checks running', detailText: 'last just check, 7m ago',
        ...NONE_WAITING,
    });
});

test('checks tile words: idle with no check in the journal, or one with no end: no last check is named', () => {
    const idleFields = {running: [], waiting: [], waitingCount: 0};
    const detailTexts = [null, {label: 'just check', endedAtUsec: null}]
        .map(latest => wordsOf(makeChecks({...idleFields, latest})))
        .map(words => [words.state, words.detailText]);
    assertEqual(detailTexts, Array(2).fill(['idle', null]));
});

test('checks tile words: no data while the checks are not known, and no data since it was last heard once the ' +
    'sampler is silent: the tile\'s name, no second line and no hour', () => {
    const noData = detailText => ({...EMPTY_FIRST_LINE, state: 'no-data', leadText: 'Checks', detailText, hour: null,
        ...NO_SECOND_LINE});
    assertEqual([wordsOf(null), wordsOf(null, {isSamplerSilent: true, samplerHeardAtUsec: null}),
        wordsOf(null, {isSamplerSilent: true}), wordsOf(makeChecks(), {isSamplerSilent: true}),
        wordsOf(heldChecks(12 * SECONDS_PER_MINUTE, 'memory'), {isSamplerSilent: true})],
    [noData('no data'), noData('no data'), ...Array(3).fill(noData('no data since 13:41'))]);
});

test('checks tile words: no gate is no tile: null, heard or silent; a sampler that does not say draws one', () => {
    const withoutGate = makeChecks({isGateInstalled: false, running: [], waiting: [], waitingCount: 0});
    assertEqual([wordsOf(withoutGate), wordsOf(withoutGate, {isSamplerSilent: true}),
        wordsOf(makeChecks({isGateInstalled: null})).state], [null, null, 'running']);
});

test('checks tile words: the second line names as many as it is given room for, then counts the rest, those the ' +
    'sampler did not list included', () => {
    const lines = [4, 2, 1, 0].map(mostWaitingNamed => wordsOf(makeChecks(), {mostWaitingNamed}))
        .map(words => [words.waiting.length, words.moreWaitingText]);
    const two = wordsOf(makeChecks({waiting: WAITING_CHECKS.slice(0, 2), waitingCount: 2}));
    const one = wordsOf(makeChecks({waiting: WAITING_CHECKS.slice(0, 1), waitingCount: 1}));
    assertEqual([lines, [two.waitingNumberText, two.waitingText, two.moreWaitingText],
        [one.waitingNumberText, one.waitingText, one.moreWaitingText]], [
        [[4, '+14 more'], [2, '+16 more'], [1, '+17 more'], [0, '+18 more']],
        ['2', 'checks waiting', null], ['1', 'check waiting', null],
    ]);
});

test('checks tile words: a count missing, or under the checks listed, reads as the checks listed', () => {
    assertEqual([null, 3].map(waitingCount => wordsOf(makeChecks({waitingCount})).waitingNumberText), ['5', '5']);
});

test('checks tile words: ages change at most once a minute: under one reads "<1m", then whole minutes, hours and ' +
    'days, rounded down; a start still to come reads "<1m", and an unknown one a dash', () => {
    const secondsAndTexts = [
        [0, '<1m'], [59, '<1m'], [60, '1m'], [119, '1m'], [120, '2m'], [3599, '59m'], [3600, '1h'], [86_399, '23h'],
        [86_400, '1d'], [-30, '<1m'],
    ];
    const ageTexts = secondsAndTexts.map(([seconds]) =>
        checksTileWordsModule.checkAgeText(NOW_USEC - seconds * MICROSECONDS_PER_SECOND, NOW_USEC));
    assertEqual([ageTexts, checksTileWordsModule.checkAgeText(null, NOW_USEC)],
        [secondsAndTexts.map(([, text]) => text), '—']);
});

test('checks tile words: the same checks read later say the later ages, with no new message: a minute on, every ' +
    'age is one more; a hold turns amber as its fifth minute ends', () => {
    const held = heldChecks(4.5 * SECONDS_PER_MINUTE, 'memory');
    const oneMinuteLaterUsec = NOW_USEC + SECONDS_PER_MINUTE * MICROSECONDS_PER_SECOND;
    const running = wordsOf(makeChecks(), {nowUsec: oneMinuteLaterUsec});
    const heldNow = wordsOf(held);
    const heldLater = wordsOf(held, {nowUsec: oneMinuteLaterUsec});
    assertEqual([running.running[0].ageText, running.waiting.map(check => check.ageText), running.hour,
        [heldNow.leadText, heldNow.isAmber], [heldLater.leadText, heldLater.isAmber]], [
        '18m', ['25m', '25m', '23m', '19m'], `${MOVING_HOUR.slice(1)}r`, ['held 4m', false], ['held 5m', true],
    ]);
});
