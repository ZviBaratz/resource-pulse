// What gives way on the checks queue's first line beside other machines (lib/checksMachinesFit.js), from text widths
// given by hand, at the laptop's 892 px, the narrower 564 and the narrowest 440.
import {test, assertEqual} from './harness.js';
// Read through the namespace, so a missing export fails its row rather than the whole run.
import * as machinesFit from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksMachinesFit.js';
import {checksHourBlockWidthPx, checksItemWidthPx, checksTileContentWidthPx} from
    '../extensions/resource-pulse@zvibaratz.github.io/lib/checksTileFit.js';
import {CHECKS_TILE_MARK_GAP_PX, CHECKS_TILE_MARK_SIZE_PX, CHECKS_TILE_WORD_GAP_PX} from
    '../extensions/resource-pulse@zvibaratz.github.io/lib/drawingConstants.js';

const TILE_WIDTHS_PX = Object.freeze([892, 564, 440]);
/** "1 h" and "now", as the tile's own fit rows have them. */
const HOUR_BLOCK_PX = checksHourBlockWidthPx({startPx: 18, endPx: 26});
/**
 * The widths St gives the texts in the rows' size: "npm test" and "17m", "just check" and "2m"; "buildbox",
 * "homelab", "vitest" and "4m", "tsc" and "1m", "cargo test", "preparing", "idle", "busy", "1 of 2 slots",
 * "no answer since 13:41", "load 6, 21G free", "reconnecting"; "+1", "+1 machine", "+2 machines", "+3 machines";
 * "held 12m", "waiting for memory", "no checks running", "last just check, 7m ago", "next: billing tables".
 */
const PX = Object.freeze({
    npmTest: 56, age17m: 24, justCheck: 68, age2m: 17, buildbox: 58, homelab: 52, vitest: 40, age4m: 17, tsc: 22,
    age1m: 17, cargoTest: 68, preparing: 62, idle: 24, busy: 30, slots: 76, noAnswer: 140, figures: 104, plusOne: 18,
    reconnecting: 80, plusOneMachine: 72, plusTwoMachines: 80, plusThreeMachines: 80, held: 60, heldWhy: 124,
    noneRunning: 116, latest: 150, next: 150,
});
/** "+N machines" by count. */
const MORE_MACHINES_PX = Object.freeze([0, PX.plusOneMachine, PX.plusTwoMachines, PX.plusThreeMachines]);
/** A machine's name and its state, a word's gap apart (checksMachineParts.js _headWidthPx). */
const WORD_GAP_PX = CHECKS_TILE_WORD_GAP_PX;
/** The play mark before a slots count, and its gap. */
const MARK_PART_PX = CHECKS_TILE_MARK_SIZE_PX + CHECKS_TILE_MARK_GAP_PX;

/**
 * @param {number} labelPx - The job's label.
 * @param {number} agePx - Its age; 0 for none.
 * @param {number} [phasePx] - Where it stands; 0 for none.
 * @returns {number} The job's width.
 */
const jobPx = (labelPx, agePx, phasePx = 0) => machinesFit.checksMachineJobWidthPx?.({labelPx, agePx, phasePx});

/**
 * @param {object} machine - A machine's widths, but its jobs with only their labels.
 * @param {Array<[number, number, number?]>} jobs - Each job's label, age and phase widths.
 * @returns {object} The machine's widths (lib/checksMachinesFit.js MachinePartWidths).
 */
const withJobs = (machine, jobs) => ({...machine, jobsPx: jobs.map(job => jobPx(...job)),
    jobsLabelOnlyPx: jobs.map(([labelPx]) => jobPx(labelPx, 0))});

/** The laptop running "npm test" 17m alone, and with "just check" 2m beside it. */
const ONE_RUNNING = {runningItemsPx: [checksItemWidthPx({labelPx: PX.npmTest, agePx: PX.age17m})], runningCount: 1,
    moreRunningPx: 0, moreRunningUnfoldedPx: 0, leadPx: 0, detailPx: 0, detailKind: null};
const TWO_RUNNING = {...ONE_RUNNING, runningCount: 2, moreRunningPx: PX.plusOne,
    runningItemsPx: [...ONE_RUNNING.runningItemsPx, checksItemWidthPx({labelPx: PX.justCheck, agePx: PX.age2m})]};
/** Nothing running: held 12m, waiting for memory; or none running, and the last one. */
const HELD = {runningItemsPx: [], runningCount: 0, moreRunningPx: 0, moreRunningUnfoldedPx: 0, leadPx: PX.held,
    detailPx: PX.heldWhy, detailKind: 'held'};
const IDLE_HERE = {...HELD, leadPx: PX.noneRunning, detailPx: PX.latest, detailKind: 'latest'};
/** Nothing running, between checks: "next: billing tables", with no detail. */
const NEXT_HERE = {...HELD, leadPx: PX.next, detailPx: 0, detailKind: null};
/** The laptop in each state it can be in. */
const LOCAL = Object.freeze({ONE_RUNNING, TWO_RUNNING, HELD, IDLE_HERE, NEXT_HERE});

/** A machine's part with no job named. */
const NO_JOBS = {jobsPx: [], jobsLabelOnlyPx: [], moreJobsPx: 0, moreJobsFoldedPx: 0, figuresPx: PX.figures};
/** The box in each state it can be in. */
const MACHINE = Object.freeze({
    oneJob: withJobs({...NO_JOBS, headPx: PX.buildbox}, [[PX.vitest, PX.age4m]]),
    twoJobs: withJobs({...NO_JOBS, headPx: PX.buildbox, moreJobsFoldedPx: PX.plusOne},
        [[PX.vitest, PX.age4m], [PX.tsc, PX.age1m]]),
    idle: {...NO_JOBS, headPx: PX.buildbox + WORD_GAP_PX + PX.idle},
    busy: {...NO_JOBS, headPx: PX.buildbox + WORD_GAP_PX + PX.busy},
    preparing: withJobs({...NO_JOBS, headPx: PX.buildbox}, [[PX.cargoTest, 0, PX.preparing]]),
    reconnecting: withJobs({...NO_JOBS, headPx: PX.buildbox}, [[PX.vitest, PX.age4m, PX.reconnecting]]),
    unnamed: {...NO_JOBS, headPx: PX.buildbox + WORD_GAP_PX + MARK_PART_PX + PX.slots},
    silent: {...NO_JOBS, headPx: PX.buildbox + WORD_GAP_PX + PX.noAnswer, figuresPx: 0},
    homelabIdle: {...NO_JOBS, headPx: PX.homelab + WORD_GAP_PX + PX.idle},
});

/**
 * @param {object} local - The laptop's own part.
 * @param {object[]} machines - Every machine; the first two have a part.
 * @param {object} [extra] - More of the line.
 * @returns {object} The line's widths, but its room.
 */
function lineOf(local, machines, extra = {}) {
    const partMachines = machines.slice(0, 2);
    const firstJobs = machines[0].jobsPx;
    const firstJobLabelPx = machines[0] === MACHINE.preparing ? PX.cargoTest : PX.vitest;
    return {
        local, machines: partMachines, moreMachinesPx: MORE_MACHINES_PX[machines.length - partMachines.length],
        moreMachinesFoldedPx: MORE_MACHINES_PX[machines.length - 1],
        moreMachinesAllFoldedPx: MORE_MACHINES_PX[machines.length],
        hourBlockPx: HOUR_BLOCK_PX, localLabelPx: local.runningItemsPx.length > 0 ? PX.npmTest : local.leadPx,
        machineLabelPx: firstJobs.length > 0 ? firstJobLabelPx : 0, ...extra,
    };
}

/**
 * @param {object} line - The line's widths, but its room.
 * @returns {Array<{given: string[], fits: boolean, cut: Array<number|null>}>} At each of the three widths: the steps
 *     taken, by name; whether the line then ends inside its room; and the labels' most widths (machine, laptop).
 */
function giveWayAtEachWidth(line) {
    return TILE_WIDTHS_PX.map(tileWidthPx => {
        const contentWidthPx = checksTileContentWidthPx(tileWidthPx);
        const fit = machinesFit.checksMachinesGiveWay?.({...line, contentWidthPx});
        const given = Object.keys(fit.giveWay).filter(stepName => fit.giveWay[stepName]);
        const cutPx = (fit.machineLabelMostPx === null ? 0 : line.machineLabelPx - fit.machineLabelMostPx) +
            (fit.localLabelMostPx === null ? 0 : line.localLabelPx - fit.localLabelMostPx);
        const fits = machinesFit.checksMachinesLineWidthPx(line, fit.giveWay) - cutPx <= contentWidthPx;
        return {given, fits, cut: [fit.machineLabelMostPx, fit.localLabelMostPx]};
    });
}

const UNCUT = [null, null];
const UP_TO_HOUR = ['hidesFigures', 'hidesLatestDetail', 'hidesHour'];

/** The two steps past the second machine's fold. */
const PAST_SECOND_MACHINE = ['hidesMachineJobWords', 'foldsAllMachines'];

test('checks machines fit: the steps give way in order: figures, the laptop\'s last check, the hour strip, the ' +
    'machine\'s second job, the laptop\'s second check, the words after "held", the second machine, the jobs\' ' +
    'ages, the first machine', () => {
    const steps = machinesFit.MACHINES_GIVE_WAY_STEPS;
    const lastStep = steps[steps.length - 1];
    assertEqual([steps.length, Object.keys(steps[0]).filter(name => steps[0][name]),
        Object.keys(lastStep).filter(name => !lastStep[name]), Object.keys(steps[1]).filter(name => steps[1][name]),
        Object.keys(steps[4]).filter(name => steps[4][name]), Object.keys(steps[7]).filter(name => !steps[7][name])],
    [10, [], [], ['hidesFigures'], [...UP_TO_HOUR, 'foldsMachineJobs'], PAST_SECOND_MACHINE]);
});

test('checks machines fit: one job: everything at 892 px; at 564 and 440 the figures give way, and the strip, and ' +
    'nothing is cut', () => {
    assertEqual(giveWayAtEachWidth(lineOf(ONE_RUNNING, [MACHINE.oneJob])), [
        {given: [], fits: true, cut: UNCUT},
        {given: ['hidesFigures'], fits: true, cut: UNCUT},
        {given: UP_TO_HOUR, fits: true, cut: UNCUT},
    ]);
});

test('checks machines fit: two jobs: both named at 892 and at 564 px, the strip given way at 564; at 440 still ' +
    'both with labels this short', () => {
    assertEqual(giveWayAtEachWidth(lineOf(ONE_RUNNING, [MACHINE.twoJobs])), [
        {given: [], fits: true, cut: UNCUT},
        {given: UP_TO_HOUR, fits: true, cut: UNCUT},
        {given: UP_TO_HOUR, fits: true, cut: UNCUT},
    ]);
});

test('checks machines fit: two jobs with longer labels: at 440 px the second becomes "+1"', () => {
    const longer = withJobs(MACHINE.twoJobs, [[PX.cargoTest, PX.age4m], [PX.cargoTest, PX.age1m]]);
    assertEqual(giveWayAtEachWidth(lineOf(ONE_RUNNING, [longer]))[2],
        {given: [...UP_TO_HOUR, 'foldsMachineJobs'], fits: true, cut: UNCUT});
});

test('checks machines fit: two checks at once on the laptop beside two on the box: all four at 892 px; the box\'s ' +
    'second job gives way before the laptop\'s second check', () => {
    assertEqual(giveWayAtEachWidth(lineOf(TWO_RUNNING, [MACHINE.twoJobs])).map(({given}) => given), [
        [], UP_TO_HOUR, [...UP_TO_HOUR, 'foldsMachineJobs', 'foldsLocalRunning'],
    ]);
});

test('checks machines fit: held while the box is idle: everything at 892 px, the strip given way at 564 and 440; ' +
    'on a line narrower still, the words after "held 12m"', () => {
    const line = lineOf(HELD, [MACHINE.idle]);
    const at330 = machinesFit.checksMachinesGiveWay?.({...line, contentWidthPx: 330}).giveWay;
    assertEqual([giveWayAtEachWidth(line), Object.keys(at330).filter(name => at330[name])], [[
        {given: [], fits: true, cut: UNCUT},
        {given: UP_TO_HOUR, fits: true, cut: UNCUT},
        {given: UP_TO_HOUR, fits: true, cut: UNCUT},
    ], [...UP_TO_HOUR, 'foldsMachineJobs', 'foldsLocalRunning', 'hidesHeldDetail']]);
});

test('checks machines fit: nothing running here and a check preparing there: the laptop\'s last check gives way ' +
    'before the strip, which a line 600 px wide keeps', () => {
    const line = lineOf(IDLE_HERE, [MACHINE.preparing]);
    const at600 = machinesFit.checksMachinesGiveWay?.({...line, contentWidthPx: 600}).giveWay;
    assertEqual([giveWayAtEachWidth(line).map(({given}) => given), Object.keys(at600).filter(name => at600[name])],
        [[['hidesFigures'], UP_TO_HOUR, UP_TO_HOUR], ['hidesFigures', 'hidesLatestDetail']]);
});

test('checks machines fit: two checks here, the box preparing and one more machine: at 440 px "preparing" gives ' +
    'way and the box\'s job label is cut, and the laptop\'s label is drawn whole', () => {
    const [, , narrowest] = giveWayAtEachWidth(lineOf(TWO_RUNNING, [MACHINE.preparing, MACHINE.homelabIdle]));
    const allButLastStep = Object.keys(machinesFit.MACHINES_GIVE_WAY_STEPS[0]).slice(0, -1);
    assertEqual(narrowest, {given: allButLastStep, fits: true, cut: [32, null]});
});

test('checks machines fit: between checks here beside a box that does not answer: the laptop\'s "next:" is drawn ' +
    'whole at each width', () => {
    const results = giveWayAtEachWidth(lineOf(NEXT_HERE, [MACHINE.silent]));
    assertEqual(results.map(({fits, cut}) => [fits, cut]), [[true, UNCUT], [true, UNCUT], [true, UNCUT]]);
});

test('checks machines fit: the box\'s job label is cut to its least before the first machine folds, and only ' +
    'where that alone is enough', () => {
    const longJob = withJobs(MACHINE.oneJob, [[300, PX.age4m]]);
    const line = lineOf(ONE_RUNNING, [longJob], {machineLabelPx: 300});
    const contentWidthPx = checksTileContentWidthPx(440);
    const fit = machinesFit.checksMachinesGiveWay?.({...line, contentWidthPx});
    const given = Object.keys(fit.giveWay).filter(name => fit.giveWay[name]);
    assertEqual([given.includes('foldsAllMachines'), fit.machineLabelMostPx > machinesFit.MACHINE_LABEL_LEAST_PX,
        fit.machineLabelMostPx < 300, fit.localLabelMostPx], [false, true, true, null]);
});

test('checks machines fit: the laptop\'s label is never cut while something else can give way: a laptop label ' +
    'too long for 440 px is cut only once every machine is counted in "+1 machine"', () => {
    const longLocal = {...ONE_RUNNING, runningItemsPx: [checksItemWidthPx({labelPx: 410, agePx: PX.age17m})]};
    const line = lineOf(longLocal, [MACHINE.twoJobs], {localLabelPx: 410});
    const [, , narrowest] = giveWayAtEachWidth(line);
    assertEqual({
        allGiven: narrowest.given.length, fits: narrowest.fits, machineCut: narrowest.cut[0],
        localCut: narrowest.cut[1] < 410,
    }, {allGiven: 9, fits: true, machineCut: null, localCut: true});
});

test('checks machines fit: one machine with a short name and no job is not counted in "+1 machine" where that ' +
    'is wider than its part: the laptop\'s long label keeps the room', () => {
    const shortIdle = {...NO_JOBS, headPx: 30};
    const longLocal = {...ONE_RUNNING, runningItemsPx: [checksItemWidthPx({labelPx: 400, agePx: PX.age17m})]};
    const line = lineOf(longLocal, [shortIdle], {localLabelPx: 400});
    const fit = machinesFit.checksMachinesGiveWay?.({...line, contentWidthPx: checksTileContentWidthPx(440)});
    const atLast = machinesFit.checksMachinesLineWidthPx(line, machinesFit.MACHINES_GIVE_WAY_STEPS.at(-1));
    const atBeforeLast = machinesFit.checksMachinesLineWidthPx(line, machinesFit.MACHINES_GIVE_WAY_STEPS.at(-2));
    assertEqual([atLast > atBeforeLast, fit.giveWay.foldsAllMachines, fit.giveWay.hidesMachineJobWords,
        fit.localLabelMostPx], [true, false, true, 400 - (atBeforeLast - checksTileContentWidthPx(440))]);
});

/** Every line the sweep draws: each laptop state beside each machine state, alone, with one more and with two more. */
const SWEPT_LINES = Object.entries(LOCAL).flatMap(([localName, local]) =>
    Object.entries(MACHINE).flatMap(([machineName, machine]) => [1, 2, 3].map(machineCount => ({
        name: `${localName} beside ${machineName} of ${machineCount}`,
        line: lineOf(local, [machine, ...Array(machineCount - 1).fill(MACHINE.homelabIdle)]),
    }))));

test('checks machines fit: in every state, with one to three machines, at every width, the laptop\'s label is cut ' +
    'only once the machines have given way as far as they can, and the line ends inside its room, so the tile keeps ' +
    'its size', () => {
    const wrongLines = SWEPT_LINES.flatMap(({name, line}) => giveWayAtEachWidth(line).flatMap(({given, fits, cut},
        widthIndex) => {
        const isMachineAtLeast = cut[0] === null || cut[0] === machinesFit.MACHINE_LABEL_LEAST_PX;
        const isLocalCutEarly = cut[1] !== null && !(given.includes('hidesMachineJobWords') && isMachineAtLeast);
        const isMachineCutPastLeast = cut[0] !== null && cut[0] < machinesFit.MACHINE_LABEL_LEAST_PX;
        return fits && !isLocalCutEarly && !isMachineCutPastLeast ? [] : [`${name} at ${TILE_WIDTHS_PX[widthIndex]}`];
    }));
    assertEqual(wrongLines, []);
});

test('checks machines fit: with the tests\' labels the laptop\'s label is never cut at 440 px or wider', () => {
    const cutLines = SWEPT_LINES.filter(({line}) => giveWayAtEachWidth(line).some(({cut}) => cut[1] !== null))
        .map(({name}) => name);
    assertEqual(cutLines, []);
});

/** The box with a name as short as can be and a job: its part at its least is narrower than "+1 machine". */
const TINY_HEAD_WITH_JOB = withJobs({...NO_JOBS, headPx: 12}, [[PX.vitest, PX.age4m]]);
/** The laptop running a check whose label is too long for the narrowest line beside any machine. */
const LONG_LOCAL_LABEL_PX = 400;
const LONG_RUNNING = {...ONE_RUNNING, runningItemsPx: [checksItemWidthPx({labelPx: LONG_LOCAL_LABEL_PX,
    agePx: PX.age17m})]};

test('checks machines fit: a laptop label too long for 440 px beside each machine state, with one to three ' +
    'machines, is cut by the least overflow the machines leave: with the first job label at its least, or with ' +
    'every machine counted in "+N machines", whichever is narrower; the first is taken where it is no wider', () => {
    const steps = machinesFit.MACHINES_GIVE_WAY_STEPS;
    const contentWidthPx = checksTileContentWidthPx(440);
    const outcomes = [...Object.values(MACHINE), TINY_HEAD_WITH_JOB].flatMap(machine => [1, 2, 3].map(machineCount => {
        const line = lineOf(LONG_RUNNING, [machine, ...Array(machineCount - 1).fill(MACHINE.homelabIdle)],
            {localLabelPx: LONG_LOCAL_LABEL_PX});
        const fit = machinesFit.checksMachinesGiveWay?.({...line, contentWidthPx});
        const labelRoomToCutPx = Math.max(0, line.machineLabelPx - machinesFit.MACHINE_LABEL_LEAST_PX);
        const overflowAtLeastPx = machinesFit.checksMachinesLineWidthPx(line, steps.at(-2)) - contentWidthPx -
            labelRoomToCutPx;
        const overflowAllFoldedPx = machinesFit.checksMachinesLineWidthPx(line, steps.at(-1)) - contentWidthPx;
        const isFoldNarrower = overflowAllFoldedPx < overflowAtLeastPx;
        const expectedLocalMostPx = LONG_LOCAL_LABEL_PX - Math.min(overflowAtLeastPx, overflowAllFoldedPx);
        const expectedMachineMostPx = !isFoldNarrower && labelRoomToCutPx > 0 ? machinesFit.MACHINE_LABEL_LEAST_PX
            : null;
        const isAsExpected = fit.localLabelMostPx === expectedLocalMostPx &&
            fit.machineLabelMostPx === expectedMachineMostPx && fit.giveWay.foldsAllMachines === isFoldNarrower;
        return {isAsExpected, staysWithLabelAtLeast: !isFoldNarrower && expectedMachineMostPx !== null};
    }));
    assertEqual([outcomes.every(({isAsExpected}) => isAsExpected),
        outcomes.some(({staysWithLabelAtLeast}) => staysWithLabelAtLeast)], [true, true]);
});

test('checks machines fit: a width that is not a number gives nothing way and cuts nothing', () => {
    const fit = machinesFit.checksMachinesGiveWay?.({...lineOf(ONE_RUNNING, [MACHINE.oneJob]),
        contentWidthPx: Number.NaN});
    assertEqual([fit.giveWay, fit.machineLabelMostPx, fit.localLabelMostPx],
        [machinesFit.MACHINES_GIVE_WAY_STEPS[0], null, null]);
});
