// The top bar's mark, left of the two graphs, in a slot that keeps its 20 px whether a mark shows or not, so lighting
// it never moves the panel's other items: an amber disc with the waiting count while a session waits on you, else an
// amber ring while any other caption is lit, else nothing (lib/markFace.js). It says look, and the disc how many; the
// dropdown and the hover label say at what.
//
// The slot holds both marks, one shown at a time; its layout centres them in its content box, so each mark's place
// comes from the slot's padding, set by its style class: the ring's 9 px 8 px in from the left, or the disc's 16 px
// 1 px in, both 3 px from the slot's right.
//
// A mark that starts needing you fades in over 200 ms, as lib/markFace.js markLightingOf says, by St's own cross-fade
// of a style change: shown unlit, then given the fading class, whose transition-duration St fades it by. St fades
// only a mapped widget, so a mark lit while the top bar is hidden is there at once when the top bar is shown again;
// it fades only what the theme node paints, the ring's border and the disc's ground, not the count's words; and it
// fades nothing with the shell's animations off. Nothing here runs a timer.
//
// Shell glue only, and static: each mark is a styled St widget whose surface St draws and caches, shown, hidden or
// given new words only when the mark's face changes, so a Sample that changes nothing touches no actor.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {MarkKind, MarkLighting, isSameMarkFace, markFaceOf, markLightingOf} from './lib/markFace.js';

/** The slot while it holds the ring or nothing: its content box is the ring's size. */
const MARK_SLOT_STYLE_CLASS = 'rp-machine-mark-slot';
/** The slot while it holds the disc: its content box is the disc's size, the slot's width the same. */
const DISC_SLOT_STYLE_CLASS = 'rp-machine-mark-slot-disc';
/** The ring: a 9 px amber outline, drawn by St from the stylesheet. */
const MARK_RING_STYLE_CLASS = 'rp-machine-mark-ring';
/** The disc: 16 px of amber. */
const MARK_DISC_STYLE_CLASS = 'rp-machine-mark-disc';
/** The count's words, one digit; two digits take the smaller size as well. */
const DISC_COUNT_STYLE_CLASS = 'rp-machine-mark-count';
const TWO_DIGIT_DISC_COUNT_STYLE_CLASSES = 'rp-machine-mark-count rp-machine-mark-count-two-digits';
/** A mark shown but not yet lit: St paints nothing, so lighting it has an earlier style to fade from. */
const BEFORE_FADE_STYLE_CLASS = 'rp-machine-mark-before-fade';
/** A mark lighting: the stylesheet's transition-duration (lib/markFace.js FADE_IN_DURATION_MS) has St fade it in. */
const FADE_IN_STYLE_CLASS = 'rp-machine-mark-fade-in';

/**
 * @typedef {object} MarkStyleClasses
 * @property {string} lit - The mark lit at once: its own class alone.
 * @property {string} beforeFade - The mark shown unlit, before its fade.
 * @property {string} fadingIn - The mark lit by a fade.
 */

/** The ring's classes in each lighting. */
const RING_STYLE_CLASSES = Object.freeze({
    lit: MARK_RING_STYLE_CLASS,
    beforeFade: `${MARK_RING_STYLE_CLASS} ${BEFORE_FADE_STYLE_CLASS}`,
    fadingIn: `${MARK_RING_STYLE_CLASS} ${FADE_IN_STYLE_CLASS}`,
});
/** The disc's classes in each lighting. */
const DISC_STYLE_CLASSES = Object.freeze({
    lit: MARK_DISC_STYLE_CLASS,
    beforeFade: `${MARK_DISC_STYLE_CLASS} ${BEFORE_FADE_STYLE_CLASS}`,
    fadingIn: `${MARK_DISC_STYLE_CLASS} ${FADE_IN_STYLE_CLASS}`,
});

/**
 * Lights one mark, or darkens it, as lib/markFace.js markLightingOf says, each in St's order. Faded in: shown unlit,
 * then given the fading class, since St fades a mapped widget's style change by the new style's transition-duration.
 * Lit at once: given its own class while hidden, then shown, since St fades nothing from no earlier style. Dark:
 * hidden, which also ends a fade still running (St drops a widget's transition when it is unmapped), then given its
 * own class again for the next lighting.
 *
 * @param {St.Widget} mark - The ring or the disc.
 * @param {MarkStyleClasses} styleClasses - Its classes in each lighting.
 * @param {string} lighting - A MarkLighting.
 * @returns {void}
 */
function lightMark(mark, styleClasses, lighting) {
    if (lighting === MarkLighting.FADE_IN) {
        mark.style_class = styleClasses.beforeFade;
        mark.visible = true;
        mark.style_class = styleClasses.fadingIn;
    } else if (lighting === MarkLighting.AT_ONCE) {
        mark.style_class = styleClasses.lit;
        mark.visible = true;
    } else if (lighting === MarkLighting.DARK) {
        mark.visible = false;
        mark.style_class = styleClasses.lit;
    }
}

export const MachineMarkSlot = GObject.registerClass(
class MachineMarkSlot extends St.Widget {
    /** Builds the slot with both marks hidden: nothing is lit before the first Sample. */
    _init() {
        super._init({
            style_class: MARK_SLOT_STYLE_CLASS, layout_manager: new Clutter.BinLayout(), y_expand: true,
        });
        this._ring = new St.Widget({
            style_class: MARK_RING_STYLE_CLASS,
            visible: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._countLabel = new St.Label({
            style_class: DISC_COUNT_STYLE_CLASS,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._disc = new St.Bin({
            style_class: MARK_DISC_STYLE_CLASS,
            child: this._countLabel,
            visible: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._ring);
        this.add_child(this._disc);
        this._shownFace = markFaceOf({isRingLit: false, waitingCount: 0});
    }

    /**
     * Shows the disc with the count while one or more sessions wait, else the ring while any caption is lit, else
     * nothing; a mark that starts needing you fades in where the change may fade (lightMark). The same face again
     * touches no actor; a new count touches only the disc's words.
     *
     * @param {object} reading - What is lit.
     * @param {boolean} reading.isRingLit - Any caption is lit.
     * @param {number} reading.waitingCount - How many sessions wait on you; 0 for none.
     * @param {boolean} reading.mayFade - The change may fade (lib/markFace.js mayMarkFade): false for the mark's first
     *     draw after an enable.
     * @returns {void}
     */
    setMark({isRingLit, waitingCount, mayFade}) {
        const face = markFaceOf({isRingLit, waitingCount});
        if (isSameMarkFace(this._shownFace, face))
            return;
        const isDisc = face.kind === MarkKind.DISC;
        if (face.kind !== this._shownFace.kind) {
            this.style_class = isDisc ? DISC_SLOT_STYLE_CLASS : MARK_SLOT_STYLE_CLASS;
            const {ring, disc} = markLightingOf(this._shownFace, face, {mayFade});
            lightMark(this._ring, RING_STYLE_CLASSES, ring);
            lightMark(this._disc, DISC_STYLE_CLASSES, disc);
        }
        if (isDisc) {
            this._countLabel.text = face.countText;
            this._countLabel.style_class = face.isTwoDigitCount
                ? TWO_DIGIT_DISC_COUNT_STYLE_CLASSES
                : DISC_COUNT_STYLE_CLASS;
        }
        this._shownFace = face;
    }
});
