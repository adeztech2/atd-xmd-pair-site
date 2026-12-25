// ADEZ XMD pair website - Express + Baileys 7 (ESM, Node >= 20)
// User enters number -> pairing code -> links in WhatsApp ->
// SESSION_ID is sent to the user's OWN WhatsApp. Session data is
// never logged and the temp session folder is deleted afterwards.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import { encodeSessionId } from './lib/session.js';
import { startKeepAlive } from './lib/keepalive.js';

try { process.loadEnvFile(); } catch { /* no .env - fine */ }

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT !== undefined ? Number(process.env.PORT) : 3000;
const BOT_NAME = process.env.BOT_NAME || 'ADEZ XMD';
const PAIR_TTL_MS = 3 * 60_000;          // pairing expires after 3 minutes
const MAX_PENDING = 20;                  // max simultaneous pairings
const SESSIONS_ROOT = process.env.VERCEL ? '/tmp/sessions' : path.join(ROOT, 'sessions');
fs.mkdirSync(SESSIONS_ROOT, { recursive: true });

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use(express.static(path.join(ROOT, 'public')));

// --- Rate limiting: per IP and per phone number ---
const ipHits = new Map();
const phoneHits = new Map();
function rateLimited(map, key, limit, windowMs) {
  const now = Date.now();
  const times = (map.get(key) || []).filter((t) => now - t < windowMs);
  if (times.length >= limit) { map.set(key, times); return true; }
  times.push(now); map.set(key, times); return false;
}

// --- Pending pairings ---
const pending = new Map(); // pairId -> { status, phone, dir, sock, timer }

function cleanup(pairId) {
  const entry = pending.get(pairId);
  if (!entry) return;
  clearTimeout(entry.timer);
  pending.delete(pairId);
  try { entry.sock?.end?.(undefined); } catch { /* ignore */ }
  fs.rmSync(entry.dir, { recursive: true, force: true });
}

// Delete unused/expired session folders (also leftovers from crashes).
function sweepSessions() {
  const now = Date.now();
  for (const name of fs.readdirSync(SESSIONS_ROOT)) {
    const dir = path.join(SESSIONS_ROOT, name);
    try {
      if (now - fs.statSync(dir).mtimeMs > PAIR_TTL_MS) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch { /* ignore */ }
  }
}
setInterval(sweepSessions, 60_000).unref?.();
sweepSessions();


// Send SESSION_ID to the user's OWN WhatsApp only. Never log it.
// 1) Plain message containing ONLY the ID (long-press > Copy = exact ID).
// 2) Best-effort "Copy Session ID" cta_copy button - never relied on,
//    never replaces the plain message.
export async function sendSessionId(sock, phone, sessionId) {
  const jid = `${phone}@s.whatsapp.net`;
  await sock.sendMessage(jid, { text: sessionId });
  try {
    await sock.sendMessage(jid, {
      interactive: {
        body: `🤖 *${BOT_NAME}*\n\nAbove is your SESSION_ID. Paste it into your bot's SESSION_ID environment variable.\n\n⚠️ Never share it - it is a full WhatsApp login.`,
        footer: 'Adez Tech Nexus',
        nativeFlow: {
          buttons: [{ type: 'cta_copy', text: '📋 Copy Session ID', code: sessionId }],
        },
      },
    });
  } catch (error) {
    // Plain message already delivered; button is optional.
    console.error('Copy button failed (plain SESSION_ID already sent):', error.message);
  }
}

async function startPairing(phone) {
  const pairId = crypto.randomUUID();
  const dir = path.join(SESSIONS_ROOT, pairId);
  const { state, saveCreds } = await useMultiFileAuthState(dir);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: [BOT_NAME, 'Chrome', '1.0.0'],
  });

  const entry = { status: 'waiting', phone, dir, sock, timer: null };
  entry.timer = setTimeout(() => {
    if (entry.status === 'waiting') entry.status = 'expired';
    cleanup(pairId);
  }, PAIR_TTL_MS);
  entry.timer.unref?.();
  pending.set(pairId, entry);

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'open' && entry.status === 'waiting') {
      entry.status = 'paired';
      try {
        // Read the fresh credentials and send SESSION_ID to the
        // user's own WhatsApp chat. Never log it.
        const creds = JSON.parse(
          fs.readFileSync(path.join(dir, 'creds.json'), 'utf8')
        );
        await sendSessionId(sock, phone, encodeSessionId(creds));
        entry.status = 'sent';
      } catch (error) {
        entry.status = 'error';
        console.error('Failed to send SESSION_ID:', error.message);
      } finally {
        // Give WhatsApp a moment, then delete the temp session.
        setTimeout(() => cleanup(pairId), 3000).unref?.();
      }
    }
    if (connection === 'close') {
      const status = lastDisconnect?.error?.output?.statusCode;
      // 515 restartRequired is normal right after pairing: reconnect
      // once with the same auth so 'open' can fire and send the ID.
      if (status === DisconnectReason.restartRequired && entry.status === 'waiting') {
        entry.status = 'restarting';
        setTimeout(() => reconnect(pairId).catch(() => cleanup(pairId)), 1000).unref?.();
      } else if (entry.status === 'waiting') {
        entry.status = 'error';
        setTimeout(() => cleanup(pairId), 1000).unref?.();
      }
    }
  });

  // Wait until the socket is ready, then request the pairing code.
  if (!sock.authState.creds.registered) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const code = await sock.requestPairingCode(phone);
    return { pairId, pairingCode: code };
  }
  throw new Error('Already registered');
}

async function reconnect(pairId) {
  const entry = pending.get(pairId);
  if (!entry) return;
  const { state, saveCreds } = await useMultiFileAuthState(entry.dir);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
  const sock = makeWASocket({
    version, auth: state, logger: pino({ level: 'silent' }),
    printQRInTerminal: false, browser: [BOT_NAME, 'Chrome', '1.0.0'],
  });
  entry.sock = sock;
  entry.status = 'waiting';
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async ({ connection }) => {
    if (connection === 'open' && entry.status === 'waiting') {
      entry.status = 'paired';
      try {
        const creds = JSON.parse(fs.readFileSync(path.join(entry.dir, 'creds.json'), 'utf8'));
        await sendSessionId(sock, entry.phone, encodeSessionId(creds));
        entry.status = 'sent';
      } catch (error) {
        entry.status = 'error';
        console.error('Failed to send SESSION_ID:', error.message);
      } finally {
        setTimeout(() => cleanup(pairId), 3000).unref?.();
      }
    }
  });
}

app.get('/banner.jpg', (req, res) => {
  try {
    const b64 = fs.readFileSync(path.join(ROOT, 'public', 'banner.jpg.b64'), 'utf8');
    res.type('jpg').send(Buffer.from(b64.trim(), 'base64'));
  } catch { res.status(404).end(); }
});
app.get('/health', (req, res) => res.json({
  ok: true, bot: BOT_NAME, brand: 'Adez Tech Nexus', dev: 'Arnold Adez',
  status: 'online', uptimeSeconds: Math.floor(process.uptime()),
}));
app.get('/ping', (req, res) => res.redirect('/health'));

app.post('/api/pair', async (req, res) => {
  try {
    const phone = String(req.body?.phone || '').replace(/\D/g, '');
    if (phone.length < 10 || phone.length > 15) {
      return res.status(400).json({ error: 'Enter your WhatsApp number with country code, e.g. 254111783552' });
    }
    if (rateLimited(ipHits, req.ip || 'unknown', 5, 10 * 60_000) ||
        rateLimited(phoneHits, phone, 3, 10 * 60_000)) {
      return res.status(429).json({ error: 'Too many attempts. Wait 10 minutes and try again.' });
    }
    if (pending.size >= MAX_PENDING) {
      return res.status(503).json({ error: 'Server busy. Try again in a minute.' });
    }
    const { pairId, pairingCode } = await startPairing(phone);
    return res.json({
      pairId, pairingCode,
      instructions: 'WhatsApp > Settings > Linked devices > Link a device > Link with phone number instead, then enter this code. Your SESSION_ID will be sent to your own WhatsApp.',
    });
  } catch (error) {
    console.error('Pairing failed:', error.message);
    return res.status(500).json({ error: 'Could not get a pairing code. Check the number and try again.' });
  }
});

app.get('/api/pair/:pairId/status', (req, res) => {
  const entry = pending.get(req.params.pairId);
  if (!entry) return res.status(404).json({ status: 'expired' });
  return res.json({ status: entry.status }); // never returns session data
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`${BOT_NAME} pair website on port ${PORT}`);
    startKeepAlive();
  });
}

export default app;
