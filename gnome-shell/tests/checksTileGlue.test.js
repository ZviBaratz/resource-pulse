// The Checks tile (checksTile.js, with the modules it is made of) built whole under plain gjs: its own text, run on
// stand-ins for St and Clutter that keep a tree of actors and measure a text by its length. The rows drive it through
// the queue's states, as the Samples do, and read what it leaves shown.
import GLib from 'gi://GLib';

import {test, assertEqual} from './harness.js';
import {
    MOVING_HOUR, NOW_USEC, WAITING_CHECKS, machineJob, makeChecks, minutesAgoUsec, otherMachine, runningCheck,
} from './checksFixtures.js';

const EXTENSION_DIRECTORY_URI = GLib.uri_resolve_relative(
    import.meta.url, '../extensions/resource-pulse@zvibaratz.github.io/', GLib.UriFlags.NONE);
const TILE_SOURCE_FILE = 'checksTile.js';
/** The modules plain gjs loads as they are: lib/'s, which import nothing of the Shell's. */
const PURE_MODULE_SPECIFIER_PREFIX = './lib/';
/** One static import of a module: what it binds (a default or named imports) and its module. */
const IMPORT_BINDING_PATTERN = /^import\s+([^;]*?)\s+from\s+'([^']+)';\n/gm;
const EXPORTED_NAME_PATTERN = /^export (?:const|function|class) (\w+)/gm;

const STAND_IN_CHARACTER_WIDTH_PX = 7;
const TILE_HEIGHT_PX = 72;
/** A wide screen's tile and two narrower, where the lines name fewer checks and more gives way beside machines. */
const TILE_WIDTHS_PX = [1038, 720, 520];
const READING = Object.freeze({nowUsec: NOW_USEC, isSamplerSilent: false, samplerHeardAtUsec: NOW_USEC});

/** An St widget's stand-in: a tree of children, each shown or not, and the properties it was given. */
class StandInWidget {
    constructor(...constructorArguments) {
        this.children = [];
        this.parent = null;
        this.visible = true;
        this.opacity = 255;
        this.mapped = true;
        this.hover = false;
        this.style = '';
        this.style_class = '';
        this._init(...constructorArguments);
    }

    _init(properties = {}) {
        Object.assign(this, properties);
    }

    add_child(child) {
        child.parent = this;
        this.children.push(child);
    }

    get_children() {
        return this.children;
    }

    add_style_class_name(styleClass) {
        this.style_class = `${this.style_class} ${styleClass}`;
    }

    remove_style_class_name(styleClass) {
        this.style_class = this.style_class.split(' ').filter(name => name !== styleClass).join(' ');
    }

    connect() {}
    connectObject() {}
    ensure_style() {}
    queue_repaint() {}
    set_offscreen_redirect() {}
    set_size() {}
}

/** An St label's stand-in: every character of its text is as wide. */
class StandInLabel extends StandInWidget {
    _init(properties = {}) {
        this.text = '';
        this.clutter_text = {get_preferred_width: () => {
            const widthPx = this.text.length * STAND_IN_CHARACTER_WIDTH_PX;
            return [widthPx, widthPx];
        }};
        super._init(properties);
    }
}

/** What stands for each module of the Shell's the tile's modules import. */
const SHELL_MODULE_STAND_INS = Object.freeze({
    'gi://Clutter': {
        ActorAlign: {CENTER: 'center'}, CursorType: {POINTER: 'pointer', INHERIT: 'inherit'},
        Orientation: {HORIZONTAL: 'horizontal', VERTICAL: 'vertical'},
        OffscreenRedirect: {ALWAYS: 'always', AUTOMATIC_FOR_OPACITY: 'automatic for opacity'},
    },
    'gi://GLib': GLib,
    'gi://GObject': {registerClass: registeredClass => registeredClass},
    'gi://Pango': {EllipsizeMode: {NONE: 'none', END: 'end'}},
    'gi://St': {
        Widget: StandInWidget, BoxLayout: StandInWidget, DrawingArea: StandInWidget, Icon: StandInWidget,
        Label: StandInLabel,
    },
});

/**
 * @param {string} importClause - What an import statement binds: a default name, or names in braces.
 * @returns {string[]} The names.
 */
function boundNamesOf(importClause) {
    const namedImports = importClause.match(/^\{([^}]*)\}$/);
    return namedImports === null ? [importClause]
        : namedImports[1].split(',').map(name => name.trim()).filter(name => name !== '');
}

/**
 * One of the extension's Shell glue modules as plain gjs can run it: the file's own text, with each name it imports
 * handed in. lib/'s modules are themselves, the Shell's are the stand-ins, and another glue module is read the same
 * way, once.
 *
 * @param {string} fileName - The module's file, in the extension's directory.
 * @param {Map<string, Promise<object>>} glueModules - The glue modules read so far, by file.
 * @returns {Promise<object>} What it exports, by name.
 */
function glueModuleOnStandIns(fileName, glueModules) {
    if (!glueModules.has(fileName))
        glueModules.set(fileName, readGlueModule(fileName, glueModules));
    return glueModules.get(fileName);
}

/**
 * @param {string} fileName - The module's file.
 * @param {Map<string, Promise<object>>} glueModules - The glue modules read so far, by file.
 * @returns {Promise<object>} What it exports, by name.
 * @throws {Error} Where it imports a module of the Shell's with no stand-in.
 */
async function readGlueModule(fileName, glueModules) {
    const moduleUri = GLib.uri_resolve_relative(EXTENSION_DIRECTORY_URI, fileName, GLib.UriFlags.NONE);
    const [filePath] = GLib.filename_from_uri(moduleUri);
    const [, fileBytes] = GLib.file_get_contents(filePath);
    const sourceText = new TextDecoder().decode(fileBytes);
    const scope = {};
    for (const [, importClause, specifier] of sourceText.matchAll(IMPORT_BINDING_PATTERN)) {
        const names = boundNamesOf(importClause);
        if (specifier in SHELL_MODULE_STAND_INS) {
            scope[names[0]] = SHELL_MODULE_STAND_INS[specifier];
            continue;
        }
        if (!specifier.startsWith('./'))
            throw new Error(`${fileName} imports ${specifier}: no stand-in`);
        const importedModule = specifier.startsWith(PURE_MODULE_SPECIFIER_PREFIX)
            ? await import(GLib.uri_resolve_relative(EXTENSION_DIRECTORY_URI, specifier, GLib.UriFlags.NONE))
            : await glueModuleOnStandIns(specifier.slice('./'.length), glueModules);
        for (const name of names)
            scope[name] = importedModule[name];
    }
    const exportedNames = [...sourceText.matchAll(EXPORTED_NAME_PATTERN)].map(([, name]) => name);
    const moduleBody = sourceText.replace(IMPORT_BINDING_PATTERN, '').replace(/^export /gm, '');
    // The extension's own module, read from this repository's file and bound to the stand-ins' names.
    // eslint-disable-next-line no-new-func
    const runModule = new Function(...Object.keys(scope), `${moduleBody}\nreturn {${exportedNames.join(', ')}};`);
    return runModule(...Object.values(scope));
}

/**
 * Every box of the tile that holds children, by the path of child indexes that leads to it, with the indexes of its
 * first and last shown child: the two St gives :first-child and :last-child, whatever stands between them.
 *
 * @param {StandInWidget} actor - The tile, or a box in it.
 * @param {string} [path] - Its path.
 * @returns {Map<string, string>} "<first>, <last>" by path.
 */
function shownEndsByBox(actor, path = 'tile') {
    const shownIndexes = actor.children.flatMap((child, index) => (child.visible ? [index] : []));
    const ends = actor.children.length === 0 ? []
        : [[path, `${shownIndexes[0] ?? 'none'}, ${shownIndexes.at(-1) ?? 'none'}`]];
    return new Map(actor.children.reduce(
        (boxes, child, index) => [...boxes, ...shownEndsByBox(child, `${path}/${index}`)], ends));
}

/**
 * Draws the updates one after the other on a new tile and tells each box whose first or last shown child moved.
 *
 * @param {Array<[string, object|null]>} namedUpdates - Each update's name and its checks.
 * @param {number} widthPx - The tile's width.
 * @returns {Promise<string[]>} "<update>: <box> <ends before> -> <ends after>", one per box moved.
 */
async function endsMovedBy(namedUpdates, widthPx) {
    const {ChecksTile} = await glueModuleOnStandIns(TILE_SOURCE_FILE, new Map());
    const tooltip = {showFor() {}, hide() {}};
    const tile = new ChecksTile({tooltip, onSessionActivated() {}});
    tile.setLayout({widthPx, heightPx: TILE_HEIGHT_PX, lineBoxesPx: null});
    const moves = [];
    let endsBefore = shownEndsByBox(tile);
    for (const [updateName, checks] of namedUpdates) {
        tile.update(checks, READING);
        const endsAfter = shownEndsByBox(tile);
        for (const [path, ends] of endsAfter) {
            if (ends !== endsBefore.get(path))
                moves.push(`${widthPx} px, ${updateName}: ${path} ${endsBefore.get(path)} -> ${ends}`);
        }
        endsBefore = endsAfter;
    }
    return moves;
}

const NOTHING_WAITS = Object.freeze({waiting: [], waitingCount: 0});
/** The queue's states in the order a busy day goes through them, idle and back. */
const QUEUE_STATES = Object.freeze([
    ['running', makeChecks()],
    ['between two checks', makeChecks({running: []})],
    ['two running', makeChecks({running: [runningCheck('npm run lint', 2), runningCheck('cargo build', 1)]})],
    ['held', makeChecks({running: [], hold: {reason: 'memory', sinceUsec: minutesAgoUsec(1)}})],
    ['held long', makeChecks({running: [], hold: {reason: 'memory', sinceUsec: minutesAgoUsec(6)}})],
    ['a long label, three waiting', makeChecks({
        running: [runningCheck('cargo test --workspace --all-targets --all-features --offline -q', 1)],
        waiting: WAITING_CHECKS.slice(0, 3), waitingCount: 3,
    })],
    ['idle', makeChecks({running: [], ...NOTHING_WAITS})],
    ['not known', null],
    ['running again', makeChecks()],
    ['one waiting, no hour', makeChecks({waiting: WAITING_CHECKS.slice(0, 1), waitingCount: 1, hour: null})],
    ['running, its hour back', makeChecks({hour: MOVING_HOUR})],
]);

test('checksTile.js, built whole on stand-ins: no change of the queue moves the first or the last shown child of any ' +
    'of its boxes: St gives those two :first-child and :last-child, and moves the class an idle callback after the ' +
    'change, so the actor that takes it or loses it draws a second frame after the change\'s own', async () => {
    const moves = await Promise.all(TILE_WIDTHS_PX.map(widthPx => endsMovedBy(QUEUE_STATES, widthPx)));
    assertEqual(moves.flat(), []);
});

test('checksTile.js and checksMachineParts.js, built whole on stand-ins: nor does a change beside other machines, ' +
    'whose jobs and figures come and go and make the hour, the lead\'s detail and the jobs\' words give way',
async () => {
    const busyMachine = otherMachine('build-box', {jobs: [
        machineJob('vitest --run --coverage', 4), machineJob('cargo nextest', 2), machineJob('ruff', 1),
    ], waitingCount: 2});
    const idleMachine = otherMachine('build-box', {jobs: []});
    const silentMachine = otherMachine('build-box', {jobs: [], isAnswering: false,
        lastAnswerAtUsec: minutesAgoUsec(9)});
    const machineSteps = [
        ['one job', [otherMachine('build-box')]], ['three jobs', [busyMachine]], ['no job', [idleMachine]],
        ['not answering', [silentMachine]], ['two machines', [busyMachine, otherMachine('second-box')]],
        ['four machines', [busyMachine, otherMachine('second-box'), otherMachine('third-box'),
            otherMachine('fourth-box')]],
        ['no machine', []],
    ];
    const updates = machineSteps.flatMap(([machinesName, machines]) =>
        QUEUE_STATES.map(([stateName, checks]) =>
            [`${stateName}, ${machinesName}`, checks === null ? null : {...checks, machines}]));
    const moves = await Promise.all(TILE_WIDTHS_PX.map(widthPx => endsMovedBy(updates, widthPx)));
    assertEqual(moves.flat(), []);
});
