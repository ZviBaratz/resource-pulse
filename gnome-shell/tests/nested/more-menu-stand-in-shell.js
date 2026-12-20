// Test tooling for scripts/test-resource-pulse-more-menu-check.sh, never loaded by the extension: a stand-in for the
// nested GNOME Shell that scripts/resource-pulse-more-menu-check.sh asks. It holds the parts of the extension that
// more-menu-check.js reads (the layer's "+N more" lines, its one menu, Sessions' rows, Connections' forms), a virtual
// pointer and keyboard whose events act on a small model of the menu, and it answers an Eval as the shell does.
//
// Usage: gjs -m more-menu-stand-in-shell.js <run directory> <checkout> <monitor size or "default"> <faults as JSON>
// One process a run, started, asked and ended by more-menu-stand-in-nested.sh: a line on <run directory>/requests asks
// for the code in request.js, or says "quit"; the answer is reply.txt, and its status one line on replies.
//
// Where things stand comes from the checkout's own pure modules, at GNOME's default lengths, for the fixture the run
// serves at that moment: the cockpit's composition (lib/cockpitComposition.js), Sessions' rows and "+N more" lines
// (lib/sessionsFlow.js), and how many mounts Connections names (lib/connectionsFit.js).
//
// The menu as the extension has it: a press outside the open menu closes it, and that press and its release reach
// nothing else, so the line's next click opens it again, however soon. Its height is held to the room on the larger
// side of its line; it stands below the line where it fits, else above. It stays where it opened while its line moves.
//
// Where it is kinder than a real shell:
// - The clock is simulated: the timers an Eval sets, and those they set, run at once, in their order, before its
//   answer. So a sequence is always over when it is asked for, and the check never reads one that still runs.
// - A pointer or key event acts at once, so no read of a sequence comes before the shell handled the press ahead of it:
//   a fault that leaves the menu as it was stands in for that.
//
// The faults, each a way the menu, the shell or the machine can misbehave:
//   neverOpens                    a click on a line opens nothing
//   opensWithNoGrab               the open menu holds no grab of the shell
//   listsTooFew                   the menu leaves out the last one its line stands for
//   listsWrongNames               the menu lists as many as its line stands for, under other names
//   opensAnotherLinesMenu         the menu that opens is another line's
//   menuShownAs: {<field>: ...}   these fields of the open menu's actor, in place of its own: mapped, opacity, height
//   menuTallerThanWorkArea        the menu is taller than the work area, and on the monitor
//   menuHasNoScrolledView         the menu holds no scrolled view
//   menuClosesItselfAfterEvals: <n>   the menu closes by itself <n> Evals after the one that opened it
//   menuClosesAsPointerMoves      the menu closes by itself as the pointer moves, before any press
//   menuOpensItself: {atEval, closesAgainAfterEvals?}   a menu opens by itself at that Eval, counted from 1, none open
//                                 before it, and may then close by itself again
//   menuReopensItself: {close, afterEvals, closesAgainAfterEvals?}   the menu of the <close>th close, counted from 1,
//                                 opens again by itself, that many Evals later, and may then close by itself again
//   grabReturnsItself: {close, afterEvals}   the shell is modal again, that many Evals after the <close>th close
//   releaseReopens                the closing press's release reaches the line and opens the menu again
//   keepsGrab                     a close leaves the shell modal
//   keepsStageGrab, keepsActionMode   a close leaves the stage grabbed, or the action mode that of a menu
//   leaksGrabAtQuickReopen        an open within a second of a closing press takes one grab too many
//   escIgnored                    Esc leaves the menu open
//   pressDoesNotClose             a press on the menu's own line leaves it open
//   swallowsClickAfterClosingPress   the line's next click within a second of its closing press opens nothing
//   closingPressMissesLine        a press while a menu is open lands beside the line, as the shell picks it
//   secondPressMissesLine         a press within a second of one that closed a menu lands beside the line
//   longMenuBelow                 the menu's height is held to the work area alone, and it always stands below its line
//   longMenuDoesNotScroll         a wheel over the menu moves nothing
//   menuOverTopBar                a menu above its line stands the top bar's height too high
//   movedLineHides                a fixture served while a menu is open hides that menu's line, which closes the menu
//   movedLineStays                while a menu is open, every line stays where it stood when the menu opened
//   formChangesOnMove             a fixture served while a menu is open changes the form Connections reports
//   closeHidesLine                a close hides the menu's line until another fixture is served
//   closeDisarmsLine              a close leaves the menu's line with no click to take, as long
//   hoverNeverShows               nothing of the layer shows the hover
//   ignoresServedFixture          the cockpit goes on drawing the fixture the run started with
//   ignoresFixturePutBack         the cockpit goes on drawing a changed fixture once the first one is back
//   startsInOverview              the overview is open, and holds the grab, until it is asked to hide
//   startsWithWindow, startsGrabbed   a window is open, or the shell is modal, all along
//   extensionState: <n>           the extension's state, in place of 1 (active)
//   changesLateEvals: <n>         a lone click on a line, or Esc, does what it does to the menu <n> Evals later
//   mountsLateEvals: <n>          Connections has no mount for the first <n> Evals
//   layoutLateEvals: <n>          a menu has no place on the stage until <n> Evals after the one that opened it
//   fadesInForEvals: <n>          a menu is wholly transparent until <n> Evals after the one that opened it
//   timerLagMs: <ms>              each timer runs that much later than it was due
//   lateTimer: {number, lagMs}    only that timer of an Eval does, counted from 1
//   evalsFailAfter: <n>           every Eval after the first <n> fails
//   losesRequests: {<request>: <n>}   the Eval that makes such a request for the <n>th time fails, and no other of it
//   terminatesAtEval: <n>         asks more-menu-stand-in-nested.sh, at that Eval, to send the check a TERM
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import System from 'system';

const [runDirectory, checkoutPath, monitorSize, faultsText] = System.programArgs;
const faults = JSON.parse(faultsText);
const EXTENSION_LIB_PATH = `${checkoutPath}/gnome-shell/extensions/resource-pulse@zvibaratz.github.io/lib`;
const importLibrary = name => import(GLib.filename_to_uri(`${EXTENSION_LIB_PATH}/${name}.js`, null));
const {cockpitComposition} = await importLibrary('cockpitComposition');
const {sessionsColumnCountAtMoment} = await importLibrary('keptCockpitComposition');
const {sessionsFlow, DEFAULT_SESSIONS_TILE_LENGTHS} = await importLibrary('sessionsFlow');
const {sessionGroupKeyOf, SESSION_GROUP_ORDER} = await importLibrary('sessionOrder');
const {connectionsListHeightsPx, listMountCountThatFits, lineMountCountThatFits} =
    await importLibrary('connectionsFit');

const FIXTURE_FILE_NAME = faults.ignoresServedFixture ? 'cockpit-fixture.start.json' : 'cockpit-fixture.json';
const FIXTURE_PATH = `${runDirectory}/state/${FIXTURE_FILE_NAME}`;
const START_FIXTURE_PATH = `${runDirectory}/state/cockpit-fixture.start.json`;
/** The call the code of an Eval ends in: its request is the first group. */
const REQUEST_CALL_PATTERN = /resourcePulseMoreMenuCheck\('([a-z-]+)', .*\);\s*$/;
const TERMINATE_MARK_PATH = `${runDirectory}/state/terminate-the-check`;
const DEFAULT_MONITOR_SIZE = '3072x1920';
const stageSize = monitorSize === 'default' ? DEFAULT_MONITOR_SIZE : monitorSize;
const [stageWidth, stageHeight] = stageSize.split('x').map(Number);
const TOP_BAR_PX = 32;
const WORK_AREA = {x: 0, y: TOP_BAR_PX, width: stageWidth, height: stageHeight - TOP_BAR_PX};
const ACTIVE_STATE = 1;
const NORMAL_WINDOW_TYPE = 0;
const USEC_PER_MS = 1000;
const PAUSE_BETWEEN_EVALS_USEC = 1_000_000;

const MENU_ROW_PX = 30;
const MENU_WIDTH_PX = 300;
/** The menu's padding and arrow, over its rows. */
const MENU_CHROME_PX = 16;
/** The menu's margins above and below, left out of the room it may take. */
const MENU_MARGINS_PX = 8;
/** How soon after a closing press a click is swallowed, or a press misses, with the faults that do that. */
const SOON_AFTER_CLOSING_PRESS_MS = 1000;

const TILE_INSET_PX = 8;
const CONTENT_INSET_PX = 16;
const LINE_FORM_TOP_INSET_PX = 20;
const LINE_ITEM_HEIGHT_PX = 18;
const LINE_LINK_WIDTH_PX = 100;
const LINE_GAP_PX = 16;
const LINE_MORE_WIDTH_PX = 60;
const LINE_CHARACTER_WIDTH_PX = 7;
const LINE_MOUNT_PADDING_PX = 20;
const LINE_LINK_COUNT = 3;
const MOUNT_LINE_SLOT_COUNT = 8;
const LINK_ROWS_ABOVE_MOUNTS = 3;
const NO_RECT = {x: 0, y: 0, width: 0, height: 0};
const OPAQUE = 255;

// What lasts from one Eval to the next.
const state = {
    evalCount: 0, clockUsec: 1_000_000_000, timers: [], timerNumber: 0, pointer: {x: 0, y: 0},
    isOverviewVisible: Boolean(faults.startsInOverview),
    /** How many grabs the shell holds, as Main.modalCount. */
    modalCount: faults.startsInOverview || faults.startsGrabbed ? 1 : 0,
    isStageGrabKept: false, isActionModeKept: false,
    /** How many times each request of losesRequests was made. */
    lossyRequestCounts: {},
    /** Every close, in order: the menu closed and the Eval's number. */
    closes: [],
    /** What a click or Esc has still to do to the menu, and at which Eval (changesLateEvals). */
    lateChange: null,
    /** The last fixture drawn that is not the one the run started with. */
    changedFixtureText: null,
    /** The open menu: {key, names, rect, scrollValue, fixtureTextAtOpen, openedAtEval, closesItselfAfterEvals}. */
    menu: null,
    /** The line of the last menu an Eval read. */
    menuLineActor: null,
    /** The press whose release has not come: {key: <its line's, or null>, isGrabbed}. */
    press: null, isPressMissingLine: false, lastClosingPress: null,
    /** A line a fault hides, or takes the click from, while the fixture stays the same: {key, fixtureText}. */
    spoiltLine: null,
};
/** What the Eval under way sees: the fixture's text and the cockpit laid out for it (layOutCockpit). */
let scene = null;

const readText = path => new TextDecoder().decode(GLib.file_get_contents(path)[1]);
const contains = (rect, {x, y}) => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;

/**
 * A stand-in for an actor.
 *
 * @param {object} rect - Where it is on the stage.
 * @param {object} [extra] - Fields of its own.
 * @returns {object} The actor.
 */
function actorOf(rect, extra = {}) {
    const actor = {
        mapped: true, visible: true, opacity: OPAQUE, rect, track_hover: false, has_allocation: () => true,
        get hover() {
            return !faults.hoverNeverShows && contains(rect, state.pointer);
        },
        get_transformed_position: () => [rect.x, rect.y], get_transformed_size: () => [rect.width, rect.height],
        get_parent: () => scene.layer, has_style_class_name: () => false, ...extra,
    };
    actor.contains = other => other === actor;
    return actor;
}

/** A "+N more" line's actor: not shown when it stands for none. */
const lineActorOf = (rect, isShown, words, extra = {}) => actorOf(isShown ? rect : NO_RECT,
    {track_hover: true, mapped: isShown, visible: isShown, toString: () => words, ...extra});

/**
 * The Sessions tile as the extension lays it out: its rows and each group's "+N more" line.
 *
 * @param {object} sessionsRect - The tile's rectangle.
 * @param {number} columnCount - How many columns it has.
 * @param {object[]} sessionRows - The sessions served.
 * @param {Object<string, number>} sessionCountByState - How many each group has.
 * @returns {{tile: object, tileRows: object[], lines: object[]}} The tile, its rows and its lines.
 */
function layOutSessions(sessionsRect, columnCount, sessionRows, sessionCountByState) {
    const lengths = DEFAULT_SESSIONS_TILE_LENGTHS;
    const rowsByState = Object.fromEntries(SESSION_GROUP_ORDER.map(group =>
        [group, sessionRows.filter(row => sessionGroupKeyOf(row) === group)]));
    const flow = sessionsFlow({sessionCountByState, columnCount, tileHeightPx: sessionsRect.height});
    const heightPxOf = item => {
        if (item.kind === 'row')
            return lengths.rowHeightPxByState[item.state];
        return item.kind === 'more' ? lengths.moreLineHeightPx : lengths.groupHeadingHeightPx;
    };
    const columnWidthPx = Math.floor(sessionsRect.width / columnCount);
    const tileRows = [];
    const lineByState = {};
    flow.columns.forEach((column, columnIndex) => {
        const x = sessionsRect.x + columnIndex * columnWidthPx + TILE_INSET_PX;
        let y = sessionsRect.y + lengths.aboveColumnsHeightPx;
        for (const item of column) {
            const rect = {x, y, width: columnWidthPx - 2 * TILE_INSET_PX, height: heightPxOf(item)};
            if (item.kind === 'row') {
                const row = rowsByState[item.state][item.indexInGroup];
                const actor = actorOf(rect, {track_hover: true, toString: () => `the row of ${row.name}`});
                tileRows.push({actor, nameLabel: {text: row.name}, _name: {text: row.name}, sessionId: row.id,
                    hoverRow: {tooltipLines: []}, _strip: null, _place: {xPx: rect.x, yPx: rect.y}});
            } else if (item.kind === 'more') {
                lineByState[item.state] = {rect, hiddenCount: item.hiddenCount};
            }
            y += rect.height;
        }
    });
    const moreSlotByState = {};
    const lines = SESSION_GROUP_ORDER.map(group => {
        const line = lineByState[group] ?? null;
        const actor = lineActorOf(line?.rect ?? NO_RECT, line !== null, `Sessions' ${group} "+N more"`);
        moreSlotByState[group] = {actor, label: {text: line === null ? '' : `+${line.hiddenCount} more`},
            hoverRow: {actor, rowAction: line === null ? null : () => {}}};
        const names = rowsByState[group].slice(flow.listedCountByState[group]).map(row => row.name);
        return {key: `sessions:${group}`, actor, names, hoverRow: moreSlotByState[group].hoverRow};
    });
    const tile = actorOf(sessionsRect,
        {_columns: {_moreSlotByState: moreSlotByState, _rowsByState: rowsByState, _rows: tileRows}});
    return {tile, tileRows, lines};
}

/**
 * Where Connections' list names its mounts, and its "+N more" under them.
 *
 * @param {object} tileRect - The tile's rectangle.
 * @param {string[]} mountLabels - The mounts served.
 * @returns {{namedRects: object[], moreRect: object}} The rectangles.
 */
function listMountRects(tileRect, mountLabels) {
    const listHeightsPx = connectionsListHeightsPx(null);
    const namedCount = listMountCountThatFits({tileHeightPx: tileRect.height, listHeightsPx,
        mountCount: mountLabels.length});
    const x = tileRect.x + CONTENT_INSET_PX;
    const width = tileRect.width - 2 * CONTENT_INSET_PX;
    const linksHeightPx = LINK_ROWS_ABOVE_MOUNTS * listHeightsPx.linkRowPx;
    const firstMountY = tileRect.y + listHeightsPx.aboveLinksPx + linksHeightPx + listHeightsPx.ruleBlockPx;
    const yOf = index => firstMountY + index * listHeightsPx.linkRowPx;
    return {
        namedRects: Array.from({length: namedCount},
            (_, index) => ({x, y: yOf(index), width, height: listHeightsPx.linkRowPx})),
        moreRect: {x, y: yOf(namedCount), width, height: listHeightsPx.moreLinePx},
    };
}

/**
 * Where Connections' one line names its mounts, and its "+N more" after them.
 *
 * @param {object} tileRect - The tile's rectangle.
 * @param {string[]} mountLabels - The mounts served.
 * @returns {{namedRects: object[], moreRect: object}} The rectangles.
 */
function lineMountRects(tileRect, mountLabels) {
    const mountWidthsPx = mountLabels.slice(0, MOUNT_LINE_SLOT_COUNT)
        .map(label => label.length * LINE_CHARACTER_WIDTH_PX + LINE_MOUNT_PADDING_PX);
    const namedCount = lineMountCountThatFits({lineWidthPx: tileRect.width - 2 * CONTENT_INSET_PX,
        linkWidthsPx: Array(LINE_LINK_COUNT).fill(LINE_LINK_WIDTH_PX), mountWidthsPx,
        mountCount: mountLabels.length, moreWidthPx: LINE_MORE_WIDTH_PX, gapPx: LINE_GAP_PX});
    const y = tileRect.y + LINE_FORM_TOP_INSET_PX;
    let x = tileRect.x + CONTENT_INSET_PX + LINE_LINK_COUNT * (LINE_LINK_WIDTH_PX + LINE_GAP_PX);
    const namedRects = mountWidthsPx.slice(0, namedCount).map(width => {
        const rect = {x, y, width, height: LINE_ITEM_HEIGHT_PX};
        x += width + LINE_GAP_PX;
        return rect;
    });
    return {namedRects, moreRect: {x, y, width: LINE_MORE_WIDTH_PX, height: LINE_ITEM_HEIGHT_PX}};
}

/**
 * The Connections tile as the extension lays it out, and its "+N more" line.
 *
 * @param {object} tileRect - The tile's rectangle.
 * @param {string} form - The form the composition gives it.
 * @param {string} reportedForm - The form it reports.
 * @param {string[]} mountLabels - The mounts served.
 * @returns {{tile: object, line: object}} The tile and its line.
 */
function layOutConnections(tileRect, form, reportedForm, mountLabels) {
    const {namedRects, moreRect} = (form === 'list' ? listMountRects : lineMountRects)(tileRect, mountLabels);
    const names = mountLabels.slice(namedRects.length);
    const isMoreShown = names.length > 0;
    const actor = lineActorOf(moreRect, isMoreShown, 'Connections\' "+N more"',
        {text: isMoreShown ? `+${names.length} more` : ''});
    const mountSlots = namedRects.map((rect, index) => ({nameLabel: {text: mountLabels[index]},
        hoverRow: {actor: actorOf(rect)}}));
    const moreRow = {actor, rowAction: isMoreShown ? () => {} : null};
    const tile = actorOf(tileRect, {_form: reportedForm, _listMoreRow: moreRow, _lineMoreRow: moreRow,
        _listMountSlots: mountSlots, _lineMountSlots: mountSlots});
    return {tile, line: {key: 'connections', actor, names, hoverRow: moreRow}};
}

/** @returns {string} The form Connections reports: another than its own with formChangesOnMove. */
function reportedFormOf(form, fixtureText) {
    const isMoved = state.menu !== null && fixtureText !== state.menu.fixtureTextAtOpen;
    if (!faults.formChangesOnMove || !isMoved)
        return form;
    return form === 'list' ? 'line' : 'list';
}

/** @returns {string} The fixture the cockpit draws: the one served, or with ignoresFixturePutBack the changed one. */
function drawnFixtureText() {
    const servedText = readText(FIXTURE_PATH);
    if (servedText !== readText(START_FIXTURE_PATH))
        state.changedFixtureText = servedText;
    return faults.ignoresFixturePutBack ? state.changedFixtureText ?? servedText : servedText;
}

/**
 * Lays the cockpit out for the fixture served now: the scene of the Eval under way. With movedLineStays and a menu
 * open, for the fixture it opened on.
 *
 * @returns {object} The scene: {fixtureText, layer, lines, tileRows}.
 */
function layOutCockpit() {
    const fixtureText = drawnFixtureText();
    const isLayoutFrozen = Boolean(faults.movedLineStays) && state.menu !== null;
    const fixture = JSON.parse(isLayoutFrozen ? state.menu.fixtureTextAtOpen : fixtureText);
    const sessionRows = fixture.state.sources.sessions.rows;
    const sessionCountByState = Object.fromEntries(SESSION_GROUP_ORDER.map(group => [group, 0]));
    for (const session of sessionRows)
        sessionCountByState[sessionGroupKeyOf(session)] += 1;
    const placementInputs = {workArea: WORK_AREA, groups: fixture.state.layout.groups};
    const sessionsColumnCount = sessionsColumnCountAtMoment({heldColumnCount: null, sessionCountByState,
        placementInputs}) ?? 1;
    const composition = cockpitComposition({...placementInputs, sessionsColumnCount});
    if (!composition.isDrawn)
        throw new Error(`the stand-in cockpit is not drawn: ${composition.reason}`);
    const tileOf = cardId => composition.tiles.find(tile => tile.cardId === cardId);
    const rectOf = ({x, y, width, height}) => ({x, y, width, height});
    const sessions = layOutSessions(rectOf(tileOf('sessions')), composition.sessions.columnCount, sessionRows,
        sessionCountByState);
    const isMountSourceLate = state.evalCount <= (faults.mountsLateEvals ?? 0);
    const mountLabels = isMountSourceLate ? [] : fixture.state.sources.mounts.rows.map(row => row.label);
    const form = tileOf('connections').connectionsForm;
    const connections = layOutConnections(rectOf(tileOf('connections')), form, reportedFormOf(form, fixtureText),
        mountLabels);
    const {tileRows} = sessions;
    const layer = {
        _moreMenu: {
            get _menu() {
                return state.menu === null ? null : shellMenuOf(state.menu);
            },
        },
        _partsById: new Map([['sessions', sessions.tile], ['connections', connections.tile]]), _tooltip: null,
        contains: actor => actor === layer || tileRows.some(row => row.actor === actor),
    };
    return {fixtureText, layer, lines: [...sessions.lines, connections.line], tileRows};
}

/** Closes the open menu, and gives its grab back. */
function closeMenu() {
    if (faults.closeHidesLine || faults.closeDisarmsLine)
        state.spoiltLine = {key: state.menu.key, fixtureText: scene.fixtureText};
    state.closes.push({menu: state.menu, evalNumber: state.evalCount});
    state.menu = null;
    if (!faults.keepsGrab && !faults.opensWithNoGrab)
        state.modalCount -= 1;
    state.isStageGrabKept = Boolean(faults.keepsStageGrab);
    state.isActionModeKept = Boolean(faults.keepsActionMode);
}

/** With menuOpensItself, opens the menu of the cockpit's first line that has one, at its Eval. */
function openMenuByItself() {
    if (state.evalCount !== faults.menuOpensItself?.atEval || state.menu !== null)
        return;
    const line = scene.lines.find(({names}) => names.length > 0);
    state.menu = {key: line.key, names: line.names, scrollValue: 0,
        rect: menuRectFor(line.actor.rect, line.names.length), fixtureTextAtOpen: scene.fixtureText,
        openedAtEval: state.evalCount,
        closesItselfAfterEvals: faults.menuOpensItself.closesAgainAfterEvals ?? Infinity};
    state.modalCount += 1;
}

/** Closes a menu that closes by itself, once it has been open for that long. */
function closeOldMenu() {
    if (state.menu !== null && state.evalCount - state.menu.openedAtEval >= state.menu.closesItselfAfterEvals)
        closeMenu();
}

/** @returns {object|undefined} The close a fault names, at the Eval that fault's afterEvals after it. */
const closeDueNow = fault => state.closes.find(({evalNumber}, index) =>
    index + 1 === fault?.close && evalNumber + fault.afterEvals === state.evalCount);

/** With menuReopensItself or grabReturnsItself, opens the menu of a close again, or takes its grab again. */
function undoClose() {
    const closeToUndo = closeDueNow(faults.menuReopensItself);
    if (closeToUndo !== undefined && state.menu === null) {
        state.menu = {...closeToUndo.menu, openedAtEval: state.evalCount, fixtureTextAtOpen: scene.fixtureText,
            closesItselfAfterEvals: faults.menuReopensItself.closesAgainAfterEvals ?? Infinity};
        state.modalCount += 1;
    }
    if (closeDueNow(faults.grabReturnsItself) !== undefined)
        state.modalCount += 1;
}

/** Hides the line a fault hides, or takes its click, for as long as the fixture stays the one that began on. */
function applySpoiltLine() {
    if (faults.movedLineHides && state.menu !== null && scene.fixtureText !== state.menu.fixtureTextAtOpen) {
        state.spoiltLine = {key: state.menu.key, fixtureText: scene.fixtureText};
        // The line as an earlier Eval found it, which that Eval may have kept: the shell's own actor is one for good.
        if (state.menuLineActor !== null)
            state.menuLineActor.mapped = false;
        closeMenu();
    }
    if (state.spoiltLine === null || state.spoiltLine.fixtureText !== scene.fixtureText)
        return;
    const {actor, hoverRow} = scene.lines.find(line => line.key === state.spoiltLine.key);
    if (faults.closeDisarmsLine) {
        hoverRow.rowAction = null;
        return;
    }
    actor.mapped = false;
    actor.visible = false;
}

/** @returns {object|null} The "+N more" line at a point. */
const lineAt = point => scene.lines.find(({actor, names}) => actor.mapped && names.length > 0 &&
    contains(actor.rect, point)) ?? null;

/** @returns {object} Where a menu stands at its open, for its line and its rows. */
function menuRectFor(lineRect, rowCount) {
    if (faults.menuTallerThanWorkArea)
        return {x: lineRect.x, y: 0, width: MENU_WIDTH_PX, height: WORK_AREA.height + TOP_BAR_PX / 2};
    const areaBottomPx = WORK_AREA.y + WORK_AREA.height;
    const lineBottomPx = lineRect.y + lineRect.height;
    const roomBelowPx = areaBottomPx - lineBottomPx;
    const roomAbovePx = lineRect.y - WORK_AREA.y;
    const mostHeightPx = (faults.longMenuBelow ? WORK_AREA.height : Math.max(roomBelowPx, roomAbovePx - 1)) -
        MENU_MARGINS_PX;
    const height = Math.min(rowCount * MENU_ROW_PX + MENU_CHROME_PX, mostHeightPx);
    const isBelow = lineBottomPx + height <= areaBottomPx || height >= roomAbovePx || Boolean(faults.longMenuBelow);
    const topAbovePx = lineRect.y - height - (faults.menuOverTopBar ? TOP_BAR_PX : 0);
    return {x: Math.min(lineRect.x, stageWidth - MENU_WIDTH_PX), y: isBelow ? lineBottomPx : topAbovePx,
        width: MENU_WIDTH_PX, height};
}

/** @returns {string[]} What a line's menu lists: the names it stands for, unless a fault has it otherwise. */
function listedNames(names) {
    if (faults.listsWrongNames)
        return names.map(name => `not ${name}`);
    return faults.listsTooFew ? names.slice(0, -1) : names;
}

/** Changes the menu as a lone click or Esc does: at once, or with changesLateEvals at a later Eval. */
function changeMenu(change) {
    if (faults.changesLateEvals === undefined)
        change();
    else
        state.lateChange = {change, evalNumber: state.evalCount + faults.changesLateEvals};
}

/** With changesLateEvals, makes the change that is due. */
function makeLateChange() {
    if (state.evalCount !== state.lateChange?.evalNumber)
        return;
    state.lateChange.change();
    state.lateChange = null;
}

/** A click on a line opens its menu in place of any menu open, unless a fault has it otherwise. */
function openMenu(line, timeMs) {
    const closingPress = state.lastClosingPress;
    const isQuickReopen = closingPress?.key === line.key &&
        timeMs - closingPress.timeMs <= SOON_AFTER_CLOSING_PRESS_MS;
    state.lastClosingPress = null;
    if ((isQuickReopen && faults.swallowsClickAfterClosingPress) || faults.neverOpens)
        return;
    const showMenu = () => {
        if (state.menu !== null)
            closeMenu();
        state.menu = {key: line.key, names: listedNames(line.names), scrollValue: 0,
            rect: menuRectFor(line.actor.rect, line.names.length), fixtureTextAtOpen: scene.fixtureText,
            openedAtEval: state.evalCount, closesItselfAfterEvals: faults.menuClosesItselfAfterEvals ?? Infinity};
        if (!faults.opensWithNoGrab)
            state.modalCount += isQuickReopen && faults.leaksGrabAtQuickReopen ? 2 : 1;
    };
    if (isQuickReopen)
        showMenu();
    else
        changeMenu(showMenu);
}

/** @returns {boolean} Whether a press at a time lands beside the line it is meant for. */
function isPressMissing(timeMs) {
    if (state.menu !== null)
        return Boolean(faults.closingPressMissesLine);
    return Boolean(faults.secondPressMissesLine) && state.lastClosingPress !== null &&
        timeMs - state.lastClosingPress.timeMs < SOON_AFTER_CLOSING_PRESS_MS;
}

/** A press: outside the open menu it closes it, and the grab takes it and its release; else it goes where it lands. */
function onPress(timeMs) {
    state.isPressMissingLine = isPressMissing(timeMs);
    const line = state.isPressMissingLine ? null : lineAt(state.pointer);
    const key = line?.key ?? null;
    const isOnOwnLine = state.menu !== null && key === state.menu.key;
    const isKeptOpen = state.menu === null || contains(state.menu.rect, state.pointer) ||
        (isOnOwnLine && Boolean(faults.pressDoesNotClose));
    if (!isKeptOpen) {
        state.lastClosingPress = {key, timeMs};
        closeMenu();
    }
    state.press = {key, isGrabbed: !isKeptOpen};
}

/** A release: a grabbed press's goes nowhere; a press and a release on one line are a click on it. */
function onRelease(timeMs) {
    const press = state.press ?? {key: null, isGrabbed: false};
    state.press = null;
    const line = state.isPressMissingLine ? null : lineAt(state.pointer);
    const isClick = line !== null && line.key === press.key;
    if (isClick && (!press.isGrabbed || faults.releaseReopens))
        openMenu(line, timeMs);
}

const virtualPointer = {
    notify_absolute_motion: (_timeUsec, x, y) => {
        state.pointer = {x, y};
        if (faults.menuClosesAsPointerMoves && state.menu !== null)
            closeMenu();
    },
    notify_button: (timeUsec, _button, buttonState) =>
        (buttonState === 'pressed' ? onPress : onRelease)(Math.floor(timeUsec / USEC_PER_MS)),
    notify_discrete_scroll: () => {
        if (state.menu === null || !contains(state.menu.rect, state.pointer) || faults.longMenuDoesNotScroll)
            return;
        const viewHeightPx = state.menu.rect.height - MENU_CHROME_PX;
        const mostScrollPx = Math.max(0, state.menu.names.length * MENU_ROW_PX - viewHeightPx);
        state.menu.scrollValue = Math.min(mostScrollPx, state.menu.scrollValue + MENU_ROW_PX);
    },
};
const virtualKeyboard = {
    notify_keyval: (_timeUsec, keyval, keyState) => {
        if (keyval === 'Escape' && keyState === 'pressed' && state.menu !== null && !faults.escIgnored)
            changeMenu(closeMenu);
    },
};
const clutterSeat = {create_virtual_device: type => (type === 'pointer' ? virtualPointer : virtualKeyboard)};

/** St.ScrollView, as far as the check reads it. */
class StandInScrollView {
    constructor(menu) {
        this.vadjustment = {value: menu.scrollValue, upper: menu.names.length * MENU_ROW_PX,
            page_size: menu.rect.height - MENU_CHROME_PX};
    }
}

/** @returns {object} The open menu's actor, with no place on the stage until it is laid out (layoutLateEvals). */
function menuActorOf(menu) {
    const openForEvals = state.evalCount - menu.openedAtEval;
    const isLaidOut = openForEvals >= (faults.layoutLateEvals ?? 0);
    const {height = menu.rect.height, ...shownAs} = faults.menuShownAs ?? {};
    return actorOf(isLaidOut ? {...menu.rect, height} : NO_RECT, {has_allocation: () => isLaidOut,
        opacity: openForEvals >= (faults.fadesInForEvals ?? 0) ? OPAQUE : 0,
        bin: {get_child: () => (faults.menuHasNoScrolledView ? null : new StandInScrollView(menu))},
        toString: () => 'the open menu', ...shownAs});
}

/** @returns {object} The shell's menu for the open one. */
function shellMenuOf(menu) {
    const rowOf = name => ({reactive: true, get_children: () =>
        [{has_style_class_name: styleClass => styleClass === 'rp-more-menu-name', text: name}]});
    const {actor: sourceActor} = scene.lines.find(line =>
        (line.key === menu.key) !== Boolean(faults.opensAnotherLinesMenu));
    state.menuLineActor = sourceActor;
    return {sourceActor, isOpen: true, actor: menuActorOf(menu),
        _getMenuItems: () => menu.names.map(rowOf)};
}

/** What the shell picks beside a line, with the faults that make a press miss it. */
const BESIDE_LINE_ACTOR = {...actorOf(NO_RECT), toString: () => 'the tile beside the line'};

/** @returns {object|null} The reactive actor the shell picks at a point. */
function actorAt(x, y) {
    if (state.menu !== null && contains(state.menu.rect, {x, y}))
        return menuActorOf(state.menu);
    if (isPressMissing(Math.floor(state.clockUsec / USEC_PER_MS)))
        return BESIDE_LINE_ACTOR;
    const isHit = ({actor}) => actor.mapped && contains(actor.rect, {x, y});
    return (scene.lines.find(isHit) ?? scene.tileRows.find(isHit))?.actor ?? null;
}

const standInImports = {gi: {
    Clutter: {
        InputDeviceType: {POINTER_DEVICE: 'pointer', KEYBOARD_DEVICE: 'keyboard'}, BUTTON_PRIMARY: 1,
        ButtonState: {PRESSED: 'pressed', RELEASED: 'released'}, KEY_Escape: 'Escape',
        KeyState: {PRESSED: 'pressed', RELEASED: 'released'}, ScrollDirection: {DOWN: 'down'},
        ScrollSource: {WHEEL: 'wheel'}, PickMode: {REACTIVE: 'reactive'},
    },
    St: {ScrollView: StandInScrollView},
    Shell: {ActionMode: {NORMAL: 'normal'}},
    Meta: {WindowType: {NORMAL: NORMAL_WINDOW_TYPE}},
}};
const standInMain = {
    extensionManager: {
        lookup: () => ({state: faults.extensionState ?? ACTIVE_STATE, stateObj: {_layer: scene.layer}}),
    },
    get modalCount() {
        return state.modalCount;
    },
    get actionMode() {
        return state.modalCount === 0 && !state.isActionModeKept ? 'normal' : 'popup';
    },
    overview: {
        get visible() {
            return state.isOverviewVisible;
        },
        hide: () => {
            state.isOverviewVisible = false;
            state.modalCount = 0;
        },
    },
    layoutManager: {getWorkAreaForMonitor: () => WORK_AREA,
        monitors: [{x: 0, y: 0, width: stageWidth, height: stageHeight}]},
};
const standInGlobal = {
    get_pointer: () => [state.pointer.x, state.pointer.y, 0],
    stage: {
        width: stageWidth, height: stageHeight,
        context: {get_backend: () => ({get_default_seat: () => clutterSeat})},
        get_grab_actor: () => (state.modalCount === 0 && !state.isStageGrabKept ? null : 'a grab'),
        get_actor_at_pos: (_mode, x, y) => actorAt(x, y),
    },
    display: {list_all_windows: () => (faults.startsWithWindow ? [{get_window_type: () => NORMAL_WINDOW_TYPE}] : [])},
};
const standInGLib = {
    SOURCE_REMOVE: false, PRIORITY_DEFAULT: 0,
    get_monotonic_time: () => state.clockUsec,
    timeout_add: (_priority, delayMs, callback) => state.timers.push({dueUsec: state.clockUsec + delayMs * USEC_PER_MS,
        callback}),
};

/** Runs the timers an Eval set, and those they set, each at its time of the simulated clock, or later by a fault. */
function runTimers() {
    state.timerNumber = 0;
    while (state.timers.length > 0) {
        state.timers.sort((first, second) => first.dueUsec - second.dueUsec);
        const {dueUsec, callback} = state.timers.shift();
        state.timerNumber += 1;
        const isLateOne = state.timerNumber === faults.lateTimer?.number;
        const lagMs = isLateOne ? faults.lateTimer.lagMs : faults.timerLagMs ?? 0;
        state.clockUsec = Math.max(state.clockUsec, dueUsec + lagMs * USEC_PER_MS);
        callback();
    }
}

/** @returns {boolean} Whether an Eval's code is one that losesRequests has fail. */
function isLostRequest(code) {
    const request = REQUEST_CALL_PATTERN.exec(code)?.[1];
    const lostNumber = faults.losesRequests?.[request];
    if (lostNumber === undefined)
        return false;
    state.lossyRequestCounts[request] = (state.lossyRequestCounts[request] ?? 0) + 1;
    return state.lossyRequestCounts[request] === lostNumber;
}

/**
 * Answers one Eval: the code runs as the shell runs it, then its timers.
 *
 * @param {string} code - The code.
 * @returns {Promise<string>} What it returned, as JSON.
 */
async function answerEval(code) {
    state.evalCount += 1;
    if (state.evalCount === faults.terminatesAtEval)
        GLib.file_set_contents(TERMINATE_MARK_PATH, '');
    if (state.evalCount > (faults.evalsFailAfter ?? Infinity))
        throw new Error('the stand-in shell no longer answers');
    if (isLostRequest(code))
        throw new Error('the stand-in shell lost this request');
    scene = layOutCockpit();
    makeLateChange();
    closeOldMenu();
    openMenuByItself();
    undoClose();
    applySpoiltLine();
    // The check's own files and one call, as GNOME Shell's Eval runs them.
    const answer = await new Function('Main', 'global', 'GLib', 'imports', 'code',
        "'use strict'; return eval(code);")(standInMain, standInGlobal, standInGLib, standInImports, code);
    runTimers();
    state.clockUsec += PAUSE_BETWEEN_EVALS_USEC;
    return JSON.stringify(answer);
}

// Both held open for reading and writing, so neither this process nor a request waits for the other end to open.
const openPipe = name => Gio.File.new_for_path(`${runDirectory}/${name}`).open_readwrite(null);
// Each pipe is kept by a name of its own: once nothing holds it, the garbage collector closes it and its streams.
const requestPipe = openPipe('requests');
const replyPipe = openPipe('replies');
const requestLines = new Gio.DataInputStream({base_stream: requestPipe.get_input_stream()});
const replyStream = replyPipe.get_output_stream();
const sendLine = line => replyStream.write_all(new TextEncoder().encode(`${line}\n`), null);

sendLine('ready');
while (requestLines.read_line_utf8(null)[0] === 'eval') {
    let status = 0;
    let reply;
    try {
        reply = await answerEval(readText(`${runDirectory}/request.js`));
    } catch (error) {
        status = 1;
        reply = `the nested shell reported: ${error}\n${error.stack}`;
    }
    GLib.file_set_contents(`${runDirectory}/reply.txt`, reply);
    sendLine(status);
}
