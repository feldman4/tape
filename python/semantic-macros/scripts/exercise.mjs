const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function exercise(call, fixture, wait = delay) {
  const { session_id, rack_id, macro_id, target_id } = fixture;
  for (const value of [session_id, rack_id, macro_id, target_id]) {
    if (typeof value !== 'string' || !value) throw Error('Explicit session and endpoint IDs are required');
  }
  const request = (method, params = {}) => call(method, { session_id, ...params });
  const checks = [];
  let armed = false;
  let selected = false;
  let original;
  let status;
  let failure;
  const requireCheck = (condition, name, details) => {
    checks.push({ name, status: condition ? 'pass' : 'fail', details });
    if (!condition) throw Error(name);
  };
  const stimulus = async (endpoint, value) => request('parameter.write', {
    endpoint, value, generation: status.generation,
  });
  try {
    status = await request('binding.status');
    if (status.armed_rack_id || status.enabled) throw Error('Rack is already armed; refusing to replace it');
    armed = true;
    await request('test.arm', { rack_id });
    status = await request('binding.select', { macro_id, target_id });
    selected = true;
    original = { ...status.values };
    const { macro, target } = status.ranges;
    const macroTolerance = 1 / (macro.max - macro.min) + 1e-4;
    const targetTolerance = Math.max(1e-9, (target.max - target.min) * 1e-5);
    const macroProbe = macro.min + (status.normalized.target < 0.5 ? 0.75 : 0.25) * (macro.max - macro.min);
    await stimulus('macro', macroProbe);
    await wait(750);
    status = await request('binding.status');
    requireCheck(Math.abs(status.values.target - original.target) <= targetTolerance,
      'unbound-macro-does-not-change-target', status.values);
    status = await request('binding.enable', { generation: status.generation });
    await wait(750);
    status = await request('binding.status');
    requireCheck(Math.abs(status.values.target - original.target) <= targetTolerance &&
      Math.abs(status.normalized.macro - status.normalized.target) <= macroTolerance,
    'target-authoritative-initialization', status.values);
    await stimulus('macro', macroProbe);
    await wait(750);
    status = await request('binding.status');
    requireCheck(Math.abs(status.values.target - original.target) > targetTolerance &&
      Math.abs(status.normalized.macro - status.normalized.target) <= macroTolerance,
      'macro-to-target', status.values);
    const cursor = status.event_seq;
    const previousTarget = status.values.target;
    const testTarget = target.min + (status.normalized.target < 0.5 ? 0.713 : 0.287) * (target.max - target.min);
    await stimulus('target', testTarget);
    await wait(750);
    status = await request('binding.status');
    const events = await request('events.read', { after_seq: cursor, limit: 50 });
    requireCheck(!events.overflow && events.events.length < 50 &&
      Math.abs(status.values.target - testTarget) <= targetTolerance &&
      Math.abs(status.values.target - previousTarget) > targetTolerance &&
      Math.abs(status.normalized.macro - status.normalized.target) <= macroTolerance &&
      events.events.some(event => event.source === 'target' && event.disposition === 'rpc-stimulus') &&
      !events.events.some(event => event.source === 'target' && event.disposition === 'binding-write'),
    'target-to-macro-zero-echo', { values: status.values, events });
  } catch (error) {
    failure = error.message;
  } finally {
    if (armed) {
      try {
        status = await request('binding.disable');
        if (selected && original) {
          await stimulus('target', original.target);
          await stimulus('macro', original.macro);
          status = await request('binding.status');
          requireCheck(Math.abs(status.values.target - original.target) <= 1e-5 &&
            Math.abs(status.values.macro - original.macro) <= 1e-5,
          'restore-endpoints', status.values);
        }
      } catch (error) {
        failure = [failure, `restoration failed: ${error.message}`].filter(Boolean).join('; ');
      }
      try {
        await request('test.disarm');
      } catch (error) {
        failure = [failure, `disarm failed: ${error.message}`].filter(Boolean).join('; ');
      }
    }
  }
  return { status: failure ? 'fail' : 'pass', stimulus: 'RPC', fixture, checks, error: failure || null };
}
