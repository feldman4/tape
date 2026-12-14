import { call } from './rpc-client.mjs';

try {
  const method = process.argv[2];
  if (!method || process.argv.length > 4) throw Error('usage: npm run rpc -- <method> [json-params]');
  const params = process.argv[3] ? JSON.parse(process.argv[3]) : {};
  console.log(JSON.stringify(await call(method, params)));
} catch (error) {
  console.error(JSON.stringify({ error: error.message }));
  process.exitCode = 1;
}
