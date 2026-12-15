// The cockpit's Connections tile, in its two forms: a list (its title, the uplink's, the VPN's and the SSH masters'
// rows, and under a rule each mount with its bar and free space, then "+N more"), or one line with no title (the
// links from the left, 32 px apart, as many mounts as fit, then "+N more"). Shell glue only: each link's words, inks,
// icon and tooltip come finished from lib/connectionsLinks.js and the counts and lengths from lib/connectionsFit.js,
// and the tile only assigns them, on the base every cockpit tile shares (cockpitTileBase.js).
//
// - Both forms are built once, with the tile. setLayout sets the form and the title with it at once, as it sets the
//   size; each render shows the form's box and hides the other's, so a covered tile switched shows the new form's
//   content, drawn, at its reveal. No update makes or destroys an actor.
// - The one line counts its mounts at the update, from the text widths St gives its labels (each read off the label's
//   own text, after its style), never inside a layout or a paint. "+N more" is measured with every mount left out, on
//   a hidden twin, so its room never falls short of the line drawn.
// - A mount with no sizes has a dashed rule in place of its bar: an St.DrawingArea, since St draws no dashed border,
//   painted from its own surface's size and its theme node's colour.
// - A row or link shows its link's tooltip on hover. One with a destination (lib/connectionsLinks.js: the uplink's
//   settings panel, the VPN's app, a mount's folder, each where an installed app opens it) lights on hover, shows the
//   hand and takes a click, which goes where the link drawn there goes (onDestinationActivated): its hover row's id is
//   the link's own, by what it shows, so a mount sorted to another place keeps its id. One with none (the SSH masters,
//   a mount that does not answer, a destination whose app is not installed) takes no click, shows no hand and does not
//   light: it carries the inert class, whose rule outweighs the link's :hover. A link of the line pushed along by a
//   wider one before it hides the tooltip if it is under the pointer, as does a form's box hidden.
// - Each form's "+N more" is a hover row too. While it stands for a mount it names them in its tooltip, and where the
//   tile is handed a menu opener it lights, shows the hand and takes a click, which opens a menu of those mounts
//   (moreMenu.js, lib/moreMenuEntries.js); a click on one goes where its own link would. Standing for none, it is empty
//   and takes no click.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {
    CockpitTileBase, labelTextWidthPx, pixelLengthStyle, setActorOpaque, setActorStyle, setActorVisible, setLabelText,
    swapStyleClass,
} from './cockpitTileBase.js';
import {
    CONNECTIONS_LINE_ITEM_GAP_PX, CONNECTIONS_LINE_LINK_GAP_PX, CONNECTIONS_LINK_ICON_SIZE_PX,
    CONNECTIONS_LIST_ITEM_GAP_PX, CONNECTIONS_RULE_GAP_PX, CONNECTIONS_RULE_HEIGHT_PX, MORE_LINE_FIXED_HEIGHT_PX,
    MOUNT_LINE_SLOT_COUNT, MOUNT_LIST_MOST_COUNT, TILE_TITLE_GAP_BELOW_PX, UNKNOWN_SIZE_RULE_THICKNESS_PX,
} from './lib/drawingConstants.js';
import {
    connectionsContentWidthPx, connectionsListHeightsPx, ConnectionsForm, lineLinkWidthPx, lineMountCountThatFits,
    listMountCountThatFits, mountNameMostWidthPx, mountRowWidthsPx, unknownSizeDashRectsPx,
} from './lib/connectionsFit.js';
import {
    canDrawConnectionsTile, connectionsLinks, connectionsNoDataText, LinkInk, moreLineText,
} from './lib/connectionsLinks.js';
// The bar's fill is Heaviest's rule (a share of the track, its least mark at 0), drawn the same in a mount's bar.
import {barFillWidthPx} from './lib/heaviestRankings.js';
import {LineKind} from './lib/measuredLengths.js';
import {hiddenItems, mountMoreLineTooltipLines, mountMoreMenuEntries} from './lib/moreMenuEntries.js';
import {lineBoxOrDefaultPx} from './lib/tileLineBoxes.js';

const TITLE_TEXT = 'Connections';
const TILE_STYLE_CLASS = 'rp-connections-tile';
const NO_DATA_STYLE_CLASS = 'rp-connections-no-data';
const TITLE_STYLE_CLASS = `${LineKind.TITLE} rp-connections-title`;
const LINK_STYLE_CLASS = 'rp-connections-link';
const ICON_STYLE_CLASS = 'rp-connections-icon';
const NAME_STYLE_CLASS = LineKind.ROW;
const DETAIL_STYLE_CLASS = `${LineKind.ROW} rp-connections-detail`;
const MOUNT_BAR_TRACK_STYLE_CLASS = 'rp-connections-mount-bar-track';
const MOUNT_BAR_STYLE_CLASS = 'rp-connections-mount-bar';
const UNKNOWN_SIZE_STYLE_CLASS = 'rp-connections-unknown-size';
const RULE_STYLE_CLASS = 'rp-connections-rule';
const MORE_STYLE_CLASS = `${LineKind.DETAIL} rp-connections-more`;
/** A "+N more" that opens a menu: lit while the pointer is over it. */
const MORE_LINK_STYLE_CLASS = 'rp-connections-more-link';
/** A row or link that takes no click: its rule keeps the link's :hover from lighting it (stylesheet.css). */
const INERT_LINK_STYLE_CLASS = 'rp-connections-link-inert';
/** What a slot reads of a link in each form: its detail and its name's ink. */
const LINK_FIELDS_BY_FORM = Object.freeze({
    [ConnectionsForm.LIST]: Object.freeze({detailKey: 'listDetail', nameInkKey: 'listNameInk'}),
    [ConnectionsForm.LINE]: Object.freeze({detailKey: 'lineDetail', nameInkKey: 'lineNameInk'}),
});

/** The gap before a line link's detail while it is empty: none, so an empty detail takes no room. */
const NO_GAP_PX = 0;
/** An empty line detail's width: Clutter gives an empty text 1 px, which the line's width sums do not count. */
const EMPTY_TEXT_WIDTH_PX = 0;
/** A line link's detail with text: its gap after the name. */
const DETAIL_GAP_STYLE = pixelLengthStyle('margin-left', CONNECTIONS_LINE_ITEM_GAP_PX);
/** A line link's detail while it is empty, left visible: no gap and no width. */
const EMPTY_DETAIL_STYLE =
    pixelLengthStyle('margin-left', NO_GAP_PX) + pixelLengthStyle('width', EMPTY_TEXT_WIDTH_PX);

/** The class each ink is drawn with (stylesheet.css). */
const INK_STYLE_CLASSES = Object.freeze({
    [LinkInk.PRIMARY]: 'rp-connections-ink-primary',
    [LinkInk.QUIET]: 'rp-connections-ink-quiet',
    [LinkInk.UP]: 'rp-connections-ink-up',
    [LinkInk.DOWN]: 'rp-connections-ink-down',
    [LinkInk.CAUTION]: 'rp-connections-caution',
});
/** The uplink, the VPN and the SSH masters: the links above or before the mounts. */
const LINK_SLOT_COUNT = 3;
/** The most a colour channel reads in a theme node's colour. */
const COLOUR_CHANNEL_MOST = 255;

/**
 * @typedef {object} LinkSlot One row of the list, or one link of the line, built once.
 * @property {import('./cockpitTileBase.js').HoverRow} hoverRow - The row or link, with its tooltip.
 * @property {St.Icon} icon - Its icon.
 * @property {St.Label} nameLabel - Its name.
 * @property {St.Label} detailLabel - Its detail.
 * @property {{icon: string|null, name: string|null, detail: string|null}} inkStyleClasses - The ink classes each
 *     part carries now.
 * @property {string|null} inertStyleClass - INERT_LINK_STYLE_CLASS while the row or link takes no click; null while it
 *     takes one.
 * @property {MountBar|null} mountBar - A list mount row's bar; null for any other slot.
 * @property {number|null} lineWidthPx - A link of the line: its width as last drawn; null until drawn, and for a list
 *     row.
 */

/**
 * @typedef {object} MountBar A list mount row's bar, built once.
 * @property {St.Widget} barSlot - What holds the bar or the dashed rule, at the bar's width.
 * @property {St.Widget} barTrack - The bar's track.
 * @property {St.Widget} barFill - The bar.
 * @property {St.DrawingArea} unknownSizeRule - The dashed rule of a mount with no sizes.
 * @property {number} barWidthPx - The bar's width, as last laid out.
 */

/**
 * Makes a label that never ellipsizes, so a width read off it is the width it draws.
 *
 * @param {string} styleClass - Its classes.
 * @param {object} [extraProperties] - More St.Label properties.
 * @returns {St.Label} The label, with no text yet.
 */
function newUncutLabel(styleClass, extraProperties = {}) {
    const label = new St.Label({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER, ...extraProperties});
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

/**
 * The Connections tile. setLayout gives it its size, its form and its text's lengths; update draws the network and
 * mounts sources.
 */
export const ConnectionsTile = GObject.registerClass(
class ConnectionsTile extends CockpitTileBase {
    /**
     * Builds the tile with both of its forms, every actor either will show; the list is shown until setLayout says
     * otherwise, and the no-data line until its first update.
     *
     * @param {object} options - The tile's options.
     * @param {import('./cockpitTooltip.js').CockpitTooltip} options.tooltip - The tooltip every tile shares.
     * @param {function(): (string|null)} options.vpnAppIdNow - The layout's VPN app now (lib/cockpitConfig.js
     *     vpnApp); null for none.
     * @param {import('./lib/clickDestinations.js').OpenerNameOf} options.openerNameOf - Names the installed app that
     *     opens a destination, or null.
     * @param {function(import('./lib/clickDestinations.js').Destination): void} options.onDestinationActivated -
     *     Called with where a link goes when it is clicked.
     * @param {(function(object): void)|null} [options.openMoreMenu] - Opens a "+N more" menu (moreMenu.js
     *     MoreMenu.open's click); null for a "+N more" that opens none.
     * @returns {void}
     */
    _init({tooltip, vpnAppIdNow, openerNameOf, onDestinationActivated, openMoreMenu = null}) {
        super._init({
            tooltip, tileStyleClass: TILE_STYLE_CLASS, noDataStyleClass: NO_DATA_STYLE_CLASS,
            onRowActivated: linkId => this._onLinkActivated(linkId),
        });
        this._vpnAppIdNow = vpnAppIdNow;
        this._openerNameOf = openerNameOf;
        this._onDestinationActivated = onDestinationActivated;
        this._openMoreMenu = openMoreMenu;
        /**
         * @type {Map<object, import('./lib/connectionsLinks.js').ConnectionsLink[]>} The mounts each form's "+N more"
         *     stood for at its last draw, by its hover row.
         */
        this._hiddenMountLinksByMoreRow = new Map();
        /**
         * @type {Map<string, import('./lib/clickDestinations.js').Destination>} Where each link drawn last goes, by its
         *     id; a link that goes nowhere is not in it.
         */
        this._destinationsByLinkId = new Map();
        this._form = ConnectionsForm.LIST;
        this._layout = null;
        this._titleLabel = this._addTitleLabel(TITLE_TEXT, TITLE_STYLE_CLASS);
        this._buildList();
        this._buildLine();
        this._lineBox.visible = false;
        this.showNoData(connectionsNoDataText());
    }

    /**
     * Lays the tile out: its size, its form, and its lengths from the line boxes; then draws the latest update again.
     * A frozen tile is laid out too, and draws at the reveal.
     *
     * @param {object} layout - The tile's layout.
     * @param {number} layout.widthPx - The tile's width.
     * @param {number} layout.heightPx - Its height.
     * @param {string} layout.connectionsForm - A ConnectionsForm value.
     * @param {*} layout.lineBoxesPx - The measured line boxes, keyed by LineKind value.
     * @returns {void}
     */
    setLayout({widthPx, heightPx, connectionsForm, lineBoxesPx}) {
        if (this._isDestroyed)
            return;
        this.setTileSize(widthPx, heightPx);
        const form = connectionsForm === ConnectionsForm.LINE ? ConnectionsForm.LINE : ConnectionsForm.LIST;
        const rowLinePx = lineBoxOrDefaultPx(lineBoxesPx, LineKind.ROW);
        const layout = {
            tileHeightPx: heightPx,
            contentWidthPx: connectionsContentWidthPx(widthPx),
            listHeightsPx: connectionsListHeightsPx(lineBoxesPx),
            titleLinePx: lineBoxOrDefaultPx(lineBoxesPx, LineKind.TITLE),
            detailLinePx: lineBoxOrDefaultPx(lineBoxesPx, LineKind.DETAIL),
            mountNameMostPx: mountNameMostWidthPx(rowLinePx),
        };
        // A new form or new lengths move the rows, and no leave-event is promised for a row moved from the pointer.
        if (form !== this._form || JSON.stringify(layout) !== JSON.stringify(this._layout))
            this._hideTooltipIfAnyRowHovered();
        this._form = form;
        this._layout = layout;
        setActorVisible(this._titleLabel, this._form === ConnectionsForm.LIST);
        this._applyListLengths();
        this._redrawLatestRender();
    }

    /**
     * Draws the network and mounts sources, each link with where a click goes, or the no-data line when either cannot
     * be drawn. Frozen, it is only recorded. Where each link goes (the layout's VPN app, and which installed app opens
     * what) is read at each draw of it, the reveal's and a new layout's too, so an app installed or removed shows at
     * the tile's next draw; a click on an app removed since does nothing (destinations.js).
     *
     * @param {object|null} network - The network source.
     * @param {object|null} mounts - The mounts source.
     * @returns {void}
     */
    update(network, mounts) {
        if (this._isDestroyed)
            return;
        if (!canDrawConnectionsTile(network, mounts)) {
            this.showNoData(connectionsNoDataText());
            return;
        }
        this._renderUnlessFrozen(() =>
            this._renderLinks(connectionsLinks(network, mounts, this._linkDestinationsNow())));
    }

    /**
     * What the links' destinations are read with, now.
     *
     * @returns {import('./lib/connectionsLinks.js').LinkDestinations} The layout's VPN app and the opener's names.
     */
    _linkDestinationsNow() {
        return {vpnAppId: this._vpnAppIdNow(), openerNameOf: this._openerNameOf};
    }

    /**
     * A link was clicked: goes where the link drawn under it goes, by its id. An id drawn with no destination since
     * does nothing.
     *
     * @param {string} linkId - The link's id (lib/connectionsLinks.js).
     * @returns {void}
     */
    _onLinkActivated(linkId) {
        const destination = this._destinationsByLinkId.get(linkId);
        if (destination !== undefined)
            this._onDestinationActivated(destination);
    }

    /**
     * Builds the list: the three link rows, the rule, MOUNT_LIST_MOST_COUNT mount rows and "+N more".
     *
     * @returns {void}
     */
    _buildList() {
        this._listBox = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        this._listLinkSlots = Array.from({length: LINK_SLOT_COUNT}, () => this._buildListSlot({isMount: false}));
        this._rule = new St.Widget({style_class: RULE_STYLE_CLASS, visible: false});
        this._listBox.add_child(this._rule);
        this._listMountSlots = Array.from({length: MOUNT_LIST_MOST_COUNT}, () => this._buildListSlot({isMount: true}));
        // Visible and transparent until a render names mounts left out (setActorOpaque): it is empty while none are.
        this._listMoreLabel = newUncutLabel(MORE_STYLE_CLASS, {opacity: 0, y_align: Clutter.ActorAlign.START});
        this._listBox.add_child(this._listMoreLabel);
        this._listMoreRow = this._buildMoreRow(this._listMoreLabel);
        this._dataBox.add_child(this._listBox);
    }

    /**
     * Builds one list row, hidden: its icon, its name, a mount's bar (or its dashed rule) and its detail. The detail
     * is always shown, empty or not, so a row's gaps never change with its words.
     *
     * @param {{isMount: boolean}} slotKind - Whether the row is a mount's, with a bar.
     * @returns {LinkSlot} The row.
     */
    _buildListSlot({isMount}) {
        const rowActor = new St.BoxLayout({
            style_class: LINK_STYLE_CLASS, reactive: false, track_hover: true, visible: false,
            style: pixelLengthStyle('spacing', CONNECTIONS_LIST_ITEM_GAP_PX),
        });
        const slot = this._buildLinkParts(rowActor, {isNameExpanding: !isMount});
        if (isMount) {
            slot.nameLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            slot.mountBar = this._buildMountBar();
            rowActor.insert_child_above(slot.mountBar.barSlot, slot.nameLabel);
        }
        slot.detailLabel.x_expand = isMount;
        slot.detailLabel.x_align = Clutter.ActorAlign.END;
        this._listBox.add_child(rowActor);
        return slot;
    }

    /**
     * Builds the line: its links from the left, CONNECTIONS_LINE_LINK_GAP_PX apart, centred in the tile's height;
     * "+N more"; and the hidden twin "+N more" is measured on.
     *
     * @returns {void}
     */
    _buildLine() {
        this._lineBox = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL, x_expand: true, y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: pixelLengthStyle('spacing', CONNECTIONS_LINE_LINK_GAP_PX),
        });
        const slotCount = LINK_SLOT_COUNT + MOUNT_LINE_SLOT_COUNT;
        const lineSlots = Array.from({length: slotCount}, () => this._buildLineSlot());
        this._lineLinkSlots = lineSlots.slice(0, LINK_SLOT_COUNT);
        this._lineMountSlots = lineSlots.slice(LINK_SLOT_COUNT);
        this._lineMoreLabel = newUncutLabel(MORE_STYLE_CLASS, {opacity: 0});
        this._lineMoreTwinLabel = newUncutLabel(MORE_STYLE_CLASS, {visible: false});
        this._lineBox.add_child(this._lineMoreLabel);
        this._lineBox.add_child(this._lineMoreTwinLabel);
        this._lineMoreRow = this._buildMoreRow(this._lineMoreLabel);
        this._dataBox.add_child(this._lineBox);
    }

    /**
     * Makes a form's "+N more" a hover row, lit on hover where it opens a menu.
     *
     * @param {St.Label} moreLabel - The form's "+N more".
     * @returns {import('./cockpitTileBase.js').HoverRow} Its hover row, with no lines and no action until a draw
     *     gives them.
     */
    _buildMoreRow(moreLabel) {
        moreLabel.track_hover = true;
        if (this._openMoreMenu !== null)
            moreLabel.add_style_class_name(MORE_LINK_STYLE_CLASS);
        return this._addHoverRow(moreLabel);
    }

    /**
     * Builds one link of the line, hidden: its icon, its name and its detail, never cut.
     *
     * @returns {LinkSlot} The link.
     */
    _buildLineSlot() {
        // No spacing: the box would put it before an empty detail too. The name carries the gap after the icon, and
        // the detail its own while it has text (_setLinkContent).
        const linkActor = new St.BoxLayout({
            style_class: LINK_STYLE_CLASS, reactive: false, track_hover: true, visible: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const slot = this._buildLinkParts(linkActor, {isNameExpanding: false});
        setActorStyle(slot.nameLabel, pixelLengthStyle('margin-left', CONNECTIONS_LINE_ITEM_GAP_PX));
        this._lineBox.add_child(linkActor);
        return slot;
    }

    /**
     * Builds the parts every row and link has: its icon, its name and its detail, and makes it a hover row.
     *
     * @param {St.BoxLayout} linkActor - The row or link.
     * @param {{isNameExpanding: boolean}} options - Whether the name takes the row's spare width.
     * @returns {LinkSlot} The slot, with no content yet.
     */
    _buildLinkParts(linkActor, {isNameExpanding}) {
        const icon = new St.Icon({
            style_class: ICON_STYLE_CLASS, icon_size: CONNECTIONS_LINK_ICON_SIZE_PX, y_align: Clutter.ActorAlign.CENTER,
        });
        const nameLabel = newUncutLabel(NAME_STYLE_CLASS, {x_expand: isNameExpanding});
        const detailLabel = newUncutLabel(DETAIL_STYLE_CLASS);
        for (const linkPart of [icon, nameLabel, detailLabel])
            linkActor.add_child(linkPart);
        return {
            hoverRow: this._addHoverRow(linkActor), icon, nameLabel, detailLabel,
            inkStyleClasses: {icon: null, name: null, detail: null}, inertStyleClass: null, mountBar: null,
            lineWidthPx: null,
        };
    }

    /**
     * Builds a list mount row's bar: a slot holding the track with its fill, and the dashed rule, one of them shown.
     *
     * @returns {MountBar} The bar.
     */
    _buildMountBar() {
        const barSlot = new St.Widget({layout_manager: new Clutter.BinLayout(), y_align: Clutter.ActorAlign.CENTER});
        const barTrack = new St.Widget({
            style_class: MOUNT_BAR_TRACK_STYLE_CLASS, layout_manager: new Clutter.BinLayout(), x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        // Expanding, so the track's BinLayout gives it the whole track and its own alignment puts it at the start.
        const barFill = new St.Widget({
            style_class: MOUNT_BAR_STYLE_CLASS, x_expand: true, x_align: Clutter.ActorAlign.START,
        });
        const unknownSizeRule = new St.DrawingArea({
            style_class: UNKNOWN_SIZE_STYLE_CLASS, x_expand: true, y_align: Clutter.ActorAlign.CENTER, opacity: 0,
            style: pixelLengthStyle('height', UNKNOWN_SIZE_RULE_THICKNESS_PX),
        });
        unknownSizeRule.connect('repaint', () => this._paintUnknownSizeRule(unknownSizeRule));
        barTrack.add_child(barFill);
        barSlot.add_child(barTrack);
        barSlot.add_child(unknownSizeRule);
        return {barSlot, barTrack, barFill, unknownSizeRule, barWidthPx: 0};
    }

    /**
     * Sets the list's lengths the layout gives: the title's line and the gap under it, a row's height, the rule's
     * room, and "+N more"'s.
     *
     * @returns {void}
     */
    _applyListLengths() {
        const {listHeightsPx, titleLinePx, detailLinePx} = this._layout;
        setActorStyle(this._titleLabel, pixelLengthStyle('height', titleLinePx) +
            pixelLengthStyle('margin-bottom', TILE_TITLE_GAP_BELOW_PX));
        const rowStyle = pixelLengthStyle('height', listHeightsPx.linkRowPx) +
            pixelLengthStyle('spacing', CONNECTIONS_LIST_ITEM_GAP_PX);
        for (const slot of [...this._listLinkSlots, ...this._listMountSlots])
            setActorStyle(slot.hoverRow.actor, rowStyle);
        setActorStyle(this._rule, pixelLengthStyle('height', CONNECTIONS_RULE_HEIGHT_PX) +
            pixelLengthStyle('margin-top', CONNECTIONS_RULE_GAP_PX) +
            pixelLengthStyle('margin-bottom', CONNECTIONS_RULE_GAP_PX));
        setActorStyle(this._listMoreLabel, pixelLengthStyle('height', detailLinePx) +
            pixelLengthStyle('margin-top', MORE_LINE_FIXED_HEIGHT_PX));
    }

    /**
     * Draws every link in the tile's form, and shows that form's box alone; a click then goes where these links go.
     *
     * @param {ReturnType<typeof connectionsLinks>} links - The tile's links.
     * @returns {void}
     */
    _renderLinks(links) {
        this._recordDestinations(links);
        this._setDataShown(true);
        if (this._layout === null)
            return;
        this._showForm(this._form);
        if (this._form === ConnectionsForm.LINE)
            this._renderLine(links);
        else
            this._renderList(links);
    }

    /**
     * Keeps where each link goes, by its id, for the clicks until the next render.
     *
     * @param {ReturnType<typeof connectionsLinks>} links - The tile's links.
     * @returns {void}
     */
    _recordDestinations(links) {
        this._destinationsByLinkId.clear();
        for (const link of [links.uplink, links.vpn, links.ssh, ...links.mounts]) {
            if (link.destination !== null)
                this._destinationsByLinkId.set(link.linkId, link.destination);
        }
    }

    /**
     * Shows a row or link with its tooltip and, where it goes somewhere, its id, so it takes a click and shows the
     * hand; one that goes nowhere takes the inert class, which keeps it from lighting, only where that changed.
     *
     * @param {LinkSlot} slot - The row or link.
     * @param {import('./lib/connectionsLinks.js').ConnectionsLink} link - The link.
     * @returns {void}
     */
    _showLinkRow(slot, link) {
        const isInert = link.destination === null;
        slot.inertStyleClass = swapStyleClass(slot.hoverRow.actor, slot.inertStyleClass,
            isInert ? INERT_LINK_STYLE_CLASS : null);
        this._showHoverRow(slot.hoverRow, link.tooltipLines, isInert ? null : link.linkId);
    }

    /**
     * Shows one form's box and hides the other's, hiding the tooltip first if one of the hidden box's rows is under
     * the pointer: no leave-event is promised for a row hidden with its box.
     *
     * @param {string} form - The ConnectionsForm value to show.
     * @returns {void}
     */
    _showForm(form) {
        const isLine = form === ConnectionsForm.LINE;
        const hiddenBox = isLine ? this._listBox : this._lineBox;
        if (hiddenBox.visible) {
            const hiddenSlots = isLine ? [...this._listLinkSlots, ...this._listMountSlots]
                : [...this._lineLinkSlots, ...this._lineMountSlots];
            for (const slot of hiddenSlots)
                this._hideTooltipIfHovered(slot.hoverRow);
            this._hideTooltipIfHovered(isLine ? this._listMoreRow : this._lineMoreRow);
        }
        setActorVisible(this._listBox, !isLine);
        setActorVisible(this._lineBox, isLine);
    }

    /**
     * Draws the list: the three link rows, the rule where there is a mount, as many mount rows as the height holds,
     * and "+N more" for the rest.
     *
     * @param {ReturnType<typeof connectionsLinks>} links - The tile's links.
     * @returns {void}
     */
    _renderList(links) {
        const linkRows = [links.uplink, links.vpn, links.ssh];
        this._listLinkSlots.forEach((slot, slotIndex) => this._showLink(slot, linkRows[slotIndex]));
        const namedCount = listMountCountThatFits({
            tileHeightPx: this._layout.tileHeightPx, listHeightsPx: this._layout.listHeightsPx,
            mountCount: links.mounts.length,
        });
        setActorVisible(this._rule, links.mounts.length > 0);
        this._listMountSlots.forEach((slot, slotIndex) => {
            if (slotIndex >= namedCount) {
                this._hideHoverRow(slot.hoverRow);
                return;
            }
            this._showLink(slot, links.mounts[slotIndex]);
            this._showMountBar(slot, links.mounts[slotIndex].usedFraction);
        });
        this._showMoreRow(this._listMoreRow, hiddenItems(links.mounts, links.mounts.length - namedCount));
    }

    /**
     * Draws the line: the three links, then as many mounts as fit beside them and "+N more", from the widths St gives
     * each link's text at this update. A shown link after one whose width changed is moved, so its tooltip is hidden
     * if it is under the pointer, after the links are shown, so a new show of a moved link's lines is hidden too: the
     * tooltip comes back when the pointer next enters a link.
     *
     * @param {ReturnType<typeof connectionsLinks>} links - The tile's links.
     * @returns {void}
     */
    _renderLine(links) {
        const linkRows = [links.uplink, links.vpn, links.ssh];
        const linkWidthsPx = this._lineLinkSlots.map((slot, slotIndex) =>
            this._setLinkContent(slot, linkRows[slotIndex], ConnectionsForm.LINE));
        const candidateMounts = links.mounts.slice(0, MOUNT_LINE_SLOT_COUNT);
        const mountWidthsPx = candidateMounts.map((mountLink, slotIndex) =>
            this._setLinkContent(this._lineMountSlots[slotIndex], mountLink, ConnectionsForm.LINE));
        setLabelText(this._lineMoreTwinLabel, moreLineText(links.mounts.length));
        const namedCount = lineMountCountThatFits({
            lineWidthPx: this._layout.contentWidthPx, linkWidthsPx, mountWidthsPx, mountCount: links.mounts.length,
            moreWidthPx: labelTextWidthPx(this._lineMoreTwinLabel), gapPx: CONNECTIONS_LINE_LINK_GAP_PX,
        });
        this._lineLinkSlots.forEach((slot, slotIndex) => this._showLinkRow(slot, linkRows[slotIndex]));
        this._lineMountSlots.forEach((slot, slotIndex) => {
            if (slotIndex < namedCount)
                this._showLinkRow(slot, links.mounts[slotIndex]);
            else
                this._hideHoverRow(slot.hoverRow);
        });
        this._showMoreRow(this._lineMoreRow, hiddenItems(links.mounts, links.mounts.length - namedCount));
        // After the shows: a moved link's _showHoverRow may have shown its new lines, which this hides again.
        this._hideTooltipsOfMovedLinks([...linkWidthsPx, ...mountWidthsPx]);
    }

    /**
     * For each link of the line after the first whose width changed, hides the tooltip if the link is under the
     * pointer: it moves, and no leave-event is promised for it. Then records each width as drawn.
     *
     * @param {number[]} widthsPx - The links' widths at this update, in the line's order: the three links, then the
     *     mounts as far as there are.
     * @returns {void}
     */
    _hideTooltipsOfMovedLinks(widthsPx) {
        const slots = [...this._lineLinkSlots, ...this._lineMountSlots].slice(0, widthsPx.length);
        const firstChangedIndex = slots.findIndex((slot, slotIndex) => slot.lineWidthPx !== widthsPx[slotIndex]);
        if (firstChangedIndex >= 0) {
            for (const movedSlot of slots.slice(firstChangedIndex + 1))
                this._hideTooltipIfHovered(movedSlot.hoverRow);
            this._hideTooltipIfHovered(this._lineMoreRow);
        }
        slots.forEach((slot, slotIndex) => {
            slot.lineWidthPx = widthsPx[slotIndex];
        });
    }

    /**
     * Shows a link in a list row: its content, then the row with its tooltip and its click; a mount row's widths from
     * its text.
     *
     * @param {LinkSlot} slot - The row.
     * @param {import('./lib/connectionsLinks.js').ConnectionsLink} link - The link.
     * @returns {void}
     */
    _showLink(slot, link) {
        this._setLinkContent(slot, link, ConnectionsForm.LIST);
        if (slot.mountBar !== null) {
            const {nameWidthPx, barWidthPx} = mountRowWidthsPx({
                contentWidthPx: this._layout.contentWidthPx, nameNaturalPx: labelTextWidthPx(slot.nameLabel),
                nameMostPx: this._layout.mountNameMostPx, detailNaturalPx: labelTextWidthPx(slot.detailLabel),
            });
            setActorStyle(slot.nameLabel, pixelLengthStyle('width', nameWidthPx));
            setActorStyle(slot.mountBar.barSlot, pixelLengthStyle('width', barWidthPx));
            slot.mountBar.barWidthPx = barWidthPx;
        }
        this._showLinkRow(slot, link);
    }

    /**
     * Sets a slot's icon, words and inks for its form, each only when it changed, without showing it; a detail of ''
     * takes no room in the line and keeps its place, empty, in the list, so a list row keeps its gaps. Either way it
     * is transparent while empty (setActorOpaque): a label with no text has no area, and one painted so has St draw
     * through a texture of no size, which Cogl refuses with a critical at every paint.
     *
     * @param {LinkSlot} slot - The row or link.
     * @param {import('./lib/connectionsLinks.js').ConnectionsLink} link - The link.
     * @param {string} form - The ConnectionsForm value the slot is drawn in: which detail and name ink it reads.
     * @returns {number} The link's width in the line, from its text as St draws it; 0 in the list.
     */
    _setLinkContent(slot, link, form) {
        const {detailKey, nameInkKey} = LINK_FIELDS_BY_FORM[form];
        const isLine = form === ConnectionsForm.LINE;
        const detailText = link[detailKey];
        if (slot.icon.icon_name !== link.iconName)
            slot.icon.icon_name = link.iconName;
        setLabelText(slot.nameLabel, link.name);
        setLabelText(slot.detailLabel, detailText);
        setActorOpaque(slot.detailLabel, detailText !== '');
        if (isLine) {
            // The detail stays visible (a leaf shown or hidden draws a second frame); empty, it takes no room.
            const detailStyle = detailText === '' ? EMPTY_DETAIL_STYLE : DETAIL_GAP_STYLE;
            setActorStyle(slot.detailLabel, detailStyle);
        }
        slot.inkStyleClasses.icon = swapStyleClass(slot.icon, slot.inkStyleClasses.icon,
            INK_STYLE_CLASSES[link.iconInk]);
        slot.inkStyleClasses.name = swapStyleClass(slot.nameLabel, slot.inkStyleClasses.name,
            INK_STYLE_CLASSES[link[nameInkKey]]);
        slot.inkStyleClasses.detail = swapStyleClass(slot.detailLabel, slot.inkStyleClasses.detail,
            INK_STYLE_CLASSES[link.detailInk]);
        if (!isLine)
            return 0;
        return lineLinkWidthPx({
            nameNaturalPx: labelTextWidthPx(slot.nameLabel), detailNaturalPx: labelTextWidthPx(slot.detailLabel),
        });
    }

    /**
     * Shows a list mount row's bar at its used share, or the dashed rule where its sizes are not known. Both stay
     * visible, one of them transparent (setActorOpaque), so a switch between them draws one frame.
     *
     * @param {LinkSlot} slot - The mount row.
     * @param {number|null} usedFraction - The mount's used share; null where its sizes are not known.
     * @returns {void}
     */
    _showMountBar(slot, usedFraction) {
        const {barTrack, barFill, unknownSizeRule, barWidthPx} = slot.mountBar;
        const areSizesKnown = usedFraction !== null;
        setActorOpaque(barTrack, areSizesKnown);
        setActorOpaque(unknownSizeRule, !areSizesKnown);
        if (areSizesKnown)
            setActorStyle(barFill, pixelLengthStyle('width', barFillWidthPx(usedFraction, barWidthPx)));
    }

    /**
     * Shows "+N more" for the mounts left out, naming them in its tooltip and, where the tile opens menus, taking a
     * click that lists them; for none leaves it empty and transparent (setActorOpaque), with no tooltip and no click:
     * it stays visible, so naming more or fewer mounts draws one frame.
     *
     * @param {import('./cockpitTileBase.js').HoverRow} moreRow - The list's or the line's "+N more".
     * @param {import('./lib/connectionsLinks.js').ConnectionsLink[]} hiddenMountLinks - The mounts not named.
     * @returns {void}
     */
    _showMoreRow(moreRow, hiddenMountLinks) {
        const hasHiddenMount = hiddenMountLinks.length > 0;
        setLabelText(moreRow.actor, moreLineText(hiddenMountLinks.length));
        setActorOpaque(moreRow.actor, hasHiddenMount);
        this._hiddenMountLinksByMoreRow.set(moreRow, hiddenMountLinks);
        this._showHoverRow(moreRow, mountMoreLineTooltipLines(hiddenMountLinks));
        const opensMenu = hasHiddenMount && this._openMoreMenu !== null;
        if (opensMenu !== (moreRow.rowAction !== null))
            this._setRowAction(moreRow, opensMenu ? event => this._openMoreMenuOf(moreRow, event) : null);
    }

    /**
     * Opens the menu of the mounts a "+N more" stood for at its last draw; a click on one goes where its link goes
     * now, by its id, so a mount gone since goes nowhere.
     *
     * @param {import('./cockpitTileBase.js').HoverRow} moreRow - The "+N more" clicked, which the menu points at.
     * @param {Clutter.Event} event - The release that clicked it.
     * @returns {void}
     */
    _openMoreMenuOf(moreRow, event) {
        this._openMoreMenu({
            sourceActor: moreRow.actor,
            entries: mountMoreMenuEntries(this._hiddenMountLinksByMoreRow.get(moreRow) ?? []),
            onEntryActivated: linkId => this._onLinkActivated(linkId), releaseTimeMs: event.get_time(),
        });
    }

    /**
     * Paints a dashed rule across the drawing area's own surface, in its theme node's colour, and frees the context
     * whatever happens. It reads only the surface's size: no allocation is asked for during a repaint.
     *
     * @param {St.DrawingArea} unknownSizeRule - The rule being repainted.
     * @returns {void}
     */
    _paintUnknownSizeRule(unknownSizeRule) {
        const [widthPx, heightPx] = unknownSizeRule.get_surface_size();
        const colour = unknownSizeRule.get_theme_node().get_foreground_color();
        const cr = unknownSizeRule.get_context();
        try {
            cr.setSourceRGBA(colour.red / COLOUR_CHANNEL_MOST, colour.green / COLOUR_CHANNEL_MOST,
                colour.blue / COLOUR_CHANNEL_MOST, colour.alpha / COLOUR_CHANNEL_MOST);
            for (const dashRect of unknownSizeDashRectsPx(widthPx, heightPx))
                cr.rectangle(...dashRect);
            cr.fill();
        } finally {
            cr.$dispose();
        }
    }
});
