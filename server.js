/**
 * A.T.D XMD v3 pair website
 * Dev: Arnold Adez | Brand: Adez Tech Nexus
 *
 * Enter a WhatsApp number -> get a pairing code -> link in WhatsApp ->
 * receive a long session ID (ADEZ~...) and a short session ID (ADEZ-XXXX).
 *
 * SECURITY: a session ID is a full WhatsApp login. Never share it.
 * Set SESSION_SECRET on this server AND on the bot to protect short IDs.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
} = require('@whiskeysockets/baileys');
const { encodeLongSession, makeShortId } = require('./lib/session');
const { startKeepAlive } = require('./lib/keepalive');

const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const ROOT = __dirname;
const SESSIONS_DIR = path.join(ROOT, 'sessions');
const PAIRING_DIR = path.join(ROOT, 'pairing');
fs.mkdirSync(SESSIONS_DIR, { recursive: true });
fs.mkdirSync(PAIRING_DIR, { recursive: true });

const pending = new Map(); // pairId -> { phone, status, sock, authDir, result, createdAt }
const attempts = new Map(); // ip -> [timestamps]

function sendJson(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 10000) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function rateLimited(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  list.push(now);
  attempts.set(ip, list);
  return list.length > 5;
}

async function startPairing(phone) {
  const pairId = crypto.randomUUID();
  const authDir = path.join(PAIRING_DIR, pairId);
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['A.T.D XMD v3', 'Chrome', '3.0.0'],
  });

  const entry = { phone, status: 'waiting', sock, authDir, result: null, createdAt: Date.now() };
  pending.set(pairId, entry);
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'open') {
      try {
        // Give Baileys a moment to write the final creds.
        await new Promise((r) => setTimeout(r, 1500));
        const creds = JSON.parse(fs.readFileSync(path.join(authDir, 'creds.json'), 'utf8'));
        const longSessionId = encodeLongSession(creds);
        const shortSessionId = makeShortId();
        fs.writeFileSync(
          path.join(SESSIONS_DIR, `${shortSessionId}.json`),
          JSON.stringify({ creds, phone, createdAt: new Date().toISOString() }, null, 2)
        );
        entry.status = 'paired';
        entry.result = { longSessionId, shortSessionId };
      } catch (error) {
        entry.status = 'failed';
        entry.error = error.message;
      }
      setTimeout(() => { try { sock.end(undefined); } catch {} }, 2000);
    }
    if (connection === 'close' && entry.status === 'waiting') {
      const status = lastDisconnect?.error?.output?.statusCode;
      if (status === DisconnectReason.loggedOut) {
        entry.status = 'failed';
        entry.error = 'Pairing was rejected or logged out. Try again.';
      }
      // Other closes (restart required after pairing) are normal:
      // Baileys reconnects with the saved creds and then opens.
      if (status === DisconnectReason.restartRequired) {
        entry.status = 'waiting';
        reconnect(entry, pairId).catch(() => {});
      }
    }
  });

  // Request the pairing code once the socket is ready.
  await new Promise((r) => setTimeout(r, 3000));
  if (!sock.authState.creds.registered) {
    const pairingCode = await sock.requestPairingCode(phone);
    entry.pairingCode = pairingCode;
  }

  // Clean up abandoned pairings after 5 minutes.
  setTimeout(() => {
    if (entry.status === 'waiting') {
      entry.status = 'expired';
      try { sock.end(undefined); } catch {}
    }
  }, 5 * 60 * 1000);

  return { pairId, pairingCode: entry.pairingCode };
}

async function reconnect(entry, pairId) {
  const { state, saveCreds } = await useMultiFileAuthState(entry.authDir);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['A.T.D XMD v3', 'Chrome', '3.0.0'],
  });
  entry.sock = sock;
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async ({ connection }) => {
    if (connection !== 'open' || entry.status === 'paired') return;
    await new Promise((r) => setTimeout(r, 1500));
    const creds = JSON.parse(fs.readFileSync(path.join(entry.authDir, 'creds.json'), 'utf8'));
    const longSessionId = encodeLongSession(creds);
    const shortSessionId = makeShortId();
    fs.writeFileSync(
      path.join(SESSIONS_DIR, `${shortSessionId}.json`),
      JSON.stringify({ creds, phone: entry.phone, createdAt: new Date().toISOString() }, null, 2)
    );
    entry.status = 'paired';
    entry.result = { longSessionId, shortSessionId };
    setTimeout(() => { try { sock.end(undefined); } catch {} }, 2000);
  });
  return pairId;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === 'GET' && url.pathname === '/') {
      const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/ping')) {
      return sendJson(res, 200, { ok: true, bot: 'A.T.D XMD v3', brand: 'Adez Tech Nexus', dev: 'Arnold Adez', status: 'online', uptimeSeconds: Math.floor(process.uptime()) });
    }

    if (req.method === 'POST' && url.pathname === '/api/pair') {
      if (rateLimited(req.socket.remoteAddress || 'unknown')) {
        return sendJson(res, 429, { error: 'Too many attempts. Wait 10 minutes and try again.' });
      }
      const { phone: rawPhone } = await readBody(req);
      const phone = String(rawPhone || '').replace(/\D/g, '');
      if (phone.length < 10 || phone.length > 15) {
        return sendJson(res, 400, { error: 'Enter your WhatsApp number with country code, e.g. 254111783552' });
      }
      const { pairId, pairingCode } = await startPairing(phone);
      return sendJson(res, 200, {
        pairId,
        pairingCode,
        instructions: 'WhatsApp > Settings > Linked devices > Link a device > Link with phone number instead, then enter this code.',
      });
    }

    const statusMatch = url.pathname.match(/^\/api\/pair\/([\w-]+)\/status$/);
    if (req.method === 'GET' && statusMatch) {
      const entry = pending.get(statusMatch[1]);
      if (!entry) return sendJson(res, 404, { error: 'Pairing not found or expired' });
      return sendJson(res, 200, {
        status: entry.status,
        error: entry.error || null,
        ...(entry.status === 'paired' ? entry.result : {}),
      });
    }

    const sessionMatch = url.pathname.match(/^\/api\/session\/(ADEZ-[A-Z0-9]+)$/i);
    if (req.method === 'GET' && sessionMatch) {
      if (SESSION_SECRET && req.headers['x-session-secret'] !== SESSION_SECRET) {
        return sendJson(res, 401, { error: 'Invalid session secret' });
      }
      const file = path.join(SESSIONS_DIR, `${sessionMatch[1].toUpperCase()}.json`);
      if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'Short session ID not found' });
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      return sendJson(res, 200, { longSessionId: encodeLongSession(data.creds) });
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (error) {
    console.error(error);
    return sendJson(res, 500, { error: error.message || 'Server error' });
  }
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`A.T.D XMD v3 pair website running on port ${PORT}`);
    startKeepAlive();
    if (!SESSION_SECRET) {
      console.log('WARNING: SESSION_SECRET is not set. Short session IDs are bearer credentials - set SESSION_SECRET in production.');
    }
  });
}

module.exports = { server };
