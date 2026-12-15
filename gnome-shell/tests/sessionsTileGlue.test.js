// The Sessions tile's shell modules (sessionsTile.js, sessionsTileColumns.js, sessionsTileRow.js, sessionsTileStrip.js
// and sessionsTileCells.js), which the layer and the dropdown draw, and their stylesheet block, read as text: they
// import St, which plain gjs cannot load.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {SESSION_CELL_NO_ROOM_PX} from '../extensions/resource-pulse@zvibaratz.github.io/lib/drawingConstants.js';
import {SESSION_GROUP_ORDER} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionOrder.js';

const EXTENSION_DIRECTORY_URI =
    GLib.uri_resolve_relative(import.meta.url, '../extensions/resource-pulse@zvibaratz.github.io/', GLib.UriFlags.NONE);
const [EXTENSION_DIRECTORY_PATH] = GLib.filename_from_uri(EXTENSION_DIRECTORY_URI);
const STYLESHEET_FILE = 'stylesheet.css';
const TILE_SOURCE_FILE = 'sessionsTile.js';
const COLUMNS_SOURCE_FILE = 'sessionsTileColumns.js';
const ROW_SOURCE_FILE = 'sessionsTileRow.js';
const STRIP_SOURCE_FILE = 'sessionsTileStrip.js';
const CELLS_SOURCE_FILE = 'sessionsTileCells.js';
const SOURCE_FILES = [TILE_SOURCE_FILE, COLUMNS_SOURCE_FILE, ROW_SOURCE_FILE, STRIP_SOURCE_FILE, CELLS_SOURCE_FILE];
/** The tiles' base, whose width readers every tile reads a width through, and the other tile that reads one. */
const BASE_SOURCE_FILE = 'cockpitTileBase.js';
const CONNECTIONS_SOURCE_FILE = 'connectionsTile.js';
const SESSIONS_BLOCK_MARKER = 'Added with the Sessions tile.';
/** The "+N more" menus' block, which lights a group's "+N more" line where it opens a menu. */
const MORE_MENUS_BLOCK_MARKER = 'Added with the "+N more" menus.';
const TEXT_BLOCK_MARKER = 'Added with the cockpit\'s text sizes.';
/** The opening of a later block's comment, which ends this one. */
const BLOCK_OPENING = '/* Added with ';
const COMMENT_OPENING = '/*';
const CSS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\//g;
const JS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
/** A class a CSS selector names, without its dot. */
const SELECTOR_CLASS_PATTERN = /\.([A-Za-z_-][\w-]*)/g;
/** A class of the tile's own, wherever the code names it. */
const SESSIONS_OWN_CLASS_PATTERN = /\brp-sessions-[\w-]*\w/g;
/** A state mark's class, which the code writes once for every state. */
const STATE_MARK_CLASS_TEMPLATE = 'rp-sessions-mark-${';
const STATE_MARK_CLASS_PREFIX = 'rp-sessions-mark-';
/** A static import's specifier. */
const IMPORT_SPECIFIER_PATTERN = /^import\s[^;]*?from\s+'([^']+)';/gm;
/** What a shell module of the tile may import: the Shell's libraries St draws with, and modules of its own. */
const ALLOWED_IMPORT_PATTERN =
    /^(?:gi:\/\/(?:Clutter|GObject|Pango|St)|\.\/(?:cockpitTileBase|sessionsTile\w*)\.js|\.\/lib\/\w+\.js)$/;
const CONSTANTS_IMPORT = './lib/constants.js';
/** A statement that makes an actor or puts one in the tree. */
const ACTOR_BUILDING_PATTERN =
    /new St\.|new Clutter\.Actor\(|new SessionsTileRow\(|\.add_child\(|\.insert_child_\w*\(|\._addTitleActor\(/;
/**
 * A top-level function's or a method's declaration, as it starts its line at the file's or the class's indent and
 * opens its body at the line's end; a call at that indent inside a function opens none.
 */
const DECLARATION_LINE_PATTERN = /^(?: {4})?(?:export )?(?:function )?([_A-Za-z]\w*)\(.*\) \{$/;
/** Words that start a line the way a declaration does, but are not one. */
const NOT_A_DECLARATION_PATTERN = /^\s*(?:if|for|while|switch|return)\b/;
/** Where the tile may make an actor: its constructors, its builders, and the slot growing they call. */
const ACTOR_BUILDING_FUNCTION_PATTERN = /^(?:_init|constructor|_build\w*|_add(?:Row|Slot)|new\w+)$/;
/**
 * A call of one of the tile's own builders, or of the column slots' or the rows' growing, which only a builder, a
 * placement or the one record step that grows the rows may make.
 */
const BUILDER_CALL_PATTERN = /\.(?:_addRow|_addSlot|ensure(?:ColumnSlots|Rows)For|_build\w*)\(|\bnew[A-Z]\w*\(/;
/** Where a builder may be called: where an actor may be made, a placement, and the slots' and rows' growing itself. */
const BUILDER_CALLING_FUNCTION_PATTERN =
    /^(?:_init|constructor|_build\w*|_add(?:Row|Slot)|new\w+|setLayout|ensure(?:ColumnSlots|Rows)For)$/;
/** The one record step that builds rows: an update, as it records a render that lists more than there are rows. */
const ROW_GROWING_RECORD_STEP = 'update';
/**
 * That step's statements: the rows built for the sessions, then its render recorded, told whether its draw is live,
 * which it never is for a source the cockpit's pacing held while the cockpit was unseen.
 */
const ROW_GROWING_RECORD_STATEMENTS = [
    'this._drawnSessions = sessions;',
    'this._buildRowsListedBy(sessions);',
    'this._renderUnlessFrozen(({isLiveDraw}) =>',
    'this._renderSessions(sessions, {isLiveDraw: isLiveDraw && !wasHeld}));',
];
/** A placement's last statements: the rows its latest sessions list built, then the latest render recorded again. */
const PLACEMENT_RECORD_STATEMENTS = ['this._buildRowsListedBy(this._drawnSessions);', 'this._redrawLatestRender();'];
/** The rows' growing (sessionsTileColumns.js ensureRowsFor): how many to build, from the rows, sessions and bound. */
const ROW_GROWING_STATEMENTS = [
    'const newRowCount = rowsToBuildCount({builtRowCount: this._rows.length, listedRowCount, mostRowCount});',
    'for (let builtCount = 0; builtCount < newRowCount; builtCount++)',
    'this._addRow();',
];
/** Where a row is made: _addRow's one call. */
const ROW_BUILDING_CALL_PATTERN = /\._addRow\(/;
/** A render that puts an actor in the tree, which the builder scan must catch. */
const RENDER_BUILDING_SOURCE = '    _renderSessions(sessions) {\n        this._box.add_child(new St.Label());\n    }\n';
/** A render that makes a plain Clutter actor, which the builder scan must catch too. */
const RENDER_MAKING_PLAIN_ACTOR_SOURCE =
    '    _renderSessions(sessions) {\n        this._spareArea = new Clutter.Actor();\n    }\n';
/** A render that grows the slots and the rows, which the builder-call scan must catch. */
const RENDER_GROWING_SOURCE =
    '    _placeColumns(rowsByState) {\n        this._columns.ensureColumnSlotsFor(2);\n' +
    '        this._columns.ensureRowsFor({listedRowCount: 2, mostRowCount: 2});\n' +
    '        this._columns._addRow();\n    }\n';
/** A builder with a call at the class's indent before its building line, which the scan must not take for a method. */
const BUILDER_WITH_CALL_SOURCE =
    'function newStateCount(state) {\n    showCell(box, false, STYLE);\n    box.add_child(new St.Icon());\n}\n';
/** Calls that move an actor to another parent or reorder a parent's children. */
const REPARENTING_PATTERN =
    /\.remove_child\(|\.insert_child_(?:above|below)\(|set_child_(?:at_index|above_sibling|below_sibling)\(/g;
/** The columns' area as the constructor makes it: the one statement that sets it. */
const AREA_STATEMENT_PATTERN = /^this\.actor = new /;
/** A selector of the pseudo classes St gives a parent's first and last shown children (and their CSS kin). */
const CHILD_POSITION_PSEUDO_CLASS_PATTERN = /:(?:first|last|only|nth|nth-last)-child\b|:(?:first|last|only)-of-type\b/;
/** A rule that selects a slot by its place among its siblings, which the stylesheet scan must catch. */
const CHILD_POSITION_RULE_SOURCE = '.rp-sessions-row:last-child { border-radius: 0; }';
/** Declarations a pixel length could be written in, other than through the code's constants. */
const LENGTH_DECLARATION_PATTERN = /(?:^|[\s{;])(?:font-size|padding[\w-]*|margin[\w-]*|spacing|width|height)\s*:/;
const OPACITY_PROPERTY_PATTERN = /(?:^|[\s{;])opacity\s*:/;
const TRANSITION_PROPERTY_PATTERN = /(?:^|[\s{;])transition[\w-]*\s*:/;
const PIXEL_LITERAL_PATTERN = /\d\s*px/;
/** A colour written out: a hex colour or an rgb()/rgba() call. */
const COLOUR_LITERAL_PATTERN = /#[\da-fA-F]{3,8}\b|rgba?\(/;
/** A call that sets an actor's place or size directly, not through an inline style. */
const GEOMETRY_CALL_PATTERN = /\.set_(?:size|position|width|height)\(/;
/** Where the tile may set a place directly: a slot's, a row's and the area's in the columns' fixed layout. */
const PLACING_FUNCTION_NAMES = [[], ['showSlotAt', 'setAreaSize'], ['setPlace'], [], []];
/** An actor shown or hidden by visibility: through the base's helper, by assigning it, or by Clutter's calls. */
const VISIBILITY_SWITCH_PATTERN =
    /setActorVisible\(([^,]+),|([\w.]+)\.(?:visible = |set_visible\(|hide\(\)|show\(\)|hide_all\(\)|show_all\(\))/g;
/** An actor shown or hidden by opacity: through the base's helper, or as a cell (sessionsTileCells.js). */
const OPACITY_SWITCH_PATTERN = /(?:setActorOpaque|showCell)\(([^,]+),/g;
/** A leaf switched by visibility, which the visibility scan must catch. */
const LEAF_BY_VISIBILITY_SOURCE = 'setActorVisible(this._contextTag, contextTag !== null);\n' +
    'this._mark.visible = false;\nthis._age.hide();\nthis._memory.set_visible(false);\nthis._name.show();';
/** A text or a style set other than through the base's helpers: assigned, or through St's and Clutter's setters. */
const TEXT_OR_STYLE_SETTING_PATTERN = /\.(?:text|style) = |\.set_(?:text|style|markup)\(/;
/** Text and style settings the scan must catch. */
const TEXT_OR_STYLE_SETTING_SOURCES =
    ['label.text = \'a\';', 'label.set_text(\'a\');', 'box.set_style(STYLE);', 'label.clutter_text.set_markup(m);'];
/** A box's spacing, which it would put before an absent cell too. */
const SPACING_STYLE_TEXT = 'pixelLengthStyle(\'spacing\'';
/** A use of the shared tooltip itself: naming it, showing it or hiding it. */
const TOOLTIP_USE_PATTERN = /\b_tooltip\b|\.showFor\(/;
/** The base's call for a shown row whose place changes, as the tile hands it to its columns. */
const MOVED_ROW_CALL = 'hideTooltipIfHovered: hoverRow => this._hideTooltipIfHovered(hoverRow),';
/** A public method's declaration in a class: at the class's indent, a name not starting with an underscore. */
const PUBLIC_METHOD_LINE_PATTERN = /^ {4}([a-z]\w*)\(.*\) \{$/;
/** The base's guard, which a public method opens with: after destroy it does nothing. */
const DESTROYED_GUARD_STATEMENTS = ['if (this._isDestroyed)', 'return;'];
/** The same guard in a method that answers: after destroy it answers null. */
const DESTROYED_ANSWER_GUARD_STATEMENTS = ['if (this._isDestroyed)', 'return null;'];
/** A public method without the guard, which the guard scan must catch. */
const UNGUARDED_METHOD_SOURCE = '    setLayout({widthPx}) {\n        this.setTileSize(widthPx, widthPx);\n    }\n';
/** A placement that takes a side padding, which the tile takes once, at construction. */
const SET_LAYOUT_SIDE_PADDING_PATTERN = /setLayout\(\{[^}]*\bsidePaddingPx\b/;
/** A size read from an actor, which a repaint must not ask for. */
const ACTOR_SIZE_READ_PATTERN = /allocation|get_width|get_height|get_size|\.width\b|\.height\b/;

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
 * The body of a function or method: from its declaration line to the first line that closes it at the declaration's
 * own indent, comments removed.
 *
 * @param {string} sourceText - The file's text.
 * @param {string} declarationLine - The declaration as it starts its line, for example 'update(sessions) {'.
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
 * The statements of a body, one per line, trimmed, blank lines left out.
 *
 * @param {string} bodyText - What methodBody returned.
 * @returns {string[]} Its lines.
 */
function statementsOf(bodyText) {
    return bodyText.split('\n').map(line => line.trim()).filter(line => line !== '');
}

/**
 * One block of the stylesheet, from the opening comment that holds its marker to the next block's or the file's end,
 * comments removed.
 *
 * @param {string} blockMarker - The words its opening comment starts with.
 * @returns {string} Its rules.
 */
function stylesheetBlockText(blockMarker) {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    // From the opening of the comment that holds the marker, so that the whole comment is removed.
    const blockStart = stylesheet.lastIndexOf(COMMENT_OPENING, stylesheet.indexOf(blockMarker));
    const nextBlockStart = stylesheet.indexOf(BLOCK_OPENING, blockStart + BLOCK_OPENING.length);
    const blockEnd = nextBlockStart < 0 ? stylesheet.length : nextBlockStart;
    return stylesheet.slice(blockStart, blockEnd).replace(CSS_COMMENT_PATTERN, '');
}

/**
 * The Sessions tile's block of the stylesheet, comments removed.
 *
 * @returns {string} Its rules.
 */
function sessionsBlockText() {
    return stylesheetBlockText(SESSIONS_BLOCK_MARKER);
}

/**
 * The names of the functions and methods of a source that hold a line a pattern matches: for each such line, the
 * nearest declaration above it at the file's or the class's indent.
 *
 * @param {string} codeText - The source, comments removed.
 * @param {RegExp} linePattern - What a line is looked for with.
 * @returns {string[]} The names, each once, in order.
 */
function functionNamesWithLine(codeText, linePattern) {
    const names = new Set();
    let currentName = null;
    for (const line of codeText.split('\n')) {
        const declaration = line.match(DECLARATION_LINE_PATTERN);
        if (declaration !== null && !NOT_A_DECLARATION_PATTERN.test(line))
            currentName = declaration[1];
        if (linePattern.test(line))
            names.add(currentName);
    }
    return [...names];
}

/**
 * The names of a class's public methods: each declared at the class's indent with a name not starting with an
 * underscore.
 *
 * @param {string} sourceText - The source.
 * @returns {string[]} The names, in order.
 */
function publicMethodNames(sourceText) {
    return sourceText.replace(JS_COMMENT_PATTERN, '').split('\n')
        .filter(line => !NOT_A_DECLARATION_PATTERN.test(line))
        .map(line => line.match(PUBLIC_METHOD_LINE_PATTERN)?.[1])
        .filter(name => name !== undefined);
}

/**
 * The public methods of a class that do not open with the base's guard against a call after destroy.
 *
 * @param {string} sourceText - The source.
 * @returns {string[]} Their names, in order.
 */
function unguardedPublicMethods(sourceText) {
    const guardTexts = [DESTROYED_GUARD_STATEMENTS, DESTROYED_ANSWER_GUARD_STATEMENTS].map(JSON.stringify);
    return publicMethodNames(sourceText).filter(name =>
        !guardTexts.includes(JSON.stringify(statementsOf(methodBody(sourceText, `${name}(`)).slice(1, 3))));
}

/**
 * The tile's own classes its code names: each written out, and a state mark's for every state where the code
 * writes it from the state.
 *
 * @returns {string[]} The classes, each once, sorted.
 */
function classesNamedInCode() {
    const classes = new Set();
    for (const fileName of SOURCE_FILES) {
        const code = codeOf(fileName);
        const withoutTemplates = code.split(STATE_MARK_CLASS_TEMPLATE).join('');
        for (const [className] of withoutTemplates.matchAll(SESSIONS_OWN_CLASS_PATTERN))
            classes.add(className);
        if (code.includes(STATE_MARK_CLASS_TEMPLATE))
            SESSION_GROUP_ORDER.forEach(state => classes.add(`${STATE_MARK_CLASS_PREFIX}${state}`));
    }
    return [...classes].sort();
}

test('the Sessions tile\'s modules import only Clutter, GObject, Pango and St and modules of the extension\'s own, ' +
    'no Shell module, and no lib/constants.js', () =>
    assertEqual(SOURCE_FILES.map(fileName => [...readExtensionFile(fileName).matchAll(IMPORT_SPECIFIER_PATTERN)]
        .map(([, specifier]) => specifier)
        .filter(specifier => !ALLOWED_IMPORT_PATTERN.test(specifier) || specifier === CONSTANTS_IMPORT)),
    [[], [], [], [], []]));

test('the Sessions tile: built once: every actor is made and put in the tree in a constructor or a builder, every ' +
    'builder is called only from one of those, a placement, or the one record step that grows the rows (an update, ' +
    'before it records its render), and a row is made in one place alone, the rows\' growing by rowsToBuildCount; ' +
    'nothing in its modules destroys an actor', () =>
    assertEqual({
        outsideBuilders: SOURCE_FILES.map(fileName => functionNamesWithLine(codeOf(fileName), ACTOR_BUILDING_PATTERN)
            .filter(name => !ACTOR_BUILDING_FUNCTION_PATTERN.test(name ?? ''))),
        buildersCalledOutside: SOURCE_FILES.map(fileName => functionNamesWithLine(codeOf(fileName),
            BUILDER_CALL_PATTERN).filter(name => !BUILDER_CALLING_FUNCTION_PATTERN.test(name ?? ''))),
        recordStep: statementsOf(methodBody(readExtensionFile(TILE_SOURCE_FILE), `${ROW_GROWING_RECORD_STEP}(`))
            .slice(-1 - ROW_GROWING_RECORD_STATEMENTS.length, -1),
        rowGrowing: statementsOf(methodBody(readExtensionFile(COLUMNS_SOURCE_FILE), 'ensureRowsFor({'))
            .slice(1, 1 + ROW_GROWING_STATEMENTS.length),
        rowBuilders: SOURCE_FILES.map(fileName => functionNamesWithLine(codeOf(fileName), ROW_BUILDING_CALL_PATTERN)),
        rowsBuiltOnce: SOURCE_FILES.reduce((count, fileName) => count + occurrenceCount(codeOf(fileName), '._addRow('),
            0),
        destroyCalls: SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), '.destroy(')),
        scanCatchesARender: functionNamesWithLine(RENDER_BUILDING_SOURCE, ACTOR_BUILDING_PATTERN),
        scanCatchesAGrowingRender: functionNamesWithLine(RENDER_GROWING_SOURCE, BUILDER_CALL_PATTERN),
        scanKeepsTheBuilder: functionNamesWithLine(BUILDER_WITH_CALL_SOURCE, ACTOR_BUILDING_PATTERN),
        scanCatchesAPlainActor: functionNamesWithLine(RENDER_MAKING_PLAIN_ACTOR_SOURCE, ACTOR_BUILDING_PATTERN),
    }, {
        outsideBuilders: [[], [], [], [], []], buildersCalledOutside: [[ROW_GROWING_RECORD_STEP], [], [], [], []],
        recordStep: ROW_GROWING_RECORD_STATEMENTS, rowGrowing: ROW_GROWING_STATEMENTS,
        rowBuilders: [[], ['ensureRowsFor'], [], [], []], rowsBuiltOnce: 1, destroyCalls: [0, 0, 0, 0, 0],
        scanCatchesARender: ['_renderSessions'], scanCatchesAGrowingRender: ['_placeColumns'],
        scanKeepsTheBuilder: ['newStateCount'], scanCatchesAPlainActor: ['_renderSessions'],
    }));

test('sessionsTile.js: a placement builds its columns\' slots, keeps the bound on what the flow can list with the ' +
    'same figures the flow is handed at every render, builds the rows its latest sessions list, and records the ' +
    'latest render again; the rows built for a render count what the flow lists with those figures and that bound, ' +
    'and a draw builds none; the tile builds no row with itself', () => {
    const tileSource = readExtensionFile(TILE_SOURCE_FILE);
    const setLayoutBody = methodBody(tileSource, 'setLayout({');
    const buildRowsBody = methodBody(tileSource, '_buildRowsListedBy(');
    assertEqual({
        flowTile: occurrenceCount(setLayoutBody, 'const flowTile = {columnCount, tileHeightPx: heightPx, lengths};'),
        keepsTheBound: occurrenceCount(setLayoutBody, 'const mostRowCount = mostSessionsATileLists(flowTile);'),
        growsColumns: occurrenceCount(setLayoutBody, 'this._columns.ensureColumnSlotsFor(columnCount);'),
        recordsAgain: statementsOf(setLayoutBody).slice(-1 - PLACEMENT_RECORD_STATEMENTS.length, -1),
        countsWithThePlacement: [
            'const {flowTile, mostRowCount} = this._placement;',
            'const listedRowCount = sessionCount - unlistedSessionCount({...flowTile, sessionCountByState});',
            'this._columns.ensureRowsFor({listedRowCount, mostRowCount});',
        ].map(statement => occurrenceCount(buildRowsBody, statement)),
        drawBuilds: ['._addRow(', '.ensureRowsFor(', 'rowsToBuildCount('].map(needle =>
            occurrenceCount(methodBody(readExtensionFile(COLUMNS_SOURCE_FILE), '_showRows('), needle)),
        buildsInInit: statementsOf(methodBody(tileSource, '_init({')).filter(statement =>
            /ensure\w*For|_addRow|_buildRows|firstRowCount/.test(statement)),
    }, {
        flowTile: 1, keepsTheBound: 1, growsColumns: 1, recordsAgain: PLACEMENT_RECORD_STATEMENTS,
        countsWithThePlacement: [1, 1, 1], drawBuilds: [0, 0, 0], buildsInInit: [],
    });
});

test('sessionsTileStrip.js: a strip asks for a repaint only when its history changed or as it comes back from ' +
    'absent (St repaints it at a restyle too), paints nothing at no width, and its paint reads only its own ' +
    'surface\'s size: no allocation is asked for during a repaint', () => {
    const stripSource = readExtensionFile(STRIP_SOURCE_FILE);
    const paintBody = methodBody(stripSource, 'function paintSessionStrip(');
    assertEqual({
        repaintCalls: SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), 'queue_repaint()')),
        guardedRepaint: statementsOf(methodBody(stripSource, 'export function showStripHistory(')).slice(1, 4),
        noRoomPaints: statementsOf(paintBody).slice(2, 4),
        surfaceSizeReads: occurrenceCount(paintBody, '.get_surface_size()'),
        otherSizeReads: ACTOR_SIZE_READ_PATTERN.test(paintBody),
        allocationBoxCalls: SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), 'get_allocation_box')),
        disposes: occurrenceCount(paintBody, 'cr.$dispose();'),
    }, {
        repaintCalls: [0, 0, 0, 1, 0], guardedRepaint: [
            'setStripPresent(strip, stateHistory !== null);',
            'if (stateHistory === null || strip.drawnHistory === stateHistory)', 'return;'],
        noRoomPaints: ['if (surfaceWidthPx === 0 || surfaceHeightPx === 0)', 'return;'],
        surfaceSizeReads: 1, otherSizeReads: false, allocationBoxCalls: [0, 0, 0, 0, 0], disposes: 1,
    });
});

test('the Sessions tile: a slot is shown and hidden by visibility, whole; a cell inside one (the wait edge, the ' +
    'context tag, the strip, the strip axis, the header\'s title word, count, state counts and memory) by opacity, ' +
    'left visible, ' +
    'since a leaf shown or hidden by visibility draws the tile a second frame; an absent cell has no gap and no ' +
    'width, in boxes that set no spacing; and a strip coming back is painted again', () => {
    const switchedTargets = (pattern, codeText) =>
        [...new Set([...codeText.matchAll(pattern)].map(match => match[1] ?? match[2]))].sort();
    const cellsCode = codeOf(CELLS_SOURCE_FILE);
    assertEqual({
        byVisibility: SOURCE_FILES.map(fileName => switchedTargets(VISIBILITY_SWITCH_PATTERN, codeOf(fileName))),
        builtHidden: SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), 'visible: false')),
        byOpacity: SOURCE_FILES.map(fileName => switchedTargets(OPACITY_SWITCH_PATTERN, codeOf(fileName))),
        spacing: SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), SPACING_STYLE_TEXT)),
        absentLengths: ['pixelLengthStyle(\'margin-left\', SESSION_CELL_NO_ROOM_PX)',
            'pixelLengthStyle(\'width\', SESSION_CELL_NO_ROOM_PX)'].map(text => occurrenceCount(cellsCode, text)),
        noRoomPx: SESSION_CELL_NO_ROOM_PX,
        showCell: statementsOf(methodBody(readExtensionFile(CELLS_SOURCE_FILE),
            'export function showCell(')).slice(1, -1),
        stripComesBack: statementsOf(methodBody(readExtensionFile(STRIP_SOURCE_FILE),
            'function setStripPresent(')).slice(-3, -1),
        scanSeesOne: switchedTargets(VISIBILITY_SWITCH_PATTERN, LEAF_BY_VISIBILITY_SOURCE),
    }, {
        byVisibility: [[], ['actor', 'slot.actor'], [], [], []],
        builtHidden: [0, 0, 1, 0, 0],
        byOpacity: [
            ['box', 'this._countLabel', 'this._stateCountsBox', 'this._titleLabel', 'this._totalMemoryLabel'],
            ['labelsRow.stripAxis', 'stripAxis'], ['this._contextTag', 'this._waitEdge'], ['area', 'strip.area'],
            ['cell'],
        ],
        spacing: [0, 0, 0, 0, 0],
        absentLengths: [1, 1],
        noRoomPx: 0,
        showCell: [
            'setActorStyle(cell, isPresent ? presentStyle : ABSENT_CELL_STYLE);', 'setActorOpaque(cell, isPresent);',
        ],
        stripComesBack: ['if (isPresent)', 'strip.drawnHistory = null;'],
        scanSeesOne: ['this._age', 'this._contextTag', 'this._mark', 'this._memory', 'this._name'],
    });
});

test('the Sessions tile: no actor moves to another parent and no parent reorders its children: every slot is placed ' +
    'by position, and the header is the tile\'s title, added once through the base\'s _addTitleActor', () =>
    assertEqual({
        reparenting: SOURCE_FILES.map(fileName => codeOf(fileName).match(REPARENTING_PATTERN) ?? []),
        headerAdded: occurrenceCount(methodBody(readExtensionFile(TILE_SOURCE_FILE), '_buildHeader() {'),
            'this._addTitleActor(this._header);'),
        titlesAdded: SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), '._addTitle')),
        inserts: SOURCE_FILES.map(fileName => occurrenceCount(codeOf(fileName), '.insert_child_at_index(')),
    }, {reparenting: [[], [], [], [], []], headerAdded: 1, titlesAdded: [1, 0, 0, 0, 0], inserts: [0, 0, 0, 0, 0]}));

test('stylesheet.css and the Sessions tile: every class of the tile\'s own its code names is selected in its block ' +
    'or, among the tile\'s own, in the "+N more" menus\' (a "+N more" line that opens one), and every class those ' +
    'select is one the code names', () => {
    const namedInCode = classesNamedInCode();
    // The "+N more" menus' block styles the Connections tile's "+N more" and the menu's rows too, which are not the
    // tile's.
    const tileOwnInMoreMenusBlock =
        stylesheetBlockText(MORE_MENUS_BLOCK_MARKER).match(SESSIONS_OWN_CLASS_PATTERN) ?? [];
    const selectedInBlock = [...new Set([
        ...[...sessionsBlockText().matchAll(SELECTOR_CLASS_PATTERN)].map(([, className]) => className),
        ...tileOwnInMoreMenusBlock,
    ])].sort();
    assertEqual({selectedInBlock, isMany: selectedInBlock.length > 20}, {selectedInBlock: namedInCode, isMany: true});
});

test('stylesheet.css: the Sessions tile\'s block opens with its comment after the text block, and declares no ' +
    'length that enters a sum (no font size, padding, margin, spacing, width or height), no opacity and no ' +
    'transition: sizes are the text block\'s classes, lengths are constants', () => {
    const stylesheet = readExtensionFile(STYLESHEET_FILE);
    const blockText = sessionsBlockText();
    assertEqual({
        isAfterTextBlock: stylesheet.indexOf(SESSIONS_BLOCK_MARKER) > stylesheet.indexOf(TEXT_BLOCK_MARKER),
        lengths: LENGTH_DECLARATION_PATTERN.test(blockText),
        opacity: OPACITY_PROPERTY_PATTERN.test(blockText),
        transition: TRANSITION_PROPERTY_PATTERN.test(blockText),
        guardsSeeOne: [' padding-left: 1px;', '{height:2px', ' transition-duration: 1ms;'].map(text =>
            LENGTH_DECLARATION_PATTERN.test(text) || TRANSITION_PROPERTY_PATTERN.test(text)),
    }, {isAfterTextBlock: true, lengths: false, opacity: false, transition: false, guardsSeeOne: [true, true, true]});
});

test('the Sessions tile: no colour and no pixel length is written out in its code: the strip\'s inks and every ' +
    'length are named constants', () =>
    assertEqual({
        colours: SOURCE_FILES.map(fileName => COLOUR_LITERAL_PATTERN.test(codeOf(fileName))),
        pixels: SOURCE_FILES.map(fileName => PIXEL_LITERAL_PATTERN.test(codeOf(fileName))),
        guardsSeeOne: [COLOUR_LITERAL_PATTERN.test('#f0b429'), PIXEL_LITERAL_PATTERN.test('3px')],
    }, {
        colours: [false, false, false, false, false], pixels: [false, false, false, false, false],
        guardsSeeOne: [true, true],
    }));

test('the Sessions tile: a text and a style are set only through the base\'s helpers, which set them only when ' +
    'they changed: never assigned, nor through St\'s or Clutter\'s setters', () =>
    assertEqual({
        setOutsideHelpers: SOURCE_FILES.map(fileName => TEXT_OR_STYLE_SETTING_PATTERN.test(codeOf(fileName))),
        scanSeesEach: TEXT_OR_STYLE_SETTING_SOURCES.map(source => TEXT_OR_STYLE_SETTING_PATTERN.test(source)),
    }, {setOutsideHelpers: [false, false, false, false, false], scanSeesEach: [true, true, true, true]}));

test('the Sessions tile: rows are hover rows of the tile, built non-reactive with track_hover; a click activates ' +
    'the row\'s session through the base\'s onRowActivated, with the session\'s id', () => {
    const rowConstructor = methodBody(readExtensionFile(ROW_SOURCE_FILE), 'constructor() {');
    const tileInit = methodBody(readExtensionFile(TILE_SOURCE_FILE), '_init({');
    const columnsSource = readExtensionFile(COLUMNS_SOURCE_FILE);
    assertEqual({
        trackHover: occurrenceCount(rowConstructor, 'track_hover: true,'),
        builtNonReactive: occurrenceCount(rowConstructor, 'reactive: false,'),
        activation: occurrenceCount(tileInit, 'onRowActivated: onSessionActivated,'),
        joinsTheTile: occurrenceCount(methodBody(columnsSource, '_addRow() {'),
            'row.hoverRow = this._tile.addHoverRow(row.actor);'),
        clickId: occurrenceCount(methodBody(columnsSource, '_showRow('),
            'this._tile.showHoverRow(row.hoverRow, content.tooltipLines, content.id);'),
    }, {trackHover: 1, builtNonReactive: 1, activation: 1, joinsTheTile: 1, clickId: 1});
});

test('sessionsTile.js: an update, a stale line and a placement go through the base\'s recorded render, so a covered ' +
    'tile only records them; an update and a stale line first record what the tile draws (its sessions, or none), ' +
    'whose counts a caller that sizes the tile to its list reads, and an update builds the rows it lists before it ' +
    'records its render; an update\'s render is told whether its draw is live, never where the cockpit\'s pacing ' +
    'held its source while the cockpit was unseen; and a stale line or "no data" is no state of the source', () => {
    const tileSource = readExtensionFile(TILE_SOURCE_FILE);
    assertEqual({
        update: statementsOf(methodBody(tileSource, 'update(sessions, {wasHeld = false} = {}) {')).slice(3, -1),
        showNoData: statementsOf(methodBody(tileSource, 'showNoData(text) {')).slice(3, -1),
        placementRecorded: occurrenceCount(methodBody(tileSource, 'setLayout({'), 'this._redrawLatestRender();'),
    }, {
        update: ROW_GROWING_RECORD_STATEMENTS,
        showNoData: [
            'this._drawnSessions = null;',
            'this._renderUnlessFrozen(() => this._renderShortState({lineText: text, isCountShown: false},',
            '{isSourceState: false}));',
        ],
        placementRecorded: 1,
    });
});

test('sessionsTile.js: after destroy every public call does nothing: each public method opens with the base\'s ' +
    'guard (one that answers, answering null); and the tile records "no data" as it is built, so a tile covered ' +
    'before its first update draws it as it is first mapped', () => {
    const tileSource = readExtensionFile(TILE_SOURCE_FILE);
    assertEqual({
        publicNames: publicMethodNames(tileSource),
        unguarded: unguardedPublicMethods(tileSource),
        recordedAtConstruction: statementsOf(methodBody(tileSource, '_init({')).at(-2),
        scanSeesOne: unguardedPublicMethods(UNGUARDED_METHOD_SOURCE),
    }, {
        publicNames: ['setLayout', 'update', 'drawnSessionCountByState', 'showNoData'], unguarded: [],
        recordedAtConstruction: 'this.update(null);', scanSeesOne: ['setLayout'],
    });
});

test('sessionsTileColumns.js: the area is a plain Clutter actor, not an St widget, so St gives no slot or row ' +
    ':first-child or :last-child as the slots around it show and hide: that restyle, St\'s own a moment after a ' +
    'draw, would end a waiting row\'s fade at once', () =>
    assertEqual(statementsOf(methodBody(readExtensionFile(COLUMNS_SOURCE_FILE), 'constructor({'))
        .filter(statement => AREA_STATEMENT_PATTERN.test(statement)), ['this.actor = new Clutter.Actor({']));

test('stylesheet.css: no rule of the extension\'s stylesheet selects a widget by its place among its siblings ' +
    '(:first-child, :last-child and their kin), so which of a parent\'s children St counts first or last changes no ' +
    'look', () =>
    assertEqual({
        selectors: readExtensionFile(STYLESHEET_FILE).replace(CSS_COMMENT_PATTERN, '').split('\n')
            .filter(line => CHILD_POSITION_PSEUDO_CLASS_PATTERN.test(line)),
        scanSeesOne: CHILD_POSITION_PSEUDO_CLASS_PATTERN.test(CHILD_POSITION_RULE_SOURCE),
    }, {selectors: [], scanSeesOne: true}));

test('sessionsTileColumns.js: the area takes its size from the layout, never from its children, and clips to its ' +
    'edge; a shown row finishes its fade, and one whose place changes calls the base\'s _hideTooltipIfHovered, ' +
    'after it is shown, and keeps showing', () => {
    const columnsSource = readExtensionFile(COLUMNS_SOURCE_FILE);
    const showRowStatements = statementsOf(methodBody(columnsSource, '_showRow('));
    const shownRowIndex = showRowStatements.indexOf(
        'this._tile.showHoverRow(row.hoverRow, content.tooltipLines, content.id);');
    assertEqual({
        clips: occurrenceCount(methodBody(columnsSource, 'constructor({'), 'clip_to_allocation: true,'),
        sizedFromLayout: occurrenceCount(methodBody(columnsSource, 'setAreaSize('),
            'this.actor.set_size(widthPx, heightPx);'),
        sizeCalls: occurrenceCount(codeOf(COLUMNS_SOURCE_FILE), 'this.actor.set_size('),
        movedHoveredRow: showRowStatements.slice(shownRowIndex, shownRowIndex + 4),
    }, {
        clips: 1, sizedFromLayout: 1, sizeCalls: 1, movedHoveredRow: [
            'this._tile.showHoverRow(row.hoverRow, content.tooltipLines, content.id);', 'row.finishFadeIn();',
            'if (hasPlaceChanged)', 'this._tile.hideTooltipIfHovered(row.hoverRow);'],
    });
});

test('the Sessions tile: every length is an inline style built by pixelLengthStyle; a place is set directly only for ' +
    'a slot, a row and the area in the columns\' fixed layout; the side padding is fixed at construction, its ' +
    'default the composition\'s sheet\'s, so the root is never restyled; and the base alone uses the tooltip, through its call for a row that moves', () => {
    const tileCode = codeOf(TILE_SOURCE_FILE);
    assertEqual({
        placing: SOURCE_FILES.map(fileName => functionNamesWithLine(codeOf(fileName), GEOMETRY_CALL_PATTERN)),
        rootRestyles: occurrenceCount(tileCode, 'setActorStyle(this,'),
        setLayoutTakesSidePadding: SET_LAYOUT_SIDE_PADDING_PATTERN.test(tileCode),
        sidePaddingAtConstruction: occurrenceCount(methodBody(readExtensionFile(TILE_SOURCE_FILE), '_init({'),
            'tooltip, onSessionActivated, sidePaddingPx = DEFAULT_SIDE_PADDING_PX,'),
        defaultFromTheSheet: occurrenceCount(tileCode,
            'const DEFAULT_SIDE_PADDING_PX = DEFAULT_COCKPIT_SIZES.sessions.sidePaddingPx;'),
        movedRowCall: occurrenceCount(methodBody(readExtensionFile(TILE_SOURCE_FILE), '_init({'), MOVED_ROW_CALL),
        tooltipUses: SOURCE_FILES.map(fileName => TOOLTIP_USE_PATTERN.test(codeOf(fileName))),
        guardsSeeOne: [
            GEOMETRY_CALL_PATTERN.test('label.set_width(4);'), TOOLTIP_USE_PATTERN.test('this._tooltip.hide();'),
            SET_LAYOUT_SIDE_PADDING_PATTERN.test('setLayout({widthPx, sidePaddingPx}) {'),
        ],
    }, {
        placing: PLACING_FUNCTION_NAMES, rootRestyles: 0, setLayoutTakesSidePadding: false,
        sidePaddingAtConstruction: 1, defaultFromTheSheet: 1, movedRowCall: 1,
        tooltipUses: [false, false, false, false, false],
        guardsSeeOne: [true, true, true],
    });
});

test('sessionsTileRow.js: a row\'s values (its context tag, age and memory) never ellipsize, and each stands its ' +
    'text at its cell\'s right edge: a text laid out at its own width leaves the stylesheet\'s text-align no room', () => {
    const rowSource = readExtensionFile(ROW_SOURCE_FILE);
    assertEqual({
        valueLabel: statementsOf(methodBody(rowSource, 'function newValueLabel(')).slice(2, 4),
        values: ['this._contextTag = newValueLabel(', 'this._age = newValueLabel(', 'this._memory = newValueLabel(']
            .map(statement => occurrenceCount(methodBody(rowSource, 'constructor() {'), statement)),
    }, {
        valueLabel: ['label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;',
            'label.clutter_text.x_align = Clutter.ActorAlign.END;'],
        values: [1, 1, 1],
    });
});

test('sessionsTileRow.js: a long-idle session\'s row is dimmed by its actor\'s opacity, ' +
    'COCKPIT_LONG_IDLE_ROW_OPACITY (St reads no CSS opacity), any other row opaque, the opacity written only where ' +
    'it changed and nowhere else in the row; a waiting session\'s name takes the waiting name\'s class, on its ' +
    'own larger line where its column has strips and on the rows\' line where it has none', () => {
    const rowCode = codeOf(ROW_SOURCE_FILE);
    const showStatements = statementsOf(methodBody(readExtensionFile(ROW_SOURCE_FILE), 'showSession(content, '));
    const nameClassBody = methodBody(readExtensionFile(ROW_SOURCE_FILE), 'function nameStyleClass(');
    const nameClasses = [
        'const NAME_STYLE_CLASS = `${LineKind.ROW} rp-sessions-name`;',
        'const WAITING_NAME_STYLE_CLASS = `${LineKind.WAITING_NAME} rp-sessions-name rp-sessions-name-waiting`;',
        'const NARROW_WAITING_NAME_STYLE_CLASS = `${LineKind.ROW} rp-sessions-name rp-sessions-name-waiting`;',
    ];
    assertEqual({
        dimming: showStatements.slice(-4, -1),
        opaque: occurrenceCount(rowCode, 'const OPAQUE_OPACITY = 255;'),
        opacityWrites: occurrenceCount(rowCode, '.opacity = '),
        nameClasses: nameClasses.map(declaration => occurrenceCount(rowCode, declaration)),
        nameClassChosen: statementsOf(nameClassBody).slice(1, -1),
    }, {
        dimming: [
            'const opacity = content.isLongIdle ? COCKPIT_LONG_IDLE_ROW_OPACITY : OPAQUE_OPACITY;',
            'if (this.actor.opacity !== opacity)',
            'this.actor.opacity = opacity;',
        ],
        opaque: 1,
        opacityWrites: 1,
        nameClasses: [1, 1, 1],
        nameClassChosen: [
            'if (!isWaiting)',
            'return NAME_STYLE_CLASS;',
            'return hasStripColumn ? WAITING_NAME_STYLE_CLASS : NARROW_WAITING_NAME_STYLE_CLASS;',
        ],
    });
});

test('sessionsTile.js: no part of the header is cut by an ellipsis: each of its labels is built whole, and which ' +
    'parts give way is the pure rule\'s, asked at each render that shows a header, from the widths St gives the ' +
    'parts\' texts, each with its gap, and the state counts\' box as St lays it out', () => {
    const tileSource = readExtensionFile(TILE_SOURCE_FILE);
    const tileCode = codeOf(TILE_SOURCE_FILE);
    const headerPartsStatements = statementsOf(methodBody(tileSource, '_showHeaderParts('));
    assertEqual({
        wholeLabel: statementsOf(methodBody(tileSource, 'function newWholeLabel(')).slice(1, 3),
        plainLabels: occurrenceCount(tileCode, 'new St.Label('),
        wholeLabels: occurrenceCount(tileCode, 'newWholeLabel({'),
        ruleAsked: occurrenceCount(methodBody(tileSource, '_showHeaderParts('), 'sessionsHeaderPartsShown({'),
        askedByTheHeader: occurrenceCount(methodBody(tileSource, '_showHeader({'), 'this._showHeaderParts('),
        ruleInputs: [
            'titleWordWidthPx: labelTextWidthPx(this._titleLabel),',
            'titleCountWidthPx: SESSIONS_TITLE_COUNT_GAP_PX + labelTextWidthPx(this._countLabel),',
            'stateCountsWidthPx: this._stateCountsWidthPx(),',
            '? SESSIONS_HEADER_ITEM_GAP_PX + labelTextWidthPx(this._totalMemoryLabel) : 0,',
        ].map(statement => headerPartsStatements.filter(line => line === statement).length),
        stateCountsWidth: statementsOf(methodBody(tileSource, '_stateCountsWidthPx() {')).slice(1, 2),
    }, {
        wholeLabel: ['const label = new St.Label(properties);', 'label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;'],
        plainLabels: 1, wholeLabels: 4, ruleAsked: 1, askedByTheHeader: 1, ruleInputs: [1, 1, 1, 1],
        stateCountsWidth: ['return styledNaturalWidthPx(this._stateCountsBox);'],
    });
});

test('the tiles: a width a render decides from is read after its style, through the base\'s two readers, which ' +
    'style the actor (and a box, everything under it) first: a render drawn as a tile maps runs before its children ' +
    'are styled; no tile module asks for a preferred width itself', () => {
    const baseSource = readExtensionFile(BASE_SOURCE_FILE);
    assertEqual({
        labelReader: statementsOf(methodBody(baseSource, 'export function labelTextWidthPx(')).slice(1),
        treeStyler: statementsOf(methodBody(baseSource, 'function ensureStyleOfTree(')).slice(1),
        actorReader: statementsOf(methodBody(baseSource, 'export function styledNaturalWidthPx(')).slice(1),
        widthsAskedByTiles: [...SOURCE_FILES, CONNECTIONS_SOURCE_FILE]
            .map(fileName => occurrenceCount(codeOf(fileName), 'get_preferred_width(')),
    }, {
        labelReader: ['if (label.text === \'\')', 'return 0;', 'label.ensure_style();',
            'const [, naturalWidthPx] = label.clutter_text.get_preferred_width(ANY_HEIGHT);',
            'return Math.ceil(naturalWidthPx);', '}'],
        treeStyler: ['if (actor instanceof St.Widget)', 'actor.ensure_style();',
            'for (const child of actor.get_children())', 'ensureStyleOfTree(child);', '}'],
        actorReader: ['ensureStyleOfTree(actor);',
            'const [, naturalWidthPx] = actor.get_preferred_width(ANY_HEIGHT);', 'return Math.ceil(naturalWidthPx);',
            '}'],
        widthsAskedByTiles: [0, 0, 0, 0, 0, 0],
    });
});

test('the Sessions tile: which row a session takes, which slot a line takes, the state counts\' gaps and the context ' +
    'tag\'s outline are lib/sessionsTileSlots.js\'s, which the shell modules ask and apply', () => {
    const columnsSource = readExtensionFile(COLUMNS_SOURCE_FILE);
    assertEqual({
        rows: occurrenceCount(methodBody(columnsSource, '_showRows('), 'rowIndexesForSessions('),
        lines: occurrenceCount(methodBody(columnsSource, '_showLine('), '= lineSlotOf(item, columnIndex);'),
        stateCounts: occurrenceCount(methodBody(readExtensionFile(TILE_SOURCE_FILE), '_showStateCounts('),
            '= stateCountCells(countTextByState);'),
        contextTag: occurrenceCount(methodBody(readExtensionFile(ROW_SOURCE_FILE), '_showContextTag('),
            '= contextTagCell(contextTag);'),
        rowsByIdHere: occurrenceCount(codeOf(COLUMNS_SOURCE_FILE), 'new Map('),
    }, {rows: 1, lines: 1, stateCounts: 1, contextTag: 1, rowsByIdHere: 0});
});

test('the Sessions tile: what each pure function returns is what the shell modules apply: a session with no row ' +
    'leaves the rows after it shown, a run-on heading takes its slot, each state\'s count its own gap, an absent tag ' +
    'loses its outline; the title\'s count drops its gap with the word, and a short state brings the word back', () => {
    const columnsSource = readExtensionFile(COLUMNS_SOURCE_FILE);
    const tileSource = readExtensionFile(TILE_SOURCE_FILE);
    const showRowsStatements = statementsOf(methodBody(columnsSource, '_showRows('));
    const nullCheckIndex = showRowsStatements.indexOf('if (rowIndex === null)');
    const containsEach = (bodyText, statements) => statements.map(statement => occurrenceCount(bodyText, statement));
    assertEqual({
        rowWithNoRow: showRowsStatements.slice(nullCheckIndex, nullCheckIndex + 2),
        rowsStopped: occurrenceCount(methodBody(columnsSource, '_showRows('), 'break'),
        runOnSlot: containsEach(methodBody(columnsSource, '_showLine('),
            ['slot = this._continuedSlots[continuedIndex];']),
        stateCountGaps: containsEach(methodBody(tileSource, '_showStateCounts('), [
            'showCell(box, isPresent, cellGapStyle(gapPx));',
            'showCell(this._stateCountsBox, isBoxPresent, HEADER_ITEM_GAP_STYLE);',
        ]),
        tagOutline: containsEach(methodBody(readExtensionFile(ROW_SOURCE_FILE), '_showContextTag('), [
            'isOutlined ? HIGH_CONTEXT_TAG_STYLE_CLASS : null);',
            'showCell(this._contextTag, isPresent, isOutlined ? HIGH_CONTEXT_TAG_STYLE : CELL_GAP_STYLE);',
        ]),
        titleWord: containsEach(methodBody(tileSource, '_showTitleWord('), [
            'showCell(this._titleLabel, isShown, TITLE_WORD_PRESENT_STYLE);',
            'setActorStyle(this._countLabel, isShown ? TITLE_COUNT_AFTER_WORD_STYLE : TITLE_COUNT_ALONE_STYLE);',
        ]),
        headerParts: containsEach(methodBody(tileSource, '_showHeaderParts('), [
            'this._showTitleWord(isTitleWordShown);',
            'showCell(this._totalMemoryLabel, hasTotalMemory && isTotalMemoryShown, HEADER_ITEM_GAP_STYLE);',
        ]),
        shortStateWord: containsEach(methodBody(tileSource, '_renderShortState('), ['this._showTitleWord(true);']),
    }, {
        rowWithNoRow: ['if (rowIndex === null)', 'return;'], rowsStopped: 0, runOnSlot: [1], stateCountGaps: [1, 1],
        tagOutline: [1, 1], titleWord: [1, 1], headerParts: [1, 1], shortStateWord: [1],
    });
});
