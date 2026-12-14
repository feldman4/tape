import { call } from './rpc-client.mjs';
import { sources } from './common.mjs';

try {
  const expected = (await sources()).build;
  const before = await call('health');
  const result = await call('runtime.reload');
  await new Promise(resolve => setTimeout(resolve, 300));
  const after = await call('health');
  if (!after.ready || result.build_id !== expected || after.build_id !== expected ||
      result.session_id !== after.session_id || before.session_id === after.session_id ||
      result.reload_generation !== before.reload_generation + 1 ||
      after.reload_generation !== result.reload_generation || after.heartbeat <= before.heartbeat) {
    throw Error('reload verification failed');
  }
  console.log(JSON.stringify({ status: 'pass', before, result, after }));
} catch (error) {
  console.error(JSON.stringify({ status: 'failed', error: error.message }));
  process.exitCode = 1;
}
