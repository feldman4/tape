import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { marker, paths, sources, token } from './common.mjs';

async function main() {
  const { dest } = await paths();
  const stat = await lstat(dest);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid()) throw Error('Unsafe destination');
  const { files, build } = await sources();
  if (await readFile(path.join(dest, '.managed'), 'utf8') !== marker) throw Error('Not a managed installation');
  if ((await readFile(path.join(dest, '.build'), 'utf8')).trim() !== build) throw Error('Build ID mismatch');
  for (const [name, expected] of files) {
    const installed = path.join(dest, name);
    if (!(await lstat(installed)).isFile() || !expected.equals(await readFile(installed))) throw Error(`Mismatch: ${name}`);
  }
  await token(dest);
  console.log(JSON.stringify({ destination: dest, build_id: build, files: files.map(([name]) => name), verified: true }, null, 2));
}
main().catch(error => { console.error(`verify: ${error.message}`); process.exitCode = 1; });
