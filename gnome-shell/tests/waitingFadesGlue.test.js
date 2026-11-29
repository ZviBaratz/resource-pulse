// The waiting fades in the shell's modules: a caption plate's "Waiting on you" fades in as it lights where somebody
// starts waiting on you, in a live draw of a change that may fade, and shows at once otherwise; and the stylesheet
// block those fades add. The shell modules import St, which plain gjs cannot load, so their methods are read as text
// and compiled onto stand-ins, with the pure modules they call imported for real.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {
    FADE_IN_DURATION_MS, FadeLighting, WAITING_BEFORE_FADE_STYLE_CLASS, WAITING_FADE_IN_STYLE_CLASS, waitingLightingOf,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/fadeIn.js';
import {PlateCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/plateCaptions.js';
import {CellShape, plateCellsOf} from '../extensions/resource-pulse@zvibaratz.github.io/lib/plateCells.js';
import {TileRenderGate} from '../extensions/resource-pulse@zvibaratz.github.io/lib/tileRenderGate.js';

const EXTENSION_DIRECTORY_URI =
    GLib.uri_resolve_relative(import.meta.url, '../extensions/resource-pulse@zvibaratz.github.io/', GLib.UriFlags.NONE);
const [EXTENSION_DIRECTORY_PATH] = GLib.filename_from_uri(EXTENSION_DIRECTORY_URI);
const STYLESHEET_FILE = 'stylesheet.css';
const PLATE_SOURCE_FILE = 'cockpitCaptionPlate.js';
const FADE_IN_SOURCE_FILE = 'lib/fadeIn.js';
const JS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const CSS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\//g;
/** One CSS rule, comments removed: its selector, then its declarations. */
const CSS_RULE_PATTERN = /([^{}]+)\{([^{}]*)\}/g;
/** The waiting fades' block opens with these words, and the block before it with the others. */
const WAITING_FADES_BLOCK_MARKER = 'Added with the waiting fades.';
const KEPT_RULES_BLOCK_MARKER = 'Added with the removal of the grid\'s cards.';
const COMMENT_OPENING = '/*';
/** The plate's cell classes as the plate gives them: its own, and each shape's. */
const CELL_STYLE_CLASS = 'rp-plate-cell';
const UNLIT_CELL_STYLE_CLASS = `${CELL_STYLE_CLASS} rp-plate-cell-unlit`;
const FILLED_CELL_STYLE_CLASS = `${CELL_STYLE_CLASS} rp-plate-cell-filled`;
const FADING_FILLED_CELL_STYLE_CLASS = `${FILLED_CELL_STYLE_CLASS} ${WAITING_FADE_IN_STYLE_CLASS}`;
/** The fading class's one declaration. */
const FADE_IN_DURATION_DECLARATION = `transition-duration: ${FADE_IN_DURATION_MS}ms;`;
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

/**
 * Reads a file of the extension as text.
 *
 * @param {string} fileName - Path relative to the extension directory.
 * @returns {string} Its contents.
 */
function readExtensionFile(fileName) {
    const path = GLib.build_filenamev([EXTENSION_DIRECTORY_PATH, fileName]);
    const [, contentBytes] = Gio.File.new_for_path(path).load_contents(null);
    return new TextDecoder().decode(contentBytes);
}

/**
 * A function's or a method's text: from its declaration line to the first line that closes it at the declaration's
 * own indent, comments removed.
 *
 * @param {string} sourceText - The file's text.
 * @param {string} declarationLine - The declaration as it starts its line.
 * @returns {string} Its text; '' when there is no such declaration.
 */
function methodBody(sourceText, declarationLine) {
    const lines = sourceText.split('\n');
    const startIndex = lines.findIndex(line => line.trimStart().startsWith(declarationLine));
    if (startIndex < 0)
        return '';
    const indent = lines[startIndex].length - lines[startIndex].trimStart().length;
    const closingLine = `${' '.repeat(indent)}}`;
    const endIndex = lines.findIndex((line, lineIndex) => lineIndex > startIndex && line === closingLine);
    return lines.slice(startIndex, endIndex < 0 ? undefined : endIndex + 1).join('\n')
        .replace(JS_COMMENT_PATTERN, '');
}

/**
 * One function or method of a shell module, compiled from its own text with the names its body reads, to run on a
 * stand-in. A declaration the file does not have is refused by name.
 *
 * @param {string} sourceFile - Path relative to the extension directory.
 * @param {string} declarationLine - The declaration as it starts its line.
 * @param {string[]} parameterNames - Its parameters, as declared.
 * @param {Object<string, *>} scope - The names its body reads from the module, by name.
 * @returns {Function} The function, to be called with the stand-in as this.
 */
function compiledMethodOf(sourceFile, declarationLine, parameterNames, scope) {
    const methodText = methodBody(readExtensionFile(sourceFile), declarationLine);
    if (methodText === '')
        throw new Error(`${sourceFile} declares nothing that starts with: ${declarationLine}`);
    const bodyText = methodText.split('\n').slice(1, -1).join('\n');
    const scopeNames = Object.keys(scope);
    const methodSource = `return function (${parameterNames.join(', ')}) {\n${bodyText}\n};`;
    // The extension's own method, read from this repository's file and bound to the stand-in's names.
    // eslint-disable-next-line no-new-func
    const makeMethod = new Function(...scopeNames, methodSource);
    return makeMethod(...scopeNames.map(name => scope[name]));
}

/**
 * Each rule of a stylesheet's text, comments removed: its selector, and its declarations one per line.
 *
 * @param {string} stylesheetText - The text.
 * @returns {Array<{selector: string, declarations: string[]}>} The rules, in order.
 */
function stylesheetRulesOf(stylesheetText) {
    const uncommentedText = stylesheetText.replace(CSS_COMMENT_PATTERN, '');
    return [...uncommentedText.matchAll(CSS_RULE_PATTERN)].map(([, selectorText, declarationText]) => ({
        selector: selectorText.trim(),
        declarations: declarationText.split('\n').map(line => line.trim()).filter(line => line !== ''),
    }));
}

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
        cellLengthsStyle: () => '',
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
        _shapeCell: compiledMethodOf(PLATE_SOURCE_FILE,
            '_shapeCell(cellActors, {shape, shapeStyleClass}, {mayFade, isLiveDraw}) {',
            ['cellActors', '{shape, shapeStyleClass}', '{mayFade, isLiveDraw}'], scope),
    };
}

/**
 * A stand-in for the Sessions card's plate, built unlit as the plate builds itself, its methods the plate's own. Each
 * assignment of its "Waiting on you" cell's classes is recorded.
 *
 * @param {object} state - The plate's state.
 * @param {boolean} state.isMapped - It is mapped; a mapped plate has drawn its first state as it was mapped.
 * @returns {{plate: object, waitingCellClasses: string[]}} The stand-in, and its waiting cell's class assignments.
 */
function sessionsPlateStandIn({isMapped}) {
    const waitingCellClasses = [];
    const newCell = isWaitingCell => {
        let styleClass = UNLIT_CELL_STYLE_CLASS;
        const cell = {
            style: '',
            get style_class() {
                return styleClass;
            },
            set style_class(nextStyleClass) {
                styleClass = nextStyleClass;
                if (isWaitingCell)
                    waitingCellClasses.push(nextStyleClass);
            },
        };
        return {cell, label: {text: '', opacity: 255}, shape: CellShape.UNLIT};
    };
    const plate = {
        _isDestroyed: false, mapped: false, _plateCaptions: SESSIONS_PLATE_CAPTIONS, _lights: null, _layout: null,
        _isInteractive: true, _captionHover: NO_CELL_HOVERED,
        _renderGate: new TileRenderGate(), _contentBox: {opacity: 255}, _groupCaptionLabel: {text: ''},
        _cells: SESSIONS_PLATE_CAPTIONS.captions.map(caption => newCell(caption === PlateCaption.WAITING_ON_YOU)),
        ...plateDrawingMethods(),
    };
    plate._recordRender({mayFade: false});
    if (isMapped)
        mapPlate(plate);
    return {plate, waitingCellClasses};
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
    'dark assigns the unlit shape alone, which ends any fade', () => {
    const {plate, waitingCellClasses} = sessionsPlateStandIn({isMapped: true});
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
    }, {
        lit: [FADING_FILLED_CELL_STYLE_CLASS],
        litWords: '2 WAITING ON YOU',
        aNewCount: [],
        newCountWords: '3 WAITING ON YOU',
        dark: [UNLIT_CELL_STYLE_CLASS],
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

test('stylesheet.css: the waiting fades\' block opens with its comment after every rule of the block before it, ' +
    'and its rules select only these fades\' own classes: the fading class fades over lib/fadeIn.js ' +
    'FADE_IN_DURATION_MS', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const blockStart = stylesheet.lastIndexOf(COMMENT_OPENING, stylesheet.indexOf(WAITING_FADES_BLOCK_MARKER));
    assertEqual({
        isAfterTheBlockBefore: blockStart > stylesheet.indexOf(KEPT_RULES_BLOCK_MARKER),
        rules: stylesheetRulesOf(stylesheet.slice(blockStart)),
    }, {
        isAfterTheBlockBefore: true,
        rules: [
            {selector: `.${WAITING_FADE_IN_STYLE_CLASS}`, declarations: [FADE_IN_DURATION_DECLARATION]},
        ],
    });
});

test('lib/fadeIn.js names each of the waiting fades\' classes once, and the plate names none of them itself: it ' +
    'takes the fading class from there', () => {
    const fadeInCode = readExtensionFile(FADE_IN_SOURCE_FILE).replace(JS_COMMENT_PATTERN, '');
    const plateCode = readExtensionFile(PLATE_SOURCE_FILE).replace(JS_COMMENT_PATTERN, '');
    const fadeClassNames = [WAITING_FADE_IN_STYLE_CLASS, WAITING_BEFORE_FADE_STYLE_CLASS];
    assertEqual({
        namedInFadeIn: fadeClassNames.map(className => fadeInCode.split(`'${className}'`).length - 1),
        namedInThePlate: fadeClassNames.filter(className => plateCode.includes(className)),
        takenByThePlate: plateCode.includes('WAITING_FADE_IN_STYLE_CLASS'),
    }, {namedInFadeIn: [1, 1], namedInThePlate: [], takenByThePlate: true});
});
