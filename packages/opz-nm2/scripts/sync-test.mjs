import assert from 'node:assert/strict';
import { OpzSync } from '../src/sync.ts';

function fixture(failAt = -1) {
  const sent = [];
  const notices = [];
  const pending = new Map();
  let id = 0;
  let now = 0;
  const clock = {
    set(callback, delay) { const key = ++id; pending.set(key, { callback, delay }); return key; },
    clear(key) { pending.delete(key); },
    now() { return now; },
  };
  const sync = new OpzSync(bytes => {
    sent.push(bytes);
    return sent.length !== failAt;
  }, message => notices.push(message), clock);
  const tick = (delay = 300, elapsed = delay) => {
    const [key, timer] = [...pending.entries()].find(([, timer]) => timer.delay === delay);
    pending.delete(key);
    now += elapsed;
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
  assert.equal(sync.state.isFresh(1, 15), false);
  sync.receive(midi(0xb0, 15, 50));
  assert.equal(sync.observed[0][14], 50);
  assert.equal(sync.lastSent[0][14], 1);
  tick();
  assert.deepEqual(sent[257], [0xc2, 4]);
  assert.equal(sync.pattern, null);
  assert.equal(sync.state.isFresh(1, 15), false);
  assert.equal(pending.size, 0);
  sync.receive(midi(0xc2, 4));
  assert.equal(sync.pattern, 36);
}
{
  const { sync, tick } = fixture();
  sync.receive(midi(0xc2, 4));
  sync.receive(midi(0xb0, 1, 1));
  sync.start(); tick();
  sync.receive(midi(0xb0, 2, 2));
  tick();
  assert.equal(sync.observedCount, 0, 'old and calibration values are not counted after returning');
  sync.receive(midi(0xc2, 4));
  sync.receive(midi(0xb0, 1, 0));
  sync.receive(midi(0xb0, 1, 127));
  sync.receive(midi(0xb0, 0, 1));
  sync.receive(midi(0xb0, 17, 1));
  assert.equal(sync.observedCount, 1, 'repeated and out-of-range CCs do not increase the count');
  sync.recordSent(1, 1, 64);
  assert.equal(sync.observedCount, 1, 'sending does not erase the fact that feedback was received');
  assert.equal(sync.state.observed[0][0], 127, 'sent values are not recorded as observations');
  assert.equal(sync.state.value(1, 1), 64, 'the latest sent value remains available as an estimate');
  assert.equal(sync.state.isLearnable(1, 1), false, 'unconfirmed commands cannot be learned');
  for (let channel = 0; channel < 16; channel++) {
    for (let cc = 1; cc <= 16; cc++) sync.receive(midi(0xb0 + channel, cc, 1));
  }
  assert.equal(sync.observedCount, 256);
  sync.receive(midi(0xc2, 5));
  assert.equal(sync.observedCount, 0, 'pattern changes clear observed values');
  assert.equal(sync.state.value(1, 1), 1, 'pattern changes retain a stale value');
  assert.equal(sync.state.isLearnable(1, 1), false);
  sync.receive(midi(0xbf, 16, 1));
  sync.disconnect();
  assert.equal(sync.observedCount, 0, 'disconnect clears observed values');
}
{
  const { sync, sent, tick } = fixture();
  sync.receive(midi(0xc9, 14));
  sync.start(); tick(); tick();
  assert.deepEqual(sent.at(-1), [0xc9, 14], 'restore both project channel and pattern number');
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
  assert.equal(sync.observed[0][14], 75);
  assert.equal(sync.state.isFresh(1, 15), false);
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
{
  const { sync, sent, notices, pending, tick } = fixture();
  sync.receive(midi(0xc2, 4));
  sync.start();
  tick(3000);
  assert.equal(sync.isRunning, false);
  assert.equal(sync.pattern, null);
  assert.equal(pending.size, 0);
  assert.equal(sent.length, 1);
  assert.match(notices.at(-1), /timed out.*Check the OP-Z pattern manually/);
}
{
  const { sync, sent, notices, pending, tick } = fixture();
  sync.receive(midi(0xc2, 4));
  sync.start();
  tick(300, 3001);
  assert.equal(sync.isRunning, false);
  assert.equal(pending.size, 0);
  assert.equal(sent.length, 1, 'a delayed calibration timer must not send after the deadline');
  assert.match(notices.at(-1), /timed out/);
}
console.log('OP-Z sync tests passed.');
