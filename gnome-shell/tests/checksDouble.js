// A test double for the checks queue the sampler program (resource-pulse-sampler/) is to serve on the session bus:
// lib/checksProtocol.js's Checks1, on the sampler's own object, over a gate a row writes by hand. Its answers define
// the surface the program serves, and the program is to be held to it:
// - The gate is read at the first watch, at a tick while any watch is held, and at a GetChecks made while none is,
//   for that answer alone. A tick with no watch reads nothing.
// - GetChecks() answers the checks read last, the start time and the real time of the latest ChecksChanged (null
//   before the first), the protocol written first. While a watch is held it does not read: what has changed since the
//   last tick goes to every watcher at the next one.
// - A tick sends one ChecksChanged when the checks read differ, as their reader reads them, from those read before,
//   and none when only time has passed (lib/checksHour.js's isSameChecks).
// - WatchChecks() / UnwatchChecks() are counted per caller (its unique bus name). A caller's watches all drop when its
//   name vanishes, so a client that crashes cannot leave a watch held. An unwatch with none held does nothing.
// A module of its own, registering no rows. It never owns the bus name: a row that needs the name owns it once this
// object is exported.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {isSameChecks} from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksHour.js';
import {
    CHECKS_CHANGED_SIGNAL_NAME, CHECKS_CHANGED_SIGNAL_SIGNATURE, CHECKS_INTERFACE_XML, CHECKS_OBJECT_PATH,
    GET_CHECKS_METHOD_NAME, UNWATCH_CHECKS_METHOD_NAME, WATCH_CHECKS_METHOD_NAME, buildChecksChangedPayload,
    buildChecksStatePayload, parseChecks,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';

/** wrapJSObject calls `<Method>Async(parameters, invocation)` where one exists: the invocation names the caller. */
const INVOCATION_HANDLER_SUFFIX = 'Async';
const ONE_STRING_REPLY_SIGNATURE = '(s)';

/** A checks gate written by hand: what a read of it finds, and how often it was read. */
export class FakeChecksGate {
    /** @param {object|null} checks - The checks object a read finds; null for a gate that cannot be read. */
    constructor(checks) {
        this.checks = checks;
        this.readCount = 0;
    }

    /** @returns {object|null} The checks as they are now. */
    read() {
        this.readCount++;
        return this.checks;
    }
}

/** Serves Checks1 for a FakeChecksGate, until destroy(). */
export class ChecksServiceDouble {
    /**
     * @param {FakeChecksGate} gate - The gate it reads.
     * @param {Gio.DBusConnection} connection - Where it is exported.
     * @param {object} times - The times it writes.
     * @param {number} times.serviceStartedAtUsec - Real time it started, in microseconds.
     * @param {() => number} times.nowRealUsec - The wall clock, in microseconds.
     */
    constructor(gate, connection, {serviceStartedAtUsec, nowRealUsec}) {
        this._gate = gate;
        this._connection = connection;
        this._serviceStartedAtUsec = serviceStartedAtUsec;
        this._nowRealUsec = nowRealUsec;
        this._latestPublishedAtUsec = null;
        this._checksReadLast = null;
        /** @type {Map<string, {watchCount: number, nameWatcherId: number}>} By the caller's unique name. */
        this._watchers = new Map();
        /** @type {string[]} Every call's method, in the order they arrived. */
        this.calledMethodNames = [];
        this._exportedObject = Gio.DBusExportedObject.wrapJSObject(CHECKS_INTERFACE_XML, {
            [`${GET_CHECKS_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: (_parameters, invocation) =>
                this._answer(invocation, () => this._checksStateReply()),
            [`${WATCH_CHECKS_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: (_parameters, invocation) =>
                this._answer(invocation, () => this._addWatch(invocation.get_sender())),
            [`${UNWATCH_CHECKS_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: (_parameters, invocation) =>
                this._answer(invocation, () => this._removeWatch(invocation.get_sender())),
        });
        this._exportedObject.export(connection, CHECKS_OBJECT_PATH);
    }

    /** @returns {number} How many watches are held, over every caller. */
    get watchCount() {
        return [...this._watchers.values()].reduce((sum, {watchCount}) => sum + watchCount, 0);
    }

    /**
     * The sampler's own tick: while any watch is held it reads the gate, and sends what changed.
     *
     * @returns {void}
     */
    tick() {
        if (this._watchers.size === 0)
            return;
        const checksReadBefore = this._checksReadLast;
        this._readGate();
        if (isSameChecks(checksReadBefore, this._checksReadLast))
            return;
        this._latestPublishedAtUsec = this._nowRealUsec();
        const changedPayload = buildChecksChangedPayload({
            publishedAtUsec: this._latestPublishedAtUsec, checks: this._checksReadLast,
        });
        this._exportedObject.emit_signal(CHECKS_CHANGED_SIGNAL_NAME,
            new GLib.Variant(CHECKS_CHANGED_SIGNAL_SIGNATURE, [changedPayload]));
    }

    /**
     * Stops serving, and following its callers.
     *
     * @returns {void}
     */
    destroy() {
        this._exportedObject.unexport();
        for (const sender of [...this._watchers.keys()])
            this._forgetWatcher(sender);
    }

    /**
     * Records a call and returns what its handler gives.
     *
     * @param {Gio.DBusMethodInvocation} invocation - The call.
     * @param {() => (GLib.Variant|null|void)} handle - Handles it; its reply, or nothing for a method that has none.
     * @returns {void}
     */
    _answer(invocation, handle) {
        this.calledMethodNames.push(invocation.get_method_name());
        invocation.return_value(handle() ?? null);
    }

    /** @returns {GLib.Variant} GetChecks's reply. */
    _checksStateReply() {
        if (this._watchers.size === 0)
            this._readGate();
        return new GLib.Variant(ONE_STRING_REPLY_SIGNATURE, [buildChecksStatePayload({
            serviceStartedAtUsec: this._serviceStartedAtUsec,
            latestPublishedAtUsec: this._latestPublishedAtUsec,
            checks: this._checksReadLast,
        })]);
    }

    /**
     * Reads the gate, as the protocol's reader reads what it finds.
     *
     * @returns {void}
     */
    _readGate() {
        this._checksReadLast = parseChecks(this._gate.read());
    }

    /**
     * Counts a watch for a caller, following its name from its first; the first of all reads the gate at once.
     *
     * @param {string} sender - The caller's unique name.
     * @returns {void}
     */
    _addWatch(sender) {
        if (this._watchers.size === 0)
            this._readGate();
        const watcher = this._watchers.get(sender) ?? {
            watchCount: 0,
            nameWatcherId: Gio.bus_watch_name_on_connection(this._connection, sender, Gio.BusNameWatcherFlags.NONE,
                null, () => this._forgetWatcher(sender)),
        };
        watcher.watchCount++;
        this._watchers.set(sender, watcher);
    }

    /**
     * Drops one of a caller's watches; nothing when it holds none.
     *
     * @param {string} sender - The caller's unique name.
     * @returns {void}
     */
    _removeWatch(sender) {
        const watcher = this._watchers.get(sender);
        if (watcher === undefined)
            return;
        watcher.watchCount--;
        if (watcher.watchCount === 0)
            this._forgetWatcher(sender);
    }

    /**
     * Drops every watch of a caller, and stops following its name.
     *
     * @param {string} sender - The caller's unique name.
     * @returns {void}
     */
    _forgetWatcher(sender) {
        const watcher = this._watchers.get(sender);
        if (watcher === undefined)
            return;
        this._watchers.delete(sender);
        Gio.bus_unwatch_name(watcher.nameWatcherId);
    }
}
