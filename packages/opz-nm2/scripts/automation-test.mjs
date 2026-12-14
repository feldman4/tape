import assert from 'node:assert/strict';
import { Automation, emptyAutomation, validAutomation } from '../src/automation.ts';

let now = 0;
let nextTimer = 0;
const timers = new Map();
const clock = {
  now: () => now,
  set(callback, delay) { const id = ++nextTimer; timers.set(id, { at: now + delay, callback }); return id; },
  clear(id) { timers.delete(id); },
};
function advance(duration) {
  const end = now + duration;
  for (;;) {
    const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (!next || next[1].at > end) break;
    now = next[1].at;
    timers.delete(next[0]);
    next[1].callback();
  }
  now = end;
}

const history = emptyAutomation();
const output = [];
const saved = [];
const messages = [];
const automation = new Automation(history, position => output.push(position),
  state => saved.push(structuredClone(state)), message => messages.push(message), () => {}, clock);
assert.equal(validAutomation(history), true);
automation.toggle();
assert.match(messages.at(-1), /No crossfader automation/);

function record(start, end) {
  automation.begin(start);
  advance(150);
  automation.move(end);
  advance(250);
  automation.end();
}
function tap(position) { automation.begin(position); advance(50); automation.end(); }

record(10, 30);
assert.equal(automation.hasRecording, true);
assert.deepEqual(history.recordings[1], { duration: 400, points: [{ time: 0, position: 10 }, { time: 150, position: 30 }] });
automation.toggle();
assert.deepEqual(output, [10]);
advance(149);
assert.deepEqual(output, [10]);
advance(1);
assert.deepEqual(output, [10, 30]);
advance(250);
assert.deepEqual(output, [10, 30, 10], 'playback loops for the duration of the hold');
automation.move(42);
assert.equal(automation.playing, false);
assert.equal(timers.size, 0, 'manual movement stops playback');

record(40, 50);
tap(50);
assert.equal(history.current, 0);
assert.equal(history.recordings[0].points[0].position, 10);
record(60, 70);
assert.deepEqual(history.recordings.map(item => item?.points[0].position), [10, 60],
  'recording after undo replaces redo');
tap(70);
assert.equal(history.current, 0);
tap(70);
assert.equal(history.current, 1);
assert.deepEqual(saved.at(-1), history);
assert.equal(validAutomation(JSON.parse(JSON.stringify(history))), true);
assert.equal(validAutomation({ current: 1, recordings: [null, { duration: 0, points: [] }] }), false);
assert.equal(validAutomation({ current: 1, recordings: [null, { duration: 4, points: [{ time: 0, position: 128 }] }] }), false);
assert.equal(validAutomation({ current: 1, recordings: [null, { duration: 4, points: [{ time: 1, position: 1 }] }] }), false);

automation.begin(70);
automation.move(71);
advance(20);
automation.end();
assert.equal(history.recordings[1].points[0].position, 71, 'a brief gesture with movement records, not undo');
automation.toggle();
automation.begin(71);
advance(50);
automation.end();
assert.equal(automation.playing, true, 'undo during playback starts the selected recording');
automation.cancel();
assert.equal(timers.size, 0);
console.log('Crossfader automation tests passed.');
