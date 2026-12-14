import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer, mappings } from '../scripts/ui-server.mjs';

const fakeRpc = async (method, params) => {
  if (method === 'health') return { session_id: 'session' };
  if (method === 'semantic.rules') return {
    profiles: [{ device: 'Pivot', device_class: 'AuPluginDevice', active: true, tracks: ['arp'], parameters: { ATK: { parameter: 'OP 1 Attack', curve: { type: 'linear' } } } }],
  };
  if (method === 'semantic.status') return {
    tracks: ['arp'], errors: ['bass: missing parameter'], bindings: [{
      track: 'arp', macro: 'ATK', enabled: true,
      selected: { macro: 'macro', target: 'attack' },
      values: { macro: 40, target: 0.3 },
      curves: { target: { type: 'linear' } },
    }],
  };
  assert.equal(method, 'inventory');
  assert.equal(params.session_id, 'session');
  const pages = {
    'null/tracks': [{ id: 'track', name: 'arp' }],
    'track/devices': [{ id: 'rack', can_have_chains: true }],
    'rack/parameters': [{ id: 'macro', path: ['arp', 'Rack', 'Amp ATK'] }],
    'rack/chains': [{ id: 'chain' }],
    'chain/devices': [{ id: 'device', name: 'TyrellN6' }],
    'device/parameters': [{ id: 'attack', path: ['arp', 'Rack', 'Tyrell-1', 'TyrellN6', 'Attack'] }],
  };
  return { items: pages[`${params.node_id}/${params.collection}`], next_offset: null };
};

test('mapping view resolves active targets and retains discovery warnings', async () => {
  const result = await mappings(fakeRpc);
  assert.deepEqual(result.errors, ['bass: missing parameter']);
  assert.deepEqual(result.bindings[0].targets, [{
    endpoint: 'target', path: ['arp', 'Rack', 'Tyrell-1', 'TyrellN6', 'Attack'], value: 0.3,
    curve: { type: 'linear' },
  }]);
});

test('mapping view uses paths and curves from active binding status', async () => {
  const rpc = async (method, params) => {
    if (method === 'semantic.status') {
      const status = await fakeRpc(method, params);
      status.bindings[0].paths = { target: ['arp', 'Rack', 'Filter', 'Frequency'] };
      return status;
    }
    assert.ok(['health', 'semantic.rules'].includes(method));
    return fakeRpc(method, params);
  };
  const result = await mappings(rpc);
  assert.deepEqual(result.bindings[0].targets[0], {
    endpoint: 'target', path: ['arp', 'Rack', 'Filter', 'Frequency'], value: 0.3,
    curve: { type: 'linear' },
  });
});

test('mapping view includes all status pages', async () => {
  const rpc = async (method, params) => {
    if (method === 'semantic.status') {
      const status = await fakeRpc(method, params);
      status.bindings[0].paths = { target: ['arp', 'Rack', 'Filter', 'Frequency'] };
      status.bindings[0].macro = params.offset ? 'DEC' : 'ATK';
      status.next_offset = params.offset ? null : 1;
      return status;
    }
    return fakeRpc(method, params);
  };
  assert.deepEqual((await mappings(rpc)).bindings.map(binding => binding.macro), ['ATK', 'DEC']);
});

test('mapping view retries if bindings change between pages', async () => {
  let firstPages = 0;
  const rpc = async (method, params) => {
    if (method === 'semantic.status') {
      const status = await fakeRpc(method, params);
      status.bindings[0].paths = { target: ['arp', 'Rack', 'Filter', 'Frequency'] };
      if (!params.offset) firstPages++;
      status.revision = params.offset && firstPages === 1 ? 2 : firstPages;
      status.next_offset = params.offset ? null : 1;
      return status;
    }
    return fakeRpc(method, params);
  };
  assert.equal((await mappings(rpc)).bindings.length, 2);
  assert.equal(firstPages, 2);
});

test('mapping view resolves targets in nested racks', async () => {
  const nestedRpc = async (method, params) => {
    if (method === 'inventory') {
      const pages = {
        'chain/devices': [{ id: 'nested', name: 'Inner', can_have_chains: true }],
        'nested/parameters': [],
        'nested/chains': [{ id: 'inner-chain' }],
        'inner-chain/devices': [{ id: 'device', name: 'TyrellN6', can_have_chains: false }],
      };
      const items = pages[`${params.node_id}/${params.collection}`];
      if (items) return { items, next_offset: null };
    }
    return fakeRpc(method, params);
  };
  const result = await mappings(nestedRpc);
  assert.equal(result.bindings[0].targets[0].path.at(-1), 'Attack');
});

test('rules endpoint returns the running script profiles', async t => {
  const server = createServer(fakeRpc);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/rules`);
  assert.equal(response.status, 200);
  const rules = await response.json();
  assert.equal(rules.profiles[0].active, true);
  assert.deepEqual(rules.profiles[0].parameters.ATK, { parameter: 'OP 1 Attack', curve: { type: 'linear' } });
  assert.deepEqual(rules.profiles[0].tracks, ['arp']);
});

test('UI serves only read-only local requests and reports Live errors', async t => {
  const server = createServer(async () => { throw Error('Live unavailable'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
  const invalidHost = await new Promise((resolve, reject) => {
    http.get(url, { headers: { Host: 'external.example' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(invalidHost, 400);
  const response = await fetch(`${url}/api/mappings`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Live unavailable' });
});
