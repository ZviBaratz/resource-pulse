// Rows for the in-shell halves of the nested harness's `check cockpit`, `window` and `pointer` (nested/cockpit-check.js
// and nested/cockpit-layout-check.js, each after nested/cockpit-check-tools.js, which both use; and nested/pointer.js).
// The harness sends each file's text through the nested shell's Eval; here the same text is evaluated under plain gjs,
// in strict mode, with the shell's free names (Main, global, imports, globalThis, Meta, GLib, ExtensionUtils) bound to
// a fake shell that draws the cockpit as the nested fixture lays it out. For each request: the healthy shell answers
// ok; each fault the step exists to catch answers bad, naming it; and a part the request cannot read, or a precondition
// that does not hold, answers could-not-judge, never ok or bad.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {CockpitCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCaptions.js';
import {cockpitComposition} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitComposition.js';
import {DEFAULT_COCKPIT_LENGTHS} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitLayerParts.js';
import {
    captionTooltipLines, laneTooltipLines, moreLineTooltipLines, sessionTooltipLines,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitTooltipLines.js';
import {MORE_LINE_DESTINATION_LINE} from '../extensions/resource-pulse@zvibaratz.github.io/lib/moreMenuEntries.js';
import {MonitorLane} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorLanes.js';
import {MachineCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/machineCaptions.js';
import {sessionsByUrgency} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionOrder.js';
import {
    COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import {
    DROPDOWN_SESSIONS_MOST_HEIGHT_PX, dropdownSessionsLeastHeightPx,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/dropdownSessionsLayout.js';
import {DEFAULT_SESSIONS_TILE_LENGTHS} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsFlow.js';
import {PROBE_WINDOW_APP_ID, replayApps} from './nested/replayGenerator.js';

const NESTED_DIR_URI = GLib.uri_resolve_relative(import.meta.url, './nested/', GLib.UriFlags.NONE);
/** The extension's directory, as the shell's extension object names it (its path): the check imports from it. */
const [EXTENSION_DIR_PATH] = GLib.filename_from_uri(GLib.uri_resolve_relative(import.meta.url,
    '../extensions/resource-pulse@zvibaratz.github.io', GLib.UriFlags.NONE));
const CHECK_FUNCTION_NAME = 'resourcePulseCockpitCheck';
const POINTER_FUNCTION_NAME = 'resourcePulseNestedPointer';
const EXTENSION_UUID = 'resource-pulse@zvibaratz.github.io';
const OK = 'ok';
const BAD = 'bad';
const PENDING = 'pending';
const COULD_NOT_JUDGE = 'could-not-judge';
const OFFSCREEN_REDIRECT = Object.freeze({AUTOMATIC_FOR_OPACITY: 1, ALWAYS: 2});
const EXTENSION_STATE = Object.freeze({ACTIVE: 1, INACTIVE: 2, ERROR: 3});
const WINDOW_TYPE = Object.freeze({NORMAL: 0, DESKTOP: 1});
const SOURCE_REMOVE = false;
const SOURCE_CONTINUE = true;
/** The nested run's one monitor and its work area under the top bar, in stage pixels. */
const MONITOR = Object.freeze({index: 0, x: 0, y: 0, width: 3072, height: 1920});
const WORK_AREA = Object.freeze({x: 0, y: 32, width: 3072, height: 1888});
/**
 * The fixture's layout (the four cards the cockpit draws, and one id it does not, which takes no room), its captions,
 * and the composition the extension keeps for it: the extension's own, of that layout on the work area at the
 * lengths with nothing measured, two columns of Sessions held. The fake layer's tiles and plates stand at its
 * rectangles.
 */
const LAYOUT = Object.freeze({groups: [
    {caption: 'MACHINE', cards: ['system', 'apps', 'connections', 'weather']},
    {caption: 'AGENTS', cards: ['sessions']},
]});
const CAPTIONS = ['MACHINE', 'AGENTS'];
const KNOWN_CARD_IDS = ['system', 'apps', 'connections', 'sessions'];
const UNKNOWN_CARD_IDS = ['weather'];
const HELD_SESSIONS_COLUMN_COUNT = 2;
const COMPOSITION_INPUTS = Object.freeze({
    workArea: WORK_AREA, groups: LAYOUT.groups, sizes: DEFAULT_COCKPIT_LENGTHS.sheet,
    plateLegendWidthsPx: DEFAULT_COCKPIT_LENGTHS.plateLegendWidthsPx, sessionsColumnCount: HELD_SESSIONS_COLUMN_COUNT,
});
const COMPOSITION = cockpitComposition(COMPOSITION_INPUTS);
/** Each tile's rectangle of that composition, by its card id, and each plate's, by its plate id. */
const TILE_RECTS_BY_CARD_ID = Object.freeze(Object.fromEntries(COMPOSITION.tiles.map(
    ({cardId, x, y, width, height}) => [cardId, Object.freeze({x, y, width, height})])));
const PLATE_RECTS_BY_PLATE_ID = Object.freeze(Object.fromEntries(COMPOSITION.plates.map(
    ({groupIndex, x, y, width, height}) => [`plate:${groupIndex}`, Object.freeze({x, y, width, height})])));
/** The cards each group of the layout draws, by its plate's id. */
const GROUP_CARD_IDS_BY_PLATE_ID = Object.freeze({
    'plate:0': ['system', 'apps', 'connections'], 'plate:1': ['sessions'],
});
/** The ids of the layout's caption plates, in its order. */
const PLATE_IDS = Object.freeze(Object.keys(PLATE_RECTS_BY_PLATE_ID));
const COMPOSITION_OPTIONS = Object.freeze({
    expectedCaptions: CAPTIONS, expectedCardIds: KNOWN_CARD_IDS, unknownCardIds: UNKNOWN_CARD_IDS,
});
/** The rows that composition gives each of Heaviest's rankings, and the row slots the tile builds (heaviestTile.js). */
const HEAVIEST_RANKING_ROW_COUNT = COMPOSITION.tiles.find(tile => tile.cardId === 'apps').rankingRowCount;
const HEAVIEST_ROW_SLOT_COUNT = 10;
const SESSION_NAMES = ['alpha-sync', 'beta-docs'];
/** The session the fake layer's Sessions tile lists atop its second column. */
const SECOND_COLUMN_SESSION_NAME = 'gamma-ml';
/** The waiting count the healthy shell's disc shows. */
const FIXTURE_WAITING_COUNT_TEXT = '5';
/** The CPU busy percent the fake's apps card was drawn at; any figure gives the replay's names. */
const APPS_DRAWN_AT_CPU_BUSY_PERCENT = 50;
/** apps-rows' options as the harness reads them from the replay's snapshot: the names of each ranking's entries. */
const REPLAY_APPS = replayApps(APPS_DRAWN_AT_CPU_BUSY_PERCENT);
const REPLAY_APPS_OPTIONS = Object.freeze({
    cpuNames: REPLAY_APPS.cpuRanking.map(entry => entry.name),
    memoryNames: REPLAY_APPS.memoryRanking.map(entry => entry.name),
});
/** Where the v2 card sits with no layer: top right of the work area, as the extension places it. */
const V2_CARD_RIGHT_EDGE_OFFSET_PX = 456;
const V2_CARD_TOP_MARGIN_PX = 24;
const V2_CARD_TOP_RIGHT_RECT = Object.freeze({
    x: WORK_AREA.x + WORK_AREA.width - V2_CARD_RIGHT_EDGE_OFFSET_PX, y: WORK_AREA.y + V2_CARD_TOP_MARGIN_PX,
    width: 416, height: 280,
});
const PROBE_PID = 4242;
const DECOY_PID = 4343;
const WINDOW_SIZE = Object.freeze({width: 320, height: 200});
const DROPDOWN_CARD_WIDTH_PX = 400;
/**
 * The fake dropdown's idle sessions: a list of 1108 px at the default lengths with the others, past the cap, so the
 * fake tile fills its room.
 */
const DROPDOWN_IDLE_SESSION_COUNT = 40;
/**
 * What the fake dropdown's Sessions tile shows, from the top: each group's heading with its count, the rows it lists
 * and its "+N more" line; idle lists none of its 40, so it shows its heading alone.
 */
const DROPDOWN_GROUPS = Object.freeze([
    {state: 'blocked', names: ['alpha-sync']},
    {state: 'working', names: ['beta-docs', 'gamma-ci', 'delta-ui']},
    {state: 'idle', names: Array.from({length: DROPDOWN_IDLE_SESSION_COUNT}, (_, index) => `eta-cli-${index}`)},
]);
/**
 * The fake tile's list with one idle session in place of 40: 289 px at the default lengths (80 above the columns,
 * three headings of 24, a waiting row of 44, three working rows of 24 and an idle one of 21), under its room.
 */
const DROPDOWN_SHORT_LIST_HEIGHT_PX = 289;
/** Each shown item's top in the tile's columns, in the order DROPDOWN_GROUPS gives them. */
const DROPDOWN_ITEM_TOPS_PX = Object.freeze({
    blockedHeading: 10, alphaSyncRow: 40, workingHeading: 70, betaDocsRow: 100, workingMore: 130, idleHeading: 160,
});
/** A state the fake tile shows no heading of: its heading slot is hidden, as the tile hides a slot it does not use. */
const DROPDOWN_HIDDEN_HEADING_STATES = ['done', 'unknown'];
/**
 * The fake open menu's figures: its max-height, the rest of it (its other items and its frame), so the room it leaves
 * the tile is past the cap, which the tile takes; its content's least and natural heights, and the height it is
 * given, which holds the natural.
 */
const DROPDOWN_MENU_MOST_HEIGHT_PX = 1200;
const DROPDOWN_REST_OF_MENU_HEIGHT_PX = 300;
const DROPDOWN_MENU_CONTENT_HEIGHTS_PX = Object.freeze({least: 800, natural: 840, given: 840});
/** The fake menu's content width, the width its content is laid out at. */
const DROPDOWN_MENU_CONTENT_WIDTH_PX = 404;
/**
 * What the fake menu's content adds to its natural height when asked at no width: its captions' line counts a row
 * for each cell there, so its second cell takes a row of its own.
 */
const CAPTIONS_ROW_AT_NO_WIDTH_PX = 28;
/** The caption ids the fake's top bar last handed out (lib/cockpitCaptions.js), as its captions' line shows them. */
const WAITING_CAPTION_ID = 'Waiting on you';
const OFFLINE_CAPTION_ID = 'Offline';
/**
 * The fake captions' line's cells: 7 px a character of their words and 16 px of padding, 22 px high, 6 px apart in a
 * row and between rows, laid out in one row of the menu's content width; a second row starts a cell's height and a
 * gap below the first.
 */
const CAPTION_CELL_CHARACTER_WIDTH_PX = 7;
const CAPTION_CELL_PADDING_PX = 16;
const CAPTION_CELL_HEIGHT_PX = 22;
const CAPTION_CELLS_GAP_PX = 6;
const CAPTIONS_ROW_PITCH_PX = CAPTION_CELL_HEIGHT_PX + CAPTION_CELLS_GAP_PX;
/** Each fake plate's captions, in its cells' order (cockpitCaptionPlate.js _cells): the machine's, the agents'. */
const PLATE_CAPTIONS_BY_PLATE_ID = Object.freeze({
    'plate:0': [MachineCaption.CPU_WAIT, MachineCaption.MEM_WAIT, MachineCaption.IO_WAIT, 'Stale'],
    'plate:1': [CockpitCaption.WAITING, 'Stale'],
});
/** A fake plate's cells: from 80 px in, past its group's caption, 90 px wide and 6 px apart, its full height. */
const PLATE_CELLS_LEFT_PX = 80;
const PLATE_CELL_WIDTH_PX = 90;
const PLATE_CELLS_GAP_PX = 6;
/** The monitor tile's six lanes (monitorTile.js _laneHoverRows, the CPU trace's first): 30 px down, 20 px apart. */
const MONITOR_LANE_COUNT = 6;
const MONITOR_LANES_TOP_PX = 30;
const MONITOR_LANE_PITCH_PX = 20;
const MONITOR_LANE_HEIGHT_PX = 18;
/**
 * The monitor tile's plot areas (monitorTile.js _plotAreaRows: CPU's trace, memory's, "Waiting on"'s), in the tile's
 * left half, each over as many lanes' rows as given: a trace's over its own, "Waiting on"'s over the other four.
 */
const MONITOR_PLOT_AREA_LANE_SPANS = Object.freeze([1, 1, 4]);
/** The Sessions tile's groups, each with a "+N more" line of its own (lib/sessionOrder.js SESSION_GROUP_ORDER). */
const SESSION_GROUP_STATES = Object.freeze(['blocked', 'working', 'done', 'idle', 'unknown']);
/** Where the layer's Sessions tile shows a "+N more" line, below its first column's rows, in its own pixels. */
const MORE_LINE_TOP_PX = 110;
/**
 * The sessions the pointer rows give the cockpit client: the three the layer's Sessions tile lists, two of them
 * waiting, beta-docs the longer; then two idle ones the tile does not list, which a "+2 more" line stands for.
 */
const LISTED_SESSION_ROWS = Object.freeze([
    {id: 'w1:p1', name: 'alpha-sync', paneId: 'p1', state: 'blocked', idleSeconds: 300},
    {id: 'w1:p2', name: 'beta-docs', paneId: 'p2', state: 'blocked', idleSeconds: 900},
    {id: 'w1:p3', name: SECOND_COLUMN_SESSION_NAME, paneId: 'p3', state: 'idle', idleSeconds: 60},
]);
const UNLISTED_SESSION_ROWS = Object.freeze([
    {id: 'w1:p4', name: 'delta-ops', paneId: 'p4', state: 'idle', idleSeconds: 600},
    {id: 'w1:p5', name: 'epsilon-web', paneId: 'p5', state: 'idle', idleSeconds: 120},
]);
/** The session a click on "N waiting on you" goes to: the waiting bay's first, the longest wait. */
const LONGEST_WAITING_SESSION_ID = 'w1:p2';
/**
 * The fake pulse client's latest readings: PSI's avg10 by resource, in percent, the CPU's busy share and its clusters'
 * now, as the CPU lane's tooltip spells them out, and its CPU history's fractions.
 */
const PRESSURE_AVG10_PERCENT = Object.freeze({cpu: 12.4, memory: 0, io: 3});
const CPU_NOW = Object.freeze({cpuBusyPercent: 37, cpuClusters: {performancePercent: 58, efficiencyPercent: 12}});
const CPU_HISTORY_FRACTIONS = Object.freeze([0.1, 0.43, 0.2]);
const LAST_GOOD_CLOCK_LABEL = '10:00';
/** A measurer's lengths whose floor (500 + 5 headings of 24) stands above the cap. */
const TALL_FLOOR_SESSIONS_LENGTHS = Object.freeze({...DEFAULT_SESSIONS_TILE_LENGTHS, aboveColumnsHeightPx: 500});
const OPAQUE = 255;
const TRANSPARENT = 0;
/** Pango.EllipsizeMode as the check reads a label's: NONE for the header's labels, which are never cut. */
const PANGO_ELLIPSIZE_MODE = Object.freeze({NONE: 0, END: 3});
/** The fake tile's header, in stage pixels: inside the tile (x 2600, 400 px wide), as its side padding leaves it. */
const DROPDOWN_HEADER_LEFT_PX = 2610;
const DROPDOWN_HEADER_WIDTH_PX = 380;
const DROPDOWN_HEADER_RIGHT_PX = DROPDOWN_HEADER_LEFT_PX + DROPDOWN_HEADER_WIDTH_PX;
/**
 * The header's own padding at each side (sessionsTile.js HEADER_STYLE, lib/drawingConstants.js
 * SESSION_ROW_PADDING_INLINE_PX): its parts are laid out in what it leaves, and its rule takes it off the header.
 */
const DROPDOWN_HEADER_PADDING_PX = 10;
const DROPDOWN_HEADER_CONTENT_LEFT_PX = DROPDOWN_HEADER_LEFT_PX + DROPDOWN_HEADER_PADDING_PX;
const DROPDOWN_HEADER_CONTENT_RIGHT_PX = DROPDOWN_HEADER_RIGHT_PX - DROPDOWN_HEADER_PADDING_PX;
/**
 * The fake header's parts, from its content's left, each with its text, its width and the gap before it, a margin
 * (lib/drawingConstants.js SESSIONS_TITLE_COUNT_GAP_PX after the word, SESSIONS_HEADER_ITEM_GAP_PX before the counts
 * and the memory), which St counts in a part's natural width and not in its allocation: 352 px in all, inside the 360
 * of the header's content box, which is also the room its rule leaves of its 380.
 */
const DROPDOWN_HEADER_PARTS = Object.freeze([
    {field: '_titleLabel', text: 'Sessions', widthPx: 70, gapPx: 0},
    {field: '_countLabel', text: '42', widthPx: 22, gapPx: 9},
    {field: '_stateCountsBox', text: null, widthPx: 194, gapPx: 12},
    {field: '_totalMemoryLabel', text: '17.9G', widthPx: 33, gapPx: 12},
]);
/** A memory too wide to show with the header's other parts: the header's rule leaves it out. */
const OVERFULL_MEMORY_TEXT = '93132257479.4G';
const OVERFULL_MEMORY_WIDTH_PX = 92;
/** A text size text-scaling sets, larger than the nested shell's first. */
const LARGER_TEXT_SCALING_FACTOR = 1.25;
const INTERFACE_SETTINGS_SCHEMA_ID = 'org.gnome.desktop.interface';
const TEXT_SCALING_FACTOR_KEY = 'text-scaling-factor';
/** nested/cockpit-check.js's: a 1280 x 800 monitor's work area under the top bar, and dropdown-spacer's name. */
const SHORT_WORK_AREA_HEIGHT_PX = 768;
const DROPDOWN_SPACER_NAME = 'resource-pulse-check-dropdown-spacer';
/** A wait short enough for the rows, long enough for the fake's timeouts to look a few times. */
const SHORT_TIMEOUT_MS = 200;
/** Where the fake shell's monotonic clock starts, in µs; a row moves it. */
const FAKE_CLOCK_START_USEC = 1000;
const USEC_PER_MS = 1000;
const MS_PER_SECOND = 1000;
/**
 * cockpit-check.js FALLBACK_EARLIEST_MARGIN_MS: how much sooner than its interval the pacing's fallback can fire, so
 * that a draw with no Sample since the change, sooner than the interval less this, is no fallback's.
 */
const FALLBACK_EARLIEST_MARGIN_MS = 500;
/**
 * cockpit-check.js SAMPLE_OWN_DRAW_MAX_GAP_MS: the most a name can be drawn before the watch counts the Sample that
 * followed for the draw to be that Sample's own.
 */
const SAMPLE_OWN_DRAW_MAX_GAP_MS = 250;
/** The fake pacing's fallback id while one is armed (GLib's are positive). */
const ARMED_FALLBACK_SOURCE_ID = 7;
/** The error the fake shell keeps for an extension whose enable() threw (GNOME 50.1's extension.error). */
const ENABLE_THROWS_ERROR_TEXT = 'TypeError: this._layout is undefined';

/**
 * A file of nested/, read when a row runs.
 *
 * @param {string} fileName - Its name.
 * @returns {string} Its text.
 */
function readNestedFile(fileName) {
    const [filePath] = GLib.filename_from_uri(GLib.uri_resolve_relative(NESTED_DIR_URI, fileName, GLib.UriFlags.NONE));
    const [, contentBytes] = Gio.File.new_for_path(filePath).load_contents(null);
    return new TextDecoder().decode(contentBytes);
}

/** check cockpit's shared file, which the harness sends before the file that holds a request. */
const CHECK_TOOLS_FILE_NAME = 'cockpit-check-tools.js';
/** check cockpit's two files of requests (scripts/resource-pulse-nested.sh COCKPIT_LAYOUT_CHECK_REQUESTS routes). */
const CHECK_FILE_NAMES = Object.freeze(['cockpit-check.js', 'cockpit-layout-check.js']);
/** How an entry of a file's handler table begins: its request, quoted, at the table's indent. */
const HANDLER_ENTRY_INDENT = '\n        ';

/**
 * The file of check cockpit's that holds a request: the one whose handler table has its entry, else cockpit-check.js,
 * which answers a request it does not hold as unknown.
 *
 * @param {string} request - The request.
 * @returns {string} The file's name.
 */
function checkFileOfRequest(request) {
    const handlerEntryStart = `${HANDLER_ENTRY_INDENT}'${request}':`;
    const holdingFileName = CHECK_FILE_NAMES.find(fileName => readNestedFile(fileName).includes(handlerEntryStart));
    return holdingFileName ?? CHECK_FILE_NAMES[0];
}

/** A Clutter actor as the checks read it: a tree, style classes, a stage rectangle, signals, a text. */
class FakeActor {
    constructor({styleClasses = [], rect = {x: 0, y: 0, width: 0, height: 0}, text = '', reactive = false} = {}) {
        this._styleClasses = styleClasses;
        this.rect = {...rect};
        this._text = text;
        this.visible = true;
        this.mapped = true;
        this.reactive = reactive;
        // St.Widget's hover: set by St while a hover-tracked widget has the pointer, false until then.
        this.hover = false;
        this.opacity = OPAQUE;
        this.redirect = 0;
        this._parent = null;
        this._children = [];
        this._handlers = new Map();
        this._nextHandlerId = 1;
    }

    get text() {
        return this._text;
    }

    set text(newText) {
        this._text = newText;
        for (const [signalName, handler] of this._handlers.values()) {
            if (signalName === 'notify::text')
                handler(this);
        }
    }

    get width() {
        return this.rect.width;
    }

    get height() {
        return this.rect.height;
    }

    /**
     * Clutter's preferred width: here its natural width, set or, by default, its width.
     *
     * @param {number} _forHeight - The height it is asked at (any).
     * @returns {number[]} [least, natural], both the natural width.
     */
    get_preferred_width(_forHeight) {
        const naturalWidthPx = this.naturalWidthPx ?? this.rect.width;
        return [naturalWidthPx, naturalWidthPx];
    }

    /**
     * Emits a signal to its handlers, each with this actor first.
     *
     * @param {string} signalName - The signal.
     * @param {...*} signalArguments - What the handlers are given after the actor.
     * @returns {void}
     */
    emit(signalName, ...signalArguments) {
        for (const [handlerSignalName, handler] of [...this._handlers.values()]) {
            if (handlerSignalName === signalName)
                handler(this, ...signalArguments);
        }
    }

    add_child(child) {
        child._parent?.remove_child(child);
        child._parent = this;
        this._children.push(child);
        return child;
    }

    remove_child(child) {
        this._children = this._children.filter(existing => existing !== child);
        child._parent = null;
    }

    get_parent() {
        return this._parent;
    }

    /**
     * Clutter's restacking among siblings: the child is painted right above the sibling, or above every other child
     * when the sibling is null.
     *
     * @param {FakeActor} child - A child of this actor.
     * @param {FakeActor|null} sibling - Another child, or null.
     */
    set_child_above_sibling(child, sibling) {
        this._children = this._children.filter(existing => existing !== child);
        const siblingIndex = sibling === null ? this._children.length - 1 : this._children.indexOf(sibling);
        this._children.splice(siblingIndex + 1, 0, child);
    }

    get_children() {
        return [...this._children];
    }

    has_style_class_name(styleClass) {
        return this._styleClasses.includes(styleClass);
    }

    get_transformed_position() {
        return [this.rect.x, this.rect.y];
    }

    /**
     * Clutter's allocation box: its rect, in its parent's coordinates.
     *
     * @returns {{x1: number, y1: number, x2: number, y2: number}} The box.
     */
    get_allocation_box() {
        const {x, y, width, height} = this.rect;
        return {x1: x, y1: y, x2: x + width, y2: y + height};
    }

    /**
     * St's inline style.
     *
     * @returns {string|null} The style set last, or null before any.
     */
    get_style() {
        return this.style ?? null;
    }

    set_style(style) {
        this.style = style;
    }

    get_transformed_size() {
        return [this.rect.width, this.rect.height];
    }

    get_offscreen_redirect() {
        return this.redirect;
    }

    /**
     * St's theme node, as far as the check compares two: they paint alike when the actor's paintKey (none by default)
     * was the same at both, as a row sets it where a `:hover` rule would restyle the actor.
     *
     * @returns {{paintKey: string|null, paint_equal: function(object): boolean}} The node.
     */
    get_theme_node() {
        const paintKey = this.paintKey ?? null;
        return {paintKey, paint_equal: otherNode => otherNode?.paintKey === paintKey};
    }

    connect(signalName, handler) {
        const handlerId = this._nextHandlerId++;
        this._handlers.set(handlerId, [signalName, handler]);
        return handlerId;
    }

    disconnect(handlerId) {
        this._handlers.delete(handlerId);
    }

    get handlerCount() {
        return this._handlers.size;
    }
}

/** An St.Widget as dropdown-spacer makes one: named, of a fixed height; destroy() takes it out of its parent. */
class FakeStWidget extends FakeActor {
    constructor({name = '', height = 0, reactive = false} = {}) {
        super({rect: {x: 0, y: 0, width: 0, height}, reactive});
        this.name = name;
        this.isDestroyed = false;
    }

    destroy() {
        this.get_parent()?.remove_child(this);
        this.isDestroyed = true;
    }
}

/** A Meta.Window as the checks read and drive it. */
class FakeWindow {
    constructor(display, pid, title) {
        this._display = display;
        this._pid = pid;
        this._title = title;
        this.windowType = WINDOW_TYPE.NORMAL;
        this.minimized = false;
        this.demands_attention = false;
        this.frame = {x: 1000, y: 700, ...WINDOW_SIZE};
        this.isMaximized = false;
        /** The arguments of each maximize() call: Mutter 50.1's meta_window_maximize takes none (Meta-18.typelib). */
        this.maximizeArgumentLists = [];
        this.isMinimizable = true;
        /** Its Wayland app id: the harness's windows are all the probe window's app (probe-window.js). */
        this.appId = PROBE_WINDOW_APP_ID;
    }

    get_pid() {
        return this._pid;
    }

    get_wm_class() {
        return this.appId;
    }

    get_title() {
        return this._title;
    }

    get_window_type() {
        return this.windowType;
    }

    get_frame_rect() {
        return {...this.frame};
    }

    move_frame(_isUserAction, x, y) {
        this.frame = {...this.frame, x, y};
    }

    move_resize_frame(_isUserAction, x, y, width, height) {
        // Mutter moves no maximized window's frame: tile-at-card must unmaximize it first.
        if (!this.isMaximized)
            this.frame = {x, y, width, height};
    }

    is_maximized() {
        return this.isMaximized;
    }

    unmaximize(...unmaximizeArguments) {
        this.unmaximizeArgumentLists ??= [];
        this.unmaximizeArgumentLists.push(unmaximizeArguments);
        this.isMaximized = false;
    }

    minimize() {
        if (!this.isMinimizable)
            return;
        this.minimized = true;
        if (this._display.focus_window === this)
            this._display.focus_window = null;
    }

    unminimize() {
        this.minimized = false;
    }

    maximize(...maximizeArguments) {
        this.maximizeArgumentLists.push(maximizeArguments);
        this.isMaximized = true;
    }
}

/** The pulse and cockpit clients' listeners, as the checks attach to them. */
class FakeListeners {
    constructor() {
        this._listeners = new Map();
        this._nextListenerId = 1;
    }

    add(callback) {
        const listenerId = this._nextListenerId++;
        this._listeners.set(listenerId, callback);
        return listenerId;
    }

    remove(listenerId) {
        this._listeners.delete(listenerId);
    }

    tell(value) {
        [...this._listeners.values()].forEach(listener => listener(value));
    }

    get count() {
        return this._listeners.size;
    }
}

/** The cockpit client: focusSession on its prototype, as the real one has it. */
class FakeCockpitClient {
    constructor() {
        this.state = 'live';
        // The layout it last parsed (cockpitClient.js): the one the layer draws.
        this.layout = LAYOUT;
        // Its sessions source, known and fresh: herdr running and its rows a list, as the service's answer gives it.
        this.sessionsSource = {herdrRunning: true, rows: []};
        this.isSessionsSourceStale = false;
        this._isWatchWanted = true;
        this._isSubscriptionWanted = true;
        this.listeners = new FakeListeners();
        this.focusSessionCalls = 0;
    }

    get sourcesByName() {
        return {sessions: this.sessionsSource};
    }

    sourceFreshness(_sourceName) {
        return {isStale: this.isSessionsSourceStale};
    }

    addListener(callback) {
        return this.listeners.add(callback);
    }

    removeListener(listenerId) {
        this.listeners.remove(listenerId);
    }

    focusSession(_sessionId) {
        this.focusSessionCalls++;
        return Promise.resolve({focused: true});
    }
}

/**
 * A label whose Pango layout is ellipsized or not, as the check reads a ClutterText's.
 *
 * @param {FakeActor} label - The label.
 * @param {boolean} isCut - Whether its text is cut short.
 * @returns {FakeActor} The label.
 */
function setLabelCut(label, isCut) {
    label.clutter_text = {get_layout: () => ({is_ellipsized: () => isCut})};
    return label;
}

/**
 * A slot of the tile's columns, as sessionsTileColumns.js keeps it: its actor, its parts, and the place it was last
 * given; one never shown is hidden, its place unknown.
 *
 * @param {FakeActor} columns - The columns' area.
 * @param {number|null} topPx - Its top in the area, or null for a slot hidden.
 * @param {Object<string, FakeActor>} parts - Its labels, by name, each a child of its actor.
 * @returns {{actor: FakeActor, place: {yPx: number|null}}} The slot.
 */
function makeTileSlot(columns, topPx, parts) {
    const actor = columns.add_child(new FakeActor());
    actor.visible = topPx !== null;
    Object.values(parts).forEach(part => actor.add_child(part));
    return {actor, ...parts, place: {xPx: topPx === null ? null : 0, yPx: topPx}};
}

/**
 * A row of the tile (sessionsTileRow.js): its session id, its actor, its name label, its hover row's tooltip lines,
 * its place and its strip, shown by opacity.
 *
 * @param {FakeActor} columns - The columns' area.
 * @param {{x: number, y: number}} origin - The columns' area's top left, in stage pixels.
 * @param {{name: string, paneId: string, topPx: number, leftPx?: number, isShown?: boolean}} session - What it
 *     shows (its session id is the pane's in window w1), and where: its top, and its column's left (the first
 *     column's unless given).
 * @returns {object} The row.
 */
function makeTileRow(columns, origin, {name, paneId, topPx, leftPx = 0, isShown = true}) {
    const rowRect = {x: origin.x + 10 + leftPx, y: origin.y + topPx, width: 300, height: 24};
    const row = {
        sessionId: `w1:${paneId}`, actor: columns.add_child(new FakeActor({rect: rowRect, reactive: true})),
        _name: setLabelCut(new FakeActor({text: name}), false), hoverRow: {tooltipLines: [name, `pane ${paneId}`]},
        _place: {xPx: leftPx, yPx: topPx}, _strip: new FakeActor(),
    };
    row.actor.visible = isShown;
    row._strip.opacity = TRANSPARENT;
    row.actor.add_child(row._name);
    row.actor.add_child(row._strip);
    return row;
}

/**
 * The dropdown's Sessions tile's class: the methods that hand it a placement or an update are its class's, as
 * sessionsTile.js has them, and each records its call.
 */
class FakeSessionsTile extends FakeActor {
    /**
     * @param {object} params - As FakeActor takes them.
     */
    constructor(params) {
        super(params);
        this.handedCalls = [];
    }

    /**
     * @param {object} layout - The placement.
     * @returns {void}
     */
    setLayout(layout) {
        this.handedCalls.push(['setLayout', layout]);
    }

    /**
     * @param {object} sessions - A sessions source.
     * @returns {void}
     */
    update(sessions) {
        this.handedCalls.push(['update', sessions]);
    }

    /**
     * @param {string} noDataText - What it says in place of its data.
     * @returns {void}
     */
    showNoData(noDataText) {
        this.handedCalls.push(['showNoData', noDataText]);
    }
}

/**
 * A label of the tile's header (sessionsTile.js newWholeLabel): never ellipsized, its text's natural width its
 * allocated width (naturalWidthPx, which a row may change). Its natural width as an actor counts its margin, its gap
 * before it, as St's does; its allocation does not.
 *
 * @param {string} text - Its text.
 * @param {{x: number, y: number, width: number, height: number}} rect - Where it is, in stage pixels.
 * @param {number} [marginLeftPx] - Its gap before it, as a margin.
 * @returns {FakeActor} The label.
 */
function makeWholeLabel(text, rect, marginLeftPx = 0) {
    const label = new FakeActor({text, rect});
    Object.assign(label, {naturalWidthPx: rect.width, margin_left: marginLeftPx, margin_right: 0});
    label.get_preferred_width = _forHeight => {
        const actorNaturalWidthPx = label.naturalWidthPx + label.margin_left + label.margin_right;
        return [actorNaturalWidthPx, actorNaturalWidthPx];
    };
    label.clutter_text = {
        ellipsize: PANGO_ELLIPSIZE_MODE.NONE,
        get_preferred_width: _forHeight => [label.naturalWidthPx, label.naturalWidthPx],
        get_layout: () => ({is_ellipsized: () => false}),
    };
    return label;
}

/**
 * The tile's header as sessionsTile.js builds it, every part shown and inside it (DROPDOWN_HEADER_PARTS): the title's
 * word and count, the state counts' box with one state's count, and the memory; each held in the tile's field.
 *
 * @param {FakeActor} tile - The tile.
 * @param {number} topPx - The header's top, in stage pixels.
 * @returns {void}
 */
function addTileHeader(tile, topPx) {
    const partHeightPx = 24;
    const header = tile.add_child(new FakeActor({rect: {x: DROPDOWN_HEADER_LEFT_PX, y: topPx,
        width: DROPDOWN_HEADER_WIDTH_PX, height: partHeightPx}}));
    // St's content box, from the allocation's size alone, in the header's own coordinates.
    Object.assign(header, {
        get_allocation_box: () => ({x1: header.rect.x, y1: header.rect.y, x2: header.rect.x + header.rect.width,
            y2: header.rect.y + header.rect.height}),
        get_theme_node: () => ({get_content_box: box => ({x1: DROPDOWN_HEADER_PADDING_PX, y1: 0,
            x2: box.x2 - box.x1 - DROPDOWN_HEADER_PADDING_PX, y2: box.y2 - box.y1})}),
    });
    tile._header = header;
    let partLeftPx = DROPDOWN_HEADER_CONTENT_LEFT_PX;
    for (const {field, text, widthPx, gapPx} of DROPDOWN_HEADER_PARTS) {
        partLeftPx += gapPx;
        const rect = {x: partLeftPx, y: topPx, width: widthPx, height: partHeightPx};
        const part = text === null ? new FakeActor({rect}) : makeWholeLabel(text, rect, gapPx);
        if (text === null)
            Object.assign(part, {naturalWidthPx: widthPx + gapPx, margin_left: gapPx, margin_right: 0});
        tile[field] = tile._header.add_child(part);
        partLeftPx += widthPx;
    }
    tile._stateCountsBox.add_child(makeWholeLabel('5', {...tile._stateCountsBox.rect, width: 8}));
}

/**
 * The dropdown's Sessions tile as the checks read it: its render gate, drawn through its own texture, its header, and
 * its columns showing DROPDOWN_GROUPS, one column wide (its labels row's strip axis hidden, no run-on heading shown).
 * Its rows stand in the columns' list out of their shown order (a row stays with its session): beta-docs before
 * alpha-sync, and first a hidden row whose last place is above both.
 *
 * @param {{x: number, y: number}} origin - Its top left, in stage pixels.
 * @returns {FakeActor} The tile, frozen.
 */
function makeSessionsTile(origin) {
    const tile = new FakeSessionsTile({styleClasses: ['rp-tile-surface', 'rp-tile-text'], rect: {...origin,
        width: DROPDOWN_CARD_WIDTH_PX, height: DROPDOWN_SESSIONS_MOST_HEIGHT_PX}});
    tile.redirect = OFFSCREEN_REDIRECT.ALWAYS;
    tile._renderGate = {isFrozen: true};
    addTileHeader(tile, origin.y + 8);
    const columns = tile.add_child(new FakeActor());
    const tops = DROPDOWN_ITEM_TOPS_PX;
    const headingSlot = (state, topPx, countText) => makeTileSlot(columns, topPx, {
        title: setLabelCut(new FakeActor({text: state}), false), count: new FakeActor({text: countText}),
    });
    const moreSlot = (topPx, moreText) => makeTileSlot(columns, topPx, {
        label: setLabelCut(new FakeActor({text: moreText}), false),
    });
    const labelsRow = makeTileSlot(columns, 0, {stripAxis: new FakeActor(), ageLabel: new FakeActor({text: 'idle'}),
        memoryLabel: new FakeActor({text: 'mem'})});
    labelsRow.stripAxis.opacity = TRANSPARENT;
    Object.assign(columns, {
        _headingSlotByState: {
            blocked: headingSlot('blocked', tops.blockedHeading, '1'),
            working: headingSlot('working', tops.workingHeading, '3'),
            idle: headingSlot('idle', tops.idleHeading, String(DROPDOWN_IDLE_SESSION_COUNT)),
            ...Object.fromEntries(DROPDOWN_HIDDEN_HEADING_STATES.map(state => [state, headingSlot(state, null, '')])),
        },
        _moreSlotByState: {working: moreSlot(tops.workingMore, '+2 more'), blocked: moreSlot(null, '')},
        _continuedSlots: [makeTileSlot(columns, null, {label: new FakeActor({text: 'working, continued'})})],
        _labelsRows: [labelsRow],
        _rows: [
            makeTileRow(columns, origin, {name: 'stale-row', paneId: 'p9', topPx: 0, isShown: false}),
            makeTileRow(columns, origin, {name: 'beta-docs', paneId: 'p2', topPx: tops.betaDocsRow}),
            makeTileRow(columns, origin, {name: 'alpha-sync', paneId: 'p1', topPx: tops.alphaSyncRow}),
        ],
    });
    tile._columns = columns;
    return tile;
}

/**
 * The fake dropdown tile's row that shows a name.
 *
 * @param {object} shell - From makeHealthyShell.
 * @param {string} name - The name.
 * @returns {object} The row.
 */
function dropdownTileRow(shell, name) {
    return shell.stateObj._indicator._dropdownSessions._sessionsTile._columns._rows.find(row => row._name.text === name);
}

/**
 * @param {object} shell - From makeHealthyShell.
 * @param {string} cardId - A card id.
 * @returns {FakeActor} The fake layer's tile of that card.
 */
function layerTileOf(shell, cardId) {
    return shell.stateObj._layer._partsById.get(cardId);
}

/**
 * The fake layer's Sessions tile's rows down its first column, in SESSION_NAMES' order.
 *
 * @param {object} shell - From makeHealthyShell.
 * @returns {object[]} The rows.
 */
function layerSessionRows(shell) {
    return layerTileOf(shell, 'sessions')._columns._rows.filter(row => row._place.xPx === 0);
}

/**
 * One ranking of Heaviest, as heaviestTile.js builds it (HEAVIEST_ROW_SLOT_COUNT row slots, each a hover row's actor,
 * a name label in the tile's data box and the row it shows): one shown per entry, up to the rows the layout gives a
 * ranking, the rest hidden and showing no row. A shown row takes a click (its rowId its group key), as every row does
 * where a system monitor is installed.
 *
 * @param {FakeActor} dataBox - The tile's data box.
 * @param {Array<{groupKey: string, name: string}>} entries - The ranking's entries, in order.
 * @returns {{rowSlots: Array<{hoverRow: {actor: FakeActor, rowId: (string|null)}, nameLabel: FakeActor,
 *     row: ({groupKey: string, name: string}|null)}>}} The ranking.
 */
function makeRanking(dataBox, entries) {
    const rowSlots = Array.from({length: HEAVIEST_ROW_SLOT_COUNT}, (_, rowIndex) => {
        const isShown = rowIndex < Math.min(entries.length, HEAVIEST_RANKING_ROW_COUNT);
        const entry = isShown ? entries[rowIndex] : null;
        const rowSlot = {
            hoverRow: {actor: new FakeActor(), rowId: entry?.groupKey ?? null},
            nameLabel: new FakeActor({text: entry?.name ?? ''}),
            row: entry === null ? null : {groupKey: entry.groupKey, name: entry.name},
        };
        rowSlot.hoverRow.actor.visible = isShown;
        rowSlot.hoverRow.actor.add_child(rowSlot.nameLabel);
        dataBox.add_child(rowSlot.hoverRow.actor);
        return rowSlot;
    });
    return {rowSlots};
}

/**
 * One tile of the layer, as cockpitTileBase.js builds every tile: at its rectangle of the composition, drawn through
 * its own texture, unfrozen, with its data box shown and its no-data line hidden.
 *
 * @param {string} cardId - The tile's card id.
 * @returns {FakeActor} The tile.
 */
function makeLayerTile(cardId) {
    const tile = new FakeActor({
        styleClasses: ['rp-tile-surface', 'rp-tile-text'], rect: TILE_RECTS_BY_CARD_ID[cardId],
    });
    tile.redirect = OFFSCREEN_REDIRECT.ALWAYS;
    tile._renderGate = {isFrozen: false};
    tile._noDataLabel = tile.add_child(new FakeActor({text: ''}));
    tile._noDataLabel.visible = false;
    tile._dataBox = tile.add_child(new FakeActor());
    holdComposedForm(tile, COMPOSITION.tiles.find(composedTile => composedTile.cardId === cardId));
    return tile;
}

/**
 * Gives a fake tile the form a composition's tile carries, in the field its own class holds it in: the monitor's
 * last layout (monitorTile.js), Heaviest's rows a ranking (heaviestTile.js), the Connections form
 * (connectionsTile.js), the Sessions tile's placement (sessionsTile.js).
 *
 * @param {FakeActor} tile - The fake tile.
 * @param {object} composedTile - Its tile of a composition.
 * @returns {void}
 */
function holdComposedForm(tile, composedTile) {
    const formHolders = {
        system: () => {
            tile._layout = {form: composedTile.monitorForm};
        },
        apps: () => {
            tile._rankingRowCount = composedTile.rankingRowCount;
        },
        connections: () => {
            tile._form = composedTile.connectionsForm;
        },
        sessions: () => {
            tile._placement = {flowTile: {columnCount: composedTile.columnCount}};
        },
    };
    formHolders[composedTile.cardId]();
}

/**
 * The layer's Sessions tile, in two columns: one row per name down the first, each shown, reactive, with a tooltip and
 * a session id, and one row atop the second column, higher than either, so the first row by its place is the first
 * column's first.
 *
 * @returns {FakeActor} The tile.
 */
function makeLayerSessionsTile() {
    const tile = makeLayerTile('sessions');
    const columns = tile._dataBox.add_child(new FakeActor());
    const origin = TILE_RECTS_BY_CARD_ID.sessions;
    columns._rows = [
        makeTileRow(columns, origin, {name: SECOND_COLUMN_SESSION_NAME, paneId: 'p3', topPx: 10, leftPx: 520}),
        ...SESSION_NAMES.map((name, rowIndex) =>
            makeTileRow(columns, origin, {name, paneId: `p${rowIndex + 1}`, topPx: 40 + rowIndex * 30})),
    ];
    columns._moreSlotByState = makeMoreLines(columns, origin);
    tile._columns = columns;
    return tile;
}

/**
 * A group's caption plate, as cockpitCaptionPlate.js builds it: at its rectangle of the composition, unfrozen, showing
 * its group's caption, then a cell for each of its captions (PLATE_CAPTIONS_BY_PLATE_ID), each taking the pointer, as
 * the layer's interactive state makes it.
 *
 * @param {string} plateId - The plate's id.
 * @param {string} groupCaption - Its group's caption.
 * @returns {FakeActor} The plate.
 */
function makeLayerPlate(plateId, groupCaption) {
    const plate = new FakeActor({
        styleClasses: ['rp-caption-plate', 'rp-tile-text'], rect: PLATE_RECTS_BY_PLATE_ID[plateId],
    });
    plate.redirect = OFFSCREEN_REDIRECT.ALWAYS;
    plate._renderGate = {isFrozen: false};
    const {x, y, height} = PLATE_RECTS_BY_PLATE_ID[plateId];
    plate._groupCaptionLabel = plate.add_child(new FakeActor({
        text: groupCaption, rect: {x: x + 8, y, width: 64, height},
    }));
    const captions = PLATE_CAPTIONS_BY_PLATE_ID[plateId];
    plate._plateCaptions = {groupCaption, captions};
    plate._cells = captions.map((caption, cellIndex) => {
        const cellLeftPx = x + PLATE_CELLS_LEFT_PX + cellIndex * (PLATE_CELL_WIDTH_PX + PLATE_CELLS_GAP_PX);
        const cell = plate.add_child(new FakeActor({
            rect: {x: cellLeftPx, y, width: PLATE_CELL_WIDTH_PX, height}, reactive: true,
        }));
        return {cell, label: cell.add_child(new FakeActor({text: caption.toUpperCase()}))};
    });
    return plate;
}

/**
 * @param {string} plateId - A fake plate's id.
 * @param {string} caption - One of its captions.
 * @returns {{x: number, y: number}} The middle of that caption's cell, in stage pixels.
 */
function plateCellMiddle(plateId, caption) {
    const {x, y, height} = PLATE_RECTS_BY_PLATE_ID[plateId];
    const cellIndex = PLATE_CAPTIONS_BY_PLATE_ID[plateId].indexOf(caption);
    const cellLeftPx = x + PLATE_CELLS_LEFT_PX + cellIndex * (PLATE_CELL_WIDTH_PX + PLATE_CELLS_GAP_PX);
    return {x: cellLeftPx + PLATE_CELL_WIDTH_PX / 2, y: y + height / 2};
}

/**
 * The cell a fake plate shows a caption in.
 *
 * @param {object} shell - From makeHealthyShell.
 * @param {string} plateId - The plate's id.
 * @param {string} caption - One of its captions.
 * @returns {FakeActor} The cell.
 */
function plateCellOf(shell, plateId, caption) {
    const plate = shell.stateObj._layer._partsById.get(plateId);
    return plate._cells[plate._plateCaptions.captions.indexOf(caption)].cell;
}

/**
 * The monitor tile's lanes as monitorTile.js lays them over its tracks, meters and agents strip: a hover row each, in
 * its data box, taking the pointer as the layer's interactive state makes it.
 *
 * @param {FakeActor} tile - The fake monitor tile.
 * @returns {Array<{actor: FakeActor}>} The lanes' hover rows, the CPU trace's first.
 */
function makeMonitorLanes(tile) {
    const {x, y, width} = tile.rect;
    return Array.from({length: MONITOR_LANE_COUNT}, (_, laneIndex) => ({
        actor: tile._dataBox.add_child(new FakeActor({
            rect: {x: x + 10, y: y + MONITOR_LANES_TOP_PX + laneIndex * MONITOR_LANE_PITCH_PX, width: width - 20,
                height: MONITOR_LANE_HEIGHT_PX},
            reactive: true,
        })),
    }));
}

/**
 * The monitor tile's plot areas as monitorTile.js lays them over its plot, where the moment under the pointer shows: a
 * hover row each, in its data box, taking the pointer as the layer's interactive state makes it.
 *
 * @param {FakeActor} tile - The fake monitor tile.
 * @returns {Array<{actor: FakeActor}>} The plot areas' hover rows, the CPU trace's first.
 */
function makeMonitorPlotAreas(tile) {
    const {x, y, width} = tile.rect;
    const plotWidthPx = Math.floor((width - 20) / 2);
    let laneIndex = 0;
    return MONITOR_PLOT_AREA_LANE_SPANS.map(laneSpan => {
        const topPx = y + MONITOR_LANES_TOP_PX + laneIndex * MONITOR_LANE_PITCH_PX;
        laneIndex += laneSpan;
        const heightPx = (laneSpan - 1) * MONITOR_LANE_PITCH_PX + MONITOR_LANE_HEIGHT_PX;
        return {actor: tile._dataBox.add_child(new FakeActor({
            rect: {x: x + 10, y: topPx, width: plotWidthPx, height: heightPx}, reactive: true,
        }))};
    });
}

/**
 * The layer's Sessions tile's "+N more" lines (sessionsTileColumns.js _moreSlotByState), one a group, each hidden,
 * below the first column's rows: its actor, a hover row taking the pointer, and its label.
 *
 * @param {FakeActor} columns - The tile's columns.
 * @param {{x: number, y: number}} origin - The tile's top left, in stage pixels.
 * @returns {Object<string, {actor: FakeActor, label: FakeActor, hoverRow: {actor: FakeActor}}>} The lines, by state.
 */
function makeMoreLines(columns, origin) {
    return Object.fromEntries(SESSION_GROUP_STATES.map(state => {
        const actor = columns.add_child(new FakeActor({
            rect: {x: origin.x + 10, y: origin.y + MORE_LINE_TOP_PX, width: 300, height: 24}, reactive: true,
        }));
        actor.visible = false;
        return [state, {actor, label: actor.add_child(new FakeActor({text: ''})), hoverRow: {actor}}];
    }));
}

/**
 * Shows one group's "+N more" line on the fake layer's Sessions tile, as a draw that lists fewer of its sessions than
 * it has does.
 *
 * @param {object} shell - From makeHealthyShell.
 * @param {string} state - The group's state.
 * @param {number} hiddenCount - How many sessions it stands for.
 * @returns {FakeActor} The line's actor.
 */
function showMoreLine(shell, state, hiddenCount) {
    const moreLine = layerTileOf(shell, 'sessions')._columns._moreSlotByState[state];
    moreLine.actor.visible = true;
    moreLine.label.text = `+${hiddenCount} more`;
    return moreLine.actor;
}

/**
 * Gives the fake cockpit client a sessions source with these rows (each a copy), as the fixture's sessions arrive.
 *
 * @param {object} shell - From makeHealthyShell.
 * @param {Array<object>} [sessionRows] - The rows; the three the tile lists by default.
 * @returns {void}
 */
function giveClientSessions(shell, sessionRows = LISTED_SESSION_ROWS) {
    shell.stateObj._cockpitClient.sessionsSource = {herdrRunning: true, rows: sessionRows.map(row => ({...row}))};
}

/**
 * What lib/keptCockpitComposition.js keeps of the composition: a copy of the composition, and its inputs as it
 * compares them.
 *
 * @returns {object} The kept record.
 */
function makeKeptComposition() {
    return {
        composition: JSON.parse(JSON.stringify(COMPOSITION)), workArea: {...WORK_AREA},
        groupsJson: JSON.stringify(LAYOUT.groups), sizes: DEFAULT_COCKPIT_LENGTHS.sheet, sizesJson: undefined,
        legendsJson: JSON.stringify(DEFAULT_COCKPIT_LENGTHS.plateLegendWidthsPx),
        sessionsColumnCount: HELD_SESSIONS_COLUMN_COUNT,
    };
}

/**
 * Composes the fake's cockpit again, as the extension does when an input changed: for another work area or another
 * count of the Sessions tile's columns held it keeps the extension's own composition of the layout and holds the
 * count. Where that composition draws, each tile and plate stands at its new rectangle holding its new form and the
 * layer is placed by it; where it draws nothing the layer goes and the v2 card is back top right of that work area,
 * the cockpit held back.
 *
 * @param {object} shell - From makeHealthyShell.
 * @param {{workArea?: object, sessionsColumnCount?: number|null}} changed - The inputs that changed.
 * @returns {object} The composition now kept.
 */
function composeFakeAgain(shell, {workArea = WORK_AREA, sessionsColumnCount = HELD_SESSIONS_COLUMN_COUNT}) {
    const {stateObj} = shell;
    const composition = cockpitComposition({...COMPOSITION_INPUTS, workArea, sessionsColumnCount});
    const rectOf = ({x, y, width, height}) => ({x, y, width, height});
    shell.scope.Main.layoutManager.getWorkAreaForMonitor = () => ({...workArea});
    stateObj._heldSessionsColumnCount = sessionsColumnCount;
    stateObj._keptCockpitComposition._kept = {
        ...makeKeptComposition(), composition, workArea: {...workArea}, sessionsColumnCount,
    };
    if (!composition.isDrawn) {
        takeLayerAway(shell);
        stateObj._card.rect = {
            ...V2_CARD_TOP_RIGHT_RECT, x: workArea.x + workArea.width - V2_CARD_RIGHT_EDGE_OFFSET_PX,
            y: workArea.y + V2_CARD_TOP_MARGIN_PX,
        };
        return composition;
    }
    const layer = stateObj._layer;
    layer._placedComposition = composition;
    for (const composedTile of composition.tiles) {
        const tile = layer._partsById.get(composedTile.cardId);
        tile.rect = rectOf(composedTile);
        holdComposedForm(tile, composedTile);
    }
    for (const plate of composition.plates) {
        const plateActor = layer._partsById.get(`plate:${plate.groupIndex}`);
        plateActor.rect = rectOf(plate);
        plateActor._groupCaptionLabel.rect = {x: plate.x + 8, y: plate.y, width: 64, height: plate.height};
    }
    layer.tileRects = () => composition.tiles.map(tile => ({cardId: tile.cardId, rect: rectOf(tile)}));
    layer.plateRects = () => composition.plates
        .map(plate => ({plateId: `plate:${plate.groupIndex}`, rect: rectOf(plate)}));
    return composition;
}

/**
 * A lengths measurer that has read: its last read holds a sheet and the default legends, and its getters, which
 * read St again where that read is stale (cockpitLengthsMeasurer.js), throw, so a check that asks one fails its row.
 *
 * @param {object} sheet - The sheet of its last read.
 * @returns {object} The measurer.
 */
function measurerThatRead(sheet) {
    const failGetter = () => {
        throw new Error("the check asked the measurer's getter, which may read St");
    };
    return {
        _lengths: {sheet, plateLegendWidthsPx: DEFAULT_COCKPIT_LENGTHS.plateLegendWidthsPx},
        get sheet() {
            return failGetter();
        },
        get plateLegendWidthsPx() {
            return failGetter();
        },
    };
}

/**
 * Freezes or shows one part of the fake layer, as its own render gate records it.
 *
 * @param {object} shell - From makeHealthyShell.
 * @param {string} partId - A tile's card id or a plate's id.
 * @param {boolean} isFrozen - Whether it is frozen.
 * @returns {void}
 */
function setPartFrozen(shell, partId, isFrozen) {
    shell.stateObj._layer._partsById.get(partId)._renderGate.isFrozen = isFrozen;
}

/**
 * Takes the layer away as the extension does when the layout can no longer be read (a REMOVE): the layer out of the
 * background group and forgotten, the v2 card put back top right in the background group.
 *
 * @param {object} shell - From makeHealthyShell.
 * @returns {void}
 */
function takeLayerAway(shell) {
    const {stateObj, backgroundGroup} = shell;
    backgroundGroup.remove_child(stateObj._layer);
    stateObj._layer = null;
    backgroundGroup.add_child(stateObj._card);
    stateObj._card.rect = {...V2_CARD_TOP_RIGHT_RECT};
    stateObj._card._repaintPlanner.isFrozen = false;
}

/**
 * A tooltip of the cockpit: shown or not, its label in the given parent.
 *
 * @param {FakeActor} labelParent - Where its label is (the chrome).
 * @returns {{_isShown: boolean, _label: FakeActor}} The tooltip.
 */
function makeTooltip(labelParent) {
    const tooltip = {_isShown: false, _label: labelParent.add_child(new FakeActor({text: ''}))};
    tooltip._label.visible = false;
    return tooltip;
}

/**
 * Builds one enable's worth of the extension's parts into the shell's actor tree: the layer with its four tiles and
 * two plates at their rectangles of the kept composition, the v2 card drawn nowhere and frozen, the measurer's anchor
 * in the uiGroup, the indicator with its dropdown, and both clients.
 *
 * @param {object} shell - The shell being built (its groups exist already).
 * @returns {object} The parts, as the extension's fields hold them.
 */
function buildExtensionParts(shell) {
    const layer = shell.backgroundGroup.add_child(new FakeActor({styleClasses: ['rp-cockpit-layer']}));
    const partsById = new Map();
    for (const cardId of KNOWN_CARD_IDS) {
        const tile = cardId === 'sessions' ? makeLayerSessionsTile() : makeLayerTile(cardId);
        if (cardId === 'apps') {
            tile._cpuColumn = makeRanking(tile._dataBox, REPLAY_APPS.cpuRanking);
            tile._memoryColumn = makeRanking(tile._dataBox, REPLAY_APPS.memoryRanking);
        }
        if (cardId === 'system') {
            tile._laneHoverRows = makeMonitorLanes(tile);
            tile._plotAreaRows = makeMonitorPlotAreas(tile);
        }
        partsById.set(cardId, layer.add_child(tile));
    }
    const plates = LAYOUT.groups.map((group, groupIndex) => {
        const plateId = `plate:${groupIndex}`;
        partsById.set(plateId, layer.add_child(makeLayerPlate(plateId, group.caption)));
        const drawnCardIds = GROUP_CARD_IDS_BY_PLATE_ID[plateId];
        return {plateId, groupIndex, plateCaptions: {groupCaption: group.caption, captions: [], drawnCardIds}};
    });
    const v2Card = new FakeActor({styleClasses: ['rp-compact-card', 'rp-tile-surface']});
    // Held out of sight while the layer is shown: no parent, and frozen (lib/cardRepaint.js CardRepaintPlanner).
    v2Card._repaintPlanner = {isFrozen: true};
    Object.assign(layer, {
        monitorIndex: 0,
        layout: LAYOUT,
        _partsById: partsById,
        _plates: plates,
        _isInteractive: true,
        // The layer's pacing: its one-shot fallback's id, null while none is armed (cockpitSourceDrawing.js).
        _pacing: {_fallbackSourceId: null},
        _tooltip: makeTooltip(shell.uiGroup),
        tileRects: () => KNOWN_CARD_IDS.map(cardId => ({cardId, rect: {...TILE_RECTS_BY_CARD_ID[cardId]}})),
        plateRects: () => plates.map(({plateId}) => ({plateId, rect: {...PLATE_RECTS_BY_PLATE_ID[plateId]}})),
    });
    Object.defineProperty(layer, 'drawnCardIds', {get: () => KNOWN_CARD_IDS.filter(cardId => partsById.has(cardId))});
    const menuActor = shell.uiGroup.add_child(new FakeActor({rect: {x: 2590, y: 32, width: 420,
        height: DROPDOWN_REST_OF_MENU_HEIGHT_PX + DROPDOWN_SESSIONS_MOST_HEIGHT_PX}}));
    const menuContentHeightsPx = {...DROPDOWN_MENU_CONTENT_HEIGHTS_PX};
    Object.assign(menuActor, {
        menuMostHeightPx: DROPDOWN_MENU_MOST_HEIGHT_PX,
        contentHeightsPx: menuContentHeightsPx,
        get_theme_node: () => ({get_max_height: () => menuActor.menuMostHeightPx}),
        bin: {
            get height() {
                return menuContentHeightsPx.given;
            },
            width: DROPDOWN_MENU_CONTENT_WIDTH_PX,
            get_preferred_height: forWidth => {
                const captionsExtraPx = forWidth < 0 ? CAPTIONS_ROW_AT_NO_WIDTH_PX : 0;
                return [menuContentHeightsPx.least, menuContentHeightsPx.natural + captionsExtraPx];
            },
        },
    });
    const cardItem = menuActor.add_child(new FakeActor());
    const sessionsItem = menuActor.add_child(new FakeActor());
    const openResourcesItem = menuActor.add_child(new FakeActor());
    const dropdownCard = cardItem.add_child(new FakeActor({rect: {x: 2600, y: 40, width: DROPDOWN_CARD_WIDTH_PX,
        height: 200}}));
    const dropdownSessionsTile = sessionsItem.add_child(makeSessionsTile({x: 2600, y: 260}));
    const menu = {
        isOpen: false,
        actor: menuActor,
        // The menu's box holds its items; the fake's items are the actor's own children.
        box: menuActor,
        // Whether the stage paints a frame after an open, as it does; a row turns it off.
        paintsFrameAfterOpen: true,
        // GNOME Shell 50.1's PopupMenu.open() (js/ui/popupMenu.js) raises the menu's actor to the top of its parent,
        // Main.uiGroup, on every open: above the top chrome a tooltip's label was added to when it was made. The
        // menu is open before its open-state-changed handlers run, and the cockpit part's places the tile, draws it
        // and unfreezes it (dropdownSessions.js _showLatestSessions); the open's frame comes after.
        open() {
            this.isOpen = true;
            this.actor.get_parent().set_child_above_sibling(this.actor, null);
            dropdownSessionsTile.setLayout({});
            dropdownSessionsTile.update({});
            dropdownSessionsTile._renderGate.isFrozen = false;
            if (this.paintsFrameAfterOpen)
                Promise.resolve().then(() => shell.stage.emit('after-paint'));
        },
        close() {
            this.isOpen = false;
            dropdownSessionsTile._renderGate.isFrozen = true;
        },
        _getMenuItems: () => [cardItem, sessionsItem, openResourcesItem],
    };
    // The dropdown's cockpit part (dropdownSessions.js), as the indicator holds it.
    const dropdownSessions = {
        _sessionsItem: sessionsItem, _sessionsTile: dropdownSessionsTile, _sessionsPacing: {_fallbackSourceId: null},
        _sessionsTooltip: makeTooltip(shell.uiGroup),
    };
    const pulseListeners = new FakeListeners();
    const pulseClient = {
        historyListeners: pulseListeners,
        // Live, with a latest Sample's pressure and a CPU history, as a lane's and a wait's tooltips read them.
        isLive: true,
        lastGoodClockLabel: LAST_GOOD_CLOCK_LABEL,
        latestSnapshot: {pressureAvg10: {...PRESSURE_AVG10_PERCENT}, ...CPU_NOW},
        cpuHistory: {values: () => [...CPU_HISTORY_FRACTIONS]},
        // Whether a Sample comes right after the next listener is added, and a frame after it; a row turns it on.
        isNextSampleComing: false,
        addHistoryListener: callback => {
            const listenerId = pulseListeners.add(callback);
            if (pulseClient.isNextSampleComing) {
                pulseClient.isNextSampleComing = false;
                Promise.resolve().then(() => {
                    callback();
                    Promise.resolve().then(() => shell.stage.emit('after-paint'));
                });
            }
            return listenerId;
        },
        removeHistoryListener: listenerId => pulseListeners.remove(listenerId),
    };
    const indicator = {
        menu, _dropdownSessions: dropdownSessions, _dropdownCard: dropdownCard, _openResourcesItem: openResourcesItem,
        // The top bar's client (the extension's), and the captions it last handed out, as its line shows them.
        _client: pulseClient, _litCaptions: {captions: [WAITING_CAPTION_ID, OFFLINE_CAPTION_ID]},
        get litCaptions() {
            return this._litCaptions;
        },
        // The tooltip its captions' line shows a hovered caption's lines in (indicator.js _captionsTooltip).
        _captionsTooltip: makeTooltip(shell.uiGroup),
        // The top bar's own hover label, in the top chrome as indicator.js adds it.
        _hoverLabel: shell.uiGroup.add_child(new FakeActor({styleClasses: ['resource-pulse-hover-label']})),
        // The mark with the fixture's waiting count on its disc, and the dropdown's line led by its cell.
        _machineMark: makeMachineMark(FIXTURE_WAITING_COUNT_TEXT),
        _captionsRow: makeCaptionsRow([`${FIXTURE_WAITING_COUNT_TEXT} WAITING ON YOU`, 'OFFLINE']),
    };
    const kept = makeKeptComposition();
    // The layer keeps the composition it was last placed by (cockpitLayer.js placeComposition): the one kept.
    layer._placedComposition = kept.composition;
    return {
        _layer: layer, _card: v2Card, _client: pulseClient, _cockpitClient: new FakeCockpitClient(),
        _indicator: indicator, _isAnyPartVisible: true, _visiblePartIds: [...KNOWN_CARD_IDS, ...PLATE_IDS],
        _lengthsMeasurer: null,
        // The actor the measurer builds its labels under, in the uiGroup; it carries no class.
        _lengthsAnchor: shell.uiGroup.add_child(new FakeActor()),
        _keptCockpitComposition: {_kept: kept},
        _heldSessionsColumnCount: HELD_SESSIONS_COLUMN_COUNT,
        // How often that count was decided, and at which moment last (extension.js): once, as the layer was laid out.
        _sessionsColumnCountDecisions: {count: 1, lastMomentName: 'laid-out'},
        _isCockpitSeen: true,
        _displayConfigState: [1, [[['Virtual-1', 'MetaVendor', 'MetaVirtualMonitor', '0x1'], [], {}]],
            [[0, 0, 1, 0, true, [['Virtual-1', 'MetaVendor', 'MetaVirtualMonitor', '0x1']], {}]], {}],
    };
}

/**
 * The top bar's mark as machineMark.js builds it: the disc shown with a count, the ring hidden.
 *
 * @param {string} countText - The disc's count.
 * @returns {object} The mark's parts check cockpit reads.
 */
function makeMachineMark(countText) {
    const ring = new FakeActor();
    ring.visible = false;
    return {_ring: ring, _disc: new FakeActor(), _countLabel: new FakeActor({text: countText})};
}

/**
 * The dropdown's caption line as machineCaptionsRow.js builds it: one cell a caption, each holding its words' label,
 * laid out in one row of the menu's content width.
 *
 * @param {string[]} cellWords - Each cell's words, in order.
 * @returns {FakeActor} The line.
 */
function makeCaptionsRow(cellWords) {
    const captionsRow = new FakeActor({rect: {x: 0, y: 0, width: DROPDOWN_MENU_CONTENT_WIDTH_PX,
        height: CAPTION_CELL_HEIGHT_PX}});
    let cellLeftPx = 0;
    for (const words of cellWords) {
        const cellWidthPx = words.length * CAPTION_CELL_CHARACTER_WIDTH_PX + CAPTION_CELL_PADDING_PX;
        const cell = captionsRow.add_child(new FakeActor({rect: {x: cellLeftPx, y: 0, width: cellWidthPx,
            height: CAPTION_CELL_HEIGHT_PX}}));
        cell.child = new FakeActor({text: words});
        cellLeftPx += cellWidthPx + CAPTION_CELLS_GAP_PX;
    }
    return captionsRow;
}

/**
 * Moves the fake captions' line's last cell to a second row, as a line too narrow for its cells lays it out.
 *
 * @param {object} shell - From makeHealthyShell.
 * @returns {void}
 */
function wrapLastCaptionCell(shell) {
    const captionsRow = shell.stateObj._indicator._captionsRow;
    captionsRow.get_children().at(-1).rect = {...captionsRow.get_children().at(-1).rect, x: 0,
        y: CAPTIONS_ROW_PITCH_PX};
    captionsRow.rect.height = CAPTION_CELL_HEIGHT_PX + CAPTIONS_ROW_PITCH_PX;
}

/**
 * Takes one enable's parts out of the shell, as disable() does, but for the hover label when asked to leave it.
 *
 * @param {object} stateObj - The extension's object.
 * @param {{leaveHoverLabelBehind?: boolean, leaveMeasurerListening?: boolean, leaveLengthsAnchorBehind?: boolean,
 *     keepLengthsAnchor?: boolean}} [faults] - What this disable leaves behind.
 * @returns {void}
 */
function tearDownExtensionParts(stateObj, {
    leaveHoverLabelBehind = false, leaveMeasurerListening = false, leaveLengthsAnchorBehind = false,
    keepLengthsAnchor = false,
} = {}) {
    // disable() destroys the measurer it holds (cockpitLengthsMeasurer.js destroy), which stops it listening.
    if (stateObj._lengthsMeasurer && !leaveMeasurerListening)
        stateObj._lengthsMeasurer._isListening = false;
    // And then the anchor the measurer read under, which leaves the uiGroup.
    const lengthsAnchor = stateObj._lengthsAnchor;
    if (!leaveLengthsAnchorBehind)
        lengthsAnchor?.get_parent()?.remove_child(lengthsAnchor);
    const layer = stateObj._layer;
    layer?.get_parent()?.remove_child(layer);
    for (const tooltip of [layer?._tooltip, stateObj._indicator?._dropdownSessions?._sessionsTooltip])
        tooltip?._label.get_parent()?.remove_child(tooltip._label);
    const hoverLabel = stateObj._indicator?._hoverLabel;
    if (!leaveHoverLabelBehind)
        hoverLabel?.get_parent()?.remove_child(hoverLabel);
    const menuActor = stateObj._indicator?.menu.actor;
    menuActor?.get_parent()?.remove_child(menuActor);
    Object.assign(stateObj, {_layer: null, _card: null, _client: null, _cockpitClient: null, _indicator: null,
        _lengthsMeasurer: null, _lengthsAnchor: keepLengthsAnchor ? lengthsAnchor : null});
}

/**
 * Timeouts that run on the microtask queue, so a row's async request settles without a main loop; a monotonic clock
 * that stands still until a row moves it.
 *
 * @param {{usec: number}} clock - The clock the fake reads, in µs.
 * @returns {object} The GLib names the checks use.
 */
function makeFakeGLib(clock) {
    return {
        PRIORITY_DEFAULT: 0,
        SOURCE_REMOVE,
        SOURCE_CONTINUE,
        get_monotonic_time: () => clock.usec,
        source_remove: _sourceId => true,
        build_filenamev: pathParts => GLib.build_filenamev(pathParts),
        filename_to_uri: (filePath, hostName) => GLib.filename_to_uri(filePath, hostName),
        timeout_add(_priority, _intervalMs, callback) {
            const runOnce = () => {
                if (callback() === SOURCE_CONTINUE)
                    Promise.resolve().then(runOnce);
            };
            Promise.resolve().then(runOnce);
            return 1;
        },
    };
}

/**
 * A fake nested shell drawing the cockpit healthily: the extension ACTIVE, the layer on the only monitor, two windows
 * (the probe focused on top, the decoy under it), the virtual pointer's seat.
 *
 * @returns {object} The shell: its parts by name, and `scope`, the free names the checks are evaluated with.
 */
function makeHealthyShell() {
    const stage = new FakeActor({rect: {x: 0, y: 0, width: MONITOR.width, height: MONITOR.height}});
    const uiGroup = stage.add_child(new FakeActor());
    const windowGroup = uiGroup.add_child(new FakeActor());
    const backgroundGroup = windowGroup.add_child(new FakeActor());
    const shell = {stage, uiGroup, windowGroup, backgroundGroup};
    const stateObj = buildExtensionParts(shell);
    const extension = {uuid: EXTENSION_UUID, path: EXTENSION_DIR_PATH, state: EXTENSION_STATE.ACTIVE, error: '',
        stateObj};
    const managerListeners = new FakeListeners();
    const display = {focus_window: null, windows: [], stackOrder: []};
    display.list_all_windows = () => [...display.windows];
    display.sort_windows_by_stacking = windows => [...windows]
        .sort((first, second) => display.stackOrder.indexOf(first) - display.stackOrder.indexOf(second));
    const decoyWindow = new FakeWindow(display, DECOY_PID, 'rp-decoy');
    const probeWindow = new FakeWindow(display, PROBE_PID, 'herdr-probe');
    display.windows.push(decoyWindow, probeWindow);
    display.stackOrder.push(decoyWindow, probeWindow);
    display.focus_window = probeWindow;
    const lifecycle = {leaveActorBehind: false, leaveHoverLabelBehind: false, leavePlateBehind: false,
        leaveCardBehind: false, leaveDropdownTileBehind: false, leaveMeasurerParentBehind: false,
        keepLengthsMeasurer: false, leaveMeasurerListening: false, leaveLengthsAnchorBehind: false,
        keepLengthsAnchor: false, buildLayerAfterActivation: false,
        reuseOldCard: false, reuseOldLengthsMeasurer: false, reuseOldLengthsAnchor: false, neverDeactivates: false,
        moveATileAtEnable: false, leavePartsUnplacedAtEnable: false, dropHeldColumnCount: false,
        enableThrows: false};
    const extensionManager = {
        lookup: uuid => (uuid === EXTENSION_UUID ? extension : undefined),
        connect: (_signalName, handler) => managerListeners.add(changed => handler(extensionManager, changed)),
        disconnect: listenerId => managerListeners.remove(listenerId),
        disableExtension() {
            if (lifecycle.neverDeactivates)
                return true;
            shell.oldLengthsMeasurer = stateObj._lengthsMeasurer;
            shell.oldLengthsAnchor = stateObj._lengthsAnchor;
            shell.heldColumnCountAtDisable = stateObj._heldSessionsColumnCount;
            const keptLayer = stateObj._layer;
            const keptCard = stateObj._card;
            const keptDropdownTile = stateObj._indicator._dropdownSessions._sessionsTile;
            if (lifecycle.leavePlateBehind)
                backgroundGroup.add_child(keptLayer._partsById.get('plate:0'));
            tearDownExtensionParts(stateObj, lifecycle);
            if (lifecycle.leaveActorBehind)
                backgroundGroup.add_child(keptLayer);
            if (lifecycle.leaveCardBehind)
                backgroundGroup.add_child(keptCard);
            if (lifecycle.leaveDropdownTileBehind)
                uiGroup.add_child(keptDropdownTile);
            if (lifecycle.leaveMeasurerParentBehind)
                uiGroup.add_child(new FakeActor({styleClasses: ['rp-tile-text']}));
            if (lifecycle.keepLengthsMeasurer)
                stateObj._lengthsMeasurer = {sessionsLengths: null};
            extension.state = EXTENSION_STATE.INACTIVE;
            return true;
        },
        enableExtension() {
            // GNOME 50.1's _callExtensionEnable: an enable() that throws goes through logExtensionError, which sets
            // the extension's error and state ERROR, then emits extension-state-changed.
            if (lifecycle.enableThrows) {
                extension.error = ENABLE_THROWS_ERROR_TEXT;
                extension.state = EXTENSION_STATE.ERROR;
                managerListeners.tell(extension);
                return true;
            }
            const oldCard = shell.oldCard;
            const newParts = buildExtensionParts(shell);
            if (lifecycle.reuseOldCard)
                newParts._card = oldCard;
            if (lifecycle.reuseOldLengthsMeasurer)
                newParts._lengthsMeasurer = shell.oldLengthsMeasurer;
            if (lifecycle.reuseOldLengthsAnchor) {
                uiGroup.remove_child(newParts._lengthsAnchor);
                newParts._lengthsAnchor = uiGroup.add_child(shell.oldLengthsAnchor);
            }
            if (lifecycle.moveATileAtEnable) {
                const builtTileRects = newParts._layer.tileRects();
                builtTileRects[0].rect.x += 4;
                newParts._layer.tileRects = () => builtTileRects;
            }
            if (lifecycle.leavePartsUnplacedAtEnable) {
                newParts._layer.tileRects = () => [];
                newParts._layer.plateRects = () => [];
            }
            // The count is kept beside the layout across a disable: an enable that drops it holds none.
            newParts._heldSessionsColumnCount = lifecycle.dropHeldColumnCount ? null : shell.heldColumnCountAtDisable;
            const builtLayer = newParts._layer;
            if (lifecycle.buildLayerAfterActivation)
                newParts._layer = null;
            Object.assign(stateObj, newParts);
            extension.state = EXTENSION_STATE.ACTIVE;
            managerListeners.tell(extension);
            stateObj._layer = builtLayer;
            return true;
        },
    };
    const devices = [];
    const seat = {
        create_virtual_device(deviceType) {
            const device = {deviceType, motions: [], buttons: [],
                notify_absolute_motion(_timeUs, x, y) {
                    this.motions.push([x, y]);
                },
                notify_button(_timeUs, button, buttonState) {
                    this.buttons.push([button, buttonState]);
                }};
            devices.push(device);
            return device;
        },
    };
    // As in GNOME Shell 50: the seat is the stage's Clutter backend's; global.backend (a Meta.Backend) has none.
    stage.context = {get_backend: () => ({get_default_seat: () => seat})};
    const pointerPosition = {x: 0, y: 0};
    const clock = {usec: FAKE_CLOCK_START_USEC};
    // The nested shell's own interface settings, and St's theme context, which emits changed as the text size moves
    // (unless a row stops it following).
    const themeContext = new FakeActor();
    // St's scale factor, the nested shell's.
    themeContext.scale_factor = 1;
    const interfaceSettingsValues = {[TEXT_SCALING_FACTOR_KEY]: 1};
    const textSize = {isFollowedByTheme: true};
    const settingsSchemaIds = [];
    class FakeSettings {
        /**
         * @param {{schema_id: string}} params - The schema, recorded.
         */
        constructor({schema_id: schemaId}) {
            settingsSchemaIds.push(schemaId);
        }

        /**
         * @param {string} key - A key.
         * @returns {number} Its value.
         */
        get_double(key) {
            return interfaceSettingsValues[key];
        }

        /**
         * Sets a key, and the theme follows (it emits changed) unless a row stopped it.
         *
         * @param {string} key - A key.
         * @param {number} value - Its value.
         * @returns {boolean} True, as Gio's does for a key it holds.
         */
        set_double(key, value) {
            interfaceSettingsValues[key] = value;
            if (textSize.isFollowedByTheme)
                themeContext.emit('changed');
            return true;
        }
    }
    Object.assign(shell, {
        stateObj, extension, display, decoyWindow, probeWindow, lifecycle, devices, seat, pointerPosition, clock,
        managerListeners, themeContext, interfaceSettingsValues, textSize, settingsSchemaIds,
        scope: {
            Main: {
                extensionManager,
                uiGroup,
                layoutManager: {
                    _backgroundGroup: backgroundGroup, monitors: [{...MONITOR}], uiGroup,
                    getWorkAreaForMonitor: () => ({...WORK_AREA}),
                },
                activateWindow(window) {
                    window.unminimize();
                    display.focus_window = window;
                    display.stackOrder = [...display.stackOrder.filter(other => other !== window), window];
                },
            },
            global: {
                stage, display, backend: {},
                get_pointer: () => [pointerPosition.x, pointerPosition.y, 0],
            },
            imports: {gi: {
                Clutter: {
                    OffscreenRedirect: OFFSCREEN_REDIRECT, InputDeviceType: {POINTER_DEVICE: 1}, BUTTON_PRIMARY: 1,
                    ButtonState: {RELEASED: 0, PRESSED: 1},
                },
                Gio: {Settings: FakeSettings},
                Pango: {EllipsizeMode: PANGO_ELLIPSIZE_MODE},
                St: {ThemeContext: {get_for_stage: () => themeContext}, Widget: FakeStWidget},
            }},
            globalThis: {},
            Meta: {WindowType: WINDOW_TYPE, MaximizeFlags: {BOTH: 3}},
            GLib: makeFakeGLib(clock),
            ExtensionUtils: {ExtensionState: EXTENSION_STATE},
        },
    });
    shell.oldCard = stateObj._card;
    return shell;
}

/**
 * Runs one of nested/'s files with one request, as the harness sends it: the shared file's text where it has one,
 * the file's text, then a call of its function,
 * evaluated in strict mode with the shell's free names bound to the fake's.
 *
 * @param {string} fileName - One of check cockpit's two files, or 'pointer.js'.
 * @param {string} functionName - The function the file declares.
 * @param {object} scope - The fake shell's names.
 * @param {string} request - The request.
 * @param {object} [options] - Its options.
 * @param {string|null} [sharedFileName] - A file sent before it, as check cockpit's shared file is; null for none.
 * @returns {object|Promise<object>} The answer.
 */
function runNestedFile(fileName, functionName, scope, request, options = {}, sharedFileName = null) {
    const sharedCode = sharedFileName === null ? '' : `${readNestedFile(sharedFileName)}\n`;
    const callCode = `${functionName}(${JSON.stringify(request)}, ${JSON.stringify(options)});`;
    const code = `${sharedCode}${readNestedFile(fileName)}\n${callCode}`;
    // A script for the shell's Eval, run the way Eval runs it: a direct eval of this repository's own file, in a fixed
    // function body (nothing is interpolated into it) that binds the names.
    // eslint-disable-next-line no-new-func
    const evaluateInShellScope = new Function('Main', 'global', 'imports', 'globalThis', 'Meta', 'GLib',
        'ExtensionUtils', 'code', "'use strict'; return eval(code);");
    const {Main, global, imports, globalThis: checkGlobal, Meta, GLib: shellGLib, ExtensionUtils} = scope;
    return evaluateInShellScope(Main, global, imports, checkGlobal, Meta, shellGLib, ExtensionUtils, code);
}

/**
 * @param {object} shell - From makeHealthyShell.
 * @param {string} request - A request of cockpit-check.js.
 * @param {object} [options] - Its options.
 * @returns {object|Promise<object>} The answer.
 */
function check(shell, request, options) {
    return runNestedFile(checkFileOfRequest(request), CHECK_FUNCTION_NAME, shell.scope, request, options,
        CHECK_TOOLS_FILE_NAME);
}

/**
 * Runs a request once per case, each on a fresh healthy shell the case may break first, and gives each case's verdict
 * and whether the answer's detail holds the case's needle.
 *
 * @param {string} request - The request.
 * @param {Object<string, {breakShell?: function(object): (void|Promise<void>), options?: object, needle?: string}>}
 *     cases - By name; a case's breakShell may ask the shell first, and is awaited.
 * @returns {Promise<Object<string, string>>} "<verdict>" per case, plus "+needle" when its needle is in the detail.
 */
async function verdictsOfCases(request, cases) {
    const verdicts = {};
    for (const [caseName, {breakShell = () => {}, options, needle}] of Object.entries(cases)) {
        const shell = makeHealthyShell();
        // eslint-disable-next-line no-await-in-loop
        await breakShell(shell);
        // eslint-disable-next-line no-await-in-loop
        const answer = await check(shell, request, typeof options === 'function' ? options(shell) : options);
        const needleMark = needle !== undefined && answer.detail?.includes(needle) ? '+needle' : '';
        verdicts[caseName] = `${answer.verdict}${needleMark}`;
    }
    return verdicts;
}

/** Shows the probe's window as the cover step's covering window: maximized over everything. */
const PROBE_OPTIONS = Object.freeze({pid: PROBE_PID});

test('cockpit check: extension-active is ok while ACTIVE, bad naming another state, and could-not-judge for an ' +
    'extension the shell does not know', async () => {
    assertEqual(await verdictsOfCases('extension-active', {
        healthy: {},
        error: {breakShell: shell => {
            shell.extension.state = EXTENSION_STATE.ERROR;
            shell.extension.error = 'boom';
        }, needle: 'the extension is ERROR, not ACTIVE: boom'},
        unknown: {breakShell: shell => {
            shell.scope.Main.extensionManager.lookup = () => undefined;
        }},
    }), {healthy: OK, error: `${BAD}+needle`, unknown: COULD_NOT_JUDGE});
});

test('cockpit check: layer-placement is ok for one layer on the only monitor, named by DisplayConfig, the v2 card ' +
    'drawn nowhere (no parent) and frozen; bad for each fault, a v2 card with a parent, one not frozen and one top ' +
    'right among them; could-not-judge without the layer field, the card\'s frozen mark or with two monitors',
async () => {
    assertEqual(await verdictsOfCases('layer-placement', {
        healthy: {},
        'no-layer': {breakShell: shell => {
            shell.stateObj._layer = null;
        }, needle: 'no cockpit layer'},
        'two-layers': {breakShell: shell => {
            shell.backgroundGroup.add_child(new FakeActor({styleClasses: ['rp-cockpit-layer']}));
        }, needle: 'holds 2 cockpit layers'},
        'another-layer': {breakShell: shell => {
            shell.backgroundGroup.remove_child(shell.stateObj._layer);
            shell.backgroundGroup.add_child(new FakeActor({styleClasses: ['rp-cockpit-layer']}));
        }, needle: "is not the extension's"},
        'monitor-1': {breakShell: shell => {
            shell.stateObj._layer.monitorIndex = 1;
        }, needle: 'on monitor 1, not 0'},
        'no-display-config': {breakShell: shell => {
            shell.stateObj._displayConfigState = null;
        }, needle: 'DisplayConfig has not answered'},
        'display-config-elsewhere': {breakShell: shell => {
            shell.stateObj._displayConfigState[2][0][0] = 3072;
        }, needle: 'names no monitor'},
        'v2-card-top-right': {breakShell: shell => {
            shell.backgroundGroup.add_child(shell.stateObj._card);
        }, needle: 'is also top right'},
        'v2-card-in-the-layer': {breakShell: shell => {
            layerTileOf(shell, 'system').add_child(shell.stateObj._card);
        }, needle: 'the v2 card has a parent'},
        'v2-card-not-frozen': {breakShell: shell => {
            shell.stateObj._card._repaintPlanner.isFrozen = false;
        }, needle: 'the v2 card is not frozen while it is drawn nowhere'},
        'no-v2-card': {breakShell: shell => {
            shell.stateObj._card = null;
        }, needle: 'the extension holds no v2 card'},
        'no-frozen-mark': {breakShell: shell => {
            delete shell.stateObj._card._repaintPlanner.isFrozen;
        }},
        'no-layer-field': {breakShell: shell => {
            delete shell.stateObj._layer;
        }},
        'two-monitors': {breakShell: shell => {
            shell.scope.Main.layoutManager.monitors.push({...MONITOR, index: 1, x: 3072});
        }},
    }), {
        healthy: OK, 'no-layer': `${BAD}+needle`, 'two-layers': `${BAD}+needle`, 'another-layer': `${BAD}+needle`,
        'monitor-1': `${BAD}+needle`, 'no-display-config': `${BAD}+needle`,
        'display-config-elsewhere': `${BAD}+needle`, 'v2-card-top-right': `${BAD}+needle`,
        'v2-card-in-the-layer': `${BAD}+needle`, 'v2-card-not-frozen': `${BAD}+needle`, 'no-v2-card': `${BAD}+needle`,
        'no-frozen-mark': COULD_NOT_JUDGE, 'no-layer-field': COULD_NOT_JUDGE, 'two-monitors': COULD_NOT_JUDGE,
    });
});

/**
 * @param {{x: number, y: number, width: number, height: number}} rect - A rectangle.
 * @returns {string} It as the check describes one: "WxH+X+Y".
 */
function describedRect({x, y, width, height}) {
    return `${width}x${height}+${x}+${y}`;
}

test('cockpit check: composition-geometry is ok for the four tiles and the two plates at their rectangles of the ' +
    'composition the extension keeps, which the extension\'s own module gives again for the work area, the layout, ' +
    'the sizes, the legends and the count held, as the check reads them; could-not-judge without its options, ' +
    'the kept composition or the layer\'s parts', async () => {
    const healthyShell = makeHealthyShell();
    const healthyAnswer = await check(healthyShell, 'composition-geometry', COMPOSITION_OPTIONS);
    assertEqual({
        healthy: [healthyAnswer.verdict, healthyAnswer.detail],
        arrangement: COMPOSITION.arrangement,
        tilesPlaced: COMPOSITION.tiles.map(tile => tile.cardId), platesPlaced: Object.keys(PLATE_RECTS_BY_PLATE_ID),
        unjudged: await verdictsOfCases('composition-geometry', {
            'no-options': {options: {}},
            'no-kept-field': {breakShell: shell => {
                delete shell.stateObj._keptCockpitComposition;
            }, options: COMPOSITION_OPTIONS, needle: '(_keptCockpitComposition)'},
            'parts-unreadable': {breakShell: shell => {
                delete shell.stateObj._layer._partsById;
            }, options: COMPOSITION_OPTIONS, needle: '(_partsById)'},
            'no-held-count-field': {breakShell: shell => {
                delete shell.stateObj._heldSessionsColumnCount;
            }, options: COMPOSITION_OPTIONS, needle: '(_heldSessionsColumnCount)'},
        }),
    }, {
        healthy: [OK, 'apps, connections, sessions, system and 2 plate(s) at their rectangles of the kept ' +
            'composition (side-by-side); captions MACHINE, AGENTS'],
        arrangement: 'side-by-side',
        tilesPlaced: ['system', 'apps', 'connections', 'sessions'], platesPlaced: ['plate:0', 'plate:1'],
        unjudged: {
            'no-options': COULD_NOT_JUDGE, 'no-kept-field': `${COULD_NOT_JUDGE}+needle`,
            'parts-unreadable': `${COULD_NOT_JUDGE}+needle`, 'no-held-count-field': `${COULD_NOT_JUDGE}+needle`,
        },
    });
});

test('cockpit check: composition-geometry is bad for a tile or a plate off its rectangle or not on screen, a ' +
    'rectangle the layer gives that is not the composition\'s (none at all included), a part for an unknown card, ' +
    'a known tile missing, a part the composition does not place, and a plate that reads another caption',
async () => {
    const appsRect = TILE_RECTS_BY_CARD_ID.apps;
    const movedAppsRect = {...appsRect, x: appsRect.x + 5};
    const machinePlateRect = PLATE_RECTS_BY_PLATE_ID['plate:0'];
    const raisedPlateRect = {...machinePlateRect, y: machinePlateRect.y - 3};
    assertEqual(await verdictsOfCases('composition-geometry', {
        'tile-off-its-rectangle': {breakShell: shell => {
            layerTileOf(shell, 'apps').rect.x += 5;
        }, options: COMPOSITION_OPTIONS,
        needle: `the apps tile is at ${describedRect(movedAppsRect)}, not at ${describedRect(appsRect)}`},
        'tile-not-shown': {breakShell: shell => {
            layerTileOf(shell, 'connections').mapped = false;
        }, options: COMPOSITION_OPTIONS, needle: 'the connections tile is not on screen'},
        'plate-off-its-rectangle': {breakShell: shell => {
            shell.stateObj._layer._partsById.get('plate:0').rect.y -= 3;
        }, options: COMPOSITION_OPTIONS,
        needle: `the plate of group 0 is at ${describedRect(raisedPlateRect)}, not at`},
        'plate-not-shown': {breakShell: shell => {
            shell.stateObj._layer._partsById.get('plate:1').mapped = false;
        }, options: COMPOSITION_OPTIONS, needle: 'the plate of group 1 is not on screen'},
        'layer-gives-another-rectangle': {breakShell: shell => {
            shell.stateObj._layer.tileRects = () => KNOWN_CARD_IDS.map(cardId => ({
                cardId, rect: cardId === 'apps' ? movedAppsRect : {...TILE_RECTS_BY_CARD_ID[cardId]},
            }));
        }, options: COMPOSITION_OPTIONS,
        needle: `the layer gives ${describedRect(movedAppsRect)} for the apps tile, not ${describedRect(appsRect)}`},
        'layer-gives-no-tile-rectangle': {breakShell: shell => {
            shell.stateObj._layer.tileRects = () => [];
        }, options: COMPOSITION_OPTIONS, needle: 'the layer gives no rectangle for the system tile'},
        'layer-gives-no-plate-rectangle': {breakShell: shell => {
            shell.stateObj._layer.plateRects = () => [];
        }, options: COMPOSITION_OPTIONS, needle: 'the layer gives no rectangle for the plate of group 1'},
        'unknown-drawn': {breakShell: shell => {
            shell.stateObj._layer._partsById.set('weather', new FakeActor());
        }, options: COMPOSITION_OPTIONS, needle: 'the layer holds a part for the unknown weather'},
        'known-missing': {breakShell: shell => {
            shell.stateObj._layer._partsById.delete('apps');
        }, options: COMPOSITION_OPTIONS, needle: 'the layer draws connections, sessions, system, not apps,'},
        'known-missing-names-its-tile': {breakShell: shell => {
            shell.stateObj._layer._partsById.delete('apps');
        }, options: COMPOSITION_OPTIONS, needle: 'the layer holds no apps tile'},
        'plate-missing': {breakShell: shell => {
            shell.stateObj._layer._partsById.delete('plate:1');
        }, options: COMPOSITION_OPTIONS, needle: 'the layer holds no plate of group 1'},
        'part-not-placed': {breakShell: shell => {
            shell.stateObj._layer._partsById.set('plate:7', new FakeActor());
        }, options: COMPOSITION_OPTIONS, needle: 'the layer holds parts the composition does not place: plate:7'},
        'plate-reads-another-caption': {breakShell: shell => {
            shell.stateObj._layer._partsById.get('plate:1')._groupCaptionLabel.text = 'LATER';
        }, options: COMPOSITION_OPTIONS, needle: "the plate of group 1 reads 'LATER', not 'AGENTS'"},
        'another-layout': {breakShell: shell => {
            shell.stateObj._layer.layout = {groups: [{caption: 'ONLY', cards: ['sessions']}]};
        }, options: COMPOSITION_OPTIONS, needle: "the layer's layout has the groups ONLY, not MACHINE, AGENTS"},
    }), {
        'tile-off-its-rectangle': `${BAD}+needle`, 'tile-not-shown': `${BAD}+needle`,
        'plate-off-its-rectangle': `${BAD}+needle`, 'plate-not-shown': `${BAD}+needle`,
        'layer-gives-another-rectangle': `${BAD}+needle`, 'layer-gives-no-tile-rectangle': `${BAD}+needle`,
        'layer-gives-no-plate-rectangle': `${BAD}+needle`, 'unknown-drawn': `${BAD}+needle`,
        'known-missing': `${BAD}+needle`, 'known-missing-names-its-tile': `${BAD}+needle`,
        'plate-missing': `${BAD}+needle`, 'part-not-placed': `${BAD}+needle`,
        'plate-reads-another-caption': `${BAD}+needle`, 'another-layout': `${BAD}+needle`,
    });
});

test('cockpit check: composition-geometry is bad for a kept composition that was not computed from what the check ' +
    'reads (another work area, layout, sizes, legends or held count), one the extension\'s own module does not ' +
    'give for them, one that draws nothing, none kept, a rectangle outside the work area, two parts that overlap, ' +
    'a tile or a plate the composition lacks, and with a measurer the sizes and legends are the measurer\'s, ' +
    'whose last read is not stale', async () => {
    const keptOf = shell => shell.stateObj._keptCockpitComposition._kept;
    const tallerSheet = {...DEFAULT_COCKPIT_LENGTHS.sheet, marginPx: DEFAULT_COCKPIT_LENGTHS.sheet.marginPx + 10};
    assertEqual(await verdictsOfCases('composition-geometry', {
        'another-work-area': {breakShell: shell => {
            keptOf(shell).workArea = {...WORK_AREA, height: WORK_AREA.height - 40};
        }, options: COMPOSITION_OPTIONS,
        needle: `the kept composition is for ${describedRect({...WORK_AREA, height: WORK_AREA.height - 40})}, not the`},
        'another-layout-kept': {breakShell: shell => {
            keptOf(shell).groupsJson = JSON.stringify([LAYOUT.groups[1]]);
        }, options: COMPOSITION_OPTIONS, needle: "the kept composition is for another layout than the layer's"},
        'other-sizes': {breakShell: shell => {
            keptOf(shell).sizes = tallerSheet;
        }, options: COMPOSITION_OPTIONS, needle: 'the kept composition is for other sizes than the measured ones'},
        'other-legends': {breakShell: shell => {
            keptOf(shell).legendsJson = JSON.stringify([500, 200]);
        }, options: COMPOSITION_OPTIONS, needle: 'the kept composition is for other plate legends than the measured'},
        'another-count': {breakShell: shell => {
            keptOf(shell).sessionsColumnCount = 1;
        }, options: COMPOSITION_OPTIONS,
        needle: 'the kept composition holds 1 columns of Sessions, not the 2 the extension holds'},
        'not-the-modules-composition': {breakShell: shell => {
            keptOf(shell).composition.bounds.x += 1;
        }, options: COMPOSITION_OPTIONS,
        needle: "the kept composition is not the one the extension's own module gives"},
        'draws-nothing': {breakShell: shell => {
            keptOf(shell).composition = {isDrawn: false, reason: 'too-small'};
        }, options: COMPOSITION_OPTIONS, needle: 'the kept composition draws nothing (too-small)'},
        'none-kept': {breakShell: shell => {
            shell.stateObj._keptCockpitComposition._kept = null;
        }, options: COMPOSITION_OPTIONS, needle: 'the extension keeps no composition'},
        'outside-the-work-area': {breakShell: shell => {
            const sessionsTile = keptOf(shell).composition.tiles.find(tile => tile.cardId === 'sessions');
            sessionsTile.y = 10;
        }, options: COMPOSITION_OPTIONS, needle: 'is outside the work area'},
        'two-parts-overlap': {breakShell: shell => {
            const {tiles} = keptOf(shell).composition;
            tiles.find(tile => tile.cardId === 'apps').y = tiles.find(tile => tile.cardId === 'system').y;
        }, options: COMPOSITION_OPTIONS, needle: 'the system tile and the apps tile overlap'},
        'composition-lacks-a-tile': {breakShell: shell => {
            const {composition} = keptOf(shell);
            composition.tiles = composition.tiles.filter(tile => tile.cardId !== 'connections');
        }, options: COMPOSITION_OPTIONS,
        needle: 'the composition places apps, sessions, system, not apps, connections,'},
        'composition-lacks-a-plate': {breakShell: shell => {
            keptOf(shell).composition.plates.pop();
        }, options: COMPOSITION_OPTIONS,
        needle: 'the composition has a plate for the groups [0], not for each that draws a card, [0, 1]'},
        'with-a-measurer': {breakShell: shell => {
            shell.stateObj._lengthsMeasurer = measurerThatRead(DEFAULT_COCKPIT_LENGTHS.sheet);
        }, options: COMPOSITION_OPTIONS},
        'a-measurer-with-other-sizes': {breakShell: shell => {
            shell.stateObj._lengthsMeasurer = measurerThatRead(tallerSheet);
        }, options: COMPOSITION_OPTIONS, needle: 'the kept composition is for other sizes than the measured ones'},
        // A change of text marked the read stale and nothing read again: no reader showed for the cockpit.
        'a-measurer-whose-read-is-stale': {breakShell: shell => {
            shell.stateObj._lengthsMeasurer = measurerThatRead(DEFAULT_COCKPIT_LENGTHS.sheet);
            shell.stateObj._lengthsMeasurer._isStale = true;
        }, options: COMPOSITION_OPTIONS, needle: 'the lengths last measured are stale'},
        'a-measurer-whose-read-is-fresh': {breakShell: shell => {
            shell.stateObj._lengthsMeasurer = measurerThatRead(DEFAULT_COCKPIT_LENGTHS.sheet);
            shell.stateObj._lengthsMeasurer._isStale = false;
        }, options: COMPOSITION_OPTIONS},
        'a-measurer-without-its-sheet': {breakShell: shell => {
            shell.stateObj._lengthsMeasurer = {_lengths: {plateLegendWidthsPx: []}};
        }, options: COMPOSITION_OPTIONS, needle: '(sheet)'},
        'a-measurer-that-read-nothing': {breakShell: shell => {
            shell.stateObj._lengthsMeasurer = {_lengths: null};
        }, options: COMPOSITION_OPTIONS, needle: 'the lengths measurer has read nothing yet'},
        'a-measurer-with-no-last-read': {breakShell: shell => {
            shell.stateObj._lengthsMeasurer = {sheet: DEFAULT_COCKPIT_LENGTHS.sheet, plateLegendWidthsPx: []};
        }, options: COMPOSITION_OPTIONS, needle: '(_lengths)'},
    }), {
        'another-work-area': `${BAD}+needle`, 'another-layout-kept': `${BAD}+needle`, 'other-sizes': `${BAD}+needle`,
        'other-legends': `${BAD}+needle`, 'another-count': `${BAD}+needle`,
        'not-the-modules-composition': `${BAD}+needle`, 'draws-nothing': `${BAD}+needle`, 'none-kept': `${BAD}+needle`,
        'outside-the-work-area': `${BAD}+needle`, 'two-parts-overlap': `${BAD}+needle`,
        'composition-lacks-a-tile': `${BAD}+needle`, 'composition-lacks-a-plate': `${BAD}+needle`,
        'with-a-measurer': OK, 'a-measurer-with-other-sizes': `${BAD}+needle`,
        'a-measurer-whose-read-is-stale': `${BAD}+needle`, 'a-measurer-whose-read-is-fresh': OK,
        'a-measurer-without-its-sheet': `${COULD_NOT_JUDGE}+needle`,
        'a-measurer-that-read-nothing': `${COULD_NOT_JUDGE}+needle`,
        'a-measurer-with-no-last-read': `${COULD_NOT_JUDGE}+needle`,
    });
});

test('cockpit check: composition-geometry is bad for a tile that does not hold the form the composition gives it ' +
    '(the monitor\'s form, Heaviest\'s rows a ranking, the Connections form, the Sessions tile\'s columns, or a ' +
    'tile never laid out), for a plate\'s caption that is not shown or has no size, and for a layer whose layout is ' +
    'not the cockpit client\'s; ok while the client holds no layout yet; could-not-judge for a form or a client\'s ' +
    'layout it cannot read', async () => {
    const tilesByCardId = Object.fromEntries(COMPOSITION.tiles.map(tile => [tile.cardId, tile]));
    assertEqual({
        composedForms: [tilesByCardId.system.monitorForm, tilesByCardId.apps.rankingRowCount,
            tilesByCardId.connections.connectionsForm, tilesByCardId.sessions.columnCount],
        verdicts: await verdictsOfCases('composition-geometry', {
            'another-monitor-form': {breakShell: shell => {
                layerTileOf(shell, 'system')._layout.form = 'small';
            }, options: COMPOSITION_OPTIONS,
            needle: "the system tile holds monitorForm small, not the composition's wide"},
            'monitor-never-laid-out': {breakShell: shell => {
                layerTileOf(shell, 'system')._layout = null;
            }, options: COMPOSITION_OPTIONS, needle: 'the system tile holds monitorForm undefined'},
            'fewer-rows-a-ranking': {breakShell: shell => {
                layerTileOf(shell, 'apps')._rankingRowCount = 6;
            }, options: COMPOSITION_OPTIONS, needle: "the apps tile holds rankingRowCount 6, not the composition's 10"},
            'another-connections-form': {breakShell: shell => {
                layerTileOf(shell, 'connections')._form = 'list';
            }, options: COMPOSITION_OPTIONS,
            needle: "the connections tile holds connectionsForm list, not the composition's line"},
            'one-column-of-sessions': {breakShell: shell => {
                layerTileOf(shell, 'sessions')._placement.flowTile.columnCount = 1;
            }, options: COMPOSITION_OPTIONS, needle: "the sessions tile holds columnCount 1, not the composition's 2"},
            'form-unreadable': {breakShell: shell => {
                delete layerTileOf(shell, 'connections')._form;
            }, options: COMPOSITION_OPTIONS, needle: '(_form)'},
            'caption-not-shown': {breakShell: shell => {
                shell.stateObj._layer._partsById.get('plate:1')._groupCaptionLabel.mapped = false;
            }, options: COMPOSITION_OPTIONS, needle: "the plate of group 1's caption AGENTS is not drawn"},
            'caption-with-no-size': {breakShell: shell => {
                shell.stateObj._layer._partsById.get('plate:0')._groupCaptionLabel.rect.width = 0;
            }, options: COMPOSITION_OPTIONS, needle: "the plate of group 0's caption MACHINE is not drawn"},
            'layout-behind-the-clients': {breakShell: shell => {
                // The same captions and cards, so nothing else of the step tells them apart.
                shell.stateObj._cockpitClient.layout = {...LAYOUT, monitor: 'primary'};
            }, options: COMPOSITION_OPTIONS, needle: "the layer's layout is not the one the cockpit client holds"},
            'client-with-no-layout-yet': {breakShell: shell => {
                shell.stateObj._cockpitClient.layout = null;
            }, options: COMPOSITION_OPTIONS},
            'client-layout-unreadable': {breakShell: shell => {
                delete shell.stateObj._cockpitClient.layout;
            }, options: COMPOSITION_OPTIONS, needle: '(layout)'},
        }),
    }, {
        composedForms: ['wide', 10, 'line', 2],
        verdicts: {
            'another-monitor-form': `${BAD}+needle`, 'monitor-never-laid-out': `${BAD}+needle`,
            'fewer-rows-a-ranking': `${BAD}+needle`, 'another-connections-form': `${BAD}+needle`,
            'one-column-of-sessions': `${BAD}+needle`, 'form-unreadable': `${COULD_NOT_JUDGE}+needle`,
            'caption-not-shown': `${BAD}+needle`, 'caption-with-no-size': `${BAD}+needle`,
            'layout-behind-the-clients': `${BAD}+needle`, 'client-with-no-layout-yet': OK,
            'client-layout-unreadable': `${COULD_NOT_JUDGE}+needle`,
        },
    });
});

test('cockpit check: composition-geometry takes the count of Sessions\' columns as it is held, none included while ' +
    'the sessions are not known (the composition is then the module\'s own for no count), and with mayBeHeldBack ' +
    'is ok with no layer where the composition kept for what it reads draws nothing and the v2 card is back top ' +
    'right, not frozen; bad for no layer without that option, a kept composition that is for another work area, ' +
    'one that draws while no layer is held, none kept, or the card left frozen or drawn nowhere; could-not-judge ' +
    'when the client holds no layout to compose', async () => {
    const smallWorkArea = {x: 0, y: 32, width: 800, height: 568};
    const heldBackOptions = {...COMPOSITION_OPTIONS, mayBeHeldBack: true};
    const holdBack = shell => composeFakeAgain(shell, {workArea: smallWorkArea});
    const noCountShell = makeHealthyShell();
    // Before the cockpit service's first answer the client holds no sessions source.
    noCountShell.stateObj._cockpitClient.sessionsSource = null;
    const noCountComposition = composeFakeAgain(noCountShell, {sessionsColumnCount: null});
    const noCountAnswer = await check(noCountShell, 'composition-geometry', COMPOSITION_OPTIONS);
    assertEqual({
        noCount: [noCountAnswer.verdict, noCountComposition.sessions.columnCount],
        heldBackComposition: (({isDrawn, reason}) => [isDrawn, reason])(holdBack(makeHealthyShell())),
        verdicts: await verdictsOfCases('composition-geometry', {
            'a-count-kept-and-none-held': {breakShell: shell => {
                shell.stateObj._heldSessionsColumnCount = null;
            }, options: COMPOSITION_OPTIONS,
            needle: 'the kept composition holds 2 columns of Sessions, not the null the extension holds'},
            'drawn-with-the-option': {options: heldBackOptions},
            'held-back': {breakShell: holdBack, options: heldBackOptions,
                needle: 'held back: the kept composition draws nothing (too-small) on the work area 800x568+0+32'},
            'held-back-without-the-option': {breakShell: holdBack, options: COMPOSITION_OPTIONS,
                needle: 'no cockpit layer'},
            'held-back-on-a-stale-composition': {breakShell: shell => {
                holdBack(shell);
                shell.stateObj._keptCockpitComposition._kept = makeKeptComposition();
            }, options: heldBackOptions, needle: 'the kept composition is for 3072x1888+0+32, not the work area'},
            'no-layer-and-a-drawn-composition': {breakShell: shell => {
                shell.backgroundGroup.remove_child(shell.stateObj._layer);
                shell.stateObj._layer = null;
            }, options: heldBackOptions,
            needle: 'the kept composition draws the cockpit, and the extension holds no layer'},
            'held-back-and-none-kept': {breakShell: shell => {
                holdBack(shell);
                shell.stateObj._keptCockpitComposition._kept = null;
            }, options: heldBackOptions, needle: 'the extension keeps no composition'},
            'held-back-with-the-card-left-frozen': {breakShell: shell => {
                holdBack(shell);
                shell.stateObj._card._repaintPlanner.isFrozen = true;
            }, options: heldBackOptions, needle: 'the v2 card is frozen, though it is drawn again'},
            'held-back-with-the-card-drawn-nowhere': {breakShell: shell => {
                holdBack(shell);
                shell.backgroundGroup.remove_child(shell.stateObj._card);
            }, options: heldBackOptions, needle: 'the v2 card is not in the background group'},
            'held-back-with-no-client-layout': {breakShell: shell => {
                holdBack(shell);
                shell.stateObj._cockpitClient.layout = null;
            }, options: heldBackOptions, needle: 'the cockpit client holds no layout to compose'},
        }),
    }, {
        noCount: [OK, 1],
        heldBackComposition: [false, 'too-small'],
        verdicts: {
            'a-count-kept-and-none-held': `${BAD}+needle`, 'drawn-with-the-option': OK, 'held-back': `${OK}+needle`,
            'held-back-without-the-option': `${BAD}+needle`, 'held-back-on-a-stale-composition': `${BAD}+needle`,
            'no-layer-and-a-drawn-composition': `${BAD}+needle`, 'held-back-and-none-kept': `${BAD}+needle`,
            'held-back-with-the-card-left-frozen': `${BAD}+needle`,
            'held-back-with-the-card-drawn-nowhere': `${BAD}+needle`,
            'held-back-with-no-client-layout': `${COULD_NOT_JUDGE}+needle`,
        },
    });
});

test('cockpit check: composition-kept is pending until its Samples came, then ok while the extension keeps the same ' +
    'record and composition and decided no count of Sessions\' columns; bad for a composition composed again (a ' +
    'new record, or a new composition in the same record) or a count decided, with nothing changed; its final ' +
    'answer is given again and its Sample listener removed; could-not-judge with nothing armed', async () => {
    const waitOptions = {samples: 3};
    const noEventSpan = '3 Samples and 0 cockpit client event(s) with no input of a placement changed';
    /**
     * Arms the watch on a fresh shell, lets the extension do something, plays three Samples and reads.
     *
     * @param {function(object): void} [act] - What the extension does while watched.
     * @returns {string} The read's verdict and detail.
     */
    const watchThrough = (act = () => {}) => {
        const shell = makeHealthyShell();
        check(shell, 'composition-kept-arm');
        act(shell);
        const events = clientEvents(shell);
        [1, 2, 3].forEach(() => events.sample());
        const answer = check(shell, 'composition-kept-read', waitOptions);
        return `${answer.verdict}: ${answer.detail}`;
    };
    const shell = makeHealthyShell();
    const listenerCountBefore = shell.stateObj._client.historyListeners.count;
    const unarmed = check(shell, 'composition-kept-read', waitOptions);
    const armed = check(shell, 'composition-kept-arm');
    const events = clientEvents(shell);
    events.sample();
    events.sample();
    const afterTwo = check(shell, 'composition-kept-read', waitOptions);
    const listenerCountArmed = shell.stateObj._client.historyListeners.count;
    events.sample();
    const afterThree = check(shell, 'composition-kept-read', waitOptions);
    // Composed again after the final answer: the answer kept is the one given again.
    shell.stateObj._keptCockpitComposition._kept = makeKeptComposition();
    const readAgain = check(shell, 'composition-kept-read', waitOptions);
    const noneKeptShell = makeHealthyShell();
    noneKeptShell.stateObj._keptCockpitComposition._kept = null;
    const noSamplesShell = makeHealthyShell();
    check(noSamplesShell, 'composition-kept-arm');
    assertEqual({
        unarmed: unarmed.verdict, armed: armed.verdict,
        afterTwo: [afterTwo.verdict, afterTwo.detail],
        afterThree: [afterThree.verdict, afterThree.detail],
        readAgain: [readAgain.verdict, readAgain.detail === afterThree.detail],
        listeners: [listenerCountArmed - listenerCountBefore,
            shell.stateObj._client.historyListeners.count - listenerCountBefore],
        composedAgain: watchThrough(watched => {
            watched.stateObj._keptCockpitComposition._kept = makeKeptComposition();
        }),
        newCompositionInTheRecord: watchThrough(watched => {
            const kept = watched.stateObj._keptCockpitComposition._kept;
            kept.composition = JSON.parse(JSON.stringify(kept.composition));
        }),
        newRecordOfTheComposition: watchThrough(watched => {
            const keptComposition = watched.stateObj._keptCockpitComposition;
            keptComposition._kept = {...keptComposition._kept};
        }),
        decided: watchThrough(watched => {
            watched.stateObj._sessionsColumnCountDecisions = {count: 3, lastMomentName: 'unlock'};
        }),
        noneKept: check(noneKeptShell, 'composition-kept-arm').verdict,
        samplesNotANumber: check(noSamplesShell, 'composition-kept-read', {}).verdict,
    }, {
        unarmed: COULD_NOT_JUDGE, armed: OK,
        afterTwo: [PENDING, '2 of 3 Samples and 0 of 0 cockpit client event(s) since the composition was noted'],
        afterThree: [OK, `over ${noEventSpan} the extension kept its composition, the same object, the layer ` +
            "placed by the same, and decided no count of Sessions' columns (1 so far, the last at laid-out)"],
        readAgain: [OK, true],
        listeners: [1, 0],
        composedAgain: `${BAD}: the cockpit was composed again within ${noEventSpan}`,
        newCompositionInTheRecord: `${BAD}: the cockpit was composed again within ${noEventSpan}`,
        newRecordOfTheComposition: `${BAD}: the cockpit was composed again within ${noEventSpan}`,
        decided: `${BAD}: the count of Sessions' columns was decided 2 time(s) within ${noEventSpan}, last at ` +
            'unlock',
        noneKept: BAD, samplesNotANumber: COULD_NOT_JUDGE,
    });
});

test('cockpit check: composition-kept asked for events is pending until a cockpit client event came as well as its ' +
    'Samples, then ok while the extension keeps the same composition, the layer is placed by the same one and no ' +
    'count was decided; bad where the event composed the cockpit again and laid it out anew, as a kept ' +
    'composition that never reads as placed does at every Changed, for a layer placed by another composition ' +
    'with the kept one untouched, and for a layer gone or new; its listener on the cockpit client is removed ' +
    'once final; could-not-judge for events not a number or a layer whose placed composition cannot be read',
() => {
    const waitOptions = {samples: 3, events: 1};
    const eventSpan = '3 Samples and 1 cockpit client event(s) with no input of a placement changed';
    /**
     * Arms the watch on a fresh shell, tells a Changed of the sessions at which the extension does something, plays
     * three Samples and reads.
     *
     * @param {function(object): void} [actAtTheEvent] - What the extension does as it hears the Changed.
     * @returns {string} The read's verdict and detail.
     */
    const watchAcrossAChange = (actAtTheEvent = () => {}) => {
        const shell = makeHealthyShell();
        check(shell, 'composition-kept-arm');
        const events = clientEvents(shell);
        actAtTheEvent(shell);
        events.change();
        [1, 2, 3].forEach(() => events.sample());
        const answer = check(shell, 'composition-kept-read', waitOptions);
        return `${answer.verdict}: ${answer.detail}`;
    };
    /** Composes anew and lays out anew, as an extension whose kept composition never reads as placed does. */
    const composeAndLayOutAnew = shell => {
        const kept = makeKeptComposition();
        shell.stateObj._keptCockpitComposition._kept = kept;
        shell.stateObj._layer._placedComposition = kept.composition;
        shell.stateObj._sessionsColumnCountDecisions = {count: 2, lastMomentName: 'laid-out'};
    };
    const shell = makeHealthyShell();
    const clientListenerCountBefore = shell.stateObj._cockpitClient.listeners.count;
    check(shell, 'composition-kept-arm');
    const clientListenerCountArmed = shell.stateObj._cockpitClient.listeners.count;
    const events = clientEvents(shell);
    [1, 2, 3].forEach(() => events.sample());
    const withNoEvent = check(shell, 'composition-kept-read', waitOptions);
    events.change();
    const withTheEvent = check(shell, 'composition-kept-read', waitOptions);
    const unreadableShell = makeHealthyShell();
    check(unreadableShell, 'composition-kept-arm');
    clientEvents(unreadableShell).change();
    [1, 2, 3].forEach(() => clientEvents(unreadableShell).sample());
    delete unreadableShell.stateObj._layer._placedComposition;
    const unarmableShell = makeHealthyShell();
    delete unarmableShell.stateObj._layer._placedComposition;
    const eventsNotANumberShell = makeHealthyShell();
    check(eventsNotANumberShell, 'composition-kept-arm');
    assertEqual({
        withNoEvent: [withNoEvent.verdict, withNoEvent.detail],
        withTheEvent: [withTheEvent.verdict, withTheEvent.detail],
        clientListeners: [clientListenerCountArmed - clientListenerCountBefore,
            shell.stateObj._cockpitClient.listeners.count - clientListenerCountBefore],
        keptAcrossTheChange: watchAcrossAChange().split(':')[0],
        composedAndLaidOutAnew: watchAcrossAChange(composeAndLayOutAnew),
        placedByAnother: watchAcrossAChange(watched => {
            const layer = watched.stateObj._layer;
            layer._placedComposition = JSON.parse(JSON.stringify(layer._placedComposition));
        }),
        layerGone: watchAcrossAChange(takeLayerAway),
        placedUnreadableAtTheRead: check(unreadableShell, 'composition-kept-read', waitOptions).verdict,
        placedUnreadableAtTheArm: check(unarmableShell, 'composition-kept-arm').verdict,
        eventsNotANumber: check(eventsNotANumberShell, 'composition-kept-read', {samples: 3, events: 'one'}).verdict,
    }, {
        withNoEvent: [PENDING, '3 of 3 Samples and 0 of 1 cockpit client event(s) since the composition was noted'],
        withTheEvent: [OK, `over ${eventSpan} the extension kept its composition, the same object, the layer ` +
            "placed by the same, and decided no count of Sessions' columns (1 so far, the last at laid-out)"],
        clientListeners: [1, 0],
        keptAcrossTheChange: OK,
        composedAndLaidOutAnew: `${BAD}: the cockpit was composed again within ${eventSpan}; the layer was placed ` +
            `by another composition within ${eventSpan}; the count of Sessions' columns was decided 1 time(s) ` +
            `within ${eventSpan}, last at laid-out`,
        placedByAnother: `${BAD}: the layer was placed by another composition within ${eventSpan}`,
        layerGone: `${BAD}: the layer was placed by another composition within ${eventSpan}`,
        placedUnreadableAtTheRead: COULD_NOT_JUDGE, placedUnreadableAtTheArm: COULD_NOT_JUDGE,
        eventsNotANumber: COULD_NOT_JUDGE,
    });
});

test('cockpit check: composition-geometry wants a count of Sessions\' columns held, the tile\'s own, once the ' +
    'sessions are known (the cockpit client live, its sessions source not stale, herdr not running or its rows a ' +
    'list): bad for none held, which composes and draws one column and so agrees with itself, and for a count ' +
    'that is not the tile\'s; ok with none held while they are not known (no source yet, a stale one, a client ' +
    'not live, rows that are no list); could-not-judge where the client\'s sources cannot be read', async () => {
    const narrowWorkArea = {x: 0, y: 32, width: 1280, height: 688};
    const holdNoCount = shell => composeFakeAgain(shell, {sessionsColumnCount: null});
    /** Holds no count, with the cockpit client changed first. */
    const noCountWith = changeClient => shell => {
        changeClient(shell.stateObj._cockpitClient);
        holdNoCount(shell);
    };
    const narrowComposition = composeFakeAgain(makeHealthyShell(), {workArea: narrowWorkArea});
    assertEqual({
        // On the narrow work area two columns held compose one: the tile's count is not the count held.
        narrowComposition: [narrowComposition.isDrawn, narrowComposition.sessions.columnCount],
        verdicts: await verdictsOfCases('composition-geometry', {
            'none-held-with-the-sessions-known': {breakShell: holdNoCount, options: COMPOSITION_OPTIONS,
                needle: "with the sessions known the extension holds null columns of Sessions, not the tile's 1"},
            'none-held-with-herdr-not-running': {breakShell: noCountWith(client => {
                client.sessionsSource = {herdrRunning: false, rows: null};
            }), options: COMPOSITION_OPTIONS, needle: 'with the sessions known the extension holds null columns'},
            'a-count-that-is-not-the-tiles': {breakShell: shell => {
                composeFakeAgain(shell, {workArea: narrowWorkArea});
            }, options: COMPOSITION_OPTIONS,
            needle: "with the sessions known the extension holds 2 columns of Sessions, not the tile's 1"},
            'none-held-before-the-first-answer': {breakShell: noCountWith(client => {
                client.sessionsSource = null;
            }), options: COMPOSITION_OPTIONS},
            'none-held-with-a-stale-source': {breakShell: noCountWith(client => {
                client.isSessionsSourceStale = true;
            }), options: COMPOSITION_OPTIONS},
            'none-held-with-the-client-not-live': {breakShell: noCountWith(client => {
                client.state = 'vanished';
            }), options: COMPOSITION_OPTIONS},
            'none-held-with-rows-that-are-no-list': {breakShell: noCountWith(client => {
                client.sessionsSource = {herdrRunning: null, rows: null};
            }), options: COMPOSITION_OPTIONS},
            'none-held-and-the-sources-unreadable': {breakShell: noCountWith(client => {
                Object.defineProperty(client, 'sourcesByName', {value: undefined});
            }), options: COMPOSITION_OPTIONS, needle: '(sourcesByName)'},
        }),
    }, {
        narrowComposition: [true, 1],
        verdicts: {
            'none-held-with-the-sessions-known': `${BAD}+needle`,
            'none-held-with-herdr-not-running': `${BAD}+needle`, 'a-count-that-is-not-the-tiles': `${BAD}+needle`,
            'none-held-before-the-first-answer': OK, 'none-held-with-a-stale-source': OK,
            'none-held-with-the-client-not-live': OK, 'none-held-with-rows-that-are-no-list': OK,
            'none-held-and-the-sources-unreadable': `${COULD_NOT_JUDGE}+needle`,
        },
    });
});

test('cockpit check: layer-note notes the layer, and composition-geometry with isLayerNoted is ok for that layer ' +
    'holding the layout the cockpit client now holds, as one rebuilt from an edited layout does; bad for another ' +
    'layer object (replaced, not rebuilt), for none noted, for a layer left with its old layout after the edit, ' +
    'and after lock-path, which forgets the layer noted, so the check keeps no layer the disable destroyed; ' +
    'without isLayerNoted another layer is not asked about; layer-note is bad with no layer', async () => {
    const notedOptions = {...COMPOSITION_OPTIONS, isLayerNoted: true};
    /** The layout edited as the harness edits it: the first group's caption shortened by its last letter. */
    const editedLayout = {groups: [{...LAYOUT.groups[0], caption: 'MACHIN'}, LAYOUT.groups[1]]};
    const editedOptions = {...notedOptions, expectedCaptions: ['MACHIN', 'AGENTS']};
    /**
     * Notes the fake's layer, lets the extension answer an edited layout, and asks composition-geometry.
     *
     * @param {function(object): void} [answerTheEdit] - What the extension does with the edited layout.
     * @param {object} [options] - composition-geometry's options.
     * @returns {Promise<string>} The verdict and detail.
     */
    const askAfterNoting = async (answerTheEdit = () => {}, options = notedOptions) => {
        const shell = makeHealthyShell();
        const noted = check(shell, 'layer-note');
        answerTheEdit(shell);
        const answer = await check(shell, 'composition-geometry', options);
        return `${noted.verdict}/${answer.verdict}: ${answer.detail}`;
    };
    /** Another layer object in the old one's place, reading as it does: an add where a rebuild was due. */
    const replaceTheLayer = shell => {
        shell.stateObj._layer = Object.create(shell.stateObj._layer);
    };
    const noneNotedShell = makeHealthyShell();
    const noLayerShell = makeHealthyShell();
    takeLayerAway(noLayerShell);
    const lockedShell = makeHealthyShell();
    lockedShell.oldLayer = lockedShell.stateObj._layer;
    check(lockedShell, 'layer-note');
    /** What the check keeps between its requests, in the fake shell's own globalThis. */
    const checkStateOf = shell => shell.scope.globalThis.__resourcePulseCockpitCheck;
    const layerNotedBeforeLockPath = checkStateOf(lockedShell).notedLayer;
    const lockPathAnswer = await check(lockedShell, 'lock-path', {timeoutMs: SHORT_TIMEOUT_MS});
    assertEqual({
        sameLayer: (await askAfterNoting()).split(':')[0],
        replaced: (await askAfterNoting(replaceTheLayer)).split(';')[0],
        replacedAndNotAskedAbout: (await askAfterNoting(replaceTheLayer, COMPOSITION_OPTIONS)).split(':')[0],
        // The client holds the edited layout and the layer was never told: its groups, and its plate, are the old.
        notRebuilt: (await askAfterNoting(shell => {
            shell.stateObj._cockpitClient.layout = editedLayout;
        }, editedOptions)).split(';').slice(0, 2).join(';'),
        noneNoted: (await check(noneNotedShell, 'composition-geometry', notedOptions)).detail.split(';')[0],
        forgottenAtLockPath: [layerNotedBeforeLockPath === lockedShell.oldLayer, lockPathAnswer.verdict,
            checkStateOf(lockedShell).notedLayer,
            (await check(lockedShell, 'composition-geometry', notedOptions)).detail.split(';')[0]],
        noLayerToNote: check(noLayerShell, 'layer-note').verdict,
    }, {
        sameLayer: `${OK}/${OK}`,
        replaced: `${OK}/${BAD}: the layer is not the one noted before its layout was edited: replaced, not rebuilt`,
        replacedAndNotAskedAbout: `${OK}/${OK}`,
        notRebuilt: `${OK}/${BAD}: the layer's layout is not the one the cockpit client holds; the layer's layout ` +
            'has the groups MACHINE, AGENTS, not MACHIN, AGENTS',
        noneNoted: 'the layer is not the one noted before its layout was edited: replaced, not rebuilt',
        forgottenAtLockPath: [true, OK, null,
            'the layer is not the one noted before its layout was edited: replaced, not rebuilt'],
        noLayerToNote: BAD,
    });
});

test('cockpit check: layer-interactive is ok while the layer takes the pointer with no DESKTOP window, reactive ' +
    'rows, each row built for a session, and reactive caption cells, monitor lanes and shown "+N more" lines; bad ' +
    'for each of those; could-not-judge without the interactive mark, or cells or lanes it cannot read', async () => {
    assertEqual(await verdictsOfCases('layer-interactive', {
        healthy: {},
        'more-line-shown': {breakShell: shell => {
            showMoreLine(shell, 'idle', 2);
        }},
        'cell-not-reactive': {breakShell: shell => {
            plateCellOf(shell, 'plate:1', CockpitCaption.WAITING).reactive = false;
        }, needle: 'a caption cell of plate:1 does not take the pointer'},
        'lane-not-reactive': {breakShell: shell => {
            layerTileOf(shell, 'system')._laneHoverRows[2].actor.reactive = false;
        }, needle: 'a lane of the monitor tile does not take the pointer'},
        'more-line-not-reactive': {breakShell: shell => {
            showMoreLine(shell, 'idle', 2).reactive = false;
        }, needle: 'a shown "+N more" line does not take the pointer'},
        'cells-unreadable': {breakShell: shell => {
            delete shell.stateObj._layer._partsById.get('plate:0')._cells;
        }},
        'lanes-unreadable': {breakShell: shell => {
            delete layerTileOf(shell, 'system')._laneHoverRows;
        }},
        'not-interactive': {breakShell: shell => {
            shell.stateObj._layer._isInteractive = false;
        }, needle: 'does not take the pointer'},
        'desktop-window': {breakShell: shell => {
            const desktopWindow = new FakeWindow(shell.display, 99, 'ding');
            desktopWindow.windowType = WINDOW_TYPE.DESKTOP;
            shell.display.windows.push(desktopWindow);
        }, needle: 'a DESKTOP window shows'},
        'row-not-reactive': {breakShell: shell => {
            layerSessionRows(shell)[1].actor.reactive = false;
        }, needle: 'a shown session row does not take the pointer'},
        'no-row': {breakShell: shell => {
            layerTileOf(shell, 'sessions')._columns._rows.forEach(row => {
                row.actor.visible = false;
            });
        }, needle: 'the Sessions tile shows no row'},
        'row-with-no-session': {breakShell: shell => {
            layerSessionRows(shell)[0].sessionId = null;
        }, needle: '1 row(s) built that no draw gave a session'},
        'no-mark': {breakShell: shell => {
            delete shell.stateObj._layer._isInteractive;
        }},
    }), {
        healthy: OK, 'more-line-shown': OK, 'cell-not-reactive': `${BAD}+needle`, 'lane-not-reactive': `${BAD}+needle`,
        'more-line-not-reactive': `${BAD}+needle`, 'cells-unreadable': COULD_NOT_JUDGE,
        'lanes-unreadable': COULD_NOT_JUDGE, 'not-interactive': `${BAD}+needle`, 'desktop-window': `${BAD}+needle`,
        'row-not-reactive': `${BAD}+needle`, 'no-row': `${BAD}+needle`, 'row-with-no-session': `${BAD}+needle`,
        'no-mark': COULD_NOT_JUDGE,
    });
});

test('cockpit check: session-row-point gives the middle of the first session row of the layer\'s Sessions tile ' +
    '(the first of its first column, though a row atop its second column stands higher) or the dropdown\'s (the ' +
    'first shown by its place, whatever its index) with its id, name and tooltip; bad with no row shown or off ' +
    'screen, or no tile; could-not-judge for an unknown surface or rows it cannot read', async () => {
    const shell = makeHealthyShell();
    const layerPoint = check(shell, 'session-row-point', {surface: 'layer'});
    const dropdownPoint = check(shell, 'session-row-point', {surface: 'dropdown'});
    const pick = ({verdict, x, y, sessionId, name, tooltipText}) => ({verdict, x, y, sessionId, name, tooltipText});
    // The fake's first row of the first column: 10 px in from the tile's left and 40 px down, 300 x 24.
    const firstLayerRowMiddle = {x: TILE_RECTS_BY_CARD_ID.sessions.x + 160, y: TILE_RECTS_BY_CARD_ID.sessions.y + 52};
    assertEqual({
        layer: pick(layerPoint), dropdown: pick(dropdownPoint),
        rowsInTheirBuiltOrder: layerTileOf(shell, 'sessions')._columns._rows.map(row => row._name.text),
    }, {
        layer: {verdict: OK, ...firstLayerRowMiddle, sessionId: 'w1:p1', name: 'alpha-sync',
            tooltipText: 'alpha-sync\npane p1'},
        dropdown: {verdict: OK, x: 2760, y: 312, sessionId: 'w1:p1', name: 'alpha-sync',
            tooltipText: 'alpha-sync\npane p1'},
        rowsInTheirBuiltOrder: [SECOND_COLUMN_SESSION_NAME, ...SESSION_NAMES],
    });
    assertEqual(await verdictsOfCases('session-row-point', {
        'no-row': {breakShell: shell_ => {
            layerTileOf(shell_, 'sessions')._columns._rows.forEach(row => {
                row.sessionId = null;
            });
        }, options: {surface: 'layer'}, needle: 'shows no session row'},
        'off-screen': {breakShell: shell_ => {
            dropdownTileRow(shell_, 'alpha-sync').actor.mapped = false;
        }, options: {surface: 'dropdown'}, needle: 'is not on screen'},
        'no-dropdown-tile': {breakShell: shell_ => {
            shell_.stateObj._indicator._dropdownSessions._sessionsTile = null;
        }, options: {surface: 'dropdown'}, needle: 'the dropdown has no Sessions tile'},
        'tile-rows-unreadable': {breakShell: shell_ => {
            delete shell_.stateObj._indicator._dropdownSessions._sessionsTile._columns._rows;
        }, options: {surface: 'dropdown'}},
        'unknown-surface': {options: {surface: 'panel'}},
        'rows-unreadable': {breakShell: shell_ => {
            delete layerTileOf(shell_, 'sessions')._columns._rows;
        }, options: {surface: 'layer'}},
        'no-layer-sessions-tile': {breakShell: shell_ => {
            shell_.stateObj._layer._partsById.delete('sessions');
        }, options: {surface: 'layer'}, needle: 'the layer draws no sessions tile'},
    }), {
        'no-row': `${BAD}+needle`, 'off-screen': `${BAD}+needle`, 'no-dropdown-tile': `${BAD}+needle`,
        'tile-rows-unreadable': COULD_NOT_JUDGE, 'unknown-surface': COULD_NOT_JUDGE, 'rows-unreadable': COULD_NOT_JUDGE,
        'no-layer-sessions-tile': `${BAD}+needle`,
    });
});

/**
 * Shows a surface's tooltip with a text, as the tooltip's own show does (CockpitTooltip._show(), which raises its
 * label above its siblings first).
 *
 * @param {object} shell - From makeHealthyShell.
 * @param {string} surface - 'layer' or 'dropdown'.
 * @param {string} text - Its text.
 * @param {{isRaised?: boolean}} [how] - isRaised false shows it as the extension did before it raised the label.
 * @returns {object} The tooltip.
 */
function showTooltip(shell, surface, text, {isRaised = true} = {}) {
    const tooltip = surface === 'layer' ? shell.stateObj._layer._tooltip : shell.stateObj._indicator._dropdownSessions._sessionsTooltip;
    tooltip._isShown = true;
    if (isRaised)
        tooltip._label.get_parent()?.set_child_above_sibling(tooltip._label, null);
    tooltip._label.visible = true;
    tooltip._label.text = text;
    return tooltip;
}

/**
 * Opens the dropdown as the shell does (the fake's open() raises the menu's actor, as PopupMenu.open() does).
 *
 * @param {object} shell - From makeHealthyShell.
 * @returns {void}
 */
function openDropdown(shell) {
    shell.stateObj._indicator.menu.open(false);
}

test('cockpit check: tooltip-shown is ok for the row\'s text drawn above the tile or the open menu; bad when not ' +
    'shown, off screen, with another text, or under the tile or the menu (a label not raised since the menu opened ' +
    'raised itself); could-not-judge when the stacking cannot be told; tooltip-hidden judges the reverse', async () => {
    const shownText = 'alpha-sync\npane p1';
    const shownOptions = surface => ({surface, tooltipText: shownText});
    assertEqual(await verdictsOfCases('tooltip-shown', {
        'layer-shown': {breakShell: shell => showTooltip(shell, 'layer', shownText), options: shownOptions('layer')},
        'dropdown-shown': {breakShell: shell => {
            openDropdown(shell);
            showTooltip(shell, 'dropdown', shownText);
        }, options: shownOptions('dropdown')},
        'not-shown': {options: shownOptions('layer'), needle: "the layer's tooltip is not shown"},
        'off-screen': {breakShell: shell => {
            showTooltip(shell, 'layer', shownText)._label.mapped = false;
        }, options: shownOptions('layer'), needle: 'marked shown but not on screen'},
        'other-text': {breakShell: shell => showTooltip(shell, 'layer', 'beta-docs'), options: shownOptions('layer'),
            needle: "reads 'beta-docs'"},
        'under-the-tile': {breakShell: shell => {
            const label = showTooltip(shell, 'layer', shownText)._label;
            shell.windowGroup.add_child(label);
            shell.windowGroup.remove_child(shell.backgroundGroup);
            shell.windowGroup.add_child(shell.backgroundGroup);
        }, options: shownOptions('layer'), needle: 'drawn under the tile'},
        'under-the-menu': {breakShell: shell => {
            openDropdown(shell);
            showTooltip(shell, 'dropdown', shownText, {isRaised: false});
        }, options: shownOptions('dropdown'), needle: 'drawn under the menu'},
        'no-shared-ancestor': {breakShell: shell => {
            const label = showTooltip(shell, 'layer', shownText)._label;
            label.get_parent().remove_child(label);
        }, options: shownOptions('layer')},
    }), {
        'layer-shown': OK, 'dropdown-shown': OK, 'not-shown': `${BAD}+needle`, 'off-screen': `${BAD}+needle`,
        'other-text': `${BAD}+needle`, 'under-the-tile': `${BAD}+needle`, 'under-the-menu': `${BAD}+needle`,
        'no-shared-ancestor': COULD_NOT_JUDGE,
    });
    assertEqual(await verdictsOfCases('tooltip-hidden', {
        hidden: {options: {surface: 'dropdown'}},
        shown: {breakShell: shell => showTooltip(shell, 'dropdown', shownText), options: {surface: 'dropdown'},
            needle: "the dropdown's tooltip is still shown"},
        unreadable: {breakShell: shell => {
            delete shell.stateObj._layer._tooltip._isShown;
        }, options: {surface: 'layer'}},
    }), {hidden: OK, shown: `${BAD}+needle`, unreadable: COULD_NOT_JUDGE});
});

test('cockpit check: pointer-part gives the middle of a part a pointer step hovers: a plate\'s "Waiting on you", ' +
    'with the session a click on it goes to (the waiting bay\'s first, lib/sessionOrder.js); a plate\'s CPU wait; ' +
    'the monitor tile\'s CPU lane, with its rectangle on the stage (the plot perf --pointer points at); the ' +
    'Sessions tile\'s shown "+N more" line; the open dropdown\'s "Waiting on ' +
    'you". No "+N more" line is ok while the tile lists every session, bad while it does not; bad for an unlit ' +
    'waiting caption, a part off screen or a caption no plate shows; could-not-judge for an unknown part or ' +
    'surface, the dropdown closed, or cells it cannot read', async () => {
    const shell = makeHealthyShell();
    giveClientSessions(shell);
    const pointedPart = async (surface, part) => {
        const {verdict, x, y, isShown, sessionId} = await check(shell, 'pointer-part', {surface, part});
        return {verdict, x, y, isShown, sessionId};
    };
    const waiting = await pointedPart('layer', 'waiting');
    const cpuWait = await pointedPart('layer', 'cpu-wait');
    const cpuLane = await pointedPart('layer', 'cpu-lane');
    const {rect: cpuLaneRect} = await check(shell, 'pointer-part', {surface: 'layer', part: 'cpu-lane'});
    const noMoreLine = await pointedPart('layer', 'more');
    giveClientSessions(shell, [...LISTED_SESSION_ROWS, ...UNLISTED_SESSION_ROWS]);
    showMoreLine(shell, 'idle', UNLISTED_SESSION_ROWS.length);
    const moreLine = await pointedPart('layer', 'more');
    openDropdown(shell);
    const dropdownWaiting = await pointedPart('dropdown', 'waiting');
    const systemRect = TILE_RECTS_BY_CARD_ID.system;
    const sessionsRect = TILE_RECTS_BY_CARD_ID.sessions;
    // The fake captions' line leads with the waiting caption's cell, at the line's top left.
    const waitingWords = `${FIXTURE_WAITING_COUNT_TEXT} WAITING ON YOU`;
    const waitingCellWidthPx = waitingWords.length * CAPTION_CELL_CHARACTER_WIDTH_PX + CAPTION_CELL_PADDING_PX;
    assertEqual({waiting, cpuWait, cpuLane, noMoreLine, moreLine, dropdownWaiting}, {
        waiting: {verdict: OK, ...plateCellMiddle('plate:1', CockpitCaption.WAITING), isShown: true,
            sessionId: LONGEST_WAITING_SESSION_ID},
        cpuWait: {verdict: OK, ...plateCellMiddle('plate:0', MachineCaption.CPU_WAIT), isShown: true, sessionId: null},
        cpuLane: {verdict: OK, x: systemRect.x + systemRect.width / 2,
            y: systemRect.y + MONITOR_LANES_TOP_PX + MONITOR_LANE_HEIGHT_PX / 2, isShown: true, sessionId: null},
        noMoreLine: {verdict: OK, isShown: false},
        moreLine: {verdict: OK, x: sessionsRect.x + 160, y: sessionsRect.y + MORE_LINE_TOP_PX + 12, isShown: true,
            sessionId: null},
        dropdownWaiting: {verdict: OK, x: waitingCellWidthPx / 2, y: CAPTION_CELL_HEIGHT_PX / 2, isShown: true,
            sessionId: LONGEST_WAITING_SESSION_ID},
    });
    // The fake lanes stand 10 px in from the tile's sides (makeMonitorLanes), the CPU trace's first.
    assertEqual(cpuLaneRect, {x: systemRect.x + 10, y: systemRect.y + MONITOR_LANES_TOP_PX,
        width: systemRect.width - 20, height: MONITOR_LANE_HEIGHT_PX});
    assertEqual(await verdictsOfCases('pointer-part', {
        'waiting-unlit': {breakShell: shell_ => {
            giveClientSessions(shell_);
            shell_.stateObj._indicator._litCaptions = {captions: [OFFLINE_CAPTION_ID]};
        }, options: {surface: 'layer', part: 'waiting'},
        needle: '"Waiting on you" is not lit, with 2 sessions waiting'},
        'off-screen': {breakShell: shell_ => {
            plateCellOf(shell_, 'plate:0', MachineCaption.CPU_WAIT).mapped = false;
        }, options: {surface: 'layer', part: 'cpu-wait'}, needle: 'the plate\'s "CPU wait" cell is not on screen'},
        'no-plate-shows-it': {breakShell: shell_ => {
            const plate = shell_.stateObj._layer._partsById.get('plate:0');
            plate._plateCaptions = {groupCaption: 'MACHINE', captions: []};
            plate._cells = [];
        }, options: {surface: 'layer', part: 'cpu-wait'}, needle: 'no caption plate shows "CPU wait"'},
        'sessions-not-listed': {breakShell: shell_ => {
            giveClientSessions(shell_, [...LISTED_SESSION_ROWS, ...UNLISTED_SESSION_ROWS]);
        }, options: {surface: 'layer', part: 'more'},
        needle: '2 session(s) the Sessions tile does not list, and no "+N more" line shows'},
        'dropdown-closed': {breakShell: shell_ => giveClientSessions(shell_),
            options: {surface: 'dropdown', part: 'waiting'}},
        'unknown-part': {options: {surface: 'layer', part: 'heaviest'}},
        'unknown-surface': {options: {surface: 'panel', part: 'waiting'}},
        'cells-unreadable': {breakShell: shell_ => {
            delete shell_.stateObj._layer._partsById.get('plate:1')._cells;
        }, options: {surface: 'layer', part: 'waiting'}},
    }), {
        'waiting-unlit': `${BAD}+needle`, 'off-screen': `${BAD}+needle`, 'no-plate-shows-it': `${BAD}+needle`,
        'sessions-not-listed': `${BAD}+needle`, 'dropdown-closed': COULD_NOT_JUDGE, 'unknown-part': COULD_NOT_JUDGE,
        'unknown-surface': COULD_NOT_JUDGE, 'cells-unreadable': COULD_NOT_JUDGE,
    });
});

test('cockpit check: part-hover is ok when a part of the layer is hovered as asked, by its actor\'s hover (St\'s ' +
    'track_hover; the monitor tile\'s CPU plot for perf --pointer), and answers it; bad when it is not, naming the ' +
    'part and where the pointer was to be; could-not-judge for isHovered not true or false, a part not shown or not ' +
    'there, an unknown part or surface, or plot areas it cannot read', async () => {
    const cpuPlotOptions = isHovered => ({surface: 'layer', part: 'cpu-plot', isHovered});
    const hoverCpuPlot = shell => {
        layerTileOf(shell, 'system')._plotAreaRows[0].actor.hover = true;
    };
    const hoveredShell = makeHealthyShell();
    hoverCpuPlot(hoveredShell);
    const hoveredAnswer = await check(hoveredShell, 'part-hover', cpuPlotOptions(true));
    const notHoveredAnswer = await check(makeHealthyShell(), 'part-hover', cpuPlotOptions(false));
    assertEqual({
        hovered: [hoveredAnswer.verdict, hoveredAnswer.isHovered],
        notHovered: [notHoveredAnswer.verdict, notHoveredAnswer.isHovered],
    }, {hovered: [OK, true], notHovered: [OK, false]});
    assertEqual(await verdictsOfCases('part-hover', {
        'cpu-wait-hovered': {breakShell: shell => {
            plateCellOf(shell, 'plate:0', MachineCaption.CPU_WAIT).hover = true;
        }, options: {surface: 'layer', part: 'cpu-wait', isHovered: true}},
        'cpu-lane-not-hovered': {options: {surface: 'layer', part: 'cpu-lane', isHovered: false}},
        'hovered-where-off': {breakShell: hoverCpuPlot, options: cpuPlotOptions(false),
            needle: "the monitor tile's CPU plot is hovered, where the pointer is to be off it"},
        'not-hovered-where-on': {options: cpuPlotOptions(true),
            needle: "the monitor tile's CPU plot is not hovered, where the pointer is to be on it"},
        'not-a-boolean': {options: cpuPlotOptions('yes')},
        'no-more-line': {options: {surface: 'layer', part: 'more', isHovered: false}},
        'unknown-part': {options: {surface: 'layer', part: 'heaviest', isHovered: false}},
        dropdown: {options: {surface: 'dropdown', part: 'waiting', isHovered: false}},
        'plot-unreadable': {breakShell: shell => {
            delete layerTileOf(shell, 'system')._plotAreaRows;
        }, options: cpuPlotOptions(false)},
        'no-plot-area': {breakShell: shell => {
            layerTileOf(shell, 'system')._plotAreaRows = [];
        }, options: cpuPlotOptions(true), needle: 'the monitor tile has no CPU plot area'},
    }), {
        'cpu-wait-hovered': OK, 'cpu-lane-not-hovered': OK, 'hovered-where-off': `${BAD}+needle`,
        'not-hovered-where-on': `${BAD}+needle`, 'not-a-boolean': COULD_NOT_JUDGE, 'no-more-line': COULD_NOT_JUDGE,
        'unknown-part': COULD_NOT_JUDGE, dropdown: COULD_NOT_JUDGE, 'plot-unreadable': COULD_NOT_JUDGE,
        'no-plot-area': `${COULD_NOT_JUDGE}+needle`,
    });
});

test('cockpit check: pointer-part gives the monitor tile\'s CPU plot, the area over its CPU trace where the moment ' +
    'shows (monitorTile.js _plotAreaRows, not the CPU lane\'s present in the now column): its middle and its ' +
    'rectangle on the stage, the plot perf --pointer points at; part-tooltip is could-not-judge there, the plot ' +
    'showing no tooltip; plot areas it cannot read are could-not-judge, and a tile with none is bad', async () => {
    const shell = makeHealthyShell();
    const plotTarget = {surface: 'layer', part: 'cpu-plot'};
    const {verdict, x, y, rect, isShown} = await check(shell, 'pointer-part', plotTarget);
    const tooltipAnswer = await check(shell, 'part-tooltip', plotTarget);
    const systemRect = TILE_RECTS_BY_CARD_ID.system;
    // The fake plot areas stand 10 px in from the tile's left, its left half wide (makeMonitorPlotAreas).
    const plotWidthPx = Math.floor((systemRect.width - 20) / 2);
    assertEqual({cpuPlot: {verdict, x, y, rect, isShown}, tooltip: tooltipAnswer.verdict}, {
        cpuPlot: {
            verdict: OK, x: systemRect.x + 10 + plotWidthPx / 2,
            y: systemRect.y + MONITOR_LANES_TOP_PX + MONITOR_LANE_HEIGHT_PX / 2,
            rect: {x: systemRect.x + 10, y: systemRect.y + MONITOR_LANES_TOP_PX, width: plotWidthPx,
                height: MONITOR_LANE_HEIGHT_PX},
            isShown: true,
        },
        tooltip: COULD_NOT_JUDGE,
    });
    assertEqual(await verdictsOfCases('pointer-part', {
        'plot-unreadable': {breakShell: shell_ => {
            delete layerTileOf(shell_, 'system')._plotAreaRows;
        }, options: plotTarget},
        'no-plot-area': {breakShell: shell_ => {
            layerTileOf(shell_, 'system')._plotAreaRows = [];
        }, options: plotTarget, needle: 'the monitor tile has no CPU plot area'},
    }), {'plot-unreadable': COULD_NOT_JUDGE, 'no-plot-area': `${BAD}+needle`});
});

test('cockpit check: pointer-part gives Heaviest\'s app-row, the first row by CPU then by memory of the app the ' +
    'window of a pid names by its Wayland app id (the probe window\'s app, which the replay ranks): its middle on the ' +
    'stage; a row of that app only in the memory ranking is found there; a window of an app Heaviest shows no row of, ' +
    'or a hidden row of it, is bad; no window of the pid, or one with no app id, is could-not-judge', async () => {
    const probeGroupKey = `app:${PROBE_WINDOW_APP_ID}`;
    const probeSlotsOf = (shell_, fieldName) =>
        layerTileOf(shell_, 'apps')[fieldName].rowSlots.filter(rowSlot => rowSlot.row?.groupKey === probeGroupKey);
    // The fake rows have no size; the probe's are given one, by CPU above its row by memory.
    const giveProbeRowsRects = shell_ => {
        probeSlotsOf(shell_, '_cpuColumn').forEach(rowSlot => {
            rowSlot.hoverRow.actor.rect = {x: 900, y: 300, width: 200, height: 20};
        });
        probeSlotsOf(shell_, '_memoryColumn').forEach(rowSlot => {
            rowSlot.hoverRow.actor.rect = {x: 900, y: 500, width: 200, height: 20};
        });
    };
    const hideProbeRowsOf = (shell_, fieldName) => probeSlotsOf(shell_, fieldName).forEach(rowSlot => {
        rowSlot.hoverRow.actor.visible = false;
    });
    const shell = makeHealthyShell();
    giveProbeRowsRects(shell);
    const appRowTarget = {surface: 'layer', part: 'app-row', pid: PROBE_PID};
    const {verdict, x, y, isShown, sessionId, detail} = await check(shell, 'pointer-part', appRowTarget);
    assertEqual({verdict, x, y, isShown, sessionId, namesTheRow: detail.includes("Heaviest's row of Probe")}, {
        verdict: OK, x: 1000, y: 310, isShown: true, sessionId: null, namesTheRow: true,
    });
    const memoryRowAnswer = await check((() => {
        const memoryOnlyShell = makeHealthyShell();
        giveProbeRowsRects(memoryOnlyShell);
        hideProbeRowsOf(memoryOnlyShell, '_cpuColumn');
        return memoryOnlyShell;
    })(), 'pointer-part', appRowTarget);
    assertEqual({verdict: memoryRowAnswer.verdict, y: memoryRowAnswer.y}, {verdict: OK, y: 510});
    assertEqual(await verdictsOfCases('pointer-part', {
        'no-row-of-the-app': {breakShell: shell_ => {
            shell_.probeWindow.appId = 'org.example.Unranked';
        }, options: appRowTarget, needle: 'Heaviest shows no row of app:org.example.Unranked'},
        'hidden-row': {breakShell: shell_ => {
            hideProbeRowsOf(shell_, '_cpuColumn');
            hideProbeRowsOf(shell_, '_memoryColumn');
        }, options: appRowTarget, needle: `Heaviest shows no row of ${probeGroupKey}`},
        'no-window': {options: {...appRowTarget, pid: 1}, needle: 'no window of pid 1'},
        'no-app-id': {breakShell: shell_ => {
            shell_.probeWindow.appId = null;
        }, options: appRowTarget, needle: `the window of pid ${PROBE_PID} has no app id`},
    }), {
        'no-row-of-the-app': `${BAD}+needle`, 'hidden-row': `${BAD}+needle`,
        'no-window': `${COULD_NOT_JUDGE}+needle`, 'no-app-id': `${COULD_NOT_JUDGE}+needle`,
    });
    assertEqual(await verdictsOfCases('pointer-part', {
        'no-pid': {options: {surface: 'layer', part: 'app-row'}, needle: 'app-row needs the pid of a window'},
    }), {'no-pid': `${COULD_NOT_JUDGE}+needle`});
    assertEqual(await verdictsOfCases('part-tooltip', {
        'app-row': {options: appRowTarget, needle: "Heaviest's rows show a tooltip of their own"},
    }), {'app-row': `${COULD_NOT_JUDGE}+needle`});
    const hoverAnswer = await check(shell, 'part-hover', {...appRowTarget, isHovered: false});
    assertEqual({verdict: hoverAnswer.verdict, isHovered: hoverAnswer.isHovered}, {verdict: OK, isHovered: false});
});

test('cockpit check: app-row-clickable is ok while Heaviest\'s row of the app of the window of a pid takes a click ' +
    '(its id its group key, as the tile sets it once the hover finds the app\'s window), bad while it takes none or ' +
    'Heaviest shows no row of the app, so a poll waits; no pid, or no window of it, is could-not-judge', async () => {
    const probeGroupKey = `app:${PROBE_WINDOW_APP_ID}`;
    const probeOptions = {pid: PROBE_PID};
    const healthyAnswer = await check(makeHealthyShell(), 'app-row-clickable', probeOptions);
    assertEqual({verdict: healthyAnswer.verdict, namesTheRow: healthyAnswer.detail.includes("Heaviest's row of Probe")},
        {verdict: OK, namesTheRow: true});
    assertEqual(await verdictsOfCases('app-row-clickable', {
        'takes-no-click': {breakShell: shell_ => {
            layerTileOf(shell_, 'apps')._cpuColumn.rowSlots
                .filter(rowSlot => rowSlot.row?.groupKey === probeGroupKey)
                .forEach(rowSlot => {
                    rowSlot.hoverRow.rowId = null;
                });
        }, options: probeOptions, needle: "Heaviest's row of Probe takes no click yet"},
        'no-row-of-the-app': {breakShell: shell_ => {
            shell_.probeWindow.appId = 'org.example.Unranked';
        }, options: probeOptions, needle: 'Heaviest shows no row of app:org.example.Unranked'},
        'no-pid': {options: {}, needle: 'app-row needs the pid of a window'},
        'no-window': {options: {pid: 1}, needle: 'no window of pid 1'},
    }), {
        'takes-no-click': `${BAD}+needle`, 'no-row-of-the-app': `${BAD}+needle`,
        'no-pid': `${COULD_NOT_JUDGE}+needle`, 'no-window': `${COULD_NOT_JUDGE}+needle`,
    });
});

/**
 * Shows a tooltip with a text, as its own show does: its label raised above its siblings, shown, its text set.
 *
 * @param {{_isShown: boolean, _label: FakeActor}} tooltip - A fake tooltip (makeTooltip).
 * @param {string} text - Its text.
 * @returns {void}
 */
function showPartTooltip(tooltip, text) {
    tooltip._isShown = true;
    tooltip._label.get_parent()?.set_child_above_sibling(tooltip._label, null);
    tooltip._label.visible = true;
    tooltip._label.text = text;
}

/**
 * A case's set-up for part-tooltip: the client given the tile's three sessions, then what the case prepares, the part
 * pointed at (pointer-part), what the case does after the point, and the part's tooltip shown with a text.
 *
 * @param {{surface: string, part: string}} target - The part.
 * @param {string} text - The text its tooltip shows.
 * @param {object} [steps] - The case's own steps.
 * @param {function(object): void} [steps.prepare] - Before the point.
 * @param {function(object): void} [steps.afterPoint] - After it.
 * @param {function(object): object} [steps.tooltipOf] - The part's tooltip; the layer's by default.
 * @returns {function(object): Promise<void>} The set-up.
 */
function pointThenShowTooltip(target, text, {
    prepare = () => {}, afterPoint = () => {}, tooltipOf = shell => shell.stateObj._layer._tooltip,
} = {}) {
    return async shell => {
        giveClientSessions(shell);
        prepare(shell);
        await check(shell, 'pointer-part', target);
        afterPoint(shell);
        showPartTooltip(tooltipOf(shell), text);
    };
}

test('cockpit check: part-tooltip is ok while the pointed part\'s tooltip shows the extension\'s own words for it ' +
    'now (lib/cockpitTooltipLines.js, for what the clients hold), above the part, and the hover restyled the part in ' +
    'nothing, but for a "+N more" line, which opens a menu and so lights; a session row\'s is judged by its words ' +
    'alone, since a row lights on hover; bad when not shown, with other lines, under the part, the part restyled, or ' +
    'a "+N more" line not lit; could-not-judge with no part, or another, pointed at first',
async () => {
    const readings = {
        litCaptions: [WAITING_CAPTION_ID, OFFLINE_CAPTION_ID], sessionRows: LISTED_SESSION_ROWS,
        pressureAvg10: PRESSURE_AVG10_PERCENT, lastSampleClockLabel: LAST_GOOD_CLOCK_LABEL,
    };
    const textOf = lines => lines.join('\n');
    const waitingText = textOf(captionTooltipLines(CockpitCaption.WAITING, readings));
    const cpuWaitText = textOf(captionTooltipLines(MachineCaption.CPU_WAIT, readings));
    const cpuLaneText = textOf(laneTooltipLines(MonitorLane.CPU, {
        values: [...CPU_HISTORY_FRACTIONS], isLive: true, lastGoodClockLabel: LAST_GOOD_CLOCK_LABEL,
        isActivatable: true, snapshot: CPU_NOW,
    }));
    const moreLineText =
        textOf([...moreLineTooltipLines(sessionsByUrgency(UNLISTED_SESSION_ROWS)), MORE_LINE_DESTINATION_LINE]);
    const sessionRowText = textOf(sessionTooltipLines(LISTED_SESSION_ROWS[0]));
    const layerTarget = part => ({surface: 'layer', part});
    const dropdownWaiting = {surface: 'dropdown', part: 'waiting'};
    const showMoreLineOverUnlisted = shell => {
        giveClientSessions(shell, [...LISTED_SESSION_ROWS, ...UNLISTED_SESSION_ROWS]);
        showMoreLine(shell, 'idle', UNLISTED_SESSION_ROWS.length);
    };
    const lightMoreLine = shell => {
        layerTileOf(shell, 'sessions')._columns._moreSlotByState.idle.hoverRow.actor.paintKey = 'hover';
    };
    assertEqual(await verdictsOfCases('part-tooltip', {
        waiting: {breakShell: pointThenShowTooltip(layerTarget('waiting'), waitingText),
            options: layerTarget('waiting')},
        'cpu-wait': {breakShell: pointThenShowTooltip(layerTarget('cpu-wait'), cpuWaitText),
            options: layerTarget('cpu-wait')},
        'cpu-lane': {breakShell: pointThenShowTooltip(layerTarget('cpu-lane'), cpuLaneText),
            options: layerTarget('cpu-lane')},
        more: {breakShell: pointThenShowTooltip(layerTarget('more'), moreLineText,
            {prepare: showMoreLineOverUnlisted, afterPoint: lightMoreLine}), options: layerTarget('more')},
        'dropdown-waiting': {breakShell: pointThenShowTooltip(dropdownWaiting, waitingText, {
            prepare: openDropdown, tooltipOf: shell => shell.stateObj._indicator._captionsTooltip,
        }), options: dropdownWaiting},
        'session-row': {breakShell: shell => {
            giveClientSessions(shell);
            showPartTooltip(shell.stateObj._layer._tooltip, sessionRowText);
        }, options: layerTarget('session-row')},
        'not-shown': {breakShell: async shell => {
            giveClientSessions(shell);
            await check(shell, 'pointer-part', layerTarget('waiting'));
        }, options: layerTarget('waiting'), needle: 'the plate\'s "Waiting on you" cell\'s tooltip is not shown'},
        'other-lines': {breakShell: pointThenShowTooltip(layerTarget('cpu-lane'), 'CPU: peak 99%, now'),
            options: layerTarget('cpu-lane'), needle: "tooltip reads 'CPU: peak 99%, now'"},
        // The label moved under the layer after its show, which raises it.
        'under-the-plate': {breakShell: async shell => {
            await pointThenShowTooltip(layerTarget('cpu-wait'), cpuWaitText)(shell);
            shell.windowGroup.add_child(shell.stateObj._layer._tooltip._label);
            shell.windowGroup.remove_child(shell.backgroundGroup);
            shell.windowGroup.add_child(shell.backgroundGroup);
        }, options: layerTarget('cpu-wait'), needle: 'tooltip is drawn under it'},
        restyled: {breakShell: pointThenShowTooltip(layerTarget('waiting'), waitingText, {
            afterPoint: shell => {
                plateCellOf(shell, 'plate:1', CockpitCaption.WAITING).paintKey = 'hover';
            },
        }), options: layerTarget('waiting'), needle: 'the hover restyled the plate\'s "Waiting on you" cell'},
        'more-unlit': {breakShell: pointThenShowTooltip(layerTarget('more'), moreLineText,
            {prepare: showMoreLineOverUnlisted}), options: layerTarget('more'),
        needle: 'the hover did not light the "+N more" line'},
        'nothing-pointed': {breakShell: shell => {
            giveClientSessions(shell);
            showPartTooltip(shell.stateObj._layer._tooltip, waitingText);
        }, options: layerTarget('waiting')},
        'another-pointed': {breakShell: pointThenShowTooltip(layerTarget('cpu-wait'), waitingText),
            options: layerTarget('waiting')},
    }), {
        waiting: OK, 'cpu-wait': OK, 'cpu-lane': OK, more: OK, 'dropdown-waiting': OK, 'session-row': OK,
        'not-shown': `${BAD}+needle`, 'other-lines': `${BAD}+needle`, 'under-the-plate': `${BAD}+needle`,
        restyled: `${BAD}+needle`, 'more-unlit': `${BAD}+needle`, 'nothing-pointed': COULD_NOT_JUDGE,
        'another-pointed': COULD_NOT_JUDGE,
    });
});

test('cockpit check: window-count counts normal windows; window-shown is ok for a window of the pid and bad until ' +
    'there is one; place-window-clear moves it to the first corner clear of the card, and window-clear is pending ' +
    'while it overlaps (the move may not have landed); no clear corner could not be judged: the harness\'s own setup',
    async () => {
    const shell = makeHealthyShell();
    const count = check(shell, 'window-count');
    const shown = check(shell, 'window-shown', PROBE_OPTIONS);
    const notYet = check(shell, 'window-shown', {pid: 77});
    // The Sessions tile starts at the work area's top-left corner here, so the first corner does not do.
    shell.stateObj._layer.tileRects = () => [{cardId: 'sessions', rect: {x: 0, y: 32, width: 600, height: 500}}];
    const placed = check(shell, 'place-window-clear', {pid: PROBE_PID, cardId: 'sessions'});
    const clear = check(shell, 'window-clear', {pid: PROBE_PID, cardId: 'sessions'});
    shell.probeWindow.frame = {x: 10, y: 40, ...WINDOW_SIZE};
    const overlapping = check(shell, 'window-clear', {pid: PROBE_PID, cardId: 'sessions'});
    shell.stateObj._layer.tileRects = () => [{cardId: 'sessions', rect: {...WORK_AREA}}];
    const nowhere = check(shell, 'place-window-clear', {pid: PROBE_PID, cardId: 'sessions'});
    const noWindow = check(shell, 'place-window-clear', {pid: 77, cardId: 'sessions'});
    assertEqual({
        count: [count.verdict, count.count], shown: [shown.verdict, shown.title], notYet: notYet.verdict,
        placed: [placed.verdict, placed.x, placed.y], clear: clear.verdict,
        overlapping: [overlapping.verdict, overlapping.detail.includes('overlaps the sessions card')],
        nowhere: [nowhere.verdict, nowhere.detail.includes('no corner of the work area')], noWindow: noWindow.verdict,
    }, {
        count: [OK, 2], shown: [OK, 'herdr-probe'], notYet: BAD, placed: [OK, 2752, 32], clear: OK,
        overlapping: [PENDING, true], nowhere: [COULD_NOT_JUDGE, true], noWindow: COULD_NOT_JUDGE,
    });
});

test('cockpit check: focused-window is ok once the window has the focus, unminimized and on top; bad when the focus ' +
    'is elsewhere, it is minimized, it did not rise, or it only demands attention; could-not-judge with no such ' +
    'window', async () => {
    assertEqual(await verdictsOfCases('focused-window', {
        healthy: {options: PROBE_OPTIONS},
        'focus-elsewhere': {breakShell: shell => {
            shell.display.focus_window = shell.decoyWindow;
        }, options: PROBE_OPTIONS, needle: "the focus is on pid 4343's window, not 4242's"},
        'no-focus': {breakShell: shell => {
            shell.display.focus_window = null;
        }, options: PROBE_OPTIONS, needle: 'no window has the focus'},
        minimized: {breakShell: shell => {
            shell.probeWindow.minimized = true;
        }, options: PROBE_OPTIONS, needle: 'still minimized'},
        'not-on-top': {breakShell: shell => {
            shell.display.stackOrder.reverse();
        }, options: PROBE_OPTIONS, needle: 'is not the topmost: it did not rise'},
        flashing: {breakShell: shell => {
            shell.probeWindow.demands_attention = true;
        }, options: PROBE_OPTIONS, needle: 'it flashed rather than rose'},
        'no-window': {options: {pid: 77}},
    }), {
        healthy: OK, 'focus-elsewhere': `${BAD}+needle`, 'no-focus': `${BAD}+needle`, minimized: `${BAD}+needle`,
        'not-on-top': `${BAD}+needle`, flashing: `${BAD}+needle`, 'no-window': COULD_NOT_JUDGE,
    });
});

test('cockpit check: activate-window, minimize-all, maximize-window (with no argument: Mutter 50.1 takes none) and ' +
    'minimize-window act on the windows; a window minimize-all cannot minimize could not be judged; ' +
    'windows-unchanged is ok when nothing moved since remember-windows, bad naming what did, could-not-judge with ' +
    'nothing remembered', () => {
    const shell = makeHealthyShell();
    check(shell, 'activate-window', {pid: DECOY_PID});
    const decoyFocused = check(shell, 'focused-window', {pid: DECOY_PID}).verdict;
    const minimized = check(shell, 'minimize-all');
    const allMinimized = shell.display.windows.every(window => window.minimized);
    check(shell, 'remember-windows');
    const unchanged = check(shell, 'windows-unchanged').verdict;
    const forgotten = check(shell, 'windows-unchanged').verdict;
    check(shell, 'remember-windows');
    check(shell, 'maximize-window', PROBE_OPTIONS);
    const maximizeArgumentLists = shell.probeWindow.maximizeArgumentLists;
    const unminimizedByMaximize = !shell.probeWindow.minimized;
    const moved = check(shell, 'windows-unchanged');
    check(shell, 'remember-windows');
    shell.scope.Main.activateWindow(shell.probeWindow);
    const focusMoved = check(shell, 'windows-unchanged');
    check(shell, 'minimize-window', PROBE_OPTIONS);
    const stuckShell = makeHealthyShell();
    stuckShell.probeWindow.isMinimizable = false;
    const stuck = check(stuckShell, 'minimize-all');
    assertEqual({
        decoyFocused, minimized: [minimized.verdict, minimized.count], allMinimized, unchanged, forgotten,
        maximizeArgumentLists, unminimizedByMaximize,
        stuck: [stuck.verdict, stuck.detail.includes('1 windows did not minimize')],
        moved: [moved.verdict, moved.detail.includes('minimized were 4242,4343, now 4343')],
        focusMoved: [focusMoved.verdict, focusMoved.detail.includes('the focus moved from pid null to pid 4242')],
        minimizedAgain: shell.probeWindow.minimized,
    }, {
        decoyFocused: OK, minimized: [OK, 2], allMinimized: true, unchanged: OK, forgotten: COULD_NOT_JUDGE,
        maximizeArgumentLists: [[]], unminimizedByMaximize: true, stuck: [COULD_NOT_JUDGE, true],
        moved: [BAD, true], focusMoved: [BAD, true],
        minimizedAgain: true,
    });
});

test('cockpit check: focus-calls counts the extension\'s FocusSession calls between arm and read, and the sessions ' +
    'they were for, ok at the count expected (each for the session expected, where one is) and bad at another count ' +
    'or session, then gives the client its own method back; could-not-judge unarmed or after the client changed',
() => {
    const shell = makeHealthyShell();
    const client = shell.stateObj._cockpitClient;
    const forTheLongestWait = {expectedCount: 1, expectedSessionId: LONGEST_WAITING_SESSION_ID};
    check(shell, 'focus-calls-arm');
    client.focusSession('w1:p1');
    const once = check(shell, 'focus-calls-read', {expectedCount: 1});
    const restored = Object.hasOwn(client, 'focusSession');
    check(shell, 'focus-calls-arm');
    client.focusSession('w1:p1');
    client.focusSession('w1:p1');
    const twice = check(shell, 'focus-calls-read', {expectedCount: 1});
    check(shell, 'focus-calls-arm');
    client.focusSession(LONGEST_WAITING_SESSION_ID);
    const forTheSession = check(shell, 'focus-calls-read', forTheLongestWait);
    check(shell, 'focus-calls-arm');
    client.focusSession('w1:p1');
    const forAnother = check(shell, 'focus-calls-read', forTheLongestWait);
    const unarmed = check(shell, 'focus-calls-read', {expectedCount: 1});
    check(shell, 'focus-calls-arm');
    shell.stateObj._cockpitClient = new FakeCockpitClient();
    const clientChanged = check(shell, 'focus-calls-read', {expectedCount: 0});
    assertEqual({
        once: once.verdict, restored, reachedTheClient: client.focusSessionCalls,
        twice: [twice.verdict, twice.detail], forTheSession: forTheSession.verdict,
        forAnother: [forAnother.verdict, forAnother.detail], unarmed: unarmed.verdict,
        clientChanged: clientChanged.verdict, restoredAfterChange: Object.hasOwn(client, 'focusSession'),
    }, {
        once: OK, restored: false, reachedTheClient: 5, twice: [BAD, '2 FocusSession calls, not 1'],
        forTheSession: OK, forAnother: [BAD, `FocusSession for w1:p1, not ${LONGEST_WAITING_SESSION_ID}`],
        unarmed: COULD_NOT_JUDGE, clientChanged: COULD_NOT_JUDGE, restoredAfterChange: false,
    });
});

/**
 * Covers every part, as a maximized window does: none visible, each tile and plate frozen, the cockpit unseen and its
 * watch dropped, the subscription held.
 *
 * @param {object} shell - From makeHealthyShell.
 * @returns {void}
 */
function coverEveryCard(shell) {
    Object.assign(shell.stateObj, {_isAnyPartVisible: false, _visiblePartIds: [], _isCockpitSeen: false});
    shell.stateObj._cockpitClient._isWatchWanted = false;
    [...KNOWN_CARD_IDS, ...PLATE_IDS].forEach(partId => setPartFrozen(shell, partId, true));
}

test('cockpit check: cover-state is ok covered (nothing visible, every tile and plate frozen by its own render ' +
    'gate, the cockpit unseen and its watch dropped, the subscription held) and visible (every tile and plate ' +
    'visible, none frozen, the cockpit seen, its watch and the subscription held); bad for each part that does not ' +
    'match, a plate judged by its own cover as a tile is; could-not-judge for a part with no render gate', async () => {
    const covered = {expect: 'covered'};
    const visible = {expect: 'visible'};
    assertEqual(await verdictsOfCases('cover-state', {
        covered: {breakShell: coverEveryCard, options: covered},
        visible: {options: visible},
        'covered-but-marked-visible': {breakShell: shell => {
            coverEveryCard(shell);
            shell.stateObj._isAnyPartVisible = true;
        }, options: covered, needle: '_isAnyPartVisible is true'},
        'covered-one-not-frozen': {breakShell: shell => {
            coverEveryCard(shell);
            setPartFrozen(shell, 'apps', false);
        }, options: covered, needle: 'apps not frozen'},
        'covered-plate-not-frozen': {breakShell: shell => {
            coverEveryCard(shell);
            setPartFrozen(shell, 'plate:1', false);
        }, options: covered, needle: 'plate:1 not frozen'},
        'covered-plate-seen': {breakShell: shell => {
            coverEveryCard(shell);
            shell.stateObj._visiblePartIds = ['plate:1'];
        }, options: covered, needle: 'the visible parts are [plate:1], not []'},
        'visible-plate-frozen': {breakShell: shell => {
            setPartFrozen(shell, 'plate:0', true);
        }, options: visible, needle: 'plate:0 still frozen'},
        'visible-plate-not-seen': {breakShell: shell => {
            shell.stateObj._visiblePartIds = [...KNOWN_CARD_IDS, 'plate:1'];
        }, options: visible, needle: 'the visible parts are [apps, connections, plate:1, sessions, system], not'},
        'no-render-gate': {breakShell: shell => {
            delete layerTileOf(shell, 'apps')._renderGate;
        }, options: visible},
        'no-plates-field': {breakShell: shell => {
            delete shell.stateObj._layer._plates;
        }, options: visible},
        'covered-watch-held': {breakShell: shell => {
            coverEveryCard(shell);
            shell.stateObj._cockpitClient._isWatchWanted = true;
        }, options: covered, needle: 'the cockpit is still seen, its watch wanted'},
        'covered-still-seen': {breakShell: shell => {
            coverEveryCard(shell);
            shell.stateObj._isCockpitSeen = true;
        }, options: covered, needle: 'the cockpit is still seen, its watch wanted'},
        'covered-subscription-dropped': {breakShell: shell => {
            coverEveryCard(shell);
            shell.stateObj._cockpitClient._isSubscriptionWanted = false;
        }, options: covered, needle: 'the cockpit subscription is not held'},
        'visible-watch-dropped': {breakShell: shell => {
            shell.stateObj._cockpitClient._isWatchWanted = false;
        }, options: visible, needle: 'the cockpit is not seen, its watch dropped'},
        'visible-one-frozen': {breakShell: shell => {
            setPartFrozen(shell, 'sessions', true);
        }, options: visible, needle: 'sessions still frozen'},
        'visible-one-not-seen': {breakShell: shell => {
            shell.stateObj._visiblePartIds = ['system', 'apps', 'connections', ...PLATE_IDS];
        }, options: visible, needle: 'the visible parts are [apps, connections, plate:0, plate:1, system], not'},
        'unknown-expectation': {options: {expect: 'dim'}},
    }), {
        covered: OK, visible: OK, 'covered-but-marked-visible': `${BAD}+needle`,
        'covered-one-not-frozen': `${BAD}+needle`, 'covered-plate-not-frozen': `${BAD}+needle`,
        'covered-plate-seen': `${BAD}+needle`, 'visible-plate-frozen': `${BAD}+needle`,
        'visible-plate-not-seen': `${BAD}+needle`, 'no-render-gate': COULD_NOT_JUDGE,
        'no-plates-field': COULD_NOT_JUDGE,
        'covered-watch-held': `${BAD}+needle`,
        'covered-still-seen': `${BAD}+needle`, 'covered-subscription-dropped': `${BAD}+needle`,
        'visible-watch-dropped': `${BAD}+needle`,
        'visible-one-frozen': `${BAD}+needle`, 'visible-one-not-seen': `${BAD}+needle`,
        'unknown-expectation': COULD_NOT_JUDGE,
    });
});

/**
 * Leaves exactly these parts visible and unfrozen, every other tile and plate frozen, and the cockpit seen.
 *
 * @param {object} shell - From makeHealthyShell.
 * @param {string[]} partIds - The tiles' card ids and the plates' ids to open.
 * @returns {void}
 */
function openOnly(shell, partIds) {
    coverEveryCard(shell);
    Object.assign(shell.stateObj, {_isAnyPartVisible: true, _visiblePartIds: [...partIds], _isCockpitSeen: true});
    shell.stateObj._cockpitClient._isWatchWanted = true;
    partIds.forEach(partId => setPartFrozen(shell, partId, false));
}

/**
 * The cover two tiled windows leave with a one-pixel column open across the system card: the system card and the
 * plate above it alone visible and unfrozen, every other part frozen, the cockpit seen.
 *
 * @param {object} shell - From makeHealthyShell.
 * @returns {void}
 */
function openOnlyTheSystemCard(shell) {
    openOnly(shell, ['system', 'plate:0']);
}

test('cockpit check: cover-state cards is ok with exactly the named tiles and plates visible and unfrozen, every ' +
    'other tile and plate frozen, and the cockpit seen, a plate seen alone among them; bad for a part left frozen, ' +
    'another visible, a plate seen that is not named, or the watch dropped; with followedPids it is bad unless the ' +
    'windows followed are exactly those', async () => {
    const onlySystem = {expect: 'cards', visible: ['system'], visiblePlates: ['plate:0']};
    const onlyThePlates = {expect: 'cards', visible: [], visiblePlates: [...PLATE_IDS]};
    const coveredFollowingBoth = {expect: 'covered', followedPids: [PROBE_PID, DECOY_PID]};
    const followBoth = shell => {
        coverEveryCard(shell);
        shell.stateObj._coveringWindows = new Set([shell.decoyWindow, shell.probeWindow]);
    };
    assertEqual(await verdictsOfCases('cover-state', {
        onlySystem: {breakShell: openOnlyTheSystemCard, options: onlySystem},
        'system-still-frozen': {breakShell: shell => {
            openOnlyTheSystemCard(shell);
            setPartFrozen(shell, 'system', true);
        }, options: onlySystem, needle: 'system still frozen'},
        'its-plate-frozen': {breakShell: shell => {
            openOnlyTheSystemCard(shell);
            setPartFrozen(shell, 'plate:0', true);
        }, options: onlySystem, needle: 'plate:0 still frozen'},
        'its-plate-not-named': {breakShell: openOnlyTheSystemCard, options: {expect: 'cards', visible: ['system']},
            needle: 'the visible parts are [plate:0, system], not [system]'},
        onlyThePlates: {breakShell: shell => openOnly(shell, [...PLATE_IDS]), options: onlyThePlates},
        'only-the-plates-one-frozen': {breakShell: shell => {
            openOnly(shell, [...PLATE_IDS]);
            setPartFrozen(shell, 'plate:1', true);
        }, options: onlyThePlates, needle: 'plate:1 still frozen'},
        'apps-visible-too': {breakShell: shell => {
            openOnlyTheSystemCard(shell);
            shell.stateObj._visiblePartIds = ['system', 'apps'];
            setPartFrozen(shell, 'apps', false);
        }, options: onlySystem, needle: 'apps not frozen'},
        'watch-dropped': {breakShell: shell => {
            openOnlyTheSystemCard(shell);
            shell.stateObj._cockpitClient._isWatchWanted = false;
        }, options: onlySystem, needle: 'the cockpit is not seen, its watch dropped'},
        'every-card-covered': {breakShell: coverEveryCard, options: onlySystem, needle: '_isAnyPartVisible is false'},
        followingBoth: {breakShell: followBoth, options: coveredFollowingBoth},
        'following-one': {breakShell: shell => {
            followBoth(shell);
            shell.stateObj._coveringWindows = new Set([shell.probeWindow]);
        }, options: coveredFollowingBoth, needle: `the windows followed are pids [${PROBE_PID}], not`},
        'no-followed-field': {breakShell: coverEveryCard, options: coveredFollowingBoth},
    }), {
        onlySystem: OK, 'system-still-frozen': `${BAD}+needle`, 'its-plate-frozen': `${BAD}+needle`,
        'its-plate-not-named': `${BAD}+needle`, onlyThePlates: OK, 'only-the-plates-one-frozen': `${BAD}+needle`,
        'apps-visible-too': `${BAD}+needle`,
        'watch-dropped': `${BAD}+needle`, 'every-card-covered': `${BAD}+needle`, followingBoth: OK,
        'following-one': `${BAD}+needle`, 'no-followed-field': COULD_NOT_JUDGE,
    });
});

test('cockpit check: tile-at-card unminimizes and unmaximizes both windows and tiles them over the work area, the ' +
    'seam at the middle of the layer\'s first tile wide enough and the right window the sliver right of it, and ' +
    'names the cards the open column crosses (none while closed, every tile of the column the seam runs down, not ' +
    'one that only touches it) and, apart, the caption plates it crosses; with no tile, or none wide enough, it ' +
    'could not judge', () => {
    const tiling = sliverPx => ({leftPid: DECOY_PID, rightPid: PROBE_PID, sliverPx});
    const systemRect = TILE_RECTS_BY_CARD_ID.system;
    const seamX = Math.round(systemRect.x + systemRect.width / 2);
    const workAreaRight = WORK_AREA.x + WORK_AREA.width;
    const leftFrame = {x: WORK_AREA.x, y: WORK_AREA.y, width: seamX - WORK_AREA.x, height: WORK_AREA.height};
    const rightFrameFrom = x => ({x, y: WORK_AREA.y, width: workAreaRight - x, height: WORK_AREA.height});
    const shell = makeHealthyShell();
    shell.decoyWindow.minimized = true;
    shell.probeWindow.isMaximized = true;
    const closedAnswer = check(shell, 'tile-at-card', tiling(0));
    const closedFrames = [shell.decoyWindow.get_frame_rect(), shell.probeWindow.get_frame_rect()];
    const unmaximizeArgumentLists = shell.probeWindow.unmaximizeArgumentLists;
    const shownAgain = !shell.decoyWindow.minimized && !shell.probeWindow.isMaximized;
    const sliverAnswer = check(shell, 'tile-at-card', tiling(1));
    const sliverFrames = [shell.decoyWindow.get_frame_rect(), shell.probeWindow.get_frame_rect()];
    const narrowShell = makeHealthyShell();
    narrowShell.stateObj._layer.tileRects = () => [
        {cardId: 'apps', rect: {x: 680, y: 80, width: 7, height: 500}},
        {cardId: 'sessions', rect: {...TILE_RECTS_BY_CARD_ID.sessions}},
    ];
    // Tiles either side of the open column, seamX to seamX + 1, each touching it: neither is open.
    const touchingShell = makeHealthyShell();
    touchingShell.stateObj._layer.tileRects = () => [
        {cardId: 'system', rect: {...systemRect}},
        {cardId: 'apps', rect: {x: seamX + 1, y: 1000, width: 600, height: 300}},
        {cardId: 'connections', rect: {x: seamX - 40, y: 1000, width: 40, height: 300}},
    ];
    // The plates moved right of the seam, each one pixel clear of the open column.
    const noPlateOverTheSeamShell = makeHealthyShell();
    noPlateOverTheSeamShell.stateObj._layer.plateRects = () => PLATE_IDS.map(plateId =>
        ({plateId, rect: {...PLATE_RECTS_BY_PLATE_ID[plateId], x: seamX + 2, width: 100}}));
    const noCardShell = makeHealthyShell();
    noCardShell.stateObj._layer.tileRects = () => [];
    const tooNarrowShell = makeHealthyShell();
    tooNarrowShell.stateObj._layer.tileRects = () => [{cardId: 'apps', rect: {x: 680, y: 80, width: 7, height: 500}}];
    assertEqual({
        closed: [closedAnswer.verdict, closedAnswer.cardId, closedAnswer.seamX, closedAnswer.placements],
        closedFrames, unmaximizeArgumentLists, shownAgain, sliverFrames,
        openCardIds: [closedAnswer.openCardIds, sliverAnswer.openCardIds,
            check(touchingShell, 'tile-at-card', tiling(1)).openCardIds],
        openPlateIds: [closedAnswer.openPlateIds, sliverAnswer.openPlateIds,
            check(noPlateOverTheSeamShell, 'tile-at-card', tiling(1)).openPlateIds],
        skipsANarrowCard: check(narrowShell, 'tile-at-card', tiling(0)).cardId,
        noCard: Object.values(check(noCardShell, 'tile-at-card', tiling(0))),
        tooNarrow: check(tooNarrowShell, 'tile-at-card', tiling(0)).verdict,
    }, {
        closed: [OK, 'system', 972, [
            {pid: DECOY_PID, rect: {x: 0, y: 32, width: 972, height: 1888}},
            {pid: PROBE_PID, rect: {x: 972, y: 32, width: 2100, height: 1888}},
        ]],
        closedFrames: [leftFrame, rightFrameFrom(seamX)],
        unmaximizeArgumentLists: [[]],
        shownAgain: true,
        sliverFrames: [leftFrame, rightFrameFrom(seamX + 1)],
        openCardIds: [[], ['system', 'apps', 'connections'], ['system']],
        openPlateIds: [[], ['plate:0'], []],
        skipsANarrowCard: 'sessions',
        noCard: [COULD_NOT_JUDGE, 'the layer draws no card to tile the windows across'],
        tooNarrow: COULD_NOT_JUDGE,
    });
});

/** extension.js COCKPIT_LAYER_READER_NAME: the name the layer's decision reads the text measurer under. */
const LAYER_READER_NAME = 'the cockpit layer';
/** extension.js SessionsColumnCountMoment.RETURN_FROM_WHOLLY_UNSEEN. */
const RETURN_MOMENT_NAME = 'return-from-wholly-unseen';
/** The theme changes a row of theme-changed emits. */
const THEME_CHANGE_COUNT = 5;

/** A text measurer as reads-arm and reads-read see it: its read on its class, its readers and its stale mark. */
class FakeReadingMeasurer {
    constructor() {
        this._showingReaderNames = new Set([LAYER_READER_NAME]);
        this._isStale = false;
        this.readsMade = 0;
    }

    /** @returns {object} A read, counted. */
    _read() {
        this.readsMade++;
        return {};
    }
}

test('cockpit check: plates-peek unmaximizes and tiles both windows side by side, the seam halfway across the gap ' +
    'between the two groups that no tile or plate spans, each window down to the work area\'s bottom from halfway ' +
    'up the gap between the plates and the tiles, or from the work area\'s top where its plates are covered (so a ' +
    'placement a few pixels off at a return leaves the same parts open), and names the plates no window holds ' +
    'whole; with no plate, or a plate across every gap, it could not judge', () => {
    const peek = (isLeftPlateCovered, isRightPlateCovered) =>
        ({leftPid: DECOY_PID, rightPid: PROBE_PID, isLeftPlateCovered, isRightPlateCovered});
    const rectsOfGroup = plateId => [
        PLATE_RECTS_BY_PLATE_ID[plateId],
        ...GROUP_CARD_IDS_BY_PLATE_ID[plateId].map(cardId => TILE_RECTS_BY_CARD_ID[cardId]),
    ];
    const firstGroupRightX = Math.max(...rectsOfGroup('plate:0').map(rect => rect.x + rect.width));
    const secondGroupLeftX = Math.min(...rectsOfGroup('plate:1').map(rect => rect.x));
    const seamX = Math.round((firstGroupRightX + secondGroupLeftX) / 2);
    const tilesTopY = Math.min(...Object.values(TILE_RECTS_BY_CARD_ID).map(rect => rect.y));
    const platesTopY = Math.min(...Object.values(PLATE_RECTS_BY_PLATE_ID).map(rect => rect.y));
    const platesBottomY = Math.max(...Object.values(PLATE_RECTS_BY_PLATE_ID).map(rect => rect.y + rect.height));
    const openTopY = tilesTopY - Math.floor((tilesTopY - platesBottomY) / 2);
    const workAreaRight = WORK_AREA.x + WORK_AREA.width;
    const workAreaBottom = WORK_AREA.y + WORK_AREA.height;
    const frameOf = (x, rightX, y) => ({x, y, width: rightX - x, height: workAreaBottom - y});
    const framesOf = (leftY, rightY) => [frameOf(WORK_AREA.x, seamX, leftY), frameOf(seamX, workAreaRight, rightY)];
    const shell = makeHealthyShell();
    shell.probeWindow.isMaximized = true;
    const peeked = coveredSides => {
        const answer = check(shell, 'plates-peek', peek(...coveredSides));
        const frames = [shell.decoyWindow.get_frame_rect(), shell.probeWindow.get_frame_rect()];
        return {verdict: answer.verdict, seamX: answer.seamX, openPlateIds: answer.openPlateIds, frames};
    };
    const platesOpen = peeked([false, false]);
    const isUnmaximized = !shell.probeWindow.isMaximized;
    const noPlateShell = makeHealthyShell();
    noPlateShell.stateObj._layer.plateRects = () => [];
    const spannedShell = makeHealthyShell();
    spannedShell.stateObj._layer.plateRects = () => [
        {plateId: 'plate:0', rect: {x: WORK_AREA.x, y: platesTopY, width: WORK_AREA.width, height: 26}},
    ];
    assertEqual({
        platesOpen, isUnmaximized, leftCovered: peeked([true, false]), bothCovered: peeked([true, true]),
        rightCovered: peeked([false, true]),
        noPlate: Object.values(check(noPlateShell, 'plates-peek', peek(false, false))),
        spanned: Object.values(check(spannedShell, 'plates-peek', peek(false, false))),
    }, {
        platesOpen: {verdict: OK, seamX, openPlateIds: ['plate:0', 'plate:1'], frames: framesOf(openTopY, openTopY)},
        isUnmaximized: true,
        leftCovered: {verdict: OK, seamX, openPlateIds: ['plate:1'], frames: framesOf(WORK_AREA.y, openTopY)},
        bothCovered: {verdict: OK, seamX, openPlateIds: [], frames: framesOf(WORK_AREA.y, WORK_AREA.y)},
        rightCovered: {verdict: OK, seamX, openPlateIds: ['plate:0'], frames: framesOf(openTopY, WORK_AREA.y)},
        noPlate: [COULD_NOT_JUDGE, 'the layer draws no tile or no caption plate to peek at'],
        spanned: [COULD_NOT_JUDGE, 'no gap between two groups of the layer that no tile or plate spans'],
    });
});

test('cockpit check: reads-arm counts the text measurer\'s reads from its arm; theme-changed emits the stage\'s ' +
    'theme context\'s changed the times asked; reads-read judges, each only where asked, the reads counted, the ' +
    'layer\'s decision among the measurer\'s readers, the read stale, the count\'s decisions since the arm and its ' +
    'last moment, and a plate\'s freeze stamped, and puts the measurer\'s own read back at the last read, as ' +
    'reads-disarm does on any path, armed or not; with no measurer to count, nothing armed, or the measurer changed ' +
    'meanwhile, it could not judge', () => {
    const shell = makeHealthyShell();
    const measurer = new FakeReadingMeasurer();
    shell.stateObj._lengthsMeasurer = measurer;
    shell.stateObj._frozenPaintedAtUsecByPartId = {'plate:1': FAKE_CLOCK_START_USEC, sessions: FAKE_CLOCK_START_USEC};
    let themeChangeCount = 0;
    shell.themeContext.connect('changed', () => themeChangeCount++);
    const notArmed = check(shell, 'reads-read', {readCount: 0}).verdict;
    const armed = check(shell, 'reads-arm').verdict;
    measurer._read();
    measurer._read();
    shell.stateObj._sessionsColumnCountDecisions = {count: 2, lastMomentName: RETURN_MOMENT_NAME};
    measurer._isStale = true;
    const emitted = check(shell, 'theme-changed', {count: THEME_CHANGE_COUNT}).verdict;
    const asSeen = check(shell, 'reads-read', {
        readCount: 2, isLayerReading: true, isStale: true, decisionCount: 1, lastMomentName: RETURN_MOMENT_NAME,
        isPlateStamped: true,
    }).verdict;
    const offWhatIsSeen = check(shell, 'reads-read', {
        readCount: 0, isLayerReading: false, isStale: false, decisionCount: 0, lastMomentName: 'laid-out',
        isPlateStamped: false,
    });
    const lastRead = check(shell, 'reads-read', {readCount: 2, isLastRead: true}).verdict;
    const isOwnReadBack = !Object.hasOwn(measurer, '_read');
    const changedShell = makeHealthyShell();
    changedShell.stateObj._lengthsMeasurer = new FakeReadingMeasurer();
    check(changedShell, 'reads-arm');
    changedShell.stateObj._lengthsMeasurer = new FakeReadingMeasurer();
    const disarmedShell = makeHealthyShell();
    const disarmedMeasurer = new FakeReadingMeasurer();
    disarmedShell.stateObj._lengthsMeasurer = disarmedMeasurer;
    check(disarmedShell, 'reads-arm');
    const disarmed = [
        check(disarmedShell, 'reads-disarm').verdict, !Object.hasOwn(disarmedMeasurer, '_read'),
        check(disarmedShell, 'reads-read', {readCount: 0}).verdict, check(disarmedShell, 'reads-disarm').verdict,
    ];
    assertEqual({
        notArmed, armed, emitted, themeChangeCount, asSeen, readsMade: measurer.readsMade,
        offWhatIsSeen: [offWhatIsSeen.verdict, offWhatIsSeen.detail], lastRead, isOwnReadBack,
        afterTheLastRead: check(shell, 'reads-read', {readCount: 2}).verdict,
        measurerChanged: check(changedShell, 'reads-read', {readCount: 0}).verdict,
        noMeasurer: check(makeHealthyShell(), 'reads-arm').verdict, disarmed,
    }, {
        notArmed: COULD_NOT_JUDGE, armed: OK, emitted: OK, themeChangeCount: THEME_CHANGE_COUNT, asSeen: OK,
        readsMade: 2,
        offWhatIsSeen: [BAD, 'the text measurer\'s reads: 2, not 0; the layer\'s decision reading the text measurer: ' +
            'true, not false; the measurer\'s read stale: true, not false; the column count\'s decisions: 1, not 0; ' +
            `the column count's last moment: ${RETURN_MOMENT_NAME}, not laid-out; a plate's freeze stamped: ` +
            'true, not false'],
        lastRead: OK, isOwnReadBack: true, afterTheLastRead: COULD_NOT_JUDGE, measurerChanged: COULD_NOT_JUDGE,
        noMeasurer: COULD_NOT_JUDGE, disarmed: [OK, true, COULD_NOT_JUDGE, OK],
    });
});

test('cockpit check: windows-placed is ok once every window\'s frame is its placement, pending naming one that is ' +
    'not', () => {
    const shell = makeHealthyShell();
    const placements = [{pid: PROBE_PID, rect: {x: 340, y: 32, width: 2732, height: 1888}}];
    const beforeTheMove = check(shell, 'windows-placed', {placements});
    shell.probeWindow.frame = {x: 340, y: 32, width: 2732, height: 1888};
    assertEqual([beforeTheMove.verdict, beforeTheMove.detail, check(shell, 'windows-placed', {placements}).verdict], [
        'pending', `pid ${PROBE_PID}'s window is at 320x200+1000+700, not 2732x1888+340+32`, OK,
    ]);
});

test('cockpit check: row-name is ok when the first session row shows the name, bad naming what it shows', () => {
    const shell = makeHealthyShell();
    assertEqual([
        check(shell, 'row-name', {surface: 'layer', name: 'alpha-sync'}).verdict,
        check(shell, 'row-name', {surface: 'dropdown', name: 'alpha-sync-2'}).detail,
    ], [OK, "the dropdown's first session row shows alpha-sync, not alpha-sync-2"]);
});

test('cockpit check: top-bar-mark is ok for the disc showing the count, the ring hidden and the dropdown\'s line led ' +
    'by "<count> WAITING ON YOU"; bad for each part that does not match; could not be judged with no count to ' +
    'expect or no mark to read', async () => {
    const countOptions = {countText: FIXTURE_WAITING_COUNT_TEXT};
    const machineMarkOf = shell => shell.stateObj._indicator._machineMark;
    assertEqual(await verdictsOfCases('top-bar-mark', {
        healthy: {options: countOptions},
        'other-count': {options: {countText: '6'}, needle: 'the disc shows 5, not 6'},
        'disc-hidden': {breakShell: shell => {
            machineMarkOf(shell)._disc.visible = false;
        }, options: countOptions, needle: 'the disc is not shown'},
        'ring-shown': {breakShell: shell => {
            machineMarkOf(shell)._ring.visible = true;
        }, options: countOptions, needle: 'the ring is shown'},
        'line-led-by-another': {breakShell: shell => {
            shell.stateObj._indicator._captionsRow = makeCaptionsRow(['OFFLINE']);
        }, options: countOptions, needle: 'the dropdown\'s line starts with OFFLINE, not 5 WAITING ON YOU'},
        'line-empty': {breakShell: shell => {
            shell.stateObj._indicator._captionsRow = makeCaptionsRow([]);
        }, options: countOptions, needle: 'the dropdown\'s line starts with null'},
        'no-count-expected': {options: {}},
        'no-mark': {breakShell: shell => {
            delete shell.stateObj._indicator._machineMark;
        }, options: countOptions},
    }), {
        healthy: OK, 'other-count': `${BAD}+needle`, 'disc-hidden': `${BAD}+needle`, 'ring-shown': `${BAD}+needle`,
        'line-led-by-another': `${BAD}+needle`, 'line-empty': `${BAD}+needle`, 'no-count-expected': COULD_NOT_JUDGE,
        'no-mark': COULD_NOT_JUDGE,
    });
});

/** The classes machineMark.js gives the disc and the ring lit at once, and faded in. */
const DISC_LIT_STYLE_CLASSES = ['rp-machine-mark-disc'];
const DISC_FADED_IN_STYLE_CLASSES = ['rp-machine-mark-disc', 'rp-machine-mark-fade-in'];
const RING_LIT_STYLE_CLASSES = ['rp-machine-mark-ring'];
const RING_FADED_IN_STYLE_CLASSES = ['rp-machine-mark-ring', 'rp-machine-mark-fade-in'];

test('cockpit check: top-bar-mark asked for a mark lit at once (as it is first drawn after an enable) is ok for the ' +
    'disc and the ring with their own classes alone, and bad for a disc or a ring faded in, naming it; asked ' +
    'without it, a disc faded in is ok', async () => {
    const litAtOnceOptions = {countText: FIXTURE_WAITING_COUNT_TEXT, isLitAtOnce: true};
    const markOf = shell => shell.stateObj._indicator._machineMark;
    /**
     * Gives the mark's disc and ring these classes.
     *
     * @param {object} shell - From makeHealthyShell.
     * @param {string[]} discStyleClasses - The disc's.
     * @param {string[]} ringStyleClasses - The ring's (hidden, as with the disc lit).
     * @returns {void}
     */
    const classMark = (shell, discStyleClasses, ringStyleClasses) => {
        markOf(shell)._disc._styleClasses = discStyleClasses;
        markOf(shell)._ring._styleClasses = ringStyleClasses;
    };
    assertEqual(await verdictsOfCases('top-bar-mark', {
        'lit-at-once': {breakShell: shell => classMark(shell, DISC_LIT_STYLE_CLASSES, RING_LIT_STYLE_CLASSES),
            options: litAtOnceOptions},
        'disc-faded-in': {breakShell: shell => classMark(shell, DISC_FADED_IN_STYLE_CLASSES, RING_LIT_STYLE_CLASSES),
            options: litAtOnceOptions,
            needle: 'the disc was faded in, not lit at once, as the mark was first drawn after an enable'},
        'ring-faded-in': {breakShell: shell => classMark(shell, DISC_LIT_STYLE_CLASSES, RING_FADED_IN_STYLE_CLASSES),
            options: litAtOnceOptions,
            needle: 'the ring was faded in, not lit at once, as the mark was first drawn after an enable'},
        'faded-in-not-asked': {breakShell: shell => classMark(shell, DISC_FADED_IN_STYLE_CLASSES,
            RING_FADED_IN_STYLE_CLASSES), options: {countText: FIXTURE_WAITING_COUNT_TEXT}},
    }), {'lit-at-once': OK, 'disc-faded-in': `${BAD}+needle`, 'ring-faded-in': `${BAD}+needle`,
        'faded-in-not-asked': OK});
});

/** lib/fadeIn.js: the class a waiting part fades in with and keeps while lit, and the one it waits in before. */
const WAITING_FADE_IN_STYLE_CLASS = 'rp-waiting-fade-in';
const WAITING_BEFORE_FADE_STYLE_CLASS = 'rp-waiting-before-fade';
/** A caption plate's cell unlit and filled (lib/plateCells.js: only the waiting caption is drawn filled). */
const UNLIT_PLATE_CELL_STYLE_CLASSES = ['rp-annunciator', 'rp-plate-cell-unlit'];
const FILLED_PLATE_CELL_STYLE_CLASSES = ['rp-annunciator', 'rp-plate-cell-filled'];
/** A row of the Sessions tile, and one whose session waits on you (sessionsTileRow.js). */
const ROW_STYLE_CLASSES = ['rp-sessions-row'];
const WAITING_ROW_STYLE_CLASSES = ['rp-sessions-row', 'rp-sessions-row-waiting'];
/** The dropdown line's waiting cell, filled, and an outline cell (machineCaptionsRow.js). */
const FILLED_CAPTION_CELL_STYLE_CLASSES = ['rp-annunciator', 'rp-annunciator-filled'];
const OUTLINE_CAPTION_CELL_STYLE_CLASSES = ['rp-annunciator', 'rp-annunciator-outline'];
/** waiting-lights' options for each expectation. */
const DARK_OPTIONS = Object.freeze({expect: 'dark'});
const AT_ONCE_OPTIONS = Object.freeze({expect: 'at-once'});
const FADED_OPTIONS = Object.freeze({expect: 'faded'});

/**
 * Draws "Waiting on you" on the fake cockpit as the extension draws it, each lit part with these classes past its
 * own: every caption plate two cells, the first plate's second filled; each row of the layer's Sessions tile's first
 * column waiting, with its wait edge and its age, the second column's row not; the mark's disc; and the dropdown's
 * line led by its filled cell. Dark, no cell is filled and no row waits.
 *
 * @param {object} shell - From makeHealthyShell.
 * @param {object} [look] - How it is drawn.
 * @param {boolean} [look.isLit] - Lit (the default), else dark.
 * @param {string[]} [look.partStyleClasses] - What each lit plate cell, wait edge and age carries past its own class.
 * @param {string[]} [look.discStyleClasses] - The mark's disc's classes.
 * @param {string[]} [look.lineCellStyleClasses] - The dropdown line's first cell's classes.
 * @returns {{cells: FakeActor[], rows: object[]}} Every plate's cells, and the tile's rows (the second column's first).
 */
function drawWaiting(shell, {isLit = true, partStyleClasses = [], discStyleClasses = DISC_LIT_STYLE_CLASSES,
    lineCellStyleClasses = FILLED_CAPTION_CELL_STYLE_CLASSES} = {}) {
    const layer = shell.stateObj._layer;
    const cells = layer._plates.flatMap(({plateId}, plateIndex) => {
        const isFilled = isLit && plateIndex === 0;
        const secondCellStyleClasses = isFilled
            ? [...FILLED_PLATE_CELL_STYLE_CLASSES, ...partStyleClasses] : UNLIT_PLATE_CELL_STYLE_CLASSES;
        const plateCells = [
            new FakeActor({styleClasses: UNLIT_PLATE_CELL_STYLE_CLASSES}),
            new FakeActor({styleClasses: secondCellStyleClasses}),
        ];
        layer._partsById.get(plateId)._cells = plateCells.map(cell => ({cell, label: cell.add_child(new FakeActor())}));
        return plateCells;
    });
    const rows = layer._partsById.get('sessions')._columns._rows;
    for (const row of rows) {
        const isWaiting = isLit && row._name.text !== SECOND_COLUMN_SESSION_NAME;
        const litStyleClasses = isWaiting ? partStyleClasses : [];
        row.actor._styleClasses = isWaiting ? WAITING_ROW_STYLE_CLASSES : ROW_STYLE_CLASSES;
        row._waitEdge = new FakeActor({styleClasses: ['rp-sessions-wait-edge', ...litStyleClasses]});
        row._age = new FakeActor({
            styleClasses: [isWaiting ? 'rp-sessions-waiting-age' : 'rp-sessions-age', ...litStyleClasses],
        });
    }
    shell.stateObj._indicator._machineMark._disc._styleClasses = discStyleClasses;
    shell.stateObj._indicator._captionsRow.get_children()[0]._styleClasses = lineCellStyleClasses;
    return {cells, rows};
}

/**
 * Gives a fake actor one class more.
 *
 * @param {FakeActor} actor - The actor.
 * @param {string} styleClass - The class.
 * @returns {void}
 */
function addStyleClass(actor, styleClass) {
    actor._styleClasses = [...actor._styleClasses, styleClass];
}

test('cockpit check: waiting-lights dark is ok with no plate cell filled and no waiting row shown, and pending while ' +
    'a cell is filled or a waiting row shown (a hidden waiting row counts for nothing); at-once and faded are ' +
    'pending while nothing is lit; an expectation it does not know could not be judged', async () => {
    const drawDark = shell => drawWaiting(shell, {isLit: false});
    assertEqual(await verdictsOfCases('waiting-lights', {
        dark: {breakShell: drawDark, options: DARK_OPTIONS},
        'cell-filled': {breakShell: shell => {
            drawDark(shell).cells[1]._styleClasses = FILLED_PLATE_CELL_STYLE_CLASSES;
        }, options: DARK_OPTIONS, needle: 'still 1 plate cells filled and 0 waiting rows shown'},
        'rows-shown': {breakShell: shell => {
            drawWaiting(shell).cells[1]._styleClasses = UNLIT_PLATE_CELL_STYLE_CLASSES;
        }, options: DARK_OPTIONS, needle: 'still 0 plate cells filled and 2 waiting rows shown'},
        'waiting-row-hidden': {breakShell: shell => {
            const waitingRow = drawDark(shell).rows[1];
            waitingRow.actor._styleClasses = WAITING_ROW_STYLE_CLASSES;
            waitingRow.actor.visible = false;
        }, options: DARK_OPTIONS},
        'at-once-while-dark': {breakShell: drawDark, options: AT_ONCE_OPTIONS, needle: 'not lit yet'},
        'faded-while-dark': {breakShell: drawDark, options: FADED_OPTIONS, needle: 'not lit yet'},
        'cell-alone': {breakShell: shell => {
            drawWaiting(shell).rows.forEach(row => {
                row.actor._styleClasses = ROW_STYLE_CLASSES;
            });
        }, options: FADED_OPTIONS, needle: 'not lit yet: 1 plate cells filled and 0 waiting rows shown'},
        'unknown-expectation': {breakShell: shell => drawWaiting(shell), options: {expect: 'lit'}},
        'no-expectation': {breakShell: shell => drawWaiting(shell), options: {}},
    }), {
        dark: OK, 'cell-filled': `${PENDING}+needle`, 'rows-shown': `${PENDING}+needle`, 'waiting-row-hidden': OK,
        'at-once-while-dark': `${PENDING}+needle`, 'faded-while-dark': `${PENDING}+needle`,
        'cell-alone': `${PENDING}+needle`, 'unknown-expectation': COULD_NOT_JUDGE, 'no-expectation': COULD_NOT_JUDGE,
    });
});

test('cockpit check: waiting-lights at-once (the cockpit first drawn after an enable) is ok for the filled plate ' +
    'cell and each shown waiting row\'s wait edge and age with their own classes alone, the mark left to ' +
    'top-bar-mark; bad for any of them faded in, or left before its fade, naming it', async () => {
    assertEqual(await verdictsOfCases('waiting-lights', {
        'lit-at-once': {breakShell: shell => drawWaiting(shell, {discStyleClasses: DISC_FADED_IN_STYLE_CLASSES}),
            options: AT_ONCE_OPTIONS},
        'cell-faded-in': {breakShell: shell => addStyleClass(drawWaiting(shell).cells[1], WAITING_FADE_IN_STYLE_CLASS),
            options: AT_ONCE_OPTIONS,
            needle: 'a caption plate\'s "Waiting on you" cell was faded in, not lit at once, as it was first drawn ' +
                'after an enable'},
        'edge-faded-in': {breakShell: shell => addStyleClass(drawWaiting(shell).rows[1]._waitEdge,
            WAITING_FADE_IN_STYLE_CLASS), options: AT_ONCE_OPTIONS,
        needle: 'the wait edge of alpha-sync\'s row was faded in, not lit at once'},
        'age-before-fade': {breakShell: shell => addStyleClass(drawWaiting(shell).rows[2]._age,
            WAITING_BEFORE_FADE_STYLE_CLASS), options: AT_ONCE_OPTIONS,
        needle: 'the age of beta-docs\'s row still carries its before-fade class, so it paints nothing'},
    }), {
        'lit-at-once': OK, 'cell-faded-in': `${BAD}+needle`, 'edge-faded-in': `${BAD}+needle`,
        'age-before-fade': `${BAD}+needle`,
    });
});

test('cockpit check: waiting-lights faded (lit again with the cockpit seen) is ok for the filled plate cell and each ' +
    'shown waiting row\'s wait edge and age with their fading class, the mark\'s disc with its own, and the ' +
    'dropdown\'s waiting cell, its menu closed, with none; bad for a part or the disc lit at once, a part left ' +
    'before its fade, and the dropdown\'s cell faded or missing, naming each; could not judge with the menu ' +
    'open', async () => {
    const fadedLook = {
        partStyleClasses: [WAITING_FADE_IN_STYLE_CLASS], discStyleClasses: DISC_FADED_IN_STYLE_CLASSES,
    };
    const drawFaded = (shell, look = {}) => drawWaiting(shell, {...fadedLook, ...look});
    const litAtOnceWords = 'was lit at once, not faded in, as it started needing you with the cockpit seen';
    assertEqual(await verdictsOfCases('waiting-lights', {
        faded: {breakShell: shell => drawFaded(shell), options: FADED_OPTIONS},
        'cell-at-once': {breakShell: shell => {
            drawFaded(shell).cells[1]._styleClasses = FILLED_PLATE_CELL_STYLE_CLASSES;
        }, options: FADED_OPTIONS, needle: `a caption plate's "Waiting on you" cell ${litAtOnceWords}`},
        'age-at-once': {breakShell: shell => {
            drawFaded(shell).rows[2]._age._styleClasses = ['rp-sessions-waiting-age'];
        }, options: FADED_OPTIONS, needle: `the age of beta-docs's row ${litAtOnceWords}`},
        'edge-before-fade': {breakShell: shell => {
            const {rows} = drawFaded(shell);
            rows[1]._waitEdge._styleClasses = ['rp-sessions-wait-edge', WAITING_BEFORE_FADE_STYLE_CLASS];
        }, options: FADED_OPTIONS, needle: 'the wait edge of alpha-sync\'s row still carries its before-fade class'},
        'disc-at-once': {breakShell: shell => drawFaded(shell, {discStyleClasses: DISC_LIT_STYLE_CLASSES}),
            options: FADED_OPTIONS, needle: `the mark's disc ${litAtOnceWords}`},
        'line-cell-faded': {breakShell: shell => drawFaded(shell, {
            lineCellStyleClasses: [...FILLED_CAPTION_CELL_STYLE_CLASSES, WAITING_FADE_IN_STYLE_CLASS],
        }), options: FADED_OPTIONS,
        needle: 'the dropdown\'s "Waiting on you" cell took a fade with its menu closed, where it is lit at once'},
        'line-cell-missing': {breakShell: shell => drawFaded(shell, {
            lineCellStyleClasses: OUTLINE_CAPTION_CELL_STYLE_CLASSES,
        }), options: FADED_OPTIONS, needle: 'the dropdown\'s line shows no "Waiting on you" cell'},
        'menu-open': {breakShell: shell => {
            drawFaded(shell);
            shell.stateObj._indicator.menu.isOpen = true;
        }, options: FADED_OPTIONS},
    }), {
        faded: OK, 'cell-at-once': `${BAD}+needle`, 'age-at-once': `${BAD}+needle`, 'edge-before-fade': `${BAD}+needle`,
        'disc-at-once': `${BAD}+needle`, 'line-cell-faded': `${BAD}+needle`, 'line-cell-missing': `${BAD}+needle`,
        'menu-open': COULD_NOT_JUDGE,
    });
});

/**
 * Tells the clients' listeners what the shell would: a Sample, and the sessions' change.
 *
 * @param {object} shell - From makeHealthyShell.
 * @returns {{sample: function(): void, change: function(): void}} The two events.
 */
function clientEvents(shell) {
    return {
        sample: () => shell.stateObj._client.historyListeners.tell(),
        change: () => shell.stateObj._cockpitClient.listeners.tell({type: 'sources', names: ['sessions'],
            cause: 'changed'}),
    };
}

test('cockpit check: draw-watch is ok for the name drawn on the first Sample after the change, bad drawn with the ' +
    'change itself or a Sample late or not at all, could-not-judge drawn with no Sample since the change (the ' +
    'fallback drew it) or armed on a closed dropdown, pending until the change and a Sample came, and removes its ' +
    'handlers once final', () => {
    const newName = 'alpha-sync-2';
    const watchOptions = {surface: 'layer', name: newName};
    /**
     * Arms a watch on a fresh shell, plays a script of events, reads it once.
     *
     * @param {function(object, object, object): void} play - (events, nameLabel, shell).
     * @returns {string} The verdict, with the detail for a bad or a could-not-judge.
     */
    const playAndRead = play => {
        const shell = makeHealthyShell();
        const nameLabel = layerSessionRows(shell)[0]._name;
        check(shell, 'draw-watch-arm', watchOptions);
        play(clientEvents(shell), nameLabel, shell);
        const answer = check(shell, 'draw-watch-read');
        const hasDetail = answer.verdict === BAD || answer.verdict === COULD_NOT_JUDGE;
        return hasDetail ? `${answer.verdict}: ${answer.detail}` : answer.verdict;
    };
    const openDropdownShell = makeHealthyShell();
    openDropdown(openDropdownShell);
    const handlerShell = makeHealthyShell();
    const handlerLabel = layerSessionRows(handlerShell)[0]._name;
    check(handlerShell, 'draw-watch-arm', watchOptions);
    const armedCounts = [handlerShell.stateObj._client.historyListeners.count,
        handlerShell.stateObj._cockpitClient.listeners.count, handlerLabel.handlerCount];
    const handlerEvents = clientEvents(handlerShell);
    handlerEvents.sample();
    handlerEvents.change();
    handlerLabel.text = newName;
    check(handlerShell, 'draw-watch-read');
    const finalCounts = [handlerShell.stateObj._client.historyListeners.count,
        handlerShell.stateObj._cockpitClient.listeners.count, handlerLabel.handlerCount];
    const alreadyShell = makeHealthyShell();
    assertEqual({
        onNextSample: playAndRead((events, nameLabel) => {
            events.sample();
            events.change();
            // The next Sample: the extension draws in its own history listener, which runs before the watch's, so the
            // text changes before the watch counts that Sample.
            nameLabel.text = newName;
            events.sample();
        }),
        withTheChange: playAndRead((events, nameLabel) => {
            nameLabel.text = newName;
            events.change();
        }),
        aSampleLate: playAndRead((events, nameLabel) => {
            events.change();
            events.sample();
            nameLabel.text = newName;
        }),
        never: playAndRead(events => {
            events.change();
            events.sample();
        }),
        // The pacing's one-shot fallback drew it, its interval after the change, with the sampler silent: not "on the
        // next Sample".
        drawnWithNoSample: playAndRead((events, nameLabel, shell) => {
            events.sample();
            events.change();
            shell.clock.usec += COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS * MS_PER_SECOND * USEC_PER_MS;
            nameLabel.text = newName;
        }),
        noChangeYet: playAndRead(events => events.sample()),
        noSampleYet: playAndRead(events => events.change()),
        closedDropdown: check(makeHealthyShell(), 'draw-watch-arm', {surface: 'dropdown', name: newName}).verdict,
        openDropdown: check(openDropdownShell, 'draw-watch-arm', {surface: 'dropdown', name: newName}).verdict,
        alreadyShown: (() => {
            layerSessionRows(alreadyShell)[0]._name.text = newName;
            return check(alreadyShell, 'draw-watch-arm', watchOptions).verdict;
        })(),
        unarmed: check(makeHealthyShell(), 'draw-watch-read').verdict,
        armedCounts, finalCounts,
    }, {
        onNextSample: OK,
        withTheChange: `${BAD}: alpha-sync-2 was drawn before the next Sample: with the change itself`,
        aSampleLate: `${BAD}: alpha-sync-2 was drawn 1 Sample(s) after the next one`,
        never: `${BAD}: the change came and the next Sample did not draw alpha-sync-2`,
        drawnWithNoSample: `${COULD_NOT_JUDGE}: alpha-sync-2 was drawn with no Sample since the change: the ` +
            'pacing\'s fallback timeout drew it, so the sampler was silent',
        noChangeYet: PENDING, noSampleYet: PENDING, closedDropdown: COULD_NOT_JUDGE, openDropdown: OK,
        alreadyShown: COULD_NOT_JUDGE, unarmed: COULD_NOT_JUDGE,
        armedCounts: [1, 1, 1], finalCounts: [0, 0, 0],
    });
});

test('cockpit check: draw-watch takes a name drawn with no Sample since the change, sooner than the pacing\'s ' +
    'fallback can fire (lib/constants.js COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS less the check\'s margin, counted from ' +
    'the first cockpit event the watch saw), for bad, naming the milliseconds from the sessions\' change; at that ' +
    'bound or later, after a fallback armed before the watch was, or with a pacing it cannot read, could-not-judge, ' +
    'each saying which; the dropdown\'s watch reads the dropdown\'s pacing', () => {
    const newName = 'alpha-sync-2';
    const earliestFallbackMs = COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS * MS_PER_SECOND - FALLBACK_EARLIEST_MARGIN_MS;
    /**
     * Arms a watch on a fresh shell (after `prepare`), counts one Sample, lets the cockpit events come (another
     * source's change at 0 ms, when asked, then the sessions' change at changeAtMs), draws the name at drawnAtMs with
     * no Sample since, and reads the watch once.
     *
     * @param {object} script - What happens, and when, in ms of the fake's clock.
     * @param {number} script.drawnAtMs - When the name is drawn.
     * @param {number} [script.changeAtMs] - When the sessions' change comes.
     * @param {boolean} [script.isOtherEventFirst] - Another source's change comes first, at 0 ms.
     * @param {string} [script.surface] - 'layer' or 'dropdown' (opened).
     * @param {function(object): void} [script.prepare] - Readies the shell before the arm.
     * @returns {string} The verdict, with the detail for a bad or a could-not-judge.
     */
    const drawnWithNoSampleAt = ({drawnAtMs, changeAtMs = 0, isOtherEventFirst = false, surface = 'layer',
        prepare = () => {}}) => {
        const shell = makeHealthyShell();
        if (surface === 'dropdown')
            openDropdown(shell);
        prepare(shell);
        const firstNameLabel = surface === 'dropdown' ? dropdownTileRow(shell, 'alpha-sync')._name
            : layerSessionRows(shell)[0]._name;
        const events = clientEvents(shell);
        check(shell, 'draw-watch-arm', {surface, name: newName});
        events.sample();
        const startUsec = shell.clock.usec;
        if (isOtherEventFirst)
            shell.stateObj._cockpitClient.listeners.tell({type: 'sources', names: ['network'], cause: 'changed'});
        shell.clock.usec = startUsec + changeAtMs * USEC_PER_MS;
        events.change();
        shell.clock.usec = startUsec + drawnAtMs * USEC_PER_MS;
        firstNameLabel.text = newName;
        const answer = check(shell, 'draw-watch-read');
        return answer.verdict === OK ? OK : `${answer.verdict}: ${answer.detail}`;
    };
    const armLayerFallback = shell => {
        shell.stateObj._layer._pacing._fallbackSourceId = ARMED_FALLBACK_SOURCE_ID;
    };
    const drawnWithNoSample = `${COULD_NOT_JUDGE}: alpha-sync-2 was drawn with no Sample since the change`;
    const fallbackDrewIt = `${drawnWithNoSample}: the pacing's fallback timeout drew it, so the sampler was silent`;
    const fallbackArmedBefore = surface => `${drawnWithNoSample}: a fallback the ${surface}'s pacing armed before ` +
        'the watch was armed may have drawn it, so the sampler is not known to be silent';
    const pacingUnreadable = (surface, fieldPath) => `${drawnWithNoSample}: cannot read the ${surface}'s pacing ` +
        `(${fieldPath}), so cannot tell whether its fallback drew it`;
    const drawnTooSoon = drawnMs => `${BAD}: alpha-sync-2 was drawn ${drawnMs} ms after the change with no Sample ` +
        `since: sooner than the pacing's fallback can fire (${earliestFallbackMs} ms at the earliest), so the pacing ` +
        'did not draw it';
    assertEqual({
        justBeforeTheBound: drawnWithNoSampleAt({drawnAtMs: earliestFallbackMs - 1}),
        atTheBound: drawnWithNoSampleAt({drawnAtMs: earliestFallbackMs}),
        fallbackArmedBeforeTheWatch: drawnWithNoSampleAt({drawnAtMs: 100, prepare: armLayerFallback}),
        pacingUnreadable: drawnWithNoSampleAt({drawnAtMs: 100, prepare: shell => {
            delete shell.stateObj._layer._pacing;
        }}),
        // 600 ms after the sessions' change, but the other source's change, 2000 ms before it, could have armed it.
        anEarlierEventFirst: drawnWithNoSampleAt({drawnAtMs: 2600, changeAtMs: 2000, isOtherEventFirst: true}),
        // 1500 ms after the other source's change, 500 ms after the sessions' one: the bound counts from the first,
        // the detail from the sessions' change.
        anEarlierEventFirstTooSoon: drawnWithNoSampleAt({drawnAtMs: 1500, changeAtMs: 1000, isOtherEventFirst: true}),
        dropdownTooSoon: drawnWithNoSampleAt({drawnAtMs: 100, surface: 'dropdown', prepare: armLayerFallback}),
        dropdownFallbackArmed: drawnWithNoSampleAt({drawnAtMs: 100, surface: 'dropdown', prepare: shell => {
            shell.stateObj._indicator._dropdownSessions._sessionsPacing._fallbackSourceId = ARMED_FALLBACK_SOURCE_ID;
        }}),
        dropdownPacingUnreadable: drawnWithNoSampleAt({drawnAtMs: 100, surface: 'dropdown', prepare: shell => {
            delete shell.stateObj._indicator._dropdownSessions._sessionsPacing;
        }}),
    }, {
        justBeforeTheBound: drawnTooSoon(earliestFallbackMs - 1),
        atTheBound: fallbackDrewIt,
        fallbackArmedBeforeTheWatch: fallbackArmedBefore('layer'),
        pacingUnreadable: pacingUnreadable('layer', '_layer._pacing._fallbackSourceId'),
        anEarlierEventFirst: fallbackDrewIt,
        anEarlierEventFirstTooSoon: drawnTooSoon(500),
        dropdownTooSoon: drawnTooSoon(100),
        dropdownFallbackArmed: fallbackArmedBefore('dropdown'),
        dropdownPacingUnreadable: pacingUnreadable('dropdown', '_indicator._dropdownSessions._sessionsPacing._fallbackSourceId'),
    });
});

test('cockpit check: draw-watch takes a name drawn more than SAMPLE_OWN_DRAW_MAX_GAP_MS before the Sample counted ' +
    'after it (by a later, an idle, any route but that Sample) as drawn with no Sample since: bad sooner than the ' +
    'pacing\'s fallback can fire, naming the milliseconds after the change and before that Sample, could-not-judge ' +
    'at the fallback\'s time, never ok; drawn within the gap is that Sample\'s draw, ok; a gap a fraction of a ' +
    'millisecond over the bound prints rounded up; a second read gives the same answer', () => {
    const newName = 'alpha-sync-2';
    const earliestFallbackMs = COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS * MS_PER_SECOND - FALLBACK_EARLIEST_MARGIN_MS;
    const fallbackIntervalMs = COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS * MS_PER_SECOND;
    const strayDrawAtMs = 100;
    // 250.2 ms between the draw and the Sample: over the bound by less than a millisecond.
    const fractionOverTheGapMs = 0.2;
    /**
     * Arms a layer watch on a fresh shell, counts one Sample, lets the sessions' change come at 0 ms, draws the name at
     * drawnAtMs, counts the next Sample at sampleAtMs (the watch's listener runs after the extension's, so a Sample's
     * own draw comes first at the same time), and reads the watch twice.
     *
     * @param {{drawnAtMs: number, sampleAtMs: number}} script - When, in ms of the fake's clock after the change.
     * @returns {string[]} Each read's verdict, with the detail for a bad or a could-not-judge.
     */
    const drawnThenSampledAt = ({drawnAtMs, sampleAtMs}) => {
        const shell = makeHealthyShell();
        const nameLabel = layerSessionRows(shell)[0]._name;
        const events = clientEvents(shell);
        check(shell, 'draw-watch-arm', {surface: 'layer', name: newName});
        events.sample();
        const changeUsec = shell.clock.usec;
        events.change();
        shell.clock.usec = changeUsec + drawnAtMs * USEC_PER_MS;
        nameLabel.text = newName;
        shell.clock.usec = changeUsec + sampleAtMs * USEC_PER_MS;
        events.sample();
        return [check(shell, 'draw-watch-read'), check(shell, 'draw-watch-read')]
            .map(({verdict, detail}) => (verdict === OK ? OK : `${verdict}: ${detail}`));
    };
    const drawnBeforeTheSample = (drawnMs, beforeSampleMs) => `${BAD}: alpha-sync-2 was drawn ${drawnMs} ms after ` +
        `the change with no Sample since, ${beforeSampleMs} ms before the next Sample (more than ` +
        `${SAMPLE_OWN_DRAW_MAX_GAP_MS} ms, so not that Sample's draw): sooner than the pacing's fallback can fire ` +
        `(${earliestFallbackMs} ms at the earliest), so the pacing did not draw it`;
    const fallbackDrewIt = `${COULD_NOT_JUDGE}: alpha-sync-2 was drawn with no Sample since the change: the pacing's ` +
        'fallback timeout drew it, so the sampler was silent';
    const twice = answer => [answer, answer];
    assertEqual({
        aStrayDrawThenASample: drawnThenSampledAt({drawnAtMs: strayDrawAtMs, sampleAtMs: 500}),
        drawnInItsSample: drawnThenSampledAt({drawnAtMs: 1500, sampleAtMs: 1500}),
        justUnderTheGap: drawnThenSampledAt({drawnAtMs: strayDrawAtMs,
            sampleAtMs: strayDrawAtMs + SAMPLE_OWN_DRAW_MAX_GAP_MS - 1}),
        atTheGap: drawnThenSampledAt({drawnAtMs: strayDrawAtMs,
            sampleAtMs: strayDrawAtMs + SAMPLE_OWN_DRAW_MAX_GAP_MS}),
        justOverTheGap: drawnThenSampledAt({drawnAtMs: strayDrawAtMs,
            sampleAtMs: strayDrawAtMs + SAMPLE_OWN_DRAW_MAX_GAP_MS + 1}),
        aFractionOverTheGap: drawnThenSampledAt({drawnAtMs: strayDrawAtMs,
            sampleAtMs: strayDrawAtMs + SAMPLE_OWN_DRAW_MAX_GAP_MS + fractionOverTheGapMs}),
        atTheFallbacksTimeThenASample: drawnThenSampledAt({drawnAtMs: fallbackIntervalMs,
            sampleAtMs: fallbackIntervalMs + 500}),
    }, {
        aStrayDrawThenASample: twice(drawnBeforeTheSample(strayDrawAtMs, 400)),
        drawnInItsSample: twice(OK),
        justUnderTheGap: twice(OK),
        atTheGap: twice(OK),
        justOverTheGap: twice(drawnBeforeTheSample(strayDrawAtMs, SAMPLE_OWN_DRAW_MAX_GAP_MS + 1)),
        // Rounded up: a gap a fraction over the bound never prints as the bound itself ("250 ms ... more than 250").
        aFractionOverTheGap: twice(drawnBeforeTheSample(strayDrawAtMs, SAMPLE_OWN_DRAW_MAX_GAP_MS + 1)),
        atTheFallbacksTimeThenASample: twice(fallbackDrewIt),
    });
});

test('cockpit check: draw-watch-read gives its final answer again on every read until the watch is armed again (an ' +
    'arm that fails forgets it too), so a poll that asks again after a bad reads that bad, not "nothing is watched"',
() => {
    const newName = 'alpha-sync-2';
    const watchOptions = {surface: 'layer', name: newName};
    const shell = makeHealthyShell();
    const nameLabel = layerSessionRows(shell)[0]._name;
    const events = clientEvents(shell);
    const readTwice = () => [check(shell, 'draw-watch-read'), check(shell, 'draw-watch-read')]
        .map(({verdict, detail}) => `${verdict}: ${detail}`);
    check(shell, 'draw-watch-arm', watchOptions);
    nameLabel.text = newName;
    events.change();
    const badReads = readTwice();
    check(shell, 'draw-watch-arm', {surface: 'dropdown', name: newName});
    const afterFailedArm = check(shell, 'draw-watch-read');
    nameLabel.text = SESSION_NAMES[0];
    check(shell, 'draw-watch-arm', watchOptions);
    const afterArmingAgain = check(shell, 'draw-watch-read').verdict;
    events.sample();
    events.change();
    nameLabel.text = newName;
    events.sample();
    const okReads = readTwice();
    const drawnOnTime = `${OK}: alpha-sync-2 was drawn on the next Sample after the change`;
    const drawnWithTheChange = `${BAD}: alpha-sync-2 was drawn before the next Sample: with the change itself`;
    assertEqual({badReads, afterFailedArm: `${afterFailedArm.verdict}: ${afterFailedArm.detail}`, afterArmingAgain,
        okReads}, {
        badReads: [drawnWithTheChange, drawnWithTheChange],
        afterFailedArm: `${COULD_NOT_JUDGE}: nothing is watched: draw-watch-arm comes first`, afterArmingAgain: PENDING,
        okReads: [drawnOnTime, drawnOnTime],
    });
});

test('cockpit check: stale-card is ok stale while the tile shows "no data since" in place of its data, fresh while ' +
    'it shows its data, bad otherwise (the line beside the data still shown among them), could-not-judge for an ' +
    'unknown expectation or a tile without its no-data line or its data box', async () => {
    const showStale = shell => {
        const tile = layerTileOf(shell, 'connections');
        tile._noDataLabel.visible = true;
        tile._noDataLabel.text = 'no data since 09:41';
        tile._dataBox.visible = false;
    };
    assertEqual(await verdictsOfCases('stale-card', {
        stale: {breakShell: showStale, options: {cardId: 'connections', expect: 'stale'}},
        'not-stale': {options: {cardId: 'connections', expect: 'stale'}, needle: "shows no 'no data since …' line"},
        'not-stale-names-the-data': {options: {cardId: 'connections', expect: 'stale'},
            needle: 'the connections tile still shows its data'},
        fresh: {options: {cardId: 'connections', expect: 'fresh'}},
        'not-fresh': {breakShell: showStale, options: {cardId: 'connections', expect: 'fresh'},
            needle: "the connections tile does not show its data (it reads 'no data since 09:41')"},
        'stale-line-beside-the-data': {breakShell: shell => {
            showStale(shell);
            layerTileOf(shell, 'connections')._dataBox.visible = true;
        }, options: {cardId: 'connections', expect: 'stale'}, needle: 'the connections tile still shows its data'},
        'unknown-expectation': {options: {cardId: 'connections', expect: 'old'}},
        'no-line': {breakShell: shell => {
            delete layerTileOf(shell, 'connections')._noDataLabel;
        }, options: {cardId: 'connections', expect: 'stale'}},
        'no-data-box': {breakShell: shell => {
            delete layerTileOf(shell, 'connections')._dataBox;
        }, options: {cardId: 'connections', expect: 'fresh'}},
        'no-such-tile': {breakShell: shell => {
            shell.stateObj._layer._partsById.delete('connections');
        }, options: {cardId: 'connections', expect: 'stale'}, needle: 'the layer draws no connections tile'},
    }), {
        stale: OK, 'not-stale': `${BAD}+needle`, 'not-stale-names-the-data': `${BAD}+needle`, fresh: OK,
        'not-fresh': `${BAD}+needle`, 'stale-line-beside-the-data': `${BAD}+needle`,
        'unknown-expectation': COULD_NOT_JUDGE, 'no-line': COULD_NOT_JUDGE, 'no-data-box': COULD_NOT_JUDGE,
        'no-such-tile': `${BAD}+needle`,
    });
});

test('cockpit check: apps-rows is ok for the replay\'s rankings shown in Heaviest\'s row slots (as many rows of ' +
    'each as the kept composition gives a ranking, whatever count the tile holds itself, each named, the first the ' +
    'replay\'s first entry), bad for a tile that shows no data, a ranking with no row (whatever the composition ' +
    'gives), a wrong first row, a short ranking, a row with no name or no composition kept, could-not-judge for ' +
    'rankings it is not given or rows it cannot read', async () => {
    const heaviestOf = shell => layerTileOf(shell, 'apps');
    const composedHeaviestOf = shell => shell.stateObj._keptCockpitComposition._kept.composition.tiles
        .find(tile => tile.cardId === 'apps');
    const showRowsOfEachRanking = (shell, rowCount) => {
        for (const ranking of [heaviestOf(shell)._cpuColumn, heaviestOf(shell)._memoryColumn]) {
            ranking.rowSlots.slice(rowCount).forEach(rowSlot => {
                rowSlot.hoverRow.actor.visible = false;
            });
        }
    };
    const longerCpuNames = [...REPLAY_APPS_OPTIONS.cpuNames, 'Extra one', 'Extra two', 'Extra three', 'Extra four'];
    const okNeedle = `${HEAVIEST_RANKING_ROW_COUNT} CPU and ${HEAVIEST_RANKING_ROW_COUNT} memory rows`;
    const fewerRowsCount = 6;
    assertEqual(await verdictsOfCases('apps-rows', {
        shown: {options: REPLAY_APPS_OPTIONS, needle: okNeedle},
        'more-sent-than-shown': {options: {...REPLAY_APPS_OPTIONS, cpuNames: longerCpuNames}, needle: okNeedle},
        'a-composition-of-fewer-rows': {breakShell: shell => {
            composedHeaviestOf(shell).rankingRowCount = fewerRowsCount;
            showRowsOfEachRanking(shell, fewerRowsCount);
        }, options: REPLAY_APPS_OPTIONS, needle: `${fewerRowsCount} CPU and ${fewerRowsCount} memory rows`},
        // The tile's own count is what it shows by construction: six of the composition's ten is a fault.
        'the-tile-shows-its-own-fewer-rows': {breakShell: shell => {
            heaviestOf(shell)._rankingRowCount = fewerRowsCount;
            showRowsOfEachRanking(shell, fewerRowsCount);
        }, options: REPLAY_APPS_OPTIONS, needle: `not ${HEAVIEST_RANKING_ROW_COUNT} of the`},
        'the-tiles-own-count-is-not-read': {breakShell: shell => {
            delete heaviestOf(shell)._rankingRowCount;
        }, options: REPLAY_APPS_OPTIONS, needle: okNeedle},
        'no-row-of-either-ranking': {breakShell: shell => {
            heaviestOf(shell)._rankingRowCount = 0;
            showRowsOfEachRanking(shell, 0);
        }, options: REPLAY_APPS_OPTIONS, needle: 'the CPU ranking shows no row, with 10 entries sent'},
        'no-row-by-the-composition-either': {breakShell: shell => {
            composedHeaviestOf(shell).rankingRowCount = 0;
            showRowsOfEachRanking(shell, 0);
        }, options: REPLAY_APPS_OPTIONS, needle: 'the memory ranking shows no row, with 10 entries sent'},
        'no-composition-kept': {breakShell: shell => {
            shell.stateObj._keptCockpitComposition._kept = null;
        }, options: REPLAY_APPS_OPTIONS, needle: 'the composition the extension keeps places no apps tile'},
        'fewer-rows-than-the-layout-gives': {breakShell: shell => {
            heaviestOf(shell)._cpuColumn.rowSlots.slice(fewerRowsCount).forEach(rowSlot => {
                rowSlot.hoverRow.actor.visible = false;
            });
        }, options: REPLAY_APPS_OPTIONS,
        needle: `the CPU ranking shows ${fewerRowsCount} row(s) (Chromium, herdr agents, Probe, Calculator, Slack, ` +
            `Files), not ${HEAVIEST_RANKING_ROW_COUNT} of the`},
        'no-rows': {breakShell: shell => {
            const tile = heaviestOf(shell);
            tile._dataBox.visible = false;
            tile._noDataLabel.visible = true;
            tile._noDataLabel.text = 'no data';
        }, options: REPLAY_APPS_OPTIONS, needle: "Heaviest shows no row but 'no data'"},
        'wrong-first-cpu-row': {breakShell: shell => {
            heaviestOf(shell)._cpuColumn.rowSlots[0].nameLabel.text = 'Firefox';
        }, options: REPLAY_APPS_OPTIONS, needle: "the CPU ranking's first row reads 'Firefox', not the replay's 'Chromium'"},
        'wrong-first-memory-row': {breakShell: shell => {
            heaviestOf(shell)._memoryColumn.rowSlots[0].nameLabel.text = 'Chromium';
        }, options: REPLAY_APPS_OPTIONS,
        needle: "the memory ranking's first row reads 'Chromium', not the replay's 'herdr agents'"},
        'short-ranking': {breakShell: shell => {
            heaviestOf(shell)._memoryColumn.rowSlots.slice(2).forEach(rowSlot => {
                rowSlot.hoverRow.actor.visible = false;
            });
        }, options: REPLAY_APPS_OPTIONS,
        needle: `the memory ranking shows 2 row(s) (herdr agents, Chromium), not ${HEAVIEST_RANKING_ROW_COUNT} of the`},
        'unnamed-row': {breakShell: shell => {
            heaviestOf(shell)._cpuColumn.rowSlots[3].nameLabel.text = '';
        }, options: REPLAY_APPS_OPTIONS, needle: 'a row of the CPU ranking shows no name'},
        'no-rankings-given': {options: {}, needle: 'apps-rows needs cpuNames and memoryNames'},
        'empty-ranking-sent': {options: {...REPLAY_APPS_OPTIONS, cpuNames: []},
            needle: "the replay's CPU ranking is empty: nothing to judge"},
        'rows-unreadable': {breakShell: shell => {
            delete heaviestOf(shell)._memoryColumn;
        }, options: REPLAY_APPS_OPTIONS, needle: '(_memoryColumn)'},
        'row-slots-unreadable': {breakShell: shell => {
            delete heaviestOf(shell)._cpuColumn.rowSlots;
        }, options: REPLAY_APPS_OPTIONS, needle: '(rowSlots)'},
        'no-apps-tile': {breakShell: shell => shell.stateObj._layer._partsById.delete('apps'),
            options: REPLAY_APPS_OPTIONS, needle: 'the layer draws no apps tile'},
    }), {
        shown: `${OK}+needle`, 'more-sent-than-shown': `${OK}+needle`, 'a-composition-of-fewer-rows': `${OK}+needle`,
        'the-tile-shows-its-own-fewer-rows': `${BAD}+needle`, 'the-tiles-own-count-is-not-read': `${OK}+needle`,
        'no-row-of-either-ranking': `${BAD}+needle`, 'no-row-by-the-composition-either': `${BAD}+needle`,
        'no-composition-kept': `${BAD}+needle`,
        'fewer-rows-than-the-layout-gives': `${BAD}+needle`, 'no-rows': `${BAD}+needle`,
        'wrong-first-cpu-row': `${BAD}+needle`, 'wrong-first-memory-row': `${BAD}+needle`,
        'short-ranking': `${BAD}+needle`, 'unnamed-row': `${BAD}+needle`,
        'no-rankings-given': `${COULD_NOT_JUDGE}+needle`, 'empty-ranking-sent': `${COULD_NOT_JUDGE}+needle`,
        'rows-unreadable': `${COULD_NOT_JUDGE}+needle`, 'row-slots-unreadable': `${COULD_NOT_JUDGE}+needle`,
        'no-apps-tile': `${BAD}+needle`,
    });
});

test('cockpit check: layer-removed is ok with no layer, the v2 card top right in the background group and not ' +
    'frozen, and the dropdown\'s sessions item shown while the cockpit is live; bad for each fault, the card left ' +
    'frozen as it was under the layer among them; could-not-judge while the cockpit is not live, or for a part it ' +
    'cannot read', async () => {
    assertEqual(await verdictsOfCases('layer-removed', {
        removed: {breakShell: takeLayerAway,
            needle: 'no layer; the v2 card top right in the background group, not frozen'},
        'card-left-frozen': {breakShell: shell => {
            takeLayerAway(shell);
            shell.stateObj._card._repaintPlanner.isFrozen = true;
        }, needle: 'the v2 card is frozen, though it is drawn again'},
        'no-frozen-mark': {breakShell: shell => {
            takeLayerAway(shell);
            delete shell.stateObj._card._repaintPlanner.isFrozen;
        }, needle: "the v2 card's frozen mark"},
        'layer-still-shown': {needle: 'the extension still holds a cockpit layer'},
        'layer-left-in-the-group': {breakShell: shell => {
            takeLayerAway(shell);
            shell.backgroundGroup.add_child(new FakeActor({styleClasses: ['rp-cockpit-layer']}));
        }, needle: 'the background group still holds 1 cockpit layer(s)'},
        'card-nowhere': {breakShell: shell => {
            takeLayerAway(shell);
            shell.backgroundGroup.remove_child(shell.stateObj._card);
        }, needle: 'the v2 card is not in the background group'},
        'card-bottom-left': {breakShell: shell => {
            takeLayerAway(shell);
            shell.stateObj._card.rect = {x: WORK_AREA.x + 24, y: WORK_AREA.y + WORK_AREA.height - 304, width: 416,
                height: 280};
        }, needle: 'not top right of the work area'},
        'sessions-item-hidden': {breakShell: shell => {
            takeLayerAway(shell);
            shell.stateObj._indicator._dropdownSessions._sessionsItem.visible = false;
        }, needle: "the dropdown's sessions item is hidden while the cockpit is live"},
        'cockpit-not-live': {breakShell: shell => {
            takeLayerAway(shell);
            shell.stateObj._cockpitClient.state = 'starting';
        }, needle: 'the cockpit is starting, not live'},
        'layer-unreadable': {breakShell: shell => {
            takeLayerAway(shell);
            delete shell.stateObj._layer;
        }, needle: '(_layer)'},
    }), {
        removed: `${OK}+needle`, 'card-left-frozen': `${BAD}+needle`, 'no-frozen-mark': `${COULD_NOT_JUDGE}+needle`,
        'layer-still-shown': `${BAD}+needle`, 'layer-left-in-the-group': `${BAD}+needle`,
        'card-nowhere': `${BAD}+needle`, 'card-bottom-left': `${BAD}+needle`, 'sessions-item-hidden': `${BAD}+needle`,
        'cockpit-not-live': `${COULD_NOT_JUDGE}+needle`, 'layer-unreadable': `${COULD_NOT_JUDGE}+needle`,
    });
});

test('cockpit check: dropdown-order is ok for the sessions item second, under the card\'s, above "Open Resources", ' +
    'shown; bad for each fault; could-not-judge while the cockpit is not live', async () => {
    assertEqual(await verdictsOfCases('dropdown-order', {
        healthy: {},
        'out-of-order': {breakShell: shell => {
            const indicator = shell.stateObj._indicator;
            indicator.menu._getMenuItems = () => [indicator._dropdownCard.get_parent(), indicator._openResourcesItem,
                indicator._dropdownSessions._sessionsItem];
        }, needle: 'the sessions item is item 2, not 1'},
        hidden: {breakShell: shell => {
            shell.stateObj._indicator._dropdownSessions._sessionsItem.visible = false;
        }, needle: 'hidden while the cockpit is live'},
        'no-item': {breakShell: shell => {
            shell.stateObj._indicator._dropdownSessions._sessionsItem = null;
        }, needle: 'the dropdown has no sessions item'},
        'not-live': {breakShell: shell => {
            shell.stateObj._cockpitClient.state = 'vanished';
        }},
    }), {
        healthy: OK, 'out-of-order': `${BAD}+needle`, hidden: `${BAD}+needle`, 'no-item': `${BAD}+needle`,
        'not-live': COULD_NOT_JUDGE,
    });
});

test('cockpit check: dropdown-open given the groups judges the Sessions tile at once, in the request that opens the ' +
    'menu: each group\'s heading with its count, its first sessions in order and "+N more" where it lists some and ' +
    'not all, by the items\' places, a group with no sessions skipped and nothing after the last; bad for another ' +
    'order, count or name, a missing "+N more" or an item the groups do not hold; could-not-judge for groups not a ' +
    'list',
async () => {
    const shell = makeHealthyShell();
    assertEqual([check(shell, 'dropdown-open').verdict, shell.stateObj._indicator.menu.isOpen,
        check(shell, 'dropdown-close').verdict, shell.stateObj._indicator.menu.isOpen], [OK, true, OK, false]);
    const [blocked, working, idle] = DROPDOWN_GROUPS;
    const groupsOptions = groups => ({groups});
    assertEqual(await verdictsOfCases('dropdown-open', {
        'groups-at-once': {options: groupsOptions(DROPDOWN_GROUPS)},
        'empty-group-skipped': {options: groupsOptions([blocked, {state: 'done', names: []}, working, idle])},
        'other-order': {options: groupsOptions([working, blocked, idle]),
            needle: "at the open, expected working's heading with 3, found heading blocked"},
        'other-count': {options: groupsOptions([{state: 'blocked', names: ['alpha-sync', 'omega']}, working, idle]),
            needle: "expected blocked's heading with 2, found heading blocked"},
        'other-names': {options: groupsOptions([blocked, {...working, names: ['gamma-ci', 'beta-docs', 'delta-ui']},
            idle]), needle: 'working lists beta-docs, not gamma-ci'},
        'no-more-line': {breakShell: shell_ => {
            shell_.stateObj._indicator._dropdownSessions._sessionsTile._columns._moreSlotByState.working.actor.visible = false;
        }, options: groupsOptions(DROPDOWN_GROUPS), needle: 'working lists 1 of 3 with no "+2 more" after them'},
        'an-item-more': {options: groupsOptions([blocked, working]),
            needle: "the tile shows more than the fixture's groups: heading idle"},
        'a-run-on-heading': {breakShell: shell_ => {
            const runOnSlot = shell_.stateObj._indicator._dropdownSessions._sessionsTile._columns._continuedSlots[0];
            runOnSlot.actor.visible = true;
            runOnSlot.place.yPx = 200;
        }, options: groupsOptions(DROPDOWN_GROUPS), needle: 'more than the fixture\'s groups: continued heading'},
        'groups-not-a-list': {options: {groups: 'blocked'}},
    }), {
        'groups-at-once': OK, 'empty-group-skipped': OK, 'other-order': `${BAD}+needle`, 'other-count': `${BAD}+needle`,
        'other-names': `${BAD}+needle`, 'no-more-line': `${BAD}+needle`, 'an-item-more': `${BAD}+needle`,
        'a-run-on-heading': `${BAD}+needle`, 'groups-not-a-list': COULD_NOT_JUDGE,
    });
});

test('cockpit check: dropdown-tile is ok open (unfrozen, the system card\'s width, the height ' +
    'lib/dropdownSessionsLayout.js gives for the sessions its headings count and the menu\'s max-height less the ' +
    'rest of the menu at the measurer\'s lengths: a list past the room fills it, a short one stands at its own ' +
    'height, bad for a short one that fills the room or a heading that counts no number; the menu\'s content not ' +
    'squeezed but at the floor, no strip, its own texture, in its item, nothing cut but a session\'s name, each ' +
    'label its header shows given its natural width less its margins, inside the header\'s content box, and each ' +
    'part that may give way shown where the header\'s rule shows it and not where it leaves it out), bad for each ' +
    'fault (a header label squeezed, past the header\'s edge or into its padding, but for one hidden, transparent or ' +
    'that may be ellipsized; a part left out with room for it, or shown without; the memory not judged with no ' +
    'session), could-not-judge closed or with no measurer field; pending with no tile while the cockpit has not ' +
    'answered, bad with none once it is live; bad for a menu that ends past the work area\'s foot, its content\'s ' +
    'natural height asked at its width (at no width the captions\' line counts a row a cell); with litCaptions or ' +
    'unlitCaptions, pending until the captions\' line shows them lit or out, then judged after the next Sample and ' +
    'naming the line\'s rows, could-not-judge with no Sample or with names not in a list; with followsFrom too, a ' +
    'right tile could-not-judge unless the line\'s rows and the tile\'s height both changed from those, a wrong one ' +
    'still bad, and followsFrom not two numbers or with no captions could-not-judge; with isHeaderOverfull, pending ' +
    'while the header\'s rule leaves nothing out, ok once it leaves the memory out, bad for a header that shows it ' +
    'anyway; with isListShort, pending while the list the headings count fills the room, then judged; ' +
    'dropdown-closed is ok closed with the tile frozen, handed nothing while closed and its tooltip hidden, ' +
    'could-not-judge before an open or a close watched the tile, or once it is another tile', async () => {
    const open = shell => check(shell, 'dropdown-open');
    const sessionsTile = shell => shell.stateObj._indicator._dropdownSessions._sessionsTile;
    const menuActor = shell => shell.stateObj._indicator.menu.actor;
    const openAnd = breakOpenShell => shell => {
        open(shell);
        breakOpenShell(shell);
    };
    const defaultFloorPx = dropdownSessionsLeastHeightPx(DEFAULT_SESSIONS_TILE_LENGTHS);
    const memoryLeftPx = sessionsTile(makeHealthyShell())._totalMemoryLabel.rect.x;
    const tallFloorPx = dropdownSessionsLeastHeightPx(TALL_FLOOR_SESSIONS_LENGTHS);
    const squeezedNaturalPx = DROPDOWN_MENU_CONTENT_HEIGHTS_PX.given + 60;
    // Before a caption took a second row: the line's one row, and the tile a row taller.
    const tileHeightBeforePx = DROPDOWN_SESSIONS_MOST_HEIGHT_PX + CAPTIONS_ROW_PITCH_PX;
    const litFollowingOptions = {litCaptions: [OFFLINE_CAPTION_ID],
        followsFrom: {captionsRowCount: 1, tileHeightPx: tileHeightBeforePx}};
    const wrappedAfterASample = shell => {
        wrapLastCaptionCell(shell);
        shell.stateObj._client.isNextSampleComing = true;
    };
    const countOneIdleSession = shell => {
        sessionsTile(shell)._columns._headingSlotByState.idle.count.text = '1';
    };
    const shortListAtItsHeight = shell => {
        countOneIdleSession(shell);
        sessionsTile(shell).rect.height = DROPDOWN_SHORT_LIST_HEIGHT_PX;
        menuActor(shell).rect.height = DROPDOWN_REST_OF_MENU_HEIGHT_PX + DROPDOWN_SHORT_LIST_HEIGHT_PX;
    };
    const shortListText = `its list's height, under its ${DROPDOWN_SESSIONS_MOST_HEIGHT_PX} px of room`;
    assertEqual(await verdictsOfCases('dropdown-tile', {
        healthy: {breakShell: open},
        frozen: {breakShell: openAnd(shell => {
            sessionsTile(shell)._renderGate.isFrozen = true;
        }), needle: 'frozen while the menu is open'},
        narrower: {breakShell: openAnd(shell => {
            sessionsTile(shell).rect.width = 300;
        }), needle: 'the Sessions tile is 300 px wide, the system card 400 px'},
        shorter: {breakShell: openAnd(shell => {
            sessionsTile(shell).rect.height = 500;
        }), needle: `the Sessions tile is 500 px high, not ${DROPDOWN_SESSIONS_MOST_HEIGHT_PX}`},
        'measured-floor': {breakShell: openAnd(shell => {
            shell.stateObj._lengthsMeasurer = {sessionsLengths: TALL_FLOOR_SESSIONS_LENGTHS};
        }), needle: `is ${DROPDOWN_SESSIONS_MOST_HEIGHT_PX} px high, not ${tallFloorPx}`},
        'little-room': {breakShell: openAnd(shell => {
            menuActor(shell).menuMostHeightPx = DROPDOWN_REST_OF_MENU_HEIGHT_PX + 400;
        }), needle: `is ${DROPDOWN_SESSIONS_MOST_HEIGHT_PX} px high, not 400 (the menu's max-height 700 px, the rest ` +
            `of it ${DROPDOWN_REST_OF_MENU_HEIGHT_PX} px, its list 1108 px)`},
        'short-list-at-its-height': {breakShell: openAnd(shortListAtItsHeight), needle: shortListText},
        'short-list-filling-the-room': {breakShell: openAnd(countOneIdleSession),
            needle: `is ${DROPDOWN_SESSIONS_MOST_HEIGHT_PX} px high, not ${DROPDOWN_SHORT_LIST_HEIGHT_PX}`},
        'heading-not-a-count': {breakShell: openAnd(shell => {
            sessionsTile(shell)._columns._headingSlotByState.working.count.text = 'many';
        }), needle: 'the tile\'s working heading counts "many", not sessions'},
        'list-short-not-drawn-yet': {breakShell: open, options: {isListShort: true},
            needle: 'the headings count a list of 1108 px, the floor 200 px and the room 560 px: the fixture\'s ' +
                'short list is not drawn yet'},
        'list-short-at-its-height': {breakShell: openAnd(shortListAtItsHeight), options: {isListShort: true},
            needle: shortListText},
        'list-short-filling-the-room': {breakShell: openAnd(countOneIdleSession), options: {isListShort: true},
            needle: `is ${DROPDOWN_SESSIONS_MOST_HEIGHT_PX} px high, not ${DROPDOWN_SHORT_LIST_HEIGHT_PX}`},
        squeezed: {breakShell: openAnd(shell => {
            menuActor(shell).contentHeightsPx.natural = squeezedNaturalPx;
        }), needle: `the menu's content needs ${squeezedNaturalPx} px and is given 840`},
        'squeezed-at-floor': {breakShell: openAnd(shell => {
            menuActor(shell).contentHeightsPx.natural = squeezedNaturalPx;
            menuActor(shell).menuMostHeightPx = 0;
            sessionsTile(shell).rect.height = defaultFloorPx;
            menuActor(shell).rect.height = DROPDOWN_REST_OF_MENU_HEIGHT_PX + defaultFloorPx;
        })},
        'row-strip': {breakShell: openAnd(shell => {
            dropdownTileRow(shell, 'beta-docs')._strip.opacity = OPAQUE;
        }), needle: '1 strip(s) shown'},
        'strip-axis': {breakShell: openAnd(shell => {
            sessionsTile(shell)._columns._labelsRows[0].stripAxis.opacity = OPAQUE;
        }), needle: '1 strip(s) shown'},
        'hidden-row-strip': {breakShell: openAnd(shell => {
            dropdownTileRow(shell, 'stale-row')._strip.opacity = OPAQUE;
        })},
        'no-texture': {breakShell: openAnd(shell => {
            sessionsTile(shell).redirect = 0;
        }), needle: 'does not draw through its own texture'},
        'out-of-item': {breakShell: openAnd(shell => {
            shell.uiGroup.add_child(sessionsTile(shell));
        }), needle: 'not inside its menu item'},
        'cut-heading': {breakShell: openAnd(shell => {
            setLabelCut(sessionsTile(shell)._columns._headingSlotByState.working.title, true);
        }), needle: "cut short, and not a session's name: working"},
        'cut-more-line': {breakShell: openAnd(shell => {
            setLabelCut(sessionsTile(shell)._columns._moreSlotByState.working.label, true);
        }), needle: "cut short, and not a session's name: +2 more"},
        'cut-name': {breakShell: openAnd(shell => {
            setLabelCut(dropdownTileRow(shell, 'alpha-sync')._name, true);
        })},
        'cut-hidden': {breakShell: openAnd(shell => {
            setLabelCut(sessionsTile(shell)._columns._moreSlotByState.blocked.label, true);
            const workingHeading = sessionsTile(shell)._columns._headingSlotByState.working;
            setLabelCut(workingHeading.title, true);
            workingHeading.actor.opacity = TRANSPARENT;
        })},
        closed: {},
        'no-measurer-field': {breakShell: openAnd(shell => {
            delete shell.stateObj._lengthsMeasurer;
        })},
        'header-squeezed': {breakShell: openAnd(shell => {
            sessionsTile(shell)._totalMemoryLabel.rect.width = 20;
        }), needle: 'the header\'s "17.9G" is given 20 px of the 33 it needs'},
        'header-spilled': {breakShell: openAnd(shell => {
            sessionsTile(shell)._totalMemoryLabel.rect.x = DROPDOWN_HEADER_RIGHT_PX - 10;
        }), needle: `the header's "17.9G" ends at ${DROPDOWN_HEADER_RIGHT_PX + 23} px, past the header's edge at ` +
            `${DROPDOWN_HEADER_CONTENT_RIGHT_PX}`},
        'header-in-its-padding': {breakShell: openAnd(shell => {
            sessionsTile(shell)._totalMemoryLabel.rect.x = DROPDOWN_HEADER_CONTENT_RIGHT_PX - 30;
        }), needle: `the header's "17.9G" ends at ${DROPDOWN_HEADER_CONTENT_RIGHT_PX + 3} px, past the header's edge ` +
            `at ${DROPDOWN_HEADER_CONTENT_RIGHT_PX}`},
        'header-spill-hidden': {breakShell: openAnd(shell => {
            const memoryLabel = sessionsTile(shell)._totalMemoryLabel;
            Object.assign(memoryLabel, {text: OVERFULL_MEMORY_TEXT, naturalWidthPx: OVERFULL_MEMORY_WIDTH_PX});
            memoryLabel.rect.x = DROPDOWN_HEADER_RIGHT_PX;
            memoryLabel.visible = false;
        })},
        'title-word-left-out-with-room': {breakShell: openAnd(shell => {
            sessionsTile(shell)._titleLabel.opacity = TRANSPARENT;
        }), needle: "the header leaves its title word out, though the header's rule has room for it"},
        'memory-left-out-with-room': {breakShell: openAnd(shell => {
            sessionsTile(shell)._totalMemoryLabel.opacity = TRANSPARENT;
        }), needle: "the header leaves its memory out, though the header's rule has room for it"},
        'memory-shown-without-room': {breakShell: openAnd(shell => {
            const memoryLabel = sessionsTile(shell)._totalMemoryLabel;
            Object.assign(memoryLabel, {text: OVERFULL_MEMORY_TEXT, naturalWidthPx: OVERFULL_MEMORY_WIDTH_PX});
        }), needle: "the header shows its memory, which the header's rule leaves out"},
        'no-session-no-memory': {breakShell: openAnd(shell => {
            sessionsTile(shell)._countLabel.text = '0';
            sessionsTile(shell)._totalMemoryLabel.opacity = TRANSPARENT;
        })},
        'header-count-transparent': {breakShell: openAnd(shell => {
            const countLabel = sessionsTile(shell)._countLabel;
            countLabel.rect.width = 0;
            countLabel.opacity = TRANSPARENT;
        })},
        'header-label-may-be-cut': {breakShell: openAnd(shell => {
            const memoryLabel = sessionsTile(shell)._totalMemoryLabel;
            memoryLabel.clutter_text.ellipsize = PANGO_ELLIPSIZE_MODE.END;
            memoryLabel.rect.width = 20;
        })},
        'overfull-not-drawn-yet': {breakShell: open, options: {isHeaderOverfull: true},
            needle: 'the header has room for every part'},
        'overfull-memory-left-out': {breakShell: openAnd(shell => {
            const memoryLabel = sessionsTile(shell)._totalMemoryLabel;
            Object.assign(memoryLabel, {text: OVERFULL_MEMORY_TEXT, naturalWidthPx: OVERFULL_MEMORY_WIDTH_PX});
            memoryLabel.visible = false;
        }), options: {isHeaderOverfull: true}, needle: 'its header leaves a part out, the rest whole inside it'},
        'overfull-every-part-shown': {breakShell: openAnd(shell => {
            const memoryLabel = sessionsTile(shell)._totalMemoryLabel;
            Object.assign(memoryLabel, {text: OVERFULL_MEMORY_TEXT, naturalWidthPx: OVERFULL_MEMORY_WIDTH_PX});
            memoryLabel.rect.width = OVERFULL_MEMORY_WIDTH_PX;
        }), options: {isHeaderOverfull: true},
        needle: `the header's "${OVERFULL_MEMORY_TEXT}" ends at ${memoryLeftPx + OVERFULL_MEMORY_WIDTH_PX} px`},
        'no-tile-before-the-answer': {breakShell: openAnd(shell => {
            shell.stateObj._indicator._dropdownSessions._sessionsTile = null;
            shell.stateObj._cockpitClient.state = 'starting';
        }), needle: 'the cockpit has not answered yet'},
        'no-tile-once-live': {breakShell: openAnd(shell => {
            shell.stateObj._indicator._dropdownSessions._sessionsTile = null;
        }), needle: 'the dropdown has no Sessions tile'},
        'past-the-work-area': {breakShell: openAnd(shell => {
            menuActor(shell).rect.y = WORK_AREA.y + WORK_AREA.height - menuActor(shell).rect.height + 40;
        }), needle: `the menu ends at ${WORK_AREA.y + WORK_AREA.height + 40} px, past the work area's foot at ` +
            `${WORK_AREA.y + WORK_AREA.height}`},
        'caption-lit-after-a-sample': {breakShell: openAnd(shell => {
            shell.stateObj._client.isNextSampleComing = true;
        }), options: {litCaptions: [OFFLINE_CAPTION_ID]},
        needle: `after the next Sample, with the captions' line showing ${WAITING_CAPTION_ID}, ${OFFLINE_CAPTION_ID} ` +
            'in 1 row'},
        'caption-not-lit-yet': {breakShell: openAnd(shell => {
            shell.stateObj._indicator._litCaptions = {captions: [WAITING_CAPTION_ID]};
        }), options: {litCaptions: [OFFLINE_CAPTION_ID]}, needle: `waiting for ${OFFLINE_CAPTION_ID} to light`},
        'caption-not-out-yet': {breakShell: open, options: {unlitCaptions: [OFFLINE_CAPTION_ID]},
            needle: `waiting for ${OFFLINE_CAPTION_ID} to go out`},
        'caption-out-after-a-sample': {breakShell: openAnd(shell => {
            shell.stateObj._indicator._litCaptions = {captions: [WAITING_CAPTION_ID]};
            shell.stateObj._client.isNextSampleComing = true;
        }), options: {unlitCaptions: [OFFLINE_CAPTION_ID]},
        needle: `with the captions' line showing ${WAITING_CAPTION_ID} in 1 row, the open tile`},
        'caption-no-sample': {breakShell: open, options: {litCaptions: [OFFLINE_CAPTION_ID]},
            needle: 'no Sample came within'},
        'captions-not-a-list': {breakShell: open, options: {litCaptions: OFFLINE_CAPTION_ID},
            needle: 'must be lists of caption names'},
        'caption-followed': {breakShell: openAnd(wrappedAfterASample), options: litFollowingOptions,
            needle: `in 2 rows (1 row before, the tile ${tileHeightBeforePx} px high), the open tile is ` +
                `${DROPDOWN_CARD_WIDTH_PX}x${DROPDOWN_SESSIONS_MOST_HEIGHT_PX} px`},
        'caption-rows-kept': {breakShell: openAnd(shell => {
            shell.stateObj._client.isNextSampleComing = true;
        }), options: litFollowingOptions, needle: "the captions' line kept its 1 row, so the Sessions tile had nothing"},
        'caption-height-kept': {breakShell: openAnd(wrappedAfterASample), options: {...litFollowingOptions,
            followsFrom: {captionsRowCount: 1, tileHeightPx: DROPDOWN_SESSIONS_MOST_HEIGHT_PX}},
        needle: `went from 1 row to 2 rows and the Sessions tile is ${DROPDOWN_SESSIONS_MOST_HEIGHT_PX} px high, as ` +
            'before'},
        'caption-not-followed': {breakShell: openAnd(shell => {
            wrappedAfterASample(shell);
            sessionsTile(shell).rect.height = tileHeightBeforePx;
        }), options: litFollowingOptions,
        needle: `the Sessions tile is ${tileHeightBeforePx} px high, not ${DROPDOWN_SESSIONS_MOST_HEIGHT_PX}`},
        'follows-from-not-numbers': {breakShell: open, options: {...litFollowingOptions,
            followsFrom: {captionsRowCount: 'one', tileHeightPx: tileHeightBeforePx}},
        needle: 'followsFrom takes captionsRowCount and tileHeightPx as numbers'},
        'follows-from-no-captions': {breakShell: open, options: {followsFrom: litFollowingOptions.followsFrom},
            needle: 'with litCaptions or unlitCaptions'},
    }), {
        healthy: OK, frozen: `${BAD}+needle`, narrower: `${BAD}+needle`, shorter: `${BAD}+needle`,
        'measured-floor': `${BAD}+needle`, 'little-room': `${BAD}+needle`, 'short-list-at-its-height': `${OK}+needle`,
        'short-list-filling-the-room': `${BAD}+needle`, 'heading-not-a-count': `${BAD}+needle`,
        'list-short-not-drawn-yet': `${PENDING}+needle`, 'list-short-at-its-height': `${OK}+needle`,
        'list-short-filling-the-room': `${BAD}+needle`, squeezed: `${BAD}+needle`,
        'squeezed-at-floor': OK, 'row-strip': `${BAD}+needle`, 'strip-axis': `${BAD}+needle`, 'hidden-row-strip': OK,
        'no-texture': `${BAD}+needle`, 'out-of-item': `${BAD}+needle`, 'cut-heading': `${BAD}+needle`,
        'cut-more-line': `${BAD}+needle`, 'cut-name': OK, 'cut-hidden': OK, closed: COULD_NOT_JUDGE,
        'no-measurer-field': COULD_NOT_JUDGE, 'header-squeezed': `${BAD}+needle`, 'header-spilled': `${BAD}+needle`,
        'header-in-its-padding': `${BAD}+needle`, 'header-spill-hidden': OK,
        'title-word-left-out-with-room': `${BAD}+needle`, 'memory-left-out-with-room': `${BAD}+needle`,
        'memory-shown-without-room': `${BAD}+needle`, 'no-session-no-memory': OK, 'header-count-transparent': OK,
        'header-label-may-be-cut': OK,
        'overfull-not-drawn-yet': `${PENDING}+needle`, 'overfull-memory-left-out': `${OK}+needle`,
        'overfull-every-part-shown': `${BAD}+needle`, 'no-tile-before-the-answer': `${PENDING}+needle`,
        'no-tile-once-live': `${BAD}+needle`, 'past-the-work-area': `${BAD}+needle`,
        'caption-lit-after-a-sample': `${OK}+needle`, 'caption-not-lit-yet': `${PENDING}+needle`,
        'caption-not-out-yet': `${PENDING}+needle`, 'caption-out-after-a-sample': `${OK}+needle`,
        'caption-no-sample': `${COULD_NOT_JUDGE}+needle`, 'captions-not-a-list': `${COULD_NOT_JUDGE}+needle`,
        'caption-followed': `${OK}+needle`, 'caption-rows-kept': `${COULD_NOT_JUDGE}+needle`,
        'caption-height-kept': `${COULD_NOT_JUDGE}+needle`, 'caption-not-followed': `${BAD}+needle`,
        'follows-from-not-numbers': `${COULD_NOT_JUDGE}+needle`, 'follows-from-no-captions': `${COULD_NOT_JUDGE}+needle`,
    });
    const openAndClose = shell => {
        check(shell, 'dropdown-open');
        check(shell, 'dropdown-close');
    };
    const closedAnd = actWhileClosed => shell => {
        openAndClose(shell);
        actWhileClosed(shell);
    };
    assertEqual(await verdictsOfCases('dropdown-closed', {
        healthy: {breakShell: openAndClose},
        'still-open': {breakShell: open, needle: 'the dropdown is still open'},
        'tooltip-up': {breakShell: closedAnd(shell => showTooltip(shell, 'dropdown', 'x')),
            needle: 'tooltip is still shown'},
        'not-frozen': {breakShell: closedAnd(shell => {
            sessionsTile(shell)._renderGate.isFrozen = false;
        }), needle: 'not frozen while the menu is closed'},
        'placed-while-closed': {breakShell: closedAnd(shell => sessionsTile(shell).setLayout({})),
            needle: 'while the menu was closed, the Sessions tile was handed 1 placement(s) and 0 update(s)'},
        'updated-while-closed': {breakShell: closedAnd(shell => {
            sessionsTile(shell).update({});
            sessionsTile(shell).showNoData('no data');
        }), needle: 'handed 0 placement(s) and 2 update(s)'},
        'handed-while-open': {breakShell: shell => {
            open(shell);
            sessionsTile(shell).setLayout({});
            check(shell, 'dropdown-close');
        }},
        'never-watched': {needle: 'a dropdown-open or dropdown-close comes first'},
        'another-tile': {breakShell: closedAnd(shell => {
            shell.stateObj._indicator._dropdownSessions._sessionsTile = makeSessionsTile({x: 2600, y: 260});
        })},
    }), {
        healthy: OK, 'still-open': `${BAD}+needle`, 'tooltip-up': `${BAD}+needle`, 'not-frozen': `${BAD}+needle`,
        'placed-while-closed': `${BAD}+needle`, 'updated-while-closed': `${BAD}+needle`, 'handed-while-open': OK,
        'never-watched': `${COULD_NOT_JUDGE}+needle`, 'another-tile': COULD_NOT_JUDGE,
    });
});

test('cockpit check: dropdown-open with isJudgedAtFirstFrame opens the dropdown, waits for the stage\'s next frame ' +
    '(after-paint) and judges the Sessions tile there as dropdown-tile does: ok when it holds, bad for a tile at ' +
    'another height at that frame, could-not-judge when no frame comes; the frame\'s handler is let go either way',
async () => {
    const firstFrameOptions = {isJudgedAtFirstFrame: true};
    assertEqual(await verdictsOfCases('dropdown-open', {
        healthy: {options: firstFrameOptions, needle: "at the open's first frame, the open tile is 400x"},
        'another-height': {breakShell: shell => {
            shell.stateObj._indicator._dropdownSessions._sessionsTile.rect.height = 500;
        }, options: firstFrameOptions, needle: "at the open's first frame, the Sessions tile is 500 px high"},
        'no-frame': {breakShell: shell => {
            shell.stateObj._indicator.menu.paintsFrameAfterOpen = false;
        }, options: firstFrameOptions, needle: 'no frame was painted within'},
    }), {healthy: `${OK}+needle`, 'another-height': `${BAD}+needle`, 'no-frame': `${COULD_NOT_JUDGE}+needle`});
    const handlersLeftOnStage = [];
    for (const paintsFrameAfterOpen of [true, false]) {
        const shell = makeHealthyShell();
        shell.stateObj._indicator.menu.paintsFrameAfterOpen = paintsFrameAfterOpen;
        const handlerCountBefore = shell.stage.handlerCount;
        // eslint-disable-next-line no-await-in-loop
        await check(shell, 'dropdown-open', firstFrameOptions);
        handlersLeftOnStage.push(shell.stage.handlerCount - handlerCountBefore);
    }
    assertEqual(handlersLeftOnStage, [0, 0]);
});

test('cockpit check: dropdown-open and dropdown-close watch the dropdown\'s Sessions tile once, wrapping the ' +
    'methods of its class that place and update it, and each call still reaches the tile; lock-path puts the ' +
    'tile\'s own methods back before it disables the extension, and the next tile is watched afresh at the next ' +
    'open or close', async () => {
    const tileMethodNames = ['setLayout', 'update', 'showNoData'];
    const ownMethodNames = tile => tileMethodNames.filter(methodName => Object.hasOwn(tile, methodName));
    const openAndCloseTwice = shell_ => {
        for (const request of ['dropdown-open', 'dropdown-close', 'dropdown-open', 'dropdown-close'])
            check(shell_, request);
    };
    const shell = makeHealthyShell();
    const oldTile = shell.stateObj._indicator._dropdownSessions._sessionsTile;
    const wrappedBeforeAnyRequest = ownMethodNames(oldTile);
    openAndCloseTwice(shell);
    const wrappedAfterOpens = ownMethodNames(oldTile);
    oldTile.showNoData('no data');
    const handedMethodNames = oldTile.handedCalls.map(([methodName]) => methodName);
    const closedAfterAnUpdate = check(shell, 'dropdown-closed').verdict;
    const lockPathVerdict = (await check(shell, 'lock-path', {timeoutMs: SHORT_TIMEOUT_MS})).verdict;
    const newTile = shell.stateObj._indicator._dropdownSessions._sessionsTile;
    const closedBeforeTheNewTileIsWatched = check(shell, 'dropdown-closed').verdict;
    openAndCloseTwice(shell);
    assertEqual({
        wrappedBeforeAnyRequest, wrappedAfterOpens, handedMethodNames, closedAfterAnUpdate, lockPathVerdict,
        ownAfterLockPath: ownMethodNames(oldTile), isNewTile: newTile !== oldTile, closedBeforeTheNewTileIsWatched,
        closedOnceWatched: check(shell, 'dropdown-closed').verdict,
    }, {
        wrappedBeforeAnyRequest: [], wrappedAfterOpens: tileMethodNames,
        handedMethodNames: ['setLayout', 'update', 'setLayout', 'update', 'showNoData'], closedAfterAnUpdate: BAD,
        lockPathVerdict: OK, ownAfterLockPath: [], isNewTile: true, closedBeforeTheNewTileIsWatched: COULD_NOT_JUDGE,
        closedOnceWatched: OK,
    });
});

test('cockpit check: text-scaling sets the text size in the nested shell\'s own interface settings and answers ' +
    'once St\'s theme has changed, with the factor it replaced; the same factor answers at once; could-not-judge for ' +
    'a theme that does not follow, or a factor that is not a number; the theme\'s handler is let go each time',
async () => {
    const shell = makeHealthyShell();
    const raised = await check(shell, 'text-scaling', {factor: LARGER_TEXT_SCALING_FACTOR});
    const same = await check(shell, 'text-scaling', {factor: LARGER_TEXT_SCALING_FACTOR});
    shell.textSize.isFollowedByTheme = false;
    const notFollowed = await check(shell, 'text-scaling', {factor: 1});
    const notANumber = await check(shell, 'text-scaling', {factor: '1.5'});
    const notFollowedNeedle = "St's theme did not follow the text size 1 within";
    assertEqual({
        raised: [raised.verdict, raised.previousFactor], same: [same.verdict, same.previousFactor],
        notFollowed: `${notFollowed.verdict}${notFollowed.detail.includes(notFollowedNeedle) ? '+needle' : ''}`,
        notANumber: notANumber.verdict, schemaIds: [...new Set(shell.settingsSchemaIds)],
        factorNow: shell.interfaceSettingsValues[TEXT_SCALING_FACTOR_KEY],
        themeHandlers: shell.themeContext.handlerCount,
    }, {
        raised: [OK, 1], same: [OK, LARGER_TEXT_SCALING_FACTOR], notFollowed: `${COULD_NOT_JUDGE}+needle`,
        notANumber: COULD_NOT_JUDGE, schemaIds: [INTERFACE_SETTINGS_SCHEMA_ID], factorNow: 1, themeHandlers: 0,
    });
});

test('cockpit check: dropdown-spacer adds to the dropdown\'s menu box a spacer of the check\'s own, as tall as the ' +
    'work area is over a 1280 x 800 monitor\'s, a second add replacing it; none on a work area that short; removing ' +
    'takes it out; could-not-judge for an isAdded that is not a boolean', () => {
    const shell = makeHealthyShell();
    const menuBox = shell.stateObj._indicator.menu.box;
    const spacersInTheMenu = () => menuBox.get_children().filter(child => child.name === DROPDOWN_SPACER_NAME);
    const added = check(shell, 'dropdown-spacer', {isAdded: true});
    const [firstSpacer] = spacersInTheMenu();
    const addedAgain = check(shell, 'dropdown-spacer', {isAdded: true});
    const spacersAfterTheSecondAdd = spacersInTheMenu();
    const removed = check(shell, 'dropdown-spacer', {isAdded: false});
    const spacerCountAfterTheRemove = spacersInTheMenu().length;
    const shortWorkArea = {...WORK_AREA, height: SHORT_WORK_AREA_HEIGHT_PX - 40};
    shell.scope.Main.layoutManager.getWorkAreaForMonitor = () => ({...shortWorkArea});
    const onAShortScreen = check(shell, 'dropdown-spacer', {isAdded: true});
    const notABoolean = check(shell, 'dropdown-spacer', {isAdded: 'yes'});
    const tallWorkAreaSpacerPx = WORK_AREA.height - SHORT_WORK_AREA_HEIGHT_PX;
    assertEqual({
        added: [added.verdict, added.spacerHeightPx, firstSpacer.height],
        addedAgain: [addedAgain.verdict, spacersAfterTheSecondAdd.length, spacersAfterTheSecondAdd[0] !== firstSpacer,
            firstSpacer.isDestroyed],
        removed: [removed.verdict, removed.spacerHeightPx, spacerCountAfterTheRemove],
        onAShortScreen: [onAShortScreen.verdict, onAShortScreen.spacerHeightPx],
        notABoolean: notABoolean.verdict,
    }, {
        added: [OK, tallWorkAreaSpacerPx, tallWorkAreaSpacerPx], addedAgain: [OK, 1, true, true], removed: [OK, 0, 0],
        onAShortScreen: [OK, 0], notABoolean: COULD_NOT_JUDGE,
    });
});

test('cockpit check: captions-room narrows the open dropdown\'s captions\' line to the one row its cells take and ' +
    '2 px more (a right padding of the check\'s own, in St\'s unscaled px), a second narrowing replacing the first; ' +
    'giving the room back puts the line\'s own style back; could-not-judge closed, with no one row of cells, with ' +
    'cells that fill the line, or with an isNarrowed that is not a boolean; and an ok dropdown-tile gives the tile\'s ' +
    'height and the line\'s rows, the figures followsFrom takes', async () => {
    const shell = makeHealthyShell();
    check(shell, 'dropdown-open');
    const captionsRow = shell.stateObj._indicator._captionsRow;
    const lastCellBox = captionsRow.get_children().at(-1).get_allocation_box();
    const roomPx = lastCellBox.x2 + 2;
    const narrowed = check(shell, 'captions-room', {isNarrowed: true});
    const narrowedStyle = captionsRow.get_style();
    shell.themeContext.scale_factor = 2;
    const narrowedAgain = check(shell, 'captions-room', {isNarrowed: true});
    const narrowedAgainStyle = captionsRow.get_style();
    const givenBack = check(shell, 'captions-room', {isNarrowed: false});
    const givenBackStyle = captionsRow.get_style();
    const tileAnswer = await check(shell, 'dropdown-tile');
    const openAnd = breakOpenShell => openShell => {
        check(openShell, 'dropdown-open');
        breakOpenShell(openShell);
    };
    const narrowing = {isNarrowed: true};
    assertEqual({
        narrowed: [narrowed.verdict, narrowed.roomPx, narrowedStyle],
        narrowedAgain: [narrowedAgain.verdict, narrowedAgainStyle],
        givenBack: [givenBack.verdict, givenBack.roomPx, givenBackStyle],
        tileFigures: [tileAnswer.verdict, tileAnswer.tileHeightPx, tileAnswer.captionsRowCount],
        refused: await verdictsOfCases('captions-room', {
            closed: {options: narrowing, needle: 'the dropdown is not open'},
            'given-back-closed': {options: {isNarrowed: false}},
            'two-rows': {breakShell: openAnd(wrapLastCaptionCell), options: narrowing, needle: 'shows 2 rows, not one'},
            'no-cell': {breakShell: openAnd(openShell => {
                openShell.stateObj._indicator._captionsRow = makeCaptionsRow([]);
            }), options: narrowing, needle: 'shows 0 rows, not one'},
            'cells-fill-the-line': {breakShell: openAnd(openShell => {
                openShell.stateObj._indicator._captionsRow.rect.width = lastCellBox.x2;
            }), options: narrowing, needle: 'no room to narrow'},
            'not-a-boolean': {options: {isNarrowed: 'yes'}, needle: 'takes isNarrowed as a boolean'},
        }),
    }, {
        narrowed: [OK, roomPx, `padding-right: ${DROPDOWN_MENU_CONTENT_WIDTH_PX - roomPx}px;`],
        narrowedAgain: [OK, `padding-right: ${(DROPDOWN_MENU_CONTENT_WIDTH_PX - roomPx) / 2}px;`],
        givenBack: [OK, 0, null],
        tileFigures: [OK, DROPDOWN_SESSIONS_MOST_HEIGHT_PX, 1],
        refused: {
            closed: `${COULD_NOT_JUDGE}+needle`, 'given-back-closed': OK, 'two-rows': `${COULD_NOT_JUDGE}+needle`,
            'no-cell': `${COULD_NOT_JUDGE}+needle`, 'cells-fill-the-line': `${COULD_NOT_JUDGE}+needle`,
            'not-a-boolean': `${COULD_NOT_JUDGE}+needle`,
        },
    });
});

test('cockpit check: lock-path is ok when disable leaves nothing and enable brings new parts with the cockpit back ' +
    'at once, every tile and plate where it stood and the same count of Sessions\' columns held (none before and ' +
    'none after is the same while the sessions are not known); bad for none held before the disable with the ' +
    'sessions known, a tile elsewhere or no part placed at the activation, a count dropped, ' +
    'an actor left behind (the layer, the top bar\'s hover label, a caption plate, the desktop ' +
    'card, the dropdown\'s Sessions tile, the lengths measurer\'s hidden parent), the lengths measurer still held ' +
    'or let go without being destroyed (still listening; one destroyed is ok), the lengths anchor still held or ' +
    'left in the uiGroup, no layer at ' +
    'the activation, an old part kept (the lengths measurer among them, unless neither enable had one), or an ' +
    'enable() that throws (the extension ERROR, its error named, at once); ' +
    'could-not-judge when the extension never becomes INACTIVE', async () => {
    const timeoutOptions = {timeoutMs: SHORT_TIMEOUT_MS};
    assertEqual(await verdictsOfCases('lock-path', {
        healthy: {options: timeoutOptions},
        'left-behind': {breakShell: shell => {
            shell.lifecycle.leaveActorBehind = true;
        }, options: timeoutOptions, needle: 'actors of the extension are left in the stage'},
        'hover-label-left': {breakShell: shell => {
            shell.lifecycle.leaveHoverLabelBehind = true;
        }, options: timeoutOptions, needle: 'after disable, 1 actors of the extension are left in the stage'},
        'plate-left': {breakShell: shell => {
            shell.lifecycle.leavePlateBehind = true;
        }, options: timeoutOptions, needle: 'after disable, 1 actors of the extension are left in the stage'},
        'anchor-left': {breakShell: shell => {
            shell.lifecycle.leaveLengthsAnchorBehind = true;
        }, options: timeoutOptions,
        needle: "after disable, the lengths anchor it held is still in the shell's uiGroup"},
        'anchor-kept': {breakShell: shell => {
            shell.lifecycle.keepLengthsAnchor = true;
        }, options: timeoutOptions, needle: 'after disable, the extension still holds its lengths anchor'},
        'card-left': {breakShell: shell => {
            shell.lifecycle.leaveCardBehind = true;
        }, options: timeoutOptions, needle: 'after disable, 1 actors of the extension are left in the stage'},
        'dropdown-tile-left': {breakShell: shell => {
            shell.lifecycle.leaveDropdownTileBehind = true;
        }, options: timeoutOptions, needle: 'after disable, 1 actors of the extension are left in the stage'},
        'measurer-parent-left': {breakShell: shell => {
            shell.lifecycle.leaveMeasurerParentBehind = true;
        }, options: timeoutOptions, needle: 'after disable, 1 actors of the extension are left in the stage'},
        'measurer-kept': {breakShell: shell => {
            shell.lifecycle.keepLengthsMeasurer = true;
        }, options: timeoutOptions, needle: 'after disable, the extension still holds its lengths measurer'},
        'measurer-destroyed': {breakShell: shell => {
            shell.stateObj._lengthsMeasurer = {sessionsLengths: null, _isListening: true};
        }, options: timeoutOptions},
        'measurer-not-destroyed': {breakShell: shell => {
            shell.stateObj._lengthsMeasurer = {sessionsLengths: null, _isListening: true};
            shell.lifecycle.leaveMeasurerListening = true;
        }, options: timeoutOptions, needle: 'after disable, the lengths measurer it held still listens to the theme'},
        'layer-later': {breakShell: shell => {
            shell.lifecycle.buildLayerAfterActivation = true;
        }, options: timeoutOptions, needle: 'the cockpit is not back at once'},
        'old-card-kept': {breakShell: shell => {
            shell.lifecycle.reuseOldCard = true;
        }, options: timeoutOptions, needle: 'after enable, card are the old objects'},
        'old-measurer-kept': {breakShell: shell => {
            shell.stateObj._lengthsMeasurer = {sessionsLengths: null};
            shell.lifecycle.reuseOldLengthsMeasurer = true;
        }, options: timeoutOptions, needle: 'after enable, lengths measurer are the old objects'},
        'no-measurer-either-time': {breakShell: shell => {
            shell.lifecycle.reuseOldLengthsMeasurer = true;
        }, options: timeoutOptions},
        'old-anchor-kept': {breakShell: shell => {
            shell.lifecycle.reuseOldLengthsAnchor = true;
        }, options: timeoutOptions, needle: 'after enable, lengths anchor are the old objects'},
        'no-anchor-field': {breakShell: shell => {
            delete shell.stateObj._lengthsAnchor;
        }, options: timeoutOptions},
        'a-tile-elsewhere-after-enable': {breakShell: shell => {
            shell.lifecycle.moveATileAtEnable = true;
        }, options: timeoutOptions,
        needle: 'back at once with its tiles and plates at [[{"cardId":"system","rect":{"x":484,'},
        'no-part-placed-at-the-activation': {breakShell: shell => {
            shell.lifecycle.leavePartsUnplacedAtEnable = true;
        }, options: timeoutOptions,
        needle: 'back at once with its tiles and plates at [[],[]], not [[{"cardId":"system"'},
        'held-count-dropped': {breakShell: shell => {
            shell.lifecycle.dropHeldColumnCount = true;
        }, options: timeoutOptions,
        needle: 'after enable null columns of Sessions are held, not the 2 held before the disable'},
        'no-count-held-before-or-after': {breakShell: shell => {
            shell.stateObj._heldSessionsColumnCount = null;
            shell.stateObj._cockpitClient.isSessionsSourceStale = true;
        }, options: timeoutOptions},
        'no-count-held-with-the-sessions-known': {breakShell: shell => {
            shell.stateObj._heldSessionsColumnCount = null;
        }, options: timeoutOptions,
        needle: "before the disable no count of Sessions' columns is held, with the sessions known"},
        'no-held-count-field': {breakShell: shell => {
            delete shell.stateObj._heldSessionsColumnCount;
        }, options: timeoutOptions},
        'never-inactive': {breakShell: shell => {
            shell.lifecycle.neverDeactivates = true;
        }, options: timeoutOptions},
        'enable-throws': {breakShell: shell => {
            shell.lifecycle.enableThrows = true;
        }, options: timeoutOptions, needle: `enable() failed: the extension is ERROR: ${ENABLE_THROWS_ERROR_TEXT}`},
    }), {
        healthy: OK, 'left-behind': `${BAD}+needle`, 'hover-label-left': `${BAD}+needle`,
        'plate-left': `${BAD}+needle`, 'anchor-left': `${BAD}+needle`, 'anchor-kept': `${BAD}+needle`,
        'card-left': `${BAD}+needle`, 'dropdown-tile-left': `${BAD}+needle`,
        'measurer-parent-left': `${BAD}+needle`, 'measurer-kept': `${BAD}+needle`, 'measurer-destroyed': OK,
        'measurer-not-destroyed': `${BAD}+needle`, 'layer-later': `${BAD}+needle`,
        'old-card-kept': `${BAD}+needle`, 'old-measurer-kept': `${BAD}+needle`, 'no-measurer-either-time': OK,
        'old-anchor-kept': `${BAD}+needle`, 'no-anchor-field': COULD_NOT_JUDGE,
        'a-tile-elsewhere-after-enable': `${BAD}+needle`, 'no-part-placed-at-the-activation': `${BAD}+needle`,
        'held-count-dropped': `${BAD}+needle`, 'no-count-held-before-or-after': OK,
        'no-count-held-with-the-sessions-known': `${BAD}+needle`,
        'no-held-count-field': COULD_NOT_JUDGE,
        'never-inactive': COULD_NOT_JUDGE, 'enable-throws': `${BAD}+needle`,
    });
});

test('cockpit check: monotonic-time answers the shell\'s own monotonic clock, the one the extension\'s log limiter ' +
    'keeps time by', () => {
    const shell = makeHealthyShell();
    const answer = check(shell, 'monotonic-time');
    assertEqual([answer.verdict, answer.monotonicUsec], [OK, shell.scope.GLib.get_monotonic_time()]);
});

test('cockpit check: an unknown request could not be judged, and a failure that is neither a fault nor a missing ' +
    'part is thrown out to Eval', () => {
    const shell = makeHealthyShell();
    const unknown = check(shell, 'everything');
    shell.scope.Main.layoutManager.getWorkAreaForMonitor = () => {
        throw new TypeError('no work area');
    };
    let thrownMessage = null;
    try {
        check(shell, 'tile-at-card', {leftPid: DECOY_PID, rightPid: PROBE_PID, sliverPx: 0});
    } catch (error) {
        thrownMessage = error.message;
    }
    assertEqual([unknown.verdict, thrownMessage], [COULD_NOT_JUDGE, 'no work area']);
});

/**
 * @param {object} shell - From makeHealthyShell.
 * @param {string} request - A request of pointer.js.
 * @param {object} [options] - Its options.
 * @returns {object} The answer.
 */
function pointer(shell, request, options) {
    return runNestedFile('pointer.js', POINTER_FUNCTION_NAME, shell.scope, request, options);
}

test('nested pointer: one virtual pointer of the seat moves to a point, clicks once or twice there, and `at` says ' +
    'whether the pointer arrived; a point off the stage, a click count past two, or a seat with no virtual pointer ' +
    'could not be judged', () => {
    const shell = makeHealthyShell();
    const moved = pointer(shell, 'move', {x: 1480, y: 132});
    const clicked = pointer(shell, 'click', {x: 1480, y: 132});
    const doubleClicked = pointer(shell, 'click', {x: 1480, y: 132, clickCount: 2});
    const [device] = shell.devices;
    shell.pointerPosition.x = 1480.4;
    shell.pointerPosition.y = 131.8;
    const arrived = pointer(shell, 'at', {x: 1480, y: 132});
    const elsewhere = pointer(shell, 'at', {x: 1500, y: 132});
    const offStage = pointer(shell, 'move', {x: 4000, y: 10});
    const notANumber = pointer(shell, 'move', {x: 'left', y: 10});
    const threeClicks = pointer(shell, 'click', {x: 10, y: 10, clickCount: 3});
    const unknown = pointer(shell, 'drag', {x: 10, y: 10});
    const seatlessShell = makeHealthyShell();
    seatlessShell.stage.context = {get_backend: () => ({get_default_seat: () => null})};
    const seatless = pointer(seatlessShell, 'move', {x: 10, y: 10});
    assertEqual({
        verdicts: [moved.verdict, clicked.verdict, doubleClicked.verdict, arrived.verdict, elsewhere.verdict],
        devicesMade: shell.devices.length, deviceType: device.deviceType, motions: device.motions,
        buttons: device.buttons,
        couldNotJudge: [offStage.verdict, notANumber.verdict, threeClicks.verdict, unknown.verdict, seatless.verdict],
    }, {
        verdicts: [OK, OK, OK, OK, BAD], devicesMade: 1, deviceType: 1,
        motions: [[1480, 132], [1480, 132], [1480, 132]],
        buttons: [[1, 1], [1, 0], [1, 1], [1, 0], [1, 1], [1, 0]],
        couldNotJudge: [COULD_NOT_JUDGE, COULD_NOT_JUDGE, COULD_NOT_JUDGE, COULD_NOT_JUDGE, COULD_NOT_JUDGE],
    });
});

/**
 * Holds the shell's timers in place of running them, so a row fires each one itself: GLib.timeout_add keeps its
 * interval and callback under a new id, and GLib.source_remove forgets one and records its id.
 *
 * @param {object} shell - From makeHealthyShell.
 * @returns {{timers: Map<number, {intervalMs: number, callback: function(): boolean}>, removedIds: number[],
 *     addedCount: number}} The timers held, by id; the ids removed; how many were ever added.
 */
function holdShellTimers(shell) {
    const heldTimers = {timers: new Map(), removedIds: [], addedCount: 0};
    shell.scope.GLib.timeout_add = (_priority, intervalMs, callback) => {
        heldTimers.addedCount += 1;
        heldTimers.timers.set(heldTimers.addedCount, {intervalMs, callback});
        return heldTimers.addedCount;
    };
    shell.scope.GLib.source_remove = sourceId => {
        heldTimers.removedIds.push(sourceId);
        return heldTimers.timers.delete(sourceId);
    };
    return heldTimers;
}

/**
 * Fires a held timer once, as the main loop would, and forgets it when its callback says it is done.
 *
 * @param {ReturnType<typeof holdShellTimers>} heldTimers - The held timers.
 * @param {number} sourceId - The timer's id.
 * @returns {void}
 */
function fireHeldTimer(heldTimers, sourceId) {
    const {callback} = heldTimers.timers.get(sourceId);
    if (callback() !== SOURCE_CONTINUE)
        heldTimers.timers.delete(sourceId);
}

/**
 * @param {ReturnType<typeof holdShellTimers>} heldTimers - The held timers.
 * @returns {number[]} The ids of the timers still held, oldest first.
 */
function heldTimerIds(heldTimers) {
    return [...heldTimers.timers.keys()];
}

/** How far apart a row's sweep steps fire, by the fake shell's clock, in ms. */
const SWEEP_TEST_STEP_INTERVAL_MS = 300;

/**
 * Moves the fake shell's clock on by a sweep step's interval, then fires the sweep's timer once.
 *
 * @param {object} shell - From makeHealthyShell.
 * @param {ReturnType<typeof holdShellTimers>} heldTimers - The held timers.
 * @param {number} sourceId - The sweep's timer.
 * @returns {void}
 */
function fireSweepStepLater(shell, heldTimers, sourceId) {
    shell.clock.usec += SWEEP_TEST_STEP_INTERVAL_MS * USEC_PER_MS;
    fireHeldTimer(heldTimers, sourceId);
}

test('nested pointer: sweep moves the virtual pointer from its start, stepPx right at each step, on one timer of ' +
    'the shell (stepIntervalMs) that ends itself after stepCount steps; sweep-read says how many steps it made, ' +
    'whether it made them all, and how long after the sweep began its last step came, by the shell\'s monotonic ' +
    'clock; a move, or a new sweep, ends a sweep still running', () => {
    const shell = makeHealthyShell();
    const heldTimers = holdShellTimers(shell);
    const sweepOptions = {
        x: 1202.5, y: 440, stepPx: 5, stepCount: 3, stepIntervalMs: SWEEP_TEST_STEP_INTERVAL_MS, direction: 'right',
    };
    pointer(shell, 'move', {x: 1202.5, y: 440});
    const started = pointer(shell, 'sweep', sweepOptions);
    const [sweepId] = heldTimerIds(heldTimers);
    const sweepIntervalMs = heldTimers.timers.get(sweepId).intervalMs;
    const readOf = () => {
        const {verdict, stepsMade, stepCount, isDone, lastStepAfterStartMs} = pointer(shell, 'sweep-read');
        return {verdict, stepsMade, stepCount, isDone, lastStepAfterStartMs};
    };
    const beforeAnyStep = readOf();
    fireSweepStepLater(shell, heldTimers, sweepId);
    fireSweepStepLater(shell, heldTimers, sweepId);
    const midway = readOf();
    fireSweepStepLater(shell, heldTimers, sweepId);
    const done = readOf();
    const timersAfterTheLastStep = heldTimerIds(heldTimers);
    const [device] = shell.devices;
    const sweptMotions = device.motions.slice(1);
    // A sweep ended by a move after one step, then one replaced by a new sweep before any.
    pointer(shell, 'sweep', sweepOptions);
    const [movedOffId] = heldTimerIds(heldTimers);
    fireSweepStepLater(shell, heldTimers, movedOffId);
    pointer(shell, 'move', {x: 4, y: 960});
    const endedByMove = readOf();
    pointer(shell, 'sweep', sweepOptions);
    const [replacedId] = heldTimerIds(heldTimers);
    pointer(shell, 'sweep', sweepOptions);
    const [replacingId] = heldTimerIds(heldTimers);
    assertEqual({
        started: [started.verdict, started.stepCount, started.endX, started.endY], sweepIntervalMs, beforeAnyStep,
        midway, done, timersAfterTheLastStep, sweptMotions, endedByMove, removedIds: heldTimers.removedIds,
        heldAtTheEnd: heldTimerIds(heldTimers),
    }, {
        started: [OK, 3, 1217.5, 440], sweepIntervalMs: SWEEP_TEST_STEP_INTERVAL_MS,
        beforeAnyStep: {verdict: OK, stepsMade: 0, stepCount: 3, isDone: false, lastStepAfterStartMs: null},
        midway: {verdict: OK, stepsMade: 2, stepCount: 3, isDone: false, lastStepAfterStartMs: 600},
        done: {verdict: OK, stepsMade: 3, stepCount: 3, isDone: true, lastStepAfterStartMs: 900},
        timersAfterTheLastStep: [], sweptMotions: [[1207.5, 440], [1212.5, 440], [1217.5, 440]],
        endedByMove: {verdict: OK, stepsMade: 1, stepCount: 3, isDone: false, lastStepAfterStartMs: 300},
        removedIds: [movedOffId, replacedId], heldAtTheEnd: [replacingId],
    });
});

test('nested pointer: a sweep down moves the virtual pointer stepPx down at each step, its x kept, and ends at its ' +
    'last point below the start, as perf --pointer\'s control sweeps a column off the cockpit', () => {
    const shell = makeHealthyShell();
    const heldTimers = holdShellTimers(shell);
    pointer(shell, 'move', {x: 4, y: 586.5});
    const started = pointer(shell, 'sweep', {
        x: 4, y: 586.5, stepPx: 1.5, stepCount: 2, stepIntervalMs: SWEEP_TEST_STEP_INTERVAL_MS, direction: 'down',
    });
    const [sweepId] = heldTimerIds(heldTimers);
    fireSweepStepLater(shell, heldTimers, sweepId);
    fireSweepStepLater(shell, heldTimers, sweepId);
    const {verdict, stepsMade, isDone} = pointer(shell, 'sweep-read');
    const [device] = shell.devices;
    assertEqual({
        started: [started.verdict, started.endX, started.endY], read: [verdict, stepsMade, isDone],
        sweptMotions: device.motions.slice(1),
    }, {started: [OK, 4, 589.5], read: [OK, 2, true], sweptMotions: [[4, 588], [4, 589.5]]});
});

test('nested pointer: a sweep whose last point is off the stage (to the right or below), a direction other than ' +
    'right or down, a step count or interval that is not a positive whole number, a step that is not a positive ' +
    'number, or a seat with no virtual pointer could not be judged and starts no timer, where the same sweep within ' +
    'its bounds starts one; sweep-read before any sweep could not be judged', () => {
    const shell = makeHealthyShell();
    const heldTimers = holdShellTimers(shell);
    const sweepVerdictWith = changedOptions => pointer(shell, 'sweep', {
        x: 1202.5, y: 440, stepPx: 5, stepCount: 149, stepIntervalMs: 300, direction: 'right', ...changedOptions,
    }).verdict;
    const noSweepYet = pointer(shell, 'sweep-read').verdict;
    const verdicts = {
        noSweepYet,
        pastTheStage: sweepVerdictWith({x: MONITOR.width - 10}),
        pastTheStageBottom: sweepVerdictWith({direction: 'down', y: MONITOR.height - 10}),
        leftward: sweepVerdictWith({direction: 'left'}),
        zeroSteps: sweepVerdictWith({stepCount: 0}),
        fractionOfSteps: sweepVerdictWith({stepCount: 1.5}),
        zeroInterval: sweepVerdictWith({stepIntervalMs: 0}),
        backwardStep: sweepVerdictWith({stepPx: -5}),
        stepNotANumber: sweepVerdictWith({stepPx: 'five'}),
    };
    const timersAddedByRefusals = heldTimers.addedCount;
    // The controls: the same sweeps within their bounds, so that a request nobody answers cannot pass this row.
    verdicts.withinBounds = sweepVerdictWith({});
    verdicts.downWithinBounds = sweepVerdictWith({direction: 'down'});
    const seatlessShell = makeHealthyShell();
    const seatlessTimers = holdShellTimers(seatlessShell);
    seatlessShell.stage.context = {get_backend: () => ({get_default_seat: () => null})};
    verdicts.seatless = pointer(seatlessShell, 'sweep',
        {x: 1202.5, y: 440, stepPx: 5, stepCount: 149, stepIntervalMs: 300, direction: 'right'}).verdict;
    assertEqual({
        verdicts, timersAddedByRefusals, timersAddedWithinBounds: heldTimers.addedCount - timersAddedByRefusals,
        timersAddedSeatless: seatlessTimers.addedCount,
    }, {
        verdicts: {
            noSweepYet: COULD_NOT_JUDGE, pastTheStage: COULD_NOT_JUDGE, pastTheStageBottom: COULD_NOT_JUDGE,
            leftward: COULD_NOT_JUDGE, zeroSteps: COULD_NOT_JUDGE, fractionOfSteps: COULD_NOT_JUDGE,
            zeroInterval: COULD_NOT_JUDGE, backwardStep: COULD_NOT_JUDGE, stepNotANumber: COULD_NOT_JUDGE,
            withinBounds: OK, downWithinBounds: OK, seatless: COULD_NOT_JUDGE,
        },
        timersAddedByRefusals: 0, timersAddedWithinBounds: 2, timersAddedSeatless: 0,
    });
});
