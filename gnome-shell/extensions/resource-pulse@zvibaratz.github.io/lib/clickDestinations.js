// Where a click on the cockpit goes, and the words that say so: the last line of a tooltip whose part takes a click
// ("↗ Resources"), and the page of Resources each part of the monitor, each lit caption and each app's group belongs
// to. A click only takes the user somewhere: nothing here names an action.
//
// - Every destination is worded one way, after the same arrow, wherever it is said.
// - What has no page of its own (the io strip, the agents strip, the time axis) opens the Applications page.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.
import {isAppGroup} from './appGroups.js';
import {CockpitCaption} from './cockpitCaptions.js';
import {MachineCaption} from './machineCaptions.js';
import {MonitorLane} from './monitorLanes.js';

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
 * Whether a click on a lit caption goes somewhere: "N waiting on you" to a session, the machine's waits and Swapping to
 * Resources.
 *
 * @param {string} caption - A caption's id, or a plate's PlateCaption value.
 * @returns {boolean} False for a caption that takes no click even lit (Offline, Mount, Stale).
 */
export function isLitCaptionClickable(caption) {
    return caption === CockpitCaption.WAITING || resourcesPageOfCaption(caption) !== null;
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
