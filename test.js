import assert from 'node:assert';
import app from './server.js';
import { encodeSessionId } from './lib/session.js';

const server = app.listen(0);
await new Promise((r) => server.on('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const health = await (await fetch(`${base}/health`)).json();
assert(health.ok && health.bot.includes('A.T.D XMD'));
const home = await (await fetch(`${base}/`)).text();
assert(home.includes('Get Pairing Code'));
const bad = await fetch(`${base}/api/pair`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ phone: '123' }),
});
assert.strictEqual(bad.status, 400);
const status = await (await fetch(`${base}/api/pair/nope/status`)).json();
assert.strictEqual(status.status, 'expired');
assert(encodeSessionId({ noiseKey: {}, signedIdentityKey: {} }).startsWith('ADEZ~'));
console.log('✅ pair site health, page, validation, status, session format');

server.close();
console.log('\nAll pair site tests passed ✅');
