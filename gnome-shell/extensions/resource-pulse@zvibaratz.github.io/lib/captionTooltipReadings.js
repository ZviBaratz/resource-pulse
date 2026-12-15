// What a caption's tooltip reads (lib/cockpitTooltipLines.js CaptionTooltipReadings), gathered from the two clients
// at the call. Pure: it reads the clients' getters and formats a stamp with the formatter it is handed.
//
// - It is called only for a caption hovered, at the enter and while it stays hovered, never per Sample.
// - A cockpit source's own reading (the network's connectivity, the mounts' rows) is given only while the source is
//   live: the client live, the source answered and its pull rule not calling it stale. So a tooltip never states a
//   reading its card would draw as "no data".
// - The Sample's own readings (its pressure, its swap) are given only while the sampler is live, for the same reason.
// - Each source's last answer is given whatever its state, for "no sample since HH:MM".
// - Which installed app opens a lit caption's destination is the shell's answer, handed in as a function, so a lit
//   caption whose app is not installed names no destination. Where its click goes is read here too
//   (litCaptionReachableDestinationOf), from the same live uplink, so its words and its click agree.
import {litCaptionDestination, reachableDestinationOf} from './clickDestinations.js';
import {CaptionSource} from './cockpitCaptions.js';
import {CockpitClientState} from './constants.js';

/** The cockpit service's sources a caption reads, by CaptionSource id: each is also its name in the client. */
const COCKPIT_CAPTION_SOURCE_IDS = Object.freeze([
    CaptionSource.SESSIONS, CaptionSource.NETWORK, CaptionSource.MOUNTS,
]);

/**
 * A cockpit source, where it is live: the client live, the source answered, and its pull rule not calling it stale.
 *
 * @param {object|null|undefined} cockpitClient - The cockpit client, or none.
 * @param {string} sourceId - The source's CaptionSource id.
 * @returns {object|null} The source as the client holds it; null where it is not live.
 */
function liveCockpitSourceOf(cockpitClient, sourceId) {
    if (cockpitClient?.state !== CockpitClientState.LIVE)
        return null;
    const source = cockpitClient.sourcesByName?.[sourceId] ?? null;
    if (!Number.isFinite(source?.sampledAtUsec) || cockpitClient.sourceFreshness(sourceId).isStale)
        return null;
    return source;
}

/**
 * Each source's last answer as a clock label: the sampler's last Sample with data, and each cockpit source's stamp.
 *
 * @param {object|null|undefined} pulseClient - The pulse client, or none.
 * @param {object|null|undefined} cockpitClient - The cockpit client, or none.
 * @param {function(number): string} formatClockLabel - Writes a wall-clock stamp as 'HH:MM'.
 * @returns {Object<string, string|null>} The labels by CaptionSource id; null for a source that has not answered.
 */
function lastAnswerClockLabels(pulseClient, cockpitClient, formatClockLabel) {
    const clockLabelBySourceId = {[CaptionSource.SAMPLER]: pulseClient?.lastGoodClockLabel ?? null};
    for (const sourceId of COCKPIT_CAPTION_SOURCE_IDS) {
        const sampledAtUsec = cockpitClient?.sourcesByName?.[sourceId]?.sampledAtUsec;
        clockLabelBySourceId[sourceId] = Number.isFinite(sampledAtUsec) ? formatClockLabel(sampledAtUsec) : null;
    }
    return clockLabelBySourceId;
}

/**
 * What a caption's tooltip reads now.
 *
 * @param {object} reading - What to read.
 * @param {import('./cockpitCaptions.js').CaptionsLit|null} reading.litCaptions - What is lit, the indicator's
 *     answer; null for nothing known.
 * @param {object|null} reading.pulseClient - The pulse client: isLive, latestSnapshot, lastGoodClockLabel and
 *     swapGrowthBytes; null for none.
 * @param {object|null} reading.cockpitClient - The cockpit client: state, sourcesByName and sourceFreshness; null
 *     for none.
 * @param {function(number): string} reading.formatClockLabel - Writes a wall-clock stamp as 'HH:MM'.
 * @param {import('./clickDestinations.js').OpenerNameOf} reading.destinationOpenerNameOf - Names the installed app
 *     that opens a destination, or null.
 * @returns {import('./cockpitTooltipLines.js').CaptionTooltipReadings} The readings.
 */
export function captionTooltipReadingsOf({
    litCaptions, pulseClient, cockpitClient, formatClockLabel, destinationOpenerNameOf,
}) {
    const liveSnapshot = pulseClient?.isLive ? pulseClient.latestSnapshot ?? null : null;
    const liveUplink = liveCockpitSourceOf(cockpitClient, CaptionSource.NETWORK)?.uplink ?? null;
    const swapOnDisk = {
        diskBytes: liveSnapshot?.swap?.diskBytes ?? null,
        growthBytes: liveSnapshot === null ? null : pulseClient.swapGrowthBytes ?? null,
    };
    return {
        litCaptions: litCaptions?.captions ?? [],
        sessionRows: cockpitClient?.sourcesByName?.sessions?.rows ?? null,
        pressureAvg10: liveSnapshot?.pressureAvg10 ?? null,
        lastSampleClockLabel: pulseClient?.lastGoodClockLabel ?? null,
        swapOnDisk,
        connectivity: liveUplink?.connectivity ?? null,
        uplinkKind: liveUplink?.kind ?? null,
        mountRows: liveCockpitSourceOf(cockpitClient, CaptionSource.MOUNTS)?.rows ?? null,
        staleSourceIds: litCaptions?.staleSourceIds ?? [],
        lastAnswerClockLabelBySourceId: lastAnswerClockLabels(pulseClient, cockpitClient, formatClockLabel),
        isCockpitServiceGone: cockpitClient?.state === CockpitClientState.VANISHED,
        destinationOpenerNameOf,
    };
}

/**
 * Where a click on a lit caption goes now, other than "Waiting on you": its destination (lib/clickDestinations.js
 * litCaptionDestination, Offline's by the live uplink's kind), where an installed app opens it.
 *
 * @param {string} caption - A caption's id, or a plate's PlateCaption value, lit.
 * @param {object} reading - What to read.
 * @param {object|null} reading.cockpitClient - The cockpit client: state, sourcesByName and sourceFreshness; null
 *     for none.
 * @param {import('./clickDestinations.js').OpenerNameOf} reading.destinationOpenerNameOf - Names the installed app
 *     that opens a destination, or null.
 * @returns {import('./clickDestinations.js').ReachableDestination|null} The destination and its words; null for a
 *     caption that goes nowhere, or whose app is not installed.
 */
export function litCaptionReachableDestinationOf(caption, {cockpitClient, destinationOpenerNameOf}) {
    const uplinkKind = liveCockpitSourceOf(cockpitClient, CaptionSource.NETWORK)?.uplink?.kind ?? null;
    return reachableDestinationOf([litCaptionDestination(caption, uplinkKind)], destinationOpenerNameOf);
}
