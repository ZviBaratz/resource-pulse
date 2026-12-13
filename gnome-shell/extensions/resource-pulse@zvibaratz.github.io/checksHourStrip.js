// The checks queue's hour strip, top right of its tile: one St.DrawingArea, as wide and as tall as a session's strip,
// that paints the track along its foot and the rectangles lib/checksHour.js gives for the hour. Shell glue only: what
// is drawn where is decided there.
//
// - It asks for a repaint only when the hour it is handed differs from the one it drew, so a Sample that keeps the
//   minute asks for none. St repaints it on its own as well whenever it is restyled.
// - A repaint reads only the area's own surface and the rectangles kept at the last change: no allocation is asked
//   for during a repaint, which can bring the Shell down.
// - Its inks are lib/drawingConstants.js's RGBA constants, as the session strips' are: Cairo reads no stylesheet.
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {pixelLengthStyle} from './cockpitTileBase.js';
import {ChecksHourRectangleKind, checksHourRectangles} from './lib/checksHour.js';
import {
    CHECKS_HOUR_ENDED_RGBA, CHECKS_HOUR_RAN_RGBA, SESSION_STRIP_HEIGHT_PX, SESSION_STRIP_TRACK_HEIGHT_PX,
    SESSION_STRIP_TRACK_RGBA, SESSION_STRIP_WIDTH_PX,
} from './lib/drawingConstants.js';

/** The strip's size: a session strip's. */
const STRIP_SIZE_STYLE = pixelLengthStyle('width', SESSION_STRIP_WIDTH_PX) +
    pixelLengthStyle('height', SESSION_STRIP_HEIGHT_PX);
/** Each rectangle's ink as [red, green, blue, alpha], each 0–1. */
const RGBA_BY_HOUR_KIND = Object.freeze({
    [ChecksHourRectangleKind.RAN]: CHECKS_HOUR_RAN_RGBA,
    [ChecksHourRectangleKind.ENDED]: CHECKS_HOUR_ENDED_RGBA,
});

/**
 * @typedef {object} ChecksHourStrip
 * @property {St.DrawingArea} area - The drawing area.
 * @property {string|null} drawnHour - The hour last handed to it.
 * @property {Array<object>} rectangles - What that hour draws (lib/checksHour.js checksHourRectangles).
 */

/**
 * Builds a strip that draws no hour yet.
 *
 * @param {string} [placeStyle] - Its place on its line (a margin, say), beside the size every strip has.
 * @returns {ChecksHourStrip} The strip; its area is the caller's to add.
 */
export function newChecksHourStrip(placeStyle = '') {
    const area = new St.DrawingArea({style: `${STRIP_SIZE_STYLE}${placeStyle}`, y_align: Clutter.ActorAlign.CENTER});
    const strip = {area, drawnHour: null, rectangles: []};
    area.connect('repaint', () => paintChecksHourStrip(strip));
    return strip;
}

/**
 * Shows an hour on the strip, repainting it only when the hour differs from the one it drew; none draws the track
 * alone.
 *
 * @param {ChecksHourStrip} strip - The strip.
 * @param {string|null} hour - The hour at the time drawn (lib/checksHour.js checksHourAt); null for none.
 * @returns {void}
 */
export function showChecksHour(strip, hour) {
    if (strip.drawnHour === hour)
        return;
    strip.drawnHour = hour;
    strip.rectangles = checksHourRectangles(hour);
    strip.area.queue_repaint();
}

/**
 * Paints the track and the rectangles of the hour the strip was last handed, in a session strip's units, scaled to
 * the surface St gives the area; one of no size paints nothing. The context is freed whatever happens.
 *
 * @param {ChecksHourStrip} strip - The strip being repainted.
 * @returns {void}
 */
function paintChecksHourStrip(strip) {
    const [surfaceWidthPx, surfaceHeightPx] = strip.area.get_surface_size();
    // Cairo takes no scale of 0.
    if (surfaceWidthPx === 0 || surfaceHeightPx === 0)
        return;
    const cr = strip.area.get_context();
    try {
        cr.scale(surfaceWidthPx / SESSION_STRIP_WIDTH_PX, surfaceHeightPx / SESSION_STRIP_HEIGHT_PX);
        cr.setSourceRGBA(...SESSION_STRIP_TRACK_RGBA);
        cr.rectangle(0, SESSION_STRIP_HEIGHT_PX - SESSION_STRIP_TRACK_HEIGHT_PX, SESSION_STRIP_WIDTH_PX,
            SESSION_STRIP_TRACK_HEIGHT_PX);
        cr.fill();
        for (const {kind, xPx, yPx, widthPx, heightPx} of strip.rectangles) {
            cr.setSourceRGBA(...RGBA_BY_HOUR_KIND[kind]);
            cr.rectangle(xPx, yPx, widthPx, heightPx);
            cr.fill();
        }
    } finally {
        cr.$dispose();
    }
}
