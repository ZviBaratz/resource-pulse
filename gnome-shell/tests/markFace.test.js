// lib/markFace.js: the top bar's mark is the disc with the waiting count, else the ring, else nothing; the count's
// words, two digits a size smaller, and 99 from 100; what starts needing you fades in, nothing else does, and nothing
// as the mark is first drawn after an enable.
import {test, assertEqual} from './harness.js';
import {
    DISC_COUNT_LIMIT, FADE_IN_DURATION_MS, MarkKind, MarkLighting, TWO_DIGIT_COUNT, isSameMarkFace, markFaceOf,
    markLightingOf, mayMarkFade,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/markFace.js';
import {
    HistoryChangeKind, NO_DATA_HISTORY_CHANGE, isDataHistoryChange,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/pulseSnapshots.js';

/** The faces the lighting rows step between. */
const NOTHING = markFaceOf({isRingLit: false, waitingCount: 0});
const RING = markFaceOf({isRingLit: true, waitingCount: 0});
const DISC_OF_THREE = markFaceOf({isRingLit: true, waitingCount: 3});
const DISC_OF_FOUR = markFaceOf({isRingLit: true, waitingCount: 4});
const DISC_OF_NINE = markFaceOf({isRingLit: true, waitingCount: 9});
const DISC_OF_TEN = markFaceOf({isRingLit: true, waitingCount: 10});
/** A change that may fade, and one that may not (the mark's first draw after an enable). */
const MAY_FADE = Object.freeze({mayFade: true});
const MAY_NOT_FADE = Object.freeze({mayFade: false});

/**
 * Each mark's lighting for one change, as one line a row compares.
 *
 * @param {object} shownFace - The face shown.
 * @param {object} nextFace - The face to show.
 * @param {{mayFade: boolean}} options - Whether the change may fade.
 * @returns {string} For example 'ring fade-in, disc unchanged'.
 */
function lightingSummary(shownFace, nextFace, options) {
    const {ring, disc} = markLightingOf(shownFace, nextFace, options);
    return `ring ${ring}, disc ${disc}`;
}

/**
 * The lightings of the faces shown in turn, from nothing, each change one that may fade.
 *
 * @param {object[]} faces - The faces, in turn.
 * @returns {string[]} One lightingSummary a change.
 */
function lightingsInTurn(faces) {
    return faces.map((face, faceIndex) => lightingSummary(faceIndex === 0 ? NOTHING : faces[faceIndex - 1], face,
        MAY_FADE));
}

/**
 * A face as one line a row compares.
 *
 * @param {{kind: string, countText: string, isTwoDigitCount: boolean}} face - The face.
 * @returns {string} For example 'disc:5:one', 'ring::one'.
 */
function faceSummary(face) {
    const digits = face.isTwoDigitCount ? 'two' : 'one';
    return `${face.kind}:${face.countText}:${digits}`;
}

test('markFace: the disc while one or more sessions wait, whatever else is lit; else the ring while any caption is ' +
    'lit; else nothing', () => {
    const faces = [
        markFaceOf({isRingLit: true, waitingCount: 5}),
        markFaceOf({isRingLit: false, waitingCount: 1}),
        markFaceOf({isRingLit: true, waitingCount: 0}),
        markFaceOf({isRingLit: false, waitingCount: 0}),
    ];
    assertEqual(faces.map(faceSummary).join(' / '), 'disc:5:one / disc:1:one / ring::one / none::one');
});

test('markFace: the count as it is up to 99, two digits from 10, and 99 from 100 (the hover label and the line say ' +
    'the true count)', () => {
    const counts = [9, TWO_DIGIT_COUNT, 42, DISC_COUNT_LIMIT, DISC_COUNT_LIMIT + 1, 1234];
    const faces = counts.map(waitingCount => faceSummary(markFaceOf({isRingLit: true, waitingCount})));
    assertEqual(faces.join(' / '), 'disc:9:one / disc:10:two / disc:42:two / disc:99:two / disc:99:two / disc:99:two');
});

test('markFace: a count that is not a whole number of 1 or more is none', () => {
    const counts = [0, -3, 2.5, Number.NaN, null, undefined, '5'];
    const faces = counts.map(waitingCount => markFaceOf({isRingLit: true, waitingCount}).kind);
    assertEqual(faces.join(','), Array(counts.length).fill(MarkKind.RING).join(','));
});

test('markFace: a face is frozen, the ring and nothing are each one face, and two faces are the same while their ' +
    'kind and words are', () => {
    const disc = markFaceOf({isRingLit: true, waitingCount: 5});
    assertEqual({
        isFrozen: Object.isFrozen(disc),
        isOneRing: markFaceOf({isRingLit: true, waitingCount: 0}) === markFaceOf({isRingLit: true, waitingCount: 0}),
        isOneNothing: markFaceOf({isRingLit: false, waitingCount: 0}) ===
            markFaceOf({isRingLit: false, waitingCount: 0}),
        sameCount: isSameMarkFace(disc, markFaceOf({isRingLit: false, waitingCount: 5})),
        otherCount: isSameMarkFace(disc, markFaceOf({isRingLit: true, waitingCount: 6})),
        overTheLimit: isSameMarkFace(markFaceOf({isRingLit: true, waitingCount: 100}),
            markFaceOf({isRingLit: true, waitingCount: 101})),
        otherKind: isSameMarkFace(disc, markFaceOf({isRingLit: true, waitingCount: 0})),
        beforeTheFirst: isSameMarkFace(null, disc),
    }, {
        isFrozen: true, isOneRing: true, isOneNothing: true, sameCount: true, otherCount: false, overTheLimit: true,
        otherKind: false, beforeTheFirst: false,
    });
});

test('markFace: what starts needing you fades in, where the change may fade: nothing to the ring, nothing to the ' +
    'disc, and the ring to the disc, whose ring goes dark at once', () =>
    assertEqual([
        lightingSummary(NOTHING, RING, MAY_FADE),
        lightingSummary(NOTHING, DISC_OF_THREE, MAY_FADE),
        lightingSummary(RING, DISC_OF_THREE, MAY_FADE),
    ], [
        `ring ${MarkLighting.FADE_IN}, disc ${MarkLighting.UNCHANGED}`,
        `ring ${MarkLighting.UNCHANGED}, disc ${MarkLighting.FADE_IN}`,
        `ring ${MarkLighting.DARK}, disc ${MarkLighting.FADE_IN}`,
    ]));

test('markFace: nothing else fades: the disc giving way to the ring (whose caption was lit under it) is at once, a ' +
    'mark going dark is at once, a new count and the same face change no mark, and a change that may not fade lights ' +
    'what starts needing you at once', () =>
    assertEqual({
        discToRing: lightingSummary(DISC_OF_THREE, RING, MAY_FADE),
        ringToNothing: lightingSummary(RING, NOTHING, MAY_FADE),
        discToNothing: lightingSummary(DISC_OF_THREE, NOTHING, MAY_FADE),
        newCounts: [
            lightingSummary(DISC_OF_THREE, DISC_OF_FOUR, MAY_FADE),
            lightingSummary(DISC_OF_NINE, DISC_OF_TEN, MAY_FADE),
        ],
        sameFace: lightingSummary(RING, RING, MAY_FADE),
        mayNotFade: [
            lightingSummary(NOTHING, RING, MAY_NOT_FADE),
            lightingSummary(NOTHING, DISC_OF_THREE, MAY_NOT_FADE),
            lightingSummary(RING, DISC_OF_THREE, MAY_NOT_FADE),
        ],
    }, {
        discToRing: `ring ${MarkLighting.AT_ONCE}, disc ${MarkLighting.DARK}`,
        ringToNothing: `ring ${MarkLighting.DARK}, disc ${MarkLighting.UNCHANGED}`,
        discToNothing: `ring ${MarkLighting.UNCHANGED}, disc ${MarkLighting.DARK}`,
        newCounts: Array(2).fill(`ring ${MarkLighting.UNCHANGED}, disc ${MarkLighting.UNCHANGED}`),
        sameFace: `ring ${MarkLighting.UNCHANGED}, disc ${MarkLighting.UNCHANGED}`,
        mayNotFade: [
            `ring ${MarkLighting.AT_ONCE}, disc ${MarkLighting.UNCHANGED}`,
            `ring ${MarkLighting.UNCHANGED}, disc ${MarkLighting.AT_ONCE}`,
            `ring ${MarkLighting.DARK}, disc ${MarkLighting.AT_ONCE}`,
        ],
    }));

test('markFace: a fade asked while one runs, as faces in turn: the ring then the disc darkens the ring at once and ' +
    'fades the disc in from its start; the ring, nothing and the ring again fades the second lighting in from dark',
() =>
    assertEqual({
        ringThenDisc: lightingsInTurn([RING, DISC_OF_THREE]),
        ringNothingRing: lightingsInTurn([RING, NOTHING, RING]),
    }, {
        ringThenDisc: [
            `ring ${MarkLighting.FADE_IN}, disc ${MarkLighting.UNCHANGED}`,
            `ring ${MarkLighting.DARK}, disc ${MarkLighting.FADE_IN}`,
        ],
        ringNothingRing: [
            `ring ${MarkLighting.FADE_IN}, disc ${MarkLighting.UNCHANGED}`,
            `ring ${MarkLighting.DARK}, disc ${MarkLighting.UNCHANGED}`,
            `ring ${MarkLighting.FADE_IN}, disc ${MarkLighting.UNCHANGED}`,
        ],
    }));

test('markFace: the mark may fade only where each half that changed had given its first state since the enable: ' +
    'an enable with the mark lit before it is at once, the next lighting after both halves reported fades, a change ' +
    'from a half silent since the enable is at once, and one from the other half fades', () =>
    assertEqual({
        enableWithTheMarkLit: mayMarkFade({
            isMachineHalfChanged: true, hasMachineHalfReported: false,
            isCockpitHalfChanged: true, hasCockpitHalfReported: false,
        }),
        machineFirstStateWhileCockpitReported: mayMarkFade({
            isMachineHalfChanged: true, hasMachineHalfReported: false,
            isCockpitHalfChanged: false, hasCockpitHalfReported: true,
        }),
        nextLightingAfterBoth: [
            mayMarkFade({
                isMachineHalfChanged: true, hasMachineHalfReported: true,
                isCockpitHalfChanged: false, hasCockpitHalfReported: true,
            }),
            mayMarkFade({
                isMachineHalfChanged: false, hasMachineHalfReported: true,
                isCockpitHalfChanged: true, hasCockpitHalfReported: true,
            }),
        ],
        fromTheSilentHalf: mayMarkFade({
            isMachineHalfChanged: false, hasMachineHalfReported: true,
            isCockpitHalfChanged: true, hasCockpitHalfReported: false,
        }),
        fromTheOtherHalfWhileOneIsSilent: mayMarkFade({
            isMachineHalfChanged: true, hasMachineHalfReported: true,
            isCockpitHalfChanged: false, hasCockpitHalfReported: false,
        }),
    }, {
        enableWithTheMarkLit: false,
        machineFirstStateWhileCockpitReported: false,
        nextLightingAfterBoth: [true, true],
        fromTheSilentHalf: false,
        fromTheOtherHalfWhileOneIsSilent: true,
    }));

test('markFace: the fade takes FADE_IN_DURATION_MS, 200 ms, and each change\'s lighting is frozen; a half of the ' +
    'captions gives its first state with a Sample or a state, never with no data, a stale state\'s gap or before ' +
    'any change', () => {
    const historyChangeOfKind = kind => ({kind, appendedSlotCount: null, sampledIntervalCount: null});
    assertEqual({
        durationMs: FADE_IN_DURATION_MS,
        isFrozen: Object.isFrozen(markLightingOf(NOTHING, RING, MAY_FADE)),
        reports: [
            isDataHistoryChange(historyChangeOfKind(HistoryChangeKind.SAMPLE)),
            isDataHistoryChange(historyChangeOfKind(HistoryChangeKind.STATE)),
        ],
        doesNotReport: [
            isDataHistoryChange(NO_DATA_HISTORY_CHANGE),
            isDataHistoryChange(historyChangeOfKind(HistoryChangeKind.STALE_STATE)),
            isDataHistoryChange(null),
        ],
    }, {durationMs: 200, isFrozen: true, reports: [true, true], doesNotReport: [false, false, false]});
});
