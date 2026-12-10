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
  assert.equal(engine.assignments.L, 1);
  engine.input(button(2, false));
  engine.input(button(1, false));
  engine.input(button('ALT'));
  engine.input(button(2));
  assert.equal(engine.sceneCleared, 1);
  assert.equal(engine.assignments.L, 1);
  engine.input(button(2, false));
  engine.input(button(1));
  assert.equal(engine.assignments.L, null);
}

{
  const engine = new Engine();
  engine.input(button('C5'));
  assert.equal(engine.channel, 14);
  engine.input(button('C5', false));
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
