import assert from 'node:assert/strict';
import { TempoDetector } from '../../opz-sampler/src/midi/tempo.ts';

const tempo = new TempoDetector();
const interval = 60000 / (120 * 24);
for (let i = 0; i < 47; i++) assert.equal(tempo.clock(i * interval), null);
assert.equal(tempo.clock(47 * interval), 120);
for (let i = 1; i <= 25; i++) tempo.clock(47 * interval + i * interval * 2);
assert.equal(tempo.clock(47 * interval + 26 * interval * 2), 60);
assert.equal(tempo.expire(47 * interval + 26 * interval * 2 + 999), false);
assert.equal(tempo.expire(47 * interval + 26 * interval * 2 + 1001), true);
assert.equal(tempo.interval(), null);
tempo.reset();
for (let i = 0; i < 47; i++) assert.equal(tempo.clock(i * interval), null);
assert.equal(tempo.clock(47 * interval), 120);
console.log('Shared OP-Z tempo detector tests passed.');
