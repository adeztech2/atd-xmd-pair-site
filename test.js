import assert from 'node:assert';
import app, { sendSessionId } from './server.js';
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
// SESSION_ID delivery: plain ID first, then cta_copy; button failure is ok
const sent = [];
const mockSock = { sendMessage: async (jid, content) => { sent.push({ jid, content }); } };
await sendSessionId(mockSock, '254111783552', 'ADEZ~TESTID');
assert.strictEqual(sent[0].jid, '254111783552@s.whatsapp.net');
assert.strictEqual(sent[0].content.text, 'ADEZ~TESTID'); // ONLY the ID
const btn = sent[1].content.interactive.nativeFlow.buttons[0];
assert.strictEqual(btn.type, 'cta_copy');
assert.strictEqual(btn.code, 'ADEZ~TESTID');
const failingSock = { sendMessage: async (jid, content) => {
  if (content.interactive) throw new Error('button unsupported');
  sent.push({ jid, content });
} };
await sendSessionId(failingSock, '254111783552', 'ADEZ~TESTID'); // must not throw
assert.strictEqual(sent.at(-1).content.text, 'ADEZ~TESTID');
assert(home.includes('navigator.clipboard') && home.includes('Copy code'));
console.log('✅ SESSION_ID plain-first + cta_copy + copy-code button');

console.log('\nAll pair site tests passed ✅');
