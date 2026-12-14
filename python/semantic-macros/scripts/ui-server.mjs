import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { call } from './rpc-client.mjs';

const page = await readFile(new URL('../ui/index.html', import.meta.url));

export async function mappings(rpc) {
  const health = await rpc('health');
  const session_id = health.session_id;
  let status;
  for (let attempt = 0; attempt < 3; attempt++) {
    status = await rpc('semantic.status', { session_id });
    let nextOffset = status.next_offset;
    while (nextOffset != null) {
      const page = await rpc('semantic.status', { session_id, offset: nextOffset });
      if (page.revision !== status.revision) break;
      status.bindings.push(...page.bindings);
      nextOffset = page.next_offset;
    }
    if (nextOffset == null) break;
    status = null;
  }
  if (!status) throw Error('Mappings changed during refresh; try again');
  if (status.bindings.every(binding => binding.paths && binding.curves)) {
    return {
      tracks: status.tracks, errors: status.errors, pending_tracks: status.pending_tracks || [],
      bindings: status.bindings.map(binding => ({
        track: binding.track, macro: binding.macro, enabled: binding.enabled,
        targets: Object.keys(binding.selected).filter(name => name !== 'macro')
          .map(name => ({ endpoint: name, path: binding.paths[name], value: binding.values[name],
                          curve: binding.curves[name] })),
      })),
    };
  }
  const wanted = new Set(status.bindings.flatMap(binding => Object.values(binding.selected)));
  const entries = new Map();
  let active = 0;
  const waiting = [];
  async function inventory(params) {
    if (active >= 4) await new Promise(resolve => waiting.push(resolve));
    else active++;
    try {
      return await rpc('inventory', params);
    } finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  }
  async function children(node_id, collection) {
    let offset = 0;
    const result = [];
    do {
      const page = await inventory({ session_id, node_id, collection, offset });
      for (const entry of page.items) {
        if (wanted.has(entry.id)) entries.set(entry.id, entry);
        result.push(entry);
      }
      offset = page.next_offset;
    } while (offset !== null);
    return result;
  }
  const tracks = await children(null, 'tracks');
  async function walkRack(rack, depth) {
    if (depth > 8) throw Error('Nested rack depth exceeds limit');
    await children(rack.id, 'parameters');
    const chains = await children(rack.id, 'chains');
    await Promise.all(chains.map(async chain => {
      const devices = await children(chain.id, 'devices');
      await Promise.all(devices.map(device => device.can_have_chains
        ? walkRack(device, depth + 1)
        : children(device.id, 'parameters')));
    }));
  }
  await Promise.all(tracks.filter(item => status.tracks?.includes(item.name)).map(async track => {
    const devices = await children(track.id, 'devices');
    await Promise.all(devices.filter(rack => rack.can_have_chains).map(rack => walkRack(rack, 0)));
  }));
  return {
    tracks: status.tracks,
    errors: status.errors,
    pending_tracks: status.pending_tracks || [],
    bindings: status.bindings.map(binding => ({
      track: binding.track,
      macro: binding.macro,
      enabled: binding.enabled,
      targets: Object.entries(binding.selected).filter(([name]) => name !== 'macro')
        .map(([name, id]) => ({
          endpoint: name,
          path: entries.get(id)?.path ?? null,
          value: binding.values[name],
          curve: binding.curves[name],
        })),
    })),
  };
}

export function createServer(rpc = call) {
  return http.createServer(async (request, response) => {
    const host = request.headers.host;
    if (!host || !/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host)) {
      response.writeHead(400).end('Invalid host');
      return;
    }
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end();
    } else if (request.url === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
    } else if (request.url === '/api/mappings' || request.url === '/api/rules') {
      try {
        let result;
        if (request.url === '/api/mappings') {
          result = await mappings(rpc);
        } else {
          const health = await rpc('health');
          result = await rpc('semantic.rules', { session_id: health.session_id });
        }
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(result));
      } catch (error) {
        response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' })
          .end(JSON.stringify({ error: error.message }));
      }
    } else {
      response.writeHead(404).end('Not found');
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.SEMANTIC_MACROS_UI_PORT || 17844);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid UI port');
  createServer().listen(port, '127.0.0.1', () => {
    console.log(`SemanticMacros mappings: http://127.0.0.1:${port}/`);
  });
}
