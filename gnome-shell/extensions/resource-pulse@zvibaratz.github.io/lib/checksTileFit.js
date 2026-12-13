// What fits each line of the checks queue's tile, from the widths St gives its texts. Pure: no Gio, GLib or Shell
// import, so it runs under plain gjs with the widths given by hand.
//
// - The tile has two lines in the rows' size and one height in every state (sizes.checks.heightPx): its padding, the
//   label line, the gap between the lines, the waiting line, its padding (lib/drawingConstants.js CHECKS_TILE_*). The
//   lines' heights are the row line box as measured, so a larger text size makes the tile taller, never a line cut.
// - The label line: the mark, then what runs, then, top right, the hour strip between its "1 h" and "now", as wide as
//   a session's strip. The waiting line: the count, then the next checks, then "+N more".
// - How many checks a line names is worked out from the widths of their texts, measured, never from a count per width:
//   a line names each check while it and the room "+N more" needs after it still fit, so the count of what is left
//   out always has its room. The label line names one running check at least, whatever the width, and that check's
//   label is cut to the room the line leaves it (checksFirstRunningLabelMostPx), so the hour strip stays whole.
import {
    CHECKS_TILE_ITEM_GAP_PX, CHECKS_TILE_MARK_GAP_PX, CHECKS_TILE_MARK_SIZE_PX, CHECKS_TILE_STRIP_GAP_PX,
    CHECKS_TILE_WORD_GAP_PX, SESSION_STRIP_WIDTH_PX, TILE_BORDER_WIDTH_PX, TILE_PADDING_INLINE_PX,
} from './drawingConstants.js';

/**
 * The width a line of the tile has inside its border and its padding.
 *
 * @param {number} tileWidthPx - The tile's width.
 * @returns {number} Its lines' width; 0 for a tile narrower than its edges.
 */
export function checksTileContentWidthPx(tileWidthPx) {
    return Math.max(0, tileWidthPx - 2 * (TILE_BORDER_WIDTH_PX + TILE_PADDING_INLINE_PX));
}

/**
 * The hour strip's block at the end of the label line: "1 h", the strip, "now", each CHECKS_TILE_STRIP_GAP_PX apart.
 *
 * @param {{startPx: number, endPx: number}} scaleWidths - The widths of "1 h" and "now", measured.
 * @returns {number} The block's width.
 */
export function checksHourBlockWidthPx({startPx, endPx}) {
    return startPx + CHECKS_TILE_STRIP_GAP_PX + SESSION_STRIP_WIDTH_PX + CHECKS_TILE_STRIP_GAP_PX + endPx;
}

/**
 * The room the label line leaves for what runs: its width less the mark and the gap after it, and less the hour
 * strip's block and the gap before it, where the line draws the strip.
 *
 * @param {object} line - The line's lengths.
 * @param {number} line.contentWidthPx - The line's width (checksTileContentWidthPx).
 * @param {number} line.hourBlockWidthPx - The strip's block (checksHourBlockWidthPx); 0 where the line draws none.
 * @returns {number} The room, never below 0.
 */
export function checksLabelLineRoomPx({contentWidthPx, hourBlockWidthPx}) {
    const markPartPx = CHECKS_TILE_MARK_SIZE_PX + CHECKS_TILE_MARK_GAP_PX;
    const hourPartPx = hourBlockWidthPx > 0 ? CHECKS_TILE_STRIP_GAP_PX + hourBlockWidthPx : 0;
    return Math.max(0, contentWidthPx - markPartPx - hourPartPx);
}

/**
 * A named check on a line: its label, its age, and "alone" where it has it, CHECKS_TILE_WORD_GAP_PX apart.
 *
 * @param {{labelPx: number, agePx: number, alonePx?: number}} widths - Each text's width, measured; alonePx 0 or
 *     left out for a check that does not run alone.
 * @returns {number} The check's width.
 */
export function checksItemWidthPx({labelPx, agePx, alonePx = 0}) {
    const alonePartPx = alonePx > 0 ? CHECKS_TILE_WORD_GAP_PX + alonePx : 0;
    return labelPx + alonePartPx + CHECKS_TILE_WORD_GAP_PX + agePx;
}

/**
 * The most the first running check's label may take: the label line's room less what stands beside the label, its
 * "alone" and its age, and "+N" after it where the line shows one, so the label line never runs past the hour strip.
 * A label as wide or narrower is drawn whole; a wider one, as only the first running check can be (it is named
 * however narrow the line), is cut there.
 *
 * @param {object} line - The line's lengths, each measured.
 * @param {number} line.lineRoomPx - The room the label line leaves for what runs (checksLabelLineRoomPx).
 * @param {number} line.agePx - The check's age text.
 * @param {number} [line.alonePx] - "alone", for a check that runs alone; 0 or left out otherwise.
 * @param {number} [line.moreWidthPx] - "+N" after it, where the line shows one; 0 or left out otherwise.
 * @returns {number} The label's most width, never below 0.
 */
export function checksFirstRunningLabelMostPx({lineRoomPx, agePx, alonePx = 0, moreWidthPx = 0}) {
    const besideLabelPx = checksItemWidthPx({labelPx: 0, agePx, alonePx});
    const morePartPx = moreWidthPx > 0 ? CHECKS_TILE_ITEM_GAP_PX + moreWidthPx : 0;
    return Math.max(0, lineRoomPx - besideLabelPx - morePartPx);
}

/**
 * How many checks a line names: each in turn while it, and "+N more" after it where a check is still left, fit in the
 * line after what leads it, CHECKS_TILE_ITEM_GAP_PX between two parts. A width that is not a number names none.
 *
 * @param {object} fit - The line and its parts.
 * @param {number} fit.lineWidthPx - The room the line has for them.
 * @param {number} fit.leadWidthPx - What stands before the first ("18 checks waiting"); 0 for nothing.
 * @param {number[]} fit.itemWidthsPx - Each check the line may name, in order (checksItemWidthPx).
 * @param {number} fit.totalCount - How many there are in all, those the line has no text for included.
 * @param {number} fit.moreWidthPx - "+N more" (or "+N") as it would be drawn.
 * @param {number} [fit.leastNamedCount] - How many are named however narrow the line: 0 unless given.
 * @returns {number} How many it names.
 */
export function checksNamedCountThatFits({
    lineWidthPx, leadWidthPx, itemWidthsPx, totalCount, moreWidthPx, leastNamedCount = 0,
}) {
    const lengthsPx = [lineWidthPx, leadWidthPx, moreWidthPx, ...itemWidthsPx];
    if (!lengthsPx.every(lengthPx => Number.isFinite(lengthPx)))
        return Math.min(leastNamedCount, itemWidthsPx.length);
    let usedWidthPx = leadWidthPx;
    let namedCount = 0;
    for (const itemWidthPx of itemWidthsPx) {
        const gapBeforePx = usedWidthPx > 0 ? CHECKS_TILE_ITEM_GAP_PX : 0;
        const widthWithItemPx = usedWidthPx + gapBeforePx + itemWidthPx;
        const isLastItem = namedCount === totalCount - 1;
        const moreRoomPx = isLastItem ? 0 : CHECKS_TILE_ITEM_GAP_PX + moreWidthPx;
        if (widthWithItemPx + moreRoomPx > lineWidthPx && namedCount >= leastNamedCount)
            break;
        usedWidthPx = widthWithItemPx;
        namedCount++;
    }
    return namedCount;
}
