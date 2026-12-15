// The dropdown's first line: the lit captions, the machine's and the cockpit's (lib/cockpitCaptions.js), each a cell
// with its words upper-cased, above the card. "N waiting on you", the one caption that asks for you, is a filled cell
// (dark words on amber), first; every other is an amber outline. With nothing lit the line is hidden and takes no
// room. Up to seven can be lit at once, more than the card's width holds, so the cells wrap into rows
// (wrappedRowsLayout.js), 6 px apart each way (the stylesheet's spacing). On a light menu the cells take a darker
// amber, legible there: on every style change (a theme or colour-scheme switch restyles the menu) the line finds the
// surface drawn behind it and marks itself while the darker amber contrasts more with that surface than the usual
// one does (lib/surfaceLuminance.js), so it follows any theme.
//
// Each cell takes the pointer, as the menu's rows do, with no hover of St's: St restyles a widget whose :hover
// changes, whether or not a rule names it, and a restyle ends a fade the cell runs. So an enter changes no pixel,
// starts no fade and ends none. A hovered cell shows its caption's tooltip, what it means and its reading, in the
// tooltip the indicator hands the line (lib/hoveredCaptionTooltip.js): its lines asked of the provider at the enter
// and at each Sample while it stays hovered (refreshHoveredCaption), never for a cell nobody hovers. A cell whose
// click goes somewhere (lib/clickDestinations.js isLitCaptionClickable: "N waiting on you", or a caption whose
// destination an installed app opens, which litCaptionDestinationNow says) shows a hand, which is no part of its
// style; it is set as the cell is built and again as the pointer enters it. A primary release on "N waiting on you"
// calls onWaitingActivated, which closes the menu and goes to the session that has waited longest, and one on a wait,
// Swapping or Offline onDestinationActivated with where it goes now, which closes it and opens Resources or the
// settings panel; any other release goes on.
//
// "Waiting on you" fades in as it lights, where the line is drawn (the menu open) and the change may fade, as the
// extension's rule says (lib/fadeIn.js waitingLightingOf); it shows at once otherwise, and at a new count. The fade is
// St's: the new cell is added to the drawn line with nothing painted, then given the fading class, so its amber
// ground and border cross-fade in (its words do not). A switch to the other amber ends the fade first, so the switch
// itself never fades.
//
// Shell glue only: its cells are rebuilt only when the lit captions change, which the indicator signals by handing
// out a new answer. A rebuild first forgets the hovered cell and hides its tooltip; the cell rebuilt under the
// pointer takes it again at its enter. The menu's close forgets it too (forgetHoveredCaption), since no leave-event
// reaches a cell whose menu closed under the pointer.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {setHandCursor} from './cockpitTileBase.js';
import {isLitCaptionClickable} from './lib/clickDestinations.js';
import {CockpitCaption} from './lib/cockpitCaptions.js';
import {
    FadeLighting, WAITING_BEFORE_FADE_STYLE_CLASS, WAITING_FADE_IN_STYLE_CLASS, waitingLightingOf,
} from './lib/fadeIn.js';
import {HoveredCaptionTooltip} from './lib/hoveredCaptionTooltip.js';
import {isAlternativeColorMoreLegible, nearestDrawnSurfaceColor, rgbColorOfHex} from './lib/surfaceLuminance.js';
import {WrappedRowsLayout} from './wrappedRowsLayout.js';

/** The line: the stylesheet gives it the gap between cells (its spacing) and no surface of its own. */
const CAPTIONS_ROW_STYLE_CLASS = 'rp-lit-captions';
/** The stylesheet's property for the gap between cells, each way. */
const CELL_GAP_PROPERTY = 'spacing';
/** A cell: an annunciator in the outline shape, amber words in a 1 px amber border. */
const CAPTION_CELL_STYLE_CLASS = 'rp-annunciator rp-annunciator-outline';
/** The waiting caption's cell: an annunciator in the filled shape, dark words on amber. */
const FILLED_CAPTION_CELL_STYLE_CLASS = 'rp-annunciator rp-annunciator-filled';
/** The waiting caption's cell as it fades in: first with nothing painted, then fading its amber in. */
const BEFORE_FADE_CAPTION_CELL_STYLE_CLASS = `${FILLED_CAPTION_CELL_STYLE_CLASS} ${WAITING_BEFORE_FADE_STYLE_CLASS}`;
const FADING_CAPTION_CELL_STYLE_CLASS = `${FILLED_CAPTION_CELL_STYLE_CLASS} ${WAITING_FADE_IN_STYLE_CLASS}`;
/** The line's mark while the darker amber reads better on the surface behind it: the stylesheet darkens its cells. */
const ON_LIGHT_SURFACE_STYLE_CLASS = 'rp-lit-captions-on-light';
/** The cells' words, as the stylesheet colours them: the usual amber, and the darker amber of the marked line. */
const CAPTION_AMBER = rgbColorOfHex('#f0b429');
const DARKER_CAPTION_AMBER = rgbColorOfHex('#946200');
/** A box pointer (the menu's) draws its surface from this property rather than from its background. */
const ARROW_BACKGROUND_PROPERTY = '-arrow-background-color';

/**
 * The layers behind an actor, for lib/surfaceLuminance.js nearestDrawnSurfaceColor: each ancestor from its parent
 * outwards, as its theme node colours it, read only as far as the walk is followed; null for one not styled yet.
 *
 * @param {Clutter.Actor} actor - The actor.
 * @yields {import('./lib/surfaceLuminance.js').SurfaceLayer|null} One ancestor's layer.
 */
function* surfaceLayersBehind(actor) {
    for (let ancestor = actor.get_parent(); ancestor !== null; ancestor = ancestor.get_parent()) {
        const themeNode = ancestor instanceof St.Widget ? ancestor.peek_theme_node() : null;
        if (themeNode === null) {
            yield null;
            continue;
        }
        const [hasArrowBackground, arrowBackground] = themeNode.lookup_color(ARROW_BACKGROUND_PROPERTY, false);
        yield {
            background: themeNode.get_background_color(),
            arrowBackground: hasArrowBackground ? arrowBackground : null,
        };
    }
}

/**
 * One caption's cell: its words upper-cased (St has no text-transform), whole (never ellipsized), centred in the cell.
 * It is reactive, since the dropdown takes the pointer whenever it shows, and tracks no hover of St's: its :hover
 * would restyle it and end a fade it runs.
 *
 * @param {string} caption - The caption's words (lib/cockpitCaptions.js captionWords).
 * @param {string} cellStyleClass - The cell's classes (cellStyleClassOf).
 * @returns {St.Bin} The cell.
 */
function newCaptionCell(caption, cellStyleClass) {
    const label = new St.Label({
        text: caption.toUpperCase(),
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
    });
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return new St.Bin({
        style_class: cellStyleClass,
        child: label,
        reactive: true,
    });
}

/**
 * The classes a caption's cell is built with: the waiting caption's filled shape, with nothing painted yet where it
 * is about to fade in; every other caption's outline.
 *
 * @param {string} caption - The caption (lib/cockpitCaptions.js CockpitCaption).
 * @param {boolean} isFadingIn - It is the waiting caption, and it fades in.
 * @returns {string} The classes.
 */
function cellStyleClassOf(caption, isFadingIn) {
    if (caption !== CockpitCaption.WAITING)
        return CAPTION_CELL_STYLE_CLASS;
    return isFadingIn ? BEFORE_FADE_CAPTION_CELL_STYLE_CLASS : FILLED_CAPTION_CELL_STYLE_CLASS;
}

/**
 * Whether an answer shows the waiting caption.
 *
 * @param {import('./lib/cockpitCaptions.js').CaptionsLit|null} litCaptions - The answer; null for none yet.
 * @returns {boolean} True when "N waiting on you" is lit in it.
 */
function isWaitingShownIn(litCaptions) {
    return litCaptions?.captions.includes(CockpitCaption.WAITING) ?? false;
}

export const MachineCaptionsRow = GObject.registerClass(
class MachineCaptionsRow extends St.Widget {
    /**
     * Builds the line hidden and empty: nothing is lit before the first Sample. Its cells show no tooltip until it is
     * handed one (setTooltip).
     *
     * @param {object} options - What its cells call.
     * @param {function(string): string[]} options.captionTooltipLinesNow - A caption's tooltip lines now, given its
     *     id: the extension's, read from what the clients hold at the call.
     * @param {function(): void} options.onWaitingActivated - Called on a primary release on "N waiting on you".
     * @param {function(string): (import('./lib/clickDestinations.js').ReachableDestination|null)}
     *     options.litCaptionDestinationNow - Where a click on a lit caption goes now, given its id, where an installed
     *     app opens it; null for none ("N waiting on you" included, which goes to a session).
     * @param {function(import('./lib/clickDestinations.js').Destination): void} options.onDestinationActivated -
     *     Called on a primary release on any other caption that goes somewhere, with where it goes.
     */
    _init({captionTooltipLinesNow, onWaitingActivated, litCaptionDestinationNow, onDestinationActivated}) {
        const layout = new WrappedRowsLayout();
        super._init({style_class: CAPTIONS_ROW_STYLE_CLASS, layout_manager: layout, visible: false, x_expand: true});
        this._layout = layout;
        /** @type {import('./lib/cockpitCaptions.js').CaptionsLit|null} */
        this._shownCaptions = null;
        this._captionTooltipLinesNow = captionTooltipLinesNow;
        this._onWaitingActivated = onWaitingActivated;
        this._litCaptionDestinationNow = litCaptionDestinationNow;
        this._onDestinationActivated = onDestinationActivated;
        /** The hovered cell and the lines its tooltip shows; null until the line is handed a tooltip. */
        this._captionHover = null;
        // The waiting caption's cell while it has the fading class; null otherwise.
        this._fadingCell = null;
        this.connect('style-changed', () => {
            this._followGap();
            this._followSurface();
        });
    }

    /**
     * Gives the layout the stylesheet's gap between cells, in pixels at the current scale, on each style change.
     *
     * @returns {void}
     */
    _followGap() {
        this._layout.setGap(this.get_theme_node().get_length(CELL_GAP_PROPERTY));
    }

    /**
     * Marks the line while the darker amber contrasts more than the usual one with the surface drawn behind it (a
     * light menu), so its cells take the darker amber, and unmarks it otherwise, with no surface drawn included. Runs
     * on each style change of the line; a mark already right is left alone, so the change it makes itself settles at
     * once. A change of the mark first ends the waiting cell's fade, so its switch of amber is drawn at once.
     *
     * @returns {void}
     */
    _followSurface() {
        const surfaceColor = nearestDrawnSurfaceColor(surfaceLayersBehind(this));
        const isOnLightSurface = isAlternativeColorMoreLegible(surfaceColor, CAPTION_AMBER, DARKER_CAPTION_AMBER);
        if (isOnLightSurface === this.has_style_class_name(ON_LIGHT_SURFACE_STYLE_CLASS))
            return;
        this._endFadeIn();
        if (isOnLightSurface)
            this.add_style_class_name(ON_LIGHT_SURFACE_STYLE_CLASS);
        else
            this.remove_style_class_name(ON_LIGHT_SURFACE_STYLE_CLASS);
    }

    /**
     * Ends the waiting cell's fade, if it has the fading class: it takes the filled shape's classes alone, which St
     * draws at once.
     *
     * @returns {void}
     */
    _endFadeIn() {
        if (this._fadingCell === null)
            return;
        this._fadingCell.style_class = FILLED_CAPTION_CELL_STYLE_CLASS;
        this._fadingCell = null;
    }

    /**
     * Shows the lit captions, one cell each, in their order, the waiting caption's filled, and hides the line with
     * none. The same answer again (the indicator hands out the same one until a caption lights or unlights, or the
     * count changes) touches no actor. "Waiting on you" lit fades in where lib/fadeIn.js waitingLightingOf says so,
     * the line being drawn (mapped) once shown: the line is shown before its cells are added, so that a cell added to
     * a drawn line is styled as it is added, with nothing painted, and only then given the fading class (St fades only
     * a mapped widget's style change).
     *
     * @param {import('./lib/cockpitCaptions.js').CaptionsLit} litCaptions - The lit captions, the machine's and the
     *     cockpit's, in CAPTION_ORDER, with their words.
     * @param {object} [options] - How the change may be drawn.
     * @param {boolean} [options.mayFade] - Whether the change may fade: each half of the answer that changed had given
     *     its first state (lib/markFace.js mayMarkFade). False when not given.
     * @returns {void}
     */
    setCaptions(litCaptions, {mayFade = false} = {}) {
        if (litCaptions === this._shownCaptions)
            return;
        const wasWaitingShown = isWaitingShownIn(this._shownCaptions);
        this._shownCaptions = litCaptions;
        this._captionHover?.forget();
        this._fadingCell = null;
        this.destroy_all_children();
        this.visible = litCaptions.captions.length > 0;
        const lighting = waitingLightingOf({
            wasWaitingShown, isWaitingShown: isWaitingShownIn(litCaptions), mayFade, isLiveDraw: this.mapped,
        });
        litCaptions.captions.forEach((caption, captionIndex) => {
            const isFadingIn = caption === CockpitCaption.WAITING && lighting === FadeLighting.FADE_IN;
            const cell = this._addCaptionCell(caption, litCaptions.words[captionIndex], isFadingIn);
            if (!isFadingIn)
                return;
            cell.style_class = FADING_CAPTION_CELL_STYLE_CLASS;
            this._fadingCell = cell;
        });
    }

    /**
     * Adds one caption's cell, in its look before any fade (cellStyleClassOf: the waiting caption's filled, or with
     * nothing painted where it fades in), with its enter, leave and release, connected on the cell itself, so they go
     * with it at the next rebuild.
     *
     * @param {string} caption - The caption's id (lib/cockpitCaptions.js CAPTION_ORDER).
     * @param {string} words - Its words.
     * @param {boolean} isFadingIn - Whether the waiting caption's cell fades in, given its fading class by the caller
     *     once it is in the line.
     * @returns {St.Bin} The cell, added.
     */
    _addCaptionCell(caption, words, isFadingIn) {
        const cell = newCaptionCell(words, cellStyleClassOf(caption, isFadingIn));
        this._followCellClickable(caption, cell);
        cell.connect('enter-event', () => this._onCellEntered(caption, cell));
        cell.connect('leave-event', () => this._onCellLeft());
        cell.connect('button-release-event', (_actor, event) => this._onCellReleased(caption, event));
        this.add_child(cell);
        return cell;
    }

    /**
     * Shows the hand over a cell while a click on it goes somewhere: "N waiting on you", or a caption whose destination
     * an installed app opens. The pointer is no part of the cell's style, so setting it restyles nothing.
     *
     * @param {string} caption - The cell's caption.
     * @param {St.Bin} cell - The cell.
     * @returns {void}
     */
    _followCellClickable(caption, cell) {
        setHandCursor(cell, isLitCaptionClickable(caption, this._litCaptionDestinationNow(caption)));
    }

    /**
     * Hands the line the tooltip its hovered cell shows in (cockpitTooltip.js CockpitTooltip, the indicator's own):
     * from here on, an enter shows a caption's lines.
     *
     * @param {{showFor: function(object, string[]): void, hide: function(): void}} tooltip - The tooltip.
     * @returns {void}
     */
    setTooltip(tooltip) {
        this._captionHover = new HoveredCaptionTooltip({
            tooltip, captionTooltipLinesNow: this._captionTooltipLinesNow,
        });
    }

    /**
     * Asks for the hovered cell's lines again, at a Sample, and shows them if they changed; nothing with no cell
     * hovered.
     *
     * @returns {void}
     */
    refreshHoveredCaption() {
        this._captionHover?.refresh();
    }

    /**
     * Forgets the hovered cell and hides its tooltip: the menu closed under the pointer, and no leave-event comes.
     *
     * @returns {void}
     */
    forgetHoveredCaption() {
        this._captionHover?.forget();
    }

    /**
     * The pointer entered a cell: it is the hovered one, and its caption's lines show, once the line has a tooltip. Its
     * hand follows the installed apps, which may have changed since the cell was built.
     *
     * @param {string} caption - The cell's caption.
     * @param {St.Bin} cell - The cell, the tooltip's anchor.
     * @returns {boolean} Clutter.EVENT_PROPAGATE.
     */
    _onCellEntered(caption, cell) {
        this._followCellClickable(caption, cell);
        this._captionHover?.enter({caption, cell});
        return Clutter.EVENT_PROPAGATE;
    }

    /**
     * The pointer left the cell: none is hovered, and the tooltip hides.
     *
     * @returns {boolean} Clutter.EVENT_PROPAGATE.
     */
    _onCellLeft() {
        this._captionHover?.leave();
        return Clutter.EVENT_PROPAGATE;
    }

    /**
     * A release on a cell, lit wherever the line shows it: the primary button on "N waiting on you" goes to the session
     * that has waited longest, and on any other caption where it goes now, where an installed app opens it, and stops
     * there; any other release goes on.
     *
     * @param {string} caption - The cell's caption.
     * @param {Clutter.Event} event - The release.
     * @returns {boolean} Clutter.EVENT_STOP for a click that goes somewhere, else Clutter.EVENT_PROPAGATE.
     */
    _onCellReleased(caption, event) {
        if (event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        if (caption === CockpitCaption.WAITING) {
            this._onWaitingActivated();
            return Clutter.EVENT_STOP;
        }
        const reachableDestination = this._litCaptionDestinationNow(caption);
        if (reachableDestination === null)
            return Clutter.EVENT_PROPAGATE;
        this._onDestinationActivated(reachableDestination.destination);
        return Clutter.EVENT_STOP;
    }
});
