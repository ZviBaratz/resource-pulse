// A test double for the checks queue the sampler program (resource-pulse-sampler/) is to serve on the session bus:
// lib/checksProtocol.js's Checks1, on the sampler's own object, over a gate a row writes by hand. Its answers define
// the surface the program serves, and the program is to be held to it. The rules are nested/checksServer.js's, which
// this double is, given the checkout's own lib/checksProtocol.js and lib/checksHour.js; the nested harness's replay
// service serves the same class over a file.
// A module of its own, registering no rows. It never owns the bus name: a row that needs the name owns it once this
// object is exported.
import {isSameChecks} from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksHour.js';
import * as checksProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';
import {ChecksServer} from './nested/checksServer.js';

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

/** Serves Checks1 for a FakeChecksGate, until destroy(): nested/checksServer.js's ChecksServer, on the checkout's lib. */
export class ChecksServiceDouble extends ChecksServer {
    /**
     * @param {FakeChecksGate} gate - The gate it reads.
     * @param {import('gi://Gio').default.DBusConnection} connection - Where it is exported.
     * @param {object} times - The times it writes.
     * @param {number} times.serviceStartedAtUsec - Real time it started, in microseconds.
     * @param {() => number} times.nowRealUsec - The wall clock, in microseconds.
     */
    constructor(gate, connection, times) {
        super({checksProtocol, isSameChecks}, gate, connection, times);
    }
}
