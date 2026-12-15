// Where a click goes, in the shell's modules: opening Resources on a page (resourcesApp.js), a ranked app's window and
// going to it (groupWindows.js), what Heaviest does as the pointer comes to a row (heaviestTile.js), the hand over
// what takes a click (cockpitTileBase.js), the lane a click on the monitor lands on (monitorTile.js), and the ink of a
// tooltip's destination (cockpitTooltip.js). They import St and the Shell, which plain gjs cannot load, so each runs
// from its own text on stand-ins, with the pure modules it calls imported for real.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {compiledMethodOf, exportedFunctionsOf, readExtensionFile} from './shellSourceReading.js';
import * as appGroups from '../extensions/resource-pulse@zvibaratz.github.io/lib/appGroups.js';
import {
    resourcesDestination, resourcesPageOfGroup,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/clickDestinations.js';
import {pickWindowToActivate} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitInteraction.js';
import {RESOURCES_APP_IDS} from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import {describeErrorWithStack} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';
import {heaviestRowTooltipLines} from '../extensions/resource-pulse@zvibaratz.github.io/lib/heaviestTooltip.js';
import {
    TOOLTIP_LINE_SEPARATOR, tooltipMarkup,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/tooltipMarkup.js';

const RESOURCES_APP_ID = 'net.nokyan.Resources.desktop';
const STOPPED = 'stopped';
const RUNNING = 'running';
const HEAVIEST_TILE_SOURCE_FILE = 'heaviestTile.js';
const TILE_BASE_SOURCE_FILE = 'cockpitTileBase.js';
const MONITOR_TILE_SOURCE_FILE = 'monitorTile.js';
const TOOLTIP_SOURCE_FILE = 'cockpitTooltip.js';

/**
 * Opens the system monitor through resourcesApp.js's own functions, on a stand-in shell with one app installed.
 *
 * @param {object} options - The app and the click.
 * @param {string|null} options.appId - The app's desktop id; null for none installed.
 * @param {string} [options.state] - Its state.
 * @param {string|null} [options.page] - The page asked for.
 * @param {number} [options.clickTimeMs] - The click's time, where the caller hands it.
 * @param {boolean} [options.isLaunchFailing] - Whether its command line does not run.
 * @returns {string[]} What was done, in order.
 */
function callsOfOpening({appId, state = STOPPED, page = null, clickTimeMs, isLaunchFailing = false}) {
    const calls = [];
    let isNotifyingOfStartup = null;
    const app = {
        get_app_info: () => ({get_commandline: () => 'resources'}), get_id: () => appId, get_name: () => 'Resources',
        get_state: () => state,
        activate_full: (workspaceIndex, timestamp) => calls.push(`activate (${workspaceIndex}, ${timestamp})`),
    };
    const launchedAppInfo = (commandLine, _appName, flags) => ({
        launch: (files, context) => {
            if (isLaunchFailing)
                throw new GLib.Error(GLib.spawn_error_quark(), GLib.SpawnError.NOENT, 'no such file');
            calls.push(`run "${commandLine}" in ${context}`);
            isNotifyingOfStartup = flags === Gio.AppInfoCreateFlags.SUPPORTS_STARTUP_NOTIFICATION;
            return true;
        },
    });
    const {openResourcesApp} = exportedFunctionsOf('resourcesApp.js', {
        GLib, RESOURCES_APP_IDS,
        Gio: {
            AppInfo: {create_from_commandline: launchedAppInfo}, AppInfoCreateFlags: Gio.AppInfoCreateFlags,
        },
        Shell: {
            AppSystem: {get_default: () => ({lookup_app: lookedUpId => (lookedUpId === appId ? app : null)})},
            AppState: {STOPPED},
        },
        Main: {overview: {hide: () => calls.push('leave the overview')}},
        global: {
            create_app_launch_context: (timestamp, workspaceIndex) =>
                `the shell's launch context (${timestamp}, ${workspaceIndex})`,
        },
    });
    openResourcesApp(page, clickTimeMs);
    return isNotifyingOfStartup === null ? calls : [...calls, `notifying of startup: ${isNotifyingOfStartup}`];
}

test('resourcesApp.js: Resources starts on the page asked for by its own command line, in the shell\'s launch ' +
    'context; running already, asked for no page, or with a command line that does not run, it is activated as an ' +
    'app is; another system monitor is never given the option; a click ' +
    'handed with its time keeps it; with none installed nothing happens', () => {
    const otherAppId = RESOURCES_APP_IDS.find(appId => appId !== RESOURCES_APP_ID);
    assertEqual({
        onAPage: callsOfOpening({appId: RESOURCES_APP_ID, page: 'memory'}),
        running: callsOfOpening({appId: RESOURCES_APP_ID, page: 'memory', state: RUNNING}),
        noPage: callsOfOpening({appId: RESOURCES_APP_ID}),
        startedAfterTheClick: callsOfOpening({appId: RESOURCES_APP_ID, page: 'memory', clickTimeMs: 4200})[0],
        broughtForwardAfterTheClick:
            callsOfOpening({appId: RESOURCES_APP_ID, page: 'memory', state: RUNNING, clickTimeMs: 4200})[0],
        failing: callsOfOpening({appId: RESOURCES_APP_ID, page: 'cpu', isLaunchFailing: true}),
        otherMonitor: callsOfOpening({appId: otherAppId, page: 'cpu'}),
        noneInstalled: callsOfOpening({appId: null, page: 'cpu'}),
    }, {
        onAPage: [
            'run "resources --open-tab-id memory" in the shell\'s launch context (0, -1)', 'leave the overview',
            'notifying of startup: true',
        ],
        running: ['activate (-1, 0)', 'leave the overview'], noPage: ['activate (-1, 0)', 'leave the overview'],
        startedAfterTheClick: 'run "resources --open-tab-id memory" in the shell\'s launch context (4200, -1)',
        broughtForwardAfterTheClick: 'activate (-1, 4200)',
        failing: ['activate (-1, 0)', 'leave the overview'],
        otherMonitor: ['activate (-1, 0)', 'leave the overview'],
        noneInstalled: [],
    });
});

/** The time of the click a stand-in shell handles, and what it knows with no event being handled. */
const CLICK_TIME_MS = 4200;
const NO_EVENT_TIME_MS = 0;
/** Window types as Mutter names them, for the stand-in windows. */
const WINDOW_TYPE = Object.freeze({NORMAL: 'normal', DIALOG: 'dialog', UTILITY: 'utility'});

/**
 * groupWindows.js on a stand-in shell: the apps it knows with their windows, and the windows open, each with the
 * control group of the process that owns it, read asynchronously.
 *
 * @param {object} shell - What the shell holds.
 * @param {Object<string, object[]>} [shell.windowsByAppId] - Each known app's windows, the one used last first.
 * @param {Array<{name: string, pid: number, cgroupLeaf: string|null}>} [shell.openWindows] - The windows open, bottom
 *     first; a null leaf for a process gone. A change made while the groups are read is seen after it.
 * @param {Error|null} [shell.appLookupError] - What looking an app up throws.
 * @returns {{hasWindowOfGroup: Function, goToGroup: Function, calls: string[], readPaths: string[],
 *     loggedContexts: string[], activationTimesMs: number[]}} Its functions, given the error log; what a click did,
 *     the files read, each failure's context, and the time handed to each activation.
 */
function groupWindowsOn({windowsByAppId = {}, openWindows = [], appLookupError = null}) {
    const calls = [];
    const readPaths = [];
    const loggedContexts = [];
    const activationTimesMs = [];
    let eventTimeMs = NO_EVENT_TIME_MS;
    const errorLog = {log: (_line, context) => loggedContexts.push(context)};
    const cgroupFileAt = path => ({
        load_contents_async: (_cancellable, onLoaded) => {
            readPaths.push(path);
            Promise.resolve().then(() => onLoaded(null, 'the result'));
        },
        load_contents_finish: () => {
            const owner = openWindows.find(({pid}) => path === `/proc/${pid}/cgroup`);
            if ((owner?.cgroupLeaf ?? null) === null)
                throw new GLib.Error(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND, 'no such process');
            return [true, new TextEncoder().encode(`0::/user.slice/${owner.cgroupLeaf}\n`)];
        },
    });
    const {isTaskbarWindow} = exportedFunctionsOf('activatableWindows.js', {Meta: {WindowType: WINDOW_TYPE}});
    const {hasWindowOfGroup, goToGroup} = exportedFunctionsOf('groupWindows.js', {
        ...appGroups, resourcesDestination, resourcesPageOfGroup, pickWindowToActivate, isTaskbarWindow,
        describeErrorWithStack,
        GLib: {Error: GLib.Error}, Gio: {File: {new_for_path: cgroupFileAt}},
        Shell: {
            AppSystem: {
                get_default: () => ({
                    lookup_app: appId => {
                        if (appLookupError !== null)
                            throw appLookupError;
                        return appId in windowsByAppId ? {get_windows: () => windowsByAppId[appId]} : null;
                    },
                }),
            },
        },
        Main: {
            activateWindow: (metaWindow, timestamp) => {
                calls.push(`bring ${metaWindow.name} forward`);
                activationTimesMs.push(timestamp);
            },
        },
        global: {get_current_time: () => eventTimeMs},
        activatableWindowsByStacking: () => ({
            metaWindows: [...openWindows],
            windows: openWindows.map(({pid}, stackIndex) =>
                ({pid, stackIndex, isOnActiveWorkspace: true, isMinimized: false})),
        }),
    });
    // The opener's half (destinations.js), which a click with no window hands Resources to.
    const openDestination = (destination, timestamp) => {
        calls.push(`open ${destination.kind} on ${destination.page}`);
        activationTimesMs.push(timestamp);
    };
    return {
        activationTimesMs, calls, readPaths, loggedContexts,
        hasWindowOfGroup: groupKey => hasWindowOfGroup(groupKey, errorLog),
        goToGroup: groupKey => {
            // As the shell does: the event's time is known only until its handler returns.
            eventTimeMs = CLICK_TIME_MS;
            const going = goToGroup(groupKey, errorLog, openDestination);
            eventTimeMs = NO_EVENT_TIME_MS;
            return going;
        },
    };
}

/**
 * @param {string} name - The window's name.
 * @param {object} [window] - What it is.
 * @param {string} [window.type] - Its WINDOW_TYPE.
 * @param {boolean} [window.isOutOfTaskbar] - Whether it is kept out of the taskbar.
 * @returns {object} A stand-in for an app's Meta.Window.
 */
function appWindow(name, {type = WINDOW_TYPE.NORMAL, isOutOfTaskbar = false} = {}) {
    return {name, get_window_type: () => type, skip_taskbar: isOutOfTaskbar};
}

test('groupWindows.js: a click on an app\'s row brings forward the window the shell\'s app of that id used last, its ' +
    'helper windows passed over and no control group read', async () => {
    const {goToGroup, calls, readPaths} = groupWindowsOn({
        windowsByAppId: {
            'org.example.Editor.desktop': [
                appWindow('a palette', {type: WINDOW_TYPE.UTILITY}), appWindow('a helper', {isOutOfTaskbar: true}),
                appWindow('the last used'), appWindow('another'),
            ],
        },
        openWindows: [{name: 'another', pid: 7, cgroupLeaf: 'app-org.example.Editor-7.scope'}],
    });
    await goToGroup('app:org.example.Editor');
    assertEqual({calls, readPaths}, {calls: ['bring the last used forward'], readPaths: []});
});

test('groupWindows.js: an app the shell does not know by that id, one it knows with no window, a snap, and an app ' +
    'that runs as a service go to the topmost window whose process is in the group; a window of no known process and ' +
    'one whose process is gone are passed over, and each process is read once', async () => {
    const openWindows = [
        {name: 'a browser below', pid: 11, cgroupLeaf: 'app-gnome-browser-11.scope'},
        {name: 'a browser above', pid: 12, cgroupLeaf: 'app-gnome-browser-11.scope'},
        {name: 'a chat', pid: 13, cgroupLeaf: 'snap.chat.chat-1f.scope'},
        {name: 'an editor', pid: 14, cgroupLeaf: 'app-gnome-editor-14.scope'},
        {name: 'a terminal', pid: 16, cgroupLeaf: 'terminal-server.service'},
        {name: 'a second terminal', pid: 16, cgroupLeaf: 'terminal-server.service'},
        {name: 'no process', pid: 0, cgroupLeaf: null}, {name: 'gone', pid: 15, cgroupLeaf: null},
    ];
    const {goToGroup, calls, readPaths} = groupWindowsOn({windowsByAppId: {'editor.desktop': []}, openWindows});
    await goToGroup('app:browser');
    const readForOneClick = readPaths.splice(0);
    for (const groupKey of ['snap:chat', 'app:editor', 'unit:terminal-server'])
        await goToGroup(groupKey);
    assertEqual({calls, readForOneClick}, {
        calls: [
            'bring a browser above forward', 'bring a chat forward', 'bring an editor forward',
            'bring a second terminal forward',
        ],
        readForOneClick: [11, 12, 13, 14, 16, 15].map(pid => `/proc/${pid}/cgroup`),
    });
});

test('groupWindows.js: with no window an app\'s row hands the opener Resources on its applications, and a ' +
    'service\'s, the containers\' and the kernel\'s on its processes', async () => {
    const {goToGroup, hasWindowOfGroup, calls} = groupWindowsOn({
        openWindows: [{name: 'a terminal', pid: 21, cgroupLeaf: 'terminal-server.service'}],
    });
    for (const groupKey of ['app:background.Sync', 'unit:nightly-backup', 'docker:docker', 'pseudo:kernel'])
        await goToGroup(groupKey);
    assertEqual({
        calls, hasWindow: [await hasWindowOfGroup('unit:terminal-server'), await hasWindowOfGroup('pseudo:kernel')],
    }, {
        calls: [
            'open resources on applications', 'open resources on processes', 'open resources on processes',
            'open resources on processes',
        ],
        hasWindow: [true, false],
    });
});

test('groupWindows.js: a window that closed while the groups were read is never brought forward: the windows are ' +
    'read again after them', async () => {
    const openWindows = [
        {name: 'still open', pid: 31, cgroupLeaf: 'snap.chat.chat-1f.scope'},
        {name: 'closing', pid: 31, cgroupLeaf: 'snap.chat.chat-1f.scope'},
    ];
    const {goToGroup, calls} = groupWindowsOn({openWindows});
    const going = goToGroup('snap:chat');
    openWindows.pop();
    await going;
    assertEqual(calls, ['bring still open forward']);
});

test('groupWindows.js: the click\'s time goes with it past the lookup, to the window brought forward and to ' +
    'Resources, since the shell only marks a window as ready when it is asked for at no known time', async () => {
    const {goToGroup, activationTimesMs} = groupWindowsOn({
        openWindows: [{name: 'a chat', pid: 13, cgroupLeaf: 'snap.chat.chat-1f.scope'}],
    });
    await goToGroup('snap:chat');
    await goToGroup('unit:nightly-backup');
    assertEqual(activationTimesMs, [CLICK_TIME_MS, CLICK_TIME_MS]);
});

test('groupWindows.js: a lookup that throws goes to the error log by its own context, and never to the hover or the ' +
    'click that asked', async () => {
    const {goToGroup, hasWindowOfGroup, calls, loggedContexts} =
        groupWindowsOn({appLookupError: new TypeError('no app system')});
    const hasWindow = await hasWindowOfGroup('app:editor');
    await goToGroup('app:editor');
    assertEqual({hasWindow, calls, loggedContexts}, {
        hasWindow: false, calls: [],
        loggedContexts: [
            'could not look for the window of a Heaviest row\'s app', 'could not go to a Heaviest row\'s app',
        ],
    });
});

/**
 * A Heaviest tile's hover methods on a stand-in with two rows a ranking, and the questions it asks of its maker.
 *
 * @returns {{tile: object, slots: object, askedGroups: string[], refreshedRows: string[],
 *     litRows: function(): string[],
 *     hover: function(object, boolean): void}} The tile; its slots by name; each group asked for a window; the
 *     rows whose lines were built again; the rows lit
 *     as a counterpart; and what moves the pointer.
 */
function heaviestTileStandIn({isResourcesOpenable = true, hasWindow = true} = {}) {
    const askedGroups = [];
    const refreshedRows = [];
    const slotShowing = (slotName, groupKey, name) => {
        const styleClasses = new Set();
        const actor = {
            slotName, hover: false, styleClasses,
            add_style_class_name: className => styleClasses.add(className),
            remove_style_class_name: className => styleClasses.delete(className),
        };
        return {hoverRow: {actor}, row: {groupKey, name}};
    };
    const slots = {
        cpuFirst: slotShowing('cpuFirst', 'app:editor', 'Editor'),
        cpuSecond: slotShowing('cpuSecond', 'unit:backup', 'backup'),
        memoryFirst: slotShowing('memoryFirst', 'app:browser', 'Browser'),
        memorySecond: slotShowing('memorySecond', 'app:editor', 'Editor'),
    };
    const tile = {
        _isDestroyed: false, _hoveredSlot: null, _counterpartSlot: null, _hoveredGroup: null,
        _drawnApps: {cpuRanking: [{groupKey: 'app:editor', name: 'Editor', cpuPercent: 4}], memoryRanking: []},
        _cpuColumn: {rowSlots: [slots.cpuFirst, slots.cpuSecond]},
        _memoryColumn: {rowSlots: [slots.memoryFirst, slots.memorySecond]},
        _hasWindowOfGroup: groupKey => {
            askedGroups.push(groupKey);
            return Promise.resolve(hasWindow);
        },
        _isResourcesOpenableNow: () => isResourcesOpenable,
        _setRowId: (hoverRow, rowId) => {
            hoverRow.rowId = rowId;
        },
        _refreshHoveredRow: ({actor}) => refreshedRows.push(actor.slotName),
    };
    const scope = {heaviestRowTooltipLines, COUNTERPART_ROW_STYLE_CLASS: 'counterpart'};
    for (const [declarationLine, parameterNames] of [
        ['_rowTooltipLinesNow({row}) {', ['{row}']], ['async _lookForWindowOf(hoveredGroup) {', ['hoveredGroup']],
        ['_onSlotHoverChanged(rowSlot) {', ['rowSlot']],
        ['_lightCounterpart() {', []], ['_counterpartOfHoveredSlot() {', []], ['_rowIdOf(row) {', ['row']],
    ]) {
        const [methodName] = declarationLine.replace('async ', '').split('(');
        tile[methodName] = compiledMethodOf(HEAVIEST_TILE_SOURCE_FILE, declarationLine, parameterNames, scope);
    }
    return {
        tile, slots, askedGroups, refreshedRows,
        litRows: () => Object.values(slots).map(({hoverRow}) => hoverRow.actor)
            .filter(({styleClasses}) => styleClasses.has('counterpart')).map(({slotName}) => slotName),
        hover: (rowSlot, isHovered) => {
            rowSlot.hoverRow.actor.hover = isHovered;
            tile._onSlotHoverChanged(rowSlot);
        },
    };
}

test('heaviestTile.js: the pointer on a row lights its app\'s row in the other ranking, if that shows it, until it ' +
    'leaves; rows that move under a still pointer move the light with them', () => {
    const {tile, slots, litRows, hover} = heaviestTileStandIn();
    hover(slots.cpuFirst, true);
    const onTheEditor = litRows();
    slots.memoryFirst.row = {groupKey: 'app:editor', name: 'Editor'};
    slots.memorySecond.row = null;
    tile._lightCounterpart();
    const afterTheRowsMoved = litRows();
    hover(slots.cpuFirst, false);
    const afterTheLeave = litRows();
    hover(slots.cpuSecond, true);
    assertEqual({onTheEditor, afterTheRowsMoved, afterTheLeave, onAnAppInOneRanking: litRows()}, {
        onTheEditor: ['memorySecond'], afterTheRowsMoved: ['memoryFirst'], afterTheLeave: [], onAnAppInOneRanking: [],
    });
});

test('heaviestTile.js: whether a row\'s app has a window is asked once while the pointer stays on that app, however ' +
    'many Samples refresh its tooltip, again for another app under it, and again at the next hover; the answer is ' +
    'shown as it comes, unless the pointer is gone from the app by then; a slot with no row says nothing and asks ' +
    'nothing', async () => {
    const {tile, slots, askedGroups, refreshedRows, hover} = heaviestTileStandIn();
    const linesBeforeTheAnswer = tile._rowTooltipLinesNow(slots.cpuFirst);
    hover(slots.cpuFirst, true);
    await Promise.resolve();
    await Promise.resolve();
    const refreshedByTheAnswer = refreshedRows.splice(0);
    const linesAfterTheAnswer = tile._rowTooltipLinesNow(slots.cpuFirst);
    tile._lookForWindowOf({groupKey: 'app:gone by then', hasWindow: null});
    await Promise.resolve();
    await Promise.resolve();
    const refreshedByALateAnswer = refreshedRows.splice(0);
    askedGroups.pop();
    const askedOnOneApp = askedGroups.splice(0);
    slots.cpuFirst.row = {groupKey: 'app:browser', name: 'Browser'};
    tile._rowTooltipLinesNow(slots.cpuFirst);
    const askedAsTheRowChanged = askedGroups.splice(0);
    hover(slots.cpuFirst, false);
    await Promise.resolve();
    await Promise.resolve();
    const refreshedAfterTheLeave = refreshedRows.splice(0);
    tile._rowTooltipLinesNow(slots.cpuFirst);
    const askedAtTheNextHover = askedGroups.splice(0);
    const linesOfAnEmptySlot = tile._rowTooltipLinesNow({row: null});
    assertEqual({
        linesBeforeTheAnswer, refreshedByTheAnswer, linesAfterTheAnswer, refreshedByALateAnswer, askedOnOneApp,
        askedAsTheRowChanged,
        refreshedAfterTheLeave, askedAtTheNextHover, linesOfAnEmptySlot, askedGroups,
    }, {
        linesBeforeTheAnswer: ['Editor', '4% CPU'], refreshedByTheAnswer: ['cpuFirst'],
        linesAfterTheAnswer: ['Editor', '4% CPU', '↗ its window'], refreshedByALateAnswer: [],
        askedOnOneApp: ['app:editor'],
        askedAsTheRowChanged: ['app:browser'], refreshedAfterTheLeave: [], askedAtTheNextHover: ['app:browser'],
        linesOfAnEmptySlot: [], askedGroups: [],
    });
});

test('heaviestTile.js: with no system monitor installed a row takes a click, and shows the hand, only once its ' +
    'app\'s window is found under the pointer, until the pointer leaves it, in either ranking, and one with no ' +
    'window names no destination; with one installed every row takes a click', async () => {
    const rowIdsAndLines = async ({isResourcesOpenable, hasWindow}) => {
        const {tile, slots, hover} = heaviestTileStandIn({isResourcesOpenable, hasWindow});
        const rowIdBeforeTheAnswer = tile._rowIdOf(slots.cpuFirst.row);
        tile._rowTooltipLinesNow(slots.cpuFirst);
        hover(slots.cpuFirst, true);
        await Promise.resolve();
        await Promise.resolve();
        const rowIdAfterTheAnswer = slots.cpuFirst.hoverRow.rowId ?? null;
        const linesAfterTheAnswer = tile._rowTooltipLinesNow(slots.cpuFirst);
        // A redraw while the row is hovered gives the same app's row in the other ranking the same id.
        slots.memorySecond.hoverRow.rowId = rowIdAfterTheAnswer;
        hover(slots.cpuFirst, false);
        return {
            rowIdBeforeTheAnswer, rowIdAfterTheAnswer, linesAfterTheAnswer,
            rowIdAfterTheLeave: slots.cpuFirst.hoverRow.rowId ?? null,
            otherRankingRowIdAfterTheLeave: slots.memorySecond.hoverRow.rowId ?? null,
        };
    };
    assertEqual({
        noMonitorWithAWindow: await rowIdsAndLines({isResourcesOpenable: false, hasWindow: true}),
        noMonitorNoWindow: await rowIdsAndLines({isResourcesOpenable: false, hasWindow: false}),
        aMonitorNoWindow: await rowIdsAndLines({isResourcesOpenable: true, hasWindow: false}),
    }, {
        noMonitorWithAWindow: {
            rowIdBeforeTheAnswer: null, rowIdAfterTheAnswer: 'app:editor',
            linesAfterTheAnswer: ['Editor', '4% CPU', '↗ its window'], rowIdAfterTheLeave: null,
            otherRankingRowIdAfterTheLeave: null,
        },
        noMonitorNoWindow: {
            rowIdBeforeTheAnswer: null, rowIdAfterTheAnswer: null,
            linesAfterTheAnswer: ['Editor', '4% CPU · no window'], rowIdAfterTheLeave: null,
            otherRankingRowIdAfterTheLeave: null,
        },
        aMonitorNoWindow: {
            rowIdBeforeTheAnswer: 'app:editor', rowIdAfterTheAnswer: 'app:editor',
            linesAfterTheAnswer: ['Editor', '4% CPU · no window', '↗ Resources'], rowIdAfterTheLeave: 'app:editor',
            otherRankingRowIdAfterTheLeave: 'app:editor',
        },
    });
});

test('heaviestTile.js: each row drawn takes its group\'s key as what a click on it goes to, with its lines built ' +
    'again where it is hovered, and a slot with no row is hidden and forgets its app; new rows under a hovered one ' +
    'move its counterpart\'s light', () => {
    const calls = [];
    const slotNamed = slotName => ({hoverRow: {slotName, tooltipLines: ['as shown']}, row: {groupKey: 'app:old'}});
    const column = {rowSlots: [slotNamed('first'), slotNamed('second')]};
    const scope = {setLabelText: () => {}, heaviestRankingRows: () => ({byCpu: [], byMemory: []})};
    const tile = {
        _cpuColumn: column, _memoryColumn: {rowSlots: []}, _rankingRowCount: 2, _hoveredSlot: column.rowSlots[0],
        _hoveredGroup: null, _isResourcesOpenableNow: () => true,
        _rowIdOf: compiledMethodOf(HEAVIEST_TILE_SOURCE_FILE, '_rowIdOf(row) {', ['row'], {}),
        _setDataShown: () => {}, _showBar: () => {}, _lightCounterpart: () => calls.push('light the counterpart'),
        _hideHoverRow: ({slotName}) => calls.push(`hide ${slotName}`),
        _showHoverRow: ({slotName}, lines, rowId) => calls.push(`show ${slotName} (${lines.join()}) for ${rowId}`),
        _refreshHoveredRow: ({slotName}) => calls.push(`refresh ${slotName}`),
    };
    compiledMethodOf(HEAVIEST_TILE_SOURCE_FILE, '_showRanking(column, rows) {', ['column', 'rows'], scope)
        .call(tile, column, [{groupKey: 'app:editor', name: 'Editor', valueText: '4%', barFraction: 1}]);
    const drawnKeys = column.rowSlots.map(({row}) => row?.groupKey ?? null);
    const ofTheRows = calls.splice(0);
    const renderRankings = compiledMethodOf(HEAVIEST_TILE_SOURCE_FILE, '_renderRankings(apps) {', ['apps'], scope);
    tile._showRanking = () => calls.push('show a ranking');
    renderRankings.call(tile, 'the scan');
    tile._hoveredSlot = null;
    renderRankings.call(tile, 'the next scan');
    assertEqual({drawnKeys, ofTheRows, ofTheRenders: calls, drawnApps: tile._drawnApps}, {
        drawnKeys: ['app:editor', null],
        ofTheRows: ['show first (as shown) for app:editor', 'refresh first', 'hide second'],
        ofTheRenders: [
            'show a ranking', 'show a ranking', 'light the counterpart', 'show a ranking', 'show a ranking',
        ],
        drawnApps: 'the next scan',
    });
});

test('heaviestTile.js: each slot is built with the builder of its tooltip\'s lines and follows its own hover, and ' +
    'the tile hands the base what its maker does with a click', () => {
    const tileSource = readExtensionFile(HEAVIEST_TILE_SOURCE_FILE);
    assertEqual([
        'this._setTooltipLinesWhenHovered(hoverRow, () => this._rowTooltipLinesNow(rowSlot));',
        "rowActor.connect('notify::hover', () => this._onSlotHoverChanged(rowSlot));",
        'onRowActivated: onGroupActivated,',
    ].map(statement => tileSource.split(statement).length - 1), [1, 1, 1]);
});

test('cockpitTileBase.js: a row shows a hand while it has an id and its tile takes its rows\' clicks, set only where ' +
    'that changed; a row with no id, as a connection\'s, and one of a tile that takes no click never do', () => {
    const cursorsSet = [];
    const Clutter = {CursorType: {POINTER: 'hand', INHERIT: 'inherited'}};
    const setHandCursor = compiledMethodOf(TILE_BASE_SOURCE_FILE, 'export function setHandCursor(actor, isClickable) {',
        ['actor', 'isClickable'], {Clutter});
    const followRowClickable = compiledMethodOf(TILE_BASE_SOURCE_FILE, '_followRowClickable(hoverRow) {', ['hoverRow'],
        {setHandCursor});
    const cursorsOver = (rowIds, onRowActivated) => {
        const actor = {
            set cursor_type(cursorType) {
                cursorsSet.push(cursorType);
            },
        };
        const hoverRow = {actor, rowId: null, rowAction: null, isClickable: false};
        for (const rowId of rowIds) {
            hoverRow.rowId = rowId;
            followRowClickable.call({_onRowActivated: onRowActivated}, hoverRow);
        }
        return cursorsSet.splice(0);
    };
    assertEqual({
        clickable: cursorsOver(['app:a', 'app:b', null], () => {}), noId: cursorsOver([null, null], () => {}),
        noClick: cursorsOver(['app:a'], null),
    }, {clickable: ['hand', 'inherited'], noId: [], noClick: []});
});

test('monitorTile.js: a click\'s lane is read from its height on the tile, the stage\'s place taken through the ' +
    'tile\'s transform; with no place on the tile it has none', () => {
    const heightsAsked = [];
    const laneOfEvent = compiledMethodOf(MONITOR_TILE_SOURCE_FILE, '_laneOfEvent(event) {', ['event'], {
        monitorLaneAt: (geometry, yPx) => {
            heightsAsked.push([geometry, yPx]);
            return 'memory';
        },
    });
    const laneOn = isTransformed => laneOfEvent.call({
        _monitorLayout: {geometry: () => 'the geometry'},
        transform_stage_point: (xPx, yPx) => [isTransformed, xPx - 100, yPx - 40],
    }, {get_coords: () => [130, 240]});
    assertEqual({onTheTile: laneOn(true), off: laneOn(false), heightsAsked},
        {onTheTile: 'memory', off: null, heightsAsked: [['the geometry', 200]]});
});

test('cockpitTooltip.js: the lines are set as plain text, then as markup only where the last says where a click ' +
    'goes, so no line of a name is ever read as markup; the words shown already are set again by nothing', () => {
    const wordsSet = [];
    let shownText = '';
    const label = {
        get text() {
            return shownText;
        },
        set text(text) {
            shownText = text;
            wordsSet.push(['text', text]);
        },
        clutter_text: {set_markup: markup => wordsSet.push(['markup', markup])},
    };
    const showLines = compiledMethodOf(TOOLTIP_SOURCE_FILE, '_showLines() {', [],
        {tooltipMarkup, TOOLTIP_LINE_SEPARATOR});
    for (const lines of [['a <b>', 'two'], ['a <b>', '↗ Resources'], ['a <b>', '↗ Resources']])
        showLines.call({_label: label, _lines: lines});
    assertEqual(wordsSet, [
        ['text', 'a <b>\ntwo'], ['text', 'a <b>\n↗ Resources'],
        ['markup', tooltipMarkup(['a <b>', '↗ Resources'])],
    ]);
});
