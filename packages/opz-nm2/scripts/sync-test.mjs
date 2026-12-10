import assert from 'node:assert/strict';
import { OpzSync } from '../src/sync.ts';

function fixture(failAt = -1) {
  const sent = [];
  const notices = [];
  const pending = new Map();
  let id = 0;
  const clock = {
    set(callback, delay) { const key = ++id; pending.set(key, { callback, delay }); return key; },
    clear(key) { pending.delete(key); },
  };
  const sync = new OpzSync(bytes => {
    sent.push(bytes);
    return sent.length !== failAt;
  }, message => notices.push(message), clock);
  const tick = () => {
    const [key, timer] = pending.entries().next().value;
    pending.delete(key);
    assert.equal(timer.delay, 300);
    timer.callback();
  };
  return { sync, sent, notices, pending, tick };
}
const midi = (...bytes) => new Uint8Array(bytes);

{
  const { sync, sent, tick, pending } = fixture();
  sync.start();
  assert.equal(sent.length, 0);
  sync.receive(midi(0xc2, 4));
  sync.receive(midi(0xb0, 15, 73));
  sync.start();
  assert.deepEqual(sent[0], [0xc9, 15]);
  sync.receive(midi(0xc9, 15));
  tick();
  assert.equal(sent.length, 257);
  assert.deepEqual(sent[1], [0xb0, 1, 1]);
  assert.deepEqual(sent[256], [0xbf, 16, 1]);
  assert.equal(sync.observed[0][14], null);
  sync.receive(midi(0xb0, 15, 50));
  assert.equal(sync.observed[0][14], 50);
  assert.equal(sync.lastSent[0][14], 1);
  tick();
  assert.deepEqual(sent[257], [0xc2, 4]);
  assert.equal(sync.pattern, null);
  assert.equal(sync.observed[0][14], null);
  assert.equal(pending.size, 0);
  sync.receive(midi(0xc2, 4));
  assert.equal(sync.pattern, 36);
}
{
  const { sync, sent, notices, pending, tick } = fixture(10);
  sync.receive(midi(0xc0, 0));
  sync.receive(midi(0xb0, 15, 75));
  sync.start();
  tick();
  assert.equal(sent.length, 10);
  assert.equal(pending.size, 0);
  assert.equal(sync.observed[0][14], null);
  assert.equal(sync.lastSent[0][0], null);
  assert.match(notices.at(-1), /parameter state is unknown/);
}
{
  const { sync, sent, notices, pending } = fixture(1);
  sync.receive(midi(0xc0, 0));
  sync.receive(midi(0xb0, 15, 75));
  sync.start();
  assert.equal(sent.length, 1);
  assert.equal(pending.size, 0);
  assert.equal(sync.pattern, null);
  assert.equal(sync.observed[0][14], null);
  assert.match(notices.at(-1), /could not send the calibration pattern/);
}
{
  const { sync, sent, notices, pending } = fixture();
  sync.receive(midi(0xc0, 0));
  sync.start();
  sync.receive(midi(0xc0, 1));
  assert.equal(pending.size, 0);
  assert.equal(sent.length, 1);
  assert.equal(sync.pattern, 1);
  assert.match(notices.at(-1), /unexpected pattern change/);
}
{
  const { sync, sent, notices, tick } = fixture(258);
  sync.receive(midi(0xc0, 0));
  sync.start(); tick(); tick();
  assert.equal(sent.length, 258);
  assert.match(notices.at(-1), /Select it manually/);
}
{
  const { sync, pending, sent } = fixture();
  sync.receive(midi(0xc0, 0));
  sync.start();
  sync.disconnect();
  assert.equal(pending.size, 0);
  assert.equal(sent.length, 1);
  assert.equal(sync.pattern, null);
}
{
  const { sync, sent, pending, tick } = fixture();
  sync.receive(midi(0xc0, 0));
  sync.start(); tick();
  sync.cancel();
  assert.equal(pending.size, 0);
  assert.equal(sent.length, 257);
}
console.log('OP-Z sync tests passed.');
