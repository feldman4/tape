import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { readdir, access } from 'node:fs/promises';

try {
  let file = process.env.ABLETON_LOG_FILE;
  if (!file) {
    const base = path.join(homedir(), 'Library/Preferences/Ableton');
    const candidates = [];
    for (const dir of await readdir(base)) {
      const log = path.join(base, dir, 'Log.txt');
      try { await access(log); candidates.push(log); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (candidates.length !== 1) throw Error(`Set ABLETON_LOG_FILE explicitly; found ${candidates.length} logs`);
    [file] = candidates;
  }
  await access(file);
  console.error(`Tailing ${file}`);
  const child = spawn('tail', ['-n', '100', '-f', file], { stdio: 'inherit' });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code || 0; });
} catch (error) { console.error(`logs: ${error.message}`); process.exitCode = 1; }
