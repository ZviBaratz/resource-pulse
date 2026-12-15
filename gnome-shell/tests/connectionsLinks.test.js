// lib/connectionsLinks.js: what each link of the Connections tile says, in which ink, and the mounts' order, from
// synthetic network and mounts sources as the reader gives them.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as connectionsLinks from '../extensions/resource-pulse@zvibaratz.github.io/lib/connectionsLinks.js';
import {connectionsRows} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitFormat.js';
import {
    CONNECTIVITY_STATES, MOUNT_NO_SIZES_REASONS,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';

const GIBIBYTE_BYTES = 1024 * 1024 * 1024;
const {PRIMARY, QUIET, UP, DOWN, CAUTION} = connectionsLinks.LinkInk;

/**
 * @param {object} [fields] - The network source's fields that differ from a wired link reaching the internet, the VPN
 *     down and two SSH masters.
 * @returns {object} A network source.
 */
function network(fields = {}) {
    return {
        sampledAtUsec: 1, intervalSeconds: 10,
        uplink: {kind: 'wired', connectivity: 'full', wifiEnabled: true},
        vpn: {isUp: false, interfaceName: null},
        sshMasterCount: 2,
        ...fields,
    };
}

/**
 * @param {object} fields - The fields that differ from a network share with both sizes.
 * @returns {object} A mount row.
 */
function mount(fields) {
    return {
        mountPoint: `/mnt/${fields.label}`, kind: 'network', filesystemType: 'nfs4', freeBytes: 212 * GIBIBYTE_BYTES,
        totalBytes: 500 * GIBIBYTE_BYTES, noSizesReason: null, ...fields,
    };
}

/**
 * @param {Array<object>} rows - The mounts' rows, as published.
 * @returns {object} A mounts source.
 */
function mounts(rows) {
    return {sampledAtUsec: 1, intervalSeconds: 30, rows};
}

/**
 * @param {object} link - A link.
 * @returns {Array<*>} Its name, its two details, and its icon's, its name's in the list and its detail's inks.
 */
function words(link) {
    return [link.name, link.listDetail, link.lineDetail, link.iconInk, link.listNameInk, link.detailInk];
}

/** What a link carries, every field read by the tile. */
const LINK_FIELDS = [
    'destination', 'detailInk', 'iconInk', 'iconName', 'lineDetail', 'lineNameInk', 'linkId', 'listDetail',
    'listNameInk', 'name', 'tooltipLines', 'usedFraction',
];

/** No VPN app named and no app installed: every link's tooltip is the card's alone, and none goes anywhere. */
const NO_APP_DESTINATIONS = {vpnAppId: null, openerNameOf: () => null};
/** The VPN app a layout names, in the rows that follow destinations. */
const VPN_APP_ID = 'org.example.Vpn.desktop';

/**
 * @param {object} networkSource - The network source.
 * @param {object} mountsSource - The mounts source.
 * @param {object} [linkDestinations] - The layout's VPN app and which installed app opens what; none by default.
 * @returns {object} The tile's links.
 */
function linksOf(networkSource, mountsSource, linkDestinations = NO_APP_DESTINATIONS) {
    return connectionsLinks.connectionsLinks(networkSource, mountsSource, linkDestinations);
}

/**
 * Names the app that opens a destination, as the shell would with these installed.
 *
 * @param {{isVpnAppInstalled: boolean, isSettingsInstalled: boolean, isFolderAppInstalled: boolean}} installed -
 *     Which apps are installed.
 * @returns {function(object): (string|null)} The namer.
 */
function openerNameOfInstalled({isVpnAppInstalled, isSettingsInstalled, isFolderAppInstalled}) {
    return destination => {
        if (destination.kind === 'folder')
            return isFolderAppInstalled ? 'Files' : null;
        if (destination.appId === VPN_APP_ID)
            return isVpnAppInstalled ? 'Example VPN' : null;
        return isSettingsInstalled ? 'Settings' : null;
    };
}

/** Every app installed. */
const EVERY_APP = {isVpnAppInstalled: true, isSettingsInstalled: true, isFolderAppInstalled: true};

/**
 * @param {object} link - A link.
 * @returns {{linkId: string, goesTo: string|null, lastLine: string}} Its id, where a click goes (an app's desktop id or
 *     a folder's address, none for null) and its tooltip's last line.
 */
function clickOf(link) {
    const goesTo = link.destination === null ? null : link.destination.appId ?? link.destination.mountPoint;
    return {linkId: link.linkId, goesTo, lastLine: link.tooltipLines.at(-1)};
}

/**
 * @param {object} uplink - The uplink's fields.
 * @returns {Array<*>} The uplink link's words and inks.
 */
function uplinkWords(uplink) {
    return words(linksOf(network({uplink}), mounts([])).uplink);
}

test('connectionsLinks: a wired or Wi-Fi link by every verdict: its kind; limited and portal in plain words; none ' +
    'an amber "no internet", its icon alone in the line', () =>
    assertEqual(['wired', 'wifi'].map(kind => CONNECTIVITY_STATES.map(connectivity =>
        uplinkWords({kind, connectivity, wifiEnabled: true}))), [
        [
            ['Wired', '', '', PRIMARY, PRIMARY, QUIET], ['Wired', 'limited', '', PRIMARY, PRIMARY, QUIET],
            ['Wired', 'portal', '', PRIMARY, PRIMARY, QUIET], ['Wired', 'no internet', '', CAUTION, PRIMARY, CAUTION],
            ['Wired', '', '', PRIMARY, PRIMARY, QUIET],
        ],
        [
            ['Wi-Fi', '', '', PRIMARY, PRIMARY, QUIET], ['Wi-Fi', 'limited', '', PRIMARY, PRIMARY, QUIET],
            ['Wi-Fi', 'portal', '', PRIMARY, PRIMARY, QUIET], ['Wi-Fi', 'no internet', '', CAUTION, PRIMARY, CAUTION],
            ['Wi-Fi', '', '', PRIMARY, PRIMARY, QUIET],
        ],
    ]));

test('connectionsLinks: a wired or Wi-Fi link with no verdict (null) reads its kind alone', () =>
    assertEqual(uplinkWords({kind: 'wifi', connectivity: null, wifiEnabled: true}),
        ['Wi-Fi', '', '', PRIMARY, PRIMARY, QUIET]));

test('connectionsLinks: a wired link with Wi-Fi known to be off says so, unless the internet is out of reach or ' +
    'reached in part (limited and portal win); with Wi-Fi on or unknown it does not; a Wi-Fi link never does', () =>
    assertEqual([
        uplinkWords({kind: 'wired', connectivity: 'full', wifiEnabled: false}),
        uplinkWords({kind: 'wired', connectivity: 'none', wifiEnabled: false}),
        uplinkWords({kind: 'wired', connectivity: 'limited', wifiEnabled: false}),
        uplinkWords({kind: 'wired', connectivity: 'portal', wifiEnabled: false}),
        uplinkWords({kind: 'wired', connectivity: 'full', wifiEnabled: null}),
        uplinkWords({kind: 'wired', connectivity: 'full', wifiEnabled: undefined}),
        uplinkWords({kind: 'wifi', connectivity: 'full', wifiEnabled: false}),
    ], [
        ['Wired', 'Wi-Fi off', '', PRIMARY, PRIMARY, QUIET],
        ['Wired', 'no internet', '', CAUTION, PRIMARY, CAUTION],
        ['Wired', 'limited', '', PRIMARY, PRIMARY, QUIET],
        ['Wired', 'portal', '', PRIMARY, PRIMARY, QUIET],
        ['Wired', '', '', PRIMARY, PRIMARY, QUIET],
        ['Wired', '', '', PRIMARY, PRIMARY, QUIET],
        ['Wi-Fi', '', '', PRIMARY, PRIMARY, QUIET],
    ]));

test('connectionsLinks: no wired or Wi-Fi link (kind none, or none known): "Offline" in amber for a verdict of ' +
    'none, "Online" while reachable, "Uplink unknown" with no verdict', () =>
    assertEqual(['none', null].map(kind => CONNECTIVITY_STATES.concat([null]).map(connectivity =>
        uplinkWords({kind, connectivity, wifiEnabled: null}))), [
        [
            ['Online', '', '', PRIMARY, PRIMARY, QUIET], ['Online', 'limited', '', PRIMARY, PRIMARY, QUIET],
            ['Online', 'portal', '', PRIMARY, PRIMARY, QUIET], ['Offline', '', '', CAUTION, CAUTION, QUIET],
            ['Uplink', 'unknown', '', QUIET, PRIMARY, QUIET], ['Uplink', 'unknown', '', QUIET, PRIMARY, QUIET],
        ],
        [
            ['Online', '', '', PRIMARY, PRIMARY, QUIET], ['Online', 'limited', '', PRIMARY, PRIMARY, QUIET],
            ['Online', 'portal', '', PRIMARY, PRIMARY, QUIET], ['Offline', '', '', CAUTION, CAUTION, QUIET],
            ['Uplink', 'unknown', '', QUIET, PRIMARY, QUIET], ['Uplink', 'unknown', '', QUIET, PRIMARY, QUIET],
        ],
    ]));

test('connectionsLinks: only a verdict of none is a caution, its icon amber, for a Wi-Fi link and with no link',
    () => assertEqual(['wifi', 'none'].map(kind => CONNECTIVITY_STATES.map(connectivity =>
        linksOf(network({uplink: {kind, connectivity, wifiEnabled: true}}), mounts([])).uplink.iconInk)), [
        [PRIMARY, PRIMARY, PRIMARY, CAUTION, PRIMARY], [PRIMARY, PRIMARY, PRIMARY, CAUTION, QUIET],
    ]));

test('connectionsLinks: a name is read by form: in the list "Offline" is amber words; in the line every name is ' +
    'plain, so a caution there is its amber icon alone', () => {
    const uplinks = CONNECTIVITY_STATES.map(connectivity => linksOf(
        network({uplink: {kind: 'none', connectivity, wifiEnabled: null}}), mounts([])).uplink);
    const atFault = linksOf(network(),
        mounts([mount({label: 'nas', freeBytes: null, totalBytes: null, noSizesReason: 'no-answer'})])).mounts[0];
    assertEqual([...uplinks, atFault].map(link => [link.name, link.iconInk, link.listNameInk, link.lineNameInk]), [
        ['Online', PRIMARY, PRIMARY, PRIMARY], ['Online', PRIMARY, PRIMARY, PRIMARY],
        ['Online', PRIMARY, PRIMARY, PRIMARY], ['Offline', CAUTION, CAUTION, PRIMARY],
        ['Uplink', QUIET, PRIMARY, PRIMARY], ['nas', CAUTION, PRIMARY, PRIMARY],
    ]);
});

test('connectionsLinks: every link carries the fields the tile reads and no other', () => {
    const links = linksOf(network(), mounts([mount({label: 'nas'})]));
    assertEqual([links.uplink, links.vpn, links.ssh, ...links.mounts].map(link => Object.keys(link).sort()),
        [0, 1, 2, 3].map(() => LINK_FIELDS));
});

test('connectionsLinks: the VPN: its interface in teal while up ("up" with none named), "down" and "unknown" in ' +
    'grey', () =>
    assertEqual([
        {isUp: true, interfaceName: 'tun0'}, {isUp: true, interfaceName: null}, {isUp: false, interfaceName: null},
        {isUp: null, interfaceName: null},
    ].map(vpn => words(linksOf(network({vpn}), mounts([])).vpn)), [
        ['VPN', 'tun0', 'tun0', UP, PRIMARY, UP], ['VPN', 'up', 'up', UP, PRIMARY, UP],
        ['VPN', 'down', 'down', DOWN, PRIMARY, QUIET], ['VPN', 'unknown', 'unknown', DOWN, PRIMARY, QUIET],
    ]));

test('connectionsLinks: the SSH masters: 0, 1 and many in the list\'s words and the line\'s count; unknown in both',
    () => assertEqual([0, 1, 5, null].map(sshMasterCount =>
        words(linksOf(network({sshMasterCount}), mounts([])).ssh)), [
        ['SSH', '0 masters', '0', PRIMARY, PRIMARY, QUIET], ['SSH', '1 master', '1', PRIMARY, PRIMARY, QUIET],
        ['SSH', '5 masters', '5', PRIMARY, PRIMARY, QUIET], ['SSH', 'unknown', 'unknown', PRIMARY, PRIMARY, QUIET],
    ]));

test('connectionsLinks: a mount at fault reads "no answer" in amber, its icon amber and its bar unknown; the line ' +
    'shows its amber icon alone', () => {
    const [link] = linksOf(network(),
        mounts([mount({label: 'backup', freeBytes: null, totalBytes: null, noSizesReason: 'no-answer'})])).mounts;
    assertEqual([...words(link), link.usedFraction], ['backup', 'no answer', '', CAUTION, PRIMARY, CAUTION, null]);
});

test('connectionsLinks: every reason a mount has no sizes, and none (an older service): only a fault says "no ' +
    'answer"; the others read the label alone, with an unknown bar', () =>
    assertEqual(MOUNT_NO_SIZES_REASONS.concat([null]).map(noSizesReason => {
        const [link] = linksOf(network(),
            mounts([mount({label: 'share', freeBytes: null, totalBytes: null, noSizesReason})])).mounts;
        return [link.listDetail, link.iconInk, link.usedFraction];
    }), [
        ['no answer', CAUTION, null], ['no answer', CAUTION, null], ['', QUIET, null], ['', QUIET, null],
        ['', QUIET, null],
    ]));

test('connectionsLinks: an autofs mount point that does not answer is no fault: its label alone', () => {
    const [link] = linksOf(network(), mounts([mount({
        label: 'auto', filesystemType: 'autofs', freeBytes: null, totalBytes: null, noSizesReason: 'no-answer',
    })])).mounts;
    assertEqual([link.listDetail, link.iconInk], ['', QUIET]);
});

test('connectionsLinks: a mount with sizes: its free space in the list and the line, its used share for its bar, ' +
    'its icon by kind', () => {
    const links = linksOf(network(), mounts([
        mount({label: '/', kind: 'local', freeBytes: 212 * GIBIBYTE_BYTES, totalBytes: 848 * GIBIBYTE_BYTES}),
        mount({label: 'SCRATCH', kind: 'removable'}),
        mount({label: 'nas', kind: 'network'}),
    ])).mounts;
    assertEqual(links.map(link => [...words(link), link.usedFraction, link.iconName]), [
        ['/', '212G free', '212G', QUIET, PRIMARY, QUIET, 0.75, 'drive-harddisk-symbolic'],
        ['SCRATCH', '212G free', '212G', QUIET, PRIMARY, QUIET, 0.576, 'drive-removable-media-symbolic'],
        ['nas', '212G free', '212G', QUIET, PRIMARY, QUIET, 0.576, 'folder-remote-symbolic'],
    ]);
});

test('connectionsLinks: a mount\'s free space is said where its total is not known, or 0, and its bar is then ' +
    'unknown', () =>
    assertEqual([null, 0].map(totalBytes => {
        const [link] = linksOf(network(),
            mounts([mount({label: 'nas', freeBytes: 50 * GIBIBYTE_BYTES, totalBytes})])).mounts;
        return [link.listDetail, link.lineDetail, link.usedFraction];
    }), [['50G free', '50G', null], ['50G free', '50G', null]]));

test('connectionsLinks: a mount\'s used share stays in 0 to 1: more free than its total reads 0, a free space under ' +
    '0 reads 1', () =>
    assertEqual([60, -5].map(freeGibibytes => linksOf(network(), mounts([mount({
        label: 'nas', freeBytes: freeGibibytes * GIBIBYTE_BYTES, totalBytes: 50 * GIBIBYTE_BYTES,
    })])).mounts[0].usedFraction), [0, 1]));

test('connectionsLinks: mounts are listed at fault first, then the local disks, then the rest, each in the order ' +
    'the service published them; two at fault keep theirs', () => {
    const atFault = {freeBytes: null, totalBytes: null, noSizesReason: 'query-failed'};
    const links = linksOf(network(), mounts([
        mount({label: 'usb', kind: 'removable'}),
        mount({label: '/', kind: 'local'}),
        mount({label: 'nas-b', ...atFault}),
        mount({label: '/home', kind: 'local'}),
        mount({label: 'nas-a', ...atFault}),
        mount({label: 'nas-c'}),
    ])).mounts;
    assertEqual(links.map(link => link.name), ['nas-b', 'nas-a', '/', '/home', 'usb', 'nas-c']);
});

test('connectionsLinks: a local disk at fault is listed first and in amber, as any mount at fault', () => {
    const links = linksOf(network(), mounts([
        mount({label: 'nas'}),
        mount({label: '/', kind: 'local', freeBytes: null, totalBytes: null, noSizesReason: 'no-answer'}),
    ])).mounts;
    assertEqual(links.map(link => [link.name, link.iconInk]), [['/', CAUTION], ['nas', QUIET]]);
});

test('connectionsLinks: every link\'s tooltip is the connections card\'s, the mounts\' following them to their ' +
    'place in the listing', () => {
    const net = network({vpn: {isUp: true, interfaceName: 'tun0'}});
    const source = mounts([
        mount({label: 'usb', kind: 'removable'}),
        mount({label: 'nas', freeBytes: null, totalBytes: null, noSizesReason: 'no-answer'}),
    ]);
    const links = linksOf(net, source);
    const cardRows = connectionsRows(net, source, {limit: Number.POSITIVE_INFINITY}).rows;
    assertEqual([links.uplink, links.vpn, links.ssh, ...links.mounts].map(link => link.tooltipLines),
        [cardRows[0], cardRows[1], cardRows[2], cardRows[4], cardRows[3]].map(row => row.tooltip));
});

test('connectionsLinks: each link\'s icon is the connections card\'s', () => {
    const links = linksOf(
        network({uplink: {kind: 'wired', connectivity: 'none', wifiEnabled: true}}), mounts([]));
    assertEqual([links.uplink.iconName, links.vpn.iconName, links.ssh.iconName],
        ['network-offline-symbolic', 'network-vpn-symbolic', 'utilities-terminal-symbolic']);
});

test('connectionsLinks: the tile draws both sources only with the uplink, the VPN and the mounts\' rows, as the ' +
    'connections card', () =>
    assertEqual([
        connectionsLinks.canDrawConnectionsTile(network(), mounts([])),
        connectionsLinks.canDrawConnectionsTile(null, mounts([])),
        connectionsLinks.canDrawConnectionsTile(network({uplink: null}), mounts([])),
        connectionsLinks.canDrawConnectionsTile(network(), {rows: null}),
    ], [true, false, false, false]));

test('connectionsLinks: mounts\' rows that are not an array of rows are no data, so the reveal that draws them never ' +
    'throws: a string, a null row, a number row', () =>
    assertEqual(['abc', [null], [mount({label: 'nas'}), 7]].map(rows =>
        connectionsLinks.canDrawConnectionsTile(network(), mounts(rows))), [false, false, false]));

test('connectionsLinks: no mount gives no mount links', () =>
    assertEqual(linksOf(network(), mounts([])).mounts, []));

test('connectionsLinks: the "+N more" line counts the mounts left out, and is empty for none', () =>
    assertEqual([0, 1, 8, -1].map(hiddenCount => connectionsLinks.moreLineText(hiddenCount)),
        ['', '+1 more', '+8 more', '']));

test('connectionsLinks: the no-data line is the connections card\'s words', () =>
    assertEqual(connectionsLinks.connectionsNoDataText(), 'no data'));

test('connectionsLinks: the uplink goes to Wi-Fi settings on a Wi-Fi link and to Network settings on a wired one, ' +
    'Offline with no wire to Wi-Fi settings; its tooltip says so last; with Settings not installed it goes nowhere ' +
    'and says nothing of it', () => {
    const uplinkOf = (uplink, installed) => clickOf(linksOf(network({uplink}), mounts([]),
        {vpnAppId: null, openerNameOf: openerNameOfInstalled(installed)}).uplink);
    const wifiUplink = {kind: 'wifi', connectivity: 'full', wifiEnabled: true};
    const wifiCardTooltip = connectionsRows(network({uplink: wifiUplink}), mounts([])).rows[0].tooltip;
    assertEqual([
        uplinkOf({kind: 'wifi', connectivity: 'full', wifiEnabled: true}, EVERY_APP),
        uplinkOf({kind: 'wired', connectivity: 'full', wifiEnabled: true}, EVERY_APP),
        uplinkOf({kind: 'none', connectivity: 'none', wifiEnabled: true}, EVERY_APP),
        uplinkOf(wifiUplink, {...EVERY_APP, isSettingsInstalled: false}),
    ], [
        {linkId: 'uplink', goesTo: 'gnome-wifi-panel.desktop', lastLine: '↗ Wi-Fi settings'},
        {linkId: 'uplink', goesTo: 'gnome-network-panel.desktop', lastLine: '↗ Network settings'},
        {linkId: 'uplink', goesTo: 'gnome-wifi-panel.desktop', lastLine: '↗ Wi-Fi settings'},
        {linkId: 'uplink', goesTo: null, lastLine: wifiCardTooltip.at(-1)},
    ]);
});

test('connectionsLinks: the VPN goes to the app the layout names where it is installed, said by its name; with none ' +
    'named, or one not installed, to Network settings', () => {
    const vpnOf = (vpnAppId, installed) => clickOf(linksOf(network(), mounts([]),
        {vpnAppId, openerNameOf: openerNameOfInstalled(installed)}).vpn);
    assertEqual([
        vpnOf(VPN_APP_ID, EVERY_APP), vpnOf(null, EVERY_APP),
        vpnOf(VPN_APP_ID, {...EVERY_APP, isVpnAppInstalled: false}),
    ], [
        {linkId: 'vpn', goesTo: VPN_APP_ID, lastLine: '↗ Example VPN'},
        {linkId: 'vpn', goesTo: 'gnome-network-panel.desktop', lastLine: '↗ Network settings'},
        {linkId: 'vpn', goesTo: 'gnome-network-panel.desktop', lastLine: '↗ Network settings'},
    ]);
});

test('connectionsLinks: a mount that answers goes to its folder, said by the folder app\'s name; one at fault and ' +
    'the SSH masters go nowhere, their tooltips the card\'s alone; a mount\'s id is its mount point, whatever its ' +
    'place in the listing', () => {
    const rows = [mount({label: 'nas'}), mount({label: 'backup', noSizesReason: 'no-answer'})];
    const links = linksOf(network(), mounts(rows), {vpnAppId: null, openerNameOf: openerNameOfInstalled(EVERY_APP)});
    const cardRows = connectionsRows(network(), mounts(rows)).rows;
    assertEqual({ssh: clickOf(links.ssh), mounts: links.mounts.map(clickOf)}, {
        ssh: {linkId: 'ssh', goesTo: null, lastLine: cardRows[2].tooltip.at(-1)},
        mounts: [
            {linkId: 'mount:/mnt/backup', goesTo: null, lastLine: cardRows[4].tooltip.at(-1)},
            {linkId: 'mount:/mnt/nas', goesTo: '/mnt/nas', lastLine: '↗ Files'},
        ],
    });
});

test('connectionsLinks: with no folder app that opens a mount, a mount that answers goes nowhere', () =>
    assertEqual(linksOf(network(), mounts([mount({label: 'nas'})]), {
        vpnAppId: null, openerNameOf: openerNameOfInstalled({...EVERY_APP, isFolderAppInstalled: false}),
    }).mounts.map(link => link.destination), [null]));
