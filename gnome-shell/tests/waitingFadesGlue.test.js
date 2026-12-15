// The waiting fades in the shell's modules: a caption plate's "Waiting on you" fades in as it lights where somebody
// starts waiting on you, in a live draw of a change that may fade, and shows at once otherwise; and the stylesheet
// block those fades add. The shell modules import St, which plain gjs cannot load, so their methods are read as text
// and compiled onto stand-ins, with the pure modules they call imported for real. The Sessions tile's waiting bay is
// waitingBayGlue.test.js's, and the dropdown's caption line captionsLineFadeGlue.test.js's.
import {test, assertEqual} from './harness.js';
import {
    compiledMethodOf, JS_COMMENT_PATTERN, readExtensionFile, stylesheetRulesOf,
} from './shellSourceReading.js';
import {isLitCaptionClickable} from '../extensions/resource-pulse@zvibaratz.github.io/lib/clickDestinations.js';
import {
    FADE_IN_DURATION_MS, FadeLighting, WAITING_BEFORE_FADE_STYLE_CLASS, WAITING_FADE_IN_STYLE_CLASS, waitingLightingOf,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/fadeIn.js';
import {PlateCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/plateCaptions.js';
import {
    CellShape, plateCellsOf, sourceNamesOfCard,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/plateCells.js';
import {TileRenderGate} from '../extensions/resource-pulse@zvibaratz.github.io/lib/tileRenderGate.js';

const STYLESHEET_FILE = 'stylesheet.css';
const PLATE_SOURCE_FILE = 'cockpitCaptionPlate.js';
const FADE_IN_SOURCE_FILE = 'lib/fadeIn.js';
/** The shell modules that draw a waiting fade. */
const FADING_SOURCE_FILES = Object.freeze([
    PLATE_SOURCE_FILE, 'sessionsTile.js', 'sessionsTileRow.js', 'machineCaptionsRow.js',
]);
/** The waiting fades' block opens with these words, and the block before it with the others. */
const WAITING_FADES_BLOCK_MARKER = 'Added with the waiting fades.';
const MARK_FADE_BLOCK_MARKER = 'Added with the mark\'s fade.';
const COMMENT_OPENING = '/*';
/** Every block of the stylesheet opens with a comment that starts with these words: the next one ends this block. */
const BLOCK_OPENING = '/* Added with';
/** The plate's cell classes as the plate gives them: its own, and each shape's. */
const CELL_STYLE_CLASS = 'rp-plate-cell';
const UNLIT_CELL_STYLE_CLASS = `${CELL_STYLE_CLASS} rp-plate-cell-unlit`;
const FILLED_CELL_STYLE_CLASS = `${CELL_STYLE_CLASS} rp-plate-cell-filled`;
const FADING_FILLED_CELL_STYLE_CLASS = `${FILLED_CELL_STYLE_CLASS} ${WAITING_FADE_IN_STYLE_CLASS}`;
const OUTLINE_CELL_STYLE_CLASS = `${CELL_STYLE_CLASS} rp-plate-cell-outline`;
/** The fading class's one declaration. */
const FADE_IN_DURATION_DECLARATION = `transition-duration: ${FADE_IN_DURATION_MS}ms;`;
/** The waiting row's amber edge's and age cell's classes, before their fade. */
const BEFORE_FADE_SELECTORS = Object.freeze([
    `.rp-sessions-wait-edge.${WAITING_BEFORE_FADE_STYLE_CLASS}`,
    `.rp-sessions-waiting-age.${WAITING_BEFORE_FADE_STYLE_CLASS}`,
]);
/** The dropdown's "Waiting on you" cell's classes, before its fade. */
const CAPTION_CELL_BEFORE_FADE_SELECTOR = `.rp-annunciator-filled.${WAITING_BEFORE_FADE_STYLE_CLASS}`;
/**
 * The classes of the widgets that fade: the plate's cell, the waiting row's amber edge and its age cell, and the
 * dropdown's caption cell (every caption's, and the filled one's).
 */
const FADING_WIDGET_STYLE_CLASSES = Object.freeze([
    CELL_STYLE_CLASS, 'rp-sessions-wait-edge', 'rp-sessions-waiting-age', 'rp-annunciator', 'rp-annunciator-filled',
]);
/** A selector of the pointer's hover. */
const HOVER_PSEUDO_CLASS = ':hover';
/** A plate's draw of what waited, as the plate names it: never live, no fade. */
const DRAWN_AT_ONCE = Object.freeze({mayFade: false, isLiveDraw: false});
/** The Sessions card's plate: "Waiting on you", then Stale. */
const SESSIONS_PLATE_CAPTIONS = Object.freeze({
    groupCaption: 'Agents', captions: [PlateCaption.WAITING_ON_YOU, PlateCaption.STALE], drawnCardIds: ['sessions'],
});
/** What the indicator hands the plates: two sessions waiting, then three, then none. */
const TWO_WAITING = Object.freeze({captions: [PlateCaption.WAITING_ON_YOU], waitingCount: 2, staleSourceIds: []});
const THREE_WAITING = Object.freeze({captions: [PlateCaption.WAITING_ON_YOU], waitingCount: 3, staleSourceIds: []});
const NONE_WAITING = Object.freeze({captions: [], waitingCount: 0, staleSourceIds: []});
/** Two sessions waiting, and the sessions source stale: Stale outlined beside them. */
const TWO_WAITING_AND_STALE = Object.freeze({...TWO_WAITING, staleSourceIds: sourceNamesOfCard('sessions')});
/** A plate wider than its group: the short form, where an unlit cell takes no room. */
const SHORT_FORM_LAYOUT = Object.freeze({
    widthPx: 120, heightPx: 24, isLegendShort: true, countSlotWidthPx: 12, cellHeightPx: 18,
});
/** How the waiting cell's log names a change of its room (its inline lengths), beside the classes on at it. */
const ROOM_CHANGED_UNDER = 'room changed under';

/** The plate's lib/hoveredCaptionTooltip.js with no cell hovered: it refreshes, hides and forgets nothing. */
const NO_CELL_HOVERED = Object.freeze({refresh: () => {}, hide: () => {}, forget: () => {}});

/**
 * The plate's own methods that draw its cells, compiled from cockpitCaptionPlate.js with the pure modules it calls.
 * The base's setters are stood in for: each sets its property.
 *
 * @returns {Object<string, Function>} The methods, by name.
 */
function plateDrawingMethods() {
    const cellStyleClassName = compiledMethodOf(PLATE_SOURCE_FILE, 'function cellStyleClassName(',
        ['shapeStyleClass', 'isFadingIn'], {CELL_STYLE_CLASS, WAITING_FADE_IN_STYLE_CLASS});
    const scope = {
        isLitCaptionClickable, setHandCursor: () => {},
        plateCellsOf, waitingLightingOf, FadeLighting, CellShape, cellStyleClassName, DRAWN_AT_ONCE,
        FROZEN_CONTENT_OPACITY: 128, OPAQUE_OPACITY: 255,
        setLabelText: (label, text) => {
            label.text = text;
        },
        setActorStyle: (actor, style) => {
            actor.style = style;
        },
        setActorOpaque: (actor, isOpaque) => {
            actor.opacity = isOpaque ? 255 : 0;
        },
        cellLengthsStyle: cellLengthsPx => JSON.stringify(cellLengthsPx),
    };
    return {
        setLights: compiledMethodOf(PLATE_SOURCE_FILE, 'setLights(lights, {mayFade = false} = {}) {',
            ['lights', '{mayFade = false} = {}'], scope),
        refreshHoveredCaption: compiledMethodOf(PLATE_SOURCE_FILE, 'refreshHoveredCaption() {', [], scope),
        setFrozen: compiledMethodOf(PLATE_SOURCE_FILE, 'setFrozen(isFrozen) {', ['isFrozen'], scope),
        repaintFrozen: compiledMethodOf(PLATE_SOURCE_FILE, 'repaintFrozen() {', [], scope),
        _recordRender: compiledMethodOf(PLATE_SOURCE_FILE, '_recordRender({mayFade}) {', ['{mayFade}'], scope),
        _onMappedChanged: compiledMethodOf(PLATE_SOURCE_FILE, '_onMappedChanged() {', [], scope),
        _drawCells: compiledMethodOf(PLATE_SOURCE_FILE, '_drawCells(draw) {', ['draw'], scope),
        _placeAndShapeCell: compiledMethodOf(PLATE_SOURCE_FILE,
            '_placeAndShapeCell(cellActors, {shape, shapeStyleClass, cellLengthsPx}, draw) {',
            ['cellActors', '{shape, shapeStyleClass, cellLengthsPx}', 'draw'], scope),
        _shapeCell: compiledMethodOf(PLATE_SOURCE_FILE,
            '_shapeCell(cellActors, {shape, shapeStyleClass}, {mayFade, isLiveDraw}) {',
            ['cellActors', '{shape, shapeStyleClass}', '{mayFade, isLiveDraw}'], scope),
        _followCellClickable: compiledMethodOf(PLATE_SOURCE_FILE, '_followCellClickable(cellActors) {',
            ['cellActors'], scope),
        // No app is installed: only "Waiting on you" takes a click, which the fades do not read.
        _litCaptionDestinationNow: () => null,
    };
}

/**
 * A stand-in for the Sessions card's plate, built unlit as the plate builds itself, its methods the plate's own. Each
 * assignment of its "Waiting on you" cell's classes is recorded, and of its Stale cell's; and in one log, in order,
 * each of the waiting cell's class assignments and each change of its room, with the classes on as the room changed.
 *
 * @param {object} state - The plate's state.
 * @param {boolean} state.isMapped - It is mapped; a mapped plate has drawn its first state as it was mapped.
 * @param {object|null} [state.layout] - Its layout (SHORT_FORM_LAYOUT, say); null for the full form, unmeasured.
 * @returns {{plate: object, waitingCellClasses: string[], staleCellClasses: string[], waitingCellLog: string[]}}
 *     The stand-in, its cells' class assignments, and the waiting cell's log.
 */
function sessionsPlateStandIn({isMapped, layout = null}) {
    const waitingCellClasses = [];
    const staleCellClasses = [];
    const waitingCellLog = [];
    const newCell = isWaitingCell => {
        let styleClass = UNLIT_CELL_STYLE_CLASS;
        let style = '';
        const cell = {
            get style() {
                return style;
            },
            set style(nextStyle) {
                if (isWaitingCell && nextStyle !== style)
                    waitingCellLog.push(`${ROOM_CHANGED_UNDER} ${styleClass}`);
                style = nextStyle;
            },
            get style_class() {
                return styleClass;
            },
            set style_class(nextStyleClass) {
                styleClass = nextStyleClass;
                const assignedClasses = isWaitingCell ? waitingCellClasses : staleCellClasses;
                assignedClasses.push(nextStyleClass);
                if (isWaitingCell)
                    waitingCellLog.push(nextStyleClass);
            },
        };
        return {cell, label: {text: '', opacity: 255}, shape: CellShape.UNLIT};
    };
    const plate = {
        _isDestroyed: false, mapped: false, _plateCaptions: SESSIONS_PLATE_CAPTIONS, _lights: null, _layout: layout,
        _isInteractive: true, _captionHover: NO_CELL_HOVERED,
        _renderGate: new TileRenderGate(), _contentBox: {opacity: 255}, _groupCaptionLabel: {text: ''},
        _cells: SESSIONS_PLATE_CAPTIONS.captions.map(caption => newCell(caption === PlateCaption.WAITING_ON_YOU)),
        ...plateDrawingMethods(),
    };
    plate._recordRender({mayFade: false});
    if (isMapped)
        mapPlate(plate);
    return {plate, waitingCellClasses, staleCellClasses, waitingCellLog};
}

/**
 * Maps a stand-in plate, as the stage does: it draws what waited.
 *
 * @param {object} plate - The stand-in.
 * @returns {void}
 */
function mapPlate(plate) {
    plate.mapped = true;
    plate._onMappedChanged();
}

test('cockpitCaptionPlate.js: "Waiting on you" lit live where its change may fade takes its filled shape and the ' +
    'fading class in one assignment; a new count assigns no class, so it keeps the fading class while lit; going ' +
    'dark assigns the unlit shape alone, which ends any fade; Stale outlined in the same draw takes no fade', () => {
    const {plate, waitingCellClasses, staleCellClasses} = sessionsPlateStandIn({isMapped: true});
    const classesAfter = step => {
        const assignedBefore = waitingCellClasses.length;
        step();
        return waitingCellClasses.slice(assignedBefore);
    };
    assertEqual({
        lit: classesAfter(() => plate.setLights(TWO_WAITING, {mayFade: true})),
        litWords: plate._cells[0].label.text,
        aNewCount: classesAfter(() => plate.setLights(THREE_WAITING, {mayFade: true})),
        newCountWords: plate._cells[0].label.text,
        dark: classesAfter(() => plate.setLights(NONE_WAITING, {mayFade: true})),
        staleBeforeWaiting: [...staleCellClasses],
        litWithStale: classesAfter(() => plate.setLights(TWO_WAITING_AND_STALE, {mayFade: true})),
        staleOutlined: staleCellClasses,
    }, {
        lit: [FADING_FILLED_CELL_STYLE_CLASS],
        litWords: '2 WAITING ON YOU',
        aNewCount: [],
        newCountWords: '3 WAITING ON YOU',
        dark: [UNLIT_CELL_STYLE_CLASS],
        staleBeforeWaiting: [],
        litWithStale: [FADING_FILLED_CELL_STYLE_CLASS],
        staleOutlined: [OUTLINE_CELL_STYLE_CLASS],
    });
});

test('cockpitCaptionPlate.js: "Waiting on you" lights at once, its filled shape with no fading class, where the ' +
    'change may not fade, where it is lit while the plate is frozen (at the reveal, and at a frozen repaint), and ' +
    'where a plate built at a layout change is given its lights before it is mapped', () => {
    const lightingOf = steps => {
        const {plate, waitingCellClasses} = sessionsPlateStandIn({isMapped: steps.isMapped});
        steps.run(plate);
        return waitingCellClasses;
    };
    assertEqual({
        mayNotFade: lightingOf({isMapped: true, run: plate => plate.setLights(TWO_WAITING, {mayFade: false})}),
        noMayFadeGiven: lightingOf({isMapped: true, run: plate => plate.setLights(TWO_WAITING)}),
        litFrozenThenRevealed: lightingOf({
            isMapped: true, run: plate => {
                plate.setFrozen(true);
                plate.setLights(TWO_WAITING, {mayFade: true});
                plate.setFrozen(false);
            },
        }),
        litFrozenThenRepainted: lightingOf({
            isMapped: true, run: plate => {
                plate.setFrozen(true);
                plate.setLights(TWO_WAITING, {mayFade: true});
                plate.repaintFrozen();
            },
        }),
        givenItsLightsBeforeItIsMapped: lightingOf({
            isMapped: false, run: plate => {
                plate.setLights(TWO_WAITING, {mayFade: true});
                mapPlate(plate);
            },
        }),
    }, {
        mayNotFade: [FILLED_CELL_STYLE_CLASS],
        noMayFadeGiven: [FILLED_CELL_STYLE_CLASS],
        litFrozenThenRevealed: [FILLED_CELL_STYLE_CLASS],
        litFrozenThenRepainted: [FILLED_CELL_STYLE_CLASS],
        givenItsLightsBeforeItIsMapped: [FILLED_CELL_STYLE_CLASS],
    });
});

test('cockpitCaptionPlate.js: in the short form, "Waiting on you" lit by a fade takes its room before its classes, ' +
    'so it moves the cells beside it at once, and going dark gives up its classes before its room, so its room ' +
    'never changes while the fading class is on (St would start a transition there)', () => {
    const {plate, waitingCellLog} = sessionsPlateStandIn({isMapped: true, layout: SHORT_FORM_LAYOUT});
    const logAfter = step => {
        const loggedBefore = waitingCellLog.length;
        step();
        return waitingCellLog.slice(loggedBefore);
    };
    assertEqual({
        lit: logAfter(() => plate.setLights(TWO_WAITING, {mayFade: true})),
        aNewCount: logAfter(() => plate.setLights(THREE_WAITING, {mayFade: true})),
        dark: logAfter(() => plate.setLights(NONE_WAITING, {mayFade: true})),
    }, {
        lit: [`${ROOM_CHANGED_UNDER} ${UNLIT_CELL_STYLE_CLASS}`, FADING_FILLED_CELL_STYLE_CLASS],
        aNewCount: [],
        dark: [UNLIT_CELL_STYLE_CLASS, `${ROOM_CHANGED_UNDER} ${UNLIT_CELL_STYLE_CLASS}`],
    });
});

test('stylesheet.css: the waiting fades\' block opens with its comment after every rule of the block before it, ' +
    'and its rules, up to the next block\'s comment, select only these fades\' own classes: a waiting row\'s amber ' +
    'edge and age cell paint nothing before their fade, nor the dropdown\'s "Waiting on you" cell its ground and ' +
    'border, and the fading class fades over lib/fadeIn.js FADE_IN_DURATION_MS', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const blockStart = stylesheet.lastIndexOf(COMMENT_OPENING, stylesheet.indexOf(WAITING_FADES_BLOCK_MARKER));
    const nextBlockStart = stylesheet.indexOf(BLOCK_OPENING, blockStart + BLOCK_OPENING.length);
    const blockEnd = nextBlockStart < 0 ? stylesheet.length : nextBlockStart;
    assertEqual({
        isAfterTheBlockBefore: blockStart > stylesheet.indexOf(MARK_FADE_BLOCK_MARKER),
        rules: stylesheetRulesOf(stylesheet.slice(blockStart, blockEnd)),
    }, {
        isAfterTheBlockBefore: true,
        rules: [
            {selectors: BEFORE_FADE_SELECTORS, declarations: ['background-color: transparent;']},
            {
                selectors: [CAPTION_CELL_BEFORE_FADE_SELECTOR],
                declarations: ['background-color: transparent;', 'border-color: transparent;'],
            },
            {selectors: [`.${WAITING_FADE_IN_STYLE_CLASS}`], declarations: [FADE_IN_DURATION_DECLARATION]},
        ],
    });
});

test('stylesheet.css: no hover rule names a widget that fades (a plate\'s cell, a waiting row\'s amber edge or its ' +
    'age cell, the dropdown\'s caption cell), so the pointer never changes what one paints mid-fade; and only the ' +
    'block\'s rules name the fades\' classes', () => {
    const rules = stylesheetRulesOf(readExtensionFile(STYLESHEET_FILE));
    const selectors = rules.flatMap(rule => rule.selectors);
    const namesClass = (selector, className) => new RegExp(`\\.${className}(?![\\w-])`).test(selector);
    const hoverSelectors = selectors.filter(selector => selector.includes(HOVER_PSEUDO_CLASS));
    assertEqual({
        hoverSelectorsNamingAFadingWidget: hoverSelectors.filter(selector =>
            FADING_WIDGET_STYLE_CLASSES.some(className => namesClass(selector, className))),
        selectorsNamingTheFades: selectors.filter(selector =>
            [WAITING_FADE_IN_STYLE_CLASS, WAITING_BEFORE_FADE_STYLE_CLASS].some(className =>
                namesClass(selector, className))),
        readerSeesAHoverRule: hoverSelectors.length > 0,
        readerTellsAClassFromALongerOne: [
            namesClass('.rp-plate-cell-filled', CELL_STYLE_CLASS),
            namesClass('.rp-plate-cell:hover', CELL_STYLE_CLASS),
        ],
    }, {
        hoverSelectorsNamingAFadingWidget: [],
        selectorsNamingTheFades: [
            ...BEFORE_FADE_SELECTORS, CAPTION_CELL_BEFORE_FADE_SELECTOR, `.${WAITING_FADE_IN_STYLE_CLASS}`,
        ],
        readerSeesAHoverRule: true,
        readerTellsAClassFromALongerOne: [false, true],
    });
});

test('lib/fadeIn.js names each of the waiting fades\' classes once, and no shell module that fades names one ' +
    'itself: the plate, the waiting row and the dropdown\'s caption line take them from there', () => {
    const codeOf = fileName => readExtensionFile(fileName).replace(JS_COMMENT_PATTERN, '');
    const fadeInCode = codeOf(FADE_IN_SOURCE_FILE);
    const fadeClassNames = [WAITING_FADE_IN_STYLE_CLASS, WAITING_BEFORE_FADE_STYLE_CLASS];
    const rowCode = codeOf('sessionsTileRow.js');
    const captionLineCode = codeOf('machineCaptionsRow.js');
    const fadeClassConstantNames = ['WAITING_BEFORE_FADE_STYLE_CLASS', 'WAITING_FADE_IN_STYLE_CLASS'];
    assertEqual({
        namedInFadeIn: fadeClassNames.map(className => fadeInCode.split(`'${className}'`).length - 1),
        namedInTheShell: FADING_SOURCE_FILES.map(fileName =>
            fadeClassNames.filter(className => codeOf(fileName).includes(className))),
        takenByThePlate: codeOf(PLATE_SOURCE_FILE).includes('WAITING_FADE_IN_STYLE_CLASS'),
        takenByTheRow: fadeClassConstantNames.map(name => rowCode.includes(name)),
        takenByTheCaptionLine: fadeClassConstantNames.map(name => captionLineCode.includes(name)),
    }, {
        namedInFadeIn: [1, 1], namedInTheShell: [[], [], [], []], takenByThePlate: true, takenByTheRow: [true, true],
        takenByTheCaptionLine: [true, true],
    });
});
