import assert from 'node:assert/strict';
import { Repeat } from '../src/repeat.ts';

const pending = new Map();
let sequence = 0;
let now = 1000;
const clock = {
  set(callback, delay) { const id = ++sequence; pending.set(id, { callback, delay }); return id; },
  clear(id) { pending.delete(id); },
  now() { return now; },
};
const calls = [];
const playing = new Set();
let failRelease = false;
const drums = {
  trigger(button) { calls.push(['on', button]); playing.add(button); return true; },
  release(button) {
    if (!playing.has(button)) return true;
    calls.push(['off', button]);
    if (failRelease) return false;
    playing.delete(button);
    return true;
  },
};
let changes = 0;
const repeat = new Repeat(drums, () => ({}), () => null, clock, () => changes++);
assert.equal(repeat.subdivision, '1/8');
repeat.start(1, false);
repeat.pulse(47, 120, now);
assert.deepEqual(calls, [], 'pressing between boundaries does not trigger a repeat');
repeat.pulse(48, 120, now);
assert.deepEqual(calls, [['on', 1]]);
repeat.pulse(59, 120, now);
assert.equal(calls.length, 1);
repeat.pulse(60, 120, now);
assert.deepEqual(calls.slice(-2), [['off', 1], ['on', 1]]);
repeat.stopMomentary();
assert.equal(playing.size, 0);

const subdivisions = [
  ['1/4', 24], ['1/4T', 16], ['1/8', 12], ['1/8T', 8],
  ['1/16', 6], ['1/16T', 4], ['1/32', 3], ['1/32T', 2],
];
for (const [index, [name, pulses]] of subdivisions.entries()) {
  repeat.setSpeed(index * 16);
  assert.equal(repeat.subdivision, name);
  repeat.start(1, false);
  const before = calls.length;
  repeat.pulse(pulses - 1, 120, now);
  assert.equal(calls.length, before, `${name} waits for its grid`);
  repeat.pulse(pulses, 120, now);
  assert.equal(calls.length, before + 1, `${name} triggers on its grid`);
  repeat.stop(1);
}
repeat.setSpeed(32);
repeat.adjustSpeed(16);
assert.equal(repeat.subdivision, '1/8T', 'increasing encoder values increase speed');

repeat.setSpeed(64);
repeat.start(1, false);
repeat.pulse(18, 120, now);
repeat.start(2, false);
const beforeSharedGrid = calls.length;
repeat.pulse(23, 120, now);
assert.equal(calls.length, beforeSharedGrid, 'a later pad does not start its own clock');
repeat.pulse(24, 90, now);
assert.deepEqual(calls.slice(-3), [['off', 1], ['on', 1], ['on', 2]], 'held pads share the tempo-independent beat grid');
repeat.stopAll();

repeat.setSpeed(48);
repeat.setGroove(127);
repeat.start(1, true);
repeat.pulse(48, 120, now);
assert.equal(pending.size, 0, 'on-beat notes are not swung');
repeat.pulse(56, 120, now);
let [id, timer] = pending.entries().next().value;
assert.equal(timer.delay, 75, 'offbeat swing follows the detected tempo');
pending.delete(id);
timer.callback();
repeat.pulse(64, 120, now);
repeat.pulse(72, 60, now);
[id, timer] = pending.entries().next().value;
assert.equal(timer.delay, 150, 'swing adapts to tempo changes');
repeat.stopMomentary();
assert.equal(pending.size, 1, 'latch survives ALT release');
repeat.stop(1);
assert.equal(pending.size, 0, 'stopping cancels a delayed note');

repeat.setGroove(0);
repeat.start(1, true);
repeat.pulse(80, 120, now);
failRelease = true;
const beforeFailure = changes;
repeat.pulse(88, 120, now);
assert.equal(repeat.isActive(1), false, 'failed note-off stops repeat');
assert.equal(changes, beforeFailure + 1, 'failed repeat notifies the view');
console.log('Beat-aligned drum repeat tests passed.');
