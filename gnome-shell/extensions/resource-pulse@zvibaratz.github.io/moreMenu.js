// The menu a "+N more" line opens: the items its tile could not show, each of which a click goes to. An ordinary GNOME
// popup menu with a manager of its own, so Esc, a click anywhere else and the arrow keys work as in any menu of the
// shell; the manager's modal grab covers the whole stage, so it works from the desktop's own layer, under every
// window, as from the top bar. Shell glue only: what it lists comes finished from lib/moreMenuEntries.js.
//
// - Nothing is built until a line is clicked: the menu, its manager and its rows are made at the click, opened at once
//   with no animation, and destroyed as the menu closes, however it closes (Esc, a click elsewhere, a row clicked, its
//   line hidden or unmapped, the layer destroyed). While no menu is open nothing of it exists and nothing runs.
// - It is a picture of the moment it opened: its rows are not updated, and a row whose item has gone since does
//   nothing when clicked (its tile's handler looks the item up again).
// - Its rows scroll where they are taller than the work area of the line's monitor, as the top bar's menus do.
// - The press that closes a menu by landing on its own line is not taken as a new click on that line: under the
//   menu's grab the line never sees the press, but its release can reach it once the menu is gone, which would open
//   it again at once.
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {moreMenuMostHeightPx} from './lib/moreMenuEntries.js';

/** Where the menu's arrow points along its line: at the line's start, as the line's text starts there. */
const ARROW_ALIGNMENT = 0;
const MENU_STYLE_CLASS = 'rp-more-menu';
const ROW_STYLE_CLASS = 'rp-more-menu-row';
const NAME_STYLE_CLASS = 'rp-more-menu-name';
const DETAIL_STYLE_CLASS = 'rp-more-menu-detail';
/** The shell's own class for a menu row's icon, so a row's mark sits as in any menu. */
const ROW_ICON_STYLE_CLASS = 'popup-menu-icon';
/**
 * How long after the press that closed a menu on its own line a release of that line is still taken as that press's
 * own release, in milliseconds; a release later than that is a click of its own.
 */
const CLOSING_PRESS_RELEASE_WITHIN_MS = 1000;

/**
 * Builds one row of the menu: its mark, its name and its details. A row that goes somewhere takes a click, which
 * activates its entry's id; one that goes nowhere takes neither the pointer nor the focus, and the shell dims it as
 * it dims any menu row that takes no click.
 *
 * @param {import('./lib/moreMenuEntries.js').MoreMenuEntry} entry - The row's entry.
 * @param {function(string): void} onEntryActivated - Called with the entry's id when the row is clicked.
 * @returns {PopupMenu.PopupBaseMenuItem} The row.
 */
function newEntryRow(entry, onEntryActivated) {
    const isActivatable = entry.isActivatable;
    const row = new PopupMenu.PopupBaseMenuItem({
        reactive: isActivatable, can_focus: isActivatable, style_class: ROW_STYLE_CLASS,
    });
    row.add_child(new St.Icon({style_class: ROW_ICON_STYLE_CLASS, icon_name: entry.iconName}));
    row.add_child(new St.Label({
        style_class: NAME_STYLE_CLASS, text: entry.name, x_expand: true, y_align: Clutter.ActorAlign.CENTER,
    }));
    for (const detail of entry.details) {
        row.add_child(new St.Label({
            style_class: DETAIL_STYLE_CLASS, text: detail, y_align: Clutter.ActorAlign.CENTER,
        }));
    }
    if (isActivatable)
        row.connect('activate', () => onEntryActivated(entry.entryId));
    return row;
}

/**
 * The menu of one "+N more" line at a time. The layer holds one for every tile.
 */
export class MoreMenu {
    /**
     * Holds no menu: one is built at each open.
     */
    constructor() {
        /** @type {PopupMenu.PopupMenu|null} The menu open now; null while none is. */
        this._menu = null;
        /** @type {{sourceActor: Clutter.Actor, timeMs: number}|null} The press that last closed a menu on its line. */
        this._closingPress = null;
    }

    /** @returns {boolean} Whether a menu is open. */
    get isOpen() {
        return this._menu !== null;
    }

    /**
     * Opens a menu of the entries under the line clicked, in place of any menu open. Does nothing for no entry, nor
     * for the release of the press that just closed this line's own menu.
     *
     * @param {object} click - The click.
     * @param {Clutter.Actor} click.sourceActor - The "+N more" line clicked, which the menu points at.
     * @param {import('./lib/moreMenuEntries.js').MoreMenuEntry[]} click.entries - What it lists.
     * @param {function(string): void} click.onEntryActivated - Called with an entry's id when its row is clicked.
     * @param {number} click.releaseTimeMs - The time of the release that clicked the line.
     * @returns {void}
     */
    open({sourceActor, entries, onEntryActivated, releaseTimeMs}) {
        const closingPress = this._closingPress;
        this._closingPress = null;
        const isReleaseOfClosingPress = closingPress !== null && closingPress.sourceActor === sourceActor &&
            releaseTimeMs - closingPress.timeMs <= CLOSING_PRESS_RELEASE_WITHIN_MS;
        if (isReleaseOfClosingPress || entries.length === 0)
            return;
        this.destroy();
        const menu = new PopupMenu.PopupMenu(sourceActor, ARROW_ALIGNMENT, St.Side.TOP);
        this._menu = menu;
        try {
            this._fillMenu(menu, entries, onEntryActivated);
            const manager = new PopupMenu.PopupMenuManager(sourceActor);
            manager.addMenu(menu);
            menu.connect('open-state-changed', (_menu, isMenuOpen) => {
                if (!isMenuOpen)
                    this._onMenuClosed(menu);
            });
            menu.open(BoxPointer.PopupAnimation.NONE);
        } catch (error) {
            this._destroyMenu(menu);
            throw error;
        }
    }

    /**
     * Puts the rows in the menu, in a scrolled view held to the work area's height, and the menu on the stage above
     * every window.
     *
     * @param {PopupMenu.PopupMenu} menu - The menu, empty.
     * @param {import('./lib/moreMenuEntries.js').MoreMenuEntry[]} entries - What it lists.
     * @param {function(string): void} onEntryActivated - Called with an entry's id when its row is clicked.
     * @returns {void}
     */
    _fillMenu(menu, entries, onEntryActivated) {
        menu.actor.add_style_class_name(MENU_STYLE_CLASS);
        for (const entry of entries)
            menu.addMenuItem(newEntryRow(entry, onEntryActivated));
        // The menu's box moves from the box pointer's bin into a scrolled view; the max-height set on the menu below
        // is what makes it scroll, as for a submenu of the shell's own.
        const rowsBox = menu.box;
        menu.actor.bin.set_child(null);
        const scrollView = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC, child: rowsBox,
        });
        menu.actor.bin.set_child(scrollView);
        Main.uiGroup.add_child(menu.actor);
        menu.actor.style = `max-height: ${this._mostHeightPx(menu)}px;`;
    }

    /**
     * The tallest the menu may be: its line's monitor's work area, less its own margins.
     *
     * @param {PopupMenu.PopupMenu} menu - The menu, on the stage.
     * @returns {number} The height in the stage's logical pixels.
     */
    _mostHeightPx(menu) {
        const monitorIndex = Main.layoutManager.findIndexForActor(menu.sourceActor);
        const workArea = Main.layoutManager.getWorkAreaForMonitor(monitorIndex);
        return moreMenuMostHeightPx({
            workAreaHeightPx: workArea.height, verticalMarginsPx: menu.actor.margin_top + menu.actor.margin_bottom,
            scaleFactor: St.ThemeContext.get_for_stage(global.stage).scale_factor,
        });
    }

    /**
     * Destroys a menu as it closes, keeping the press that closed it where that press landed on its own line.
     *
     * @param {PopupMenu.PopupMenu} menu - The menu closed.
     * @returns {void}
     */
    _onMenuClosed(menu) {
        const event = Clutter.get_current_event();
        const isPressOnLine = event !== null && event.type() === Clutter.EventType.BUTTON_PRESS &&
            menu.sourceActor.contains(global.stage.get_event_actor(event));
        if (isPressOnLine)
            this._closingPress = {sourceActor: menu.sourceActor, timeMs: event.get_time()};
        this._destroyMenu(menu);
    }

    /**
     * Closes and destroys the menu open, if any, at once: the desktop stops taking the pointer, or the layer goes. A
     * line hidden needs no call: the shell's menu closes by itself as its line unmaps, and is destroyed as it closes.
     *
     * @returns {void}
     */
    destroy() {
        if (this._menu !== null)
            this._destroyMenu(this._menu);
    }

    /**
     * Destroys a menu, once: it is forgotten first, so its own close, which destroying it runs, finds nothing to do.
     * Destroying it closes it, which gives back the manager's grab, and the manager forgets it.
     *
     * @param {PopupMenu.PopupMenu} menu - The menu.
     * @returns {void}
     */
    _destroyMenu(menu) {
        if (this._menu !== menu)
            return;
        this._menu = null;
        menu.destroy();
    }
}
