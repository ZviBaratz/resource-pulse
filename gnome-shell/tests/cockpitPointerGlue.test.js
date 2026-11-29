// What takes the pointer in the cockpit, and what a hover builds: the Shell glue's own methods (the tile base's, the
// tiles', the plates' and the extension's), compiled from their files' text and run on stand-ins, since plain gjs
// cannot import St. A row counts the calls a method makes, so a tooltip's lines built for a part nobody hovers fail it.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';

const EXTENSION_DIRECTORY_URI =
    GLib.uri_resolve_relative(import.meta.url, '../extensions/resource-pulse@zvibaratz.github.io/', GLib.UriFlags.NONE);
const [EXTENSION_DIRECTORY_PATH] = GLib.filename_from_uri(EXTENSION_DIRECTORY_URI);
const JS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const TILE_BASE_SOURCE_FILE = 'cockpitTileBase.js';
/** What the stand-in Clutter answers for the two event results, so a row reads which one a handler gave. */
const CLUTTER_STAND_IN = Object.freeze({EVENT_PROPAGATE: 'propagate', EVENT_STOP: 'stop', BUTTON_PRIMARY: 1});
/** The frozen tile's content opacity and the unfrozen one, as stand-ins for the base's own. */
const FROZEN_OPACITY_STAND_IN = 107;
const OPAQUE_OPACITY_STAND_IN = 255;
/** How many renders a row draws with nothing hovered, to count the builder's calls over. */
const RENDERS_WITH_NOTHING_HOVERED = 10;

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
 * The body of a method or a function: from its declaration line to the first line that closes it at the
 * declaration's own indent, comments removed.
 *
 * @param {string} sourceText - The file's text.
 * @param {string} declarationLine - The declaration as it starts its line, for example 'setFrozen(isFrozen) {'.
 * @returns {string} The body without comments, or '' when there is no such declaration.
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
 * One method of one of the extension's files compiled from its own text, to run on a stand-in for its object.
 *
 * @param {string} sourceFile - The file, under the extension's directory.
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @param {string[]} parameterNames - Its parameters, in order.
 * @param {Object<string, *>} [scope] - The names its body reads from the module (its imports), by name.
 * @returns {Function} The method, to be called with the stand-in as this.
 * @throws {Error} Where the file has no such declaration, so a method renamed fails its rows by name.
 */
function compiledMethodOf(sourceFile, declarationLine, parameterNames, scope = {}) {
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
 * The tile base's hover methods, compiled from cockpitTileBase.js, on a stand-in tile: its tooltip, its rows, its
 * frozen and interactive states.
 *
 * @param {object} [state] - The stand-in tile's state.
 * @param {boolean} [state.isFrozen] - Whether the tile is frozen.
 * @param {boolean} [state.isInteractive] - Whether it takes the pointer.
 * @returns {object} The stand-in tile, its methods the base's own.
 */
function tileBaseStandIn({isFrozen = false, isInteractive = true} = {}) {
    const areSameLines = compiledMethodOf(TILE_BASE_SOURCE_FILE, 'function areSameLines(lines, otherLines) {',
        ['lines', 'otherLines']);
    const setActorVisible = (actor, isVisible) => {
        actor.visible = isVisible;
    };
    const scope = {
        Clutter: CLUTTER_STAND_IN, areSameLines, setActorVisible, FROZEN_CONTENT_OPACITY: FROZEN_OPACITY_STAND_IN,
        OPAQUE_OPACITY: OPAQUE_OPACITY_STAND_IN,
    };
    const tile = {
        _tooltip: new RecordingTooltip(),
        _hoverRows: [],
        _isDestroyed: false,
        _isInteractive: isInteractive,
        _contentBox: {opacity: OPAQUE_OPACITY_STAND_IN},
        mapped: true,
        _renderGate: {
            isFrozen,
            frozenChanged(nextIsFrozen) {
                this.isFrozen = nextIsFrozen;
                return false;
            },
        },
        _latestRender: () => {},
    };
    for (const [declarationLine, parameterNames] of [
        ['_onHoverRowEntered(hoverRow) {', ['hoverRow']],
        ['_showHoverRow(hoverRow, tooltipLines, rowId = null) {', ['hoverRow', 'tooltipLines', 'rowId = null']],
        ['_setTooltipLinesWhenHovered(hoverRow, tooltipLinesWhenHovered) {', ['hoverRow', 'tooltipLinesWhenHovered']],
        ['_refreshHoveredRow(hoverRow) {', ['hoverRow']],
        ['_hideTooltipIfAnyRowHovered() {', []],
        ['setFrozen(isFrozen) {', ['isFrozen']],
    ]) {
        const methodName = declarationLine.slice(0, declarationLine.indexOf('('));
        tile[methodName] = compiledMethodOf(TILE_BASE_SOURCE_FILE, declarationLine, parameterNames, scope);
    }
    return tile;
}

/**
 * @param {string} name - The row's name, as the tooltip's record shows it.
 * @param {object} [state] - The row's state.
 * @param {boolean} [state.isHovered] - Whether the pointer is over it.
 * @param {boolean} [state.isVisible] - Whether it is shown.
 * @param {string[]} [state.tooltipLines] - Its fixed lines.
 * @returns {object} A hover row as _addHoverRow makes one, its actor a stand-in.
 */
function hoverRowStandIn(name, {isHovered = false, isVisible = true, tooltipLines = []} = {}) {
    return {
        actor: {name, hover: isHovered, visible: isVisible}, tooltipLines, rowId: null,
        tooltipLinesWhenHovered: null,
    };
}

/**
 * @param {string[][]} linesByCall - The lines each call gives, the last repeated.
 * @returns {{builder: function(): string[], callCount: function(): number}} A recording builder.
 */
function recordingLinesBuilder(linesByCall) {
    let callCount = 0;
    return {
        builder: () => {
            const lines = linesByCall[Math.min(callCount, linesByCall.length - 1)];
            callCount += 1;
            return lines;
        },
        callCount: () => callCount,
    };
}

test('cockpitTileBase.js: an enter while the tile is frozen shows no tooltip, since a recorded render is not drawn ' +
    'and its lines could be old; unfrozen, an enter shows the row\'s lines', () => {
    const frozenTile = tileBaseStandIn({isFrozen: true});
    const liveTile = tileBaseStandIn();
    const rowOf = () => hoverRowStandIn('row', {isHovered: true, tooltipLines: ['a line']});
    assertEqual({
        frozenResult: frozenTile._onHoverRowEntered(rowOf()), frozenCalls: frozenTile._tooltip.calls,
        liveResult: liveTile._onHoverRowEntered(rowOf()), liveCalls: liveTile._tooltip.calls,
    }, {
        frozenResult: 'propagate', frozenCalls: [], liveResult: 'propagate', liveCalls: ['show row: a line'],
    });
});

test('cockpitTileBase.js: a row given a builder asks it for its lines at the enter, once, and shows them; a row ' +
    'with none shows its fixed lines', () => {
    const tile = tileBaseStandIn();
    const builtRow = hoverRowStandIn('built', {isHovered: true});
    const {builder, callCount} = recordingLinesBuilder([['peak 43%']]);
    tile._setTooltipLinesWhenHovered(builtRow, builder);
    const fixedRow = hoverRowStandIn('fixed', {isHovered: true, tooltipLines: ['fixed line']});
    tile._onHoverRowEntered(builtRow);
    tile._onHoverRowEntered(fixedRow);
    assertEqual({callCount: callCount(), calls: tile._tooltip.calls},
        {callCount: 1, calls: ['show built: peak 43%', 'show fixed: fixed line']});
});

test('cockpitTileBase.js: a render refreshes a row\'s lines only while it is hovered, shown, interactive and ' +
    'unfrozen: ten renders with nothing hovered build nothing, and a hovered row builds once a render, showing ' +
    'lines that changed and leaving the same lines alone', () => {
    const builderCallCountOf = ({isFrozen = false, isInteractive = true, isHovered = false, isVisible = true}) => {
        const tile = tileBaseStandIn({isFrozen, isInteractive});
        const row = hoverRowStandIn('lane', {isHovered, isVisible});
        const {builder, callCount} = recordingLinesBuilder([['line']]);
        tile._setTooltipLinesWhenHovered(row, builder);
        for (let renderIndex = 0; renderIndex < RENDERS_WITH_NOTHING_HOVERED; renderIndex++)
            tile._refreshHoveredRow(row);
        return callCount();
    };
    const hoveredTile = tileBaseStandIn();
    const hoveredRow = hoverRowStandIn('lane', {isHovered: true});
    const {builder, callCount} = recordingLinesBuilder([['peak 40%'], ['peak 40%'], ['peak 55%']]);
    hoveredTile._setTooltipLinesWhenHovered(hoveredRow, builder);
    hoveredTile._onHoverRowEntered(hoveredRow);
    hoveredTile._refreshHoveredRow(hoveredRow);
    hoveredTile._refreshHoveredRow(hoveredRow);
    assertEqual({
        notHovered: builderCallCountOf({}),
        hidden: builderCallCountOf({isHovered: true, isVisible: false}),
        frozen: builderCallCountOf({isHovered: true, isFrozen: true}),
        notInteractive: builderCallCountOf({isHovered: true, isInteractive: false}),
        hoveredCalls: callCount(),
        hoveredTooltip: hoveredTile._tooltip.calls,
    }, {
        notHovered: 0, hidden: 0, frozen: 0, notInteractive: 0, hoveredCalls: 3,
        hoveredTooltip: ['show lane: peak 40%', 'show lane: peak 55%'],
    });
});

test('cockpitTileBase.js: a tile that freezes while one of its shown rows is hovered hides the tooltip; one with ' +
    'none hovered, a hidden row\'s stale hover, and the reveal hide nothing', () => {
    const tooltipCallsAfter = (rows, steps) => {
        const tile = tileBaseStandIn({isFrozen: steps[0] === false});
        tile._hoverRows = rows;
        steps.forEach(isFrozen => tile.setFrozen(isFrozen));
        return tile._tooltip.calls;
    };
    assertEqual({
        hovered: tooltipCallsAfter([hoverRowStandIn('a'), hoverRowStandIn('b', {isHovered: true})], [true]),
        noneHovered: tooltipCallsAfter([hoverRowStandIn('a')], [true]),
        hiddenRowHovered: tooltipCallsAfter([hoverRowStandIn('a', {isHovered: true, isVisible: false})], [true]),
        reveal: tooltipCallsAfter([hoverRowStandIn('a', {isHovered: true})], [false]),
    }, {hovered: ['hide'], noneHovered: [], hiddenRowHovered: [], reveal: []});
});
