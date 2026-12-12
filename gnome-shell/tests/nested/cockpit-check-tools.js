// Test tooling for scripts/resource-pulse-nested.sh `check cockpit` and `window`, never loaded by the extension: what
// check cockpit's two files of requests both use. The harness sends this file's text, then the text of the file that
// holds the request (cockpit-check.js, or cockpit-layout-check.js for the layer's, the composition's, the dropdown's,
// text scaling's and the lock path's), then one call of resourcePulseCockpitCheck('<request>', <options as JSON>),
// all in one Eval of the NESTED shell (org.gnome.Shell.Eval on the run's private bus), and reads the JSON of its
// answer. One Eval carries at most 131071 bytes, so the requests are in two files and only one goes with a request.
// The same texts run under plain gjs against a fake shell, with rows (gnome-shell/tests/cockpitCheck.test.js).
//
// Each request reads the nested shell once (a few also act on it: a window moved, minimized or focused, the dropdown
// opened, the extension disabled and enabled) and judges what it read:
//   {verdict: 'ok', detail, ...data}      what the step asks for holds; data carries what the harness needs next
//   {verdict: 'bad', detail}              it does not; detail names every fault found
//   {verdict: 'pending', detail}          draw-watch-read, composition-kept-read, window-clear and dropdown-tile's
//                                         expectations only: what it waits for has not happened yet (the harness
//                                         asks again, and one still pending at the end is could-not-judge)
//   {verdict: 'could-not-judge', detail}  a part it reads is not there, or not of the shape it reads (the extension
//                                         or the shell changed shape), or a precondition of the step does not hold:
//                                         never ok and never bad, and the harness makes it exit 2
// It reads the extension's private fields, as the perf probe does. A field that is not there at all (undefined) is a
// could-not-judge, since reading on would judge nothing; a part that is null where the step needs one (no layer, no
// sessions item) is bad: the extension is not drawing what it should. A failure of the harness's own setup (a window
// it cannot place clear of the card, or minimize) is could-not-judge too: it is no fault of the extension.
//
// GNOME 50.1's Eval awaits the value its code evaluates to (shellDBus.js EvalAsync), so lock-path, text-scaling and
// dropdown-open's isJudgedAtFirstFrame answer with a Promise and wait inside the shell (composition-geometry's,
// dropdown-tile's, pointer-part's, part-tooltip's and part-hover's Promises only load the extension's modules). Every
// other request answers at once; the harness does the waiting between requests. Its state outlives each Eval in
// globalThis.__resourcePulseCockpitCheck (a remembered window snapshot, a FocusSession count, a draw watch and its
// final answer, the kept composition's watch and its final answer, the dropdown's tile watched while closed, the text
// measurer's reads counted, the part a pointer step pointed at), and each handler it connects is removed when its
// answer is final; the tile's methods it wraps stay wrapped until lock-path disables the extension, or a new tile is
// watched.
//
// What is here: the verdicts and the answers' builders, the two errors a step throws, the state kept across Evals,
// where the extension's own modules are, the readers of the extension's parts both files' steps read, a rectangle's
// geometry, and answerRequest, which each file's resourcePulseCockpitCheck ends in. It is all declared at the top
// level of the Eval's code, so the file sent after it sees it; neither file of requests declares a name this one does.

const EXTENSION_UUID = 'resource-pulse@zvibaratz.github.io';
const CHECK_STATE_KEY = '__resourcePulseCockpitCheck';
const SESSIONS_CARD_ID = 'sessions';
const LAYER_SURFACE = 'layer';
const DROPDOWN_SURFACE = 'dropdown';
const SESSIONS_SOURCE_NAME = 'sessions';
const ONLY_MONITOR_INDEX = 0;
const OK_VERDICT = 'ok';
const BAD_VERDICT = 'bad';
const PENDING_VERDICT = 'pending';
const COULD_NOT_JUDGE_VERDICT = 'could-not-judge';
/** Thrown when a step cannot be judged; the answer is could-not-judge with its message. */
class CouldNotJudgeError extends Error {}
/** Thrown when a part the step needs is missing from what the extension draws; the answer is bad. */
class MissingPartError extends Error {}

// A state made by an earlier version of this file (a pass of the same run before a fix) may lack a newer field:
// each such field is read with `?? null`.
globalThis[CHECK_STATE_KEY] ??= {rememberedWindows: null, focusCount: null, drawWatch: null, drawWatchAnswer: null,
    closedTileCalls: null, dropdownSpacer: null, layerReads: null, pointedPart: null};
const checkState = globalThis[CHECK_STATE_KEY];

const okAnswer = (detail, data = {}) => ({verdict: OK_VERDICT, detail, ...data});
const badAnswer = faults => ({verdict: BAD_VERDICT, detail: faults.join('; ')});
const pendingAnswer = detail => ({verdict: PENDING_VERDICT, detail});
const judged = (faults, okDetail, data = {}) => (faults.length === 0 ? okAnswer(okDetail, data) : badAnswer(faults));

/**
 * A field of one of the shell's objects, refusing one that is not there.
 *
 * @param {object|null} holder - The object.
 * @param {string} fieldName - The field.
 * @param {string} description - What the field is, for the could-not-judge.
 * @returns {*} The field's value (null included).
 * @throws {CouldNotJudgeError} When the field is undefined.
 */
function readField(holder, fieldName, description) {
    const value = holder?.[fieldName];
    if (value === undefined)
        throw new CouldNotJudgeError(`cannot read ${description} (${fieldName})`);
    return value;
}

/**
 * @returns {object} The extension's object (its stateObj).
 * @throws {CouldNotJudgeError} When the shell does not know the extension or it has no object.
 */
function extensionObject() {
    const extension = Main.extensionManager.lookup(EXTENSION_UUID);
    if (!extension?.stateObj)
        throw new CouldNotJudgeError(`the shell knows no object of ${EXTENSION_UUID}`);
    return extension.stateObj;
}

/**
 * Where one of the extension's own modules is, as a module URL: the URL the extension loaded it from, so the module is
 * the one it runs. A request that judges by the extension's own words or rules imports it from there.
 *
 * @param {string[]} pathParts - The module's path under the extension's directory.
 * @returns {string} The URL.
 * @throws {CouldNotJudgeError} When the shell does not know the extension's directory.
 */
function extensionModuleUrl(pathParts) {
    const extensionPath = Main.extensionManager.lookup(EXTENSION_UUID)?.path;
    if (typeof extensionPath !== 'string')
        throw new CouldNotJudgeError(`the shell knows no directory of ${EXTENSION_UUID}`);
    return GLib.filename_to_uri(GLib.build_filenamev([extensionPath, ...pathParts]), null);
}

/**
 * @param {object} stateObj - The extension's object.
 * @returns {object} The cockpit layer.
 * @throws {MissingPartError} When the extension draws no layer.
 */
function cockpitLayer(stateObj) {
    const layer = readField(stateObj, '_layer', "the extension's cockpit layer");
    if (layer === null)
        throw new MissingPartError('no cockpit layer: the cockpit is not drawn (look for "could not draw the cockpit layer")');
    return layer;
}

/**
 * @param {object} stateObj - The extension's object.
 * @returns {object} The top bar indicator.
 * @throws {MissingPartError} When there is none.
 */
function topBarIndicator(stateObj) {
    const indicator = readField(stateObj, '_indicator', "the extension's top bar indicator");
    if (indicator === null)
        throw new MissingPartError('no top bar indicator');
    return indicator;
}

/**
 * @param {object} stateObj - The extension's object.
 * @returns {object} The top bar indicator's cockpit part (dropdownSessions.js), which holds the dropdown's
 *     sessions item, its tile, its tooltip and its pacing.
 * @throws {MissingPartError} When there is none.
 */
function dropdownCockpitPart(stateObj) {
    const cockpitPart = readField(topBarIndicator(stateObj), '_dropdownSessions', "the dropdown's cockpit part");
    if (cockpitPart === null)
        throw new MissingPartError("no cockpit part in the top bar indicator's dropdown");
    return cockpitPart;
}

/**
 * @param {object} layer - The cockpit layer.
 * @returns {Map<string, object>} Its parts by id: each tile under its card id, each plate under its plate id.
 * @throws {CouldNotJudgeError} When they cannot be read as a map.
 */
function layerParts(layer) {
    const partsById = readField(layer, '_partsById', "the layer's parts");
    if (typeof partsById?.get !== 'function')
        throw new CouldNotJudgeError("the layer's parts are not a map");
    return partsById;
}

/**
 * @param {object} layer - The cockpit layer.
 * @param {string} cardId - A card id.
 * @returns {object} The layer's tile of that card.
 * @throws {MissingPartError} When the layer draws none.
 */
function layerTile(layer, cardId) {
    const tile = layerParts(layer).get(cardId);
    if (!tile)
        throw new MissingPartError(`the layer draws no ${cardId} tile`);
    return tile;
}

/**
 * What draws a surface's sessions: the layer's Sessions tile, or the dropdown's.
 *
 * @param {object} stateObj - The extension's object.
 * @param {string} surface - LAYER_SURFACE or DROPDOWN_SURFACE.
 * @returns {object} The tile.
 * @throws {CouldNotJudgeError|MissingPartError} For an unknown surface, or one that is not there.
 */
function sessionsActorOf(stateObj, surface) {
    if (surface === LAYER_SURFACE)
        return layerTile(cockpitLayer(stateObj), SESSIONS_CARD_ID);
    if (surface !== DROPDOWN_SURFACE)
        throw new CouldNotJudgeError(`unknown surface '${surface}': ${LAYER_SURFACE} or ${DROPDOWN_SURFACE}`);
    const tile = readField(dropdownCockpitPart(stateObj), '_sessionsTile', "the dropdown's Sessions tile");
    if (tile === null)
        throw new MissingPartError('the dropdown has no Sessions tile');
    return tile;
}

/**
 * A field that must hold a list.
 *
 * @param {object|null} holder - The object.
 * @param {string} fieldName - The field.
 * @param {string} description - What the field is, for the could-not-judge.
 * @returns {Array<*>} The list.
 * @throws {CouldNotJudgeError} When the field is undefined or not a list.
 */
function listField(holder, fieldName, description) {
    const list = readField(holder, fieldName, description);
    if (!Array.isArray(list))
        throw new CouldNotJudgeError(`${description} are not a list`);
    return list;
}

/**
 * A surface's session rows, each as {actor, nameLabel, tooltipLines, sessionId}, in the order they stand: the
 * tile's shown rows column by column from the left, each column from the top, then its hidden ones, each with its
 * strip and its place in the tile's columns. A tile row stays with its session, so its place, not its index, is
 * its order; the place is the one the tile gave it, known before the open menu is allocated.
 *
 * @param {object} stateObj - The extension's object.
 * @param {string} surface - LAYER_SURFACE or DROPDOWN_SURFACE.
 * @returns {Array<object>} The rows, shown or not.
 * @throws {CouldNotJudgeError|MissingPartError} When the tile or a part of a row cannot be read.
 */
function sessionRowsOf(stateObj, surface) {
    const columns = readField(sessionsActorOf(stateObj, surface), '_columns', "the Sessions tile's columns");
    const rows = listField(columns, '_rows', "the Sessions tile's rows").map(tileRow => {
        const place = readField(tileRow, '_place', "a tile row's place");
        return {
            actor: tileRow.actor, nameLabel: readField(tileRow, '_name', "a tile row's name"),
            tooltipLines: readField(tileRow, 'hoverRow', "a tile row's hover row").tooltipLines,
            sessionId: tileRow.sessionId, strip: readField(tileRow, '_strip', "a tile row's strip"),
            leftPx: place.xPx, topPx: place.yPx,
        };
    });
    const shownRows = rows.filter(row => row.actor.visible)
        .sort((first, second) => first.leftPx - second.leftPx || first.topPx - second.topPx);
    return [...shownRows, ...rows.filter(row => !row.actor.visible)];
}

/**
 * @param {object} actor - A Clutter actor.
 * @returns {{x: number, y: number, width: number, height: number}} Its rectangle on the stage.
 */
function stageRect(actor) {
    const [x, y] = actor.get_transformed_position();
    const [width, height] = actor.get_transformed_size();
    return {x, y, width, height};
}

/**
 * @param {{x: number, y: number, width: number, height: number}} first - A rectangle.
 * @param {{x: number, y: number, width: number, height: number}} second - Another.
 * @returns {boolean} True when they share any area.
 */
function doRectsOverlap(first, second) {
    return first.x < second.x + second.width && second.x < first.x + first.width &&
        first.y < second.y + second.height && second.y < first.y + first.height;
}

/**
 * @param {{x: number, y: number, width: number, height: number}} rect - A rectangle.
 * @returns {string} It as "WxH+X+Y", rounded.
 */
function describeRect({x, y, width, height}) {
    return `${Math.round(width)}x${Math.round(height)}+${Math.round(x)}+${Math.round(y)}`;
}

/**
 * @param {object} stateObj - The extension's object.
 * @param {string} surface - LAYER_SURFACE or DROPDOWN_SURFACE.
 * @returns {object} That surface's tooltip (CockpitTooltip).
 */
function surfaceTooltip(stateObj, surface) {
    if (surface === LAYER_SURFACE)
        return readField(cockpitLayer(stateObj), '_tooltip', "the layer's tooltip");
    sessionsActorOf(stateObj, surface);
    return readField(dropdownCockpitPart(stateObj), '_sessionsTooltip', "the dropdown's tooltip");
}

/**
 * Answers one request from its file's handlers: the handler's answer, or the answer a failure stands for (a
 * MissingPartError is bad, a CouldNotJudgeError could-not-judge; anything else is rethrown, so Eval reports it as a
 * failure, which the harness makes exit 2 too). A request the file does not handle is could-not-judge.
 *
 * @param {Object<string, function(object): (object|Promise<object>)>} handlersByRequest - The file's handlers, by
 *     request.
 * @param {string} request - The request.
 * @param {object} [options] - Its options.
 * @returns {object|Promise<object>} The answer: {verdict, detail, ...data}.
 */
function answerRequest(handlersByRequest, request, options) {
    const answerForFailure = error => {
        if (error instanceof MissingPartError)
            return badAnswer([error.message]);
        if (error instanceof CouldNotJudgeError)
            return {verdict: COULD_NOT_JUDGE_VERDICT, detail: error.message};
        throw error;
    };
    const handler = handlersByRequest[request];
    if (!handler)
        return {verdict: COULD_NOT_JUDGE_VERDICT, detail: `unknown request '${request}'`};
    try {
        const answer = handler(options ?? {});
        return answer instanceof Promise ? answer.catch(answerForFailure) : answer;
    } catch (error) {
        return answerForFailure(error);
    }
}
