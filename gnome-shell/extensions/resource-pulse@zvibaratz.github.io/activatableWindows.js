// The windows a click on the cockpit may bring forward, as the shell holds them now: read at the click (or as a row is
// hovered), never kept. Shell glue only: which of them a click picks is lib/cockpitInteraction.js's.
import Meta from 'gi://Meta';

/**
 * The window types a click may bring forward: ordinary windows and dialogs. Never an override-redirect window (a menu,
 * a tooltip), which Mutter neither activates nor orders by stacking, nor a desktop, dock or panel.
 */
const ACTIVATABLE_WINDOW_TYPES = new Set([Meta.WindowType.NORMAL, Meta.WindowType.DIALOG]);

/**
 * Whether a window is one the user switches to: of a type a click may bring forward, and not kept out of the taskbar,
 * as an app's helper windows are.
 *
 * @param {Meta.Window} metaWindow - The window.
 * @returns {boolean} True for such a window.
 */
export function isTaskbarWindow(metaWindow) {
    return ACTIVATABLE_WINDOW_TYPES.has(metaWindow.get_window_type()) && !metaWindow.skip_taskbar;
}

/**
 * The windows a click may bring forward, as lib/cockpitInteraction.js pickWindowToActivate takes them:
 * the display's normal and dialog windows (ACTIVATABLE_WINDOW_TYPES, kept before the sort, which cannot order an
 * override-redirect window), in stacking order, bottom first (Meta.Display.sort_windows_by_stacking), so each one's
 * index in that order is its stackIndex; each with its pid, whether it is on the active workspace (or on all of them)
 * and whether it is minimized.
 *
 * @returns {{metaWindows: Meta.Window[], windows: Array<{pid: number, stackIndex: number,
 *     isOnActiveWorkspace: boolean, isMinimized: boolean}>}} The windows bottom first, and each one's reading at the
 *     same index.
 */
export function activatableWindowsByStacking() {
    const activeWorkspace = global.workspace_manager.get_active_workspace();
    const activatableWindows = global.display.list_all_windows()
        .filter(metaWindow => ACTIVATABLE_WINDOW_TYPES.has(metaWindow.get_window_type()));
    const metaWindows = global.display.sort_windows_by_stacking(activatableWindows);
    const windows = metaWindows.map((metaWindow, stackIndex) => ({
        pid: metaWindow.get_pid(),
        stackIndex,
        isOnActiveWorkspace: metaWindow.is_on_all_workspaces() || metaWindow.get_workspace() === activeWorkspace,
        isMinimized: metaWindow.minimized,
    }));
    return {metaWindows, windows};
}
