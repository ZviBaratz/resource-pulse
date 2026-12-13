// Calls of the sessions interface (lib/sessionsProtocol.js's Sessions1) from a client on a private bus, and the record
// of what the client was sent, for the rows that hold the compiled sampler to it (sampler-sessions-dbus.test.js) and
// the exchange that holds the tests' double to the sampler (sessionsConformance.js). It registers no rows.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {awaitBusRoundTrip, callMethod} from './busCalls.js';
import {
    SESSIONS_CHANGED_SIGNAL_NAME, SESSIONS_INTERFACE_NAME, SESSIONS_OBJECT_PATH, parseSessionsChangedPayload,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsProtocol.js';

/** What an entry of a record is: a reply (or an error reply) to a call, or a SessionsChanged. */
export const REPLY_ENTRY = 'reply';
export const CHANGED_ENTRY = 'changed';

/** What one client was sent, in the order it arrived: every SessionsChanged, and the reply to each call it makes. */
export class SessionsRecord {
    /**
     * Use startSessionsRecord, which also waits until the bus routes the signal.
     *
     * @param {Gio.DBusConnection} connection - The client.
     * @param {string} ownerName - The unique name of the service.
     */
    constructor(connection, ownerName) {
        this._connection = connection;
        this._ownerName = ownerName;
        /**
         * `parameters` are the call's arguments, as the client gave them, for a call to be made again.
         *
         * @type {Array<{kind: string, text: string|null, call: string|null, parameters: GLib.Variant|null,
         *     errorName: string|null}>}
         */
        this.entries = [];
        this._subscriptionId = connection.signal_subscribe(ownerName, SESSIONS_INTERFACE_NAME,
            SESSIONS_CHANGED_SIGNAL_NAME, SESSIONS_OBJECT_PATH, null, Gio.DBusSignalFlags.NONE,
            (...signalArguments) => {
                const [text] = signalArguments.at(-1).deepUnpack();
                this.entries.push({kind: CHANGED_ENTRY, text, call: null, parameters: null, errorName: null});
            });
    }

    /** @returns {object[]} What each SessionsChanged said, as its reader reads it, in the order they arrived. */
    get changes() {
        return this.entries.filter(entry => entry.kind === CHANGED_ENTRY)
            .map(entry => parseSessionsChangedPayload(entry.text));
    }

    /**
     * Calls a method and records how it ended.
     *
     * @param {string} methodName - The method.
     * @param {GLib.Variant|null} [parameters] - Its arguments.
     * @returns {Promise<string|null>} The reply's text; null for a reply without one, and for an error reply.
     * @throws {GLib.Error} When no reply came: a time-out, a connection that closed.
     */
    async call(methodName, parameters = null) {
        const entry = {kind: REPLY_ENTRY, text: null, call: methodName, parameters, errorName: null};
        try {
            await callMethod(this._connection, {
                destination: this._ownerName,
                objectPath: SESSIONS_OBJECT_PATH,
                interfaceName: SESSIONS_INTERFACE_NAME,
                methodName,
                parameters,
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
    }
}

/**
 * Starts a client's record.
 *
 * @param {Gio.DBusConnection} connection - The client.
 * @param {string} ownerName - The unique name of the service.
 * @returns {Promise<SessionsRecord>} The record, once the bus routes the service's signal to the client.
 */
export async function startSessionsRecord(connection, ownerName) {
    const record = new SessionsRecord(connection, ownerName);
    await awaitBusRoundTrip(connection);
    return record;
}
