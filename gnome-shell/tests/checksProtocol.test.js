// lib/checksProtocol.js: the Checks1 names written out, the JSON both ways, and how a reader meets a newer or an older
// sender. What GDBus makes of the interface is pinned by checks-link-dbus.test.js on a private bus.
import {test, assertEqual} from './harness.js';
import {machineJob, makeChecks, otherMachine, runningCheck, waitingCheck} from './checksFixtures.js';
import {SHAPE_SAMPLES} from './secretShapeSamples.js';
import * as checksProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';

const STARTED_AT_USEC = 1_794_000_000_000_000;
const PUBLISHED_AT_USEC = 1_794_000_002_000_000;
const REDACTED = '—';
const SECRET_SHAPED_TEXT = SHAPE_SAMPLES['aws-access-key-id'];
const HOLD = {sinceUsec: STARTED_AT_USEC, waitsOn: 'memory', reason: 'memory: needs 10240 MiB available'};
const STATE = {serviceStartedAtUsec: STARTED_AT_USEC, latestPublishedAtUsec: PUBLISHED_AT_USEC};

test('checks protocol: the names on the bus: Checks1 under the sampler\'s name, on its object, and its four members',
    () => {
        const {
            CHECKS_BUS_NAME, CHECKS_CHANGED_SIGNAL_NAME, CHECKS_CHANGED_SIGNAL_SIGNATURE, CHECKS_INTERFACE_NAME,
            CHECKS_OBJECT_PATH, CHECKS_PROTOCOL_VERSION, GET_CHECKS_METHOD_NAME, UNWATCH_CHECKS_METHOD_NAME,
            WATCH_CHECKS_METHOD_NAME,
        } = checksProtocol;
        assertEqual([CHECKS_BUS_NAME, CHECKS_OBJECT_PATH, CHECKS_INTERFACE_NAME, GET_CHECKS_METHOD_NAME,
            WATCH_CHECKS_METHOD_NAME, UNWATCH_CHECKS_METHOD_NAME, CHECKS_CHANGED_SIGNAL_NAME,
            CHECKS_CHANGED_SIGNAL_SIGNATURE, CHECKS_PROTOCOL_VERSION],
        ['io.github.zvibaratz.ResourcePulse1', '/io/github/zvibaratz/ResourcePulse1',
            'io.github.zvibaratz.ResourcePulse.Checks1', 'GetChecks', 'WatchChecks', 'UnwatchChecks', 'ChecksChanged',
            '(s)', 1]);
    });

test('checks protocol: a state and a change read back as they were built, held or running, the numbers of the state ' +
    'before its checks', () => {
    const runningState = {...STATE, checks: makeChecks()};
    const heldState = {...STATE, checks: makeChecks({running: [], hold: HOLD, latest: null})};
    const change = {publishedAtUsec: PUBLISHED_AT_USEC, checks: makeChecks()};
    const stateText = checksProtocol.buildChecksStatePayload(runningState);
    assertEqual([
        checksProtocol.parseChecksStatePayload(stateText),
        checksProtocol.parseChecksStatePayload(checksProtocol.buildChecksStatePayload(heldState)),
        checksProtocol.parseChecksChangedPayload(checksProtocol.buildChecksChangedPayload(change)),
        Object.keys(JSON.parse(stateText)),
    ], [{protocol: 1, ...runningState}, {protocol: 1, ...heldState}, change,
        ['protocol', 'serviceStartedAtUsec', 'latestPublishedAtUsec', 'checks']]);
});

test('checks protocol: a field no reader lists is ignored at any depth, and never written', () => {
    const machine = otherMachine('build-box');
    const checks = makeChecks({hold: HOLD, machines: [machine]});
    const newerChecks = {
        ...checks, queues: [{name: 'build-box'}], hold: {...HOLD, path: '/run/x'},
        running: checks.running.map(check => ({...check, command: 'npm test --verbose'})),
        machines: [{...machine, address: '10.0.0.2', jobs: machine.jobs.map(job => ({...job, command: 'npx vitest'}))}],
    };
    const builtChange = JSON.parse(checksProtocol.buildChecksChangedPayload({publishedAtUsec: 1, checks: newerChecks}));
    assertEqual([checksProtocol.parseChecks(newerChecks), builtChange.checks], [checks, checks]);
});

test('checks protocol: a field missing or of another type is null for itself alone; a list that is none is empty, ' +
    'and an entry that is no object is left out', () => {
    const emptyChecks = {isGateInstalled: null, running: [], waiting: [], waitingCount: null, hold: null, latest: null,
        hour: null, hourLastMinuteUsec: null, machines: []};
    const unreadableCheck = {label: REDACTED, isExclusive: false, arrivedAtUsec: null, neededMemoryBytes: null,
        sessionId: null, sessionName: null};
    const mistypedCheck = {label: 7, isExclusive: 'no', arrivedAtUsec: '1', neededMemoryBytes: -1, sessionId: 4,
        sessionName: {}};
    const mistypedChecks = {isGateInstalled: 1, running: 'npm test', waiting: [null, 3, {}, mistypedCheck],
        waitingCount: 1.5, hold: [], latest: 'none', hour: 60, hourLastMinuteUsec: 'now'};
    assertEqual([checksProtocol.parseChecks({}), checksProtocol.parseChecks(mistypedChecks),
        checksProtocol.parseChecks({hold: {waitsOn: 'the moon', reason: 2}, latest: {}})],
    [emptyChecks, {...emptyChecks, waiting: [unreadableCheck, unreadableCheck]},
        {...emptyChecks, hold: {sinceUsec: null, waitsOn: null, reason: null},
            latest: {label: REDACTED, endedAtUsec: null}}]);
});

test('checks protocol: text that is not a JSON object parses to null, and checks that are no object read as null',
    () => {
        const texts = ['', 'not json', '[]', '7', null, 12];
        assertEqual([texts.map(text => checksProtocol.parseChecksStatePayload(text)),
            texts.map(text => checksProtocol.parseChecksChangedPayload(text)),
            checksProtocol.parseChecksStatePayload('{"checks": []}').checks,
            checksProtocol.parseChecksChangedPayload('{}')],
        [texts.map(() => null), texts.map(() => null), null, {publishedAtUsec: null, checks: null}]);
    });

test('checks protocol: at most forty waiting checks are kept, the first; the count says how many there are', () => {
    const waiting = Array.from({length: 45}, (_, index) => waitingCheck(`check ${index}`, 60 - index));
    const readChecks = checksProtocol.parseChecks(makeChecks({waiting, waitingCount: 45}));
    assertEqual([readChecks.waiting.length, readChecks.waiting.at(-1).label, readChecks.waitingCount],
        [40, 'check 39', 45]);
});

test('checks protocol: a label, a session name and the gate\'s sentence that hold the shape of a credential are ' +
    'redacted, built or read', () => {
    const checks = makeChecks({
        running: [runningCheck(SECRET_SHAPED_TEXT, 1, {sessionName: SECRET_SHAPED_TEXT})],
        waiting: [waitingCheck(SECRET_SHAPED_TEXT, 1)],
        latest: {label: SECRET_SHAPED_TEXT, endedAtUsec: 1},
        hold: {...HOLD, reason: `a window is open: ${SECRET_SHAPED_TEXT}`},
    });
    const builtText = checksProtocol.buildChecksChangedPayload({publishedAtUsec: 1, checks});
    const {running, waiting, latest, hold} = checksProtocol.parseChecks(checks);
    assertEqual([builtText.includes(SECRET_SHAPED_TEXT), running[0].label, running[0].sessionName, waiting[0].label,
        latest.label, hold.reason], [false, ...Array(5).fill(REDACTED)]);
});

test('checks protocol: a label past 64 characters and a sentence past 300 are cut, ending in "…", and cut again ' +
    'read the same; a credential past the cut still redacts the whole; a session id past 257 is none', () => {
    const checks = makeChecks({
        running: [runningCheck('a'.repeat(65), 1, {sessionId: 'w'.repeat(258)}),
            runningCheck('b'.repeat(64), 1, {sessionId: 'w'.repeat(257)}),
            runningCheck(`${'c'.repeat(70)} ${SECRET_SHAPED_TEXT}`, 1, {sessionId: ''})],
        hold: {...HOLD, reason: 'd'.repeat(301)},
    });
    const readChecks = checksProtocol.parseChecks(checks);
    assertEqual([readChecks.running.map(check => check.label), readChecks.hold.reason,
        readChecks.running.map(check => check.sessionId?.length ?? null), checksProtocol.parseChecks(readChecks)],
    [[`${'a'.repeat(63)}…`, 'b'.repeat(64), REDACTED], `${'d'.repeat(299)}…`, [null, 257, null], readChecks]);
});

test('checks protocol: an hour keeps its length: a letter not known reads as a quiet minute, and only the newest ' +
    'sixty of a longer one are kept', () => {
    const readHour = hour => checksProtocol.parseChecks({hour}).hour;
    assertEqual([readHour('r?e.'), readHour(`e${'r'.repeat(60)}`), readHour('')], ['r.e.', 'r'.repeat(60), '']);
});

test('checks protocol: other machines read back as built, after the hour; a machine or a job with every field ' +
    'missing or of another type is null field by field, its name the redacted one, and a list that is none is ' +
    'empty', () => {
    const machines = [otherMachine('build-box'),
        otherMachine('ci-box', {isAnswering: false, lastAnswerAtUsec: STARTED_AT_USEC, isAccepting: false,
            refusesBecause: 'slots', jobs: [machineJob(null, 2, {project: null, isSentByChecks: false, phase: null,
                sessionId: null, sessionName: null})]})];
    const checks = makeChecks({machines});
    const emptyMachine = {name: REDACTED, isAnswering: null, lastAnswerAtUsec: null, isAccepting: null,
        refusesBecause: null, load: null, loadLimit: null, cpuCount: null, availableMemoryGib: null, slotCount: null,
        waitingCount: null, jobs: []};
    const emptyJob = {label: null, project: null, startedAtUsec: null, isSentByChecks: null, phase: null,
        sessionId: null, sessionName: null};
    const mistypedMachine = {name: 7, isAnswering: 'yes', lastAnswerAtUsec: '1', isAccepting: 1,
        refusesBecause: 'the moon', load: -1, loadLimit: 'high', cpuCount: 1.5, availableMemoryGib: -2,
        slotCount: '2', waitingCount: null, jobs: [null, 'npm test', {}, {label: 3, project: '', startedAtUsec: 'now',
            isSentByChecks: 'no', phase: 'flying', sessionId: '', sessionName: 5}]};
    const builtChecks = JSON.parse(checksProtocol.buildChecksChangedPayload({publishedAtUsec: 1, checks})).checks;
    assertEqual([checksProtocol.parseChecks(checks).machines, Object.keys(builtChecks).at(-1),
        Object.keys(builtChecks.machines[0]), Object.keys(builtChecks.machines[0].jobs[0]),
        checksProtocol.parseChecks({machines: [{}, mistypedMachine]}).machines,
        checksProtocol.parseChecks({machines: 'build-box'}).machines, checksProtocol.parseChecks({}).machines],
    [machines, 'machines', Object.keys(otherMachine('x')), Object.keys(machineJob('x', 1)),
        [emptyMachine, {...emptyMachine, jobs: [emptyJob, emptyJob]}], [], []]);
});

test('checks protocol: at most eight machines are kept, the first, and at most sixteen jobs of each, the first; an ' +
    'entry that is no object is left out before the count', () => {
    const jobs = [null, ...Array.from({length: 17}, (_, index) => machineJob(`job ${index}`, 30 - index))];
    const machines = [3, ...Array.from({length: 9}, (_, index) => otherMachine(`box-${index}`, {jobs}))];
    const readMachines = checksProtocol.parseChecks(makeChecks({machines})).machines;
    assertEqual([readMachines.length, readMachines.at(-1).name, readMachines[0].jobs.length,
        readMachines[0].jobs.at(-1).label], [8, 'box-7', 16, 'job 15']);
});

test('checks protocol: a machine\'s name and a job\'s label and project that hold the shape of a credential are ' +
    'redacted, built or read; a job\'s label or project that is empty is null, never the redacted name; past 64 ' +
    'characters each is cut, and cut again reads the same', () => {
    const machines = [
        otherMachine(SECRET_SHAPED_TEXT, {jobs: [machineJob(SECRET_SHAPED_TEXT, 1, {project: SECRET_SHAPED_TEXT,
            sessionName: SECRET_SHAPED_TEXT})]}),
        otherMachine('', {jobs: [machineJob('', 1, {project: ''})]}),
        otherMachine('m'.repeat(65), {jobs: [machineJob('l'.repeat(65), 1, {project: 'p'.repeat(64)})]}),
    ];
    const builtText = checksProtocol.buildChecksChangedPayload({publishedAtUsec: 1, checks: makeChecks({machines})});
    const readMachines = checksProtocol.parseChecks(makeChecks({machines})).machines;
    const describe = ({name, jobs: [{label, project, sessionName}]}) => ({name, label, project, sessionName});
    assertEqual([builtText.includes(SECRET_SHAPED_TEXT), readMachines.map(describe),
        checksProtocol.parseChecks({machines: readMachines}).machines],
    [false, [
        {name: REDACTED, label: REDACTED, project: REDACTED, sessionName: REDACTED},
        {name: REDACTED, label: null, project: null, sessionName: 'web-checkout-flow'},
        {name: `${'m'.repeat(63)}…`, label: `${'l'.repeat(63)}…`, project: 'p'.repeat(64),
            sessionName: 'web-checkout-flow'},
    ], readMachines]);
});

test('checks protocol: a machine\'s refusal and a job\'s phase are read only as words of their own frozen lists',
    () => {
        const {MachineRefusal, RemoteRunPhase} = checksProtocol;
        const refusals = [...Object.values(MachineRefusal), 'run', 'SLOTS'];
        const phases = [...Object.values(RemoteRunPhase), 'ended', 'Running'];
        const readRefusals = checksProtocol.parseChecks({machines: refusals.map(refusesBecause => ({refusesBecause}))})
            .machines.map(machine => machine.refusesBecause);
        const readPhases = checksProtocol.parseChecks({machines: [{jobs: phases.map(phase => ({phase}))}]})
            .machines[0].jobs.map(job => job.phase);
        const expectedPhases = ['sending', 'preparing', 'running', 'reconnecting', null, null];
        assertEqual([Object.isFrozen(MachineRefusal), Object.isFrozen(RemoteRunPhase), readRefusals, readPhases],
            [true, true, ['slots', 'load', 'memory', null, null], expectedPhases]);
    });
