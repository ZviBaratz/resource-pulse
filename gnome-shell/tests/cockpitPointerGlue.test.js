// What takes the pointer in the cockpit, and what a hover builds: the Shell glue's own methods (the tile base's, the
// tiles', the plates' and the extension's), compiled from their files' text and run on stand-ins, since plain gjs
// cannot import St. A row counts the calls a method makes, so a tooltip's lines built for a part nobody hovers fail it.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {
    laneTooltipLines, moreLineTooltipLines,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitTooltipLines.js';
import {MachineCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/machineCaptions.js';
import {MonitorLane} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorLanes.js';
import {LineSlotKind, lineSlotOf} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsTileSlots.js';
import {moreLineText} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsTileContent.js';
import {
    MORE_LINE_DESTINATION_LINE, hiddenItems,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/moreMenuEntries.js';
import {CellShape} from '../extensions/resource-pulse@zvibaratz.github.io/lib/plateCells.js';
import {
    isLitCaptionClickable, isResourcesOpenable, litCaptionDestination, reachableDestinationOf, resourcesDestination,
    resourcesPageOfLane,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/clickDestinations.js';
import {PlateCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/plateCaptions.js';
import {longestWaitingSessionOf} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionOrder.js';
import {
    captionTooltipReadingsOf,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/captionTooltipReadings.js';
import {plateCaptionTooltipLines} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitTooltipLines.js';
import {CockpitClientState} from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import {FadeLighting, waitingLightingOf} from '../extensions/resource-pulse@zvibaratz.github.io/lib/fadeIn.js';
import * as hoveredCaptionTooltip from '../extensions/resource-pulse@zvibaratz.github.io/lib/hoveredCaptionTooltip.js';
// Read through the namespace, so a missing export fails its rows rather than the whole run.
import * as tooltipLinesModule from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitTooltipLines.js';
import * as cockpitCaptionsModule from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCaptions.js';
import * as sessionOrderModule from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionOrder.js';
import * as plotMomentModule from '../extensions/resource-pulse@zvibaratz.github.io/lib/plotMoment.js';

const EXTENSION_DIRECTORY_URI =
    GLib.uri_resolve_relative(import.meta.url, '../extensions/resource-pulse@zvibaratz.github.io/', GLib.UriFlags.NONE);
const [EXTENSION_DIRECTORY_PATH] = GLib.filename_from_uri(EXTENSION_DIRECTORY_URI);
const JS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const TILE_BASE_SOURCE_FILE = 'cockpitTileBase.js';
/** The tile base's DRAWN_AT_ONCE, a draw not live; cockpitGlue.test.js pins its value. */
const TILE_DRAWN_AT_ONCE = Object.freeze({isLiveDraw: false});
const MONITOR_TILE_SOURCE_FILE = 'monitorTile.js';
const MONITOR_LAYOUT_SOURCE_FILE = 'monitorLayout.js';
/** The moment under the pointer on the monitor's plots, over the tile. */
const MONITOR_PLOT_MOMENT_SOURCE_FILE = 'monitorPlotMoment.js';
const SESSIONS_COLUMNS_SOURCE_FILE = 'sessionsTileColumns.js';
const SESSIONS_TILE_SOURCE_FILE = 'sessionsTile.js';
const PLATE_SOURCE_FILE = 'cockpitCaptionPlate.js';
/** The plate's DRAWN_AT_ONCE, a draw not live that may not fade; cockpitGlue.test.js pins its value. */
const PLATE_DRAWN_AT_ONCE = Object.freeze({mayFade: false, isLiveDraw: false});
const LAYER_SOURCE_FILE = 'cockpitLayer.js';
const EXTENSION_SOURCE_FILE = 'extension.js';
const PULSE_CLIENT_SOURCE_FILE = 'pulseClient.js';
const TOOLTIP_LINES_SOURCE_FILE = 'lib/cockpitTooltipLines.js';
/** The sources the template's machine plate stands for: the sampler, the network source, the mounts source. */
const MACHINE_PLATE_SOURCE_IDS = Object.freeze(['sampler', 'network', 'mounts']);
/** A button other than the primary one, for a release that takes no click. */
const SECONDARY_BUTTON = 3;
/** The monitor's lanes in the order its parts stand: the two traces, the three strips, the agents strip. */
const LANES_IN_PART_ORDER = ['cpu', 'memory', 'cpu-wait', 'mem-wait', 'io-wait', 'agents'];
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

/**
 * A method's parameters as its file declares them, so a row can call it by the names it takes.
 *
 * @param {string} sourceFile - The file, under the extension's directory.
 * @param {string} methodName - The method's name.
 * @returns {string[]} Its parameters, in order.
 * @throws {Error} Where the file declares no such method.
 */
function declaredParameterNames(sourceFile, methodName) {
    const declarationPattern = new RegExp(`^\\s*${methodName}\\(([^)]*)\\) \\{$`, 'm');
    const declaration = readExtensionFile(sourceFile).match(declarationPattern);
    if (declaration === null)
        throw new Error(`${sourceFile} declares no method ${methodName}`);
    return declaration[1].split(',').map(parameterName => parameterName.trim()).filter(Boolean);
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
    const setActorVisible = (actor, isVisible) => {
        actor.visible = isVisible;
    };
    const scope = {
        Clutter: CLUTTER_STAND_IN, areSameLines: tooltipLinesModule.areSameLines, setActorVisible,
        FROZEN_CONTENT_OPACITY: FROZEN_OPACITY_STAND_IN, OPAQUE_OPACITY: OPAQUE_OPACITY_STAND_IN,
        DRAWN_AT_ONCE: TILE_DRAWN_AT_ONCE,
        setHandCursor: (actor, isClickable) => {
            actor.hasHand = isClickable;
        },
    };
    const tile = {
        _tooltip: new RecordingTooltip(),
        _hoverRows: [],
        _isDestroyed: false,
        _onRowActivated: null,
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
        ['_showRowTooltip(hoverRow) {', ['hoverRow']],
        ['_showHoveredRowTooltip() {', []],
        ['_showHoverRow(hoverRow, tooltipLines, rowId = null) {', ['hoverRow', 'tooltipLines', 'rowId = null']],
        ['_followRowClickable(hoverRow) {', ['hoverRow']],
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
 * Enters a stand-in actor as the shell does: Clutter runs the enter-event's connected handlers while St still holds
 * the actor unhovered, and St's hover sync marks it hovered after them. So a handler that read the actor's hover would
 * fail these rows, as it would show nothing in the shell.
 *
 * @param {{hover: boolean}} actor - The stand-in actor the pointer enters.
 * @param {function(): *} enterHandler - The part's enter-event handler.
 * @returns {*} What the handler returned.
 */
function enteredAsInTheShell(actor, enterHandler) {
    actor.hover = false;
    const handlerResult = enterHandler();
    actor.hover = true;
    return handlerResult;
}

/**
 * Enters a stand-in caption cell as the shell does: Clutter makes the cell the pointer's actor (its has-pointer
 * property) and then runs the enter-event's connected handlers. The cell tracks no hover of St's, so a read of its
 * hover finds nothing, and like the shell's cell under GJS it has no has_pointer() method to call.
 *
 * @param {object} cell - The stand-in cell the pointer enters (plateCellStandIn, captionLineCellStandIn), whose
 *     'has-pointer' says whether the pointer is over it.
 * @param {function(): *} enterHandler - The surface's enter-event handler.
 * @returns {*} What the handler returned.
 */
function enteredCellAsInTheShell(cell, enterHandler) {
    cell['has-pointer'] = true;
    return enterHandler();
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
        actor: {name, hover: isHovered, visible: isVisible}, tooltipLines, rowId: null, rowAction: null,
        isClickable: false, tooltipLinesWhenHovered: null,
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

test('cockpitTileBase.js: a tile revealed under a still pointer shows the hovered row\'s tooltip again, as an enter ' +
    'would, since no enter-event comes for a pointer that rested there while it was covered: a builder row\'s lines ' +
    'built anew, another row\'s as last drawn; revealed with no row hovered, or while it takes no pointer, it shows ' +
    'nothing', () => {
    const revealedCalls = (hoverRow, state = {}) => {
        const tile = tileBaseStandIn(state);
        tile._hoverRows.push(hoverRow);
        tile.setFrozen(true);
        tile.setFrozen(false);
        return tile._tooltip.calls;
    };
    const lane = hoverRowStandIn('lane', {isHovered: true});
    const {builder, callCount} = recordingLinesBuilder([['CPU: peak 43%, now']]);
    lane.tooltipLinesWhenHovered = builder;
    const sessionRowLines = ['resource-pulse · pane p2'];
    assertEqual({
        builderRow: revealedCalls(lane), builds: callCount(),
        drawnRow: revealedCalls(hoverRowStandIn('row', {isHovered: true, tooltipLines: sessionRowLines})),
        noneHovered: revealedCalls(hoverRowStandIn('row', {tooltipLines: sessionRowLines})),
        notInteractive: revealedCalls(hoverRowStandIn('row', {isHovered: true, tooltipLines: sessionRowLines}),
            {isInteractive: false}),
    }, {
        builderRow: ['hide', 'show lane: CPU: peak 43%, now'], builds: 1,
        drawnRow: ['hide', 'show row: resource-pulse · pane p2'], noneHovered: [], notInteractive: ['hide'],
    });
});

test('cockpitTileBase.js: a tile unmapped with a shown row under the pointer (the overview opening over the ' +
    'cockpit) hides the tooltip, since no leave-event is promised there; unmapped with none hovered, or mapped, it ' +
    'hides nothing, and the gate still decides the draw', () => {
    const unmappedCalls = (hoverRow, isMapped) => {
        const tile = tileBaseStandIn();
        const draws = [];
        tile._renderGate.mapped = ({isMapped: isNowMapped}) => isNowMapped;
        tile._latestRender = () => draws.push('draw');
        tile._onMappedChanged = compiledMethodOf(TILE_BASE_SOURCE_FILE, '_onMappedChanged() {', [],
            {DRAWN_AT_ONCE: TILE_DRAWN_AT_ONCE});
        tile._hoverRows.push(hoverRow);
        tile.mapped = isMapped;
        tile._onMappedChanged();
        return [...tile._tooltip.calls, ...draws];
    };
    assertEqual({
        unmappedHovered: unmappedCalls(hoverRowStandIn('row', {isHovered: true}), false),
        unmappedNoneHovered: unmappedCalls(hoverRowStandIn('row'), false),
        mappedHovered: unmappedCalls(hoverRowStandIn('row', {isHovered: true}), true),
    }, {unmappedHovered: ['hide'], unmappedNoneHovered: [], mappedHovered: ['draw']});
});

test('cockpitTileBase.js: an enter while the tile is frozen shows no tooltip, since a recorded render is not drawn ' +
    'and its lines could be old; unfrozen, an enter shows the row\'s lines', () => {
    const frozenTile = tileBaseStandIn({isFrozen: true});
    const liveTile = tileBaseStandIn();
    const enteredResultOn = tile => {
        const row = hoverRowStandIn('row', {tooltipLines: ['a line']});
        return enteredAsInTheShell(row.actor, () => tile._onHoverRowEntered(row));
    };
    assertEqual({
        frozenResult: enteredResultOn(frozenTile), frozenCalls: frozenTile._tooltip.calls,
        liveResult: enteredResultOn(liveTile), liveCalls: liveTile._tooltip.calls,
    }, {
        frozenResult: 'propagate', frozenCalls: [], liveResult: 'propagate', liveCalls: ['show row: a line'],
    });
});

test('cockpitTileBase.js: a row given a builder asks it for its lines at the enter, once, and shows them; a row ' +
    'with none shows its fixed lines', () => {
    const tile = tileBaseStandIn();
    const builtRow = hoverRowStandIn('built');
    const {builder, callCount} = recordingLinesBuilder([['peak 43%']]);
    tile._setTooltipLinesWhenHovered(builtRow, builder);
    const fixedRow = hoverRowStandIn('fixed', {tooltipLines: ['fixed line']});
    enteredAsInTheShell(builtRow.actor, () => tile._onHoverRowEntered(builtRow));
    enteredAsInTheShell(fixedRow.actor, () => tile._onHoverRowEntered(fixedRow));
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
    const hoveredRow = hoverRowStandIn('lane');
    const {builder, callCount} = recordingLinesBuilder([['peak 40%'], ['peak 40%'], ['peak 55%']]);
    hoveredTile._setTooltipLinesWhenHovered(hoveredRow, builder);
    enteredAsInTheShell(hoveredRow.actor, () => hoveredTile._onHoverRowEntered(hoveredRow));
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

/**
 * The statements of a method of one of the extension's files, one per line, trimmed.
 *
 * @param {string} sourceFile - The file, under the extension's directory.
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @returns {string[]} Its statements; none when there is no such method.
 */
function methodStatements(sourceFile, declarationLine) {
    return methodBody(readExtensionFile(sourceFile), declarationLine).split('\n').map(line => line.trim())
        .filter(line => line !== '');
}

/**
 * @param {Array<number|null>} values - A history's samples, oldest first.
 * @returns {{values: function(): Array<number|null>}} A stand-in for a RingBuffer.
 */
function historyStandIn(values) {
    return {values: () => [...values]};
}

test('monitorTile.js: each lane\'s tooltip reads what that lane draws: its part\'s short forms in full from the ' +
    'latest snapshot, then the CPU and memory histories, memory\'s installed size, each pressure history, and the ' +
    'agents strip\'s cells as last drawn; with the client not live, since when it has had no data, the tile\'s own ' +
    'clock and no short forms; on a tile that takes a click, then where it goes, and with no system monitor ' +
    'installed nothing of it', () => {
    const scope = {MonitorLane, laneTooltipLines};
    const monitorStandIn = {
        _onActivated: null, _openerNameOf: () => 'Resources',
        _client: {
            isLive: true, lastGoodClockLabel: '14:02',
            cpuHistory: historyStandIn([0.2, 0.61]),
            memoryHistory: historyStandIn([0.25, 0.5]),
            latestSnapshot: {
                cpuBusyPercent: 37, cpuClusters: {performancePercent: 58, efficiencyPercent: 12},
                memory: {usedBytes: 2 * 1024 ** 3, totalBytes: 8 * 1024 ** 3},
                swap: {zramUsedBytes: 1.6 * 1024 ** 3, zramRamBytes: 0.4 * 1024 ** 3, diskBytes: 0},
                pressureAvg10: {cpu: 12, memory: 0, io: 3},
            },
            pressureHistories: {
                cpu: historyStandIn([30, 0]), memory: historyStandIn([0, 12]), io: historyStandIn([0, 0]),
            },
        },
        _agentsCells: [{workingCount: 3, capState: 'none'}, {workingCount: 1, capState: 'none'}],
    };
    monitorStandIn._laneHistory = compiledMethodOf(MONITOR_TILE_SOURCE_FILE, '_laneHistory(lane) {', ['lane'],
        scope);
    monitorStandIn._isActivatableNow = compiledMethodOf(MONITOR_TILE_SOURCE_FILE, '_isActivatableNow() {', [],
        {isResourcesOpenable});
    const laneTooltipLinesNow = compiledMethodOf(MONITOR_TILE_SOURCE_FILE, '_laneTooltipLinesNow(lane) {', ['lane'],
        scope);
    const linesOfEveryLane = () =>
        [...Object.values(MonitorLane), 'swap'].map(lane => laneTooltipLinesNow.call(monitorStandIn, lane));
    const live = linesOfEveryLane();
    monitorStandIn._client.isLive = false;
    const silent = linesOfEveryLane();
    monitorStandIn._onActivated = () => {};
    const clickable = linesOfEveryLane().map(lines => lines.slice(-1));
    monitorStandIn._openerNameOf = () => null;
    const noMonitorInstalled = linesOfEveryLane().map(lines => lines.slice(-1));
    assertEqual({live, silent, clickable, noMonitorInstalled}, {
        live: [
            ['37% busy', 'performance cores 58%, efficiency cores 12%', 'CPU: peak 61%, now'],
            ['2.0 GiB used of 8.0', '1.6 GiB swapped, held in 0.4 GiB of memory', 'Memory: peak 4.0 GiB, now'],
            ['stalled 12% of the last 10 s waiting for the CPU', 'CPU wait: peak 30%, 2s ago'],
            ['stalled 0% of the last 10 s waiting for memory', 'Mem wait: peak 12%, now'],
            ['stalled 3% of the last 10 s waiting for I/O, such as the disk', 'IO wait: no stall in the last 5 min'],
            ['Agents: most working 3, 10s ago'],
            [],
        ],
        silent: [
            ['CPU: no data since 14:02'], ['Memory: no data since 14:02'], ['CPU wait: no data since 14:02'],
            ['Mem wait: no data since 14:02'], ['IO wait: no data since 14:02'], ['Agents: no data since 14:02'], [],
        ],
        clickable: [...Array.from({length: 6}, () => ['↗ Resources']), []],
        noMonitorInstalled: [
            ['CPU: no data since 14:02'], ['Memory: no data since 14:02'], ['CPU wait: no data since 14:02'],
            ['Mem wait: no data since 14:02'], ['IO wait: no data since 14:02'], ['Agents: no data since 14:02'], [],
        ],
    });
});

test('monitorTile.js: a render refreshes each lane\'s tooltip, which builds lines only for a lane hovered (the ' +
    'base\'s _refreshHoveredRow), and then the moment under the pointer, drawn again only where it is shown; a ' +
    'render whose layout moved the lanes hides both instead', () => {
    const refreshCallsAfter = isLayoutChanged => {
        const calls = [];
        const monitorStandIn = {
            _laneHoverRows: LANES_IN_PART_ORDER.map(lane => ({lane})),
            _refreshHoveredRow: hoverRow => calls.push(`refresh ${hoverRow.lane}`),
            _hideTooltipIfAnyRowHovered: () => calls.push('hide if hovered'),
            _plotMoment: {
                refresh: () => calls.push('refresh the moment'), dismiss: () => calls.push('hide the moment'),
            },
        };
        compiledMethodOf(MONITOR_TILE_SOURCE_FILE, '_refreshHoveredLanes(isLayoutChanged) {', ['isLayoutChanged'])
            .call(monitorStandIn, isLayoutChanged);
        return calls;
    };
    assertEqual({
        sameLayout: refreshCallsAfter(false), movedLayout: refreshCallsAfter(true),
        renderEndsWithIt: methodStatements(MONITOR_TILE_SOURCE_FILE, '_render(snapshot, lastGoodClockLabel) {')
            .slice(-2),
    }, {
        sameLayout: [...LANES_IN_PART_ORDER.map(lane => `refresh ${lane}`), 'refresh the moment'],
        movedLayout: ['hide if hovered', 'hide the moment'],
        renderEndsWithIt: ['this._refreshHoveredLanes(isLayoutChanged);', '}'],
    });
});

test('monitorTile.js: each lane has an empty present area of its own in the now column, made a hover row with a ' +
    'builder for its tooltip, and the plot has three empty areas for the moment under the pointer, each a hover row ' +
    'with no tooltip that the moment watches with the label row it lights: CPU\'s trace, memory\'s, and one over ' +
    '"Waiting on"\'s whole piece, so moving down its strips never leaves it; every area is hover-tracked, with no ' +
    'style class (so none paints anything and no :hover rule can match it), stood over every other part, and has no ' +
    'id, so none takes a click', () => {
    const allPartActors = compiledMethodOf(MONITOR_TILE_SOURCE_FILE,
        'function allPartActors({tracks, presentEdge, minuteLabels, axisNow, waitingOn, waitingOnArea, meters, ' +
        'agents}) {', ['{tracks, presentEdge, minuteLabels, axisNow, waitingOn, waitingOnArea, meters, agents}']);
    const trackOf = name => ({
        label: `${name} label`, scaleLabel: `${name} scale`, trace: `${name} trace`, figure: `${name} figure`,
        unit: `${name} unit`, detailLines: [`${name} detail`], plotArea: `${name} plot`, nowArea: `${name} now`,
    });
    const meterOf = name => ({
        strip: `${name} strip`, meter: `${name} meter`, name: `${name} name`, percent: `${name} percent`,
        nowArea: `${name} now`,
    });
    const actors = allPartActors({
        tracks: [trackOf('cpu'), trackOf('memory')], presentEdge: 'edge', minuteLabels: ['5 min'], axisNow: 'now',
        waitingOn: 'waiting on', waitingOnArea: 'waiting-on plot',
        meters: [meterOf('cpu-wait'), meterOf('mem-wait'), meterOf('io-wait')],
        agents: {strip: 'agents strip', present: 'agents present', nowArea: 'agents now'},
    });
    const buildStatements = methodStatements(MONITOR_TILE_SOURCE_FILE, '_buildParts() {');
    assertEqual({
        lastNine: actors.slice(-9),
        areaActorCount: actors.filter(actor => / (?:plot|now)$/.test(actor)).length,
        newPointerArea: methodStatements(MONITOR_TILE_SOURCE_FILE, 'function newPointerArea() {').slice(1, -1),
        madeHoverRows: buildStatements.filter(statement => /_addHoverRow|_setTooltipLinesWhenHovered/.test(statement)),
        plotAreasWithRows: buildStatements
            .filter(statement => /\[parts\.waitingOnArea|TRACE_MOMENT_ROWS/.test(statement)),
        watchedByTheMoment: buildStatements.filter(statement => statement.includes('watchPlotArea')),
    }, {
        lastNine: [
            'cpu plot', 'memory plot', 'waiting-on plot', ...LANES_IN_PART_ORDER.map(lane => `${lane} now`),
        ],
        areaActorCount: 9,
        newPointerArea: ['return new St.Widget({track_hover: true});'],
        madeHoverRows: [
            'const hoverRow = this._addHoverRow(nowArea);',
            'this._setTooltipLinesWhenHovered(hoverRow, () => this._laneTooltipLinesNow(lane));',
            'return this._addHoverRow(plotArea);',
        ],
        plotAreasWithRows: [
            '...parts.tracks.map(({plotArea}, trackIndex) => [plotArea, TRACE_MOMENT_ROWS[trackIndex]]),',
            '[parts.waitingOnArea, PlotMomentRow.WAITING_ON],',
        ],
        watchedByTheMoment: ['this._plotMoment.watchPlotArea(plotArea, row);'],
    });
});

test('monitorLayout.js: each trace\'s plot area is allocated at its whole trace box at any resolution, and ' +
    '"Waiting on"\'s at its piece of the plot (lib/plotMomentPlaces.js plotMomentWaitingOnBox, no room where it has ' +
    'none), computed with the geometry; a strip has no area of its own on the plot; each present area, in the ' +
    'lanes\' order, at its lane\'s present (lib/monitorPresentBoxes.js), computed with the geometry', () =>
    assertEqual({
        trace: methodStatements(MONITOR_LAYOUT_SOURCE_FILE,
            '_allocateTraceTrack(trackParts, track, geometry, origin) {')
            .filter(statement => statement.includes('plotArea')),
        strip: methodStatements(MONITOR_LAYOUT_SOURCE_FILE, '_allocateMeter(meterParts, meterRow, origin) {')
            .filter(statement => statement.includes('Area')),
        waitingOn: methodStatements(MONITOR_LAYOUT_SOURCE_FILE, 'vfunc_allocate(container, contentBox) {')
            .filter(statement => statement.includes('waitingOnArea')),
        waitingOnComputed: methodStatements(MONITOR_LAYOUT_SOURCE_FILE, 'setLayoutState(state) {')
            .filter(statement => statement.includes('_waitingOnPlotBox')),
        presents: methodStatements(MONITOR_LAYOUT_SOURCE_FILE, 'vfunc_allocate(container, contentBox) {')
            .filter(statement => statement.includes('nowArea')),
        presentsComputed: methodStatements(MONITOR_LAYOUT_SOURCE_FILE, 'setLayoutState(state) {')
            .filter(statement => statement.includes('monitorPresentBoxes')),
    }, {
        trace: ['const {label, scaleLabel, trace, figure, unit, detailLines, plotArea} = trackParts;',
            'allocateAt(plotArea, origin, track.traceBox);'],
        strip: [],
        waitingOn: [
            'const {tracks, presentEdge, minuteLabels, axisNow, waitingOn, waitingOnArea, meters, agents} = ' +
                'this._parts;',
            'allocateAt(waitingOnArea, origin, this._waitingOnPlotBox);',
        ],
        waitingOnComputed: ['this._waitingOnPlotBox = plotMomentWaitingOnBox(this._geometry) ?? NO_ROOM_BOX;'],
        presents: [
            'const nowAreas = [...tracks.map(({nowArea}) => nowArea), ...meters.map(({nowArea}) => nowArea), ' +
                'agents.nowArea];',
            'nowAreas.forEach((nowArea, laneIndex) => allocateAt(nowArea, origin, this._presentBoxes[laneIndex]));',
        ],
        presentsComputed: ['this._presentBoxes = monitorPresentBoxes({'],
    }));

test('monitorLayout.js: an allocation, which follows every Sample\'s new figures, only marks the rows\' words stale ' +
    'and measures none; the words are measured at their first read after it, once, by the moment under the pointer, ' +
    'so with nobody pointing nothing is measured; before the first allocation there are none', () => {
    const measuredGeometries = [];
    const layoutStandIn = {
        _geometry: 'the geometry', _rowWordsPx: null, _areRowWordsStale: false,
        _rowsWords(geometry) {
            measuredGeometries.push(geometry);
            return {measuredCount: measuredGeometries.length};
        },
    };
    const rowWordsPx = compiledMethodOf(MONITOR_LAYOUT_SOURCE_FILE, 'rowWordsPx() {', []);
    const beforeAllocation = rowWordsPx.call(layoutStandIn);
    const allocationStatements =
        methodStatements(MONITOR_LAYOUT_SOURCE_FILE, 'vfunc_allocate(container, contentBox) {');
    layoutStandIn._areRowWordsStale = allocationStatements.includes('this._areRowWordsStale = true;');
    const reads = [rowWordsPx.call(layoutStandIn), rowWordsPx.call(layoutStandIn)];
    assertEqual({
        beforeAllocation, reads, measuredGeometries,
        allocationEnds: allocationStatements.slice(-2),
        allocationMeasures: allocationStatements
            .filter(statement => /_rowsWords|naturalSize\(waitingOn/.test(statement)),
    }, {
        beforeAllocation: null, reads: [{measuredCount: 1}, {measuredCount: 1}], measuredGeometries: ['the geometry'],
        allocationEnds: ['this._areRowWordsStale = true;', '}'],
        allocationMeasures: [],
    });
});

test('monitorLayout.js: a new layout marks the rows\' words stale with its geometry, so a motion handled before the ' +
    'next allocation measures them where the new geometry places them, never reads the old layout\'s; the same ' +
    'layout again marks nothing', () => {
    const measuredForms = [];
    const layoutStandIn = {
        _state: null, _geometry: null, _rowWordsPx: null, _areRowWordsStale: false,
        _rowsWords(geometry) {
            measuredForms.push(geometry.form);
            return {measuredForForm: geometry.form};
        },
        layout_changed() {},
    };
    const setLayoutState = compiledMethodOf(MONITOR_LAYOUT_SOURCE_FILE, 'setLayoutState(state) {', ['state'], {
        monitorGeometry: state => ({form: state.form}), monitorPresentBoxes: () => [],
        plotMomentWaitingOnBox: () => null, NO_ROOM_BOX: 'no room',
    });
    const rowWordsPx = compiledMethodOf(MONITOR_LAYOUT_SOURCE_FILE, 'rowWordsPx() {', []);
    const layoutChanges = [];
    const readsAfterEachLayout = ['wide', 'medium', 'medium'].map(form => {
        layoutChanges.push(setLayoutState.call(layoutStandIn, {form}));
        return rowWordsPx.call(layoutStandIn);
    });
    assertEqual({layoutChanges, readsAfterEachLayout, measuredForms}, {
        layoutChanges: [true, true, false],
        readsAfterEachLayout: [
            {measuredForForm: 'wide'}, {measuredForForm: 'medium'}, {measuredForForm: 'medium'},
        ],
        measuredForms: ['wide', 'medium'],
    });
});

test('monitorPlotMoment.js: a step after a new layout, before the next allocation, finds the slot from where the ' +
    'layer placed the tile and where the new layout puts the plot, at the new plot\'s width, never through the old ' +
    'layout\'s allocations; a pointer off the new plot has no moment; after the allocation the same pointer steps to ' +
    'the same slot', () => {
    const LAYER_LEFT_PX = 20;
    const PLOT_LEFT_PX = 12;
    const oldLayout = {tileLeftPx: 100, plotWidthPx: 800};
    const newLayout = {tileLeftPx: 40, plotWidthPx: 600};
    /** A pointer on the new plot, 268 px from its left edge: 208 px from the old plot's. */
    const NEW_PLOT_POINTER_STAGE_X_PX = LAYER_LEFT_PX + newLayout.tileLeftPx + PLOT_LEFT_PX + 268;
    /** A pointer on the old plot, 700 px from its left edge: right of the new plot's 600 px. */
    const OLD_PLOT_ONLY_POINTER_STAGE_X_PX = LAYER_LEFT_PX + oldLayout.tileLeftPx + PLOT_LEFT_PX + 700;
    const step = compiledMethodOf(MONITOR_PLOT_MOMENT_SOURCE_FILE, '_onPointerOver(',
        declaredParameterNames(MONITOR_PLOT_MOMENT_SOURCE_FILE, '_onPointerOver'), {
            Clutter: CLUTTER_STAND_IN, plotMomentSlot: plotMomentModule.plotMomentSlot,
            plotMomentSlotAt: plotMomentModule.plotMomentSlotAt,
        });
    // The new layout is held (its geometry, and the tile's place as Clutter keeps it from set_position); the tile and
    // its plot area still stand where the allocated layout put them.
    const stepsAt = (stageXPx, allocatedLayout) => {
        const steps = [];
        const allocatedPlotLeftPx = LAYER_LEFT_PX + allocatedLayout.tileLeftPx + PLOT_LEFT_PX;
        const momentStandIn = {
            _pointedRow: null, _pointedSlot: null,
            _plotMomentTile: {
                monitorLayout: {geometry: () => ({plotLeftPx: PLOT_LEFT_PX, plotWidthPx: newLayout.plotWidthPx})},
                tile: {
                    get_fixed_position: () => [true, newLayout.tileLeftPx, 0],
                    get_parent: () => ({transform_stage_point: (xPx, yPx) => [true, xPx - LAYER_LEFT_PX, yPx]}),
                    transform_stage_point: (xPx, yPx) =>
                        [true, xPx - LAYER_LEFT_PX - allocatedLayout.tileLeftPx, yPx],
                },
                rowLabels: {cpu: 'CPU\'s label'},
            },
            _isShowable: () => true,
            _lightLabel: () => {},
            _draw() {
                steps.push(`draw slot ${this._pointedSlot}`);
            },
            dismiss: () => steps.push('dismiss'),
        };
        const argumentsByName = {
            plotArea: {transform_stage_point: (xPx, yPx) => [true, xPx - allocatedPlotLeftPx, yPx]},
            row: 'cpu',
            event: {get_coords: () => [stageXPx, 0]},
        };
        step.apply(momentStandIn,
            declaredParameterNames(MONITOR_PLOT_MOMENT_SOURCE_FILE, '_onPointerOver').map(name => argumentsByName[name]));
        return steps;
    };
    const newPlotSlot = plotMomentModule.plotMomentSlot(268, newLayout.plotWidthPx);
    assertEqual({
        firstStepAfterNewLayout: stepsAt(NEW_PLOT_POINTER_STAGE_X_PX, oldLayout),
        offTheNewPlot: stepsAt(OLD_PLOT_ONLY_POINTER_STAGE_X_PX, oldLayout),
        afterTheAllocation: stepsAt(NEW_PLOT_POINTER_STAGE_X_PX, newLayout),
        slotsDiffer: newPlotSlot !== plotMomentModule.plotMomentSlot(208, newLayout.plotWidthPx),
    }, {
        firstStepAfterNewLayout: [`draw slot ${newPlotSlot}`],
        offTheNewPlot: ['dismiss'],
        afterTheAllocation: [`draw slot ${newPlotSlot}`],
        slotsDiffer: true,
    });
});

test('monitorTile.js: a release on a lane goes on to the tile, whose own release opens what its maker gave: the ' +
    'base\'s row handler passes on a row with no id, and the tile\'s handler takes the primary button; with no ' +
    'system monitor installed it goes on', () => {
    const activations = [];
    const released = compiledMethodOf(TILE_BASE_SOURCE_FILE, '_onHoverRowReleased(hoverRow, event) {',
        ['hoverRow', 'event'], {Clutter: CLUTTER_STAND_IN});
    const tileReleased = compiledMethodOf(MONITOR_TILE_SOURCE_FILE, '_onReleased(event) {', ['event'],
        {Clutter: CLUTTER_STAND_IN, resourcesDestination, resourcesPageOfLane});
    const primaryRelease = {get_button: () => CLUTTER_STAND_IN.BUTTON_PRIMARY};
    const tileStandIn = {
        _isDestroyed: false, _onActivated: destination => activations.push(`opened on ${destination.page}`),
        _openerNameOf: () => 'Resources', _laneOfEvent: () => MonitorLane.CPU,
        _onRowActivated: rowId => activations.push(`row ${rowId}`),
    };
    const lane = released.call(tileStandIn, hoverRowStandIn('cpu lane'), primaryRelease);
    const tile = tileReleased.call(tileStandIn, primaryRelease);
    tileStandIn._openerNameOf = () => null;
    assertEqual({lane, tile, noMonitorInstalled: tileReleased.call(tileStandIn, primaryRelease), activations},
        {lane: 'propagate', tile: 'stop', noMonitorInstalled: 'propagate', activations: ['opened on cpu']});
});

test('monitorTile.js: the hand over the tile follows whether a system monitor is installed, at each render and at ' +
    'each enter, set only where that changed; a tile with no click, or destroyed, shows none', () => {
    const handsSet = [];
    let isMonitorInstalled = true;
    const scope = {
        Clutter: CLUTTER_STAND_IN, isResourcesOpenable,
        setHandCursor: (_actor, isClickable) => handsSet.push(isClickable),
    };
    const tileStandIn = {
        _isDestroyed: false, _isHandShown: false, _onActivated: () => {},
        _openerNameOf: () => (isMonitorInstalled ? 'Resources' : null),
    };
    for (const [declarationLine, methodName] of [
        ['_isActivatableNow() {', '_isActivatableNow'], ['_followHand() {', '_followHand'],
        ['_onEntered() {', '_onEntered'],
    ])
        tileStandIn[methodName] = compiledMethodOf(MONITOR_TILE_SOURCE_FILE, declarationLine, [], scope);
    tileStandIn._followHand();
    tileStandIn._onEntered();
    const installed = handsSet.splice(0);
    isMonitorInstalled = false;
    const enterResult = tileStandIn._onEntered();
    const uninstalled = handsSet.splice(0);
    isMonitorInstalled = true;
    tileStandIn._isDestroyed = true;
    tileStandIn._followHand();
    const followsAtEachRender = methodStatements(MONITOR_TILE_SOURCE_FILE, '_render(snapshot, lastGoodClockLabel) {')
        .filter(statement => statement === 'this._followHand();').length;
    const monitorTileText = readExtensionFile(MONITOR_TILE_SOURCE_FILE);
    const enterConnections = monitorTileText.split("this.connect('enter-event', () => this._onEntered());").length - 1;
    assertEqual({installed, uninstalled, enterResult, destroyed: handsSet, followsAtEachRender, enterConnections}, {
        installed: [true], uninstalled: [false], enterResult: 'propagate', destroyed: [], followsAtEachRender: 1,
        enterConnections: 1,
    });
});

/**
 * @param {string} name - The session's name.
 * @returns {object} A session row, as the tile lists it.
 */
function listedSessionRow(name) {
    return {id: `${name}:p1`, name, paneId: 'p1', state: 'working'};
}

test('sessionsTileColumns.js: "+N more" names the group\'s sessions past the ones listed, from the rows as last ' +
    'placed, built only when asked (its row\'s builder); where the tile opens menus, its last line says where a ' +
    'click goes', () => {
    const moreLineTooltipLinesNow = compiledMethodOf(SESSIONS_COLUMNS_SOURCE_FILE, '_moreLineTooltipLinesNow(state) {',
        ['state'], {moreLineTooltipLines, MORE_LINE_DESTINATION_LINE});
    const hiddenRowsOf = compiledMethodOf(SESSIONS_COLUMNS_SOURCE_FILE, '_hiddenRowsOf(state) {', ['state'],
        {hiddenItems});
    const columnsStandIn = ({rowsByState, hiddenCountByState, openMoreMenu = null}) => ({
        _rowsByState: rowsByState, _hiddenCountByState: hiddenCountByState, _tile: {openMoreMenu},
        _hiddenRowsOf: hiddenRowsOf,
    });
    const placedColumns = {
        rowsByState: {working: ['w0', 'w1', 'w2', 'w3'].map(listedSessionRow), idle: [listedSessionRow('i0')]},
        hiddenCountByState: {working: 2},
    };
    const dropdownColumns = columnsStandIn(placedColumns);
    const desktopColumns = columnsStandIn({...placedColumns, openMoreMenu: () => {}});
    assertEqual({
        working: moreLineTooltipLinesNow.call(dropdownColumns, 'working'),
        idleNeverCut: moreLineTooltipLinesNow.call(dropdownColumns, 'idle'),
        beforeAnyPlacement:
            moreLineTooltipLinesNow.call(columnsStandIn({rowsByState: null, hiddenCountByState: {}}), 'done'),
        workingOpeningAMenu: moreLineTooltipLinesNow.call(desktopColumns, 'working'),
    }, {
        working: ['w2 · pane p1', 'w3 · pane p1'], idleNeverCut: [], beforeAnyPlacement: [],
        workingOpeningAMenu: ['w2 · pane p1', 'w3 · pane p1', MORE_LINE_DESTINATION_LINE],
    });
});

test('sessionsTileColumns.js: each group\'s "+N more" line is hover-tracked and made one of the tile\'s hover rows ' +
    'as the columns are built, with a builder and no id; only where the tile is handed a menu opener is it styled as ' +
    'a link and given an action of its own, which opens its menu; the tile hands the columns the base\'s builder, ' +
    'refresh and row action, and an opener only where it was handed one, whose entries activate a session', () => {
    const constructorStatements = methodStatements(SESSIONS_COLUMNS_SOURCE_FILE,
        'constructor({addHoverRow, showHoverRow, hideHoverRow, hideTooltipIfHovered, setTooltipLinesWhenHovered,');
    const tileInitStatements = methodStatements(SESSIONS_TILE_SOURCE_FILE, '_init({');
    assertEqual({
        moreSlots: constructorStatements.filter(statement => statement.includes('MORE_LINE_STYLE_CLASS')),
        madeHoverRows: constructorStatements.filter(statement =>
            /hoverRow|openMoreMenu|MORE_LINK_STYLE_CLASS/.test(statement)),
        handedByTheTile: tileInitStatements.filter(statement =>
            /setTooltipLinesWhenHovered|refreshHoveredRow|setRowAction|openMoreMenu/.test(statement)),
    }, {
        moreSlots: ['[state, newLineSlot(MORE_LINE_STYLE_CLASS, {isHoverTracked: true})]));'],
        madeHoverRows: [
            'refreshHoveredRow, setRowAction, openMoreMenu = null}) {',
            'refreshHoveredRow, setRowAction, openMoreMenu,',
            'slot.hoverRow = this._tile.addHoverRow(slot.actor);',
            'this._tile.setTooltipLinesWhenHovered(slot.hoverRow, () => this._moreLineTooltipLinesNow(state));',
            'if (openMoreMenu !== null) {',
            'slot.actor.add_style_class_name(MORE_LINK_STYLE_CLASS);',
            'this._tile.setRowAction(slot.hoverRow, event => this._openMoreMenuOf(state, slot, event));',
        ],
        handedByTheTile: [
            'tooltip, onSessionActivated, sidePaddingPx = DEFAULT_SIDE_PADDING_PX, openMoreMenu = null,',
            'setTooltipLinesWhenHovered: (hoverRow, tooltipLinesWhenHovered) =>',
            'this._setTooltipLinesWhenHovered(hoverRow, tooltipLinesWhenHovered),',
            'refreshHoveredRow: hoverRow => this._refreshHoveredRow(hoverRow),',
            'setRowAction: (hoverRow, rowAction) => this._setRowAction(hoverRow, rowAction),',
            'openMoreMenu: openMoreMenu === null ? null',
            ': click => openMoreMenu({...click, onEntryActivated: onSessionActivated}),',
        ],
    });
});

test('sessionsTileColumns.js: a "+N more" line shown keeps how many it stands for, refreshes its tooltip while ' +
    'hovered, and hides it where the line moved; a heading shown touches no tooltip', () => {
    const calls = [];
    const setActorVisible = (actor, isVisible) => {
        actor.visible = isVisible;
    };
    const showSlotAt = compiledMethodOf(SESSIONS_COLUMNS_SOURCE_FILE,
        'function showSlotAt(slot, {xPx, yPx, widthPx, heightPx}) {', ['slot', '{xPx, yPx, widthPx, heightPx}'],
        {setActorVisible});
    const scope = {
        lineSlotOf, LineSlotKind, moreLineText, showSlotAt, setLabelText: (label, text) => {
            label.text = text;
        },
        continuedHeadingText: state => `${state} continued`,
    };
    const slotOf = name => ({
        actor: {name, set_position: () => {}, set_size: () => {}, visible: false}, label: {text: ''}, count: {text: ''},
        place: {xPx: null, yPx: null, widthPx: null, heightPx: null}, hoverRow: name.endsWith('more') ? name : null,
    });
    const columnsStandIn = {
        _hiddenCountByState: {},
        _moreSlotByState: {working: slotOf('working more')},
        _headingSlotByState: {working: slotOf('working heading')},
        _tile: {
            refreshHoveredRow: hoverRow => calls.push(`refresh ${hoverRow}`),
            hideTooltipIfHovered: hoverRow => calls.push(`hide if hovered ${hoverRow}`),
        },
    };
    const showLine = compiledMethodOf(SESSIONS_COLUMNS_SOURCE_FILE, '_showLine(item, columnIndex, slotPlace) {',
        ['item', 'columnIndex', 'slotPlace'], scope);
    columnsStandIn._showMoreLine = compiledMethodOf(SESSIONS_COLUMNS_SOURCE_FILE,
        '_showMoreLine(state, hiddenCount, slotPlace) {', ['state', 'hiddenCount', 'slotPlace'], scope);
    const placeAt = yPx => ({xPx: 0, yPx, widthPx: 100, heightPx: 20});
    showLine.call(columnsStandIn, {kind: 'more', state: 'working', hiddenCount: 3}, 0, placeAt(40));
    const callsAtFirstShow = calls.splice(0);
    showLine.call(columnsStandIn, {kind: 'more', state: 'working', hiddenCount: 2}, 0, placeAt(40));
    const callsInPlace = calls.splice(0);
    showLine.call(columnsStandIn, {kind: 'more', state: 'working', hiddenCount: 2}, 0, placeAt(60));
    const callsMoved = calls.splice(0);
    showLine.call(columnsStandIn, {kind: 'heading', state: 'working', count: 5}, 0, placeAt(0));
    assertEqual({
        callsAtFirstShow, callsInPlace, callsMoved, callsForAHeading: calls,
        hiddenCount: columnsStandIn._hiddenCountByState.working,
        moreText: columnsStandIn._moreSlotByState.working.label.text,
    }, {
        callsAtFirstShow: ['refresh working more', 'hide if hovered working more'],
        callsInPlace: ['refresh working more'],
        callsMoved: ['refresh working more', 'hide if hovered working more'],
        callsForAHeading: [], hiddenCount: 2, moreText: '+2 more',
    });
});

test('sessionsTileColumns.js: a line slot left unused is hidden, a "+N more" line through the base\'s hideHoverRow, ' +
    'which hides the tooltip while it is hovered; place and hideAll hide every unused slot so', () => {
    const calls = [];
    const hideLineSlot = compiledMethodOf(SESSIONS_COLUMNS_SOURCE_FILE, '_hideLineSlot(slot) {', ['slot'], {
        setActorVisible: (actor, isVisible) => calls.push(`${actor.name} visible ${isVisible}`),
    });
    const columnsStandIn = {_tile: {hideHoverRow: hoverRow => calls.push(`hide row ${hoverRow}`)}};
    hideLineSlot.call(columnsStandIn, {actor: {name: 'heading'}, hoverRow: null});
    hideLineSlot.call(columnsStandIn, {actor: {name: 'more'}, hoverRow: 'more row'});
    const placeDeclarationLine =
        'place({itemPlaces, columns, labelsRowHeightPx, rowsByState, hasStripColumn, isBayFadingIn = false}) {';
    const hidesThroughIt = [placeDeclarationLine, 'hideAll() {'].map(declarationLine =>
        methodStatements(SESSIONS_COLUMNS_SOURCE_FILE, declarationLine)
            .filter(statement => /setActorVisible\(slot|_hideLineSlot/.test(statement)));
    assertEqual({calls, hidesThroughIt},
        {calls: ['heading visible false', 'hide row more row'], hidesThroughIt: [
            ['this._hideLineSlot(slot);'], ['this._hideLineSlot(slot);'],
        ]});
});

/**
 * @param {string} caption - The cell's caption, as the tooltip's record names its anchor.
 * @param {object} [state] - The cell's state.
 * @param {boolean} [state.hasPointer] - Whether the pointer is over it (its has-pointer): not until an enter
 *     (enteredCellAsInTheShell).
 * @returns {object} A plate cell's actor as a stand-in.
 */
function plateCellStandIn(caption, {hasPointer = false} = {}) {
    return {name: `${caption} cell`, 'has-pointer': hasPointer, reactive: false};
}

/** Names the app that opens each destination, as the shell would with Resources and Settings installed. */
const EVERY_APP_INSTALLED = destination => (destination.kind === 'resources' ? 'Resources' : 'Settings');
/** Names none: nothing that opens a destination is installed. */
const NO_APP_INSTALLED = () => null;

/**
 * Where a click on a lit caption goes, as the extension resolves it, with a Wi-Fi uplink.
 *
 * @param {string} caption - The caption.
 * @param {function(object): (string|null)} openerNameOf - Names the installed app that opens a destination.
 * @returns {{destination: object, line: string}|null} Where it goes; null for nowhere.
 */
function litCaptionDestinationOf(caption, openerNameOf) {
    return reachableDestinationOf([litCaptionDestination(caption, 'wifi')], openerNameOf);
}

/**
 * @param {object} destination - Where a click goes.
 * @returns {string} 'Resources on <page>', or the app's desktop id.
 */
function destinationWords(destination) {
    return destination.kind === 'resources' ? `Resources on ${destination.page}` : destination.appId;
}

/**
 * The caption plate's pointer methods, compiled from cockpitCaptionPlate.js, on a stand-in plate.
 *
 * @param {object} [state] - The stand-in plate's state.
 * @param {boolean} [state.isFrozen] - Whether it is frozen.
 * @param {boolean} [state.isInteractive] - Whether it takes the pointer.
 * @param {object|null} [state.drawnLights] - The lights its last draw drew, and the latest.
 * @param {string[][]} [state.linesByCall] - The lines each call of the provider gives, the last repeated.
 * @param {function(object): (string|null)} [state.openerNameOf] - Names the installed app that opens a destination.
 * @returns {{plate: object, providerCalls: Array<Array<*>>, activations: string[], handsFollowed: string[]}} The
 *     plate, each call of its lines provider, each click it passed on, and each cell whose hand it followed.
 */
function plateStandIn({
    isFrozen = false, isInteractive = true, drawnLights = null, linesByCall = [['CPU wait: one']],
    openerNameOf = EVERY_APP_INSTALLED,
} = {}) {
    const providerCalls = [];
    const activations = [];
    const handsFollowed = [];
    const tooltip = new RecordingTooltip();
    const captionTooltipLinesNow = (plateCaption, standsForSourceIds) => {
        providerCalls.push([plateCaption, standsForSourceIds]);
        return linesByCall[Math.min(providerCalls.length - 1, linesByCall.length - 1)];
    };
    const scope = {
        Clutter: CLUTTER_STAND_IN, PlateCaption, DRAWN_AT_ONCE: PLATE_DRAWN_AT_ONCE,
        FROZEN_CONTENT_OPACITY: FROZEN_OPACITY_STAND_IN, OPAQUE_OPACITY: OPAQUE_OPACITY_STAND_IN,
    };
    const plate = {
        _isDestroyed: false, _isInteractive: isInteractive, mapped: true,
        _renderGate: {
            isFrozen,
            frozenChanged(nextIsFrozen) {
                this.isFrozen = nextIsFrozen;
                return false;
            },
        },
        _contentBox: {opacity: OPAQUE_OPACITY_STAND_IN},
        _tooltip: tooltip,
        _captionHover: new hoveredCaptionTooltip.HoveredCaptionTooltip({tooltip, captionTooltipLinesNow}),
        _standsForSourceIds: MACHINE_PLATE_SOURCE_IDS,
        _onWaitingActivated: () => activations.push('the longest wait'),
        _litCaptionDestinationNow: plateCaption => litCaptionDestinationOf(plateCaption, openerNameOf),
        _onDestinationActivated: destination => activations.push(destinationWords(destination)),
        _followCellClickable: ({plateCaption}) => handsFollowed.push(plateCaption),
        _lights: drawnLights,
        _cells: [
            {cell: plateCellStandIn(PlateCaption.CPU_WAIT)}, {cell: plateCellStandIn(PlateCaption.WAITING_ON_YOU)},
        ],
        _drawCells: () => {}, _recordRender: () => {},
    };
    for (const [declarationLine, parameterNames] of [
        ['_onCellEntered(cellActors) {', ['cellActors']],
        ['_onCellLeft() {', []],
        ['_onCellReleased({plateCaption, isClickable}, event) {', ['{plateCaption, isClickable}', 'event']],
        ['refreshHoveredCaption() {', []],
        ['setFrozen(isFrozen) {', ['isFrozen']],
        ['setInteractive(isInteractive) {', ['isInteractive']],
        ['setLights(lights, {mayFade = false} = {}) {', ['lights', '{mayFade = false} = {}']],
    ]) {
        const methodName = declarationLine.slice(0, declarationLine.indexOf('('));
        plate[methodName] = compiledMethodOf(PLATE_SOURCE_FILE, declarationLine, parameterNames, scope);
    }
    return {plate, providerCalls, activations, handsFollowed};
}

test('cockpitCaptionPlate.js: an enter on a cell asks for its caption\'s lines once, with the sources the plate\'s ' +
    'Stale stands for, and shows them on that cell; an enter on a frozen plate asks for nothing and shows nothing; ' +
    'the leave hides the tooltip and forgets the cell', () => {
    const {plate, providerCalls} = plateStandIn();
    const enteredCell = plate._cells[0].cell;
    const enterResult = enteredCellAsInTheShell(enteredCell,
        () => plate._onCellEntered({plateCaption: PlateCaption.CPU_WAIT, cell: enteredCell}));
    const afterEnter = {
        result: enterResult, providerCalls: [...providerCalls], tooltip: plate._tooltip.calls.splice(0),
    };
    const leaveResult = plate._onCellLeft();
    const frozen = plateStandIn({isFrozen: true});
    const frozenCell = frozen.plate._cells[0].cell;
    const frozenEnterResult = enteredCellAsInTheShell(frozenCell,
        () => frozen.plate._onCellEntered({plateCaption: PlateCaption.CPU_WAIT, cell: frozenCell}));
    assertEqual({
        afterEnter,
        afterLeave: {
            result: leaveResult, tooltip: plate._tooltip.calls, hoveredCaption: plate._captionHover.hoveredCaption,
        },
        frozenEnter: {
            result: frozenEnterResult, providerCalls: frozen.providerCalls, tooltip: frozen.plate._tooltip.calls,
            hoveredCaption: frozen.plate._captionHover.hoveredCaption,
        },
    }, {
        afterEnter: {
            result: 'propagate', providerCalls: [[PlateCaption.CPU_WAIT, MACHINE_PLATE_SOURCE_IDS]],
            tooltip: ['show CPU wait cell: CPU wait: one'],
        },
        afterLeave: {result: 'propagate', tooltip: ['hide'], hoveredCaption: null},
        frozenEnter: {result: 'propagate', providerCalls: [], tooltip: [], hoveredCaption: PlateCaption.CPU_WAIT},
    });
});

test('cockpitCaptionPlate.js: a plate builds a caption\'s lines only while a cell of it is hovered: new lights and ' +
    'a Sample\'s refresh with none hovered ask for nothing; with one hovered each asks again and shows only lines ' +
    'that changed; frozen, or with the pointer gone from the cell, a refresh asks for nothing', () => {
    const {plate, providerCalls} = plateStandIn({linesByCall: [['one'], ['one'], ['two']]});
    for (let renderIndex = 0; renderIndex < RENDERS_WITH_NOTHING_HOVERED; renderIndex++) {
        plate.setLights({name: `lights ${renderIndex}`});
        plate.refreshHoveredCaption();
    }
    const callsWithNoneHovered = providerCalls.length;
    const cell = plate._cells[0].cell;
    enteredCellAsInTheShell(cell, () => plate._onCellEntered({plateCaption: PlateCaption.CPU_WAIT, cell: cell}));
    plate.refreshHoveredCaption();
    plate.setLights({name: 'new lights'});
    const callsWhileHovered = providerCalls.length;
    plate._renderGate.isFrozen = true;
    plate.refreshHoveredCaption();
    plate._renderGate.isFrozen = false;
    cell['has-pointer'] = false;
    plate.refreshHoveredCaption();
    assertEqual(
        {callsWithNoneHovered, callsWhileHovered, callsAfter: providerCalls.length, tooltip: plate._tooltip.calls},
        {
            callsWithNoneHovered: 0, callsWhileHovered: 3, callsAfter: 3,
            tooltip: ['show CPU wait cell: one', 'show CPU wait cell: two'],
        });
});

test('cockpitCaptionPlate.js: a primary release on a cell drawn lit whose click goes somewhere stops there: "Waiting ' +
    'on you" goes to the session that has waited longest (the plate\'s onWaitingActivated), a wait and Swapping to ' +
    'their page of Resources, Offline to Wi-Fi settings (onDestinationActivated, where it goes now); a cell that ' +
    'shows no hand, one whose app is no longer installed, a destroyed plate, or another button, does nothing and the ' +
    'release goes on', () => {
    const primaryRelease = {get_button: () => CLUTTER_STAND_IN.BUTTON_PRIMARY};
    const secondaryRelease = {get_button: () => SECONDARY_BUTTON};
    const {plate, activations} = plateStandIn();
    const releaseOn = (plateCaption, {isClickable = true, release = primaryRelease} = {}) =>
        plate._onCellReleased({plateCaption, isClickable}, release);
    const clicked = [
        PlateCaption.WAITING_ON_YOU, PlateCaption.CPU_WAIT, PlateCaption.MEM_WAIT, PlateCaption.IO_WAIT,
        PlateCaption.SWAPPING, PlateCaption.OFFLINE,
    ].map(plateCaption => releaseOn(plateCaption));
    const passedOn = [
        releaseOn(PlateCaption.WAITING_ON_YOU, {release: secondaryRelease}),
        releaseOn(PlateCaption.WAITING_ON_YOU, {isClickable: false}),
        releaseOn(PlateCaption.CPU_WAIT, {isClickable: false}),
    ];
    plate._litCaptionDestinationNow = plateCaption => litCaptionDestinationOf(plateCaption, NO_APP_INSTALLED);
    passedOn.push(releaseOn(PlateCaption.CPU_WAIT));
    plate._isDestroyed = true;
    passedOn.push(releaseOn(PlateCaption.CPU_WAIT));
    assertEqual({clicked, passedOn, activations}, {
        clicked: Array.from({length: 6}, () => 'stop'), passedOn: Array.from({length: 5}, () => 'propagate'),
        activations: [
            'the longest wait', 'Resources on cpu', 'Resources on memory', 'Resources on applications',
            'Resources on memory', 'gnome-wifi-panel.desktop',
        ],
    });
});

test('cockpitCaptionPlate.js: a cell shows a hand while it is drawn lit and a click on it goes somewhere, set only ' +
    'where that changed; Mount and Stale never do, lit or not; with no app installed only "Waiting on you" does', () => {
    const handsSet = [];
    const compiledFollowCellClickable = compiledMethodOf(PLATE_SOURCE_FILE, '_followCellClickable(cellActors) {',
        ['cellActors'], {
            CellShape, isLitCaptionClickable,
            setHandCursor: (cell, isClickable) => handsSet.push(`${cell} ${isClickable}`),
        });
    let openerNameOf = EVERY_APP_INSTALLED;
    const plate = {_litCaptionDestinationNow: plateCaption => litCaptionDestinationOf(plateCaption, openerNameOf)};
    const followCellClickable = cellActors => compiledFollowCellClickable.call(plate, cellActors);
    const captions = [
        PlateCaption.CPU_WAIT, PlateCaption.MEM_WAIT, PlateCaption.IO_WAIT, PlateCaption.SWAPPING,
        PlateCaption.OFFLINE, PlateCaption.MOUNT, PlateCaption.STALE, PlateCaption.WAITING_ON_YOU,
    ];
    const handsOver = shapes => captions.flatMap(plateCaption => {
        const cellActors = {cell: plateCaption, plateCaption, shape: CellShape.UNLIT, isClickable: false};
        for (const shape of shapes) {
            cellActors.shape = shape;
            followCellClickable(cellActors);
        }
        return handsSet.splice(0);
    });
    const clickableCaptions = [
        PlateCaption.CPU_WAIT, PlateCaption.MEM_WAIT, PlateCaption.IO_WAIT, PlateCaption.SWAPPING,
        PlateCaption.OFFLINE, PlateCaption.WAITING_ON_YOU,
    ];
    const handsWithEveryApp = {
        unlit: handsOver([CellShape.UNLIT]),
        litTwice: handsOver([CellShape.OUTLINE, CellShape.FILLED]),
        litThenDark: handsOver([CellShape.OUTLINE, CellShape.UNLIT]),
    };
    openerNameOf = NO_APP_INSTALLED;
    assertEqual({...handsWithEveryApp, litWithNoApp: handsOver([CellShape.FILLED])}, {
        unlit: [], litTwice: clickableCaptions.map(caption => `${caption} true`),
        litThenDark: clickableCaptions.flatMap(caption => [`${caption} true`, `${caption} false`]),
        litWithNoApp: [`${PlateCaption.WAITING_ON_YOU} true`],
    });
});

test('cockpitCaptionPlate.js: a plate that freezes hides the tooltip while a cell of it is hovered, and only then; ' +
    'one that stops taking the pointer makes every cell unreactive, hides the tooltip and forgets the cell; taking ' +
    'it again makes them reactive', () => {
    const hovered = plateStandIn();
    const hoveredCell = hovered.plate._cells[0].cell;
    enteredCellAsInTheShell(hoveredCell, () => hovered.plate._onCellEntered({plateCaption: PlateCaption.CPU_WAIT, cell: hoveredCell}));
    hovered.plate._tooltip.calls.length = 0;
    hovered.plate.setFrozen(true);
    const notHovered = plateStandIn();
    notHovered.plate.setFrozen(true);
    const {plate} = plateStandIn();
    const cell = plate._cells[0].cell;
    enteredCellAsInTheShell(cell, () => plate._onCellEntered({plateCaption: PlateCaption.CPU_WAIT, cell: cell}));
    plate._tooltip.calls.length = 0;
    plate.setInteractive(false);
    const reactiveWhileNot = plate._cells.map(({cell}) => cell.reactive);
    const tooltipWhileNot = [...plate._tooltip.calls];
    const hoveredCaptionWhileNot = plate._captionHover.hoveredCaption;
    plate.setInteractive(true);
    assertEqual({
        frozenHovered: hovered.plate._tooltip.calls, frozenNotHovered: notHovered.plate._tooltip.calls,
        reactiveWhileNot, tooltipWhileNot, hoveredCaptionWhileNot,
        reactiveAgain: plate._cells.map(({cell}) => cell.reactive), tooltipAgain: plate._tooltip.calls,
    }, {
        frozenHovered: ['hide'], frozenNotHovered: [], reactiveWhileNot: [false, false], tooltipWhileNot: ['hide'],
        hoveredCaptionWhileNot: null, reactiveAgain: [true, true], tooltipAgain: ['hide'],
    });
});

test('cockpitCaptionPlate.js: a plate revealed under a still pointer shows the hovered cell\'s lines again at once, ' +
    'as an enter would; revealed with no cell hovered it shows nothing; unmapped (the overview opening over the ' +
    'cockpit), it forgets the hovered cell and hides the tooltip, since no leave-event is promised there', () => {
    const {plate} = plateStandIn();
    const cell = plate._cells[0].cell;
    enteredCellAsInTheShell(cell, () => plate._onCellEntered({plateCaption: PlateCaption.CPU_WAIT, cell: cell}));
    plate.setFrozen(true);
    plate.setFrozen(false);
    const revealed = plate._tooltip.calls.splice(0);
    const idle = plateStandIn();
    idle.plate.setFrozen(true);
    idle.plate.setFrozen(false);
    const draws = [];
    plate._renderGate.mapped = ({isMapped}) => isMapped;
    plate._drawCells = () => draws.push('draw');
    plate._onMappedChanged = compiledMethodOf(PLATE_SOURCE_FILE, '_onMappedChanged() {', [],
        {DRAWN_AT_ONCE: PLATE_DRAWN_AT_ONCE});
    plate.mapped = false;
    plate._onMappedChanged();
    const unmapped = {tooltip: plate._tooltip.calls.splice(0), hoveredCaption: plate._captionHover.hoveredCaption};
    plate.mapped = true;
    plate._onMappedChanged();
    assertEqual({revealed, idleRevealed: idle.plate._tooltip.calls, unmapped, mappedAgain: draws}, {
        revealed: ['show CPU wait cell: CPU wait: one', 'hide', 'show CPU wait cell: CPU wait: one'],
        idleRevealed: [], unmapped: {tooltip: ['hide'], hoveredCaption: null}, mappedAgain: ['draw'],
    });
});

test('cockpitCaptionPlate.js: each cell tracks no hover of St\'s (its :hover would restyle the cell and end a fade ' +
    'it runs) and is left unreactive, as St builds it (setInteractive makes it reactive), ' +
    'with an enter, a leave and a release of its own caption, connected for the plate\'s life; the plate keeps the ' +
    'sources its Stale stands for, from its group\'s cards, and its hovered cell in lib/hoveredCaptionTooltip.js, ' +
    'whose flag the layer reads at each Sample', () => {
    const buildStatements = methodStatements(PLATE_SOURCE_FILE, '_buildCell(plateCaption) {');
    const initStatements = methodStatements(PLATE_SOURCE_FILE,
        '_init({');
    const releaseIndex = buildStatements.findIndex(statement => statement.startsWith("'button-release-event'"));
    assertEqual({
        cell: buildStatements.filter(statement => /track_hover|-event'|connectObject/.test(statement)),
        connectedFor: buildStatements[releaseIndex + 1],
        cellsBuilt: initStatements.filter(statement => statement.includes('this._buildCell(')),
        standsFor: initStatements.filter(statement => statement.includes('plateSourceIdsOf(')),
        captionHover: initStatements.filter(statement => statement.includes('HoveredCaptionTooltip(')),
        hoveredGetter: methodStatements(PLATE_SOURCE_FILE, 'get isCaptionHovered() {').slice(1, -1),
    }, {
        cell: [
            'cell.connectObject(',
            "'enter-event', () => this._onCellEntered(cellActors),",
            "'leave-event', () => this._onCellLeft(),",
            "'button-release-event', (_actor, event) => this._onCellReleased(cellActors, event),",
        ],
        connectedFor: 'this);',
        cellsBuilt: ['this._cells = plateCaptions.captions.map(plateCaption => this._buildCell(plateCaption));'],
        standsFor: ['this._standsForSourceIds = plateSourceIdsOf(plateCaptions.drawnCardIds);'],
        captionHover: ['this._captionHover = new HoveredCaptionTooltip({tooltip, captionTooltipLinesNow});'],
        hoveredGetter: ['return this._captionHover.isCaptionHovered;'],
    });
});

test('cockpitLayer.js: each Sample, after the pacing, refreshes the tooltip of a plate whose caption is hovered, ' +
    'guarded as a draw; a plate with none hovered costs one read', () => {
    const calls = [];
    const plateWith = (plateId, isCaptionHovered) => ({
        isCaptionHovered, refreshHoveredCaption: () => calls.push(`refresh ${plateId}`),
    });
    const layerStandIn = {
        _pacing: {onSample: () => calls.push('pacing')},
        _drawChecksAtSample: () => calls.push('checks'),
        _plates: [{plateId: 'plate:0'}, {plateId: 'plate:1'}],
        _partsById: new Map([['plate:0', plateWith('plate:0', false)], ['plate:1', plateWith('plate:1', true)]]),
        _guardPartDraw: drawStep => {
            calls.push('guarded');
            drawStep();
        },
    };
    layerStandIn._refreshHoveredCaptions = compiledMethodOf(LAYER_SOURCE_FILE, '_refreshHoveredCaptions() {', []);
    compiledMethodOf(LAYER_SOURCE_FILE, 'onSampleTick() {', []).call(layerStandIn);
    assertEqual(calls, ['pacing', 'checks', 'guarded', 'refresh plate:1']);
});

test('extension.js: a click on a lit "Waiting on you" goes to the session that has waited longest, as the waiting ' +
    'bay lists it, through a row\'s own path (_activateSession), resolved from the sessions the client holds at the ' +
    'click; with none waiting by then, no sessions or no client, nothing happens', () => {
    const activateLongestWait = compiledMethodOf(EXTENSION_SOURCE_FILE, '_activateLongestWait() {', [],
        {longestWaitingSessionOf});
    const activatedWith = cockpitClient => {
        const activatedSessionIds = [];
        activateLongestWait.call({
            _cockpitClient: cockpitClient, _activateSession: sessionId => activatedSessionIds.push(sessionId),
        });
        return activatedSessionIds;
    };
    const sessionRows = [
        {id: 'home-sync:p1', name: 'home-sync', paneId: 'p1', state: 'blocked', idleSeconds: 30},
        {id: 'resource-pulse:p2', name: 'resource-pulse', paneId: 'p2', state: 'blocked', idleSeconds: 720},
        {id: 'notes:p3', name: 'notes', paneId: 'p3', state: 'working', idleSeconds: 9000},
    ];
    const clientWith = sessionsSource => ({sourcesByName: {sessions: sessionsSource}});
    assertEqual({
        waiting: activatedWith(clientWith({rows: sessionRows})),
        noneWaiting: activatedWith(clientWith({rows: sessionRows.slice(2)})),
        noSessions: activatedWith(clientWith(null)), noClient: activatedWith(null),
    }, {waiting: ['resource-pulse:p2'], noneWaiting: [], noSessions: [], noClient: []});
});

test('extension.js: a waiting click keeps a row\'s rule, one activation at a time, through the real ' +
    '_activateSession: a second click while the first is in flight starts nothing, and one after it ends starts the ' +
    'next', () => {
    const activateLongestWait = compiledMethodOf(EXTENSION_SOURCE_FILE, '_activateLongestWait() {', [],
        {longestWaitingSessionOf});
    const startedSessionIds = [];
    const waitingRow = {
        id: 'resource-pulse:p2', name: 'resource-pulse', paneId: 'p2', state: 'blocked', idleSeconds: 720,
    };
    const extensionStandIn = {
        _cockpitClient: {sourcesByName: {sessions: {rows: [waitingRow]}}},
        _isActivationInFlight: false,
        _activateSession: compiledMethodOf(EXTENSION_SOURCE_FILE, '_activateSession(sessionId) {', ['sessionId']),
        _focusSessionThenActivateWindow: sessionId => startedSessionIds.push(sessionId),
    };
    activateLongestWait.call(extensionStandIn);
    activateLongestWait.call(extensionStandIn);
    const startedWhileInFlight = [...startedSessionIds];
    extensionStandIn._isActivationInFlight = false;
    activateLongestWait.call(extensionStandIn);
    assertEqual({startedWhileInFlight, startedAfterItEnded: startedSessionIds}, {
        startedWhileInFlight: ['resource-pulse:p2'], startedAfterItEnded: ['resource-pulse:p2', 'resource-pulse:p2'],
    });
});

test('extension.js: a caption\'s tooltip is built at the call from what the indicator lights and the two clients ' +
    'hold (lib/captionTooltipReadings.js), in the words of lib/cockpitTooltipLines.js; a caption with no words of ' +
    'its own has none', () => {
    const captionTooltipLinesNow = compiledMethodOf(EXTENSION_SOURCE_FILE,
        '_captionTooltipLinesNow(caption, standsForSourceIds = []) {', ['caption', 'standsForSourceIds = []'],
        {captionTooltipReadingsOf, plateCaptionTooltipLines, formatClockLabel: () => '14:00'});
    const waitingRow = {
        id: 'resource-pulse:p2', name: 'resource-pulse', paneId: 'p2', state: 'blocked', idleSeconds: 720,
    };
    const extensionStandIn = {
        _indicator: {litCaptions: {captions: [PlateCaption.WAITING_ON_YOU], waitingCount: 1, staleSourceIds: []}},
        _client: {isLive: true, latestSnapshot: null, lastGoodClockLabel: '14:02', swapGrowthBytes: null},
        _cockpitClient: {
            state: CockpitClientState.LIVE, sourcesByName: {sessions: {sampledAtUsec: 1, rows: [waitingRow]}},
            sourceFreshness: () => ({isStale: false}),
        },
    };
    assertEqual({
        waiting: captionTooltipLinesNow.call(extensionStandIn, PlateCaption.WAITING_ON_YOU, ['sessions']),
        agentsPlateStale: captionTooltipLinesNow.call(extensionStandIn, PlateCaption.STALE, ['sessions']),
        groupCaption: captionTooltipLinesNow.call(extensionStandIn, 'Machine'),
    }, {
        waiting: ['resource-pulse · pane p2, 12m', '↗ the first, which has waited longest'],
        agentsPlateStale: ['Agents stale: lights when the sessions source stops answering'],
        groupCaption: [],
    });
});

test('extension.js: a caption\'s tooltip that cannot be built shows none and leaves one journal line, kept by its ' +
    'template key, so a hovered caption never throws into an enter-event, a plate\'s refresh or the dropdown\'s Sample',
() => {
    const failureKeyDeclaration = readExtensionFile(EXTENSION_SOURCE_FILE).match(CAPTION_TOOLTIP_FAILURE_KEY_PATTERN);
    const failureLogKey = failureKeyDeclaration?.[1] ?? null;
    const captionTooltipLinesNow = compiledMethodOf(EXTENSION_SOURCE_FILE,
        '_captionTooltipLinesNow(caption, standsForSourceIds = []) {', ['caption', 'standsForSourceIds = []'], {
            captionTooltipReadingsOf: () => {
                throw new Error('no readings');
            },
            plateCaptionTooltipLines, formatClockLabel: () => '14:00', describeErrorWithStack: error => error.message,
            CAPTION_TOOLTIP_FAILURE_LOG_KEY: failureLogKey,
        });
    const loggedLines = [];
    const extensionStandIn = {
        _indicator: null, _client: null, _cockpitClient: null,
        _errorLog: {log: (message, templateKey) => loggedLines.push([message, templateKey])},
    };
    assertEqual({
        lines: captionTooltipLinesNow.call(extensionStandIn, PlateCaption.CPU_WAIT),
        logged: loggedLines,
    }, {
        lines: [],
        logged: [[`${failureLogKey}, so it shows none: no readings`, failureLogKey]],
    });
});

test('lib/cockpitTooltipLines.js: Offline\'s connectivity and the group of a session waiting on you are the ' +
    'rules\' own, exported by the modules that judge them (lib/cockpitCaptions.js, lib/sessionOrder.js), never ' +
    'restated, so the words cannot drift from what lights', () => {
    const tooltipLinesSource = readExtensionFile(TOOLTIP_LINES_SOURCE_FILE);
    assertEqual({
        exported: {
            offline: cockpitCaptionsModule.OFFLINE_CONNECTIVITY, waiting: sessionOrderModule.WAITING_GROUP_KEY,
        },
        restated: ['OFFLINE_CONNECTIVITY', 'WAITING_GROUP_KEY'].filter(constantName =>
            new RegExp(`^const ${constantName} = `, 'm').test(tooltipLinesSource)),
    }, {exported: {offline: 'none', waiting: 'blocked'}, restated: []});
});

test('pulseClient.js: swap on disk\'s growth, which Swapping\'s tooltip reads, is the caption tracker\'s', () =>
    assertEqual(methodStatements(PULSE_CLIENT_SOURCE_FILE, 'get swapGrowthBytes() {').slice(1, -1),
        ['return this._machineCaptionTracker.swapGrowthBytes;']));

// The dropdown's caption line (machineCaptionsRow.js) and its wiring in the indicator (indicator.js).

const CAPTIONS_ROW_SOURCE_FILE = 'machineCaptionsRow.js';
/** The waiting cell's classes as it fades in, in these rows' stand-in line (no fade is drawn there: unmapped). */
const CAPTION_LINE_FADING_CELL_STYLE_CLASS = 'fading waiting cell';
const INDICATOR_SOURCE_FILE = 'indicator.js';
const STYLESHEET_FILE = 'stylesheet.css';
/** The style classes of every caption cell: a plate's, and the dropdown line's annunciators. */
const CAPTION_CELL_CLASS_PATTERN = /\.(?:rp-plate-cell|rp-annunciator|rp-lit-captions)[\w-]*/;
/** The indicator's prefix for a failed step of the waiting click, as its file declares it. */
const CLICK_PREFIX_PATTERN = /^const (\w+_CLICK_FAILURE_PREFIX) = '((?:[^'\\]|\\.)*)';$/gm;
/** The extension's template key for a caption's tooltip that could not be built, as it declares it. */
const CAPTION_TOOLTIP_FAILURE_KEY_PATTERN = /^const CAPTION_TOOLTIP_FAILURE_LOG_KEY = '((?:[^'\\]|\\.)*)';$/m;
/** A CSS rule's selector list, the text before its block. */
const CSS_RULE_SELECTOR_PATTERN = /([^{}]+)\{[^{}]*\}/g;

/**
 * @param {string} caption - The cell's caption, as the tooltip's record names its anchor.
 * @returns {object} A dropdown caption cell's actor as a stand-in, the pointer not over it (its has-pointer) until an
 *     enter (enteredCellAsInTheShell).
 */
function captionLineCellStandIn(caption) {
    return {name: `${caption} cell`, 'has-pointer': false};
}

/**
 * The dropdown caption line's pointer methods, compiled from machineCaptionsRow.js, on a stand-in line.
 *
 * @param {object} [state] - The stand-in line's state.
 * @param {string[][]} [state.linesByCall] - The lines each call of the provider gives, the last repeated.
 * @param {function(object): (string|null)} [state.openerNameOf] - Names the installed app that opens a destination.
 * @returns {{captionsRow: object, tooltip: RecordingTooltip, providerCalls: Array<Array<*>>, activations: string[],
 *     calls: string[], handsSet: string[]}} The line (its tooltip not handed yet), the tooltip it will be handed, each
 *     call of its lines provider, each click it passed on, what its rebuild did, and each hand set on a cell.
 */
function captionsRowStandIn({linesByCall = [['CPU wait: one']], openerNameOf = EVERY_APP_INSTALLED} = {}) {
    const tooltip = new RecordingTooltip();
    const providerCalls = [];
    const activations = [];
    const calls = [];
    const handsSet = [];
    const CockpitCaption = {WAITING: PlateCaption.WAITING_ON_YOU};
    const scope = {
        Clutter: CLUTTER_STAND_IN, CockpitCaption,
        HoveredCaptionTooltip: hoveredCaptionTooltip.HoveredCaptionTooltip,
        FadeLighting, waitingLightingOf, FADING_CAPTION_CELL_STYLE_CLASS: CAPTION_LINE_FADING_CELL_STYLE_CLASS,
        isLitCaptionClickable, setHandCursor: (cell, isClickable) => handsSet.push(`${cell.name} ${isClickable}`),
        isWaitingShownIn: compiledMethodOf(CAPTIONS_ROW_SOURCE_FILE, 'function isWaitingShownIn(', ['litCaptions'],
            {CockpitCaption}),
    };
    const captionsRow = {
        _captionTooltipLinesNow: (caption, standsForSourceIds) => {
            providerCalls.push([caption, standsForSourceIds]);
            return linesByCall[Math.min(providerCalls.length - 1, linesByCall.length - 1)];
        },
        _onWaitingActivated: () => activations.push('the longest wait'),
        _litCaptionDestinationNow: caption => litCaptionDestinationOf(caption, openerNameOf),
        _onDestinationActivated: destination => activations.push(destinationWords(destination)),
        _captionHover: null, _shownCaptions: null, _fadingCell: null, visible: false, mapped: false,
        destroy_all_children: () => calls.push('destroy the cells'),
        _addCaptionCell: (caption, words) => {
            calls.push(`add ${caption}: ${words}`);
            return captionLineCellStandIn(caption);
        },
    };
    for (const [declarationLine, parameterNames] of [
        ['setTooltip(tooltip) {', ['tooltip']],
        ['_followCellClickable(caption, cell) {', ['caption', 'cell']],
        ['_onCellEntered(caption, cell) {', ['caption', 'cell']],
        ['_onCellLeft() {', []],
        ['_onCellReleased(caption, event) {', ['caption', 'event']],
        ['refreshHoveredCaption() {', []],
        ['forgetHoveredCaption() {', []],
        ['setCaptions(litCaptions, {mayFade = false} = {}) {', ['litCaptions', '{mayFade = false} = {}']],
    ]) {
        const methodName = declarationLine.slice(0, declarationLine.indexOf('('));
        captionsRow[methodName] = compiledMethodOf(CAPTIONS_ROW_SOURCE_FILE, declarationLine, parameterNames, scope);
    }
    return {captionsRow, tooltip, providerCalls, activations, calls, handsSet};
}

test('machineCaptionsRow.js: until its tooltip is handed, an enter on a cell shows nothing; then an enter asks for ' +
    'the caption\'s lines once and shows them on that cell, each Sample\'s refresh asks again only while it is ' +
    'hovered, the leave hides the tooltip, and the menu\'s close forgets the cell, no leave-event coming', () => {
    const {captionsRow, tooltip, providerCalls} = captionsRowStandIn({linesByCall: [['one'], ['one'], ['two']]});
    const cell = captionLineCellStandIn(PlateCaption.CPU_WAIT);
    const enterCell = () =>
        enteredCellAsInTheShell(cell, () => captionsRow._onCellEntered(PlateCaption.CPU_WAIT, cell));
    const beforeTooltipResult = enterCell();
    const callsBeforeTooltip = providerCalls.length;
    captionsRow.setTooltip(tooltip);
    captionsRow.refreshHoveredCaption();
    const callsWithNoneHovered = providerCalls.length;
    const enterResult = enterCell();
    captionsRow.refreshHoveredCaption();
    captionsRow.refreshHoveredCaption();
    const leaveResult = captionsRow._onCellLeft();
    const shownThenLeft = tooltip.calls.splice(0);
    enterCell();
    tooltip.calls.splice(0);
    captionsRow.forgetHoveredCaption();
    captionsRow.refreshHoveredCaption();
    assertEqual({
        beforeTooltip: [beforeTooltipResult, callsBeforeTooltip], callsWithNoneHovered,
        results: [enterResult, leaveResult], shownThenLeft,
        afterTheClose: {tooltip: tooltip.calls, hoveredCaption: captionsRow._captionHover.hoveredCaption},
        providerCalls: providerCalls.map(([caption]) => caption),
    }, {
        beforeTooltip: ['propagate', 0], callsWithNoneHovered: 0, results: ['propagate', 'propagate'],
        shownThenLeft: ['show CPU wait cell: one', 'show CPU wait cell: two', 'hide'],
        afterTheClose: {tooltip: ['hide'], hoveredCaption: null},
        providerCalls: [PlateCaption.CPU_WAIT, PlateCaption.CPU_WAIT, PlateCaption.CPU_WAIT, PlateCaption.CPU_WAIT],
    });
});

test('machineCaptionsRow.js: a primary release on "N waiting on you" (lit wherever the line shows it) goes to the ' +
    'session that has waited longest (onWaitingActivated), one on a wait or Swapping to its page of Resources, one on ' +
    'Offline to Wi-Fi settings, and each stops there; on Mount or Stale, on a caption whose app is not installed, or ' +
    'by another button, it does nothing and goes on', () => {
    const {captionsRow, activations} = captionsRowStandIn();
    const noApp = captionsRowStandIn({openerNameOf: NO_APP_INSTALLED});
    const primaryRelease = {get_button: () => CLUTTER_STAND_IN.BUTTON_PRIMARY};
    const secondaryRelease = {get_button: () => SECONDARY_BUTTON};
    const results = [
        captionsRow._onCellReleased(PlateCaption.WAITING_ON_YOU, primaryRelease),
        captionsRow._onCellReleased(PlateCaption.WAITING_ON_YOU, secondaryRelease),
        captionsRow._onCellReleased(PlateCaption.CPU_WAIT, primaryRelease),
        captionsRow._onCellReleased(PlateCaption.CPU_WAIT, secondaryRelease),
        captionsRow._onCellReleased(PlateCaption.SWAPPING, primaryRelease),
        captionsRow._onCellReleased(PlateCaption.OFFLINE, primaryRelease),
        ...[PlateCaption.MOUNT, MachineCaption.MACHINE_STALE]
            .map(caption => captionsRow._onCellReleased(caption, primaryRelease)),
    ];
    const noAppResults = [PlateCaption.WAITING_ON_YOU, PlateCaption.CPU_WAIT, PlateCaption.OFFLINE]
        .map(caption => noApp.captionsRow._onCellReleased(caption, primaryRelease));
    assertEqual({results, activations, noAppResults, noAppActivations: noApp.activations}, {
        results: ['stop', 'propagate', 'stop', 'propagate', 'stop', 'stop', 'propagate', 'propagate'],
        activations: ['the longest wait', 'Resources on cpu', 'Resources on memory', 'gnome-wifi-panel.desktop'],
        noAppResults: ['stop', 'propagate', 'propagate'], noAppActivations: ['the longest wait'],
    });
});

test('machineCaptionsRow.js: a cell shows the hand at its enter where its click goes somewhere, following the apps ' +
    'installed then; Mount and Stale never do', () => {
    const handsAtEnter = openerNameOf => {
        const {captionsRow, handsSet} = captionsRowStandIn({openerNameOf});
        for (const caption of [PlateCaption.WAITING_ON_YOU, PlateCaption.CPU_WAIT, PlateCaption.OFFLINE,
            PlateCaption.MOUNT, MachineCaption.MACHINE_STALE]) {
            const cell = captionLineCellStandIn(caption);
            enteredCellAsInTheShell(cell, () => captionsRow._onCellEntered(caption, cell));
        }
        return handsSet;
    };
    assertEqual({everyApp: handsAtEnter(EVERY_APP_INSTALLED), noApp: handsAtEnter(NO_APP_INSTALLED)}, {
        everyApp: [
            `${PlateCaption.WAITING_ON_YOU} cell true`, `${PlateCaption.CPU_WAIT} cell true`,
            `${PlateCaption.OFFLINE} cell true`, `${PlateCaption.MOUNT} cell false`,
            `${MachineCaption.MACHINE_STALE} cell false`,
        ],
        noApp: [
            `${PlateCaption.WAITING_ON_YOU} cell true`, `${PlateCaption.CPU_WAIT} cell false`,
            `${PlateCaption.OFFLINE} cell false`, `${PlateCaption.MOUNT} cell false`,
            `${MachineCaption.MACHINE_STALE} cell false`,
        ],
    });
});

test('machineCaptionsRow.js: a new answer forgets the hovered cell (hiding its tooltip) before the cells are ' +
    'rebuilt, so a tooltip never stays on a destroyed cell, and the cell rebuilt under the pointer takes it again ' +
    'at its enter; the same answer again touches nothing', () => {
    const {captionsRow, tooltip, calls} = captionsRowStandIn();
    captionsRow.setTooltip(tooltip);
    const hoveredCell = captionLineCellStandIn(PlateCaption.CPU_WAIT);
    enteredCellAsInTheShell(hoveredCell, () => captionsRow._onCellEntered(PlateCaption.CPU_WAIT, hoveredCell));
    tooltip.calls.splice(0);
    const litCaptions = {captions: [PlateCaption.CPU_WAIT, PlateCaption.OFFLINE], words: ['CPU wait', 'Offline']};
    const recordedCall = name => () => calls.push(name);
    const recordingTooltip = {showFor: recordedCall('show'), hide: recordedCall('hide the tooltip')};
    captionsRow._captionHover._tooltip = recordingTooltip;
    captionsRow.setCaptions(litCaptions);
    const firstAnswer = calls.splice(0);
    captionsRow.setCaptions(litCaptions);
    const rebuiltCell = captionLineCellStandIn('rebuilt CPU wait');
    enteredCellAsInTheShell(rebuiltCell, () => captionsRow._onCellEntered(PlateCaption.CPU_WAIT, rebuiltCell));
    assertEqual({firstAnswer, sameAnswerAgain: calls, visible: captionsRow.visible}, {
        firstAnswer: ['hide the tooltip', 'destroy the cells', 'add CPU wait: CPU wait', 'add Offline: Offline'],
        sameAnswerAgain: ['show'], visible: true,
    });
});

test('machineCaptionsRow.js: each cell, built for each new answer, is reactive (the dropdown takes the pointer ' +
    'whenever it shows) and tracks no hover of St\'s (its :hover would restyle the cell and end a fade it runs), ' +
    'with an enter, a leave and a release of its own caption on the cell itself, ' +
    'which go with it; the waiting caption\'s cell is built in its look before any fade (cellStyleClassOf) and ' +
    'handed back for its fade; the tooltip a hovered cell keeps is lib/hoveredCaptionTooltip.js\'s, made once the ' +
    'line is handed one', () => {
    const cellCode = methodBody(readExtensionFile(CAPTIONS_ROW_SOURCE_FILE),
        'function newCaptionCell(caption, cellStyleClass) {');
    assertEqual({
        flags: cellCode.split('\n').map(line => line.trim()).filter(line => /^(?:track_hover|reactive):/.test(line)),
        addCell: methodStatements(CAPTIONS_ROW_SOURCE_FILE, '_addCaptionCell(caption, words, isFadingIn) {')
            .slice(1, -1),
        setTooltip: methodStatements(CAPTIONS_ROW_SOURCE_FILE, 'setTooltip(tooltip) {').slice(1, -1),
    }, {
        flags: ['reactive: true,'],
        addCell: [
            'const cell = newCaptionCell(words, cellStyleClassOf(caption, isFadingIn));',
            'this._followCellClickable(caption, cell);',
            "cell.connect('enter-event', () => this._onCellEntered(caption, cell));",
            "cell.connect('leave-event', () => this._onCellLeft());",
            "cell.connect('button-release-event', (_actor, event) => this._onCellReleased(caption, event));",
            'this.add_child(cell);',
            'return cell;',
        ],
        setTooltip: [
            'this._captionHover = new HoveredCaptionTooltip({',
            'tooltip, captionTooltipLinesNow: this._captionTooltipLinesNow,',
            '});',
        ],
    });
});

test('indicator.js: the dropdown\'s lit "N waiting on you" closes the menu first, as a session row\'s click does ' +
    '(itemActivated), then asks the extension to go to the longest wait; each step guarded, so neither throws into ' +
    'the cell\'s release handler and a failed close still activates; a failure is logged by its own context; a ' +
    'click on a wait, Swapping or Offline does the same with where it goes, through the extension\'s opener', () => {
    const calls = [];
    const loggedContexts = [];
    const clickPrefixes = Object.fromEntries(
        [...readExtensionFile(INDICATOR_SOURCE_FILE).matchAll(CLICK_PREFIX_PATTERN)]
            .map(([, constantName, prefixText]) => [constantName, prefixText.replace(/\\'/g, "'")]));
    const scope = {describeErrorWithStack: error => `${error.message} (stack)`, ...clickPrefixes};
    const indicatorWith = ({isCloseFailing = false} = {}) => {
        const standIn = {
            menu: {
                itemActivated: () => {
                    calls.push('close the menu');
                    if (isCloseFailing)
                        throw new Error('no menu');
                },
            },
            _onWaitingActivated: () => calls.push('go to the longest wait'),
            _openDestination: destination => {
                calls.push(`open Resources on ${destination.page}`);
                throw new Error('no app');
            },
            _errorLog: {log: (message, context) => loggedContexts.push([message, context])},
        };
        standIn._runCaptionClickStep = compiledMethodOf(INDICATOR_SOURCE_FILE,
            '_runCaptionClickStep(failurePrefix, stepName, step) {', ['failurePrefix', 'stepName', 'step'], scope);
        return standIn;
    };
    const activateWaiting = compiledMethodOf(INDICATOR_SOURCE_FILE, '_onWaitingCaptionActivated() {', [], scope);
    activateWaiting.call(indicatorWith());
    const inOrder = calls.splice(0);
    activateWaiting.call(indicatorWith({isCloseFailing: true}));
    const contextOfTheClose = 'the dropdown\'s "waiting on you" click could not close the menu';
    const afterAFailedClose = calls.splice(0);
    const contextsOfTheWaitingClick = loggedContexts.splice(0);
    compiledMethodOf(INDICATOR_SOURCE_FILE, '_onCaptionDestinationActivated(destination) {', ['destination'], scope)
        .call(indicatorWith(), {kind: 'resources', page: 'memory'});
    const contextOfResources = 'the dropdown\'s click on a lit caption could not open where it goes';
    assertEqual({
        inOrder, afterAFailedClose, loggedContexts: contextsOfTheWaitingClick,
        onAWait: calls, loggedOnAWait: loggedContexts,
    }, {
        inOrder: ['close the menu', 'go to the longest wait'],
        afterAFailedClose: ['close the menu', 'go to the longest wait'],
        loggedContexts: [[`${contextOfTheClose}: no menu (stack)`, contextOfTheClose]],
        onAWait: ['close the menu', 'open Resources on memory'],
        loggedOnAWait: [[`${contextOfResources}: no app (stack)`, contextOfResources]],
    });
});

test('indicator.js: the indicator keeps the two callbacks the extension hands it with the first fields, builds the ' +
    'caption line with them, makes the line\'s tooltip once its hover label is in the chrome (after everything that ' +
    'could throw) and hands it over; the menu\'s close forgets the hovered caption, each Sample refreshes it after ' +
    'the Sessions tile\'s Sample, last, and the teardown destroys the tooltip before the menu goes', () => {
    const initStatements = methodStatements(INDICATOR_SOURCE_FILE, '_init(client, {');
    const destroyStatements = methodStatements(INDICATOR_SOURCE_FILE, '_onDestroy() {');
    const chromeIndex = initStatements.indexOf('Main.layoutManager.addTopChrome(this._hoverLabel);');
    const clientIndex = initStatements.indexOf('this._client = client;');
    assertEqual({
        kept: initStatements.slice(clientIndex + 2, clientIndex + 4),
        tooltipAfterTheChrome: initStatements.slice(chromeIndex + 1, chromeIndex + 3),
        built: methodStatements(INDICATOR_SOURCE_FILE, '_buildDropdown() {').slice(4, 7),
        openState: methodStatements(INDICATOR_SOURCE_FILE, '_onMenuOpenStateChanged(isOpen) {').slice(1, -1),
        sample: methodStatements(INDICATOR_SOURCE_FILE, '_onHistoriesChanged() {').slice(-3),
        destroyedBeforeTheMenu: ['this._captionsTooltip?.destroy();', 'this._captionsTooltip = null;']
            .map(statement => {
                const statementIndex = destroyStatements.indexOf(statement);
                return statementIndex >= 0 && statementIndex < destroyStatements.indexOf('super._onDestroy();');
            }),
    }, {
        kept: [
            'this._onWaitingActivated = onWaitingActivated;', 'this._captionTooltipLinesNow = captionTooltipLinesNow;',
        ],
        tooltipAfterTheChrome: [
            'this._captionsTooltip = new CockpitTooltip();', 'this._captionsRow.setTooltip(this._captionsTooltip);',
        ],
        built: [
            'this._captionsRow = new MachineCaptionsRow({',
            'captionTooltipLinesNow: this._captionTooltipLinesNow,',
            'onWaitingActivated: () => this._onWaitingCaptionActivated(),',
        ],
        openState: [
            'this._dropdownCard.setFrozen(!isOpen);', 'this._syncOpenResourcesVisibility();',
            'this._dropdownSessions?.followMenu(isOpen);', 'if (!isOpen)', 'this._captionsRow.forgetHoveredCaption();',
            'this._syncHoverLabel();',
        ],
        sample: ['this._dropdownSessions?.onSample();', 'this._captionsRow.refreshHoveredCaption();', '}'],
        destroyedBeforeTheMenu: [true, true],
    });
});

test('extension.js: a dropdown caption\'s own id (here Machine stale, which a plate shows as its Stale) reads its ' +
    'words where a plate caption\'s does', () => {
    const captionTooltipLinesNow = compiledMethodOf(EXTENSION_SOURCE_FILE,
        '_captionTooltipLinesNow(caption, standsForSourceIds = []) {', ['caption', 'standsForSourceIds = []'],
        {captionTooltipReadingsOf, plateCaptionTooltipLines, formatClockLabel: () => '14:00'});
    const extensionStandIn = {
        _indicator: {litCaptions: {captions: ['Machine stale'], waitingCount: 0, staleSourceIds: ['sampler']}},
        _client: {isLive: false, latestSnapshot: null, lastGoodClockLabel: '14:02', swapGrowthBytes: null},
        _cockpitClient: null,
    };
    assertEqual(captionTooltipLinesNow.call(extensionStandIn, 'Machine stale'),
        ['Machine stale: no sample since 14:02']);
});

test('stylesheet.css: no rule names :hover on a caption cell (a plate\'s or the dropdown line\'s), so an enter ' +
    'changes no pixel and starts no fade; the monitor\'s pointer areas have no style class to name', () => {
    const selectors = [...readExtensionFile(STYLESHEET_FILE).replace(JS_COMMENT_PATTERN, '')
        .matchAll(CSS_RULE_SELECTOR_PATTERN)].flatMap(([, selectorList]) => selectorList.split(','))
        .map(selector => selector.trim());
    assertEqual({
        hoveredCaptionCells: selectors.filter(selector =>
            CAPTION_CELL_CLASS_PATTERN.test(selector) && selector.includes(':hover')),
        captionCellRules: selectors.some(selector => CAPTION_CELL_CLASS_PATTERN.test(selector)),
        pointerArea: methodStatements(MONITOR_TILE_SOURCE_FILE, 'function newPointerArea() {').slice(1, -1),
    }, {
        hoveredCaptionCells: [], captionCellRules: true,
        pointerArea: ['return new St.Widget({track_hover: true});'],
    });
});
