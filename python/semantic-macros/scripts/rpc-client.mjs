import net from 'node:net';
import { paths, token } from './common.mjs';

export async function call(method, params = {}, timeout = 3000) {
  const { dest } = await paths();
  const secret = await token(dest);
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: 17843 });
    let data = '';
    socket.setTimeout(timeout, () => socket.destroy(Error('scheduler timeout')));
    socket.on('error', error => reject(Error(error.message)));
    socket.on('connect', () => socket.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params, token: secret }) + '\n'));
    socket.on('data', chunk => {
      data += chunk.toString('utf8');
      if (Buffer.byteLength(data) > 16384) return socket.destroy(Error('oversized response'));
      if (!data.includes('\n')) return;
      try {
        const response = JSON.parse(data.slice(0, data.indexOf('\n')));
        if (response.jsonrpc !== '2.0' || response.id !== 1) throw Error('invalid response');
        socket.destroy();
        if (response.error) reject(Error(`RPC ${response.error.code}: ${response.error.message}`));
        else resolve(response.result);
      } catch (error) { socket.destroy(); reject(error); }
    });
    socket.on('end', () => reject(Error('connection closed without response')));
  });
}
