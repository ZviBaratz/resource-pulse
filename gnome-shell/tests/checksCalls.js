// Calls of the checks interface (lib/checksProtocol.js's Checks1) from a client on a private bus, and the record of
// what the client was sent, for the rows that hold the compiled sampler to it (sampler-checks-dbus.test.js). Its
// record can also take the program's Samples, in the order they arrived among the ChecksChanged, for the row that says
// where in a tick a change is sent. It registers no rows.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {awaitBusRoundTrip, callMethod, subscribeToSamples} from './busCalls.js';
import {
    CHECKS_CHANGED_SIGNAL_NAME, CHECKS_INTERFACE_NAME, CHECKS_OBJECT_PATH, parseChecksChangedPayload,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';

/** What an entry of a record is: a reply (or an error reply) to a call, a ChecksChanged, or a Sample. */
export const REPLY_ENTRY = 'reply';
export const CHANGED_ENTRY = 'changed';
export const SAMPLE_ENTRY = 'sample';

/** What one client was sent, in the order it arrived: every ChecksChanged, and the reply to each call it makes. */
export class ChecksRecord {
    /**
     * Use startChecksRecord, which also waits until the bus routes the signals.
     *
     * @param {Gio.DBusConnection} connection - The client.
     * @param {string} ownerName - The unique name of the service.
     * @param {boolean} isSampleRecorded - Whether the service's Samples are recorded too.
     */
    constructor(connection, ownerName, isSampleRecorded) {
        this._connection = connection;
        this._ownerName = ownerName;
        /** @type {Array<{kind: string, text: string|null, call: string|null, errorName: string|null}>} */
        this.entries = [];
        this._subscriptionId = connection.signal_subscribe(ownerName, CHECKS_INTERFACE_NAME,
            CHECKS_CHANGED_SIGNAL_NAME, CHECKS_OBJECT_PATH, null, Gio.DBusSignalFlags.NONE,
            (...signalArguments) => {
                const [text] = signalArguments.at(-1).deepUnpack();
                this.entries.push({kind: CHANGED_ENTRY, text, call: null, errorName: null});
            });
        this._stopSamples = isSampleRecorded
            ? subscribeToSamples(connection, ownerName,
                text => this.entries.push({kind: SAMPLE_ENTRY, text, call: null, errorName: null}))
            : () => {};
    }

    /** @returns {object[]} What each ChecksChanged said, as its reader reads it, in the order they arrived. */
    get changes() {
        return this.entries.filter(entry => entry.kind === CHANGED_ENTRY)
            .map(entry => parseChecksChangedPayload(entry.text));
    }

    /** @returns {string[]} The kind of every entry, in the order they arrived. */
    get kinds() {
        return this.entries.map(entry => entry.kind);
    }

    /**
     * Calls a method and records how it ended.
     *
     * @param {string} methodName - The method.
     * @returns {Promise<string|null>} The reply's text; null for a reply without one, and for an error reply.
     * @throws {GLib.Error} When no reply came: a time-out, a connection that closed.
     */
    async call(methodName) {
        const entry = {kind: REPLY_ENTRY, text: null, call: methodName, errorName: null};
        try {
            await callMethod(this._connection, {
                destination: this._ownerName,
                objectPath: CHECKS_OBJECT_PATH,
                interfaceName: CHECKS_INTERFACE_NAME,
                methodName,
                onReply: reply => {
                    [entry.text = null] = reply.deepUnpack();
                    this.entries.push(entry);
                },
            });
        } catch (error) {
            entry.errorName = error instanceof GLib.Error ? Gio.DBusError.get_remote_error(error) : null;
            if (entry.errorName === null)
                throw error;
            this.entries.push(entry);
        }
        return entry.text;
    }

    /**
     * Stops recording what the service sends.
     *
     * @returns {void}
     */
    stop() {
        this._connection.signal_unsubscribe(this._subscriptionId);
        this._stopSamples();
    }
}

/**
 * Starts a client's record.
 *
 * @param {Gio.DBusConnection} connection - The client.
 * @param {string} ownerName - The unique name of the service.
 * @param {{isSampleRecorded?: boolean}} [options] - Whether the service's Samples are recorded too.
 * @returns {Promise<ChecksRecord>} The record, once the bus routes the service's signals to the client.
 */
export async function startChecksRecord(connection, ownerName, {isSampleRecorded = false} = {}) {
    const record = new ChecksRecord(connection, ownerName, isSampleRecorded);
    await awaitBusRoundTrip(connection);
    return record;
}
