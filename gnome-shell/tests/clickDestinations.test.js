// Where a click goes, as pure rules: each part's page of Resources (lib/clickDestinations.js), the lane a height on the
// monitor belongs to (lib/monitorLanes.js), a Heaviest row's words (lib/heaviestTooltip.js), the ink of a tooltip's
// destination (lib/tooltipMarkup.js), and which group a process is in (lib/appGroups.js), held to the one table of
// names the sampler's own naming is held to.
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import * as appGroups from '../extensions/resource-pulse@zvibaratz.github.io/lib/appGroups.js';
import * as clickDestinations from '../extensions/resource-pulse@zvibaratz.github.io/lib/clickDestinations.js';
import {CockpitCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCaptions.js';
import {TOOLTIP_DESTINATION_INK_HEX} from '../extensions/resource-pulse@zvibaratz.github.io/lib/drawingConstants.js';
import {heaviestRowTooltipLines} from '../extensions/resource-pulse@zvibaratz.github.io/lib/heaviestTooltip.js';
import {MachineCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/machineCaptions.js';
import {MonitorForm, monitorGeometry} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorGeometry.js';
import {MonitorLane, monitorLaneAt} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorLanes.js';
import {PlateCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/plateCaptions.js';
import {tooltipMarkup} from '../extensions/resource-pulse@zvibaratz.github.io/lib/tooltipMarkup.js';

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const LEAF_NAMES_FILE_NAME = 'golden/app-groups/leaf-names.json';
/** A pixel inside a box, from its top. */
const INSIDE_PX = 1;

/**
 * @returns {Array<{leafName: string, groupKey: string}>} The control-group names, each with the sampler's group key.
 */
function leafNamesTable() {
    const testsDirectory = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
    const [, tableBytes] = GLib.file_get_contents(GLib.build_filenamev([testsDirectory, LEAF_NAMES_FILE_NAME]));
    return JSON.parse(new TextDecoder().decode(tableBytes));
}

test('clickDestinations: each lane of the monitor opens its page of Resources: CPU and its wait the processor\'s, ' +
    'memory and its wait memory\'s, and the io wait, the agents and what is no lane\'s (the axis) the applications\'',
() =>
    assertEqual(Object.fromEntries([...Object.values(MonitorLane), null].map(lane =>
        [String(lane), clickDestinations.resourcesPageOfLane(lane)])), {
        cpu: 'cpu', memory: 'memory', 'cpu-wait': 'cpu', 'mem-wait': 'memory', 'io-wait': 'applications',
        agents: 'applications', null: 'applications',
    }));

/** Names the app that opens each kind of destination, as the shell would with every one installed. */
const EVERY_APP_INSTALLED = destination => ({
    resources: 'Resources', app: destination.appId === 'org.example.Vpn.desktop' ? 'Example VPN' : 'Settings',
    folder: 'Files',
})[destination.kind];
/** Names none: nothing that opens a destination is installed. */
const NO_APP_INSTALLED = () => null;

/**
 * @param {Array<object|null>} candidates - A part's destinations, in order.
 * @param {function(object): (string|null)} openerNameOf - Names the installed app that opens one.
 * @returns {{destination: object, line: string}|null} Where it goes, with the destination's frozen fields spread.
 */
function reachableOf(candidates, openerNameOf) {
    const reachable = clickDestinations.reachableDestinationOf(candidates, openerNameOf);
    return reachable === null ? null : {destination: {...reachable.destination}, line: reachable.line};
}

test('clickDestinations: of the captions, lit, the three waits and Swapping open a page of Resources, Offline the ' +
    'Wi-Fi settings (Network settings while the uplink is wired), and "Waiting on you" goes to a session; Mount, ' +
    'every Stale and "Checks held" take no click; with no app installed only "Waiting on you" does', () => {
    const captions = [...new Set([
        ...Object.values(MachineCaption), ...Object.values(CockpitCaption), ...Object.values(PlateCaption),
    ])];
    const clickableLines = (uplinkKind, openerNameOf) => Object.fromEntries(captions.flatMap(caption => {
        const destination = clickDestinations.litCaptionDestination(caption, uplinkKind);
        const reachable = clickDestinations.reachableDestinationOf([destination], openerNameOf);
        if (!clickDestinations.isLitCaptionClickable(caption, reachable))
            return [];
        return [[caption, reachable?.line ?? null]];
    }));
    const pagesOf = Object.fromEntries(captions.map(caption =>
        [caption, clickDestinations.litCaptionDestination(caption, 'wifi')?.page]).filter(([, page]) => page));
    assertEqual({
        onWifi: clickableLines('wifi', EVERY_APP_INSTALLED), wired: clickableLines('wired', EVERY_APP_INSTALLED),
        noUplinkKnown: clickableLines(null, EVERY_APP_INSTALLED)[CockpitCaption.OFFLINE],
        noAppInstalled: clickableLines('wifi', NO_APP_INSTALLED), pagesOf,
    }, {
        onWifi: {
            [MachineCaption.CPU_WAIT]: '↗ Resources', [MachineCaption.MEM_WAIT]: '↗ Resources',
            [MachineCaption.IO_WAIT]: '↗ Resources', [MachineCaption.SWAPPING]: '↗ Resources',
            [CockpitCaption.WAITING]: null, [CockpitCaption.OFFLINE]: '↗ Wi-Fi settings',
        },
        wired: {
            [MachineCaption.CPU_WAIT]: '↗ Resources', [MachineCaption.MEM_WAIT]: '↗ Resources',
            [MachineCaption.IO_WAIT]: '↗ Resources', [MachineCaption.SWAPPING]: '↗ Resources',
            [CockpitCaption.WAITING]: null, [CockpitCaption.OFFLINE]: '↗ Network settings',
        },
        noUplinkKnown: '↗ Wi-Fi settings',
        noAppInstalled: {[CockpitCaption.WAITING]: null},
        pagesOf: {
            [MachineCaption.CPU_WAIT]: 'cpu', [MachineCaption.MEM_WAIT]: 'memory',
            [MachineCaption.IO_WAIT]: 'applications', [MachineCaption.SWAPPING]: 'memory',
        },
    });
});

test('clickDestinations: the uplink goes to Wi-Fi settings on a Wi-Fi link, to Network settings on a wired one, ' +
    'Offline with no link to Wi-Fi settings, and any other uplink with no link, or none known, to Network settings; ' +
    'each said in the panel\'s own words', () =>
    assertEqual([
        {kind: 'wifi', connectivity: 'full'}, {kind: 'wifi', connectivity: 'none'},
        {kind: 'wired', connectivity: 'none'}, {kind: 'wired', connectivity: 'full'}, {kind: null, connectivity: 'none'}, {kind: 'none', connectivity: 'none'},
        {kind: null, connectivity: 'full'}, {kind: null, connectivity: null}, null,
    ].map(uplink => reachableOf([clickDestinations.uplinkDestination(uplink)], EVERY_APP_INSTALLED)), [
        ...Array(2).fill({
            destination: {kind: 'app', appId: 'gnome-wifi-panel.desktop', fixedWords: 'Wi-Fi settings'},
            line: '↗ Wi-Fi settings',
        }),
        ...Array(2).fill({
            destination: {kind: 'app', appId: 'gnome-network-panel.desktop', fixedWords: 'Network settings'},
            line: '↗ Network settings',
        }),
        ...Array(2).fill({
            destination: {kind: 'app', appId: 'gnome-wifi-panel.desktop', fixedWords: 'Wi-Fi settings'},
            line: '↗ Wi-Fi settings',
        }),
        ...Array(3).fill({
            destination: {kind: 'app', appId: 'gnome-network-panel.desktop', fixedWords: 'Network settings'},
            line: '↗ Network settings',
        }),
    ]));

test('clickDestinations: the VPN goes to the app the layout names, said by that app\'s own name, where it is ' +
    'installed; with none named, or one not installed, to Network settings; with neither installed, nowhere', () => {
    const vpnOf = (vpnAppId, openerNameOf) =>
        reachableOf(clickDestinations.vpnDestinationCandidates(vpnAppId), openerNameOf);
    const onlySettings = destination => (destination.appId === 'gnome-network-panel.desktop' ? 'Settings' : null);
    const networkSettings = {
        destination: {kind: 'app', appId: 'gnome-network-panel.desktop', fixedWords: 'Network settings'},
        line: '↗ Network settings',
    };
    assertEqual({
        configuredAndInstalled: vpnOf('org.example.Vpn.desktop', EVERY_APP_INSTALLED),
        noneConfigured: vpnOf(null, EVERY_APP_INSTALLED),
        configuredNotInstalled: vpnOf('org.example.Vpn.desktop', onlySettings),
        nothingInstalled: vpnOf('org.example.Vpn.desktop', NO_APP_INSTALLED),
    }, {
        configuredAndInstalled: {
            destination: {kind: 'app', appId: 'org.example.Vpn.desktop', fixedWords: null}, line: '↗ Example VPN',
        },
        noneConfigured: networkSettings, configuredNotInstalled: networkSettings, nothingInstalled: null,
    });
});

test('clickDestinations: a mount that answers goes to its folder, said by the name of the app that opens folders; ' +
    'one at fault, and one whose folder no installed app opens, go nowhere', () =>
    assertEqual([
        [{mountPoint: '/mnt/nas share', noSizesReason: null}, EVERY_APP_INSTALLED],
        [{mountPoint: '/mnt/nas', noSizesReason: 'no-answer'}, EVERY_APP_INSTALLED],
        [{mountPoint: '/mnt/nas share', noSizesReason: null}, NO_APP_INSTALLED],
    ].map(([mountRow, openerNameOf]) => reachableOf([clickDestinations.mountDestination(mountRow)], openerNameOf)), [
        {destination: {kind: 'folder', mountPoint: '/mnt/nas share'}, line: '↗ Files'}, null, null,
    ]));

test('clickDestinations: every destination is frozen, Resources is said "Resources" on any page, and a system ' +
    'monitor is openable only while one is installed', () => {
    const destinations = [
        clickDestinations.resourcesDestination('memory'), clickDestinations.appDestination('x.desktop'),
        clickDestinations.folderDestination('/mnt'), clickDestinations.WIFI_SETTINGS_DESTINATION,
        clickDestinations.NETWORK_SETTINGS_DESTINATION,
    ];
    assertEqual({
        frozen: destinations.map(Object.isFrozen),
        resourcesLines: ['cpu', 'processes'].map(page =>
            clickDestinations.destinationLine(clickDestinations.resourcesDestination(page), 'System Monitor')),
        openable: [EVERY_APP_INSTALLED, NO_APP_INSTALLED].map(clickDestinations.isResourcesOpenable),
    }, {
        frozen: [true, true, true, true, true], resourcesLines: ['↗ Resources', '↗ Resources'], openable: [true, false],
    });
});

test('clickDestinations: a check a session queued names that session on its last line, as a destination line ' +
    '(a click shows its pane); with no name known it says "its pane" as a session\'s row does', () =>
    assertEqual([clickDestinations.namedSessionDestinationLine('web-checkout-flow'),
        clickDestinations.namedSessionDestinationLine(null)].map(line =>
        [line, clickDestinations.isDestinationLine(line)]), [['↗ web-checkout-flow', true], ['↗ its pane', true]]));

test('clickDestinations: a group with no window opens Resources where it lists it: an app or a snap under ' +
    'Applications, a service, the containers and the kernel under Processes', () =>
    assertEqual(['app:org.gnome.Calculator', 'snap:slack', 'unit:nightly-backup', 'docker:docker', 'pseudo:kernel']
        .map(clickDestinations.resourcesPageOfGroup),
    ['applications', 'applications', 'processes', 'processes', 'processes']));

for (const form of [MonitorForm.WIDE, MonitorForm.SMALL]) {
    test(`monitorLanes: on the ${form} form each lane is found at the top and the foot of what it draws, on the plot ` +
        'and in the now column, the room above the first track is CPU\'s, and "Waiting on" and the axis are no ' +
        'lane\'s', () => {
        const geometry = monitorGeometry({
            widthPx: 900, heightPx: 560, form, hasPressureHistory: true, hasAgentsTrack: true,
            lineBoxesPx: null, nowColumnWidthPx: 160,
        });
        const laneAt = yPx => monitorLaneAt(geometry, yPx);
        const lanesAtEndsOf = box => [laneAt(box.y), laneAt(box.y + box.height - INSIDE_PX)];
        const agentsLanes = geometry.agentsTrack.isShown ? lanesAtEndsOf(geometry.agentsTrack.stripBox) : null;
        assertEqual({
            above: laneAt(0),
            traces: geometry.tracks.map(track => lanesAtEndsOf(track.traceBox)),
            figures: geometry.tracks.map(track => laneAt(track.figureTopPx)),
            strips: geometry.meterRows.map(meterRow => lanesAtEndsOf(meterRow.stripBox)),
            names: geometry.meterRows.map(meterRow => laneAt(meterRow.nameTopPx)),
            agents: agentsLanes,
            waitingOnLabel: laneAt(geometry.waitingOnLabelTopPx), axis: laneAt(geometry.axisTopPx),
        }, {
            above: 'cpu',
            traces: [['cpu', 'cpu'], ['memory', 'memory']],
            figures: ['cpu', 'memory'],
            strips: [['cpu-wait', 'cpu-wait'], ['mem-wait', 'mem-wait'], ['io-wait', 'io-wait']],
            names: ['cpu-wait', 'mem-wait', 'io-wait'],
            agents: form === MonitorForm.WIDE ? ['agents', 'agents'] : null,
            waitingOnLabel: null, axis: null,
        });
    });
}

test('monitorLanes: before a layout, or at no height, there is no lane', () =>
    assertEqual([monitorLaneAt(null, 10), monitorLaneAt(null, Number.NaN)], [null, null]));

test('appGroups: every name of the shared table gives the sampler\'s own group key', () => {
    const table = leafNamesTable();
    assertEqual(table.map(({leafName}) => appGroups.groupKeyOfLeaf(leafName)), table.map(({groupKey}) => groupKey));
});

test('appGroups: the shared table holds each kind of group a process can be in', () =>
    assertEqual([...new Set(leafNamesTable().map(({groupKey}) => groupKey.split(':')[0]))].sort(),
        ['app', 'docker', 'snap', 'unit']));

test('appGroups: a process\'s group is read from the last part of its unified line, whatever other lines stand ' +
    'before it; a text with no such line, or a process in the hierarchy\'s root, gives none', () =>
    assertEqual([
        '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-google\\x2dchrome-4242.scope\n',
        '1:name=systemd:/a/app-gnome-wrong-1.scope\n0::/user.slice/snap.slack.slack-1.scope\n',
        '0::/system.slice/cron.service\n', '1:name=systemd:/app-gnome-x-1.scope\n', '0::/\n', '',
    ].map(appGroups.groupKeyOfCgroupText), ['app:google-chrome', 'snap:slack', 'unit:cron', null, null, null]));

test('heaviestTooltip: a row says its app\'s whole name, its readings in both rankings (or in the one that lists ' +
    'it), that it has no window where it has none, and where a click goes; neither while that is not known; with no ' +
    'system monitor installed a row with no window names no destination', () => {
    const apps = {
        cpuRanking: [
            {groupKey: 'app:chromium', name: 'Chromium', cpuPercent: 4.2},
            {groupKey: 'unit:nightly-backup-verify', name: 'nightly-backup-verify', cpuPercent: 13},
        ],
        memoryRanking: [
            {groupKey: 'app:chromium', name: 'Chromium', memoryBytes: 3.3 * GIB},
            {groupKey: 'snap:chat', name: 'Chat', memoryBytes: 415 * MIB},
        ],
    };
    const linesOf = (groupKey, name, hasWindow, isResourcesOpenable = true) =>
        heaviestRowTooltipLines({apps, groupKey, name, hasWindow, isResourcesOpenable});
    assertEqual([
        linesOf('app:chromium', 'Chromium', true),
        linesOf('unit:nightly-backup-verify', 'nightly-backup-verify', false),
        linesOf('snap:chat', 'Chat', false), linesOf('snap:chat', 'Chat', null),
        heaviestRowTooltipLines({
            apps: {cpuRanking: null, memoryRanking: apps.memoryRanking}, groupKey: 'snap:chat', name: 'Chat',
            hasWindow: true, isResourcesOpenable: true,
        }),
        linesOf('snap:chat', 'Chat', false, false), linesOf('app:chromium', 'Chromium', true, false),
    ], [
        ['Chromium', '4% CPU · 3.3 GiB memory', '↗ its window'],
        ['nightly-backup-verify', '13% CPU · no window', '↗ Resources'],
        ['Chat', '415 MiB memory · no window', '↗ Resources'],
        ['Chat', '415 MiB memory'],
        ['Chat', '415 MiB memory', '↗ its window'],
        ['Chat', '415 MiB memory · no window'],
        ['Chromium', '4% CPU · 3.3 GiB memory', '↗ its window'],
    ]);
});

test('tooltipMarkup: a last line that says where a click goes takes the destination\'s ink, the lines before it ' +
    'escaped in the tooltip\'s own; a tooltip with no such last line needs no markup', () =>
    assertEqual([
        tooltipMarkup(['A & B', '↗ Resources']), tooltipMarkup(['↗ Resources']), tooltipMarkup(['one', 'two']),
        tooltipMarkup([]),
    ], [
        `A &amp; B\n<span foreground="${TOOLTIP_DESTINATION_INK_HEX}">↗ Resources</span>`,
        `<span foreground="${TOOLTIP_DESTINATION_INK_HEX}">↗ Resources</span>`, null, null,
    ]));
