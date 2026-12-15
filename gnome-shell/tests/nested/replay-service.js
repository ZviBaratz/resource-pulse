// Test double for scripts/resource-pulse-nested.sh: in the harness's replay mode alone (`start --replay`), the run's
// copy of this file stands in for the sampler (the compiled program, which the harness's real-service mode runs) on
// the nested run's PRIVATE session bus, and publishes synthetic Samples from a seeded generator (replayGenerator.js),
// so every run of every version of the extension is measured against the same input.
//
// - It says exactly what the real service's protocol module builds: the interface, the bus name and both payloads
//   come from the given extension's own lib/protocol.js, and the tick and the history length from its
//   lib/constants.js, so it cannot drift from ResourcePulse1. It answers GetState, accepts WatchDetail and
//   UnwatchDetail, and publishes one Sample every SAMPLE_INTERVAL_SECONDS once it owns the name, watched or not.
// - The scenario is the first word of $XDG_RUNTIME_DIR/rp-scenario (the run's run/rp-scenario, which the harness's
//   `scenario` request writes with a token new to each request), read on every tick; with no such file, or a word
//   that is not a scenario, busy plays. Each new request, the word already playing included, starts that scenario's
//   sequence again from the fixed seed, refills the histories from it and numbers the Samples from 1 again, which
//   makes the client re-read GetState, as after a real service restart. Reading the same request again does not.
// - With a checks fixture (the harness's `start --replay --checks fixture`: the run's state/checks-fixture.json, its
//   second argument), it serves the checks queue too, Checks1, on the same object: checksServer.js's ChecksServer,
//   the class the tests' double is, over that file (checksFileGate.js), held to the double's rules (watches per
//   caller, dropped with its name; nothing read with no watch; the first watch reads; a GetChecks with no watch
//   reads for that answer). Its payloads and its rule of a change come from the given extension's own
//   lib/checksProtocol.js and lib/checksHour.js. It has no timer of its own: while a watch is held, each tick looks at
//   the file's modification time right after its Sample is sent, reads it again when that time differs, and sends one
//   ChecksChanged when the checks differ by isSameChecks. Without that argument it serves no Checks1, as a sampler
//   from before the checks queue.
// - It reads that word and that file and nothing else: no /proc and no cgroup file.
// - It serves only on the private session bus of the run named by RESOURCE_PULSE_NESTED_DIR, and refuses any other
//   before connecting: it owns the real service's bus name, so it must never answer on the live session bus. That
//   directory must be one the harness could have made, and the address never a list.
//
// Usage (inside a run's environment): gjs -m replay-service.js <extension dir> [<checks fixture>]
// Exit status: 0 when the bus connection closes after the name was owned; 1 when it cannot connect, cannot export
// its objects or never owns the name; 2 for a bad argument, a bus that is not the run's, or an extension directory
// it cannot load its modules from.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {
    NESTED_RUN_DIR_VARIABLE, SESSION_BUS_ADDRESS_VARIABLE, connectToBus, isRunPrivateSessionBusAddress,
} from './privateSessionBus.js';
import {ChecksFileGate} from './checksFileGate.js';
import {ChecksServer} from './checksServer.js';
import {
    DEFAULT_REPLAY_SCENARIO_NAME, REPLAY_TOTAL_MEMORY_BYTES, ReplayAppScanner, ReplayGenerator, ReplayHistories,
    isNewScenarioRequest, parseScenarioRequest,
} from './replayGenerator.js';

const LOG_PREFIX = 'replay-service:';
const EXIT_STATUS_SUCCESS = 0;
const EXIT_STATUS_FAILURE = 1;
const EXIT_STATUS_REFUSED = 2;
/** The extension's two modules the service speaks through, relative to the extension directory. */
const EXTENSION_CONSTANTS_RELATIVE_PATH = 'lib/constants.js';
const EXTENSION_PROTOCOL_RELATIVE_PATH = 'lib/protocol.js';
/** The extension's two modules the checks queue is served through, with a checks fixture alone. */
const EXTENSION_CHECKS_PROTOCOL_RELATIVE_PATH = 'lib/checksProtocol.js';
const EXTENSION_CHECKS_HOUR_RELATIVE_PATH = 'lib/checksHour.js';
/** The scenario word's file, in the runtime dir. */
const SCENARIO_FILE_NAME = 'rp-scenario';
/** wrapJSObject calls <Method><suffix>(parameters, invocation) for a method it finds no plain handler for. */
const INVOCATION_HANDLER_SUFFIX = 'Async';
/** GetState's reply as a GLib.Variant type: one string, the state JSON. */
const GET_STATE_REPLY_SIGNATURE = '(s)';
/** The standard D-Bus error GetState answers with when its state could not be built. */
const DBUS_FAILED_ERROR_NAME = 'org.freedesktop.DBus.Error.Failed';
const CLOCK_LABEL_FORMAT = '%H:%M';
const PERCENT = 100;

// The rest of each snapshot: fixed figures, or a fixed share of the CPU figure. The pressure and the swap on disk
// come from the generator, which plays them per scenario.
const PERFORMANCE_CLUSTER_CPU_RATIO = 1.3;
const EFFICIENCY_CLUSTER_CPU_RATIO = 0.7;
const ZRAM_USED_GIBIBYTES = 1.6;
const ZRAM_RAM_GIBIBYTES = 0.4;
// The apps (both winners and both rankings) come from replayGenerator.js ReplayAppScanner, ranked afresh as often as
// the real sampler scans them and held between; a row reads them as the extension's reader does.

/**
 * Loads the extension's constants and protocol modules from its directory, and with a checks fixture its checks
 * protocol and its rule of a change of the checks.
 *
 * @param {string} extensionDirectoryPath - The extension's directory (the run's copy of it).
 * @param {boolean} isServingChecks - Whether the checks queue is served (a checks fixture was given).
 * @returns {Promise<{constants: object, protocol: object, checksModules: ?object}>} The module namespaces;
 *     checksModules is checksServer.js's ChecksServerModules, null when the checks are not served.
 * @throws {Error} When a module cannot be loaded.
 */
async function loadExtensionModules(extensionDirectoryPath, isServingChecks) {
    const extensionDirectory = Gio.File.new_for_path(extensionDirectoryPath);
    const moduleUri = relativePath => extensionDirectory.resolve_relative_path(relativePath).get_uri();
    const constants = await import(moduleUri(EXTENSION_CONSTANTS_RELATIVE_PATH));
    const protocol = await import(moduleUri(EXTENSION_PROTOCOL_RELATIVE_PATH));
    if (!isServingChecks)
        return {constants, protocol, checksModules: null};
    const checksProtocol = await import(moduleUri(EXTENSION_CHECKS_PROTOCOL_RELATIVE_PATH));
    const {isSameChecks} = await import(moduleUri(EXTENSION_CHECKS_HOUR_RELATIVE_PATH));
    return {constants, protocol, checksModules: {checksProtocol, isSameChecks}};
}

/**
 * Runs a callback that GLib or Gio calls, so that nothing it throws escapes into the main loop: it is logged.
 *
 * @param {string} callbackDescription - What the callback does, for the log.
 * @param {() => void} callback - The callback's body.
 * @returns {void}
 */
function runWithoutThrowing(callbackDescription, callback) {
    try {
        callback();
    } catch (error) {
        console.error(`${LOG_PREFIX} ${callbackDescription} failed: ${error?.stack ?? error}`);
    }
}

/** One run of the replay service: its D-Bus face, its scenario, its histories and its tick. */
class ReplayService {
    /**
     * Builds the D-Bus face; nothing is exported or owned until start().
     *
     * @param {{constants: object, protocol: object, checksModules: ?object}} extensionModules - The extension's
     *     lib/constants.js and lib/protocol.js, and with a checks fixture what the checks are served through.
     * @param {Gio.DBusConnection} connection - The run's private session bus.
     * @param {?string} checksFixturePath - The run's checks fixture, served as Checks1; null to serve no checks.
     */
    constructor({constants, protocol, checksModules}, connection, checksFixturePath) {
        this._constants = constants;
        this._protocol = protocol;
        this._checksModules = checksModules;
        this._checksFixturePath = checksFixturePath;
        /** The checks queue's server (checksServer.js), from start() with a checks fixture; null without one. */
        this._checksServer = null;
        this._connection = connection;
        this._mainLoop = new GLib.MainLoop(null, false);
        this._exitStatus = null;
        this._hasOwnedName = false;
        this._tickSourceId = null;
        this._serviceStartedAtUsec = GLib.get_real_time();
        this._generator = null;
        this._appScanner = null;
        this._sequence = 0;
        this._histories = null;
        this._latestSnapshot = null;
        this._latestSampledAtUsec = null;
        this._lastScenarioRequest = null;
        this._lastScenarioProblem = null;
        this._exportedObject = Gio.DBusExportedObject.wrapJSObject(protocol.RESOURCE_PULSE_INTERFACE_XML, {
            [`${protocol.GET_STATE_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: (_parameters, invocation) =>
                this._answerGetState(invocation),
            // Accepted and answered, as the client expects; replay publishes on every tick, watched or not.
            [protocol.WATCH_DETAIL_METHOD_NAME]: () => {},
            [protocol.UNWATCH_DETAIL_METHOD_NAME]: () => {},
        });
    }

    /**
     * Fills the histories, exports the object and asks for the name: publishing starts once it is owned.
     *
     * @returns {void}
     * @throws {GLib.Error} When the object cannot be exported.
     */
    start() {
        this._lastScenarioRequest = this._readScenarioRequest();
        this._restartWithScenario(this._lastScenarioRequest.scenarioName);
        this._exportedObject.export(this._connection, this._protocol.RESOURCE_PULSE_OBJECT_PATH);
        if (this._checksFixturePath !== null)
            this._startServingChecks();
        this._connection.connect('closed', () => runWithoutThrowing('the connection-closed handler',
            () => this._quit('the bus connection closed', EXIT_STATUS_SUCCESS)));
        Gio.bus_own_name_on_connection(this._connection, this._protocol.RESOURCE_PULSE_BUS_NAME,
            Gio.BusNameOwnerFlags.DO_NOT_QUEUE,
            () => runWithoutThrowing('the name-acquired handler', () => this._onNameAcquired()),
            () => runWithoutThrowing('the name-lost handler', () => this._onNameLost()));
    }

    /**
     * Exports Checks1 on the service's object, served from the checks fixture by the tests' double's own class.
     *
     * @returns {void}
     * @throws {GLib.Error} When the interface cannot be exported.
     */
    _startServingChecks() {
        const checksGate = new ChecksFileGate(this._checksFixturePath,
            problem => console.warn(`${LOG_PREFIX} ${problem}`));
        this._checksServer = new ChecksServer(this._checksModules, checksGate, this._connection, {
            serviceStartedAtUsec: this._serviceStartedAtUsec,
            nowRealUsec: () => GLib.get_real_time(),
        });
        console.log(`${LOG_PREFIX} serving the checks queue from ${this._checksFixturePath}`);
    }

    /**
     * Runs the main loop until the service quits.
     *
     * @returns {number} The process exit status.
     */
    runUntilQuit() {
        this._mainLoop.run();
        return this._exitStatus ?? EXIT_STATUS_SUCCESS;
    }

    /**
     * Starts the tick once the name is owned.
     *
     * @returns {void}
     */
    _onNameAcquired() {
        if (this._tickSourceId !== null)
            return;
        this._hasOwnedName = true;
        this._tickSourceId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
            this._constants.SAMPLE_INTERVAL_SECONDS, () => this._onTick());
        const busName = this._protocol.RESOURCE_PULSE_BUS_NAME;
        console.log(`${LOG_PREFIX} serving ${busName}, playing ${this._generator.scenarioName}`);
    }

    /**
     * Quits when the name is lost: a failure if it was never owned (another copy holds it), and the end of the run if
     * it was (only a closed connection takes it away).
     *
     * @returns {void}
     */
    _onNameLost() {
        const busName = this._protocol.RESOURCE_PULSE_BUS_NAME;
        if (this._hasOwnedName)
            this._quit(`lost ${busName}: the bus connection closed`, EXIT_STATUS_SUCCESS);
        else
            this._quit(`cannot own ${busName}: another copy holds it`, EXIT_STATUS_FAILURE);
    }

    /**
     * Stops the tick and the main loop once; the first reason sets the exit status.
     *
     * @param {string} reason - Why, for the log.
     * @param {number} exitStatus - The status the process will exit with.
     * @returns {void}
     */
    _quit(reason, exitStatus) {
        if (this._exitStatus !== null)
            return;
        this._exitStatus = exitStatus;
        console.log(`${LOG_PREFIX} quitting: ${reason}`);
        if (this._tickSourceId !== null) {
            GLib.source_remove(this._tickSourceId);
            this._tickSourceId = null;
        }
        this._checksServer?.destroy();
        this._checksServer = null;
        this._mainLoop.quit();
    }

    /**
     * One tick: publishes the next Sample, logging anything that throws, and keeps the tick going.
     *
     * @returns {boolean} GLib.SOURCE_CONTINUE.
     */
    _onTick() {
        runWithoutThrowing('a tick', () => this._publishNextSample());
        return GLib.SOURCE_CONTINUE;
    }

    /**
     * Restarts on a new scenario request (isNewScenarioRequest), then appends the next snapshot and sends it as one
     * Sample.
     *
     * @returns {void}
     */
    _publishNextSample() {
        const scenarioRequest = this._readScenarioRequest();
        if (isNewScenarioRequest(this._lastScenarioRequest, scenarioRequest))
            this._restartWithScenario(scenarioRequest.scenarioName);
        this._lastScenarioRequest = scenarioRequest;
        const snapshot = this._nextSnapshot();
        const appendedHistory = this._appendSnapshot(snapshot);
        this._sequence += 1;
        this._latestSampledAtUsec = GLib.get_real_time();
        const samplePayload = this._protocol.buildSamplePayload({
            snapshot, appendedHistory, sequence: this._sequence, sampledAtUsec: this._latestSampledAtUsec,
        });
        const sampleParameters = new GLib.Variant(this._protocol.SAMPLE_SIGNAL_SIGNATURE, [samplePayload]);
        this._exportedObject.emit_signal(this._protocol.SAMPLE_SIGNAL_NAME, sampleParameters);
        // The checks queue's one look a tick, right after the Sample, as the sampler takes it: nothing with no watch.
        this._checksServer?.tick();
    }

    /**
     * What the run's scenario file asks for (parseScenarioRequest): the default while there is none, or it names
     * none. A problem with the file is logged once, until the file names a scenario again.
     *
     * @returns {import('./replayGenerator.js').ScenarioRequest} The request read.
     */
    _readScenarioRequest() {
        const scenarioPath = GLib.build_filenamev([GLib.get_user_runtime_dir(), SCENARIO_FILE_NAME]);
        let scenarioBytes;
        try {
            [, scenarioBytes] = GLib.file_get_contents(scenarioPath);
        } catch (error) {
            // No file is the state before the first `scenario` request; anything else is worth a line.
            if (!error.matches?.(GLib.FileError, GLib.FileError.NOENT))
                this._reportScenarioProblem(`cannot read ${scenarioPath}: ${error.message}`);
            return parseScenarioRequest(null);
        }
        const scenarioRequest = parseScenarioRequest(new TextDecoder().decode(scenarioBytes));
        if (scenarioRequest.rejectedText !== null)
            this._reportScenarioProblem(`'${scenarioRequest.rejectedText}' in ${scenarioPath} names no scenario`);
        else
            this._lastScenarioProblem = null;
        return scenarioRequest;
    }

    /**
     * Logs a problem with the scenario file unless it is the one logged last, so a bad word logs once, not per tick.
     *
     * @param {string} problem - What is wrong.
     * @returns {void}
     */
    _reportScenarioProblem(problem) {
        if (problem === this._lastScenarioProblem)
            return;
        this._lastScenarioProblem = problem;
        console.warn(`${LOG_PREFIX} ${problem}; playing ${DEFAULT_REPLAY_SCENARIO_NAME}`);
    }

    /**
     * Starts a scenario's sequence from the fixed seed, and its apps from a first scan, refills the histories from it
     * and numbers the Samples from 1 again.
     *
     * @param {string} scenarioName - One of REPLAY_SCENARIO_NAMES.
     * @returns {void}
     * @throws {Error} When the extension's scan interval is not a whole number of its ticks (ReplayAppScanner).
     */
    _restartWithScenario(scenarioName) {
        // The real sampler's app scan interval while a detail watch is held, in its ticks: the replay's snapshots.
        const appScanIntervalSnapshots = this._constants.APP_SCAN_INTERVAL_SECONDS /
            this._constants.SAMPLE_INTERVAL_SECONDS;
        this._generator = new ReplayGenerator(scenarioName);
        this._appScanner = new ReplayAppScanner(appScanIntervalSnapshots);
        this._sequence = 0;
        this._histories = new ReplayHistories(this._constants.CARD_HISTORY_SAMPLES);
        for (let historyIndex = 0; historyIndex < this._constants.CARD_HISTORY_SAMPLES; historyIndex++)
            this._appendSnapshot(this._nextSnapshot());
        console.log(`${LOG_PREFIX} playing ${scenarioName} from the start of its sequence`);
    }

    /**
     * The next snapshot of the current scenario, in the real sampler's shape (lib/protocol.js's Snapshot).
     *
     * @returns {object} The snapshot.
     */
    _nextSnapshot() {
        const {cpuBusyPercent, usedMemoryBytes, pressureAvg10, diskSwapBytes} = this._generator.nextValues();
        const bytesPerGibibyte = this._constants.BYTES_PER_GIBIBYTE;
        const takenAtClockLabel = GLib.DateTime.new_now_local().format(CLOCK_LABEL_FORMAT);
        const performancePercent = Math.min(PERCENT, cpuBusyPercent * PERFORMANCE_CLUSTER_CPU_RATIO);
        const efficiencyPercent = cpuBusyPercent * EFFICIENCY_CLUSTER_CPU_RATIO;
        return {
            takenAtUsec: GLib.get_monotonic_time(),
            takenAtClockLabel,
            cpuBusyPercent,
            cpuClusters: {performancePercent, efficiencyPercent},
            memory: {usedBytes: usedMemoryBytes, totalBytes: REPLAY_TOTAL_MEMORY_BYTES},
            swap: {
                zramUsedBytes: ZRAM_USED_GIBIBYTES * bytesPerGibibyte,
                zramRamBytes: ZRAM_RAM_GIBIBYTES * bytesPerGibibyte,
                diskBytes: diskSwapBytes,
            },
            pressureAvg10,
            apps: this._appScanner.appsOfNextSnapshot(cpuBusyPercent),
            isComplete: true,
        };
    }

    /**
     * Appends a snapshot's two fractions and its three pressure percents to the histories (ReplayHistories, which
     * keeps the newest CARD_HISTORY_SAMPLES), and makes it the latest snapshot.
     *
     * @param {object} snapshot - A snapshot from _nextSnapshot.
     * @returns {object} What it appended: the Sample's appendedHistory.
     */
    _appendSnapshot(snapshot) {
        const appendedHistory = this._histories.append(snapshot);
        this._latestSnapshot = snapshot;
        return appendedHistory;
    }

    /**
     * Answers GetState with the state JSON, or with a D-Bus error when it could not be built: nothing it throws
     * reaches Gio.
     *
     * @param {Gio.DBusMethodInvocation} invocation - The call.
     * @returns {void}
     */
    _answerGetState(invocation) {
        let statePayload;
        try {
            statePayload = this._protocol.buildStatePayload({
                snapshot: this._latestSnapshot,
                histories: this._histories.stateHistories(),
                serviceStartedAtUsec: this._serviceStartedAtUsec,
                latestSampledAtUsec: this._latestSampledAtUsec,
                sequence: this._sequence,
            });
        } catch (error) {
            console.error(`${LOG_PREFIX} GetState failed: ${error?.stack ?? error}`);
            invocation.return_dbus_error(DBUS_FAILED_ERROR_NAME, `cannot build the state: ${error?.message ?? error}`);
            return;
        }
        invocation.return_value(new GLib.Variant(GET_STATE_REPLY_SIGNATURE, [statePayload]));
    }
}

/**
 * Checks the arguments and the bus, loads the extension's modules, connects, and serves until the connection closes.
 *
 * @param {string[]} argv - The arguments: the extension directory, then the checks fixture when the checks are served.
 * @returns {Promise<number>} The process exit status.
 */
async function main(argv) {
    const isArgumentCountTaken = argv.length === 1 || argv.length === 2;
    if (!isArgumentCountTaken || argv.some(argument => argument === '')) {
        console.error(`${LOG_PREFIX} usage: gjs -m replay-service.js <extension dir> [<checks fixture>]`);
        return EXIT_STATUS_REFUSED;
    }
    const [extensionDirectoryPath, checksFixturePath = null] = argv;
    const sessionBusAddress = GLib.getenv(SESSION_BUS_ADDRESS_VARIABLE);
    const nestedRunDir = GLib.getenv(NESTED_RUN_DIR_VARIABLE);
    if (!isRunPrivateSessionBusAddress(sessionBusAddress, nestedRunDir)) {
        const shownAddress = sessionBusAddress ?? '';
        console.error(`${LOG_PREFIX} refusing to serve on anything but the private session bus of the run in ` +
            `${NESTED_RUN_DIR_VARIABLE}, got: '${shownAddress}'`);
        return EXIT_STATUS_REFUSED;
    }
    let extensionModules;
    try {
        extensionModules = await loadExtensionModules(extensionDirectoryPath, checksFixturePath !== null);
    } catch (error) {
        console.error(`${LOG_PREFIX} cannot load the modules it speaks through (${EXTENSION_CONSTANTS_RELATIVE_PATH}, ` +
            `${EXTENSION_PROTOCOL_RELATIVE_PATH} and, with a checks fixture, ${EXTENSION_CHECKS_PROTOCOL_RELATIVE_PATH} ` +
            `and ${EXTENSION_CHECKS_HOUR_RELATIVE_PATH}) from ${extensionDirectoryPath}: ${error?.message ?? error}`);
        return EXIT_STATUS_REFUSED;
    }
    let connection;
    try {
        connection = connectToBus(sessionBusAddress);
    } catch (error) {
        console.error(`${LOG_PREFIX} cannot connect to ${sessionBusAddress}: ${error.message}`);
        return EXIT_STATUS_FAILURE;
    }
    const replayService = new ReplayService(extensionModules, connection, checksFixturePath);
    try {
        replayService.start();
    } catch (error) {
        console.error(`${LOG_PREFIX} cannot start: ${error?.stack ?? error}`);
        return EXIT_STATUS_FAILURE;
    }
    return replayService.runUntilQuit();
}

const exitStatus = await main(ARGV);
System.exit(exitStatus);
