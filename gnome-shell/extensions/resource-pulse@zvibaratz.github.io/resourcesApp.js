// The system monitor "Open Resources" opens: finding the first one installed, and opening it, on a page of it where
// one is asked for. Shell glue: it asks the Shell's app system and leaves the overview. The top bar's dropdown offers
// it as an item, and clicks on the cockpit open it too, so all share these functions and none keeps a copy.
//
// A page can only be asked for as Resources starts: one already open ignores its option, and comes forward on the page
// it was on. Shell.App takes no option for a launch, so a start on a page runs the app's own command line with the
// option after it, through the shell's launch context, as the shell launches an app.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {RESOURCES_APP_IDS} from './lib/constants.js';

/** The one system monitor of RESOURCES_APP_IDS whose pages this file asks for. */
const PAGED_APP_ID = 'net.nokyan.Resources.desktop';
/** Its option that opens a page (lib/clickDestinations.js ResourcesPage holds its values). */
const OPEN_PAGE_OPTION = '--open-tab-id';
/** For an activation or a launch: the time of the event being handled now, and the workspace the user is on. */
const CURRENT_EVENT_TIME_MS = 0;
const CURRENT_WORKSPACE_INDEX = -1;

/**
 * Finds the first system monitor installed, in RESOURCES_APP_IDS order.
 *
 * @returns {Shell.App|undefined} The app, or undefined when none is installed.
 */
export function findResourcesApp() {
    const appSystem = Shell.AppSystem.get_default();
    return RESOURCES_APP_IDS
        .map(appId => appSystem.lookup_app(appId))
        .find(app => app !== null);
}

/**
 * Starts the system monitor on a page, where it can be: it is the one with pages, not running, and its command line
 * runs.
 *
 * @param {Shell.App} resourcesApp - The app.
 * @param {string} page - A ResourcesPage value.
 * @param {number} clickTimeMs - When the user asked for it, as openResourcesApp takes it.
 * @returns {boolean} Whether it was started; false where it is left to an ordinary activation.
 */
function startResourcesOnPage(resourcesApp, page, clickTimeMs) {
    const commandLine = resourcesApp.get_app_info()?.get_commandline() ?? null;
    const canStartOnPage = resourcesApp.get_id() === PAGED_APP_ID && commandLine !== null &&
        resourcesApp.get_state() === Shell.AppState.STOPPED;
    if (!canStartOnPage)
        return false;
    try {
        const pagedAppInfo = Gio.AppInfo.create_from_commandline(`${commandLine} ${OPEN_PAGE_OPTION} ${page}`,
            resourcesApp.get_name(), Gio.AppInfoCreateFlags.SUPPORTS_STARTUP_NOTIFICATION);
        const launchContext = global.create_app_launch_context(clickTimeMs, CURRENT_WORKSPACE_INDEX);
        return pagedAppInfo.launch([], launchContext);
    } catch (error) {
        // A command line that does not parse or run: the ordinary activation reports its own failure to the user.
        if (error instanceof GLib.Error)
            return false;
        throw error;
    }
}

/**
 * Opens the first system monitor installed and leaves the overview so it is seen: the dropdown's "Open Resources"
 * item, and a click on the cockpit that goes to it. With none installed it does nothing.
 *
 * @param {string|null} [page] - The page to open it on (lib/clickDestinations.js ResourcesPage), where it is not open
 *     already; null for none.
 * @param {number} [clickTimeMs] - When the user clicked (global.get_current_time() in the click's handler), for a
 *     caller that comes here after it: with no event being handled, the shell would leave a window already open behind
 *     and only say that it is ready. A caller still in the handler gives none.
 * @returns {void}
 */
export function openResourcesApp(page = null, clickTimeMs = CURRENT_EVENT_TIME_MS) {
    const resourcesApp = findResourcesApp();
    if (resourcesApp === undefined)
        return;
    const isStartedOnPage = page !== null && startResourcesOnPage(resourcesApp, page, clickTimeMs);
    if (!isStartedOnPage)
        resourcesApp.activate_full(CURRENT_WORKSPACE_INDEX, clickTimeMs);
    Main.overview.hide();
}
