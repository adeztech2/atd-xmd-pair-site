const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PREFIX = 'ADEZ';
// Long session:  ADEZ~<base64 of creds.json>
// Short session: ADEZ-XXXXXXXXXXXX  (stored on the pair website server)
const SHORT_PATTERN = /^ADEZ-([A-Z0-9]{8,16})$/i;

function encodeLongSession(creds) {
  const json = typeof creds === 'string' ? creds : JSON.stringify(creds);
  return `${PREFIX}~${Buffer.from(json, 'utf8').toString('base64')}`;
}

function decodeLongSession(sessionId) {
  const value = String(sessionId || '').trim();
  const match = value.match(/^ADEZ[~:](.+)$/i);
  if (!match) throw new Error('Long session ID must start with ADEZ~');
  const json = Buffer.from(match[1].trim(), 'base64').toString('utf8');
  const creds = JSON.parse(json);
  if (!creds || typeof creds !== 'object' || !creds.noiseKey || !creds.signedIdentityKey) {
    throw new Error('Session ID does not contain valid WhatsApp credentials');
  }
  return creds;
}

function isShortSession(sessionId) {
  return SHORT_PATTERN.test(String(sessionId || '').trim());
}

function makeShortId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 12; i++) code += alphabet[crypto.randomInt(alphabet.length)];
  return `${PREFIX}-${code}`;
}

async function fetchShortSession(sessionId, serverUrl, secret) {
  if (!serverUrl) {
    throw new Error('Short session ID needs SESSION_SERVER_URL (your pair website address)');
  }
  const url = `${String(serverUrl).replace(/\/$/, '')}/api/session/${encodeURIComponent(sessionId.trim().toUpperCase())}`;
  const response = await fetch(url, {
    headers: secret ? { 'x-session-secret': secret } : {},
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Pair server returned ${response.status} for short session ID`);
  const data = await response.json();
  if (data.longSessionId) return decodeLongSession(data.longSessionId);
  if (data.creds) return data.creds;
  throw new Error('Pair server did not return session credentials');
}

/**
 * Load SESSION_ID (long ADEZ~... or short ADEZ-XXXX) into auth_info/creds.json.
 * Existing creds are kept, because WhatsApp rotates them while the bot runs.
 */
async function loadSessionFromEnv(options = {}) {
  const sessionId = options.sessionId ?? process.env.SESSION_ID;
  const authDir = options.authDir || path.join(__dirname, '..', 'auth_info');
  if (!sessionId) return { loaded: false, reason: 'no SESSION_ID set' };

  const credsPath = path.join(authDir, 'creds.json');
  if (fs.existsSync(credsPath) && !options.force) {
    return { loaded: false, reason: 'existing auth_info/creds.json kept' };
  }

  let creds;
  let kind;
  if (isShortSession(sessionId)) {
    kind = 'short';
    creds = await fetchShortSession(
      sessionId,
      options.serverUrl ?? process.env.SESSION_SERVER_URL,
      options.secret ?? process.env.SESSION_SECRET
    );
  } else {
    kind = 'long';
    creds = decodeLongSession(sessionId);
  }

  fs.mkdirSync(authDir, { recursive: true });
  fs.writeFileSync(credsPath, JSON.stringify(creds, null, 2));
  return { loaded: true, kind, credsPath };
}

module.exports = {
  PREFIX,
  encodeLongSession,
  decodeLongSession,
  isShortSession,
  makeShortId,
  fetchShortSession,
  loadSessionFromEnv,
};
