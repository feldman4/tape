import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exercise } from '../scripts/exercise.mjs';

function fakeRuntime(echoTarget = false) {
  const state = { armed: false, selected: false, enabled: false, generation: 0,
    macro: 31, target: 0.4, events: [] };
  const status = () => ({
    armed_rack_id: state.armed ? 'rack' : null, enabled: state.enabled,
    generation: state.generation, event_seq: state.events.length,
    values: { macro: state.macro, target: state.target },
    ranges: { macro: { min: 0, max: 127 }, target: { min: 0, max: 1 } },
    normalized: { macro: state.macro / 127, target: state.target },
  });
  const event = (source, disposition) => state.events.push({ seq: state.events.length + 1, source, disposition });
  const call = async (method, params) => {
    if (method === 'binding.status') return status();
    if (method === 'test.arm') { state.armed = true; state.generation++; return status(); }
    if (method === 'binding.select') { state.selected = true; state.generation++; return status(); }
    if (method === 'binding.enable') {
      state.enabled = true; state.generation++; state.macro = Math.round(state.target * 127); return status();
    }
    if (method === 'binding.disable') {
      if (state.enabled) state.generation++;
      state.enabled = false; return status();
    }
    if (method === 'test.disarm') { state.armed = false; return status(); }
    if (method === 'events.read') return { overflow: false, events: state.events.filter(e => e.seq > params.after_seq) };
    if (method === 'parameter.write') {
      assert.equal(params.generation, state.generation);
      event(params.endpoint, 'rpc-stimulus');
      if (params.endpoint === 'macro') {
        state.macro = Math.round(params.value);
        if (state.enabled) { state.target = state.macro / 127; event('target', 'binding-write'); }
      } else {
        state.target = params.value;
        if (state.enabled) {
          state.macro = Math.round(state.target * 127);
          if (echoTarget) event('target', 'binding-write');
        }
      }
      return { value: state[params.endpoint] };
    }
    throw Error(`unexpected method ${method}`);
  };
  return { call, state };
}

const fixture = { session_id: 'session', rack_id: 'rack', macro_id: 'macro', target_id: 'target' };

test('exercise restores endpoints and disarms after success', async () => {
  const { call, state } = fakeRuntime();
  const result = await exercise(call, fixture, async () => {});
  assert.equal(result.status, 'pass');
  assert.equal(state.macro, 31);
  assert.equal(state.target, 0.4);
  assert.equal(state.armed, false);
  assert.equal(state.enabled, false);
});

test('exercise detects reverse echo and still restores and disarms', async () => {
  const { call, state } = fakeRuntime(true);
  const result = await exercise(call, fixture, async () => {});
  assert.equal(result.status, 'fail');
  assert.match(result.error, /target-to-macro-zero-echo/);
  assert.equal(state.macro, 31);
  assert.equal(state.target, 0.4);
  assert.equal(state.armed, false);
});
