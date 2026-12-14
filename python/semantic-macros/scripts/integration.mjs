import { call } from './rpc-client.mjs';
import { sources } from './common.mjs';
import { exercise } from './exercise.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { project } from './common.mjs';

try {
  const expected = (await sources()).build;
  const first = await call('health');
  await new Promise(resolve => setTimeout(resolve, 300));
  const second = await call('health');
  if (!first.ready || !second.ready || first.build_id !== expected || second.build_id !== expected ||
      first.session_id !== second.session_id || second.heartbeat <= first.heartbeat) throw Error('health, build or heartbeat gate failed');
  console.log(JSON.stringify({ gate: 'rpc-health', status: 'pass', first, second }));
  if (process.argv.length !== 3) throw Error('Provide explicit fixture JSON; see README');
  const fixture = JSON.parse(process.argv[2]);
  if (fixture.session_id !== second.session_id) throw Error('Fixture session is stale');
  const result = await exercise(call, fixture);
  const directory = path.join(project, 'evidence');
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `integration-${Date.now()}.json`);
  await writeFile(file, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ ...result, evidence: file }));
  if (result.status !== 'pass') process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ gate: 'rpc-health', status: 'failed', error: error.message }));
  process.exitCode = 1;
}
