import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { project } from '../scripts/common.mjs';

test('deployment backs up owned installations and refuses unmanaged directories', async () => {
  const library = await realpath(await mkdtemp(path.join(tmpdir(), 'semantic-macros-test-')));
  const remote = path.join(library, 'Remote Scripts');
  const dest = path.join(remote, 'SemanticMacros');
  const run = script => spawnSync(process.execPath, [path.join(project, 'scripts', script)], {
    env: { ...process.env, ABLETON_USER_LIBRARY: library }, encoding: 'utf8',
  });
  try {
    await mkdir(dest, { recursive: true });
    await writeFile(path.join(dest, 'unmanaged'), 'keep');
    assert.notEqual(run('deploy.mjs').status, 0);
    assert.equal(await readFile(path.join(dest, 'unmanaged'), 'utf8'), 'keep');
    await rm(dest, { recursive: true });
    await mkdir(path.join(remote, 'AnotherScript'));
    await writeFile(path.join(remote, 'AnotherScript', 'keep'), 'unchanged');
    assert.equal(run('deploy.mjs').status, 0);
    assert.equal((await stat(path.join(dest, '.token'))).mode & 0o777, 0o600);
    const secret = await readFile(path.join(dest, '.token'), 'utf8');
    assert.equal(run('verify.mjs').status, 0);
    assert.equal(run('deploy.mjs').status, 0);
    assert.equal(await readFile(path.join(dest, '.token'), 'utf8'), secret);
    assert.equal((await readdir(path.join(library, '.SemanticMacros-backups'))).filter(name => name.startsWith('backup-')).length, 1);
    assert.equal(await readFile(path.join(remote, 'AnotherScript', 'keep'), 'utf8'), 'unchanged');
    await writeFile(path.join(dest, 'rpc.py'), 'modified');
    assert.notEqual(run('verify.mjs').status, 0);
  } finally {
    await rm(library, { recursive: true });
  }
});
