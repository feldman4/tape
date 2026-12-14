import { randomBytes } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { marker, paths, sources, token } from './common.mjs';

async function exists(name) {
  try { return await lstat(name); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function main() {
  const { library, remote, dest } = await paths();
  const { files, build } = await sources();
  const remoteStat = await exists(remote);
  if (remoteStat && (!remoteStat.isDirectory() || remoteStat.isSymbolicLink())) throw Error('Remote Scripts is not a real directory');
  if (!remoteStat) await mkdir(remote);
  const previous = await exists(dest);
  let secret;
  if (previous) {
    if (!previous.isDirectory() || previous.isSymbolicLink() || previous.uid !== process.getuid()) throw Error('Unexpected installation ownership or type');
    let owner;
    try { owner = await readFile(path.join(dest, '.managed'), 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (owner !== marker) throw Error('Refusing to replace an unmanaged installation; back it up and remove it manually first');
    secret = await token(dest);
  } else {
    secret = randomBytes(32).toString('hex');
  }
  const backupRoot = path.join(library, '.SemanticMacros-backups');
  const backupStat = await exists(backupRoot);
  if (backupStat && (!backupStat.isDirectory() || backupStat.isSymbolicLink() || backupStat.uid !== process.getuid())) throw Error('Unsafe backup directory');
  if (!backupStat) await mkdir(backupRoot, { mode: 0o700 });
  const stage = await mkdtemp(path.join(backupRoot, 'staging-'));
  for (const [name, content] of files) await writeFile(path.join(stage, name), content, { mode: 0o644 });
  await writeFile(path.join(stage, '.managed'), marker);
  await writeFile(path.join(stage, '.build'), `${build}\n`);
  await writeFile(path.join(stage, '.token'), `${secret}\n`, { mode: 0o600 });
  await chmod(path.join(stage, '.token'), 0o600);
  let backup;
  if (previous) {
    backup = path.join(backupRoot, `backup-${Date.now()}-${randomBytes(6).toString('hex')}`);
    await rename(dest, backup);
  }
  try { await rename(stage, dest); } catch (error) {
    if (backup) await rename(backup, dest);
    throw error;
  }
  console.log(JSON.stringify({ destination: dest, build_id: build, files: files.map(([name]) => name), previous_version: backup || null }, null, 2));
}
main().catch(error => { console.error(`deploy: ${error.message}`); process.exitCode = 1; });
