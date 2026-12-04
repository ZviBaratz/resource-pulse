// lib/sessionOrder.js: the sessions by urgency, as the sessions card and the dropdown draw them, from synthetic rows.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as sessionOrder from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionOrder.js';
import {SESSION_STATES} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import {sessionsInGroups} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsTileContent.js';
import GLib from 'gi://GLib';

const MIB = 1024 * 1024;
/** Synthetic rows and their ids by urgency, which the nested-check table holds the nested harness's jq twin to. */
const SHARED_ORDER_FIXTURE_URI = GLib.uri_resolve_relative(import.meta.url,
    'fixtures/cockpit/sessions-by-urgency.json', GLib.UriFlags.NONE);

/**
 * @param {string} name - The session's name, which is also its id here.
 * @param {string} state - Its state.
 * @param {object} [cells] - Its idle age and memory, each defaulting to a known value, and its waiting facts.
 * @param {number|null} [cells.idleSeconds] - The idle age.
 * @param {number|null} [cells.memoryBytes] - The memory.
 * @param {boolean} [cells.isWaitingOnYou] - Whether it waits on you; left out, the row carries no waiting facts, as
 *     from a service older than them.
 * @param {number|null} [cells.waitedSeconds] - Its wait read from need_since; null when not read.
 * @returns {object} A session row, as parseSessionsSource reads one (only the fields the order reads).
 */
function row(name, state, {idleSeconds = 60, memoryBytes = 100 * MIB, isWaitingOnYou, waitedSeconds = null} = {}) {
    const waitingFacts = isWaitingOnYou === undefined ? {} : {isWaitingOnYou, waitedSeconds};
    return {id: name, name, state, idleSeconds, memoryBytes, ...waitingFacts};
}

/**
 * @param {Array<object>} rows - Session rows, in the service's order.
 * @returns {string[]} Their ids by urgency.
 */
function idsByUrgency(rows) {
    return sessionOrder.sessionsByUrgency(rows).map(session => session.id);
}

test('sessionOrder: the groups come waiting on you, working, done, idle, unknown, whatever the service\'s order', () =>
    assertEqual(idsByUrgency([
        row('u', 'unknown'), row('i', 'idle'), row('d', 'done'), row('w', 'working'), row('b', 'blocked'),
    ]), ['b', 'w', 'd', 'i', 'u']));

test('sessionOrder: waiting on you puts the longest idle age first', () =>
    assertEqual(idsByUrgency([
        row('b-short', 'blocked', {idleSeconds: 30}), row('b-long', 'blocked', {idleSeconds: 3600}),
        row('b-mid', 'blocked', {idleSeconds: 600}),
    ]), ['b-long', 'b-mid', 'b-short']));

test('sessionOrder: working puts the largest memory first, today\'s order, whatever its idle age', () =>
    assertEqual(idsByUrgency([
        row('w-small', 'working', {memoryBytes: 10 * MIB, idleSeconds: 1}),
        row('w-large', 'working', {memoryBytes: 900 * MIB, idleSeconds: 500}),
        row('w-mid', 'working', {memoryBytes: 300 * MIB}),
    ]), ['w-large', 'w-mid', 'w-small']));

test('sessionOrder: done, idle and unknown each put the most recently active first, whatever its memory', () =>
    assertEqual(idsByUrgency([
        row('i-old', 'idle', {idleSeconds: 7200, memoryBytes: 900 * MIB}), row('i-new', 'idle', {idleSeconds: 5}),
        row('d-old', 'done', {idleSeconds: 900}), row('d-new', 'done', {idleSeconds: 90}),
        row('u-old', 'unknown', {idleSeconds: 99999}), row('u-new', 'unknown', {idleSeconds: 1}),
    ]), ['d-new', 'd-old', 'i-new', 'i-old', 'u-new', 'u-old']));

test('sessionOrder: a session with no known age goes last in a group ordered by age (waiting, done, idle, unknown)',
    () => assertEqual(idsByUrgency([
        row('b-no-age', 'blocked', {idleSeconds: null}), row('b-aged', 'blocked', {idleSeconds: 1}),
        row('d-no-age', 'done', {idleSeconds: null}), row('d-aged', 'done', {idleSeconds: 99999}),
        row('i-no-age', 'idle', {idleSeconds: null}), row('i-aged', 'idle', {idleSeconds: 99999}),
        row('u-no-age', 'unknown', {idleSeconds: null}), row('u-aged', 'unknown', {idleSeconds: 99999}),
    ]), ['b-aged', 'b-no-age', 'd-aged', 'd-no-age', 'i-aged', 'i-no-age', 'u-aged', 'u-no-age']));

test('sessionOrder: a session with no known memory goes last among working; an unknown age there changes nothing',
    () => assertEqual(idsByUrgency([
        row('w-no-memory', 'working', {memoryBytes: null}), row('w-tiny', 'working', {memoryBytes: 1}),
        row('w-no-age', 'working', {idleSeconds: null, memoryBytes: 2}),
    ]), ['w-no-age', 'w-tiny', 'w-no-memory']));

test('sessionOrder: in a group ordered by age an unknown memory changes nothing, and is never put last for it', () =>
    assertEqual(idsByUrgency([
        row('b-no-memory', 'blocked', {idleSeconds: 900, memoryBytes: null}),
        row('b-memory', 'blocked', {idleSeconds: 9}),
    ]), ['b-no-memory', 'b-memory']));

test('sessionOrder: a tie, and the sessions put last, are by name; a tie of names keeps the service\'s order', () =>
    assertEqual(idsByUrgency([
        {...row('second', 'idle', {idleSeconds: 10}), name: 'same'},
        row('zeta', 'idle', {idleSeconds: 10}),
        {...row('first', 'idle', {idleSeconds: 10}), name: 'same'},
        row('alpha', 'idle', {idleSeconds: 10}),
        row('y-no-age', 'idle', {idleSeconds: null}), row('x-no-age', 'idle', {idleSeconds: null}),
    ]), ['alpha', 'second', 'first', 'zeta', 'x-no-age', 'y-no-age']));

test('sessionOrder: idle age 0 and memory 0 are known values, not missing ones', () =>
    assertEqual(idsByUrgency([
        row('w-zero', 'working', {memoryBytes: 0}), row('w-no-memory', 'working', {memoryBytes: null}),
        row('i-no-age', 'idle', {idleSeconds: null}), row('i-zero', 'idle', {idleSeconds: 0}),
    ]), ['w-zero', 'w-no-memory', 'i-zero', 'i-no-age']));

test('sessionOrder: the rows are a new list, the given one untouched; none is no rows', () => {
    const rows = [row('i', 'idle'), row('b', 'blocked')];
    const ordered = sessionOrder.sessionsByUrgency(rows);
    assertEqual({given: rows.map(session => session.id), ordered: ordered.map(session => session.id),
        isSameRow: ordered[1] === rows[0], none: sessionOrder.sessionsByUrgency([])},
    {given: ['i', 'b'], ordered: ['b', 'i'], isSameRow: true, none: []});
});

test('sessionOrder: SESSION_GROUP_ORDER is the groups from the most urgent, every state of SESSION_STATES once, ' +
    'so that a state added there cannot fall after unknown unseen', () => {
    const groupOrder = sessionOrder.SESSION_GROUP_ORDER;
    assertEqual({
        groupOrder,
        isEveryStateOnce: groupOrder.length === SESSION_STATES.length &&
            [...groupOrder].sort().join() === [...SESSION_STATES].sort().join(),
    }, {groupOrder: ['blocked', 'working', 'done', 'idle', 'unknown'], isEveryStateOnce: true});
});

test('sessionOrder: the shared synthetic rows (every group, 0, values not known, ties, a state no group lists, ' +
    'sessions waiting by their fact) come in the ids the nested harness\'s jq twin is held to', () => {
    const [, fixtureBytes] = GLib.file_get_contents(GLib.filename_from_uri(SHARED_ORDER_FIXTURE_URI)[0]);
    const {rows, idsByUrgency: expectedIds} = JSON.parse(new TextDecoder().decode(fixtureBytes));
    assertEqual(idsByUrgency(rows), expectedIds);
});

test('sessionOrder: a cell that is not a finite number (a string, NaN, missing) is not known, as null is, so any ' +
    'rows are ordered', () =>
    assertEqual(idsByUrgency([
        row('w-text', 'working', {memoryBytes: 'big'}), row('w-known', 'working', {memoryBytes: 1}),
        {id: 'i-missing', name: 'i-missing', state: 'idle'}, row('i-nan', 'idle', {idleSeconds: NaN}),
        row('i-known', 'idle', {idleSeconds: 5}),
    ]), ['w-known', 'w-text', 'i-known', 'i-missing', 'i-nan']));

/**
 * @param {Array<object>} rows - Session rows, in the service's order.
 * @returns {string|null} The id of the session that has waited longest, or null with none waiting.
 */
function longestWaitingId(rows) {
    return sessionOrder.longestWaitingSessionOf(rows)?.id ?? null;
}

test('sessionOrder: the longest wait is the waiting session with the longest idle age, whatever the service\'s ' +
    'order and whatever waits in no other group', () =>
    assertEqual(longestWaitingId([
        row('w-oldest', 'working', {idleSeconds: 9000}), row('b-short', 'blocked', {idleSeconds: 30}),
        row('i-oldest', 'idle', {idleSeconds: 8000}), row('b-long', 'blocked', {idleSeconds: 3600}),
        row('b-middle', 'blocked', {idleSeconds: 600}),
    ]), 'b-long'));

test('sessionOrder: an idle age read from the process counts at its value; one not known is taken only where no ' +
    'waiting session knows its age, and then by name', () =>
    assertEqual([
        longestWaitingId([
            {...row('b-transcript', 'blocked', {idleSeconds: 600}), idleFromProcessAge: false},
            {...row('b-process', 'blocked', {idleSeconds: 7200}), idleFromProcessAge: true},
            row('b-unknown', 'blocked', {idleSeconds: null}),
        ]),
        longestWaitingId([
            row('b-zeta', 'blocked', {idleSeconds: null}), row('b-alpha', 'blocked', {idleSeconds: null}),
        ]),
    ], ['b-process', 'b-alpha']));

test('sessionOrder: with no session waiting, or no session, there is no longest wait', () =>
    assertEqual([
        longestWaitingId([row('w', 'working'), row('d', 'done'), row('i', 'idle'), row('u', 'unknown')]),
        longestWaitingId([]),
    ], [null, null]));

test('sessionOrder: the longest wait is the first row the waiting bay lists, over the shared synthetic rows and ' +
    'over rows with no session waiting', () => {
    const [, fixtureBytes] = GLib.file_get_contents(GLib.filename_from_uri(SHARED_ORDER_FIXTURE_URI)[0]);
    const {rows} = JSON.parse(new TextDecoder().decode(fixtureBytes));
    const noneWaiting = rows.filter(session => !sessionOrder.isWaitingOnYou(session));
    assertEqual([rows, noneWaiting].map(sessions => longestWaitingId(sessions)),
        [rows, noneWaiting].map(sessions => sessionsInGroups(sessions).rowsByState.blocked[0]?.id ?? null));
});

test('sessionOrder: a session waits on you by its fact whatever herdr\'s state; a row without the fact, from an older ' +
    'service, waits by herdr\'s blocked state alone', () =>
    assertEqual([
        row('i-asked', 'idle', {isWaitingOnYou: true}), row('d-asked', 'done', {isWaitingOnYou: true}),
        row('w-asked', 'working', {isWaitingOnYou: true}), row('b', 'blocked', {isWaitingOnYou: true}),
        row('i', 'idle', {isWaitingOnYou: false}), row('b-older', 'blocked'), row('i-older', 'idle'),
    ].map(session => sessionOrder.isWaitingOnYou(session)), [true, true, true, true, false, true, false]));

test('sessionOrder: the waiting group\'s key is WAITING_GROUP_KEY, the first group; a waiting session is in it ' +
    'whatever its state, and any other in its state\'s group', () =>
    assertEqual({
        key: sessionOrder.WAITING_GROUP_KEY,
        isFirstGroup: sessionOrder.SESSION_GROUP_ORDER[0] === sessionOrder.WAITING_GROUP_KEY,
        groups: [
            row('i-asked', 'idle', {isWaitingOnYou: true}), row('b-older', 'blocked'), row('i', 'idle'),
            row('d', 'done', {isWaitingOnYou: false}),
        ].map(session => sessionOrder.sessionGroupKeyOf(session)),
    }, {key: 'blocked', isFirstGroup: true, groups: ['blocked', 'blocked', 'idle', 'done']}));

test('sessionOrder: an idle or done session waiting on you by need_since is drawn first, among the waiting, and in ' +
    'no other group', () =>
    assertEqual(idsByUrgency([
        row('i', 'idle', {idleSeconds: 5}), row('w', 'working'), row('i-asked', 'idle', {isWaitingOnYou: true,
            waitedSeconds: 30}), row('d-asked', 'done', {isWaitingOnYou: true, waitedSeconds: 20}),
    ]), ['i-asked', 'd-asked', 'w', 'i']));

test('sessionOrder: the waiting group puts the longest wait first, read from need_since over the idle age; a ' +
    'session with none read waits its idle age, and one with neither known goes last', () =>
    assertEqual(idsByUrgency([
        row('d-asked', 'done', {idleSeconds: 7200, isWaitingOnYou: true, waitedSeconds: 100}),
        row('b-dialog', 'blocked', {idleSeconds: 600, isWaitingOnYou: true}),
        row('b-unknown', 'blocked', {idleSeconds: null, isWaitingOnYou: true}),
        row('i-asked', 'idle', {idleSeconds: 30, isWaitingOnYou: true, waitedSeconds: 900}),
    ]), ['i-asked', 'b-dialog', 'd-asked', 'b-unknown']));

test('sessionOrder: a wait is read from need_since where known, unmarked; else it is the idle age, marked when read ' +
    'from the process; not known for neither', () =>
    assertEqual([
        {...row('asked', 'idle', {idleSeconds: 30, isWaitingOnYou: true, waitedSeconds: 900}),
            idleFromProcessAge: true},
        {...row('dialog', 'blocked', {idleSeconds: 600, isWaitingOnYou: true}), idleFromProcessAge: true},
        {...row('older', 'blocked', {idleSeconds: 40}), idleFromProcessAge: false},
        row('unknown', 'blocked', {idleSeconds: null, isWaitingOnYou: true}),
    ].map(session => sessionOrder.waitAgeOf(session)), [
        {seconds: 900, isFromProcessAge: false}, {seconds: 600, isFromProcessAge: true},
        {seconds: 40, isFromProcessAge: false}, {seconds: null, isFromProcessAge: false},
    ]));

test('sessionOrder: the longest wait, where a click on "N waiting on you" goes, is the first of the waiting ' +
    'group\'s order: a session waiting by need_since alone ahead of a blocked one that has waited less', () =>
    assertEqual(longestWaitingId([
        row('b-dialog', 'blocked', {idleSeconds: 600, isWaitingOnYou: true}),
        row('i-asked', 'idle', {idleSeconds: 30, isWaitingOnYou: true, waitedSeconds: 900}),
        row('i-old', 'idle', {idleSeconds: 9000, isWaitingOnYou: false}),
    ]), 'i-asked'));
