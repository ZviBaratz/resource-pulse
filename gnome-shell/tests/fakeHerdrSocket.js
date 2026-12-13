// A fake herdr for the rows that start the compiled sampler on a private bus: a desk of Claude Code sessions a row
// sets, served on a socket of the row's own from the runner's main loop. It speaks herdr's framing
// (resource-pulse-sampler/src/sessions/herdr_protocol.rs): one JSON request line, one reply line, then the connection
// closes. It answers `session.snapshot` with the desk, and `pane.process_info` with no foreground process, so nothing
// about a session is known but what the snapshot says, and nothing of a sample moves by itself but its time; and it
// records each request to focus a workspace or a pane, which it grants unless a row says otherwise. A row may also have
// it fall silent: it then takes each request and never answers. fakeHerdrDesk.js is the other fake, a program of its
// own that moves its desk on by itself, for the tables that measure.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {deskSnapshot} from './herdrDesk.js';

const SNAPSHOT_METHOD = 'session.snapshot';
const PROCESS_INFO_METHOD = 'pane.process_info';
const FOCUS_METHODS = Object.freeze(['workspace.focus', 'pane.focus']);

/** A herdr whose agents a row sets and whose requests it counts. */
export class FakeHerdrSocket {
    /**
     * Starts answering at once.
     *
     * @param {string} socketPath - Where to listen; its directory must exist.
     * @param {object[]} agents - The desk's agents, as herdrDesk.js's deskAgent makes them.
     * @throws {GLib.Error} When the socket cannot be bound.
     */
    constructor(socketPath, agents) {
        /** @type {object[]} The desk's agents, which a row may change between samples. */
        this.agents = agents;
        this.snapshotCount = 0;
        /** How many connections it took, whether or not they asked anything. */
        this.connectionCount = 0;
        /** @type {Array<{method: string, params: object}>} Each request to focus, in the order they came. */
        this.focusRequests = [];
        /** @type {{code: string, message: string}|null} What herdr answers a request to focus; null to grant it. */
        this.focusError = null;
        /** Whether it answers nothing from now on, what it is asked being counted and recorded all the same. */
        this.isSilent = false;
        /** @type {Gio.SocketConnection[]} The connections it left unanswered, held so that they stay open. */
        this._unansweredConnections = [];
        this._socketService = new Gio.SocketService();
        this._socketService.add_address(Gio.UnixSocketAddress.new(socketPath), Gio.SocketType.STREAM,
            Gio.SocketProtocol.DEFAULT, null);
        this._socketService.connect('incoming', (_service, connection) => {
            this.connectionCount++;
            this._answerConnection(connection);
            return true;
        });
        this._socketService.start();
    }

    /**
     * Stops listening, and closes the connections left unanswered.
     *
     * @returns {void}
     */
    stop() {
        this._socketService.stop();
        this._socketService.close();
        for (const connection of this._unansweredConnections.splice(0))
            connection.close(null);
    }

    /**
     * @param {object} request - A request line, parsed.
     * @returns {object} The reply's `result` or `error`, without its id.
     */
    _answerFor(request) {
        if (FOCUS_METHODS.includes(request.method)) {
            this.focusRequests.push({method: request.method, params: request.params});
            return this.focusError === null ? {result: {type: 'ok'}} : {error: this.focusError};
        }
        switch (request.method) {
        case SNAPSHOT_METHOD:
            this.snapshotCount++;
            return {result: {type: 'session_snapshot', snapshot: deskSnapshot(this.agents)}};
        case PROCESS_INFO_METHOD: {
            const processInfo = {pane_id: request.params?.pane_id, foreground_processes: []};
            return {result: {type: 'pane_process_info', process_info: processInfo}};
        }
        default:
            return {error: {code: 'invalid_request', message: 'unknown method'}};
        }
    }

    /**
     * Answers one connection's request line, then closes it; or, when silent, leaves it open. A failure is printed:
     * the row then misses its sample.
     *
     * @param {Gio.SocketConnection} connection - A connection the socket took.
     * @returns {void}
     */
    _answerConnection(connection) {
        const lineReader = new Gio.DataInputStream({base_stream: connection.get_input_stream()});
        lineReader.read_line_async(GLib.PRIORITY_DEFAULT, null, (_stream, readResult) => {
            try {
                const [requestLine] = lineReader.read_line_finish_utf8(readResult);
                const request = JSON.parse(requestLine);
                const replyLine = `${JSON.stringify({id: request.id, ...this._answerFor(request)})}\n`;
                if (this.isSilent) {
                    this._unansweredConnections.push(connection);
                    return;
                }
                connection.get_output_stream().write_all(new TextEncoder().encode(replyLine), null);
            } catch (error) {
                printerr(`fake herdr: cannot answer: ${error.message}`);
            }
            connection.close(null);
        });
    }
}
