// The journal line for a cockpit that is not drawn on its monitor's work area, so that the card is drawn top right
// instead. It names what the layout needs: the least work area of each arrangement that ever draws it
// (lib/cockpitLeastWorkAreas.js), since with two arrangements no single length is the one that is short. Pure: no
// Gio, GLib or Shell import, so it runs under plain gjs.
//
// Four wordings, by what holds the cockpit back:
// - a layout drawn both side by side and stacked: both least work areas, and the work area's size;
// - a layout drawn in one arrangement only: that one least work area, and the work area's size;
// - a layout that names no card this release draws: that, and no size;
// - sizes with which neither arrangement is drawn on any work area up to the search's bound, which only broken sizes
//   give: that the cockpit cannot be drawn at these text sizes, and the work area's size.
//
// Each size named is enough and not always needed: a wider work area may need less height than the one named.
import {COCKPIT_ARRANGEMENT} from './cockpitComposition.js';
import {drawnCockpitGroups} from './cockpitCompositionGroups.js';
import {leastCockpitWorkAreas} from './cockpitLeastWorkAreas.js';

/** What every wording ends with: where the card goes while the cockpit is held back. */
const HELD_BACK_CONSEQUENCE = 'so the card is drawn top right';

/**
 * @param {{width: number, height: number}} size - A width and a height in pixels.
 * @returns {string} The size as a line names it: `1280x658`.
 */
function sizeText({width, height}) {
    return `${width}x${height}`;
}

/**
 * A work area's size as a line names it.
 *
 * @param {*} workArea - The caller's work area.
 * @returns {string|null} Its size (sizeText), or null where it is not an object or its width or height is not a
 *     finite number.
 */
function workAreaSizeText(workArea) {
    if (workArea === null || typeof workArea !== 'object')
        return null;
    const {width, height} = workArea;
    return Number.isFinite(width) && Number.isFinite(height) ? sizeText({width, height}) : null;
}

/**
 * The least work areas of a layout as a line names them: the first as it is, and each later one after "or", with
 * its arrangement where that is the stack.
 *
 * @param {Array<{arrangement: string, width: number, height: number}>} leastWorkAreas - leastCockpitWorkAreas's
 *     answer, at least one entry.
 * @returns {string} `1280x658, or 648x978 with its groups stacked`, or `648x730` for one entry.
 */
function leastWorkAreasText(leastWorkAreas) {
    const [firstLeastWorkArea, ...laterLeastWorkAreas] = leastWorkAreas;
    const laterTexts = laterLeastWorkAreas.map(leastWorkArea => {
        const isStacked = leastWorkArea.arrangement === COCKPIT_ARRANGEMENT.STACKED;
        const arrangementText = isStacked ? ' with its groups stacked' : '';
        return `, or ${sizeText(leastWorkArea)}${arrangementText}`;
    });
    // A second size ends in a comma, which sets "for this layout" apart from the stack's own words.
    const closingComma = laterTexts.length > 0 ? ',' : '';
    return `${sizeText(firstLeastWorkArea)}${laterTexts.join('')}${closingComma}`;
}

/**
 * The journal line for a cockpit that is not drawn for a layout on a work area, in the wording that fits what holds
 * it back (the module's header). It asks for the layout's least work areas, a few dozen compositions, so it is for
 * the moment the cockpit becomes held back and not for every event. It throws nothing: inputs that are no object, a
 * layout that is no list and a work area whose size cannot be read each have a wording.
 *
 * @param {object} heldBack - What the cockpit was not drawn from.
 * @param {{width: number, height: number}} heldBack.workArea - The cockpit monitor's work area. One that is not an
 *     object, or whose width or height is not a finite number, is named as a size that is not known.
 * @param {Array<{id: string, cards: string[]}>} heldBack.groups - The layout's groups.
 * @param {object} [heldBack.sizes] - The lengths the cockpit is composed with: the composition's default sizes where
 *     left out.
 * @returns {string} The line, without the logger's prefix.
 */
export function cockpitHeldBackLine(heldBack) {
    const {workArea, groups, sizes} = heldBack ?? {};
    if (drawnCockpitGroups(groups).length === 0)
        return `the cockpit's layout names no card this release draws, ${HELD_BACK_CONSEQUENCE}`;
    const workAreaSize = workAreaSizeText(workArea);
    const leastWorkAreas = leastCockpitWorkAreas(groups, sizes);
    if (leastWorkAreas.length === 0) {
        const workAreaText = workAreaSize === null
            ? 'the work area\'s size is not known'
            : `the work area is ${workAreaSize}`;
        return `the cockpit cannot be drawn for this layout at these text sizes (${workAreaText}), ` +
            HELD_BACK_CONSEQUENCE;
    }
    const itsSizeText = workAreaSize === null ? 'its size is not known' : `it is ${workAreaSize}`;
    const neededText = leastWorkAreasText(leastWorkAreas);
    return `the cockpit needs a work area at least ${neededText} for this layout (${itsSizeText}), ` +
        HELD_BACK_CONSEQUENCE;
}
