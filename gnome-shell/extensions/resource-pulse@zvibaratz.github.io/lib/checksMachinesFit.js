// What gives way on the checks queue's first line when other machines stand on it, from the widths St gives its
// texts. Pure: no Gio, GLib or Shell import, so it runs under plain gjs with the widths given by hand. A line with no
// other machine is fitted as before (lib/checksTileFit.js), and nothing here is asked.
//
// - The line: the mark, the laptop's own part (its running checks and "+1", or the lead and its detail), then each
//   machine's part after a thin rule (its name and state, its jobs and "+N", its figures), "+N machines" for those
//   left without a part, and top right the hour strip's block.
// - Where the line is short, things give way in this order, each step keeping those before it, and the laptop's own
//   label is cut only once nothing else can give it room (MACHINES_GIVE_WAY_STEPS):
//   1. each machine's load and free memory;
//   2. the laptop's "last just check, 7m ago";
//   3. the hour strip;
//   4. each machine's second job, which "+N" then counts;
//   5. the laptop's second running check, which "+1" then counts;
//   6. the words after "held 12m";
//   7. every machine but the first, which "+N machines" then counts;
//   8. the age and the words after it of the first machine's jobs, which its tooltips still say;
//   then the first machine's first job label is cut, down to MACHINE_LABEL_LEAST_PX;
//   9. the first machine too, so "+N machines" counts them all, where that leaves more room than its part at its
//      least: a machine with a short name and no job can take less room than the words that would count it.
//   Then the laptop's first label is cut, so the line ends where its room does.
import {
    CHECKS_TILE_ITEM_GAP_PX, CHECKS_TILE_MACHINE_GAP_PX, CHECKS_TILE_MARK_GAP_PX, CHECKS_TILE_MARK_SIZE_PX,
    CHECKS_TILE_RULE_GAP_PX, CHECKS_TILE_RULE_WIDTH_PX, CHECKS_TILE_STRIP_GAP_PX, CHECKS_TILE_WORD_GAP_PX,
} from './drawingConstants.js';

/** The least a machine's job label is cut to before the laptop's own label is cut at all: a letter and an ellipsis. */
export const MACHINE_LABEL_LEAST_PX = 24;

/**
 * @typedef {object} MachinesGiveWay What has given way: each flag true once its step is taken.
 * @property {boolean} hidesFigures - Step 1: no machine shows its load and free memory.
 * @property {boolean} hidesLatestDetail - Step 2: the laptop's "last …, 7m ago" is left out.
 * @property {boolean} hidesHour - Step 3: the hour strip's block is left out.
 * @property {boolean} foldsMachineJobs - Step 4: each machine names one job.
 * @property {boolean} foldsLocalRunning - Step 5: the laptop names one running check.
 * @property {boolean} hidesHeldDetail - Step 6: the words after "held" are left out.
 * @property {boolean} foldsMachines - Step 7: one machine has a part of its own.
 * @property {boolean} hidesMachineJobWords - Step 8: no machine's job shows its age or the words after it.
 * @property {boolean} foldsAllMachines - Step 9: no machine has a part of its own; "+N machines" counts them all.
 */

/** The steps' flags, in the order they give way. */
const GIVE_WAY_STEP_NAMES = Object.freeze([
    'hidesFigures', 'hidesLatestDetail', 'hidesHour', 'foldsMachineJobs', 'foldsLocalRunning', 'hidesHeldDetail',
    'foldsMachines', 'hidesMachineJobWords', 'foldsAllMachines',
]);

/** What has given way at each step: the first, nothing; each next one more flag, to the last, all of them. */
export const MACHINES_GIVE_WAY_STEPS = Object.freeze(Array.from({length: GIVE_WAY_STEP_NAMES.length + 1},
    (_, takenCount) => Object.freeze(Object.fromEntries(GIVE_WAY_STEP_NAMES.map((stepName, stepIndex) =>
        [stepName, stepIndex < takenCount])))));

/**
 * @typedef {object} LocalPartWidths The laptop's own part, each text measured.
 * @property {number[]} runningItemsPx - Each running check it may name (lib/checksTileFit.js checksItemWidthPx), at
 *     most two; none where none runs.
 * @property {number} runningCount - How many run in all.
 * @property {number} moreRunningPx - "+N" after one check named, where more than one runs; 0 for none.
 * @property {number} moreRunningUnfoldedPx - "+N" after every check in runningItemsPx named, where more run; 0 for
 *     none.
 * @property {number} leadPx - The lead ("held 12m", "no checks running", "next: …"), where none runs.
 * @property {number} detailPx - The lead's detail; 0 for none.
 * @property {string|null} detailKind - 'latest' for "last …, 7m ago", 'held' for the words after "held", null
 *     for any other detail, which never gives way.
 */

/**
 * @typedef {object} MachinePartWidths One machine's part, each text measured.
 * @property {number} headPx - Its name, and the state after it where it names no job (lib/checksMachineWords.js
 *     stateText, with the mark before a slots count), with the gaps inside.
 * @property {number[]} jobsPx - Each job it may name (checksMachineJobWidthPx), at most two.
 * @property {number[]} jobsLabelOnlyPx - Each of those jobs with no age or words after it (checksMachineJobWidthPx
 *     with only its label).
 * @property {number} moreJobsPx - "+N" with all those jobs named; 0 for none.
 * @property {number} moreJobsFoldedPx - "+N" with one named; 0 for none.
 * @property {number} figuresPx - "load 6, 21G free"; 0 for none.
 */

/**
 * A job on a machine's part: the play mark, its label, then its age and where it stands, each a word's gap apart.
 *
 * @param {{labelPx: number, agePx: number, phasePx: number}} widths - Each text, measured; 0 for one not drawn.
 * @returns {number} The job's width.
 */
export function checksMachineJobWidthPx({labelPx, agePx, phasePx}) {
    const wordsPx = [agePx, phasePx].filter(widthPx => widthPx > 0)
        .reduce((sumPx, widthPx) => sumPx + CHECKS_TILE_WORD_GAP_PX + widthPx, 0);
    return CHECKS_TILE_MARK_SIZE_PX + CHECKS_TILE_MARK_GAP_PX + labelPx + wordsPx;
}

/**
 * The room before a machine's part: the rule and the gap on each side of it.
 *
 * @returns {number} The width.
 */
export function checksMachineRulePartPx() {
    return 2 * CHECKS_TILE_RULE_GAP_PX + CHECKS_TILE_RULE_WIDTH_PX;
}

/**
 * The laptop's own part at a step.
 *
 * @param {LocalPartWidths} local - Its widths.
 * @param {MachinesGiveWay} giveWay - What has given way.
 * @returns {number} Its width.
 */
function localPartWidthPx(local, giveWay) {
    if (local.runningItemsPx.length > 0) {
        const namedItemsPx = giveWay.foldsLocalRunning ? local.runningItemsPx.slice(0, 1) : local.runningItemsPx;
        const unnamedCount = local.runningCount - namedItemsPx.length;
        const unnamedMorePx = giveWay.foldsLocalRunning ? local.moreRunningPx : local.moreRunningUnfoldedPx;
        const morePx = unnamedCount > 0 ? unnamedMorePx : 0;
        return sumWithGaps([...namedItemsPx, morePx], CHECKS_TILE_ITEM_GAP_PX);
    }
    const isDetailHidden = (local.detailKind === 'latest' && giveWay.hidesLatestDetail) ||
        (local.detailKind === 'held' && giveWay.hidesHeldDetail);
    return sumWithGaps([local.leadPx, isDetailHidden ? 0 : local.detailPx], CHECKS_TILE_ITEM_GAP_PX);
}

/**
 * One machine's part at a step, its rule included.
 *
 * @param {MachinePartWidths} machine - Its widths.
 * @param {MachinesGiveWay} giveWay - What has given way.
 * @returns {number} Its width.
 */
function machinePartWidthPx(machine, giveWay) {
    const isFolded = giveWay.foldsMachineJobs && machine.jobsPx.length > 1;
    const allJobsPx = giveWay.hidesMachineJobWords ? machine.jobsLabelOnlyPx : machine.jobsPx;
    const jobsPx = isFolded ? allJobsPx.slice(0, 1) : allJobsPx;
    const morePx = isFolded ? machine.moreJobsFoldedPx : machine.moreJobsPx;
    const figuresPx = giveWay.hidesFigures ? 0 : machine.figuresPx;
    return checksMachineRulePartPx() + sumWithGaps([machine.headPx, ...jobsPx, morePx, figuresPx],
        CHECKS_TILE_MACHINE_GAP_PX);
}

/**
 * @param {number[]} widthsPx - Parts' widths; 0 for a part not drawn.
 * @param {number} gapPx - The room between two drawn parts.
 * @returns {number} The drawn parts with a gap between each two.
 */
function sumWithGaps(widthsPx, gapPx) {
    const drawnPx = widthsPx.filter(widthPx => widthPx > 0);
    return drawnPx.reduce((sumPx, widthPx) => sumPx + widthPx, 0) + Math.max(0, drawnPx.length - 1) * gapPx;
}

/**
 * The first line's width at a step.
 *
 * @param {object} line - Its parts' widths.
 * @param {LocalPartWidths} line.local - The laptop's own part.
 * @param {MachinePartWidths[]} line.machines - Each machine with a part of its own, at most two.
 * @param {number} line.moreMachinesPx - "+N machines" with every machine above given a part; 0 for none.
 * @param {number} line.moreMachinesFoldedPx - "+N machines" with only the first given one; 0 for none.
 * @param {number} line.moreMachinesAllFoldedPx - "+N machines" counting every machine.
 * @param {number} line.hourBlockPx - The hour strip's block (lib/checksTileFit.js checksHourBlockWidthPx); 0 for none.
 * @param {MachinesGiveWay} giveWay - What has given way.
 * @returns {number} The line's width.
 */
export function checksMachinesLineWidthPx({
    local, machines, moreMachinesPx, moreMachinesFoldedPx, moreMachinesAllFoldedPx, hourBlockPx,
}, giveWay) {
    const partMachines = partMachinesAtStep(machines, giveWay);
    const machinesPx = partMachines.reduce((sumPx, machine) => sumPx + machinePartWidthPx(machine, giveWay), 0);
    const morePx = moreMachinesWidthAtStepPx({machines, moreMachinesPx, moreMachinesFoldedPx, moreMachinesAllFoldedPx},
        giveWay);
    const morePartPx = morePx > 0 ? checksMachineRulePartPx() + morePx : 0;
    const hourPartPx = !giveWay.hidesHour && hourBlockPx > 0 ? CHECKS_TILE_STRIP_GAP_PX + hourBlockPx : 0;
    const markPartPx = CHECKS_TILE_MARK_SIZE_PX + CHECKS_TILE_MARK_GAP_PX;
    return markPartPx + localPartWidthPx(local, giveWay) + machinesPx + morePartPx + hourPartPx;
}

/**
 * The machines that keep a part of their own at a step.
 *
 * @template T
 * @param {T[]} machines - Each machine that may have a part, at most two.
 * @param {MachinesGiveWay} giveWay - What has given way.
 * @returns {T[]} Those that keep one.
 */
export function partMachinesAtStep(machines, giveWay) {
    if (giveWay.foldsAllMachines)
        return [];
    return giveWay.foldsMachines ? machines.slice(0, 1) : machines;
}

/**
 * "+N machines" at a step.
 *
 * @param {object} widths - The machines with a part, and "+N machines" measured at each count it can show.
 * @param {MachinePartWidths[]} widths.machines - Each machine with a part of its own, at most two.
 * @param {number} widths.moreMachinesPx - With every machine above given a part; 0 for none.
 * @param {number} widths.moreMachinesFoldedPx - With only the first given one; 0 for none.
 * @param {number} widths.moreMachinesAllFoldedPx - Counting every machine.
 * @param {MachinesGiveWay} giveWay - What has given way.
 * @returns {number} Its width; 0 for none.
 */
function moreMachinesWidthAtStepPx({machines, moreMachinesPx, moreMachinesFoldedPx, moreMachinesAllFoldedPx},
    giveWay) {
    if (giveWay.foldsAllMachines)
        return moreMachinesAllFoldedPx;
    if (giveWay.foldsMachines && machines.length > 1)
        return moreMachinesFoldedPx;
    return moreMachinesPx;
}

/**
 * What gives way on a first line with other machines on it, and where the labels left are cut.
 *
 * @param {Parameters<typeof checksMachinesLineWidthPx>[0] & {contentWidthPx: number, localLabelPx: number,
 *     machineLabelPx: number}} line - The line's widths, as for checksMachinesLineWidthPx; the room inside the tile
 *     (lib/checksTileFit.js checksTileContentWidthPx); the laptop's first label (its first running check's, or the
 *     lead's); the first machine's first job label (0 for none).
 * @returns {{giveWay: MachinesGiveWay, machineLabelMostPx: number|null, localLabelMostPx: number|null}} The first step
 *     at which the line fits, or of the last two the one that leaves more room; the most the first machine's first job
 *     label may take, and the most the laptop's label may take, once nothing else can give way (null: drawn whole).
 */
export function checksMachinesGiveWay(line) {
    const {contentWidthPx, localLabelPx, machineLabelPx} = line;
    const uncut = {machineLabelMostPx: null, localLabelMostPx: null};
    if (!Number.isFinite(contentWidthPx))
        return {giveWay: MACHINES_GIVE_WAY_STEPS[0], ...uncut};
    const overflowAtStepPx = giveWay => checksMachinesLineWidthPx(line, giveWay) - contentWidthPx;
    const stepsBeforeLast = MACHINES_GIVE_WAY_STEPS.slice(0, -1);
    const fittingStep = stepsBeforeLast.find(giveWay => overflowAtStepPx(giveWay) <= 0);
    if (fittingStep !== undefined)
        return {giveWay: fittingStep, ...uncut};
    // Before the first machine folds into "+N machines", its first job label is cut, if that alone is enough.
    const stepBeforeLast = stepsBeforeLast[stepsBeforeLast.length - 1];
    const overflowBeforeLastPx = overflowAtStepPx(stepBeforeLast);
    const machineLabelRoomToCutPx = Math.max(0, machineLabelPx - MACHINE_LABEL_LEAST_PX);
    if (overflowBeforeLastPx <= machineLabelRoomToCutPx)
        return {giveWay: stepBeforeLast, machineLabelMostPx: machineLabelPx - overflowBeforeLastPx,
            localLabelMostPx: null};
    const lastStep = MACHINES_GIVE_WAY_STEPS[MACHINES_GIVE_WAY_STEPS.length - 1];
    const overflowAtLastPx = overflowAtStepPx(lastStep);
    // Counting the first machine in "+N machines" gives way only where it frees room.
    const overflowAtLeastBeforeLastPx = overflowBeforeLastPx - machineLabelRoomToCutPx;
    if (overflowAtLastPx >= overflowAtLeastBeforeLastPx) {
        const machineLabelMostPx = machineLabelRoomToCutPx > 0 ? MACHINE_LABEL_LEAST_PX : null;
        const localLabelMostPx = Math.max(0, localLabelPx - overflowAtLeastBeforeLastPx);
        return {giveWay: stepBeforeLast, machineLabelMostPx, localLabelMostPx};
    }
    if (overflowAtLastPx <= 0)
        return {giveWay: lastStep, ...uncut};
    const localLabelMostPx = Math.max(0, localLabelPx - overflowAtLastPx);
    return {giveWay: lastStep, machineLabelMostPx: null, localLabelMostPx};
}
