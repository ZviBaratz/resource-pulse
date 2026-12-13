// The Sessions tile's waiting bay in the shell's modules: it fades in as it appears in a live draw, once the tile has
// drawn a state of the source, and shows at once otherwise; each waiting row it shows takes its before-fade look, is
// shown, then fades. The shell modules import St, which plain gjs cannot load, so their methods are read as text and
// compiled onto stand-ins, with the pure modules they call, the real render gate and the real pacing imported for
// real.
import {test, assertEqual} from './harness.js';
import {compiledMethodOf, methodBody, moduleConstantOf, readExtensionFile} from './shellSourceReading.js';
// Read through the namespace, so a missing export fails its row rather than the whole run.
import * as sourceDrawingModule from '../extensions/resource-pulse@zvibaratz.github.io/cockpitSourceDrawing.js';
import * as checksPresenceModule from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksPresence.js';
import {CockpitClientState} from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import {RateLimitedLogger} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';
import {
    FadeLighting, WAITING_BEFORE_FADE_STYLE_CLASS, WAITING_FADE_IN_STYLE_CLASS, waitingLightingOf,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/fadeIn.js';
import {LineKind} from '../extensions/resource-pulse@zvibaratz.github.io/lib/measuredLengths.js';
import {
    hasStateHistories, sessionRowContent, sessionsInGroups, sessionsTileHeader, sessionsTileShortState,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsTileContent.js';
import {WAITING_GROUP_KEY} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionOrder.js';
import {TileRenderGate} from '../extensions/resource-pulse@zvibaratz.github.io/lib/tileRenderGate.js';

const TILE_BASE_SOURCE_FILE = 'cockpitTileBase.js';
const TILE_SOURCE_FILE = 'sessionsTile.js';
const COLUMNS_SOURCE_FILE = 'sessionsTileColumns.js';
const ROW_SOURCE_FILE = 'sessionsTileRow.js';
/** What each draw of a stand-in tile drew: its one line, a list with no bay, or the bay, faded in or at once. */
const Drawn = Object.freeze({
    LINE: 'line', NO_BAY: 'no bay', BAY_FADES_IN: 'bay fades in', BAY_AT_ONCE: 'bay at once',
});
/** A stale source's line, as the cockpit hands it to the tile. */
const STALE_LINE_TEXT = 'no data since 10:02';
/** The line the cockpit hands a tile whose source has no stamp yet: an enable's, before the service first answers. */
const NO_DATA_LINE_TEXT = 'no data';
const LAYER_SOURCE_FILE = 'cockpitLayer.js';
const SESSIONS_CARD_ID = 'sessions';
/** The cockpit client's sources events for the sessions, as it tells them: a read's, and a Changed's. */
const SESSIONS_READ = Object.freeze({type: 'sources', names: [SESSIONS_CARD_ID], cause: 'read'});
const SESSIONS_CHANGED = Object.freeze({type: 'sources', names: [SESSIONS_CARD_ID], cause: 'changed'});
/** A placed tile's placement, as far as its draws read it. */
const PLACEMENT = Object.freeze({columnCount: 1});
/** A row's amber edge and age cell, as the row draws them in each look. */
const EDGE_STYLE_CLASS = 'rp-sessions-wait-edge';
const AGE_STYLE_CLASS = `${LineKind.ROW} rp-sessions-age`;
const WAITING_AGE_STYLE_CLASS = `${LineKind.WAITING_AGE} rp-sessions-waiting-age`;
const EDGE_BEFORE_FADE = `edge: ${EDGE_STYLE_CLASS} ${WAITING_BEFORE_FADE_STYLE_CLASS}`;
const AGE_BEFORE_FADE = `age: ${WAITING_AGE_STYLE_CLASS} ${WAITING_BEFORE_FADE_STYLE_CLASS}`;
const EDGE_FADING_IN = `edge: ${EDGE_STYLE_CLASS} ${WAITING_FADE_IN_STYLE_CLASS}`;
const AGE_FADING_IN = `age: ${WAITING_AGE_STYLE_CLASS} ${WAITING_FADE_IN_STYLE_CLASS}`;
/** The step between a row's draw and its fade's finish, where the columns show it. */
const SHOWN = 'shown';
/** The columns' method that shows one session in a row. */
const SHOW_ROW_DECLARATION = '_showRow(row, session, slotPlace, {hasStripColumn, isBayFadingIn}) {';
/** A row's place in the columns' area. */
const SLOT_PLACE = Object.freeze({xPx: 0, yPx: 0, widthPx: 200, heightPx: 20});

/**
 * A session row as the service lists it, with what the tile's content reads.
 *
 * @param {string} id - Its id, and its name.
 * @param {string} state - Its state.
 * @returns {object} The row.
 */
function sessionRow(id, state) {
    return {
        id, name: id, state, idleSeconds: 60, idleFromProcessAge: false, memoryBytes: 100_000_000,
        stateHistory: null, contextPercent: null,
    };
}

/**
 * A sessions source listing these rows, herdr running.
 *
 * @param {...object} rows - Its rows.
 * @returns {object} The source.
 */
function sessionsListing(...rows) {
    return {herdrRunning: true, rows, totalMemoryBytes: 100_000_000 * rows.length};
}

const NONE_WAITING = sessionsListing(sessionRow('build', 'working'));
const ONE_WAITING = sessionsListing(sessionRow('build', 'working'), sessionRow('review', 'blocked'));
const TWO_WAITING = sessionsListing(
    sessionRow('build', 'working'), sessionRow('review', 'blocked'), sessionRow('deploy', 'blocked'));
const HERDR_NOT_RUNNING = Object.freeze({herdrRunning: false, rows: [], totalMemoryBytes: null});

/**
 * A session row with its waiting facts, as a service that reads need_since lists it.
 *
 * @param {string} id - Its id, and its name.
 * @param {string} state - Its state.
 * @param {boolean} isWaitingOnYou - Whether it waits on you, by herdr's blocked state or by need_since.
 * @returns {object} The row.
 */
function sessionRowWithWaitingFacts(id, state, isWaitingOnYou) {
    return {...sessionRow(id, state), isWaitingOnYou, waitedSeconds: isWaitingOnYou ? 120 : null, ask: null};
}

const NONE_ASKING = sessionsListing(
    sessionRow('build', 'working'), sessionRowWithWaitingFacts('review', 'idle', false));
const ONE_ASKING_IDLE = sessionsListing(
    sessionRow('build', 'working'), sessionRowWithWaitingFacts('review', 'idle', true));
const ONE_ASKING_BLOCKED = sessionsListing(
    sessionRow('build', 'working'), sessionRowWithWaitingFacts('review', 'blocked', true));

/**
 * The tile's own methods that draw a sessions source, and the base's that record and draw its renders, compiled from
 * their files with the pure modules they call. What the header, the counts and the one line show is stood in for.
 *
 * @returns {Object<string, Function>} The methods, by name.
 */
function tileDrawingMethods() {
    const noOp = () => {};
    const scope = {
        DRAWN_AT_ONCE: moduleConstantOf(TILE_BASE_SOURCE_FILE, 'DRAWN_AT_ONCE'),
        WAITING_GROUP_KEY,
        FROZEN_CONTENT_OPACITY: 128, OPAQUE_OPACITY: 255, HEADER_ITEM_GAP_STYLE: '',
        FadeLighting, waitingLightingOf, hasStateHistories, sessionsInGroups, sessionsTileHeader,
        sessionsTileShortState, setLabelText: noOp, setActorOpaque: noOp, showCell: noOp,
    };
    const baseMethod = (declarationLine, parameterNames) =>
        compiledMethodOf(TILE_BASE_SOURCE_FILE, declarationLine, parameterNames, scope);
    const tileMethod = (declarationLine, parameterNames) =>
        compiledMethodOf(TILE_SOURCE_FILE, declarationLine, parameterNames, scope);
    return {
        setFrozen: baseMethod('setFrozen(isFrozen) {', ['isFrozen']),
        _hideTooltipIfAnyRowHovered: baseMethod('_hideTooltipIfAnyRowHovered() {', []),
        _showHoveredRowTooltip: baseMethod('_showHoveredRowTooltip() {', []),
        repaintFrozen: baseMethod('repaintFrozen() {', []),
        _renderUnlessFrozen: baseMethod('_renderUnlessFrozen(render) {', ['render']),
        _recordRender: baseMethod('_recordRender(render, {isUpdate}) {', ['render', '{isUpdate}']),
        _redrawLatestRender: baseMethod('_redrawLatestRender() {', []),
        _onMappedChanged: baseMethod('_onMappedChanged() {', []),
        update: tileMethod('update(sessions, {wasHeld = false} = {}) {', ['sessions', '{wasHeld = false} = {}']),
        showNoData: tileMethod('showNoData(text) {', ['text']),
        _renderSessions: tileMethod('_renderSessions(sessions, {isLiveDraw}) {', ['sessions', '{isLiveDraw}']),
        _bayLightingOf: tileMethod('_bayLightingOf({isBayDrawn, isLiveDraw}) {', ['{isBayDrawn, isLiveDraw}']),
        _renderShortState: tileMethod('_renderShortState({lineText, isCountShown}, {isSourceState}) {',
            ['{lineText, isCountShown}', '{isSourceState}']),
    };
}

/**
 * A stand-in for the Sessions tile, built as the tile builds itself (its fields, then `this.update(null)`), its
 * drawing methods the tile's and the base's own. Each draw is recorded as a Drawn: the columns of a tile not placed
 * list nothing, so a bay is drawn only where the tile is placed. It builds no rows (_buildRowsListedBy does nothing),
 * since its columns only record each draw.
 *
 * @param {object} [state] - The tile's state as it is built.
 * @param {boolean} [state.isPlaced] - It has a placement.
 * @returns {{tile: object, draws: string[]}} The stand-in, and its draws.
 */
function sessionsTileStandIn({isPlaced = true} = {}) {
    const draws = [];
    const tile = {
        _isDestroyed: false, mapped: false, _latestRender: null, _renderGate: new TileRenderGate(),
        _isInteractive: true, _hoverRows: [],
        _contentBox: {opacity: 255}, _countLabel: {}, _totalMemoryLabel: {}, _placement: isPlaced ? PLACEMENT : null,
        _drawnSessions: null, _isBayDrawn: false, _hasDrawnSourceState: false,
        _showHeader: () => {}, _setDataShown: () => {}, _showStateCounts: () => {}, _showTitleWord: () => {},
        _renderNoData: () => draws.push(Drawn.LINE),
        _buildRowsListedBy: () => {},
        _placeColumns(rowsByState, sessionCountByState, hasHistories, {isBayFadingIn}) {
            const isBayListed = this._placement !== null && sessionCountByState.blocked > 0;
            if (isBayFadingIn)
                draws.push(Drawn.BAY_FADES_IN);
            else
                draws.push(isBayListed ? Drawn.BAY_AT_ONCE : Drawn.NO_BAY);
        },
        ...tileDrawingMethods(),
    };
    tile.update(null);
    return {tile, draws};
}

/**
 * Maps or unmaps a stand-in tile, as the stage does.
 *
 * @param {object} tile - The stand-in.
 * @param {boolean} isMapped - Whether it is mapped now.
 * @returns {void}
 */
function setTileMapped(tile, isMapped) {
    tile.mapped = isMapped;
    tile._onMappedChanged();
}

/**
 * What a stand-in tile, built and mapped, draws as it is given these steps.
 *
 * @param {function(object): void} steps - What the tile is given.
 * @returns {string[]} Its draws, the line it draws as it is first mapped included.
 */
function drawsOfMappedTile(steps) {
    const {tile, draws} = sessionsTileStandIn();
    setTileMapped(tile, true);
    steps(tile);
    return draws;
}

test('sessionsTile.js: the waiting bay fades in as it appears in a live draw, after a list with none waiting, the ' +
    'herdr line, or a stale line that hid it; the first state the tile draws shows it at once; a session joining a ' +
    'bay drawn shows at once; and a tile built as the tile is starts with no bay and no state of the source ' +
    'drawn', () => {
    const tileInit = methodBody(readExtensionFile(TILE_SOURCE_FILE), '_init({');
    const indexInInit = statement => tileInit.indexOf(statement);
    assertEqual({
        afterAListWithNoneWaiting: drawsOfMappedTile(tile => {
            tile.update(NONE_WAITING);
            tile.update(ONE_WAITING);
        }),
        afterTheHerdrLine: drawsOfMappedTile(tile => {
            tile.update(HERDR_NOT_RUNNING);
            tile.update(ONE_WAITING);
        }),
        backAfterAStaleLine: drawsOfMappedTile(tile => {
            tile.update(NONE_WAITING);
            tile.update(ONE_WAITING);
            tile.showNoData(STALE_LINE_TEXT);
            tile.update(ONE_WAITING);
        }),
        asTheFirstState: drawsOfMappedTile(tile => tile.update(ONE_WAITING)),
        aSessionJoining: drawsOfMappedTile(tile => {
            tile.update(NONE_WAITING);
            tile.update(ONE_WAITING);
            tile.update(TWO_WAITING);
        }),
        goneAndBack: drawsOfMappedTile(tile => {
            tile.update(NONE_WAITING);
            tile.update(ONE_WAITING);
            tile.update(NONE_WAITING);
            tile.update(ONE_WAITING);
        }),
        builtLikeTheTile: ['this._isBayDrawn = false;', 'this._hasDrawnSourceState = false;'].map(statement =>
            indexInInit(statement) > 0 && indexInInit(statement) < indexInInit('this.update(null);')),
    }, {
        afterAListWithNoneWaiting: [Drawn.LINE, Drawn.NO_BAY, Drawn.BAY_FADES_IN],
        afterTheHerdrLine: [Drawn.LINE, Drawn.LINE, Drawn.BAY_FADES_IN],
        backAfterAStaleLine: [Drawn.LINE, Drawn.NO_BAY, Drawn.BAY_FADES_IN, Drawn.LINE, Drawn.BAY_FADES_IN],
        asTheFirstState: [Drawn.LINE, Drawn.BAY_AT_ONCE],
        aSessionJoining: [Drawn.LINE, Drawn.NO_BAY, Drawn.BAY_FADES_IN, Drawn.BAY_AT_ONCE],
        goneAndBack: [Drawn.LINE, Drawn.NO_BAY, Drawn.BAY_FADES_IN, Drawn.NO_BAY, Drawn.BAY_FADES_IN],
        builtLikeTheTile: [true, true],
    });
});

test('sessionsTile.js: the waiting bay shows at once where its draw is not live: at the reveal of a tile frozen as ' +
    'it appeared, at a frozen repaint, at a placement\'s redraw, and at each opening of the dropdown, which draws ' +
    'the tile frozen then unfreezes it; an update while the dropdown is open fades it in', () => {
    const placedLater = () => {
        const {tile, draws} = sessionsTileStandIn({isPlaced: false});
        setTileMapped(tile, true);
        tile.update(NONE_WAITING);
        tile.update(ONE_WAITING);
        tile._placement = PLACEMENT;
        tile._redrawLatestRender();
        return draws;
    };
    const dropdownOpenings = () => {
        const {tile, draws} = sessionsTileStandIn();
        const open = sessions => {
            setTileMapped(tile, true);
            tile.update(sessions);
            tile.setFrozen(false);
        };
        const close = () => {
            tile.setFrozen(true);
            setTileMapped(tile, false);
        };
        tile.setFrozen(true);
        open(NONE_WAITING);
        close();
        open(ONE_WAITING);
        tile.update(NONE_WAITING);
        tile.update(ONE_WAITING);
        return draws;
    };
    assertEqual({
        revealed: drawsOfMappedTile(tile => {
            tile.update(NONE_WAITING);
            tile.setFrozen(true);
            tile.update(ONE_WAITING);
            tile.setFrozen(false);
        }),
        frozenRepaint: drawsOfMappedTile(tile => {
            tile.update(NONE_WAITING);
            tile.setFrozen(true);
            tile.update(ONE_WAITING);
            tile.repaintFrozen();
        }),
        placedLater: placedLater(),
        dropdownOpenings: dropdownOpenings(),
    }, {
        revealed: [Drawn.LINE, Drawn.NO_BAY, Drawn.BAY_AT_ONCE],
        frozenRepaint: [Drawn.LINE, Drawn.NO_BAY, Drawn.BAY_AT_ONCE],
        placedLater: [Drawn.LINE, Drawn.NO_BAY, Drawn.NO_BAY, Drawn.BAY_AT_ONCE],
        dropdownOpenings: [
            Drawn.LINE, Drawn.NO_BAY, Drawn.BAY_AT_ONCE, Drawn.NO_BAY, Drawn.BAY_FADES_IN,
        ],
    });
});

test('sessionsTile.js: the waiting bay shows at once in the first list after the "no data" line an enable draws ' +
    'before the service first answers, as in the first state the tile draws: that line, or a stale line drawn ' +
    'before any list, is the drawing\'s, not a state of the source', () =>
    assertEqual({
        afterTheEnablesNoDataLine: drawsOfMappedTile(tile => {
            tile.showNoData(NO_DATA_LINE_TEXT);
            tile.update(ONE_WAITING);
        }),
        afterAStaleLineBeforeAnyList: drawsOfMappedTile(tile => {
            tile.showNoData(STALE_LINE_TEXT);
            tile.update(ONE_WAITING);
        }),
    }, {
        afterTheEnablesNoDataLine: [Drawn.LINE, Drawn.LINE, Drawn.BAY_AT_ONCE],
        afterAStaleLineBeforeAnyList: [Drawn.LINE, Drawn.LINE, Drawn.BAY_AT_ONCE],
    }));

test('sessionsTile.js: the waiting bay fades in, in a live draw, as a session idle to herdr starts waiting on you by ' +
    'need_since alone, as it does for a blocked one', () =>
    assertEqual(drawsOfMappedTile(tile => {
        tile.update(NONE_ASKING);
        tile.update(ONE_ASKING_IDLE);
    }), [Drawn.LINE, Drawn.NO_BAY, Drawn.BAY_FADES_IN]));

test('sessionsTile.js: a session already waiting on you that moves from need_since to herdr\'s blocked state, and ' +
    'back, keeps the waiting bay drawn without fading it again', () =>
    assertEqual(drawsOfMappedTile(tile => {
        tile.update(NONE_ASKING);
        tile.update(ONE_ASKING_IDLE);
        tile.update(ONE_ASKING_BLOCKED);
        tile.update(ONE_ASKING_IDLE);
    }), [Drawn.LINE, Drawn.NO_BAY, Drawn.BAY_FADES_IN, Drawn.BAY_AT_ONCE, Drawn.BAY_AT_ONCE]));

/**
 * A cockpit client stand-in, as the data-card drawing reads it: live, its sessions source fresh and the one it holds
 * now, which a row sets.
 *
 * @param {object} sessions - The sessions source it holds first.
 * @returns {object} The stand-in.
 */
function cockpitClientHolding(sessions) {
    return {
        state: CockpitClientState.LIVE, sessions,
        get sourcesByName() {
            return {sessions: this.sessions};
        },
        sourceFreshness: () => ({isStale: false, shouldPull: false, ageSeconds: 0}),
        pullIfSuspicious: () => Promise.resolve({pulled: false}),
    };
}

/**
 * A stand-in for the cockpit layer drawing one Sessions tile: its _drawTile is the layer's own, its pacing the real
 * one, wired as the layer wires it (a card drawn through _drawTile, told how the pacing draws it).
 *
 * @param {object} tile - The Sessions tile's stand-in.
 * @param {object} cockpitClient - The client's stand-in.
 * @returns {{pacing: object}} The layer's pacing.
 */
function cockpitLayerStandIn(tile, cockpitClient) {
    const layer = {
        _partsById: new Map([[SESSIONS_CARD_ID, tile]]), _cockpitClient: cockpitClient, _pulseClient: null,
        _guardPartDraw: draw => draw(),
        _drawTile: compiledMethodOf(LAYER_SOURCE_FILE, '_drawTile(cardId, {wasHeld = false} = {}) {',
            ['cardId', '{wasHeld = false} = {}'], {
            SNAPSHOT_TILE_DRAWERS_BY_ID: {}, drawCockpitDataCard: sourceDrawingModule.drawCockpitDataCard,
            CHECKS_CARD_ID: checksPresenceModule.CHECKS_CARD_ID,
        }),
    };
    const pacing = new sourceDrawingModule.CockpitSourcePacing({
        cockpitClient, drawnCardIds: () => [SESSIONS_CARD_ID],
        drawCard: (cardId, draw) => layer._drawTile(cardId, draw),
        errorLog: new RateLimitedLogger({nowUsec: () => 0, write: () => {}}), surfaceName: 'the cockpit layer',
        timeouts: {addSeconds: () => 1, remove: () => {}},
    });
    return {pacing};
}

test('cockpitSourceDrawing.js, cockpitLayer.js and sessionsTile.js: what the pacing held while the cockpit was ' +
    'unseen (the overview open) draws the waiting bay at once as the cockpit is seen again, the tile mapped first ' +
    'as the shell shows the window group; a Changed drawn at a Sample while seen still fades it in; and the layer ' +
    'hands its pacing\'s draw on to _drawTile', () => {
    const cockpitClient = cockpitClientHolding(NONE_WAITING);
    const {tile, draws} = sessionsTileStandIn();
    setTileMapped(tile, true);
    const {pacing} = cockpitLayerStandIn(tile, cockpitClient);
    pacing.onCockpitEvent(SESSIONS_READ);
    const beforeTheOverview = [...draws];
    // The overview opens: the cockpit is unseen and the window group, the layer with it, hidden.
    pacing.setSeen(false);
    setTileMapped(tile, false);
    cockpitClient.sessions = ONE_WAITING;
    pacing.onCockpitEvent(SESSIONS_CHANGED);
    // It closes: the window group is shown first, then the cockpit is seen.
    setTileMapped(tile, true);
    pacing.setSeen(true);
    const atTheOverviewsEnd = draws.slice(beforeTheOverview.length);
    cockpitClient.sessions = NONE_WAITING;
    pacing.onCockpitEvent(SESSIONS_READ);
    cockpitClient.sessions = ONE_WAITING;
    pacing.onCockpitEvent(SESSIONS_CHANGED);
    pacing.onSample();
    const layerInit = methodBody(readExtensionFile(LAYER_SOURCE_FILE), '_init(');
    assertEqual({
        beforeTheOverview, atTheOverviewsEnd,
        seenAfterIt: draws.slice(beforeTheOverview.length + atTheOverviewsEnd.length),
        isTheDrawHandedOn: layerInit.includes('drawCard: (cardId, draw) => this._drawTile(cardId, draw)'),
    }, {
        beforeTheOverview: [Drawn.LINE, Drawn.NO_BAY],
        atTheOverviewsEnd: [Drawn.BAY_AT_ONCE],
        seenAfterIt: [Drawn.NO_BAY, Drawn.BAY_FADES_IN],
        isTheDrawHandedOn: true,
    });
});

/**
 * A stand-in for one row, built as the row builds itself (its amber edge and its age cell in their own classes),
 * its methods that draw its waiting the row's own. Each assignment of the edge's or the age's classes is logged.
 *
 * @returns {{row: object, log: string[]}} The stand-in, and its log.
 */
function sessionsRowStandIn() {
    const log = [];
    const loggedActor = (partName, styleClass) => {
        let currentStyleClass = styleClass;
        return {
            opacity: 0,
            get style_class() {
                return currentStyleClass;
            },
            set style_class(nextStyleClass) {
                currentStyleClass = nextStyleClass;
                if (partName !== null)
                    log.push(`${partName}: ${nextStyleClass}`);
            },
        };
    };
    const WaitingLook = moduleConstantOf(ROW_SOURCE_FILE, 'WaitingLook');
    const rowConstant = name => moduleConstantOf(ROW_SOURCE_FILE, name, {LineKind});
    const lookScope = {
        WaitingLook, WAITING_BEFORE_FADE_STYLE_CLASS, WAITING_FADE_IN_STYLE_CLASS,
        WAIT_EDGE_STYLE_CLASS: rowConstant('WAIT_EDGE_STYLE_CLASS'), AGE_STYLE_CLASS: rowConstant('AGE_STYLE_CLASS'),
        WAITING_AGE_STYLE_CLASS: rowConstant('WAITING_AGE_STYLE_CLASS'),
    };
    const scope = {
        WaitingLook,
        WAITING_LOOK_STYLE_CLASSES: moduleConstantOf(ROW_SOURCE_FILE, 'WAITING_LOOK_STYLE_CLASSES', lookScope),
        ROW_STYLE_CLASS: rowConstant('ROW_STYLE_CLASS'),
        WAITING_ROW_STYLE_CLASS: rowConstant('WAITING_ROW_STYLE_CLASS'),
        nextWaitingLook: compiledMethodOf(ROW_SOURCE_FILE, 'function nextWaitingLook(',
            ['shownLook', 'isWaiting', 'isFadingIn'], {WaitingLook}),
        setStyleClassName: compiledMethodOf(ROW_SOURCE_FILE, 'function setStyleClassName(',
            ['actor', 'styleClass'], {}),
        nameStyleClass: () => '',
        setActorOpaque: (actor, isOpaque) => {
            actor.opacity = isOpaque ? 255 : 0;
        },
    };
    const rowMethod = (declarationLine, parameterNames) =>
        compiledMethodOf(ROW_SOURCE_FILE, declarationLine, parameterNames, scope);
    const row = {
        actor: loggedActor(null, scope.ROW_STYLE_CLASS), _name: loggedActor(null, ''),
        _waitEdge: loggedActor('edge', EDGE_STYLE_CLASS), _age: loggedActor('age', AGE_STYLE_CLASS),
        _waitingLook: WaitingLook.NONE, _showAgeCell: () => {},
        _showWaiting: rowMethod('_showWaiting(isWaiting, hasStripColumn, isFadingIn) {',
            ['isWaiting', 'hasStripColumn', 'isFadingIn']),
        finishFadeIn: rowMethod('finishFadeIn() {', []),
        _showWaitingLook: rowMethod('_showWaitingLook() {', []),
    };
    return {row, log};
}

/**
 * What a row's edge and age are given as it draws a session, is shown, and finishes its fade.
 *
 * @param {object} row - The stand-in row.
 * @param {string[]} log - Its log.
 * @param {{isWaiting: boolean, isFadingIn: boolean}} session - Whether the session waits, and whether the row fades.
 * @returns {string[]} The assignments, with SHOWN where the columns show the row.
 */
function rowDrawn(row, log, {isWaiting, isFadingIn}) {
    const loggedBefore = log.length;
    row._showWaiting(isWaiting, true, isFadingIn);
    log.push(SHOWN);
    row.finishFadeIn();
    return log.slice(loggedBefore);
}

test('sessionsTileRow.js: a waiting row of a bay fading in gives its amber edge and its age cell their before-fade ' +
    'class, and only once it is shown their fading class, which it keeps for a new session waiting in it; lit at ' +
    'once, it takes the waiting age alone; a row lit already fades with its bay; and one that stops waiting drops ' +
    'both classes at once', () => {
    const fading = sessionsRowStandIn();
    const lit = sessionsRowStandIn();
    assertEqual({
        fadesIn: rowDrawn(fading.row, fading.log, {isWaiting: true, isFadingIn: true}),
        aNewSessionWaitingInIt: rowDrawn(fading.row, fading.log, {isWaiting: true, isFadingIn: false}),
        edgeShown: fading.row._waitEdge.opacity,
        stopsWaiting: rowDrawn(fading.row, fading.log, {isWaiting: false, isFadingIn: false}),
        edgeHidden: fading.row._waitEdge.opacity,
        litAtOnce: rowDrawn(lit.row, lit.log, {isWaiting: true, isFadingIn: false}),
        litFadesWithItsBay: rowDrawn(lit.row, lit.log, {isWaiting: true, isFadingIn: true}),
    }, {
        fadesIn: [EDGE_BEFORE_FADE, AGE_BEFORE_FADE, SHOWN, EDGE_FADING_IN, AGE_FADING_IN],
        aNewSessionWaitingInIt: [SHOWN],
        edgeShown: 255,
        stopsWaiting: [`edge: ${EDGE_STYLE_CLASS}`, `age: ${AGE_STYLE_CLASS}`, SHOWN],
        edgeHidden: 0,
        litAtOnce: [`age: ${WAITING_AGE_STYLE_CLASS}`, SHOWN],
        litFadesWithItsBay: [EDGE_BEFORE_FADE, AGE_BEFORE_FADE, SHOWN, EDGE_FADING_IN, AGE_FADING_IN],
    });
});

test('sessionsTileColumns.js: a row of a bay fading in is drawn before its fade where its session waits, then ' +
    'placed and shown, and only then finishes its fade; any other row is drawn as it is', () => {
    const showRow = compiledMethodOf(COLUMNS_SOURCE_FILE, SHOW_ROW_DECLARATION,
        ['row', 'session', 'slotPlace', '{hasStripColumn, isBayFadingIn}'], {sessionRowContent});
    const stepsOfShowing = (session, isBayFadingIn) => {
        const steps = [];
        const columns = {
            _tile: {
                showHoverRow: () => steps.push(SHOWN), hideTooltipIfHovered: () => steps.push('tooltip hidden'),
            },
        };
        const row = {
            hoverRow: {},
            showSession: (content, hasStripColumn, {isFadingIn}) =>
                steps.push(isFadingIn ? 'drawn before its fade' : 'drawn'),
            setPlace: () => {
                steps.push('placed');
                return false;
            },
            finishFadeIn: () => steps.push('fade finished'),
        };
        showRow.call(columns, row, session, SLOT_PLACE, {hasStripColumn: true, isBayFadingIn});
        return steps;
    };
    assertEqual({
        waitingInABayFadingIn: stepsOfShowing(sessionRow('review', 'blocked'), true),
        workingInABayFadingIn: stepsOfShowing(sessionRow('build', 'working'), true),
        waitingInABayDrawn: stepsOfShowing(sessionRow('review', 'blocked'), false),
    }, {
        waitingInABayFadingIn: ['drawn before its fade', 'placed', SHOWN, 'fade finished'],
        workingInABayFadingIn: ['drawn', 'placed', SHOWN, 'fade finished'],
        waitingInABayDrawn: ['drawn', 'placed', SHOWN, 'fade finished'],
    });
});
