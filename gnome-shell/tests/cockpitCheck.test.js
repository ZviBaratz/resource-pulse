// Rows for the in-shell halves of the nested harness's `check cockpit`, `window` and `pointer`
// (nested/cockpit-check.js and nested/pointer.js). The harness sends each file's text through the nested shell's Eval;
// here the same text is evaluated under plain gjs, in strict mode, with the shell's free names (Main, global, imports,
// globalThis, Meta, GLib, ExtensionUtils) bound to a fake shell that draws the cockpit as the nested fixture lays it
// out. For each request: the healthy shell answers ok; each fault the step exists to catch answers bad, naming it; and
// a part the request cannot read, or a precondition that does not hold, answers could-not-judge, never ok or bad.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {
    APPS_CARD_ROW_LIMIT, COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import {
    DROPDOWN_SESSIONS_MOST_HEIGHT_PX, dropdownSessionsLeastHeightPx,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/dropdownSessionsLayout.js';
import {DEFAULT_SESSIONS_TILE_LENGTHS} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsFlow.js';
import {replayApps} from './nested/replayGenerator.js';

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
 * The fixture's layout (the four cards the cockpit draws, and one id it does not, whose cell stays empty), its captions,
 * and the cells the layer placed the four known cards in.
 */
const LAYOUT = Object.freeze({groups: [
    {caption: 'MACHINE', cards: ['system', 'apps', 'connections', 'weather']},
    {caption: 'AGENTS', cards: ['sessions']},
]});
const CAPTIONS = ['MACHINE', 'AGENTS'];
const KNOWN_CARD_IDS = ['system', 'apps', 'connections', 'sessions'];
const UNKNOWN_CARD_IDS = ['weather'];
const CELLS_BY_CARD_ID = Object.freeze({
    system: {x: 40, y: 80, width: 600, height: 500},
    apps: {x: 680, y: 80, width: 600, height: 500},
    connections: {x: 40, y: 620, width: 600, height: 500},
    sessions: {x: 1320, y: 80, width: 600, height: 500},
});
const GRID_OPTIONS = Object.freeze({
    expectedCaptions: CAPTIONS, expectedCardIds: KNOWN_CARD_IDS, unknownCardIds: UNKNOWN_CARD_IDS,
});
const SESSION_NAMES = ['alpha-sync', 'beta-docs'];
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
const V2_CARD_TOP_RIGHT_RECT = Object.freeze({
    x: WORK_AREA.x + WORK_AREA.width - 456, y: WORK_AREA.y + 24, width: 416, height: 280,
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

/** A Clutter actor as the checks read it: a tree, style classes, a stage rectangle, signals, a text. */
class FakeActor {
    constructor({styleClasses = [], rect = {x: 0, y: 0, width: 0, height: 0}, text = '', reactive = false} = {}) {
        this._styleClasses = styleClasses;
        this.rect = {...rect};
        this._text = text;
        this.visible = true;
        this.mapped = true;
        this.reactive = reactive;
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
    }

    get_pid() {
        return this._pid;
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
        this._isWatchWanted = true;
        this._isSubscriptionWanted = true;
        this.listeners = new FakeListeners();
        this.focusSessionCalls = 0;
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
 * A sessions card with one row per name, each shown, reactive, with a bar, a tooltip and a session id.
 *
 * @param {{x: number, y: number}} origin - Where its rows start, in stage pixels.
 * @returns {FakeActor} The card.
 */
function makeSessionsCard(origin) {
    const card = new FakeActor({rect: {...origin, width: DROPDOWN_CARD_WIDTH_PX, height: 300}});
    card.redirect = OFFSCREEN_REDIRECT.ALWAYS;
    card._sessionRows = SESSION_NAMES.map((name, rowIndex) => {
        const rowRect = {x: origin.x + 10, y: origin.y + 40 + rowIndex * 30, width: 300, height: 24};
        const row = {
            actor: new FakeActor({rect: rowRect, reactive: true}),
            nameLabel: new FakeActor({text: name}),
            bar: new FakeActor({rect: {x: 0, y: 0, width: 30, height: 4}}),
            barTrack: new FakeActor({rect: {x: 0, y: 0, width: 60, height: 4}}),
            tooltipLines: [name, `pane p${rowIndex + 1}`],
            sessionId: `w1:p${rowIndex + 1}`,
        };
        card.add_child(row.actor);
        return row;
    });
    return card;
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
 * @param {{name: string, paneId: string, topPx: number, isShown?: boolean}} session - What it shows (its session id
 *     is the pane's in window w1), and where.
 * @returns {object} The row.
 */
function makeTileRow(columns, origin, {name, paneId, topPx, isShown = true}) {
    const rowRect = {x: origin.x + 10, y: origin.y + topPx, width: 300, height: 24};
    const row = {
        sessionId: `w1:${paneId}`, actor: columns.add_child(new FakeActor({rect: rowRect, reactive: true})),
        _name: setLabelCut(new FakeActor({text: name}), false), hoverRow: {tooltipLines: [name, `pane ${paneId}`]},
        _place: {xPx: 0, yPx: topPx}, _strip: new FakeActor(),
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
 * One ranking's rows of the apps card, as cockpitCards.js builds them (APPS_CARD_ROW_LIMIT, each an actor and a name
 * label in the card's content box): one shown per name, the rest hidden.
 *
 * @param {FakeActor} contentBox - The card's content box.
 * @param {string[]} names - The names the ranking shows, in order.
 * @returns {Array<{actor: FakeActor, nameLabel: FakeActor}>} The rows.
 */
function makeAppRows(contentBox, names) {
    return Array.from({length: APPS_CARD_ROW_LIMIT}, (_, rowIndex) => {
        const row = {actor: new FakeActor(), nameLabel: new FakeActor({text: names[rowIndex] ?? ''})};
        row.actor.visible = rowIndex < names.length;
        row.actor.add_child(row.nameLabel);
        contentBox.add_child(row.actor);
        return row;
    });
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
 * Builds one enable's worth of the extension's parts into the shell's actor tree: the layer with its four cards and
 * three captions, the v2 card in the system cell, the indicator with its dropdown, and both clients.
 *
 * @param {object} shell - The shell being built (its groups exist already).
 * @returns {object} The parts, as the extension's fields hold them.
 */
function buildExtensionParts(shell) {
    const layer = shell.backgroundGroup.add_child(new FakeActor({styleClasses: ['rp-cockpit-layer']}));
    const cardsById = new Map();
    for (const cardId of KNOWN_CARD_IDS) {
        const cell = CELLS_BY_CARD_ID[cardId];
        const card = cardId === 'sessions' ? makeSessionsCard(cell)
            : new FakeActor({styleClasses: ['rp-cockpit-cell'], rect: cell});
        card.rect = {...cell};
        card.redirect = cardId === 'system' ? 0 : OFFSCREEN_REDIRECT.ALWAYS;
        card._noDataLabel = card.add_child(new FakeActor({text: ''}));
        card._noDataLabel.visible = false;
        card._contentBox = card.add_child(new FakeActor());
        if (cardId === 'apps') {
            card._cpuRows = makeAppRows(card._contentBox, REPLAY_APPS_OPTIONS.cpuNames);
            card._memoryRows = makeAppRows(card._contentBox, REPLAY_APPS_OPTIONS.memoryNames);
        }
        cardsById.set(cardId, layer.add_child(card));
    }
    const v2Card = cardsById.get('system')
        .add_child(new FakeActor({styleClasses: ['rp-compact-card', 'rp-tile-surface']}));
    Object.assign(layer, {
        monitorIndex: 0,
        layout: LAYOUT,
        _cardsById: cardsById,
        _captionLabels: CAPTIONS.map((caption, captionIndex) => layer.add_child(new FakeActor({
            styleClasses: ['rp-cockpit-caption'], text: caption,
            rect: {x: 40 + captionIndex * 1280, y: 40, width: 120, height: 30},
        }))),
        _isInteractive: true,
        // The layer's pacing: its one-shot fallback's id, null while none is armed (cockpitSourceDrawing.js).
        _pacing: {_fallbackSourceId: null},
        _frozenCardIds: new Set(),
        _tooltip: makeTooltip(shell.uiGroup),
        cardRects: () => KNOWN_CARD_IDS.map(cardId => ({cardId, rect: {...CELLS_BY_CARD_ID[cardId]}})),
    });
    Object.defineProperty(layer, 'drawnCardIds', {get: () => [...cardsById.keys()]});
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
        // The top bar's own hover label, in the top chrome as indicator.js adds it.
        _hoverLabel: shell.uiGroup.add_child(new FakeActor({styleClasses: ['resource-pulse-hover-label']})),
        // The mark with the fixture's waiting count on its disc, and the dropdown's line led by its cell.
        _machineMark: makeMachineMark(FIXTURE_WAITING_COUNT_TEXT),
        _captionsRow: makeCaptionsRow([`${FIXTURE_WAITING_COUNT_TEXT} WAITING ON YOU`, 'OFFLINE']),
    };
    return {
        _layer: layer, _card: v2Card, _client: pulseClient, _cockpitClient: new FakeCockpitClient(),
        _indicator: indicator, _isCardVisible: true, _visibleCardIds: [...KNOWN_CARD_IDS], _lengthsMeasurer: null,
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
 * @param {{leaveHoverLabelBehind?: boolean}} [faults] - What this disable leaves behind.
 * @returns {void}
 */
function tearDownExtensionParts(stateObj, {leaveHoverLabelBehind = false, leaveMeasurerListening = false} = {}) {
    // disable() destroys the measurer it holds (cockpitLengthsMeasurer.js destroy), which stops it listening.
    if (stateObj._lengthsMeasurer && !leaveMeasurerListening)
        stateObj._lengthsMeasurer._isListening = false;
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
        _lengthsMeasurer: null});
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
 * A fake nested shell drawing the cockpit healthily: the extension ACTIVE, the grid on the only monitor, two windows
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
    const lifecycle = {leaveActorBehind: false, leaveHoverLabelBehind: false, leaveCaptionBehind: false,
        leaveCardBehind: false, leaveDropdownTileBehind: false, leaveMeasurerParentBehind: false,
        keepLengthsMeasurer: false, leaveMeasurerListening: false, buildLayerAfterActivation: false,
        reuseOldCard: false, reuseOldLengthsMeasurer: false, neverDeactivates: false,
        enableThrows: false};
    const extensionManager = {
        lookup: uuid => (uuid === EXTENSION_UUID ? extension : undefined),
        connect: (_signalName, handler) => managerListeners.add(changed => handler(extensionManager, changed)),
        disconnect: listenerId => managerListeners.remove(listenerId),
        disableExtension() {
            if (lifecycle.neverDeactivates)
                return true;
            shell.oldLengthsMeasurer = stateObj._lengthsMeasurer;
            const keptLayer = stateObj._layer;
            const keptCard = stateObj._card;
            const keptDropdownTile = stateObj._indicator._dropdownSessions._sessionsTile;
            if (lifecycle.leaveCaptionBehind)
                backgroundGroup.add_child(keptLayer._captionLabels[0]);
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
 * Runs one of nested/'s files with one request, as the harness sends it: the text, then a call of its function,
 * evaluated in strict mode with the shell's free names bound to the fake's.
 *
 * @param {string} fileName - 'cockpit-check.js' or 'pointer.js'.
 * @param {string} functionName - The function the file declares.
 * @param {object} scope - The fake shell's names.
 * @param {string} request - The request.
 * @param {object} [options] - Its options.
 * @returns {object|Promise<object>} The answer.
 */
function runNestedFile(fileName, functionName, scope, request, options = {}) {
    const code = `${readNestedFile(fileName)}\n${functionName}(${JSON.stringify(request)}, ${JSON.stringify(options)});`;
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
    return runNestedFile('cockpit-check.js', CHECK_FUNCTION_NAME, shell.scope, request, options);
}

/**
 * Runs a request once per case, each on a fresh healthy shell the case may break first, and gives each case's verdict
 * and whether the answer's detail holds the case's needle.
 *
 * @param {string} request - The request.
 * @param {Object<string, {breakShell?: function(object): void, options?: object, needle?: string}>} cases - By name.
 * @returns {Promise<Object<string, string>>} "<verdict>" per case, plus "+needle" when its needle is in the detail.
 */
async function verdictsOfCases(request, cases) {
    const verdicts = {};
    for (const [caseName, {breakShell = () => {}, options, needle}] of Object.entries(cases)) {
        const shell = makeHealthyShell();
        breakShell(shell);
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

test('cockpit check: layer-placement is ok for one layer on the only monitor, named by DisplayConfig, the v2 card in ' +
    'the system cell; bad for each fault; could-not-judge without the layer field or with two monitors', async () => {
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
        'no-layer-field': COULD_NOT_JUDGE, 'two-monitors': COULD_NOT_JUDGE,
    });
});

test('cockpit check: grid-geometry is ok for the known cards at their cells and the three captions; bad for a card ' +
    'off its cell or not shown, an unknown card drawn, a known one missing, a known card with no cell (none at all ' +
    'included), a cell off the work area, a caption wrong or hidden; could-not-judge without its options', async () => {
    assertEqual(await verdictsOfCases('grid-geometry', {
        healthy: {options: GRID_OPTIONS},
        'card-off-cell': {breakShell: shell => {
            shell.stateObj._layer._cardsById.get('apps').rect.x += 5;
        }, options: GRID_OPTIONS, needle: 'the apps card is at 600x500+685+80, not its cell 600x500+680+80'},
        'card-not-shown': {breakShell: shell => {
            shell.stateObj._layer._cardsById.get('connections').mapped = false;
        }, options: GRID_OPTIONS, needle: 'the connections card is not on screen'},
        'unknown-drawn': {breakShell: shell => {
            shell.stateObj._layer._cardsById.set('weather', new FakeActor());
        }, options: GRID_OPTIONS, needle: 'a card for the unknown weather'},
        'known-missing': {breakShell: shell => {
            shell.stateObj._layer._cardsById.delete('apps');
        }, options: GRID_OPTIONS, needle: 'the layer draws connections, sessions, system, not apps,'},
        'no-cells': {breakShell: shell => {
            shell.stateObj._layer.cardRects = () => [];
        }, options: GRID_OPTIONS, needle: 'the layer lays out cells for no card, not apps, connections, sessions, system'},
        'cell-missing': {breakShell: shell => {
            shell.stateObj._layer.cardRects = () => KNOWN_CARD_IDS.filter(cardId => cardId !== 'apps')
                .map(cardId => ({cardId, rect: {...CELLS_BY_CARD_ID[cardId]}}));
        }, options: GRID_OPTIONS,
        needle: 'the layer lays out cells for connections, sessions, system, not apps, connections, sessions, system'},
        'cell-off-work-area': {breakShell: shell => {
            const sessionsCell = {x: 1320, y: 10, width: 600, height: 500};
            shell.stateObj._layer.cardRects = () => [{cardId: 'sessions', rect: sessionsCell}];
            shell.stateObj._layer._cardsById.get('sessions').rect = {...sessionsCell};
        }, options: GRID_OPTIONS, needle: 'the sessions cell 600x500+1320+10 is outside the work area'},
        'caption-wrong': {breakShell: shell => {
            shell.stateObj._layer._captionLabels[1].text = 'LATER';
        }, options: GRID_OPTIONS, needle: "caption 1 reads 'LATER', not 'AGENTS'"},
        'caption-hidden': {breakShell: shell => {
            shell.stateObj._layer._captionLabels[1].mapped = false;
        }, options: GRID_OPTIONS, needle: 'the caption AGENTS is not drawn'},
        'no-options': {options: {}},
    }), {
        healthy: OK, 'card-off-cell': `${BAD}+needle`, 'card-not-shown': `${BAD}+needle`,
        'unknown-drawn': `${BAD}+needle`, 'known-missing': `${BAD}+needle`, 'no-cells': `${BAD}+needle`,
        'cell-missing': `${BAD}+needle`, 'cell-off-work-area': `${BAD}+needle`,
        'caption-wrong': `${BAD}+needle`, 'caption-hidden': `${BAD}+needle`, 'no-options': COULD_NOT_JUDGE,
    });
});

test('cockpit check: layer-interactive is ok while the layer takes the pointer with no DESKTOP window and reactive ' +
    'rows; bad for each of those; could-not-judge without the interactive mark', async () => {
    assertEqual(await verdictsOfCases('layer-interactive', {
        healthy: {},
        'not-interactive': {breakShell: shell => {
            shell.stateObj._layer._isInteractive = false;
        }, needle: 'does not take the pointer'},
        'desktop-window': {breakShell: shell => {
            const desktopWindow = new FakeWindow(shell.display, 99, 'ding');
            desktopWindow.windowType = WINDOW_TYPE.DESKTOP;
            shell.display.windows.push(desktopWindow);
        }, needle: 'a DESKTOP window shows'},
        'row-not-reactive': {breakShell: shell => {
            shell.stateObj._layer._cardsById.get('sessions')._sessionRows[1].actor.reactive = false;
        }, needle: 'a shown session row does not take the pointer'},
        'no-row': {breakShell: shell => {
            shell.stateObj._layer._cardsById.get('sessions')._sessionRows.forEach(row => {
                row.actor.visible = false;
            });
        }, needle: 'the sessions card shows no row'},
        'no-mark': {breakShell: shell => {
            delete shell.stateObj._layer._isInteractive;
        }},
    }), {
        healthy: OK, 'not-interactive': `${BAD}+needle`, 'desktop-window': `${BAD}+needle`,
        'row-not-reactive': `${BAD}+needle`, 'no-row': `${BAD}+needle`, 'no-mark': COULD_NOT_JUDGE,
    });
});

test('cockpit check: session-row-point gives the middle of the first session row of the layer\'s card or the ' +
    'dropdown\'s tile (the first shown by its place, whatever its index) with its id, name and tooltip; bad with no ' +
    'row shown or off screen, or no tile; could-not-judge for an unknown surface or rows it cannot read', async () => {
    const shell = makeHealthyShell();
    const layerPoint = check(shell, 'session-row-point', {surface: 'layer'});
    const dropdownPoint = check(shell, 'session-row-point', {surface: 'dropdown'});
    const pick = ({verdict, x, y, sessionId, name, tooltipText}) => ({verdict, x, y, sessionId, name, tooltipText});
    assertEqual({layer: pick(layerPoint), dropdown: pick(dropdownPoint)}, {
        layer: {verdict: OK, x: 1480, y: 132, sessionId: 'w1:p1', name: 'alpha-sync', tooltipText: 'alpha-sync\npane p1'},
        dropdown: {verdict: OK, x: 2760, y: 312, sessionId: 'w1:p1', name: 'alpha-sync',
            tooltipText: 'alpha-sync\npane p1'},
    });
    assertEqual(await verdictsOfCases('session-row-point', {
        'no-row': {breakShell: shell_ => {
            shell_.stateObj._layer._cardsById.get('sessions')._sessionRows.forEach(row => {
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
            delete shell_.stateObj._layer._cardsById.get('sessions')._sessionRows;
        }, options: {surface: 'layer'}},
    }), {
        'no-row': `${BAD}+needle`, 'off-screen': `${BAD}+needle`, 'no-dropdown-tile': `${BAD}+needle`,
        'tile-rows-unreadable': COULD_NOT_JUDGE, 'unknown-surface': COULD_NOT_JUDGE, 'rows-unreadable': COULD_NOT_JUDGE,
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

test('cockpit check: tooltip-shown is ok for the row\'s text drawn above the card or the open menu; bad when not ' +
    'shown, off screen, with another text, or under the card or the menu (a label not raised since the menu opened ' +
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
        'under-the-card': {breakShell: shell => {
            const label = showTooltip(shell, 'layer', shownText)._label;
            shell.windowGroup.add_child(label);
            shell.windowGroup.remove_child(shell.backgroundGroup);
            shell.windowGroup.add_child(shell.backgroundGroup);
        }, options: shownOptions('layer'), needle: 'drawn under the card'},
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
        'other-text': `${BAD}+needle`, 'under-the-card': `${BAD}+needle`, 'under-the-menu': `${BAD}+needle`,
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

test('cockpit check: window-count counts normal windows; window-shown is ok for a window of the pid and bad until ' +
    'there is one; place-window-clear moves it to the first corner clear of the card, and window-clear is pending ' +
    'while it overlaps (the move may not have landed); no clear corner could not be judged: the harness\'s own setup',
    async () => {
    const shell = makeHealthyShell();
    const count = check(shell, 'window-count');
    const shown = check(shell, 'window-shown', PROBE_OPTIONS);
    const notYet = check(shell, 'window-shown', {pid: 77});
    // The sessions cell starts at the work area's top-left corner here, so the first corner does not do.
    shell.stateObj._layer.cardRects = () => [{cardId: 'sessions', rect: {x: 0, y: 32, width: 600, height: 500}}];
    const placed = check(shell, 'place-window-clear', {pid: PROBE_PID, cardId: 'sessions'});
    const clear = check(shell, 'window-clear', {pid: PROBE_PID, cardId: 'sessions'});
    shell.probeWindow.frame = {x: 10, y: 40, ...WINDOW_SIZE};
    const overlapping = check(shell, 'window-clear', {pid: PROBE_PID, cardId: 'sessions'});
    shell.stateObj._layer.cardRects = () => [{cardId: 'sessions', rect: {...WORK_AREA}}];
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

test('cockpit check: focus-calls counts the extension\'s FocusSession calls between arm and read, ok at the count ' +
    'expected and bad at another, then gives the client its own method back; could-not-judge unarmed or after the ' +
    'client changed', () => {
    const shell = makeHealthyShell();
    const client = shell.stateObj._cockpitClient;
    check(shell, 'focus-calls-arm');
    client.focusSession('w1:p1');
    const once = check(shell, 'focus-calls-read', {expectedCount: 1});
    const restored = Object.hasOwn(client, 'focusSession');
    check(shell, 'focus-calls-arm');
    client.focusSession('w1:p1');
    client.focusSession('w1:p1');
    const twice = check(shell, 'focus-calls-read', {expectedCount: 1});
    const unarmed = check(shell, 'focus-calls-read', {expectedCount: 1});
    check(shell, 'focus-calls-arm');
    shell.stateObj._cockpitClient = new FakeCockpitClient();
    const clientChanged = check(shell, 'focus-calls-read', {expectedCount: 0});
    assertEqual({
        once: once.verdict, restored, reachedTheClient: client.focusSessionCalls,
        twice: [twice.verdict, twice.detail], unarmed: unarmed.verdict, clientChanged: clientChanged.verdict,
        restoredAfterChange: Object.hasOwn(client, 'focusSession'),
    }, {
        once: OK, restored: false, reachedTheClient: 3, twice: [BAD, '2 FocusSession calls, not 1'],
        unarmed: COULD_NOT_JUDGE, clientChanged: COULD_NOT_JUDGE, restoredAfterChange: false,
    });
});

/**
 * Covers every card, as a maximized window does: none visible, each frozen, the cockpit unseen and its watch dropped,
 * the subscription held.
 *
 * @param {object} shell - From makeHealthyShell.
 * @returns {void}
 */
function coverEveryCard(shell) {
    Object.assign(shell.stateObj, {_isCardVisible: false, _visibleCardIds: [], _isCockpitSeen: false});
    shell.stateObj._cockpitClient._isWatchWanted = false;
    KNOWN_CARD_IDS.forEach(cardId => shell.stateObj._layer._frozenCardIds.add(cardId));
}

test('cockpit check: cover-state is ok covered (nothing visible, every card frozen, the cockpit unseen and its watch ' +
    'dropped, the subscription held) and visible (every card visible, none frozen, the cockpit seen, its watch and ' +
    'the subscription held); bad for each part that does not match', async () => {
    const covered = {expect: 'covered'};
    const visible = {expect: 'visible'};
    assertEqual(await verdictsOfCases('cover-state', {
        covered: {breakShell: coverEveryCard, options: covered},
        visible: {options: visible},
        'covered-but-marked-visible': {breakShell: shell => {
            coverEveryCard(shell);
            shell.stateObj._isCardVisible = true;
        }, options: covered, needle: '_isCardVisible is true'},
        'covered-one-not-frozen': {breakShell: shell => {
            coverEveryCard(shell);
            shell.stateObj._layer._frozenCardIds.delete('apps');
        }, options: covered, needle: 'apps not frozen'},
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
            shell.stateObj._layer._frozenCardIds.add('sessions');
        }, options: visible, needle: 'sessions still frozen'},
        'visible-one-not-seen': {breakShell: shell => {
            shell.stateObj._visibleCardIds = ['system', 'apps', 'connections'];
        }, options: visible, needle: 'the visible cards are [apps, connections, system]'},
        'unknown-expectation': {options: {expect: 'dim'}},
    }), {
        covered: OK, visible: OK, 'covered-but-marked-visible': `${BAD}+needle`,
        'covered-one-not-frozen': `${BAD}+needle`, 'covered-watch-held': `${BAD}+needle`,
        'covered-still-seen': `${BAD}+needle`, 'covered-subscription-dropped': `${BAD}+needle`,
        'visible-watch-dropped': `${BAD}+needle`,
        'visible-one-frozen': `${BAD}+needle`, 'visible-one-not-seen': `${BAD}+needle`,
        'unknown-expectation': COULD_NOT_JUDGE,
    });
});

/**
 * The cover two tiled windows leave with a one-pixel column open across the system card: the system card alone
 * visible and unfrozen, every other card frozen, the cockpit seen.
 *
 * @param {object} shell - From makeHealthyShell.
 * @returns {void}
 */
function openOnlyTheSystemCard(shell) {
    coverEveryCard(shell);
    Object.assign(shell.stateObj, {_isCardVisible: true, _visibleCardIds: ['system'], _isCockpitSeen: true});
    shell.stateObj._cockpitClient._isWatchWanted = true;
    shell.stateObj._layer._frozenCardIds.delete('system');
}

test('cockpit check: cover-state cards is ok with exactly the named cards visible and unfrozen, every other card ' +
    'frozen and the cockpit seen; bad for a card left frozen, another visible, or the watch dropped; with ' +
    'followedPids it is bad unless the windows followed are exactly those', async () => {
    const onlySystem = {expect: 'cards', visible: ['system']};
    const coveredFollowingBoth = {expect: 'covered', followedPids: [PROBE_PID, DECOY_PID]};
    const followBoth = shell => {
        coverEveryCard(shell);
        shell.stateObj._coveringWindows = new Set([shell.decoyWindow, shell.probeWindow]);
    };
    assertEqual(await verdictsOfCases('cover-state', {
        onlySystem: {breakShell: openOnlyTheSystemCard, options: onlySystem},
        'system-still-frozen': {breakShell: shell => {
            openOnlyTheSystemCard(shell);
            shell.stateObj._layer._frozenCardIds.add('system');
        }, options: onlySystem, needle: 'system still frozen'},
        'apps-visible-too': {breakShell: shell => {
            openOnlyTheSystemCard(shell);
            shell.stateObj._visibleCardIds = ['system', 'apps'];
            shell.stateObj._layer._frozenCardIds.delete('apps');
        }, options: onlySystem, needle: 'apps not frozen'},
        'watch-dropped': {breakShell: shell => {
            openOnlyTheSystemCard(shell);
            shell.stateObj._cockpitClient._isWatchWanted = false;
        }, options: onlySystem, needle: 'the cockpit is not seen, its watch dropped'},
        'every-card-covered': {breakShell: coverEveryCard, options: onlySystem, needle: '_isCardVisible is false'},
        followingBoth: {breakShell: followBoth, options: coveredFollowingBoth},
        'following-one': {breakShell: shell => {
            followBoth(shell);
            shell.stateObj._coveringWindows = new Set([shell.probeWindow]);
        }, options: coveredFollowingBoth, needle: `the windows followed are pids [${PROBE_PID}], not`},
        'no-followed-field': {breakShell: coverEveryCard, options: coveredFollowingBoth},
    }), {
        onlySystem: OK, 'system-still-frozen': `${BAD}+needle`, 'apps-visible-too': `${BAD}+needle`,
        'watch-dropped': `${BAD}+needle`, 'every-card-covered': `${BAD}+needle`, followingBoth: OK,
        'following-one': `${BAD}+needle`, 'no-followed-field': COULD_NOT_JUDGE,
    });
});

test('cockpit check: tile-at-card unminimizes and unmaximizes both windows and tiles them over the work area, the ' +
    'seam at the middle of the first card wide enough and the right window the sliver right of it, and names the ' +
    'cards the open column crosses (none while closed, not one that only touches it); with no card, or none wide ' +
    'enough, it could not judge', () => {
    const tiling = sliverPx => ({leftPid: DECOY_PID, rightPid: PROBE_PID, sliverPx});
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
    narrowShell.stateObj._layer.cardRects = () => [
        {cardId: 'apps', rect: {x: 680, y: 80, width: 7, height: 500}},
        {cardId: 'sessions', rect: {...CELLS_BY_CARD_ID.sessions}},
    ];
    // Cells either side of the open column x 340 to 341, each touching it: neither is open.
    const touchingShell = makeHealthyShell();
    touchingShell.stateObj._layer.cardRects = () => [
        {cardId: 'system', rect: {...CELLS_BY_CARD_ID.system}},
        {cardId: 'apps', rect: {x: 341, y: 620, width: 600, height: 500}},
        {cardId: 'connections', rect: {x: 300, y: 620, width: 40, height: 500}},
    ];
    const noCardShell = makeHealthyShell();
    noCardShell.stateObj._layer.cardRects = () => [];
    const tooNarrowShell = makeHealthyShell();
    tooNarrowShell.stateObj._layer.cardRects = () => [{cardId: 'apps', rect: {x: 680, y: 80, width: 7, height: 500}}];
    assertEqual({
        closed: [closedAnswer.verdict, closedAnswer.cardId, closedAnswer.seamX, closedAnswer.placements],
        closedFrames, unmaximizeArgumentLists, shownAgain, sliverFrames,
        openCardIds: [closedAnswer.openCardIds, sliverAnswer.openCardIds,
            check(touchingShell, 'tile-at-card', tiling(1)).openCardIds],
        skipsANarrowCard: check(narrowShell, 'tile-at-card', tiling(0)).cardId,
        noCard: Object.values(check(noCardShell, 'tile-at-card', tiling(0))),
        tooNarrow: check(tooNarrowShell, 'tile-at-card', tiling(0)).verdict,
    }, {
        closed: [OK, 'system', 340, [
            {pid: DECOY_PID, rect: {x: 0, y: 32, width: 340, height: 1888}},
            {pid: PROBE_PID, rect: {x: 340, y: 32, width: 2732, height: 1888}},
        ]],
        closedFrames: [{x: 0, y: 32, width: 340, height: 1888}, {x: 340, y: 32, width: 2732, height: 1888}],
        unmaximizeArgumentLists: [[]],
        shownAgain: true,
        sliverFrames: [{x: 0, y: 32, width: 340, height: 1888}, {x: 341, y: 32, width: 2731, height: 1888}],
        openCardIds: [[], ['system', 'connections'], ['system']],
        skipsANarrowCard: 'sessions',
        noCard: [COULD_NOT_JUDGE, 'the layer draws no card to tile the windows across'],
        tooNarrow: COULD_NOT_JUDGE,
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
        const nameLabel = shell.stateObj._layer._cardsById.get('sessions')._sessionRows[0].nameLabel;
        check(shell, 'draw-watch-arm', watchOptions);
        play(clientEvents(shell), nameLabel, shell);
        const answer = check(shell, 'draw-watch-read');
        const hasDetail = answer.verdict === BAD || answer.verdict === COULD_NOT_JUDGE;
        return hasDetail ? `${answer.verdict}: ${answer.detail}` : answer.verdict;
    };
    const openDropdownShell = makeHealthyShell();
    openDropdown(openDropdownShell);
    const handlerShell = makeHealthyShell();
    const handlerLabel = handlerShell.stateObj._layer._cardsById.get('sessions')._sessionRows[0].nameLabel;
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
            alreadyShell.stateObj._layer._cardsById.get('sessions')._sessionRows[0].nameLabel.text = newName;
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
            : shell.stateObj._layer._cardsById.get('sessions')._sessionRows[0].nameLabel;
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
        const nameLabel = shell.stateObj._layer._cardsById.get('sessions')._sessionRows[0].nameLabel;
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
    const nameLabel = shell.stateObj._layer._cardsById.get('sessions')._sessionRows[0].nameLabel;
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

test('cockpit check: stale-card is ok stale while the card shows "no data since", fresh while it shows its rows, bad ' +
    'otherwise, could-not-judge for an unknown expectation or a card without its no-data line', async () => {
    const showStale = shell => {
        const card = shell.stateObj._layer._cardsById.get('connections');
        card._noDataLabel.visible = true;
        card._noDataLabel.text = 'no data since 09:41';
        card._contentBox.visible = false;
    };
    assertEqual(await verdictsOfCases('stale-card', {
        stale: {breakShell: showStale, options: {cardId: 'connections', expect: 'stale'}},
        'not-stale': {options: {cardId: 'connections', expect: 'stale'}, needle: "shows no 'no data since …' line"},
        fresh: {options: {cardId: 'connections', expect: 'fresh'}},
        'not-fresh': {breakShell: showStale, options: {cardId: 'connections', expect: 'fresh'},
            needle: "does not show its rows (it reads 'no data since 09:41')"},
        'unknown-expectation': {options: {cardId: 'connections', expect: 'old'}},
        'no-line': {breakShell: shell => {
            delete shell.stateObj._layer._cardsById.get('connections')._noDataLabel;
        }, options: {cardId: 'connections', expect: 'stale'}},
    }), {
        stale: OK, 'not-stale': `${BAD}+needle`, fresh: OK, 'not-fresh': `${BAD}+needle`,
        'unknown-expectation': COULD_NOT_JUDGE, 'no-line': COULD_NOT_JUDGE,
    });
});

test('cockpit check: apps-rows is ok for the replay\'s rankings shown (as many rows of each as the card shows, each ' +
    'named, the first the replay\'s first entry), bad for a card with no rows, a wrong first row, a short ranking or a ' +
    'row with no name, could-not-judge for rankings it is not given or rows it cannot read', async () => {
    const appsCardOf = shell => shell.stateObj._layer._cardsById.get('apps');
    const longerCpuNames = [...REPLAY_APPS_OPTIONS.cpuNames, 'Extra one', 'Extra two', 'Extra three', 'Extra four'];
    const okNeedle = `${APPS_CARD_ROW_LIMIT} CPU and ${APPS_CARD_ROW_LIMIT} memory rows`;
    assertEqual(await verdictsOfCases('apps-rows', {
        shown: {options: REPLAY_APPS_OPTIONS, needle: okNeedle},
        'more-sent-than-shown': {options: {...REPLAY_APPS_OPTIONS, cpuNames: longerCpuNames}, needle: okNeedle},
        'no-rows': {breakShell: shell => {
            const card = appsCardOf(shell);
            card._contentBox.visible = false;
            card._noDataLabel.visible = true;
            card._noDataLabel.text = 'no data';
        }, options: REPLAY_APPS_OPTIONS, needle: "the apps card shows no row but 'no data'"},
        'wrong-first-cpu-row': {breakShell: shell => {
            appsCardOf(shell)._cpuRows[0].nameLabel.text = 'Firefox';
        }, options: REPLAY_APPS_OPTIONS, needle: "the CPU ranking's first row reads 'Firefox', not the replay's 'Chromium'"},
        'wrong-first-memory-row': {breakShell: shell => {
            appsCardOf(shell)._memoryRows[0].nameLabel.text = 'Chromium';
        }, options: REPLAY_APPS_OPTIONS,
        needle: "the memory ranking's first row reads 'Chromium', not the replay's 'herdr agents'"},
        'short-ranking': {breakShell: shell => {
            appsCardOf(shell)._memoryRows.slice(2).forEach(row => {
                row.actor.visible = false;
            });
        }, options: REPLAY_APPS_OPTIONS,
        needle: `the memory ranking shows 2 row(s) (herdr agents, Chromium), not ${APPS_CARD_ROW_LIMIT} of the`},
        'unnamed-row': {breakShell: shell => {
            appsCardOf(shell)._cpuRows[3].nameLabel.text = '';
        }, options: REPLAY_APPS_OPTIONS, needle: 'a row of the CPU ranking shows no name'},
        'no-rankings-given': {options: {}, needle: 'apps-rows needs cpuNames and memoryNames'},
        'empty-ranking-sent': {options: {...REPLAY_APPS_OPTIONS, cpuNames: []},
            needle: "the replay's CPU ranking is empty: nothing to judge"},
        'rows-unreadable': {breakShell: shell => {
            delete appsCardOf(shell)._memoryRows;
        }, options: REPLAY_APPS_OPTIONS, needle: '(_memoryRows)'},
        'no-apps-card': {breakShell: shell => shell.stateObj._layer._cardsById.delete('apps'),
            options: REPLAY_APPS_OPTIONS, needle: 'the layer draws no apps card'},
    }), {
        shown: `${OK}+needle`, 'more-sent-than-shown': `${OK}+needle`, 'no-rows': `${BAD}+needle`,
        'wrong-first-cpu-row': `${BAD}+needle`, 'wrong-first-memory-row': `${BAD}+needle`,
        'short-ranking': `${BAD}+needle`, 'unnamed-row': `${BAD}+needle`,
        'no-rankings-given': `${COULD_NOT_JUDGE}+needle`, 'empty-ranking-sent': `${COULD_NOT_JUDGE}+needle`,
        'rows-unreadable': `${COULD_NOT_JUDGE}+needle`, 'no-apps-card': `${BAD}+needle`,
    });
});

test('cockpit check: layer-removed is ok with no layer, the v2 card top right in the background group and the ' +
    'dropdown\'s sessions item shown while the cockpit is live; bad for each fault; could-not-judge while ' +
    'the cockpit is not live, or for a part it cannot read', async () => {
    assertEqual(await verdictsOfCases('layer-removed', {
        removed: {breakShell: takeLayerAway, needle: 'no layer; the v2 card top right in the background group'},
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
        removed: `${OK}+needle`, 'layer-still-shown': `${BAD}+needle`, 'layer-left-in-the-group': `${BAD}+needle`,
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

test('cockpit check: lock-path is ok when disable leaves nothing and enable brings new parts with the grid back at ' +
    'once; bad for an actor left behind (the layer, the top bar\'s hover label, a caption, the desktop card, the ' +
    'dropdown\'s Sessions tile, the lengths measurer\'s hidden parent), the lengths measurer still held or let go ' +
    'without being destroyed (still listening; one destroyed is ok), no layer at ' +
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
        'caption-left': {breakShell: shell => {
            shell.lifecycle.leaveCaptionBehind = true;
        }, options: timeoutOptions, needle: 'after disable, 1 actors of the extension are left in the stage'},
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
        }, options: timeoutOptions, needle: 'the grid is not back at once'},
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
        'never-inactive': {breakShell: shell => {
            shell.lifecycle.neverDeactivates = true;
        }, options: timeoutOptions},
        'enable-throws': {breakShell: shell => {
            shell.lifecycle.enableThrows = true;
        }, options: timeoutOptions, needle: `enable() failed: the extension is ERROR: ${ENABLE_THROWS_ERROR_TEXT}`},
    }), {
        healthy: OK, 'left-behind': `${BAD}+needle`, 'hover-label-left': `${BAD}+needle`,
        'caption-left': `${BAD}+needle`, 'card-left': `${BAD}+needle`, 'dropdown-tile-left': `${BAD}+needle`,
        'measurer-parent-left': `${BAD}+needle`, 'measurer-kept': `${BAD}+needle`, 'measurer-destroyed': OK,
        'measurer-not-destroyed': `${BAD}+needle`, 'layer-later': `${BAD}+needle`,
        'old-card-kept': `${BAD}+needle`, 'old-measurer-kept': `${BAD}+needle`, 'no-measurer-either-time': OK,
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
        check(shell, 'grid-geometry', GRID_OPTIONS);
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
