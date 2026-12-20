// The cockpit's Shell glue (cockpitTooltip.js, the layer, the tiles and the plates it holds, and what the extension
// and the indicator do with them) imports the Shell, so plain gjs cannot run it. These rows read its source and the
// stylesheet as text, and pin the constants it draws with.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {CHECKS_LAYOUTS, TEMPLATE_GROUPS, layoutOf} from './cockpitCompositionFixtures.js';
import {makeChecks, minutesAgoUsec} from './checksFixtures.js';
import {
    resourcesDestination, resourcesPageOfLane,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/clickDestinations.js';
import {MonitorLane} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorLanes.js';
import {CockpitClient} from '../extensions/resource-pulse@zvibaratz.github.io/cockpitClient.js';
import {CockpitChecksSource} from '../extensions/resource-pulse@zvibaratz.github.io/cockpitChecksSource.js';
import {
    cockpitClientSessionsSource, presentWorkingCount,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/agentsTrack.js';
import {
    keptCaptionsLit, litCaptionsOf,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCaptions.js';
import {cockpitComposition} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitComposition.js';
import {cockpitHeldBackLine} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitHeldBackLine.js';
import {
    DEFAULT_COCKPIT_LENGTHS, cockpitLayerPartsOf, cockpitLayerPlatesAsPlaced, cockpitPartLayoutFailureContext,
    cockpitPlacementOf, cockpitPlateLayout, cockpitTileLayout, isSameCockpitPlacement,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitLayerParts.js';
import {
    cockpitMonitorIndexFor, isCockpitMonitorChoiceSettled,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitMonitor.js';
import {
    CockpitLayerChange, cockpitHeldBackLineStep, cockpitLayerChangeForComposition, cockpitLayoutToKeep, cockpitPlateId,
    cockpitReturnsFromWhollyUnseen, cockpitSurfacesSeen, isCockpitHeldBack, isCockpitLayerReaderShowing,
    isCockpitLayoutToDraw, isPulseCardHeldHidden, sessionsFirstAnswerStep,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitWiring.js';
import {isCockpitWatchWanted} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitInteraction.js';
import {
    CoverFallbackTimerChange, coverFallbackTimerChange,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/visibility.js';
import {isDetailWatchWanted} from '../extensions/resource-pulse@zvibaratz.github.io/lib/wiring.js';
import {
    canDrawConnectionsTile, connectionsLinks, connectionsNoDataText,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/connectionsLinks.js';
import {
    canDrawHeaviest, heaviestNoDataText,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/heaviestRankings.js';
import {
    KeptCockpitComposition, SessionsColumnCountMoment, sessionCountByStateOf, sessionsColumnCountAtMoment,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/keptCockpitComposition.js';
import {
    RateLimitedLogger, runLoggingFailure,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';
import {isSameAsJson} from '../extensions/resource-pulse@zvibaratz.github.io/lib/jsonFields.js';
import {MachineCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/machineCaptions.js';
import {runEveryStep} from '../extensions/resource-pulse@zvibaratz.github.io/lib/teardown.js';
import {
    contrastRatio, isAlternativeColorMoreLegible,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/surfaceLuminance.js';
import {
    COCKPIT_ICON_NAMES, COCKPIT_LONG_IDLE_ROW_OPACITY, CPU_GRAPH_RGBA,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/drawingConstants.js';
import {
    COCKPIT_DRAWN_CARD_IDS, ERROR_LOG_REPEAT_INTERVAL_USEC,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import {FADE_IN_DURATION_MS, mayMarkFade} from '../extensions/resource-pulse@zvibaratz.github.io/lib/markFace.js';
import {LineKind, TILE_TEXT_CLASS} from '../extensions/resource-pulse@zvibaratz.github.io/lib/measuredLengths.js';
import {wrappedRowPlacements} from '../extensions/resource-pulse@zvibaratz.github.io/lib/wrappedRows.js';
// Read through the namespace, so a missing export fails its row rather than the whole run.
import * as chipMarkupModule from '../extensions/resource-pulse@zvibaratz.github.io/lib/chipMarkup.js';
import {
    COCKPIT_FOCUS_SESSION_METHOD_NAME, COCKPIT_GET_STATE_METHOD_NAME, COCKPIT_UNWATCH_METHOD_NAME,
    COCKPIT_WATCH_METHOD_NAME, SESSION_STATES as PROTOCOL_SESSION_STATES,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';

const EXTENSION_DIRECTORY_URI =
    GLib.uri_resolve_relative(import.meta.url, '../extensions/resource-pulse@zvibaratz.github.io/', GLib.UriFlags.NONE);
const [EXTENSION_DIRECTORY_PATH] = GLib.filename_from_uri(EXTENSION_DIRECTORY_URI);

const TOOLTIP_SOURCE_FILE = 'cockpitTooltip.js';
const STYLESHEET_FILE = 'stylesheet.css';
const TOOLTIP_TIMEOUT_NAME = '[resource-pulse] show the cockpit tooltip';
/** The tooltip's raise in _show(): its label on top of its parent (the top chrome's uiGroup), above an open menu. */
const TOOLTIP_RAISE_STATEMENT = 'label.get_parent()?.set_child_above_sibling(label, null);';
const SYMBOLIC_SUFFIX = '-symbolic';
const SESSION_STATES = ['working', 'blocked', 'idle', 'done', 'unknown'];
const CONNECTION_KINDS = ['wired', 'wifi', 'offline', 'online', 'vpn', 'ssh', 'mountRemovable', 'mountNetwork',
    'mountLocal'];
/**
 * The classes of the stylesheet's cockpit block that the present code sets: the layer's, the tooltip's and the
 * dropdown's sessions item's.
 */
const COCKPIT_CLASS_NAMES = ['rp-cockpit-layer', 'rp-cockpit-tooltip', 'rp-cockpit-menu-sessions-item'];
/**
 * The classes whose rules the stylesheet keeps for a copy of the code loaded before an update, which sets them until
 * the next login, though no file of the present code does. A class the code stops setting joins this list and keeps
 * its rule in that release; a later release removes the rule, and the class leaves the list. None at this release.
 */
const CLASS_NAMES_KEPT_FOR_AN_OLDER_COPY = [];
/**
 * The start of a class a source builds: the text before an interpolation or a concatenation, ending in a hyphen. It
 * matches such text that builds no class too (a log line's, say), so the row that reads it wants exactly the one
 * prefix below, and a new one fails it until that row says what the new prefix builds.
 */
const BUILT_CLASS_PREFIX_PATTERN = /([A-Za-z][\w-]*-)(?:\$\{|['"`]\s*\+)/g;
/** The one prefix the shell side's code builds classes from: a session's mark, followed by the session's state. */
const SESSION_MARK_CLASS_PREFIX = 'rp-sessions-mark-';
/**
 * A class of the resource-pulse-card family, or the start of one a source builds: the desktop card's from before the
 * compact card, two of which (the card and its label) the grid's cards set too.
 */
const CARD_SURFACE_CLASS_OR_PREFIX_PATTERN = /\bresource-pulse-card[\w-]*/g;
/** A class of the desktop card's before the compact card (rp-card-fixed), or the start of one a source builds. */
const EARLIER_CARD_CLASS_OR_PREFIX_PATTERN = /\brp-card-[\w-]*/g;
/** A class of the cockpit block's own, wherever a source names one. */
const COCKPIT_OWN_CLASS_PATTERN = /\brp-cockpit-[\w-]*\w/g;
/** The same, or the start of one a source builds (a template that ends in a state's name, say). */
const COCKPIT_CLASS_OR_PREFIX_PATTERN = /\brp-cockpit-[\w-]*/g;
/** The cockpit block, as its pin names it. */
const COCKPIT_BLOCK_NAME = 'the cockpit grid';
/** The waiting fades' block: a plate's "Waiting on you" and the waiting bay fading in. */
const WAITING_FADES_BLOCK_NAME = 'the waiting fades';
/** The "+N more" menus' block: the lines that open a menu, lit on hover, and the menu's rows. */
const MORE_MENUS_BLOCK_NAME = 'the "+N more" menus';
const OPACITY_PROPERTY_PATTERN = /(?:^|[\s{;])opacity\s*:/;
const TEXT_TRANSFORM_PROPERTY_PATTERN = /(?:^|[\s{;])text-transform\s*:/;
const CSS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\//g;
const JS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const COCKPIT_BLOCK_MARKER = 'Added with the cockpit grid.';
const TILE_BLOCK_MARKER = 'Added with the tile surface.';
/** The tile surface's rule. */
const TILE_SURFACE_SELECTOR = '.rp-tile-surface';
/**
 * The tiles' rules that draw in the CPU graph's teal, each with the property that takes it: a working session's
 * mark, a VPN up, Heaviest's CPU bar, and the checks queue's mark while a check runs.
 */
const CPU_TEAL_RULES = [
    ['.rp-sessions-mark-working', 'color'], ['.rp-connections-ink-up', 'color'],
    ['.rp-heaviest-bar-cpu', 'background-color'], ['.rp-checks-running', 'color'],
];
/**
 * The tile surface, declaration by declaration: a vertical gradient from a dark violet-grey to a darker one, both
 * 0.88 opaque; the same start as its background colour; a 1px border at 9 % white; an 18px radius; and its one
 * shadow, inset, a 1px highlight along the top edge at 7 % white, so there is no outer shadow.
 */
const TILE_SURFACE_DECLARATIONS = [
    'background-color: rgba(27, 25, 35, 0.88);',
    'background-gradient-direction: vertical;',
    'background-gradient-start: rgba(27, 25, 35, 0.88);',
    'background-gradient-end: rgba(15, 14, 19, 0.88);',
    'border: 1px solid rgba(255, 255, 255, 0.09);',
    'border-radius: 18px;',
    'box-shadow: inset 0 1px 0 -1px rgba(255, 255, 255, 0.07);',
];
const COLOUR_COMPONENT_MAX = 0xff;
const HEX_RADIX = 16;
const HEX_COMPONENT_DIGITS = 2;
const LONG_IDLE_OPACITY_FRACTION = 0.55;
const OPAQUE_OPACITY = 255;
/**
 * The blocks of stylesheet.css, oldest first, each pinned at its end: the file's length in characters up to the end
 * of that block, and the SHA-256 of all of the file up to there. A block is only ever appended, so an edit in place
 * to a rule any block holds changes the hash of that block's pin and of every later one. The last pin ends where the
 * file does: a new look appends its block and adds its pin here. Each block's comment says that what is above it stays
 * as it was, and that holds between removals: a release that removes the rules of classes no code sets any more, as
 * the guide's Updates rule allows, is the one edit in place, and pins every block anew.
 */
const STYLESHEET_BLOCK_PINS = [
    {block: 'the top bar', length: 1106,
        sha256: '5ca541c82fb2941f6ee11a5df314f71a689c5bcb132bb27fb36d6d47a54c2204'},
    {block: 'the cockpit grid', length: 2334,
        sha256: '9f5acb36347bcfebecd3ee0eef78cd1d882071bfe257dfb993175da7724ea6e5'},
    {block: 'the tile surface', length: 3870,
        sha256: '32cc42c17c0a871eb78598ed287efe6472abf95abad768c7e8d21e43a8d11052'},
    {block: 'the cockpit\'s text sizes', length: 6784,
        sha256: '9b5115370cad629daa092974ad4d4653da61e85f1841befcbfbc09305a6da5e5'},
    {block: 'the compact card', length: 10109,
        sha256: 'fa636593f5e42c6aa04f3bae9051fdda85f7c60c3a5fead6b8a2c7214b05b5e1'},
    {block: 'the Heaviest and Connections tiles', length: 13388,
        sha256: 'd92847834946e159955f3a8ee10e0353df03b17901886c5fa8c8bb4ab79da029'},
    {block: 'the top bar\'s mark', length: 15685,
        sha256: 'f336f140c327c2cd0ae31d37c27d331203fdd2d81ab746666ec423b16180daa8'},
    {block: 'the Sessions tile', length: 19415,
        sha256: 'ea501c54042dd5b12b8b867b2de2989a00ebf406d6099b336e90a43af4a623cb'},
    {block: 'the waiting count', length: 20893,
        sha256: 'f04c8340db25d24509dd82484260c3f55216c6542705f85ddd005164af32a28a'},
    {block: 'the monitor tile', length: 22679,
        sha256: '5b86b429d71c10588e0906e167bc70a86d83d5826d735edddd2226fbb7b9b002'},
    {block: 'the caption plates', length: 24412,
        sha256: 'd95e4ff0050dcb48d9cb1a2892256ebe9c378243f39a7592afea0ee30ea71f90'},
    {block: 'the mark\'s fade', length: 25524,
        sha256: '81e83b41ca16a41ac3b5228009697c41098e5f409a73c92aec1f112900f96e10'},
    {block: WAITING_FADES_BLOCK_NAME, length: 27313,
        sha256: '28ddbc8038a7dc109aae0265e823d8cc4f7080a4ba2390ea17896d8f7886867b'},
    {block: 'the moment under the pointer', length: 28895,
        sha256: '3b60c4d00d28b89ade2bfc0c740f437e3c2573b978b09f714229ed666118b57b'},
    {block: 'what a click goes to', length: 29286,
        sha256: 'f5493d96c80082f497456190ed407ed9fb023af463f48a4487839adc1b805396'},
    {block: 'the checks queue\'s tile', length: 30531,
        sha256: 'cd43b23e37ca5b755212848186aec7499f689d387f9eb585d48bce66a0b09c5f'},
    {block: 'the other machines in the checks queue\'s tile', length: 30820,
        sha256: '0113046e492903d6bba9f99a1faac01c3d124437ee4abfa07f6336964f5583d9'},
    {block: 'the clicks on Connections', length: 31376,
        sha256: 'fa2d1c08ffbc9dec4dfe699f0b60465e3c5d7b73e195f4611fd260700dec8952'},
    {block: MORE_MENUS_BLOCK_NAME, length: 32064,
        sha256: '0ba92d27cc0c852996ce408f66292255a5f88aa1cfd320bee2eae8a13e501b44'},
];
/** The length the first pin covers: the block from before the cockpit block. */
const PRE_COCKPIT_STYLESHEET_LENGTH = STYLESHEET_BLOCK_PINS[0].length;
/** Where the twin rows change one character: the middle of the cockpit block, between its pin and the one before. */
const COCKPIT_BLOCK_EDIT_OFFSET = Math.floor((PRE_COCKPIT_STYLESHEET_LENGTH +
    STYLESHEET_BLOCK_PINS.find(({block}) => block === COCKPIT_BLOCK_NAME).length) / 2);
/** What the twin rows append as an unpinned block. */
const UNPINNED_BLOCK_TEXT = '\n.rp-unpinned-look {\n  spacing: 1px;\n}\n';
const PULSE_CARD_SOURCE_FILE = 'card.js';
const COMPACT_CARD_LAYOUT_SOURCE_FILE = 'compactCardLayout.js';
const CARD_REPAINT_SOURCE_FILE = 'lib/cardRepaint.js';
const INDICATOR_SOURCE_FILE = 'indicator.js';
/** The dropdown's cockpit part: its Sessions tile, built when the cockpit first answers. */
const DROPDOWN_SESSIONS_SOURCE_FILE = 'dropdownSessions.js';
/** A class a CSS selector names, without its dot. */
const SELECTOR_CLASS_PATTERN = /\.([A-Za-z_-][\w-]*)/g;
/** What the contract row appends as a pinned block: one selector restyling an old class alone, one beside a new one. */
const RESTYLING_BLOCK_TEXT = '\n.resource-pulse-hover-label {\n  color: #ffffff;\n}\n\n' +
    '.rp-restyling-look .resource-pulse-hover-label {\n  color: #ffffff;\n}\n';
/** A static import statement, its clause possibly over several lines, and its specifier. */
const IMPORT_STATEMENT_PATTERN = /^import\s[^;]*?from\s+'([^']+)';/gm;
/** A static import of named bindings: its clause's names (possibly over several lines), and its specifier. */
const NAMED_IMPORT_STATEMENT_PATTERN = /^import\s*\{([^}]*)\}\s*from\s+'([^']+)';/gm;
const IMPORT_NAME_SEPARATOR = ',';
const RELATIVE_SPECIFIER_PREFIX = './';
/** The module that finds and opens the system monitor, and the two helpers it holds once. */
const RESOURCES_APP_SOURCE_FILE = 'resourcesApp.js';
const RESOURCES_APP_IMPORT_SPECIFIER = './resourcesApp.js';
const RESOURCES_HELPER_NAMES = ['findResourcesApp', 'openResourcesApp'];
/** Where a cockpit click goes, in the shell: the one opener the extension makes at enable. */
const DESTINATIONS_SOURCE_FILE = 'destinations.js';

/**
 * Reads a file of the extension as text.
 *
 * @param {string} fileName - Path relative to the extension directory.
 * @returns {string} Its contents.
 */
function readExtensionFile(fileName) {
    const path = GLib.build_filenamev([EXTENSION_DIRECTORY_PATH, fileName]);
    const [, contentBytes] = Gio.File.new_for_path(path).load_contents(null);
    return new TextDecoder().decode(contentBytes);
}

/**
 * How many times a literal text occurs in another.
 *
 * @param {string} haystack - The text searched.
 * @param {string} needle - The literal looked for.
 * @returns {number} The number of non-overlapping occurrences.
 */
function occurrenceCount(haystack, needle) {
    return haystack.split(needle).length - 1;
}

/**
 * The body of a class method: from its declaration line to the first line that closes it at the declaration's own
 * indent, comments removed so that a comment can never satisfy a needle.
 *
 * @param {string} sourceText - The file's text.
 * @param {string} declarationLine - The declaration as it starts its line, for example 'destroy() {'.
 * @returns {string} The body without comments, or '' when there is no such declaration.
 */
function methodBody(sourceText, declarationLine) {
    const lines = sourceText.split('\n');
    const startIndex = lines.findIndex(line => line.trimStart().startsWith(declarationLine));
    if (startIndex < 0)
        return '';
    const indent = lines[startIndex].length - lines[startIndex].trimStart().length;
    const closingLine = `${' '.repeat(indent)}}`;
    const endIndex = lines.findIndex((line, lineIndex) => lineIndex > startIndex && line === closingLine);
    return lines.slice(startIndex, endIndex < 0 ? undefined : endIndex + 1).join('\n')
        .replace(JS_COMMENT_PATTERN, '');
}

/**
 * A file of the extension with its comments removed, so that no needle can match a comment. A string holding `//`
 * (an import URL) loses its tail too; no row reads one from this text.
 *
 * @param {string} fileName - Path relative to the extension directory.
 * @returns {string} Its code.
 */
function codeOf(fileName) {
    return readExtensionFile(fileName).replace(JS_COMMENT_PATTERN, '');
}

/**
 * The names a file imports from one module by its named-import statements, whatever else each statement names.
 *
 * @param {string} sourceText - The file's text.
 * @param {string} specifier - The module, as the statement names it, for example './resourcesApp.js'.
 * @returns {string[]} The imported names, in order; none when no named import has that specifier.
 */
function importedNames(sourceText, specifier) {
    return [...sourceText.matchAll(NAMED_IMPORT_STATEMENT_PATTERN)]
        .filter(([, , statementSpecifier]) => statementSpecifier === specifier)
        .flatMap(([, importClause]) => importClause.split(IMPORT_NAME_SEPARATOR))
        .map(importedName => importedName.trim())
        .filter(importedName => importedName !== '');
}

/**
 * The statements of a body, one per line, trimmed, blank lines left out.
 *
 * @param {string} bodyText - What methodBody returned.
 * @returns {string[]} Its lines.
 */
function statementsOf(bodyText) {
    return bodyText.split('\n').map(line => line.trim()).filter(line => line !== '');
}

test('COCKPIT_ICON_NAMES: every session state and every connection kind has a -symbolic icon name', () => {
    const names = [...SESSION_STATES, ...CONNECTION_KINDS].map(key => COCKPIT_ICON_NAMES[key]);
    assertEqual(names.map(name => typeof name === 'string' && name.endsWith(SYMBOLIC_SUFFIX)),
        names.map(() => true));
});

test('COCKPIT_ICON_NAMES: holds no key beyond the session states and connection kinds', () =>
    assertEqual(Object.keys(COCKPIT_ICON_NAMES).sort(), [...SESSION_STATES, ...CONNECTION_KINDS].sort()));

test('cockpitTooltip.js: takes the shell\'s Main, adds its label through addTopChrome and places it with ' +
    'tooltipPosition', () => {
    const source = readExtensionFile(TOOLTIP_SOURCE_FILE);
    assertEqual({
        importsMain: occurrenceCount(source, "import * as Main from 'resource:///org/gnome/shell/ui/main.js';"),
        addsToChrome: occurrenceCount(source, 'Main.layoutManager.addTopChrome('),
        usesPlacementRule: occurrenceCount(methodBody(source, '_placeLabel() {'), 'tooltipPosition({'),
        styleClassUsedByTheLabel: occurrenceCount(source, 'style_class: TOOLTIP_STYLE_CLASS'),
        styleClassDefined: occurrenceCount(source, "TOOLTIP_STYLE_CLASS = 'rp-cockpit-tooltip'"),
        ellipsizedAtItsEnd: occurrenceCount(methodBody(source, 'constructor() {'),
            'this._label.clutter_text.ellipsize = Pango.EllipsizeMode.END;'),
    }, {
        importsMain: 1, addsToChrome: 1, usesPlacementRule: 1, styleClassUsedByTheLabel: 1, styleClassDefined: 1,
        ellipsizedAtItsEnd: 1,
    });
});

test('cockpitTooltip.js: one GLib.timeout_add, named at its use, and removed again in destroy()', () => {
    const source = readExtensionFile(TOOLTIP_SOURCE_FILE);
    const destroyBody = methodBody(source, 'destroy() {');
    assertEqual({
        timeouts: occurrenceCount(source, 'GLib.timeout_add('),
        namedAtItsUse: occurrenceCount(source,
            'GLib.Source.set_name_by_id(this._showTimeoutId, SHOW_TIMEOUT_NAME)'),
        nameDefined: occurrenceCount(source, `SHOW_TIMEOUT_NAME = '${TOOLTIP_TIMEOUT_NAME}'`),
        destroyCancelsIt: destroyBody.includes('this._cancelPendingShow();'),
        destroyRemovesLater: destroyBody.includes('get_laters().remove('),
        destroyDestroysLabel: destroyBody.includes('this._label.destroy();'),
    }, {
        timeouts: 1, namedAtItsUse: 1, nameDefined: 1,
        destroyCancelsIt: true, destroyRemovesLater: true, destroyDestroysLabel: true,
    });
});

test('cockpitTooltip.js: arms its timer with the top bar\'s delay and eases with its fades, not its own numbers', () => {
    const source = readExtensionFile(TOOLTIP_SOURCE_FILE);
    assertEqual({
        delayAtTheTimer: occurrenceCount(source, 'GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_LABEL_DELAY_MS,'),
        fadeIn: occurrenceCount(methodBody(source, '_show() {'), 'duration: HOVER_LABEL_FADE_IN_MS'),
        fadeOut: occurrenceCount(methodBody(source, 'hide() {'), 'duration: HOVER_LABEL_FADE_OUT_MS'),
    }, {delayAtTheTimer: 1, fadeIn: 1, fadeOut: 1});
});

test('cockpitTooltip.js: _show() raises its label above its siblings before it shows it, so a menu opened since (GNOME ' +
    'Shell raises the menu on every open) cannot cover it', () => {
    const showStatements = statementsOf(methodBody(readExtensionFile(TOOLTIP_SOURCE_FILE), '_show() {'));
    const raiseIndex = showStatements.indexOf(TOOLTIP_RAISE_STATEMENT);
    assertEqual({
        raises: showStatements.filter(statement => statement === TOOLTIP_RAISE_STATEMENT).length,
        raisedBeforeShown: raiseIndex >= 0 && raiseIndex < showStatements.indexOf('label.show();'),
    }, {raises: 1, raisedBeforeShown: true});
});

test('cockpitTooltip.js: holds one destroy handler on its anchor, which hides the tooltip', () => {
    const source = readExtensionFile(TOOLTIP_SOURCE_FILE);
    assertEqual({
        connects: occurrenceCount(source, ".connect('destroy'"),
        connectedInSetAnchor: occurrenceCount(methodBody(source, '_setAnchor('), "anchorActor.connect('destroy', () => this.hide())"),
        storesTheHandlerId: methodBody(source, '_setAnchor(').includes('this._anchorDestroyId = anchorActor.connect('),
    }, {connects: 1, connectedInSetAnchor: 1, storesTheHandlerId: true});
});

test('cockpitTooltip.js: releases the anchor\'s destroy handler when the anchor is dropped, replaced or on destroy()', () => {
    const source = readExtensionFile(TOOLTIP_SOURCE_FILE);
    const callsRelease = declaration => occurrenceCount(methodBody(source, declaration), 'this._releaseAnchor();');
    assertEqual({
        disconnects: occurrenceCount(source, '.disconnect('),
        releaseDisconnectsTheStoredId: occurrenceCount(methodBody(source, '_releaseAnchor('),
            'this._anchor.disconnect(this._anchorDestroyId);'),
        hide: callsRelease('hide() {'),
        destroy: callsRelease('destroy() {'),
        replace: callsRelease('_setAnchor('),
    }, {disconnects: 1, releaseDisconnectsTheStoredId: 1, hide: 1, destroy: 1, replace: 1});
});

test('cockpitTooltip.js: showFor() for the anchor it already serves keeps a pending timer and only updates the text', () => {
    const source = readExtensionFile(TOOLTIP_SOURCE_FILE);
    const showForBody = methodBody(source, 'showFor(');
    assertEqual({
        sameAnchorGuard: occurrenceCount(showForBody,
            'anchorActor === this._anchor && (this._isShown || this._showTimeoutId !== null)'),
        cancelsOnlyForAnotherAnchor: showForBody.indexOf('this._cancelPendingShow();') >
            showForBody.indexOf('this._showTimeoutId !== null)'),
        takesTheAnchorThroughTheHandler: occurrenceCount(showForBody, 'this._setAnchor(anchorActor);'),
    }, {sameAnchorGuard: 1, cancelsOnlyForAnotherAnchor: true, takesTheAnchorThroughTheHandler: 1});
});

test('cockpitTooltip.js: only _setAnchor() and _releaseAnchor() assign the anchor (and the constructor, to null)', () => {
    const source = readExtensionFile(TOOLTIP_SOURCE_FILE).replace(JS_COMMENT_PATTERN, '');
    const anchorAssignment = 'this._anchor = ';
    assertEqual({
        inTheWholeFile: occurrenceCount(source, anchorAssignment),
        inSetAnchor: occurrenceCount(methodBody(source, '_setAnchor('), anchorAssignment),
        inReleaseAnchor: occurrenceCount(methodBody(source, '_releaseAnchor('), anchorAssignment),
        constructorInitialisesToNull: occurrenceCount(methodBody(source, 'constructor('), 'this._anchor = null;'),
    }, {inTheWholeFile: 3, inSetAnchor: 1, inReleaseAnchor: 1, constructorInitialisesToNull: 1});
});

test('stylesheet.css and the cockpit\'s glue: the classes the cockpit block selects are exactly the cockpit ' +
    'block\'s own that the layer, the tooltip and the dropdown\'s cockpit part name, each selected once as a rule ' +
    'of its own', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const glueFiles = [LAYER_SOURCE_FILE, TOOLTIP_SOURCE_FILE, DROPDOWN_SESSIONS_SOURCE_FILE];
    const namedInCode = [...new Set(glueFiles.flatMap(fileName =>
        codeOf(fileName).match(COCKPIT_OWN_CLASS_PATTERN) ?? []))].sort();
    const selectedInBlock = [...new Set([...pinnedBlockText(COCKPIT_BLOCK_NAME).matchAll(SELECTOR_CLASS_PATTERN)]
        .map(([, className]) => className))].sort();
    assertEqual({
        namedInCode,
        selectedInBlock,
        ruleCounts: COCKPIT_CLASS_NAMES.map(className => occurrenceCount(stylesheet, `\n.${className} {`)),
    }, {
        namedInCode: [...COCKPIT_CLASS_NAMES].sort(),
        selectedInBlock: [...COCKPIT_CLASS_NAMES].sort(),
        ruleCounts: COCKPIT_CLASS_NAMES.map(() => 1),
    });
});

// This row and the next test that the code names a class, whole and outside comments, not that it sets one: a dead
// class kept in a constant that no code uses would pass both.
test('the shell side\'s code names none of the old cards\' classes: no file names one, or builds one from the ' +
    'cockpit block\'s prefix, so the only classes of that prefix in the code are the three the present code sets; ' +
    'no file names a class of the desktop card\'s from before the compact card, of the resource-pulse-card family ' +
    '(two of which the grid\'s cards set too) or the rp-card one', () => {
    const classesInCode = classPattern => [...new Set(shellSideFileNames().flatMap(fileName =>
        codeOf(fileName).match(classPattern) ?? []))].sort();
    assertEqual({
        cockpitClassesInCode: classesInCode(COCKPIT_CLASS_OR_PREFIX_PATTERN),
        cardSurfaceClassesInCode: classesInCode(CARD_SURFACE_CLASS_OR_PREFIX_PATTERN),
        earlierCardClassesInCode: classesInCode(EARLIER_CARD_CLASS_OR_PREFIX_PATTERN),
    }, {
        cockpitClassesInCode: [...COCKPIT_CLASS_NAMES].sort(),
        cardSurfaceClassesInCode: [],
        earlierCardClassesInCode: [],
    });
});

/**
 * The classes a stylesheet's selectors name, comments left out, each once.
 *
 * @param {string} stylesheetText - The stylesheet's text.
 * @returns {string[]} The classes, without their dots, sorted.
 */
function stylesheetSelectedClassNames(stylesheetText) {
    const selectorLists = stylesheetText.replace(CSS_COMMENT_PATTERN, '').split('}')
        .map(rule => rule.split('{')[0]);
    const classNames = selectorLists.flatMap(selectorList =>
        [...selectorList.matchAll(SELECTOR_CLASS_PATTERN)].map(([, className]) => className));
    return [...new Set(classNames)].sort();
}

/**
 * The prefixes a source builds text from, each once: classes, and any other text built the same way.
 *
 * @param {string} sourceText - Every source's text, comments removed.
 * @returns {string[]} The prefixes, sorted.
 */
function builtClassPrefixesIn(sourceText) {
    return [...new Set([...sourceText.matchAll(BUILT_CLASS_PREFIX_PATTERN)].map(([, prefix]) => prefix))].sort();
}

/**
 * Whether a class is a session's mark for one of the cockpit protocol's session states, the classes the code builds
 * from SESSION_MARK_CLASS_PREFIX.
 *
 * @param {string} className - A class, without its dot.
 * @returns {boolean} True for the mark of a state the protocol has.
 */
function isSessionMarkOfAKnownState(className) {
    return className.startsWith(SESSION_MARK_CLASS_PREFIX) &&
        PROTOCOL_SESSION_STATES.includes(className.slice(SESSION_MARK_CLASS_PREFIX.length));
}

test('stylesheet.css selects only classes the shell side\'s code names: the code builds classes from one prefix ' +
    'alone, a session\'s mark, and the stylesheet selects a mark for exactly the cockpit protocol\'s session states; ' +
    'every other class a selector names is named whole in a top-level or lib/ file, except those kept for an older ' +
    'copy of the code (none at this release), which no file names', () => {
    const shellSideCode = shellSideFileNames().map(codeOf).join('\n');
    const selectedClassNames = stylesheetSelectedClassNames(readExtensionFile(STYLESHEET_FILE));
    assertEqual({
        builtClassPrefixes: builtClassPrefixesIn(shellSideCode),
        statesWithoutAMark: PROTOCOL_SESSION_STATES
            .filter(state => !selectedClassNames.includes(`${SESSION_MARK_CLASS_PREFIX}${state}`)),
        selectedAndSetByNone: selectedClassNames.filter(className =>
            !isSessionMarkOfAKnownState(className) && !isClassNamedIn(shellSideCode, className)),
        keptAndNamedInCode: CLASS_NAMES_KEPT_FOR_AN_OLDER_COPY
            .filter(className => isClassNamedIn(shellSideCode, className)),
    }, {
        builtClassPrefixes: [SESSION_MARK_CLASS_PREFIX],
        statesWithoutAMark: [],
        selectedAndSetByNone: [...CLASS_NAMES_KEPT_FOR_AN_OLDER_COPY].sort(),
        keptAndNamedInCode: [],
    });
});

/**
 * What breaks the stylesheet's block pins: each pinned block whose prefix of the text no longer hashes to its pin,
 * and the characters after the last pin, when there are any.
 *
 * @param {string} stylesheetText - The stylesheet's text.
 * @param {{block: string, length: number, sha256: string}[]} blockPins - The pins, oldest block first.
 * @returns {string[]} One line per fault, none when every block is as pinned and the pins reach the end.
 */
function stylesheetPinFaults(stylesheetText, blockPins) {
    const changedBlocks = blockPins
        .filter(({length, sha256}) =>
            GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, stylesheetText.slice(0, length), -1) !== sha256)
        .map(({block}) => `${block}: changed`);
    const pinnedLength = blockPins.at(-1)?.length ?? 0;
    const unpinnedLength = stylesheetText.length - pinnedLength;
    const unpinnedFaults = unpinnedLength === 0 ? [] : [`${unpinnedLength} characters after the last pin`];
    return [...changedBlocks, ...unpinnedFaults];
}

test('stylesheet.css: every block is byte for byte what it was when its pin was written, and the pins reach the ' +
    'file\'s end', () =>
    assertEqual(stylesheetPinFaults(readExtensionFile(STYLESHEET_FILE), STYLESHEET_BLOCK_PINS), []));

test('stylesheet.css: the block pins catch one character changed in place in the cockpit block, and a block ' +
    'appended without a pin of its own (copies of the file)', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const editedCharacter = stylesheet[COCKPIT_BLOCK_EDIT_OFFSET] === 'x' ? 'y' : 'x';
    const editedInPlace = `${stylesheet.slice(0, COCKPIT_BLOCK_EDIT_OFFSET)}${editedCharacter}` +
        `${stylesheet.slice(COCKPIT_BLOCK_EDIT_OFFSET + 1)}`;
    const editedBlocks = STYLESHEET_BLOCK_PINS.filter(({length}) => length > COCKPIT_BLOCK_EDIT_OFFSET)
        .map(({block}) => `${block}: changed`);
    assertEqual({
        editedInPlace: stylesheetPinFaults(editedInPlace, STYLESHEET_BLOCK_PINS),
        appendedUnpinned: stylesheetPinFaults(`${stylesheet}${UNPINNED_BLOCK_TEXT}`, STYLESHEET_BLOCK_PINS),
    }, {
        editedInPlace: editedBlocks,
        appendedUnpinned: [`${UNPINNED_BLOCK_TEXT.length} characters after the last pin`],
    });
});

/**
 * Whether a text names a class: the name, not as part of a longer one.
 *
 * @param {string} text - The text, comments included.
 * @param {string} className - The class, without its dot.
 * @returns {boolean} True when the text names it.
 */
function isClassNamedIn(text, className) {
    return new RegExp(`(?<![\\w-])${className}(?![\\w-])`).test(text);
}

/**
 * The selectors that would restyle a class an older copy of the code sets: in each block after the first pin's, each
 * selector none of whose classes is new, that is, every class it names is named in the text of an earlier block.
 *
 * @param {string} stylesheetText - The stylesheet's text.
 * @param {{block: string, length: number}[]} blockPins - The pins, oldest block first.
 * @returns {string[]} "<block>: <selector>" for each, none when every later block selects only by a class of its own.
 */
function selectorsRestylingEarlierClasses(stylesheetText, blockPins) {
    return blockPins.slice(1).flatMap(({block, length}, index) => {
        const blockStart = blockPins[index].length;
        const earlierText = stylesheetText.slice(0, blockStart);
        const rulesText = stylesheetText.slice(blockStart, length).replace(CSS_COMMENT_PATTERN, '');
        const selectors = rulesText.split('}').map(rule => rule.split('{')[0])
            .flatMap(selectorList => selectorList.split(','))
            .map(selector => selector.trim())
            .filter(selector => selector !== '');
        return selectors
            .filter(selector => [...selector.matchAll(SELECTOR_CLASS_PATTERN)]
                .every(([, className]) => isClassNamedIn(earlierText, className)))
            .map(selector => `${block}: ${selector}`);
    });
}

test('stylesheet.css: every selector of each block after the first pin\'s names a class no earlier block names, so ' +
    'no later block restyles what an older copy of the code sets; a selector restyling an old class alone is caught',
() => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const withRestylingBlock = `${stylesheet}${RESTYLING_BLOCK_TEXT}`;
    const restylingPins = [...STYLESHEET_BLOCK_PINS, {block: 'restyling', length: withRestylingBlock.length}];
    assertEqual({
        asShipped: selectorsRestylingEarlierClasses(stylesheet, STYLESHEET_BLOCK_PINS),
        withRestylingBlock: selectorsRestylingEarlierClasses(withRestylingBlock, restylingPins),
    }, {asShipped: [], withRestylingBlock: ['restyling: .resource-pulse-hover-label']});
});

test('stylesheet.css: the cockpit block opens with a comment naming the cockpit grid', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    assertEqual(stylesheet.slice(PRE_COCKPIT_STYLESHEET_LENGTH).includes(COCKPIT_BLOCK_MARKER), true);
});

/**
 * The cockpit block's rules and every later block's (everything after its opening comment), comments removed.
 *
 * @returns {string} The block's text.
 */
function cockpitStylesheetBlockText() {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    return stylesheet.slice(stylesheet.indexOf(COCKPIT_BLOCK_MARKER)).replace(CSS_COMMENT_PATTERN, '');
}

test('stylesheet.css: no rule of the cockpit block, or of a block after it, declares opacity (St reads none; a ' +
    'tile sets the actor\'s)', () =>
    assertEqual(OPACITY_PROPERTY_PATTERN.test(cockpitStylesheetBlockText()), false));

test('stylesheet.css: no rule of the cockpit block, or of a block after it, declares text-transform (St reads none; ' +
    'a caption is upper-cased in code), and the guard sees one', () =>
    assertEqual({
        inTheBlock: TEXT_TRANSFORM_PROPERTY_PATTERN.test(cockpitStylesheetBlockText()),
        guardSeesOne: [' text-transform: uppercase;', '{text-transform:none'].map(text =>
            TEXT_TRANSFORM_PROPERTY_PATTERN.test(text)),
    }, {inTheBlock: false, guardSeesOne: [true, true]}));

test('stylesheet.css: the tooltip is at most 40em wide (St reads max-width), so its label\'s ellipsize cuts a long ' +
    'line (a mount point, a group key) rather than drawing it across the monitor\'s edge', () => {
    const block = cockpitStylesheetBlockText();
    const tooltipRule = block.split('.rp-cockpit-tooltip {')[1]?.split('}')[0] ?? '';
    const maxWidthDeclarations = statementsOf(tooltipRule).filter(declaration => declaration.startsWith('max-width'));
    assertEqual(maxWidthDeclarations, ['max-width: 40em;']);
});

/**
 * The declarations of one rule of the stylesheet, by its exact selector, comments removed.
 *
 * @param {string} selectorText - The rule's selector, as the stylesheet writes it.
 * @returns {string[]} Its declarations, one per line, trimmed; none when no rule has that selector.
 */
function ruleDeclarations(selectorText) {
    const stylesheet = readExtensionFile(STYLESHEET_FILE).replace(CSS_COMMENT_PATTERN, '');
    const ruleBody = stylesheet.split(`\n${selectorText} {`)[1]?.split('}')[0] ?? '';
    return statementsOf(ruleBody);
}

/**
 * A colour constant's red, green and blue as a CSS hex colour.
 *
 * @param {number[]} rgba - [red, green, blue, alpha], each 0–1.
 * @returns {string} '#rrggbb', each component rounded to a whole 0–255.
 */
function rgbaHex(rgba) {
    const componentHexes = rgba.slice(0, 3).map(component =>
        Math.round(component * COLOUR_COMPONENT_MAX).toString(HEX_RADIX).padStart(HEX_COMPONENT_DIGITS, '0'));
    return `#${componentHexes.join('')}`;
}

test('stylesheet.css: the tile block opens with a comment naming the tile surface, after every rule of the cockpit ' +
    'block', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const cockpitBlockEnd = STYLESHEET_BLOCK_PINS.find(({block}) => block === COCKPIT_BLOCK_NAME).length;
    assertEqual(stylesheet.indexOf(TILE_BLOCK_MARKER) > cockpitBlockEnd, true);
});

test('stylesheet.css: the tile surface is a vertical gradient, a faint border, an 18px radius and one inset ' +
    'highlight along its top edge, with no outer shadow, in a rule of its own', () =>
    assertEqual({
        declarations: ruleDeclarations(TILE_SURFACE_SELECTOR),
        rules: occurrenceCount(readExtensionFile(STYLESHEET_FILE), `\n${TILE_SURFACE_SELECTOR} {`),
    }, {declarations: TILE_SURFACE_DECLARATIONS, rules: 1}));

test('stylesheet.css: on the tiles a working session\'s mark, a VPN up and Heaviest\'s CPU bar are the CPU graph\'s ' +
    'teal', () =>
    assertEqual(CPU_TEAL_RULES.map(([selectorText]) => ruleDeclarations(selectorText)),
        CPU_TEAL_RULES.map(([, propertyName]) => [`${propertyName}: ${rgbaHex(CPU_GRAPH_RGBA)};`])));

test('stylesheet.css: the opacity guard sees a bare opacity but not -rp-graph-opacity', () =>
    assertEqual([' opacity: 140;', '{opacity:140', ' -rp-graph-opacity: 0.4;'].map(text => OPACITY_PROPERTY_PATTERN.test(text)),
        [true, true, false]));

test('COCKPIT_LONG_IDLE_ROW_OPACITY: an alpha of 0.55 on the 0-255 scale', () =>
    assertEqual(COCKPIT_LONG_IDLE_ROW_OPACITY, Math.round(LONG_IDLE_OPACITY_FRACTION * OPAQUE_OPACITY)));

test('indicator.js and destinations.js take the Resources helpers from resourcesApp.js, which holds the two, each ' +
    'once, and imports only the shared constants; cockpitLayer.js takes neither (its clicks open through the ' +
    'extension\'s opener, destinations.js), and neither it nor the indicator keeps a copy of one', () => {
    const resourcesAppSource = readExtensionFile(RESOURCES_APP_SOURCE_FILE);
    const namesTheIndicatorTakes =
        importedNames(readExtensionFile(INDICATOR_SOURCE_FILE), RESOURCES_APP_IMPORT_SPECIFIER);
    const copyNeedles = ['_findResourcesApp', '_openResources()', 'Shell.AppSystem', 'lookup_app('];
    assertEqual({
        helpersInTheirModule: RESOURCES_HELPER_NAMES.map(helperName =>
            occurrenceCount(codeOf(RESOURCES_APP_SOURCE_FILE), `\nexport function ${helperName}(`)),
        helpersModuleImports: importStatementSpecifiers(resourcesAppSource)
            .filter(specifier => specifier.startsWith(RELATIVE_SPECIFIER_PREFIX)),
        indicatorImportsThem: RESOURCES_HELPER_NAMES.filter(name => namesTheIndicatorTakes.includes(name)),
        layerTakes: importedNames(readExtensionFile(LAYER_SOURCE_FILE), RESOURCES_APP_IMPORT_SPECIFIER),
        openerTakes: importedNames(readExtensionFile(DESTINATIONS_SOURCE_FILE), RESOURCES_APP_IMPORT_SPECIFIER),
        indicatorCopies: copyNeedles.filter(needle => codeOf(INDICATOR_SOURCE_FILE).includes(needle)),
        layerCopies: copyNeedles.filter(needle => codeOf(LAYER_SOURCE_FILE).includes(needle)),
    }, {
        helpersInTheirModule: [1, 1],
        helpersModuleImports: ['./lib/constants.js'],
        indicatorImportsThem: RESOURCES_HELPER_NAMES,
        layerTakes: [], openerTakes: RESOURCES_HELPER_NAMES,
        indicatorCopies: [],
        layerCopies: [],
    });
});

test('compactCardLayout.js: the meters are placed from "100%" and the meters\' names, never from the reading shown: ' +
    'the widest text is measured on a copy of the percentage label\'s layout, unwrapped and never ellipsized, and ' +
    'every length read from a text layout is taken over the label\'s resource scale', () => {
    const layoutSource = readExtensionFile(COMPACT_CARD_LAYOUT_SOURCE_FILE);
    assertEqual({
        meterRowMeasures: statementsOf(methodBody(layoutSource, '_meterRowMeasures(container) {')),
        textWidthInLabel: statementsOf(methodBody(layoutSource, 'function textWidthInLabelPx(label, text) {')),
        layoutLengthInLabel:
            statementsOf(methodBody(layoutSource, 'function layoutLengthInLabelPx(label, pangoUnits) {')),
        baselinesOverTheScale: occurrenceCount(layoutSource,
            'layoutLengthInLabelPx(label, label.clutter_text.get_layout().get_baseline())'),
        unscaledLayoutReads: occurrenceCount(layoutSource, '/ Pango.SCALE'),
    }, {
        meterRowMeasures: [
            '_meterRowMeasures(container) {',
            'const {meters} = this._parts;',
            'const widestPercentText = formatWholePercent(WIDEST_METER_PERCENT);',
            'return {',
            'meterNameWidthsPx: meters.map(({name}) => naturalSize(name).widthPx),',
            'widestMeterPercentWidthPx: textWidthInLabelPx(meters[0].percent, widestPercentText),',
            'sidePaddingPx: container.get_theme_node().get_padding(St.Side.RIGHT),',
            '};',
            '}',
        ],
        textWidthInLabel: [
            'function textWidthInLabelPx(label, text) {',
            'const layout = label.clutter_text.get_layout().copy();',
            'layout.set_width(UNBOUNDED_LAYOUT_WIDTH);',
            'layout.set_ellipsize(Pango.EllipsizeMode.NONE);',
            'layout.set_text(text, WHOLE_TEXT_LENGTH);',
            'const [, logicalRect] = layout.get_extents();',
            'return Math.ceil(layoutLengthInLabelPx(label, logicalRect.x + logicalRect.width));',
            '}',
        ],
        layoutLengthInLabel: [
            'function layoutLengthInLabelPx(label, pangoUnits) {',
            'return logicalLayoutLengthPx(pangoUnits / Pango.SCALE, label.clutter_text.get_resource_scale());',
            '}',
        ],
        baselinesOverTheScale: 1,
        unscaledLayoutReads: 1,
    });
});

test('compactCardLayout.js: each trace is allocated and scaled as lib/halfResolutionTrace.js traceAllocation says, ' +
    'half its plot where lib/traceRaster.js says at the trace\'s own resource scale, its scale set only when it ' +
    'changes; and its plot and resolution are recorded for its painter before it is allocated, since a new size ' +
    'repaints it inside the allocation', () => {
    const layoutSource = readExtensionFile(COMPACT_CARD_LAYOUT_SOURCE_FILE);
    const layoutCode = codeOf(COMPACT_CARD_LAYOUT_SOURCE_FILE);
    const sectionBody = methodBody(layoutSource, '_allocateSection(sectionParts, section, geometry, contentBox) {');
    const recordStatement = 'this._traceLayouts.set(trace, {traceBox: section.trace, isHalfResolution});';
    const allocateStatement = 'allocateAt(trace, contentBox, traceAllocationBox);';
    assertEqual({
        resolution: occurrenceCount(sectionBody,
            'const isHalfResolution = isTraceHalfResolution(trace.get_resource_scale());'),
        recorded: occurrenceCount(sectionBody, recordStatement),
        allocation: occurrenceCount(sectionBody, 'traceAllocation({traceBox: section.trace, isHalfResolution});'),
        allocatedThere: occurrenceCount(sectionBody, allocateStatement),
        scaled: occurrenceCount(sectionBody, 'scaleTraceToPlot(trace, scaleX, scaleY);'),
        isRecordedBeforeAllocated: sectionBody.indexOf(recordStatement) < sectionBody.indexOf(allocateStatement),
        plotAllocatedAsItIs: occurrenceCount(layoutSource, 'allocateAt(trace, contentBox, section.trace);'),
        recordWrites: occurrenceCount(layoutCode, 'this._traceLayouts.set('),
        scaleTraceToPlot: statementsOf(methodBody(layoutSource, 'function scaleTraceToPlot(trace, scaleX, scaleY) {')),
        scaleWrites: occurrenceCount(layoutCode, '.set_scale('),
        traceLayout: statementsOf(methodBody(layoutCode, 'traceLayout(trace) {')),
        unlaid: occurrenceCount(layoutCode,
            'const UNLAID_TRACE = Object.freeze({traceBox: NO_ROOM, isHalfResolution: false});'),
    }, {
        resolution: 1, recorded: 1, allocation: 1, allocatedThere: 1, scaled: 1, isRecordedBeforeAllocated: true,
        plotAllocatedAsItIs: 0, recordWrites: 1,
        scaleTraceToPlot: [
            'function scaleTraceToPlot(trace, scaleX, scaleY) {',
            'if (trace.scale_x !== scaleX || trace.scale_y !== scaleY)',
            'trace.set_scale(scaleX, scaleY);',
            '}',
        ],
        scaleWrites: 1,
        traceLayout: ['traceLayout(trace) {', 'return this._traceLayouts.get(trace) ?? UNLAID_TRACE;', '}'],
        unlaid: 1,
    });
});

test('card.js: a change of either trace\'s resource scale lays the card out again, so the trace takes its ' +
    'resolution there; each trace is painted as lib/halfResolutionTrace.js traceDrawing says, from where the layout ' +
    'last laid it out: the whole drawing, mapped onto its surface by one scale; and a mapping is told to the planner',
() => {
    const cardSource = readExtensionFile(PULSE_CARD_SOURCE_FILE);
    const initBody = methodBody(cardSource, '_init(client) {');
    const traceStatements = statementsOf(methodBody(cardSource, '_paintTrace(trace, history, lineRgba, areaAlpha) {'))
        .filter(statement => !statement.startsWith('//'));
    const surfaceSizeStatement = 'const [surfaceWidthPx, surfaceHeightPx] = trace.get_surface_size();';
    const fromSurfaceSize = traceStatements.indexOf(surfaceSizeStatement);
    assertEqual({
        eachTrace: occurrenceCount(initBody, 'for (const {trace} of [this._parts.cpu, this._parts.memory])'),
        relayoutOnATraceScaleChange: occurrenceCount(initBody,
            "trace.connect('resource-scale-changed', () => this.queue_relayout());"),
        scaleConnections: occurrenceCount(codeOf(PULSE_CARD_SOURCE_FILE), "'resource-scale-changed'"),
        mapping: occurrenceCount(initBody, "this.connect('notify::mapped', () => this._onMappedChanged());"),
        mappedAgain: statementsOf(methodBody(cardSource, '_onMappedChanged() {')),
        drawing: fromSurfaceSize === -1 ? null : traceStatements.slice(fromSurfaceSize, fromSurfaceSize + 8),
    }, {
        eachTrace: 1, relayoutOnATraceScaleChange: 1, scaleConnections: 1, mapping: 1,
        mappedAgain: ['_onMappedChanged() {', 'if (this.mapped)', 'this._repaintPlanner.noteMapped();', '}'],
        drawing: [
            surfaceSizeStatement,
            'const {drawingWidthPx, drawingHeightPx, scaleX, scaleY} = traceDrawing({',
            '...this.layout_manager.traceLayout(trace), surfaceWidthPx, surfaceHeightPx,',
            '});',
            'const cr = trace.get_context();',
            'try {',
            'cr.scale(scaleX, scaleY);',
            'drawTrace(cr, drawingWidthPx, drawingHeightPx, history.values(), CARD_HISTORY_SAMPLES, ink);',
        ],
    });
});

test('lib/cardRepaint.js: the card\'s planner asks lib/traceRaster.js TraceRepaintCounter whether a render redraws ' +
    'the traces, as the monitor tile does, a render that is not a Sample\'s, one with no data and the first since a ' +
    'mapping each given as the first since a reveal; and neither it nor card.js keeps a count of its own', () => {
    const plannerCode = codeOf(CARD_REPAINT_SOURCE_FILE);
    const cardCode = codeOf(PULSE_CARD_SOURCE_FILE);
    assertEqual({
        counter: occurrenceCount(plannerCode, 'this._traceRepaintCounter = new TraceRepaintCounter();'),
        decision: statementsOf(methodBody(plannerCode, '_decideTraceRepaint(isSampleRender, snapshot) {')),
        countsOfItsOwn: [plannerCode, cardCode].map(code =>
            occurrenceCount(code, 'doesSampleRepaintTraces(') + occurrenceCount(code, 'SinceTraceRepaint +')),
    }, {
        counter: 1,
        decision: [
            '_decideTraceRepaint(isSampleRender, snapshot) {',
            'const hasReading = hasBothTraceReadings(snapshot);',
            'const isFirstSinceRevealOrLayout = !isSampleRender || !hasReading || this._isMappedSinceTraceRepaint;',
            'const isTraceRepainted = this._traceRepaintCounter.countRender({hasReading, isFirstSinceRevealOrLayout});',
            'if (isTraceRepainted)',
            'this._isMappedSinceTraceRepaint = false;',
            'return isTraceRepainted;',
            '}',
        ],
        countsOfItsOwn: [0, 0],
    });
});

test('card.js: the card redraws its traces only with a plan that says so: after the strips, both traces\' repaints ' +
    'are queued when isTraceRepainted; the card queues four repaints in all, the two traces\', a meter\'s and a ' +
    'strip\'s, and its layout none', () => {
    const cardSource = readExtensionFile(PULSE_CARD_SOURCE_FILE);
    assertEqual({
        applyRepaintPlan: statementsOf(methodBody(cardSource, '_applyRepaintPlan(repaintPlan) {')),
        repaintsInTheCard: occurrenceCount(codeOf(PULSE_CARD_SOURCE_FILE), 'queue_repaint('),
        repaintsInTheLayout: occurrenceCount(codeOf(COMPACT_CARD_LAYOUT_SOURCE_FILE), 'queue_repaint('),
    }, {
        applyRepaintPlan: [
            '_applyRepaintPlan(repaintPlan) {',
            'if (repaintPlan === null)',
            'return;',
            'const {text, changedMeterIndexes, isDimmed, isDimChanged, isTraceRepainted} = repaintPlan;',
            'if (isDimChanged)',
            'this._showDimmed(isDimmed);',
            'const {cpu, memory, axisStart, axisNow, waitingOn} = this._parts;',
            'showSectionText(cpu, text.cpuSection, text.cpuFigure, text.cpuDetailLines);',
            'showSectionText(memory, text.memorySection, text.memoryFigure, text.memoryDetailLines);',
            'setLabelText(axisStart, text.axisStartLabel);',
            'setLabelText(axisNow, text.axisNowLabel);',
            'setLabelText(waitingOn, text.waitingOnLabel);',
            'this._showPressureMeters(text.meters, changedMeterIndexes);',
            'this._showPressureStrips(isDimChanged);',
            'if (!isTraceRepainted)',
            'return;',
            'cpu.trace.queue_repaint();',
            'memory.trace.queue_repaint();',
            '}',
        ],
        repaintsInTheCard: 4,
        repaintsInTheLayout: 0,
    });
});

test('compactCardLayout.js and card.js: the form is the card\'s to set, and a change of it queues a relayout and ' +
    'nothing more; the geometry is measured in that form, and each resource\'s strip, built once with its meter, is ' +
    'placed where the geometry puts it, or given no room without a history, so no part is ever hidden', () => {
    const layoutSource = readExtensionFile(COMPACT_CARD_LAYOUT_SOURCE_FILE);
    const layoutCode = codeOf(COMPACT_CARD_LAYOUT_SOURCE_FILE);
    const cardSource = readExtensionFile(PULSE_CARD_SOURCE_FILE);
    const allocateBody = methodBody(layoutSource, 'vfunc_allocate(container, contentBox) {');
    assertEqual({
        setForm: statementsOf(methodBody(layoutSource, 'setHasPressureHistory(hasPressureHistory) {')),
        startsWithTheHistory:
            occurrenceCount(methodBody(layoutSource, '_init(parts) {'), 'this._hasPressureHistory = true;'),
        measuredInTheForm: occurrenceCount(methodBody(layoutSource, '_measures(container) {'),
            'hasPressureHistory: this._hasPressureHistory,'),
        formWrites: occurrenceCount(layoutCode, 'this._hasPressureHistory = '),
        relayouts: occurrenceCount(layoutCode, 'layout_changed('),
        noRoom: occurrenceCount(layoutCode, 'const NO_ROOM = Object.freeze({x: 0, y: 0, width: 0, height: 0});'),
        stripPlaced: occurrenceCount(allocateBody, 'allocateAt(meterParts.strip, contentBox, strip ?? NO_ROOM);'),
        stripBuilt:
            occurrenceCount(methodBody(cardSource, 'function newMeterParts() {'), 'strip: new St.DrawingArea(),'),
        stripIsAChild: occurrenceCount(methodBody(cardSource, CARD_PARTS_DECLARATION),
            '[drawingArea, name, percent, strip]);'),
        formSetByTheCard: occurrenceCount(codeOf(PULSE_CARD_SOURCE_FILE), '.setHasPressureHistory('),
    }, {
        setForm: [
            'setHasPressureHistory(hasPressureHistory) {',
            'if (this._hasPressureHistory === hasPressureHistory)',
            'return false;',
            'this._hasPressureHistory = hasPressureHistory;',
            'this.layout_changed();',
            'return true;',
            '}',
        ],
        startsWithTheHistory: 1,
        measuredInTheForm: 1,
        formWrites: 2,
        relayouts: 1,
        noRoom: 1,
        stripPlaced: 1,
        stripBuilt: 1,
        stripIsAChild: 1,
        formSetByTheCard: 1,
    });
});

test('card.js: the card sizes itself nowhere, so wherever it is drawn it is its content\'s size, which its layout ' +
    'asks for as both its least and its natural width; the layout places the content from its measures alone, ' +
    'whatever box it is given, and placeOnPrimaryMonitor still places the card top right', () => {
    const cardSource = readExtensionFile(PULSE_CARD_SOURCE_FILE);
    const layoutSource = readExtensionFile(COMPACT_CARD_LAYOUT_SOURCE_FILE);
    const allocateBody = methodBody(layoutSource, 'vfunc_allocate(container, contentBox) {');
    const preferredWidthBody = methodBody(layoutSource, 'vfunc_get_preferred_width(container, _forHeightPx) {');
    assertEqual({
        sizeSettings: ['set_size(', 'set_width(', 'set_height('].filter(needle => cardSource.includes(needle)),
        preferredWidth: statementsOf(preferredWidthBody).slice(1, -1),
        allocatesFromItsMeasures: [
            'const meterRowMeasures = this._hasPressureHistory ? {} : this._meterRowMeasures(container);',
            'const measures = {...this._measures(container), ...meterRowMeasures};',
            'const geometry = compactCardGeometry(measures);',
        ].map(statement => occurrenceCount(allocateBody, statement)),
        boxSizesRead: ['get_width(', 'get_height(', 'get_size('].filter(needle => allocateBody.includes(needle)),
        placesTopRight: occurrenceCount(methodBody(cardSource, 'placeOnPrimaryMonitor() {'),
            'this.set_position(Math.floor(x), Math.floor(y));'),
    }, {
        sizeSettings: [],
        preferredWidth: [
            'const contentWidthPx = compactCardContentWidthPx(this._measures(container).nowColumnWidthPx);',
            'return [contentWidthPx, contentWidthPx];',
        ],
        allocatesFromItsMeasures: [1, 1, 1],
        boxSizesRead: [],
        placesTopRight: 1,
    });
});

// cockpitLayer.js: the layer that holds the cockpit's tiles and plates in the background group.
const LAYER_SOURCE_FILE = 'cockpitLayer.js';

/**
 * The body of a method of cockpitLayer.js, comments removed.
 *
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @returns {string} The body, or ''.
 */
function layerMethodBody(declarationLine) {
    return methodBody(readExtensionFile(LAYER_SOURCE_FILE), declarationLine);
}

/**
 * The statements of a method of cockpitLayer.js between its declaration and its closing brace.
 *
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @returns {string[]} Its statements, trimmed.
 */
function layerMethodStatements(declarationLine) {
    return statementsOf(layerMethodBody(declarationLine)).slice(1, -1);
}

test('cockpitLayer.js: the layer is a non-reactive St.Widget of class rp-cockpit-layer that builds its tooltip and ' +
    'adds itself to the background group before setLayout builds and draws its parts (a tile drawn off the stage ' +
    'asks St for a theme node it cannot give), then follows both clients; a failure while building destroys what ' +
    'was built, the layer out of the background group with it, and rethrows; it is handed no v2 card and names ' +
    'none', () => {
    const source = codeOf(LAYER_SOURCE_FILE);
    const initStatements = layerMethodStatements('_init(');
    const tryIndex = initStatements.indexOf('try {');
    const catchIndex = initStatements.indexOf('} catch (error) {');
    assertEqual({
        classDeclared: occurrenceCount(source, '\nclass CockpitLayer extends St.Widget {\n'),
        styleClassDefined: occurrenceCount(source, "const LAYER_STYLE_CLASS = 'rp-cockpit-layer';"),
        superInit: occurrenceCount(source, 'super._init({style_class: LAYER_STYLE_CLASS, reactive: false});'),
        handed: statementsOf(layerMethodBody('_init(')).slice(0, 5),
        built: tryIndex < 0 || catchIndex < 0 ? [] : initStatements.slice(tryIndex + 1, catchIndex),
        onFailure: catchIndex < 0 ? [] : initStatements.slice(catchIndex + 1, catchIndex + 3),
        backgroundGroupAdds: occurrenceCount(source, '_backgroundGroup.add_child('),
        v2CardNamed: ['pulseCard', 'PulseCard', './card.js', 'get_parent()'].filter(needle => source.includes(needle)),
    }, {
        classDeclared: 1, styleClassDefined: 1, superInit: 1,
        handed: [
            '_init({', 'cockpitClient, pulseClient, agentsRecorder, errorLog, onSessionActivated, onWaitingActivated,',
            'captionTooltipLinesNow, litCaptionDestinationNow, destinationOpener, sessionsSidePaddingPx, layout,',
            'checksSourceNow,', '}) {',
        ],
        built: [
            'this._tooltip = new CockpitTooltip();',
            'Main.layoutManager._backgroundGroup.add_child(this);',
            'this.setLayout(layout);',
            'this._cockpitListenerId = cockpitClient.addListener(event => this._pacing.onCockpitEvent(event));',
            'this._snapshotListenerId = pulseClient.addListener(snapshot => this._onSnapshot(snapshot));',
        ],
        onFailure: ['this.destroy();', 'throw error;'],
        backgroundGroupAdds: 1,
        v2CardNamed: [],
    });
});

test('cockpitLayer.js: placeComposition puts each tile and each plate at its rectangle of a composition and hands ' +
    'each its layout from the one read of the lengths (lib/cockpitLayerParts.js), a plate found by its group\'s ' +
    'place in the layout; tileRects gives the tiles\' rectangles alone and plateRects the plates\', both of the ' +
    'last placement and none after a new layout; a placement follows whether it leaves the checks queue\'s tile ' +
    'out before any part moves, and "Checks held" follows it once every part is laid out; setLayout builds the ' +
    'tiles cockpitLayerPartsOf names and the plates as the last placement placed the checks queue\'s tile ' +
    '(cockpitLayerPlatesAsPlaced), and draws each tile; the layer composes nothing itself', () => {
    const source = codeOf(LAYER_SOURCE_FILE);
    assertEqual({
        place: layerMethodStatements('placeComposition('),
        tileRects: layerMethodStatements('tileRects('),
        plateRects: layerMethodStatements('plateRects('),
        rectOf: statementsOf(methodBody(readExtensionFile(LAYER_SOURCE_FILE), 'function rectOf(')).slice(1, -1),
        setLayout: layerMethodStatements('setLayout('),
        compositionsComputed: occurrenceCount(source, 'cockpitComposition('),
    }, {
        place: [
            'const askedPlacement = cockpitPlacementOf(monitorIndex, composition, lengths);',
            'if (isSameCockpitPlacement(this._madePlacement, askedPlacement))',
            'return;',
            'this._madePlacement = null;',
            'this._monitorIndex = monitorIndex;',
            'this._placedComposition = composition;',
            'const hasSessionsTile = composition.sessions !== null;',
            'const tilePlacements = composition.tiles.map(tile =>',
            '({partId: tile.cardId, place: tile, layout: cockpitTileLayout({tile, lengths, hasSessionsTile})}));',
            'const platePlacements = composition.plates.map(plate => ({',
            'partId: cockpitPlateId(plate.groupIndex), place: plate, layout: cockpitPlateLayout({plate, lengths}),',
            '}));',
            'const placedCardIds = new Set(composition.tiles.map(tile => tile.cardId));',
            'for (const cardId of this._tileCardIds)',
            'this._partsById.get(cardId).visible = placedCardIds.has(cardId);',
            'const isChecksTileLeftOut = this._tileCardIds.includes(CHECKS_CARD_ID) && !placedCardIds.has(CHECKS_CARD_ID);',
            'this._followChecksTilePlacement(isChecksTileLeftOut);',
            'let isEveryPartLaidOut = true;',
            'for (const {partId, place, layout} of [...tilePlacements, ...platePlacements]) {',
            'const part = this._partsById.get(partId);',
            'part.set_position(place.x, place.y);',
            'const isLaidOut =',
            'this._guardPartDraw(() => part.setLayout(layout), cockpitPartLayoutFailureContext(partId));',
            'isEveryPartLaidOut = isEveryPartLaidOut && isLaidOut;',
            '}',
            'if (isEveryPartLaidOut)',
            'this._madePlacement = askedPlacement;',
            'this._syncChecksHeld();',
        ],
        tileRects: [
            'const placedTiles = this._placedComposition?.tiles ?? [];',
            'return placedTiles.map(tile => ({cardId: tile.cardId, rect: rectOf(tile)}));',
        ],
        plateRects: [
            'const placedPlates = this._placedComposition?.plates ?? [];',
            'return placedPlates.map(plate => ({plateId: cockpitPlateId(plate.groupIndex), rect: rectOf(plate)}));',
        ],
        rectOf: ['return {x, y, width, height};'],
        setLayout: [
            'this._layout = layout;',
            'this._placedComposition = null;',
            'this._madePlacement = null;',
            'const {tileCardIds} = cockpitLayerPartsOf(layout.groups);',
            'this._syncTiles(tileCardIds);',
            'this._rebuildPlates(cockpitLayerPlatesAsPlaced(layout.groups, this._isChecksTileLeftOut));',
            'for (const cardId of this._tileCardIds)',
            'this._drawTile(cardId);',
        ],
        compositionsComputed: 0,
    });
});

test('cockpitLayer.js: a layout change keeps the tiles it still names (never remade for a placement), destroys ' +
    'those it no longer names, each forgotten first, and makes only the missing ones, each recorded as it is made ' +
    'and given the layer\'s interactivity, which setInteractive forwards to every tile and every plate on a ' +
    'change; tiles are made for exactly COCKPIT_DRAWN_CARD_IDS: the monitor with the recorder and a click that ' +
    'opens Resources on a page through the extension\'s opener (destinations.js), Heaviest with what finds and goes ' +
    'to an app\'s window (groupWindows.js), Connections with the layout\'s VPN app and the opener, Sessions with the ' +
    'session\'s click and the side padding the layer was handed, and the checks queue\'s with the session\'s click; ' +
    'Connections and Sessions open their "+N more" menus through the layer\'s one menu (moreMenu.js), which ' +
    'setInteractive closes as the tiles stop taking the pointer',
() => {
    const source = codeOf(LAYER_SOURCE_FILE);
    const makersBlock = source.split('const TILE_MAKERS_BY_ID = Object.freeze({')[1]?.split('\n});')[0] ?? '';
    assertEqual({
        sync: layerMethodStatements('_syncTiles('),
        add: layerMethodStatements('_addTile('),
        setInteractive: layerMethodStatements('setInteractive('),
        makerIds: [...makersBlock.matchAll(/^ {4}(\w+): /gm)].map(([, cardId]) => cardId),
        monitorMaker: occurrenceCount(makersBlock, [
            'system: ({tooltip, pulseClient, agentsRecorder, destinationOpener}) => new MonitorTile({',
            '    tooltip, client: pulseClient, agentsRecorder, onActivated: destination => ' +
                'destinationOpener.open(destination),',
            '    openerNameOf: destination => destinationOpener.openerNameOf(destination),',
        ].join('\n    ')),
        sessionsMaker: occurrenceCount(makersBlock, [
            'sessions: ({tooltip, onSessionActivated, sessionsSidePaddingPx, openMoreMenu}) =>',
            '    new SessionsTile({tooltip, onSessionActivated, sidePaddingPx: sessionsSidePaddingPx, openMoreMenu}),',
        ].join('\n    ')),
        checksMaker: occurrenceCount(makersBlock,
            'checks: ({tooltip, onSessionActivated}) => new ChecksTile({tooltip, onSessionActivated}),'),
        otherMakers: ['apps: ({tooltip, errorLog, destinationOpener}) => new HeaviestTile({',
            'tooltip, hasWindowOfGroup: groupKey => hasWindowOfGroup(groupKey, errorLog),',
            'onGroupActivated: groupKey => goToGroup(groupKey, errorLog,',
            '(destination, clickTimeMs) => destinationOpener.open(destination, clickTimeMs)),',
            'isResourcesOpenable(destination => destinationOpener.openerNameOf(destination)),',
            'connections: ({tooltip, destinationOpener, vpnAppIdNow, openMoreMenu}) => new ConnectionsTile({',
            'tooltip, vpnAppIdNow, openerNameOf: destination => destinationOpener.openerNameOf(destination),',
            'onDestinationActivated: destination => destinationOpener.open(destination), openMoreMenu,']
            .map(needle => occurrenceCount(makersBlock, needle)),
        opensResourcesWith: importedNames(readExtensionFile(LAYER_SOURCE_FILE), RESOURCES_APP_IMPORT_SPECIFIER),
    }, {
        sync: [
            'for (const cardId of [...this._tileCardIds]) {',
            'if (tileCardIds.includes(cardId))',
            'continue;',
            'const tile = this._partsById.get(cardId);',
            'this._tileCardIds = this._tileCardIds.filter(heldCardId => heldCardId !== cardId);',
            'this._partsById.delete(cardId);',
            'this._frozenPartIds.delete(cardId);',
            'tile.destroy();',
            '}',
            'for (const cardId of tileCardIds) {',
            'if (!this._partsById.has(cardId))',
            'this._addTile(cardId);',
            '}',
            'this._tileCardIds = [...tileCardIds];',
        ],
        add: [
            'const tile = TILE_MAKERS_BY_ID[cardId]({',
            'tooltip: this._tooltip, pulseClient: this._pulseClient, agentsRecorder: this._agentsRecorder,',
            'onSessionActivated: sessionId => this._onSessionActivated(sessionId),',
            'sessionsSidePaddingPx: this._sessionsSidePaddingPx, errorLog: this._errorLog,',
            'destinationOpener: this._destinationOpener, vpnAppIdNow: () => this._layout?.vpnAppId ?? null,',
            'openMoreMenu: click => this._moreMenu.open(click),',
            '});',
            'this._partsById.set(cardId, tile);',
            'this._tileCardIds.push(cardId);',
            'this.add_child(tile);',
            'tile.setInteractive(this._isInteractive);',
            'if (cardId === COCKPIT_SYSTEM_CARD_ID)',
            'tile.showAgentsWorkingCount(this._agentsWorkingCount);',
        ],
        setInteractive: [
            'if (isInteractive === this._isInteractive)', 'return;', 'this._isInteractive = isInteractive;',
            'if (!isInteractive)', 'this._moreMenu.destroy();',
            'for (const cardId of this._tileCardIds)', 'this._partsById.get(cardId).setInteractive(isInteractive);',
            'for (const {plateId} of this._plates)', 'this._partsById.get(plateId).setInteractive(isInteractive);',
        ],
        makerIds: COCKPIT_DRAWN_CARD_IDS,
        monitorMaker: 1, sessionsMaker: 1, checksMaker: 1, otherMakers: [1, 1, 1, 1, 1, 1, 1, 1],
        opensResourcesWith: [],
    });
});

test('cockpitLayer.js: the layer draws through no offscreen texture of its own (one texture per card, never one for ' +
    'the layer: no offscreen redirect in snake or camel case, nor the enum a kebab-case \'offscreen-redirect\' ' +
    'property would take), overrides no paint vfunc and has no drawing area', () => {
    const source = codeOf(LAYER_SOURCE_FILE);
    assertEqual({
        offscreenRedirect: occurrenceCount(source, 'offscreen_redirect'),
        offscreenRedirectProperty: occurrenceCount(source, 'offscreenRedirect'),
        offscreenRedirectEnum: occurrenceCount(source, 'OffscreenRedirect'),
        paintVfuncs: occurrenceCount(source, 'vfunc_paint'),
        drawingAreas: occurrenceCount(source, 'DrawingArea'),
        isRead: source.length > 0,
    }, {
        offscreenRedirect: 0, offscreenRedirectProperty: 0, offscreenRedirectEnum: 0, paintVfuncs: 0, drawingAreas: 0,
        isRead: true,
    });
});

test('cockpitLayer.js: the layer paces its data tiles through one CockpitSourcePacing (cockpitSourceDrawing.js, ' +
    'shared with the dropdown), made before the build with the layer\'s client, its drawn card ids, ' +
    '_drawTile (handed each draw\'s word on whether its sources were held), its error log and its name; each ' +
    'client event goes to it, each Sample (onSampleTick, from the extension\'s tick) is its onSample, after ' +
    'which the checks queue\'s tile draws at the Sample\'s clock, and whether the cockpit is seen (setSeen) is ' +
    'its setSeen; ' +
    'the layer keeps no pending set, timeout, event rule, pull or ' +
    'seen mark of its own', () => {
    const source = codeOf(LAYER_SOURCE_FILE);
    const initStatements = layerMethodStatements('_init(');
    const pacingIndex = initStatements.indexOf('this._pacing = new CockpitSourcePacing({');
    const ownPacingNeedles = [
        'timeout_add', 'source_remove', '_pendingSourceNames', 'cockpitEventEffect', 'CockpitApplyTiming',
        'cockpitCardIdsDrawing', 'cockpitSourceNamesToPull', 'pullIfSuspicious', '_isSeen',
    ];
    assertEqual({
        pacing: pacingIndex < 0 ? [] : initStatements.slice(pacingIndex, pacingIndex + 4),
        madeBeforeTheBuild: pacingIndex >= 0 && pacingIndex < initStatements.indexOf('try {'),
        surfaceName: occurrenceCount(source, "const PACING_SURFACE_NAME = 'the cockpit layer';"),
        eventsGoToIt: occurrenceCount(source, 'cockpitClient.addListener(event => this._pacing.onCockpitEvent(event))'),
        drawnCardIds: layerMethodStatements('get drawnCardIds() {'),
        sample: layerMethodStatements('onSampleTick('),
        seen: layerMethodStatements('setSeen('),
        ownPacing: ownPacingNeedles.filter(needle => source.includes(needle)),
    }, {
        pacing: [
            'this._pacing = new CockpitSourcePacing({',
            'cockpitClient, drawnCardIds: () => this.drawnCardIds,',
            'drawCard: (cardId, draw) => this._drawTile(cardId, draw), errorLog, surfaceName: PACING_SURFACE_NAME,',
            '});',
        ],
        madeBeforeTheBuild: true, surfaceName: 1, eventsGoToIt: 1,
        drawnCardIds: ['return [...this._tileCardIds];'],
        sample: ['this._pacing.onSample();', 'this._drawChecksAtSample();', 'this._refreshHoveredCaptions();'],
        seen: ['this._pacing.setSeen(isSeen);'],
        ownPacing: [],
    });
});

test('cockpitLayer.js: a part is frozen or revealed by its id, a tile\'s card id or a plate\'s, and an id the layer ' +
    'holds no part for is ignored; a tile revealed is first drawn from what the clients hold, then unfrozen, so ' +
    'the reveal draws the latest at once, and a freeze touches the one part it names, never its group\'s plate; ' +
    'a frozen repaint draws a tile from the clients too, then repaints the part, still dimmed', () => {
    assertEqual({
        freeze: layerMethodStatements('setPartFrozen('),
        repaint: layerMethodStatements('repaintFrozenPart('),
    }, {
        // A frozen part is recorded, so a tile's reveal (only from frozen) first draws it from the clients.
        freeze: [
            'const part = this._partsById.get(partId);',
            'if (part === undefined)',
            'return;',
            'const isTile = this._tileCardIds.includes(partId);',
            'const isRevealed = !isFrozen && this._frozenPartIds.has(partId);',
            'if (isFrozen)',
            'this._frozenPartIds.add(partId);',
            'else',
            'this._frozenPartIds.delete(partId);',
            'if (isRevealed && isTile)',
            'this._drawTile(partId);',
            'this._guardPartDraw(() => part.setFrozen(isFrozen));',
        ],
        repaint: [
            'const part = this._partsById.get(partId);',
            'if (part === undefined)',
            'return;',
            'if (this._tileCardIds.includes(partId))',
            'this._drawTile(partId);',
            'this._guardPartDraw(() => part.repaintFrozen());',
        ],
    });
});

test('cockpitLayer.js: the monitor and Heaviest draw the pulse client\'s snapshots (one snapshot listener, each ' +
    'tile the layer holds), each through its own update, Heaviest with the clock label only while the snapshot ' +
    'carries no numbers (appsNoDataSinceClockLabel); _drawTile draws one tile from what the clients hold now: a ' +
    'tile of the snapshot through its drawer, the checks queue\'s from its source, else drawCockpitDataCard ' +
    '(cockpitSourceDrawing.js, shared with the dropdown), told whether the pacing held its sources; the layer ' +
    'keeps no data-tile drawing of its own', () => {
    const source = codeOf(LAYER_SOURCE_FILE);
    const ownDataCardNeedles = ['_drawDataCard', 'DATA_CARD_UPDATERS_BY_ID', 'cockpitDataCardDrawing', 'noDataText',
        'formatClockLabel', 'GLib.DateTime'];
    const drawersBlock =
        source.split('const SNAPSHOT_TILE_DRAWERS_BY_ID = Object.freeze({')[1]?.split('\n});')[0] ?? '';
    assertEqual({
        drawTile: layerMethodStatements('_drawTile('),
        onSnapshot: layerMethodStatements('_onSnapshot('),
        snapshotDrawers: statementsOf(drawersBlock),
        ownDataCardDrawing: ownDataCardNeedles.filter(needle => source.includes(needle)),
    }, {
        drawTile: [
            'const tile = this._partsById.get(cardId);',
            'const drawSnapshotTile = SNAPSHOT_TILE_DRAWERS_BY_ID[cardId];',
            'if (cardId === CHECKS_CARD_ID) {',
            'this._drawChecksTile(tile);',
            '} else if (drawSnapshotTile) {',
            'this._guardPartDraw(() =>',
            'drawSnapshotTile(tile, this._pulseClient.latestSnapshot, this._pulseClient.lastGoodClockLabel));',
            '} else {',
            'this._guardPartDraw(() =>',
            'drawCockpitDataCard({cardId, card: tile, cockpitClient: this._cockpitClient, wasHeld}));',
            '}',
        ],
        onSnapshot: [
            'for (const [cardId, drawSnapshotTile] of Object.entries(SNAPSHOT_TILE_DRAWERS_BY_ID)) {',
            'const tile = this._partsById.get(cardId);',
            'if (tile !== undefined)',
            'this._guardPartDraw(() => drawSnapshotTile(tile, snapshot, this._pulseClient.lastGoodClockLabel));',
            '}',
        ],
        snapshotDrawers: [
            'system: (tile, snapshot, lastGoodClockLabel) => tile.update(snapshot, lastGoodClockLabel),',
            'apps: (tile, snapshot, lastGoodClockLabel) =>',
            'tile.update(snapshot?.apps ?? null, appsNoDataSinceClockLabel(snapshot, lastGoodClockLabel)),',
        ],
        ownDataCardDrawing: [],
    });
});

test('cockpitLayer.js: destroy first destroys any "+N more" menu open (moreMenu.js), then removes both client ' +
    'listeners and destroys the pacing (its fallback timeout) before destroying any part, ' +
    'then destroys the tiles, the plates and last the tooltip, each ' +
    'step guarded (runEveryStep), and each tile and plate forgotten before it is destroyed, under a guard of its ' +
    'own; its handler is connected before the build\'s try, so a failed build undoes it all; ' +
    'every listener it adds it removes', () => {
    const source = codeOf(LAYER_SOURCE_FILE);
    const destroyBody = layerMethodBody('_onDestroy(');
    const initStatements = layerMethodStatements('_init(');
    const destroyHandlerIndex = initStatements.indexOf("this.connect('destroy', () => this._onDestroy());");
    assertEqual({
        destroyHandler: occurrenceCount(layerMethodBody('_init('), "this.connect('destroy', () => this._onDestroy());"),
        destroyHandlerBeforeTheBuild: destroyHandlerIndex >= 0 && destroyHandlerIndex < initStatements.indexOf('try {'),
        guarded: occurrenceCount(destroyBody, 'runEveryStep(['),
        steps: statementsOf(destroyBody).filter(statement => statement.startsWith('{name: ')),
        listenersAdded: occurrenceCount(source, '.addListener('),
        listenersRemoved: [
            layerMethodStatements('_removeCockpitListener(')
                .includes('this._cockpitClient.removeListener(listenerId);'),
            layerMethodStatements('_removeSnapshotListener(').includes('this._pulseClient.removeListener(listenerId);'),
        ],
        destroyTiles: layerMethodStatements('_destroyTiles('),
        destroyPlates: layerMethodStatements('_destroyPlates('),
    }, {
        destroyHandler: 1, destroyHandlerBeforeTheBuild: true, guarded: 1,
        steps: [
            "{name: 'destroy the \"+N more\" menu', run: () => this._moreMenu.destroy()},",
            "{name: 'remove the cockpit client listener', run: () => this._removeCockpitListener()},",
            "{name: 'remove the snapshot listener', run: () => this._removeSnapshotListener()},",
            "{name: 'destroy the pacing', run: () => this._pacing.destroy()},",
            "{name: 'destroy the tiles', run: () => this._destroyTiles()},",
            "{name: 'destroy the plates', run: () => this._destroyPlates()},",
            "{name: 'destroy the tooltip', run: () => this._tooltip?.destroy()},",
        ],
        listenersAdded: 2, listenersRemoved: [true, true],
        destroyTiles: [
            'const tiles = this._tileCardIds.map(cardId => this._partsById.get(cardId));',
            'for (const cardId of this._tileCardIds) {',
            'this._partsById.delete(cardId);',
            'this._frozenPartIds.delete(cardId);',
            '}',
            'this._tileCardIds = [];',
            'this._placedComposition = null;',
            'this._madePlacement = null;',
            "runEveryStep(tiles.map(tile => ({name: 'destroy a tile', run: () => tile.destroy()})),",
            '(stepName, error) => this._logFailure(`cockpit layer teardown could not ${stepName}`, error));',
        ],
        destroyPlates: [
            'const plateActors = this._plates.map(({plateId}) => this._partsById.get(plateId));',
            'for (const {plateId} of this._plates) {',
            'this._partsById.delete(plateId);',
            'this._frozenPartIds.delete(plateId);',
            '}',
            'this._plates = [];',
            "runEveryStep(plateActors.map(plate => ({name: 'destroy a plate', run: () => plate.destroy()})),",
            '(stepName, error) => this._logFailure(`cockpit layer teardown could not ${stepName}`, error));',
        ],
    });
});

test('cockpitLayer.js: each part\'s draw runs under its own guard (runLoggingFailure, the layer\'s error log, one ' +
    'context for every part\'s draw), so a tile or a plate that throws holds up neither the other parts nor the ' +
    'cover check that called the layer; the guard says whether the draw ran to its end, and a part\'s layout at a ' +
    'placement, which draws its latest render at once, runs under it too, under a context of that part\'s own', () => {
    const source = codeOf(LAYER_SOURCE_FILE);
    assertEqual({
        guard: layerMethodStatements('_guardPartDraw('),
        context: occurrenceCount(source, "const PART_DRAW_FAILURE_CONTEXT = 'cockpit layer could not draw a part';"),
        layoutContext: occurrenceCount(source,
            'this._guardPartDraw(() => part.setLayout(layout), cockpitPartLayoutFailureContext(partId));'),
        imported: importedNames(readExtensionFile(LAYER_SOURCE_FILE), './lib/errorLog.js'),
        guardedSteps: occurrenceCount(source, 'this._guardPartDraw(() =>'),
    }, {
        guard: ['return runLoggingFailure({run: drawStep, errorLog: this._errorLog, context});'],
        context: 1,
        layoutContext: 1,
        imported: ['describeErrorWithStack', 'runLoggingFailure'],
        // The two draws of _drawTile, a part's freeze or reveal, its frozen repaint, a snapshot to a tile, the
        // lights to a plate, the sessions working to the monitor, a part's layout at a placement, and a hovered
        // caption's refresh at a Sample.
        guardedSteps: 10,
    });
});

test('cockpitLayer.js: the layer\'s own failures are logged rate-limited by their context (the template key), not by ' +
    'the whole message, whose error text and stack vary', () =>
    assertEqual(layerMethodStatements('_logFailure('), [
        'const errorText = describeErrorWithStack(error);',
        'this._errorLog.log(`${context}: ${errorText}`, context);',
    ]));

test('cockpitLayer.js: a layout\'s plates are built anew: the old ones destroyed first, then each new one recorded ' +
    'under its id and at its place, made with the layer\'s tooltip, its caption lines and its waiting click, told ' +
    'what is lit and given the layer\'s interactivity before it is added to the layer; one plate built again (its ' +
    'captions changed with the checks queue\'s tile placed or left out) is forgotten before it is destroyed and ' +
    'built the same way in its place; no plate is frozen with its group: the extension freezes each by its own ' +
    'cover (setPartFrozen, as any part)', () => {
    const layerCode = codeOf(LAYER_SOURCE_FILE);
    assertEqual({
        rebuild: layerMethodStatements('_rebuildPlates('),
        oneAgain: layerMethodStatements('_replacePlate('),
        added: layerMethodStatements('_addPlate('),
        groupRuleMentions: [
            occurrenceCount(layerCode, 'isPlateFrozenWithItsGroup'), occurrenceCount(layerCode, '_freezePlate'),
        ],
        platesMade: occurrenceCount(layerCode, 'new CockpitCaptionPlate('),
    }, {
        rebuild: [
            'this._destroyPlates();',
            'for (const layerPlate of plates)',
            'this._addPlate(layerPlate, this._plates.length);',
        ],
        oneAgain: [
            'const plateIndex = this._plates.findIndex(({plateId}) => plateId === layerPlate.plateId);',
            'if (plateIndex < 0)',
            'return;',
            'const heldPlate = this._partsById.get(layerPlate.plateId);',
            'this._partsById.delete(layerPlate.plateId);',
            'this._frozenPartIds.delete(layerPlate.plateId);',
            'this._plates.splice(plateIndex, 1);',
            'runEveryStep([{name: \'destroy a plate\', run: () => heldPlate.destroy()}],',
            '(stepName, error) => this._logFailure(`cockpit layer could not ${stepName}`, error));',
            'this._addPlate(layerPlate, plateIndex);',
        ],
        added: [
            'const plate = new CockpitCaptionPlate({',
            'plateCaptions: layerPlate.plateCaptions, tooltip: this._tooltip,',
            'captionTooltipLinesNow: (plateCaption, standsForSourceIds) =>',
            'this._captionTooltipLinesNow(plateCaption, standsForSourceIds),',
            'onWaitingActivated: () => this._onWaitingActivated(),',
            'litCaptionDestinationNow: plateCaption => this._litCaptionDestinationNow(plateCaption),',
            'onDestinationActivated: destination => this._destinationOpener.open(destination),',
            '});',
            'this._partsById.set(layerPlate.plateId, plate);',
            'this._plates.splice(plateIndex, 0, layerPlate);',
            'plate.setLights(this._lights);',
            'plate.setInteractive(this._isInteractive);',
            'this.add_child(plate);',
        ],
        groupRuleMentions: [0, 0],
        platesMade: 1,
    });
});

test('cockpitLayer.js: what is lit is kept and handed to every plate, with "Checks held" beside it while the ' +
    'checks queue is held, with whether its change may fade (no fade unless told), and the sessions working now ' +
    'are kept and handed to the monitor tile if the layer holds one, each under the part\'s guard; a plate or a ' +
    'monitor made later is handed what was last told, a plate with no fade', () =>
    assertEqual({
        lightsDeclaration: codeOf(LAYER_SOURCE_FILE).includes('    setLights(lights, {mayFade = false} = {}) {'),
        lights: layerMethodStatements('setLights('),
        handed: layerMethodStatements('_handPlateLights('),
        working: layerMethodStatements('showAgentsWorkingCount('),
        aNewPlateIsToldTheLights: layerMethodStatements('_addPlate(').includes('plate.setLights(this._lights);'),
        aNewMonitorIsToldTheCount: layerMethodStatements('_addTile(').slice(-2),
    }, {
        lightsDeclaration: true,
        lights: ['this._indicatorLights = lights;', 'this._handPlateLights({mayFade});'],
        handed: [
            'this._lights = plateLightsWithChecksHeld(this._indicatorLights, this._isChecksHeld);',
            'for (const {plateId} of this._plates)',
            'this._guardPartDraw(() => this._partsById.get(plateId).setLights(this._lights, {mayFade}));',
        ],
        working: [
            'this._agentsWorkingCount = workingCount;',
            'const monitorTile = this._partsById.get(COCKPIT_SYSTEM_CARD_ID);',
            'this._guardPartDraw(() => monitorTile?.showAgentsWorkingCount(workingCount));',
        ],
        aNewPlateIsToldTheLights: true,
        aNewMonitorIsToldTheCount: [
            'if (cardId === COCKPIT_SYSTEM_CARD_ID)', 'tile.showAgentsWorkingCount(this._agentsWorkingCount);',
        ],
    }));

/** A full HD monitor's work area under a 32 px top bar. */
const FULL_HD_WORK_AREA = Object.freeze({x: 0, y: 32, width: 1920, height: 1048});
/** The context the layer logs a part's failed draw under, as cockpitLayer.js defines it (a row pins its text). */
const LAYER_PART_DRAW_FAILURE_CONTEXT = 'cockpit layer could not draw a part';
/** A layout whose first group draws no card, and whose last names a card the second already draws. */
const LAYOUT_WITH_NO_CARD_FIRST = layoutOf(['weather'], ['system', 'apps'], ['sessions', 'system']);

/**
 * One method of cockpitLayer.js compiled from its own text, to run on a stand-in for the layer (compiledMethodOf).
 *
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @param {string[]} parameterNames - Its parameters, in order.
 * @param {Object<string, *>} [scope] - The names its body reads from the module, by name.
 * @returns {Function} The method, to be called with the stand-in as this.
 */
function compiledLayerMethod(declarationLine, parameterNames, scope = {}) {
    return compiledMethodOf(LAYER_SOURCE_FILE, declarationLine, parameterNames, scope);
}

/**
 * A stand-in for a tile or a plate of the layer, which records what it is told.
 *
 * @param {string} partName - What each record names it by.
 * @param {string[]} calls - Where every part's calls are recorded, in order.
 * @returns {object} The part.
 */
function recordingLayerPart(partName, calls) {
    return {
        setFrozen: isFrozen => calls.push(`${partName} setFrozen ${isFrozen}`),
        repaintFrozen: () => calls.push(`${partName} repaintFrozen`),
        set_position: (x, y) => calls.push(`${partName} at ${x},${y}`),
        setLayout: layout => calls.push(`${partName} ${layout.widthPx}x${layout.heightPx}`),
        setLights: lights => calls.push(`${partName} setLights ${lights.name}`),
        setInteractive: isInteractive => calls.push(`${partName} setInteractive ${isInteractive}`),
        destroy: () => calls.push(`${partName} destroy`),
    };
}

/**
 * A stand-in for the layer holding a layout's parts, each a recording one, with the layer's own methods that place,
 * freeze and repaint them, compiled from cockpitLayer.js.
 *
 * @param {object[]} groups - The layout's groups.
 * @returns {{standIn: object, calls: string[], loggedFailures: Array<{line: string, key: string}>}} The layer's
 *     stand-in, what its parts and its draws were told, and each failure its guard logged.
 */
function layerStandInFor(groups) {
    const calls = [];
    const loggedFailures = [];
    const {plates, tileCardIds} = cockpitLayerPartsOf(groups);
    const partIds = [...tileCardIds, ...plates.map(plate => plate.plateId)];
    const rectOf = compiledLayerMethod('function rectOf({x, y, width, height}) {', ['{x, y, width, height}']);
    const standIn = {
        _partsById: new Map(partIds.map(partId => [partId, recordingLayerPart(partId, calls)])),
        _tileCardIds: tileCardIds, _plates: plates, _frozenPartIds: new Set(), _placedComposition: null,
        _madePlacement: null, _monitorIndex: null, _lights: null, _isInteractive: false,
        // No layout these rows place names the checks queue's tile, so no placement leaves it out.
        _isChecksTileLeftOut: false, _syncChecksHeld() {},
        _drawTile: cardId => calls.push(`${cardId} drawn from the clients`),
        _errorLog: {log: (line, key) => loggedFailures.push({line, key})},
        _logFailure() {},
        add_child: actor => calls.push(`${actor.partName} added`),
    };
    standIn._guardPartDraw = compiledLayerMethod('_guardPartDraw(drawStep, context = PART_DRAW_FAILURE_CONTEXT) {',
        ['drawStep', 'context = PART_DRAW_FAILURE_CONTEXT'],
        {runLoggingFailure, PART_DRAW_FAILURE_CONTEXT: LAYER_PART_DRAW_FAILURE_CONTEXT});
    standIn.setPartFrozen = compiledLayerMethod('setPartFrozen(partId, isFrozen) {', ['partId', 'isFrozen']);
    standIn.repaintFrozenPart = compiledLayerMethod('repaintFrozenPart(partId) {', ['partId']);
    standIn.placeComposition = compiledLayerMethod('placeComposition(monitorIndex, composition, lengths) {',
        ['monitorIndex', 'composition', 'lengths'],
        {
            cockpitTileLayout, cockpitPlateLayout, cockpitPlateId, cockpitPlacementOf, isSameCockpitPlacement,
            cockpitPartLayoutFailureContext, CHECKS_CARD_ID: 'checks',
        });
    standIn._followChecksTilePlacement = compiledLayerMethod('_followChecksTilePlacement(isChecksTileLeftOut) {',
        ['isChecksTileLeftOut'], {cockpitLayerPlatesAsPlaced, isSameAsJson});
    standIn.tileRects = compiledLayerMethod('tileRects() {', [], {rectOf});
    standIn.plateRects = compiledLayerMethod('plateRects() {', [], {cockpitPlateId, rectOf});
    standIn._destroyPlates = compiledLayerMethod('_destroyPlates() {', [], {runEveryStep});
    return {standIn, calls, loggedFailures};
}

/**
 * What a step tells the parts of a layer's stand-in.
 *
 * @param {string[]} calls - The stand-in's record (layerStandInFor).
 * @param {function(): void} step - The step.
 * @returns {string[]} The calls it made, in order.
 */
function layerCallsOf(calls, step) {
    calls.length = 0;
    step();
    return [...calls];
}

test('cockpitLayer.js, its own methods on a stand-in: a freeze and a frozen repaint reach a part by its id, a ' +
    'plate\'s the plate and a tile\'s the tile, and an id the layer holds no part for touches nothing; a tile ' +
    'revealed is first drawn from the clients and a plate never is; a tile\'s freeze or reveal leaves its group\'s ' +
    'plate as it was, so every tile of a group frozen leaves a plate still seen unfrozen', () => {
    const {standIn, calls} = layerStandInFor(TEMPLATE_GROUPS);
    const callsOf = step => layerCallsOf(calls, step);
    assertEqual({
        plateFrozen: callsOf(() => standIn.setPartFrozen('plate:0', true)),
        plateRecordedAsFrozen: [...standIn._frozenPartIds],
        plateShown: callsOf(() => standIn.setPartFrozen('plate:0', false)),
        itsOneTileFrozen: callsOf(() => standIn.setPartFrozen('sessions', true)),
        itsOneTileRevealed: callsOf(() => standIn.setPartFrozen('sessions', false)),
        firstOfThreeFrozen: callsOf(() => standIn.setPartFrozen('system', true)),
        secondOfThreeFrozen: callsOf(() => standIn.setPartFrozen('apps', true)),
        lastOfThreeFrozen: callsOf(() => standIn.setPartFrozen('connections', true)),
        oneOfThreeRevealed: callsOf(() => standIn.setPartFrozen('apps', false)),
        tileRepainted: callsOf(() => standIn.repaintFrozenPart('system')),
        plateRepainted: callsOf(() => standIn.repaintFrozenPart('plate:0')),
        idsOfNoPart: callsOf(() => {
            standIn.setPartFrozen('weather', true);
            standIn.setPartFrozen('plate:7', true);
            standIn.repaintFrozenPart('weather');
            standIn.repaintFrozenPart('plate:7');
        }),
        frozenAtTheEnd: [...standIn._frozenPartIds],
    }, {
        plateFrozen: ['plate:0 setFrozen true'],
        plateRecordedAsFrozen: ['plate:0'],
        plateShown: ['plate:0 setFrozen false'],
        itsOneTileFrozen: ['sessions setFrozen true'],
        itsOneTileRevealed: ['sessions drawn from the clients', 'sessions setFrozen false'],
        firstOfThreeFrozen: ['system setFrozen true'],
        secondOfThreeFrozen: ['apps setFrozen true'],
        lastOfThreeFrozen: ['connections setFrozen true'],
        oneOfThreeRevealed: ['apps drawn from the clients', 'apps setFrozen false'],
        tileRepainted: ['system drawn from the clients', 'system repaintFrozen'],
        plateRepainted: ['plate:0 repaintFrozen'],
        idsOfNoPart: [],
        frozenAtTheEnd: ['system', 'connections'],
    });
});

test('cockpitLayer.js, its own methods on a stand-in: a placement puts every tile and plate of a composition at ' +
    'its rectangle and hands each its size; tileRects then names the tiles alone and plateRects the plates alone, ' +
    'each rectangle the composition\'s, the plates by their groups\' places: plate:1 and plate:2 where the ' +
    'layout\'s first group draws no card; before a placement neither has a rectangle', () => {
    const {standIn, calls} = layerStandInFor(LAYOUT_WITH_NO_CARD_FIRST);
    const composition = cockpitComposition({
        workArea: FULL_HD_WORK_AREA, groups: LAYOUT_WITH_NO_CARD_FIRST, sizes: DEFAULT_COCKPIT_LENGTHS.sheet,
        sessionsColumnCount: 2,
    });
    const beforeAnyPlacement = {tiles: standIn.tileRects(), plates: standIn.plateRects()};
    const cockpitMonitorIndex = 3;
    const placementCalls = layerCallsOf(calls,
        () => standIn.placeComposition(cockpitMonitorIndex, composition, DEFAULT_COCKPIT_LENGTHS));
    const rectangleOf = ({x, y, width, height}) => ({x, y, width, height});
    const partPlacements = (partId, part) =>
        [`${partId} at ${part.x},${part.y}`, `${partId} ${part.width}x${part.height}`];
    assertEqual({
        beforeAnyPlacement,
        placementCalls,
        monitorIndex: standIn._monitorIndex,
        tileRects: standIn.tileRects(),
        plateRects: standIn.plateRects(),
        isAnyPlateAmongTheTiles: standIn.tileRects().some(({cardId}) => cardId.startsWith('plate:')),
    }, {
        beforeAnyPlacement: {tiles: [], plates: []},
        placementCalls: [
            ...composition.tiles.flatMap(tile => partPlacements(tile.cardId, tile)),
            ...composition.plates.flatMap(plate => partPlacements(`plate:${plate.groupIndex}`, plate)),
        ],
        monitorIndex: cockpitMonitorIndex,
        tileRects: ['system', 'apps', 'sessions'].map(cardId =>
            ({cardId, rect: rectangleOf(composition.tiles.find(tile => tile.cardId === cardId))})),
        plateRects: [1, 2].map(groupIndex => ({
            plateId: `plate:${groupIndex}`,
            rect: rectangleOf(composition.plates.find(plate => plate.groupIndex === groupIndex)),
        })),
        isAnyPlateAmongTheTiles: false,
    });
});

test('cockpitLayer.js, its own methods on a stand-in: a placement already made is not made again. Asked once ' +
    'more for the same monitor, the very composition and lengths of the same values in new objects (a read again ' +
    'that measured the same), the layer touches no part; a length that changed, a composition computed again, ' +
    'another monitor and a new layout each place every part once more; and after a placement in which one part ' +
    'could not be laid out, the one made before it is made again when asked', () => {
    const {standIn, calls} = layerStandInFor(TEMPLATE_GROUPS);
    const compositionNow = () => cockpitComposition({
        workArea: FULL_HD_WORK_AREA, groups: TEMPLATE_GROUPS, sizes: DEFAULT_COCKPIT_LENGTHS.sheet,
        sessionsColumnCount: 2,
    });
    const composition = compositionNow();
    const partCount = composition.tiles.length + composition.plates.length;
    const callsOfEveryPartPlaced = 2 * partCount;
    const lengthsReadAgainTheSame = JSON.parse(JSON.stringify(DEFAULT_COCKPIT_LENGTHS));
    const lengthsWithAWiderCountSlot = {
        ...DEFAULT_COCKPIT_LENGTHS, countSlotWidthPx: DEFAULT_COCKPIT_LENGTHS.countSlotWidthPx + 1,
    };
    const callCountOf = (monitorIndex, askedComposition, lengths) =>
        layerCallsOf(calls, () => standIn.placeComposition(monitorIndex, askedComposition, lengths)).length;
    const first = callCountOf(0, composition, DEFAULT_COCKPIT_LENGTHS);
    const theSameAgain = callCountOf(0, composition, DEFAULT_COCKPIT_LENGTHS);
    const lengthsReadAgain = callCountOf(0, composition, lengthsReadAgainTheSame);
    const aLengthChanged = callCountOf(0, composition, lengthsWithAWiderCountSlot);
    const composedAgain = callCountOf(0, compositionNow(), lengthsWithAWiderCountSlot);
    const anotherMonitor = callCountOf(1, standIn._placedComposition, lengthsWithAWiderCountSlot);
    const afterTheMonitor = callCountOf(1, standIn._placedComposition, lengthsWithAWiderCountSlot);
    // What setLayout does to the placement before it builds a layout's parts.
    const placedBeforeTheNewLayout = standIn._placedComposition;
    standIn._placedComposition = null;
    standIn._madePlacement = null;
    const afterANewLayout = callCountOf(1, placedBeforeTheNewLayout, lengthsWithAWiderCountSlot);
    const lastTile = standIn._partsById.get(composition.tiles.at(-1).cardId);
    const setLayoutOfTheLastTile = lastTile.setLayout;
    lastTile.setLayout = () => {
        throw new Error('a tile that cannot be laid out');
    };
    standIn.placeComposition(1, placedBeforeTheNewLayout, DEFAULT_COCKPIT_LENGTHS);
    lastTile.setLayout = setLayoutOfTheLastTile;
    const theOneMadeBeforeAPartCouldNotBeLaidOut =
        callCountOf(1, placedBeforeTheNewLayout, lengthsWithAWiderCountSlot);
    assertEqual({
        first, theSameAgain, lengthsReadAgain, aLengthChanged, composedAgain, anotherMonitor, afterTheMonitor,
        afterANewLayout, theOneMadeBeforeAPartCouldNotBeLaidOut,
    }, {
        first: callsOfEveryPartPlaced, theSameAgain: 0, lengthsReadAgain: 0, aLengthChanged: callsOfEveryPartPlaced,
        composedAgain: callsOfEveryPartPlaced, anotherMonitor: callsOfEveryPartPlaced, afterTheMonitor: 0,
        afterANewLayout: callsOfEveryPartPlaced, theOneMadeBeforeAPartCouldNotBeLaidOut: callsOfEveryPartPlaced,
    });
});

test('cockpitLayer.js, its own methods on a stand-in: a tile whose layout throws at a placement (its latest ' +
    'render, drawn at once, on data it cannot draw) takes nothing else down. Nothing is thrown to the extension, ' +
    'so the layer stands; every other tile and every plate is laid out; the failure is one line under that ' +
    'part\'s own context, which names it; the rectangles the cover check reads are the composition\'s; and the ' +
    'placement is not ' +
    'taken as made, so asking for it again lays every part out, the failed one too once it can be', () => {
    const {standIn, calls, loggedFailures} = layerStandInFor(TEMPLATE_GROUPS);
    const composition = cockpitComposition({
        workArea: FULL_HD_WORK_AREA, groups: TEMPLATE_GROUPS, sizes: DEFAULT_COCKPIT_LENGTHS.sheet,
        sessionsColumnCount: 2,
    });
    const failingCardId = 'connections';
    const failingTile = standIn._partsById.get(failingCardId);
    const setLayoutOfTheFailingTile = failingTile.setLayout;
    failingTile.setLayout = () => {
        throw new Error('a render that cannot draw its data');
    };
    let hasThrown = false;
    let callsWhileFailing = [];
    try {
        callsWhileFailing =
            layerCallsOf(calls, () => standIn.placeComposition(0, composition, DEFAULT_COCKPIT_LENGTHS));
    } catch (_error) {
        hasThrown = true;
    }
    const partIds = [
        ...composition.tiles.map(tile => tile.cardId), ...composition.plates.map(plate => `plate:${plate.groupIndex}`),
    ];
    // A recording part writes its layout as "<part> <width>x<height>" and its move as "<part> at <x>,<y>".
    const isSizeHandedTo = (partCalls, partId) =>
        partCalls.some(call => new RegExp(`^${partId} \\d+x\\d+$`).test(call));
    const whileFailing = {
        hasThrown,
        partsLaidOut: partIds.filter(partId => isSizeHandedTo(callsWhileFailing, partId)),
        partsMoved: partIds.filter(partId => callsWhileFailing.some(call => call.startsWith(`${partId} at `))),
        failuresLogged: loggedFailures.map(({key}) => key),
        isTheErrorInTheLine: loggedFailures.every(({line}) => line.includes('a render that cannot draw its data')),
        tileRectIds: standIn.tileRects().map(({cardId}) => cardId),
        isPlacementTakenAsMade: standIn._madePlacement !== null,
    };
    failingTile.setLayout = setLayoutOfTheFailingTile;
    const callsOnceItCanBeLaidOut =
        layerCallsOf(calls, () => standIn.placeComposition(0, composition, DEFAULT_COCKPIT_LENGTHS));
    const callsAskedOnceMore =
        layerCallsOf(calls, () => standIn.placeComposition(0, composition, DEFAULT_COCKPIT_LENGTHS));
    assertEqual({
        whileFailing,
        laidOutOnceItCan: partIds.filter(partId => isSizeHandedTo(callsOnceItCanBeLaidOut, partId)),
        isPlacementMadeThen: standIn._madePlacement !== null,
        callsAskedOnceMore,
        failuresLoggedInAll: loggedFailures.length,
    }, {
        whileFailing: {
            hasThrown: false,
            partsLaidOut: partIds.filter(partId => partId !== failingCardId),
            partsMoved: partIds,
            failuresLogged: [`cockpit layer could not lay out its part ${failingCardId} at a placement`],
            isTheErrorInTheLine: true,
            tileRectIds: composition.tiles.map(tile => tile.cardId),
            isPlacementTakenAsMade: false,
        },
        laidOutOnceItCan: partIds,
        isPlacementMadeThen: true,
        callsAskedOnceMore: [],
        failuresLoggedInAll: 1,
    });
});

test('cockpitLayer.js, its own methods on a stand-in, with the error log\'s own limiter: a part that cannot be ' +
    'laid out at a placement is written to the journal though another part\'s failed draw was written a moment ' +
    'before, and though a second part fails at the same placement: each line names its part, and is under a key ' +
    'of that part\'s own. Asked again within the limiter\'s interval, the same parts write nothing more', () => {
    const {standIn} = layerStandInFor(TEMPLATE_GROUPS);
    const writtenLines = [];
    standIn._errorLog = new RateLimitedLogger({nowUsec: () => 0, write: line => writtenLines.push(line)});
    const composition = cockpitComposition({
        workArea: FULL_HD_WORK_AREA, groups: TEMPLATE_GROUPS, sizes: DEFAULT_COCKPIT_LENGTHS.sheet,
        sessionsColumnCount: 2,
    });
    const throwAtLayout = partId => {
        standIn._partsById.get(partId).setLayout = () => {
            throw new Error(`${partId} cannot be laid out`);
        };
    };
    // A render that throws on its data writes the draws' line first, as at a Sample before the placement.
    standIn._guardPartDraw(() => {
        throw new Error('connections cannot draw its data');
    });
    const linesAfterTheDraw = writtenLines.length;
    throwAtLayout('sessions');
    throwAtLayout('plate:0');
    standIn.placeComposition(0, composition, DEFAULT_COCKPIT_LENGTHS);
    const linesOfThePlacement = writtenLines.slice(linesAfterTheDraw);
    standIn.placeComposition(0, composition, DEFAULT_COCKPIT_LENGTHS);
    assertEqual({
        linesAfterTheDraw,
        // Each line is its context, the error's message, then the stack on the lines after.
        linesOfThePlacement: linesOfThePlacement.map(line => line.split('\n')[0]),
        linesAfterItWasAskedAgain: writtenLines.length,
        isPlacementTakenAsMade: standIn._madePlacement !== null,
    }, {
        linesAfterTheDraw: 1,
        linesOfThePlacement: [
            'resource-pulse: cockpit layer could not lay out its part sessions at a placement: ' +
                'sessions cannot be laid out',
            'resource-pulse: cockpit layer could not lay out its part plate:0 at a placement: ' +
                'plate:0 cannot be laid out',
        ],
        linesAfterItWasAskedAgain: 3,
        isPlacementTakenAsMade: false,
    });
});

test('cockpitLayer.js, its own methods on a stand-in: the plates keep their ids through a layout change that keeps ' +
    'each group\'s place (a caption changed, a card added), so the template\'s are plate:0 and plate:1 before and ' +
    'after; and a new layout has no rectangle until it is placed', () => {
    const withACardAndACaptionChanged = TEMPLATE_GROUPS.map((group, groupIndex) =>
        groupIndex === 1 ? {...group, caption: 'Another caption', cards: [...group.cards, 'weather']} : group);
    const plateIdsPlacedFor = groups => {
        const {standIn} = layerStandInFor(groups);
        const composition = cockpitComposition({
            workArea: FULL_HD_WORK_AREA, groups, sizes: DEFAULT_COCKPIT_LENGTHS.sheet, sessionsColumnCount: 2,
        });
        standIn.placeComposition(0, composition, DEFAULT_COCKPIT_LENGTHS);
        const plateIds = standIn.plateRects().map(({plateId}) => plateId);
        // What setLayout does to the placement before it builds a layout's parts.
        standIn._placedComposition = null;
        standIn._madePlacement = null;
        return {plateIds, afterANewLayout: [standIn.tileRects(), standIn.plateRects()]};
    };
    const placedAndForgotten = {plateIds: ['plate:0', 'plate:1'], afterANewLayout: [[], []]};
    assertEqual({
        template: plateIdsPlacedFor(TEMPLATE_GROUPS), changed: plateIdsPlacedFor(withACardAndACaptionChanged),
    }, {template: placedAndForgotten, changed: placedAndForgotten});
});

test('cockpitLayer.js, its own methods on a stand-in: building a layout\'s plates destroys and forgets the old ' +
    'ones first, their frozen marks with them; each new plate is told what is lit and given the layer\'s ' +
    'interactivity before it is added, and frozen by nothing of its group\'s: the cover check every layout change ' +
    'ends with freezes it by its own cover', () => {
    const groups = layoutOf(['system', 'apps', 'connections'], ['sessions']);
    const {standIn, calls} = layerStandInFor(groups);
    /** The plate the layer makes: named by its group's caption, recording as any part. */
    class RecordingPlate {
        constructor({plateCaptions}) {
            this.partName = plateCaptions.groupCaption;
            Object.assign(this, recordingLayerPart(this.partName, calls));
        }
    }
    standIn._rebuildPlates = compiledLayerMethod('_rebuildPlates(plates) {', ['plates']);
    standIn._addPlate = compiledLayerMethod('_addPlate(layerPlate, plateIndex) {', ['layerPlate', 'plateIndex'],
        {CockpitCaptionPlate: RecordingPlate});
    // The Sessions tile and its group's old plate are frozen, as under a window; something is lit.
    standIn._frozenPartIds = new Set(['sessions', 'plate:1']);
    standIn._lights = {name: 'what is lit'};
    const rebuildCalls = layerCallsOf(calls, () => standIn._rebuildPlates(cockpitLayerPartsOf(groups).plates));
    assertEqual({
        rebuildCalls,
        frozenAfter: [...standIn._frozenPartIds],
        heldAfter: [standIn._plates.map(plate => plate.plateId), [...standIn._partsById.keys()]],
    }, {
        rebuildCalls: [
            'plate:0 destroy', 'plate:1 destroy',
            'G0 setLights what is lit', 'G0 setInteractive false', 'G0 added',
            'G1 setLights what is lit', 'G1 setInteractive false', 'G1 added',
        ],
        frozenAfter: ['sessions'],
        heldAfter: [['plate:0', 'plate:1'], ['system', 'apps', 'connections', 'sessions', 'plate:0', 'plate:1']],
    });
});

/** One static import of a module: what it binds (a default, a namespace or named imports) and its module. */
const IMPORT_BINDING_PATTERN = /^import\s+([^;]*?)\s+from\s+'([^']+)';\n/gm;
/** The extension's modules plain gjs loads as they are: lib/'s, which import nothing of the Shell's. */
const PURE_MODULE_SPECIFIER_PREFIX = './lib/';
/** The wall clock the built layer reads, in microseconds. */
const LAYER_WORLD_REAL_TIME_USEC = 1_794_000_000_000_000;
/** The ids the stand-in clients give the layer's two listeners. */
const COCKPIT_LISTENER_ID = 7;
const SNAPSHOT_LISTENER_ID = 9;

/**
 * The bindings of a module's static imports: the names each statement binds, and the module it names.
 *
 * @param {string} sourceText - The module's text.
 * @returns {Array<{names: string[], specifier: string}>} One entry per import statement.
 */
function importBindingsOf(sourceText) {
    return [...sourceText.matchAll(IMPORT_BINDING_PATTERN)].map(([, importClause, specifier]) => {
        const namedImports = importClause.match(/^\{([^}]*)\}$/);
        const names = namedImports === null
            ? [importClause.replace(/^\*\s+as\s+/, '')]
            : namedImports[1].split(IMPORT_NAME_SEPARATOR).map(name => name.trim()).filter(name => name !== '');
        return {names, specifier};
    });
}

/**
 * cockpitLayer.js's class as plain gjs can build it: the file's own text with its import statements taken out and
 * each name they bound handed in instead, so the constructor and every method run as written. A name imported from
 * lib/ is that module's own; any other (GObject, St, Main and the Shell glue's classes) is the stand-in given, and
 * one with no stand-in is refused by name. With GObject.registerClass handing the class back and St.Widget a class
 * whose constructor calls _init, `new` runs the layer's _init as the Shell's does.
 *
 * @param {Object<string, *>} standIns - What stands for each name the file imports from outside lib/.
 * @returns {Promise<Function>} The CockpitLayer class.
 */
async function cockpitLayerClassOn(standIns) {
    const sourceText = readExtensionFile(LAYER_SOURCE_FILE);
    const boundNames = await Promise.all(importBindingsOf(sourceText).map(async ({names, specifier}) => {
        if (specifier.startsWith(PURE_MODULE_SPECIFIER_PREFIX)) {
            const moduleUri = GLib.uri_resolve_relative(EXTENSION_DIRECTORY_URI, specifier, GLib.UriFlags.NONE);
            const pureModule = await import(moduleUri);
            return names.map(name => [name, pureModule[name]]);
        }
        const namesWithNoStandIn = names.filter(name => !(name in standIns));
        if (namesWithNoStandIn.length > 0)
            throw new Error(`cockpitLayer.js imports ${namesWithNoStandIn.join(', ')} from ${specifier}: no stand-in`);
        return names.map(name => [name, standIns[name]]);
    }));
    const scope = Object.fromEntries(boundNames.flat());
    const classSource = sourceText.replace(IMPORT_BINDING_PATTERN, '')
        .replace('export const CockpitLayer', 'const CockpitLayer');
    if (/^import\b/m.test(classSource))
        throw new Error('cockpitLayer.js has an import statement of a shape this reading does not know');
    const scopeNames = Object.keys(scope);
    // The layer's own module, read from this repository's file and bound to the stand-ins' names.
    // eslint-disable-next-line no-new-func
    const makeClass = new Function(...scopeNames, `${classSource}\nreturn CockpitLayer;`);
    return makeClass(...scopeNames.map(name => scope[name]));
}

/** A tile or a plate of the built layer: it records what it is told, and keeps what it was made and laid out with. */
class RecordingBuiltPart {
    /**
     * @param {string} partName - What each record names it by.
     * @param {string[]} calls - Where every part's calls are recorded, in order.
     * @param {object} madeWith - What its maker handed it.
     */
    constructor(partName, calls, madeWith) {
        this.partName = partName;
        this.madeWith = madeWith;
        this.layout = null;
        this.position = null;
        // What it was last handed to draw and to light, for the rows that read more than the record of the calls.
        this.lastUpdateArguments = null;
        this.lastLights = undefined;
        this.recordedCalls = calls;
        calls.push(`${partName} made`);
    }

    setInteractive(isInteractive) {
        this.recordedCalls.push(`${this.partName} interactive ${isInteractive}`);
    }

    showAgentsWorkingCount(workingCount) {
        this.recordedCalls.push(`${this.partName} told ${workingCount} working`);
    }

    update(...updateArguments) {
        this.lastUpdateArguments = updateArguments;
        this.recordedCalls.push(`${this.partName} updated`);
    }

    setFrozen(isFrozen) {
        this.recordedCalls.push(`${this.partName} ${isFrozen ? 'frozen' : 'shown'}`);
    }

    repaintFrozen() {
        this.recordedCalls.push(`${this.partName} repainted frozen`);
    }

    set_position(x, y) {
        this.position = {x, y};
    }

    setLayout(layout) {
        this.layout = layout;
        this.recordedCalls.push(`${this.partName} laid out`);
    }

    setLights(lights) {
        this.lastLights = lights;
        this.recordedCalls.push(`${this.partName} told what is lit: ${lights?.name ?? 'nothing known'}`);
    }

    destroy() {
        this.recordedCalls.push(`${this.partName} destroyed`);
    }
}

/**
 * Everything the layer is built on under plain gjs: its class (cockpitLayerClassOn) on recording stand-ins for the
 * Shell, the tooltip, the pacing, the "+N more" menu, the tiles and the plate, and the options a layer is made with,
 * whose clients and error log record too.
 *
 * @param {object} layout - The layout the cockpit client holds.
 * @param {object} [options] - What differs from a build that succeeds.
 * @param {string|null} [options.tileNameThatCannotBeMade] - A tile whose constructor throws; none unless given.
 * @param {object|null} [options.checksSource] - What the layer's checksSourceNow gives: a stand-in for the checks
 *     queue's source (cockpitChecksSource.js), whose fields a row changes between steps; none unless given.
 * @returns {Promise<{CockpitLayer: Function, layerOptions: object, calls: string[],
 *     loggedFailureContexts: string[]}>} The class, the options to make a layer with, what every stand-in was
 *     told, in order, and the context of each failure the layer logged.
 */
async function cockpitLayerWorld(layout, {tileNameThatCannotBeMade = null, checksSource = null} = {}) {
    const calls = [];
    const loggedFailureContexts = [];
    /** St.Widget as GObject builds one: `new` calls _init, and the actor records its children and its destroy. */
    class RecordingWidget {
        constructor(...initArguments) {
            this.children = [];
            this.destroyHandlers = [];
            this.isDestroyed = false;
            this._init(...initArguments);
        }

        _init(properties) {
            this.initProperties = properties;
        }

        connect(signalName, handler) {
            if (signalName === 'destroy')
                this.destroyHandlers.push(handler);
        }

        add_child(child) {
            this.children.push(child);
            calls.push(`${child.partName} added`);
        }

        destroy() {
            if (this.isDestroyed)
                return;
            this.isDestroyed = true;
            this.destroyHandlers.forEach(handler => handler());
        }
    }
    const tileClassNamed = tileName => class extends RecordingBuiltPart {
        constructor(madeWith) {
            if (tileName === tileNameThatCannotBeMade)
                throw new Error(`no ${tileName} tile`);
            super(tileName, calls, madeWith);
        }
    };
    /** The plate: named by its group's caption, since it is not told its id. */
    class RecordingPlate extends RecordingBuiltPart {
        constructor(madeWith) {
            super(`plate ${madeWith.plateCaptions.groupCaption}`, calls, madeWith);
        }
    }
    /** The pacing: it keeps what it was made with, and records what it is told. */
    class RecordingPacing {
        constructor(madeWith) {
            this.madeWith = madeWith;
            calls.push(`pacing made for ${madeWith.surfaceName}`);
        }

        onSample() {
            calls.push('pacing told a Sample');
        }

        destroy() {
            calls.push('pacing destroyed');
        }
    }
    /** The tooltip the layer makes and its tiles share. */
    class RecordingTooltip {
        constructor() {
            calls.push('tooltip made');
        }

        destroy() {
            calls.push('tooltip destroyed');
        }
    }
    /** The layer's one "+N more" menu: it holds none open here, and records each time it is told to go. */
    class RecordingMoreMenu {
        destroy() {
            calls.push('"+N more" menu destroyed');
        }
    }
    const backgroundGroup = {add_child: () => calls.push('layer added to the background group')};
    const CockpitLayer = await cockpitLayerClassOn({
        GObject: {registerClass: registeredClass => registeredClass}, St: {Widget: RecordingWidget},
        Main: {layoutManager: {_backgroundGroup: backgroundGroup}},
        CockpitCaptionPlate: RecordingPlate, CockpitSourcePacing: RecordingPacing, CockpitTooltip: RecordingTooltip,
        MonitorTile: tileClassNamed('monitor'), HeaviestTile: tileClassNamed('Heaviest'),
        ConnectionsTile: tileClassNamed('Connections'), SessionsTile: tileClassNamed('Sessions'),
        ChecksTile: tileClassNamed('checks'), MoreMenu: RecordingMoreMenu,
        GLib: {get_real_time: () => LAYER_WORLD_REAL_TIME_USEC},
        drawCockpitDataCard: ({card}) => calls.push(`${card.partName} drawn from the cockpit client`),
        openResourcesApp: () => calls.push('Resources opened'),
        goToGroup: () => calls.push('an app gone to'), hasWindowOfGroup: () => Promise.resolve(false),
    });
    const layerOptions = {
        cockpitClient: {
            layout,
            addListener: () => {
                calls.push('cockpit listener added');
                return COCKPIT_LISTENER_ID;
            },
            removeListener: listenerId => calls.push(`cockpit listener ${listenerId} removed`),
        },
        pulseClient: {
            latestSnapshot: null, lastGoodClockLabel: null,
            addListener: () => {
                calls.push('snapshot listener added');
                return SNAPSHOT_LISTENER_ID;
            },
            removeListener: listenerId => calls.push(`snapshot listener ${listenerId} removed`),
        },
        agentsRecorder: {name: 'the recorder'},
        errorLog: {log: (_line, context) => loggedFailureContexts.push(context)},
        onSessionActivated() {}, onWaitingActivated() {}, captionTooltipLinesNow: () => [],
        sessionsSidePaddingPx: 20, layout, checksSourceNow: () => checksSource,
    };
    return {CockpitLayer, layerOptions, calls, loggedFailureContexts};
}

test('cockpitLayer.js, built whole on stand-ins: making the layer runs _init on one object: the pacing and the ' +
    'tooltip are made, the layer joins the background group, and the layout\'s parts are built and drawn before ' +
    'either client is listened to: each tile made, added and given the layer\'s interactivity (the monitor the ' +
    'count too), each plate made, told what is lit, given the layer\'s interactivity and only then added (frozen by ' +
    'nothing of its group\'s), and each tile drawn ' +
    'from the clients; _init leaves the parts in one map by id, the tiles\' ids in the layout\'s order, the plates ' +
    'held, a set of the frozen ids, no pointer, nothing lit and no count, and the object has no field that _init ' +
    'does not set', async () => {
    const {CockpitLayer, layerOptions, calls, loggedFailureContexts} = await cockpitLayerWorld(TEMPLATE_LAYOUT);
    const layer = new CockpitLayer(layerOptions);
    const initFieldNames = [...new Set([...layerMethodBody('_init({').matchAll(/^\s*this\.(_\w+) = /gm)]
        .map(([, fieldName]) => fieldName))];
    const fieldNamesOfTheLayer = Object.keys(layer).filter(propertyName => propertyName.startsWith('_'));
    assertEqual({
        calls,
        loggedFailureContexts,
        initProperties: layer.initProperties,
        fields: {
            isAMapOfTheParts: layer._partsById instanceof Map, partIds: [...layer._partsById.keys()],
            tileCardIds: layer._tileCardIds, plateIds: layer._plates.map(({plateId}) => plateId),
            isASetOfTheFrozen: layer._frozenPartIds instanceof Set, frozenPartCount: layer._frozenPartIds.size,
            isInteractive: layer._isInteractive, lights: layer._lights, agentsWorkingCount: layer._agentsWorkingCount,
        },
        fieldsThatInitDoesNotSet: fieldNamesOfTheLayer.filter(fieldName => !initFieldNames.includes(fieldName)),
        initFieldsTheLayerLacks: initFieldNames.filter(fieldName => !fieldNamesOfTheLayer.includes(fieldName)),
        initFieldCountIsRead: initFieldNames.length > 10,
        asRead: {
            isItsClientsLayout: layer.layout === TEMPLATE_LAYOUT, drawnCardIds: layer.drawnCardIds,
            monitorIndex: layer.monitorIndex, tileRects: layer.tileRects(), plateRects: layer.plateRects(),
        },
    }, {
        calls: [
            'pacing made for the cockpit layer', 'tooltip made', 'layer added to the background group',
            'monitor made', 'monitor added', 'monitor interactive false', 'monitor told null working',
            'Heaviest made', 'Heaviest added', 'Heaviest interactive false',
            'Connections made', 'Connections added', 'Connections interactive false',
            'Sessions made', 'Sessions added', 'Sessions interactive false',
            'plate MACHINE made', 'plate MACHINE told what is lit: nothing known',
            'plate MACHINE interactive false', 'plate MACHINE added',
            'plate AGENTS made', 'plate AGENTS told what is lit: nothing known',
            'plate AGENTS interactive false', 'plate AGENTS added',
            'monitor updated', 'Heaviest updated', 'Connections drawn from the cockpit client',
            'Sessions drawn from the cockpit client',
            'cockpit listener added', 'snapshot listener added',
        ],
        loggedFailureContexts: [],
        initProperties: {style_class: 'rp-cockpit-layer', reactive: false},
        fields: {
            isAMapOfTheParts: true, partIds: ['system', 'apps', 'connections', 'sessions', 'plate:0', 'plate:1'],
            tileCardIds: ['system', 'apps', 'connections', 'sessions'], plateIds: ['plate:0', 'plate:1'],
            isASetOfTheFrozen: true, frozenPartCount: 0,
            isInteractive: false, lights: null, agentsWorkingCount: null,
        },
        fieldsThatInitDoesNotSet: [],
        initFieldsTheLayerLacks: [],
        initFieldCountIsRead: true,
        asRead: {
            isItsClientsLayout: true, drawnCardIds: ['system', 'apps', 'connections', 'sessions'],
            monitorIndex: null, tileRects: [], plateRects: [],
        },
    });
});

/**
 * A composition of a layout on a full HD work area at the default lengths, as the extension hands the layer one.
 *
 * @param {object[]} groups - The layout's groups.
 * @returns {object} The composition.
 */
function fullHdCompositionOf(groups) {
    return cockpitComposition({
        workArea: FULL_HD_WORK_AREA, groups, sizes: DEFAULT_COCKPIT_LENGTHS.sheet, sessionsColumnCount: 2,
    });
}

test('cockpitLayer.js, built whole on stand-ins: a placement puts each tile and each plate at its rectangle and ' +
    'hands it what the layout rules give for the composition and the lengths (lib/cockpitLayerParts.js), the ' +
    'monitor its agents track only beside a Sessions tile; a new layout forgets the placement made, so the layer ' +
    'has no rectangle to give and the placement it had made is made again when asked; it keeps the tiles the ' +
    'layout still names, never made again, destroys the one it no longer names, and builds the plates anew, a ' +
    'plate whose group is wholly frozen frozen before it is added', async () => {
    const {CockpitLayer, layerOptions, calls, loggedFailureContexts} = await cockpitLayerWorld(TEMPLATE_LAYOUT);
    const layer = new CockpitLayer(layerOptions);
    const callsOf = step => layerCallsOf(calls, step);
    const partsHandedOtherwise = composition => {
        const hasSessionsTile = composition.sessions !== null;
        const expectedByPartId = [
            ...composition.tiles.map(tile => [tile.cardId, {x: tile.x, y: tile.y},
                cockpitTileLayout({tile, lengths: DEFAULT_COCKPIT_LENGTHS, hasSessionsTile})]),
            ...composition.plates.map(plate => [cockpitPlateId(plate.groupIndex), {x: plate.x, y: plate.y},
                cockpitPlateLayout({plate, lengths: DEFAULT_COCKPIT_LENGTHS})]),
        ];
        return expectedByPartId.filter(([partId, position, layout]) => {
            const part = layer._partsById.get(partId);
            return !isSameAsJson(part.position, position) || !isSameAsJson(part.layout, layout);
        }).map(([partId]) => partId);
    };
    const templateComposition = fullHdCompositionOf(TEMPLATE_GROUPS);
    const placement = callsOf(() => layer.placeComposition(0, templateComposition, DEFAULT_COCKPIT_LENGTHS));
    const afterThePlacement = {
        partsHandedOtherwise: partsHandedOtherwise(templateComposition),
        monitorHasAgentsTrack: layer._partsById.get('system').layout.hasAgentsTrack,
        tileRectCount: layer.tileRects().length, plateRectCount: layer.plateRects().length,
        theSameAgain: callsOf(() => layer.placeComposition(0, templateComposition, DEFAULT_COCKPIT_LENGTHS)),
    };
    const theSameLayoutAgain = callsOf(() => layer.setLayout(TEMPLATE_LAYOUT));
    const afterTheSameLayoutAgain = {
        tileRects: layer.tileRects(), plateRects: layer.plateRects(),
        placementMadeAgain: callsOf(() => layer.placeComposition(0, templateComposition, DEFAULT_COCKPIT_LENGTHS)),
    };
    const sessionsFrozen = callsOf(() => layer.setPartFrozen('sessions', true));
    const monitorTile = layer._partsById.get('system');
    const groupsWithoutConnections = layoutOf(['system', 'apps'], ['sessions']);
    const layoutWithoutConnections = callsOf(() => layer.setLayout({monitor: null, groups: groupsWithoutConnections}));
    const afterTheNewLayout = {
        drawnCardIds: layer.drawnCardIds, partIds: [...layer._partsById.keys()],
        frozenPartIds: [...layer._frozenPartIds], isTheMonitorKept: layer._partsById.get('system') === monitorTile,
        tileRects: layer.tileRects(),
    };
    const groupsWithoutSessions = layoutOf(['system', 'apps']);
    layer.setLayout({monitor: null, groups: groupsWithoutSessions});
    const compositionWithoutSessions = fullHdCompositionOf(groupsWithoutSessions);
    layer.placeComposition(0, compositionWithoutSessions, DEFAULT_COCKPIT_LENGTHS);
    const everyPartLaidOut = ['monitor', 'Heaviest', 'Connections', 'Sessions', 'plate MACHINE', 'plate AGENTS']
        .map(partName => `${partName} laid out`);
    assertEqual({
        placement, afterThePlacement, theSameLayoutAgain, afterTheSameLayoutAgain, sessionsFrozen,
        layoutWithoutConnections, afterTheNewLayout,
        withoutASessionsTile: {
            partsHandedOtherwise: partsHandedOtherwise(compositionWithoutSessions),
            monitorHasAgentsTrack: monitorTile.layout.hasAgentsTrack,
        },
        loggedFailureContexts,
    }, {
        placement: everyPartLaidOut,
        afterThePlacement: {
            partsHandedOtherwise: [], monitorHasAgentsTrack: true, tileRectCount: 4, plateRectCount: 2,
            theSameAgain: [],
        },
        // The tiles are kept and drawn again; the plates are destroyed and built anew.
        theSameLayoutAgain: [
            'plate MACHINE destroyed', 'plate AGENTS destroyed',
            'plate MACHINE made', 'plate MACHINE told what is lit: nothing known',
            'plate MACHINE interactive false', 'plate MACHINE added',
            'plate AGENTS made', 'plate AGENTS told what is lit: nothing known',
            'plate AGENTS interactive false', 'plate AGENTS added',
            'monitor updated', 'Heaviest updated', 'Connections drawn from the cockpit client',
            'Sessions drawn from the cockpit client',
        ],
        afterTheSameLayoutAgain: {tileRects: [], plateRects: [], placementMadeAgain: everyPartLaidOut},
        sessionsFrozen: ['Sessions frozen'],
        layoutWithoutConnections: [
            'Connections destroyed', 'plate MACHINE destroyed', 'plate AGENTS destroyed',
            'plate G0 made', 'plate G0 told what is lit: nothing known', 'plate G0 interactive false',
            'plate G0 added',
            'plate G1 made', 'plate G1 told what is lit: nothing known', 'plate G1 interactive false',
            'plate G1 added',
            'monitor updated', 'Heaviest updated', 'Sessions drawn from the cockpit client',
        ],
        afterTheNewLayout: {
            drawnCardIds: ['system', 'apps', 'sessions'], partIds: ['system', 'apps', 'sessions', 'plate:0', 'plate:1'],
            frozenPartIds: ['sessions'], isTheMonitorKept: true, tileRects: [],
        },
        withoutASessionsTile: {partsHandedOtherwise: [], monitorHasAgentsTrack: false},
        loggedFailureContexts: [],
    });
});

test('cockpitLayer.js, built whole on stand-ins: destroying the layer destroys the "+N more" menu, removes both ' +
    'client listeners and destroys the pacing before any part, then every tile, every plate and last the tooltip, ' +
    'and the layer then holds no ' +
    'part; a build whose tile cannot be made destroys what was built the same way, with no listener to remove, ' +
    'and throws the tile\'s error on', async () => {
    const built = await cockpitLayerWorld(TEMPLATE_LAYOUT);
    const layer = new built.CockpitLayer(built.layerOptions);
    const destroyCalls = layerCallsOf(built.calls, () => layer.destroy());
    const failing = await cockpitLayerWorld(TEMPLATE_LAYOUT, {tileNameThatCannotBeMade: 'Sessions'});
    let buildError = null;
    try {
        // eslint-disable-next-line no-new
        new failing.CockpitLayer(failing.layerOptions);
    } catch (error) {
        buildError = error.message;
    }
    assertEqual({
        destroyCalls,
        heldAfter: {
            partCount: layer._partsById.size, tileCardIds: layer._tileCardIds, plateCount: layer._plates.length,
            frozenPartCount: layer._frozenPartIds.size, tileRects: layer.tileRects(),
        },
        loggedFailureContexts: built.loggedFailureContexts,
        buildError,
        failedBuildCalls: failing.calls,
        failedBuildLoggedFailureContexts: failing.loggedFailureContexts,
    }, {
        destroyCalls: [
            '"+N more" menu destroyed',
            `cockpit listener ${COCKPIT_LISTENER_ID} removed`, `snapshot listener ${SNAPSHOT_LISTENER_ID} removed`,
            'pacing destroyed', 'monitor destroyed', 'Heaviest destroyed', 'Connections destroyed',
            'Sessions destroyed', 'plate MACHINE destroyed', 'plate AGENTS destroyed', 'tooltip destroyed',
        ],
        heldAfter: {partCount: 0, tileCardIds: [], plateCount: 0, frozenPartCount: 0, tileRects: []},
        loggedFailureContexts: [],
        buildError: 'no Sessions tile',
        failedBuildCalls: [
            'pacing made for the cockpit layer', 'tooltip made', 'layer added to the background group',
            'monitor made', 'monitor added', 'monitor interactive false', 'monitor told null working',
            'Heaviest made', 'Heaviest added', 'Heaviest interactive false',
            'Connections made', 'Connections added', 'Connections interactive false',
            '"+N more" menu destroyed',
            'pacing destroyed', 'monitor destroyed', 'Heaviest destroyed', 'Connections destroyed',
            'tooltip destroyed',
        ],
        failedBuildLoggedFailureContexts: [],
    });
});

/** A layout that names the checks queue's tile after Connections in the machine group. */
const CHECKS_IN_THE_MACHINE_GROUP_LAYOUT = Object.freeze({monitor: null, groups: CHECKS_LAYOUTS.inTheMachineGroup});
/** A queue nothing has moved for twelve minutes, checks waiting: held long enough to be amber. */
const CHECKS_HELD_TWELVE_MINUTES = makeChecks({
    running: [], hold: {sinceUsec: minutesAgoUsec(12), waitsOn: 'memory', reason: 'memory: needs 10240 MiB available'},
});
/** A queue with a check running. */
const CHECKS_RUNNING = makeChecks();
/** A 1366 x 768 screen's work area under its top bar: too low for the checks tile in the machine group. */
const LAPTOP_1366_WORK_AREA = Object.freeze({x: 0, y: 32, width: 1366, height: 736});

/**
 * A stand-in for the checks queue's source (cockpitChecksSource.js), as the layer reads it: a row changes its fields
 * between steps.
 *
 * @param {object|null} checks - The checks it holds.
 * @returns {{isAbsent: boolean, isWatched: boolean, isReadPending: boolean, checks: object|null}} The source,
 *     watched, with no read on its way.
 */
function checksSourceStandIn(checks) {
    return {isAbsent: false, isWatched: true, isReadPending: false, checks};
}

/**
 * @param {object|null|undefined} checks - What a checks tile stand-in was last handed.
 * @returns {string} Which of the rows' queues it is.
 */
function checksNameOf(checks) {
    if (checks === CHECKS_HELD_TWELVE_MINUTES)
        return 'held 12 minutes';
    if (checks === CHECKS_RUNNING)
        return 'running';
    return checks === null ? 'no checks (no data)' : 'nothing handed';
}

/**
 * A composition of a layout on the 1366 x 736 work area at the default lengths.
 *
 * @param {object[]} groups - The layout's groups.
 * @returns {object} The composition.
 */
function laptop1366CompositionOf(groups) {
    return cockpitComposition({
        workArea: LAPTOP_1366_WORK_AREA, groups, sizes: DEFAULT_COCKPIT_LENGTHS.sheet, sessionsColumnCount: 1,
    });
}

test('cockpitLayer.js, built whole on stand-ins: the checks queue\'s tile keeps what it drew while its checks are ' +
    'not watched (its tile and plate covered, or the overview open) and while the read that begins as they are ' +
    'watched again is on its way: no Sample, reveal or change there hands the tile anything, so a frozen tile ' +
    'records no "no data" to show at its reveal, and "Checks held" stays lit; the answer is drawn', async () => {
    const source = checksSourceStandIn(CHECKS_HELD_TWELVE_MINUTES);
    const {CockpitLayer, layerOptions} = await cockpitLayerWorld(CHECKS_IN_THE_MACHINE_GROUP_LAYOUT,
        {checksSource: source});
    const layer = new CockpitLayer(layerOptions);
    layer.placeComposition(0, fullHdCompositionOf(CHECKS_LAYOUTS.inTheMachineGroup), DEFAULT_COCKPIT_LENGTHS);
    const tile = layer._partsById.get('checks');
    const reading = () => ({
        drawn: checksNameOf(tile.lastUpdateArguments?.[0]),
        isChecksHeldLit: layer._partsById.get('plate:0').lastLights?.isChecksHeld === true,
    });
    layer.onChecksChanged();
    const watched = reading();
    Object.assign(source, {isWatched: false, checks: null});
    layer.setPartFrozen('checks', true);
    layer.onSampleTick();
    layer.onSampleTick();
    layer.repaintFrozenPart('checks');
    const unwatched = reading();
    Object.assign(source, {isWatched: true, isReadPending: true});
    layer.setPartFrozen('checks', false);
    layer.onSampleTick();
    layer.onChecksChanged();
    const readPending = reading();
    Object.assign(source, {isReadPending: false, checks: CHECKS_RUNNING});
    layer.onChecksChanged();
    assertEqual({watched, unwatched, readPending, answered: reading()}, {
        watched: {drawn: 'held 12 minutes', isChecksHeldLit: true},
        unwatched: {drawn: 'held 12 minutes', isChecksHeldLit: true},
        readPending: {drawn: 'held 12 minutes', isChecksHeldLit: true},
        answered: {drawn: 'running', isChecksHeldLit: false},
    });
});

/**
 * The extension's checks source on a client double, telling the layer as the extension wires it: the double holds
 * what it is handed, and tells as the sampler's client does, a change the sampler sent as beside a Sample.
 *
 * @param {object} checks - What the double holds at first.
 * @param {function(): object} layerNow - The layer the source tells, once it is built.
 * @returns {{source: object, tellChange: function(object): void, tellAnswer: function(object): void}} The source,
 *     and how the double tells of a change the sampler sent, and of the answer to a read.
 */
function checksSourceOnAClientDouble(checks, layerNow) {
    const clientDouble = {
        checks, isAbsent: false, hasOwnerAnswered: true, isReadPending: false, isWatchWanted: true,
        onChecksChanged: null, setWatchWanted() {}, readAgainIfFailed() {}, destroy() {},
    };
    const source = new CockpitChecksSource({
        errorLog: {log() {}}, isAbsentAtStart: false, onPresenceChanged() {},
        onChecksChanged: () => layerNow().onChecksChanged(),
        createClient: ({onChecksChanged}) => Object.assign(clientDouble, {onChecksChanged}),
    });
    source.followLayout(CHECKS_IN_THE_MACHINE_GROUP_LAYOUT);
    const tellingWith = isBesideASample => newChecks => {
        clientDouble.checks = newChecks;
        clientDouble.onChecksChanged({isBesideASample});
    };
    return {source, tellChange: tellingWith(true), tellAnswer: tellingWith(false)};
}

test('cockpitLayer.js, built whole on stand-ins, told by the extension\'s checks source: a queue change the sampler ' +
    'sends just after its Sample is drawn by the next Sample, "Checks held" with it, so a Sample and a change in one ' +
    'tick draw the checks tile once, in either order, and the change takes no draw of its own; the answer to a ' +
    'read is drawn at once', async () => {
    let layer = null;
    const {source, tellChange, tellAnswer} = checksSourceOnAClientDouble(CHECKS_RUNNING, () => layer);
    const {CockpitLayer, layerOptions, calls} = await cockpitLayerWorld(CHECKS_IN_THE_MACHINE_GROUP_LAYOUT,
        {checksSource: source});
    layer = new CockpitLayer(layerOptions);
    layer.placeComposition(0, fullHdCompositionOf(CHECKS_LAYOUTS.inTheMachineGroup), DEFAULT_COCKPIT_LENGTHS);
    const tile = layer._partsById.get('checks');
    // The extension's tick: the source's Sample, then the layer's.
    const sample = () => {
        source.onSample();
        layer.onSampleTick();
    };
    const checksDrawsOf = step => {
        const draws = layerCallsOf(calls, step).filter(call => call === 'checks updated').length;
        const isChecksHeldLit = layer._partsById.get('plate:0').lastLights?.isChecksHeld === true;
        return {draws, drawn: checksNameOf(tile.lastUpdateArguments?.[0]), isChecksHeldLit};
    };
    const sampleThenChange = checksDrawsOf(() => {
        sample();
        tellChange(CHECKS_HELD_TWELVE_MINUTES);
    });
    const nextSample = checksDrawsOf(sample);
    const changeThenSample = checksDrawsOf(() => {
        tellChange(CHECKS_RUNNING);
        sample();
    });
    const answer = checksDrawsOf(() => tellAnswer(CHECKS_HELD_TWELVE_MINUTES));
    assertEqual({sampleThenChange, nextSample, changeThenSample, answer}, {
        sampleThenChange: {draws: 1, drawn: 'running', isChecksHeldLit: false},
        nextSample: {draws: 1, drawn: 'held 12 minutes', isChecksHeldLit: true},
        changeThenSample: {draws: 1, drawn: 'running', isChecksHeldLit: false},
        answer: {draws: 1, drawn: 'held 12 minutes', isChecksHeldLit: true},
    });
});

test('cockpitLayer.js, built whole on stand-ins: where the composition leaves the checks queue\'s tile out, as on a ' +
    '1366 x 768 screen (a 1366 x 736 work area), the plates carry the template\'s captions, no "Checks held" among ' +
    'them, and the layer names no part that draws the checks, so no watch of them is wanted; the placement that ' +
    'leaves the tile out builds the one plate whose captions change once, and the same placement again builds ' +
    'nothing', async () => {
    const source = checksSourceStandIn(null);
    const checksWorld = await cockpitLayerWorld(CHECKS_IN_THE_MACHINE_GROUP_LAYOUT, {checksSource: source});
    const checksLayer = new checksWorld.CockpitLayer(checksWorld.layerOptions);
    const templateWorld = await cockpitLayerWorld(TEMPLATE_LAYOUT);
    const templateLayer = new templateWorld.CockpitLayer(templateWorld.layerOptions);
    templateLayer.placeComposition(0, laptop1366CompositionOf(TEMPLATE_GROUPS), DEFAULT_COCKPIT_LENGTHS);
    const leftOutComposition = laptop1366CompositionOf(CHECKS_LAYOUTS.inTheMachineGroup);
    const isBuildOrDestroy = call => / (made|destroyed)$/.test(call);
    const placementBuilds = layerCallsOf(checksWorld.calls,
        () => checksLayer.placeComposition(0, leftOutComposition, DEFAULT_COCKPIT_LENGTHS)).filter(isBuildOrDestroy);
    const samePlacementBuilds = layerCallsOf(checksWorld.calls,
        () => checksLayer.placeComposition(0, leftOutComposition, DEFAULT_COCKPIT_LENGTHS)).filter(isBuildOrDestroy);
    const platesOf = layer => ({
        heldCaptions: layer._plates.map(({plateCaptions}) => plateCaptions.captions),
        madeWithCaptions: layer._plates.map(({plateId}) =>
            layer._partsById.get(plateId).madeWith.plateCaptions.captions),
    });
    assertEqual({
        isTheTileLeftOut: !leftOutComposition.tiles.some(tile => tile.cardId === 'checks'),
        plates: platesOf(checksLayer), checksPartIds: checksLayer.checksPartIds, placementBuilds, samePlacementBuilds,
    }, {
        isTheTileLeftOut: true, plates: platesOf(templateLayer), checksPartIds: [],
        placementBuilds: ['plate MACHINE destroyed', 'plate MACHINE made'], samePlacementBuilds: [],
    });
});

test('cockpitLayer.js, built whole on stand-ins: a queue held five minutes and over lights "Checks held" on its ' +
    'group\'s plate; a smaller work area, where the composition leaves the tile out, unlights it at once and the ' +
    'plate carries it no more; back on the larger one the plate carries it again, unlit while the checks are not ' +
    'yet watched, and lit again once they are read held', async () => {
    const source = checksSourceStandIn(CHECKS_HELD_TWELVE_MINUTES);
    const {CockpitLayer, layerOptions} = await cockpitLayerWorld(CHECKS_IN_THE_MACHINE_GROUP_LAYOUT,
        {checksSource: source});
    const layer = new CockpitLayer(layerOptions);
    const fullHdComposition = fullHdCompositionOf(CHECKS_LAYOUTS.inTheMachineGroup);
    layer.placeComposition(0, fullHdComposition, DEFAULT_COCKPIT_LENGTHS);
    const reading = () => {
        const machinePlate = layer._partsById.get('plate:0');
        return {
            isChecksHeldLit: machinePlate.lastLights?.isChecksHeld === true,
            carriesChecksHeld: machinePlate.madeWith.plateCaptions.captions.includes('Checks held'),
            checksPartIds: layer.checksPartIds,
        };
    };
    layer.onChecksChanged();
    const heldAndPlaced = reading();
    layer.placeComposition(0, laptop1366CompositionOf(CHECKS_LAYOUTS.inTheMachineGroup), DEFAULT_COCKPIT_LENGTHS);
    const leftOut = reading();
    Object.assign(source, {isWatched: false, checks: null});
    layer.onSampleTick();
    const leftOutAfterASample = reading();
    layer.placeComposition(0, fullHdComposition, DEFAULT_COCKPIT_LENGTHS);
    const placedAgain = reading();
    Object.assign(source, {isWatched: true, checks: CHECKS_HELD_TWELVE_MINUTES});
    layer.onChecksChanged();
    assertEqual({heldAndPlaced, leftOut, leftOutAfterASample, placedAgain, readHeldAgain: reading()}, {
        heldAndPlaced: {isChecksHeldLit: true, carriesChecksHeld: true, checksPartIds: ['checks', 'plate:0']},
        leftOut: {isChecksHeldLit: false, carriesChecksHeld: false, checksPartIds: []},
        leftOutAfterASample: {isChecksHeldLit: false, carriesChecksHeld: false, checksPartIds: []},
        placedAgain: {isChecksHeldLit: false, carriesChecksHeld: true, checksPartIds: ['checks', 'plate:0']},
        readHeldAgain: {isChecksHeldLit: true, carriesChecksHeld: true, checksPartIds: ['checks', 'plate:0']},
    });
});

// extension.js: the cockpit client, the layer, the cockpit monitor, the cover per card, the watch and the subscription.
const EXTENSION_SOURCE_FILE = 'extension.js';

/**
 * The statements of a method of extension.js between its declaration and its closing brace, comments removed.
 *
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @returns {string[]} Its statements, trimmed.
 */
function extensionMethodStatements(declarationLine) {
    return statementsOf(methodBody(readExtensionFile(EXTENSION_SOURCE_FILE), declarationLine)).slice(1, -1);
}

test('extension.js: enable() makes the cockpit client right after the pulse client, with the shared client logger ' +
    'and the layout kept from the last enable, and follows the cockpit (the DisplayConfig reader, the client\'s ' +
    'events, a layer from that layout at once) before starting it; a layer drawn then is drawn before any answer ' +
    'of the service, so the sessions\' first answer is awaited from there', () => {
    const enableStatements = extensionMethodStatements('enable() {');
    const pulseClientIndex = enableStatements.findIndex(statement =>
        statement.startsWith('this._client = new PulseClient('));
    const pulseStartIndex = enableStatements.indexOf('this._client.start();');
    assertEqual({
        cockpitClient: pulseClientIndex < 0 ? null : enableStatements[pulseClientIndex + 1],
        followsThenStarts: pulseStartIndex < 0 ? [] : enableStatements.slice(pulseStartIndex, pulseStartIndex + 3),
        follow: extensionMethodStatements('_followCockpit() {'),
    }, {
        cockpitClient: 'this._cockpitClient = new CockpitClient({errorLog: this._clientLog, ' +
            'cachedLayout: this._lastCockpitLayout});',
        followsThenStarts: ['this._client.start();', 'this._followCockpit();', 'this._cockpitClient.start();'],
        follow: [
            'this._displayConfigReader = new DisplayConfigReader({',
            'errorLog: this._clientLog, onStateRead: displayConfigState => ' +
                'this._onDisplayConfigRead(displayConfigState),',
            '});',
            'this._cockpitListenerId = this._cockpitClient.addListener(event => this._onCockpitClientEvent(event));',
            'this._syncCockpitLayer(false);',
        ],
    });
});

test('extension.js: a cockpit client event adds, removes or rebuilds the layer as the decision says (never the ' +
    'layout that failed in this enable), then lets the sessions\' first answer decide the columns, and last tells ' +
    'the recorder and the layer\'s monitor the sessions; a removal, then the hold of a hidden v2 card and the ' +
    'placement, unguarded, with no layer left; else the guarded draw; the v2 card stops following its width, is ' +
    'frozen and only then taken out of its parent as the layer is added, and is put back top right, following ' +
    'its width again, when the layer goes', () =>
    assertEqual({
        onEvent: extensionMethodStatements('_onCockpitClientEvent(event) {'),
        configErrorLogKey: occurrenceCount(codeOf(EXTENSION_SOURCE_FILE),
            "const COCKPIT_CONFIG_ERROR_LOG_KEY = 'could not read the cockpit layout';"),
        sync: extensionMethodStatements('_syncCockpitLayer(isLayoutEvent) {'),
        holdHidden: extensionMethodStatements('_holdHiddenPulseCardFrozen() {'),
        addTakesTheCardOutFrozen: extensionMethodStatements('_addCockpitLayer() {').slice(0, 3),
        addHandsTheLayerNoCard: extensionMethodStatements('_addCockpitLayer() {')
            .filter(statement => statement.includes('pulseCard')),
        remove: extensionMethodStatements('_removeCockpitLayer() {'),
        putTopRight: extensionMethodStatements('_putCardTopRight() {'),
    }, {
        onEvent: [
            'const configErrorLine = cockpitConfigErrorLine(event);',
            'if (configErrorLine !== null)',
            'this._clientLog.log(configErrorLine, COCKPIT_CONFIG_ERROR_LOG_KEY);',
            'this._syncCockpitLayer(event.type === CockpitClientEventType.LAYOUT);',
            'this._decideColumnCountAtFirstSessionsAnswer();',
            'this._recordAgentsSessions();',
            'this._showAgentsWorkingCount();',
        ],
        configErrorLogKey: 1,
        sync: [
            'this._checksSource?.followLayout(this._cockpitClient.layout);',
            'const layerChange = this._cockpitLayerChangeNow(isLayoutEvent);',
            'if (layerChange === CockpitLayerChange.REMOVE) {',
            'this._removeCockpitLayer();',
            'this._placeAfterLayerChange();',
            '} else if (layerChange !== CockpitLayerChange.NONE) {',
            'this._drawCockpitLayer(layerChange);',
            '}',
            'return layerChange;',
        ],
        holdHidden: [
            'if (isPulseCardHeldHidden({isCockpitLayerShown: this._layer !== null}))',
            'this._card.setFrozen(true);',
        ],
        // Frozen while still on the stage: a freeze repaints the card once, and off the stage St has no theme node.
        addTakesTheCardOutFrozen: [
            'this._card.disconnectObject(this);',
            'this._card.setFrozen(true);',
            'this._card.get_parent()?.remove_child(this._card);',
        ],
        addHandsTheLayerNoCard: [],
        remove: [
            'const layer = this._layer;', 'this._layer = null;', 'layer.destroy();', 'this._putCardTopRight();',
        ],
        putTopRight: [
            'this._card.get_parent()?.remove_child(this._card);',
            'Main.layoutManager._backgroundGroup.add_child(this._card);',
            'this._followCardWidth();',
        ],
    }));

test('extension.js: a layer that cannot be built or rebuilt never takes the extension down: the add and ' +
    'the rebuild run in a try whose catch first remembers the client\'s layout for this enable, logs on the error ' +
    'log under a template key, destroys a half-rebuilt layer and puts the v2 card back top right; the add itself ' +
    'lets the layer\'s failure out to that catch, hands the layer the agents track\'s recorder and the Sessions ' +
    'tile\'s side padding from the sizes the cockpit is composed with, tells the layer made whether the cockpit ' +
    'is seen, what is lit and the sessions working, and asks DisplayConfig again only if its last read failed', () => {
    const drawStatements = extensionMethodStatements('_drawCockpitLayer(layerChange) {');
    const catchIndex = drawStatements.indexOf('} catch (error) {');
    assertEqual({
        buildInTheTry: drawStatements.slice(0, 5),
        catchFallsBackFirst: catchIndex < 0 ? null : drawStatements[catchIndex + 1],
        fallBack: extensionMethodStatements('_fallBackToTopRightCard(error) {'),
        failureLogKey: occurrenceCount(codeOf(EXTENSION_SOURCE_FILE),
            "const COCKPIT_LAYER_FAILURE_LOG_KEY = 'could not draw the cockpit layer';"),
        add: extensionMethodStatements('_addCockpitLayer() {'),
        agentsWorking: extensionMethodStatements('_showAgentsWorkingCount() {'),
    }, {
        buildInTheTry: [
            'try {',
            'if (layerChange === CockpitLayerChange.ADD)',
            'this._addCockpitLayer();',
            'else if (layerChange === CockpitLayerChange.REBUILD)',
            'this._layer.setLayout(this._cockpitLayoutToDraw());',
        ],
        catchFallsBackFirst: 'this._fallBackToTopRightCard(error);',
        fallBack: [
            'this._failedCockpitLayout = this._cockpitLayoutToDraw();',
            'const errorText = describeErrorWithStack(error);',
            'this._errorLog.log(`could not draw the cockpit layer, so the card is drawn top right: ${errorText}`,',
            'COCKPIT_LAYER_FAILURE_LOG_KEY);',
            'const layer = this._layer;',
            'this._layer = null;',
            'layer?.destroy();',
            'this._putCardTopRight();',
        ],
        failureLogKey: 1,
        add: [
            'this._card.disconnectObject(this);',
            'this._card.setFrozen(true);',
            'this._card.get_parent()?.remove_child(this._card);',
            'const layout = this._cockpitLayoutToDraw();',
            'const {sheet} = this._cockpitLengthsFor(layout.groups);',
            'this._layer = new CockpitLayer({',
            'cockpitClient: this._cockpitClient, pulseClient: this._client, agentsRecorder: this._agentsRecorder,',
            'errorLog: this._errorLog, onSessionActivated: sessionId => this._activateSession(sessionId),',
            'onWaitingActivated: () => this._activateLongestWait(),',
            'captionTooltipLinesNow: (plateCaption, standsForSourceIds) =>',
            'this._captionTooltipLinesNow(plateCaption, standsForSourceIds),',
            'litCaptionDestinationNow: plateCaption => this._litCaptionDestinationNow(plateCaption),',
            'destinationOpener: this._destinationOpener,',
            'sessionsSidePaddingPx: sheet.sessions.sidePaddingPx, layout,',
            'checksSourceNow: () => this._checksSource,',
            '});',
            'this._layer.setSeen(this._isCockpitSeen);',
            'this._layer.setLights(this._indicator?.litCaptions ?? null, {mayFade: false});',
            'this._showAgentsWorkingCount();',
            'this._askDisplayConfigAgainIfItFailed();',
        ],
        agentsWorking: [
            'this._layer?.showAgentsWorkingCount(presentWorkingCount(cockpitClientSessionsSource(' +
                'this._cockpitClient)));',
        ],
    });
});

test('extension.js: while a layer is shown its hold and its placement, so the cover check over its cards, run inside ' +
    'the build\'s guard: a failure there is a failed build (the fallback), after which they run once more for the v2 ' +
    'card top right, unguarded, so the core\'s own failures are still rethrown', () => {
    const drawStatements = extensionMethodStatements('_drawCockpitLayer(layerChange) {');
    const rebuildIndex = drawStatements.indexOf('this._layer.setLayout(this._cockpitLayoutToDraw());');
    const catchIndex = drawStatements.indexOf('} catch (error) {');
    const isTryFound = rebuildIndex >= 0 && catchIndex > rebuildIndex;
    assertEqual({
        guardedAfterTheBuild: isTryFound ? drawStatements.slice(rebuildIndex + 1, catchIndex) : null,
        catchAfterTheFallback: isTryFound ? drawStatements.slice(catchIndex + 2) : null,
        placeAfterLayerChange: extensionMethodStatements('_placeAfterLayerChange() {'),
    }, {
        guardedAfterTheBuild: ['this._placeAfterLayerChange();'],
        catchAfterTheFallback: ['this._placeAfterLayerChange();', '}'],
        placeAfterLayerChange: ['this._holdHiddenPulseCardFrozen();', 'this._placeCard();'],
    });
});

test('extension.js: the layer is placed by its layout\'s composition on the cockpit monitor, with the one read of ' +
    'the lengths that composition was computed with, and not at all with no monitor or by a composition that ' +
    'draws nothing; a monitors change forgets DisplayConfig\'s answer and that it was asked for, measures the ' +
    'cockpit\'s text again, and places the cards ' +
    'in the coalesced later, which asks again, as a work-area change places them; an answer that comes before that ' +
    'ask (one to the old monitors) is dropped, and any other is kept (a null one marked as a read that failed) and ' +
    'places the cards, whether or not a layer is shown; the later never throws out of its callback', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    const queueStatements = extensionMethodStatements('_queueCardPlacement() {');
    const placeIndex = queueStatements.indexOf('this._placeCardsAgain();');
    assertEqual({
        place: extensionMethodStatements('_placeCockpitLayer() {'),
        onMonitorsChanged: extensionMethodStatements('_onMonitorsChanged() {'),
        onAnswer: extensionMethodStatements('_onDisplayConfigRead(displayConfigState) {'),
        connects: extensionMethodStatements('_addCard() {').slice(1, 6),
        placementsByThatName: occurrenceCount(extensionCode, '.placeComposition('),
        laterGuarded: placeIndex < 1 ? [] : queueStatements.slice(placeIndex - 1, placeIndex + 4),
    }, {
        place: [
            'const {monitorIndex, composition, lengths} = this._cockpitPlacement(this._layer.layout);',
            'if (composition === null || !composition.isDrawn)',
            'return;',
            'this._layer.placeComposition(monitorIndex, composition, lengths);',
        ],
        onMonitorsChanged: [
            'this._displayConfigState = null;', 'this._isDisplayConfigAsked = false;',
            'this._measureLengthsAgain();', 'this._queueCardPlacement();',
        ],
        onAnswer: [
            'if (!this._isDisplayConfigAsked)', 'return;', 'this._displayConfigState = displayConfigState;',
            'this._hasDisplayConfigReadFailed = displayConfigState === null;', 'this._queueCardPlacement();',
        ],
        connects: [
            'Main.layoutManager.connectObject(',
            "'monitors-changed', () => this._onMonitorsChanged(),",
            "'startup-complete', () => this._onShellStartupComplete(),",
            'this);',
            "global.display.connectObject('workareas-changed', () => this._queueCardPlacement(), this);",
        ],
        placementsByThatName: 1,
        // Logged, never swallowed in silence.
        laterGuarded: [
            'try {', 'this._placeCardsAgain();', '} catch (error) {',
            'const errorText = describeErrorWithStack(error);',
            'this._errorLog.log(`could not place the cards: ${errorText}`);',
        ],
    });
});

test('extension.js: the layer is decided from the one composition of the cockpit on its monitor, once ' +
    'DisplayConfig is asked for these monitors whenever the client holds a layout, a layer shown or not: a layout ' +
    'that is not to be drawn is composed for nothing and what was kept for it forgotten, and none is composed ' +
    'while the shell is starting up or a placement is still owed after it; the placement is the monitor ' +
    '_placeCockpitLayer places on, the lengths read once, and the kept composition of the layout on that ' +
    'monitor\'s work area with the count held, the count decided first where the cockpit is laid out anew; with ' +
    'no monitor there is none', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    assertEqual({
        decide: extensionMethodStatements('_cockpitLayerChangeNow(isLayoutEvent) {'),
        forget: extensionMethodStatements('_forgetCockpitPlacement() {'),
        placement: extensionMethodStatements('_cockpitPlacement(layout) {'),
        noPlacement: occurrenceCount(extensionCode, 'const NO_COCKPIT_PLACEMENT = Object.freeze({\n' +
            '    monitorIndex: null, placementInputs: null, composition: null, lengths: null,\n});'),
        readerName: occurrenceCount(extensionCode, "const COCKPIT_LAYER_READER_NAME = 'the cockpit layer';"),
    }, {
        decide: [
            'const clientState = this._cockpitClient.state;',
            'const layout = this._cockpitLayoutToDraw();',
            'const failedLayout = this._failedCockpitLayout;',
            'if (layout !== null)',
            'this._askDisplayConfigForTheseMonitors();',
            'const isShellStartingUp = Main.layoutManager._startingUp === true || ' +
                'this._placementsOwedAfterStartup > 0;',
            'let placement = NO_COCKPIT_PLACEMENT;',
            'if (!isCockpitLayoutToDraw({clientState, layout, failedLayout}))',
            'this._forgetCockpitPlacement();',
            'else if (!isShellStartingUp)',
            'placement = this._cockpitPlacement(layout);',
            'const {composition} = placement;',
            'const isHeldBack = isCockpitHeldBack({clientState, layout, failedLayout, composition, ' +
                'isShellStartingUp});',
            'this._noteCockpitHeldBack(isHeldBack, layout, placement);',
            'return cockpitLayerChangeForComposition({',
            'isLayerShown: this._layer !== null, clientState, layout, isLayoutEvent, failedLayout, composition,',
            'isShellStartingUp,',
            '});',
        ],
        forget: [
            'this._keptCockpitComposition.drop();',
            'this._heldSessionsColumnCount = null;',
            'this._isCockpitLayoutToDraw = false;',
            'this._syncLayerReader();',
        ],
        placement: [
            'const monitorIndex = cockpitMonitorIndexFor({',
            'monitors: shellMonitors(), displayConfigState: this._displayConfigState, monitorRule: layout.monitor,',
            '});',
            'if (monitorIndex === null)',
            'return NO_COCKPIT_PLACEMENT;',
            'this._placeLengthsAnchor(monitorIndex);',
            'const lengths = this._cockpitLengthsFor(layout.groups);',
            'const placementInputs = {',
            'workArea: Main.layoutManager.getWorkAreaForMonitor(monitorIndex), groups: layout.groups,',
            'sizes: lengths.sheet, plateLegendWidthsPx: lengths.plateLegendWidthsPx,',
            '};',
            'if (!this._keptCockpitComposition.isPlacedFrom(placementInputs))',
            'this._decideHeldSessionsColumnCount(SessionsColumnCountMoment.LAID_OUT, {placementInputs, lengths});',
            'const composition = this._keptCockpitComposition.compositionFor({',
            '...placementInputs, sessionsColumnCount: this._heldSessionsColumnCount,',
            '});',
            'return {monitorIndex, placementInputs, composition, lengths};',
        ],
        noPlacement: 1,
        readerName: 1,
    });
});

test('extension.js: DisplayConfig is asked in one place, which marks it asked for these monitors and any failed ' +
    'read as asked again before the request: by the decision once for each set of monitors, and by a layer\'s add ' +
    'only after a read that failed; each mark is written only there, where an answer keeps it, at a monitors change ' +
    'and in the constructor and teardown, so each enable starts unasked', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    const constructorStatements = extensionMethodStatements('constructor(metadata) {');
    const markWriteNeedles = [
        'this._isDisplayConfigAsked = true;', 'this._isDisplayConfigAsked = false;',
        'this._hasDisplayConfigReadFailed = false;', 'this._hasDisplayConfigReadFailed = displayConfigState === null;',
    ];
    assertEqual({
        ask: extensionMethodStatements('_askDisplayConfig() {'),
        askForTheseMonitors: extensionMethodStatements('_askDisplayConfigForTheseMonitors() {'),
        askAgainIfItFailed: extensionMethodStatements('_askDisplayConfigAgainIfItFailed() {'),
        asksWherever: occurrenceCount(extensionCode, 'requestState('),
        callsOfEach: ['this._askDisplayConfig();', 'this._askDisplayConfigForTheseMonitors();',
            'this._askDisplayConfigAgainIfItFailed();'].map(needle => occurrenceCount(extensionCode, needle)),
        markWrites: markWriteNeedles.map(needle => occurrenceCount(extensionCode, needle)),
        unmarkedInTheConstructor: ['this._isDisplayConfigAsked = false;', 'this._hasDisplayConfigReadFailed = false;']
            .map(field => constructorStatements.filter(statement => statement === field).length),
    }, {
        ask: [
            'this._isDisplayConfigAsked = true;',
            'this._hasDisplayConfigReadFailed = false;',
            'this._displayConfigReader?.requestState();',
        ],
        askForTheseMonitors: ['if (!this._isDisplayConfigAsked)', 'this._askDisplayConfig();'],
        askAgainIfItFailed: ['if (this._hasDisplayConfigReadFailed)', 'this._askDisplayConfig();'],
        asksWherever: 1,
        // The ask is called by the other two; each of those by one place (the decision, the add).
        callsOfEach: [2, 1, 1],
        // Asked: the ask; unasked: the constructor, a monitors change, teardown. Failed: cleared by the ask, the
        // constructor and teardown; set where an answer is kept.
        markWrites: [1, 3, 3, 1],
        unmarkedInTheConstructor: [1, 1],
    });
});

/**
 * One method of one of the extension's files compiled from its own text, comments removed, to run on a stand-in for
 * its object: its body as a function whose free names are the scope's.
 *
 * @param {string} sourceFile - The file, under the extension's directory.
 * @param {string} declarationLine - The method's declaration as it starts its line, for example '_addCockpitLayer() {'.
 * @param {string[]} parameterNames - Its parameters, in order.
 * @param {Object<string, *>} [scope] - The names its body reads from the module (its imports), by name.
 * @returns {Function} The method, to be called with the stand-in as this.
 * @throws {Error} Where the file has no such declaration, so a method renamed fails its rows by name rather than
 *     as a method that does nothing.
 */
function compiledMethodOf(sourceFile, declarationLine, parameterNames, scope = {}) {
    const methodText = methodBody(readExtensionFile(sourceFile), declarationLine);
    if (methodText === '')
        throw new Error(`${sourceFile} declares nothing that starts with: ${declarationLine}`);
    const bodyText = methodText.split('\n').slice(1, -1).join('\n');
    const scopeNames = Object.keys(scope);
    const methodSource = `return function (${parameterNames.join(', ')}) {\n${bodyText}\n};`;
    // The extension's own method, read from this repository's file and bound to the stand-in's names.
    // eslint-disable-next-line no-new-func
    const makeMethod = new Function(...scopeNames, methodSource);
    return makeMethod(...scopeNames.map(name => scope[name]));
}

/**
 * One method of extension.js compiled from its own text, to run on a stand-in for the extension (compiledMethodOf).
 *
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @param {string[]} parameterNames - Its parameters, in order.
 * @param {Object<string, *>} [scope] - The names its body reads from the module, by name.
 * @returns {Function} The method, to be called with the stand-in as this.
 */
function compiledExtensionMethod(declarationLine, parameterNames, scope = {}) {
    return compiledMethodOf(EXTENSION_SOURCE_FILE, declarationLine, parameterNames, scope);
}

test('compiledMethodOf: a declaration the file does not have is refused by name, never compiled into a method ' +
    'that does nothing; one it has compiles and runs on its stand-in', () => {
    const errorMessageOf = declarationLine => {
        try {
            compiledExtensionMethod(declarationLine, []);
            return null;
        } catch (error) {
            return error.message;
        }
    };
    const handlerCalls = [];
    compiledExtensionMethod('_onOverviewHidden() {', []).call({
        _onOverviewVisibilityChanged: isOverviewVisible => handlerCalls.push(`overview visible: ${isOverviewVisible}`),
        _syncCardCover: () => handlerCalls.push('cover checked'),
    });
    assertEqual({
        aMethodItHas: errorMessageOf('_onOverviewHidden() {'),
        aMethodRenamed: errorMessageOf('_onOverviewHasHidden() {'),
        ran: handlerCalls,
    }, {
        aMethodItHas: null,
        aMethodRenamed: 'extension.js declares nothing that starts with: _onOverviewHasHidden() {',
        ran: ['overview visible: false', 'cover checked'],
    });
});

test('extension.js, its own methods on a stand-in: a monitors change whose read of the cockpit\'s text throws is one ' +
    'journal line under the measurer\'s key, and the cards are still placed; with no measurer, or a read that ' +
    'throws nothing, no line', () => {
    const logLengthsFailure = compiledExtensionMethod('_logLengthsFailure(error, consequence) {',
        ['error', 'consequence'], {
            describeErrorWithStack: error => error.message, LENGTHS_MEASURER_FAILURE_LOG_KEY: 'the measurer\'s key',
        });
    const onMonitorsChanged = compiledExtensionMethod('_onMonitorsChanged() {', []);
    const measureLengthsAgain = compiledExtensionMethod('_measureLengthsAgain() {', [],
        {LENGTHS_REMEASURE_FAILURE_CONSEQUENCE: 'the lengths kept'});
    const monitorsChangeWith = lengthsMeasurer => {
        const loggedLines = [];
        let placementCount = 0;
        const standIn = {
            _displayConfigState: [1], _isDisplayConfigAsked: true, _lengthsMeasurer: lengthsMeasurer,
            _errorLog: {log: (line, logKey) => loggedLines.push([line, logKey])},
            _queueCardPlacement: () => placementCount++,
        };
        standIn._measureLengthsAgain = measureLengthsAgain;
        standIn._logLengthsFailure = logLengthsFailure;
        onMonitorsChanged.call(standIn);
        return {loggedLines, placementCount};
    };
    assertEqual({
        throws: monitorsChangeWith({measureAgain: () => {
            throw new Error('no label');
        }}),
        reads: monitorsChangeWith({measureAgain: () => {}}),
        noMeasurer: monitorsChangeWith(null),
    }, {
        throws: {loggedLines: [['the measurer\'s key, the lengths kept: no label', 'the measurer\'s key']],
            placementCount: 1},
        reads: {loggedLines: [], placementCount: 1},
        noMeasurer: {loggedLines: [], placementCount: 1},
    });
});

test('extension.js, its own methods on a stand-in: a read that failed is asked again at the next layer add, once, ' +
    'and never at a decision; one asked again and not yet answered is not asked a third time; after an answer an ' +
    'add asks nothing; a monitors change asks again at the next decision', () => {
    /** The layer the add makes: holds nothing, draws nothing. */
    class StandInLayer {
        setSeen() {}

        setLights() {}
    }
    let requestCount = 0;
    const standIn = {
        _isDisplayConfigAsked: false, _hasDisplayConfigReadFailed: false, _displayConfigState: null,
        _displayConfigReader: {requestState: () => requestCount++},
        _layer: null, _isCockpitSeen: false, _indicator: null,
        _card: {disconnectObject() {}, setFrozen() {}, get_parent: () => null},
        _cockpitLayoutToDraw: compiledExtensionMethod('_cockpitLayoutToDraw() {', []),
        _cockpitClient: {layout: {groups: []}}, _client: {}, _errorLog: {}, _agentsRecorder: {},
        _cockpitLengthsFor: () => DEFAULT_COCKPIT_LENGTHS,
        _activateSession() {}, _queueCardPlacement() {}, _measureLengthsAgain() {}, _showAgentsWorkingCount() {},
    };
    standIn._askDisplayConfig = compiledExtensionMethod('_askDisplayConfig() {', []);
    standIn._askDisplayConfigForTheseMonitors = compiledExtensionMethod('_askDisplayConfigForTheseMonitors() {', []);
    standIn._askDisplayConfigAgainIfItFailed = compiledExtensionMethod('_askDisplayConfigAgainIfItFailed() {', []);
    const addLayer = compiledExtensionMethod('_addCockpitLayer() {', [], {CockpitLayer: StandInLayer});
    const onAnswer = compiledExtensionMethod('_onDisplayConfigRead(displayConfigState) {', ['displayConfigState']);
    const onMonitorsChanged = compiledExtensionMethod('_onMonitorsChanged() {', []);
    // The decision's one DisplayConfig statement, with a layout held (the decision row pins it there).
    const decide = () => standIn._askDisplayConfigForTheseMonitors();
    const removeLayer = () => {
        standIn._layer = null;
    };
    const requestsAfter = steps => {
        steps.forEach(step => step());
        return requestCount;
    };
    assertEqual({
        firstDecisionThenAdd: requestsAfter([decide, () => addLayer.call(standIn)]),
        readFailsThenDecisions: requestsAfter([() => onAnswer.call(standIn, null), decide, decide, decide]),
        layerRemovedAndAddedAgain: requestsAfter([removeLayer, decide, () => addLayer.call(standIn)]),
        addedAgainBeforeTheAnswer: requestsAfter([removeLayer, decide, () => addLayer.call(standIn)]),
        answeredThenAddedAgain: requestsAfter([
            () => onAnswer.call(standIn, [1]), removeLayer, decide, () => addLayer.call(standIn),
        ]),
        monitorsChangedThenDecision: requestsAfter([() => onMonitorsChanged.call(standIn), decide, decide]),
        failsThenMonitorsChange: requestsAfter([
            () => onAnswer.call(standIn, null), () => onMonitorsChanged.call(standIn), decide,
            () => addLayer.call(standIn),
        ]),
    }, {
        firstDecisionThenAdd: 1,
        readFailsThenDecisions: 1,
        layerRemovedAndAddedAgain: 2,
        addedAgainBeforeTheAnswer: 2,
        answeredThenAddedAgain: 2,
        monitorsChangedThenDecision: 3,
        failsThenMonitorsChange: 4,
    });
});

/** The cockpit client's states the rows below set, as lib/constants.js CockpitClientState names them. */
const LIVE_CLIENT_STATE = 'live';
const STARTING_CLIENT_STATE = 'starting';
const VANISHED_CLIENT_STATE = 'vanished';
const SKIPPED_CLIENT_STATE = 'skipped';
/** One full HD monitor, as the extension reads the shell's monitors; its work area is FULL_HD_WORK_AREA. */
const FULL_HD_MONITOR = Object.freeze({index: 0, x: 0, y: 0, width: 1920, height: 1080, isPrimary: true});
/** The template as a layout the cockpit client holds, naming no monitor. */
const TEMPLATE_LAYOUT = Object.freeze({monitor: null, groups: TEMPLATE_GROUPS});
/** The extension's placement where there is none to compute, as extension.js defines it (a row pins its text). */
const NO_PLACEMENT = Object.freeze({monitorIndex: null, placementInputs: null, composition: null, lengths: null});
/** The count the extension owes placements by after the shell's startup, as extension.js defines it. */
const PLACEMENTS_OWED_AFTER_STARTUP = 2;
/** What every session's state holds in a source whose own counts are wrong: far more than its rows. */
const WRONG_COUNT_OF_A_STATE = 90;

/**
 * A sessions source of idle sessions alone, whose own `counts` say otherwise, so that a row can tell the rows'
 * count from the source's.
 *
 * @param {number} sessionCount - How many idle rows.
 * @returns {{herdrRunning: boolean, rows: object[], counts: Object<string, number>}} The source.
 */
function idleSessionsSource(sessionCount) {
    const rows = Array.from({length: sessionCount}, (_unused, rowIndex) =>
        ({id: `idle-${rowIndex}`, name: `idle-${rowIndex}`, state: 'idle', idleSeconds: rowIndex, memoryBytes: 1024}));
    const counts = Object.fromEntries(['blocked', 'working', 'done', 'idle', 'unknown']
        .map(state => [state, WRONG_COUNT_OF_A_STATE]));
    return {herdrRunning: true, rows, counts};
}

/**
 * A stand-in for the extension that composes the template on one full HD monitor with the extension's own methods,
 * compiled from extension.js: the layer's decision, the placement, the count's decision at a moment and for a shown
 * layer. Its kept composition records what it composes; its lengths are the default ones.
 *
 * @param {object} [options] - What the stand-in starts with.
 * @param {object|null} [options.sessionsSource] - The cockpit client's sessions source; none unless given.
 * @param {string} [options.clientState] - The cockpit client's state; live unless given.
 * @param {boolean} [options.isSessionsStale] - Whether the client reads the sessions source as stale.
 * @param {number|null} [options.heldSessionsColumnCount] - The count held; none unless given.
 * @returns {{standIn: object, shell: object, composedInputs: object[]}} The stand-in; the shell it reads (its
 *     monitors, its work area and whether it is starting up, each of which a row may change); and the inputs of
 *     each composition the kept composition computed.
 */
function extensionPlacementStandIn({
    sessionsSource = null, clientState = LIVE_CLIENT_STATE, isSessionsStale = false, heldSessionsColumnCount = null,
} = {}) {
    const composedInputs = [];
    const shell = {monitors: [FULL_HD_MONITOR], workArea: {...FULL_HD_WORK_AREA}, isStartingUp: false};
    const layoutManager = {
        getWorkAreaForMonitor: () => shell.workArea,
        get monitors() {
            return shell.monitors;
        },
        get _startingUp() {
            return shell.isStartingUp;
        },
    };
    const scope = {
        Main: {layoutManager}, NO_COCKPIT_PLACEMENT: NO_PLACEMENT, SessionsColumnCountMoment, cockpitMonitorIndexFor,
        shellMonitors: () => shell.monitors, cockpitClientSessionsSource, sessionsColumnCountAtMoment,
        sessionCountByStateOf, isCockpitLayoutToDraw, isCockpitHeldBack, cockpitLayerChangeForComposition,
    };
    const standIn = {
        _displayConfigState: null, _failedCockpitLayout: null, _layer: null, _placementsOwedAfterStartup: 0,
        _heldSessionsColumnCount: heldSessionsColumnCount,
        _sessionsColumnCountDecisions: {count: 0, lastMomentName: null},
        _keptCockpitComposition: new KeptCockpitComposition({
            compose: inputs => {
                composedInputs.push(inputs);
                return cockpitComposition(inputs);
            },
        }),
        _cockpitLayoutToDraw: compiledExtensionMethod('_cockpitLayoutToDraw() {', []),
        _cockpitClient: {
            state: clientState, layout: TEMPLATE_LAYOUT, sourcesByName: {sessions: sessionsSource},
            sourceFreshness: () => ({isStale: isSessionsStale}),
        },
        _placeLengthsAnchor() {}, _cockpitLengthsFor: () => DEFAULT_COCKPIT_LENGTHS,
        _askDisplayConfigForTheseMonitors() {}, _noteCockpitHeldBack() {}, _forgetCockpitPlacement() {},
    };
    standIn._cockpitLayerChangeNow =
        compiledExtensionMethod('_cockpitLayerChangeNow(isLayoutEvent) {', ['isLayoutEvent'], scope);
    standIn._cockpitPlacement = compiledExtensionMethod('_cockpitPlacement(layout) {', ['layout'], scope);
    standIn._decideHeldSessionsColumnCount = compiledExtensionMethod(
        '_decideHeldSessionsColumnCount(momentName, {placementInputs, lengths}) {',
        ['momentName', '{placementInputs, lengths}'], scope);
    standIn._decideColumnCountOfShownLayer =
        compiledExtensionMethod('_decideColumnCountOfShownLayer(momentName) {', ['momentName'], scope);
    return {standIn, shell, composedInputs};
}

test('extension.js, its own methods on a stand-in: the cockpit is composed once for a placement and kept: the ' +
    'first placement of a layout decides the count of the Sessions tile\'s columns as laid out, and composes with ' +
    'it; the same work area, layout and lengths again (the layout a new object, as after an answer) compose ' +
    'nothing and decide nothing; a changed work area lays the cockpit out anew, so decides and composes again; ' +
    'with no monitor there is no placement and no decision', () => {
    const {standIn, shell, composedInputs} = extensionPlacementStandIn({sessionsSource: idleSessionsSource(60)});
    const factsOf = placement => ({
        decisions: standIn._sessionsColumnCountDecisions, heldCount: standIn._heldSessionsColumnCount,
        composedCount: composedInputs.length, monitorIndex: placement.monitorIndex,
        columnCount: placement.composition?.sessions?.columnCount ?? null,
    });
    const firstPlacement = standIn._cockpitPlacement(TEMPLATE_LAYOUT);
    const first = factsOf(firstPlacement);
    const layoutFromALaterAnswer = JSON.parse(JSON.stringify(TEMPLATE_LAYOUT));
    const secondPlacement = standIn._cockpitPlacement(layoutFromALaterAnswer);
    const second = factsOf(secondPlacement);
    shell.workArea = {...FULL_HD_WORK_AREA, height: FULL_HD_WORK_AREA.height - 1};
    const onAChangedWorkArea = factsOf(standIn._cockpitPlacement(TEMPLATE_LAYOUT));
    shell.monitors = [];
    const placementWithNoMonitor = standIn._cockpitPlacement(TEMPLATE_LAYOUT);
    const laidOutOnce = {count: 1, lastMomentName: 'laid-out'};
    assertEqual({
        first, second, isTheKeptOneGivenAgain: secondPlacement.composition === firstPlacement.composition,
        onAChangedWorkArea, withNoMonitor: factsOf(placementWithNoMonitor),
        isNoPlacement: placementWithNoMonitor === NO_PLACEMENT,
    }, {
        first: {decisions: laidOutOnce, heldCount: 2, composedCount: 1, monitorIndex: 0, columnCount: 2},
        second: {decisions: laidOutOnce, heldCount: 2, composedCount: 1, monitorIndex: 0, columnCount: 2},
        isTheKeptOneGivenAgain: true,
        onAChangedWorkArea: {
            decisions: {count: 2, lastMomentName: 'laid-out'}, heldCount: 2, composedCount: 2, monitorIndex: 0,
            columnCount: 2,
        },
        withNoMonitor: {
            decisions: {count: 2, lastMomentName: 'laid-out'}, heldCount: 2, composedCount: 2, monitorIndex: null,
            columnCount: null,
        },
        isNoPlacement: true,
    });
});

test('extension.js, its own methods on a stand-in: a moment other than a laying out decides once. Where the ' +
    'placement it asks for is itself laid out anew (the work area changed while nothing of the cockpit was seen), ' +
    'that laying out is the decision and the moment adds none; either way it says whether the count held ' +
    'changed, so the layer is placed by the new composition', () => {
    const {standIn, shell} = extensionPlacementStandIn({sessionsSource: idleSessionsSource(60)});
    standIn._layer = {layout: TEMPLATE_LAYOUT};
    standIn._cockpitPlacement(TEMPLATE_LAYOUT);
    const returnMoment = SessionsColumnCountMoment.RETURN_FROM_WHOLLY_UNSEEN;
    const isChangedAtAReturn = standIn._decideColumnCountOfShownLayer(returnMoment);
    const afterAReturn = {decisions: standIn._sessionsColumnCountDecisions, heldCount: standIn._heldSessionsColumnCount};
    shell.workArea = {...FULL_HD_WORK_AREA, height: FULL_HD_WORK_AREA.height - 1};
    standIn._cockpitClient.sourcesByName.sessions = idleSessionsSource(3);
    const isChangedWhereLaidOutAnew = standIn._decideColumnCountOfShownLayer(returnMoment);
    assertEqual({
        isChangedAtAReturn, afterAReturn, isChangedWhereLaidOutAnew,
        whereLaidOutAnew: {
            decisions: standIn._sessionsColumnCountDecisions, heldCount: standIn._heldSessionsColumnCount,
        },
    }, {
        isChangedAtAReturn: false,
        afterAReturn: {decisions: {count: 2, lastMomentName: 'return-from-wholly-unseen'}, heldCount: 2},
        isChangedWhereLaidOutAnew: true,
        whereLaidOutAnew: {decisions: {count: 3, lastMomentName: 'laid-out'}, heldCount: 1},
    });
});

test('extension.js, its own methods on a stand-in: the count is decided from the sessions the Sessions tile lists, ' +
    'the rows the cockpit client holds, never the source\'s own counts; with herdr not running they are known and ' +
    'none, so two columns come down to one; sessions that are not known (no source yet, a stale one, the service ' +
    'gone) keep the count held, hold nothing where none is held, and are a decision all the same', () => {
    const afterLayingOut = options => {
        const {standIn} = extensionPlacementStandIn(options);
        standIn._cockpitPlacement(TEMPLATE_LAYOUT);
        const {count: decisionCount} = standIn._sessionsColumnCountDecisions;
        return {heldCount: standIn._heldSessionsColumnCount, decisionCount};
    };
    const sixtySessions = idleSessionsSource(60);
    assertEqual({
        // One column lists twenty sessions; the source's own counts, 450 of them, would take the second.
        twentyRows: afterLayingOut({sessionsSource: idleSessionsSource(20)}),
        sixtyRows: afterLayingOut({sessionsSource: sixtySessions}),
        herdrNotRunning: afterLayingOut(
            {sessionsSource: {herdrRunning: false, rows: null}, heldSessionsColumnCount: 2}),
        noSourceYet: [afterLayingOut({heldSessionsColumnCount: 2}), afterLayingOut({})],
        stale: afterLayingOut({sessionsSource: sixtySessions, isSessionsStale: true, heldSessionsColumnCount: 1}),
        serviceGone: afterLayingOut({
            sessionsSource: sixtySessions, clientState: VANISHED_CLIENT_STATE, heldSessionsColumnCount: 1,
        }),
    }, {
        twentyRows: {heldCount: 1, decisionCount: 1},
        sixtyRows: {heldCount: 2, decisionCount: 1},
        herdrNotRunning: {heldCount: 1, decisionCount: 1},
        noSourceYet: [{heldCount: 2, decisionCount: 1}, {heldCount: null, decisionCount: 1}],
        stale: {heldCount: 1, decisionCount: 1},
        serviceGone: {heldCount: 1, decisionCount: 1},
    });
});

test('extension.js, its own methods on a stand-in: a layout that is no longer to be drawn (the cockpit not ' +
    'configured, no layout, the layout that failed in this enable) forgets what was kept for it at the layer\'s ' +
    'next decision, which removes a shown layer: the kept composition, so a layout drawn again is composed ' +
    'afresh, and the layer\'s decision as the measurer\'s reader, where there is a measurer; a layout still to be ' +
    'drawn forgets nothing', () => {
    const forgetCockpitPlacement = compiledExtensionMethod('_forgetCockpitPlacement() {', []);
    const decisionAfter = (changeTheSituation, {hasMeasurer = true} = {}) => {
        const {standIn, composedInputs} = extensionPlacementStandIn();
        const readerShowings = [];
        standIn._forgetCockpitPlacement = forgetCockpitPlacement;
        addTheLayerReader(standIn);
        // Shown since the layout's first placement, a tile of it seen.
        Object.assign(standIn, {_isCockpitLayoutToDraw: true, _isLayerReaderShowing: true});
        standIn._lengthsMeasurer = hasMeasurer
            ? {setReaderShowing: (readerName, isShowing) => readerShowings.push([readerName, isShowing])} : null;
        const firstChange = standIn._cockpitLayerChangeNow(true);
        standIn._layer = {layout: TEMPLATE_LAYOUT};
        const isKeptBefore = standIn._keptCockpitComposition.composition !== null;
        changeTheSituation(standIn);
        const layerChange = standIn._cockpitLayerChangeNow(false);
        const isKeptAfter = standIn._keptCockpitComposition.composition !== null;
        return {firstChange, isKeptBefore, layerChange, isKeptAfter, readerShowings, composed: composedInputs.length};
    };
    const forgotten = readerShowings => ({
        firstChange: 'add', isKeptBefore: true, layerChange: 'remove', isKeptAfter: false, readerShowings, composed: 1,
    });
    const notShowingTheReader = [['the layer\'s decision', false]];
    assertEqual({
        notConfigured: decisionAfter(standIn => {
            standIn._cockpitClient.state = SKIPPED_CLIENT_STATE;
        }),
        noLayout: decisionAfter(standIn => {
            standIn._cockpitClient.layout = null;
        }),
        theLayoutThatFailed: decisionAfter(standIn => {
            standIn._failedCockpitLayout = JSON.parse(JSON.stringify(TEMPLATE_LAYOUT));
        }),
        notConfiguredWithNoMeasurer: decisionAfter(standIn => {
            standIn._cockpitClient.state = SKIPPED_CLIENT_STATE;
        }, {hasMeasurer: false}),
        stillToDraw: decisionAfter(() => {}),
    }, {
        notConfigured: forgotten(notShowingTheReader),
        noLayout: forgotten(notShowingTheReader),
        theLayoutThatFailed: forgotten(notShowingTheReader),
        notConfiguredWithNoMeasurer: forgotten([]),
        stillToDraw: {
            firstChange: 'add', isKeptBefore: true, layerChange: 'none', isKeptAfter: true, readerShowings: [],
            composed: 1,
        },
    });
});

test('extension.js, its own methods on a stand-in: the v2 card goes back top right as the layer is removed and as ' +
    'a layer fails: the layer is forgotten before it is destroyed, then the card is taken out of the parent it ' +
    'has, added to the background group, and its width followed again; a failure first remembers the client\'s ' +
    'layout as the one that failed and writes one line under the layer\'s key, and destroys nothing where no ' +
    'layer is left (one that failed to build has destroyed itself)', () => {
    const calls = [];
    const backgroundGroup = {add_child: () => calls.push('card added to the background group')};
    const scope = {
        Main: {layoutManager: {_backgroundGroup: backgroundGroup}}, describeErrorWithStack: error => error.message,
        COCKPIT_LAYER_FAILURE_LOG_KEY: 'the layer\'s key',
    };
    const methods = {
        _removeCockpitLayer: compiledExtensionMethod('_removeCockpitLayer() {', [], scope),
        _fallBackToTopRightCard: compiledExtensionMethod('_fallBackToTopRightCard(error) {', ['error'], scope),
        _putCardTopRight: compiledExtensionMethod('_putCardTopRight() {', [], scope),
        _followCardWidth: compiledExtensionMethod('_followCardWidth() {', [], scope),
    };
    const extensionWith = ({hasLayer, hasCardParent}) => {
        const cardParent = {remove_child: () => calls.push('card taken out of its parent')};
        const standIn = {
            _cockpitLayoutToDraw: compiledExtensionMethod('_cockpitLayoutToDraw() {', []),
            ...methods, _failedCockpitLayout: null, _cockpitClient: {layout: TEMPLATE_LAYOUT},
            _errorLog: {log: (line, logKey) => calls.push(`logged under ${logKey}: ${line}`)},
            _card: {
                get_parent: () => hasCardParent ? cardParent : null,
                connectObject: signalName => calls.push(`card's ${signalName} followed`),
            },
        };
        standIn._layer = hasLayer
            ? {destroy: () => calls.push(`layer destroyed, the extension holding ${standIn._layer}`)} : null;
        return standIn;
    };
    const callsOf = step => layerCallsOf(calls, step);
    const afterAFailedRebuild = extensionWith({hasLayer: true, hasCardParent: false});
    const cardPutBack = ['card added to the background group', 'card\'s notify::width followed'];
    assertEqual({
        removal: callsOf(() => extensionWith({hasLayer: true, hasCardParent: false})._removeCockpitLayer()),
        removalWithTheCardLeftInAParent:
            callsOf(() => extensionWith({hasLayer: true, hasCardParent: true})._removeCockpitLayer()),
        failedRebuild: callsOf(() => afterAFailedRebuild._fallBackToTopRightCard(new Error('no tile'))),
        failedLayoutRemembered: afterAFailedRebuild._failedCockpitLayout === TEMPLATE_LAYOUT,
        failedBuild: callsOf(() =>
            extensionWith({hasLayer: false, hasCardParent: false})._fallBackToTopRightCard(new Error('no layer'))),
    }, {
        removal: ['layer destroyed, the extension holding null', ...cardPutBack],
        removalWithTheCardLeftInAParent:
            ['layer destroyed, the extension holding null', 'card taken out of its parent', ...cardPutBack],
        failedRebuild: [
            'logged under the layer\'s key: could not draw the cockpit layer, so the card is drawn top right: no tile',
            'layer destroyed, the extension holding null', ...cardPutBack,
        ],
        failedLayoutRemembered: true,
        failedBuild: [
            'logged under the layer\'s key: could not draw the cockpit layer, so the card is drawn top right: ' +
                'no layer',
            ...cardPutBack,
        ],
    });
});

/** What the extension holds of the last cover check before any: nothing of the cockpit seen. */
const NOTHING_SEEN_BEFORE_A_CHECK = Object.freeze({isCockpitLayerShown: false, visiblePartIds: []});

/**
 * A stand-in for the extension in the middle of an enable, to tear down: every part a recorder, a composition kept,
 * a cover check recorded, an answer awaited, groups measured for and a placement owed.
 *
 * @param {object} situation - What the cockpit client and the extension hold.
 * @param {string} situation.clientState - The cockpit client's state.
 * @param {object|null} situation.failedLayout - The layout that failed in this enable, or null.
 * @returns {{standIn: object, calls: string[]}} The stand-in, and what its parts were told, in order.
 */
function extensionStandInToTearDown({clientState, failedLayout}) {
    const calls = [];
    const standIn = {
        _cockpitLayoutToDraw: compiledExtensionMethod('_cockpitLayoutToDraw() {', []),
        _lastGoodClockLabel: '14:02', _lastCockpitLayout: null, _failedCockpitLayout: failedLayout,
        _heldSessionsColumnCount: 2, _keptCockpitComposition: new KeptCockpitComposition(),
        _isSessionsFirstAnswerAwaited: true, _placementsOwedAfterStartup: 1, _measuredGroups: TEMPLATE_GROUPS,
        _lastCockpitSeen: {isCockpitLayerShown: true, visiblePartIds: ['sessions'], isOverviewVisible: false},
        _cardCoverListenerId: 1, _cockpitListenerId: 2, _agentsHistoryListenerId: 3, _dropdownMenu: null,
        _agentsRecorder: {holdAcrossDisable() {}},
        _logTearDownFailure: (stepName, error) => calls.push(`could not ${stepName}: ${error.message}`),
        _disconnectCoveringWindows() {}, _cancelCardCoverCheck() {}, _removeCoverFallbackTimer() {},
        _cancelCardPlacement() {},
    };
    const partNamesByField = {
        _layer: 'layer', _card: 'card', _indicator: 'indicator', _lengthsMeasurer: 'measurer',
        _lengthsAnchor: 'anchor', _cockpitClient: 'cockpit client', _client: 'client',
        _displayConfigReader: 'DisplayConfig reader',
    };
    for (const [fieldName, partName] of Object.entries(partNamesByField)) {
        standIn[fieldName] = {
            disconnectObject() {}, removeHistoryListener() {}, removeListener() {},
            destroy: () => calls.push(`${partName} destroyed${standIn[fieldName] === null ? '' : ' while still held'}`),
        };
    }
    Object.assign(standIn._cockpitClient, {state: clientState, layout: TEMPLATE_LAYOUT});
    standIn._client.lastGoodClockLabel = '14:07';
    standIn._keptCockpitComposition.compositionFor({
        workArea: FULL_HD_WORK_AREA, groups: TEMPLATE_GROUPS, sizes: DEFAULT_COCKPIT_LENGTHS.sheet,
        sessionsColumnCount: 2,
    });
    return {standIn, calls};
}

test('extension.js, its own methods on a stand-in: the teardown forgets what belongs to one enable (the kept ' +
    'composition, the last cover check\'s record, the awaited answer, the groups measured for, the placements ' +
    'owed after startup) and keeps what crosses enables: the last good clock label, the layout the layer was ' +
    'drawn from and, beside it, the count of the Sessions tile\'s columns, dropped only where no layout is kept ' +
    '(the cockpit not configured, the layout that failed); each part is destroyed once its field is cleared, the ' +
    'layer first', () => {
    const disconnecting = {disconnectObject() {}};
    const tearDown = compiledExtensionMethod('_tearDown() {', [], {
        Main: {overview: disconnecting, layoutManager: disconnecting},
        global: {display: disconnecting, window_manager: disconnecting, workspace_manager: disconnecting},
        runEveryStep, cockpitLayoutToKeep, NOTHING_OF_THE_COCKPIT_SEEN: NOTHING_SEEN_BEFORE_A_CHECK,
        IS_ANY_PART_VISIBLE_BEFORE_COVER_CHECK: true, VISIBLE_PART_IDS_BEFORE_COVER_CHECK: ['system'],
    });
    const tornDown = situation => {
        const {standIn, calls} = extensionStandInToTearDown(situation);
        tearDown.call(standIn);
        return {
            keptAcrossEnables: {
                clockLabel: standIn._lastGoodClockLabel,
                isTheLayoutKept: standIn._lastCockpitLayout === TEMPLATE_LAYOUT,
                heldSessionsColumnCount: standIn._heldSessionsColumnCount,
            },
            forgotten: {
                isACompositionKept: standIn._keptCockpitComposition.composition !== null,
                isNothingSeen: standIn._lastCockpitSeen === NOTHING_SEEN_BEFORE_A_CHECK,
                isSessionsFirstAnswerAwaited: standIn._isSessionsFirstAnswerAwaited,
                measuredGroups: standIn._measuredGroups,
                placementsOwedAfterStartup: standIn._placementsOwedAfterStartup,
                failedLayout: standIn._failedCockpitLayout,
            },
            calls,
        };
    };
    const everythingOfOneEnableForgotten = {
        isACompositionKept: false, isNothingSeen: true, isSessionsFirstAnswerAwaited: false, measuredGroups: null,
        placementsOwedAfterStartup: 0, failedLayout: null,
    };
    const everyPartDestroyedOnceCleared = [
        'DisplayConfig reader destroyed', 'layer destroyed', 'card destroyed', 'indicator destroyed',
        'measurer destroyed', 'anchor destroyed', 'cockpit client destroyed', 'client destroyed',
    ];
    const tornDownKeeping = keptAcrossEnables =>
        ({keptAcrossEnables, forgotten: everythingOfOneEnableForgotten, calls: everyPartDestroyedOnceCleared});
    assertEqual({
        drawn: tornDown({clientState: LIVE_CLIENT_STATE, failedLayout: null}),
        serviceGone: tornDown({clientState: VANISHED_CLIENT_STATE, failedLayout: null}),
        notConfigured: tornDown({clientState: SKIPPED_CLIENT_STATE, failedLayout: null}),
        theLayoutFailed:
            tornDown({clientState: LIVE_CLIENT_STATE, failedLayout: JSON.parse(JSON.stringify(TEMPLATE_LAYOUT))}),
    }, {
        drawn: tornDownKeeping({clockLabel: '14:07', isTheLayoutKept: true, heldSessionsColumnCount: 2}),
        serviceGone: tornDownKeeping({clockLabel: '14:07', isTheLayoutKept: true, heldSessionsColumnCount: 2}),
        notConfigured: tornDownKeeping({clockLabel: '14:07', isTheLayoutKept: false, heldSessionsColumnCount: null}),
        theLayoutFailed:
            tornDownKeeping({clockLabel: '14:07', isTheLayoutKept: false, heldSessionsColumnCount: null}),
    });
});

/**
 * A stand-in for the extension whose layer is laid out later than the enable: the placement's stand-in
 * (extensionPlacementStandIn) with the extension's own decision at the sessions' first answer, compiled from
 * extension.js, and placements counted as they are queued.
 *
 * @param {object} [options] - What the stand-in starts with (extensionPlacementStandIn).
 * @returns {{standIn: object, queuedPlacements: {count: number}, factsNow: function(): object}} The stand-in, how
 *     many placements it has queued, and what a row reads of it at a point.
 */
function extensionStandInAwaitingSessions(options) {
    const {standIn} = extensionPlacementStandIn(options);
    const queuedPlacements = {count: 0};
    standIn._isSessionsFirstAnswerAwaited = false;
    standIn._queueCardPlacement = () => queuedPlacements.count++;
    standIn._decideColumnCountAtFirstSessionsAnswer =
        compiledExtensionMethod('_decideColumnCountAtFirstSessionsAnswer() {', [],
            {sessionCountByStateOf, cockpitClientSessionsSource, sessionsFirstAnswerStep, SessionsColumnCountMoment});
    const factsNow = () => ({
        isAwaited: standIn._isSessionsFirstAnswerAwaited, decisions: standIn._sessionsColumnCountDecisions,
        heldCount: standIn._heldSessionsColumnCount, queuedPlacementCount: queuedPlacements.count,
    });
    return {standIn, queuedPlacements, factsNow};
}

test('extension.js, its own methods on a stand-in: a cockpit first laid out before the sessions are known holds ' +
    'no count and awaits their first answer, wherever the laying out comes from. At a login the service\'s first ' +
    'state can come before herdr was read: the layer is laid out with one column and nothing held, and the ' +
    'Changed that brings 34 sessions decides afresh, as an unlock, two columns, and queues a placement; a single ' +
    'column held from the laying out would have stayed. Once answered, a later event decides nothing', () => {
    const {standIn, factsNow} = extensionStandInAwaitingSessions({sessionsSource: null});
    standIn._layer = {layout: TEMPLATE_LAYOUT};
    const laidOutPlacement = standIn._cockpitPlacement(TEMPLATE_LAYOUT);
    const laidOutWithoutTheSessions =
        {...factsNow(), composedColumnCount: laidOutPlacement.composition.sessions.columnCount};
    standIn._decideColumnCountAtFirstSessionsAnswer();
    const anEventBeforeTheyAreKnown = factsNow();
    standIn._cockpitClient.sourcesByName.sessions = idleSessionsSource(34);
    standIn._decideColumnCountAtFirstSessionsAnswer();
    const theirFirstAnswer = factsNow();
    standIn._cockpitClient.sourcesByName.sessions = idleSessionsSource(80);
    standIn._decideColumnCountAtFirstSessionsAnswer();
    const laidOut = {count: 1, lastMomentName: 'laid-out'};
    const answered = {
        isAwaited: false, decisions: {count: 2, lastMomentName: 'unlock'}, heldCount: 2, queuedPlacementCount: 1,
    };
    assertEqual({laidOutWithoutTheSessions, anEventBeforeTheyAreKnown, theirFirstAnswer, aLaterEvent: factsNow()}, {
        laidOutWithoutTheSessions: {
            isAwaited: true, decisions: laidOut, heldCount: null, queuedPlacementCount: 0, composedColumnCount: 1,
        },
        anEventBeforeTheyAreKnown: {isAwaited: true, decisions: laidOut, heldCount: null, queuedPlacementCount: 0},
        theirFirstAnswer: answered,
        aLaterEvent: answered,
    });
});

test('extension.js, its own methods on a stand-in: a layer added after the enable (DisplayConfig\'s answer moving ' +
    'the cockpit onto a monitor it fits) is laid out then. With the sessions still not known it awaits their ' +
    'first answer, which decides from the count kept across the lock; with the sessions already known the laying ' +
    'out decides with them, and nothing is awaited', () => {
    const addedLater = ({sessionsSourceAtTheAdd, heldSessionsColumnCount}) => {
        const {standIn, factsNow} = extensionStandInAwaitingSessions(
            {sessionsSource: sessionsSourceAtTheAdd, heldSessionsColumnCount});
        const atTheEnable = factsNow();
        standIn._layer = {layout: TEMPLATE_LAYOUT};
        standIn._cockpitPlacement(TEMPLATE_LAYOUT);
        const atTheAdd = factsNow();
        standIn._cockpitClient.sourcesByName.sessions = idleSessionsSource(60);
        standIn._decideColumnCountAtFirstSessionsAnswer();
        return {atTheEnable, atTheAdd, atTheNextEvent: factsNow()};
    };
    const nothingDecided = {count: 0, lastMomentName: null};
    const laidOut = {count: 1, lastMomentName: 'laid-out'};
    assertEqual({
        sessionsNotKnownAtTheAdd: addedLater({sessionsSourceAtTheAdd: null, heldSessionsColumnCount: 1}),
        sessionsKnownAtTheAdd: addedLater(
            {sessionsSourceAtTheAdd: idleSessionsSource(60), heldSessionsColumnCount: 1}),
    }, {
        sessionsNotKnownAtTheAdd: {
            atTheEnable: {isAwaited: false, decisions: nothingDecided, heldCount: 1, queuedPlacementCount: 0},
            atTheAdd: {isAwaited: true, decisions: laidOut, heldCount: 1, queuedPlacementCount: 0},
            atTheNextEvent: {
                isAwaited: false, decisions: {count: 2, lastMomentName: 'unlock'}, heldCount: 2,
                queuedPlacementCount: 1,
            },
        },
        sessionsKnownAtTheAdd: {
            atTheEnable: {isAwaited: false, decisions: nothingDecided, heldCount: 1, queuedPlacementCount: 0},
            atTheAdd: {isAwaited: false, decisions: laidOut, heldCount: 2, queuedPlacementCount: 0},
            atTheNextEvent: {isAwaited: false, decisions: laidOut, heldCount: 2, queuedPlacementCount: 0},
        },
    });
});

/**
 * A stand-in for the extension with a layer of the template shown, whose cover a row sets: the placement's stand-in
 * (extensionPlacementStandIn) with the extension's own cover check and its return from wholly unseen, compiled from
 * extension.js. The cockpit is laid out once before the first check, as the layer's add does.
 *
 * @param {object} [options] - What the stand-in starts with (extensionPlacementStandIn).
 * @returns {{standIn: object, composedInputs: object[], cover: {visibleCardIds: string[], coveredCardIds: string[],
 *     coverAfterAPlacement: object|null, readCount: number, placedCompositions: object[], freezes: string[]}}} The
 *     stand-in, what its kept composition computed, and its cover: the tiles a row makes visible and covered, the
 *     cover a row has the next placement leave (the tiles where they stand after it), how often the cover was read,
 *     each composition the layer was placed by, and each freeze and reveal the check asked for, in order.
 */
function extensionCoverStandIn(options) {
    const {standIn, composedInputs} = extensionPlacementStandIn(options);
    const cover = {
        visibleCardIds: [], coveredCardIds: [], coverAfterAPlacement: null, readCount: 0, placedCompositions: [],
        freezes: [],
    };
    Object.assign(standIn, {
        _card: {placeOnPrimaryMonitor() {}}, _isOverviewVisible: false, _ticksSinceCoverCheck: 0,
        _frozenPaintedAtUsecByPartId: {}, _isAnyPartVisible: true, _visiblePartIds: [],
        _lastCockpitSeen: {isCockpitLayerShown: false, visiblePartIds: [], isOverviewVisible: false},
        _layer: {
            layout: TEMPLATE_LAYOUT, setInteractive() {},
            placeComposition: (_monitorIndex, composition) => {
                cover.placedCompositions.push(composition);
                // A placement moves the tiles: the cover is then what the row said it leaves, where it said so.
                Object.assign(cover, cover.coverAfterAPlacement ?? {}, {coverAfterAPlacement: null});
            },
        },
        _readCardCover: () => {
            cover.readCount++;
            return {
                isCovered: cover.visibleCardIds.length === 0, coveredCardIds: [...cover.coveredCardIds],
                coveringWindows: [], visibleCardIds: [...cover.visibleCardIds], isCockpitInteractive: true,
            };
        },
        _setPartFrozen: (cardId, isFrozen) => cover.freezes.push(`${cardId} ${isFrozen ? 'frozen' : 'shown'}`),
        _syncCockpitWatch() {}, _syncCoverFallbackTimer() {}, _syncDetailWatch() {},
        _followCoveringWindows() {}, _fallBackToTopRightCard() {},
        // A return whose read is fresh: the measurer has nothing to read again, and tells nothing.
        _readLengthsAgainAtReturn: () => false,
    });
    standIn._syncCardCover = compiledExtensionMethod('_syncCardCover() {', [],
        {SessionsColumnCountMoment, GLib, frozenPaintStamps: ({stampsByCardId}) => stampsByCardId});
    standIn._noteCockpitSeen = compiledExtensionMethod('_noteCockpitSeen(visiblePartIds) {', ['visiblePartIds'],
        {cockpitReturnsFromWhollyUnseen});
    standIn._placeAgainAtReturnAndReadCover = compiledExtensionMethod('_placeAgainAtReturnAndReadCover() {', []);
    standIn._placeCockpitLayer = compiledExtensionMethod('_placeCockpitLayer() {', []);
    standIn._onOverviewVisibilityChanged =
        compiledExtensionMethod('_onOverviewVisibilityChanged(isOverviewVisible) {', ['isOverviewVisible']);
    standIn._onOverviewHidden = compiledExtensionMethod('_onOverviewHidden() {', []);
    standIn._cockpitPlacement(TEMPLATE_LAYOUT);
    return {standIn, composedInputs, cover};
}

test('extension.js, its own methods on a stand-in: a cover check that finds a tile visible where the last found ' +
    'none decides the count once, as a return from wholly unseen; where the count changed, the layer is placed by ' +
    'the new composition and the cover read again, and that second read decides nothing; a first check after the ' +
    'layer\'s add, a check with every tile covered, and one tile seen becoming two decide nothing; the overview ' +
    'closing over a seen tile decides at the check its close runs (the close is recorded before the cover is ' +
    'checked), and over covered tiles does not', () => {
    const {standIn, composedInputs, cover} = extensionCoverStandIn({sessionsSource: idleSessionsSource(20)});
    const checkWith = (visibleCardIds, checkTheCover = () => standIn._syncCardCover()) => {
        const readsBefore = cover.readCount;
        const placementsBefore = cover.placedCompositions.length;
        cover.visibleCardIds = visibleCardIds;
        checkTheCover();
        return {
            decisions: standIn._sessionsColumnCountDecisions, heldCount: standIn._heldSessionsColumnCount,
            coverReads: cover.readCount - readsBefore, placements: cover.placedCompositions.length - placementsBefore,
        };
    };
    const overviewShownThenClosedOver = visibleCardIds => {
        standIn._onOverviewVisibilityChanged(true);
        return checkWith(visibleCardIds, () => standIn._onOverviewHidden());
    };
    const afterTheAdd = checkWith(['system']);
    const everyTileCovered = checkWith([]);
    // Forty sessions more while nothing of the cockpit was seen: one column no longer lists them.
    standIn._cockpitClient.sourcesByName.sessions = idleSessionsSource(60);
    const tileSeenAgain = checkWith(['sessions']);
    const laidOut = {count: 1, lastMomentName: 'laid-out'};
    const returned = count => ({count, lastMomentName: 'return-from-wholly-unseen'});
    assertEqual({
        afterTheAdd, everyTileCovered, tileSeenAgain,
        placedWithColumns: cover.placedCompositions.map(composition => composition.sessions.columnCount),
        composedCount: composedInputs.length,
        oneSeenToTwo: checkWith(['sessions', 'apps']),
        overviewClosedOverASeenTile: overviewShownThenClosedOver(['sessions']),
        overviewClosedOverCoveredTiles: overviewShownThenClosedOver([]),
    }, {
        afterTheAdd: {decisions: laidOut, heldCount: 1, coverReads: 1, placements: 0},
        everyTileCovered: {decisions: laidOut, heldCount: 1, coverReads: 1, placements: 0},
        tileSeenAgain: {decisions: returned(2), heldCount: 2, coverReads: 2, placements: 1},
        placedWithColumns: [2],
        // The first placement's, and the one for the new count.
        composedCount: 2,
        oneSeenToTwo: {decisions: returned(2), heldCount: 2, coverReads: 1, placements: 0},
        overviewClosedOverASeenTile: {decisions: returned(3), heldCount: 2, coverReads: 1, placements: 0},
        overviewClosedOverCoveredTiles: {decisions: returned(3), heldCount: 2, coverReads: 1, placements: 0},
    });
});

test('extension.js, its own methods on a stand-in: a return whose place-again read finds every part covered (its ' +
    'own placement moved them under the windows) keeps the return: that read freezes what it finds covered and ' +
    'records no wholly-unseen state, so a part seen at the next check decides nothing; an ordinary check that finds ' +
    'every part covered after it starts a new one, and the part seen after that is a return', () => {
    const {standIn, cover} = extensionCoverStandIn({sessionsSource: idleSessionsSource(20)});
    const decisionsAfterACheckWith = visibleCardIds => {
        cover.visibleCardIds = visibleCardIds;
        standIn._syncCardCover();
        return {...standIn._sessionsColumnCountDecisions};
    };
    decisionsAfterACheckWith(['system']);
    decisionsAfterACheckWith([]);
    // Forty sessions more while nothing was seen: the return's new count places the layer again, and that
    // placement leaves every tile under the windows.
    standIn._cockpitClient.sourcesByName.sessions = idleSessionsSource(60);
    const everyTileId = ['system', 'apps', 'connections', 'sessions'];
    cover.coverAfterAPlacement = {visibleCardIds: [], coveredCardIds: everyTileId};
    const freezesBefore = cover.freezes.length;
    const theReturn = decisionsAfterACheckWith(['sessions']);
    const freezesAtTheReturn = cover.freezes.slice(freezesBefore);
    const returned = count => ({count, lastMomentName: 'return-from-wholly-unseen'});
    assertEqual({
        theReturn, freezesAtTheReturn,
        aPartSeenAtTheNextCheck: decisionsAfterACheckWith(['sessions']),
        everyPartCoveredAtAnOrdinaryCheck: decisionsAfterACheckWith([]),
        aPartSeenAfterThat: decisionsAfterACheckWith(['apps']),
    }, {
        theReturn: returned(2),
        freezesAtTheReturn: everyTileId.map(cardId => `${cardId} frozen`),
        aPartSeenAtTheNextCheck: returned(2),
        everyPartCoveredAtAnOrdinaryCheck: returned(2),
        aPartSeenAfterThat: returned(3),
    });
});

/**
 * Gives a stand-in for the extension the layer reader's own methods, compiled from extension.js, and what they read:
 * the cover's last record (a tile seen) and the overview hidden, unless the stand-in has its own.
 *
 * @param {object} standIn - The stand-in.
 * @returns {void}
 */
function addTheLayerReader(standIn) {
    standIn._visiblePartIds ??= ['system'];
    standIn._isOverviewVisible ??= false;
    standIn._isLayerReaderShowing ??= false;
    standIn._isCockpitLayoutToDraw ??= false;
    standIn._surfacesSeen = compiledExtensionMethod('_surfacesSeen() {', [], {cockpitSurfacesSeen});
    standIn._syncLayerReader = compiledExtensionMethod('_syncLayerReader() {', [], {isCockpitLayerReaderShowing});
    standIn._setLayerReaderShowing = compiledExtensionMethod('_setLayerReaderShowing(isShowing) {', ['isShowing'],
        {COCKPIT_LAYER_READER_NAME: 'the layer\'s decision'});
}

test('extension.js, its own methods on a stand-in: the layer\'s reader is told the rule\'s answer only on a change: ' +
    'shown while a layout is to be drawn and a part of the cockpit is seen outside the overview, or no layer is ' +
    'shown (held back); hidden with every part covered, under the overview, and once the layout is forgotten; with ' +
    'no measurer nothing is told and the record still follows', () => {
    const readerCalls = [];
    const standIn = {_layer: {name: 'the layer'}, _visiblePartIds: [], _isOverviewVisible: false};
    addTheLayerReader(standIn);
    standIn._lengthsMeasurer = {
        setReaderShowing: (readerName, isShowing) => readerCalls.push(`${readerName} ${isShowing}`),
    };
    const callsOf = step => {
        readerCalls.length = 0;
        step();
        standIn._syncLayerReader();
        return [...readerCalls];
    };
    const noMeasurer = {_layer: null, _isCockpitLayoutToDraw: true, _lengthsMeasurer: null};
    addTheLayerReader(noMeasurer);
    noMeasurer._syncLayerReader();
    assertEqual({
        noLayoutYet: callsOf(() => {}),
        laidOutEveryPartCovered: callsOf(() => {
            standIn._isCockpitLayoutToDraw = true;
        }),
        aPlateSeen: callsOf(() => {
            standIn._visiblePartIds = ['plate:0'];
        }),
        theSameAgain: callsOf(() => {}),
        theOverviewShown: callsOf(() => {
            standIn._isOverviewVisible = true;
        }),
        theOverviewHidden: callsOf(() => {
            standIn._isOverviewVisible = false;
        }),
        everyPartCovered: callsOf(() => {
            standIn._visiblePartIds = [];
        }),
        heldBack: callsOf(() => {
            standIn._layer = null;
        }),
        forgotten: callsOf(() => {
            standIn._isCockpitLayoutToDraw = false;
        }),
        noMeasurerHeldBack: noMeasurer._isLayerReaderShowing,
    }, {
        noLayoutYet: [], laidOutEveryPartCovered: [], aPlateSeen: ['the layer\'s decision true'], theSameAgain: [],
        theOverviewShown: ['the layer\'s decision false'], theOverviewHidden: ['the layer\'s decision true'],
        everyPartCovered: ['the layer\'s decision false'], heldBack: ['the layer\'s decision true'],
        forgotten: ['the layer\'s decision false'], noMeasurerHeldBack: true,
    });
});

/** extension.js _cockpitLengthsFor: the six getters a placement asks the measurer, in the order it asks them. */
const LENGTHS_GETTER_NAMES = [
    'sheet', 'plateLegendWidthsPx', 'sessionsLengths', 'textWidthsPx', 'lineBoxesPx', 'countSlotWidthPx',
];

/**
 * A text measurer for the extension's own methods that records what they ask of it, in order: the layer's reader
 * shown or hidden, the groups set, the last read taken, a read again, and the getters (one 'getters' for the six a
 * placement asks, at the first of them, which is where a stale read is read again).
 *
 * @param {object} [options] - How it answers.
 * @param {function(object): boolean} [options.readAgain] - readAgainIfStale's answer, given the measurer.
 * @returns {object} The measurer, its asks under `asks` and the lengths it answers under `lengths`.
 */
function recordingLengthsMeasurer({readAgain = () => false} = {}) {
    const asks = [];
    const measurer = {
        asks, lengths: DEFAULT_COCKPIT_LENGTHS,
        setGroups: () => asks.push('set groups'),
        setReaderShowing: (_readerName, isShowing) => asks.push(`reader ${isShowing}`),
        lastReadLengths: () => {
            asks.push('last read');
            return measurer.lengths;
        },
        readAgainIfStale: () => {
            asks.push('read again if stale');
            return readAgain(measurer);
        },
    };
    for (const getterName of LENGTHS_GETTER_NAMES) {
        Object.defineProperty(measurer, getterName, {get: () => {
            if (getterName === LENGTHS_GETTER_NAMES[0])
                asks.push('getters');
            return measurer.lengths[getterName];
        }});
    }
    return measurer;
}

/**
 * Gives a cover stand-in (extensionCoverStandIn) the extension's own lengths methods, compiled from extension.js,
 * over a measurer: the read for a placement, the return's read again, and the layer's reader; the layout to draw
 * and its groups already measured, as after the layer's add.
 *
 * @param {object} standIn - The cover stand-in.
 * @param {object|null} lengthsMeasurer - The measurer, or null for none.
 * @param {string[]} loggedFailures - Where each journal line of a failure to measure goes.
 * @returns {void}
 */
function addTheLengthsMethods(standIn, lengthsMeasurer, loggedFailures) {
    addTheLayerReader(standIn);
    Object.assign(standIn, {
        _isCockpitLayoutToDraw: true, _measuredGroups: TEMPLATE_LAYOUT.groups, _lengthsMeasurer: lengthsMeasurer,
        _logLengthsFailure: (error, consequence) => loggedFailures.push(`${error.message}, ${consequence}`),
    });
    standIn._cockpitLengthsFor = compiledExtensionMethod('_cockpitLengthsFor(groups) {', ['groups'],
        {DEFAULT_COCKPIT_LENGTHS, isSameAsJson, LENGTHS_READ_FAILURE_CONSEQUENCE: 'the default lengths'});
    standIn._readLengthsAgainAtReturn = compiledExtensionMethod('_readLengthsAgainAtReturn(visiblePartIds) {',
        ['visiblePartIds'], {LENGTHS_READ_AGAIN_FAILURE_CONSEQUENCE: 'the last read kept'});
}

test('extension.js, its own methods on a stand-in: at a return from wholly unseen the parts seen are recorded first, ' +
    'so the layer\'s reader is shown once and never hidden in the return, and the measurer reads again if a change ' +
    'while nothing was seen is still to tell; the return then decides the count, once: as the laid-out moment where ' +
    'the lengths moved, as the return where they did not, where there is no measurer, and where the read throws ' +
    '(one journal line); where a change was told, the layer is placed in the same check and the cover read ' +
    'again', () => {
    const movedLengths = {...DEFAULT_COCKPIT_LENGTHS, plateLegendWidthsPx: TEMPLATE_GROUPS.map(() => 1)};
    const returnWith = ({readAgain, hasMeasurer = true}) => {
        const {standIn, cover} = extensionCoverStandIn({sessionsSource: idleSessionsSource(20)});
        const loggedFailures = [];
        const measurer = hasMeasurer ? recordingLengthsMeasurer({readAgain}) : null;
        addTheLengthsMethods(standIn, measurer, loggedFailures);
        cover.visibleCardIds = [];
        standIn._syncCardCover();
        const decisionsBefore = standIn._sessionsColumnCountDecisions.count;
        const placementsBefore = cover.placedCompositions.length;
        const readsBefore = cover.readCount;
        cover.visibleCardIds = ['plate:0'];
        standIn._syncCardCover();
        return {
            asks: measurer?.asks ?? [], loggedFailures,
            decided: standIn._sessionsColumnCountDecisions.count - decisionsBefore,
            lastMomentName: standIn._sessionsColumnCountDecisions.lastMomentName,
            placementsInTheCheck: cover.placedCompositions.length - placementsBefore,
            coverReads: cover.readCount - readsBefore,
        };
    };
    const readAndToldAtReturn = ['reader true', 'read again if stale', 'getters'];
    assertEqual({
        aChangeTold: returnWith({readAgain: measurer => {
            measurer.lengths = movedLengths;
            return true;
        }}),
        noChangeTold: returnWith({readAgain: () => false}),
        noMeasurer: returnWith({readAgain: () => true, hasMeasurer: false}),
        theReadThrows: returnWith({readAgain: () => {
            throw new Error('no label');
        }}),
    }, {
        aChangeTold: {
            asks: [...readAndToldAtReturn, 'getters'], loggedFailures: [], decided: 1, lastMomentName: 'laid-out',
            placementsInTheCheck: 1, coverReads: 2,
        },
        noChangeTold: {
            asks: readAndToldAtReturn, loggedFailures: [], decided: 1, lastMomentName: 'return-from-wholly-unseen',
            placementsInTheCheck: 0, coverReads: 1,
        },
        noMeasurer: {
            asks: [], loggedFailures: [], decided: 1, lastMomentName: 'return-from-wholly-unseen',
            placementsInTheCheck: 0, coverReads: 1,
        },
        theReadThrows: {
            asks: readAndToldAtReturn, loggedFailures: ['no label, the last read kept'], decided: 1,
            lastMomentName: 'return-from-wholly-unseen', placementsInTheCheck: 0, coverReads: 1,
        },
    });
});

test('extension.js, its own methods on a stand-in: a cockpit client event while every part of the cockpit is ' +
    'covered decides the layer from the measurer\'s last read and asks no getter, so a stale read stays stale for ' +
    'the return: the layer\'s change and the count at the sessions\' first answer each take the last read; with a ' +
    'part seen again, the same event asks the getters', () => {
    const {standIn, cover} = extensionCoverStandIn({sessionsSource: idleSessionsSource(20)});
    const measurer = recordingLengthsMeasurer();
    addTheLengthsMethods(standIn, measurer, []);
    // The cover check's watch update is where the layer's reader is told what the check found.
    standIn._syncCockpitWatch = () => standIn._syncLayerReader();
    const asksOf = step => {
        measurer.asks.length = 0;
        step();
        return [...measurer.asks];
    };
    const checkWith = visibleCardIds => asksOf(() => {
        cover.visibleCardIds = visibleCardIds;
        standIn._syncCardCover();
    });
    const aCockpitClientEvent = () => asksOf(() => {
        standIn._cockpitLayerChangeNow(false);
        standIn._decideColumnCountOfShownLayer(SessionsColumnCountMoment.UNLOCK);
    });
    assertEqual({
        aTileSeen: checkWith(['system']), everyPartCovered: checkWith([]), anEventCovered: aCockpitClientEvent(),
        aPlateSeenAgain: checkWith(['plate:0']), anEventSeen: aCockpitClientEvent(),
    }, {
        aTileSeen: ['reader true'], everyPartCovered: ['reader false'], anEventCovered: ['last read', 'last read'],
        aPlateSeenAgain: ['reader true', 'read again if stale', 'getters'], anEventSeen: ['getters', 'getters'],
    });
});

test('extension.js, its own methods on a stand-in: where a return from wholly unseen placed the layer for a new ' +
    'count, the check goes on from the second read of the cover, the tiles where the placement left them: a tile ' +
    'the first read found visible and the placement left under a window is frozen, not shown, and is not among ' +
    'the tiles kept as visible; a check that places nothing freezes and shows by its one read', () => {
    const {standIn, cover} = extensionCoverStandIn({sessionsSource: idleSessionsSource(20)});
    const checkWith = ({visibleCardIds, coveredCardIds, coverAfterAPlacement = null}) => {
        const placementsBefore = cover.placedCompositions.length;
        Object.assign(cover, {visibleCardIds, coveredCardIds, coverAfterAPlacement, freezes: []});
        standIn._syncCardCover();
        return {
            freezes: [...cover.freezes], keptAsVisible: standIn._visiblePartIds,
            placements: cover.placedCompositions.length - placementsBefore,
        };
    };
    const everyTileCovered = checkWith({visibleCardIds: [], coveredCardIds: ['system', 'apps', 'sessions']});
    // Forty sessions more while nothing of the cockpit was seen: the return takes a second column and places.
    standIn._cockpitClient.sourcesByName.sessions = idleSessionsSource(60);
    const returnThatPlaces = checkWith({
        visibleCardIds: ['sessions', 'apps'], coveredCardIds: ['system'],
        coverAfterAPlacement: {visibleCardIds: ['sessions'], coveredCardIds: ['system', 'apps']},
    });
    const laterCheck = checkWith({visibleCardIds: ['sessions', 'apps'], coveredCardIds: ['system']});
    assertEqual({everyTileCovered, returnThatPlaces, laterCheck}, {
        everyTileCovered: {
            freezes: ['system frozen', 'apps frozen', 'sessions frozen'], keptAsVisible: [], placements: 0,
        },
        returnThatPlaces: {
            freezes: ['system frozen', 'apps frozen', 'sessions shown'], keptAsVisible: ['sessions'], placements: 1,
        },
        laterCheck: {
            freezes: ['system frozen', 'sessions shown', 'apps shown'], keptAsVisible: ['sessions', 'apps'],
            placements: 0,
        },
    });
});

/**
 * A stand-in for the extension at an enable whose cockpit client has not answered yet, with the extension's own
 * _followCockpit and its decision at the sessions' first answer, compiled from extension.js.
 *
 * @param {object} options - The enable.
 * @param {boolean} options.isLayerDrawnAtEnable - Whether the layout kept across enables draws the layer at once.
 * @param {number|null} options.heldSessionsColumnCount - The count kept across enables.
 * @returns {{standIn: object, queuedPlacements: {count: number}}} The stand-in after _followCockpit, and how many
 *     placements it has queued.
 */
function extensionStandInAfterEnable({isLayerDrawnAtEnable, heldSessionsColumnCount}) {
    const {standIn} = extensionPlacementStandIn({clientState: STARTING_CLIENT_STATE, heldSessionsColumnCount});
    const queuedPlacements = {count: 0};
    Object.assign(standIn, {
        _clientLog: {}, _isSessionsFirstAnswerAwaited: false, _onDisplayConfigRead() {}, _onCockpitClientEvent() {},
        _queueCardPlacement: () => queuedPlacements.count++,
        // The decision's stand-in: a layout kept across enables draws the layer, laid out, before any answer.
        _syncCockpitLayer: () => {
            if (!isLayerDrawnAtEnable)
                return;
            standIn._layer = {layout: TEMPLATE_LAYOUT};
            standIn._cockpitPlacement(TEMPLATE_LAYOUT);
        },
    });
    standIn._cockpitClient.addListener = () => 1;
    /** The DisplayConfig reader the enable makes: asks nothing here. */
    class StandInDisplayConfigReader {}
    compiledExtensionMethod('_followCockpit() {', [], {DisplayConfigReader: StandInDisplayConfigReader})
        .call(standIn);
    standIn._decideColumnCountAtFirstSessionsAnswer =
        compiledExtensionMethod('_decideColumnCountAtFirstSessionsAnswer() {', [],
            {sessionCountByStateOf, cockpitClientSessionsSource, sessionsFirstAnswerStep, SessionsColumnCountMoment});
    return {standIn, queuedPlacements};
}

/** The fallback timeout's interval the stand-in's GLib is asked for: any, since the stand-in only records the start. */
const STAND_IN_FALLBACK_INTERVAL_SECONDS = 5;
/** The source id the stand-in's GLib gives the fallback timeout. */
const STAND_IN_FALLBACK_SOURCE_ID = 11;

test('extension.js, its own methods on a stand-in: a cover check that finds a caption plate seen and every tile ' +
    'covered freezes the tiles and not the plate, holds the cockpit\'s watch and tells the layer it is seen before ' +
    'the plate is shown, asks no detail watch (a plate draws no snapshot) and starts no fallback timeout; with the ' +
    'plate covered too every part is frozen, the watch released and, the service silent, the fallback timeout ' +
    'started; the plate seen alone again is a return from wholly unseen, and the timeout is removed', () => {
    const {standIn, cover} = extensionCoverStandIn({sessionsSource: idleSessionsSource(20)});
    const told = [];
    Object.assign(standIn, {
        _isDropdownOpen: false, _isCockpitSeen: true, _coverFallbackSourceId: null,
        _client: {isLive: false, setDetailWatchWanted: isWanted => told.push(`detail watch ${isWanted}`)},
        _setPartFrozen: (partId, isFrozen) => told.push(`${partId} ${isFrozen ? 'frozen' : 'shown'}`),
        _removeCoverFallbackTimer() {
            standIn._coverFallbackSourceId = null;
            told.push('fallback timeout removed');
        },
    });
    standIn._cockpitClient.setWatchWanted = isWanted => told.push(`cockpit watch ${isWanted}`);
    standIn._layer.setSeen = isSeen => told.push(`layer seen ${isSeen}`);
    // The layer's reader has rows of its own.
    standIn._syncLayerReader = () => {};
    standIn._surfacesSeen = compiledExtensionMethod('_surfacesSeen() {', [], {cockpitSurfacesSeen});
    standIn._syncCockpitWatch = compiledExtensionMethod('_syncCockpitWatch() {', [], {isCockpitWatchWanted});
    standIn._syncDetailWatch = compiledExtensionMethod('_syncDetailWatch() {', [], {isDetailWatchWanted});
    const recordingGLib = {
        PRIORITY_DEFAULT: GLib.PRIORITY_DEFAULT,
        timeout_add_seconds: () => {
            told.push('fallback timeout started');
            return STAND_IN_FALLBACK_SOURCE_ID;
        },
    };
    standIn._syncCoverFallbackTimer = compiledExtensionMethod('_syncCoverFallbackTimer() {', [], {
        coverFallbackTimerChange, CoverFallbackTimerChange, GLib: recordingGLib,
        COVER_FALLBACK_INTERVAL_SECONDS: STAND_IN_FALLBACK_INTERVAL_SECONDS,
    });
    const tileIds = ['system', 'apps', 'connections', 'sessions'];
    const checkWith = (visibleCardIds, coveredCardIds) => {
        Object.assign(cover, {visibleCardIds, coveredCardIds});
        told.length = 0;
        standIn._syncCardCover();
        return {told: [...told], isAnyPartVisible: standIn._isAnyPartVisible, visible: standIn._visiblePartIds};
    };
    const frozen = partIds => partIds.map(partId => `${partId} frozen`);
    assertEqual({
        aPlateSeen: checkWith(['plate:0'], [...tileIds, 'plate:1']),
        everyPartCovered: checkWith([], [...tileIds, 'plate:0', 'plate:1']),
        theDecisionsBefore: {...standIn._sessionsColumnCountDecisions},
        thePlateSeenAgain: checkWith(['plate:0'], [...tileIds, 'plate:1']),
        theDecisionsAfter: {...standIn._sessionsColumnCountDecisions},
    }, {
        aPlateSeen: {
            told: [
                ...frozen([...tileIds, 'plate:1']), 'cockpit watch true', 'layer seen true', 'plate:0 shown',
                'detail watch false',
            ],
            isAnyPartVisible: true, visible: ['plate:0'],
        },
        everyPartCovered: {
            told: [
                ...frozen([...tileIds, 'plate:0', 'plate:1']), 'cockpit watch false', 'layer seen false',
                'fallback timeout started', 'detail watch false',
            ],
            isAnyPartVisible: false, visible: [],
        },
        theDecisionsBefore: {count: 1, lastMomentName: 'laid-out'},
        thePlateSeenAgain: {
            told: [
                ...frozen([...tileIds, 'plate:1']), 'cockpit watch true', 'layer seen true', 'plate:0 shown',
                'fallback timeout removed', 'detail watch false',
            ],
            isAnyPartVisible: true, visible: ['plate:0'],
        },
        theDecisionsAfter: {count: 2, lastMomentName: 'return-from-wholly-unseen'},
    });
});

test('extension.js, its own methods on a stand-in: an enable that draws the layer from the layout kept across ' +
    'enables awaits the sessions\' first answer; an event before they are known decides nothing; the first event ' +
    'with them known decides the count once, as an unlock, and queues a placement only where the count changed; ' +
    'a later event decides nothing; an enable that draws no layer awaits no answer', () => {
    const eventsAfterEnable = ({isLayerDrawnAtEnable, heldSessionsColumnCount, firstAnswerSessionCount}) => {
        const {standIn, queuedPlacements} =
            extensionStandInAfterEnable({isLayerDrawnAtEnable, heldSessionsColumnCount});
        const factsNow = () => ({
            isAwaited: standIn._isSessionsFirstAnswerAwaited, decisions: standIn._sessionsColumnCountDecisions,
            heldCount: standIn._heldSessionsColumnCount, queuedPlacementCount: queuedPlacements.count,
        });
        const afterEnable = factsNow();
        standIn._decideColumnCountAtFirstSessionsAnswer();
        const eventBeforeAnAnswer = factsNow();
        standIn._cockpitClient.state = LIVE_CLIENT_STATE;
        standIn._cockpitClient.sourcesByName.sessions = idleSessionsSource(firstAnswerSessionCount);
        standIn._decideColumnCountAtFirstSessionsAnswer();
        const firstAnswer = factsNow();
        standIn._cockpitClient.sourcesByName.sessions = idleSessionsSource(5);
        standIn._decideColumnCountAtFirstSessionsAnswer();
        return {afterEnable, eventBeforeAnAnswer, firstAnswer, laterEvent: factsNow()};
    };
    const laidOut = {count: 1, lastMomentName: 'laid-out'};
    const unlocked = {count: 2, lastMomentName: 'unlock'};
    const awaited = heldCount => ({isAwaited: true, decisions: laidOut, heldCount, queuedPlacementCount: 0});
    const answered = (heldCount, queuedPlacementCount) =>
        ({isAwaited: false, decisions: unlocked, heldCount, queuedPlacementCount});
    const noLayer = isAwaited =>
        ({isAwaited, decisions: {count: 0, lastMomentName: null}, heldCount: 1, queuedPlacementCount: 0});
    assertEqual({
        columnsChange: eventsAfterEnable(
            {isLayerDrawnAtEnable: true, heldSessionsColumnCount: 1, firstAnswerSessionCount: 60}),
        columnsStay: eventsAfterEnable(
            {isLayerDrawnAtEnable: true, heldSessionsColumnCount: 2, firstAnswerSessionCount: 60}),
        noLayerAtEnable: eventsAfterEnable(
            {isLayerDrawnAtEnable: false, heldSessionsColumnCount: 1, firstAnswerSessionCount: 60}),
    }, {
        columnsChange: {
            afterEnable: awaited(1), eventBeforeAnAnswer: awaited(1), firstAnswer: answered(2, 1),
            laterEvent: answered(2, 1),
        },
        columnsStay: {
            afterEnable: awaited(2), eventBeforeAnAnswer: awaited(2), firstAnswer: answered(2, 0),
            laterEvent: answered(2, 0),
        },
        noLayerAtEnable: {
            afterEnable: noLayer(false), eventBeforeAnAnswer: noLayer(false), firstAnswer: noLayer(false),
            laterEvent: noLayer(false),
        },
    });
});

test('extension.js: the count of the Sessions tile\'s columns has one place that holds a new one and writes the ' +
    'record of its decisions, whose count grows by one at each; the three moments reach it by name: a placement ' +
    'that lays the cockpit out anew, a cover check at a return from wholly unseen, and the sessions\' first answer ' +
    'after an enable; the last two decide for the layer as it is placed, and say whether the count changed', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    const momentNeedles = [
        'this._decideHeldSessionsColumnCount(SessionsColumnCountMoment.LAID_OUT, {placementInputs, lengths});',
        'this._decideColumnCountOfShownLayer(SessionsColumnCountMoment.RETURN_FROM_WHOLLY_UNSEEN);',
        'if (isMoment && this._decideColumnCountOfShownLayer(SessionsColumnCountMoment.UNLOCK))',
    ];
    assertEqual({
        decide: extensionMethodStatements('_decideHeldSessionsColumnCount(momentName, {placementInputs, lengths}) {'),
        ofShownLayer: extensionMethodStatements('_decideColumnCountOfShownLayer(momentName) {'),
        moments: momentNeedles.map(needle => occurrenceCount(extensionCode, needle)),
        decisionsWherever: [
            occurrenceCount(extensionCode, 'this._decideHeldSessionsColumnCount('),
            occurrenceCount(extensionCode, 'this._decideColumnCountOfShownLayer('),
            occurrenceCount(extensionCode, 'SessionsColumnCountMoment.'),
        ],
        writersOfTheRecord: occurrenceCount(extensionCode, 'this._sessionsColumnCountDecisions = {'),
        noteSeen: extensionMethodStatements('_noteCockpitSeen(visiblePartIds) {'),
        placeAgainAtReturn: extensionMethodStatements('_placeAgainAtReturnAndReadCover() {'),
        atFirstAnswer: extensionMethodStatements('_decideColumnCountAtFirstSessionsAnswer() {'),
        overview: extensionMethodStatements('_onOverviewVisibilityChanged(isOverviewVisible) {'),
    }, {
        decide: [
            'const sessionCountByState = sessionCountByStateOf(cockpitClientSessionsSource(this._cockpitClient));',
            'this._heldSessionsColumnCount = sessionsColumnCountAtMoment({',
            'heldColumnCount: this._heldSessionsColumnCount, sessionCountByState, placementInputs,',
            'sessionsLengths: lengths.sessionsLengths,',
            '});',
            'this._isSessionsFirstAnswerAwaited = sessionCountByState === null;',
            'this._sessionsColumnCountDecisions = {',
            'count: this._sessionsColumnCountDecisions.count + 1, lastMomentName: momentName,',
            '};',
        ],
        ofShownLayer: [
            'if (this._layer === null)',
            'return false;',
            'const countHeldBefore = this._heldSessionsColumnCount;',
            'const decisionCountBefore = this._sessionsColumnCountDecisions.count;',
            'const placement = this._cockpitPlacement(this._layer.layout);',
            'if (placement.composition === null)',
            'return false;',
            'if (this._sessionsColumnCountDecisions.count === decisionCountBefore)',
            'this._decideHeldSessionsColumnCount(momentName, placement);',
            'return this._heldSessionsColumnCount !== countHeldBefore;',
        ],
        moments: [1, 1, 1],
        // The placement's and the shown layer's; the cover check's and the first answer's; one name a moment.
        decisionsWherever: [2, 2, 3],
        writersOfTheRecord: 1,
        noteSeen: [
            'const cockpitSeen = {',
            'isCockpitLayerShown: this._layer !== null, visiblePartIds, isOverviewVisible: this._isOverviewVisible,',
            '};',
            'const isReturn = cockpitReturnsFromWhollyUnseen({before: this._lastCockpitSeen, now: cockpitSeen});',
            'this._lastCockpitSeen = cockpitSeen;',
            'return isReturn;',
        ],
        placeAgainAtReturn: [
            'try {',
            'this._placeCockpitLayer();',
            '} catch (error) {',
            'this._fallBackToTopRightCard(error);',
            'this._card.placeOnPrimaryMonitor();',
            '}',
            'const cardCover = this._readCardCover();',
            'const isFoundWhollyUnseen = cardCover.visibleCardIds.length === 0;',
            'if (!isFoundWhollyUnseen)',
            'this._noteCockpitSeen(cardCover.visibleCardIds);',
            'return cardCover;',
        ],
        atFirstAnswer: [
            'if (!this._isSessionsFirstAnswerAwaited)',
            'return;',
            'const sessionCountByState = sessionCountByStateOf(cockpitClientSessionsSource(this._cockpitClient));',
            'const {isMoment, isFirstAnswerAwaited} = sessionsFirstAnswerStep({',
            'isFirstAnswerAwaited: this._isSessionsFirstAnswerAwaited, isCockpitLayerShown: this._layer !== null,',
            'areSessionsKnown: sessionCountByState !== null,',
            '});',
            'this._isSessionsFirstAnswerAwaited = isFirstAnswerAwaited;',
            'if (isMoment && this._decideColumnCountOfShownLayer(SessionsColumnCountMoment.UNLOCK))',
            'this._queueCardPlacement();',
        ],
        overview: [
            'this._isOverviewVisible = isOverviewVisible;',
            'if (isOverviewVisible)',
            'this._lastCockpitSeen = {...this._lastCockpitSeen, isOverviewVisible: true};',
            'this._syncDetailWatch();',
            'this._syncCockpitWatch();',
        ],
    });
});

test('extension.js: the count of the Sessions tile\'s columns and the record of its decisions are kept across ' +
    'enables, as the layout is: each set in the constructor and by the one method that decides, the count ' +
    'dropped with a layout that is no longer to be drawn, and in teardown only where no layout is kept, and the ' +
    'record never; teardown forgets what belongs to one ' +
    'enable: the kept composition, the last cover\'s record, the awaited answer, the groups measured for and the ' +
    'placements owed after the shell\'s startup', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    const constructorStatements = extensionMethodStatements('constructor(metadata) {');
    const tearDownStatements = extensionMethodStatements('_tearDown() {');
    const dropIndex = tearDownStatements.indexOf('if (this._lastCockpitLayout === null)');
    const forgottenAtTeardown = [
        'this._keptCockpitComposition.drop();', 'this._lastCockpitSeen = NOTHING_OF_THE_COCKPIT_SEEN;',
        'this._isSessionsFirstAnswerAwaited = false;', 'this._measuredGroups = null;',
        'this._placementsOwedAfterStartup = 0;',
    ];
    assertEqual({
        countAssignments: occurrenceCount(extensionCode, 'this._heldSessionsColumnCount ='),
        recordAssignments: occurrenceCount(extensionCode, 'this._sessionsColumnCountDecisions ='),
        inTheConstructor: [
            'this._heldSessionsColumnCount = null;',
            'this._sessionsColumnCountDecisions = NO_SESSIONS_COLUMN_COUNT_DECISION;',
            'this._keptCockpitComposition = new KeptCockpitComposition();',
        ].map(statement => constructorStatements.filter(candidate => candidate === statement).length),
        noDecisionYet: occurrenceCount(extensionCode,
            'const NO_SESSIONS_COLUMN_COUNT_DECISION = Object.freeze({count: 0, lastMomentName: null});'),
        droppedWithTheLayout: dropIndex < 0 ? [] : tearDownStatements.slice(dropIndex, dropIndex + 2),
        droppedAfterTheLayoutIsKept: dropIndex > tearDownStatements.findIndex(statement =>
            statement.startsWith('this._lastCockpitLayout = ')),
        recordInTeardown: tearDownStatements.some(statement => statement.includes('_sessionsColumnCountDecisions')),
        forgottenAtTeardown: forgottenAtTeardown.map(statement =>
            tearDownStatements.filter(candidate => candidate === statement).length),
    }, {
        // The constructor, the one method that decides, and teardown's drop.
        // The constructor, the one method that decides, a layout no longer to be drawn, and the teardown.
        countAssignments: 4,
        recordAssignments: 2,
        inTheConstructor: [1, 1, 1],
        noDecisionYet: 1,
        droppedWithTheLayout: ['if (this._lastCockpitLayout === null)', 'this._heldSessionsColumnCount = null;'],
        droppedAfterTheLayoutIsKept: true,
        recordInTeardown: false,
        forgottenAtTeardown: forgottenAtTeardown.map(() => 1),
    });
});

test('extension.js, its own methods on a stand-in: the held-back line is written once as the cockpit becomes held ' +
    'back, under its own key, naming each arrangement\'s least work area and the work area it was composed on; ' +
    'not again while that lasts, and again after the cockpit was drawn in between; while DisplayConfig\'s answer ' +
    'could still move the cockpit to the monitor its layout names, no line is written, and it is written once ' +
    'the answer comes; a read that failed counts as an answer; with nothing held back no layout is read', () => {
    const namedMonitorLayout = {monitor: {vendor: 'ACM', product: 'ACME Display 27'}, groups: TEMPLATE_GROUPS};
    const smallWorkArea = {x: 0, y: 32, width: 1024, height: 736};
    const placement = {placementInputs: {
        workArea: smallWorkArea, groups: TEMPLATE_GROUPS, sizes: DEFAULT_COCKPIT_LENGTHS.sheet,
        plateLegendWidthsPx: [],
    }};
    const noteWith = monitorCount => {
        const writtenLines = [];
        const standIn = {
            _displayConfigState: null, _hasDisplayConfigReadFailed: false, _isCockpitHeldBackLineWritten: false,
            _clientLog: {log: (line, logKey) => writtenLines.push([line, logKey])},
        };
        standIn._noteCockpitHeldBack = compiledExtensionMethod(
            '_noteCockpitHeldBack(isHeldBack, layout, {placementInputs}) {',
            ['isHeldBack', 'layout', '{placementInputs}'], {
                Main: {layoutManager: {monitors: Array.from({length: monitorCount}, () => FULL_HD_MONITOR)}},
                isCockpitMonitorChoiceSettled, cockpitHeldBackLineStep, cockpitHeldBackLine,
                COCKPIT_HELD_BACK_LOG_KEY: 'the held-back key',
            });
        return {standIn, writtenLines};
    };
    // Named from the placement's own sizes, here the default lengths' sheet, whose monitor heights are held to
    // the tile's need: the composition's default sizes alone would name 1280x658 and 648x978.
    const heldBackLine = 'the cockpit needs a work area at least 1280x663, or 648x983 with its groups stacked, for ' +
        'this layout (it is 1024x736), so the card is drawn top right';
    const oneMonitor = noteWith(1);
    const lineCountsOnOneMonitor = [true, true, false, true, true].map(isHeldBack => {
        oneMonitor.standIn._noteCockpitHeldBack(isHeldBack, isHeldBack ? TEMPLATE_LAYOUT : null,
            isHeldBack ? placement : NO_PLACEMENT);
        return oneMonitor.writtenLines.length;
    });
    const twoMonitors = noteWith(2);
    const noteOnTwoMonitors = () => {
        twoMonitors.standIn._noteCockpitHeldBack(true, namedMonitorLayout, placement);
        return [twoMonitors.writtenLines.length, twoMonitors.standIn._isCockpitHeldBackLineWritten];
    };
    const whileTheAnswerIsAwaited = [noteOnTwoMonitors(), noteOnTwoMonitors()];
    twoMonitors.standIn._displayConfigState = [1];
    const onceAnswered = [noteOnTwoMonitors(), noteOnTwoMonitors()];
    const afterAFailedRead = noteWith(2);
    afterAFailedRead.standIn._hasDisplayConfigReadFailed = true;
    afterAFailedRead.standIn._noteCockpitHeldBack(true, namedMonitorLayout, placement);
    assertEqual({
        lineCountsOnOneMonitor, firstLine: oneMonitor.writtenLines[0],
        whileTheAnswerIsAwaited, onceAnswered, afterAFailedRead: afterAFailedRead.writtenLines.length,
        logKey: occurrenceCount(codeOf(EXTENSION_SOURCE_FILE),
            "const COCKPIT_HELD_BACK_LOG_KEY = 'the cockpit is not drawn on its work area';"),
        note: extensionMethodStatements('_noteCockpitHeldBack(isHeldBack, layout, {placementInputs}) {').slice(-3),
    }, {
        lineCountsOnOneMonitor: [1, 1, 1, 2, 2], firstLine: [heldBackLine, 'the held-back key'],
        whileTheAnswerIsAwaited: [[0, false], [0, false]], onceAnswered: [[1, true], [1, true]],
        afterAFailedRead: 1,
        logKey: 1,
        note: [
            'if (isLineToWrite)',
            'this._clientLog.log(cockpitHeldBackLine(placementInputs), COCKPIT_HELD_BACK_LOG_KEY);',
            'this._isCockpitHeldBackLineWritten = isLineWritten;',
        ],
    });
});

test('extension.js: the cockpit\'s text is measured under an anchor of the extension\'s own: an actor of 1 px a ' +
    'side in the Shell\'s uiGroup, wholly transparent and taking no pointer, whose change of scale measures the ' +
    'text again and whose destroy forgets it; each placement puts it on the cockpit monitor, at that monitor\'s ' +
    'origin, before the lengths are read', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    const placementStatements = extensionMethodStatements('_cockpitPlacement(layout) {');
    assertEqual({
        make: extensionMethodStatements('_newLengthsAnchor() {'),
        side: occurrenceCount(extensionCode, 'const LENGTHS_ANCHOR_SIZE_PX = 1;'),
        destroyed: extensionMethodStatements('_onLengthsAnchorDestroyed(lengthsAnchor) {'),
        place: extensionMethodStatements('_placeLengthsAnchor(monitorIndex) {'),
        placedBeforeTheLengthsAreRead: placementStatements.indexOf('this._placeLengthsAnchor(monitorIndex);') + 1 ===
            placementStatements.indexOf('const lengths = this._cockpitLengthsFor(layout.groups);'),
        madeWherever: occurrenceCount(extensionCode, 'this._newLengthsAnchor()'),
        underTheUiGroupItself: occurrenceCount(extensionCode, 'parentActor: Main.uiGroup'),
    }, {
        make: [
            'const lengthsAnchor = new St.Widget({',
            'width: LENGTHS_ANCHOR_SIZE_PX, height: LENGTHS_ANCHOR_SIZE_PX, opacity: 0, reactive: false,',
            '});',
            'Main.uiGroup.add_child(lengthsAnchor);',
            'try {',
            'lengthsAnchor.connectObject(',
            "'resource-scale-changed', () => this._measureLengthsAgain(),",
            "'destroy', () => this._onLengthsAnchorDestroyed(lengthsAnchor),",
            'this);',
            '} catch (error) {',
            'lengthsAnchor.destroy();',
            'throw error;',
            '}',
            'return lengthsAnchor;',
        ],
        side: 1,
        destroyed: ['if (this._lengthsAnchor === lengthsAnchor)', 'this._lengthsAnchor = null;'],
        place: [
            'const monitor = Main.layoutManager.monitors[monitorIndex];',
            'if (monitor !== undefined)',
            'this._lengthsAnchor?.set_position(monitor.x, monitor.y);',
        ],
        placedBeforeTheLengthsAreRead: true,
        madeWherever: 1,
        underTheUiGroupItself: 0,
    });
});

test('extension.js, its own methods on a stand-in: the anchor is made 1 px a side, transparent and taking no ' +
    'pointer, added to the uiGroup, and followed: a change of its scale measures the text again, and its destroy ' +
    'forgets it only while it is the one held; it is put at the origin of the monitor it is told, and a monitor ' +
    'that does not exist, or no anchor, moves nothing', () => {
    const calls = [];
    /** The widget the anchor is made of: records its properties, its handlers and where it is put. */
    class RecordingWidget {
        constructor(properties) {
            this.properties = properties;
            this.handlersBySignal = {};
        }

        connectObject(...connectArguments) {
            const handlerPairs = connectArguments.slice(0, -1);
            for (let pairIndex = 0; pairIndex < handlerPairs.length; pairIndex += 2)
                this.handlersBySignal[handlerPairs[pairIndex]] = handlerPairs[pairIndex + 1];
            this.connectedTo = connectArguments.at(-1);
        }

        set_position(x, y) {
            calls.push(`anchor at ${x},${y}`);
        }
    }
    const uiGroupChildren = [];
    const monitors = [{x: 0, y: 0}, {x: 1920, y: 240}];
    const scope = {
        St: {Widget: RecordingWidget}, LENGTHS_ANCHOR_SIZE_PX: 1,
        Main: {uiGroup: {add_child: actor => uiGroupChildren.push(actor)}, layoutManager: {monitors}},
    };
    const standIn = {_lengthsAnchor: null, _measureLengthsAgain: () => calls.push('measured again')};
    standIn._onLengthsAnchorDestroyed =
        compiledExtensionMethod('_onLengthsAnchorDestroyed(lengthsAnchor) {', ['lengthsAnchor']);
    standIn._placeLengthsAnchor =
        compiledExtensionMethod('_placeLengthsAnchor(monitorIndex) {', ['monitorIndex'], scope);
    const newLengthsAnchor = compiledExtensionMethod('_newLengthsAnchor() {', [], scope);
    standIn._placeLengthsAnchor(1);
    const callsWithNoAnchor = [...calls];
    const anchor = newLengthsAnchor.call(standIn);
    standIn._lengthsAnchor = anchor;
    anchor.handlersBySignal['resource-scale-changed']();
    standIn._placeLengthsAnchor(1);
    standIn._placeLengthsAnchor(7);
    const anotherAnchor = newLengthsAnchor.call(standIn);
    anotherAnchor.handlersBySignal.destroy();
    const isHeldAfterAnothersDestroy = standIn._lengthsAnchor === anchor;
    anchor.handlersBySignal.destroy();
    assertEqual({
        callsWithNoAnchor, properties: anchor.properties, isInTheUiGroup: uiGroupChildren[0] === anchor,
        isConnectedToTheExtension: anchor.connectedTo === standIn, signals: Object.keys(anchor.handlersBySignal),
        calls, isHeldAfterAnothersDestroy, isHeldAfterItsOwnDestroy: standIn._lengthsAnchor !== null,
    }, {
        callsWithNoAnchor: [], properties: {width: 1, height: 1, opacity: 0, reactive: false}, isInTheUiGroup: true,
        isConnectedToTheExtension: true, signals: ['resource-scale-changed', 'destroy'],
        calls: ['measured again', 'anchor at 1920,240'], isHeldAfterAnothersDestroy: true,
        isHeldAfterItsOwnDestroy: false,
    });
});

test('extension.js, its own method on a stand-in: an anchor whose signals cannot be connected is destroyed before ' +
    'the failure reaches the caller, which is told the very error: the anchor is not held yet, so nothing else ' +
    'would take it off the stage', () => {
    const connectFailure = new Error('the signals could not be connected');
    const uiGroupChildren = [];
    class UnconnectableWidget {
        constructor() {
            this.isDestroyed = false;
        }

        connectObject() {
            throw connectFailure;
        }

        destroy() {
            this.isDestroyed = true;
        }
    }
    const newLengthsAnchor = compiledExtensionMethod('_newLengthsAnchor() {', [], {
        St: {Widget: UnconnectableWidget}, LENGTHS_ANCHOR_SIZE_PX: 1,
        Main: {uiGroup: {add_child: actor => uiGroupChildren.push(actor)}},
    });
    let thrown = null;
    try {
        newLengthsAnchor.call({});
    } catch (error) {
        thrown = error;
    }
    assertEqual({
        isTheFailureThrown: thrown === connectFailure, anchorsAdded: uiGroupChildren.length,
        isTheAnchorDestroyed: uiGroupChildren[0]?.isDestroyed ?? null,
    }, {isTheFailureThrown: true, anchorsAdded: 1, isTheAnchorDestroyed: true});
});

test('extension.js, its own methods on a stand-in: a placement reads the cockpit\'s lengths once, all six from the ' +
    'measurer, after telling it the layout\'s groups only where they changed (the same object, or another of the ' +
    'same JSON, is not told again), recording a layout to draw and syncing the layer\'s reader; with no measurer ' +
    'the lengths are the ' +
    'default ones; a read that throws is one journal line and the default lengths, and groups whose telling ' +
    'threw are told again', () => {
    const scope = {DEFAULT_COCKPIT_LENGTHS, isSameAsJson, LENGTHS_READ_FAILURE_CONSEQUENCE: 'the default lengths'};
    const cockpitLengthsFor = compiledExtensionMethod('_cockpitLengthsFor(groups) {', ['groups'], scope);
    const measurerCalls = [];
    const standInWith = lengthsMeasurer => {
        const loggedFailures = [];
        const standIn = {
            _lengthsMeasurer: lengthsMeasurer, _measuredGroups: null, _isCockpitLayoutToDraw: false,
            _logLengthsFailure: (error, consequence) => loggedFailures.push([error.message, consequence]),
            _syncLayerReader: () => measurerCalls.push(['the layer\'s reader synced']),
        };
        return {standIn, loggedFailures, lengthsFor: groups => cockpitLengthsFor.call(standIn, groups)};
    };
    const measurer = {
        setGroups: groups => measurerCalls.push(['setGroups', groups.length]),
        sheet: {name: 'sheet'}, plateLegendWidthsPx: [1, 2], sessionsLengths: {name: 'sessions lengths'},
        textWidthsPx: {name: 'text widths'}, lineBoxesPx: {name: 'line boxes'}, countSlotWidthPx: 138,
    };
    const read = standInWith(measurer);
    const firstLengths = read.lengthsFor(TEMPLATE_GROUPS);
    const callsOfTheFirstRead = [...measurerCalls];
    const isALayoutToDrawRecorded = read.standIn._isCockpitLayoutToDraw;
    read.lengthsFor(TEMPLATE_GROUPS);
    read.lengthsFor(JSON.parse(JSON.stringify(TEMPLATE_GROUPS)));
    read.lengthsFor(TEMPLATE_GROUPS.slice(0, 1));
    const failingRead = standInWith({
        setGroups() {},
        get sheet() {
            throw new Error('no label');
        },
    });
    const failingTelling = standInWith({setGroups: () => {
        throw new Error('no stage');
    }});
    assertEqual({
        firstLengths, callsOfTheFirstRead, isALayoutToDrawRecorded,
        groupsTold: measurerCalls.filter(([callName]) => callName === 'setGroups').map(([, groupCount]) => groupCount),
        noMeasurer: standInWith(null).lengthsFor(TEMPLATE_GROUPS) === DEFAULT_COCKPIT_LENGTHS,
        failingRead: [failingRead.lengthsFor(TEMPLATE_GROUPS) === DEFAULT_COCKPIT_LENGTHS, failingRead.loggedFailures],
        failingTelling: [
            failingTelling.lengthsFor(TEMPLATE_GROUPS) === DEFAULT_COCKPIT_LENGTHS, failingTelling.loggedFailures,
            failingTelling.standIn._measuredGroups,
        ],
    }, {
        firstLengths: {
            sheet: {name: 'sheet'}, plateLegendWidthsPx: [1, 2], sessionsLengths: {name: 'sessions lengths'},
            textWidthsPx: {name: 'text widths'}, lineBoxesPx: {name: 'line boxes'}, countSlotWidthPx: 138,
        },
        callsOfTheFirstRead: [['setGroups', TEMPLATE_GROUPS.length], ['the layer\'s reader synced']],
        isALayoutToDrawRecorded: true,
        groupsTold: [TEMPLATE_GROUPS.length, 1],
        noMeasurer: true,
        failingRead: [true, [['no label', 'the default lengths']]],
        failingTelling: [true, [['no stage', 'the default lengths']], null],
    });
});

test('extension.js, its own method on a stand-in: while a layer is shown and its reader hidden (every part ' +
    'covered, or under the overview), a placement of the same groups takes the measurer\'s last read and asks no ' +
    'getter; new groups, a measurer that never read, its reader shown and no layer shown (held back) ask the ' +
    'getters', () => {
    const lengthsFor = compiledExtensionMethod('_cockpitLengthsFor(groups) {', ['groups'],
        {DEFAULT_COCKPIT_LENGTHS, isSameAsJson, LENGTHS_READ_FAILURE_CONSEQUENCE: 'the default lengths'});
    const asksOf = ({isLayerShown = true, isReaderShowing = false, areGroupsMeasured = true, hasRead = true}) => {
        const measurer = recordingLengthsMeasurer();
        const lastReadLengths = measurer.lastReadLengths;
        measurer.lastReadLengths = () => (hasRead ? lastReadLengths() : (measurer.asks.push('no read'), null));
        const standIn = {
            _lengthsMeasurer: measurer, _measuredGroups: areGroupsMeasured ? TEMPLATE_GROUPS : null,
            _isCockpitLayoutToDraw: true, _layer: isLayerShown ? {name: 'the layer'} : null,
            _isLayerReaderShowing: isReaderShowing, _logLengthsFailure() {}, _syncLayerReader() {},
        };
        lengthsFor.call(standIn, TEMPLATE_GROUPS);
        return measurer.asks;
    };
    assertEqual({
        covered: asksOf({}), newGroups: asksOf({areGroupsMeasured: false}), neverRead: asksOf({hasRead: false}),
        readerShown: asksOf({isReaderShowing: true}), heldBack: asksOf({isLayerShown: false}),
    }, {
        covered: ['last read'], newGroups: ['set groups', 'getters'], neverRead: ['no read', 'getters'],
        readerShown: ['getters'], heldBack: ['getters'],
    });
});

test('extension.js, its own methods on a stand-in: as the layer is added, the v2 card stops following its width, ' +
    'is frozen and only then taken out of its parent, so it is never frozen off the stage; the layer is then made ' +
    'with the recorder and the Sessions tile\'s side padding of the lengths read, and told whether the cockpit is ' +
    'seen, what is lit and the sessions working; while a layer is shown the hold freezes the card, and with none ' +
    'it does not', () => {
    const calls = [];
    /** The layer the add makes: records what it is made with and told. */
    class RecordingLayer {
        constructor({agentsRecorder, sessionsSidePaddingPx, ...otherOptions}) {
            calls.push(`layer made with ${agentsRecorder.name}, padding ${sessionsSidePaddingPx}, ` +
                `${Object.keys(otherOptions).sort().join(' ')}`);
        }

        setSeen(isSeen) {
            calls.push(`layer seen ${isSeen}`);
        }

        setLights(lights) {
            calls.push(`layer lights ${lights?.name ?? null}`);
        }
    }
    const cardParent = {remove_child: () => calls.push('card taken out of its parent')};
    const standIn = {
        _layer: null, _isCockpitSeen: true, _indicator: {litCaptions: {name: 'what is lit'}},
        _card: {
            disconnectObject: () => calls.push('card width no longer followed'),
            setFrozen: isFrozen => calls.push(`card frozen ${isFrozen}`),
            get_parent: () => cardParent,
        },
        _cockpitLayoutToDraw: compiledExtensionMethod('_cockpitLayoutToDraw() {', []),
        _cockpitClient: {layout: TEMPLATE_LAYOUT}, _client: {}, _errorLog: {}, _agentsRecorder: {name: 'the recorder'},
        _cockpitLengthsFor: () => ({sheet: {sessions: {sidePaddingPx: 20}}}),
        _activateSession() {}, _showAgentsWorkingCount: () => calls.push('sessions working told'),
        _askDisplayConfigAgainIfItFailed: () => calls.push('DisplayConfig asked again if its read failed'),
    };
    compiledExtensionMethod('_addCockpitLayer() {', [], {CockpitLayer: RecordingLayer}).call(standIn);
    const addCalls = [...calls];
    const holdHidden = compiledExtensionMethod('_holdHiddenPulseCardFrozen() {', [], {isPulseCardHeldHidden});
    calls.length = 0;
    holdHidden.call(standIn);
    const holdWithALayer = [...calls];
    calls.length = 0;
    standIn._layer = null;
    holdHidden.call(standIn);
    assertEqual({addCalls, holdWithALayer, holdWithNoLayer: calls}, {
        addCalls: [
            'card width no longer followed', 'card frozen true', 'card taken out of its parent',
            'layer made with the recorder, padding 20, captionTooltipLinesNow checksSourceNow cockpitClient ' +
                'destinationOpener errorLog layout litCaptionDestinationNow onSessionActivated onWaitingActivated ' +
                'pulseClient',
            'layer seen true', 'layer lights what is lit', 'sessions working told',
            'DisplayConfig asked again if its read failed',
        ],
        holdWithALayer: ['card frozen true'],
        holdWithNoLayer: [],
    });
});

test('extension.js: the shell\'s startup-complete owes the placements that put its panels in the work area: it ' +
    'sets the count owed and queues one; while any is owed the layer\'s decision composes nothing, as while the ' +
    'shell is starting up, and the first owed placement only queues the next', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    assertEqual({
        owed: occurrenceCount(extensionCode, 'const PLACEMENTS_OWED_AFTER_STARTUP = 2;'),
        onStartupComplete: extensionMethodStatements('_onShellStartupComplete() {'),
        connected: occurrenceCount(extensionCode, "'startup-complete', () => this._onShellStartupComplete(),"),
        startOfAPlacement: extensionMethodStatements('_placeCardsAgain() {').slice(0, 8),
        startingUp: extensionMethodStatements('_cockpitLayerChangeNow(isLayoutEvent) {')
            .filter(statement => statement.startsWith('const isShellStartingUp')),
        inTheConstructor: extensionMethodStatements('constructor(metadata) {')
            .filter(statement => statement === 'this._placementsOwedAfterStartup = 0;').length,
    }, {
        owed: 1,
        onStartupComplete: [
            'this._placementsOwedAfterStartup = PLACEMENTS_OWED_AFTER_STARTUP;', 'this._queueCardPlacement();',
        ],
        connected: 1,
        startOfAPlacement: [
            'if (this._placementsOwedAfterStartup > 0) {',
            'this._placementsOwedAfterStartup -= 1;',
            'if (this._placementsOwedAfterStartup > 0) {',
            'this._queueCardPlacement();',
            'return;',
            '}',
            '}',
            'const layerChange = this._syncCockpitLayer(false);',
        ],
        startingUp: [
            'const isShellStartingUp = Main.layoutManager._startingUp === true || ' +
                'this._placementsOwedAfterStartup > 0;',
        ],
        inTheConstructor: 1,
    });
});

test('extension.js, its own methods on a stand-in: while the shell is starting up a layout to draw composes ' +
    'nothing and adds no layer; after startup-complete the first owed placement queues another and decides ' +
    'nothing, an event between them composes nothing, and the second decides: the cockpit is laid out once, on ' +
    'the work area as it is then, and the layer added; a shell with no such field decides at once', () => {
    const {standIn, shell, composedInputs} = extensionPlacementStandIn({sessionsSource: idleSessionsSource(20)});
    let queuedPlacementCount = 0;
    let decisionCount = 0;
    Object.assign(standIn, {
        _queueCardPlacement: () => queuedPlacementCount++, _placeCard() {}, _drawCockpitLayer() {},
        // The decision's caller, which adds the layer the decision asks for.
        _syncCockpitLayer: isLayoutEvent => {
            decisionCount++;
            const layerChange = standIn._cockpitLayerChangeNow(isLayoutEvent);
            if (layerChange === CockpitLayerChange.ADD)
                standIn._layer = {layout: TEMPLATE_LAYOUT};
            return layerChange;
        },
    });
    standIn._onShellStartupComplete =
        compiledExtensionMethod('_onShellStartupComplete() {', [], {PLACEMENTS_OWED_AFTER_STARTUP});
    standIn._placeCardsAgain = compiledExtensionMethod('_placeCardsAgain() {', [], {CockpitLayerChange});
    const factsNow = () => ({
        owed: standIn._placementsOwedAfterStartup, queued: queuedPlacementCount, decided: decisionCount,
        composed: composedInputs.length, isLayerShown: standIn._layer !== null,
        laidOut: standIn._sessionsColumnCountDecisions.count,
    });
    shell.isStartingUp = true;
    const layoutEventWhileStartingUp = standIn._cockpitLayerChangeNow(true);
    const whileStartingUp = factsNow();
    shell.isStartingUp = false;
    standIn._onShellStartupComplete();
    const eventBeforeThePlacements = standIn._cockpitLayerChangeNow(false);
    const atStartupComplete = factsNow();
    standIn._placeCardsAgain();
    const eventBetweenThePlacements = standIn._cockpitLayerChangeNow(false);
    const afterTheFirstOwed = factsNow();
    standIn._placeCardsAgain();
    const afterTheSecondOwed = factsNow();
    standIn._placeCardsAgain();
    const shellWithNoSuchField = extensionPlacementStandIn();
    shellWithNoSuchField.shell.isStartingUp = undefined;
    assertEqual({
        layoutEventWhileStartingUp, whileStartingUp, eventBeforeThePlacements, atStartupComplete,
        eventBetweenThePlacements, afterTheFirstOwed, afterTheSecondOwed, afterALaterPlacement: factsNow(),
        shellWithNoSuchField: shellWithNoSuchField.standIn._cockpitLayerChangeNow(true),
    }, {
        layoutEventWhileStartingUp: 'none',
        whileStartingUp: {owed: 0, queued: 0, decided: 0, composed: 0, isLayerShown: false, laidOut: 0},
        eventBeforeThePlacements: 'none',
        atStartupComplete: {owed: 2, queued: 1, decided: 0, composed: 0, isLayerShown: false, laidOut: 0},
        eventBetweenThePlacements: 'none',
        afterTheFirstOwed: {owed: 1, queued: 2, decided: 0, composed: 0, isLayerShown: false, laidOut: 0},
        afterTheSecondOwed: {owed: 0, queued: 2, decided: 1, composed: 1, isLayerShown: true, laidOut: 1},
        afterALaterPlacement: {owed: 0, queued: 2, decided: 2, composed: 1, isLayerShown: true, laidOut: 1},
        shellWithNoSuchField: 'add',
    });
});

test('extension.js: every placement the monitors, a work area, DisplayConfig\'s answer, the measurer\'s lengths or ' +
    'the v2 card\'s width queue decides the layer again first (a dock brings the cockpit back, an undock puts the ' +
    'card top right); when that changed nothing, a shown layer is placed inside the build\'s guard, so a placement ' +
    'that throws at any time falls back, and the v2 card top right is placed as it always was; the placements ' +
    'owed after the shell\'s startup come before all of that: the first of them only queues the next', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    assertEqual({
        placeAgain: extensionMethodStatements('_placeCardsAgain() {'),
        placeCardCallers: occurrenceCount(extensionCode, 'this._placeCard();'),
        layerPlacements: occurrenceCount(extensionCode, 'this._placeCockpitLayer();'),
        lengthsChanged: extensionMethodStatements('_onCockpitLengthsChanged() {'),
    }, {
        placeAgain: [
            'if (this._placementsOwedAfterStartup > 0) {',
            'this._placementsOwedAfterStartup -= 1;',
            'if (this._placementsOwedAfterStartup > 0) {',
            'this._queueCardPlacement();',
            'return;',
            '}',
            '}',
            'const layerChange = this._syncCockpitLayer(false);',
            'if (layerChange !== CockpitLayerChange.NONE)',
            'return;',
            'if (this._layer === null)',
            'this._placeCard();',
            'else',
            'this._drawCockpitLayer(CockpitLayerChange.NONE);',
        ],
        // _addCard (no layer yet), _placeAfterLayerChange (inside the guard, or after a removal) and the line above.
        placeCardCallers: 3,
        // _placeCard, and the cover check where a return from wholly unseen changed the columns, in a guard of its own.
        layerPlacements: 2,
        lengthsChanged: ['this._indicator?.onLengthsChanged();', 'this._queueCardPlacement();'],
    });
});

test('extension.js: whether the held-back line was written is kept across enables, as the layout is, so the line ' +
    'is not written again at each unlock while the cockpit stays held back: set in the constructor and by the ' +
    'note alone, never cleared by teardown', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    assertEqual({
        assignments: occurrenceCount(extensionCode, 'this._isCockpitHeldBackLineWritten ='),
        inTheConstructor: extensionMethodStatements('constructor(metadata) {')
            .includes('this._isCockpitHeldBackLineWritten = false;'),
        inTheNote: extensionMethodStatements('_noteCockpitHeldBack(isHeldBack, layout, {placementInputs}) {').at(-1),
        inTeardown: extensionMethodStatements('_tearDown() {')
            .some(statement => statement.includes('_isCockpitHeldBackLineWritten')),
    }, {
        assignments: 2, inTheConstructor: true, inTheNote: 'this._isCockpitHeldBackLineWritten = isLineWritten;',
        inTeardown: false,
    });
});

test('extension.js: the cockpit\'s watch and the layer\'s seen mark get the same answer, isCockpitWatchWanted\'s, ' +
    'from whether a part of the cockpit is seen, the dropdown and the overview, synced wherever the detail watch is ' +
    '(right after it, but in the cover check, where it comes before the reveals), and a layer is told it once made; ' +
    'the Changed subscription is wanted once, right after the client is made, and ' +
    'nowhere else; the detail watch counts a card that draws the sampler\'s snapshot (cockpitSurfacesSeen)', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    const detailSyncs = occurrenceCount(extensionCode, '\n        this._syncDetailWatch();\n');
    const enableStatements = extensionMethodStatements('enable() {');
    const clientIndex = enableStatements.findIndex(statement =>
        statement.startsWith('this._cockpitClient = new CockpitClient('));
    const layerStatements = extensionMethodStatements('_addCockpitLayer() {');
    const layerMadeIndex = layerStatements.indexOf('this._layer = new CockpitLayer({');
    const layerOptionsEndIndex = layerStatements.indexOf('});', layerMadeIndex);
    assertEqual({
        subscription: {
            rightAfterTheClient: enableStatements[clientIndex + 1],
            wherever: occurrenceCount(extensionCode, 'setSubscriptionWanted('),
        },
        layerToldOnceMade: layerMadeIndex < 0 ? null : layerStatements[layerOptionsEndIndex + 1],
        cockpitWatch: extensionMethodStatements('_syncCockpitWatch() {'),
        surfaces: extensionMethodStatements('_surfacesSeen() {'),
        detailWatchCountsTheSnapshotCards: extensionMethodStatements('_syncDetailWatch() {').slice(0, 3),
        detailSyncs,
        cockpitSyncs: occurrenceCount(extensionCode, '\n        this._syncCockpitWatch();\n'),
        cockpitSyncRightAfterEach: occurrenceCount(extensionCode,
            '\n        this._syncDetailWatch();\n        this._syncCockpitWatch();\n'),
        cockpitSyncsInTheCoverCheck: extensionMethodStatements('_syncCardCover() {')
            .filter(statement => statement === 'this._syncCockpitWatch();').length,
    }, {
        subscription: {rightAfterTheClient: 'this._cockpitClient.setSubscriptionWanted(true);', wherever: 1},
        layerToldOnceMade: 'this._layer.setSeen(this._isCockpitSeen);',
        cockpitWatch: [
            'const {isAnyCockpitPartSeen} = this._surfacesSeen();',
            'const isSeen = isCockpitWatchWanted({',
            'isAnyCockpitPartSeen,',
            'isDropdownOpen: this._isDropdownOpen,',
            'isOverviewVisible: this._isOverviewVisible,',
            '});',
            'this._isCockpitSeen = isSeen;',
            'this._cockpitClient?.setWatchWanted(isSeen);',
            'this._layer?.setSeen(isSeen);',
            'this._checksSource?.setWatchWanted(isChecksWatchWanted({',
            'visiblePartIds: this._visiblePartIds, checksPartIds: this._layer?.checksPartIds ?? [],',
            'isOverviewVisible: this._isOverviewVisible,',
            '}));',
            'this._syncLayerReader();',
        ],
        surfaces: ['return cockpitSurfacesSeen({isCockpitLayerShown: this._layer !== null, visiblePartIds: ' +
            'this._visiblePartIds});'],
        detailWatchCountsTheSnapshotCards: [
            'const {isSnapshotCardVisible} = this._surfacesSeen();', 'const isWanted = isDetailWatchWanted({',
            'isCardVisible: isSnapshotCardVisible,',
        ],
        detailSyncs: 3,
        cockpitSyncs: 3,
        cockpitSyncRightAfterEach: 2,
        cockpitSyncsInTheCoverCheck: 1,
    });
});

test('extension.js: every drawn part is checked on its own (cardsCover) against the windows on its monitor (the ' +
    'primary for the v2 card, the cockpit monitor for the layer\'s tiles and caption plates, a plate under its ' +
    'plate id), frozen on its own by its id, and the layer\'s ' +
    'interactivity follows a DESKTOP window showing there (isDesktopInteractive), read in the same pass', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    const readStatements = extensionMethodStatements('_readCardCover() {');
    assertEqual({
        monitor: extensionMethodStatements('_coverMonitor() {'),
        cards: extensionMethodStatements('_drawnPartRects() {'),
        platesRead: occurrenceCount(extensionCode, 'plateRects('),
        freezeOne: extensionMethodStatements('_setPartFrozen(partId, isFrozen) {'),
        readsTheMonitorWindows: readStatements.slice(2, 4),
        interactivity: readStatements.includes('isCockpitInteractive: isDesktopInteractive({windowsOnMonitor: ' +
            'desktopWindows}),'),
        desktopWindowsRead: [
            occurrenceCount(extensionCode, 'desktopWindows.push(desktopWindowOf(metaWindow));'),
            occurrenceCount(extensionCode, 'return {windowType: DESKTOP_WINDOW_TYPE, ' +
                'isShowing: metaWindow.showing_on_its_workspace()};'),
        ],
        desktopWindowTypeRead: occurrenceCount(extensionCode, 'if (windowType === Meta.WindowType.DESKTOP)'),
    }, {
        monitor: [
            'if (this._layer === null)', 'return Main.layoutManager.primaryMonitor ?? null;',
            'return Main.layoutManager.monitors[this._layer.monitorIndex] ?? null;',
        ],
        cards: [
            'if (this._layer === null)', 'return [{cardId: COCKPIT_SYSTEM_CARD_ID, rect: this._cardRectOnStage()}];',
            'const plateRects = this._layer.plateRects().map(({plateId, rect}) => ({cardId: plateId, rect}));',
            'return [...this._layer.tileRects(), ...plateRects];',
        ],
        platesRead: 1,
        freezeOne: [
            'if (this._layer === null)', 'this._card.setFrozen(isFrozen);', 'else',
            'this._layer.setPartFrozen(partId, isFrozen);',
        ],
        readsTheMonitorWindows: [
            'const {metaWindows, frameRects: windowRects, desktopWindows} =',
            'monitor ? this._readWindowsOnMonitor(monitor) : NO_WINDOWS_ON_MONITOR;',
        ],
        interactivity: true, desktopWindowsRead: [1, 1], desktopWindowTypeRead: 1,
    });
});

test('extension.js: each tick, after the cover and the frozen repaint, hands the layer its Sample (onSampleTick: ' +
    'while the cockpit is seen, the pending sources drawn and the suspect sources pulled)', () =>
    assertEqual(extensionMethodStatements('_onCardCoverTick() {').slice(-2), [
        'this._repaintFrozenCardsIfDue();',
        'this._layer?.onSampleTick();',
    ]));

test('extension.js: a session row\'s click, on the layer\'s tile or the dropdown\'s, reaches _activateSession; the ' +
    'indicator is made with the cockpit client, the shared error log and the lengths measurer, tells the ' +
    'layer\'s plates what is lit whenever that changes, if a layer is shown, with whether the change may fade, and ' +
    'is handed the longest wait\'s path, the captions\' tooltip lines, and where a lit caption goes and the opener ' +
    'that opens it, for its caption line', () => {
    const enableStatements = extensionMethodStatements('enable() {');
    const indicatorIndex = enableStatements.indexOf('this._indicator = new PulseIndicator(this._client, {');
    assertEqual({
        handedToTheLayer: extensionMethodStatements('_addCockpitLayer() {')
            .includes('errorLog: this._errorLog, onSessionActivated: sessionId => this._activateSession(sessionId),'),
        handedToTheIndicator: indicatorIndex < 0 ? [] : enableStatements.slice(indicatorIndex, indicatorIndex + 10),
    }, {
        handedToTheLayer: true,
        handedToTheIndicator: [
            'this._indicator = new PulseIndicator(this._client, {',
            'cockpitClient: this._cockpitClient, errorLog: this._errorLog,',
            'onSessionActivated: sessionId => this._activateSession(sessionId),',
            'lengthsMeasurer: this._lengthsMeasurer,',
            'onLitCaptionsChanged: (litCaptions, {mayFade}) => this._layer?.setLights(litCaptions, {mayFade}),',
            'onWaitingActivated: () => this._activateLongestWait(),',
            'captionTooltipLinesNow: caption => this._captionTooltipLinesNow(caption),',
            'litCaptionDestinationNow: caption => this._litCaptionDestinationNow(caption),',
            'onDestinationActivated: destination => this._destinationOpener?.open(destination),',
            '});',
        ],
    });
});

test('extension.js: one CockpitLengthsMeasurer on the shell side, the extension\'s: made in enable() after the ' +
    'clients, the overview\'s watch and the agents track\'s follow, and before the indicator; its anchor and its ' +
    'construction the two statements of a narrow try, a failure one journal line under its own key and null, so ' +
    'enable() goes on; under the extension\'s own anchor, ' +
    'against the composition\'s default sizes and the tile\'s default lengths; handed the shell\'s laters to read ' +
    'a theme change before the next frame for the layer\'s decision alone, one later that never repeats; its ' +
    'changes forwarded to the ' +
    'indicator and answered by a placement; destroyed in _tearDown right after the indicator, which reads it, and ' +
    'before its anchor, whose destroy it follows, both fields cleared first', () => {
    const enableStatements = extensionMethodStatements('enable() {');
    const tearDownStatements = extensionMethodStatements('_tearDown() {');
    const measurerIndex = enableStatements.indexOf('this._lengthsMeasurer = this._newLengthsMeasurer();');
    const indicatorDestroyIndex =
        tearDownStatements.indexOf("{name: 'destroy the indicator', run: () => indicator?.destroy()},");
    const stepsIndex = tearDownStatements.indexOf('runEveryStep([');
    const madeCounts = shellSideFileNames()
        .map(fileName => occurrenceCount(codeOf(fileName), 'new CockpitLengthsMeasurer('));
    assertEqual({
        madeOnce: madeCounts.reduce((total, madeCount) => total + madeCount, 0),
        madeBetween: measurerIndex < 1 ? [] : enableStatements.slice(measurerIndex - 1, measurerIndex + 2),
        make: extensionMethodStatements('_newLengthsMeasurer() {'),
        queueRead: extensionMethodStatements('_queueLengthsRead(readStep) {'),
        measureAgain: extensionMethodStatements('_measureLengthsAgain() {'),
        logFailure: extensionMethodStatements('_logLengthsFailure(error, consequence) {'),
        forwarded: extensionMethodStatements('_onCockpitLengthsChanged() {'),
        logKey: occurrenceCount(codeOf(EXTENSION_SOURCE_FILE),
            "const LENGTHS_MEASURER_FAILURE_LOG_KEY = 'could not measure the cockpit\\'s text';"),
        clearedFirst: ['this._lengthsMeasurer = null;', 'this._lengthsAnchor = null;'].map(statement => {
            const clearedIndex = tearDownStatements.indexOf(statement);
            return clearedIndex >= 0 && clearedIndex < stepsIndex;
        }),
        destroyedAfterTheIndicator: tearDownStatements.slice(indicatorDestroyIndex + 1, indicatorDestroyIndex + 3),
    }, {
        madeOnce: 1,
        madeBetween: [
            'this._followHistoriesForAgentsTrack();', 'this._lengthsMeasurer = this._newLengthsMeasurer();',
            'this._destinationOpener = new DestinationOpener({errorLog: this._errorLog});',
        ],
        make: [
            'try {',
            'this._lengthsAnchor = this._newLengthsAnchor();',
            'return new CockpitLengthsMeasurer({',
            'St, parentActor: this._lengthsAnchor, themeContext: St.ThemeContext.get_for_stage(global.stage),',
            'defaultSheet: DEFAULT_COCKPIT_SIZES, defaultSessionsLengths: DEFAULT_SESSIONS_TILE_LENGTHS,',
            'onLengthsChanged: () => this._onCockpitLengthsChanged(),',
            'frameReads: {',
            'readerNames: [COCKPIT_LAYER_READER_NAME],',
            'queue: readStep => this._queueLengthsRead(readStep),',
            'remove: laterId => global.compositor.get_laters().remove(laterId),',
            '},',
            '});',
            '} catch (error) {',
            'this._logLengthsFailure(error, LENGTHS_MEASURER_FAILURE_CONSEQUENCE);',
            'return null;',
            '}',
        ],
        queueRead: [
            'return global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {',
            'try {',
            'readStep();',
            '} catch (error) {',
            'this._logLengthsFailure(error, LENGTHS_REMEASURE_FAILURE_CONSEQUENCE);',
            '}',
            'return GLib.SOURCE_REMOVE;',
            '});',
        ],
        measureAgain: [
            'try {',
            'this._lengthsMeasurer?.measureAgain();',
            '} catch (error) {',
            'this._logLengthsFailure(error, LENGTHS_REMEASURE_FAILURE_CONSEQUENCE);',
            '}',
        ],
        logFailure: [
            'const errorText = describeErrorWithStack(error);',
            'this._errorLog.log(`${LENGTHS_MEASURER_FAILURE_LOG_KEY}, ${consequence}: ${errorText}`,',
            'LENGTHS_MEASURER_FAILURE_LOG_KEY);',
        ],
        forwarded: ['this._indicator?.onLengthsChanged();', 'this._queueCardPlacement();'],
        logKey: 1,
        clearedFirst: [true, true],
        destroyedAfterTheIndicator: [
            "{name: 'destroy the lengths measurer', run: () => lengthsMeasurer?.destroy()},",
            "{name: 'destroy the lengths anchor', run: () => lengthsAnchor?.destroy()},",
        ],
    });
});

// extension.js: the click's one action. FocusSession through the cockpit client, then at most one
// Main.activateWindow. Glue: these rows read it.

/** The click's entry, which both cards' rows call. */
const ACTIVATE_SESSION_DECLARATION = '_activateSession(sessionId) {';
/** The activation itself, asynchronous: FocusSession, then the window. */
const FOCUS_THEN_ACTIVATE_DECLARATION = 'async _focusSessionThenActivateWindow(sessionId) {';
/** The step that acts on the cockpit service's answer. */
const ACTIVATE_WINDOW_DECLARATION = '_activateWindowForFocusReply(focusReply) {';
/** The module function that reads the windows as lib/cockpitInteraction.js pickWindowToActivate takes them. */
const ACTIVATABLE_WINDOWS_SOURCE_FILE = 'activatableWindows.js';
const ACTIVATABLE_WINDOWS_DECLARATION = 'export function activatableWindowsByStacking() {';
/** The statement that awaits the cockpit service's answer. */
const FOCUS_SESSION_AWAIT_STATEMENT = 'const focusReply = await cockpitClient.focusSession(sessionId);';
/** The call whose first statement reads the windows. */
const WINDOWS_READ_CALL_STATEMENT = 'this._activateWindowForFocusReply(focusReply);';
/** The try statement around the answer, and its catch and finally, as they open their lines. */
const TRY_OPENING_LINE = 'try {';
const CATCH_OPENING_LINE = '} catch (error) {';
const FINALLY_OPENING_LINE = '} finally {';
/** What a statement line that closes a block starts with. */
const BLOCK_CLOSING_PREFIX = '}';
/**
 * Calls that would bring a window forward on the shell side: the shell's own activation (Main.activateWindow), a
 * workspace's (activate_with_focus), an app's for one of its windows (Shell.App.activate_window), Mutter's own
 * (Meta.Window.activate, which Main.activateWindow calls; the same needle matches Shell.App.activate), an
 * app's as a whole (Shell.App.activate_full, whose one use is resourcesApp.js openResourcesApp's), and a window's focus,
 * raise and unminimize.
 */
const WINDOW_ACTIVATION_CALL_NEEDLES = [
    'activateWindow(', 'activate_with_focus(', 'activate_window(', '.activate(', '.activate_full(', '.unminimize(',
    '.raise(', '.focus(',
];
/** The shell side's directory beside the top level (service/ is the services'). */
const LIB_DIRECTORY_NAME = 'lib';
const JAVASCRIPT_SUFFIX = '.js';
/** The method names of the cockpit service's D-Bus interface. */
const COCKPIT_SERVICE_METHOD_NAMES = [
    COCKPIT_GET_STATE_METHOD_NAME, COCKPIT_WATCH_METHOD_NAME, COCKPIT_UNWATCH_METHOD_NAME,
    COCKPIT_FOCUS_SESSION_METHOD_NAME,
];
/** A class prototype's own property that is not one of its members. */
const CONSTRUCTOR_PROPERTY_NAME = 'constructor';
/** The bound on journal lines: at most one a minute. */
const MICROSECONDS_PER_MINUTE = 60_000_000;

/**
 * The JavaScript files of one directory of the extension, by name.
 *
 * @param {string} directoryPath - The directory's absolute path.
 * @returns {string[]} The names of its .js files, sorted.
 */
function javaScriptFileNamesIn(directoryPath) {
    const enumerator = Gio.File.new_for_path(directoryPath)
        .enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    const fileNames = [];
    for (let fileInfo = enumerator.next_file(null); fileInfo !== null; fileInfo = enumerator.next_file(null)) {
        if (fileInfo.get_name().endsWith(JAVASCRIPT_SUFFIX))
            fileNames.push(fileInfo.get_name());
    }
    enumerator.close(null);
    return fileNames.sort();
}

/**
 * The shell side's files, relative to the extension directory: every .js file at its top level and in lib/ (which
 * also holds a few modules only the services import; none of them may activate a window either).
 *
 * @returns {string[]} The relative paths.
 */
function shellSideFileNames() {
    const libDirectoryPath = GLib.build_filenamev([EXTENSION_DIRECTORY_PATH, LIB_DIRECTORY_NAME]);
    const libFileNames = javaScriptFileNamesIn(libDirectoryPath)
        .map(fileName => `${LIB_DIRECTORY_NAME}/${fileName}`);
    return [...javaScriptFileNamesIn(EXTENSION_DIRECTORY_PATH), ...libFileNames];
}

/**
 * The activation's statements (_focusSessionThenActivateWindow), comments removed, between its declaration and its
 * closing brace.
 *
 * @returns {string[]} Its statements, trimmed; none when it is not declared as asynchronous.
 */
function activationStatements() {
    return extensionMethodStatements(FOCUS_THEN_ACTIVATE_DECLARATION);
}

test('extension.js, its own method on a stand-in: the measurer\'s read of a theme change is queued as one later ' +
    'before the next redraw, whose id is handed back for the measurer to remove; run, it reads once and never ' +
    'repeats; a read that throws there is one journal line saying the last lengths are kept, and still never ' +
    'repeats', () => {
    const SOURCE_REMOVE = false;
    const BEFORE_REDRAW = 'before-redraw';
    const LATER_ID = 7;
    const addedLaters = [];
    const loggedFailures = [];
    const queueLengthsRead = compiledExtensionMethod('_queueLengthsRead(readStep) {', ['readStep'], {
        global: {compositor: {get_laters: () => ({
            add: (laterType, laterCall) => {
                addedLaters.push({laterType, laterCall});
                return LATER_ID;
            },
        })}},
        Meta: {LaterType: {BEFORE_REDRAW}}, GLib: {SOURCE_REMOVE},
        LENGTHS_REMEASURE_FAILURE_CONSEQUENCE: 'so the lengths last read are kept',
    });
    const standIn = {
        _logLengthsFailure: (error, consequence) => loggedFailures.push(`${error.message}, ${consequence}`),
    };
    let readCount = 0;
    const handedBack = queueLengthsRead.call(standIn, () => readCount++);
    const readsBeforeTheLaterRan = readCount;
    const laterAnswer = addedLaters[0].laterCall();
    queueLengthsRead.call(standIn, () => {
        throw new Error('a label could not be made');
    });
    const throwingLaterAnswer = addedLaters[1].laterCall();
    assertEqual({
        handedBack, laterTypes: addedLaters.map(({laterType}) => laterType), readsBeforeTheLaterRan, readCount,
        laterAnswer, throwingLaterAnswer, loggedFailures,
    }, {
        handedBack: LATER_ID, laterTypes: [BEFORE_REDRAW, BEFORE_REDRAW], readsBeforeTheLaterRan: 0, readCount: 1,
        laterAnswer: SOURCE_REMOVE, throwingLaterAnswer: SOURCE_REMOVE,
        loggedFailures: ['a label could not be made, so the lengths last read are kept'],
    });
});

test('extension.js: one activation at a time: a click while one is in flight does nothing; otherwise ' +
    '_activateSession marks one in flight, starts it and returns nothing, and the activation clears the mark in ' +
    'its finally, unless teardown has (it was asked of a cockpit client since replaced), so an earlier activation ' +
    'never clears a later one\'s mark', () => {
    const statements = activationStatements();
    const finallyIndex = statements.indexOf(FINALLY_OPENING_LINE);
    assertEqual({
        activate: extensionMethodStatements(ACTIVATE_SESSION_DECLARATION),
        finally: finallyIndex < 0 ? [] : statements.slice(finallyIndex),
    }, {
        activate: [
            'if (this._isActivationInFlight)', 'return;', 'this._isActivationInFlight = true;',
            'this._focusSessionThenActivateWindow(sessionId);',
        ],
        finally: [
            FINALLY_OPENING_LINE, 'if (cockpitClient === this._cockpitClient)', 'this._isActivationInFlight = false;',
            '}',
        ],
    });
});

// The activation's body is pinned whole by four rows, so the answer is used inside the try only: before the try and
// the try's first statement (this row), the rest of the try (the stale-answer row), the catch (the failure row), and
// the finally to the end (the one-at-a-time row).
test('extension.js: the activation\'s one statement before its try captures the cockpit client it is started with, ' +
    'and the try\'s first statement awaits FocusSession from that client', () => {
    const statements = activationStatements();
    const tryIndex = statements.indexOf(TRY_OPENING_LINE);
    const isTryFound = tryIndex >= 0;
    assertEqual({
        beforeTheTry: isTryFound ? statements.slice(0, tryIndex) : null,
        firstInTheTry: isTryFound ? statements[tryIndex + 1] : null,
    }, {
        beforeTheTry: ['const cockpitClient = this._cockpitClient;'],
        firstInTheTry: FOCUS_SESSION_AWAIT_STATEMENT,
    });
});

test('extension.js: a failure in the activation is one journal line on the error log, rate-limited by its template ' +
    'key, never a throw into the click handler', () => {
    const statements = activationStatements();
    const catchIndex = statements.indexOf(CATCH_OPENING_LINE);
    // The catch block ends at the next line that closes a block: the finally's opening, or the try's own end.
    const catchEndIndex = statements.findIndex((statement, statementIndex) =>
        statementIndex > catchIndex && statement.startsWith(BLOCK_CLOSING_PREFIX));
    assertEqual({
        catch: catchIndex < 0 || catchEndIndex < 0 ? null : statements.slice(catchIndex, catchEndIndex),
        failureLogKey: occurrenceCount(codeOf(EXTENSION_SOURCE_FILE),
            "const SESSION_ACTIVATION_FAILURE_LOG_KEY = 'could not activate a session';"),
    }, {
        catch: [
            CATCH_OPENING_LINE, 'const errorText = describeErrorWithStack(error);',
            'this._errorLog.log(`could not activate a session: ${errorText}`, SESSION_ACTIVATION_FAILURE_LOG_KEY);',
        ],
        failureLogKey: 1,
    });
});

test('extension.js: an answer that comes after disable(), or after a later enable(), does nothing, and an answer is ' +
    'used only to bring its window forward: from the await to the try\'s end, the activation returns unless the ' +
    'cockpit client it asked is still the extension\'s, then hands the answer to the call that reads the windows, ' +
    'and does nothing more', () => {
    const statements = activationStatements();
    const answerIndex = statements.indexOf(FOCUS_SESSION_AWAIT_STATEMENT);
    // The try's block ends at the next line that closes a block: the catch's opening, or the finally's without one.
    const tryEndIndex = statements.findIndex((statement, statementIndex) =>
        statementIndex > answerIndex && statement.startsWith(BLOCK_CLOSING_PREFIX));
    const isOrdered = answerIndex >= 0 && tryEndIndex > answerIndex;
    assertEqual(isOrdered ? statements.slice(answerIndex + 1, tryEndIndex) : null,
        ['if (cockpitClient !== this._cockpitClient)', 'return;', WINDOWS_READ_CALL_STATEMENT]);
});

test('extension.js: the answer goes through lib/cockpitInteraction.js as it is: the windows read first, then ' +
    'pickWindowToActivate among the reply\'s candidate pids, then focusSessionOutcome on the reply and pick', () =>
    assertEqual(extensionMethodStatements(ACTIVATE_WINDOW_DECLARATION).slice(0, 3), [
        'const {metaWindows, windows} = activatableWindowsByStacking();',
        'const pickedStackIndex = pickWindowToActivate({windows, candidatePids: focusReply.windowPidCandidates});',
        'const focusOutcome = focusSessionOutcome({reply: focusReply, pickedStackIndex});',
    ]));

test('extension.js: the outcome is acted on as given: the picked window brought forward by Main.activateWindow ' +
    '(it switches to the window\'s workspace, unminimizes and raises it, ending show-desktop), else the outcome\'s ' +
    'line logged as a warning under the template key the outcome gave, one per reason', () =>
    assertEqual(extensionMethodStatements(ACTIVATE_WINDOW_DECLARATION).slice(3), [
        'if (focusOutcome.activateWindow)', 'Main.activateWindow(metaWindows[pickedStackIndex]);', 'else',
        'this._clientLog.log(focusOutcome.logLine, focusOutcome.logTemplateKey);',
    ]));

test('lib/constants.js: each of the outcome\'s template keys gives at most one line a minute (per ' +
    'reason): ERROR_LOG_REPEAT_INTERVAL_USEC is at least a minute', () =>
    assertEqual(ERROR_LOG_REPEAT_INTERVAL_USEC >= MICROSECONDS_PER_MINUTE, true));

test('activatableWindows.js: the windows are read as pickWindowToActivate takes them: the display\'s normal and ' +
    'dialog windows (never an override-redirect one, which Mutter neither activates nor stacks), sorted by ' +
    'stacking bottom first so each one\'s index is its stackIndex, each with its pid, whether it is on the active ' +
    'workspace or on all, and whether it is minimized', () =>
    assertEqual({
        read: fileMethodStatements(ACTIVATABLE_WINDOWS_SOURCE_FILE, ACTIVATABLE_WINDOWS_DECLARATION),
        windowTypes: occurrenceCount(codeOf(ACTIVATABLE_WINDOWS_SOURCE_FILE),
            'const ACTIVATABLE_WINDOW_TYPES = new Set([Meta.WindowType.NORMAL, Meta.WindowType.DIALOG]);'),
    }, {
        read: [
            'const activeWorkspace = global.workspace_manager.get_active_workspace();',
            'const activatableWindows = global.display.list_all_windows()',
            '.filter(metaWindow => ACTIVATABLE_WINDOW_TYPES.has(metaWindow.get_window_type()));',
            'const metaWindows = global.display.sort_windows_by_stacking(activatableWindows);',
            'const windows = metaWindows.map((metaWindow, stackIndex) => ({',
            'pid: metaWindow.get_pid(),',
            'stackIndex,',
            'isOnActiveWorkspace: metaWindow.is_on_all_workspaces() || ' +
                'metaWindow.get_workspace() === activeWorkspace,',
            'isMinimized: metaWindow.minimized,',
            '}));',
            'return {metaWindows, windows};',
        ],
        windowTypes: 1,
    }));

// The one .activate_full( this row allows in resourcesApp.js is openResourcesApp's: visibility.test.js's "Open Resources"
// row pins resourcesApp.activate_full( in openResourcesApp's body (launchActivates), and this row allows no second one.
// destinations.js's one is its _openApp's, which a click on a settings panel or a VPN app makes.
test('extension.js and groupWindows.js: Main.activateWindow is the shell side\'s one call that brings a window ' +
    'forward: exactly one in each, a session\'s click and a Heaviest row\'s, and no file outside service/ ' +
    'otherwise activates (Meta.Window.activate included), focuses, ' +
    'raises or unminimizes one; the other activations are resourcesApp.js openResourcesApp\'s ' +
    'resourcesApp.activate_full(), which launches or raises the Resources app, and destinations.js\'s, which ' +
    'launches or raises the app a click goes to', () => {
    const activationCallsByFile = {};
    for (const fileName of shellSideFileNames()) {
        const code = codeOf(fileName);
        const callCounts = WINDOW_ACTIVATION_CALL_NEEDLES
            .map(needle => [needle, occurrenceCount(code, needle)])
            .filter(([, callCount]) => callCount > 0);
        if (callCounts.length > 0)
            activationCallsByFile[fileName] = Object.fromEntries(callCounts);
    }
    assertEqual(activationCallsByFile, {
        'destinations.js': {'.activate_full(': 1}, 'extension.js': {'activateWindow(': 1},
        'groupWindows.js': {'activateWindow(': 1}, 'resourcesApp.js': {'.activate_full(': 1},
    });
});

test('extension.js: a click asks the cockpit service for FocusSession and nothing else: the activation uses no ' +
    'member of the cockpit client but focusSession, and names none of the service\'s D-Bus methods', () => {
    const extensionSource = readExtensionFile(EXTENSION_SOURCE_FILE);
    const handlerBodies = [
        ...[ACTIVATE_SESSION_DECLARATION, FOCUS_THEN_ACTIVATE_DECLARATION, ACTIVATE_WINDOW_DECLARATION]
            .map(declarationLine => methodBody(extensionSource, declarationLine)),
        methodBody(readExtensionFile(ACTIVATABLE_WINDOWS_SOURCE_FILE), ACTIVATABLE_WINDOWS_DECLARATION),
    ];
    const handlerText = handlerBodies.join('\n');
    const clientMemberNames = Object.getOwnPropertyNames(CockpitClient.prototype)
        .filter(propertyName => propertyName !== CONSTRUCTOR_PROPERTY_NAME);
    assertEqual({
        // Every part read, so a part renamed away cannot hide a call.
        partsRead: handlerBodies.filter(bodyText => bodyText !== '').length,
        clientMembersUsed: clientMemberNames.filter(memberName => new RegExp(`\\.${memberName}\\b`).test(handlerText)),
        serviceMethodsNamed: COCKPIT_SERVICE_METHOD_NAMES.filter(methodName =>
            new RegExp(`\\b${methodName}\\b`).test(handlerText)),
    }, {
        partsRead: 4,
        clientMembersUsed: ['focusSession'],
        serviceMethodsNamed: [],
    });
});

test('extension.js: teardown keeps the layout to cache before anything is destroyed, clears the cockpit\'s fields ' +
    '(the layout that failed included, so each enable tries again, DisplayConfig\'s answer and its two marks, so ' +
    'each enable asks again, and the activation in flight, so the next enable\'s first click is taken), removes the ' +
    'cockpit client listener, cancels the DisplayConfig read and ' +
    'destroys the layer first', () => {
    const tearDownStatements = extensionMethodStatements('_tearDown() {');
    const clearedFields = [
        'this._layer = null;', 'this._cockpitClient = null;', 'this._displayConfigReader = null;',
        'this._displayConfigState = null;', 'this._isDisplayConfigAsked = false;',
        'this._hasDisplayConfigReadFailed = false;', 'this._cockpitListenerId = null;',
        'this._failedCockpitLayout = null;', 'this._visiblePartIds = VISIBLE_PART_IDS_BEFORE_COVER_CHECK;',
        'this._frozenPaintedAtUsecByPartId = {};', 'this._isCockpitSeen = false;',
        'this._isActivationInFlight = false;',
    ];
    const firstDestroyIndex = tearDownStatements.findIndex(statement => statement.includes('?.destroy()'));
    const layerDestroyIndex =
        tearDownStatements.indexOf('{name: \'destroy the cockpit layer\', run: () => layer?.destroy()},');
    const cardDestroyIndex = tearDownStatements.indexOf('{name: \'destroy the card\', run: () => card?.destroy()},');
    assertEqual({
        cleared: clearedFields.map(field => tearDownStatements.filter(statement => statement === field).length),
        listenerRemoved: tearDownStatements.includes('cockpitClient?.removeListener(cockpitListenerId);'),
        firstDestroy: tearDownStatements[firstDestroyIndex],
        layerBeforeTheCard: layerDestroyIndex >= 0 && layerDestroyIndex < cardDestroyIndex,
    }, {
        cleared: clearedFields.map(() => 1),
        listenerRemoved: true,
        firstDestroy: '{name: \'cancel the display config read\', run: () => displayConfigReader?.destroy()},',
        layerBeforeTheCard: true,
    });
});

// dropdownSessions.js and indicator.js: the Sessions tile in the top-bar dropdown (live while the menu is open, at the
// room the menu leaves).

/**
 * The statements of a method of indicator.js between its declaration and its closing brace, comments removed.
 *
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @returns {string[]} Its statements, trimmed.
 */
function indicatorMethodStatements(declarationLine) {
    return statementsOf(methodBody(readExtensionFile(INDICATOR_SOURCE_FILE), declarationLine)).slice(1, -1);
}

/**
 * The statements of a method of dropdownSessions.js between its declaration and its closing brace, comments removed.
 *
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @returns {string[]} Its statements, trimmed.
 */
function dropdownSessionsMethodStatements(declarationLine) {
    return statementsOf(methodBody(readExtensionFile(DROPDOWN_SESSIONS_SOURCE_FILE), declarationLine)).slice(1, -1);
}

/**
 * The first line of the indicator's constructor: the pulse client, then the cockpit's options (the dropdown's
 * Sessions tile, and its captions' tooltips and click).
 */
const INDICATOR_INIT_DECLARATION = '_init(client, {';
/**
 * A statement that puts an item into the indicator's menu: an add method of the menu, or a child of its box, the menu
 * the indicator's own (this.menu) or the one it hands its cockpit part (this._menu).
 */
const MENU_ADDITION_PATTERN = /\bthis\._?menu\.(?:add\w*|box\.(?:add|insert)\w*)\(/;
/** The series colours' names, CPU's then memory's (lib/drawingConstants.js). */
const SERIES_COLOUR_NAMES = ['CPU_GRAPH_RGBA', 'MEMORY_GRAPH_RGBA'];
/** The card's builder, which connects each trace's paint with its series colour. */
const CARD_PARTS_DECLARATION = '_buildParts(client) {';
/** The one statement that builds the dropdown's sessions item, guarded (_addSessionsItem). */
const ADD_SESSIONS_ITEM_STATEMENT = 'this._addSessionsItem();';
/** The one statement that places the dropdown's Sessions tile. */
const LAY_OUT_SESSIONS_TILE_STATEMENT = 'this._layOutSessionsTile();';
/**
 * What may size an actor whatever its content: neither the indicator nor its cockpit part calls one, the tile sizes
 * itself (setLayout).
 */
const SIZE_SETTER_NEEDLES = ['set_height(', 'set_size(', 'setTileSize('];

test('card.js and indicator.js: the series colours fill the top bar\'s CPU and memory graphs and the card\'s CPU ' +
    'and memory traces, and each file names each colour only there and in its import', () => {
    const cardParts = methodBody(readExtensionFile(PULSE_CARD_SOURCE_FILE), CARD_PARTS_DECLARATION);
    const indicatorInit = methodBody(readExtensionFile(INDICATOR_SOURCE_FILE), INDICATOR_INIT_DECLARATION);
    const cardCode = codeOf(PULSE_CARD_SOURCE_FILE);
    const indicatorCode = codeOf(INDICATOR_SOURCE_FILE);
    assertEqual({
        topBarCpuGraph: occurrenceCount(indicatorInit, 'this._addGraph(graphBox, client.cpuHistory, CPU_GRAPH_RGBA);'),
        topBarMemoryGraph:
            occurrenceCount(indicatorInit, 'this._addGraph(graphBox, client.memoryHistory, MEMORY_GRAPH_RGBA);'),
        cardCpuTrace: occurrenceCount(cardParts,
            'this._paintTrace(cpu.trace, client.cpuHistory, CPU_GRAPH_RGBA, CPU_TRACE_AREA_ALPHA)'),
        cardMemoryTrace: occurrenceCount(cardParts,
            'this._paintTrace(memory.trace, client.memoryHistory, MEMORY_GRAPH_RGBA, MEMORY_TRACE_AREA_ALPHA)'),
        namedInCard: SERIES_COLOUR_NAMES.map(name => occurrenceCount(cardCode, name)),
        namedInIndicator: SERIES_COLOUR_NAMES.map(name => occurrenceCount(indicatorCode, name)),
    }, {
        topBarCpuGraph: 1, topBarMemoryGraph: 1, cardCpuTrace: 1, cardMemoryTrace: 1,
        namedInCard: [2, 2], namedInIndicator: [2, 2],
    });
});

test('indicator.js and dropdownSessions.js: the indicator takes the pulse client, then one options object (the ' +
    'cockpit client, the shared error log, the session activation and the extension\'s lengths measurer), and sets ' +
    'its cockpit part\'s field, which _onDestroy reads, before anything can throw; the cockpit part\'s constructor ' +
    'holds what it is handed and sets every field its teardown reads, and nothing else, so it cannot throw', () => {
    const initStatements = indicatorMethodStatements(INDICATOR_INIT_DECLARATION);
    const firstThrowingIndex = initStatements.indexOf('const graphBox = new St.BoxLayout({style_class: ' +
        'GRAPH_BOX_STYLE_CLASS});');
    const fieldIndex = initStatements.indexOf('this._dropdownSessions = null;');
    assertEqual({
        setEarly: fieldIndex >= 0 && fieldIndex < firstThrowingIndex,
        constructor: dropdownSessionsMethodStatements(
            'constructor({menu, dropdownCard, cockpitClient, errorLog, onSessionActivated, lengthsMeasurer}) {'),
    }, {
        setEarly: true,
        constructor: [
            'this._menu = menu;', 'this._dropdownCard = dropdownCard;', 'this._cockpitClient = cockpitClient;',
            'this._errorLog = errorLog;', 'this._activateSessionInExtension = onSessionActivated;',
            'this._lengthsMeasurer = lengthsMeasurer;',
            'this._sessionsItem = null;', 'this._sessionsTile = null;', 'this._sessionsTooltip = null;',
            'this._sessionsPacing = null;', 'this._cockpitListenerId = null;', 'this._sessionsTileLayoutText = null;',
        ],
    });
});

test('indicator.js and dropdownSessions.js: the indicator makes its cockpit part last in _init, after every step ' +
    'that can throw, and has it follow the cockpit\'s state (the client listener, then the item synced); the ' +
    'sessions item is built only there, when the cockpit first answers, not with the indicator, and goes into the ' +
    'menu right under the system card\'s item, which is the menu\'s first (the menu\'s only additions: the system ' +
    'card\'s item, "Open Resources", then the sessions item at position 1); it is built under a guard: a failure ' +
    'first destroys whatever was half-built, with the listener, then is logged, and the item is left out, so the ' +
    'dropdown is v2\'s', () => {
    const code = codeOf(DROPDOWN_SESSIONS_SOURCE_FILE);
    const syncStatements = dropdownSessionsMethodStatements('_syncSessionsItem() {');
    const menuCode = [codeOf(INDICATOR_SOURCE_FILE), code].join('\n');
    assertEqual({
        lastInInit: indicatorMethodStatements(INDICATOR_INIT_DECLARATION).slice(-5),
        follow: dropdownSessionsMethodStatements('followCockpitState() {'),
        addedOnce: occurrenceCount(code, ADD_SESSIONS_ITEM_STATEMENT),
        addedOnFirstAnswer: syncStatements.slice(syncStatements.indexOf(ADD_SESSIONS_ITEM_STATEMENT) - 1,
            syncStatements.indexOf(ADD_SESSIONS_ITEM_STATEMENT) + 1),
        menuAdditions: statementsOf(menuCode).filter(statement => MENU_ADDITION_PATTERN.test(statement)),
        positionUnderTheCardItem: occurrenceCount(code, 'const SESSIONS_ITEM_MENU_POSITION = 1;'),
        guard: dropdownSessionsMethodStatements('_addSessionsItem() {'),
    }, {
        lastInInit: [
            'this._dropdownSessions = new DropdownSessions({',
            'menu: this.menu, dropdownCard: this._dropdownCard, cockpitClient, errorLog, onSessionActivated,',
            'lengthsMeasurer,',
            '});',
            'this._dropdownSessions.followCockpitState();',
        ],
        follow: [
            'this._cockpitListenerId = this._cockpitClient.addListener(event => this._onCockpitEvent(event));',
            'this._syncSessionsItem();',
        ],
        addedOnce: 1,
        addedOnFirstAnswer: ['if (isShown && this._sessionsItem === null)', ADD_SESSIONS_ITEM_STATEMENT],
        menuAdditions: [
            'this.menu.addMenuItem(cardItem);',
            'this.menu.addMenuItem(this._openResourcesItem);',
            'this._menu.addMenuItem(this._sessionsItem, SESSIONS_ITEM_MENU_POSITION);',
        ],
        positionUnderTheCardItem: 1,
        guard: [
            'try {',
            'this._buildSessionsItem();',
            '} catch (error) {',
            'this.destroy();',
            "this._logCockpitFailure('be built, so the dropdown shows the system card alone', error);",
            '}',
        ],
    });
});

test('dropdownSessions.js: the sessions item is a non-reactive, unfocusable PopupBaseMenuItem of class ' +
    'rp-cockpit-menu-sessions-item holding a SessionsTile with its own CockpitTooltip, whose row click reaches ' +
    '_onSessionActivated; the tile is interactive (the menu is above every window) and frozen at build, paced by ' +
    'its own CockpitSourcePacing of the one sessions card id, and, last, drawn from the client and laid out while ' +
    'frozen and not mapped, in a guarded step of its own, so the measurer\'s first read with no layout to draw, and ' +
    'the rows its list shows, come at the build, with the menu closed, and not at its first open; it is placed ' +
    'nowhere else at the build', () => {
    const code = codeOf(DROPDOWN_SESSIONS_SOURCE_FILE);
    const buildStatements = dropdownSessionsMethodStatements('_buildSessionsItem() {');
    assertEqual({
        build: buildStatements,
        placedElsewhere: buildStatements.filter(statement => statement.includes('setLayout(') ||
            statement === LAY_OUT_SESSIONS_TILE_STATEMENT),
        constants: [
            "const SESSIONS_ITEM_STYLE_CLASS = 'rp-cockpit-menu-sessions-item';",
            'const SESSIONS_ITEM_PROPERTIES = {reactive: false, can_focus: false, style_class: ' +
                'SESSIONS_ITEM_STYLE_CLASS};',
            'const DROPDOWN_COCKPIT_CARD_IDS = Object.freeze([COCKPIT_SESSIONS_CARD_ID]);',
            "const DROPDOWN_SURFACE_NAME = 'the dropdown';",
        ].map(needle => occurrenceCount(code, needle)),
    }, {
        build: [
            'this._sessionsTooltip = new CockpitTooltip();',
            'this._sessionsTile = new SessionsTile({',
            'tooltip: this._sessionsTooltip, onSessionActivated: sessionId => this._onSessionActivated(sessionId),',
            '});',
            'this._sessionsTile.setInteractive(true);',
            'this._sessionsTile.setFrozen(true);',
            'this._sessionsItem = new PopupMenu.PopupBaseMenuItem(SESSIONS_ITEM_PROPERTIES);',
            'this._sessionsItem.add_child(this._sessionsTile);',
            'this._menu.addMenuItem(this._sessionsItem, SESSIONS_ITEM_MENU_POSITION);',
            'this._sessionsPacing = new CockpitSourcePacing({',
            'cockpitClient: this._cockpitClient, drawnCardIds: () => DROPDOWN_COCKPIT_CARD_IDS,',
            'drawCard: () => this._drawSessionsTile(), errorLog: this._errorLog, surfaceName: DROPDOWN_SURFACE_NAME,',
            '});',
            "this._runCockpitStep('be drawn as it is built', () => this._drawSessionsTile());",
        ],
        placedElsewhere: [],
        constants: [1, 1, 1, 1],
    });
});

test('dropdownSessions.js: the item is shown only once the cockpit has answered (isDropdownSessionsItemShown of ' +
    'the client\'s state), synced at _init and on each state event; an item that comes to be shown while the menu ' +
    'is open shows the latest at once, as an open does; nothing once its build failed; while the menu is open every ' +
    'event goes to the pacing (a read drawn at once, a Changed on the next Sample), while it is closed none, nor ' +
    'once the build failed, and nothing else (the captions follow the cockpit through a listener of their own); ' +
    'never thrown into the client\'s listener loop', () =>
    assertEqual({
        sync: dropdownSessionsMethodStatements('_syncSessionsItem() {'),
        onEvent: dropdownSessionsMethodStatements('_onCockpitEvent(event) {'),
    }, {
        sync: [
            'const isShown = isDropdownSessionsItemShown(this._cockpitClient.state);',
            'const wasShown = this._sessionsItem?.visible === true;',
            'if (isShown && this._sessionsItem === null)',
            ADD_SESSIONS_ITEM_STATEMENT,
            'if (this._sessionsItem === null)',
            'return;',
            'this._sessionsItem.visible = isShown;',
            'if (isShown && !wasShown && this._menu.isOpen)',
            'this._showLatestSessions();',
        ],
        onEvent: [
            "this._runCockpitStep('follow a cockpit event', () => {",
            'if (event.type === CockpitClientEventType.STATE)',
            'this._syncSessionsItem();',
            'if (this._sessionsPacing !== null && this._menu.isOpen)',
            'this._sessionsPacing.onCockpitEvent(event);',
            '});',
        ],
    }));

test('indicator.js: the cockpit\'s half of the captions has a follower and a client listener of its own, added and ' +
    'first judged under its guard before the first show, and removed at destroy; a state or sources event judges it ' +
    'again and shows the captions, and then notes that the cockpit\'s half has given its first state, a layout ' +
    'event nothing; each Sample first follows it for the clock, under the ' +
    'same guard, only once the follower says its client is live (no closure made otherwise); the guard logs a ' +
    'failure under the captions\' own context and never throws; and the indicator holds what they read itself, ' +
    'the dropdown\'s cockpit part being handed its own: the cockpit client and the error log set in _init (the ' +
    'client let go at destroy), the client\'s event types imported', () => {
    const initCode = indicatorMethodStatements(INDICATOR_INIT_DECLARATION).join('\n');
    const destroyCode = indicatorMethodStatements('_onDestroy() {').join('\n');
    const indicatorConstants = importedNames(readExtensionFile(INDICATOR_SOURCE_FILE), './lib/constants.js');
    assertEqual({
        heldForThem: [
            occurrenceCount(initCode, 'this._cockpitClient = cockpitClient;'),
            occurrenceCount(initCode, 'this._errorLog = errorLog;'),
            occurrenceCount(destroyCode, 'this._cockpitClient = null;'),
            indicatorConstants.includes('CockpitClientEventType'),
        ],
        follower: occurrenceCount(initCode,
            'this._cockpitCaptionsFollower = new CockpitCaptionsFollower(cockpitClient);'),
        listenedAndJudgedBeforeTheFirstShow: occurrenceCount(initCode, [
            'this._followCockpitCaptions(() => {',
            'this._cockpitCaptionsListenerId = cockpitClient.addListener(' +
                'event => this._onCockpitCaptionsEvent(event));',
            'this._cockpitCaptionsFollower.judge();',
            '});',
            'this._showCaptions();',
        ].join('\n')),
        removedAtDestroy: occurrenceCount(destroyCode, [
            'if (this._cockpitCaptionsListenerId !== null) {',
            'this._cockpitClient.removeListener(this._cockpitCaptionsListenerId);',
            'this._cockpitCaptionsListenerId = null;',
            '}',
        ].join('\n')),
        onEvent: indicatorMethodStatements('_onCockpitCaptionsEvent(event) {'),
        firstOfTheTick: indicatorMethodStatements('_onHistoriesChanged() {').slice(0, 3),
        guard: indicatorMethodStatements('_followCockpitCaptions(step) {'),
    }, {
        heldForThem: [1, 1, 1, true],
        follower: 1,
        listenedAndJudgedBeforeTheFirstShow: 1,
        removedAtDestroy: 1,
        onEvent: [
            'if (event.type === CockpitClientEventType.LAYOUT)',
            'return;',
            'this._followCockpitCaptions(() => {',
            'this._cockpitCaptionsFollower.judge();',
            'this._showCaptions();',
            'this._hasCockpitHalfReported = true;',
            '});',
        ],
        firstOfTheTick: [
            'if (this._cockpitCaptionsFollower.isClockFollowed)',
            'this._followCockpitCaptions(() => this._cockpitCaptionsFollower.followClock());',
            'this._showCaptions();',
        ],
        guard: [
            'try {',
            'step();',
            '} catch (error) {',
            'const errorText = describeErrorWithStack(error);',
            'this._errorLog.log(`${COCKPIT_CAPTIONS_FAILURE_CONTEXT}: ${errorText}`, ' +
                'COCKPIT_CAPTIONS_FAILURE_CONTEXT);',
            '}',
        ],
    });
});

test('indicator.js and dropdownSessions.js: opening the menu syncs "Open Resources" before the Sessions tile (the ' +
    'tile takes no more than the room the rest of the menu leaves), then tells the measurer the dropdown shows its ' +
    'lengths, draws the tile from what the cockpit client holds, which lays it out for what it drew (every draw ' +
    'does, so the tile is as tall as its list), and unfreezes it (the latest at once, at its list\'s height in the ' +
    'menu\'s room, drawn once, waiting for no event); closing first tells the measurer it no longer shows them, then ' +
    'forgets what its pacing holds (the pending sources, the fallback), freezes it and hides its tooltip; each ' +
    'guarded, the close\'s two steps each its own, and nothing without the tile', () =>
    assertEqual({
        openState: indicatorMethodStatements('_onMenuOpenStateChanged(isOpen) {'),
        follow: dropdownSessionsMethodStatements('followMenu(isOpen) {'),
        open: dropdownSessionsMethodStatements('_showLatestSessions() {'),
        close: dropdownSessionsMethodStatements('_freezeSessionsTile() {'),
        draw: dropdownSessionsMethodStatements('_drawSessionsTile() {'),
        showing: dropdownSessionsMethodStatements('_setShowingLengths(isShowing) {'),
    }, {
        openState: [
            'this._dropdownCard.setFrozen(!isOpen);', 'this._syncOpenResourcesVisibility();',
            'this._dropdownSessions?.followMenu(isOpen);', 'if (!isOpen)', 'this._captionsRow.forgetHoveredCaption();',
            'this._syncHoverLabel();',
        ],
        follow: [
            'if (this._sessionsTile === null)',
            'return;',
            'if (isOpen) {',
            "this._runCockpitStep('be drawn as the menu opens', () => this._showLatestSessions());",
            'return;',
            '}',
            "this._runCockpitStep('stop showing the lengths', () => this._setShowingLengths(false));",
            "this._runCockpitStep('be frozen as the menu closes', () => this._freezeSessionsTile());",
        ],
        open: ['this._setShowingLengths(true);', 'this._drawSessionsTile();', 'this._sessionsTile.setFrozen(false);'],
        close: [
            'this._sessionsPacing.reset();', 'this._sessionsTile.setFrozen(true);', 'this._sessionsTooltip.hide();',
        ],
        draw: [
            'drawCockpitDataCard({',
            'cardId: COCKPIT_SESSIONS_CARD_ID, card: this._sessionsTile, cockpitClient: this._cockpitClient,',
            '});',
            LAY_OUT_SESSIONS_TILE_STATEMENT,
        ],
        showing: ['this._lengthsMeasurer?.setReaderShowing(DROPDOWN_SURFACE_NAME, isShowing);'],
    }));

test('dropdownSessions.js, its own methods on a stand-in: a close whose freeze throws still tells the measurer the ' +
    'dropdown no longer shows its lengths, so a change while the menu is closed is read at the next open; the ' +
    'freeze\'s failure is logged under its own step', () => {
    const dropdownSurfaceName = 'the dropdown';
    const closeWith = freezeSessionsTile => {
        const showingCalls = [];
        const failedStepNames = [];
        const standIn = {
            _sessionsTile: {}, _freezeSessionsTile: freezeSessionsTile,
            _lengthsMeasurer: {setReaderShowing: (surfaceName, isShowing) => showingCalls.push([surfaceName, isShowing])},
            _logCockpitFailure: stepName => failedStepNames.push(stepName),
        };
        standIn._runCockpitStep = compiledMethodOf(DROPDOWN_SESSIONS_SOURCE_FILE, '_runCockpitStep(stepName, step) {',
            ['stepName', 'step']);
        standIn._setShowingLengths = compiledMethodOf(DROPDOWN_SESSIONS_SOURCE_FILE,
            '_setShowingLengths(isShowing) {', ['isShowing'], {DROPDOWN_SURFACE_NAME: dropdownSurfaceName});
        compiledMethodOf(DROPDOWN_SESSIONS_SOURCE_FILE, 'followMenu(isOpen) {', ['isOpen']).call(standIn, false);
        return {showingCalls, failedStepNames};
    };
    assertEqual({
        freezeThrows: closeWith(() => {
            throw new Error('no tile');
        }),
        freezes: closeWith(() => {}),
    }, {
        freezeThrows: {showingCalls: [[dropdownSurfaceName, false]], failedStepNames: ['be frozen as the menu closes']},
        freezes: {showingCalls: [[dropdownSurfaceName, false]], failedStepNames: []},
    });
});

test('dropdownSessions.js: the Sessions tile is placed (lib/dropdownSessionsLayout.js) at the system card\'s ' +
    'preferred (natural) width, which the stylesheet gives it, not its allocated width, which the opening menu has ' +
    'not laid out yet; at the height of the list it last drew or recorded (its drawnSessionCountByState), no more ' +
    'than the menu\'s max-height leaves, read back from the menu\'s theme node (the shell\'s own figure, set as the ' +
    'menu opens), less the rest of the menu; at the lengths, line boxes and text ' +
    'widths of the measurer\'s one read, or the defaults; a placement the same as the last is not handed again; one ' +
    'handed queues its item\'s relayout, so the menu\'s sizes take the tile\'s new height even while the tile, a ' +
    'fixed size, still has a relayout pending from a text-size change made while closed; nothing while the tile is ' +
    'not built or its item hidden; and nothing in the indicator or its cockpit part sizes an actor itself', () => {
    const code = codeOf(DROPDOWN_SESSIONS_SOURCE_FILE);
    const menuCode = [codeOf(INDICATOR_SOURCE_FILE), code].join('\n');
    assertEqual({
        layOut: dropdownSessionsMethodStatements('_layOutSessionsTile() {'),
        lengths: dropdownSessionsMethodStatements('_sessionsTileLengths() {'),
        unconstrained: ['const UNCONSTRAINED_HEIGHT = -1;', 'const UNCONSTRAINED_WIDTH = -1;']
            .map(needle => occurrenceCount(code, needle)),
        sizeSetters: SIZE_SETTER_NEEDLES.filter(needle => menuCode.includes(needle)),
    }, {
        layOut: [
            'if (this._sessionsTile === null || !this._sessionsItem.visible)',
            'return;',
            'const {lengths, lineBoxesPx, textWidthsPx} = this._sessionsTileLengths();',
            'const [, cardWidthPx] = this._dropdownCard.get_preferred_width(UNCONSTRAINED_HEIGHT);',
            'const heightPx = dropdownSessionsHeightPx({',
            'menuMostHeightPx: this._menu.actor.get_theme_node().get_max_height(),',
            'restOfMenuHeightPx: this._restOfMenuHeightPx(cardWidthPx), lengths,',
            'sessionCountByState: this._sessionsTile.drawnSessionCountByState(),',
            '});',
            'const layout = dropdownSessionsLayout({cardWidthPx, heightPx, lengths, lineBoxesPx, textWidthsPx});',
            'const layoutText = JSON.stringify(layout);',
            'if (layoutText === this._sessionsTileLayoutText)',
            'return;',
            'this._sessionsTileLayoutText = layoutText;',
            'this._sessionsTile.setLayout(layout);',
            'this._sessionsItem.queue_relayout();',
        ],
        lengths: [
            'const lengthsMeasurer = this._lengthsMeasurer;',
            'if (lengthsMeasurer === null)',
            'return {lengths: DEFAULT_SESSIONS_TILE_LENGTHS, lineBoxesPx: null, textWidthsPx: null};',
            'return {',
            'lengths: lengthsMeasurer.sessionsLengths, lineBoxesPx: lengthsMeasurer.lineBoxesPx,',
            'textWidthsPx: lengthsMeasurer.textWidthsPx.sessions,',
            '};',
        ],
        unconstrained: [1, 1],
        sizeSetters: [],
    });
});

test('dropdownSessions.js: the rest of the menu is its content\'s natural height less the tile\'s, with the ' +
    'menu\'s frame taken from least heights, which the menu\'s max-height does not hold (St holds a natural height ' +
    'to it, so a tile left too tall would hide its own overflow), less the box pointer\'s margins, which Clutter ' +
    'counts in a preferred height and the shell takes off the work area before it sets the max-height; the ' +
    'content\'s natural height asked at its natural width, the width it is laid out at, since the captions\' line ' +
    'asked at no width counts a row for each cell; every figure a preferred size or a margin, read outside any ' +
    'allocation', () =>
    assertEqual(dropdownSessionsMethodStatements('_restOfMenuHeightPx(cardWidthPx) {'), [
        'const boxPointer = this._menu.actor;',
        'const [boxPointerLeastPx] = boxPointer.get_preferred_height(UNCONSTRAINED_WIDTH);',
        'const boxPointerMarginsPx = boxPointer.margin_top + boxPointer.margin_bottom;',
        'const [contentLeastPx] = boxPointer.bin.get_preferred_height(UNCONSTRAINED_WIDTH);',
        'const [, contentNaturalWidthPx] = boxPointer.bin.get_preferred_width(UNCONSTRAINED_HEIGHT);',
        'const [, tileNaturalWidthPx] = this._sessionsTile.get_preferred_width(UNCONSTRAINED_HEIGHT);',
        'const contentWidthPx = contentNaturalWidthPx - Math.max(0, tileNaturalWidthPx - cardWidthPx);',
        'const [, contentNaturalPx] = boxPointer.bin.get_preferred_height(contentWidthPx);',
        'const [, tileNaturalPx] = this._sessionsTile.get_preferred_height(UNCONSTRAINED_WIDTH);',
        'const menuFramePx = boxPointerLeastPx - boxPointerMarginsPx - contentLeastPx;',
        'return menuFramePx + contentNaturalPx - tileNaturalPx;',
    ]));

/**
 * A stand-in for the open menu the part reads the rest of: the system card's item, holding the captions' line over the
 * card, and the tile's item, each padded 6 px a side as the stylesheet pads them; its box pointer's frame and margins.
 * The content asks its widest item's width, and its height at a width is the card's, the tile's, and the line's rows
 * as its own layout packs them (lib/wrappedRows.js) at that width less the padding; at no width, at its widest
 * cell's. Three captions that take two rows at the card's 416 px, and one at a 461 px card's.
 */
const STAND_IN_MENU_ITEM_SIDES_PX = 12;
const STAND_IN_MENU_FRAME_PX = 30;
const STAND_IN_MENU_MARGINS_PX = 39;
const STAND_IN_CARD_HEIGHT_PX = 300;
const STAND_IN_TILE_HEIGHT_PX = 348;
const STAND_IN_CAPTION_WIDTHS_PX = [180, 120, 120];
const STAND_IN_CAPTION_HEIGHT_PX = 22;
const STAND_IN_CAPTION_GAP_PX = 6;
const NO_SIZE_GIVEN_PX = -1;

/**
 * The stand-in menu's content, as the part reads it: its natural width and its height at a width.
 *
 * @param {{cardWidthPx: number, tileWidthPx: number}} widths - The system card's natural width, and the tile's.
 * @returns {object} A stand-in for the box pointer's bin.
 */
function standInMenuContent({cardWidthPx, tileWidthPx}) {
    const widestCaptionPx = Math.max(...STAND_IN_CAPTION_WIDTHS_PX);
    const cellSizes = STAND_IN_CAPTION_WIDTHS_PX.map(width => ({width, height: STAND_IN_CAPTION_HEIGHT_PX}));
    const contentHeightAt = forWidthPx => {
        const lineWidth = forWidthPx === NO_SIZE_GIVEN_PX ? widestCaptionPx : forWidthPx - STAND_IN_MENU_ITEM_SIDES_PX;
        const {height: lineHeightPx} = wrappedRowPlacements({cellSizes, lineWidth, gap: STAND_IN_CAPTION_GAP_PX});
        return STAND_IN_CARD_HEIGHT_PX + STAND_IN_TILE_HEIGHT_PX + lineHeightPx;
    };
    const contentWidthPx = Math.max(cardWidthPx, tileWidthPx) + STAND_IN_MENU_ITEM_SIDES_PX;
    return {
        get_preferred_width: () => [contentWidthPx, contentWidthPx],
        get_preferred_height: forWidthPx => [contentHeightAt(forWidthPx), contentHeightAt(forWidthPx)],
    };
}

test('dropdownSessions.js, its own method on a stand-in: the rest of the menu is read with the captions\' line at ' +
    'the width the placed tile leaves, the card\'s, so three captions that take two rows at its 416 px are read ' +
    'as two; also at the first open after a smaller text size made while the menu was closed, with the tile still ' +
    'at the 461 px card\'s width and widening the content, where the content\'s own width would read them as one ' +
    'row', () => {
    const restOfMenuHeightPx = compiledMethodOf(DROPDOWN_SESSIONS_SOURCE_FILE, '_restOfMenuHeightPx(cardWidthPx) {',
        ['cardWidthPx'], {UNCONSTRAINED_WIDTH: NO_SIZE_GIVEN_PX, UNCONSTRAINED_HEIGHT: NO_SIZE_GIVEN_PX});
    const cardWidthPx = 416;
    const restWithTileAt = tileWidthPx => {
        const bin = standInMenuContent({cardWidthPx, tileWidthPx});
        const [contentLeastPx] = bin.get_preferred_height(NO_SIZE_GIVEN_PX);
        const boxPointerLeastPx = contentLeastPx + STAND_IN_MENU_FRAME_PX + STAND_IN_MENU_MARGINS_PX;
        const standIn = {
            _menu: {actor: {
                bin, margin_top: 0, margin_bottom: STAND_IN_MENU_MARGINS_PX,
                get_preferred_height: () => [boxPointerLeastPx, boxPointerLeastPx],
            }},
            _sessionsTile: {
                get_preferred_width: () => [tileWidthPx, tileWidthPx],
                get_preferred_height: () => [STAND_IN_TILE_HEIGHT_PX, STAND_IN_TILE_HEIGHT_PX],
            },
        };
        return restOfMenuHeightPx.call(standIn, cardWidthPx);
    };
    // The frame, the card, and two rows of captions: 22 px, a 6 px gap, 22 px.
    const restWithTwoCaptionRowsPx = STAND_IN_MENU_FRAME_PX + STAND_IN_CARD_HEIGHT_PX + 50;
    assertEqual({tileAtTheCardsWidth: restWithTileAt(cardWidthPx), tileAtAWiderCardsWidth: restWithTileAt(461)},
        {tileAtTheCardsWidth: restWithTwoCaptionRowsPx, tileAtAWiderCardsWidth: restWithTwoCaptionRowsPx});
});

test('indicator.js and dropdownSessions.js: the tile is laid out again at once when the lengths change while the ' +
    'menu is open (the extension forwards the measurer\'s onLengthsChanged, through the indicator), and not while ' +
    'it is closed, since every open lays it out; guarded, so nothing is thrown into the theme\'s signal handler; ' +
    'and the tile is placed from three calls only: a draw (an open, an item shown while open, the pacing\'s), a ' +
    'lengths change, and a Sample while open', () => {
    const code = codeOf(DROPDOWN_SESSIONS_SOURCE_FILE);
    assertEqual({
        forwarded: indicatorMethodStatements('onLengthsChanged() {'),
        onLengthsChanged: dropdownSessionsMethodStatements('onLengthsChanged() {'),
        placedFrom: occurrenceCount(code, '_layOutSessionsTile()') - 1,
        setLayoutOnce: occurrenceCount(code, '.setLayout('),
        setLayoutInTheIndicator: occurrenceCount(codeOf(INDICATOR_SOURCE_FILE), '.setLayout('),
    }, {
        forwarded: ['this._dropdownSessions?.onLengthsChanged();'],
        onLengthsChanged: [
            'if (!this._menu.isOpen)',
            'return;',
            "this._runCockpitStep('be laid out again at new lengths', () => this._layOutSessionsTile());",
        ],
        placedFrom: 3,
        setLayoutOnce: 1,
        setLayoutInTheIndicator: 0,
    });
});

test('indicator.js and dropdownSessions.js: each Sample (the indicator\'s history listener) ends, after the ' +
    'captions, the graphs and the hover label, with the dropdown\'s share, then a hovered caption\'s tooltip (the ' +
    'last, so it can never cost the tile its Sample): while the menu is open, the tile follows ' +
    'the rest of the menu (a caption or a line of the system card that came or went changes its room), then its ' +
    'pacing\'s onSample (what waits drawn, the sessions source pulled on suspicion); nothing while it is closed; each ' +
    'guarded; the pacing is never told it is unseen, since it is told anything only while the menu is open', () =>
    assertEqual({
        lastOfTheTick: indicatorMethodStatements('_onHistoriesChanged() {').slice(-2),
        sample: dropdownSessionsMethodStatements('onSample() {'),
        toldUnseen: occurrenceCount(codeOf(INDICATOR_SOURCE_FILE), 'setSeen(') +
            occurrenceCount(codeOf(DROPDOWN_SESSIONS_SOURCE_FILE), 'setSeen('),
    }, {
        lastOfTheTick: ['this._dropdownSessions?.onSample();', 'this._captionsRow.refreshHoveredCaption();'],
        sample: [
            'if (this._sessionsPacing === null || !this._menu.isOpen)',
            'return;',
            "this._runCockpitStep('follow the rest of the menu', () => this._layOutSessionsTile());",
            "this._runCockpitStep('take its Sample', () => this._sessionsPacing.onSample());",
        ],
        toldUnseen: 0,
    }));

/**
 * The statements of one method of an extension file, without its declaration line and closing brace.
 *
 * @param {string} fileName - The file, under the extension's directory.
 * @param {string} declarationLine - How the method's declaration line starts.
 * @returns {string[]} The method's lines, trimmed, blank ones left out.
 */
function fileMethodStatements(fileName, declarationLine) {
    return statementsOf(methodBody(readExtensionFile(fileName), declarationLine)).slice(1, -1);
}

test('indicator.js: the machine\'s mark stands first in the graphs\' box, left of the two graphs; each Sample (the ' +
    'history listener) shows the captions right after following the cockpit\'s half: the machine\'s lit captions ' +
    'and the cockpit\'s half as last followed are joined in the one order only when either changed, the answer kept ' +
    'held while unchanged, and handed to the mark (with the waiting count, and whether its change may fade by ' +
    'which half changed and which had reported) and the dropdown\'s caption line, with the same mayFade, and then, ' +
    'only where the ' +
    'answer held is a new one, to whoever follows what is lit, with the mark\'s own mayFade; the hover label names ' +
    'their words after its summary', () => {
    const initStatements = indicatorMethodStatements(INDICATOR_INIT_DECLARATION);
    assertEqual({
        graphBox: initStatements.filter(statement => statement.includes('graphBox')),
        shownOnceBuilt: occurrenceCount(initStatements.join('\n'),
            'this._dropdownCard.setFrozen(true);\nthis._followCockpitCaptions(() => {'),
        // The statement after the follow, its test and its guarded call.
        showAfterTheFollow: indicatorMethodStatements('_onHistoriesChanged() {')[2],
        show: indicatorMethodStatements('_showCaptions() {'),
        hover: indicatorMethodStatements('_updateHoverLabelText() {'),
    }, {
        graphBox: [
            'const graphBox = new St.BoxLayout({style_class: GRAPH_BOX_STYLE_CLASS});',
            'graphBox.add_child(this._machineMark);',
            'this._cpuGraph = this._addGraph(graphBox, client.cpuHistory, CPU_GRAPH_RGBA);',
            'this._memoryGraph = this._addGraph(graphBox, client.memoryHistory, MEMORY_GRAPH_RGBA);',
            'this.add_child(graphBox);',
        ],
        shownOnceBuilt: 1,
        showAfterTheFollow: 'this._showCaptions();',
        show: [
            'const machineCaptions = this._client.litMachineCaptions;',
            'const cockpitCaptions = this._cockpitCaptionsFollower.captions;',
            'const isMachineHalfChanged = machineCaptions !== this._joinedMachineCaptions;',
            'const isCockpitHalfChanged = cockpitCaptions !== this._joinedCockpitCaptions;',
            'if (!isMachineHalfChanged && !isCockpitHalfChanged)',
            'return;',
            'this._joinedMachineCaptions = machineCaptions;',
            'this._joinedCockpitCaptions = cockpitCaptions;',
            'const judgedCaptions = litCaptionsOf({machineCaptions, cockpitCaptions});',
            'const previousLitCaptions = this._litCaptions;',
            'this._litCaptions = keptCaptionsLit(previousLitCaptions, judgedCaptions);',
            'const mayFade = mayMarkFade({',
            'isMachineHalfChanged, hasMachineHalfReported: this._hasMachineHalfReported,',
            'isCockpitHalfChanged, hasCockpitHalfReported: this._hasCockpitHalfReported,',
            '});',
            'this._machineMark.setMark({',
            'isRingLit: this._litCaptions.captions.length > 0, waitingCount: this._litCaptions.waitingCount, mayFade,',
            '});',
            'this._captionsRow.setCaptions(this._litCaptions, {mayFade});',
            'if (this._litCaptions !== previousLitCaptions)',
            'this._onLitCaptionsChanged(this._litCaptions, {mayFade});',
        ],
        hover: [
            'const client = this._client;',
            'this._hoverLabel.text = hoverLabel(client.latestSnapshot, client.lastGoodClockLabel, ' +
                'this._litCaptions.words);',
        ],
    });
});

test('indicator.js: the mark is never faded as it is first drawn after an enable: each enable\'s indicator starts ' +
    'with neither half of the captions reported; the machine\'s half is noted at a Sample or a state (not no data) ' +
    'right after that tick\'s show, the cockpit\'s last in an event\'s guarded step, after its show (so a judge or ' +
    'a show that throws leaves it unnoted), each in that one place; the pure parts come from lib/markFace.js and ' +
    'lib/pulseSnapshots.js', () => {
    const indicatorSource = readExtensionFile(INDICATOR_SOURCE_FILE);
    const indicatorCode = codeOf(INDICATOR_SOURCE_FILE);
    assertEqual({
        startsUnreported: occurrenceCount(indicatorMethodStatements(INDICATOR_INIT_DECLARATION).join('\n'), [
            'this._joinedCockpitCaptions = null;',
            'this._hasMachineHalfReported = false;',
            'this._hasCockpitHalfReported = false;',
        ].join('\n')),
        machineNotedAfterTheShow: indicatorMethodStatements('_onHistoriesChanged() {').slice(2, 6),
        cockpitNotedInTheGuardedShow: indicatorMethodStatements('_onCockpitCaptionsEvent(event) {').slice(2),
        notedOnce: [
            occurrenceCount(indicatorCode, 'this._hasMachineHalfReported = true;'),
            occurrenceCount(indicatorCode, 'this._hasCockpitHalfReported = true;'),
        ],
        imports: [
            importedNames(indicatorSource, './lib/markFace.js'),
            importedNames(indicatorSource, './lib/pulseSnapshots.js'),
        ],
    }, {
        startsUnreported: 1,
        machineNotedAfterTheShow: [
            'this._showCaptions();',
            'if (isDataHistoryChange(this._client.newestHistoryChange))',
            'this._hasMachineHalfReported = true;',
            'this._queueRepaintsOfChangedGraphs();',
        ],
        cockpitNotedInTheGuardedShow: [
            'this._followCockpitCaptions(() => {',
            'this._cockpitCaptionsFollower.judge();',
            'this._showCaptions();',
            'this._hasCockpitHalfReported = true;',
            '});',
        ],
        notedOnce: [1, 1],
        imports: [['mayMarkFade'], ['isDataHistoryChange']],
    });
});

test('indicator.js, its own method on a stand-in: whoever follows what is lit is told the answer only where the ' +
    'one held is a new object: at the first join, and when a caption lights; halves that changed and light the ' +
    'same keep the answer held and tell nobody; litCaptions hands out that one answer, and the follower, a no-op ' +
    'unless given, is kept right after the client, before the constructor builds anything', () => {
    const toldAnswers = [];
    const cockpitHalf = {captions: [], waitingCount: 0, staleSourceIds: []};
    const standIn = {
        _client: {litMachineCaptions: []}, _cockpitCaptionsFollower: {captions: cockpitHalf},
        _joinedMachineCaptions: null, _joinedCockpitCaptions: null, _litCaptions: null,
        _machineMark: {setMark() {}}, _captionsRow: {setCaptions() {}},
        _hasMachineHalfReported: true, _hasCockpitHalfReported: true,
        _onLitCaptionsChanged: litCaptions => toldAnswers.push(litCaptions),
    };
    const showCaptions = compiledMethodOf(INDICATOR_SOURCE_FILE, '_showCaptions() {', [],
        {litCaptionsOf, keptCaptionsLit, mayMarkFade});
    const toldAfter = machineCaptions => {
        standIn._client.litMachineCaptions = machineCaptions;
        showCaptions.call(standIn);
        return toldAnswers.length;
    };
    const nothingLit = [];
    const initStatements = indicatorMethodStatements(INDICATOR_INIT_DECLARATION);
    assertEqual({
        firstJoin: toldAfter(nothingLit),
        sameHalvesAgain: toldAfter(nothingLit),
        anotherHalfThatLightsTheSame: toldAfter([]),
        aCaptionLights: toldAfter([MachineCaption.IO_WAIT]),
        isToldTheAnswerHeld: toldAnswers.at(-1) === standIn._litCaptions,
        lastToldLights: toldAnswers.at(-1).captions,
        getter: indicatorMethodStatements('get litCaptions() {'),
        keptEarly: initStatements.indexOf('this._onLitCaptionsChanged = onLitCaptionsChanged;') -
            initStatements.indexOf('this._client = client;'),
    }, {
        firstJoin: 1, sameHalvesAgain: 1, anotherHalfThatLightsTheSame: 1, aCaptionLights: 2,
        isToldTheAnswerHeld: true, lastToldLights: [MachineCaption.IO_WAIT],
        getter: ['return this._litCaptions;'],
        // Right after the client, the first field set.
        keptEarly: 1,
    });
});

test('indicator.js: the dropdown\'s first item holds the lit captions above the card, in one column, so the menu\'s ' +
    'items keep their order', () =>
    assertEqual(indicatorMethodStatements('_buildDropdown() {').slice(0, 11), [
        'const cardItem = new PopupMenu.PopupBaseMenuItem(CARD_ITEM_PROPERTIES);',
        'cardItem.orientation = Clutter.Orientation.VERTICAL;',
        'cardItem.add_style_class_name(CARD_ITEM_CAPTIONS_STYLE_CLASS);',
        'this._captionsRow = new MachineCaptionsRow({',
        'captionTooltipLinesNow: this._captionTooltipLinesNow,',
        'onWaitingActivated: () => this._onWaitingCaptionActivated(),',
        'litCaptionDestinationNow: caption => this._litCaptionDestinationNow(caption),',
        'onDestinationActivated: destination => this._onCaptionDestinationActivated(destination),',
        '});',
        'cardItem.add_child(this._captionsRow);',
        'this._dropdownCard = new PulseCard(this._client);',
    ]));

test('pulseClient.js: every Sample\'s time, swap and pressure go to the machine\'s captions, read without parsing its ' +
    'snapshot, before any listener is told; a fresh state\'s snapshot too; no data tells them the sampler is ' +
    'silent, before the no-data snapshot is told', () =>
    assertEqual({
        sample: fileMethodStatements('pulseClient.js', '_applySample(sampleEnvelope) {').slice(-3),
        freshState: fileMethodStatements('pulseClient.js', '_applyState(state) {').slice(-2),
        noData: fileMethodStatements('pulseClient.js', '_publishNoData(historyChange) {'),
    }, {
        sample: [
            'this._keepSampleUnread(sampleEnvelope);',
            'this._machineCaptionTracker.recordSample(parseEnvelopeConditionReadings(sampleEnvelope.rawSnapshot));',
            'this._notifyOfSample(appendedHistory !== null);',
        ],
        freshState: ['this._machineCaptionTracker.recordSample(state.snapshot);', 'this._publish(state.snapshot);'],
        noData: [
            'this._pushGaps(1);',
            'this._ownGapCountSinceLastSample++;',
            'this._newestHistoryChange = historyChange;',
            'this._machineCaptionTracker.recordNoData();',
            'this._publish(noDataSnapshot());',
        ],
    }));

test('card.js: the card draws Swapping as the client judges it over every Sample, with each snapshot it shows; a ' +
    'destroyed card, its client let go, shows nothing', () =>
    assertEqual(fileMethodStatements(PULSE_CARD_SOURCE_FILE, 'update(snapshot, lastGoodClockLabel) {'), [
        'if (this._client === null)',
        'return;',
        'const isSwapping = this._client.isSwapping;',
        'this._applyRepaintPlan(this._repaintPlanner.show({snapshot, lastGoodClockLabel, isSwapping}));',
    ]));

test('machineMark.js and machineCaptionsRow.js: both marks start hidden; the slot swaps its class, and lights or ' +
    'darkens each mark as lib/markFace.js markLightingOf says, only when the face\'s kind changes, and gives the ' +
    'disc its words only while it shows; a mark fades in shown unlit and then given the fading class, is lit at ' +
    'once given its own class while hidden and then shown, and goes dark hidden and then given its own class ' +
    'again; a caption\'s words are upper-cased in code and never ellipsized; the cells are rebuilt only for a new ' +
    'answer, the waiting caption\'s filled, the line shown before they are added (hidden with none), and the waiting ' +
    'caption\'s cell given the fading class after it is added, where lib/fadeIn.js waitingLightingOf fades it in ' +
    'with the line drawn', () =>
    assertEqual({
        marksStartHidden: occurrenceCount(codeOf('machineMark.js'), 'visible: false,'),
        startsAsNothing: occurrenceCount(codeOf('machineMark.js'),
            'this._shownFace = markFaceOf({isRingLit: false, waitingCount: 0});'),
        setMark: fileMethodStatements('machineMark.js', 'setMark({isRingLit, waitingCount, mayFade}) {'),
        lightMark: fileMethodStatements('machineMark.js', 'function lightMark(mark, styleClasses, lighting) {'),
        styleClassSets: ['RING', 'DISC'].map(markName => occurrenceCount(codeOf('machineMark.js'), [
            `const ${markName}_STYLE_CLASSES = Object.freeze({`,
            `    lit: MARK_${markName}_STYLE_CLASS,`,
            `    beforeFade: \`\${MARK_${markName}_STYLE_CLASS} \${BEFORE_FADE_STYLE_CLASS}\`,`,
            `    fadingIn: \`\${MARK_${markName}_STYLE_CLASS} \${FADE_IN_STYLE_CLASS}\`,`,
            '});',
        ].join('\n'))),
        upperCased: occurrenceCount(codeOf('machineCaptionsRow.js'), 'text: caption.toUpperCase(),'),
        neverEllipsized: occurrenceCount(codeOf('machineCaptionsRow.js'),
            'label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;'),
        setCaptions: fileMethodStatements('machineCaptionsRow.js',
            'setCaptions(litCaptions, {mayFade = false} = {}) {'),
        cellStyleClass: fileMethodStatements('machineCaptionsRow.js',
            'function cellStyleClassOf(caption, isFadingIn) {'),
    }, {
        marksStartHidden: 2,
        startsAsNothing: 1,
        setMark: [
            'const face = markFaceOf({isRingLit, waitingCount});',
            'if (isSameMarkFace(this._shownFace, face))',
            'return;',
            'const isDisc = face.kind === MarkKind.DISC;',
            'if (face.kind !== this._shownFace.kind) {',
            'this.style_class = isDisc ? DISC_SLOT_STYLE_CLASS : MARK_SLOT_STYLE_CLASS;',
            'const {ring, disc} = markLightingOf(this._shownFace, face, {mayFade});',
            'lightMark(this._ring, RING_STYLE_CLASSES, ring);',
            'lightMark(this._disc, DISC_STYLE_CLASSES, disc);',
            '}',
            'if (isDisc) {',
            'this._countLabel.text = face.countText;',
            'this._countLabel.style_class = face.isTwoDigitCount',
            '? TWO_DIGIT_DISC_COUNT_STYLE_CLASSES',
            ': DISC_COUNT_STYLE_CLASS;',
            '}',
            'this._shownFace = face;',
        ],
        lightMark: [
            'if (lighting === MarkLighting.FADE_IN) {',
            'mark.style_class = styleClasses.beforeFade;',
            'mark.visible = true;',
            'mark.style_class = styleClasses.fadingIn;',
            '} else if (lighting === MarkLighting.AT_ONCE) {',
            'mark.style_class = styleClasses.lit;',
            'mark.visible = true;',
            '} else if (lighting === MarkLighting.DARK) {',
            'mark.visible = false;',
            'mark.style_class = styleClasses.lit;',
            '}',
        ],
        styleClassSets: [1, 1],
        upperCased: 1,
        neverEllipsized: 1,
        setCaptions: [
            'if (litCaptions === this._shownCaptions)',
            'return;',
            'const wasWaitingShown = isWaitingShownIn(this._shownCaptions);',
            'this._shownCaptions = litCaptions;',
            'this._captionHover?.forget();',
            'this._fadingCell = null;',
            'this.destroy_all_children();',

            'this.visible = litCaptions.captions.length > 0;',
            'const lighting = waitingLightingOf({',
            'wasWaitingShown, isWaitingShown: isWaitingShownIn(litCaptions), mayFade, isLiveDraw: this.mapped,',
            '});',
            'litCaptions.captions.forEach((caption, captionIndex) => {',
            'const isFadingIn = caption === CockpitCaption.WAITING && lighting === FadeLighting.FADE_IN;',
            'const cell = this._addCaptionCell(caption, litCaptions.words[captionIndex], isFadingIn);',
            'if (!isFadingIn)',
            'return;',
            'cell.style_class = FADING_CAPTION_CELL_STYLE_CLASS;',
            'this._fadingCell = cell;',
            '});',
        ],
        cellStyleClass: [
            'if (caption !== CockpitCaption.WAITING)',
            'return CAPTION_CELL_STYLE_CLASS;',
            'return isFadingIn ? BEFORE_FADE_CAPTION_CELL_STYLE_CLASS : FILLED_CAPTION_CELL_STYLE_CLASS;',
        ],
    }));

test('wrappedRowsLayout.js: the glue holds to lib/wrappedRows.js: it asks for the widest shown child as its least ' +
    'and natural width, a height and an allocation from the pure placements at the width given (at the widest ' +
    'child\'s with none), each child\'s height asked at its placed width (its own on a line of no width), and each ' +
    'child allocated its placement from the box\'s corner', () =>
    assertEqual({
        width: fileMethodStatements('wrappedRowsLayout.js', 'vfunc_get_preferred_width(container, _forHeight) {'),
        height: fileMethodStatements('wrappedRowsLayout.js', 'vfunc_get_preferred_height(container, forWidth) {'),
        allocate: fileMethodStatements('wrappedRowsLayout.js', 'vfunc_allocate(container, box) {'),
        placements: fileMethodStatements('wrappedRowsLayout.js', '_placementsOf(children, lineWidth) {'),
        shown: fileMethodStatements('wrappedRowsLayout.js', '_shownChildrenOf(container) {'),
    }, {
        width: [
            'const requestedWidth = wrappedRowsRequestedWidth(this._shownChildrenOf(container).map(naturalWidthOf));',
            'return [requestedWidth, requestedWidth];',
        ],
        height: [
            'const children = this._shownChildrenOf(container);',
            'const lineWidth = forWidth === NO_SIZE_GIVEN',
            '? wrappedRowsRequestedWidth(children.map(naturalWidthOf))',
            ': forWidth;',
            'const {height} = this._placementsOf(children, lineWidth);',
            'return [height, height];',
        ],
        allocate: [
            'const children = this._shownChildrenOf(container);',
            'const {placements} = this._placementsOf(children, box.get_width());',
            'children.forEach((child, childIndex) => {',
            'const {x, y, width, height} = placements[childIndex];',
            'const childBox = new Clutter.ActorBox();',
            'childBox.set_origin(box.x1 + x, box.y1 + y);',
            'childBox.set_size(width, height);',
            'child.allocate(childBox);',
            '});',
        ],
        placements: [
            'const cellSizes = children.map(child => {',
            'const width = naturalWidthOf(child);',
            'const [, naturalHeight] = child.get_preferred_height(placedCellWidth(width, lineWidth));',
            'return {width, height: Math.ceil(naturalHeight)};',
            '});',
            'return wrappedRowPlacements({cellSizes, lineWidth, gap: this._gap});',
        ],
        shown: ['return container.get_children().filter(child => child.visible);'],
    }));

test('machineCaptionsRow.js: the line wraps its cells in rows (WrappedRowsLayout), and takes its gap from the ' +
    'stylesheet\'s spacing (_followGap, which the style-changed handler runs before it follows the surface)', () =>
    assertEqual({
        layout: occurrenceCount(codeOf('machineCaptionsRow.js'), 'const layout = new WrappedRowsLayout();'),
        gapProperty: occurrenceCount(codeOf('machineCaptionsRow.js'), "const CELL_GAP_PROPERTY = 'spacing';"),
        followGap: fileMethodStatements('machineCaptionsRow.js', '_followGap() {'),
    }, {
        layout: 1, gapProperty: 1,
        followGap: ['this._layout.setGap(this.get_theme_node().get_length(CELL_GAP_PROPERTY));'],
    }));

test('machineCaptionsRow.js: the line follows the surface behind it on every style change, marking itself while ' +
    'the darker amber contrasts more with that surface than the usual one and unmarking itself otherwise; a mark ' +
    'already right is left alone, and a change of it first ends the waiting cell\'s fade; the walk starts at the ' +
    'line\'s parent and goes outwards, an ancestor not styled yet passed on as such, each other one with its ' +
    'background and its arrow background, if it has one', () =>
    assertEqual({
        followed: occurrenceCount(codeOf('machineCaptionsRow.js'),
            "this.connect('style-changed', () => {\n            this._followGap();\n" +
                '            this._followSurface();\n        });'),
        walk: fileMethodStatements('machineCaptionsRow.js', 'function* surfaceLayersBehind(actor) {'),
        followSurface: fileMethodStatements('machineCaptionsRow.js', '_followSurface() {'),
    }, {
        followed: 1,
        walk: [
            'for (let ancestor = actor.get_parent(); ancestor !== null; ancestor = ancestor.get_parent()) {',
            'const themeNode = ancestor instanceof St.Widget ? ancestor.peek_theme_node() : null;',
            'if (themeNode === null) {',
            'yield null;',
            'continue;',
            '}',
            'const [hasArrowBackground, arrowBackground] = themeNode.lookup_color(ARROW_BACKGROUND_PROPERTY, false);',
            'yield {',
            'background: themeNode.get_background_color(),',
            'arrowBackground: hasArrowBackground ? arrowBackground : null,',
            '};',
            '}',
        ],
        followSurface: [
            'const surfaceColor = nearestDrawnSurfaceColor(surfaceLayersBehind(this));',
            'const isOnLightSurface = isAlternativeColorMoreLegible(surfaceColor, CAPTION_AMBER, ' +
                'DARKER_CAPTION_AMBER);',
            'if (isOnLightSurface === this.has_style_class_name(ON_LIGHT_SURFACE_STYLE_CLASS))',
            'return;',
            'this._endFadeIn();',
            'if (isOnLightSurface)',
            'this.add_style_class_name(ON_LIGHT_SURFACE_STYLE_CLASS);',
            'else',
            'this.remove_style_class_name(ON_LIGHT_SURFACE_STYLE_CLASS);',
        ],
    }));

/**
 * The stock menus' surfaces (each theme's .popup-menu-content), for the captions' contrast: light, GNOME Shell's light
 * stylesheet's and Yaru's (white); dark, GNOME Shell's dark stylesheet's, which Yaru's dark one shares.
 */
const LIGHT_MENU_SURFACES = ['#fafafb', '#ffffff'];
const DARK_MENU_SURFACES = ['#36363a'];
/** The selectors of the captions' two ambers: the cells' own, and the darker one of the line on a light menu. */
const CAPTION_AMBER_SELECTOR = '.rp-annunciator-outline';
const DARKER_CAPTION_AMBER_SELECTOR = '.rp-lit-captions-on-light .rp-annunciator-outline';
/** WCAG 2's least contrast for small text. */
const SMALL_TEXT_MIN_CONTRAST = 4.5;

/**
 * A colour from its hex notation.
 *
 * @param {string} hex - '#rrggbb'.
 * @returns {{red: number, green: number, blue: number}} The colour.
 */
function colorOfHex(hex) {
    return {red: parseInt(hex.slice(1, 3), 16), green: parseInt(hex.slice(3, 5), 16), blue: parseInt(hex.slice(5, 7), 16)};
}

/**
 * The words' colour a stylesheet rule gives, as written: the first `color:` in the rule the selector opens.
 *
 * @param {string} stylesheet - The stylesheet's text.
 * @param {string} selector - The rule's selector, as written.
 * @returns {string} The colour, '#rrggbb'.
 */
function ruleTextHex(stylesheet, selector) {
    const ruleBody = stylesheet.split(`\n${selector} {\n`)[1].split('}')[0];
    return ruleBody.match(/^ {2}color: (#[0-9a-f]{6});$/m)[1];
}

/**
 * The words' colour a stylesheet rule gives: ruleTextHex's, read.
 *
 * @param {string} stylesheet - The stylesheet's text.
 * @param {string} selector - The rule's selector, as written.
 * @returns {{red: number, green: number, blue: number}} The colour.
 */
function ruleTextColor(stylesheet, selector) {
    return colorOfHex(ruleTextHex(stylesheet, selector));
}

test('stylesheet.css: the captions\' amber reads at 4.5 : 1 or more on the stock dark menu, and the darker amber of ' +
    'a light menu at 4.5 : 1 or more on the stock light ones, where the usual amber would read under 2 : 1; the line ' +
    'chooses the darker amber on each light menu and the usual one on the dark', () => {
    const stylesheet = readExtensionFile('stylesheet.css');
    const amber = ruleTextColor(stylesheet, CAPTION_AMBER_SELECTOR);
    const darkerAmber = ruleTextColor(stylesheet, DARKER_CAPTION_AMBER_SELECTOR);
    const contrastsOn = (color, surfaces) =>
        surfaces.map(hex => Number(contrastRatio(color, colorOfHex(hex)).toFixed(2)));
    const isDarkerChosenOn = surfaces =>
        surfaces.map(hex => isAlternativeColorMoreLegible(colorOfHex(hex), amber, darkerAmber));
    const amberOnDark = contrastsOn(amber, DARK_MENU_SURFACES);
    const darkerOnLight = contrastsOn(darkerAmber, LIGHT_MENU_SURFACES);
    assertEqual({
        amberOnDark, darkerOnLight, amberOnLight: contrastsOn(amber, LIGHT_MENU_SURFACES),
        isEachLegible: [...amberOnDark, ...darkerOnLight].every(ratio => ratio >= SMALL_TEXT_MIN_CONTRAST),
        isDarkerChosenOnLight: isDarkerChosenOn(LIGHT_MENU_SURFACES),
        isDarkerChosenOnDark: isDarkerChosenOn(DARK_MENU_SURFACES),
    }, {
        amberOnDark: [6.45], darkerOnLight: [5.03, 5.24], amberOnLight: [1.79, 1.86], isEachLegible: true,
        isDarkerChosenOnLight: [true, true], isDarkerChosenOnDark: [false],
    });
});

/** The filled cell's selectors (the usual, and the light menu's), and the disc's and its count's. */
const FILLED_CELL_SELECTOR = '.rp-annunciator-filled';
const DARKER_FILLED_CELL_SELECTOR = '.rp-lit-captions-on-light .rp-annunciator-filled';
const DISC_SELECTOR = '.rp-machine-mark-disc';
const DISC_COUNT_SELECTOR = '.rp-machine-mark-count';

/**
 * A colour a stylesheet rule gives one property, as written.
 *
 * @param {string} stylesheet - The stylesheet's text.
 * @param {string} selector - The rule's selector, as written.
 * @param {string} property - The property, such as 'background-color'.
 * @returns {string} The colour, '#rrggbb'.
 */
function ruleColorHex(stylesheet, selector, property) {
    const ruleBody = stylesheet.split(`\n${selector} {\n`)[1].split('}')[0];
    return ruleBody.match(new RegExp(`^ {2}${property}: (#[0-9a-f]{6});$`, 'm'))[1];
}

test('stylesheet.css: the filled cell\'s words read at 4.5 : 1 or more on its ground, dark on the usual amber and ' +
    'white on the light menu\'s darker amber; its grounds are the outlines\' two ambers, and the disc\'s count reads ' +
    'on the disc as the filled cell\'s words do on its ground', () => {
    const stylesheet = readExtensionFile('stylesheet.css');
    const contrastOf = (selector, groundSelector = selector) => Number(contrastRatio(
        colorOfHex(ruleColorHex(stylesheet, selector, 'color')),
        colorOfHex(ruleColorHex(stylesheet, groundSelector, 'background-color'))).toFixed(2));
    const filled = contrastOf(FILLED_CELL_SELECTOR);
    const darkerFilled = contrastOf(DARKER_FILLED_CELL_SELECTOR);
    const discCount = contrastOf(DISC_COUNT_SELECTOR, DISC_SELECTOR);
    assertEqual({
        filled, darkerFilled, discCount,
        isEachLegible: [filled, darkerFilled, discCount].every(ratio => ratio >= SMALL_TEXT_MIN_CONTRAST),
        grounds: [FILLED_CELL_SELECTOR, DARKER_FILLED_CELL_SELECTOR, DISC_SELECTOR]
            .map(selector => ruleColorHex(stylesheet, selector, 'background-color')),
        outlines: [CAPTION_AMBER_SELECTOR, DARKER_CAPTION_AMBER_SELECTOR]
            .map(selector => ruleTextHex(stylesheet, selector)),
    }, {
        filled: 9.8, darkerFilled: 5.24, discCount: 9.8, isEachLegible: true,
        grounds: ['#f0b429', '#946200', '#f0b429'], outlines: ['#f0b429', '#946200'],
    });
});

test('stylesheet.css: a caption\'s cell has a least height and no fixed one, so larger text grows the cell ' +
    'rather than being cut at its foot', () => {
    const ruleBody = readExtensionFile('stylesheet.css').split('\n.rp-annunciator {\n')[1].split('}')[0];
    assertEqual({
        leastHeight: ruleBody.match(/^ {2}min-height: (\d+px);$/m)?.[1] ?? null,
        fixedHeights: ruleBody.match(/^ {2}(max-)?height:/gm) ?? [],
    }, {leastHeight: '20px', fixedHeights: []});
});

test('machineCaptionsRow.js: the two ambers it chooses between are the stylesheet\'s, the cells\' amber and the ' +
    'darker amber of the marked line', () => {
    const stylesheet = readExtensionFile('stylesheet.css');
    const code = codeOf('machineCaptionsRow.js');
    const amberHex = ruleTextHex(stylesheet, CAPTION_AMBER_SELECTOR);
    const darkerAmberHex = ruleTextHex(stylesheet, DARKER_CAPTION_AMBER_SELECTOR);
    assertEqual({
        amber: occurrenceCount(code, `const CAPTION_AMBER = rgbColorOfHex('${amberHex}');`),
        darkerAmber: occurrenceCount(code, `const DARKER_CAPTION_AMBER = rgbColorOfHex('${darkerAmberHex}');`),
    }, {amber: 1, darkerAmber: 1});
});

test('indicator.js: destroying the indicator forgets the machine\'s mark and the dropdown\'s caption line, as it ' +
    'forgets its other actors, before super._onDestroy() destroys them', () => {
    const destroyStatements = indicatorMethodStatements('_onDestroy() {');
    const superDestroyIndex = destroyStatements.indexOf('super._onDestroy();');
    assertEqual(['this._machineMark = null;', 'this._captionsRow = null;'].map(statement => {
        const statementIndex = destroyStatements.indexOf(statement);
        return statementIndex >= 0 && statementIndex < superDestroyIndex;
    }), [true, true]);
});

test('dropdownSessions.js: a session row\'s click closes the menu first, as an activated menu item does ' +
    '(itemActivated: the stock fade; the menu\'s state and its grab change at once), then asks the extension to ' +
    'activate the session (the menu closes whatever the activation does); each step guarded, so neither ' +
    'throws into the row\'s click handler and a failed close still activates; a failure is logged by its own ' +
    'context', () =>
    assertEqual({
        activated: dropdownSessionsMethodStatements('_onSessionActivated(sessionId) {'),
        guard: dropdownSessionsMethodStatements('_runCockpitStep(stepName, step) {'),
        log: dropdownSessionsMethodStatements('_logCockpitFailure(stepName, error) {'),
    }, {
        activated: [
            "this._runCockpitStep('close the menu for a session', () => this._menu.itemActivated());",
            "this._runCockpitStep('activate a session', () => this._activateSessionInExtension(sessionId));",
        ],
        guard: ['try {', 'step();', '} catch (error) {', 'this._logCockpitFailure(stepName, error);', '}'],
        log: [
            "const context = `the dropdown's Sessions tile could not ${stepName}`;",
            'const errorText = describeErrorWithStack(error);',
            'this._errorLog.log(`${context}: ${errorText}`, context);',
        ],
    }));

test('indicator.js and dropdownSessions.js: destroying the indicator destroys its cockpit part after the history ' +
    'listener and before the system card, and lets it go; the part\'s fields are cleared first, each step guarded, ' +
    'in an order that never calls into a destroyed actor: the cockpit listener, the measurer told the dropdown no ' +
    'longer shows its lengths, the pacing (its fallback), the tile, the item, last the tooltip; the placement last ' +
    'handed is forgotten with them; then what the indicator handed in is let go (the cockpit client, the activation ' +
    'path, the measurer), the listener removed through the client read first, so a second call does nothing', () => {
    const destroyStatements = indicatorMethodStatements('_onDestroy() {');
    const teardownStatements = dropdownSessionsMethodStatements('destroy() {');
    const stepsIndex = teardownStatements.indexOf('runEveryStep([');
    const clearedFields = [
        'this._cockpitListenerId = null;', 'this._sessionsPacing = null;', 'this._sessionsTile = null;',
        'this._sessionsItem = null;', 'this._sessionsTooltip = null;', 'this._sessionsTileLayoutText = null;',
    ];
    const sessionsTeardownIndex = destroyStatements.indexOf('this._dropdownSessions?.destroy();');
    assertEqual({
        letGo: destroyStatements[sessionsTeardownIndex + 1],
        afterTheHistoryListener: sessionsTeardownIndex > destroyStatements.indexOf(
            'this._client.removeHistoryListener(this._historyListenerId);'),
        beforeTheSystemCard: sessionsTeardownIndex >= 0 &&
            sessionsTeardownIndex < destroyStatements.indexOf('this._dropdownCard?.destroy();'),
        clearedFirst: clearedFields.map(field => {
            const fieldIndex = teardownStatements.indexOf(field);
            return fieldIndex >= 0 && fieldIndex < stepsIndex;
        }),
        clientReadFirst: teardownStatements[0],
        steps: teardownStatements.filter(statement => statement.startsWith('{name: ')),
        letGoOfWhatWasHanded: teardownStatements.slice(-4),
    }, {
        letGo: 'this._dropdownSessions = null;',
        afterTheHistoryListener: true, beforeTheSystemCard: true, clearedFirst: clearedFields.map(() => true),
        clientReadFirst: 'const cockpitClient = this._cockpitClient;',
        steps: [
            "{name: 'remove the cockpit listener', run: () => cockpitClient?.removeListener(cockpitListenerId)},",
            "{name: 'stop showing the lengths', run: () => this._setShowingLengths(false)},",
            "{name: 'destroy the pacing', run: () => sessionsPacing?.destroy()},",
            "{name: 'destroy the tile', run: () => sessionsTile?.destroy()},",
            "{name: 'destroy the item', run: () => sessionsItem?.destroy()},",
            "{name: 'destroy the tooltip', run: () => sessionsTooltip?.destroy()},",
        ],
        letGoOfWhatWasHanded: [
            '], (stepName, error) => this._logCockpitFailure(stepName, error));', 'this._cockpitClient = null;',
            'this._activateSessionInExtension = null;', 'this._lengthsMeasurer = null;',
        ],
    });
});

// The cockpit's text sizes (stylesheet.css) and the hidden labels that measure them (cockpitLengthsMeasurer.js).

const TEXT_BLOCK_MARKER = 'Added with the cockpit\'s text sizes.';
const MEASURER_SOURCE_FILE = 'cockpitLengthsMeasurer.js';
/** The shell's default font, 11 pt at 96 dots an inch, in px: what 1em is. */
const DEFAULT_FONT_SIZE_PX = 44 / 3;
/** The places an em is written to. */
const EM_DECIMAL_PLACES = 4;
/**
 * Each kind of line's size in px at the default font, its weight and its letter spacing; an em size is written from
 * the px. The row's size is the font's own.
 */
const LINE_KIND_STYLES = [
    [LineKind.ANNUNCIATOR, 10.5, 'bold', '1px'], [LineKind.GROUP_CAPTION, 11.7, 'bold', '1px'],
    [LineKind.SCALE, 11], [LineKind.LABEL, 12], [LineKind.GROUP_HEADING, 12.5],
    [LineKind.GROUP_HEADING_COUNT, 12.5, '600'],
    [LineKind.DETAIL, 13], [LineKind.ROW, DEFAULT_FONT_SIZE_PX], [LineKind.WAITING_AGE, 13.5, 'bold'],
    [LineKind.WAITING_NAME, 16.5, '600'], [LineKind.UNIT, 17], [LineKind.TITLE, 19, '300'],
    [LineKind.TITLE_COUNT, 19, 'normal'], [LineKind.FIGURE_SMALL, 44, '300'], [LineKind.FIGURE, 52, '300'],
];
/** The labels' parent's declarations: the tiles' font and tabular digits, and no size. */
const TILE_TEXT_DECLARATIONS = ['font-family: "Ubuntu Sans", sans-serif;', 'font-feature-settings: "tnum";'];

/**
 * A kind of line's declarations as the stylesheet writes them.
 *
 * @param {number} sizePx - Its size in px at the default font.
 * @param {string} [fontWeight] - Its weight, where it sets one.
 * @param {string} [letterSpacing] - Its letter spacing, where it sets one.
 * @returns {string[]} Its declarations.
 */
function lineKindDeclarations(sizePx, fontWeight, letterSpacing) {
    const sizeEm = Number((sizePx / DEFAULT_FONT_SIZE_PX).toFixed(EM_DECIMAL_PLACES));
    return [
        `font-size: ${sizeEm}em;`,
        ...fontWeight === undefined ? [] : [`font-weight: ${fontWeight};`],
        ...letterSpacing === undefined ? [] : [`letter-spacing: ${letterSpacing};`],
    ];
}

/**
 * The body of a top-level function of the measurer, comments removed, as trimmed statements.
 *
 * @param {string} declarationLine - The declaration as it starts its line.
 * @returns {string[]} Its statements; none when there is no such function.
 */
function measurerFunctionStatements(declarationLine) {
    return statementsOf(methodBody(readExtensionFile(MEASURER_SOURCE_FILE), declarationLine));
}

test('stylesheet.css: the text block opens with a comment naming the text sizes, after every rule of the tile block',
    () => {
        const stylesheet = readExtensionFile(STYLESHEET_FILE);
        const tileBlockEnd = STYLESHEET_BLOCK_PINS.find(({block}) => block === 'the tile surface').length;
        assertEqual(stylesheet.indexOf(TEXT_BLOCK_MARKER) > tileBlockEnd, true);
    });

test('stylesheet.css: each kind of line has a rule of its own, its size in em of the default font (so text ' +
    'scaling grows it), with its weight and letter spacing and nothing else', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const expected = Object.fromEntries(LINE_KIND_STYLES.map(([lineKind, ...style]) =>
        [lineKind, {declarations: lineKindDeclarations(...style), rules: 1}]));
    const found = Object.fromEntries(LINE_KIND_STYLES.map(([lineKind]) => [lineKind, {
        declarations: ruleDeclarations(`.${lineKind}`), rules: occurrenceCount(stylesheet, `\n.${lineKind} {`),
    }]));
    assertEqual({found, kindsStyled: LINE_KIND_STYLES.length},
        {found: expected, kindsStyled: Object.values(LineKind).length});
});

test('stylesheet.css: the tiles\' text class names the font and its tabular digits and no size, in a rule of its own',
    () => assertEqual({
        declarations: ruleDeclarations(`.${TILE_TEXT_CLASS}`),
        rules: occurrenceCount(readExtensionFile(STYLESHEET_FILE), `\n.${TILE_TEXT_CLASS} {`),
    }, {declarations: TILE_TEXT_DECLARATIONS, rules: 1}));

test('stylesheet.css: every rule of the text block selects one class alone, so a size is never taken of another ' +
    'size', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const textBlockEnd = STYLESHEET_BLOCK_PINS.find(({block}) => block === 'the cockpit\'s text sizes').length;
    const textBlock = stylesheet.slice(stylesheet.indexOf(TEXT_BLOCK_MARKER), textBlockEnd)
        .replace(CSS_COMMENT_PATTERN, '');
    const selectors = [...textBlock.matchAll(/^([^{}\n]+)\{/gm)].map(([, selector]) => selector.trim());
    assertEqual(selectors, [TILE_TEXT_CLASS, ...Object.values(LineKind)].map(className => `.${className}`));
});

test('cockpitLengthsMeasurer.js: imports pure modules alone, nothing of the Shell\'s and not St, which its ' +
    'caller hands in (so its table runs under plain gjs)', () =>
    assertEqual(importStatementSpecifiers(readExtensionFile(MEASURER_SOURCE_FILE)),
        ['./lib/cockpitFormat.js', './lib/measuredLengths.js', './lib/measuredMonitorHeights.js',
            './lib/measuredTextWidths.js', './lib/plateCaptions.js']));

/**
 * The specifier of each static import statement of a file, in order.
 *
 * @param {string} sourceText - The file's text.
 * @returns {string[]} The specifiers.
 */
function importStatementSpecifiers(sourceText) {
    return [...sourceText.matchAll(IMPORT_STATEMENT_PATTERN)].map(([, specifier]) => specifier);
}

test('cockpitLengthsMeasurer.js: a read applies the label\'s style first, then asks its natural height and width ' +
    'with no constraint, inside a try that holds those St calls alone; an St call that throws is logged and read as ' +
    'null, never thrown', () =>
    assertEqual(measurerFunctionStatements('function naturalSizeOf(label) {'), [
        'function naturalSizeOf(label) {', TRY_OPENING_LINE, 'label.ensure_style();',
        'const [, naturalHeightPx] = label.get_preferred_height(UNCONSTRAINED_SIZE);',
        'const [, naturalWidthPx] = label.get_preferred_width(UNCONSTRAINED_SIZE);',
        'return {heightPx: naturalHeightPx, widthPx: naturalWidthPx};', CATCH_OPENING_LINE,
        'console.warn(`resource-pulse: a hidden label of the cockpit\'s lengths could not be read: ${error.message}`);',
        'return null;', '}', '}',
    ]));

test('cockpitLengthsMeasurer.js: every read builds a hidden parent with the tiles\' text class under the caller\'s ' +
    'actor, only while the measurer listens and that actor is on the stage, adds each label to it in its kind\'s ' +
    'class, and destroys it in a finally, however the read ends, so no label keeps a scale or a size from an earlier ' +
    'read and none is left behind', () => {
    const statements = statementsOf(methodBody(codeOf(MEASURER_SOURCE_FILE), '_readLabels() {'));
    assertEqual({
        opening: statements.slice(0, 13),
        closing: statements.slice(-4),
    }, {
        opening: [
            '_readLabels() {',
            'const isStageReadable = this._isListening && this._parentActor.get_stage() !== null;',
            'const holder = isStageReadable ? new this._St.Widget({style_class: TILE_TEXT_CLASS, visible: false}) ' +
                ': null;',
            TRY_OPENING_LINE, 'if (holder !== null)', 'this._parentActor.add_child(holder);',
            'const measure = (lineKind, text) => {', 'if (holder === null)', 'return null;',
            'const label = new this._St.Label({style_class: lineKind, text});', 'holder.add_child(label);',
            'return naturalSizeOf(label);', '};',
        ],
        closing: ['} finally {', 'holder?.destroy();', '}', '}'],
    });
});

test('cockpitLengthsMeasurer.js: the constructor reads nothing (the first getter asked reads) and listens to the ' +
    'theme\'s changed, which it follows as a theme change (at once, or before the next frame), and to the ' +
    'caller\'s actor\'s destroy, which stops it; it builds no label of its own', () => {
    const source = codeOf(MEASURER_SOURCE_FILE);
    const constructorStatements = statementsOf(methodBody(source, 'constructor('));
    assertEqual({
        lastStatements: constructorStatements.slice(-7, -1),
        readsInConstructor: occurrenceCount(constructorStatements.join(' '), 'this._read()'),
        labelsBuiltInConstructor: occurrenceCount(constructorStatements.join(' '), 'new this._St.'),
        labelsBuilt: occurrenceCount(source, 'new this._St.Label('),
    }, {
        lastStatements: [
            'this._isStale = false;', 'this._isMoveUntold = false;', 'this._showingReaderNames = new Set();',
            'this._isListening = true;',
            "this._themeChangedId = themeContext.connect('changed', () => this._followThemeChange());",
            "this._parentDestroyId = parentActor.connect('destroy', () => this._stopListening());",
        ],
        readsInConstructor: 0,
        labelsBuiltInConstructor: 0,
        labelsBuilt: 1,
    });
});

test('cockpitLengthsMeasurer.js: destroy stops listening to the caller\'s actor and the theme, once, and takes a ' +
    'read queued before the next frame off the queue; after it, or after the caller\'s actor is destroyed, a ' +
    'change, a theme change or a new layout does nothing', () => {
    const source = codeOf(MEASURER_SOURCE_FILE);
    const guard = ['if (!this._isListening)', 'return;'];
    assertEqual({
        destroy: statementsOf(methodBody(source, 'destroy() {')),
        stopListening: statementsOf(methodBody(source, '_stopListening() {')),
        followChangeGuard: statementsOf(methodBody(source, '_followChange() {')).slice(1, 3),
        followThemeChangeGuard: statementsOf(methodBody(source, '_followThemeChange() {')).slice(1, 3),
        setGroupsGuard: statementsOf(methodBody(source, 'setGroups(groups) {')).slice(1, 3),
    }, {
        destroy: ['destroy() {', ...guard, 'this._parentActor.disconnect(this._parentDestroyId);',
            'this._stopListening();', '}'],
        stopListening: ['_stopListening() {', ...guard, 'this._isListening = false;',
            'this._themeContext.disconnect(this._themeChangedId);', 'this._takeQueuedRead();', '}'],
        followChangeGuard: guard,
        followThemeChangeGuard: guard,
        setGroupsGuard: guard,
    });
});

test('cockpitLengthsMeasurer.js: the caller is told when anything the getters give changes, the line boxes and ' +
    'the fallbacks included, and the groups handed in are copied', () => {
    const source = codeOf(MEASURER_SOURCE_FILE);
    assertEqual({
        comparison: occurrenceCount(methodBody(source, '_readAndTell() {'),
            'const isChanged = JSON.stringify(lengths) !== lengthsJsonBefore;'),
        groupsCopied: occurrenceCount(methodBody(source, 'setGroups(groups) {'),
            'this._groups = copiedGroups(groups);'),
    }, {comparison: 1, groupsCopied: 1});
});

test('cockpitLengthsMeasurer.js: a read happens only at a getter\'s asking (_freshLengths: a first read, or a stale ' +
    'one) and at a change while a reader shows (_followChange, of setGroups, measureAgain and a theme\'s changed ' +
    'that cannot wait for the next frame): the labels are read only by _read, which only those two call; the ' +
    'call queued before the next frame reads through _freshLengths, so not where a getter has read meanwhile', () => {
    const source = codeOf(MEASURER_SOURCE_FILE);
    assertEqual({
        readLabels: occurrenceCount(source, 'this._readLabels()'),
        readLabelsInRead: occurrenceCount(methodBody(source, '_read() {'), 'this._readLabels()'),
        read: occurrenceCount(source, 'this._read()'),
        readInFreshLengths: occurrenceCount(methodBody(source, '_freshLengths() {'), 'this._lengths = this._read();'),
        readInReadAndTell: occurrenceCount(methodBody(source, '_readAndTell() {'), 'const lengths = this._read();'),
        readAndTellCalls: occurrenceCount(source, 'this._readAndTell()'),
        readAndTellInFollowChange: occurrenceCount(methodBody(source, '_followChange() {'), 'this._readAndTell()'),
        followChange: ['_followThemeChange() {', 'setGroups(groups) {', 'measureAgain() {']
            .map(declaration => occurrenceCount(methodBody(source, declaration), 'this._followChange()')),
        followChangeCalls: occurrenceCount(source, 'this._followChange()'),
        queuedReadThroughFreshLengths: occurrenceCount(methodBody(source, '_readQueuedBeforeTheFrame() {'),
            'this._tellWhereChanged(JSON.stringify(this._freshLengths()) !== queuedRead.lengthsJsonBefore);'),
        freshLengthsCalls: occurrenceCount(methodBody(source, '_readQueuedBeforeTheFrame() {'),
            'this._freshLengths()'),
    }, {
        readLabels: 1, readLabelsInRead: 1, read: 2, readInFreshLengths: 1, readInReadAndTell: 1,
        readAndTellCalls: 2, readAndTellInFollowChange: 1, followChange: [1, 1, 1], followChangeCalls: 3,
        queuedReadThroughFreshLengths: 1, freshLengthsCalls: 1,
    });
});

test('cockpitLengthsMeasurer.js: the tiles\' samples are read in the same read, through its one label maker, a ' +
    'label each distinct text in a class; the sheet\'s widths are filled on the sheet its heights were filled on, ' +
    'and both kinds of width fallback are named; every getter answers from the one stored read (read again first ' +
    'where it is stale, _freshLengths), and the tiles\' widths are handed out as a copy', () => {
    const source = codeOf(MEASURER_SOURCE_FILE);
    const getterBodies = [...source.matchAll(/^ {4}get (\w+)\(\) \{$/gm)]
        .map(([, getterName]) => statementsOf(methodBody(source, `get ${getterName}() {`)).slice(1, -1).join(' '));
    assertEqual({
        samplesRead: occurrenceCount(statementsOf(methodBody(source, '_readLabels() {')).join(' '),
            'sampleWidthsPx: sampleWidthsOf(SAMPLE_LABELS, (lineKind, text) => measure(lineKind, text)?.widthPx ?? null),'),
        sampleLabels: occurrenceCount(source, 'const SAMPLE_LABELS = sampleLabelsOf(TILE_TEXT_WIDTH_ENTRIES);'),
        widthsOnHeights: ['measuredSheet(this._defaultSheet, lineBoxesPx);',
            'const textWidths = measuredTextWidths(TILE_TEXT_WIDTH_ENTRIES, sampleWidthsPx);',
            'measuredSheetWidths(heightsSheet, TILE_TEXT_WIDTH_ENTRIES, textWidths);']
            .map(statement => occurrenceCount(methodBody(source, '_read() {'), statement)),
        fallbacksNamed: ['...textWidths.fallbackNames,', '...sheetWidthFallbackNames,']
            .map(spread => occurrenceCount(methodBody(source, '_read() {'), spread)),
        lengthsStored: occurrenceCount(source, 'this._lengths = '),
        gettersReadTheStoredRead: getterBodies.every(body => body.includes('this._freshLengths().')),
        getterCount: getterBodies.length,
        textWidthsCopied: statementsOf(methodBody(source, 'get textWidthsPx() {')).slice(1, -1),
        textWidthsCopier: statementsOf(methodBody(source, 'function copiedTextWidths(textWidthsPx) {')).slice(1, -1),
    }, {
        samplesRead: 1, sampleLabels: 1, widthsOnHeights: [1, 1, 1], fallbacksNamed: [1, 1], lengthsStored: 3,
        gettersReadTheStoredRead: true, getterCount: 7,
        textWidthsCopied: ['return copiedTextWidths(this._freshLengths().textWidthsPx);'],
        textWidthsCopier: [
            'return Object.fromEntries(Object.entries(textWidthsPx).map(([tileKey, widthsPx]) => ' +
                '[tileKey, {...widthsPx}]));',
        ],
    });
});

// The Heaviest and Connections tiles (cockpitTileBase.js, heaviestTile.js, connectionsTile.js), which the layer
// draws, and their stylesheet block.
const TILES_BLOCK_MARKER = 'Added with the Heaviest and Connections tiles.';
const TILES_BLOCK_NAME = 'the Heaviest and Connections tiles';
const CLICK_DESTINATIONS_BLOCK_NAME = 'what a click goes to';
/** The block of the Connections links that take no click, which keeps them from lighting. */
const CONNECTIONS_CLICKS_BLOCK_NAME = 'the clicks on Connections';
const TILE_BASE_SOURCE_FILE = 'cockpitTileBase.js';
const HEAVIEST_TILE_SOURCE_FILE = 'heaviestTile.js';
const CONNECTIONS_TILE_SOURCE_FILE = 'connectionsTile.js';
/** The menu a "+N more" opens, and the Sessions tile's columns, whose group lines open one. */
const MORE_MENU_SOURCE_FILE = 'moreMenu.js';
const SESSIONS_TILE_COLUMNS_SOURCE_FILE = 'sessionsTileColumns.js';
const TILE_SOURCE_FILES = [TILE_BASE_SOURCE_FILE, HEAVIEST_TILE_SOURCE_FILE, CONNECTIONS_TILE_SOURCE_FILE];
/** A class of the two tiles' own, wherever the code names it. */
const TILES_OWN_CLASS_PATTERN = /\brp-(?:heaviest|connections)-[\w-]*\w/g;
/** A statement that makes an actor, puts one in the tree, or calls a builder that does. */
const ACTOR_BUILDING_PATTERN =
    /new St\.|\.(?:add|insert|replace)_child\w*\(|\.set_child\(|this\._build\w*\(|this\._add(?:Title|HoverRow)\w*\(/;
/** A top-level function's or a method's declaration, as it starts its line at the file's or the class's indent. */
const DECLARATION_LINE_PATTERN = /^(?: {4})?(?:export )?(?:function )?([_A-Za-z]\w*)\(/;
/** Words that start a line the way a declaration does, but are not one. */
const NOT_A_DECLARATION_PATTERN = /^\s*(?:if|for|while|switch|return)\b/;
/** Renders that put an actor in the tree, themselves, through a builder or by a swap, which the scan must catch. */
const RENDER_BUILDING_SOURCES = [
    '    _renderList(links) {\n        this._listBox.add_child(new St.Label());\n    }\n',
    '    _renderLine(links) {\n        this._buildListSlot({isMount: true});\n    }\n',
    '    _renderLine(links) {\n        this._lineBox.replace_child(this._lineMoreLabel, newUncutLabel());\n    }\n',
];
/**
 * Where a tile may make an actor: its constructor, its builders, the base's title and hover row, and the two makers
 * they call: a label's, and the base's of a box's empty end.
 */
const ACTOR_BUILDING_FUNCTION_PATTERN = new RegExp('^(?:_init|_build\\w*|_addTitleLabel|_addTitleActor|_addHoverRow|' +
    'newUncutLabel|newAlwaysShownEnd)$');
/**
 * A declaration that sets a length: a font or its size, an icon size, a letter or word spacing, a line height, an
 * indent, a padding, margin, spacing or border, a width or a height.
 */
const LENGTH_DECLARATION_PATTERN = new RegExp('(?:^|[\\s{;])((?:font(?:-size)?|icon-size|letter-spacing|word-spacing|' +
    'line-height|text-indent|padding[\\w-]*|margin[\\w-]*|spacing|border[\\w-]*|(?:min-|max-)?(?:width|height))' +
    '\\s*:[^;}]*)', 'g');
/** The lengths the tiles block may set, in order: radii and thicknesses that enter no sum (its opening comment). */
const TILES_BLOCK_LENGTHS = [
    'border-radius: 4px', 'height: 4px', 'border-radius: 2px', 'height: 4px', 'border-radius: 2px',
];
/** Declarations the length scan must see, of every kind the block must not add. */
const LENGTH_DECLARATION_SAMPLES = [
    ' padding-left: 1px;', '{font-size:1em', ' spacing: 2px;', ' min-width: 2px;', ' max-height: 3em;',
    ' border: 1px solid;', ' border-width: 1px;', ' icon-size: 16px;', ' width: 9px;', ' margin-top: 1px;',
    ' font: 14px Ubuntu Sans;', ' letter-spacing: 1px;', ' line-height: 20px;', ' word-spacing: 2px;',
    ' text-indent: 4px;',
];
const PIXEL_LITERAL_PATTERN = /\d\s*px/;
/** A call of pixelLengthStyle, up to its first argument. */
const PIXEL_LENGTH_CALL_PATTERN = /pixelLengthStyle\(\s*'[^']*',\s*/g;
/** A named value: a name or a member path, or a call of a named function on names. */
const NAMED_LENGTH_PATTERN = /^[A-Za-z_]\w*(?:\.\w+)*(?:\([A-Za-z_][\w.]*(?:, [A-Za-z_][\w.]*)*\))?$/;
/** A read of an actor's laid-out size or place, which a tile must never ask for. */
const ALLOCATION_READ_PATTERN = new RegExp('get_allocation_box|get_transformed_size|get_transformed_position|' +
    '\\.get_(?:width|height|size|position|x|y)\\(|\\.allocation\\b|\\.(?:width|height|x|y)\\b', 'g');

/**
 * The length each call of pixelLengthStyle in a source is handed: its second argument, to its closing parenthesis.
 *
 * @param {string} codeText - The source, comments removed.
 * @returns {string[]} The arguments' text, trimmed, in order.
 */
function pixelLengthArguments(codeText) {
    return [...codeText.matchAll(PIXEL_LENGTH_CALL_PATTERN)].map(callMatch => {
        const argumentStart = callMatch.index + callMatch[0].length;
        let depth = 0;
        let argumentEnd = argumentStart;
        // Walks to the parenthesis that closes the call, past any nested call in the argument.
        for (; argumentEnd < codeText.length; argumentEnd++) {
            const character = codeText[argumentEnd];
            if (character === '(')
                depth++;
            else if (character === ')' && depth-- === 0)
                break;
        }
        return codeText.slice(argumentStart, argumentEnd).replace(/\s+/g, ' ').trim();
    });
}

/**
 * A method's statements after its declaration, which may run over more than one line.
 *
 * @param {string} fileName - The source.
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @returns {string[]} The statements after the line that opens the body.
 */
function tileMethodBodyStatements(fileName, declarationLine) {
    const statements = tileMethodStatements(fileName, declarationLine);
    return statements.slice(statements.findIndex(statement => statement.endsWith('{')) + 1);
}

/**
 * The tiles block of the stylesheet, from the end of the block pinned before it to its own pin's end, comments
 * removed.
 *
 * @returns {string} Its rules.
 */
function tilesStylesheetBlockText() {
    return pinnedBlockText(TILES_BLOCK_NAME);
}

/**
 * One pinned block of the stylesheet, comments removed: from the end of the pin before it to the end of its own.
 *
 * @param {string} blockName - The block, as its pin names it.
 * @returns {string} Its rules.
 */
function pinnedBlockText(blockName) {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const pinIndex = STYLESHEET_BLOCK_PINS.findIndex(({block}) => block === blockName);
    const blockStart = STYLESHEET_BLOCK_PINS[pinIndex - 1].length;
    const blockEnd = STYLESHEET_BLOCK_PINS[pinIndex].length;
    return stylesheet.slice(blockStart, blockEnd).replace(CSS_COMMENT_PATTERN, '');
}

/**
 * The statements of one method of a tile source, comments removed.
 *
 * @param {string} fileName - The source.
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @returns {string[]} Its statements, one per line; none when there is no such method.
 */
function tileMethodStatements(fileName, declarationLine) {
    return statementsOf(methodBody(readExtensionFile(fileName), declarationLine));
}

/**
 * The names of the functions and methods of a source that make an actor or put one in the tree, or call a builder
 * that does: for each such line, the nearest declaration above it at the file's or the class's indent.
 *
 * @param {string} codeText - The source, comments removed.
 * @returns {string[]} The names, each once, in order.
 */
function actorBuildingFunctionNames(codeText) {
    const names = new Set();
    let currentName = null;
    for (const line of codeText.split('\n')) {
        const declaration = line.match(DECLARATION_LINE_PATTERN);
        if (declaration !== null && !NOT_A_DECLARATION_PATTERN.test(line))
            currentName = declaration[1];
        if (ACTOR_BUILDING_PATTERN.test(line))
            names.add(currentName);
    }
    return [...names];
}

test('stylesheet.css: the tiles block opens with a comment naming the Heaviest and Connections tiles, after every ' +
    'rule of the text block', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const textBlockEnd = STYLESHEET_BLOCK_PINS.find(({block}) => block === 'the cockpit\'s text sizes').length;
    assertEqual(stylesheet.indexOf(TILES_BLOCK_MARKER) > textBlockEnd, true);
});

test('stylesheet.css and the tiles: every class of the tiles\' own that their code names is selected in the tiles ' +
    'block, the click destinations\' (the counterpart row), the clicks on Connections\' (a link that takes no ' +
    'click) or, among the tiles\' own, the "+N more" menus\' (a "+N more" that opens one), and every class those ' +
    'select is one their code names', () => {
    const namedInCode = [...new Set(TILE_SOURCE_FILES.flatMap(fileName =>
        codeOf(fileName).match(TILES_OWN_CLASS_PATTERN) ?? []))].sort();
    const blocksText = [
        tilesStylesheetBlockText(), pinnedBlockText(CLICK_DESTINATIONS_BLOCK_NAME),
        pinnedBlockText(CONNECTIONS_CLICKS_BLOCK_NAME),
    ].join('');
    // The "+N more" menus' block styles the Sessions tile's line and the menu's rows too, which are not the tiles'.
    const tilesOwnInMoreMenusBlock = pinnedBlockText(MORE_MENUS_BLOCK_NAME).match(TILES_OWN_CLASS_PATTERN) ?? [];
    const selectedInBlock = [...new Set([
        ...[...blocksText.matchAll(SELECTOR_CLASS_PATTERN)].map(([, className]) => className),
        ...tilesOwnInMoreMenusBlock,
    ])].sort();
    assertEqual({selectedInBlock, count: selectedInBlock.length > 20}, {selectedInBlock: namedInCode, count: true});
});

test('stylesheet.css: the "+N more" menus\' block selects only the classes of a "+N more" that opens a menu, which ' +
    'the Connections tile and the Sessions tile\'s columns name, and of the menu\'s rows, which moreMenu.js names',
() => {
    const selectedInBlock = [...new Set([...pinnedBlockText(MORE_MENUS_BLOCK_NAME).matchAll(SELECTOR_CLASS_PATTERN)]
        .map(([, className]) => className))].sort();
    const namingFileByClass = {
        'rp-connections-more-link': CONNECTIONS_TILE_SOURCE_FILE, 'rp-more-menu-row': MORE_MENU_SOURCE_FILE,
        'rp-sessions-more-link': SESSIONS_TILE_COLUMNS_SOURCE_FILE,
    };
    const namingEntries = Object.entries(namingFileByClass);
    assertEqual({
        selectedInBlock,
        namedByItsFile: namingEntries.map(([className, fileName]) => isClassNamedIn(codeOf(fileName), className)),
    }, {
        selectedInBlock: Object.keys(namingFileByClass).sort(),
        namedByItsFile: namingEntries.map(() => true),
    });
});

test('stylesheet.css: the tiles block declares no opacity and no length but the radii and thicknesses its comment ' +
    'names, which enter no sum: text sizes are the text block\'s classes, every other length an inline style', () =>
    assertEqual({
        lengths: [...tilesStylesheetBlockText().matchAll(LENGTH_DECLARATION_PATTERN)]
            .map(([, declaration]) => declaration.trim()),
        opacity: OPACITY_PROPERTY_PATTERN.test(tilesStylesheetBlockText()),
        scanSeesEach: LENGTH_DECLARATION_SAMPLES.map(text => [...text.matchAll(LENGTH_DECLARATION_PATTERN)].length),
    }, {
        lengths: TILES_BLOCK_LENGTHS, opacity: false, scanSeesEach: LENGTH_DECLARATION_SAMPLES.map(() => 1),
    }));

test('cockpitTileBase.js: a tile\'s root carries the tile surface, the tiles\' font and its own class, padded from ' +
    'its arguments, built non-reactive, clipped to its edge and drawn through its own offscreen texture', () => {
    const initBody = methodBody(readExtensionFile(TILE_BASE_SOURCE_FILE), '_init({');
    assertEqual([
        'style_class: `${TILE_ROOT_STYLE_CLASS} ${tileStyleClass}`,', 'style: paddingStyle,', 'reactive: false,',
        'clip_to_allocation: true,', 'this.set_offscreen_redirect(Clutter.OffscreenRedirect.ALWAYS);',
        'paddingBlockPx = TILE_PADDING_BLOCK_PX,',
    ].map(statement => occurrenceCount(initBody, statement)), [1, 1, 1, 1, 1, 1]);
});

test('the tiles: one texture a tile, the base\'s: the root draws through its own and the content box through one ' +
    'only while it is translucent, both set in the base, and no tile\'s own module asks for an offscreen ' +
    'redirect', () => {
    const redirectPattern = /offscreen_?redirect/i;
    const tileModuleFiles = COCKPIT_PART_SOURCE_FILES
        .filter(fileName => fileName !== TILE_BASE_SOURCE_FILE && fileName !== PLATE_SOURCE_FILE);
    assertEqual({
        inTheBase: statementsOf(codeOf(TILE_BASE_SOURCE_FILE)).filter(statement => redirectPattern.test(statement)),
        tileModulesAskingForOne: tileModuleFiles.filter(fileName => redirectPattern.test(codeOf(fileName))),
        tileModulesRead: tileModuleFiles.length,
    }, {
        inTheBase: [
            'this.set_offscreen_redirect(Clutter.OffscreenRedirect.ALWAYS);',
            'this._contentBox.set_offscreen_redirect(Clutter.OffscreenRedirect.AUTOMATIC_FOR_OPACITY);',
        ],
        tileModulesAskingForOne: [],
        tileModulesRead: 11,
    });
});

/** The checks queue's tile's modules: the tile, and its hour strip. */
const CHECKS_TILE_SOURCE_FILES = ['checksTile.js', 'checksHourStrip.js'];
/** Where the checks queue's tile may make an actor: its constructor, its builders, and its label and strip makers. */
const CHECKS_ACTOR_BUILDING_FUNCTION_PATTERN = /^(?:_init|_build\w*|newUncutLabel|newCutLabel|newChecksHourStrip)$/;

test('extension.js, its own methods on a stand-in: the layout drawn is the client\'s, without the checks queue\'s ' +
    'card where the sampler says it has nothing to draw, and the client\'s own with no checks source; a change in ' +
    'that answer is kept for the next enable and lays the cockpit out once, as a layout event', () => {
    const layoutToDraw = compiledExtensionMethod('_cockpitLayoutToDraw() {', []);
    const onPresenceChanged = compiledExtensionMethod('_onChecksPresenceChanged() {', []);
    const clientLayout = {groups: [{id: 'machine', cards: ['system', 'checks']}]};
    const withoutTheCard = {groups: [{id: 'machine', cards: ['system']}]};
    const syncs = [];
    const standIn = {
        _cockpitClient: {layout: clientLayout}, _isChecksAbsentKept: false,
        _checksSource: {isAbsent: true, layoutToDraw: layout => layout === clientLayout ? withoutTheCard : layout},
        _syncCockpitLayer: isLayoutEvent => syncs.push(isLayoutEvent),
    };
    const drawnWithASource = layoutToDraw.call(standIn);
    onPresenceChanged.call(standIn);
    const drawnWithNone = layoutToDraw.call({...standIn, _checksSource: null});
    assertEqual({drawnWithASource, kept: standIn._isChecksAbsentKept, syncs, drawnWithNone},
        {drawnWithASource: withoutTheCard, kept: true, syncs: [true], drawnWithNone: clientLayout});
});

test('checksTile.js: a running or a waiting check is a hover row given its session\'s id, so the base shows a hand and ' +
    'a click calls onSessionActivated (the layer\'s, which focuses the session) only where a session queued it; the ' +
    'lead is given the id its words hand on ("next:" a waiting check\'s, nothing else any); "+N more" is given no id, ' +
    'so it takes no click; the hour strip is no hover row', () => {
    const source = codeOf('checksTile.js');
    assertEqual({
        handedTheClick: occurrenceCount(source, 'onRowActivated: onSessionActivated'),
        shownRows: statementsOf(source).filter(statement => statement.startsWith('this._showHoverRow(')),
        stripIsARow: occurrenceCount(source, 'this._addHoverRow(this._hourStrip'),
    }, {
        handedTheClick: 1,
        shownRows: [
            'this._showHoverRow(slot.hoverRow, tooltipLines, sessionId);',
            'this._showHoverRow(this._leadRow, pointerWords.leadTooltipLines, pointerWords.leadSessionId);',
            'this._showHoverRow(slot.hoverRow, tooltipLines, sessionId);',
            'this._showHoverRow(moreRow.hoverRow, tooltipLines);',
        ],
        stripIsARow: 0,
    });
});

test('checksTile.js: each "+N" is measured on a hidden twin of its own line, and "+1" after two named checks on a ' +
    'second, so a Sample where neither count changed ' +
    'sets no text on either; the first running check\'s label is cut with an ellipsis at the room its line leaves it ' +
    '(lib/checksTileFit.js checksFirstRunningLabelMostPx), its most width set as a style only where it changed, so ' +
    'a long label gives way before the hour strip; the lead takes the hover only while it has tooltip ' +
    'lines, its tracking turned on before its new lines are shown and off after, so a changed tooltip shows or hides', () => {
    const source = codeOf('checksTile.js');
    const statements = statementsOf(source);
    assertEqual({
        twinsBuilt: statements.filter(statement => /^this\._\w+TwinLabel = /.test(statement)),
        twinsMeasured: statements.filter(statement => statement.includes('this._twinTextWidthPx(')).length,
        twinsSetByEachMeasure: occurrenceCount(methodBody(source, '_twinTextWidthPx('),
            'setLabelText(twinLabel, text ?? \'\');'),
        labelCutWhereAsked: occurrenceCount(source,
            'const labelLabel = isLabelCut ? newCutLabel(LABEL_STYLE_CLASS) : newUncutLabel(LABEL_STYLE_CLASS);'),
        firstRunningCut: occurrenceCount(source,
            'this._buildCheckSlot(this._labelLine, {isFirstOnLine: slotIndex === 0, isLabelCut: slotIndex === 0}));'),
        mostWidthSet: occurrenceCount(source,
            'setActorStyle(slot.labelLabel, pixelLengthStyle(\'max-width\', labelMostPx));'),
        leadHoverOnBeforeItsLines: occurrenceCount(methodBody(source, '_showLead('),
            'if (hasLeadTooltip)\n            setHoverTracked(this._leadRow.actor, true);\n' +
            '        this._showHoverRow(this._leadRow, pointerWords.leadTooltipLines, pointerWords.leadSessionId);\n' +
            '        if (!hasLeadTooltip)\n            setHoverTracked(this._leadRow.actor, false);'),
    }, {
        twinsBuilt: [
            'this._moreRunningTwinLabel = newUncutLabel(MORE_STYLE_CLASS, {visible: false});',
            'this._moreRunningUnfoldedTwinLabel = newUncutLabel(MORE_STYLE_CLASS, {visible: false});',
            'this._moreWaitingTwinLabel = newUncutLabel(MORE_STYLE_CLASS, {visible: false});',
        ],
        twinsMeasured: 4, twinsSetByEachMeasure: 1, labelCutWhereAsked: 1, firstRunningCut: 1, mostWidthSet: 1,
        leadHoverOnBeforeItsLines: 1,
    });
});

test('checksTile.js and checksHourStrip.js: built once, as the other tiles: every actor is made and put in the ' +
    'tree in the constructor, a builder or a maker they call, so a state, a count or a width that changes shows ' +
    'and hides what was built, and nothing destroys an actor', () =>
    assertEqual({
        outsideBuilders: CHECKS_TILE_SOURCE_FILES.map(fileName => actorBuildingFunctionNames(codeOf(fileName))
            .filter(name => !CHECKS_ACTOR_BUILDING_FUNCTION_PATTERN.test(name ?? ''))),
        destroyCalls: CHECKS_TILE_SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), '.destroy(')),
        buildersFound: CHECKS_TILE_SOURCE_FILES.map(fileName =>
            actorBuildingFunctionNames(codeOf(fileName)).length > 0),
    }, {outsideBuilders: [[], []], destroyCalls: [0, 0], buildersFound: [true, true]}));

test('the tiles: built once: every actor is made and put in the tree in a constructor, a builder, the base\'s title ' +
    'or hover row, or a maker they call, and no other code calls a builder; nothing destroys an actor', () =>
    assertEqual({
        outsideBuilders: TILE_SOURCE_FILES.map(fileName => actorBuildingFunctionNames(codeOf(fileName))
            .filter(name => !ACTOR_BUILDING_FUNCTION_PATTERN.test(name ?? ''))),
        destroyCalls: TILE_SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), '.destroy(')),
        scanCatchesARender: RENDER_BUILDING_SOURCES.map(source => actorBuildingFunctionNames(source)),
    }, {
        outsideBuilders: [[], [], []], destroyCalls: [0, 0, 0],
        scanCatchesARender: [['_renderList'], ['_renderLine'], ['_renderLine']],
    }));

test('the tiles: no allocation, laid-out size or place is asked for; the dashed rule\'s paint reads only its own ' +
    'surface\'s size, and its thickness is an inline style of UNKNOWN_SIZE_RULE_THICKNESS_PX', () => {
    const paintBody = methodBody(readExtensionFile(CONNECTIONS_TILE_SOURCE_FILE), '_paintUnknownSizeRule(');
    assertEqual({
        allocationReads: TILE_SOURCE_FILES.map(fileName => codeOf(fileName).match(ALLOCATION_READ_PATTERN) ?? []),
        surfaceSizeReads: occurrenceCount(paintBody, '.get_surface_size()'),
        ruleThickness: occurrenceCount(codeOf(CONNECTIONS_TILE_SOURCE_FILE),
            'style: pixelLengthStyle(\'height\', UNKNOWN_SIZE_RULE_THICKNESS_PX),'),
        otherSizeReads: /allocation|get_width|get_height|get_size|\.width\b|\.height\b/.test(paintBody),
        scanSeesEach: [
            'a.get_width()', 'a.get_transformed_size()', 'a.get_allocation_box()', 'a.allocation', 'a.width',
            'a.height', 'a.get_position()', 'a.get_x()', 'a.y',
        ].map(text => (text.match(ALLOCATION_READ_PATTERN) ?? []).length),
    }, {
        allocationReads: [[], [], []], surfaceSizeReads: 1, ruleThickness: 1, otherSizeReads: false,
        scanSeesEach: [1, 1, 1, 1, 1, 1, 1, 1, 1],
    });
});

test('the tiles: no pixel length is written out in their code: each is pixelLengthStyle of a named value or a ' +
    'named function of names, never of a number or a sum', () =>
    assertEqual({
        pixelLiterals: TILE_SOURCE_FILES.map(fileName => PIXEL_LITERAL_PATTERN.test(codeOf(fileName))),
        unnamedLengths: TILE_SOURCE_FILES.map(fileName => pixelLengthArguments(codeOf(fileName))
            .filter(lengthText => !NAMED_LENGTH_PATTERN.test(lengthText))),
        namedLengthsSeen: TILE_SOURCE_FILES.map(fileName => pixelLengthArguments(codeOf(fileName)).length > 2),
        scanSees: [
            'pixelLengthStyle(\'spacing\', 12)', 'pixelLengthStyle(\'width\', 0.5)',
            'pixelLengthStyle(\'width\', (12))',
            'pixelLengthStyle(\'margin-bottom\', TILE_TITLE_GAP_BELOW_PX + 2)',
            'pixelLengthStyle(\'width\', barFillWidthPx(usedFraction, 3))',
        ].map(text => pixelLengthArguments(text).filter(lengthText => !NAMED_LENGTH_PATTERN.test(lengthText)).length),
    }, {
        pixelLiterals: [false, false, false], unnamedLengths: [[], [], []], namedLengthsSeen: [true, true, true],
        scanSees: [1, 1, 1, 1, 1],
    }));

test('the tiles: a bar starts at its track\'s start (a BinLayout centres a child that does not expand, whatever its ' +
    'own alignment), and Heaviest\'s value ends at its column\'s end', () =>
    assertEqual({
        fillsAtStart: [HEAVIEST_TILE_SOURCE_FILE, CONNECTIONS_TILE_SOURCE_FILE].map(fileName => occurrenceCount(
            codeOf(fileName), 'x_expand: true, x_align: Clutter.ActorAlign.START,\n        });')),
        valueAtEnd: occurrenceCount(codeOf(HEAVIEST_TILE_SOURCE_FILE),
            'valueLabel.clutter_text.x_align = Clutter.ActorAlign.END;'),
    }, {fillsAtStart: [1, 1], valueAtEnd: 1}));

test('cockpitTileBase.js: frozen, a tile dims its content box by FROZEN_CONTENT_OPACITY and never its root, and ' +
    'hides the tooltip of a row hovered as it freezes; every render is recorded, and drawn when ' +
    'lib/tileRenderGate.js says: at once, live only for an update while unfrozen; and at the reveal, the frozen ' +
    'repaint, the mapping or a placement\'s redraw, never live', () =>
    assertEqual({
        rootOpacity: TILE_SOURCE_FILES.map(fileName => /this\.opacity\b/.test(codeOf(fileName))),
        mappedConnection: occurrenceCount(methodBody(readExtensionFile(TILE_BASE_SOURCE_FILE), '_init({'),
            'this.connect(\'notify::mapped\', () => this._onMappedChanged());'),
        setFrozen: tileMethodStatements(TILE_BASE_SOURCE_FILE, 'setFrozen(isFrozen) {'),
        repaintFrozen: tileMethodStatements(TILE_BASE_SOURCE_FILE, 'repaintFrozen() {'),
        renderUnlessFrozen: tileMethodStatements(TILE_BASE_SOURCE_FILE, '_renderUnlessFrozen(render) {'),
        recordRender: tileMethodStatements(TILE_BASE_SOURCE_FILE, '_recordRender(render, {isUpdate}) {'),
        onMappedChanged: tileMethodStatements(TILE_BASE_SOURCE_FILE, '_onMappedChanged() {'),
        redrawLatestRender: tileMethodStatements(TILE_BASE_SOURCE_FILE, '_redrawLatestRender() {'),
        drawnAtOnce: statementsOf(codeOf(TILE_BASE_SOURCE_FILE)).filter(statement =>
            statement.startsWith('const DRAWN_AT_ONCE')),
    }, {
        rootOpacity: [false, false, false], mappedConnection: 1,
        setFrozen: [
            'setFrozen(isFrozen) {', 'if (this._isDestroyed || isFrozen === this._renderGate.isFrozen)', 'return;',
            'if (isFrozen)', 'this._hideTooltipIfAnyRowHovered();',
            'this._contentBox.opacity = isFrozen ? FROZEN_CONTENT_OPACITY : OPAQUE_OPACITY;',
            'if (this._renderGate.frozenChanged(isFrozen, {isMapped: this.mapped}))',
            'this._latestRender(DRAWN_AT_ONCE);', 'if (!isFrozen)', 'this._showHoveredRowTooltip();', '}',
        ],
        repaintFrozen: [
            'repaintFrozen() {',
            'if (!this._isDestroyed && this._renderGate.frozenRepaint({isMapped: this.mapped}))',
            'this._latestRender(DRAWN_AT_ONCE);', '}',
        ],
        renderUnlessFrozen: [
            '_renderUnlessFrozen(render) {', 'this._recordRender(render, {isUpdate: true});', '}',
        ],
        recordRender: [
            '_recordRender(render, {isUpdate}) {', 'this._latestRender = render;',
            'const isLiveDraw = isUpdate && !this._renderGate.isFrozen;',
            'if (this._renderGate.recorded({isMapped: this.mapped}))', 'render({isLiveDraw});', '}',
        ],
        onMappedChanged: [
            '_onMappedChanged() {', 'if (this._isDestroyed)', 'return;', 'if (!this.mapped)',
            'this._hideTooltipIfAnyRowHovered();', 'if (this._renderGate.mapped({isMapped: this.mapped}))',
            'this._latestRender(DRAWN_AT_ONCE);', '}',
        ],
        redrawLatestRender: [
            '_redrawLatestRender() {', 'if (!this._isDestroyed && this._latestRender !== null)',
            'this._recordRender(this._latestRender, {isUpdate: false});', '}',
        ],
        drawnAtOnce: ['const DRAWN_AT_ONCE = Object.freeze({isLiveDraw: false});'],
    }));

test('cockpitTileBase.js: the tooltip\'s life: a row entered shows its lines, built at the enter for a row with ' +
    'a builder, and none while the tile is frozen; left, hidden, hidden with the data (a row of the data box), ' +
    'moved, moved by a layout or destroyed while hovered hides it; a hovered row given new lines shows them', () =>
    assertEqual(Object.fromEntries([
        '_onHoverRowEntered(hoverRow) {', '_showRowTooltip(hoverRow) {', '_showHoveredRowTooltip() {',
        '_onHoverRowLeft() {', '_hideHoverRow(hoverRow) {',
        '_hideTooltipIfHovered(hoverRow) {', '_hideTooltipIfAnyRowHovered() {', '_hasHoveredDataRow() {',
        '_setDataShown(isDataShown) {',
        '_onHoverRowDestroyed(hoverRow) {', '_showHoverRow(hoverRow, tooltipLines, rowId = null) {',
    ].map(declarationLine => [declarationLine, tileMethodStatements(TILE_BASE_SOURCE_FILE, declarationLine)
        .slice(1, -1)])), {
        '_onHoverRowEntered(hoverRow) {': ['this._showRowTooltip(hoverRow);', 'return Clutter.EVENT_PROPAGATE;'],
        '_showRowTooltip(hoverRow) {': [
            'if (this._renderGate.isFrozen)', 'return;',
            'if (hoverRow.tooltipLinesWhenHovered !== null)',
            'hoverRow.tooltipLines = hoverRow.tooltipLinesWhenHovered();',
            'if (hoverRow.tooltipLines.length > 0)', 'this._tooltip.showFor(hoverRow.actor, hoverRow.tooltipLines);',
        ],
        '_showHoveredRowTooltip() {': [
            'if (!this._isInteractive)', 'return;',
            'const hoveredRow = this._hoverRows.find(hoverRow => hoverRow.actor.visible && hoverRow.actor.hover);',
            'if (hoveredRow !== undefined)', 'this._showRowTooltip(hoveredRow);',
        ],
        '_onHoverRowLeft() {': ['this._tooltip.hide();', 'return Clutter.EVENT_PROPAGATE;'],
        '_hideHoverRow(hoverRow) {': [
            'this._hideTooltipIfHovered(hoverRow);', 'setActorVisible(hoverRow.actor, false);',
        ],
        '_hideTooltipIfHovered(hoverRow) {': [
            'if (hoverRow.actor.visible && hoverRow.actor.hover)', 'this._tooltip.hide();',
        ],
        '_hideTooltipIfAnyRowHovered() {': [
            'if (this._hoverRows.some(hoverRow => hoverRow.actor.visible && hoverRow.actor.hover))',
            'this._tooltip.hide();',
        ],
        '_hasHoveredDataRow() {': [
            'return this._hoverRows.some(hoverRow =>',
            'hoverRow.actor.visible && hoverRow.actor.hover && this._dataBox.contains(hoverRow.actor));',
        ],
        '_setDataShown(isDataShown) {': [
            'if (!isDataShown && this._dataBox.visible && this._hasHoveredDataRow())', 'this._tooltip.hide();',
            'setActorVisible(this._dataBox, isDataShown);', 'setActorVisible(this._noDataLabel, !isDataShown);',
        ],
        '_onHoverRowDestroyed(hoverRow) {': [
            'if (hoverRow.actor.hover)', 'this._tooltip?.hide();',
            'this._hoverRows = this._hoverRows.filter(otherRow => otherRow !== hoverRow);',
        ],
        '_showHoverRow(hoverRow, tooltipLines, rowId = null) {': [
            'setActorVisible(hoverRow.actor, true);',
            'if (hoverRow.actor.hover && !areSameLines(hoverRow.tooltipLines, tooltipLines)) {',
            'if (tooltipLines.length > 0)', 'this._tooltip.showFor(hoverRow.actor, tooltipLines);', 'else',
            'this._tooltip.hide();', '}', 'hoverRow.tooltipLines = tooltipLines;', 'hoverRow.rowId = rowId;',
            'this._followRowClickable(hoverRow);',
        ],
    }));

test('cockpitTileBase.js: interactive, every row takes the pointer, and a tile that stops hides the tooltip; a ' +
    'primary-button release on a row with an action of its own runs it with the release, and on one with an id and ' +
    'a handler activates it, each stopping the event; anything else passes it on', () =>
    assertEqual({
        setInteractive: tileMethodStatements(TILE_BASE_SOURCE_FILE, 'setInteractive(isInteractive) {').slice(1, -1),
        released: tileMethodStatements(TILE_BASE_SOURCE_FILE, '_onHoverRowReleased(hoverRow, event) {').slice(1, -1),
    }, {
        setInteractive: [
            'if (this._isDestroyed)', 'return;', 'this._isInteractive = isInteractive;',
            'this.reactive = isInteractive;',
            'for (const hoverRow of this._hoverRows)', 'hoverRow.actor.reactive = isInteractive;',
            'if (!isInteractive)', 'this._tooltip?.hide();',
        ],
        released: [
            'if (hoverRow.rowAction !== null && event.get_button() === Clutter.BUTTON_PRIMARY) {',
            'hoverRow.rowAction(event);', 'return Clutter.EVENT_STOP;', '}',
            'const isActivation = hoverRow.rowId !== null && this._onRowActivated !== null &&',
            'event.get_button() === Clutter.BUTTON_PRIMARY;', 'if (!isActivation)', 'return Clutter.EVENT_PROPAGATE;',
            'this._onRowActivated(hoverRow.rowId);', 'return Clutter.EVENT_STOP;',
        ],
    }));

test('cockpitTileBase.js: a title is one actor put first in the content box, above the data and the no-data line: ' +
    'a label through _addTitleLabel, which hands it to _addTitleActor, or a header box through _addTitleActor', () =>
    assertEqual({
        titleLabel: tileMethodStatements(TILE_BASE_SOURCE_FILE, '_addTitleLabel(text, styleClass) {').slice(1, -1),
        titleActor: tileMethodStatements(TILE_BASE_SOURCE_FILE, '_addTitleActor(titleActor) {').slice(1, -1),
    }, {
        titleLabel: [
            'const titleLabel = new St.Label({style_class: styleClass, text});', 'this._addTitleActor(titleLabel);',
            'return titleLabel;',
        ],
        titleActor: ['this._contentBox.insert_child_at_index(titleActor, 0);'],
    }));

test('heaviestTile.js and connectionsTile.js: each tile\'s title is its own word, Heaviest and Connections, a ' +
    'label added once through the base\'s _addTitleLabel', () =>
    assertEqual([[HEAVIEST_TILE_SOURCE_FILE, 'Heaviest'], [CONNECTIONS_TILE_SOURCE_FILE, 'Connections']]
        .map(([fileName, titleText]) => {
            const tileCode = codeOf(fileName);
            return {
                titleWord: occurrenceCount(tileCode, `const TITLE_TEXT = '${titleText}';`),
                titleAdded: occurrenceCount(tileCode,
                    'this._titleLabel = this._addTitleLabel(TITLE_TEXT, TITLE_STYLE_CLASS);'),
                titlesAddedAnywhere:
                    occurrenceCount(tileCode, '._addTitleLabel(') + occurrenceCount(tileCode, '._addTitleActor('),
            };
        }), [
        {titleWord: 1, titleAdded: 1, titlesAddedAnywhere: 1}, {titleWord: 1, titleAdded: 1, titlesAddedAnywhere: 1},
    ]));

const RETURN_IF_DESTROYED = ['if (this._isDestroyed)', 'return;'];

test('the tiles: after destroy every call does nothing: destroying lets go of the tooltip, the handler, the latest ' +
    'render and the rows, and each public method and the mapping opens by returning, or drawing nothing, once the ' +
    'tile is destroyed', () =>
    assertEqual({
        onDestroy: tileMethodStatements(TILE_BASE_SOURCE_FILE, '_onDestroy() {').slice(1, -1),
        openings: [
            [TILE_BASE_SOURCE_FILE, 'setTileSize('], [TILE_BASE_SOURCE_FILE, 'setFrozen('],
            [TILE_BASE_SOURCE_FILE, 'repaintFrozen('], [TILE_BASE_SOURCE_FILE, 'setInteractive('],
            [TILE_BASE_SOURCE_FILE, 'showNoData('], [TILE_BASE_SOURCE_FILE, '_onMappedChanged('],
            [TILE_BASE_SOURCE_FILE, '_redrawLatestRender('], [HEAVIEST_TILE_SOURCE_FILE, 'setLayout('],
            [HEAVIEST_TILE_SOURCE_FILE, 'update('], [CONNECTIONS_TILE_SOURCE_FILE, 'setLayout('],
            [CONNECTIONS_TILE_SOURCE_FILE, 'update('],
        ].map(([fileName, declarationLine]) => tileMethodBodyStatements(fileName, declarationLine).slice(0, 2)),
    }, {
        onDestroy: [
            'this._isDestroyed = true;', 'this._tooltip?.hide();', 'this._tooltip = null;',
            'this._onRowActivated = null;', 'this._latestRender = null;', 'this._hoverRows = [];',
        ],
        openings: [
            ['if (this._isDestroyed || (widthPx === this._widthPx && heightPx === this._heightPx))', 'return;'],
            ['if (this._isDestroyed || isFrozen === this._renderGate.isFrozen)', 'return;'],
            ['if (!this._isDestroyed && this._renderGate.frozenRepaint({isMapped: this.mapped}))',
                'this._latestRender(DRAWN_AT_ONCE);'],
            RETURN_IF_DESTROYED,
            ['if (!this._isDestroyed)', 'this._renderUnlessFrozen(() => this._renderNoData(text));'],
            RETURN_IF_DESTROYED,
            ['if (!this._isDestroyed && this._latestRender !== null)',
                'this._recordRender(this._latestRender, {isUpdate: false});'],
            RETURN_IF_DESTROYED, RETURN_IF_DESTROYED, RETURN_IF_DESTROYED, RETURN_IF_DESTROYED,
        ],
    }));

test('the tiles: a layout that moves the rows (new lengths, a new form, a new row count) hides the tooltip of a row ' +
    'under the pointer, deciding from the layout it replaces; Connections takes its content width from the guarded ' +
    'connectionsContentWidthPx', () =>
    assertEqual({
        heaviest: tileMethodBodyStatements(HEAVIEST_TILE_SOURCE_FILE, 'setLayout(').filter(statement =>
            /isLayoutChanged|_hideTooltipIfAnyRowHovered|this\._(?:rankingRowCount|layout) = /.test(statement)),
        connections: tileMethodBodyStatements(CONNECTIONS_TILE_SOURCE_FILE, 'setLayout(')
            .filter(statement => statement.startsWith('if (form') ||
                /_hideTooltipIfAnyRowHovered|this\._(?:form|layout) = |contentWidthPx:/.test(statement)),
    }, {
        heaviest: [
            'const isLayoutChanged = JSON.stringify(layout) !== JSON.stringify(this._layout);',
            'if (isLayoutChanged || shownRowCount !== this._rankingRowCount)', 'this._hideTooltipIfAnyRowHovered();',
            'this._rankingRowCount = shownRowCount;', 'this._layout = layout;',
        ],
        connections: [
            'contentWidthPx: connectionsContentWidthPx(widthPx),',
            'if (form !== this._form || JSON.stringify(layout) !== JSON.stringify(this._layout))',
            'this._hideTooltipIfAnyRowHovered();', 'this._form = form;', 'this._layout = layout;',
        ],
    }));

test('connectionsTile.js: each render shows its form\'s box and hides the other\'s, hiding the tooltip of a hidden ' +
    'row or "+N more" under the pointer; a link of the line after one whose width changed hides it too, as does the ' +
    'line\'s "+N more", after the line\'s links are shown; a name\'s ink and detail are read by the form each link ' +
    'is drawn in', () => {
    const source = codeOf(CONNECTIONS_TILE_SOURCE_FILE);
    assertEqual({
        layoutShowsNoBox: /_listBox|_lineBox/.test(methodBody(source, 'setLayout(')),
        renderShowsForm: occurrenceCount(methodBody(source, '_renderLinks(links) {'), 'this._showForm(this._form);'),
        showForm: tileMethodStatements(CONNECTIONS_TILE_SOURCE_FILE, '_showForm(form) {').slice(1, -1),
        movedLinks: tileMethodStatements(CONNECTIONS_TILE_SOURCE_FILE, '_hideTooltipsOfMovedLinks(widthsPx) {')
            .slice(1, -1),
        lineEndsHidingMoved: tileMethodStatements(CONNECTIONS_TILE_SOURCE_FILE, '_renderLine(links) {').slice(-2),
        inkByForm: [
            '[ConnectionsForm.LIST]: Object.freeze({detailKey: \'listDetail\', nameInkKey: \'listNameInk\'}),',
            '[ConnectionsForm.LINE]: Object.freeze({detailKey: \'lineDetail\', nameInkKey: \'lineNameInk\'}),',
            'LINK_FIELDS_BY_FORM[',
        ].map(statement => occurrenceCount(source, statement)),
        linkContent: tileMethodStatements(CONNECTIONS_TILE_SOURCE_FILE, '_setLinkContent(slot, link, form) {')
            .filter(statement => /Key\b/.test(statement)),
        formsHanded: {
            list: occurrenceCount(methodBody(source, '_showLink(slot, link) {'),
                'this._setLinkContent(slot, link, ConnectionsForm.LIST);'),
            line: occurrenceCount(methodBody(source, '_renderLine(links) {'), ', ConnectionsForm.LINE));'),
            anyOther: occurrenceCount(source, 'this._setLinkContent('),
        },
    }, {
        layoutShowsNoBox: false, renderShowsForm: 1,
        showForm: [
            'const isLine = form === ConnectionsForm.LINE;',
            'const hiddenBox = isLine ? this._listBox : this._lineBox;', 'if (hiddenBox.visible) {',
            'const hiddenSlots = isLine ? [...this._listLinkSlots, ...this._listMountSlots]',
            ': [...this._lineLinkSlots, ...this._lineMountSlots];', 'for (const slot of hiddenSlots)',
            'this._hideTooltipIfHovered(slot.hoverRow);',
            'this._hideTooltipIfHovered(isLine ? this._listMoreRow : this._lineMoreRow);', '}',
            'setActorVisible(this._listBox, !isLine);',
            'setActorVisible(this._lineBox, isLine);',
        ],
        movedLinks: [
            'const slots = [...this._lineLinkSlots, ...this._lineMountSlots].slice(0, widthsPx.length);',
            'const firstChangedIndex = slots.findIndex((slot, slotIndex) => slot.lineWidthPx !== widthsPx[slotIndex]);',
            'if (firstChangedIndex >= 0) {', 'for (const movedSlot of slots.slice(firstChangedIndex + 1))',
            'this._hideTooltipIfHovered(movedSlot.hoverRow);', 'this._hideTooltipIfHovered(this._lineMoreRow);', '}',
            'slots.forEach((slot, slotIndex) => {',
            'slot.lineWidthPx = widthsPx[slotIndex];', '});',
        ],
        lineEndsHidingMoved: ['this._hideTooltipsOfMovedLinks([...linkWidthsPx, ...mountWidthsPx]);', '}'],
        inkByForm: [1, 1, 1],
        linkContent: [
            'const {detailKey, nameInkKey} = LINK_FIELDS_BY_FORM[form];', 'const detailText = link[detailKey];',
            'INK_STYLE_CLASSES[link[nameInkKey]]);',
        ],
        formsHanded: {list: 1, line: 2, anyOther: 3},
    });
});

test('connectionsTile.js: a mount\'s bar track and dashed rule, and "+N more", stay visible and are switched by ' +
    'opacity through setActorOpaque, never by visibility: a leaf shown or hidden in a render draws a second frame; a ' +
    'line link\'s detail stays visible too, its gap carried by itself, and while it is empty no gap and a width of ' +
    '0 (Clutter gives an empty text 1 px, which the line\'s sums do not count)', () => {
    const source = codeOf(CONNECTIONS_TILE_SOURCE_FILE);
    assertEqual({
        byVisibility: [
            'setActorVisible(barTrack', 'setActorVisible(unknownSizeRule', 'setActorVisible(moreLabel',
            'setActorVisible(moreRow',
            'this._listMoreLabel = newUncutLabel(MORE_STYLE_CLASS, {visible: false',
            'this._lineMoreLabel = newUncutLabel(MORE_STYLE_CLASS, {visible: false',
            'y_align: Clutter.ActorAlign.CENTER, visible: false,', 'setActorVisible(slot.detailLabel',
            'pixelLengthStyle(\'spacing\', CONNECTIONS_LINE_ITEM_GAP_PX)',
        ].map(text => occurrenceCount(source, text)),
        lineGaps: [
            'setActorStyle(slot.nameLabel, pixelLengthStyle(\'margin-left\', CONNECTIONS_LINE_ITEM_GAP_PX));',
            'const DETAIL_GAP_STYLE = pixelLengthStyle(\'margin-left\', CONNECTIONS_LINE_ITEM_GAP_PX);',
            'pixelLengthStyle(\'margin-left\', NO_GAP_PX) + pixelLengthStyle(\'width\', EMPTY_TEXT_WIDTH_PX);',
            'const detailStyle = detailText === \'\' ? EMPTY_DETAIL_STYLE : DETAIL_GAP_STYLE;',
            'setActorStyle(slot.detailLabel, detailStyle);',
        ].map(text => occurrenceCount(source, text)),
        mountBar: tileMethodStatements(CONNECTIONS_TILE_SOURCE_FILE, '_showMountBar(slot, usedFraction) {')
            .filter(statement => statement.startsWith('setActorOpaque(')),
        moreRow: tileMethodStatements(CONNECTIONS_TILE_SOURCE_FILE, '_showMoreRow(moreRow, hiddenMountLinks) {')
            .filter(statement => /^(?:const hasHiddenMount|setLabelText|setActorOpaque)\b/.test(statement)),
        opaqueHelper: tileMethodStatements(TILE_BASE_SOURCE_FILE, 'export function setActorOpaque(actor, isOpaque) {')
            .slice(1, -1),
    }, {
        byVisibility: [0, 0, 0, 0, 0, 0, 0, 0, 0],
        lineGaps: [1, 1, 1, 1, 1],
        mountBar: ['setActorOpaque(barTrack, areSizesKnown);', 'setActorOpaque(unknownSizeRule, !areSizesKnown);'],
        moreRow: [
            'const hasHiddenMount = hiddenMountLinks.length > 0;',
            'setLabelText(moreRow.actor, moreLineText(hiddenMountLinks.length));',
            'setActorOpaque(moreRow.actor, hasHiddenMount);',
        ],
        opaqueHelper: [
            'const opacity = isOpaque ? OPAQUE_OPACITY : TRANSPARENT_OPACITY;', 'if (actor.opacity !== opacity)',
            'actor.opacity = opacity;',
        ],
    });
});

test('connectionsTile.js: a link\'s detail is transparent while it is empty, in the line and in the list alike, ' +
    'set right after its words: a label with no text has no area, and one painted so has St draw through a ' +
    'texture of no size, which Cogl refuses at every paint; the label stays visible, hidden by its opacity alone',
() => {
    const contentStatements =
        tileMethodStatements(CONNECTIONS_TILE_SOURCE_FILE, '_setLinkContent(slot, link, form) {').slice(1, -1);
    const detailWordsIndex = contentStatements.indexOf('setLabelText(slot.detailLabel, detailText);');
    assertEqual({
        afterTheDetailsWords: detailWordsIndex < 0 ? null : contentStatements[detailWordsIndex + 1],
        beforeTheFormsOwnStyle: detailWordsIndex < 0 ? null : contentStatements[detailWordsIndex + 2],
        detailShownOrHiddenByVisibility: contentStatements.filter(statement =>
            statement.includes('detailLabel') && /\.visible\b|setActorVisible/.test(statement)),
    }, {
        afterTheDetailsWords: "setActorOpaque(slot.detailLabel, detailText !== '');",
        beforeTheFormsOwnStyle: 'if (isLine) {',
        detailShownOrHiddenByVisibility: [],
    });
});

test('the tiles: a text, a style and an icon are assigned only when they changed, through the base\'s helpers', () =>
    assertEqual({
        textAssignments: [HEAVIEST_TILE_SOURCE_FILE, CONNECTIONS_TILE_SOURCE_FILE].map(fileName =>
            /\.(?:text|style) = /.test(codeOf(fileName))),
        guardedIcon: occurrenceCount(codeOf(CONNECTIONS_TILE_SOURCE_FILE),
            'if (slot.icon.icon_name !== link.iconName)\n            slot.icon.icon_name = link.iconName;'),
        guardedText: occurrenceCount(methodBody(readExtensionFile(TILE_BASE_SOURCE_FILE),
            'export function setLabelText('), 'if (label.text !== text)'),
    }, {textAssignments: [false, false], guardedIcon: 1, guardedText: 1}));

/** Apps Heaviest can draw, and a network and a mounts source the Connections tile can. */
const DRAWABLE_APPS = Object.freeze({cpuRanking: [], memoryRanking: []});
const DRAWABLE_NETWORK = Object.freeze({
    uplink: {kind: 'wired', connectivity: 'full', wifiEnabled: true}, vpn: {isUp: false, interfaceName: null},
    sshMasterCount: 0,
});
const DRAWABLE_MOUNTS = Object.freeze({rows: []});

/**
 * What a tile's own update does, run on a stand-in for the tile whose record and no-data line only note that they
 * were asked.
 *
 * @param {object} situation - The update and the tile.
 * @param {Function} situation.update - The tile's update, compiled from its file.
 * @param {string} situation.renderName - The tile's method that renders what update was given.
 * @param {Array} situation.updateArguments - What update is given.
 * @param {boolean} [situation.isFrozen] - Whether the tile is frozen: its record then keeps a render and runs none.
 * @param {boolean} [situation.isDestroyed] - Whether the tile is destroyed.
 * @returns {string[]} What the update asked for, in order.
 */
function tileUpdateCalls({update, renderName, updateArguments, isFrozen = false, isDestroyed = false}) {
    const calls = [];
    const standIn = {
        _isDestroyed: isDestroyed,
        showNoData: text => calls.push(`no-data line: ${text}`),
        _renderUnlessFrozen: render => {
            calls.push('recorded');
            if (!isFrozen)
                render();
        },
        [renderName]: () => calls.push('rendered'),
        // Where the Connections tile's links go: no VPN app named and no app installed.
        _linkDestinationsNow: () => ({vpnAppId: null, openerNameOf: () => null}),
    };
    update.apply(standIn, updateArguments);
    return calls;
}

test('heaviestTile.js and connectionsTile.js, each tile\'s own update on a stand-in: an input the tile cannot draw ' +
    'shows the no-data line and returns, with no render recorded; one it can draw goes through the record, so a ' +
    'frozen tile only records it and an unfrozen one renders; a destroyed tile does nothing', () => {
    const heaviestUpdate = compiledMethodOf(HEAVIEST_TILE_SOURCE_FILE, 'update(apps, lastGoodClockLabel) {',
        ['apps', 'lastGoodClockLabel'], {canDrawHeaviest, heaviestNoDataText});
    const connectionsUpdate = compiledMethodOf(CONNECTIONS_TILE_SOURCE_FILE, 'update(network, mounts) {',
        ['network', 'mounts'], {canDrawConnectionsTile, connectionsLinks, connectionsNoDataText});
    const heaviest = situation =>
        tileUpdateCalls({update: heaviestUpdate, renderName: '_renderRankings', ...situation});
    const connections = situation =>
        tileUpdateCalls({update: connectionsUpdate, renderName: '_renderLinks', ...situation});
    const appsOfAnOlderSampler = {topCpu: {name: 'Firefox', cpuPercent: 31}, topMemory: null};
    const drawnApps = [DRAWABLE_APPS, '14:02'];
    const drawnSources = [DRAWABLE_NETWORK, DRAWABLE_MOUNTS];
    assertEqual({
        heaviest: {
            drawn: heaviest({updateArguments: drawnApps}),
            frozen: heaviest({updateArguments: drawnApps, isFrozen: true}),
            noApps: heaviest({updateArguments: [null, null]}),
            appsOfAnOlderSampler: heaviest({updateArguments: [appsOfAnOlderSampler, '14:02'], isFrozen: true}),
            destroyed: heaviest({updateArguments: drawnApps, isDestroyed: true}),
        },
        connections: {
            drawn: connections({updateArguments: drawnSources}),
            frozen: connections({updateArguments: drawnSources, isFrozen: true}),
            noNetwork: connections({updateArguments: [null, DRAWABLE_MOUNTS]}),
            mountsThatAreNoRows: connections({updateArguments: [DRAWABLE_NETWORK, {rows: 'none'}], isFrozen: true}),
            destroyed: connections({updateArguments: drawnSources, isDestroyed: true}),
        },
    }, {
        heaviest: {
            drawn: ['recorded', 'rendered'], frozen: ['recorded'], noApps: ['no-data line: no data'],
            appsOfAnOlderSampler: ['no-data line: no data since 14:02'], destroyed: [],
        },
        connections: {
            drawn: ['recorded', 'rendered'], frozen: ['recorded'], noNetwork: ['no-data line: no data'],
            mountsThatAreNoRows: ['no-data line: no data'], destroyed: [],
        },
    });
});

test('heaviestTile.js and connectionsTile.js: a ranking row, a list row and a link of the line are each built ' +
    'non-reactive and hidden, tracking hover for the :hover rule; Heaviest\'s name and a mount\'s name in the list ' +
    'ellipsize at their end, and Heaviest\'s value and every label the Connections tile makes never do', () => {
    const bodyOf = (fileName, declarationLine) => methodBody(readExtensionFile(fileName), declarationLine);
    const heaviestRowBody = bodyOf(HEAVIEST_TILE_SOURCE_FILE, '_buildRowSlot(columnBox, barStyleClass) {');
    const listRowBody = bodyOf(CONNECTIONS_TILE_SOURCE_FILE, '_buildListSlot({isMount}) {');
    const lineLinkBody = bodyOf(CONNECTIONS_TILE_SOURCE_FILE, '_buildLineSlot() {');
    const uncutLabelBody = bodyOf(CONNECTIONS_TILE_SOURCE_FILE, 'function newUncutLabel(');
    const connectionsCode = codeOf(CONNECTIONS_TILE_SOURCE_FILE);
    const linkProperties = 'style_class: LINK_STYLE_CLASS, reactive: false, track_hover: true, visible: false,';
    assertEqual({
        heaviestRow: [
            'style_class: ROW_STYLE_CLASS, reactive: false, track_hover: true, visible: false,',
            'nameLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;',
            'valueLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;',
        ].map(statement => occurrenceCount(heaviestRowBody, statement)),
        listRow: occurrenceCount(listRowBody, linkProperties),
        lineLink: occurrenceCount(lineLinkBody, linkProperties),
        mountNameEllipsizes: statementsOf(listRowBody).filter(statement => statement.includes('.ellipsize = ')),
        uncutLabel: statementsOf(uncutLabelBody).filter(statement => statement.includes('.ellipsize = ')),
        // The mount's name and the label maker: no other ellipsize mode is set, and every label is the maker's.
        connectionsEllipsizeModes: occurrenceCount(connectionsCode, '.ellipsize = '),
        connectionsLabelsMadeOutsideTheMaker: occurrenceCount(connectionsCode, 'new St.Label(') -
            occurrenceCount(uncutLabelBody, 'new St.Label('),
    }, {
        heaviestRow: [1, 1, 1],
        listRow: 1,
        lineLink: 1,
        mountNameEllipsizes: ['slot.nameLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;'],
        uncutLabel: ['label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;'],
        connectionsEllipsizeModes: 2,
        connectionsLabelsMadeOutsideTheMaker: 0,
    });
});

test('cockpitTileBase.js: a hover row takes the tile\'s interactive state as it joins, its handlers tied to the ' +
    'tile; only a primary-button release runs a row\'s own action or activates a row with an id; destroying the ' +
    'tile hides the tooltip', () => {
    const source = readExtensionFile(TILE_BASE_SOURCE_FILE);
    const addBody = methodBody(source, '_addHoverRow(actor) {');
    assertEqual({
        joinsInteractive: occurrenceCount(addBody, 'actor.reactive = this._isInteractive;'),
        tiedToTile: occurrenceCount(addBody, 'this);'),
        connectObjects: TILE_SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), '.connectObject(')),
        primaryOnly: occurrenceCount(methodBody(source, '_onHoverRowReleased(hoverRow, event) {'),
            'event.get_button() === Clutter.BUTTON_PRIMARY'),
        destroyHides: occurrenceCount(methodBody(source, '_onDestroy() {'), 'this._tooltip?.hide();'),
    }, {joinsInteractive: 1, tiedToTile: 1, connectObjects: [1, 0, 0], primaryOnly: 2, destroyHides: 1});
});

// The monitor tile's forms by tracks: monitorTile.js on the base, laid out by monitorLayout.js.
const MONITOR_TILE_SOURCE_FILE = 'monitorTile.js';
const MONITOR_LAYOUT_SOURCE_FILE = 'monitorLayout.js';
const MONITOR_GRAPH_SOURCE_FILE = 'monitorGraph.js';
const MONITOR_SOURCE_FILES = [MONITOR_TILE_SOURCE_FILE, MONITOR_LAYOUT_SOURCE_FILE];
/** The moment under the pointer on the monitor's plots, over the tile. */
const MONITOR_PLOT_MOMENT_SOURCE_FILE = 'monitorPlotMoment.js';
/** What would give the moment a clock or a motion of its own: a timer, an idle, a later, an animation or a fade. */
const PLOT_MOMENT_CLOCK_PATTERN = /GLib|timeout|idle|later_add|\.ease\(|transition|opacity/g;
/** A signal the moment connects, by its name. */
const CONNECTED_SIGNAL_PATTERN = /\.connect\('([\w:-]+)'/g;
const MONITOR_BLOCK_NAME = 'the monitor tile';
const MONITOR_BLOCK_MARKER = 'Added with the monitor tile\'s forms by tracks.';
/** A class of the monitor tile's own, wherever the code names it. */
const MONITOR_OWN_CLASS_PATTERN = /\brp-monitor-[\w-]*\w/g;
/** The monitor tile's constructor and the builders it calls, which alone make actors. */
const MONITOR_ACTOR_BUILDING_FUNCTION_PATTERN =
    /^(?:_init|_buildParts|newUncutLabel|newTraceTrackParts|newMeterParts|newPointerArea)$/;
/** A part shown or hidden by visibility, or the base's no-data line, which the monitor never shows. */
const MONITOR_VISIBILITY_PATTERN = /\.visible\b|setActorVisible|\.show\(|\.hide\(|_setDataShown|showNoData/g;
/** Anything that takes the pointer: a reactive part, a hover, a click. */
const MONITOR_POINTER_PATTERN = /reactive: true|track_hover|\.reactive\s*=|button-(?:press|release)|_addHoverRow/g;
/** What the samples of the two patterns above must each be seen in. */
const MONITOR_SCAN_SAMPLES = [
    'a.visible = false;', 'setActorVisible(a, true);', 'a.show();', 'a.hide();', 'this._setDataShown(true);',
    'this.showNoData(text);', 'reactive: true,', 'track_hover: true,', 'a.reactive = true;',
    'a.connect(\'button-press-event\', f);', 'this._addHoverRow(a);',
];
/** The meters' and the strips' inks, as the desktop card names them in its painters and the monitor in its own. */
const SHARED_PRESSURE_INK_NAMES = [
    'PRESSURE_METER_FILL_RGBA', 'PRESSURE_METER_WAIT_FILL_RGBA', 'PRESSURE_METER_TRACK_RGBA',
    'PRESSURE_METER_NO_DATA_RGBA', 'PRESSURE_STRIP_CALM_RGBA', 'PRESSURE_STRIP_BAND_RGBA',
];
/** Each strip colour's role and ink, as both the desktop card's painter and the monitor's name them. */
const SHARED_STRIP_INK_ROLES = [
    ['calmRgba', 'PRESSURE_STRIP_CALM_RGBA'], ['bandRgba', 'PRESSURE_STRIP_BAND_RGBA'],
    ['waitRgba', 'PRESSURE_METER_WAIT_FILL_RGBA'],
];
/** A meter's fill, amber while waited on, as both name it. */
const SHARED_METER_FILL_CHOICE = 'isWait ? PRESSURE_METER_WAIT_FILL_RGBA : PRESSURE_METER_FILL_RGBA';
/** The traces' inks, as the desktop card names them in its painters and the monitor in its own. */
const SHARED_TRACE_INK_NAMES = [
    'CPU_GRAPH_RGBA', 'CPU_TRACE_AREA_ALPHA', 'MEMORY_GRAPH_RGBA', 'MEMORY_TRACE_AREA_ALPHA', 'TRACE_GRID_RGBA',
    'BASELINE_RGBA', 'TRACE_GAP_HATCH_RGBA',
];

/**
 * The monitor tile's block of the stylesheet, comments removed.
 *
 * @returns {string} Its rules.
 */
function monitorStylesheetBlockText() {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const monitorPinIndex = STYLESHEET_BLOCK_PINS.findIndex(({block}) => block === MONITOR_BLOCK_NAME);
    const blockStart = STYLESHEET_BLOCK_PINS[monitorPinIndex - 1].length;
    const blockEnd = STYLESHEET_BLOCK_PINS[monitorPinIndex].length;
    return stylesheet.slice(blockStart, blockEnd).replace(CSS_COMMENT_PATTERN, '');
}

test('stylesheet.css: the monitor block opens with a comment naming the monitor tile, after every rule of the tiles ' +
    'block', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const tilesBlockEnd = STYLESHEET_BLOCK_PINS.find(({block}) => block === TILES_BLOCK_NAME).length;
    assertEqual(stylesheet.indexOf(MONITOR_BLOCK_MARKER) > tilesBlockEnd, true);
});

test('stylesheet.css and the monitor tile: every class of the tile\'s own that its code names is selected in its ' +
    'block, and every class that block selects is one its code names', () => {
    const namedInCode = [...new Set(MONITOR_SOURCE_FILES.flatMap(fileName =>
        codeOf(fileName).match(MONITOR_OWN_CLASS_PATTERN) ?? []))].sort();
    const selectedInBlock = [...new Set([...monitorStylesheetBlockText().matchAll(SELECTOR_CLASS_PATTERN)]
        .map(([, className]) => className))].sort();
    assertEqual({selectedInBlock, count: selectedInBlock.length >= 10}, {selectedInBlock: namedInCode, count: true});
});

test('stylesheet.css: the monitor block declares no length, no opacity and no transition: its text sizes are the ' +
    'text block\'s classes, its places the geometry\'s, and a frozen tile is dimmed by the base', () => {
    const blockText = monitorStylesheetBlockText();
    assertEqual({
        lengths: [...blockText.matchAll(LENGTH_DECLARATION_PATTERN)].map(([, declaration]) => declaration.trim()),
        opacity: OPACITY_PROPERTY_PATTERN.test(blockText),
        transition: blockText.includes('transition'),
        frozen: blockText.includes(':frozen'),
    }, {lengths: [], opacity: false, transition: false, frozen: false});
});

test('the monitor tile: built once: every actor is made and put in the tree in its constructor or a builder it ' +
    'calls; the layout manager makes none, and nothing destroys an actor', () =>
    assertEqual({
        outsideBuilders: actorBuildingFunctionNames(codeOf(MONITOR_TILE_SOURCE_FILE))
            .filter(name => !MONITOR_ACTOR_BUILDING_FUNCTION_PATTERN.test(name ?? '')),
        builders: actorBuildingFunctionNames(codeOf(MONITOR_TILE_SOURCE_FILE)).length >= 4,
        inLayout: actorBuildingFunctionNames(codeOf(MONITOR_LAYOUT_SOURCE_FILE)),
        destroyCalls: MONITOR_SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), '.destroy(')),
    }, {outsideBuilders: [], builders: true, inLayout: [], destroyCalls: [0, 0]}));

test('the monitor tile: nothing is shown or hidden by visibility, the no-data line never shows, and no part of it ' +
    'takes the pointer but its lanes\' areas, on the plot and in the now column, hover-tracked and made hover rows ' +
    'of the base: the tile as a whole takes one button release, for its click, and nothing else', () =>
    assertEqual({
        visibility: MONITOR_SOURCE_FILES.map(fileName => codeOf(fileName).match(MONITOR_VISIBILITY_PATTERN) ?? []),
        pointer: MONITOR_SOURCE_FILES.map(fileName => codeOf(fileName).match(MONITOR_POINTER_PATTERN) ?? []),
        scanSeesEach: MONITOR_SCAN_SAMPLES.map(text =>
            (text.match(MONITOR_VISIBILITY_PATTERN) ?? []).length + (text.match(MONITOR_POINTER_PATTERN) ?? []).length),
    }, {
        visibility: [[], []], pointer: [['track_hover', 'button-release', '_addHoverRow', '_addHoverRow'], []],
        scanSeesEach: MONITOR_SCAN_SAMPLES.map(() => 1),
    }));

test('monitorPlotMoment.js: the moment under the pointer makes its actors only as it is first drawn (_actorsBuilt, ' +
    'and the chip maker it calls), never as it is made; it follows the tile\'s mapping and destroy, and a plot ' +
    'area\'s enter, motion and leave, and nothing else; nothing in it keeps a clock or a motion of its own: no ' +
    'timer, idle, ' +
    'animation, fade or opacity; and the tile hides it where it hides the tooltip: at a freeze, when it stops taking ' +
    'the pointer, and at a new layout', () => {
    const momentCode = codeOf(MONITOR_PLOT_MOMENT_SOURCE_FILE);
    assertEqual({
        builders: actorBuildingFunctionNames(momentCode),
        signals: [...momentCode.matchAll(CONNECTED_SIGNAL_PATTERN)].map(([, signalName]) => signalName),
        clocks: momentCode.match(PLOT_MOMENT_CLOCK_PATTERN) ?? [],
        interactive: tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE, 'setInteractive(isInteractive) {'),
        tileHides: occurrenceCount(codeOf(MONITOR_TILE_SOURCE_FILE), 'this._plotMoment.dismiss();'),
    }, {
        builders: ['newChip', '_actorsBuilt'],
        signals: ['notify::mapped', 'destroy', 'enter-event', 'motion-event', 'leave-event', 'destroy'],
        clocks: [],
        interactive: ['super.setInteractive(isInteractive);', 'if (!isInteractive)', 'this._plotMoment.dismiss();', '}'],
        tileHides: 3,
    });
});

test('monitorPlotMoment.js: a chip\'s words are set as markup, every text escaped and each piece in its tone\'s ink, ' +
    'and only where the markup changed, since St lays a label out again at every markup it is given; a chip with no ' +
    'words is set empty', () => {
    const {VALUE, MUTED} = chipMarkupModule.ChipTone;
    const setMarkups = [];
    const momentStandIn = {
        _chipMarkups: {cpu: ''},
        _actors: {chips: {cpu: {clutter_text: {set_markup: markup => setMarkups.push(markup)}}}},
    };
    const markupOf = (...markupArguments) => chipMarkupModule.chipMarkup(...markupArguments);
    const setChipWords = compiledMethodOf(MONITOR_PLOT_MOMENT_SOURCE_FILE,
        '_setChipWords(chipName, pieces, inkByTone) {', ['chipName', 'pieces', 'inkByTone'], {chipMarkup: markupOf});
    const quietInk = {[MUTED]: '#999899'};
    const value = [{text: '68%', tone: VALUE}];
    for (const pieces of [value, value, [{text: 'no <reading>', tone: MUTED}], null, null])
        setChipWords.call(momentStandIn, 'cpu', pieces, quietInk);
    assertEqual({setMarkups, kept: momentStandIn._chipMarkups.cpu},
        {setMarkups: ['68%', '<span foreground="#999899">no &lt;reading&gt;</span>', ''], kept: ''});
});

test('monitorTile.js: every drawing paints through paintDrawing, which alone asks for a context and frees it in a ' +
    'finally; every repaint handler calls one of the tile\'s painters', () => {
    const code = codeOf(MONITOR_TILE_SOURCE_FILE);
    const paintDrawingBody = methodBody(readExtensionFile(MONITOR_TILE_SOURCE_FILE), 'function paintDrawing(');
    const repaintLines = code.split('\n').filter(line => line.includes('connect(\'repaint\''));
    assertEqual({
        contexts: [occurrenceCount(code, '.get_context()'), occurrenceCount(paintDrawingBody, '.get_context()')],
        disposed: [occurrenceCount(code, '$dispose()'), occurrenceCount(paintDrawingBody, '} finally {\n        cr.$dispose();')],
        painterCalls: occurrenceCount(code, 'paintDrawing('),
        repaintHandlers: repaintLines.length,
        handlersCallPainters: repaintLines.every(line => /this\._paint\w+\(/.test(line)),
    }, {contexts: [1, 1], disposed: [1, 1], painterCalls: 6, repaintHandlers: 5, handlersCallPainters: true});
});

test('monitorTile.js: an update and a layout go through the base\'s gate: every snapshot enters the swap window, ' +
    'then its render is recorded; a layout sets the size and draws the latest render again, touching no part', () =>
    assertEqual({
        update: tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE, 'update(snapshot, lastGoodClockLabel) {'),
        setLayout: tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE,
            'setLayout({widthPx, heightPx, form, hasAgentsTrack, lineBoxesPx, nowColumnWidthPx}) {'),
    }, {
        update: [
            'if (this._isDestroyed)', 'return;', 'this._swapGrowthWindow.record(snapshot);',
            'this._isDrawingSampleLive = hasTraceReading(snapshot);', 'try {',
            'this._renderUnlessFrozen(() => this._render(snapshot, lastGoodClockLabel));',
            '} finally {', 'this._isDrawingSampleLive = false;', '}', '}',
        ],
        setLayout: [
            'if (this._isDestroyed)', 'return;', 'this.setTileSize(widthPx, heightPx);',
            'this._layout = {widthPx, heightPx, form, hasAgentsTrack, lineBoxesPx, nowColumnWidthPx};',
            'this._redrawLatestRender();', '}',
        ],
    }));

test('monitorLayout.js: a layout is compared field by field, and only a change queues a relayout; its geometry, and ' +
    'each lane\'s present and "Waiting on"\'s plot area from it, are computed there, once, the rows\' words marked ' +
    'stale with it, and the geometry handed out as kept', () =>
    assertEqual({
        setLayoutState: tileMethodBodyStatements(MONITOR_LAYOUT_SOURCE_FILE, 'setLayoutState(state) {'),
        geometry: tileMethodBodyStatements(MONITOR_LAYOUT_SOURCE_FILE, 'geometry() {'),
        computed: occurrenceCount(codeOf(MONITOR_LAYOUT_SOURCE_FILE), 'monitorGeometry('),
    }, {
        setLayoutState: [
            'const isSameState = this._state !== null &&',
            'Object.keys(state).every(fieldName => state[fieldName] === this._state[fieldName]);',
            'if (isSameState)', 'return false;', 'this._state = {...state};',
            'this._geometry = monitorGeometry(this._state);', 'this._presentBoxes = monitorPresentBoxes({',
            'geometry: this._geometry, lineBoxesPx: state.lineBoxesPx, nowColumnWidthPx: state.nowColumnWidthPx,',
            '});', 'this._waitingOnPlotBox = plotMomentWaitingOnBox(this._geometry) ?? NO_ROOM_BOX;',
            'this._areRowWordsStale = true;', 'this.layout_changed();', 'return true;', '}',
        ],
        geometry: ['return this._geometry;', '}'],
        computed: 1,
    }));

test('monitorTile.js: the traces\' inks are the desktop card\'s: the series colours, their areas\' alphas, the grid, ' +
    'the baseline and the hatch, each named by both', () => {
    const cardPaintTrace = methodBody(readExtensionFile(PULSE_CARD_SOURCE_FILE), '_paintTrace(');
    const cardCode = codeOf(PULSE_CARD_SOURCE_FILE);
    const monitorCode = codeOf(MONITOR_TILE_SOURCE_FILE);
    assertEqual(SHARED_TRACE_INK_NAMES.map(inkName => [
        cardCode.includes(inkName) || cardPaintTrace.includes(inkName), monitorCode.includes(`: ${inkName}`),
    ]), SHARED_TRACE_INK_NAMES.map(() => [true, true]));
});

test('the monitor tile: no laid-out size or place is asked for, and no pixel length is written out in its code', () =>
    assertEqual({
        allocationReads: MONITOR_SOURCE_FILES.map(fileName => codeOf(fileName).match(ALLOCATION_READ_PATTERN) ?? []),
        pixelLiterals: MONITOR_SOURCE_FILES.map(fileName => PIXEL_LITERAL_PATTERN.test(codeOf(fileName))),
    }, {allocationReads: [[], []], pixelLiterals: [false, false]}));

test('monitorTile.js: the figures take their form\'s class from the geometry, swapped only where the layout ' +
    'changed, and the render is told whether it did',
    () => {
        const body = methodBody(readExtensionFile(MONITOR_TILE_SOURCE_FILE), '_applyLayout() {');
        const renderBody = methodBody(readExtensionFile(MONITOR_TILE_SOURCE_FILE), '_render(snapshot, lastGoodClockLabel) {');
        assertEqual([
            'if (!isLayoutChanged)\n            return false;', 'this._monitorLayout.geometry().figureLineKind;',
            'swapStyleClass(figure, this._figureLineKind, figureLineKind);',
            'this._parts.presentEdge.queue_repaint();\n        return true;',
        ].map(statement => occurrenceCount(body, statement)).concat(
            occurrenceCount(renderBody, 'const isLayoutChanged = this._applyLayout();')), [1, 1, 1, 1, 1]);
    });

test('monitorTile.js: a meter repaints only where its band or its amber changed, or the layout did; its name and ' +
    'percentage are set only where their text changed; its drawn state is compared before it is kept, in that order',
() => assertEqual(tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE, '_showMeters(meters, meterTexts, isLayoutChanged) {'), [
    'meters.forEach((meterParts, resourceIndex) => {',
    'const {name, percentText, band, isWait} = meterTexts[resourceIndex];',
    'setLabelText(meterParts.name, name);', 'setLabelText(meterParts.percent, percentText);',
    'setStyleClassOn(meterParts.percent, WAIT_STYLE_CLASS, isWait);',
    'const drawnState = this._meterStates[resourceIndex];',
    'const isMeterChanged = drawnState.band !== band || drawnState.isWait !== isWait;',
    'this._meterStates[resourceIndex] = {band, isWait};',
    'if (isMeterChanged || isLayoutChanged)', 'meterParts.meter.queue_repaint();', '});', '}',
]));

test('monitorTile.js: with a pressure history a strip repaints only where its cells changed (lib/pressureStrip.js ' +
    'areCellBandsEqual) or the layout did; without one no strip is read or repainted; its cells are compared before ' +
    'they are kept, in that order', () =>
    assertEqual(tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE, '_showStrips(meters, isLayoutChanged) {'), [
        'if (!this._layoutHasPressureHistory())', 'return;',
        'const cellBandsByStrip = pressureStripsCellBands(this._client.pressureHistories, CARD_HISTORY_SAMPLES);',
        'meters.forEach(({strip}, resourceIndex) => {',
        'const cellBands = cellBandsByStrip[resourceIndex];',
        'const isCellChanged = !areCellBandsEqual(cellBands, this._stripCellBands[resourceIndex]);',
        'this._stripCellBands[resourceIndex] = cellBands;',
        'if (isCellChanged || isLayoutChanged)', 'strip.queue_repaint();', '});', '}',
    ]));

test('monitorTile.js: the meters\' and the strips\' inks are the desktop card\'s, each named by both, and both draw ' +
    'with graph.js\'s own painters', () => {
    const cardCode = codeOf(PULSE_CARD_SOURCE_FILE);
    const monitorCode = codeOf(MONITOR_TILE_SOURCE_FILE);
    // The card wraps each ink in its opacity (withOpacity), the monitor does not: the base dims a frozen tile.
    const cardStripRole = ([role, inkName]) => `${role}: withOpacity(${inkName},`;
    const monitorStripRole = ([role, inkName]) => `${role}: ${inkName}`;
    assertEqual({
        inks: SHARED_PRESSURE_INK_NAMES.map(inkName => [cardCode.includes(inkName), monitorCode.includes(inkName)]),
        stripRoles: SHARED_STRIP_INK_ROLES.map(roleAndInk =>
            [cardCode.includes(cardStripRole(roleAndInk)), monitorCode.includes(monitorStripRole(roleAndInk))]),
        meterFill: [cardCode.includes(SHARED_METER_FILL_CHOICE), monitorCode.includes(SHARED_METER_FILL_CHOICE)],
        painters: ['drawPressureMeter(cr,', 'drawPressureStrip(cr,'].map(call => occurrenceCount(monitorCode, call)),
    }, {
        inks: SHARED_PRESSURE_INK_NAMES.map(() => [true, true]),
        stripRoles: SHARED_STRIP_INK_ROLES.map(() => [true, true]), meterFill: [true, true], painters: [1, 1],
    });
});

test('monitorTile.js: the tile only reads the agents track\'s recorder (its cells), never records into it: whoever ' +
    'keeps the recorder tells it the Samples and the sessions', () => {
    const code = codeOf(MONITOR_TILE_SOURCE_FILE);
    assertEqual({
        reads: occurrenceCount(code, 'this._agentsRecorder?.cells() ?? NO_AGENTS_CELLS'),
        records: ['recordHistoryChange(', 'recordSessions(', 'holdAcrossDisable(']
            .map(call => occurrenceCount(code, call)),
    }, {reads: 1, records: [0, 0, 0]});
});

test('monitorTile.js: every render shows the agents track, which shows its present and repaints its strip only ' +
    'where the track is drawn, the strip only where its cells changed (lib/agentsTrack.js areAgentsCellsEqual) or ' +
    'the layout did: the cells compared with those drawn before they are kept, in that order', () => {
    const renderBody = methodBody(readExtensionFile(MONITOR_TILE_SOURCE_FILE), '_render(snapshot, lastGoodClockLabel) {');
    assertEqual({
        fromRender: occurrenceCount(renderBody, 'this._showAgents(isLayoutChanged);'),
        showAgents: tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE, '_showAgents(isLayoutChanged) {'),
    }, {
        fromRender: 1,
        showAgents: [
            'const isShown = this._layoutGeometryHasAgentsTrack();',
            'setLabelText(this._parts.agents.present, isShown ? agentsPresentText(this._agentsWorkingCount) : \'\');',
            'if (!isShown)', 'return;',
            'const cells = this._agentsRecorder?.cells() ?? NO_AGENTS_CELLS;',
            'const isCellChanged = !areAgentsCellsEqual(cells, this._agentsCells);',
            'this._agentsCells = cells;',
            'if (isCellChanged || isLayoutChanged)', 'this._parts.agents.strip.queue_repaint();', '}',
        ],
    });
});

test('monitorTile.js: a sessions count is kept, and shown at once only while the tile is mapped and not frozen; ' +
    'otherwise the latest render is recorded again, so the reveal or the mapping draws the count even with no Sample ' +
    'between, and a frozen tile\'s recorded render is never replaced', () =>
    assertEqual(tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE, 'showAgentsWorkingCount(workingCount) {'), [
        'if (this._isDestroyed)', 'return;', 'this._agentsWorkingCount = workingCount;',
        'if (this._renderGate.isFrozen || !this.mapped) {', 'this._redrawLatestRender();', 'return;', '}',
        'this._showAgents(false);', '}',
    ]));

test('monitorGraph.js: the caps it draws are lib/agentsTrack.js\'s CapState, never written again, and it draws with ' +
    'graph.js\'s own helpers for room and plain rectangles', () => {
    const graphCode = codeOf(MONITOR_GRAPH_SOURCE_FILE);
    assertEqual({
        capLiterals: ["'ongoing'", "'ended'"].map(literal => occurrenceCount(graphCode, literal)),
        importsCapState: occurrenceCount(graphCode, "import {CapState} from './lib/agentsTrack.js';"),
        capsDrawn: occurrenceCount(graphCode, 'Object.freeze([CapState.ONGOING, CapState.ENDED])'),
        ownHelpers: ['function hasDrawableArea(', 'function fillRects('].map(name => occurrenceCount(graphCode, name)),
        importsHelpers: occurrenceCount(graphCode,
            "import {fillRects, fillRoundedCells, hasDrawableArea, pressureStripCellRects} from './graph.js';"),
    }, {capLiterals: [0, 0], importsCapState: 1, capsDrawn: 1, ownHelpers: [0, 0], importsHelpers: 1});
});

test('monitorLayout.js: a trace is allocated its box and its scale as lib/halfResolutionTrace.js traceAllocation ' +
    'says, from whether the layout held draws the traces at half resolution', () =>
    assertEqual(['_allocateTrace(', 'traceBox: track.traceBox, isHalfResolution: this._state.isTraceHalfResolution === true,',
        'allocateAt(trace, origin, traceAllocationBox);', 'trace.set_scale(scaleX, scaleY);']
        .map(text => occurrenceCount(codeOf(MONITOR_LAYOUT_SOURCE_FILE), text)), [0, 1, 1, 1]));

test('monitorTile.js: the layout is told whether the traces are drawn at half resolution, from the tile\'s own ' +
    'resource scale (lib/traceRaster.js isTraceHalfResolution), so a change of scale is a new layout', () =>
    assertEqual(occurrenceCount(methodBody(readExtensionFile(MONITOR_TILE_SOURCE_FILE), '_applyLayout() {'),
        'isTraceHalfResolution: isTraceHalfResolution(this.get_resource_scale()),'), 1));

test('monitorTile.js: a trace is painted as lib/halfResolutionTrace.js traceDrawing says: the full drawing, mapped ' +
    'onto a half surface by one scale where the layout draws at half resolution', () =>
    assertEqual(tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE, '_paintTrace(trace, history, ink, trackIndex) {'), [
        'const isHalfResolution = this._monitorLayout.layoutState()?.isTraceHalfResolution === true;',
        'const traceBox = this._monitorLayout.geometry()?.tracks[trackIndex].traceBox ?? NO_ROOM_BOX;',
        'paintDrawing(trace, (cr, surfaceWidthPx, surfaceHeightPx) => {',
        'const {drawingWidthPx, drawingHeightPx, scaleX, scaleY} = traceDrawing({',
        'traceBox, isHalfResolution, surfaceWidthPx, surfaceHeightPx,', '});',
        'cr.scale(scaleX, scaleY);',
        'drawTrace(cr, drawingWidthPx, drawingHeightPx, history.values(), CARD_HISTORY_SAMPLES, ink);', '});', '}',
    ]));

test('monitorTile.js: the traces repaint as lib/traceRaster.js TraceRepaintCounter says: a Sample with a reading ' +
    'drawn as it comes counts toward every other one; a render with none, or drawn at a reveal, a mapping or a new ' +
    'layout, repaints them, and so does the first with a reading after one without; a reveal with no render waiting ' +
    'repaints them where one was skipped; so nothing revealed is a Sample old. Each render and each repaint tells ' +
    'the traces\' lag (lib/plotMoment.js DrawnTraceLag) the newest history change, so the moment under the pointer ' +
    'reads the traces as drawn', () =>
    assertEqual({
        renderEnd: tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE, '_render(snapshot, lastGoodClockLabel) {')
            .slice(-5),
        repaint: tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE,
            '_repaintTracesIfDue({hasReading, isFirstSinceRevealOrLayout}) {'),
        counter: occurrenceCount(codeOf(MONITOR_TILE_SOURCE_FILE), 'this._traceRepaintCounter = new TraceRepaintCounter();'),
        traces: tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE, '_repaintTraces() {'),
        reveal: tileMethodBodyStatements(MONITOR_TILE_SOURCE_FILE, 'setFrozen(isFrozen) {'),
        direct: occurrenceCount(codeOf(MONITOR_TILE_SOURCE_FILE), 'this._repaintTraces();'),
    }, {
        renderEnd: [
            'this._showAgents(isLayoutChanged);',
            'const isFirstSinceRevealOrLayout = !this._isDrawingSampleLive || isLayoutChanged;',
            'this._repaintTracesIfDue({hasReading: hasTraceReading(snapshot), isFirstSinceRevealOrLayout});',
            'this._refreshHoveredLanes(isLayoutChanged);', '}',
        ],
        repaint: [
            'if (this._traceRepaintCounter.countRender({hasReading, isFirstSinceRevealOrLayout}))',
            'this._repaintTraces();', 'this._drawnTraceLag.noteRender(this._client.newestHistoryChange);', '}',
        ],
        counter: 1,
        traces: [
            'this._traceRepaintCounter.repainted();',
            'this._drawnTraceLag.tracesRepainted(this._client.newestHistoryChange);',
            'for (const {trace} of this._parts.tracks)', 'trace.queue_repaint();', '}',
        ],
        reveal: [
            'const isReveal = !isFrozen && this._renderGate.isFrozen;', 'if (isFrozen)', 'this._plotMoment.dismiss();',
            'super.setFrozen(isFrozen);',
            'if (isReveal && !this._isDestroyed && this.mapped && this._traceRepaintCounter.isRepaintSkipped)',
            'this._repaintTraces();', '}',
        ],
        direct: 2,
    }));

test('monitorTile.js: a change of the tile\'s resource scale draws the latest render again where the tile can, so ' +
    'the traces\' resolution follows it at once, not at the next render', () =>
    assertEqual(occurrenceCount(codeOf(MONITOR_TILE_SOURCE_FILE),
        'this.connect(\'resource-scale-changed\', () => this._redrawLatestRender());'), 1));

test('monitorTile.js: a primary-button release on the tile calls what its maker handed it (onActivated), with ' +
    'Resources on the page of the lane it lands on, stopping the event; any other button, a tile destroyed, one made ' +
    'with no click, or one with no system monitor installed (openerNameOf) passes it on; the handler is ' +
    'connected once, in the constructor, and the tile names no app and imports nothing of the Shell\'s, so what a ' +
    'click opens is its maker\'s', () => {
    const tileCode = codeOf(MONITOR_TILE_SOURCE_FILE);
    const eventStop = 'stopped';
    const eventPropagate = 'passed on';
    const primaryButton = 1;
    const onReleased = compiledMethodOf(MONITOR_TILE_SOURCE_FILE, '_onReleased(event) {', ['event'],
        {
            Clutter: {BUTTON_PRIMARY: primaryButton, EVENT_STOP: eventStop, EVENT_PROPAGATE: eventPropagate},
            resourcesDestination, resourcesPageOfLane,
        });
    const releaseOn = (tile, button) => {
        const openedPages = [];
        const standIn = {
            _isDestroyed: false, _onActivated: destination => openedPages.push(destination.page),
            _openerNameOf: () => 'Resources', _laneOfEvent: () => MonitorLane.MEMORY,
            ...tile,
        };
        return [onReleased.call(standIn, {get_button: () => button}), openedPages];
    };
    assertEqual({
        primary: releaseOn({}, primaryButton),
        secondary: releaseOn({}, primaryButton + 2),
        destroyed: releaseOn({_isDestroyed: true}, primaryButton),
        noMonitorInstalled: releaseOn({_openerNameOf: () => null}, primaryButton),
        madeWithNoClick:
            onReleased.call({_isDestroyed: false, _onActivated: null}, {get_button: () => primaryButton}),
        released: tileMethodStatements(MONITOR_TILE_SOURCE_FILE, '_onReleased(event) {').slice(1, -1),
        connected: occurrenceCount(tileCode,
            "this.connect('button-release-event', (_actor, event) => this._onReleased(event));"),
        handed: tileMethodStatements(MONITOR_TILE_SOURCE_FILE, '_init({tooltip, client')[0],
        kept: occurrenceCount(tileCode, 'this._onActivated = onActivated;'),
        appsNamed: ['resourcesApp.js', 'openResourcesApp', 'AppSystem', 'lookup_app('].filter(needle =>
            tileCode.includes(needle)),
        shellImports: importStatementSpecifiers(readExtensionFile(MONITOR_TILE_SOURCE_FILE))
            .filter(specifier => specifier.startsWith('resource:///') || specifier === 'gi://Shell'),
    }, {
        primary: [eventStop, ['memory']], secondary: [eventPropagate, []], destroyed: [eventPropagate, []],
        noMonitorInstalled: [eventPropagate, []], madeWithNoClick: eventPropagate,
        released: [
            'const isActivation = !this._isDestroyed && this._onActivated !== null && this._openerNameOf !== null &&',
            'event.get_button() === Clutter.BUTTON_PRIMARY;',
            'if (!isActivation)',
            'return Clutter.EVENT_PROPAGATE;',
            'const destination = resourcesDestination(resourcesPageOfLane(this._laneOfEvent(event)));',
            'if (this._openerNameOf(destination) === null)',
            'return Clutter.EVENT_PROPAGATE;',
            'this._onActivated(destination);',
            'return Clutter.EVENT_STOP;',
        ],
        connected: 1,
        handed: '_init({tooltip, client, agentsRecorder = null, onActivated = null, openerNameOf = null}) {',
        kept: 1,
        appsNamed: [],
        shellImports: [],
    });
});

test('monitorTile.js: the agents track\'s inks are its own constants, drawn by monitorGraph.js', () => {
    const code = codeOf(MONITOR_TILE_SOURCE_FILE);
    assertEqual([
        'calmRgba: AGENTS_TRACK_CALM_RGBA', 'workingRgba: AGENTS_TRACK_WORKING_RGBA',
        'ongoingCapRgba: AGENTS_TRACK_ONGOING_CAP_RGBA', 'endedCapRgba: AGENTS_TRACK_ENDED_CAP_RGBA',
        'drawAgentsTrack(cr,',
    ].map(text => occurrenceCount(code, text)), [1, 1, 1, 1, 1]);
});

// The agents track's recorder, kept on the extension across a disable as the last good time is.
test('extension.js: the agents track\'s recorder is made once, in the constructor, and kept across enables: never ' +
    'replaced or cleared, and held across each teardown (holdAcrossDisable) as one step that cannot stop the rest', () => {
    const extensionCode = codeOf(EXTENSION_SOURCE_FILE);
    assertEqual({
        assignments: occurrenceCount(extensionCode, 'this._agentsRecorder ='),
        inTheConstructor: extensionMethodStatements('constructor(metadata) {')
            .includes('this._agentsRecorder = new AgentsTrackRecorder();'),
        heldInTeardown: occurrenceCount(methodBody(readExtensionFile(EXTENSION_SOURCE_FILE), '_tearDown() {'),
            "{name: 'hold the agents track across the disable', run: () => this._agentsRecorder.holdAcrossDisable()},"),
        heldElsewhere: occurrenceCount(extensionCode, 'holdAcrossDisable('),
    }, {assignments: 1, inTheConstructor: true, heldInTeardown: 1, heldElsewhere: 1});
});

test('extension.js: the recorder is told every history notification of the pulse client (a Sample that appended, a ' +
    'state, no data) with what the histories did (pulseClient.js newestHistoryChange), by a listener added before ' +
    'the client starts and removed at teardown', () => {
    const enableStatements = extensionMethodStatements('enable() {');
    const tearDownBody = methodBody(readExtensionFile(EXTENSION_SOURCE_FILE), '_tearDown() {');
    assertEqual({
        followsBeforeStart: enableStatements.indexOf('this._followHistoriesForAgentsTrack();') <
            enableStatements.indexOf('this._client.start();') &&
            enableStatements.includes('this._followHistoriesForAgentsTrack();'),
        follow: extensionMethodStatements('_followHistoriesForAgentsTrack() {'),
        record: extensionMethodStatements('_recordAgentsHistoryChange() {'),
        removed: occurrenceCount(tearDownBody, 'client?.removeHistoryListener(agentsHistoryListenerId);'),
    }, {
        followsBeforeStart: true,
        follow: [
            'this._agentsHistoryListenerId = this._client.addHistoryListener(() => this._recordAgentsHistoryChange());',
        ],
        record: ['this._agentsRecorder.recordHistoryChange(this._client.newestHistoryChange);'],
        removed: 1,
    });
});

test('extension.js: every cockpit client event tells the recorder the sessions reading once the layer has ' +
    'followed it, so nothing the recorder meets costs the layer its event: the reading the client holds now ' +
    '(lib/agentsTrack.js cockpitClientSessionsReading), the sessions source only while the client is live and the ' +
    'source not stale; and only after it the layer\'s monitor is told the sessions working, since its track is ' +
    'drawn from the recorder', () =>
    assertEqual({
        lastOfTheEvent: extensionMethodStatements('_onCockpitClientEvent(event) {').slice(-2),
        record: extensionMethodStatements('_recordAgentsSessions() {'),
    }, {
        lastOfTheEvent: ['this._recordAgentsSessions();', 'this._showAgentsWorkingCount();'],
        record: ['this._agentsRecorder.recordSessions(cockpitClientSessionsReading(this._cockpitClient));'],
    }));

const PLATES_BLOCK_MARKER = 'Added with the caption plates.';
const PLATES_BLOCK_NAME = 'the caption plates';
const PLATE_SOURCE_FILE = 'cockpitCaptionPlate.js';
/** The plate's pure half, which names its cells' shape classes. */
const PLATE_CELLS_SOURCE_FILE = 'lib/plateCells.js';
/** A class of the plates' own, wherever the code names it. */
const PLATES_OWN_CLASS_PATTERN = /\brp-(?:caption-plate|plate-[\w-]*\w)/g;
/** Where the plate may make an actor: its constructor, its cell builder and the label maker they call. */
const PLATE_ACTOR_BUILDING_FUNCTION_PATTERN = /^(?:_init|_buildCell|newUncutLabel)$/;
/** The lengths the plates block may set: the corner radii, which enter no sum. */
const PLATES_BLOCK_LENGTHS = ['border-radius: 7px', 'border-radius: 4px'];
/** A border's colour, which the length scan sees with the border's lengths. */
const BORDER_COLOUR_PROPERTY = 'border-color';
/** A declaration that starts a transition, which a plate's block must not hold: its fade is a later rule's. */
const TRANSITION_PROPERTY_PATTERN = /(?:^|[\s{;])transition[\w-]*\s*:/;
/**
 * The plate's two lit shapes, declaration by declaration: amber words in a 1 px amber outline, and a filled amber
 * cell with dark words whose border is its fill.
 */
const PLATE_LIT_SHAPE_DECLARATIONS = {
    '.rp-plate-cell-outline': ['color: #f0b429;', 'border-color: rgba(240, 180, 41, 0.85);'],
    '.rp-plate-cell-filled': ['color: #1c1400;', 'background-color: #f0b429;', 'border-color: #f0b429;'],
};

/**
 * The statements of one method of the plate, comments removed.
 *
 * @param {string} declarationLine - The method's declaration as it starts its line.
 * @returns {string[]} Its statements, one per line; none when there is no such method.
 */
function plateMethodStatements(declarationLine) {
    return tileMethodStatements(PLATE_SOURCE_FILE, declarationLine);
}

test('stylesheet.css: the plates block opens with a comment naming the caption plates, after every rule of the ' +
    'tiles block', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const tilesBlockEnd = STYLESHEET_BLOCK_PINS.find(({block}) => block === TILES_BLOCK_NAME).length;
    assertEqual(stylesheet.indexOf(PLATES_BLOCK_MARKER) > tilesBlockEnd, true);
});

test('stylesheet.css and the plate: every class of the plates\' own that its code (the plate and lib/plateCells.js) ' +
    'names is selected in the plates block, and every class that block selects is one its code names', () => {
    const plateCode = [PLATE_SOURCE_FILE, PLATE_CELLS_SOURCE_FILE].map(fileName => codeOf(fileName)).join('\n');
    const namedInCode = [...new Set(plateCode.match(PLATES_OWN_CLASS_PATTERN) ?? [])].sort();
    const selectedInBlock = [...new Set([...pinnedBlockText(PLATES_BLOCK_NAME).matchAll(SELECTOR_CLASS_PATTERN)]
        .map(([, className]) => className))].sort();
    assertEqual({selectedInBlock, count: selectedInBlock.length}, {selectedInBlock: namedInCode, count: 6});
});

test('stylesheet.css: the plates block declares no opacity, no transition, and no length but the two corner radii, ' +
    'which enter no sum; its two lit shapes are amber, the filled one\'s border its fill, so no shape changes a ' +
    'cell\'s size', () => {
    const blockText = pinnedBlockText(PLATES_BLOCK_NAME);
    assertEqual({
        // A border's colour is not a length: the scan's border[\w-]* sees it, and the row leaves it out.
        lengths: [...blockText.matchAll(LENGTH_DECLARATION_PATTERN)].map(([, declaration]) => declaration.trim())
            .filter(declaration => !declaration.startsWith(BORDER_COLOUR_PROPERTY)),
        opacity: OPACITY_PROPERTY_PATTERN.test(blockText),
        transition: TRANSITION_PROPERTY_PATTERN.test(blockText),
        transitionScanSees: [' transition-duration: 200ms;', '{transition: color 1s'].map(text =>
            TRANSITION_PROPERTY_PATTERN.test(text)),
        litShapes: Object.keys(PLATE_LIT_SHAPE_DECLARATIONS).map(selector => ruleDeclarations(selector)),
        unlitBorder: ruleDeclarations('.rp-plate-cell'),
    }, {
        lengths: PLATES_BLOCK_LENGTHS, opacity: false, transition: false, transitionScanSees: [true, true],
        litShapes: Object.values(PLATE_LIT_SHAPE_DECLARATIONS),
        unlitBorder: ['border-color: transparent;', 'border-radius: 4px;'],
    });
});

test('stylesheet.css: a plate\'s lit outline is the dropdown\'s outline shape, declaration for declaration (the ' +
    'dark menu\'s amber words in a 1 px amber border), so a caption lit on a plate reads as it does in the dropdown',
() => assertEqual(ruleDeclarations('.rp-plate-cell-outline'), ruleDeclarations(CAPTION_AMBER_SELECTOR)));

test('stylesheet.css: a plate\'s filled cell is the dropdown\'s filled shape, declaration for declaration (dark ' +
    'words on an amber ground, its border the fill), so "N waiting on you" reads on a plate as it does in the ' +
    'dropdown', () => assertEqual(ruleDeclarations('.rp-plate-cell-filled'), ruleDeclarations(FILLED_CELL_SELECTOR)));

test('cockpitCaptionPlate.js: the plate\'s root carries its surface and the tiles\' font, bordered and padded from ' +
    'the legend\'s lengths, built non-reactive, clipped to its edge and drawn through its own offscreen texture; its ' +
    'content dims through a texture only while it is translucent', () => {
    const plateCode = codeOf(PLATE_SOURCE_FILE);
    assertEqual([
        'const PLATE_ROOT_STYLE_CLASS = `rp-caption-plate ${TILE_TEXT_CLASS}`;',
        'const PLATE_ROOT_STYLE = pixelLengthStyle(\'border-width\', PLATE_BOX_LENGTHS_PX.plateBorderPx) +',
        'pixelLengthStyle(\'padding-left\', PLATE_BOX_LENGTHS_PX.plateStartPaddingPx) +',
        'pixelLengthStyle(\'padding-right\', PLATE_BOX_LENGTHS_PX.plateEndPaddingPx);',
        'style_class: PLATE_ROOT_STYLE_CLASS,', 'style: PLATE_ROOT_STYLE,', 'reactive: false,',
        'clip_to_allocation: true,', 'this.set_offscreen_redirect(Clutter.OffscreenRedirect.ALWAYS);',
        'this._contentBox.set_offscreen_redirect(Clutter.OffscreenRedirect.AUTOMATIC_FOR_OPACITY);',
        'pixelLengthStyle(\'margin-right\', PLATE_BOX_LENGTHS_PX.groupCaptionGapPx);',
    ].map(statement => occurrenceCount(plateCode, statement)), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
});

test('cockpitCaptionPlate.js: a cell\'s room is the lengths lib/plateCells.js gives it, each an inline pixel length in ' +
    'their order; the plate holds no cell length of its own', () => {
    const plateCode = codeOf(PLATE_SOURCE_FILE);
    assertEqual({
        cellLengthsStyle: statementsOf(methodBody(plateCode, 'function cellLengthsStyle(')),
        ownCellLengths: /NO_ROOM|cellGapPx|cellBorderPx|cellPaddingPx|countSlotContentWidthPx/.test(plateCode),
    }, {
        cellLengthsStyle: [
            'function cellLengthsStyle(cellLengthsPx) {',
            'return Object.entries(cellLengthsPx).map(([property, lengthPx]) => pixelLengthStyle(property, lengthPx))',
            '.join(\'\');', '}',
        ],
        ownCellLengths: false,
    });
});

test('cockpitCaptionPlate.js: built once: every actor is made and put in the tree in its constructor, its cell ' +
    'builder or its label maker, and nothing destroys one; every label is the maker\'s, which never ellipsizes', () =>
    assertEqual({
        outsideBuilders: actorBuildingFunctionNames(codeOf(PLATE_SOURCE_FILE))
            .filter(name => !PLATE_ACTOR_BUILDING_FUNCTION_PATTERN.test(name ?? '')),
        builders: actorBuildingFunctionNames(codeOf(PLATE_SOURCE_FILE)),
        destroyCalls: occurrenceCount(codeOf(PLATE_SOURCE_FILE), '.destroy('),
        labelsMade: occurrenceCount(codeOf(PLATE_SOURCE_FILE), 'new St.Label('),
        labelsUncut: occurrenceCount(codeOf(PLATE_SOURCE_FILE), 'newUncutLabel('),
        uncut: occurrenceCount(methodBody(codeOf(PLATE_SOURCE_FILE), 'function newUncutLabel('),
            'label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;'),
    }, {
        outsideBuilders: [], builders: ['newUncutLabel', '_init', '_buildCell'], destroyCalls: 0, labelsMade: 1,
        labelsUncut: 3, uncut: 1,
    }));

test('cockpitCaptionPlate.js: a draw sets each cell\'s words, room and ' +
    'opacity through the base\'s helpers, its room before its shape where it is drawn lit and its shape before its ' +
    'room where it is drawn unlit, and its shape in one assignment of its classes, each only when it changed, ' +
    'with the hand of a cell that takes a click; and never a visibility (the tooltip\'s own hide aside), an ' +
    'allocation or a pixel literal', () => {
    const plateCode = codeOf(PLATE_SOURCE_FILE);
    assertEqual({
        drawCells: plateMethodStatements('_drawCells(draw) {'),
        placeAndShapeCell: plateMethodStatements(
            '_placeAndShapeCell(cellActors, {shape, shapeStyleClass, cellLengthsPx}, draw) {'),
        shapeCell: plateMethodStatements('_shapeCell(cellActors, {shape, shapeStyleClass}, {mayFade, isLiveDraw}) {'),
        cellClasses: statementsOf(methodBody(plateCode, 'function cellStyleClassName(')),
        visibility: /\.visible\b|setActorVisible|(?<!_tooltip|_captionHover)\.(?:show|hide)\(/.test(plateCode),
        allocationReads: plateCode.match(ALLOCATION_READ_PATTERN) ?? [],
        pixelLiterals: PIXEL_LITERAL_PATTERN.test(plateCode),
        unnamedLengths: pixelLengthArguments(plateCode).filter(lengthText => !NAMED_LENGTH_PATTERN.test(lengthText)),
    }, {
        drawCells: [
            '_drawCells(draw) {',
            'const {groupCaptionText, cells} = plateCellsOf({',
            'plateCaptions: this._plateCaptions, lights: this._lights, layout: this._layout,',
            '});',
            'setLabelText(this._groupCaptionLabel, groupCaptionText);',
            'cells.forEach((plateCell, cellIndex) => {',
            'const cellActors = this._cells[cellIndex];',
            'setLabelText(cellActors.label, plateCell.text);',
            'this._placeAndShapeCell(cellActors, plateCell, draw);',
            'setActorOpaque(cellActors.label, plateCell.isShown);',
            '});', '}',
        ],
        placeAndShapeCell: [
            '_placeAndShapeCell(cellActors, {shape, shapeStyleClass, cellLengthsPx}, draw) {',
            'const roomStyle = cellLengthsStyle(cellLengthsPx);',
            'if (shape === CellShape.UNLIT) {',
            'this._shapeCell(cellActors, {shape, shapeStyleClass}, draw);',
            'setActorStyle(cellActors.cell, roomStyle);',
            'return;',
            '}',
            'setActorStyle(cellActors.cell, roomStyle);',
            'this._shapeCell(cellActors, {shape, shapeStyleClass}, draw);',
            '}',
        ],
        shapeCell: [
            '_shapeCell(cellActors, {shape, shapeStyleClass}, {mayFade, isLiveDraw}) {',
            'if (shape === cellActors.shape)', 'return;',
            'const lighting = waitingLightingOf({',
            'wasWaitingShown: cellActors.shape === CellShape.FILLED, isWaitingShown: shape === CellShape.FILLED,',
            'mayFade, isLiveDraw,',
            '});',
            'cellActors.shape = shape;',
            'cellActors.cell.style_class = cellStyleClassName(shapeStyleClass, lighting === FadeLighting.FADE_IN);',
            'this._followCellClickable(cellActors);',
            '}',
        ],
        cellClasses: [
            'function cellStyleClassName(shapeStyleClass, isFadingIn) {',
            'const cellStyleClass = `${CELL_STYLE_CLASS} ${shapeStyleClass}`;',
            'return isFadingIn ? `${cellStyleClass} ${WAITING_FADE_IN_STYLE_CLASS}` : cellStyleClass;',
            '}',
        ],
        visibility: false, allocationReads: [], pixelLiterals: false, unnamedLengths: [],
    });
});

test('cockpitCaptionPlate.js: each setter returns at once after destroy and on the value it has: a layout field by ' +
    'field, the lights by identity; a new layout sizes the plate at once, frozen or not; new lights are kept for the ' +
    'draw, with whether their change may fade (no fade unless told), and then refresh a hovered caption\'s tooltip',
    () =>
    assertEqual({
        returns: [
            ['setLayout({widthPx, heightPx, isLegendShort, countSlotWidthPx, cellHeightPx}) {', 2],
            ['setLights(lights, {mayFade = false} = {}) {', 1],
        ].map(([declaration, fromIndex]) => plateMethodStatements(declaration).slice(fromIndex, fromIndex + 2)),
        setLights: plateMethodStatements('setLights(lights, {mayFade = false} = {}) {'),
        sizedAtOnce: plateMethodStatements('setLayout({widthPx, heightPx, isLegendShort, countSlotWidthPx, ' +
            'cellHeightPx}) {').slice(4, 6),
        sameLayout: statementsOf(methodBody(codeOf(PLATE_SOURCE_FILE), 'function isSameLayout(')).slice(1, 2),
    }, {
        returns: [
            ['if (this._isDestroyed || isSameLayout(layout, this._layout))', 'return;'],
            ['if (this._isDestroyed || lights === this._lights)', 'return;'],
        ],
        setLights: [
            'setLights(lights, {mayFade = false} = {}) {', 'if (this._isDestroyed || lights === this._lights)',
            'return;',
            'this._lights = lights;', 'this._recordRender({mayFade});', 'this.refreshHoveredCaption();', '}',
        ],
        sizedAtOnce: ['this._layout = layout;', 'this.set_size(widthPx, heightPx);'],
        sameLayout: [
            'return otherLayout !== null && Object.keys(layout).every(fieldName => layout[fieldName] === ' +
                'otherLayout[fieldName]);',
        ],
    }));

test('cockpitCaptionPlate.js: frozen, the plate dims its content box by FROZEN_CONTENT_OPACITY and never its root; ' +
    'every change is recorded, and drawn when lib/tileRenderGate.js says: at once, live while unfrozen, with only ' +
    'new lights\' mayFade; and at the reveal, the frozen repaint or the mapping, never live and with no fade; a ' +
    'freeze first hides the tooltip of a caption hovered', () =>
    assertEqual({
        rootOpacity: /this\.opacity\b/.test(codeOf(PLATE_SOURCE_FILE)),
        mappedConnection: occurrenceCount(codeOf(PLATE_SOURCE_FILE),
            'this.connect(\'notify::mapped\', () => this._onMappedChanged());'),
        setFrozen: plateMethodStatements('setFrozen(isFrozen) {'),
        repaintFrozen: plateMethodStatements('repaintFrozen() {'),
        recordRender: plateMethodStatements('_recordRender({mayFade}) {'),
        onMappedChanged: plateMethodStatements('_onMappedChanged() {'),
        recordedBy: [
            plateMethodStatements('setLayout({widthPx, heightPx, isLegendShort, countSlotWidthPx, cellHeightPx}) {')
                .at(-2),
            plateMethodStatements('setLights(lights, {mayFade = false} = {}) {').at(-3),
        ],
        recordedAtConstruction: occurrenceCount(methodBody(codeOf(PLATE_SOURCE_FILE), '_init({'),
            'this._recordRender({mayFade: false});'),
        drawnAtOnce: statementsOf(codeOf(PLATE_SOURCE_FILE)).filter(statement =>
            statement.startsWith('const DRAWN_AT_ONCE')),
    }, {
        rootOpacity: false, mappedConnection: 1,
        setFrozen: [
            'setFrozen(isFrozen) {', 'if (this._isDestroyed || isFrozen === this._renderGate.isFrozen)', 'return;',
            'if (isFrozen)', 'this._captionHover.hide();',
            'this._contentBox.opacity = isFrozen ? FROZEN_CONTENT_OPACITY : OPAQUE_OPACITY;',
            'if (this._renderGate.frozenChanged(isFrozen, {isMapped: this.mapped}))', 'this._drawCells(DRAWN_AT_ONCE);',
            'if (!isFrozen)', 'this.refreshHoveredCaption();', '}',
        ],
        repaintFrozen: [
            'repaintFrozen() {',
            'if (!this._isDestroyed && this._renderGate.frozenRepaint({isMapped: this.mapped}))',
            'this._drawCells(DRAWN_AT_ONCE);', '}',
        ],
        recordRender: [
            '_recordRender({mayFade}) {', 'const isLiveDraw = !this._renderGate.isFrozen;',
            'if (this._renderGate.recorded({isMapped: this.mapped}))', 'this._drawCells({mayFade, isLiveDraw});', '}',
        ],
        onMappedChanged: [
            '_onMappedChanged() {', 'if (this._isDestroyed)', 'return;', 'if (!this.mapped)',
            'this._captionHover.forget();', 'if (this._renderGate.mapped({isMapped: this.mapped}))',
            'this._drawCells(DRAWN_AT_ONCE);', '}',
        ],
        recordedBy: ['this._recordRender({mayFade: false});', 'this._recordRender({mayFade});'],
        recordedAtConstruction: 1,
        drawnAtOnce: ['const DRAWN_AT_ONCE = Object.freeze({mayFade: false, isLiveDraw: false});'],
    }));

test('cockpitCaptionPlate.js: the plate\'s root takes no pointer; its cells alone take it, through an enter, a ' +
    'leave and a release each, and are made reactive only by setInteractive', () => {
    const plateCode = codeOf(PLATE_SOURCE_FILE);
    assertEqual({
        reactive: (plateCode.match(/reactive:\s*(\w+)/g) ?? []),
        events: [...plateCode.matchAll(/'((?:button|touch|enter|leave|motion|scroll)-[\w-]*event)'/g)]
            .map(([, eventName]) => eventName),
        reactiveSetOn: [...plateCode.matchAll(/(\S+)\.reactive\s*=/g)].map(([, target]) => target),
    }, {
        reactive: ['reactive: false'],
        events: ['enter-event', 'leave-event', 'button-release-event'], reactiveSetOn: ['cell'],
    });
});

/** The pin of the mark's fade's block, and the words its comment opens with. */
const MARK_FADE_BLOCK_NAME = 'the mark\'s fade';
const MARK_FADE_BLOCK_MARKER = 'Added with the mark\'s fade.';
/** One CSS rule, comments removed: its selector, then its declarations. */
const CSS_RULE_PATTERN = /([^{}]+)\{([^{}]*)\}/g;
/** The fade's own classes, as machineMark.js names them. */
const MARK_FADE_CLASS_NAMES = ['rp-machine-mark-before-fade', 'rp-machine-mark-fade-in'];

/**
 * Each rule of a stylesheet's text, comments removed: its selector, and its declarations one per line.
 *
 * @param {string} stylesheetText - The text.
 * @returns {Array<{selector: string, declarations: string[]}>} The rules, in order.
 */
function stylesheetRulesOf(stylesheetText) {
    const uncommentedText = stylesheetText.replace(CSS_COMMENT_PATTERN, '');
    return [...uncommentedText.matchAll(CSS_RULE_PATTERN)].map(([, selectorText, declarationText]) => ({
        selector: selectorText.trim(), declarations: statementsOf(declarationText),
    }));
}

test('stylesheet.css: the mark\'s fade\'s block opens with its comment after every rule of the plates block, and ' +
    'its rules select the fade\'s own classes: before the fade the ring\'s border and the disc\'s ground are ' +
    'transparent, and the fading class fades over lib/markFace.js FADE_IN_DURATION_MS', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const platesBlockEnd = STYLESHEET_BLOCK_PINS.find(({block}) => block === PLATES_BLOCK_NAME).length;
    assertEqual({
        isAfterPlates: stylesheet.indexOf(MARK_FADE_BLOCK_MARKER) > platesBlockEnd,
        rules: stylesheetRulesOf(pinnedBlockText(MARK_FADE_BLOCK_NAME)),
    }, {
        isAfterPlates: true,
        rules: [
            {selector: '.rp-machine-mark-ring.rp-machine-mark-before-fade',
                declarations: ['border-color: transparent;']},
            {selector: '.rp-machine-mark-disc.rp-machine-mark-before-fade',
                declarations: ['background-color: transparent;']},
            {selector: '.rp-machine-mark-fade-in', declarations: [`transition-duration: ${FADE_IN_DURATION_MS}ms;`]},
        ],
    });
});

test('stylesheet.css and machineMark.js: the mark\'s fading class and the waiting fades\' hold the stylesheet\'s ' +
    'only transitions, so nothing else the extension draws fades; machineMark.js names each of the mark\'s ' +
    'fade\'s classes once', () => {
    const transitionRules = stylesheetRulesOf(readExtensionFile(STYLESHEET_FILE))
        .map(({selector, declarations}) => ({
            selector, declarations: declarations.filter(declaration => TRANSITION_PROPERTY_PATTERN.test(declaration)),
        }))
        .filter(({declarations}) => declarations.length > 0);
    const markCode = codeOf('machineMark.js');
    assertEqual({
        transitionRules,
        namedOnce: MARK_FADE_CLASS_NAMES.map(className => occurrenceCount(markCode, `'${className}'`)),
    }, {
        transitionRules: [
            {selector: '.rp-machine-mark-fade-in', declarations: [`transition-duration: ${FADE_IN_DURATION_MS}ms;`]},
            {selector: '.rp-waiting-fade-in', declarations: [`transition-duration: ${FADE_IN_DURATION_MS}ms;`]},
        ],
        namedOnce: [1, 1],
    });
});

/**
 * Every Shell module that draws a part of the cockpit: the tiles' base, the five tiles with their own modules, and
 * the caption plate.
 */
const COCKPIT_PART_SOURCE_FILES = [
    TILE_BASE_SOURCE_FILE, HEAVIEST_TILE_SOURCE_FILE, CONNECTIONS_TILE_SOURCE_FILE, ...MONITOR_SOURCE_FILES,
    'sessionsTile.js', 'sessionsTileCells.js', 'sessionsTileColumns.js', 'sessionsTileRow.js', 'sessionsTileStrip.js',
    'checksTile.js', 'checksHourStrip.js', PLATE_SOURCE_FILE,
];

test('the cockpit\'s parts: no tile and no plate paints or picks itself (no paint or pick override in their code), ' +
    'so each is drawn only through the texture its own root asks for', () =>
    assertEqual({
        overridingFiles: COCKPIT_PART_SOURCE_FILES.filter(fileName => /vfunc_(?:paint|pick)/.test(codeOf(fileName))),
        filesRead: COCKPIT_PART_SOURCE_FILES.filter(fileName => codeOf(fileName).length > 0).length,
    }, {overridingFiles: [], filesRead: COCKPIT_PART_SOURCE_FILES.length}));

test('the cockpit\'s parts: no icon name is written out in their code (no -symbolic literal): a state\'s comes ' +
    'from lib/cockpitFormat.js stateIconName and a link\'s from its link, each one of COCKPIT_ICON_NAMES', () => {
    const stateIconUsers = ['sessionsTile.js', 'lib/sessionsTileContent.js'];
    assertEqual({
        filesWithAnIconLiteral: [...COCKPIT_PART_SOURCE_FILES, LAYER_SOURCE_FILE]
            .filter(fileName => codeOf(fileName).includes(SYMBOLIC_SUFFIX)),
        stateIconsThroughTheFormat: stateIconUsers.map(fileName =>
            occurrenceCount(codeOf(fileName), 'stateIconName(') > 0),
        linkIconAssigned: occurrenceCount(codeOf(CONNECTIONS_TILE_SOURCE_FILE), 'slot.icon.icon_name = link.iconName;'),
        rowMarkAssigned: occurrenceCount(codeOf('sessionsTileRow.js'), 'this._mark.icon_name = content.iconName;'),
    }, {filesWithAnIconLiteral: [], stateIconsThroughTheFormat: [true, true], linkIconAssigned: 1, rowMarkAssigned: 1});
});
