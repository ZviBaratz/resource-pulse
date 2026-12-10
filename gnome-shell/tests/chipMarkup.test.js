// lib/chipMarkup.js: a chip's words as Pango markup, each piece in its tone's ink: the chip's own ink for a tone
// given none, a span for the others, every text escaped.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as chipMarkup from '../extensions/resource-pulse@zvibaratz.github.io/lib/chipMarkup.js';

/** The inks a dark chip and the time chip give their tones, as '#rrggbb'. */
const QUIET_INK = '#999899';
const DESTINATION_INK = '#0d5c6c';

/**
 * The inks by tone: the quiet words' and where a click goes; a value keeps the chip's own ink.
 *
 * @returns {object} The inks, keyed by ChipTone value.
 */
function inkByTone() {
    const {MUTED, DESTINATION} = chipMarkup.ChipTone;
    return {[MUTED]: QUIET_INK, [DESTINATION]: DESTINATION_INK};
}

test('chipMarkup: the tones a chip\'s pieces come in: a value, quiet words, and where a click goes', () =>
    assertEqual(chipMarkup.ChipTone, {VALUE: 'value', MUTED: 'muted', DESTINATION: 'destination'}));

test('chipMarkup: a value keeps the chip\'s own ink, with no span; a quiet piece and a destination are each a span ' +
    'in their ink; pieces of one tone side by side make one span; no pieces make no markup', () => {
    const {VALUE, MUTED, DESTINATION} = chipMarkup.ChipTone;
    assertEqual([
        chipMarkup.chipMarkup([{text: '68%', tone: VALUE}], inkByTone()),
        chipMarkup.chipMarkup([
            {text: '4m 58s ago', tone: VALUE}, {text: ' · ', tone: MUTED}, {text: '13:57:38', tone: MUTED},
            {text: '  ', tone: MUTED}, {text: '↗ Resources', tone: DESTINATION},
        ], inkByTone()),
        chipMarkup.chipMarkup([], inkByTone()),
    ], [
        '68%',
        `4m 58s ago<span foreground="${QUIET_INK}"> · 13:57:38  </span>` +
            `<span foreground="${DESTINATION_INK}">↗ Resources</span>`,
        '',
    ]);
});

test('chipMarkup: every text is escaped, in a span or not, so no word is read as markup; a tone given no ink keeps ' +
    'the chip\'s own', () => {
    const {VALUE, MUTED, DESTINATION} = chipMarkup.ChipTone;
    assertEqual([
        chipMarkup.escapedMarkupText('a & b < c > d "e" \'f\''),
        chipMarkup.chipMarkup([{text: '<b>', tone: VALUE}, {text: 'R&D', tone: MUTED}], inkByTone()),
        chipMarkup.chipMarkup([{text: 'x', tone: DESTINATION}], {}),
    ], [
        'a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;',
        `&lt;b&gt;<span foreground="${QUIET_INK}">R&amp;D</span>`,
        'x',
    ]);
});
