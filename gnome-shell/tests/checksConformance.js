// The checks' conformance exchange: the extension's own client (samplerChecksClient.js, with its real link) is driven
// through the same steps against the compiled sampler and against the tests' double (checksDouble.js), and is sent the
// same texts by both, byte for byte, in the same order. The gjs rows of the extension's checks client rest on that
// double, so what they hold is only as true as this.
// - The program's side runs first, over a gate of the row's own (checksGateFiles.js), with another machine's file in
//   it, so that every text carries a machine. The client asks once with no watch, then watches; a ticket is touched, as
//   a waiting call does, then one is added; the watch is let go, a ticket added unwatched, and the watch taken again.
// - The double's side replays it: before each step its gate is given the checks the program sent, or answered, in that
//   step, then the client is driven the same way and the double ticks where the program ticked on its own. So a
//   ChecksChanged the program sent must come from the double too, and a step in which the program sent none must send
//   none.
// The time of each ChecksChanged is the program's, given to the double as its clock: nothing else may ask for it. The
// client's link records every reply and signal it is handed, as text, before the client reads it. It registers no
// rows.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {assertEqual} from './harness.js';
import {openPrivateBusConnection, waitUntil} from './privateBus.js';
import {awaitBusRoundTrip, closeConnection} from './busCalls.js';
import {CHANGED_ENTRY, REPLY_ENTRY} from './checksCalls.js';
import {ChecksServiceDouble, FakeChecksGate} from './checksDouble.js';
import {delay} from './programRowSupport.js';
import {watchBusName, waitForFreeName} from './samplerProgramLauncher.js';
import {CHECKS_BUS_NAME} from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';
import {RateLimitedLogger} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';
import {
    SamplerChecksClient, createSamplerChecksLink,
} from '../extensions/resource-pulse@zvibaratz.github.io/samplerChecksClient.js';

/** How long a step waits for the client or the program: each answers within a fraction of a second. */
const STEP_TIMEOUT_MS = 10_000;
/** How long a step that must send nothing is given to send it: some ten of the program's fast ticks. */
const QUIET_WAIT_MS = 200;
/** What the steps are, in order: what is done to the gate and the client. */
const STEPS = Object.freeze([
    'ask-unwatched', 'watch', 'touch-ticket', 'add-ticket', 'unwatch', 'add-ticket-unwatched', 'watch-again',
]);
/** The steps after which the program ticked on its own, and the double is to tick once. */
const TICKED_STEPS = new Set(['touch-ticket', 'add-ticket', 'add-ticket-unwatched']);
const MICROSECONDS_PER_MINUTE = 60_000_000;
const MICROSECONDS_PER_SECOND = 1_000_000;
/** The other machine in the program's gate, as its file is named. */
const MACHINE_NAME = 'build-box';
/** How long before the program's gate was laid out the other machine's job started, in seconds. */
const MACHINE_JOB_AGE_SECONDS = 240;

/**
 * Makes the client on a connection, with its real link wrapped so that each reply and signal is recorded as text
 * before the client reads it.
 *
 * @param {Gio.DBusConnection} connection - The client's connection.
 * @returns {{client: SamplerChecksClient, entries: object[], toldCounts: Array<number|null>}} The client, what its
 *     link was handed in order, and the checks waiting at each telling (null for none held).
 */
function makeRecordedClient(connection) {
    const entries = [];
    const toldCounts = [];
    const createLink = (linkConnection, {onOwnerChanged, onSignal}) => {
        const link = createSamplerChecksLink(linkConnection, {
            onOwnerChanged,
            onSignal: parameters => {
                const [text] = parameters.deepUnpack();
                entries.push({kind: CHANGED_ENTRY, text, call: null, errorName: null});
                onSignal(parameters);
            },
        });
        return {
            call: (methodName, parameters, cancellable, onAnswered) =>
                link.call(methodName, parameters, cancellable, (error, reply) => {
                    const [text = null] = reply?.deepUnpack() ?? [];
                    const errorName = error instanceof GLib.Error ? Gio.DBusError.get_remote_error(error) : null;
                    entries.push({kind: REPLY_ENTRY, text, call: methodName, errorName});
                    onAnswered(error, reply);
                }),
            destroy: () => link.destroy(),
        };
    };
    const client = new SamplerChecksClient(connection, {
        createLink,
        errorLog: new RateLimitedLogger({nowUsec: () => GLib.get_real_time(), write: line => printerr(line)}),
        onChecksChanged: () => toldCounts.push(client.checks?.waitingCount ?? null),
    });
    return {client, entries, toldCounts};
}

/**
 * Waits for a condition on the client or the program.
 *
 * @param {string} description - What is waited for, for the error.
 * @param {() => boolean} isDone - The condition.
 * @returns {Promise<void>}
 * @throws {Error} When it does not hold in time.
 */
async function awaitStep(description, isDone) {
    if (!await waitUntil(isDone, STEP_TIMEOUT_MS))
        throw new Error(`the exchange did not ${description} within ${STEP_TIMEOUT_MS} ms`);
}

/**
 * Takes one step's action on the client, and waits until what it asked was answered.
 *
 * @param {string} step - One of STEPS.
 * @param {{client: SamplerChecksClient|null, entries: object[]}} side - The side's client.
 * @param {() => object} makeClient - Makes the side's client (makeRecordedClient on its connection).
 * @returns {Promise<void>}
 */
async function takeClientAction(step, side, makeClient) {
    const replyCountBefore = side.entries.filter(entry => entry.kind === REPLY_ENTRY).length;
    const replyCount = () => side.entries.filter(entry => entry.kind === REPLY_ENTRY).length;
    if (step === 'ask-unwatched') {
        Object.assign(side, makeClient());
        await awaitStep('answer the first GetChecks', () => side.client.hasOwnerAnswered);
    } else if (step === 'watch' || step === 'watch-again') {
        side.client.setWatchWanted(true);
        await awaitStep('answer WatchChecks and GetChecks', () => replyCount() === replyCountBefore + 2);
    } else if (step === 'unwatch') {
        side.client.setWatchWanted(false);
        await awaitStep('answer UnwatchChecks', () => replyCount() === replyCountBefore + 1);
    }
}

/**
 * Puts the exchange to the program and records it.
 *
 * @param {Gio.DBusConnection} connection - The client's connection.
 * @param {TemporaryGate} gate - The program's gate (checksGateFiles.js).
 * @returns {Promise<{entries: object[], stepEnds: number[], toldCounts: Array<number|null>}>} What the client's link
 *     was handed, the count of entries at the end of each step, and the client's tellings.
 */
export async function recordChecksExchange(connection, gate) {
    const nowUsec = GLib.get_real_time();
    let arrivalMinutes = 10;
    const writeTicket = label => gate.writeTicket({
        arrivalUsec: nowUsec - arrivalMinutes-- * MICROSECONDS_PER_MINUTE, pid: 4100 + arrivalMinutes, label,
        reason: `waiting for memory: ${label}`,
    });
    const firstTicketPath = writeTicket('npm test');
    const heardAtSeconds = Math.floor(nowUsec / MICROSECONDS_PER_SECOND);
    gate.writeMachine({name: MACHINE_NAME, checkedAtSeconds: heardAtSeconds, load1: 6.2,
        jobStartedAtSeconds: heardAtSeconds - MACHINE_JOB_AGE_SECONDS});
    const side = {client: null, entries: [], toldCounts: []};
    const stepEnds = [];
    try {
        for (const step of STEPS) {
            const changeCountBefore = side.entries.filter(entry => entry.kind === CHANGED_ENTRY).length;
            const changeCount = () => side.entries.filter(entry => entry.kind === CHANGED_ENTRY).length;
            await takeClientAction(step, side, () => makeRecordedClient(connection));
            if (step === 'touch-ticket') {
                gate.touchTicket(firstTicketPath);
                await delay(QUIET_WAIT_MS);
            } else if (step === 'add-ticket') {
                writeTicket('cargo test');
                await awaitStep('send the added ticket', () => changeCount() > changeCountBefore);
                await delay(QUIET_WAIT_MS);
            } else if (step === 'add-ticket-unwatched') {
                writeTicket('pre-commit');
                await delay(QUIET_WAIT_MS);
            }
            stepEnds.push(side.entries.length);
        }
        // Copies taken before the client goes: its teardown's UnwatchChecks is answered after the steps (by NoReply,
        // once the program has stopped), and no answer after the last step is part of the exchange.
        return {entries: [...side.entries], stepEnds, toldCounts: [...side.toldCounts]};
    } finally {
        side.client?.destroy();
    }
}

/**
 * The checks of the last entry of a step that carries them, and the time of its ChecksChanged.
 *
 * @param {object[]} stepEntries - One step's entries.
 * @returns {{checks: object|null|undefined, publishedAtUsec: number|null}} undefined checks when none carries any.
 */
function checksOfStep(stepEntries) {
    const payloads = stepEntries.filter(entry => entry.text !== null).map(entry => JSON.parse(entry.text));
    const changed = stepEntries.filter(entry => entry.kind === CHANGED_ENTRY).map(entry => JSON.parse(entry.text));
    const lastWithChecks = payloads.findLast(payload => 'checks' in payload);
    return {checks: lastWithChecks?.checks, publishedAtUsec: changed.at(-1)?.publishedAtUsec ?? null};
}

/**
 * Owns the sampler's bus name on a connection, once the program has let it go.
 *
 * @param {Gio.DBusConnection} connection - The double's connection.
 * @returns {Promise<() => void>} Releases the name.
 */
async function ownSamplerName(connection) {
    const watch = watchBusName(connection);
    try {
        await waitForFreeName(watch);
    } finally {
        watch.stop();
    }
    let isOwned = false;
    const ownerId = Gio.bus_own_name_on_connection(connection, CHECKS_BUS_NAME, Gio.BusNameOwnerFlags.NONE, () => {
        isOwned = true;
    }, null);
    await awaitStep('own the sampler\'s name for the double', () => isOwned);
    return () => Gio.bus_unown_name(ownerId);
}

/**
 * Puts the program's exchange to the double: in each step its gate gets the checks the program gave in it, then the
 * client is driven as it was, and the double ticks where the program ticked.
 *
 * @param {{entries: object[], stepEnds: number[]}} programResult - From recordChecksExchange.
 * @returns {Promise<{entries: object[], toldCounts: Array<number|null>}>} What the double's client was handed.
 */
export async function replayChecksExchange(programResult) {
    const firstState = JSON.parse(programResult.entries.find(entry => entry.text !== null).text);
    const checksGate = new FakeChecksGate(null);
    const serviceConnection = openPrivateBusConnection();
    const clientConnection = openPrivateBusConnection();
    let publishedAtUsec = null;
    let double = null;
    let releaseName = () => {};
    const side = {client: null, entries: [], toldCounts: []};
    try {
        double = new ChecksServiceDouble(checksGate, serviceConnection, {
            serviceStartedAtUsec: firstState.serviceStartedAtUsec,
            nowRealUsec: () => {
                if (publishedAtUsec === null)
                    throw new Error('the double sent a ChecksChanged the program did not');
                return publishedAtUsec;
            },
        });
        releaseName = await ownSamplerName(serviceConnection);
        let stepStart = 0;
        for (const [index, step] of STEPS.entries()) {
            const stepEnd = programResult.stepEnds[index];
            const {checks, publishedAtUsec: stepPublishedAtUsec} =
                checksOfStep(programResult.entries.slice(stepStart, stepEnd));
            stepStart = stepEnd;
            if (checks !== undefined)
                checksGate.checks = checks;
            publishedAtUsec = stepPublishedAtUsec;
            await takeClientAction(step, side, () => makeRecordedClient(clientConnection));
            if (TICKED_STEPS.has(step)) {
                double.tick();
                // The signal left before this round trip's answer, so it has arrived once that has.
                await awaitBusRoundTrip(serviceConnection);
                await awaitBusRoundTrip(clientConnection);
            }
        }
        return {entries: [...side.entries], toldCounts: [...side.toldCounts]};
    } finally {
        side.client?.destroy();
        releaseName();
        double?.destroy();
        for (const connection of [clientConnection, serviceConnection])
            await closeConnection(connection);
    }
}

/**
 * Asserts that both sides handed the client the same texts in the same order, that the client made the same of them,
 * and that the exchange held what it is for.
 *
 * @param {{entries: object[], toldCounts: Array<number|null>}} programResult - From recordChecksExchange.
 * @param {{entries: object[], toldCounts: Array<number|null>}} doubleResult - From replayChecksExchange.
 * @returns {void}
 */
export function assertChecksDoubleGaveWhatProgramGave(programResult, doubleResult) {
    assertEqual(doubleResult.entries, programResult.entries);
    assertEqual(doubleResult.toldCounts, programResult.toldCounts);
    const replies = programResult.entries.filter(entry => entry.kind === REPLY_ENTRY);
    const changes = programResult.entries.filter(entry => entry.kind === CHANGED_ENTRY)
        .map(entry => JSON.parse(entry.text).checks);
    const answeredChecks = replies.filter(entry => entry.text !== null).map(entry => JSON.parse(entry.text).checks);
    assertEqual({
        calls: replies.map(entry => entry.call),
        answeredCounts: answeredChecks.map(checks => checks?.waitingCount ?? null),
        answeredMachines: answeredChecks.map(checks => checks?.machines.map(machine => machine.name) ?? null),
        changedCounts: changes.map(checks => checks?.waitingCount ?? null),
    }, {
        calls: ['GetChecks', 'WatchChecks', 'GetChecks', 'UnwatchChecks', 'WatchChecks', 'GetChecks'],
        answeredCounts: [1, 1, 3],
        answeredMachines: [[MACHINE_NAME], [MACHINE_NAME], [MACHINE_NAME]],
        changedCounts: [2],
    });
}
