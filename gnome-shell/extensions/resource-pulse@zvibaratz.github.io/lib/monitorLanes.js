// The monitor tile's lanes, and which of them a height on the tile belongs to. The lanes stand one under another, each
// across the whole tile: its piece of the plot on the left, its present in the now column on the right. So the lane a
// click lands on is read from its height alone, wherever across the tile it lands.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.

/** The monitor tile's lanes: its two traces, its three pressure strips and its agents strip. */
export const MonitorLane = Object.freeze({
    CPU: 'cpu',
    MEMORY: 'memory',
    CPU_WAIT: 'cpu-wait',
    MEM_WAIT: 'mem-wait',
    IO_WAIT: 'io-wait',
    AGENTS: 'agents',
});

/** The traced tracks' lanes, in the geometry's order. */
const TRACK_LANES = Object.freeze([MonitorLane.CPU, MonitorLane.MEMORY]);
/** The meter rows' lanes, in the geometry's order. */
const METER_ROW_LANES = Object.freeze([MonitorLane.CPU_WAIT, MonitorLane.MEM_WAIT, MonitorLane.IO_WAIT]);
/** The band of what is no lane's: the "Waiting on" label and the time axis. */
const NO_LANE = null;

/**
 * Where each band of the tile starts, in any order: a track at its label, "Waiting on" at its label, each pressure
 * strip and the agents strip at the higher of its strip and its present, the time axis at its labels. Without a
 * pressure history the meters have no strips and stand side by side, so they have no bands of their own.
 *
 * @param {import('./monitorGeometry.js').MonitorGeometry} geometry - The tile's geometry.
 * @returns {Array<{topPx: number, lane: string|null}>} The bands.
 */
function laneBands({tracks, waitingOnLabelTopPx, meterRows, agentsTrack, axisTopPx}) {
    const trackBands = tracks.map((track, trackIndex) => ({topPx: track.labelTopPx, lane: TRACK_LANES[trackIndex]}));
    const stripBands = meterRows
        .map((meterRow, rowIndex) => ({meterRow, lane: METER_ROW_LANES[rowIndex]}))
        .filter(({meterRow}) => meterRow.stripBox.height > 0)
        .map(({meterRow: {stripBox, meterBox, nameTopPx}, lane}) =>
            ({topPx: Math.min(stripBox.y, meterBox.y, nameTopPx), lane}));
    const agentsBands = agentsTrack.isShown
        ? [{topPx: Math.min(agentsTrack.stripBox.y, agentsTrack.presentTopPx), lane: MonitorLane.AGENTS}] : [];
    return [
        ...trackBands, {topPx: waitingOnLabelTopPx, lane: NO_LANE}, ...stripBands, ...agentsBands,
        {topPx: axisTopPx, lane: NO_LANE},
    ];
}

/**
 * The lane a height on the tile belongs to: the one whose band starts last at or above it. The room above the first
 * track is the first track's.
 *
 * @param {import('./monitorGeometry.js').MonitorGeometry|null} geometry - The tile's geometry; null before its first
 *     layout.
 * @param {number} yPx - The height, from the tile's own top.
 * @returns {string|null} A MonitorLane value; null on the "Waiting on" label, on the time axis or with no geometry.
 */
export function monitorLaneAt(geometry, yPx) {
    if (geometry === null || !Number.isFinite(yPx))
        return NO_LANE;
    const bands = laneBands(geometry).sort((band, otherBand) => band.topPx - otherBand.topPx);
    const pointedBand = bands.findLast(band => band.topPx <= yPx) ?? bands[0];
    return pointedBand.lane;
}
