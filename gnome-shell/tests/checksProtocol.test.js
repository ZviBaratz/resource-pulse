// lib/checksProtocol.js: the Checks1 names written out, the JSON both ways, and how a reader meets a newer or an older
// sender. What GDBus makes of the interface is pinned by checks-link-dbus.test.js on a private bus.
import {test, assertEqual} from './harness.js';
import {makeChecks, runningCheck, waitingCheck} from './checksFixtures.js';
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
    const checks = makeChecks({hold: HOLD});
    const newerChecks = {
        ...checks, machines: [{name: 'buildbox'}], hold: {...HOLD, path: '/run/x'},
        running: checks.running.map(check => ({...check, command: 'npm test --verbose'})),
    };
    const builtChange = JSON.parse(checksProtocol.buildChecksChangedPayload({publishedAtUsec: 1, checks: newerChecks}));
    assertEqual([checksProtocol.parseChecks(newerChecks), builtChange.checks], [checks, checks]);
});

test('checks protocol: a field missing or of another type is null for itself alone; a list that is none is empty, ' +
    'and an entry that is no object is left out', () => {
    const emptyChecks = {isGateInstalled: null, running: [], waiting: [], waitingCount: null, hold: null, latest: null,
        hour: null, hourLastMinuteUsec: null};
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
