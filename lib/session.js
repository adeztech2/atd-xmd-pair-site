// SESSION_ID format shared with the bot:
//   ADEZ~<base64 of creds.json, BufferJSON-encoded>
// Never log the session ID or the decoded credentials.
import { BufferJSON } from '@whiskeysockets/baileys';

export function encodeSessionId(creds) {
  const json = JSON.stringify(creds, BufferJSON.replacer);
  return `ADEZ~${Buffer.from(json, 'utf8').toString('base64')}`;
}
