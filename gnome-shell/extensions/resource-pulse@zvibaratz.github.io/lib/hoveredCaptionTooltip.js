// The tooltip of the caption cell under the pointer, for a surface of caption cells (a caption plate, the dropdown's
// caption line): which cell is hovered, and the lines its tooltip last showed. Pure: it calls the shared tooltip and
// the lines provider it is handed, and asks the cell whether the pointer is over it (Clutter's has-pointer property,
// which a cell keeps with no hover of St's, so no style changes as the pointer comes and goes).
//
// - Lines are asked of the provider only for the cell hovered: at the enter (where its surface shows them), and at
//   each refresh while the pointer is over it. A surface with no cell hovered asks for nothing.
// - Lines equal to those shown are not shown again, so a refresh that changes nothing moves no label; no lines hide
//   the tooltip.
// - Its surface decides when a tooltip may show (a frozen plate shows none): it says so at the enter, and calls
//   refresh only while one may.
import {areSameLines} from './cockpitTooltipLines.js';

/**
 * @typedef {object} HoveredCaption The cell under the pointer.
 * @property {string} caption - Its caption: a PlateCaption value, or a caption's id.
 * @property {object} cell - Its actor, the tooltip's anchor; its `has-pointer` property says whether the pointer is
 *     over it.
 * @property {string[]} standsForSourceIds - The sources a plate's Stale stands for, by CaptionSource id.
 * @property {string[]|null} shownLines - The lines its tooltip last showed; null for none since the enter or a hide.
 */

export class HoveredCaptionTooltip {
    /**
     * Starts with no cell hovered.
     *
     * @param {object} options - What it shows through.
     * @param {{showFor: function(object, string[]): void, hide: function(): void}} options.tooltip - The shared
     *     tooltip (cockpitTooltip.js CockpitTooltip).
     * @param {function(string, string[]): string[]} options.captionTooltipLinesNow - A caption's lines now, given
     *     the caption and the sources it stands for.
     */
    constructor({tooltip, captionTooltipLinesNow}) {
        this._tooltip = tooltip;
        this._captionTooltipLinesNow = captionTooltipLinesNow;
        /** @type {HoveredCaption|null} */
        this._hoveredCaption = null;
    }

    /** @returns {boolean} Whether a cell is under the pointer. */
    get isCaptionHovered() {
        return this._hoveredCaption !== null;
    }

    /** @returns {string|null} The hovered cell's caption; null for none. */
    get hoveredCaption() {
        return this._hoveredCaption?.caption ?? null;
    }

    /**
     * The pointer entered a caption's cell: it is the hovered one, and its lines show where its surface lets them.
     *
     * @param {object} entered - The cell.
     * @param {string} entered.caption - Its caption.
     * @param {object} entered.cell - Its actor.
     * @param {string[]} [entered.standsForSourceIds] - The sources a plate's Stale stands for.
     * @param {boolean} [entered.isShown] - Whether its tooltip may show now.
     * @returns {void}
     */
    enter({caption, cell, standsForSourceIds = [], isShown = true}) {
        this._hoveredCaption = {caption, cell, standsForSourceIds, shownLines: null};
        if (isShown)
            this._showLines();
    }

    /**
     * The pointer left the cell: none is hovered, and the tooltip hides.
     *
     * @returns {void}
     */
    leave() {
        this._hoveredCaption = null;
        this._tooltip.hide();
    }

    /**
     * Asks for the hovered cell's lines again and shows them if they changed, while the pointer is over the cell
     * (its has-pointer property). Asks for nothing with no cell hovered.
     *
     * @returns {void}
     */
    refresh() {
        // The property by its own name: under GJS an actor's has_pointer is this property's boolean, which hides
        // Clutter's has_pointer() method of the same name, so a call would throw.
        if (this._hoveredCaption?.cell['has-pointer'])
            this._showLines();
    }

    /**
     * Hides the tooltip of a hovered cell and forgets what it showed, keeping the cell, so the next refresh shows it
     * again: for a surface that freezes under the pointer. Nothing with no cell hovered.
     *
     * @returns {void}
     */
    hide() {
        if (this._hoveredCaption === null)
            return;
        this._hoveredCaption.shownLines = null;
        this._tooltip.hide();
    }

    /**
     * Forgets the hovered cell and hides its tooltip: for a cell destroyed, unmapped or made unreactive under the
     * pointer, which no leave-event is promised for. Nothing with no cell hovered.
     *
     * @returns {void}
     */
    forget() {
        if (this._hoveredCaption === null)
            return;
        this._hoveredCaption = null;
        this._tooltip.hide();
    }

    /**
     * Asks for the hovered cell's lines and shows them anchored on it, unless they are the ones it shows; no lines
     * hide the tooltip.
     *
     * @returns {void}
     */
    _showLines() {
        const hoveredCaption = this._hoveredCaption;
        const lines = this._captionTooltipLinesNow(hoveredCaption.caption, hoveredCaption.standsForSourceIds);
        if (hoveredCaption.shownLines !== null && areSameLines(hoveredCaption.shownLines, lines))
            return;
        hoveredCaption.shownLines = lines;
        if (lines.length > 0)
            this._tooltip.showFor(hoveredCaption.cell, lines);
        else
            this._tooltip.hide();
    }
}
