// lib/hoveredCaptionTooltip.js: the tooltip of the caption cell under the pointer: its lines asked of the provider
// only for the cell hovered, and shown only when they changed; and lib/cockpitTooltipLines.js areSameLines, which
// tells them apart.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as hoveredCaptionTooltip from '../extensions/resource-pulse@zvibaratz.github.io/lib/hoveredCaptionTooltip.js';
import * as cockpitTooltipLines from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitTooltipLines.js';

/** The sources a stand-in plate's Stale stands for. */
const STANDS_FOR_SOURCE_IDS = Object.freeze(['sampler', 'network']);

/** The shared tooltip, recording what it is told. */
class RecordingTooltip {
    constructor() {
        this.calls = [];
    }

    showFor(anchor, lines) {
        this.calls.push(`show ${anchor.name}: ${lines.join(' | ')}`);
    }

    hide() {
        this.calls.push('hide');
    }
}

/**
 * @param {string[][]} linesByCall - The lines each call of the provider gives, the last repeated.
 * @returns {{captionHover: object, tooltip: RecordingTooltip, providerCalls: Array<Array<*>>}} A hovered caption's
 *     tooltip on a recording tooltip and provider.
 */
function captionHoverWith(linesByCall) {
    const tooltip = new RecordingTooltip();
    const providerCalls = [];
    const captionTooltipLinesNow = (caption, standsForSourceIds) => {
        providerCalls.push([caption, standsForSourceIds]);
        return linesByCall[Math.min(providerCalls.length - 1, linesByCall.length - 1)];
    };
    const captionHover = new hoveredCaptionTooltip.HoveredCaptionTooltip({tooltip, captionTooltipLinesNow});
    return {captionHover, tooltip, providerCalls};
}

/**
 * A caption cell's actor as a stand-in. Like the shell's cell, it tracks no hover of St's: the pointer over it is
 * Clutter's has-pointer property. Under GJS an actor's has_pointer is that property's boolean, not Clutter's method of
 * the same name, so the stand-in has no method to call either; a read of St's hover finds nothing.
 *
 * @param {string} name - The cell's name, as the tooltip's record shows it.
 * @param {boolean} [hasPointer] - Whether the pointer is over it.
 * @returns {{name: string, 'has-pointer': boolean}} The stand-in.
 */
function cellNamed(name, hasPointer = true) {
    return {name, 'has-pointer': hasPointer};
}

test('hovered caption tooltip: an enter asks for the caption\'s lines once, with the sources it stands for, and ' +
    'shows them on its cell; an enter not to be shown asks for nothing; the leave hides the tooltip and forgets ' +
    'the cell', () => {
    const shown = captionHoverWith([['CPU wait: one']]);
    shown.captionHover.enter({
        caption: 'CPU wait', cell: cellNamed('cpu cell'), standsForSourceIds: STANDS_FOR_SOURCE_IDS,
    });
    const afterEnter = {
        providerCalls: [...shown.providerCalls], tooltip: shown.tooltip.calls.splice(0),
        hovered: [shown.captionHover.isCaptionHovered, shown.captionHover.hoveredCaption],
    };
    shown.captionHover.leave();
    const notShown = captionHoverWith([['CPU wait: one']]);
    notShown.captionHover.enter({caption: 'Stale', cell: cellNamed('stale cell'), isShown: false});
    assertEqual({
        afterEnter,
        afterLeave: {
            tooltip: shown.tooltip.calls,
            hovered: [shown.captionHover.isCaptionHovered, shown.captionHover.hoveredCaption],
        },
        notShown: {
            providerCalls: notShown.providerCalls, tooltip: notShown.tooltip.calls,
            hoveredCaption: notShown.captionHover.hoveredCaption,
        },
    }, {
        afterEnter: {
            providerCalls: [['CPU wait', STANDS_FOR_SOURCE_IDS]], tooltip: ['show cpu cell: CPU wait: one'],
            hovered: [true, 'CPU wait'],
        },
        afterLeave: {tooltip: ['hide'], hovered: [false, null]},
        notShown: {providerCalls: [], tooltip: [], hoveredCaption: 'Stale'},
    });
});

test('hovered caption tooltip: a refresh asks for nothing with no cell hovered, or once the pointer has left the ' +
    'cell (Clutter\'s has-pointer property, not St\'s hover, which the cell does not track); with one hovered it ' +
    'asks again and shows only lines that changed, none hiding the tooltip; a cell entered unshown is shown at its ' +
    'first refresh', () => {
    const {captionHover, tooltip, providerCalls} = captionHoverWith([['one'], ['one'], ['two'], []]);
    captionHover.refresh();
    const callsWithNoneHovered = providerCalls.length;
    const cell = cellNamed('cpu cell');
    captionHover.enter({caption: 'CPU wait', cell});
    captionHover.refresh();
    captionHover.refresh();
    captionHover.refresh();
    const callsWhileHovered = providerCalls.length;
    cell['has-pointer'] = false;
    captionHover.refresh();
    const unshown = captionHoverWith([['Mount: one']]);
    unshown.captionHover.enter({caption: 'Mount', cell: cellNamed('mount cell'), isShown: false});
    unshown.captionHover.refresh();
    assertEqual({
        callsWithNoneHovered, callsWhileHovered, callsUnhovered: providerCalls.length, tooltip: tooltip.calls,
        unshownAtItsRefresh: unshown.tooltip.calls,
    }, {
        callsWithNoneHovered: 0, callsWhileHovered: 4, callsUnhovered: 4,
        tooltip: ['show cpu cell: one', 'show cpu cell: two', 'hide'],
        unshownAtItsRefresh: ['show mount cell: Mount: one'],
    });
});

test('hovered caption tooltip: hide keeps the cell hovered and forgets what it showed, so the next refresh shows the ' +
    'same lines again; forget hides it and forgets the cell; either with none hovered does nothing', () => {
    const {captionHover, tooltip} = captionHoverWith([['one']]);
    captionHover.hide();
    captionHover.forget();
    const callsWithNoneHovered = tooltip.calls.splice(0);
    captionHover.enter({caption: 'CPU wait', cell: cellNamed('cpu cell')});
    captionHover.hide();
    const hoveredAfterHide = captionHover.hoveredCaption;
    captionHover.refresh();
    captionHover.forget();
    const hoveredAfterForget = captionHover.hoveredCaption;
    captionHover.refresh();
    assertEqual({callsWithNoneHovered, hoveredAfterHide, hoveredAfterForget, tooltip: tooltip.calls}, {
        callsWithNoneHovered: [], hoveredAfterHide: 'CPU wait', hoveredAfterForget: null,
        tooltip: ['show cpu cell: one', 'hide', 'show cpu cell: one', 'hide'],
    });
});

test('cockpit tooltip lines: two lists of lines are the same when they hold the same lines in the same order', () =>
    assertEqual([
        [[], []], [['a'], ['a']], [['a', 'b'], ['a', 'b']], [['a', 'b'], ['b', 'a']], [['a'], ['a', 'b']], [['a'], []],
    ].map(([lines, otherLines]) => cockpitTooltipLines.areSameLines?.(lines, otherLines) ?? 'missing'),
    [true, true, true, false, false, false]));
