// lib/nowColumnLines.js: the monitor's now column in full words, from the snapshot its figures, lines and meters are
// drawn from (lib/format.js cardText), so every number it spells out is the one beside it.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as nowColumn from '../extensions/resource-pulse@zvibaratz.github.io/lib/nowColumnLines.js';
import {cardText} from '../extensions/resource-pulse@zvibaratz.github.io/lib/format.js';
import {MonitorLane} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorLanes.js';

const GIB = 1024 ** 3;

/**
 * A snapshot with every reading the now column draws: 38% busy, 24.1 GiB of 30.3 in use, zram swap in use. Its
 * fractions round up as well as down, so a word that floored a number the column rounds would fail.
 */
const SNAPSHOT = Object.freeze({
    cpuBusyPercent: 37.6,
    cpuClusters: {performancePercent: 57.6, efficiencyPercent: 12.2},
    memory: {usedBytes: 24.1 * GIB, totalBytes: 30.3 * GIB},
    swap: {zramUsedBytes: 1.6 * GIB, zramRamBytes: 0.4 * GIB, diskBytes: 0},
    pressureAvg10: {cpu: 12.4, memory: 24.6, io: 30.5},
});

/**
 * @param {object} change - Readings to replace.
 * @returns {object} SNAPSHOT with those readings replaced.
 */
function snapshotWith(change) {
    return {...SNAPSHOT, ...change};
}

/**
 * @param {string} text - Words with numbers in them.
 * @returns {string[]} The numbers, in order.
 */
function numbersIn(text) {
    return text.match(/\d+(?:\.\d+)?/g) ?? [];
}

test('nowColumnLines: CPU\'s figure spells out its busy share and its line each cluster\'s, a cluster with no ' +
    'reading left out; with no cluster read only the share; with no CPU reading nothing', () => {
    const cpuLines = snapshot => nowColumn.nowColumnLines(MonitorLane.CPU, snapshot);
    assertEqual([
        cpuLines(SNAPSHOT),
        cpuLines(snapshotWith({cpuClusters: {performancePercent: 58, efficiencyPercent: null}})),
        cpuLines(snapshotWith({cpuClusters: null})),
        cpuLines(snapshotWith({cpuBusyPercent: null})),
    ], [
        ['38% busy', 'performance cores 58%, efficiency cores 12%'],
        ['38% busy', 'performance cores 58%'],
        ['38% busy'],
        [],
    ]);
});

test('nowColumnLines: memory\'s figure spells out its use of the memory installed, and its swap line what zram holds ' +
    'and the memory that costs, what is on disk, that nothing is swapped, or that swap has no reading', () => {
    const memoryLines = snapshot => nowColumn.nowColumnLines(MonitorLane.MEMORY, snapshot);
    const usedLine = '24.1 GiB used of 30.3';
    assertEqual([
        memoryLines(SNAPSHOT),
        memoryLines(snapshotWith({swap: {zramUsedBytes: 1.6 * GIB, zramRamBytes: 0.4 * GIB, diskBytes: 0.8 * GIB}})),
        memoryLines(snapshotWith({swap: {zramUsedBytes: 0, zramRamBytes: 0, diskBytes: 0.8 * GIB}})),
        memoryLines(snapshotWith({swap: {zramUsedBytes: 0, zramRamBytes: 0, diskBytes: 0}})),
        memoryLines(snapshotWith({swap: null})),
        memoryLines(snapshotWith({memory: null})),
    ], [
        [usedLine, '1.6 GiB swapped, held in 0.4 GiB of memory'],
        [usedLine, '1.6 GiB swapped, held in 0.4 GiB of memory', 'and 0.8 GiB swapped to disk'],
        [usedLine, '0.8 GiB swapped to disk'],
        [usedLine, 'nothing swapped'],
        [usedLine, 'swap: no reading'],
        [],
    ]);
});

test('nowColumnLines: each meter\'s row spells out its percentage as the share of the last 10 s some task stalled ' +
    'waiting for its resource, at the percentage the meter shows (24.6 says 25%, where the wait caption\'s tooltip ' +
    'says 24%); with no reading nothing', () => {
    const meterLanes = [MonitorLane.CPU_WAIT, MonitorLane.MEM_WAIT, MonitorLane.IO_WAIT];
    assertEqual({
        read: meterLanes.map(lane => nowColumn.nowColumnLines(lane, SNAPSHOT)),
        oneMissing: nowColumn.nowColumnLines(MonitorLane.IO_WAIT,
            snapshotWith({pressureAvg10: {cpu: 1, memory: 1, io: null}})),
        noneRead: meterLanes.map(lane => nowColumn.nowColumnLines(lane, snapshotWith({pressureAvg10: null}))),
    }, {
        read: [
            ['stalled 12% of the last 10 s waiting for the CPU'],
            ['stalled 25% of the last 10 s waiting for memory'],
            ['stalled 31% of the last 10 s waiting for I/O, such as the disk'],
        ],
        oneMissing: [],
        noneRead: [[], [], []],
    });
});

test('nowColumnLines: the agents line, a lane it does not know, and no snapshot yet spell out nothing', () =>
    assertEqual([
        nowColumn.nowColumnLines(MonitorLane.AGENTS, SNAPSHOT),
        nowColumn.nowColumnLines('swap', SNAPSHOT),
        nowColumn.nowColumnLines(MonitorLane.CPU, null),
        nowColumn.nowColumnLines(MonitorLane.MEMORY, undefined),
    ], [[], [], [], []]));

test('nowColumnLines: the numbers spelled out are the ones the now column shows, in its order: the figures, the ' +
    'clusters, the swap lines and the meters\' percentages of the same snapshot', () => {
    const card = cardText(snapshotWith({swap: {zramUsedBytes: 1.6 * GIB, zramRamBytes: 0.4 * GIB,
        diskBytes: 0.8 * GIB}}), null);
    const spelled = lane => nowColumn.nowColumnLines(lane, snapshotWith({swap: {zramUsedBytes: 1.6 * GIB,
        zramRamBytes: 0.4 * GIB, diskBytes: 0.8 * GIB}}));
    const meterLanes = [MonitorLane.CPU_WAIT, MonitorLane.MEM_WAIT, MonitorLane.IO_WAIT];
    const shownCpu = [card.cpuFigure.figure, ...card.cpuDetailLines.map(line => line.text)].flatMap(numbersIn);
    const shownMemory = [card.memoryFigure.figure, ...card.memoryDetailLines.map(line => line.text)]
        .flatMap(numbersIn);
    assertEqual({
        cpu: spelled(MonitorLane.CPU).flatMap(numbersIn),
        memory: spelled(MonitorLane.MEMORY).flatMap(numbersIn),
        meters: meterLanes.map(lane => numbersIn(spelled(lane)[0])[0]),
    }, {
        cpu: shownCpu,
        memory: shownMemory,
        meters: card.meters.map(meter => numbersIn(meter.percentText)[0]),
    });
});
