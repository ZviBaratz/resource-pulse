// The window of a Heaviest row's group, and going to it. Shell glue: it asks the Shell's app system and reads the
// control group of the processes that own windows. It runs only for a row hovered or clicked, never for one nobody
// points at, and waits for no file: each read is asynchronous, so the shell draws on while it is made.
//
// A group's window is looked for in two ways, in order:
// 1. its app id names an app the shell knows, which has windows: the one used last, this workspace's first;
// 2. a window whose process is in the group: an app can run in two control groups (a browser's window in one, most of
//    its processes in the other), be named by an id the shell does not know, be a snap, or run as a service (a
//    terminal's server, an app started over D-Bus). Where several apps share one service's group, as those that
//    dbus.service started do, it is the topmost window of any of them.
// With none, its row goes to Resources, where a system monitor is installed; with neither it goes nowhere.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {activatableWindowsByStacking, isTaskbarWindow} from './activatableWindows.js';
import {appIdOfGroupKey, groupKeyOfCgroupText} from './lib/appGroups.js';
import {resourcesDestination, resourcesPageOfGroup} from './lib/clickDestinations.js';
import {pickWindowToActivate} from './lib/cockpitInteraction.js';
import {describeErrorWithStack} from './lib/errorLog.js';

const DESKTOP_FILE_SUFFIX = '.desktop';
/** What a failure is logged under, which is also what limits its rate (lib/errorLog.js). */
const WINDOW_LOOKUP_FAILURE_CONTEXT = 'could not look for the window of a Heaviest row\'s app';
const GO_TO_GROUP_FAILURE_CONTEXT = 'could not go to a Heaviest row\'s app';

/**
 * The group a process belongs to, from its control group.
 *
 * @param {number} pid - The process.
 * @returns {Promise<string|null>} Its group's key; null for a process that is gone, unreadable or in no group.
 */
function groupKeyOfProcess(pid) {
    const cgroupFile = Gio.File.new_for_path(`/proc/${pid}/cgroup`);
    return new Promise((resolve, reject) => {
        cgroupFile.load_contents_async(null, (_file, result) => {
            try {
                const [, cgroupBytes] = cgroupFile.load_contents_finish(result);
                resolve(groupKeyOfCgroupText(new TextDecoder().decode(cgroupBytes)));
            } catch (error) {
                if (error instanceof GLib.Error)
                    resolve(null);
                else
                    reject(error);
            }
        });
    });
}

/**
 * @param {string} groupKey - A ranked group's key.
 * @returns {Meta.Window|null} The window the shell's app of that id used last, this workspace's first, a helper window
 *     that stays out of the taskbar passed over; null for no such app, or none open.
 */
function windowOfShellApp(groupKey) {
    const appId = appIdOfGroupKey(groupKey);
    if (appId === null)
        return null;
    const app = Shell.AppSystem.get_default().lookup_app(`${appId}${DESKTOP_FILE_SUFFIX}`);
    return app?.get_windows().find(isTaskbarWindow) ?? null;
}

/**
 * @param {string} groupKey - A ranked group's key.
 * @returns {Promise<Meta.Window|null>} The window a process of the group owns, picked as a session's click picks one
 *     among its terminal's, from the windows open once every group is read; null for none.
 */
async function windowOfGroupProcess(groupKey) {
    // Mutter gives 0 or less for a window whose process it does not know.
    const knownPids = activatableWindowsByStacking().windows.map(({pid}) => pid).filter(pid => pid > 0);
    const windowPids = [...new Set(knownPids)];
    const windowGroupKeys = await Promise.all(windowPids.map(groupKeyOfProcess));
    const candidatePids = windowPids.filter((_pid, pidIndex) => windowGroupKeys[pidIndex] === groupKey);
    const {metaWindows, windows} = activatableWindowsByStacking();
    const pickedStackIndex = pickWindowToActivate({windows, candidatePids});
    return pickedStackIndex === null ? null : metaWindows[pickedStackIndex];
}

/**
 * The window a click on a group's row goes to.
 *
 * @param {string} groupKey - A ranked group's key.
 * @returns {Promise<Meta.Window|null>} The window; null for a group with none.
 */
async function windowOfGroup(groupKey) {
    return windowOfShellApp(groupKey) ?? await windowOfGroupProcess(groupKey);
}

/**
 * Logs a failed step once an interval, whatever its error says.
 *
 * @param {import('./lib/errorLog.js').RateLimitedLogger} errorLog - Where it goes.
 * @param {string} context - What failed.
 * @param {Error} error - The failure.
 * @returns {void}
 */
function logFailure(errorLog, context, error) {
    const errorText = describeErrorWithStack(error);
    errorLog.log(`${context}: ${errorText}`, context);
}

/**
 * Whether a click on a group's row would go to a window, as the shell holds them now.
 *
 * @param {string} groupKey - A ranked group's key.
 * @param {import('./lib/errorLog.js').RateLimitedLogger} errorLog - Where a failure goes.
 * @returns {Promise<boolean>} False for a group with none, and where it could not be told; never rejects.
 */
export async function hasWindowOfGroup(groupKey, errorLog) {
    try {
        return await windowOfGroup(groupKey) !== null;
    } catch (error) {
        logFailure(errorLog, WINDOW_LOOKUP_FAILURE_CONTEXT, error);
        return false;
    }
}

/**
 * Takes the user to a group: its window, brought forward as a dock click does (Main.activateWindow), or with none,
 * Resources on the page that lists it, handed to the opener, which does nothing where no system monitor is installed.
 * Called in the click's handler, whose time it keeps for the activation.
 *
 * @param {string} groupKey - A ranked group's key.
 * @param {import('./lib/errorLog.js').RateLimitedLogger} errorLog - Where a failure goes.
 * @param {function(import('./lib/clickDestinations.js').Destination, number): void} openDestination - Opens a
 *     destination, given the click's time (destinations.js DestinationOpener open).
 * @returns {Promise<void>} Settles once the user is there; never rejects.
 */
export async function goToGroup(groupKey, errorLog, openDestination) {
    // Read while the click is still being handled: after the lookup the shell no longer knows when it was.
    const clickTimeMs = global.get_current_time();
    try {
        const groupWindow = await windowOfGroup(groupKey);
        if (groupWindow === null)
            openDestination(resourcesDestination(resourcesPageOfGroup(groupKey)), clickTimeMs);
        else
            Main.activateWindow(groupWindow, clickTimeMs);
    } catch (error) {
        logFailure(errorLog, GO_TO_GROUP_FAILURE_CONTEXT, error);
    }
}
