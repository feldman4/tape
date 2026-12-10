import assert from 'node:assert/strict';
import { Tilt, defaultCalibration, normalizeTilt, validCalibration } from '../src/tilt.ts';
import { emptyFilters } from '../src/mixer.ts';

const pending = new Map();
let sequence = 0;
const clock = {
  set(callback, delay) { const id = ++sequence; pending.set(id, { callback, delay }); return id; },
  clear(id) { pending.delete(id); },
};
const sent = [];
const notices = [];
const filters = emptyFilters();
filters[0] = { lpf: 3, hpf: 4 };
let fail = false;
const tilt = new Tilt(() => bytes => { sent.push(bytes); return !fail; }, () => null, () => filters, message => notices.push(message), () => {}, clock);
const calibration = defaultCalibration();
const midi = (...bytes) => new Uint8Array(bytes);
const tick = () => {
  const [id, timer] = pending.entries().next().value;
  pending.delete(id); assert.equal(timer.delay, 50); timer.callback();
};
assert.equal(validCalibration(calibration), true);
for (const value of [45, 50, 55]) assert.equal(normalizeTilt(value, calibration.Y), 0);
assert.ok(normalizeTilt(44, calibration.Y) < 0);
assert.ok(normalizeTilt(56, calibration.Y) > 0);
assert.equal(normalizeTilt(0, calibration.Y), -1);
assert.equal(normalizeTilt(120, calibration.Y), 1);
assert.equal(normalizeTilt(120, { ...calibration.Y, reverse: true }), -1);
assert.equal(normalizeTilt(50, { min: 49, center: 50, max: 51, reverse: false }), 0);
tilt.observe(midi(0xb0, 16, 64));
tilt.context([1], true);
tilt.input('Y', 127, calibration);
tick();
assert.deepEqual(sent.at(-1), [0xb0, 16, 67]);
tick();
assert.deepEqual(sent.at(-1), [0xb0, 16, 70]);
tilt.input('Y', 55, calibration);
assert.equal(pending.size, 0);
assert.equal(tilt.reset(1), true);
assert.deepEqual(sent.at(-1), [0xb0, 16, 64]);
tilt.observe(midi(0xb0, 3, 80));
tilt.input('X', 0, calibration);
tick();
assert.deepEqual(sent.at(-1), [0xb0, 3, 77]);
tilt.input('X', 45, calibration);
fail = true;
assert.equal(tilt.reset(), false);
assert.match(notices.at(-1), /Could not restore/);
fail = false;
assert.equal(tilt.reset(), true);
assert.deepEqual(sent.at(-1), [0xb0, 3, 80]);
tilt.observe(midi(0xb0, 16, 64));
tilt.input('Y', 127, calibration);
tick();
tilt.input('Y', 50, calibration);
fail = true;
tilt.observe(midi(0xb0, 16, 80));
fail = false;
assert.equal(tilt.reset(), true);
assert.deepEqual(sent.at(-1), [0xb0, 16, 80]);

{
  const messages = [];
  const iac = [];
  const warnings = [];
  let failureAt = Infinity;
  const mixer = new Tilt(() => bytes => { iac.push(bytes); return true; }, () => bytes => {
    messages.push(bytes);
    return messages.length !== failureAt;
  }, () => filters, message => warnings.push(message), () => {}, clock);
  assert.equal(mixer.adjustRelative(1, 15, 2), true);
  assert.deepEqual(messages, [[0xb0, 46, 1], [0xb0, 46, 1]]);
  assert.equal(mixer.baseValue(1, 15), undefined);
  mixer.observe(midi(0xb0, 15, 50));
  failureAt = messages.length + 2;
  assert.equal(mixer.adjustRelative(1, 15, -3), false);
  assert.deepEqual(messages.slice(-2), [[0xb0, 46, 127], [0xb0, 46, 127]]);
  assert.equal(mixer.baseValue(1, 15), 49);
  assert.match(warnings.at(-1), /Could not send relative mixer/);
  failureAt = Infinity;
  mixer.observe(midi(0xb0, 16, 64));
  mixer.context([1], true);
  mixer.input('Y', 120, calibration);
  tick();
  mixer.input('Y', 50, calibration);
  assert.equal(mixer.adjustRelative(1, 16, 1), true);
  assert.deepEqual(messages.at(-1), [0xb0, 47, 1]);
  assert.equal(mixer.output(1, 16), 67);
  assert.equal(mixer.observe(midi(0xb0, 16, 65)), true);
  assert.deepEqual(iac.at(-1), [0xb0, 16, 68]);
  assert.equal(mixer.reset(), true);
  assert.deepEqual(iac.at(-1), [0xb0, 16, 65]);
  assert.deepEqual(messages.at(-1), [0xb0, 47, 1]);
}
{
  const iac = [];
  const opz = [];
  const warnings = [];
  let failIac = false;
  const isolated = new Tilt(() => bytes => { iac.push(bytes); return !failIac; },
    () => bytes => { opz.push(bytes); return true; }, () => filters, message => warnings.push(message), () => {}, clock);
  isolated.observe(midi(0xb0, 16, 64));
  isolated.observe(midi(0xb0, 3, 80));
  isolated.context([1], true);
  isolated.input('Y', 120, calibration);
  isolated.input('X', 0, calibration);
  tick();
  assert.deepEqual(iac, [[0xb0, 16, 67], [0xb0, 3, 77]]);
  isolated.input('Y', 50, calibration);
  isolated.input('X', 50, calibration);
  isolated.observe(midi(0xb0, 16, 70));
  isolated.observe(midi(0xb0, 3, 90));
  assert.deepEqual(iac.slice(-2), [[0xb0, 16, 73], [0xb0, 3, 87]]);
  assert.equal(isolated.reset(), true);
  assert.deepEqual(iac.slice(-2), [[0xb0, 16, 70], [0xb0, 3, 90]]);
  assert.deepEqual(opz, [], 'tilt, feedback and restoration never send to OP-Z');

  failIac = true;
  isolated.input('Y', 120, calibration);
  tick();
  isolated.input('Y', 50, calibration);
  assert.match(warnings.at(-1), /Could not send tilt parameter.*IAC/);
  assert.deepEqual(opz, [], 'a failed IAC send must not fall back to OP-Z');
}
console.log('Tilt calibration and virtual fader tests passed.');
