// Serves the checks queue (Checks1) on a message bus, by the rules the sampler program (resource-pulse-sampler/) is
// held to, over a gate given to it: the tests' double (checksDouble.js, over a gate a row writes by hand) and the
// nested harness's replay service (replay-service.js, over the run's checks fixture file, checksFileGate.js) are both
// this class, so the two cannot answer differently.
// - The gate is read at the first watch, at a tick while any watch is held, and at a GetChecks made while none is,
//   for that answer alone. A tick with no watch reads nothing.
// - GetChecks() answers the checks read last, the start time and the real time of the latest ChecksChanged (null
//   before the first), the protocol written first. While a watch is held it does not read: what has changed since the
//   last tick goes to every watcher at the next one.
// - A tick sends one ChecksChanged when the checks read differ, as their reader reads them, from those read before,
//   and none when only time has passed (lib/checksHour.js's isSameChecks).
// - WatchChecks() / UnwatchChecks() are counted per caller (its unique bus name). A caller's watches all drop when its
//   name vanishes, so a client that crashes cannot leave a watch held. An unwatch with none held does nothing.
// The protocol's names, payloads and reader, and isSameChecks, are given by whoever makes it, from the extension it
// serves: this file imports nothing of the extension's, so the replay service's copy of it in a nested run uses the
// run's copy of the extension, as it does for ResourcePulse1. It never owns the bus name.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/** wrapJSObject calls `<Method>Async(parameters, invocation)` where one exists: the invocation names the caller. */
const INVOCATION_HANDLER_SUFFIX = 'Async';
const ONE_STRING_REPLY_SIGNATURE = '(s)';

/**
 * @typedef {object} ChecksGate
 * @property {() => (object|null)} read - The checks as they are now, as a checks object or null for a gate that cannot
 *     be read; the server runs them through the protocol's reader.
 */

/**
 * @typedef {object} ChecksServerModules
 * @property {object} checksProtocol - The extension's lib/checksProtocol.js namespace (its names, its interface, its
 *     builders and parseChecks).
 * @property {(earlierChecks: object|null, laterChecks: object|null) => boolean} isSameChecks - The extension's
 *     lib/checksHour.js isSameChecks.
 */

/** Serves Checks1 for a gate, until destroy(). */
export class ChecksServer {
    /**
     * Exports the interface at once on the protocol's object path.
     *
     * @param {ChecksServerModules} modules - What it speaks through.
     * @param {ChecksGate} gate - The gate it reads.
     * @param {Gio.DBusConnection} connection - Where it is exported.
     * @param {object} times - The times it writes.
     * @param {number} times.serviceStartedAtUsec - Real time it started, in microseconds.
     * @param {() => number} times.nowRealUsec - The wall clock, in microseconds.
     * @throws {GLib.Error} When the interface cannot be exported there.
     */
    constructor({checksProtocol, isSameChecks}, gate, connection, {serviceStartedAtUsec, nowRealUsec}) {
        this._protocol = checksProtocol;
        this._isSameChecks = isSameChecks;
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
        const {GET_CHECKS_METHOD_NAME, UNWATCH_CHECKS_METHOD_NAME, WATCH_CHECKS_METHOD_NAME} = checksProtocol;
        this._exportedObject = Gio.DBusExportedObject.wrapJSObject(checksProtocol.CHECKS_INTERFACE_XML, {
            [`${GET_CHECKS_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: (_parameters, invocation) =>
                this._answer(invocation, () => this._checksStateReply()),
            [`${WATCH_CHECKS_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: (_parameters, invocation) =>
                this._answer(invocation, () => this._addWatch(invocation.get_sender())),
            [`${UNWATCH_CHECKS_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: (_parameters, invocation) =>
                this._answer(invocation, () => this._removeWatch(invocation.get_sender())),
        });
        this._exportedObject.export(connection, checksProtocol.CHECKS_OBJECT_PATH);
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
        if (this._isSameChecks(checksReadBefore, this._checksReadLast))
            return;
        this._latestPublishedAtUsec = this._nowRealUsec();
        const changedPayload = this._protocol.buildChecksChangedPayload({
            publishedAtUsec: this._latestPublishedAtUsec, checks: this._checksReadLast,
        });
        this._exportedObject.emit_signal(this._protocol.CHECKS_CHANGED_SIGNAL_NAME,
            new GLib.Variant(this._protocol.CHECKS_CHANGED_SIGNAL_SIGNATURE, [changedPayload]));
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
        return new GLib.Variant(ONE_STRING_REPLY_SIGNATURE, [this._protocol.buildChecksStatePayload({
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
        this._checksReadLast = this._protocol.parseChecks(this._gate.read());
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
