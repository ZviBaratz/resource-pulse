// Where a cockpit click goes, in the shell (destinations.js): which installed app opens each kind of destination, and
// opening it; a folder handed to the default folder app as its address alone, the path never read; and the Connections
// tile's links, which take a click only where one goes somewhere. The modules import St and the Shell, which plain gjs
// cannot load, so each runs from its own text on stand-ins, with the pure modules it calls imported for real.
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {
    JS_COMMENT_PATTERN, compiledMethodOf, exportedClassesOf, methodBody, readExtensionFile,
} from './shellSourceReading.js';
import {
    DestinationKind, NETWORK_SETTINGS_DESTINATION, WIFI_SETTINGS_DESTINATION, folderDestination, resourcesDestination,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/clickDestinations.js';
import {runLoggingFailure} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';

const DESTINATIONS_SOURCE_FILE = 'destinations.js';
const CONNECTIONS_TILE_SOURCE_FILE = 'connectionsTile.js';
const MONITOR_TILE_SOURCE_FILE = 'monitorTile.js';
const MONITOR_PLOT_MOMENT_SOURCE_FILE = 'monitorPlotMoment.js';
const TILE_BASE_SOURCE_FILE = 'cockpitTileBase.js';
/** The time of the click a caller hands on, as a Heaviest row's does after its window lookup. */
const CLICK_TIME_MS = 4200;
/** A mount point whose address must escape its space. */
const MOUNT_POINT = '/mnt/nas share';
/** The call that would ask GIO for a path's type, which reads the path. */
const LAUNCH_BY_TYPE_CALL = 'launch_default_for_uri';
/** What reads a path in the shell: none may be called on a mount's. */
const PATH_READING_NEEDLES = Object.freeze([
    'Gio.File', LAUNCH_BY_TYPE_CALL, 'query_info', 'query_exists', 'GLib.file_test',
]);
/** The extension's own directory, and the service's under it, which runs outside the shell. */
const EXTENSION_DIRECTORY_URI =
    GLib.uri_resolve_relative(import.meta.url, '../extensions/resource-pulse@zvibaratz.github.io/', GLib.UriFlags.NONE);
const [EXTENSION_DIRECTORY_PATH] = GLib.filename_from_uri(EXTENSION_DIRECTORY_URI);
const SERVICE_DIRECTORY_NAME = 'service';
const JS_FILE_SUFFIX = '.js';
/** The class's old name, which gjs warns about at each use: Gio's own typelib dropped it in GLib 2.86. */
const MOVED_DESKTOP_APP_INFO = 'Gio.DesktopAppInfo';
/** A use of the old home, not GioUnix's own class, whose name ends the same way. */
const MOVED_DESKTOP_APP_INFO_PATTERN = /(?<![\w.])Gio\.DesktopAppInfo\b/;

/** A stand-in for GioUnix.DesktopAppInfo, of which a folder app must be one: its desktop file's keys are its own. */
class DesktopAppInfoStandIn {
    /**
     * @param {string} name - The app's name.
     * @param {string[]} keys - The keys its desktop file carries.
     * @param {string[]} calls - Where its launches are recorded.
     * @param {Error|null} launchError - What its launch throws; null for none.
     */
    constructor(name, keys, calls, launchError) {
        this._name = name;
        this._keys = keys;
        this._calls = calls;
        this._launchError = launchError;
    }

    /** @returns {string} The app's name. */
    get_name() {
        return this._name;
    }

    /**
     * @param {string} key - A desktop file key.
     * @returns {boolean} Whether its desktop file carries it.
     */
    has_key(key) {
        return this._keys.includes(key);
    }

    /**
     * Records a launch with addresses, as GLib would hand them to the app's command line.
     *
     * @param {string[]} uris - The addresses.
     * @param {string} context - The launch context.
     * @returns {boolean} True.
     */
    launch_uris(uris, context) {
        if (this._launchError !== null)
            throw this._launchError;
        this._calls.push(`${this._name} launched with ${uris.join(' ')} in ${context}`);
        return true;
    }

    /** Throws: a launch by a path's type reads the path. */
    launch_default_for_uri() {
        throw new Error('a launch by type reads the path');
    }
}

/**
 * Something whose every member throws, for an API a folder's opening must never touch.
 *
 * @param {string} name - What it stands for.
 * @returns {object} The stand-in.
 */
function untouchable(name) {
    return new Proxy({}, {
        get: (_target, member) => {
            throw new Error(`${name}.${String(member)} was touched`);
        },
    });
}

/**
 * destinations.js's DestinationOpener on a stand-in shell, where no file call is allowed.
 *
 * @param {object} [shell] - What the shell has installed.
 * @param {string[]} [shell.installedAppIds] - The apps the Shell's app system knows, by desktop id.
 * @param {boolean} [shell.isResourcesInstalled] - Whether a system monitor is installed.
 * @param {string[]|null} [shell.folderAppKeys] - The default folder app's desktop file keys; null for no folder app.
 * @param {boolean} [shell.isFolderAppDesktopApp] - Whether the folder app is a desktop app (else of another kind).
 * @param {Error|null} [shell.launchError] - What launching the folder app throws.
 * @returns {{opener: object, calls: string[], loggedContexts: string[], folderLookups: function(): number,
 *     changeInstalledApps: function(): void, connections: function(): number}} The opener; what was done; each
 *     failure's context; how often the folder app was looked up; what the app system emits as the installed apps
 *     change; and its connections still open.
 */
function openerOn({
    installedAppIds = ['gnome-wifi-panel.desktop', 'gnome-network-panel.desktop', 'org.example.Vpn.desktop'],
    isResourcesInstalled = true, folderAppKeys = [], isFolderAppDesktopApp = true, launchError = null,
} = {}) {
    const calls = [];
    const loggedContexts = [];
    let folderLookupCount = 0;
    const installedChangedHandlers = new Map();
    const appSystem = {
        lookup_app: appId => (installedAppIds.includes(appId)
            ? {
                get_name: () => `the app of ${appId}`,
                activate_full: (workspaceIndex, timestamp) =>
                    calls.push(`activate ${appId} (${workspaceIndex}, ${timestamp})`),
            }
            : null),
        connectObject: (signalName, handler, owner) => installedChangedHandlers.set(owner, [signalName, handler]),
        disconnectObject: owner => installedChangedHandlers.delete(owner),
    };
    const folderApp = () => {
        if (folderAppKeys === null)
            return null;
        if (!isFolderAppDesktopApp)
            return {get_name: () => 'Files'};
        return new DesktopAppInfoStandIn('Files', folderAppKeys, calls, launchError);
    };
    const {DestinationOpener} = exportedClassesOf(DESTINATIONS_SOURCE_FILE, {
        DestinationKind, runLoggingFailure,
        GioUnix: {DesktopAppInfo: DesktopAppInfoStandIn},
        Gio: {
            DesktopAppInfo: untouchable(MOVED_DESKTOP_APP_INFO), File: untouchable('Gio.File'),
            AppInfo: {
                get_default_for_type: (contentType, mustSupportUris) => {
                    folderLookupCount++;
                    calls.push(`look up the default app for ${contentType} (${mustSupportUris})`);
                    return folderApp();
                },
            },
        },
        GLib: {filename_to_uri: (path, hostName) => GLib.filename_to_uri(path, hostName)},
        Shell: {AppSystem: {get_default: () => appSystem}},
        Main: {overview: {hide: () => calls.push('leave the overview')}},
        global: {
            create_app_launch_context: (timestamp, workspaceIndex) =>
                `the shell's launch context (${timestamp}, ${workspaceIndex})`,
        },
        findResourcesApp: () => (isResourcesInstalled ? {get_name: () => 'Resources'} : undefined),
        openResourcesApp: (page, timestamp) => calls.push(`open Resources on ${page} (${timestamp})`),
    });
    const errorLog = {log: (_line, context) => loggedContexts.push(context)};
    const opener = new DestinationOpener({errorLog});
    return {
        opener, calls, loggedContexts, folderLookups: () => folderLookupCount,
        changeInstalledApps: () => {
            for (const [signalName, handler] of installedChangedHandlers.values()) {
                if (signalName === 'installed-changed')
                    handler();
            }
        },
        connections: () => installedChangedHandlers.size,
    };
}

/** One destination of each kind, and of each settings panel. */
const DESTINATIONS = Object.freeze({
    resources: resourcesDestination('memory'), wifiSettings: WIFI_SETTINGS_DESTINATION,
    networkSettings: NETWORK_SETTINGS_DESTINATION, folder: folderDestination(MOUNT_POINT),
});

/**
 * @param {object} opener - A DestinationOpener.
 * @returns {Object<string, string|null>} The name of the app that opens each of DESTINATIONS, by its key.
 */
function openerNames(opener) {
    return Object.fromEntries(Object.entries(DESTINATIONS)
        .map(([key, destination]) => [key, opener.openerNameOf(destination)]));
}

test('destinations.js: each destination is named by the app that opens it: Resources by the system monitor, a ' +
    'settings panel or a VPN app by the Shell\'s app of its desktop id, a folder by the default folder app; with ' +
    'none installed, none', () => {
    const everyApp = openerOn();
    const noApp = openerOn({installedAppIds: [], isResourcesInstalled: false, folderAppKeys: null});
    assertEqual({
        everyApp: openerNames(everyApp.opener), noApp: openerNames(noApp.opener),
        folderLookedUpAs: everyApp.calls,
    }, {
        everyApp: {
            resources: 'Resources', wifiSettings: 'the app of gnome-wifi-panel.desktop',
            networkSettings: 'the app of gnome-network-panel.desktop', folder: 'Files',
        },
        noApp: {resources: null, wifiSettings: null, networkSettings: null, folder: null},
        folderLookedUpAs: ['look up the default app for inode/directory (false)'],
    });
});

test('destinations.js: a default folder app that is a Flatpak or a Snap, or no desktop app, opens no mount (GLib ' +
    'would hand its address to the document portal, which opens the path): a mount then has no destination and a ' +
    'click on it does nothing', () => {
    const folderOpenerOf = shell => {
        const {opener, calls} = openerOn(shell);
        const openerName = opener.openerNameOf(DESTINATIONS.folder);
        opener.open(DESTINATIONS.folder, CLICK_TIME_MS);
        return {openerName, launched: calls.filter(call => !call.startsWith('look up'))};
    };
    assertEqual([
        folderOpenerOf({folderAppKeys: ['X-Flatpak']}), folderOpenerOf({folderAppKeys: ['X-SnapInstanceName']}),
        folderOpenerOf({isFolderAppDesktopApp: false}),
    ], Array.from({length: 3}, () => ({openerName: null, launched: []})));
});

test('destinations.js: a folder opens by its file:// address alone, built from the path\'s text with its space ' +
    'escaped, handed to the default folder app with the shell\'s launch context at the click\'s time; nothing reads ' +
    'the path (every file call of the stand-ins throws), and the overview is left', () => {
    const {opener, calls, loggedContexts} = openerOn();
    opener.open(DESTINATIONS.folder, CLICK_TIME_MS);
    assertEqual({calls, loggedContexts}, {
        calls: [
            'look up the default app for inode/directory (false)',
            'Files launched with file:///mnt/nas%20share in the shell\'s launch context (4200, -1)',
            'leave the overview',
        ],
        loggedContexts: [],
    });
});

test('destinations.js: an app opens as a dock click does, on the workspace in use at the click\'s time, and the ' +
    'overview is left; Resources opens on its page through resourcesApp.js; an app not installed does nothing', () => {
    const {opener, calls} = openerOn({installedAppIds: ['gnome-wifi-panel.desktop']});
    opener.open(DESTINATIONS.wifiSettings, CLICK_TIME_MS);
    opener.open(DESTINATIONS.wifiSettings);
    opener.open(DESTINATIONS.resources, CLICK_TIME_MS);
    opener.open(DESTINATIONS.networkSettings, CLICK_TIME_MS);
    assertEqual(calls, [
        'activate gnome-wifi-panel.desktop (-1, 4200)', 'leave the overview',
        'activate gnome-wifi-panel.desktop (-1, 0)', 'leave the overview',
        'open Resources on memory (4200)',
    ]);
});

test('destinations.js: an opening that throws is logged under the opener\'s own context and never thrown into the ' +
    'click\'s handler', () => {
    const {opener, calls, loggedContexts} = openerOn({launchError: new Error('no such program')});
    opener.open(DESTINATIONS.folder, CLICK_TIME_MS);
    assertEqual({launched: calls.filter(call => !call.startsWith('look up')), loggedContexts},
        {launched: [], loggedContexts: ['could not open where a cockpit click goes']});
});

test('destinations.js: the default folder app is looked up once while the installed apps stay the same, and again ' +
    'after they change; the opener follows the app system from its making until it is destroyed, after which it ' +
    'names nothing and opens nothing', () => {
    const {opener, calls, folderLookups, changeInstalledApps, connections} = openerOn();
    opener.openerNameOf(DESTINATIONS.folder);
    opener.openerNameOf(DESTINATIONS.folder);
    opener.open(DESTINATIONS.folder);
    const lookupsBeforeTheChange = folderLookups();
    changeInstalledApps();
    opener.openerNameOf(DESTINATIONS.folder);
    const connectionsWhileMade = connections();
    opener.destroy();
    calls.length = 0;
    opener.open(DESTINATIONS.wifiSettings);
    assertEqual({
        lookupsBeforeTheChange, lookupsAfter: folderLookups(), connectionsWhileMade,
        connectionsAfterDestroy: connections(), namesAfterDestroy: openerNames(opener), callsAfterDestroy: calls,
    }, {
        lookupsBeforeTheChange: 1, lookupsAfter: 2, connectionsWhileMade: 1, connectionsAfterDestroy: 0,
        namesAfterDestroy: {resources: null, wifiSettings: null, networkSettings: null, folder: null},
        callsAfterDestroy: [],
    });
});

/**
 * The extension's JavaScript files that run in the shell: every one but the service's.
 *
 * @returns {string[]} Their paths relative to the extension directory, sorted.
 */
function shellSideSourceFiles() {
    const found = [];
    const visit = relativeDirectory => {
        const directory = Gio.File.new_for_path(GLib.build_filenamev([EXTENSION_DIRECTORY_PATH, relativeDirectory]));
        const children = directory.enumerate_children('standard::name,standard::type',
            Gio.FileQueryInfoFlags.NONE, null);
        for (let info = children.next_file(null); info !== null; info = children.next_file(null)) {
            const name = info.get_name();
            const relativePath = relativeDirectory === '' ? name : `${relativeDirectory}/${name}`;
            if (info.get_file_type() === Gio.FileType.DIRECTORY && relativePath !== SERVICE_DIRECTORY_NAME)
                visit(relativePath);
            else if (name.endsWith(JS_FILE_SUFFIX))
                found.push(relativePath);
        }
        children.close(null);
    };
    visit('');
    return found.sort();
}

/**
 * @param {Object<string, string>} codeByFile - Each file's code, comments removed, by its path.
 * @returns {string[]} The files that call a launch by a path's type.
 */
function filesLaunchingByType(codeByFile) {
    return Object.entries(codeByFile).filter(([, code]) => code.includes(`${LAUNCH_BY_TYPE_CALL}(`))
        .map(([fileName]) => fileName);
}

test('the shell side never launches by a path\'s type (launch_default_for_uri asks GIO for the type, which reads ' +
    'the path): no shell file outside service/ calls it, and the scan finds one planted; destinations.js reads no ' +
    'path of any kind', () => {
    const shellFiles = shellSideSourceFiles();
    const codeByFile = Object.fromEntries(shellFiles.map(fileName =>
        [fileName, readExtensionFile(fileName).replace(JS_COMMENT_PATTERN, '')]));
    const withOnePlanted = {...codeByFile, 'planted.js': `Gio.AppInfo.${LAUNCH_BY_TYPE_CALL}(uri, context);`};
    const destinationsCode = codeByFile[DESTINATIONS_SOURCE_FILE] ?? '';
    assertEqual({
        scansTheOpener: shellFiles.includes(DESTINATIONS_SOURCE_FILE),
        scansNoServiceFile: shellFiles.some(fileName => fileName.startsWith(`${SERVICE_DIRECTORY_NAME}/`)),
        launchingByType: filesLaunchingByType(codeByFile), planted: filesLaunchingByType(withOnePlanted),
        pathReadsInTheOpener: PATH_READING_NEEDLES.filter(needle => destinationsCode.includes(needle)),
        launchesWithAddresses: destinationsCode.split('.launch_uris([folderUri], launchContext);').length - 1,
    }, {
        scansTheOpener: true, scansNoServiceFile: false, launchingByType: [], planted: ['planted.js'],
        pathReadsInTheOpener: [], launchesWithAddresses: 1,
    });
});

/**
 * @param {Object<string, string>} codeByFile - Each file's code, comments removed, by its path.
 * @returns {string[]} The files that use Gio.DesktopAppInfo, which gjs warns has moved to GioUnix.
 */
function filesUsingMovedDesktopAppInfo(codeByFile) {
    return Object.entries(codeByFile).filter(([, code]) => MOVED_DESKTOP_APP_INFO_PATTERN.test(code))
        .map(([fileName]) => fileName);
}

test('the shell side knows a desktop app by GioUnix.DesktopAppInfo, never Gio.DesktopAppInfo (gjs warns at each ' +
    'shell start that it moved): no shell file outside service/ uses the old one, the scan finds one planted and ' +
    'passes GioUnix\'s own, and this GLib has the class there', () => {
    const codeByFile = Object.fromEntries(shellSideSourceFiles().map(fileName =>
        [fileName, readExtensionFile(fileName).replace(JS_COMMENT_PATTERN, '')]));
    const withPlanted = {
        ...codeByFile,
        'planted.js': `const isDesktopApp = appInfo instanceof ${MOVED_DESKTOP_APP_INFO};`,
        'plantedGioUnix.js': 'const isDesktopApp = appInfo instanceof GioUnix.DesktopAppInfo;',
    };
    assertEqual({
        usingTheMovedClass: filesUsingMovedDesktopAppInfo(codeByFile),
        planted: filesUsingMovedDesktopAppInfo(withPlanted),
        isAClassOnThisGLib: typeof GioUnix.DesktopAppInfo === 'function',
    }, {usingTheMovedClass: [], planted: ['planted.js'], isAClassOnThisGLib: true});
});

/**
 * The Connections tile's click methods, compiled from connectionsTile.js, on a stand-in tile.
 *
 * @returns {{tile: object, shownRows: string[], activations: object[]}} The tile; each row shown, with its id; and
 *     each destination a click handed on.
 */
function connectionsTileStandIn() {
    const shownRows = [];
    const activations = [];
    const swapStyleClass = compiledMethodOf(TILE_BASE_SOURCE_FILE,
        'export function swapStyleClass(actor, oldStyleClass, newStyleClass) {',
        ['actor', 'oldStyleClass', 'newStyleClass'], {});
    const scope = {swapStyleClass, INERT_LINK_STYLE_CLASS: 'inert'};
    const tile = {
        _destinationsByLinkId: new Map(),
        _onDestinationActivated: destination => activations.push(destination),
        _showHoverRow: (hoverRow, lines, rowId) => shownRows.push(`${hoverRow.actor.name} ${rowId}`),
    };
    for (const [declarationLine, parameterNames] of [
        ['_recordDestinations(links) {', ['links']], ['_showLinkRow(slot, link) {', ['slot', 'link']],
        ['_onLinkActivated(linkId) {', ['linkId']],
    ]) {
        const methodName = declarationLine.slice(0, declarationLine.indexOf('('));
        tile[methodName] = compiledMethodOf(CONNECTIONS_TILE_SOURCE_FILE, declarationLine, parameterNames, scope);
    }
    return {tile, shownRows, activations};
}

/**
 * @param {string} name - The row's name.
 * @returns {{slot: object, classChanges: string[]}} A row's slot, and each class added to or removed from it.
 */
function linkSlotStandIn(name) {
    const classChanges = [];
    const actor = {
        name,
        add_style_class_name: className => classChanges.push(`+${className}`),
        remove_style_class_name: className => classChanges.push(`-${className}`),
    };
    return {slot: {hoverRow: {actor}, inertStyleClass: null}, classChanges};
}

test('connectionsTile.js: a link with a destination is shown with its id, so it takes a click and the hand, and a ' +
    'click goes where the link drawn under that id goes, whatever its place; a link with none is shown with no id and ' +
    'the inert class, which keeps it from lighting, set only where that changed; an id gone since goes nowhere', () => {
    const {tile, shownRows, activations} = connectionsTileStandIn();
    const nas = {linkId: 'mount:/mnt/nas', destination: folderDestination('/mnt/nas'), tooltipLines: ['nas']};
    const backup = {linkId: 'mount:/mnt/backup', destination: null, tooltipLines: ['backup']};
    const ssh = {linkId: 'ssh', destination: null, tooltipLines: ['ssh']};
    tile._recordDestinations({
        uplink: {linkId: 'uplink', destination: WIFI_SETTINGS_DESTINATION}, vpn: {linkId: 'vpn', destination: null},
        ssh, mounts: [backup, nas],
    });
    const first = linkSlotStandIn('first row');
    const second = linkSlotStandIn('second row');
    tile._showLinkRow(first.slot, backup);
    tile._showLinkRow(first.slot, ssh);
    tile._showLinkRow(second.slot, nas);
    const classesWhileInert = first.classChanges.splice(0);
    tile._showLinkRow(first.slot, nas);
    for (const linkId of ['mount:/mnt/nas', 'uplink', 'vpn', 'ssh', 'mount:/mnt/backup', 'mount:/mnt/gone'])
        tile._onLinkActivated(linkId);
    assertEqual({
        shownRows, classesWhileInert, classesOnceItGoesSomewhere: first.classChanges,
        secondRowClasses: second.classChanges, activations: activations.map(destination => ({...destination})),
    }, {
        shownRows: [
            'first row null', 'first row null', 'second row mount:/mnt/nas', 'first row mount:/mnt/nas',
        ],
        classesWhileInert: ['+inert'], classesOnceItGoesSomewhere: ['-inert'], secondRowClasses: [],
        activations: [{...folderDestination('/mnt/nas')}, {...WIFI_SETTINGS_DESTINATION}],
    });
});

test('connectionsTile.js: the tile hands the base its click by link id, each render first records where each link ' +
    'goes, and its links are read at each draw with the layout\'s VPN app and the opener\'s names', () => {
    const tileCode = readExtensionFile(CONNECTIONS_TILE_SOURCE_FILE).replace(JS_COMMENT_PATTERN, '');
    assertEqual([
        'onRowActivated: linkId => this._onLinkActivated(linkId),',
        'return {vpnAppId: this._vpnAppIdNow(), openerNameOf: this._openerNameOf};',
        // Inside the record's render, so a frozen tile's reveal reads them too.
        'this._renderLinks(connectionsLinks(network, mounts, this._linkDestinationsNow())))',
    ].map(statement => tileCode.split(statement).length - 1).concat(
        methodBody(tileCode, '_renderLinks(links) {').split('\n')[1].trim()), [
        1, 1, 1, 'this._recordDestinations(links);',
    ]);
});

test('monitorTile.js and monitorPlotMoment.js: the moment\'s time chip says where a click goes only while the tile ' +
    'takes one, asked at each reading, so with no system monitor installed it names no destination', () =>
    assertEqual([
        [MONITOR_TILE_SOURCE_FILE, 'isActivatableNow: () => this._isActivatableNow(),'],
        [MONITOR_PLOT_MOMENT_SOURCE_FILE, 'isActivatable: isActivatableNow(),'],
    ].map(([fileName, statement]) => readExtensionFile(fileName).split(statement).length - 1), [1, 1]));
