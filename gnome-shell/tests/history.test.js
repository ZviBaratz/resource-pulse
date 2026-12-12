// lib/history.js: the fixed-capacity ring buffer that holds the client's CPU and memory histories, which the card
// and the indicator draw; null marks a gap.
import {test, assertEqual} from './harness.js';
import {RingBuffer} from '../extensions/resource-pulse@zvibaratz.github.io/lib/history.js';

test('ring buffer drops the oldest and keeps null gaps', () => {
    const ring = new RingBuffer(3);
    [1, null, 3, 4].forEach(value => ring.push(value));
    assertEqual(ring.values(), [null, 3, 4]);
});
test('ring buffer lastValues returns the newest, oldest first, and clear empties it', () => {
    const ring = new RingBuffer(5);
    [1, 2, 3].forEach(value => ring.push(value));
    const newestTwo = ring.lastValues(2);
    ring.clear();
    assertEqual([newestTwo, ring.values()], [[2, 3], []]);
});
test('ring buffer pushCount: the samples pushed since it was made or last cleared, those dropped since included',
() => {
    const ring = new RingBuffer(3);
    const pushCounts = [ring.pushCount];
    for (const value of [1, null, 3, 4]) {
        ring.push(value);
        pushCounts.push(ring.pushCount);
    }
    ring.clear();
    pushCounts.push(ring.pushCount);
    assertEqual(pushCounts, [0, 1, 2, 3, 4, 0]);
});
test('ring buffer valueAtAge reads one sample back from the newest without copying: age 0 the newest, a gap null; ' +
    'an age past the oldest, below 0 or not whole reads none', () => {
    const ring = new RingBuffer(5);
    [1, null, 3, 4].forEach(value => ring.push(value));
    assertEqual([0, 1, 2, 3, 4, -1, 0.5, Number.NaN].map(ageSlots => ring.valueAtAge(ageSlots)),
        [4, 3, null, 1, null, null, null, null]);
});
