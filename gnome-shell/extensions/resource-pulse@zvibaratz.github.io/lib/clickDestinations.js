// Where a click on the cockpit goes, and the words that say so: the last line of a tooltip whose part takes a click
// ("↗ Resources"), the destination of each part that takes one, and the page of Resources each part of the monitor,
// each lit caption and each app's group belongs to. A click only takes the user somewhere: nothing here names an
// action.
//
// - Every destination is worded one way, after the same arrow, wherever it is said.
// - A destination is one of three kinds: a page of Resources, an app (a settings panel, a VPN client) by its desktop
//   id, or a folder (a mount point), which the default app for folders opens. Which app is installed is the shell's
//   to say: the glue hands these rules a function that names the app that opens a destination, or none.
// - A part with destinations in order (the VPN: its configured app, then Network settings) goes to the first one an
//   installed app opens. With none it takes no click, shows no hand and names no destination.
// - What has no page of its own (the io strip, the agents strip, the time axis) opens the Applications page.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.
import {isAppGroup} from './appGroups.js';
import {CockpitCaption} from './cockpitCaptions.js';
import {MachineCaption} from './machineCaptions.js';
import {MonitorLane} from './monitorLanes.js';
import {isMountSizeFault} from './mountFaults.js';

/** What every destination's words start with. */
export const DESTINATION_LINE_PREFIX = '↗ ';
/** The system monitor, as the top bar's "Open Resources" names the one it opens. */
export const RESOURCES_DESTINATION_LINE = `${DESTINATION_LINE_PREFIX}Resources`;
/** A Heaviest row's group, where it has a window. */
export const WINDOW_DESTINATION_LINE = `${DESTINATION_LINE_PREFIX}its window`;
/** A session's row: its click shows the session's herdr pane, in the window that holds it. */
export const SESSION_DESTINATION_LINE = `${DESTINATION_LINE_PREFIX}its pane`;
/** A lit "N waiting on you": its click goes to the first session its tooltip names. */
export const LONGEST_WAIT_DESTINATION_LINE = `${DESTINATION_LINE_PREFIX}the first, which has waited longest`;

/** The kinds of place a click goes to: a page of Resources, an app by its desktop id, a folder by its path. */
export const DestinationKind = Object.freeze({
    RESOURCES: 'resources',
    APP: 'app',
    FOLDER: 'folder',
});

/** GNOME Settings' Wi-Fi panel, as its desktop id names it. */
export const WIFI_SETTINGS_APP_ID = 'gnome-wifi-panel.desktop';
/** GNOME Settings' Network panel (wired links and VPNs), as its desktop id names it. */
export const NETWORK_SETTINGS_APP_ID = 'gnome-network-panel.desktop';
/** What each settings panel is called after the arrow: the panel's own name, not the Settings app's. */
const WIFI_SETTINGS_WORDS = 'Wi-Fi settings';
const NETWORK_SETTINGS_WORDS = 'Network settings';
/** The uplink's kinds that name a settings panel of their own (lib/cockpitProtocol.js UPLINK_KINDS). */
const WIRED_UPLINK_KIND = 'wired';
const WIFI_UPLINK_KIND = 'wifi';
/** NetworkManager's verdict of no internet at all, which "Offline" stands for (lib/cockpitCaptions.js). */
const NO_INTERNET_CONNECTIVITY = 'none';

/** The pages of Resources a click opens, as its --open-tab-id option takes them. */
export const ResourcesPage = Object.freeze({
    APPLICATIONS: 'applications',
    PROCESSES: 'processes',
    PROCESSOR: 'cpu',
    MEMORY: 'memory',
});

/** The page of each of the monitor's lanes. */
const RESOURCES_PAGE_BY_LANE = Object.freeze({
    [MonitorLane.CPU]: ResourcesPage.PROCESSOR,
    [MonitorLane.CPU_WAIT]: ResourcesPage.PROCESSOR,
    [MonitorLane.MEMORY]: ResourcesPage.MEMORY,
    [MonitorLane.MEM_WAIT]: ResourcesPage.MEMORY,
    [MonitorLane.IO_WAIT]: ResourcesPage.APPLICATIONS,
    [MonitorLane.AGENTS]: ResourcesPage.APPLICATIONS,
});
/** The page of each caption that opens one while it is lit. */
const RESOURCES_PAGE_BY_CAPTION = Object.freeze({
    [MachineCaption.CPU_WAIT]: ResourcesPage.PROCESSOR,
    [MachineCaption.MEM_WAIT]: ResourcesPage.MEMORY,
    [MachineCaption.SWAPPING]: ResourcesPage.MEMORY,
    [MachineCaption.IO_WAIT]: ResourcesPage.APPLICATIONS,
});

/**
 * @typedef {object} Destination Where a click goes, frozen: one of the kinds of DestinationKind.
 * @property {string} kind - A DestinationKind value.
 * @property {string} [page] - RESOURCES: the ResourcesPage value it opens.
 * @property {string} [appId] - APP: the app's desktop id.
 * @property {string|null} [fixedWords] - APP: its words after the arrow; null for the app's own name.
 * @property {string} [mountPoint] - FOLDER: the folder's path.
 */

/**
 * @typedef {function(Destination): (string|null)} OpenerNameOf Names the installed app that opens a destination: the
 *     shell's answer (destinations.js), handed to the rules here; null where no installed app can open it.
 */

/**
 * @typedef {object} ReachableDestination A destination an installed app opens, with the words that say so.
 * @property {Destination} destination - The destination.
 * @property {string} line - Its tooltip line, '↗ Wi-Fi settings', say.
 */

/**
 * @param {string} page - A ResourcesPage value.
 * @returns {Destination} Resources, on that page.
 */
export function resourcesDestination(page) {
    return Object.freeze({kind: DestinationKind.RESOURCES, page});
}

/**
 * @param {string} appId - The app's desktop id.
 * @param {string|null} [fixedWords] - Its words after the arrow; null, the default, for the app's own name.
 * @returns {Destination} The app.
 */
export function appDestination(appId, fixedWords = null) {
    return Object.freeze({kind: DestinationKind.APP, appId, fixedWords});
}

/**
 * @param {string} mountPoint - The folder's path.
 * @returns {Destination} The folder, which the default app for folders opens.
 */
export function folderDestination(mountPoint) {
    return Object.freeze({kind: DestinationKind.FOLDER, mountPoint});
}

/** GNOME Settings on its Wi-Fi panel. */
export const WIFI_SETTINGS_DESTINATION = appDestination(WIFI_SETTINGS_APP_ID, WIFI_SETTINGS_WORDS);
/** GNOME Settings on its Network panel. */
export const NETWORK_SETTINGS_DESTINATION = appDestination(NETWORK_SETTINGS_APP_ID, NETWORK_SETTINGS_WORDS);

/**
 * Whether a system monitor is installed to open Resources: it opens on any page where it opens at all.
 *
 * @param {OpenerNameOf} openerNameOf - Names the installed app that opens a destination, or null.
 * @returns {boolean} True while one is installed.
 */
export function isResourcesOpenable(openerNameOf) {
    return openerNameOf(resourcesDestination(ResourcesPage.APPLICATIONS)) !== null;
}

/**
 * The words that say where a click goes.
 *
 * @param {Destination} destination - The destination.
 * @param {string} openerName - The name of the installed app that opens it.
 * @returns {string} '↗ Resources' for any page of it; an app's fixed words ('↗ Wi-Fi settings'), or the name of the
 *     app that opens it ('↗ Files').
 */
export function destinationLine(destination, openerName) {
    if (destination.kind === DestinationKind.RESOURCES)
        return RESOURCES_DESTINATION_LINE;
    return `${DESTINATION_LINE_PREFIX}${destination.fixedWords ?? openerName}`;
}

/**
 * The first of a part's destinations that an installed app opens, with its words.
 *
 * @param {Array<Destination|null>} candidates - The part's destinations, in order; null stands for none.
 * @param {OpenerNameOf} openerNameOf - Names the installed app that opens a destination, or null.
 * @returns {ReachableDestination|null} The first one opened; null where none is, and the part takes no click.
 */
export function reachableDestinationOf(candidates, openerNameOf) {
    for (const candidate of candidates) {
        if (candidate === null)
            continue;
        const openerName = openerNameOf(candidate);
        if (openerName !== null)
            return {destination: candidate, line: destinationLine(candidate, openerName)};
    }
    return null;
}

/**
 * Where a click on the uplink goes: a wired link to Network settings, a Wi-Fi link to Wi-Fi settings; with no linked
 * kind, "Offline" (no internet) to Wi-Fi settings, where a network is joined, and anything else ("Online", "Uplink
 * unknown") to Network settings.
 *
 * @param {{kind: string|null, connectivity: string|null}|null} uplink - The network source's uplink; null for none.
 * @returns {Destination} The settings panel.
 */
export function uplinkDestination(uplink) {
    if (uplink?.kind === WIRED_UPLINK_KIND)
        return NETWORK_SETTINGS_DESTINATION;
    if (uplink?.kind === WIFI_UPLINK_KIND || uplink?.connectivity === NO_INTERNET_CONNECTIVITY)
        return WIFI_SETTINGS_DESTINATION;
    return NETWORK_SETTINGS_DESTINATION;
}

/**
 * Where a click on the VPN goes, in order: the VPN's own app where the layout names one, then Network settings, which
 * holds the VPN connections NetworkManager knows.
 *
 * @param {string|null} vpnAppId - The layout's VPN app (lib/cockpitConfig.js vpnApp); null for none.
 * @returns {Destination[]} The destinations, in order.
 */
export function vpnDestinationCandidates(vpnAppId) {
    if (vpnAppId === null)
        return [NETWORK_SETTINGS_DESTINATION];
    return [appDestination(vpnAppId), NETWORK_SETTINGS_DESTINATION];
}

/**
 * Where a click on a mount goes: the folder it is mounted on, where it answers. A mount at fault
 * (lib/mountFaults.js) goes nowhere: an app opening a share that does not answer would hang on it.
 *
 * @param {{mountPoint: string}} mountRow - A mount row.
 * @returns {Destination|null} Its folder; null for a mount at fault.
 */
export function mountDestination(mountRow) {
    return isMountSizeFault(mountRow) ? null : folderDestination(mountRow.mountPoint);
}

/**
 * Where a click on a lit caption goes, other than "Waiting on you" (a session): a wait or Swapping to its page of
 * Resources, Offline to Wi-Fi settings, or to Network settings while the uplink is wired.
 *
 * @param {string} caption - A caption's id, or a plate's PlateCaption value, lit.
 * @param {string|null} uplinkKind - The network source's uplink kind now; null where it is not known.
 * @returns {Destination|null} The destination; null for a caption that goes to none (Mount, Stale, "Checks held").
 */
export function litCaptionDestination(caption, uplinkKind) {
    const page = resourcesPageOfCaption(caption);
    if (page !== null)
        return resourcesDestination(page);
    if (caption !== CockpitCaption.OFFLINE)
        return null;
    return uplinkKind === WIRED_UPLINK_KIND ? NETWORK_SETTINGS_DESTINATION : WIFI_SETTINGS_DESTINATION;
}

/**
 * @param {string|null} lane - A MonitorLane value; null for a part of the monitor that is no lane's (the time axis).
 * @returns {string} The ResourcesPage value a click on it opens.
 */
export function resourcesPageOfLane(lane) {
    return RESOURCES_PAGE_BY_LANE[lane] ?? ResourcesPage.APPLICATIONS;
}

/**
 * @param {string} caption - A caption's id, or a plate's PlateCaption value, lit.
 * @returns {string|null} The ResourcesPage value a click on it opens; null for a caption that opens none.
 */
export function resourcesPageOfCaption(caption) {
    return Object.hasOwn(RESOURCES_PAGE_BY_CAPTION, caption) ? RESOURCES_PAGE_BY_CAPTION[caption] : null;
}

/**
 * @param {string} groupKey - A ranked group's key, as the sampler names it.
 * @returns {string} The ResourcesPage value that lists it: Applications for an app or a snap, Processes for a
 *     service, the containers, the kernel or short jobs.
 */
export function resourcesPageOfGroup(groupKey) {
    return isAppGroup(groupKey) ? ResourcesPage.APPLICATIONS : ResourcesPage.PROCESSES;
}

/**
 * Whether a click on a lit caption goes somewhere: "N waiting on you" to a session, and any other where an installed
 * app opens its destination (litCaptionDestination).
 *
 * @param {string} caption - A caption's id, or a plate's PlateCaption value.
 * @param {ReachableDestination|null} reachableDestination - Its destination, where an installed app opens it.
 * @returns {boolean} False for a caption that takes no click even lit (Mount, Stale), and for one whose app is not
 *     installed.
 */
export function isLitCaptionClickable(caption, reachableDestination) {
    return caption === CockpitCaption.WAITING || reachableDestination !== null;
}

/**
 * @param {string} line - A tooltip's line.
 * @returns {boolean} True for one that says where a click goes.
 */
export function isDestinationLine(line) {
    return line.startsWith(DESTINATION_LINE_PREFIX);
}

/**
 * A check of the checks queue's tile that a session queued: its click shows that session's pane, as a session's row
 * does, and its line names the session.
 *
 * @param {string|null} sessionName - The session's name; null where it is not known.
 * @returns {string} '↗ web-checkout-flow', or the session row's own words where the name is not known.
 */
export function namedSessionDestinationLine(sessionName) {
    return sessionName === null ? SESSION_DESTINATION_LINE : `${DESTINATION_LINE_PREFIX}${sessionName}`;
}
