// The cockpit's checks queue tile: two lines with one height in every state. The label line says what runs (a teal
// play mark, each check named with its run, "alone" for one that runs by itself), or "next:" and the first waiting
// between two checks, or "held" with how long and why (amber from five minutes), or that none runs and which ran last,
// or "Checks" and "no data"; top right stands the queue's last hour, a session's strip between "1 h" and "now". The
// waiting line says how many wait, names the next ones with their waits, then "+N more". Shell glue only: every word
// comes finished from lib/checksTileWords.js and every length from lib/checksTileFit.js, and the tile only assigns
// them, on the base every cockpit tile shares (cockpitTileBase.js).
//
// - Built once, with the tile: no update makes or destroys an actor. Each line is the row line box tall, so the tile
//   keeps the composition's height (sizes.checks.heightPx) in every state.
// - How many checks each line names is decided at the update, from the widths St gives the texts (each read off its
//   own label, after its style), never inside a layout or a paint: the words are first asked for at their most, each
//   text measured, and then asked for again with the counts that fit. Each "+N" is measured at its widest, on a hidden
//   twin of its own line, so its room never falls short of the line drawn, and a Sample where neither count changed
//   sets no text on either. The first running check is named however narrow the line, and its label is cut with an
//   ellipsis at the room the line leaves it (lib/checksTileFit.js checksFirstRunningLabelMostPx), so a long label
//   gives way before the hour strip.
// - Each named check, "+1", "+N more" and the lead while it has a tooltip ("held", "next:") is a hover row with its
//   tooltip. A check a session queued takes a click, "next:" too where it names one, which goes to that session's
//   pane as a Sessions row does (onSessionActivated), with the hand; the others take none. The strip has no tooltip.
// - A box whose last children come and go by visibility ends in an empty actor that stays shown (cockpitTileBase.js
//   newAlwaysShownEnd), so a change of the queue draws one frame, its own.
// - Other machines checks-gate links to stand after the laptop's own part, each after a thin rule
//   (checksMachineParts.js). With any, what the line names is decided as one: things give way in a fixed order, and the
//   laptop's own label is the last to be cut (lib/checksMachinesFit.js). With none, the line is fitted as above.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {newChecksHourStrip, showChecksHour} from './checksHourStrip.js';
import {ChecksMachineParts} from './checksMachineParts.js';
import {formatClockLabel} from './cockpitSourceDrawing.js';
import {
    CockpitTileBase, labelTextWidthPx, newAlwaysShownEnd, pixelLengthStyle, setActorOpaque, setActorStyle,
    setActorVisible, setLabelText, swapStyleClass,
} from './cockpitTileBase.js';
import {
    checksFirstRunningLabelMostPx, checksHourBlockWidthPx, checksItemWidthPx, checksLabelLineRoomPx,
    checksNamedCountThatFits, checksTileContentWidthPx,
} from './lib/checksTileFit.js';
import {MACHINES_GIVE_WAY_STEPS, checksMachinesGiveWay} from './lib/checksMachinesFit.js';
import {
    ChecksTileState, MOST_RUNNING_NAMED, MOST_WAITING_NAMED, checksTilePointerWords, checksTileWords,
} from './lib/checksTileWords.js';
import {
    CHECKS_TILE_ITEM_GAP_PX, CHECKS_TILE_LINE_GAP_PX, CHECKS_TILE_MARK_GAP_PX, CHECKS_TILE_MARK_SIZE_PX,
    CHECKS_TILE_PADDING_TOP_PX, CHECKS_TILE_STRIP_GAP_PX, CHECKS_TILE_WORD_GAP_PX, COCKPIT_ICON_NAMES,
} from './lib/drawingConstants.js';
import {LineKind} from './lib/measuredLengths.js';
import {SESSIONS_TILE_COLUMN_LABELS} from './lib/sessionsTileContent.js';
import {lineBoxOrDefaultPx} from './lib/tileLineBoxes.js';

const TILE_STYLE_CLASS = 'rp-checks-tile';
const NO_DATA_STYLE_CLASS = 'rp-checks-no-data';
const ITEM_STYLE_CLASS = 'rp-checks-item';
const MARK_STYLE_CLASS = 'rp-checks-mark';
const LABEL_STYLE_CLASS = LineKind.ROW;
const QUIET_STYLE_CLASS = `${LineKind.ROW} rp-checks-quiet`;
const COUNT_STYLE_CLASS = `${LineKind.ROW} rp-checks-count`;
const MORE_STYLE_CLASS = `${LineKind.DETAIL} rp-checks-more`;
const SCALE_STYLE_CLASS = `${LineKind.SCALE} rp-checks-scale`;
/** The mark's ink while a check runs, and the mark's and the lead's once the queue is amber; none otherwise. */
const RUNNING_INK_CLASS = 'rp-checks-running';
const AMBER_INK_CLASS = 'rp-checks-amber';
/** The mark before the label line, by state; none for a state without one. */
const MARK_ICON_NAME_BY_STATE = Object.freeze({
    [ChecksTileState.RUNNING]: COCKPIT_ICON_NAMES.working,
    [ChecksTileState.BETWEEN]: COCKPIT_ICON_NAMES.working,
    [ChecksTileState.HELD]: COCKPIT_ICON_NAMES.idle,
});
/** "18" and "checks waiting" are one phrase: a word's space between them, which the text carries. */
const WORD_SPACE = ' ';
const NO_GAP_PX = 0;
const ITEM_GAP_STYLE = pixelLengthStyle('margin-left', CHECKS_TILE_ITEM_GAP_PX);
const WORD_GAP_STYLE = pixelLengthStyle('margin-left', CHECKS_TILE_WORD_GAP_PX);
const NO_GAP_STYLE = pixelLengthStyle('margin-left', NO_GAP_PX);
const STRIP_GAP_STYLE = pixelLengthStyle('margin-left', CHECKS_TILE_STRIP_GAP_PX);
/** Which of the lead's details gives way beside other machines, by state (lib/checksMachinesFit.js). */
const DETAIL_KIND_BY_STATE = Object.freeze({[ChecksTileState.IDLE]: 'latest', [ChecksTileState.HELD]: 'held'});
/** What has given way before the tile has a width: nothing. */
const MACHINES_NOTHING_GIVEN_WAY = MACHINES_GIVE_WAY_STEPS[0];
/** How the tile reads the checks before its first update: none known, from a sampler not yet silent. */
const READING_BEFORE_ANY_UPDATE = Object.freeze({nowUsec: 0, isSamplerSilent: false, samplerHeardAtUsec: null});

/** The step at which each kind of the lead's detail gives way beside other machines (lib/checksMachinesFit.js). */
const GIVE_WAY_STEP_BY_DETAIL_KIND = Object.freeze({latest: 'hidesLatestDetail', held: 'hidesHeldDetail'});

/**
 * Whether the lead's detail has given way beside other machines: "last …, 7m ago" or the words after "held", each at
 * its step.
 *
 * @param {{state: string}} words - The words.
 * @param {import('./lib/checksMachinesFit.js').MachinesGiveWay} giveWay - What has given way.
 * @returns {boolean} True where it is left out.
 */
function isDetailGivenWay({state}, giveWay) {
    const stepName = GIVE_WAY_STEP_BY_DETAIL_KIND[DETAIL_KIND_BY_STATE[state]];
    return stepName !== undefined && giveWay[stepName];
}

/**
 * A label whose text is never cut, centred in its line.
 *
 * @param {string} styleClass - Its classes.
 * @param {object} [extraProperties] - More of St.Label's properties.
 * @returns {St.Label} The label.
 */
function newUncutLabel(styleClass, extraProperties = {}) {
    const label = new St.Label({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER, ...extraProperties});
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

/**
 * A label that is cut with an ellipsis where its line has no room for it all.
 *
 * @param {string} styleClass - Its classes.
 * @returns {St.Label} The label.
 */
function newCutLabel(styleClass) {
    const label = new St.Label({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER});
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return label;
}

/**
 * Makes an actor follow the pointer's hover, so it takes the hover class and its row shows a tooltip, only where that
 * changed. In St, turning tracking on sets `hover` from where the pointer is, and turning it off clears `hover`.
 *
 * @param {St.Widget} actor - A hover row's actor.
 * @param {boolean} isTracked - True to follow the hover.
 * @returns {void}
 */
function setHoverTracked(actor, isTracked) {
    if (actor.track_hover !== isTracked)
        actor.track_hover = isTracked;
}

/**
 * @param {number} lineHeightPx - A line's height.
 * @returns {string} The style of a line that is that tall whatever it holds.
 */
function lineHeightStyle(lineHeightPx) {
    return pixelLengthStyle('height', lineHeightPx) + pixelLengthStyle('min-height', lineHeightPx);
}

export const ChecksTile = GObject.registerClass(
class ChecksTile extends CockpitTileBase {
    /**
     * Builds the tile, saying "Checks" and "no data" until its first update.
     *
     * @param {object} options - The tile's options.
     * @param {import('./cockpitTooltip.js').CockpitTooltip} options.tooltip - The tooltip every tile shares.
     * @param {function(string): void} options.onSessionActivated - Called with a session's id when a check it queued
     *     is clicked.
     * @returns {void}
     */
    _init({tooltip, onSessionActivated}) {
        // The base pads above and below alike: the tile's padding below is its padding above.
        super._init({
            tooltip, tileStyleClass: TILE_STYLE_CLASS, noDataStyleClass: NO_DATA_STYLE_CLASS,
            paddingBlockPx: CHECKS_TILE_PADDING_TOP_PX, onRowActivated: onSessionActivated,
        });
        this._contentWidthPx = null;
        this._rowLinePx = null;
        this._buildLabelLine();
        this._buildWaitingLine();
        this._applyLineHeights(lineBoxOrDefaultPx(null, LineKind.ROW));
        this.update(null, READING_BEFORE_ANY_UPDATE);
    }

    /**
     * Takes the tile's rectangle and the row line box it draws its lines in, then draws its latest update again.
     *
     * @param {object} layout - The tile's layout (lib/cockpitLayerParts.js cockpitTileLayout).
     * @param {number} layout.widthPx - Its width.
     * @param {number} layout.heightPx - Its height: the composition's sizes.checks.heightPx.
     * @param {object} layout.lineBoxesPx - The measured line boxes, by LineKind.
     * @returns {void}
     */
    setLayout({widthPx, heightPx, lineBoxesPx}) {
        if (this._isDestroyed)
            return;
        this.setTileSize(widthPx, heightPx);
        const contentWidthPx = checksTileContentWidthPx(widthPx);
        const rowLinePx = lineBoxOrDefaultPx(lineBoxesPx, LineKind.ROW);
        // New lengths move the checks, and no leave-event is promised for a row moved from under the pointer.
        if (contentWidthPx !== this._contentWidthPx || rowLinePx !== this._rowLinePx)
            this._hideTooltipIfAnyRowHovered();
        this._contentWidthPx = contentWidthPx;
        this._applyLineHeights(rowLinePx);
        this._redrawLatestRender();
    }

    /**
     * Draws the checks as they stand at the clock handed in. Frozen, it is only recorded.
     *
     * @param {import('./lib/checksProtocol.js').Checks|null} checks - The checks; null while not known.
     * @param {object} reading - How they are read.
     * @param {number} reading.nowUsec - The wall clock, in microseconds.
     * @param {boolean} reading.isSamplerSilent - The sampler has stopped sending its Samples.
     * @param {number|null} reading.samplerHeardAtUsec - When it was last heard, on the wall clock; null for never.
     * @returns {void}
     */
    update(checks, {nowUsec, isSamplerSilent, samplerHeardAtUsec}) {
        if (this._isDestroyed)
            return;
        // lib/checksTileWords.js checksTileWords's options, but the counts: "no data since" says the time as every
        // card does.
        const wordsReading = {nowUsec, isSamplerSilent, samplerHeardAtUsec, formatClock: formatClockLabel};
        this._renderUnlessFrozen(() => this._renderChecks(checks, wordsReading));
    }

    /**
     * Builds the label line: the mark, two running checks, "+1", the lead and its detail, a spacer, and the hour's
     * block.
     *
     * @returns {void}
     */
    _buildLabelLine() {
        this._labelLine = new St.BoxLayout({orientation: Clutter.Orientation.HORIZONTAL, x_expand: true});
        this._markIcon = new St.Icon({
            style_class: MARK_STYLE_CLASS, icon_size: CHECKS_TILE_MARK_SIZE_PX,
            y_align: Clutter.ActorAlign.CENTER, opacity: 0,
            style: pixelLengthStyle('margin-right', CHECKS_TILE_MARK_GAP_PX),
        });
        this._markInkClass = null;
        this._labelLine.add_child(this._markIcon);
        // The first running check stands right after the mark, which carries its own gap; named however narrow the
        // line, it alone can be too wide for it, so its label alone is cut.
        this._runningSlots = Array.from({length: MOST_RUNNING_NAMED}, (_, slotIndex) =>
            this._buildCheckSlot(this._labelLine, {isFirstOnLine: slotIndex === 0, isLabelCut: slotIndex === 0}));
        this._moreRunning = this._buildMoreRow(this._labelLine, MORE_STYLE_CLASS);
        // Measure "+1" for this line, after one check named and, beside other machines, after two; never shown.
        this._moreRunningTwinLabel = newUncutLabel(MORE_STYLE_CLASS, {visible: false});
        this._labelLine.add_child(this._moreRunningTwinLabel);
        this._moreRunningUnfoldedTwinLabel = newUncutLabel(MORE_STYLE_CLASS, {visible: false});
        this._labelLine.add_child(this._moreRunningUnfoldedTwinLabel);
        // It follows the hover only while it has a tooltip (_showLead).
        const leadActor = new St.BoxLayout({style_class: ITEM_STYLE_CLASS, track_hover: false, visible: false});
        this._leadLabel = newCutLabel(LABEL_STYLE_CLASS);
        this._leadInkClass = null;
        this._detailLabel = newCutLabel(QUIET_STYLE_CLASS);
        leadActor.add_child(this._leadLabel);
        leadActor.add_child(this._detailLabel);
        // The detail gives way beside other machines, which would leave the lead's label last.
        leadActor.add_child(newAlwaysShownEnd());
        this._labelLine.add_child(leadActor);
        this._leadRow = this._addHoverRow(leadActor);
        this._leadLabelMostPx = null;
        this._machineParts = new ChecksMachineParts(this._labelLine, {
            add: actor => this._addHoverRow(actor),
            show: (hoverRow, tooltipLines, rowId) => this._showHoverRow(hoverRow, tooltipLines, rowId),
            hide: hoverRow => this._hideHoverRow(hoverRow),
        });
        this._labelLine.add_child(new St.Widget({x_expand: true}));
        this._hourBox = new St.BoxLayout({style: STRIP_GAP_STYLE, y_align: Clutter.ActorAlign.CENTER});
        this._scaleStartLabel = newUncutLabel(SCALE_STYLE_CLASS, {text: SESSIONS_TILE_COLUMN_LABELS.stripStart});
        this._hourStrip = newChecksHourStrip(STRIP_GAP_STYLE);
        this._scaleEndLabel = newUncutLabel(SCALE_STYLE_CLASS, {text: SESSIONS_TILE_COLUMN_LABELS.stripEnd,
            style: STRIP_GAP_STYLE});
        for (const hourPart of [this._scaleStartLabel, this._hourStrip.area, this._scaleEndLabel])
            this._hourBox.add_child(hourPart);
        this._labelLine.add_child(this._hourBox);
        // The hour gives way beside other machines, which would leave the spacer last.
        this._labelLine.add_child(newAlwaysShownEnd());
        this._dataBox.add_child(this._labelLine);
    }

    /**
     * Builds the waiting line: the count and its words, four waiting checks, "+N more", its hidden twin and the line's
     * end.
     *
     * @returns {void}
     */
    _buildWaitingLine() {
        this._waitingLine = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL, x_expand: true,
            style: pixelLengthStyle('margin-top', CHECKS_TILE_LINE_GAP_PX),
        });
        this._countLabel = newUncutLabel(COUNT_STYLE_CLASS);
        this._waitingWordsLabel = newUncutLabel(QUIET_STYLE_CLASS);
        this._waitingLine.add_child(this._countLabel);
        this._waitingLine.add_child(this._waitingWordsLabel);
        // Every waiting check stands after the count, or after the check before it.
        this._waitingSlots = Array.from({length: MOST_WAITING_NAMED}, () =>
            this._buildCheckSlot(this._waitingLine, {isFirstOnLine: false, isLabelCut: false}));
        this._moreWaiting = this._buildMoreRow(this._waitingLine, MORE_STYLE_CLASS);
        // Measures "+N more" at its widest for this line; never shown.
        this._moreWaitingTwinLabel = newUncutLabel(MORE_STYLE_CLASS, {visible: false});
        this._waitingLine.add_child(this._moreWaitingTwinLabel);
        // By the queue's state "+N more", a waiting check or the words would be last.
        this._waitingLine.add_child(newAlwaysShownEnd());
        this._dataBox.add_child(this._waitingLine);
    }

    /**
     * Builds one named check's slot on a line: its label, "alone" and its age, a hover row.
     *
     * @param {St.BoxLayout} line - The line it stands on.
     * @param {object} place - Where it stands on it, and how.
     * @param {boolean} place.isFirstOnLine - It stands first, with no gap before it; otherwise
     *     CHECKS_TILE_ITEM_GAP_PX after what is before it.
     * @param {boolean} place.isLabelCut - Its label is cut with an ellipsis at the most width it is given
     *     (_capFirstRunningLabel); otherwise never cut.
     * @returns {{hoverRow: object, labelLabel: St.Label, aloneLabel: St.Label, ageLabel: St.Label}} The slot.
     */
    _buildCheckSlot(line, {isFirstOnLine, isLabelCut}) {
        const slotActor = new St.BoxLayout({
            style_class: ITEM_STYLE_CLASS, track_hover: true, visible: false,
            style: isFirstOnLine ? NO_GAP_STYLE : ITEM_GAP_STYLE,
        });
        const labelLabel = isLabelCut ? newCutLabel(LABEL_STYLE_CLASS) : newUncutLabel(LABEL_STYLE_CLASS);
        const aloneLabel = newUncutLabel(QUIET_STYLE_CLASS, {style: NO_GAP_STYLE});
        const ageLabel = newUncutLabel(QUIET_STYLE_CLASS, {style: WORD_GAP_STYLE});
        for (const slotPart of [labelLabel, aloneLabel, ageLabel])
            slotActor.add_child(slotPart);
        line.add_child(slotActor);
        return {hoverRow: this._addHoverRow(slotActor), labelLabel, aloneLabel, ageLabel};
    }

    /**
     * Builds a "+N" row on a line, CHECKS_TILE_ITEM_GAP_PX after what is before it.
     *
     * @param {St.BoxLayout} line - The line it stands on.
     * @param {string} styleClass - Its label's classes.
     * @returns {{hoverRow: object, label: St.Label}} The row.
     */
    _buildMoreRow(line, styleClass) {
        const rowActor = new St.BoxLayout({style_class: ITEM_STYLE_CLASS, track_hover: true, visible: false,
            style: ITEM_GAP_STYLE});
        const label = newUncutLabel(styleClass);
        rowActor.add_child(label);
        line.add_child(rowActor);
        return {hoverRow: this._addHoverRow(rowActor), label};
    }

    /**
     * Makes each line the row line box tall, only where that changed.
     *
     * @param {number} rowLinePx - The row line box.
     * @returns {void}
     */
    _applyLineHeights(rowLinePx) {
        if (rowLinePx === this._rowLinePx)
            return;
        this._rowLinePx = rowLinePx;
        setActorStyle(this._labelLine, lineHeightStyle(rowLinePx));
        setActorStyle(this._waitingLine,
            lineHeightStyle(rowLinePx) + pixelLengthStyle('margin-top', CHECKS_TILE_LINE_GAP_PX));
    }

    /**
     * Draws the checks: works out what each line has room for from the measured texts, then shows the words and the
     * pointer's lines for that many.
     *
     * @param {import('./lib/checksProtocol.js').Checks|null} checks - The checks.
     * @param {object} reading - How they are read.
     * @returns {void}
     */
    _renderChecks(checks, reading) {
        // A gate the sampler says is not installed has no tile; until the cockpit drops it, it says "no data".
        const shownChecks = checks?.isGateInstalled === false ? null : checks;
        const mostWords = checksTileWords(shownChecks, {
            ...reading, mostRunningNamed: MOST_RUNNING_NAMED, mostWaitingNamed: MOST_WAITING_NAMED,
        });
        const machines = mostWords.state === ChecksTileState.NO_DATA ? [] : shownChecks?.machines ?? [];
        if (machines.length > 0) {
            this._renderChecksBesideMachines(shownChecks, reading, mostWords);
            return;
        }
        this._machineParts.hide();
        this._uncapLeadLabel();
        setActorVisible(this._detailLabel, true);
        setActorVisible(this._hourBox, true);
        const {runningNamed, waitingNamed} = this._namedCountsThatFit(shownChecks, reading, mostWords);
        const words = checksTileWords(shownChecks, {
            ...reading, mostRunningNamed: runningNamed, mostWaitingNamed: waitingNamed,
        });
        const pointerWords = checksTilePointerWords(shownChecks, words, reading.nowUsec);
        this._showLabelLine(words, pointerWords);
        this._showWaitingLine(words, pointerWords);
    }

    /**
     * Draws checks with other machines beside them: works out from the measured texts what gives way on the label
     * line (lib/checksMachinesFit.js), then shows the laptop's own part, the machines' parts and the waiting line.
     *
     * @param {import('./lib/checksProtocol.js').Checks} checks - The checks, with at least one other machine.
     * @param {object} reading - How they are read.
     * @param {ReturnType<typeof checksTileWords>} mostWords - The words with as many named as the slots hold.
     * @returns {void}
     */
    _renderChecksBesideMachines(checks, reading, mostWords) {
        const machineReading = {nowUsec: reading.nowUsec, formatClock: reading.formatClock};
        const fit = this._contentWidthPx === null
            ? {giveWay: MACHINES_NOTHING_GIVEN_WAY, machineLabelMostPx: null, localLabelMostPx: null}
            : this._machinesGiveWay(checks, reading, mostWords, machineReading);
        const {giveWay} = fit;
        const waitingNamed = this._contentWidthPx === null ? MOST_WAITING_NAMED
            : this._waitingNamedThatFits(checks, reading, mostWords);
        const words = checksTileWords(checks, {
            ...reading, mostRunningNamed: giveWay.foldsLocalRunning ? 1 : MOST_RUNNING_NAMED,
            mostWaitingNamed: waitingNamed,
        });
        const pointerWords = checksTilePointerWords(checks, words, reading.nowUsec);
        this._showLabelLine(words, pointerWords);
        // The detail keeps its text where it gives way, so the next Sample's measure sets none. The detail and the
        // hour are hidden by visibility, not opacity (cockpitTileBase.js), since what gives way must give up its room.
        setActorVisible(this._detailLabel, !isDetailGivenWay(words, giveWay));
        // With no hour the fit counts no block (_machinesGiveWay), so the box takes no room either.
        setActorVisible(this._hourBox, !giveWay.hidesHour && mostWords.hour !== null);
        this._capLocalLabel(words, fit.localLabelMostPx);
        this._machineParts.show(checks.machines, {
            giveWay, machineLabelMostPx: fit.machineLabelMostPx, reading: machineReading,
        });
        this._showWaitingLine(words, pointerWords);
    }

    /**
     * What gives way on the label line beside other machines, from the words at their most, each text set on its
     * slot and measured.
     *
     * @param {import('./lib/checksProtocol.js').Checks} checks - The checks.
     * @param {object} reading - How they are read.
     * @param {ReturnType<typeof checksTileWords>} mostWords - The words with as many named as the slots hold.
     * @param {{nowUsec: number, formatClock: function(number): string}} machineReading - How the machines are read.
     * @returns {ReturnType<typeof checksMachinesGiveWay>} What gives way, and where the labels left are cut.
     */
    _machinesGiveWay(checks, reading, mostWords, machineReading) {
        const runningItemsPx = mostWords.running.map((runningWords, slotIndex) =>
            this._setCheckSlotText(this._runningSlots[slotIndex], runningWords));
        const fewestRunningWords = checksTileWords(checks, {...reading, mostRunningNamed: 1});
        setLabelText(this._leadLabel, mostWords.leadText ?? '');
        setLabelText(this._detailLabel, mostWords.detailText ?? '');
        const hasRunning = runningItemsPx.length > 0;
        const leadPx = labelTextWidthPx(this._leadLabel);
        const local = {
            runningItemsPx, runningCount: checks.running.length,
            moreRunningPx: this._twinTextWidthPx(this._moreRunningTwinLabel, fewestRunningWords.moreRunningText),
            moreRunningUnfoldedPx: this._twinTextWidthPx(this._moreRunningUnfoldedTwinLabel,
                mostWords.moreRunningText),
            leadPx, detailPx: labelTextWidthPx(this._detailLabel),
            detailKind: DETAIL_KIND_BY_STATE[mostWords.state] ?? null,
        };
        const machineWidths = this._machineParts.measure(checks.machines, machineReading);
        const hourBlockPx = mostWords.hour === null ? 0 : checksHourBlockWidthPx({
            startPx: labelTextWidthPx(this._scaleStartLabel), endPx: labelTextWidthPx(this._scaleEndLabel),
        });
        return checksMachinesGiveWay({
            local, ...machineWidths, hourBlockPx, contentWidthPx: this._contentWidthPx,
            localLabelPx: hasRunning ? labelTextWidthPx(this._runningSlots[0].labelLabel) : leadPx,
        });
    }

    /**
     * Gives the laptop's first label, its first running check's or the lead's, the most width it may take beside
     * other machines; null takes the most away. A style is set only where it changed.
     *
     * @param {ReturnType<typeof checksTileWords>} words - The words drawn.
     * @param {number|null} labelMostPx - The most; null for none.
     * @returns {void}
     */
    _capLocalLabel(words, labelMostPx) {
        if (words.running.length > 0) {
            this._uncapLeadLabel();
            const firstLabel = this._runningSlots[0].labelLabel;
            const mostPx = labelMostPx ?? labelTextWidthPx(firstLabel);
            setActorStyle(firstLabel, pixelLengthStyle('max-width', mostPx));
            return;
        }
        if (labelMostPx === this._leadLabelMostPx)
            return;
        this._leadLabelMostPx = labelMostPx;
        setActorStyle(this._leadLabel, labelMostPx === null ? '' : pixelLengthStyle('max-width', labelMostPx));
    }

    /**
     * Takes away any most width the lead was given beside other machines.
     *
     * @returns {void}
     */
    _uncapLeadLabel() {
        if (this._leadLabelMostPx === null)
            return;
        this._leadLabelMostPx = null;
        setActorStyle(this._leadLabel, '');
    }

    /**
     * How many running and waiting checks the lines have room for, from the words at their most, each text set on
     * its slot and measured.
     *
     * @param {import('./lib/checksProtocol.js').Checks|null} checks - The checks.
     * @param {object} reading - How they are read.
     * @param {ReturnType<typeof checksTileWords>} mostWords - The words with as many named as the slots hold.
     * @returns {{runningNamed: number, waitingNamed: number}} The counts.
     */
    _namedCountsThatFit(checks, reading, mostWords) {
        if (checks === null || mostWords.state === ChecksTileState.NO_DATA || this._contentWidthPx === null)
            return {runningNamed: MOST_RUNNING_NAMED, waitingNamed: MOST_WAITING_NAMED};
        const hourBlockWidthPx = checksHourBlockWidthPx({
            startPx: labelTextWidthPx(this._scaleStartLabel), endPx: labelTextWidthPx(this._scaleEndLabel),
        });
        const runningWidthsPx = mostWords.running.map((runningWords, slotIndex) =>
            this._setCheckSlotText(this._runningSlots[slotIndex], runningWords));
        const fewestRunningWords = checksTileWords(checks, {...reading, mostRunningNamed: 1});
        const labelLineRoomPx = checksLabelLineRoomPx({contentWidthPx: this._contentWidthPx, hourBlockWidthPx});
        const moreRunningWidthPx =
            this._twinTextWidthPx(this._moreRunningTwinLabel, fewestRunningWords.moreRunningText);
        const runningNamed = checksNamedCountThatFits({
            lineWidthPx: labelLineRoomPx, leadWidthPx: 0, itemWidthsPx: runningWidthsPx,
            totalCount: checks.running.length, moreWidthPx: moreRunningWidthPx, leastNamedCount: 1,
        });
        this._capFirstRunningLabel(labelLineRoomPx, runningNamed === 1 ? moreRunningWidthPx : 0);
        return {runningNamed, waitingNamed: this._waitingNamedThatFits(checks, reading, mostWords)};
    }

    /**
     * How many waiting checks the waiting line has room for, from the words at their most, each text set on its slot
     * and measured.
     *
     * @param {import('./lib/checksProtocol.js').Checks} checks - The checks.
     * @param {object} reading - How they are read.
     * @param {ReturnType<typeof checksTileWords>} mostWords - The words with as many named as the slots hold.
     * @returns {number} The count.
     */
    _waitingNamedThatFits(checks, reading, mostWords) {
        this._setWaitingLeadText(mostWords);
        const waitingLeadWidthPx = labelTextWidthPx(this._countLabel) + labelTextWidthPx(this._waitingWordsLabel);
        const waitingWidthsPx = mostWords.waiting.map((waitingWords, slotIndex) =>
            this._setCheckSlotText(this._waitingSlots[slotIndex], waitingWords));
        const noneNamedWords = checksTileWords(checks, {...reading, mostWaitingNamed: 0});
        return checksNamedCountThatFits({
            lineWidthPx: this._contentWidthPx, leadWidthPx: waitingLeadWidthPx, itemWidthsPx: waitingWidthsPx,
            totalCount: Math.max(checks.waitingCount ?? 0, checks.waiting.length),
            moreWidthPx: this._twinTextWidthPx(this._moreWaitingTwinLabel, noneNamedWords.moreWaitingText),
        });
    }

    /**
     * Measures a "+N" text on its line's hidden twin; the text is set only where it changed.
     *
     * @param {St.Label} twinLabel - The line's twin.
     * @param {string|null} text - A "+N" text; null for none.
     * @returns {number} Its width on the hidden twin; 0 for none.
     */
    _twinTextWidthPx(twinLabel, text) {
        setLabelText(twinLabel, text ?? '');
        return labelTextWidthPx(twinLabel);
    }

    /**
     * Gives the first running check's label the most width its line leaves it (lib/checksTileFit.js
     * checksFirstRunningLabelMostPx), from the texts its slot holds now, measured: a wider label is cut there, so the
     * hour strip keeps its room. The style is set only where it changed.
     *
     * @param {number} labelLineRoomPx - The room the label line leaves for what runs.
     * @param {number} moreWidthPx - "+1" (or "+N") after it, where the line shows one; 0 otherwise.
     * @returns {void}
     */
    _capFirstRunningLabel(labelLineRoomPx, moreWidthPx) {
        const slot = this._runningSlots[0];
        const labelMostPx = checksFirstRunningLabelMostPx({
            lineRoomPx: labelLineRoomPx, agePx: labelTextWidthPx(slot.ageLabel),
            alonePx: labelTextWidthPx(slot.aloneLabel), moreWidthPx,
        });
        setActorStyle(slot.labelLabel, pixelLengthStyle('max-width', labelMostPx));
    }

    /**
     * Sets a slot's texts, and gives "alone" its gap only while it has text.
     *
     * @param {object} slot - A check's slot.
     * @param {{label: string, aloneText?: string|null, ageText: string}} checkWords - Its words.
     * @returns {number} The check's width on its line (lib/checksTileFit.js checksItemWidthPx).
     */
    _setCheckSlotText(slot, {label, aloneText = null, ageText}) {
        setLabelText(slot.labelLabel, label);
        setLabelText(slot.aloneLabel, aloneText ?? '');
        setActorStyle(slot.aloneLabel, aloneText === null ? NO_GAP_STYLE : WORD_GAP_STYLE);
        setLabelText(slot.ageLabel, ageText);
        return checksItemWidthPx({
            labelPx: labelTextWidthPx(slot.labelLabel), agePx: labelTextWidthPx(slot.ageLabel),
            alonePx: labelTextWidthPx(slot.aloneLabel),
        });
    }

    /**
     * Sets the count and its words, as one phrase: "18 checks waiting", or "none waiting" with no count.
     *
     * @param {ReturnType<typeof checksTileWords>} words - The words.
     * @returns {void}
     */
    _setWaitingLeadText({waitingNumberText, waitingText}) {
        setLabelText(this._countLabel, waitingNumberText ?? '');
        const isAfterCount = waitingNumberText !== null && waitingText !== null;
        setLabelText(this._waitingWordsLabel, isAfterCount ? `${WORD_SPACE}${waitingText}` : waitingText ?? '');
    }

    /**
     * Shows the label line: the mark and its ink, the running checks named, "+1", the lead and its detail, and the
     * hour.
     *
     * @param {ReturnType<typeof checksTileWords>} words - The words.
     * @param {ReturnType<typeof checksTilePointerWords>} pointerWords - What the pointer finds on them.
     * @returns {void}
     */
    _showLabelLine(words, pointerWords) {
        const iconName = MARK_ICON_NAME_BY_STATE[words.state] ?? null;
        if (iconName !== null && this._markIcon.icon_name !== iconName)
            this._markIcon.icon_name = iconName;
        setActorOpaque(this._markIcon, iconName !== null);
        this._markInkClass = swapStyleClass(this._markIcon, this._markInkClass, this._markInkClassOf(words));
        this._runningSlots.forEach((slot, slotIndex) => {
            const runningWords = words.running[slotIndex];
            if (runningWords === undefined) {
                this._hideHoverRow(slot.hoverRow);
                return;
            }
            this._setCheckSlotText(slot, runningWords);
            const {tooltipLines, sessionId} = pointerWords.running[slotIndex];
            this._showHoverRow(slot.hoverRow, tooltipLines, sessionId);
        });
        this._showMoreRow(this._moreRunning, words.moreRunningText, pointerWords.moreRunningTooltipLines);
        this._showLead(words, pointerWords);
        setActorOpaque(this._hourBox, words.hour !== null);
        showChecksHour(this._hourStrip, words.hour);
    }

    /**
     * Shows the lead and its detail ("held 3m" and why, "next: billing tables", the idle words, "Checks" and "no
     * data"), or hides them while checks run. It follows the hover only while it has tooltip lines, and takes the
     * click its words hand on ("next:" the first waiting check's).
     *
     * @param {ReturnType<typeof checksTileWords>} words - The words.
     * @param {ReturnType<typeof checksTilePointerWords>} pointerWords - What the pointer finds on them.
     * @returns {void}
     */
    _showLead(words, pointerWords) {
        if (words.leadText === null) {
            this._hideHoverRow(this._leadRow);
            return;
        }
        setLabelText(this._leadLabel, words.leadText);
        const leadInkClass = words.isAmber ? AMBER_INK_CLASS : null;
        this._leadInkClass = swapStyleClass(this._leadLabel, this._leadInkClass, leadInkClass);
        setLabelText(this._detailLabel, words.detailText ?? '');
        setActorStyle(this._detailLabel, words.detailText === null ? NO_GAP_STYLE : ITEM_GAP_STYLE);
        const hasLeadTooltip = pointerWords.leadTooltipLines.length > 0;
        // Turning tracking on syncs St's `hover` to the pointer and turning it off clears it; _showHoverRow shows or
        // hides a changed tooltip only while `hover` says the pointer is on the row, so tracking comes on before it
        // and goes off after it.
        if (hasLeadTooltip)
            setHoverTracked(this._leadRow.actor, true);
        this._showHoverRow(this._leadRow, pointerWords.leadTooltipLines, pointerWords.leadSessionId);
        if (!hasLeadTooltip)
            setHoverTracked(this._leadRow.actor, false);
    }

    /**
     * Shows the waiting line: the count and its words, the waiting checks named and "+N more"; nothing in it for no
     * data, though it keeps its height.
     *
     * @param {ReturnType<typeof checksTileWords>} words - The words.
     * @param {ReturnType<typeof checksTilePointerWords>} pointerWords - What the pointer finds on them.
     * @returns {void}
     */
    _showWaitingLine(words, pointerWords) {
        this._setWaitingLeadText(words);
        this._waitingSlots.forEach((slot, slotIndex) => {
            const waitingWords = words.waiting[slotIndex];
            if (waitingWords === undefined) {
                this._hideHoverRow(slot.hoverRow);
                return;
            }
            this._setCheckSlotText(slot, waitingWords);
            const {tooltipLines, sessionId} = pointerWords.waiting[slotIndex];
            this._showHoverRow(slot.hoverRow, tooltipLines, sessionId);
        });
        this._showMoreRow(this._moreWaiting, words.moreWaitingText, pointerWords.moreWaitingTooltipLines);
    }

    /**
     * Shows a "+N" row with its tooltip, or hides it for none.
     *
     * @param {{hoverRow: object, label: St.Label}} moreRow - The row.
     * @param {string|null} text - Its text; null for none.
     * @param {string[]} tooltipLines - What it stands for.
     * @returns {void}
     */
    _showMoreRow(moreRow, text, tooltipLines) {
        if (text === null) {
            this._hideHoverRow(moreRow.hoverRow);
            return;
        }
        setLabelText(moreRow.label, text);
        this._showHoverRow(moreRow.hoverRow, tooltipLines);
    }

    /**
     * @param {ReturnType<typeof checksTileWords>} words - The words.
     * @returns {string|null} The mark's ink: amber from five minutes held, teal while a check runs, and none (the
     *     mark's own muted ink) otherwise.
     */
    _markInkClassOf({state, isAmber}) {
        if (isAmber)
            return AMBER_INK_CLASS;
        return state === ChecksTileState.RUNNING ? RUNNING_INK_CLASS : null;
    }
});
