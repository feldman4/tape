import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';

export const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const source = path.join(project, 'remote-script', 'SemanticMacros');
export const marker = 'semantic-macros-managed-v1\n';

export async function paths() {
  const library = path.resolve(process.env.ABLETON_USER_LIBRARY || path.join(homedir(), 'Music/Ableton/User Library'));
  const actual = await realpath(library);
  if (actual !== library || !(await lstat(library)).isDirectory()) throw Error('User Library must be an existing, non-symlinked absolute path');
  return { library, remote: path.join(library, 'Remote Scripts'), dest: path.join(library, 'Remote Scripts', 'SemanticMacros') };
}

export async function sources() {
  const names = (await readdir(source)).filter(name => name.endsWith('.py')).sort();
  if (!names.includes('__init__.py')) throw Error('Missing entry point');
  const files = await Promise.all(names.map(async name => [name, await readFile(path.join(source, name))]));
  const hash = createHash('sha256');
  for (const [name, data] of files) hash.update(name).update('\0').update(data).update('\0');
  return { files, build: hash.digest('hex') };
}

export async function token(dest) {
  const stat = await lstat(path.join(dest, '.token'));
  if (!stat.isFile() || (stat.mode & 0o077)) throw Error('RPC token must be a regular file with mode 0600');
  const value = (await readFile(path.join(dest, '.token'), 'utf8')).trim();
  if (!/^[0-9a-f]{64}$/.test(value)) throw Error('Invalid RPC token');
  return value;
}
