// The dropdown's caption line's waiting fade (machineCaptionsRow.js): "N waiting on you" fades in as it lights, where
// the line is drawn (the menu open) and the change may fade, and shows at once otherwise; a switch to the other amber
// ends the fade first; and the stylesheet's rule for the cell before its fade holds on a light menu too. The line
// imports St, which plain gjs cannot load, so its methods are read as text and compiled onto a stand-in, with the
// pure modules they call imported for real.
import {test, assertEqual} from './harness.js';
import {
    compiledMethodOf, moduleConstantOf, readExtensionFile, stylesheetRulesOf,
} from './shellSourceReading.js';
import {isLitCaptionClickable} from '../extensions/resource-pulse@zvibaratz.github.io/lib/clickDestinations.js';
import {CockpitCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCaptions.js';
import {
    FadeLighting, WAITING_BEFORE_FADE_STYLE_CLASS, WAITING_FADE_IN_STYLE_CLASS, waitingLightingOf,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/fadeIn.js';

const LINE_SOURCE_FILE = 'machineCaptionsRow.js';
const STYLESHEET_FILE = 'stylesheet.css';
/** The cells' classes as the line gives them: an outline caption's, and the waiting caption's in each look. */
const OUTLINE_CELL_STYLE_CLASS = 'rp-annunciator rp-annunciator-outline';
const FILLED_CELL_STYLE_CLASS = 'rp-annunciator rp-annunciator-filled';
const BEFORE_FADE_CELL_STYLE_CLASS = `${FILLED_CELL_STYLE_CLASS} ${WAITING_BEFORE_FADE_STYLE_CLASS}`;
const FADING_CELL_STYLE_CLASS = `${FILLED_CELL_STYLE_CLASS} ${WAITING_FADE_IN_STYLE_CLASS}`;
/** The line's mark on a light menu. */
const ON_LIGHT_SURFACE_STYLE_CLASS = 'rp-lit-captions-on-light';
/** The dropdown cell's rule before its fade, and the darker amber's rule it must come after. */
const BEFORE_FADE_CELL_SELECTOR = `.rp-annunciator-filled.${WAITING_BEFORE_FADE_STYLE_CLASS}`;
const ON_LIGHT_FILLED_CELL_SELECTOR = `.${ON_LIGHT_SURFACE_STYLE_CLASS} .rp-annunciator-filled`;
/** A class in a selector. */
const CLASS_NAME_PATTERN = /\.[\w-]+/g;
/** What the indicator hands the line: two waiting, three waiting, Mount alone, two waiting beside Mount, nothing. */
const TWO_WAITING = Object.freeze({captions: [CockpitCaption.WAITING], words: ['2 waiting on you']});
const THREE_WAITING = Object.freeze({captions: [CockpitCaption.WAITING], words: ['3 waiting on you']});
const MOUNT_ALONE = Object.freeze({captions: [CockpitCaption.MOUNT], words: ['Mount']});
const TWO_WAITING_AND_MOUNT = Object.freeze({
    captions: [CockpitCaption.WAITING, CockpitCaption.MOUNT], words: ['2 waiting on you', 'Mount'],
});
const NONE_LIT = Object.freeze({captions: [], words: []});

/**
 * The line's own module constants and functions that build its cells, read from machineCaptionsRow.js.
 *
 * @returns {Object<string, *>} The names setCaptions and _endFadeIn read, by name.
 */
function lineModuleScope() {
    const constantOf = (name, scope = {}) => moduleConstantOf(LINE_SOURCE_FILE, name, scope);
    const FILLED_CAPTION_CELL_STYLE_CLASS = constantOf('FILLED_CAPTION_CELL_STYLE_CLASS');
    const cellClasses = {
        CAPTION_CELL_STYLE_CLASS: constantOf('CAPTION_CELL_STYLE_CLASS'),
        FILLED_CAPTION_CELL_STYLE_CLASS,
        BEFORE_FADE_CAPTION_CELL_STYLE_CLASS: constantOf('BEFORE_FADE_CAPTION_CELL_STYLE_CLASS',
            {FILLED_CAPTION_CELL_STYLE_CLASS, WAITING_BEFORE_FADE_STYLE_CLASS}),
        FADING_CAPTION_CELL_STYLE_CLASS: constantOf('FADING_CAPTION_CELL_STYLE_CLASS',
            {FILLED_CAPTION_CELL_STYLE_CLASS, WAITING_FADE_IN_STYLE_CLASS}),
    };
    return {
        ...cellClasses, CockpitCaption, FadeLighting, waitingLightingOf,
        cellStyleClassOf: compiledMethodOf(LINE_SOURCE_FILE, 'function cellStyleClassOf(', ['caption', 'isFadingIn'],
            {CockpitCaption, ...cellClasses}),
        isWaitingShownIn: compiledMethodOf(LINE_SOURCE_FILE, 'function isWaitingShownIn(', ['litCaptions'],
            {CockpitCaption}),
    };
}

/**
 * A stand-in for the line, in a menu open or closed, running the line's own setCaptions, _endFadeIn and
 * _followSurface. It is mapped while shown in an open menu, and a cell added to it is mapped with it, as Clutter maps
 * a child; each class a cell is built with or given is recorded, with whether the cell was drawn (mapped) then, and
 * each change of the line's mark.
 *
 * @param {object} menu - The menu.
 * @param {boolean} menu.isOpen - The menu is open (the line's parent mapped).
 * @param {boolean} [menu.isLight] - The surface behind the line is light: the darker amber reads better on it.
 * @returns {{line: object, events: string[]}} The stand-in, and what happened to it, in order.
 */
function captionLineStandIn({isOpen, isLight = false}) {
    const events = [];
    const drawnNote = actor => (actor.mapped ? ' (drawn)' : '');
    const scope = {
        ...lineModuleScope(),
        setHandCursor: () => {}, isLitCaptionClickable,
        newCaptionCell: (words, cellStyleClass) => {
            let styleClass = cellStyleClass;
            const cell = {
                words, mapped: false,
                connect: () => 0,
                get style_class() {
                    return styleClass;
                },
                set style_class(nextStyleClass) {
                    styleClass = nextStyleClass;
                    events.push(`${words}: given ${nextStyleClass}${drawnNote(cell)}`);
                },
            };
            return cell;
        },
        surfaceLayersBehind: () => [],
        nearestDrawnSurfaceColor: () => null,
        isAlternativeColorMoreLegible: () => isLight,
        CAPTION_AMBER: null, DARKER_CAPTION_AMBER: null, ON_LIGHT_SURFACE_STYLE_CLASS,
    };
    const lineClasses = new Set();
    const line = {
        visible: false, _shownCaptions: null, _fadingCell: null, children: [],
        get mapped() {
            return isOpen && this.visible;
        },
        destroy_all_children() {
            this.children = [];
        },
        add_child(cell) {
            cell.mapped = this.mapped;
            this.children.push(cell);
            events.push(`${cell.words}: built ${cell.style_class}${drawnNote(cell)}`);
        },
        has_style_class_name: className => lineClasses.has(className),
        add_style_class_name: className => {
            lineClasses.add(className);
            events.push(`line: marked ${className}`);
        },
        remove_style_class_name: className => {
            lineClasses.delete(className);
            events.push(`line: unmarked ${className}`);
        },
        setCaptions: compiledMethodOf(LINE_SOURCE_FILE, 'setCaptions(litCaptions, {mayFade = false} = {}) {',
            ['litCaptions', '{mayFade = false} = {}'], scope),
        _addCaptionCell: compiledMethodOf(LINE_SOURCE_FILE, '_addCaptionCell(caption, words, isFadingIn) {',
            ['caption', 'words', 'isFadingIn'], scope),
        _endFadeIn: compiledMethodOf(LINE_SOURCE_FILE, '_endFadeIn() {', [], scope),
        _followSurface: compiledMethodOf(LINE_SOURCE_FILE, '_followSurface() {', [], scope),
        _followCellClickable: compiledMethodOf(LINE_SOURCE_FILE, '_followCellClickable(caption, cell) {',
            ['caption', 'cell'], scope),
        // No app is installed: only "N waiting on you" takes a click, which the fades do not read.
        _litCaptionDestinationNow: () => null,
    };
    return {line, events};
}

/**
 * What one step does to a stand-in line: the events it records, and the cell left fading after it.
 *
 * @param {{line: object, events: string[]}} standIn - From captionLineStandIn.
 * @param {function(object): void} step - The step, given the line.
 * @returns {{events: string[], fadingCell: string|null}} The step's events, and the fading cell's words, if any.
 */
function stepOf({line, events}, step) {
    const eventsBefore = events.length;
    step(line);
    return {events: events.slice(eventsBefore), fadingCell: line._fadingCell?.words ?? null};
}

test('machineCaptionsRow.js: "N waiting on you" lit in an open menu where its change may fade is built with ' +
    'nothing painted on the line already shown and drawn, then given the fading class, beside another caption ' +
    'too; it is built filled at once where the change may not fade, with no mayFade given, in a closed menu, and ' +
    'at a new count; an outline caption never fades; going dark leaves no cell, the line hidden', () => {
    const litOnce = ({isOpen, litCaptions, options}) => {
        const standIn = captionLineStandIn({isOpen});
        return stepOf(standIn, line => line.setCaptions(litCaptions, options));
    };
    const openMenuLine = captionLineStandIn({isOpen: true});
    openMenuLine.line.setCaptions(MOUNT_ALONE, {mayFade: true});
    const besideMount = stepOf(openMenuLine, line => line.setCaptions(TWO_WAITING_AND_MOUNT, {mayFade: true}));
    const countLine = captionLineStandIn({isOpen: true});
    countLine.line.setCaptions(TWO_WAITING, {mayFade: true});
    const newCount = stepOf(countLine, line => line.setCaptions(THREE_WAITING, {mayFade: true}));
    const dark = stepOf(countLine, line => line.setCaptions(NONE_LIT, {mayFade: true}));
    assertEqual({
        litLive: litOnce({isOpen: true, litCaptions: TWO_WAITING, options: {mayFade: true}}),
        besideMount,
        mayNotFade: litOnce({isOpen: true, litCaptions: TWO_WAITING, options: {mayFade: false}}),
        noMayFadeGiven: litOnce({isOpen: true, litCaptions: TWO_WAITING}),
        menuClosed: litOnce({isOpen: false, litCaptions: TWO_WAITING, options: {mayFade: true}}),
        newCount,
        dark: {...dark, isLineShown: countLine.line.visible, cellCount: countLine.line.children.length},
    }, {
        litLive: {
            events: [
                `2 waiting on you: built ${BEFORE_FADE_CELL_STYLE_CLASS} (drawn)`,
                `2 waiting on you: given ${FADING_CELL_STYLE_CLASS} (drawn)`,
            ],
            fadingCell: '2 waiting on you',
        },
        besideMount: {
            events: [
                `2 waiting on you: built ${BEFORE_FADE_CELL_STYLE_CLASS} (drawn)`,
                `2 waiting on you: given ${FADING_CELL_STYLE_CLASS} (drawn)`,
                `Mount: built ${OUTLINE_CELL_STYLE_CLASS} (drawn)`,
            ],
            fadingCell: '2 waiting on you',
        },
        mayNotFade: {events: [`2 waiting on you: built ${FILLED_CELL_STYLE_CLASS} (drawn)`], fadingCell: null},
        noMayFadeGiven: {events: [`2 waiting on you: built ${FILLED_CELL_STYLE_CLASS} (drawn)`], fadingCell: null},
        menuClosed: {events: [`2 waiting on you: built ${FILLED_CELL_STYLE_CLASS}`], fadingCell: null},
        newCount: {events: [`3 waiting on you: built ${FILLED_CELL_STYLE_CLASS} (drawn)`], fadingCell: null},
        dark: {events: [], fadingCell: null, isLineShown: false, cellCount: 0},
    });
});

test('machineCaptionsRow.js: a change of the line\'s mark (a light menu or a dark one) first gives a fading cell ' +
    'its filled classes alone, which St draws at once, so the switch of amber never fades; with no cell fading, or ' +
    'with the mark already right, no cell is touched', () => {
    const fadingLineOf = ({isLight}) => {
        const standIn = captionLineStandIn({isOpen: true, isLight});
        standIn.line.setCaptions(TWO_WAITING, {mayFade: true});
        return standIn;
    };
    const lightLine = fadingLineOf({isLight: true});
    const markedWhileFading = stepOf(lightLine, line => line._followSurface());
    const followedAgain = stepOf(lightLine, line => line._followSurface());
    const steadyLine = captionLineStandIn({isOpen: true, isLight: true});
    steadyLine.line.setCaptions(TWO_WAITING, {mayFade: false});
    assertEqual({
        markedWhileFading,
        followedAgain,
        markRightAlready: stepOf(fadingLineOf({isLight: false}), line => line._followSurface()),
        markedWithNoFade: stepOf(steadyLine, line => line._followSurface()),
    }, {
        markedWhileFading: {
            events: [
                `2 waiting on you: given ${FILLED_CELL_STYLE_CLASS} (drawn)`,
                `line: marked ${ON_LIGHT_SURFACE_STYLE_CLASS}`,
            ],
            fadingCell: null,
        },
        followedAgain: {events: [], fadingCell: null},
        markRightAlready: {events: [], fadingCell: '2 waiting on you'},
        markedWithNoFade: {events: [`line: marked ${ON_LIGHT_SURFACE_STYLE_CLASS}`], fadingCell: null},
    });
});

test('stylesheet.css: the dropdown\'s "Waiting on you" cell before its fade paints no ground and no border, its ' +
    'rule as specific as the darker amber\'s on a light menu and after it, so it holds there too', () => {
    const rules = stylesheetRulesOf(readExtensionFile(STYLESHEET_FILE));
    const ruleIndexOf = selector => rules.findIndex(rule => rule.selectors.includes(selector));
    const classCountOf = selector => selector.match(CLASS_NAME_PATTERN).length;
    const beforeFadeIndex = ruleIndexOf(BEFORE_FADE_CELL_SELECTOR);
    assertEqual({
        declarations: rules[beforeFadeIndex]?.declarations,
        classCounts: [BEFORE_FADE_CELL_SELECTOR, ON_LIGHT_FILLED_CELL_SELECTOR].map(classCountOf),
        isAfterTheDarkerAmber: beforeFadeIndex > ruleIndexOf(ON_LIGHT_FILLED_CELL_SELECTOR),
        darkerAmberFound: ruleIndexOf(ON_LIGHT_FILLED_CELL_SELECTOR) >= 0,
    }, {
        declarations: ['background-color: transparent;', 'border-color: transparent;'],
        classCounts: [2, 2],
        isAfterTheDarkerAmber: true,
        darkerAmberFound: true,
    });
});
