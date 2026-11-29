// What takes the pointer in the cockpit, and what a hover builds: the Shell glue's own methods (the tile base's, the
// tiles', the plates' and the extension's), compiled from their files' text and run on stand-ins, since plain gjs
// cannot import St. A row counts the calls a method makes, so a tooltip's lines built for a part nobody hovers fail it.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {
    MonitorLane, laneTooltipLines, moreLineTooltipLines,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitTooltipLines.js';
import {LineSlotKind, lineSlotOf} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsTileSlots.js';
import {moreLineText} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsTileContent.js';

const EXTENSION_DIRECTORY_URI =
    GLib.uri_resolve_relative(import.meta.url, '../extensions/resource-pulse@zvibaratz.github.io/', GLib.UriFlags.NONE);
const [EXTENSION_DIRECTORY_PATH] = GLib.filename_from_uri(EXTENSION_DIRECTORY_URI);
const JS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const TILE_BASE_SOURCE_FILE = 'cockpitTileBase.js';
const MONITOR_TILE_SOURCE_FILE = 'monitorTile.js';
const MONITOR_LAYOUT_SOURCE_FILE = 'monitorLayout.js';
const SESSIONS_COLUMNS_SOURCE_FILE = 'sessionsTileColumns.js';
const SESSIONS_TILE_SOURCE_FILE = 'sessionsTile.js';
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

test('monitorTile.js: each lane\'s tooltip reads what that lane draws: the CPU and memory histories, memory\'s ' +
    'installed size, each pressure history, and the agents strip\'s cells as last drawn', () => {
    const scope = {MonitorLane, laneTooltipLines};
    const monitorStandIn = {
        _client: {
            cpuHistory: historyStandIn([0.2, 0.61]),
            memoryHistory: historyStandIn([0.25, 0.5]),
            latestSnapshot: {memory: {usedBytes: 1, totalBytes: 8 * 1024 ** 3}},
            pressureHistories: {
                cpu: historyStandIn([30, 0]), memory: historyStandIn([0, 12]), io: historyStandIn([0, 0]),
            },
        },
        _agentsCells: [{workingCount: 3, capState: 'none'}, {workingCount: 1, capState: 'none'}],
    };
    monitorStandIn._laneHistory = compiledMethodOf(MONITOR_TILE_SOURCE_FILE, '_laneHistory(lane) {', ['lane'],
        scope);
    const laneTooltipLinesNow = compiledMethodOf(MONITOR_TILE_SOURCE_FILE, '_laneTooltipLinesNow(lane) {', ['lane'],
        scope);
    assertEqual([...Object.values(MonitorLane), 'swap'].map(lane => laneTooltipLinesNow.call(monitorStandIn, lane)), [
        ['CPU: peak 61%, now'],
        ['Memory: peak 4.0 GiB, now'],
        ['CPU wait: peak 30%, 2s ago'],
        ['Mem wait: peak 12%, now'],
        ['IO wait: no stall in the last 5 min'],
        ['Agents: most working 3, 10s ago'],
        [],
    ]);
});

test('monitorTile.js: a render refreshes each lane\'s tooltip, which builds lines only for a lane hovered (the ' +
    'base\'s _refreshHoveredRow); a render whose layout moved the lanes hides the tooltip instead', () => {
    const refreshCallsAfter = isLayoutChanged => {
        const calls = [];
        const monitorStandIn = {
            _laneHoverRows: LANES_IN_PART_ORDER.map(lane => ({lane})),
            _refreshHoveredRow: hoverRow => calls.push(`refresh ${hoverRow.lane}`),
            _hideTooltipIfAnyRowHovered: () => calls.push('hide if hovered'),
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
        sameLayout: LANES_IN_PART_ORDER.map(lane => `refresh ${lane}`), movedLayout: ['hide if hovered'],
        renderEndsWithIt: ['this._refreshHoveredLanes(isLayoutChanged);', '}'],
    });
});

test('monitorTile.js: each lane is an empty area of its own, hover-tracked, with no style class (so it paints ' +
    'nothing and no :hover rule can match it), stood over every other part, and made a hover row with a builder and ' +
    'no id, so it takes no click', () => {
    const allPartActors = compiledMethodOf(MONITOR_TILE_SOURCE_FILE,
        'function allPartActors({tracks, presentEdge, minuteLabels, axisNow, waitingOn, meters, agents}) {',
        ['{tracks, presentEdge, minuteLabels, axisNow, waitingOn, meters, agents}']);
    const trackOf = name => ({
        label: `${name} label`, scaleLabel: `${name} scale`, trace: `${name} trace`, figure: `${name} figure`,
        unit: `${name} unit`, detailLines: [`${name} detail`], laneArea: `${name} lane`,
    });
    const meterOf = name => ({
        strip: `${name} strip`, meter: `${name} meter`, name: `${name} name`, percent: `${name} percent`,
        laneArea: `${name} lane`,
    });
    const actors = allPartActors({
        tracks: [trackOf('cpu'), trackOf('memory')], presentEdge: 'edge', minuteLabels: ['5 min'], axisNow: 'now',
        waitingOn: 'waiting on', meters: [meterOf('cpu-wait'), meterOf('mem-wait'), meterOf('io-wait')],
        agents: {strip: 'agents strip', present: 'agents present', laneArea: 'agents lane'},
    });
    const buildStatements = methodStatements(MONITOR_TILE_SOURCE_FILE, '_buildParts() {');
    assertEqual({
        lastSix: actors.slice(-6),
        laneActorCount: actors.filter(actor => actor.endsWith(' lane')).length,
        newLaneArea: methodStatements(MONITOR_TILE_SOURCE_FILE, 'function newLaneArea() {').slice(1, -1),
        madeHoverRows: buildStatements.filter(statement => /_addHoverRow|_setTooltipLinesWhenHovered/.test(statement)),
    }, {
        lastSix: LANES_IN_PART_ORDER.map(lane => `${lane} lane`),
        laneActorCount: 6,
        newLaneArea: ['return new St.Widget({track_hover: true});'],
        madeHoverRows: [
            'const hoverRow = this._addHoverRow(laneArea);',
            'this._setTooltipLinesWhenHovered(hoverRow, () => this._laneTooltipLinesNow(lane));',
        ],
    });
});

test('monitorLayout.js: each lane area is allocated at its lane\'s own box in the geometry: a trace\'s whole box at ' +
    'any resolution, a strip\'s box (no room without a pressure history), the agents strip\'s (none where it is not ' +
    'drawn)', () =>
    assertEqual({
        trace: methodStatements(MONITOR_LAYOUT_SOURCE_FILE,
            '_allocateTraceTrack(trackParts, track, geometry, origin) {')
            .filter(statement => statement.includes('laneArea')),
        strip: methodStatements(MONITOR_LAYOUT_SOURCE_FILE, '_allocateMeter(meterParts, meterRow, origin) {')
            .filter(statement => statement.includes('laneArea')),
        agents: methodStatements(MONITOR_LAYOUT_SOURCE_FILE, 'vfunc_allocate(container, contentBox) {')
            .filter(statement => statement.includes('laneArea')),
    }, {
        trace: ['const {label, scaleLabel, trace, figure, unit, detailLines, laneArea} = trackParts;',
            'allocateAt(laneArea, origin, track.traceBox);'],
        strip: ['const {strip, meter, name, percent, laneArea} = meterParts;',
            'allocateAt(laneArea, origin, meterRow.stripBox);'],
        agents: ['allocateAt(agents.laneArea, origin, geometry.agentsTrack.stripBox);'],
    }));

test('monitorTile.js: a release on a lane goes on to the tile, whose own release opens what its maker gave: the ' +
    'base\'s row handler passes on a row with no id, and the tile\'s handler takes the primary button', () => {
    const activations = [];
    const released = compiledMethodOf(TILE_BASE_SOURCE_FILE, '_onHoverRowReleased(hoverRow, event) {',
        ['hoverRow', 'event'], {Clutter: CLUTTER_STAND_IN});
    const tileReleased = compiledMethodOf(MONITOR_TILE_SOURCE_FILE, '_onReleased(event) {', ['event'],
        {Clutter: CLUTTER_STAND_IN});
    const primaryRelease = {get_button: () => CLUTTER_STAND_IN.BUTTON_PRIMARY};
    const tileStandIn = {
        _isDestroyed: false, _onActivated: () => activations.push('opened'),
        _onRowActivated: rowId => activations.push(`row ${rowId}`),
    };
    assertEqual({
        lane: released.call(tileStandIn, hoverRowStandIn('cpu lane'), primaryRelease),
        tile: tileReleased.call(tileStandIn, primaryRelease),
        activations,
    }, {lane: 'propagate', tile: 'stop', activations: ['opened']});
});

/**
 * @param {string} name - The session's name.
 * @returns {object} A session row, as the tile lists it.
 */
function listedSessionRow(name) {
    return {id: `${name}:p1`, name, paneId: 'p1', state: 'working'};
}

test('sessionsTileColumns.js: "+N more" names the group\'s sessions past the ones listed, from the rows as last ' +
    'placed, built only when asked (its row\'s builder)', () => {
    const moreLineTooltipLinesNow = compiledMethodOf(SESSIONS_COLUMNS_SOURCE_FILE, '_moreLineTooltipLinesNow(state) {',
        ['state'], {moreLineTooltipLines});
    const columnsStandIn = {
        _rowsByState: {working: ['w0', 'w1', 'w2', 'w3'].map(listedSessionRow), idle: [listedSessionRow('i0')]},
        _hiddenCountByState: {working: 2},
    };
    assertEqual({
        working: moreLineTooltipLinesNow.call(columnsStandIn, 'working'),
        idleNeverCut: moreLineTooltipLinesNow.call(columnsStandIn, 'idle'),
        beforeAnyPlacement: moreLineTooltipLinesNow.call({_rowsByState: null, _hiddenCountByState: {}}, 'done'),
    }, {working: ['w2 · pane p1', 'w3 · pane p1'], idleNeverCut: [], beforeAnyPlacement: []});
});

test('sessionsTileColumns.js: each group\'s "+N more" line is hover-tracked and made one of the tile\'s hover rows ' +
    'as the columns are built, with a builder and no id, so it takes no click; the tile hands the columns the ' +
    'base\'s builder and refresh', () => {
    const constructorStatements = methodStatements(SESSIONS_COLUMNS_SOURCE_FILE,
        'constructor({addHoverRow, showHoverRow, hideHoverRow, hideTooltipIfHovered, setTooltipLinesWhenHovered,');
    const tileInitStatements = methodStatements(SESSIONS_TILE_SOURCE_FILE, '_init({');
    assertEqual({
        moreSlots: constructorStatements.filter(statement => statement.includes('MORE_LINE_STYLE_CLASS')),
        madeHoverRows: constructorStatements.filter(statement => /hoverRow/.test(statement)),
        handedByTheTile: tileInitStatements.filter(statement => /setTooltipLinesWhenHovered|refreshHoveredRow/
            .test(statement)),
    }, {
        moreSlots: ['[state, newLineSlot(MORE_LINE_STYLE_CLASS, {isHoverTracked: true})]));'],
        madeHoverRows: [
            'slot.hoverRow = this._tile.addHoverRow(slot.actor);',
            'this._tile.setTooltipLinesWhenHovered(slot.hoverRow, () => this._moreLineTooltipLinesNow(state));',
        ],
        handedByTheTile: [
            'setTooltipLinesWhenHovered: (hoverRow, tooltipLinesWhenHovered) =>',
            'this._setTooltipLinesWhenHovered(hoverRow, tooltipLinesWhenHovered),',
            'refreshHoveredRow: hoverRow => this._refreshHoveredRow(hoverRow),',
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
    const hidesThroughIt = ['place({itemPlaces, columns, labelsRowHeightPx, rowsByState, hasStripColumn}) {',
        'hideAll() {'].map(declarationLine => methodStatements(SESSIONS_COLUMNS_SOURCE_FILE, declarationLine)
        .filter(statement => /setActorVisible\(slot|_hideLineSlot/.test(statement)));
    assertEqual({calls, hidesThroughIt},
        {calls: ['heading visible false', 'hide row more row'], hidesThroughIt: [
            ['this._hideLineSlot(slot);'], ['this._hideLineSlot(slot);'],
        ]});
});
