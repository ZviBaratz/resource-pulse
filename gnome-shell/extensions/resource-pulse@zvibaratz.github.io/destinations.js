// Where a click on the cockpit goes, in the shell: whether an installed app can open a destination
// (lib/clickDestinations.js) and in whose name, and opening it. Shell glue: it asks the Shell's app system and GIO's
// default app for folders, and leaves the overview so the app is seen. A click only opens and shows: nothing is
// stopped, changed or restarted.
//
// - A page of Resources is resourcesApp.js's, openable while a system monitor is installed. An app is the Shell's
//   app of its desktop id, activated as a dock click does. Both lookups are a hash lookup, so they may run at each
//   render.
// - A folder is handed to the default app for folders as its file:// address, which is built from the path alone.
//   The shell never reads, stats or queries a mount's path: a share that does not answer would hold the compositor,
//   and with it the whole desktop. So no Gio.File is made of it, nothing asks for its type (launch_default_for_uri
//   would), and the app is launched with launch_uris: for a desktop app GLib passes the address as text to %U, and
//   makes a path of it for %f without touching the file; the shell's launch context reads no file either. A
//   sandboxed app is the exception: GLib registers each address with the document portal, which opens the path. So
//   a default folder app that is a Flatpak (X-Flatpak) or a Snap (X-SnapInstanceName) opens no mount, and a mount
//   then takes no click.
// - Finding the default folder app reads its desktop file, so the answer is kept, and dropped when the installed
//   apps change (Shell.AppSystem's installed-changed). The opener is made at enable and destroyed at disable, which
//   lets go of that signal.
// - A launch that fails is one journal line, rate-limited, never thrown into the click's handler.
// - A desktop app is known by GioUnix.DesktopAppInfo, not Gio's: gjs warns at every shell start that the class has
//   moved there (Gio's own typelib dropped it in GLib 2.86). There is no Gio fallback, and none is needed:
//   metadata.json supports GNOME Shell 50 only, whose GLib ships gi://GioUnix.
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {DestinationKind} from './lib/clickDestinations.js';
import {runLoggingFailure} from './lib/errorLog.js';
import {findResourcesApp, openResourcesApp} from './resourcesApp.js';

/** The content type GIO names a folder by, whose default app opens a mount. */
const FOLDER_CONTENT_TYPE = 'inode/directory';
/** Any default folder app, whether or not it takes addresses other than file:// ones. */
const MUST_SUPPORT_URIS = false;
/** The keys a sandboxed app's desktop file carries: GLib hands such an app's addresses to the document portal. */
const SANDBOXED_APP_KEYS = Object.freeze(['X-Flatpak', 'X-SnapInstanceName']);
/** A path's address is built with no host name. */
const NO_HOST_NAME = null;
/** For an activation or a launch: the time of the event being handled now, and the workspace the user is on. */
const CURRENT_EVENT_TIME_MS = 0;
const CURRENT_WORKSPACE_INDEX = -1;
/** What a failed opening is logged under, which is also what limits its rate (lib/errorLog.js). */
const OPEN_FAILURE_CONTEXT = 'could not open where a cockpit click goes';

/**
 * Whether GLib would hand an app's addresses to the document portal, which opens each path: a Flatpak or a Snap.
 *
 * @param {Gio.AppInfo} appInfo - The app.
 * @returns {boolean} True for a sandboxed app, and for one that is no desktop app, whose launch is not known.
 */
function isSandboxedOrUnknownApp(appInfo) {
    if (!(appInfo instanceof GioUnix.DesktopAppInfo))
        return true;
    return SANDBOXED_APP_KEYS.some(key => appInfo.has_key(key));
}

/**
 * Says whether an installed app opens a destination, and opens it. One is made at enable and destroyed at disable.
 */
export class DestinationOpener {
    /**
     * Follows the installed apps, so the default folder app is looked up again after they change.
     *
     * @param {object} options - The opener's options.
     * @param {import('./lib/errorLog.js').RateLimitedLogger} options.errorLog - Where a failed opening goes.
     */
    constructor({errorLog}) {
        this._errorLog = errorLog;
        this._appSystem = Shell.AppSystem.get_default();
        /** @type {Gio.AppInfo|null|undefined} The default folder app that opens a mount; undefined until looked up. */
        this._folderApp = undefined;
        this._appSystem.connectObject('installed-changed', () => this._forgetFolderApp(), this);
    }

    /**
     * Names the installed app that opens a destination (lib/clickDestinations.js OpenerNameOf).
     *
     * @param {import('./lib/clickDestinations.js').Destination} destination - The destination.
     * @returns {string|null} The app's name; null where no installed app opens it, and once destroyed.
     */
    openerNameOf(destination) {
        if (this._appSystem === null)
            return null;
        switch (destination.kind) {
        case DestinationKind.RESOURCES:
            return findResourcesApp()?.get_name() ?? null;
        case DestinationKind.APP:
            return this._appSystem.lookup_app(destination.appId)?.get_name() ?? null;
        case DestinationKind.FOLDER:
            return this._folderAppNow()?.get_name() ?? null;
        default:
            return null;
        }
    }

    /**
     * Opens a destination, as a click's handler, and leaves the overview so it is seen; nothing where no installed app
     * opens it. A failure is logged, never thrown.
     *
     * @param {import('./lib/clickDestinations.js').Destination} destination - The destination.
     * @param {number} [clickTimeMs] - When the user clicked (global.get_current_time() in the click's handler), for a
     *     caller that comes here after it; a caller still in the handler gives none.
     * @returns {void}
     */
    open(destination, clickTimeMs = CURRENT_EVENT_TIME_MS) {
        if (this._appSystem === null)
            return;
        runLoggingFailure({
            run: () => this._openNow(destination, clickTimeMs), errorLog: this._errorLog,
            context: OPEN_FAILURE_CONTEXT,
        });
    }

    /**
     * Lets go of the installed apps' signal and the folder app; every call after it does nothing.
     *
     * @returns {void}
     */
    destroy() {
        const appSystem = this._appSystem;
        this._appSystem = null;
        this._folderApp = undefined;
        appSystem?.disconnectObject(this);
    }

    /**
     * Opens a destination by its kind.
     *
     * @param {import('./lib/clickDestinations.js').Destination} destination - The destination.
     * @param {number} clickTimeMs - When the user clicked; 0 for the event being handled.
     * @returns {void}
     */
    _openNow(destination, clickTimeMs) {
        switch (destination.kind) {
        case DestinationKind.RESOURCES:
            openResourcesApp(destination.page, clickTimeMs);
            return;
        case DestinationKind.APP:
            this._openApp(destination.appId, clickTimeMs);
            return;
        case DestinationKind.FOLDER:
            this._openFolder(destination.mountPoint, clickTimeMs);
            return;
        default:
            return;
        }
    }

    /**
     * Activates an app as a dock click does, and leaves the overview; nothing where it is not installed.
     *
     * @param {string} appId - Its desktop id.
     * @param {number} clickTimeMs - When the user clicked; 0 for the event being handled.
     * @returns {void}
     */
    _openApp(appId, clickTimeMs) {
        const app = this._appSystem.lookup_app(appId);
        if (app === null)
            return;
        app.activate_full(CURRENT_WORKSPACE_INDEX, clickTimeMs);
        Main.overview.hide();
    }

    /**
     * Hands a folder's address to the default folder app, through the shell's launch context, and leaves the overview;
     * nothing where no such app opens a mount. The address is built from the path's text: the path is never read.
     *
     * @param {string} mountPoint - The folder's path.
     * @param {number} clickTimeMs - When the user clicked; 0 for the event being handled.
     * @returns {void}
     */
    _openFolder(mountPoint, clickTimeMs) {
        const folderApp = this._folderAppNow();
        if (folderApp === null)
            return;
        const folderUri = GLib.filename_to_uri(mountPoint, NO_HOST_NAME);
        const launchContext = global.create_app_launch_context(clickTimeMs, CURRENT_WORKSPACE_INDEX);
        folderApp.launch_uris([folderUri], launchContext);
        Main.overview.hide();
    }

    /**
     * The default folder app, where it can open a mount, looked up once until the installed apps change.
     *
     * @returns {Gio.AppInfo|null} The app; null for none, and for a sandboxed one.
     */
    _folderAppNow() {
        if (this._folderApp === undefined) {
            const defaultFolderApp = Gio.AppInfo.get_default_for_type(FOLDER_CONTENT_TYPE, MUST_SUPPORT_URIS);
            const isUsable = defaultFolderApp !== null && !isSandboxedOrUnknownApp(defaultFolderApp);
            this._folderApp = isUsable ? defaultFolderApp : null;
        }
        return this._folderApp;
    }

    /**
     * Drops the default folder app, so the next question looks it up again: the installed apps changed.
     *
     * @returns {void}
     */
    _forgetFolderApp() {
        this._folderApp = undefined;
    }
}
