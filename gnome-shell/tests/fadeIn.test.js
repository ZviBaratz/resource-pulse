// lib/fadeIn.js: a plate's "Waiting on you" and the waiting bay fade in only as they start showing that somebody waits
// on you, in a live draw of a change that may fade; they go dark at once, and keep either state with no change; the
// mark's lighting names and duration are the same objects as these.
import {test, assertEqual} from './harness.js';
import {
    FADE_IN_DURATION_MS, FadeLighting, waitingLightingOf,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/fadeIn.js';
import {
    FADE_IN_DURATION_MS as MARK_FADE_IN_DURATION_MS, MarkLighting,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/markFace.js';

/**
 * The lighting of one change, in a live draw of a change that may fade unless told otherwise.
 *
 * @param {boolean} wasWaitingShown - The part shows that somebody waits now.
 * @param {boolean} isWaitingShown - It shows it after the draw.
 * @param {object} [draw] - How the change is drawn.
 * @param {boolean} [draw.mayFade] - The change may fade.
 * @param {boolean} [draw.isLiveDraw] - The draw is live.
 * @returns {string} A FadeLighting.
 */
function lightingOf(wasWaitingShown, isWaitingShown, {mayFade = true, isLiveDraw = true} = {}) {
    return waitingLightingOf({wasWaitingShown, isWaitingShown, mayFade, isLiveDraw});
}

test('fadeIn: a part fades in only as it starts showing that somebody waits, in a live draw of a change that may ' +
    'fade; otherwise it is lit at once', () =>
    assertEqual({
        startsShowing: lightingOf(false, true),
        startsShowingInAChangeThatMayNotFade: lightingOf(false, true, {mayFade: false}),
        startsShowingAtARevealOrAMapping: lightingOf(false, true, {isLiveDraw: false}),
        startsShowingNeither: lightingOf(false, true, {mayFade: false, isLiveDraw: false}),
    }, {
        startsShowing: FadeLighting.FADE_IN,
        startsShowingInAChangeThatMayNotFade: FadeLighting.AT_ONCE,
        startsShowingAtARevealOrAMapping: FadeLighting.AT_ONCE,
        startsShowingNeither: FadeLighting.AT_ONCE,
    }));

test('fadeIn: a part going dark is at once however it is drawn, and one that keeps showing that somebody waits (a ' +
    'new count, a row joining the bay), or keeps showing nobody, is unchanged; only a true mayFade and a true ' +
    'isLiveDraw fade', () => {
    const everyDraw = [
        {mayFade: true, isLiveDraw: true}, {mayFade: false, isLiveDraw: true},
        {mayFade: true, isLiveDraw: false}, {mayFade: false, isLiveDraw: false},
    ];
    assertEqual({
        goesDark: everyDraw.map(draw => lightingOf(true, false, draw)),
        keepsShowing: everyDraw.map(draw => lightingOf(true, true, draw)),
        keepsShowingNobody: everyDraw.map(draw => lightingOf(false, false, draw)),
        notTrue: [
            lightingOf(false, true, {mayFade: 1, isLiveDraw: true}),
            lightingOf(false, true, {mayFade: true, isLiveDraw: 'yes'}),
            waitingLightingOf({wasWaitingShown: false, isWaitingShown: true}),
        ],
    }, {
        goesDark: Array(everyDraw.length).fill(FadeLighting.DARK),
        keepsShowing: Array(everyDraw.length).fill(FadeLighting.UNCHANGED),
        keepsShowingNobody: Array(everyDraw.length).fill(FadeLighting.UNCHANGED),
        notTrue: [FadeLighting.AT_ONCE, FadeLighting.AT_ONCE, FadeLighting.AT_ONCE],
    });
});

test('fadeIn: the fade takes 200 ms, and lib/markFace.js names the mark\'s lightings and its duration with these ' +
    'same values, the lightings one frozen object', () =>
    assertEqual({
        durationMs: FADE_IN_DURATION_MS,
        markDurationMs: MARK_FADE_IN_DURATION_MS,
        isMarkLightingTheSameObject: MarkLighting === FadeLighting,
        isFrozen: Object.isFrozen(FadeLighting),
        lightings: Object.values(FadeLighting),
    }, {
        durationMs: 200,
        markDurationMs: 200,
        isMarkLightingTheSameObject: true,
        isFrozen: true,
        lightings: ['fade-in', 'at-once', 'dark', 'unchanged'],
    }));
