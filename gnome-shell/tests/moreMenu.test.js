// The "+N more" menus: what a line's menu lists (lib/moreMenuEntries.js), the menu itself (moreMenu.js) on a stand-in
// shell whose menu and manager do what GNOME Shell's popupMenu.js does for each step a row here takes (Esc and a press
// elsewhere close the open menu, a row's activation closes it after its own handlers, the manager holds the stage's
// grab while its menu is open) and whose pointer does what Clutter's does (a press under that grab goes to the menu,
// and its release goes where the press went), and the two tiles' lines that open it (sessionsTileColumns.js,
// connectionsTile.js), each compiled from its own text onto stand-ins with the pure modules it calls imported for real.
import {test, assertEqual} from './harness.js';
import {compiledMethodOf, exportedClassesOf} from './shellSourceReading.js';
import {moreLineTooltipLines} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitTooltipLines.js';
import {
    MORE_LINE_DESTINATION_LINE, hiddenItems, moreMenuMostHeightPx, mountMoreLineTooltipLines, mountMoreMenuEntries,
    sessionMoreMenuEntries,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/moreMenuEntries.js';
import {sessionRowContent} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsTileContent.js';

const MORE_MENU_SOURCE_FILE = 'moreMenu.js';
const COLUMNS_SOURCE_FILE = 'sessionsTileColumns.js';
const CONNECTIONS_TILE_SOURCE_FILE = 'connectionsTile.js';
const TILE_BASE_SOURCE_FILE = 'cockpitTileBase.js';
/** The class GNOME's PopupMenu gives its box, which the theme draws a menu's background, border and padding by. */
const MENU_BOX_STYLE_CLASS = 'popup-menu-content';
/** The stand-in shell's animations, by GNOME's BoxPointer.PopupAnimation names. */
const POPUP_ANIMATION = Object.freeze({NONE: 'none', FULL: 'full'});
/** The stand-in shell's work area and its "+N more" line, in physical pixels: more room above the line than below. */
const WORK_AREA_TOP_PX = 64;
const WORK_AREA_HEIGHT_PX = 2400;
const LINE_TOP_PX = 1500;
const LINE_BOTTOM_PX = 1534;
const SCALE_FACTOR = 2;
const MENU_MARGIN_TOP_PX = 4;
const MENU_MARGIN_BOTTOM_PX = 6;
const BOX_POINTER_GAP_PX = 8;
/** The stand-in shell's theme lengths, by name, in physical pixels. */
const THEME_LENGTHS_PX = Object.freeze({'-boxpointer-gap': BOX_POINTER_GAP_PX});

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
 * A mount's link as lib/connectionsLinks.js gives it, with what the menu reads.
 *
 * @param {string} mountPoint - Its mount point, which names it and its id.
 * @param {object|null} destination - Where a click goes; null for nowhere.
 * @returns {object} The link.
 */
function mountLink(mountPoint, destination) {
    return {
        linkId: `mount:${mountPoint}`, iconName: 'drive-harddisk-symbolic', name: mountPoint,
        listDetail: '12 GB free', destination, tooltipLines: [mountPoint],
    };
}

const FOLDER = Object.freeze({kind: 'folder'});

test('lib/moreMenuEntries.js: a line stands for exactly the items past those its tile shows, the last ones in the ' +
    'tile\'s order, whatever count it is handed', () => {
    const items = ['a', 'b', 'c', 'd', 'e'];
    assertEqual([2, 0, 5, 9, -1].map(hiddenCount => hiddenItems(items, hiddenCount)),
        [['d', 'e'], [], items, items, []]);
});

test('lib/moreMenuEntries.js: a session\'s entry is its row\'s mark, name, age and memory, and goes to it; a ' +
    'mount\'s is its icon, name and free space, and goes nowhere where its link goes nowhere; the line\'s tooltip ' +
    'names the mounts, then where a click goes', () => {
    const waiting = sessionRow('review', 'blocked');
    const idle = sessionRow('build', 'idle');
    const rowOf = sessionRowContent(idle, {hasStripColumn: false});
    const nas = mountLink('/mnt/nas', FOLDER);
    const silent = {...mountLink('/mnt/silent', null), listDetail: ''};
    assertEqual({
        sessions: sessionMoreMenuEntries([waiting, idle]).map(entry => entry.entryId),
        idleEntry: sessionMoreMenuEntries([idle])[0],
        mounts: mountMoreMenuEntries([nas, silent]),
        tooltip: mountMoreLineTooltipLines([nas, silent]), noTooltip: mountMoreLineTooltipLines([]),
    }, {
        sessions: ['review', 'build'],
        idleEntry: {
            entryId: 'build', iconName: rowOf.iconName, name: 'build', details: [rowOf.ageText, rowOf.memoryText],
            isActivatable: true,
        },
        mounts: [
            {
                entryId: 'mount:/mnt/nas', iconName: 'drive-harddisk-symbolic', name: '/mnt/nas',
                details: ['12 GB free'], isActivatable: true,
            },
            {
                entryId: 'mount:/mnt/silent', iconName: 'drive-harddisk-symbolic', name: '/mnt/silent', details: [],
                isActivatable: false,
            },
        ],
        tooltip: ['/mnt/nas', '/mnt/silent', '↗ a list of them'], noTooltip: [],
    });
});

/** A "+N more" line's height, in physical pixels, as the cockpit draws one at a scale of 1. */
const LINE_HEIGHT_PX = 17;
/** A menu's natural height far past any monitor: a list of hundreds of rows. */
const VERY_TALL_MENU_PX = 100_000;

/**
 * Where GNOME Shell's box pointer puts a menu that opens below its line (St.Side.TOP), as boxpointer.js's
 * _calculateArrowSide and _reposition do. The height it weighs is the menu's preferred size, which Clutter gives with
 * the margins; it keeps the menu below unless that does not fit below the line's bottom (the gap left out) and is
 * strictly shorter than the room above the line's top, and then puts it above; never shortened. Below, the box starts
 * the gap under the line; above, the preferred size and the gap above the line's top. The box drawn is the menu's
 * height without its margins.
 *
 * @param {object} placing - What the box pointer reads.
 * @param {object} placing.room - The room, as moreMenuMostHeightPx is handed it.
 * @param {number} placing.naturalHeightPx - The menu's height before its cap, without margins, in physical pixels.
 * @returns {{topPx: number, bottomPx: number}} The menu's box on the stage.
 */
function boxPointerPlacement({room, naturalHeightPx}) {
    const heightPx = Math.min(naturalHeightPx, moreMenuMostHeightPx(room) * room.scaleFactor);
    const preferredHeightPx = heightPx + room.verticalMarginsPx;
    const workAreaBottomPx = room.workAreaTopPx + room.workAreaHeightPx;
    const isAbove = room.lineBottomPx + preferredHeightPx > workAreaBottomPx &&
        preferredHeightPx < room.lineTopPx - room.workAreaTopPx;
    const topPx = isAbove ? room.lineTopPx - preferredHeightPx - room.gapPx : room.lineBottomPx + room.gapPx;
    return {topPx, bottomPx: topPx + heightPx};
}

/**
 * The room of a line in a work area, at a scale of 1, with no gap and no margins, as a nested shell's monitor has it.
 *
 * @param {number} lineTopPx - The line's top.
 * @param {number} workAreaTopPx - The work area's top.
 * @param {number} workAreaHeightPx - The work area's height.
 * @returns {object} The room.
 */
function roomOfLine(lineTopPx, workAreaTopPx, workAreaHeightPx) {
    return {
        lineTopPx, lineBottomPx: lineTopPx + LINE_HEIGHT_PX, workAreaTopPx, workAreaHeightPx, gapPx: 0,
        verticalMarginsPx: 0, scaleFactor: 1,
    };
}

test('lib/moreMenuEntries.js: the menu is held to the room on the larger side of its line, from the line\'s edge ' +
    'to the work area\'s, less the gap and its margins, in the stage\'s logical pixels; a pixel short of the room ' +
    'above, since only a menu shorter than that moves there', () => {
    const workArea = {workAreaTopPx: 32, workAreaHeightPx: 688};
    assertEqual({
        nearTheBottom: moreMenuMostHeightPx(roomOfLine(635, 32, 688)),
        nearTheTop: moreMenuMostHeightPx({
            ...workArea, lineTopPx: 40, lineBottomPx: 57, gapPx: 0, verticalMarginsPx: 10, scaleFactor: 1,
        }),
        inTheMiddleScaled: moreMenuMostHeightPx({
            ...workArea, lineTopPx: 300, lineBottomPx: 317, gapPx: 4, verticalMarginsPx: 10, scaleFactor: 2,
        }),
        workAreaBelowAnotherMonitor: moreMenuMostHeightPx(roomOfLine(1900, 1080, 1000)),
        noRoomEitherSide: moreMenuMostHeightPx({
            lineTopPx: 32, lineBottomPx: 720, workAreaTopPx: 32, workAreaHeightPx: 688, gapPx: 4,
            verticalMarginsPx: 10, scaleFactor: 1,
        }),
    }, {
        // Below: 720 - 652 = 68; above: 635 - 32 - 1 = 602.
        nearTheBottom: 602,
        // Below: 720 - 57 - 10 = 653; above: 40 - 32 - 1 = 7.
        nearTheTop: 653,
        // Below: 720 - 317 - 4 = 399, less 10, halved and rounded down; above: 300 - 32 - 4 - 1 = 263.
        inTheMiddleScaled: 194,
        // Below: 2080 - 1917 = 163; above: 1900 - 1080 - 1 = 819.
        workAreaBelowAnotherMonitor: 819,
        noRoomEitherSide: 0,
    });
});

test('lib/moreMenuEntries.js: a list longer than its monitor, from a line low on a 3072x1920 monitor (work area ' +
    '3072x1888+0+32, the line from y 1334 to 1351), opens above its line and stays inside the work area', () => {
    const room = {...roomOfLine(1334, 32, 1888), lineBottomPx: 1351};
    assertEqual({cap: moreMenuMostHeightPx(room), box: boxPointerPlacement({room, naturalHeightPx: VERY_TALL_MENU_PX})},
        {cap: 1301, box: {topPx: 33, bottomPx: 1334}});
});

/** Gaps and margins the sweep tries, each gap no wider than its margins: the box pointer's own rule holds no more. */
const GAPS_AND_MARGINS_PX = Object.freeze([[0, 0], [0, 10], [4, 4], [4, 10]]);
/** The step between the sweep's menu heights, in physical pixels. */
const NATURAL_HEIGHT_STEP_PX = 7;

test('lib/moreMenuEntries.js: wherever its line is, at any scale, and with a gap no wider than its margins, a menu ' +
    'of any length that the box pointer places under the cap lies inside its work area', () => {
    const outside = [];
    const workAreaTopPx = 32;
    const workAreaHeightPx = 1000;
    const workAreaBottomPx = workAreaTopPx + workAreaHeightPx;
    const naturalHeightsPx = [VERY_TALL_MENU_PX];
    for (let naturalHeightPx = 1; naturalHeightPx <= workAreaHeightPx + 100; naturalHeightPx += NATURAL_HEIGHT_STEP_PX)
        naturalHeightsPx.push(naturalHeightPx);
    for (const scaleFactor of [1, 2, 3]) {
        for (const [gapPx, verticalMarginsPx] of GAPS_AND_MARGINS_PX) {
            for (let lineTopPx = workAreaTopPx; lineTopPx + LINE_HEIGHT_PX <= workAreaBottomPx; lineTopPx++) {
                const room = {
                    ...roomOfLine(lineTopPx, workAreaTopPx, workAreaHeightPx), gapPx, verticalMarginsPx, scaleFactor,
                };
                for (const naturalHeightPx of naturalHeightsPx) {
                    const box = boxPointerPlacement({room, naturalHeightPx});
                    if (box.topPx < workAreaTopPx || box.bottomPx > workAreaBottomPx)
                        outside.push({room, naturalHeightPx, box});
                }
            }
        }
    }
    assertEqual(outside.slice(0, 3), []);
});

/**
 * A stand-in actor: its children, its style classes and its parent.
 */
class StandInActor {
    /**
     * @param {object} [properties] - Its properties.
     */
    constructor(properties = {}) {
        Object.assign(this, properties);
        this.parent = null;
        this.children = [];
        this.styleClasses = [];
        this.handlers = [];
    }

    /**
     * @param {StandInActor} child - A child to add.
     */
    add_child(child) {
        this.children.push(child);
        child.parent = this;
    }

    /**
     * @param {string} className - A class to add.
     */
    add_style_class_name(className) {
        this.styleClasses.push(className);
    }

    /**
     * @param {StandInActor} actor - An actor.
     * @returns {boolean} Whether it is this one or inside it.
     */
    contains(actor) {
        for (let ancestor = actor; ancestor; ancestor = ancestor.parent) {
            if (ancestor === this)
                return true;
        }
        return false;
    }

    /**
     * @param {string} signal - A signal.
     * @param {Function} handler - Its handler.
     */
    connect(signal, handler) {
        this.handlers.push([signal, handler]);
    }

    /**
     * @param {string} signal - A signal.
     * @param {...*} signalArguments - What it carries.
     */
    emit(signal, ...signalArguments) {
        for (const [handledSignal, handler] of [...this.handlers]) {
            if (handledSignal === signal)
                handler(this, ...signalArguments);
        }
    }
}

/**
 * A stand-in GNOME Shell for moreMenu.js: its menus, managers, grabs and where a press's release goes.
 *
 * @returns {object} The shell, with `MoreMenu` built on it.
 */
function standInShell() {
    const shell = {
        menusMade: [], grabCount: 0, grabActor: null, pressReceiver: null, uiGroup: new StandInActor({name: 'ui group'}),
    };
    /** GNOME's PopupBaseMenuItem: it takes a click only where reactive; activating it emits 'activate'. */
    class PopupBaseMenuItem extends StandInActor {
        constructor(params) {
            super({name: 'row', reactive: params.reactive, can_focus: params.can_focus});
            this.add_style_class_name(params.style_class);
        }

        activate() {
            this.emit('activate');
        }
    }
    /**
     * GNOME's PopupMenu, as far as moreMenu.js reaches: its box, which carries the class the theme draws a menu's
     * background, border and padding by, in its box pointer's bin, and its open state.
     */
    class PopupMenu extends StandInActor {
        constructor(sourceActor, arrowAlignment, arrowSide) {
            super({sourceActor, arrowAlignment, arrowSide, isOpen: false, openedWith: null, isDestroyed: false});
            this.box = new StandInActor({name: 'box', style_class: MENU_BOX_STYLE_CLASS});
            const bin = {child: this.box, set_child: child => {
                bin.child = child;
            }};
            this.actor = new StandInActor({
                name: 'menu', bin, margin_top: MENU_MARGIN_TOP_PX, margin_bottom: MENU_MARGIN_BOTTOM_PX, style: '',
                get_theme_node: () => ({get_length: property => THEME_LENGTHS_PX[property]}),
            });
            shell.menusMade.push(this);
        }

        // As GNOME's: the menu connects to a row's 'activate' as it is added, after what the row connected itself.
        addMenuItem(row) {
            this.box.add_child(row);
            row.connect('activate', () => this.close(POPUP_ANIMATION.FULL));
        }

        open(animation) {
            this.isOpen = true;
            this.openedWith = animation;
            this.emit('open-state-changed', true);
        }

        close() {
            if (!this.isOpen)
                return;
            this.isOpen = false;
            this.emit('open-state-changed', false);
        }

        // As GNOME's PopupMenuBase.destroy: it closes first.
        destroy() {
            this.close();
            this.isDestroyed = true;
            this.handlers = [];
        }
    }
    /**
     * GNOME's PopupMenuManager: the stage's grab, on the menu's actor, while its menu is open; Esc, or a press outside
     * it, closes it.
     */
    class PopupMenuManager {
        addMenu(menu) {
            menu.manager = this;
            menu.connect('open-state-changed', (_menu, isOpen) => {
                shell.grabCount += isOpen ? 1 : -1;
                shell.grabActor = isOpen ? menu.actor : null;
            });
        }
    }
    const openMenus = () => shell.menusMade.filter(menu => menu.isOpen);
    shell.pressEscape = () => {
        for (const menu of openMenus())
            menu.close(POPUP_ANIMATION.FULL);
    };
    // Clutter's implicit grab: a press outside the grab's actor goes to that actor where a grab is held, and to the
    // actor under the pointer otherwise; its release goes to the same receiver, wherever the pointer is and whatever
    // has closed since.
    shell.pressOn = actor => {
        const isOutsideGrab = shell.grabActor !== null && !shell.grabActor.contains(actor);
        shell.pressReceiver = isOutsideGrab ? shell.grabActor : actor;
        for (const menu of openMenus().filter(openMenu => !openMenu.actor.contains(actor)))
            menu.close(POPUP_ANIMATION.FULL);
    };
    shell.release = () => {
        const receiver = shell.pressReceiver;
        shell.pressReceiver = null;
        receiver.emit('button-release-event', {});
    };
    shell.clickOn = actor => {
        shell.pressOn(actor);
        shell.release();
    };
    const Clutter = {ActorAlign: {CENTER: 'centre'}};
    const St = {
        Side: {TOP: 'top'}, PolicyType: {NEVER: 'never', AUTOMATIC: 'automatic'},
        Icon: class extends StandInActor {}, Label: class extends StandInActor {},
        ScrollView: class extends StandInActor {},
        ThemeContext: {get_for_stage: () => ({scale_factor: SCALE_FACTOR})},
    };
    const {MoreMenu} = exportedClassesOf(MORE_MENU_SOURCE_FILE, {
        Clutter, St, BoxPointer: {PopupAnimation: POPUP_ANIMATION},
        Main: {
            uiGroup: shell.uiGroup,
            layoutManager: {
                findIndexForActor: () => 0,
                getWorkAreaForMonitor: () => ({y: WORK_AREA_TOP_PX, height: WORK_AREA_HEIGHT_PX}),
            },
        },
        PopupMenu: {PopupMenu, PopupMenuManager, PopupBaseMenuItem},
        moreMenuMostHeightPx,
        global: {stage: {}},
    });
    shell.MoreMenu = MoreMenu;
    return shell;
}

/**
 * Each row's words, in order: its name then its details.
 *
 * @param {object} menu - A stand-in menu.
 * @returns {string[][]} One list a row.
 */
function rowWordsOf(menu) {
    return menu.box.children.map(row => row.children.filter(child => child.text !== undefined)
        .map(label => label.text));
}

const ENTRIES = Object.freeze([
    {entryId: 'one', iconName: 'mark-one', name: 'first', details: ['3m', '1.2 GB'], isActivatable: true},
    {entryId: 'two', iconName: 'mark-two', name: 'second', details: [], isActivatable: false},
    {entryId: 'three', iconName: 'mark-three', name: 'third', details: ['40s'], isActivatable: true},
]);

/**
 * A "+N more" line as the tiles make one: a release that reaches it opens the menu of its entries.
 *
 * @param {object} moreMenu - The stand-in shell's menu.
 * @param {string} name - The line's name.
 * @param {function(string): void} onEntryActivated - Called with an entry's id when its row is clicked.
 * @returns {StandInActor} The line.
 */
function moreLine(moreMenu, name, onEntryActivated = () => {}) {
    const line = new StandInActor({
        name,
        get_transformed_extents: () => ({
            get_top_left: () => ({y: LINE_TOP_PX}), get_bottom_right: () => ({y: LINE_BOTTOM_PX}),
        }),
    });
    line.connect('button-release-event', () => moreMenu.open({sourceActor: line, entries: ENTRIES, onEntryActivated}));
    return line;
}

/**
 * Opens a stand-in shell's menu by a click on a line, the clicks it activates collected.
 *
 * @returns {{shell: object, moreMenu: object, line: StandInActor, activated: string[]}} The shell, the menu, the line
 *     clicked and each id activated.
 */
function openedMenu() {
    const shell = standInShell();
    const moreMenu = new shell.MoreMenu();
    const activated = [];
    const line = moreLine(moreMenu, '+3 more', entryId => activated.push(entryId));
    shell.clickOn(line);
    return {shell, moreMenu, line, activated};
}

test('moreMenu.js: nothing is built before a click; a click opens a menu of exactly its entries in order, each ' +
    'with its mark, under a manager of its own, on the stage above every window, pointing at the line, at once with ' +
    'no animation, its rows in a scrolled view held to the room on the larger side of its line, with the ' +
    'theme\'s menu box drawn around that view; a click with no entry opens nothing', () => {
    const idleShell = standInShell();
    const idleMenu = new idleShell.MoreMenu();
    idleMenu.open({sourceActor: new StandInActor(), entries: [], onEntryActivated: () => {}});
    const {shell, moreMenu, line} = openedMenu();
    const [menu] = shell.menusMade;
    const scrollView = menu.actor.bin.child;
    assertEqual({
        builtIdle: idleShell.menusMade.length, openIdle: idleMenu.isOpen,
        made: shell.menusMade.length, isOpen: moreMenu.isOpen, rows: rowWordsOf(menu),
        marks: menu.box.children.map(row => row.children[0].icon_name),
        takesAClick: menu.box.children.map(row => row.reactive), isManaged: menu.manager !== undefined,
        grabs: shell.grabCount, onTheStage: menu.actor.parent === shell.uiGroup, pointsAt: menu.sourceActor === line,
        openedWith: menu.openedWith, scrolls: scrollView.child === menu.box && scrollView.vscrollbar_policy,
        style: menu.actor.style, scrolledViewStyleClass: scrollView.style_class,
        rowsBoxStyleClass: menu.box.style_class,
    }, {
        builtIdle: 0, openIdle: false, made: 1, isOpen: true,
        rows: [['first', '3m', '1.2 GB'], ['second'], ['third', '40s']], marks: ['mark-one', 'mark-two', 'mark-three'],
        takesAClick: [true, false, true], isManaged: true, grabs: 1, onTheStage: true, pointsAt: true,
        // Below the line: 2464 - 1534 - 8 = 922; above: 1500 - 64 - 8 - 1 = 1427, less 10, halved, rounded down.
        openedWith: 'none', scrolls: 'automatic', style: 'max-height: 708px;',
        // The theme's box is drawn around the scrolled view, its scrollbar inside, and not again around the rows.
        scrolledViewStyleClass: MENU_BOX_STYLE_CLASS, rowsBoxStyleClass: null,
    });
});

test('moreMenu.js: a click on a row goes to that row\'s entry, once, and the menu closes, gives back its grab and ' +
    'is destroyed, so nothing of it is left open', () => {
    const {shell, moreMenu, activated} = openedMenu();
    const [menu] = shell.menusMade;
    menu.box.children[2].activate();
    assertEqual({activated, isOpen: moreMenu.isOpen, grabs: shell.grabCount, isDestroyed: menu.isDestroyed},
        {activated: ['three'], isOpen: false, grabs: 0, isDestroyed: true});
});

test('moreMenu.js: Esc closes the menu, and so does a press anywhere else: each gives back the grab, destroys the ' +
    'menu and goes to no entry', () => {
    const closedBy = closeMenu => {
        const opened = openedMenu();
        const [menu] = opened.shell.menusMade;
        closeMenu(opened);
        return {
            activated: opened.activated, isOpen: opened.moreMenu.isOpen, grabs: opened.shell.grabCount,
            isDestroyed: menu.isDestroyed,
        };
    };
    const closed = {activated: [], isOpen: false, grabs: 0, isDestroyed: true};
    assertEqual({
        escape: closedBy(({shell}) => shell.pressEscape()),
        pressElsewhere: closedBy(({shell}) => shell.pressOn(new StandInActor({name: 'the wallpaper'}))),
    }, {escape: closed, pressElsewhere: closed});
});

test('moreMenu.js: the press on its own line that closes the menu does not open it again at its release, which ' +
    'goes to the menu; a later click on the line does, as does a click on another line; a new menu replaces one ' +
    'open, and destroy() closes one open and does nothing with none', () => {
    const {shell, moreMenu, line} = openedMenu();
    shell.clickOn(line);
    const afterTheClosingRelease = moreMenu.isOpen;
    shell.clickOn(line);
    const afterALaterClick = moreMenu.isOpen;
    shell.clickOn(line);
    const otherLine = moreLine(moreMenu, 'other +2 more');
    shell.clickOn(otherLine);
    const afterAnotherLine = moreMenu.isOpen;
    moreMenu.open({sourceActor: line, entries: ENTRIES, onEntryActivated: () => {}});
    const replaced = shell.menusMade.map(menu => menu.isDestroyed);
    moreMenu.destroy();
    moreMenu.destroy();
    assertEqual({
        afterTheClosingRelease, afterALaterClick, afterAnotherLine, replaced, isOpen: moreMenu.isOpen,
        grabs: shell.grabCount, allDestroyed: shell.menusMade.every(menu => menu.isDestroyed),
    }, {
        afterTheClosingRelease: false, afterALaterClick: true, afterAnotherLine: true,
        replaced: [true, true, true, false], isOpen: false, grabs: 0, allDestroyed: true,
    });
});

test('moreMenu.js: the line\'s next click after the press that closed its menu there opens the menu again, however ' +
    'soon: the closing press\'s release never reaches the line, so no click of the line is taken for it', () => {
    const {shell, moreMenu, line} = openedMenu();
    shell.clickOn(line);
    const afterTheClosingClick = moreMenu.isOpen;
    shell.clickOn(line);
    assertEqual({afterTheClosingClick, afterTheNextClick: moreMenu.isOpen, menusMade: shell.menusMade.length},
        {afterTheClosingClick: false, afterTheNextClick: true, menusMade: 2});
});

/**
 * The Sessions columns' "+N more" methods, compiled from sessionsTileColumns.js onto a stand-in.
 *
 * @param {Function|null} openMoreMenu - The tile's opener; null as in the dropdown.
 * @returns {object} The stand-in columns, with the rows placed: five working sessions, two of them listed.
 */
function columnsStandIn(openMoreMenu) {
    const scope = {MORE_LINE_DESTINATION_LINE, hiddenItems, moreLineTooltipLines, sessionMoreMenuEntries};
    const columns = {
        _tile: {openMoreMenu},
        _rowsByState: {working: ['a', 'b', 'c', 'd', 'e'].map(id => sessionRow(id, 'working'))},
        _hiddenCountByState: {working: 3},
    };
    for (const [declarationLine, parameterNames] of [
        ['_hiddenRowsOf(state) {', ['state']], ['_moreLineTooltipLinesNow(state) {', ['state']],
        ['_openMoreMenuOf(state, slot) {', ['state', 'slot']],
    ]) {
        const methodName = declarationLine.slice(0, declarationLine.indexOf('('));
        columns[methodName] = compiledMethodOf(COLUMNS_SOURCE_FILE, declarationLine, parameterNames, scope);
    }
    return columns;
}

test('sessionsTileColumns.js: a group\'s "+N more" opens a menu of exactly the sessions it stands for, the rows ' +
    'as last placed, pointing at its line; its tooltip ends with where a click goes only where it opens one', () => {
    const clicks = [];
    const columns = columnsStandIn(click => clicks.push(click));
    columns._openMoreMenuOf('working', {actor: 'the line'});
    const [click] = clicks;
    assertEqual({
        entries: click.entries.map(entry => entry.entryId), sourceActor: click.sourceActor,
        parts: Object.keys(click).sort(), tooltipEnd: columns._moreLineTooltipLinesNow('working').at(-1),
        dropdownTooltipEnd: columnsStandIn(null)._moreLineTooltipLinesNow('working').at(-1),
    }, {
        entries: ['c', 'd', 'e'], sourceActor: 'the line', parts: ['entries', 'sourceActor'],
        tooltipEnd: '↗ a list of them',
        dropdownTooltipEnd: moreLineTooltipLines(['c', 'd', 'e'].map(id => sessionRow(id, 'working'))).at(-1),
    });
});

/**
 * Connections' "+N more" methods, compiled from connectionsTile.js onto a stand-in tile.
 *
 * @param {Function|null} openMoreMenu - The tile's opener; null for none.
 * @returns {{tile: object, calls: string[], activations: object[]}} The tile, what it did and each destination a
 *     click handed on.
 */
function connectionsStandIn(openMoreMenu) {
    const calls = [];
    const activations = [];
    const tile = {
        _openMoreMenu: openMoreMenu, _hiddenMountLinksByMoreRow: new Map(), _destinationsByLinkId: new Map(),
        _onDestinationActivated: destination => activations.push(destination),
        _showHoverRow: (hoverRow, lines) => calls.push(`lines ${lines.join(', ')}`),
        _setRowAction: (hoverRow, rowAction) => {
            hoverRow.rowAction = rowAction;
            calls.push(rowAction === null ? 'no action' : 'action');
        },
    };
    const scope = {
        setLabelText: (label, text) => calls.push(`text "${text}"`),
        setActorOpaque: (actor, isOpaque) => calls.push(isOpaque ? 'opaque' : 'transparent'),
        moreLineText: hiddenCount => (hiddenCount > 0 ? `+${hiddenCount} more` : ''),
        mountMoreLineTooltipLines, mountMoreMenuEntries,
    };
    for (const [declarationLine, parameterNames] of [
        ['_showMoreRow(moreRow, hiddenMountLinks) {', ['moreRow', 'hiddenMountLinks']],
        ['_openMoreMenuOf(moreRow) {', ['moreRow']], ['_onLinkActivated(linkId) {', ['linkId']],
    ]) {
        const methodName = declarationLine.slice(0, declarationLine.indexOf('('));
        tile[methodName] = compiledMethodOf(CONNECTIONS_TILE_SOURCE_FILE, declarationLine, parameterNames, scope);
    }
    return {tile, calls, activations};
}

test('connectionsTile.js: "+N more" names the mounts it stands for and, with a menu opener, takes a click that ' +
    'lists exactly those, a click on one going where its link goes now; standing for none it is empty with no ' +
    'tooltip and no click, and with no opener it takes none either', () => {
    const clicks = [];
    const {tile, calls, activations} = connectionsStandIn(click => clicks.push(click));
    const moreRow = {actor: 'the line\'s +N more', rowAction: null};
    const nas = mountLink('/mnt/nas', FOLDER);
    const silent = mountLink('/mnt/silent', null);
    tile._destinationsByLinkId.set(nas.linkId, FOLDER);
    tile._showMoreRow(moreRow, [nas, silent]);
    const shown = calls.splice(0);
    tile._showMoreRow(moreRow, [nas, silent]);
    const shownAgain = calls.splice(0);
    moreRow.rowAction({});
    const [click] = clicks;
    click.onEntryActivated(nas.linkId);
    tile._destinationsByLinkId.clear();
    click.onEntryActivated(nas.linkId);
    tile._showMoreRow(moreRow, []);
    const emptied = calls.splice(0);
    const withoutOpener = connectionsStandIn(null);
    withoutOpener.tile._showMoreRow({actor: 'a +N more', rowAction: null}, [nas]);
    assertEqual({
        shown, shownAgain, entries: click.entries.map(entry => [entry.entryId, entry.isActivatable]),
        sourceActor: click.sourceActor, parts: Object.keys(click).sort(), activations, emptied,
        withoutOpener: withoutOpener.calls,
    }, {
        shown: ['text "+2 more"', 'opaque', 'lines /mnt/nas, /mnt/silent, ↗ a list of them', 'action'],
        shownAgain: ['text "+2 more"', 'opaque', 'lines /mnt/nas, /mnt/silent, ↗ a list of them'],
        entries: [['mount:/mnt/nas', true], ['mount:/mnt/silent', false]], sourceActor: 'the line\'s +N more',
        parts: ['entries', 'onEntryActivated', 'sourceActor'], activations: [FOLDER],
        emptied: ['text ""', 'transparent', 'lines ', 'no action'],
        withoutOpener: ['text "+1 more"', 'opaque', 'lines /mnt/nas, ↗ a list of them'],
    });
});

test('cockpitTileBase.js: a row with an action of its own runs it with the release at a primary click, in place ' +
    'of the tile\'s handler, and shows the hand; another button runs nothing', () => {
    const ran = [];
    const cursorsSet = [];
    const Clutter = {BUTTON_PRIMARY: 1, EVENT_STOP: 'stop', EVENT_PROPAGATE: 'propagate',
        CursorType: {POINTER: 'hand', INHERIT: 'inherited'}};
    const onHoverRowReleased = compiledMethodOf(TILE_BASE_SOURCE_FILE, '_onHoverRowReleased(hoverRow, event) {',
        ['hoverRow', 'event'], {Clutter});
    const setHandCursor = compiledMethodOf(TILE_BASE_SOURCE_FILE, 'export function setHandCursor(actor, isClickable) {',
        ['actor', 'isClickable'], {Clutter});
    const followRowClickable = compiledMethodOf(TILE_BASE_SOURCE_FILE, '_followRowClickable(hoverRow) {', ['hoverRow'],
        {setHandCursor});
    const tile = {_onRowActivated: rowId => ran.push(`tile ${rowId}`)};
    const actor = {
        set cursor_type(cursorType) {
            cursorsSet.push(cursorType);
        },
    };
    const hoverRow = {actor, rowId: 'an id', rowAction: event => ran.push(`own ${event.name}`), isClickable: false};
    followRowClickable.call({_onRowActivated: null}, hoverRow);
    const released = [1, 3].map(button =>
        onHoverRowReleased.call(tile, hoverRow, {name: `button ${button}`, get_button: () => button}));
    assertEqual({ran, released, cursorsSet}, {ran: ['own button 1'], released: ['stop', 'propagate'], cursorsSet: ['hand']});
});
