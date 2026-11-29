// The system monitor "Open Resources" opens: finding the first one installed, and opening it. Shell glue: it asks
// the Shell's app system and leaves the overview. The top bar's dropdown offers it as an item, and a click on the
// cockpit's monitor opens it too, so both share these two functions and neither keeps a copy.
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {RESOURCES_APP_IDS} from './lib/constants.js';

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
 * Opens the first system monitor installed and leaves the overview so it is seen: the dropdown's "Open Resources"
 * item and a click on the cockpit's monitor. With none installed it does nothing.
 *
 * @returns {void}
 */
export function openResourcesApp() {
    const resourcesApp = findResourcesApp();
    if (resourcesApp === undefined)
        return;
    resourcesApp.activate();
    Main.overview.hide();
}
