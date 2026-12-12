// A chip's words as Pango markup, in two tones and a destination: the moment under the pointer's chips
// (lib/plotMoment.js) give their words as pieces, each in a tone, and the chip (monitorPlotMoment.js) sets them as one
// markup string.
//
// - A value keeps the chip's own ink (the stylesheet's colour for the chip), so it carries no span.
// - Quiet words ("no reading", a strip's name, the separators, the clock) and where a click goes each stand in a span in
//   the ink the chip gives their tone; a tone the chip gives no ink keeps the chip's own.
// - Pieces of one tone side by side make one span, and every text is escaped, so no word is read as markup.
//
// Pure: no Shell, St, Clutter, Pango or GLib import, so it runs under plain gjs.

/** The tones a chip's pieces come in. */
export const ChipTone = Object.freeze({
    VALUE: 'value',
    MUTED: 'muted',
    DESTINATION: 'destination',
});

/** Each character markup reads as its own, and the entity that writes it as text. */
const MARKUP_ENTITY_BY_CHARACTER = Object.freeze({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    '\'': '&apos;',
});
const MARKUP_CHARACTER_PATTERN = /[&<>"']/g;

/**
 * @typedef {object} ChipPiece Part of a chip's words in one tone.
 * @property {string} text - Its words.
 * @property {string} tone - A ChipTone value.
 */

/**
 * A text as markup that reads as the text itself: each character markup reads as its own written as its entity.
 *
 * @param {string} text - The text.
 * @returns {string} The escaped text.
 */
export function escapedMarkupText(text) {
    return String(text).replace(MARKUP_CHARACTER_PATTERN, character => MARKUP_ENTITY_BY_CHARACTER[character]);
}

/**
 * The pieces joined into runs, one for each stretch of pieces in one tone.
 *
 * @param {ChipPiece[]} pieces - The pieces.
 * @returns {ChipPiece[]} The runs, in order.
 */
function runsOfOneTone(pieces) {
    const runs = [];
    for (const {text, tone} of pieces) {
        const lastRun = runs.at(-1);
        if (lastRun?.tone === tone)
            lastRun.text += text;
        else
            runs.push({text, tone});
    }
    return runs;
}

/**
 * A chip's words as Pango markup: each run of one tone in its ink, a tone given none in the chip's own.
 *
 * @param {ChipPiece[]} pieces - The chip's pieces, in order.
 * @param {Object<string, string>} inkByTone - The ink of each tone the chip colours, as '#rrggbb', keyed by ChipTone
 *     value; a tone not in it keeps the chip's own ink.
 * @returns {string} The markup; empty for no pieces.
 */
export function chipMarkup(pieces, inkByTone) {
    return runsOfOneTone(pieces).map(({text, tone}) => {
        const escapedText = escapedMarkupText(text);
        if (!Object.hasOwn(inkByTone, tone))
            return escapedText;
        const escapedInk = escapedMarkupText(inkByTone[tone]);
        return `<span foreground="${escapedInk}">${escapedText}</span>`;
    }).join('');
}
