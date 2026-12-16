// samplerChecksClient.js with a fake link to the sampler (in place of serviceLink.js's), so every row runs under plain
// gjs, on no bus at all, in a fixed order: the link answers only when a row tells it to. The real link, against the
// tests' double of the sampler, is checks-link-dbus.test.js's, on a private bus.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {makeChecks} from './checksFixtures.js';
// Read through the namespace, so a missing export fails its row rather than the whole run.
import * as samplerChecksClientModule from
    '../extensions/resource-pulse@zvibaratz.github.io/samplerChecksClient.js';
import {RateLimitedLogger} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';
import {
    buildChecksChangedPayload, buildChecksStatePayload,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';

const OWNER = ':1.90';
const NEXT_OWNER = ':1.91';
const GET = 'GetChecks';
const WATCH = 'WatchChecks';
const UNWATCH = 'UnwatchChecks';
const UNKNOWN_METHOD = 'org.freedesktop.DBus.Error.UnknownMethod';
const UNKNOWN_INTERFACE = 'org.freedesktop.DBus.Error.UnknownInterface';
const NO_REPLY = 'org.freedesktop.DBus.Error.NoReply';
const STARTED_AT_USEC = 1_794_000_000_000_000;
const CHECKS = makeChecks();
const CHANGED_CHECKS = makeChecks({waitingCount: 17});
const CHECKS_WITHOUT_GATE = makeChecks({isGateInstalled: false, running: [], waiting: [], waitingCount: 0});

/** A fake link: records every call, in order, and answers the oldest unanswered one of a method when a row says. */
class FakeLink {
    /** @param {{onOwnerChanged: Function, onSignal: Function}} callbacks - The client's. */
    constructor({onOwnerChanged, onSignal}) {
        this.setNameOwner = onOwnerChanged;
        this._onSignal = onSignal;
        this.isDestroyed = false;
        /** @type {Array<{methodName: string, cancellable: Gio.Cancellable|null, onAnswered: Function|null}>} */
        this.calls = [];
    }

    /** @returns {string[]} The method of every call, in order. */
    get calledMethodNames() {
        return this.calls.map(call => call.methodName);
    }

    /** Records a call, as serviceLink.js's link takes it. */
    call(methodName, _parameters, cancellable, onAnswered) {
        this.calls.push({methodName, cancellable, onAnswered});
    }

    /** Records the destroy. */
    destroy() {
        this.isDestroyed = true;
    }

    /**
     * Answers the oldest unanswered call of a method.
     *
     * @param {string} methodName - The method.
     * @param {Error|null} error - Its failure, or null.
     * @param {GLib.Variant|null} [reply] - Its reply.
     * @returns {void}
     */
    answer(methodName, error, reply = null) {
        const call = this.calls.find(sent => sent.methodName === methodName && sent.onAnswered !== null);
        if (call === undefined)
            throw new Error(`no unanswered ${methodName} call`);
        const {onAnswered} = call;
        call.onAnswered = null;
        onAnswered(error, reply);
    }

    /** Answers the oldest unanswered GetChecks with checks. */
    answerChecks(checks) {
        const state = {serviceStartedAtUsec: STARTED_AT_USEC, latestPublishedAtUsec: null, checks};
        this.answer(GET, null, new GLib.Variant('(s)', [buildChecksStatePayload(state)]));
    }

    /** Fails the oldest unanswered call of a method with a remote D-Bus error of a name. */
    refuse(methodName, errorName) {
        this.answer(methodName, Gio.DBusError.new_for_dbus_error(errorName, 'No such interface'));
    }

    /** Sends a ChecksChanged with checks. */
    emitChecks(checks) {
        this.emit(new GLib.Variant('(s)', [buildChecksChangedPayload({publishedAtUsec: STARTED_AT_USEC, checks})]));
    }

    /** Sends a ChecksChanged with any parameters. */
    emit(parameters) {
        this._onSignal(parameters);
    }
}

/**
 * Builds a client on a fake link, recording how often it told of a change and what it logged.
 *
 * @param {object} [options] - The fixture's shape.
 * @param {boolean} [options.isWatchWanted] - Whether the watch is wanted before the owner is reported.
 * @param {() => void} [options.onChecksChanged] - Run at each telling.
 * @returns {{client: object, link: FakeLink, logged: string[], told: object[], tellingsBesideASample: boolean[]}}
 *     told has the client's checks and isAbsent at each telling, tellingsBesideASample whether each was of a change
 *     sent beside a Sample.
 */
function makeFixture({isWatchWanted = true, onChecksChanged = () => {}} = {}) {
    let link = null;
    const told = [];
    const tellingsBesideASample = [];
    const logged = [];
    const client = new samplerChecksClientModule.SamplerChecksClient({isFakeConnection: true}, {
        createLink: (_connection, callbacks) => {
            link = new FakeLink(callbacks);
            return link;
        },
        errorLog: new RateLimitedLogger({nowUsec: () => STARTED_AT_USEC, write: line => logged.push(line)}),
        onChecksChanged: ({isBesideASample}) => {
            told.push({checks: client.checks, isAbsent: client.isAbsent});
            tellingsBesideASample.push(isBesideASample);
            onChecksChanged();
        },
    });
    client.setWatchWanted(isWatchWanted);
    link.setNameOwner(OWNER);
    return {client, link, logged, told, tellingsBesideASample};
}

/**
 * A fixture whose sampler has answered its first GetChecks.
 *
 * @param {object} [options] - makeFixture's.
 * @returns {object} The fixture.
 */
function makeAnsweredFixture(options) {
    const fixture = makeFixture(options);
    fixture.link.answerChecks(CHECKS);
    return fixture;
}

test('sampler checks client: seen, it watches first and reads second, holds the checks read and tells of them once',
    () => {
        const {client, link, logged, told} = makeAnsweredFixture();
        assertEqual([link.calledMethodNames, told, client.isWatchHeld, logged],
            [[WATCH, GET], [{checks: CHECKS, isAbsent: false}], true, []]);
    });

test('sampler checks client: nothing is asked with no owner; covered, it reads once, to know whether there is ' +
    'anything to draw, watches nothing and holds no checks', () => {
    const {client, link, told} = makeAnsweredFixture({isWatchWanted: false});
    const calledWithOwner = [...link.calledMethodNames];
    const checksAfterAnswer = client.checks;
    link.setNameOwner(null);
    client.setWatchWanted(true);
    assertEqual([calledWithOwner, checksAfterAnswer, told, link.calledMethodNames, client.isWatchHeld],
        [[GET], null, [], [GET], false]);
});

test('sampler checks client: covered it lets the watch and the checks go, and seen again it watches and reads ' +
    'afresh, holding none until it is answered; setting what is already so changes nothing', () => {
    const {client, link, told} = makeAnsweredFixture();
    const held = [client.checks];
    client.setWatchWanted(true);
    held.push(client.checks);
    client.setWatchWanted(false);
    held.push(client.checks);
    client.setWatchWanted(false);
    client.setWatchWanted(true);
    held.push(client.checks);
    link.answerChecks(CHANGED_CHECKS);
    assertEqual([link.calledMethodNames, held, told.map(({checks}) => checks.waitingCount)],
        [[WATCH, GET, UNWATCH, WATCH, GET], [CHECKS, CHECKS, null, null], [18, 17]]);
});

test('sampler checks client: covered before the read is answered, the answer holds no checks and is not told; one ' +
    'that says there is nothing to draw is, covered or not', () => {
    const {client, link, told} = makeFixture();
    client.setWatchWanted(false);
    link.answerChecks(CHECKS);
    const afterPresent = [client.checks, told.length];
    const {client: absentClient, link: absentLink, told: absentTold} = makeFixture({isWatchWanted: false});
    absentLink.answerChecks(CHECKS_WITHOUT_GATE);
    assertEqual([afterPresent, absentTold, absentClient.isAbsent, absentLink.calledMethodNames],
        [[null, 0], [{checks: null, isAbsent: true}], true, [GET]]);
});

test('sampler checks client: a read is pending from coming into view until it is answered, whatever the answer; not ' +
    'while covered, and not once a change has brought the checks before it', () => {
    const {client, link} = makeFixture();
    const pending = [client.isReadPending];
    link.answerChecks(CHECKS);
    pending.push(client.isReadPending);
    client.setWatchWanted(false);
    pending.push(client.isReadPending);
    client.setWatchWanted(true);
    pending.push(client.isReadPending);
    link.refuse(GET, NO_REPLY);
    pending.push(client.isReadPending);
    const {client: changedClient, link: changedLink} = makeAnsweredFixture();
    changedClient.setWatchWanted(false);
    changedClient.setWatchWanted(true);
    changedLink.emitChecks(CHANGED_CHECKS);
    pending.push(changedClient.isReadPending);
    const {client: coveredClient} = makeFixture({isWatchWanted: false});
    pending.push(coveredClient.isReadPending);
    assertEqual(pending, [true, false, false, true, false, false, false]);
});

test('sampler checks client: at a Sample, a read that failed is asked again, once at a time, until one is answered; ' +
    'nothing is asked after an answer, while covered, or once destroyed', () => {
    const {client, link} = makeFixture();
    client.readAgainIfFailed();
    link.refuse(GET, NO_REPLY);
    client.readAgainIfFailed();
    client.readAgainIfFailed();
    link.answerChecks(CHECKS);
    client.readAgainIfFailed();
    const calledInView = [...link.calledMethodNames];
    const {client: coveredClient, link: coveredLink} = makeFixture({isWatchWanted: false});
    coveredLink.refuse(GET, NO_REPLY);
    coveredClient.readAgainIfFailed();
    const {client: destroyedClient, link: destroyedLink} = makeFixture();
    destroyedLink.refuse(GET, NO_REPLY);
    destroyedClient.destroy();
    destroyedClient.readAgainIfFailed();
    assertEqual([calledInView, client.checks, coveredLink.calledMethodNames, destroyedLink.calledMethodNames],
        [[WATCH, GET, GET], CHECKS, [GET], [WATCH, GET, UNWATCH]]);
});

test('sampler checks client: each change is held and told; one that comes with no watch held is dropped', () => {
    const {client, link, told} = makeAnsweredFixture();
    link.emitChecks(CHANGED_CHECKS);
    client.setWatchWanted(false);
    link.emitChecks(CHECKS);
    assertEqual([told.map(({checks}) => checks.waitingCount), client.checks], [[18, 17], null]);
});

test('sampler checks client: a change the sampler sent is told as beside a Sample, since it leaves just after its ' +
    'tick\'s Sample; the answer to a read is not, whatever came of it', () => {
    const {link, told, tellingsBesideASample} = makeFixture();
    link.refuse(GET, NO_REPLY);
    link.emitChecks(CHECKS);
    link.answerChecks(CHECKS);
    link.emitChecks(CHANGED_CHECKS);
    assertEqual([told.map(({checks}) => checks?.waitingCount ?? null), tellingsBesideASample],
        [[null, 18, 17], [false, false, true]]);
});

test('sampler checks client: a sampler from before Checks1 refuses both calls: no tile, no line in the journal and ' +
    'nothing more asked, whichever error it refuses with', () => {
    const outcomes = [UNKNOWN_METHOD, UNKNOWN_INTERFACE].map(errorName => {
        const {client, link, logged, told} = makeFixture();
        link.refuse(WATCH, errorName);
        link.refuse(GET, errorName);
        client.setWatchWanted(false);
        client.setWatchWanted(true);
        return [client.isAbsent, client.checks, client.isWatchHeld, told.length, link.calledMethodNames, logged];
    });
    assertEqual(outcomes, Array(2).fill([true, null, false, 1, [WATCH, GET], []]));
});

test('sampler checks client: a machine with no gate: no tile, its watch let go, and nothing more asked', () => {
    const {client, link, told} = makeFixture();
    link.answerChecks(CHECKS_WITHOUT_GATE);
    client.setWatchWanted(false);
    client.setWatchWanted(true);
    assertEqual([client.isAbsent, told.length, link.calledMethodNames, client.isWatchHeld],
        [true, 1, [WATCH, GET, UNWATCH], false]);
});

test('sampler checks client: a new owner is asked again, whatever the last one answered; the last one\'s checks ' +
    'go with it, isAbsent stays until it answers, and an answer the last one still owed is dropped', () => {
    const {client, link, told} = makeFixture();
    const answerOfTheFirstOwner = link.calls[1].onAnswered;
    link.refuse(GET, UNKNOWN_METHOD);
    link.setNameOwner(NEXT_OWNER);
    const isAbsentBeforeAnswer = client.isAbsent;
    link.answerChecks(CHECKS);
    link.setNameOwner(null);
    const heldWithNoOwner = [client.checks, client.isWatchHeld, client.isAbsent];
    link.setNameOwner(OWNER);
    answerOfTheFirstOwner(Gio.DBusError.new_for_dbus_error(UNKNOWN_METHOD, 'late'), null);
    assertEqual([isAbsentBeforeAnswer, heldWithNoOwner, client.isAbsent, client.checks,
        told.map(({isAbsent}) => isAbsent), link.calledMethodNames],
    [true, [null, false, false], false, null, [true, false], [WATCH, GET, WATCH, GET, WATCH, GET]]);
});

test('sampler checks client: only the answer to the latest read is taken', () => {
    const {client, link, told} = makeFixture();
    client.setWatchWanted(false);
    client.setWatchWanted(true);
    link.answerChecks(CHANGED_CHECKS);
    const checksAfterTheFirst = client.checks;
    link.answerChecks(CHECKS);
    assertEqual([checksAfterTheFirst, client.checks, told.length], [null, CHECKS, 1]);
});

test('sampler checks client: checks the sampler could not read (null) leave none held, so nothing read before grows ' +
    'old, and are no absence; the next change is held again', () => {
    const {client, link} = makeAnsweredFixture();
    link.emitChecks(null);
    const afterUnreadable = [client.checks, client.isAbsent];
    link.emitChecks(CHANGED_CHECKS);
    const {client: unansweredClient, link: unansweredLink} = makeFixture();
    unansweredLink.answerChecks(null);
    assertEqual([afterUnreadable, client.checks, unansweredClient.checks, unansweredClient.isAbsent],
        [[null, false], CHANGED_CHECKS, null, false]);
});

test('sampler checks client: another failure, or an answer that cannot be read, is logged, once each, and told: ' +
    'nothing is known then; the next change asks for the checks whole', () => {
    const {client, link, logged, told} = makeFixture();
    link.refuse(GET, NO_REPLY);
    link.emitChecks(CHECKS);
    link.emitChecks(CHECKS);
    link.answer(GET, null, new GLib.Variant('(s)', ['not json']));
    const beforeReadable = [client.checks, client.isAbsent, told.length];
    link.emitChecks(CHECKS);
    link.answerChecks(CHECKS);
    link.emit(new GLib.Variant('(u)', [7]));
    link.emit(new GLib.Variant('(s)', ['[]']));
    assertEqual([beforeReadable, link.calledMethodNames, client.checks, told.length, logged.length],
        [[null, false, 2], [WATCH, GET, GET, GET], CHECKS, 3, 3]);
});

test('sampler checks client: seen again, a read that fails leaves no checks from before; and after a sampler with ' +
    'nothing to draw, a new owner whose read fails is no absence, so it is asked again when next seen', () => {
    const {client, link} = makeAnsweredFixture();
    client.setWatchWanted(false);
    client.setWatchWanted(true);
    link.refuse(GET, NO_REPLY);
    const checksAfterFailure = client.checks;
    const {client: absentClient, link: replacedLink} = makeFixture();
    replacedLink.refuse(GET, UNKNOWN_METHOD);
    replacedLink.setNameOwner(NEXT_OWNER);
    replacedLink.refuse(GET, NO_REPLY);
    const isAbsentAfterFailure = absentClient.isAbsent;
    absentClient.setWatchWanted(false);
    absentClient.setWatchWanted(true);
    replacedLink.answerChecks(CHECKS);
    assertEqual([checksAfterFailure, isAbsentAfterFailure, absentClient.checks], [null, false, CHECKS]);
});

test('sampler checks client: destroyed, it lets a held watch go with a call no cancel stops, cancels the rest, ends ' +
    'the link and tells nothing more', () => {
    const {client, link, told, logged} = makeFixture();
    const readCall = link.calls[1];
    client.destroy();
    client.destroy();
    link.answerChecks(CHECKS);
    link.emitChecks(CHECKS);
    link.setNameOwner(NEXT_OWNER);
    client.setWatchWanted(false);
    assertEqual([link.calledMethodNames, link.calls[2].cancellable, readCall.cancellable.is_cancelled(),
        link.isDestroyed, told.length, logged], [[WATCH, GET, UNWATCH], null, true, true, 0, []]);
});

test('sampler checks client: destroyed by the callback it tells, it stops there; a callback that throws is logged, ' +
    'never thrown', () => {
    const fixture = makeFixture({onChecksChanged: () => fixture.client.destroy()});
    fixture.link.answerChecks(CHECKS_WITHOUT_GATE);
    const throwing = makeFixture({
        onChecksChanged: () => {
            throw new Error('a tile that fails');
        },
    });
    throwing.link.answerChecks(CHECKS);
    assertEqual([fixture.link.calledMethodNames, throwing.logged.length, throwing.client.checks],
        [[WATCH, GET, UNWATCH], 1, CHECKS]);
});

test('sampler checks client: whether the current owner has answered: not before an owner, nor before its answer; ' +
    'yes for checks read and for nothing to draw; no again after a read that failed, and after the owner ' +
    'leaves', () => {
    const answered = [];
    const {client, link} = makeFixture();
    answered.push(client.hasOwnerAnswered);
    link.answerChecks(CHECKS);
    answered.push(client.hasOwnerAnswered);
    link.setNameOwner(null);
    answered.push(client.hasOwnerAnswered);
    link.setNameOwner(NEXT_OWNER);
    link.answer(GET, Gio.DBusError.new_for_dbus_error(NO_REPLY, 'timed out'));
    answered.push(client.hasOwnerAnswered);
    client.readAgainIfFailed();
    link.answerChecks(CHECKS_WITHOUT_GATE);
    answered.push(client.hasOwnerAnswered);
    assertEqual(answered, [false, true, false, false, true]);
});

test('sampler checks client: whether the watch is wanted, as it was last told: not before it is told, whether or not ' +
    'an owner holds the name; yes once wanted, with no owner too, so a drawing tells a sampler gone from one that ' +
    'is covered; no once let go', () => {
    const wanted = [];
    const {client, link} = makeFixture({isWatchWanted: false});
    wanted.push(client.isWatchWanted);
    link.setNameOwner(null);
    client.setWatchWanted(true);
    wanted.push(client.isWatchWanted, client.isWatchHeld);
    client.setWatchWanted(false);
    wanted.push(client.isWatchWanted);
    assertEqual(wanted, [false, true, false, false]);
});
