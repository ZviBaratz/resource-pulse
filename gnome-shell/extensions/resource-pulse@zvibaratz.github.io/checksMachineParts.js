// The other machines' parts of the checks queue's label line (checksTile.js): for each of the first two machines, a
// thin rule, its name and state, its jobs with "+N", and its load and free memory; then "+N machines" for the rest.
// Shell glue only: every word comes finished from lib/checksMachineWords.js and what gives way from
// lib/checksMachinesFit.js; this measures the texts St gives them, and assigns them.
//
// - Built once, with the tile, and hidden while there is no other machine: no update makes or destroys an actor.
// - The name, the state and the figures share the machine's tooltip and take no click; a named job has its own
//   tooltip and, where a session sent it through checks, the click to that session, as a check on the laptop does.
// - Texts and styles are set only where they changed, as everywhere in the tile; each "+N" is measured on a hidden
//   twin of its own for each count it can show, so a Sample with nothing new sets no text.
// - Each box whose last children come and go by visibility ends in an empty actor that stays shown
//   (cockpitTileBase.js newAlwaysShownEnd), so a change on a machine draws one frame, its own.
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {
    labelTextWidthPx, newAlwaysShownEnd, pixelLengthStyle, setActorStyle, setActorVisible, setLabelText,
} from './cockpitTileBase.js';
import {
    MOST_MACHINES_NAMED, MOST_MACHINE_JOBS_NAMED, checksMachinePartWords, checksMachinePointerWords,
    moreMachinesText, moreMachinesTooltipLines,
} from './lib/checksMachineWords.js';
import {checksMachineJobWidthPx, partMachinesAtStep} from './lib/checksMachinesFit.js';
import {
    CHECKS_TILE_MACHINE_GAP_PX, CHECKS_TILE_MARK_GAP_PX, CHECKS_TILE_MARK_SIZE_PX, CHECKS_TILE_RULE_GAP_PX,
    CHECKS_TILE_RULE_HEIGHT_PX, CHECKS_TILE_RULE_WIDTH_PX, CHECKS_TILE_WORD_GAP_PX, COCKPIT_ICON_NAMES,
} from './lib/drawingConstants.js';
import {LineKind} from './lib/measuredLengths.js';

const ITEM_STYLE_CLASS = 'rp-checks-item';
const RULE_STYLE_CLASS = 'rp-checks-rule';
const MARK_STYLE_CLASS = 'rp-checks-mark rp-checks-running';
const LABEL_STYLE_CLASS = LineKind.ROW;
const QUIET_STYLE_CLASS = `${LineKind.ROW} rp-checks-quiet`;
const MORE_STYLE_CLASS = `${LineKind.DETAIL} rp-checks-more`;
const NO_GAP_STYLE = pixelLengthStyle('margin-left', 0);
const WORD_GAP_STYLE = pixelLengthStyle('margin-left', CHECKS_TILE_WORD_GAP_PX);
const MARK_GAP_STYLE = pixelLengthStyle('margin-left', CHECKS_TILE_MARK_GAP_PX);
const MACHINE_GAP_STYLE = pixelLengthStyle('margin-left', CHECKS_TILE_MACHINE_GAP_PX);
const RULE_STYLE = pixelLengthStyle('width', CHECKS_TILE_RULE_WIDTH_PX) +
    pixelLengthStyle('height', CHECKS_TILE_RULE_HEIGHT_PX) + pixelLengthStyle('margin-left', CHECKS_TILE_RULE_GAP_PX) +
    pixelLengthStyle('margin-right', CHECKS_TILE_RULE_GAP_PX);

/**
 * @param {string} styleClass - Its classes.
 * @param {boolean} isCut - Whether it is cut with an ellipsis at the most width it is given.
 * @param {object} [extraProperties] - More of St.Label's properties.
 * @returns {St.Label} A label centred in its line.
 */
function newLineLabel(styleClass, isCut, extraProperties = {}) {
    const label = new St.Label({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER, ...extraProperties});
    label.clutter_text.ellipsize = isCut ? Pango.EllipsizeMode.END : Pango.EllipsizeMode.NONE;
    return label;
}

/**
 * @param {object} [extraProperties] - More of St.Icon's properties.
 * @returns {St.Icon} A teal play mark, as before a running check.
 */
function newPlayMark(extraProperties = {}) {
    return new St.Icon({
        style_class: MARK_STYLE_CLASS, icon_name: COCKPIT_ICON_NAMES.working, icon_size: CHECKS_TILE_MARK_SIZE_PX,
        y_align: Clutter.ActorAlign.CENTER, ...extraProperties,
    });
}

/**
 * @returns {St.Widget} The thin rule before a machine's part, with its room on each side.
 */
function newRule() {
    return new St.Widget({style_class: RULE_STYLE_CLASS, style: RULE_STYLE, y_align: Clutter.ActorAlign.CENTER});
}

/**
 * @typedef {object} HoverRowsOfTile The tile's hover rows, which these parts use as its own do (cockpitTileBase.js).
 * @property {function(St.Widget): object} add - Makes an actor a hover row.
 * @property {function(object, string[], (string|null)=): void} show - Shows a row with its lines and its click.
 * @property {function(object): void} hide - Hides a row.
 */

export class ChecksMachineParts {
    /**
     * Builds the parts at the end of a line, hidden.
     *
     * @param {St.BoxLayout} line - The label line; the parts are added to it in turn.
     * @param {HoverRowsOfTile} hoverRows - The tile's hover rows.
     */
    constructor(line, hoverRows) {
        this._hoverRows = hoverRows;
        this._machineSlots = Array.from({length: MOST_MACHINES_NAMED}, () => this._buildMachineSlot(line));
        this._moreMachinesBox = new St.BoxLayout({visible: false});
        this._moreMachinesBox.add_child(newRule());
        const moreActor = new St.BoxLayout({style_class: ITEM_STYLE_CLASS, track_hover: true});
        this._moreMachinesLabel = newLineLabel(MORE_STYLE_CLASS, false);
        moreActor.add_child(this._moreMachinesLabel);
        this._moreMachinesBox.add_child(moreActor);
        // The row is hidden with its box, as every hover row is, which would leave the rule last.
        this._moreMachinesBox.add_child(newAlwaysShownEnd());
        this._moreMachinesRow = hoverRows.add(moreActor);
        // Measure "+N machines" with every machine above given a part, with only the first, and with none; never
        // shown.
        this._moreMachinesTwin = newLineLabel(MORE_STYLE_CLASS, false, {visible: false});
        this._moreMachinesFoldedTwin = newLineLabel(MORE_STYLE_CLASS, false, {visible: false});
        this._moreMachinesAllFoldedTwin = newLineLabel(MORE_STYLE_CLASS, false, {visible: false});
        for (const actor of [this._moreMachinesBox, this._moreMachinesTwin, this._moreMachinesFoldedTwin,
            this._moreMachinesAllFoldedTwin])
            line.add_child(actor);
    }

    /**
     * Builds one machine's part: its rule, its head (name, play mark and state), two job slots, "+N" and its two
     * twins, and its figures.
     *
     * @param {St.BoxLayout} line - The line it stands on.
     * @returns {object} The slot.
     */
    _buildMachineSlot(line) {
        const box = new St.BoxLayout({visible: false});
        box.add_child(newRule());
        const headActor = new St.BoxLayout({style_class: ITEM_STYLE_CLASS, track_hover: true});
        const nameLabel = newLineLabel(QUIET_STYLE_CLASS, false);
        const stateMark = newPlayMark({visible: false, style: WORD_GAP_STYLE});
        const stateLabel = newLineLabel(QUIET_STYLE_CLASS, false);
        for (const headPart of [nameLabel, stateMark, stateLabel])
            headActor.add_child(headPart);
        box.add_child(headActor);
        const jobSlots = Array.from({length: MOST_MACHINE_JOBS_NAMED}, (_, jobIndex) => {
            const jobActor = new St.BoxLayout({style_class: ITEM_STYLE_CLASS, track_hover: true,
                visible: false, style: MACHINE_GAP_STYLE});
            // Only the first machine's first job is ever cut (lib/checksMachinesFit.js), and the second machine's slot
            // is never given a most width, so ellipsizing each slot's first job draws the same.
            const labelLabel = newLineLabel(LABEL_STYLE_CLASS, jobIndex === 0, {style: MARK_GAP_STYLE});
            const ageLabel = newLineLabel(QUIET_STYLE_CLASS, false);
            const phaseLabel = newLineLabel(QUIET_STYLE_CLASS, false);
            // The age and the phase give way, which would leave the label last.
            for (const jobPart of [newPlayMark(), labelLabel, ageLabel, phaseLabel, newAlwaysShownEnd()])
                jobActor.add_child(jobPart);
            box.add_child(jobActor);
            return {hoverRow: this._hoverRows.add(jobActor), labelLabel, ageLabel, phaseLabel};
        });
        const moreActor = new St.BoxLayout({style_class: ITEM_STYLE_CLASS, track_hover: true, visible: false,
            style: MACHINE_GAP_STYLE});
        const moreLabel = newLineLabel(MORE_STYLE_CLASS, false);
        moreActor.add_child(moreLabel);
        box.add_child(moreActor);
        const figuresActor = new St.BoxLayout({style_class: ITEM_STYLE_CLASS, track_hover: true, visible: false,
            style: MACHINE_GAP_STYLE});
        const figuresLabel = newLineLabel(MORE_STYLE_CLASS, false);
        figuresActor.add_child(figuresLabel);
        box.add_child(figuresActor);
        // As jobs come and go and the figures give way, the head, a job, "+N" or the figures would be last.
        box.add_child(newAlwaysShownEnd());
        line.add_child(box);
        const moreTwin = newLineLabel(MORE_STYLE_CLASS, false, {visible: false});
        const moreFoldedTwin = newLineLabel(MORE_STYLE_CLASS, false, {visible: false});
        line.add_child(moreTwin);
        line.add_child(moreFoldedTwin);
        return {
            box, nameLabel, stateMark, stateLabel, jobSlots, moreLabel, moreTwin, moreFoldedTwin, figuresLabel,
            headRow: this._hoverRows.add(headActor), moreRow: this._hoverRows.add(moreActor),
            figuresRow: this._hoverRows.add(figuresActor), jobLabelMostPx: null,
        };
    }

    /**
     * Measures each machine's part as it would be drawn with nothing given way, and "+N" and "+N machines" at each
     * count they can show, for lib/checksMachinesFit.js checksMachinesGiveWay.
     *
     * @param {Array<import('./lib/checksProtocol.js').Machine>} machines - The other machines, at least one.
     * @param {{nowUsec: number, formatClock: function(number): string}} reading - How they are read.
     * @returns {{machines: object[], moreMachinesPx: number, moreMachinesFoldedPx: number,
     *     moreMachinesAllFoldedPx: number, machineLabelPx: number}} The widths (lib/checksMachinesFit.js
     *     MachinePartWidths), and the first machine's first job label.
     */
    measure(machines, reading) {
        const partMachines = machines.slice(0, MOST_MACHINES_NAMED);
        const machineWidths = partMachines.map((machine, slotIndex) => {
            const slot = this._machineSlots[slotIndex];
            const words = checksMachinePartWords(machine, reading);
            const foldedWords = checksMachinePartWords(machine, {...reading, mostJobsNamed: 1});
            this._setHeadText(slot, words);
            const jobsPx = words.jobs.map((jobWords, jobIndex) =>
                this._setJobText(slot.jobSlots[jobIndex], jobWords));
            const jobsLabelOnlyPx = words.jobs.map((_, jobIndex) => checksMachineJobWidthPx({
                labelPx: labelTextWidthPx(slot.jobSlots[jobIndex].labelLabel), agePx: 0, phasePx: 0,
            }));
            setLabelText(slot.figuresLabel, words.figuresText ?? '');
            return {
                headPx: this._headWidthPx(slot, words), jobsPx, jobsLabelOnlyPx,
                moreJobsPx: twinTextWidthPx(slot.moreTwin, words.moreJobsText),
                moreJobsFoldedPx: twinTextWidthPx(slot.moreFoldedTwin, foldedWords.moreJobsText),
                figuresPx: labelTextWidthPx(slot.figuresLabel),
            };
        });
        const firstJobLabel = this._machineSlots[0].jobSlots[0].labelLabel;
        const hasFirstJob = machineWidths[0].jobsPx.length > 0;
        return {
            machines: machineWidths,
            moreMachinesPx: twinTextWidthPx(this._moreMachinesTwin, moreMachinesText(machines.length -
                partMachines.length)),
            moreMachinesFoldedPx: twinTextWidthPx(this._moreMachinesFoldedTwin, moreMachinesText(machines.length - 1)),
            moreMachinesAllFoldedPx: twinTextWidthPx(this._moreMachinesAllFoldedTwin,
                moreMachinesText(machines.length)),
            machineLabelPx: hasFirstJob ? labelTextWidthPx(firstJobLabel) : 0,
        };
    }

    /**
     * Shows the machines' parts as what has given way leaves them.
     *
     * @param {Array<import('./lib/checksProtocol.js').Machine>} machines - The other machines, at least one.
     * @param {object} drawing - How they are drawn.
     * @param {import('./lib/checksMachinesFit.js').MachinesGiveWay} drawing.giveWay - What has given way.
     * @param {number|null} drawing.machineLabelMostPx - The most the first machine's first job label may take; null
     *     for its whole width.
     * @param {{nowUsec: number, formatClock: function(number): string}} drawing.reading - How they are read.
     * @returns {void}
     */
    show(machines, {giveWay, machineLabelMostPx, reading}) {
        const partCount = partMachinesAtStep(machines.slice(0, MOST_MACHINES_NAMED), giveWay).length;
        const mostJobsNamed = giveWay.foldsMachineJobs ? 1 : MOST_MACHINE_JOBS_NAMED;
        this._machineSlots.forEach((slot, slotIndex) => {
            const machine = slotIndex < partCount ? machines[slotIndex] : undefined;
            if (machine === undefined) {
                this._hideMachineSlot(slot);
                return;
            }
            const words = checksMachinePartWords(machine, {...reading, mostJobsNamed});
            const labelMostPx = slotIndex === 0 ? machineLabelMostPx : null;
            this._showMachineSlot(slot, words, checksMachinePointerWords(machine, words, reading), {
                hidesFigures: giveWay.hidesFigures, hidesJobWords: giveWay.hidesMachineJobWords, labelMostPx,
            });
        });
        const restMachines = machines.slice(partCount);
        const restText = moreMachinesText(restMachines.length);
        setActorVisible(this._moreMachinesBox, restText !== null);
        if (restText === null) {
            this._hoverRows.hide(this._moreMachinesRow);
            return;
        }
        setLabelText(this._moreMachinesLabel, restText);
        this._hoverRows.show(this._moreMachinesRow, moreMachinesTooltipLines(restMachines, reading.formatClock));
    }

    /**
     * Hides every part, for checks with no other machine, or none known.
     *
     * @returns {void}
     */
    hide() {
        for (const slot of this._machineSlots)
            this._hideMachineSlot(slot);
        setActorVisible(this._moreMachinesBox, false);
        this._hoverRows.hide(this._moreMachinesRow);
    }

    /**
     * @param {object} slot - A machine's slot.
     * @param {import('./lib/checksMachineWords.js').MachinePartWords} words - Its words.
     * @param {import('./lib/checksMachineWords.js').MachinePointerWords} pointerWords - What the pointer finds.
     * @param {{hidesFigures: boolean, hidesJobWords: boolean, labelMostPx: number|null}} drawing - Whether its figures
     *     gave way, and its jobs' ages and the words after them; and the most its first job label may take (null:
     *     whole).
     * @returns {void}
     */
    _showMachineSlot(slot, words, pointerWords, {hidesFigures, hidesJobWords, labelMostPx}) {
        setActorVisible(slot.box, true);
        this._setHeadText(slot, words);
        this._hoverRows.show(slot.headRow, pointerWords.machineTooltipLines);
        slot.jobSlots.forEach((jobSlot, jobIndex) => {
            const jobWords = words.jobs[jobIndex];
            if (jobWords === undefined) {
                this._hoverRows.hide(jobSlot.hoverRow);
                return;
            }
            this._setJobText(jobSlot, jobWords);
            // The words keep their texts where they give way, so the next Sample's measure sets none. They are
            // hidden by visibility, not opacity (cockpitTileBase.js), since what gives way must give up its room.
            setActorVisible(jobSlot.ageLabel, !hidesJobWords);
            setActorVisible(jobSlot.phaseLabel, !hidesJobWords);
            const {tooltipLines, sessionId} = pointerWords.jobs[jobIndex];
            this._hoverRows.show(jobSlot.hoverRow, tooltipLines, sessionId);
        });
        this._capFirstJobLabel(slot, labelMostPx);
        if (words.moreJobsText === null) {
            this._hoverRows.hide(slot.moreRow);
        } else {
            setLabelText(slot.moreLabel, words.moreJobsText);
            this._hoverRows.show(slot.moreRow, pointerWords.moreJobsTooltipLines);
        }
        const figuresText = hidesFigures ? null : words.figuresText;
        if (figuresText === null) {
            this._hoverRows.hide(slot.figuresRow);
            return;
        }
        setLabelText(slot.figuresLabel, figuresText);
        this._hoverRows.show(slot.figuresRow, pointerWords.machineTooltipLines);
    }

    /**
     * @param {object} slot - A machine's slot.
     * @returns {void}
     */
    _hideMachineSlot(slot) {
        setActorVisible(slot.box, false);
        for (const hoverRow of [slot.headRow, ...slot.jobSlots.map(jobSlot => jobSlot.hoverRow), slot.moreRow,
            slot.figuresRow])
            this._hoverRows.hide(hoverRow);
    }

    /**
     * Gives the first job label the most width it may take, or takes that away; the style is set only where it
     * changed.
     *
     * @param {object} slot - A machine's slot.
     * @param {number|null} labelMostPx - The most; null for none.
     * @returns {void}
     */
    _capFirstJobLabel(slot, labelMostPx) {
        if (labelMostPx === slot.jobLabelMostPx)
            return;
        slot.jobLabelMostPx = labelMostPx;
        const capStyle = labelMostPx === null ? '' : pixelLengthStyle('max-width', labelMostPx);
        setActorStyle(slot.jobSlots[0].labelLabel, MARK_GAP_STYLE + capStyle);
    }

    /**
     * Sets the head's texts: the name, and the state with its mark where it names no job.
     *
     * @param {object} slot - A machine's slot.
     * @param {import('./lib/checksMachineWords.js').MachinePartWords} words - Its words.
     * @returns {void}
     */
    _setHeadText(slot, {name, stateText, isStateRunning}) {
        setLabelText(slot.nameLabel, name);
        setActorVisible(slot.stateMark, isStateRunning);
        setLabelText(slot.stateLabel, stateText ?? '');
        const stateGapStyle = stateText === null ? NO_GAP_STYLE : (isStateRunning ? MARK_GAP_STYLE : WORD_GAP_STYLE);
        setActorStyle(slot.stateLabel, stateGapStyle);
    }

    /**
     * @param {object} slot - A machine's slot, its head's texts set.
     * @param {import('./lib/checksMachineWords.js').MachinePartWords} words - Its words.
     * @returns {number} The head's width: the name, then the state after a word's gap, with its mark where it has one.
     */
    _headWidthPx(slot, {stateText, isStateRunning}) {
        const namePx = labelTextWidthPx(slot.nameLabel);
        if (stateText === null)
            return namePx;
        const markPartPx = isStateRunning ? CHECKS_TILE_MARK_SIZE_PX + CHECKS_TILE_MARK_GAP_PX : 0;
        return namePx + CHECKS_TILE_WORD_GAP_PX + markPartPx + labelTextWidthPx(slot.stateLabel);
    }

    /**
     * Sets a job's texts, each word's gap only where its text is drawn.
     *
     * @param {object} jobSlot - A job's slot.
     * @param {import('./lib/checksMachineWords.js').MachineJobWords} jobWords - Its words.
     * @returns {number} The job's width (lib/checksMachinesFit.js checksMachineJobWidthPx).
     */
    _setJobText(jobSlot, {label, ageText, phaseText}) {
        setLabelText(jobSlot.labelLabel, label);
        setLabelText(jobSlot.ageLabel, ageText ?? '');
        setActorStyle(jobSlot.ageLabel, ageText === null ? NO_GAP_STYLE : WORD_GAP_STYLE);
        setLabelText(jobSlot.phaseLabel, phaseText ?? '');
        setActorStyle(jobSlot.phaseLabel, phaseText === null ? NO_GAP_STYLE : WORD_GAP_STYLE);
        return checksMachineJobWidthPx({
            labelPx: labelTextWidthPx(jobSlot.labelLabel), agePx: labelTextWidthPx(jobSlot.ageLabel),
            phasePx: labelTextWidthPx(jobSlot.phaseLabel),
        });
    }
}

/**
 * Measures a "+N" text on a hidden twin; the text is set only where it changed.
 *
 * @param {St.Label} twinLabel - The twin.
 * @param {string|null} text - The text; null for none.
 * @returns {number} Its width; 0 for none.
 */
function twinTextWidthPx(twinLabel, text) {
    setLabelText(twinLabel, text ?? '');
    return labelTextWidthPx(twinLabel);
}
