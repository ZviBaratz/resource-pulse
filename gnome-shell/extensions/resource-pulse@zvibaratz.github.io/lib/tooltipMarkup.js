// The shared tooltip's lines as Pango markup, where its last line says where a click goes ("↗ Resources"): that line in
// the destination's ink, every other in the tooltip's own. A tooltip whose part takes no click has no such line, and
// needs no markup.
//
// Pure: no Shell, St, Clutter, Pango or GLib import, so it runs under plain gjs.
import {ChipTone, chipMarkup} from './chipMarkup.js';
import {isDestinationLine} from './clickDestinations.js';
import {TOOLTIP_DESTINATION_INK_HEX} from './drawingConstants.js';

/** Between a tooltip's lines. */
export const TOOLTIP_LINE_SEPARATOR = '\n';
const TOOLTIP_INK_BY_TONE = Object.freeze({[ChipTone.DESTINATION]: TOOLTIP_DESTINATION_INK_HEX});

/**
 * @param {string[]} lines - A tooltip's lines.
 * @returns {string|null} Their markup, reading as the lines joined by TOOLTIP_LINE_SEPARATOR; null where the last line
 *     names no destination, so the plain text says it all.
 */
export function tooltipMarkup(lines) {
    const lastLine = lines.at(-1);
    if (lastLine === undefined || !isDestinationLine(lastLine))
        return null;
    const readingLines = lines.slice(0, -1).map(line => ({
        text: `${line}${TOOLTIP_LINE_SEPARATOR}`, tone: ChipTone.VALUE,
    }));
    return chipMarkup([...readingLines, {text: lastLine, tone: ChipTone.DESTINATION}], TOOLTIP_INK_BY_TONE);
}
