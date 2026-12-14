// The monitor's now column in full words, for the tooltips on its parts: what each figure and the lines under it, and
// each meter's row, say in their short forms ("P 58 · E 12", "swap 1.6 · 0.4 in RAM", "io 31%"), spelled out from the
// same snapshot they are drawn from (lib/format.js cardText), so the words always match the numbers beside them.
//
// - CPU: its busy share, then each cluster's ("performance cores 58%, efficiency cores 12%"), a cluster with no
//   reading left out, as the line under the figure leaves it out.
// - Memory: its use against the memory installed, then swap: what zram holds and the memory that costs, what is on
//   disk, that none is in use, or that swap has no reading.
// - A meter's row: the share of the last 10 s in which some task stalled waiting for that resource (PSI `some
//   avg10`), in the words of its wait caption's tooltip ("stalled 12% of the last 10 s") but at the percentage the
//   row shows: 24.6 says 25%, as the meter does, where the caption's tooltip, which names the 25% it lights from,
//   says 24%.
// - The agents line says itself in full already, so it adds nothing.
//
// A part with no reading now (a dash for a figure or a meter) adds nothing: the lane's own line says it has none.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.
import {formatGibibytes, formatWholePercent} from './format.js';
import {MonitorLane} from './monitorLanes.js';

const MEMORY_UNIT = 'GiB';
const CLUSTER_SEPARATOR = ', ';
/** The span PSI's `avg10` averages over, in seconds: its own name's 10. Every tooltip that names it reads it here. */
export const PRESSURE_AVERAGE_SPAN_SECONDS = 10;
const NOTHING_SWAPPED_LINE = 'nothing swapped';
const SWAP_NO_READING_LINE = 'swap: no reading';

/** Each meter's lane, with the snapshot's pressure resource it reads and what a task stalls waiting for. */
const PRESSURE_METER_BY_LANE = Object.freeze({
    [MonitorLane.CPU_WAIT]: {resource: 'cpu', waitedFor: 'the CPU'},
    [MonitorLane.MEM_WAIT]: {resource: 'memory', waitedFor: 'memory'},
    [MonitorLane.IO_WAIT]: {resource: 'io', waitedFor: 'I/O, such as the disk'},
});

/**
 * @param {import('./pulseSnapshots.js').Snapshot} snapshot - The snapshot the CPU figure is drawn from.
 * @returns {string[]} '37% busy', then each cluster's share where the sampler reads clusters; none with no reading.
 */
function cpuLines(snapshot) {
    const cpuPercent = snapshot.cpuBusyPercent ?? null;
    if (!Number.isFinite(cpuPercent))
        return [];
    const busyLine = `${formatWholePercent(cpuPercent)} busy`;
    const clusters = snapshot.cpuClusters ?? null;
    const clusterParts = [];
    if (Number.isFinite(clusters?.performancePercent))
        clusterParts.push(`performance cores ${formatWholePercent(clusters.performancePercent)}`);
    if (Number.isFinite(clusters?.efficiencyPercent))
        clusterParts.push(`efficiency cores ${formatWholePercent(clusters.efficiencyPercent)}`);
    if (clusterParts.length === 0)
        return [busyLine];
    return [busyLine, clusterParts.join(CLUSTER_SEPARATOR)];
}

/**
 * @param {{zramUsedBytes: number, zramRamBytes: number, diskBytes: number}|null} swap - Swap in use, or null where
 *     it was not read.
 * @returns {string[]} '1.6 GiB swapped, held in 0.4 GiB of memory', then what is on disk; or that nothing is swapped,
 *     or that swap has no reading.
 */
function swapLines(swap) {
    if (swap === null)
        return [SWAP_NO_READING_LINE];
    const hasZramSwap = swap.zramUsedBytes > 0;
    const hasDiskSwap = swap.diskBytes > 0;
    if (!hasZramSwap && !hasDiskSwap)
        return [NOTHING_SWAPPED_LINE];
    const lines = [];
    if (hasZramSwap) {
        const zramUsedText = formatGibibytes(swap.zramUsedBytes);
        const zramRamText = formatGibibytes(swap.zramRamBytes);
        lines.push(`${zramUsedText} ${MEMORY_UNIT} swapped, held in ${zramRamText} ${MEMORY_UNIT} of memory`);
    }
    if (hasDiskSwap) {
        const diskText = formatGibibytes(swap.diskBytes);
        const diskLeadText = hasZramSwap ? 'and ' : '';
        lines.push(`${diskLeadText}${diskText} ${MEMORY_UNIT} swapped to disk`);
    }
    return lines;
}

/**
 * @param {import('./pulseSnapshots.js').Snapshot} snapshot - The snapshot the memory figure is drawn from.
 * @returns {string[]} '24.1 GiB used of 30.3', then swap's lines; none with no memory reading.
 */
function memoryLines(snapshot) {
    const memory = snapshot.memory ?? null;
    if (memory === null)
        return [];
    const usedText = formatGibibytes(memory.usedBytes);
    const installedText = formatGibibytes(memory.totalBytes);
    return [`${usedText} ${MEMORY_UNIT} used of ${installedText}`, ...swapLines(snapshot.swap ?? null)];
}

/**
 * @param {import('./pulseSnapshots.js').Snapshot} snapshot - The snapshot the meter is drawn from.
 * @param {{resource: string, waitedFor: string}} meter - The meter's resource and what a task waits for.
 * @returns {string[]} 'stalled 12% of the last 10 s waiting for the CPU'; none with no reading.
 */
function meterLines(snapshot, {resource, waitedFor}) {
    const avg10Percent = snapshot.pressureAvg10?.[resource] ?? null;
    if (!Number.isFinite(avg10Percent))
        return [];
    const stalledText = formatWholePercent(avg10Percent);
    return [`stalled ${stalledText} of the last ${PRESSURE_AVERAGE_SPAN_SECONDS} s waiting for ${waitedFor}`];
}

/**
 * A now-column part's short forms in full, from the snapshot it is drawn from.
 *
 * @param {string} lane - A MonitorLane value: the part's lane.
 * @param {import('./pulseSnapshots.js').Snapshot|null} snapshot - The latest snapshot, or null before the first.
 * @returns {string[]} The lines, in the order the part shows them; none for the agents line, a lane it does not know,
 *     no snapshot, or a part with no reading now.
 */
export function nowColumnLines(lane, snapshot) {
    if (snapshot === null || snapshot === undefined)
        return [];
    if (lane === MonitorLane.CPU)
        return cpuLines(snapshot);
    if (lane === MonitorLane.MEMORY)
        return memoryLines(snapshot);
    if (Object.hasOwn(PRESSURE_METER_BY_LANE, lane))
        return meterLines(snapshot, PRESSURE_METER_BY_LANE[lane]);
    return [];
}
