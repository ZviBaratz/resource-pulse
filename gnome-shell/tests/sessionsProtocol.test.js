// lib/sessionsProtocol.js: the names and the interface of Sessions1, the JSON its builders write and its skew-tolerant
// parsers read. Every builder runs the sessions object through lib/cockpitProtocol.js's reader, the one the parser uses,
// so a field no reader lists never leaves the sampler, and a session row reads the same from Sessions1 as from
// Cockpit1.
import Gio from 'gi://Gio';
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as sessionsProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsProtocol.js';
import {parseSessionsSource} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';

const SERVICE_STARTED_AT_USEC = 1_794_000_000_000_000;
const PUBLISHED_AT_USEC = 1_794_000_002_000_000;
/** A field no reader lists, at the top of the sessions object and in a row: neither may leave the sampler. */
const UNLISTED_FIELD_NAME = 'transcriptPath';
const UNLISTED_FIELD_VALUE = '/home/someone/.claude/projects/desk/0000.jsonl';

/** A sessions object with every field set to a value its reader accepts, in the reader's order. */
const SESSIONS = {
    sampledAtUsec: 1_794_000_001_000_000,
    intervalSeconds: 10,
    herdrRunning: true,
    totalMemoryBytes: 1_200_000_000,
    counts: {working: 1, blocked: 1, idle: 0, done: 0, unknown: 0},
    waitingCount: 1,
    rows: [
        {
            id: 'wA:p1', name: 'desk-a', state: 'working', idleSeconds: 3, idleFromProcessAge: false,
            memoryBytes: 700_000_000, workspaceId: 'wA', paneId: 'p1', account: 'account-a', contextPercent: 40,
            stateHistory: 'iiwwww', isWaitingOnYou: false, waitedSeconds: null, ask: null,
        },
        {
            id: 'wB:p2', name: 'desk-b', state: 'blocked', idleSeconds: 95, idleFromProcessAge: false,
            memoryBytes: 500_000_000, workspaceId: 'wB', paneId: 'p2', account: 'account-b', contextPercent: 72,
            stateHistory: 'wwwbbb', isWaitingOnYou: true, waitedSeconds: 95, ask: 'Run the migration?',
        },
    ],
};

test('sessionsProtocol: the names: Sessions1 under the sampler\'s own bus name and object, protocol 1, and the two ' +
    'refusal error names, frozen', () => {
    assertEqual({
        protocolVersion: sessionsProtocol.SESSIONS_PROTOCOL_VERSION,
        interfaceName: sessionsProtocol.SESSIONS_INTERFACE_NAME,
        busName: sessionsProtocol.SESSIONS_BUS_NAME,
        objectPath: sessionsProtocol.SESSIONS_OBJECT_PATH,
        methodNames: [
            sessionsProtocol.GET_SESSIONS_METHOD_NAME, sessionsProtocol.WATCH_SESSIONS_METHOD_NAME,
            sessionsProtocol.UNWATCH_SESSIONS_METHOD_NAME, sessionsProtocol.SESSIONS_FOCUS_SESSION_METHOD_NAME,
        ],
        signal: [sessionsProtocol.SESSIONS_CHANGED_SIGNAL_NAME, sessionsProtocol.SESSIONS_CHANGED_SIGNAL_SIGNATURE],
        refusalErrorNames: sessionsProtocol.SESSIONS_REFUSAL_ERROR_NAMES,
        isRefusalListFrozen: Object.isFrozen(sessionsProtocol.SESSIONS_REFUSAL_ERROR_NAMES),
    }, {
        protocolVersion: 1,
        interfaceName: 'io.github.zvibaratz.ResourcePulse.Sessions1',
        busName: 'io.github.zvibaratz.ResourcePulse1',
        objectPath: '/io/github/zvibaratz/ResourcePulse1',
        methodNames: ['GetSessions', 'WatchSessions', 'UnwatchSessions', 'FocusSession'],
        signal: ['SessionsChanged', '(s)'],
        refusalErrorNames: ['org.freedesktop.DBus.Error.UnknownMethod', 'org.freedesktop.DBus.Error.UnknownInterface'],
        isRefusalListFrozen: true,
    });
});

test('sessionsProtocol: SESSIONS_INTERFACE_XML describes GetSessions() → s, WatchSessions(), UnwatchSessions(), ' +
    'FocusSession(s) → s and the signal SessionsChanged(s)', () => {
    const nodeInfo = Gio.DBusNodeInfo.new_for_xml(sessionsProtocol.SESSIONS_INTERFACE_XML);
    const interfaceInfo = nodeInfo.lookup_interface('io.github.zvibaratz.ResourcePulse.Sessions1');
    const signaturesOf = argumentInfos => (argumentInfos ?? []).map(argumentInfo => argumentInfo.signature).join('');
    assertEqual({
        interfaceCount: nodeInfo.interfaces.length,
        methods: interfaceInfo.methods.map(methodInfo =>
            `${methodInfo.name}(${signaturesOf(methodInfo.in_args)})${signaturesOf(methodInfo.out_args)}`),
        signals: interfaceInfo.signals.map(signalInfo => `${signalInfo.name}(${signaturesOf(signalInfo.args)})`),
        propertyCount: interfaceInfo.properties.length,
    }, {
        interfaceCount: 1,
        methods: ['GetSessions()s', 'WatchSessions()', 'UnwatchSessions()', 'FocusSession(s)s'],
        signals: ['SessionsChanged(s)'],
        propertyCount: 0,
    });
});

test('sessionsProtocol: GetSessions\'s JSON round-trips, the protocol and the two times written before the sessions; ' +
    'before the first sample and the first SessionsChanged, the sessions and the publish time are null', () => {
    const stateText = sessionsProtocol.buildSessionsStatePayload({
        serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: PUBLISHED_AT_USEC, sessions: SESSIONS,
    });
    const beforeFirstSampleText = sessionsProtocol.buildSessionsStatePayload({
        serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: null, sessions: null,
    });
    assertEqual({
        fieldOrder: Object.keys(JSON.parse(stateText)),
        parsed: sessionsProtocol.parseSessionsStatePayload(stateText),
        beforeFirstSample: sessionsProtocol.parseSessionsStatePayload(beforeFirstSampleText),
    }, {
        fieldOrder: ['protocol', 'serviceStartedAtUsec', 'latestPublishedAtUsec', 'sessions'],
        parsed: {
            protocol: 1, serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: PUBLISHED_AT_USEC,
            sessions: SESSIONS,
        },
        beforeFirstSample: {
            protocol: 1, serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: null, sessions: null,
        },
    });
});

test('sessionsProtocol: a SessionsChanged\'s JSON round-trips, its publish time before the sessions', () => {
    const changedText = sessionsProtocol.buildSessionsChangedPayload({
        publishedAtUsec: PUBLISHED_AT_USEC, sessions: SESSIONS,
    });
    assertEqual({
        fieldOrder: Object.keys(JSON.parse(changedText)),
        parsed: sessionsProtocol.parseSessionsChangedPayload(changedText),
    }, {
        fieldOrder: ['publishedAtUsec', 'sessions'],
        parsed: {publishedAtUsec: PUBLISHED_AT_USEC, sessions: SESSIONS},
    });
});

test('sessionsProtocol: both builders write the sessions as lib/cockpitProtocol.js\'s reader reads them, so a field ' +
    'no reader lists, at the top or in a row, is never written', () => {
    const sessionsWithUnlistedFields = {
        ...SESSIONS,
        [UNLISTED_FIELD_NAME]: UNLISTED_FIELD_VALUE,
        rows: SESSIONS.rows.map(row => ({...row, [UNLISTED_FIELD_NAME]: UNLISTED_FIELD_VALUE})),
    };
    const stateText = sessionsProtocol.buildSessionsStatePayload({
        serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: null,
        sessions: sessionsWithUnlistedFields,
    });
    const changedText = sessionsProtocol.buildSessionsChangedPayload({
        publishedAtUsec: PUBLISHED_AT_USEC, sessions: sessionsWithUnlistedFields,
    });
    assertEqual({
        isUnlistedInState: stateText.includes(UNLISTED_FIELD_NAME),
        isUnlistedInChanged: changedText.includes(UNLISTED_FIELD_NAME),
        writtenSessions: JSON.parse(stateText).sessions,
    }, {
        isUnlistedInState: false, isUnlistedInChanged: false, writtenSessions: parseSessionsSource(SESSIONS),
    });
});

test('sessionsProtocol: the parsers are skew-tolerant: an unknown field is ignored, a missing or mistyped one is null ' +
    'alone, sessions that are not an object are null, and text that is not a JSON object parses to null', () => {
    const newerStateText = JSON.stringify({
        protocol: 1, serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: PUBLISHED_AT_USEC,
        sessions: SESSIONS, sessionsSource: 'claude-session-files',
    });
    const mistypedStateText = JSON.stringify({protocol: 'one', latestPublishedAtUsec: '2', sessions: [SESSIONS]});
    const mistypedChangedText = JSON.stringify({publishedAtUsec: null, sessions: 'none'});
    const unreadableTexts = ['not json', '[1, 2]', 'null', '"text"', '', undefined];
    assertEqual({
        newerState: sessionsProtocol.parseSessionsStatePayload(newerStateText),
        mistypedState: sessionsProtocol.parseSessionsStatePayload(mistypedStateText),
        mistypedChanged: sessionsProtocol.parseSessionsChangedPayload(mistypedChangedText),
        unreadableStates: unreadableTexts.map(text => sessionsProtocol.parseSessionsStatePayload(text)),
        unreadableChanges: unreadableTexts.map(text => sessionsProtocol.parseSessionsChangedPayload(text)),
    }, {
        newerState: {
            protocol: 1, serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: PUBLISHED_AT_USEC,
            sessions: SESSIONS,
        },
        mistypedState: {protocol: null, serviceStartedAtUsec: null, latestPublishedAtUsec: null, sessions: null},
        mistypedChanged: {publishedAtUsec: null, sessions: null},
        unreadableStates: unreadableTexts.map(() => null),
        unreadableChanges: unreadableTexts.map(() => null),
    });
});
