import assert from 'node:assert/strict';
import { decode, EncoderDeltas } from '../src/input.ts';
import { Engine } from '../src/engine.ts';

const midi = (...bytes) => decode(new Uint8Array(bytes));
const button = (control, down = true) => ({ type: 'button', control, down });

assert.deepEqual(midi(0x90, 60, 127), button('C1'));
assert.deepEqual(midi(0x90, 61, 0), button(1, false));
assert.deepEqual(midi(0x80, 77, 64), button('ALT', false));
assert.deepEqual(midi(0xb0, 1, 25), { type: 'encoder', encoder: 'L', value: 25 });
assert.deepEqual(midi(0xb1, 2, 40), { type: 'encoder', encoder: 'R', value: 40 });
assert.deepEqual(midi(0xb2, 74, 30), { type: 'tilt', axis: 'X', value: 30 });
assert.deepEqual(midi(0xb3, 75, 70), { type: 'tilt', axis: 'Y', value: 70 });
assert.equal(midi(0x91, 60, 100), null);
assert.equal(midi(0x90, 59, 100), null);
assert.equal(midi(0xb0, 1), null);

{
  const encoders = new EncoderDeltas();
  assert.equal(encoders.update('L', 127), null);
  assert.equal(encoders.update('R', 10), null);
  assert.equal(encoders.update('L', 0), 1);
  assert.equal(encoders.update('L', 127), -1);
  assert.equal(encoders.update('R', 13), 3);
  assert.equal(encoders.update('R', 13), 0);
  assert.equal(encoders.update('R', 8), -5);
  encoders.reset();
  assert.equal(encoders.update('L', 42), null);
}

for (const [first, second] of [['C1', 'C4'], ['C4', 'C1']]) {
  const engine = new Engine();
  engine.input(button(first));
  engine.input(button(second));
  assert.equal(engine.mode, first);
  assert.equal(engine.syncRequested, true);
  engine.input(button(second, false));
  engine.input(button(first, false));
  assert.deepEqual(engine.held, []);
}

{
  const engine = new Engine();
  engine.input(button(1));
  engine.input(button(2));
  engine.input(button(1));
  assert.deepEqual(engine.held, [1, 2]);
  engine.input(button(1, false));
  assert.deepEqual(engine.held, [2]);
  engine.clearHeld();
  assert.deepEqual(engine.held, []);
}

{
  const engine = new Engine();
  engine.input(button('C4'));
  engine.input(button('C4', false));
  engine.input(button(1));
  engine.input(button(2));
  assert.equal(engine.assignments.L, null);
  engine.input(button(2, false));
  engine.input(button(1, false));
  engine.input(button('ALT'));
  engine.input(button(2));
  assert.equal(engine.sceneCleared, null);
  assert.equal(engine.assignments.L, null);
  engine.input(button(2, false));
  engine.input(button(1));
  assert.equal(engine.assignments.L, null);
}

for (const [source, target, first, second] of [['L', 'R', 1, 4], ['R', 'L', 4, 1]]) {
  for (const assignment of [3, null]) {
    const engine = new Engine();
    engine.input(button('C4'));
    engine.input(button('C4', false));
    engine.assignments[source] = assignment;
    engine.assignments[target] = 9;
    engine.input(button(first));
    engine.input(button(second));
    assert.equal(engine.assignments[source], assignment);
    assert.equal(engine.assignments[target], assignment);
    engine.input(button(second, false));
    engine.input(button(first, false));
  }
}
{
  const engine = new Engine();
  engine.input(button('C4'));
  engine.input(button('C4', false));
  engine.assignments = { L: 3, R: 5 };
  engine.input(button(1));
  engine.input(button('ALT'));
  engine.input(button(4));
  assert.deepEqual(engine.assignments, { L: 3, R: null });
}
{
  const engine = new Engine();
  engine.input(button('C4'));
  engine.input(button('C4', false));
  engine.input(button(5));
  assert.equal(engine.previewScene, 1);
  engine.input(button(6));
  assert.equal(engine.previewScene, 2);
  engine.input(button(6, false));
  assert.equal(engine.previewScene, 1);
  engine.input(button(5, false));
  assert.equal(engine.previewScene, null);
  engine.input(button(1));
  engine.input(button(5));
  assert.equal(engine.assignments.L, 1);
  assert.equal(engine.previewScene, null);
  engine.input(button(1, false));
  assert.equal(engine.previewScene, null);
  engine.input(button(5, false));
  engine.input(button(5));
  engine.input(button('ALT'));
  assert.equal(engine.previewScene, null);
  engine.input(button(6));
  assert.equal(engine.sceneCleared, 2);
  assert.equal(engine.previewScene, null);
  engine.input(button('ALT', false));
  assert.equal(engine.previewScene, null);
  engine.clearHeld();
  engine.input(button(5));
  engine.input(button('C2'));
  assert.equal(engine.previewScene, null);
}
{
  const engine = new Engine();
  engine.input(button('C4'));
  engine.input(button('C4', false));
  for (const [control, scene] of [[5, 1], [6, 2], [7, 3], [8, 4], [9, 5],
    [10, 6], [11, 7], [12, 8]]) {
    engine.input(button(control));
    assert.equal(engine.previewScene, scene);
    engine.input(button(control, false));
  }
  engine.input(button(2));
  engine.input(button(5));
  assert.equal(engine.previewScene, null, 'automation buttons cannot trigger scenes');
}

{
  const engine = new Engine();
  engine.input(button('C5'));
  assert.equal(engine.channel, 14);
  engine.input(button('C5', false));
  for (const control of [1, 2, 3, 4]) {
    engine.input(button(control));
    engine.input({ type: 'encoder', encoder: 'L', value: 64 });
    assert.equal(engine.guitar.L, null, 'sampler buttons do not assign a guitar CC');
    engine.input(button(control, false));
  }
  for (const [control, cc] of [[5, 1], [6, 2], [7, 3], [8, 4], [9, 13], [10, 14], [11, 15], [12, 16]]) {
    engine.input(button(control));
    engine.input({ type: 'encoder', encoder: 'L', value: 64 });
    assert.equal(engine.guitar.L, cc);
    engine.input(button(control, false));
  }
  engine.input(button(12));
  engine.input({ type: 'encoder', encoder: 'R', value: 64 });
  assert.equal(engine.guitar.R, 16);
  engine.input(button('C5'));
  assert.equal(engine.channel, 15);
  engine.input(button('C5', false));
  engine.input(button('C5'));
  assert.equal(engine.channel, 16);
  engine.input(button('C5', false));
  engine.input(button('C5'));
  assert.equal(engine.channel, 14);
  engine.input(button('C5', false));
  engine.input(button('C1'));
  engine.input(button('C1', false));
  engine.input(button('C5'));
  assert.equal(engine.channel, 14);
}

console.log('NM2 input decoding and gesture tests passed.');
