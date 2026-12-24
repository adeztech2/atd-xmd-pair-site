# A.T.D XMD Pair Website

Pair website for the **A.T.D XMD v3** WhatsApp bot.
Dev: **Arnold Adez** • Brand: **Adez Tech Nexus** • Contact: +254111783552

This is a separate project from the bot source:
[adeztech2/atd-xmd-v3](https://github.com/adeztech2/atd-xmd-v3)

## What it does

1. User enters their WhatsApp number (with country code).
2. The site gives a pairing code.
3. User links in WhatsApp > Linked devices > Link with phone number.
4. The site returns session IDs with the **ADEZ** prefix:
   - **Long:** `ADEZ~<base64>` — works anywhere, no server needed.
   - **Short:** `ADEZ-XXXXXXXXXXXX` — stored on this server.

The bot accepts both:

```bash
# Long session ID
SESSION_ID=ADEZ~....

# OR short session ID
SESSION_ID=ADEZ-XXXXXXXXXXXX
SESSION_SERVER_URL=https://your-pair-website.example.com
SESSION_SECRET=choose-a-long-secret
```

## Run it

```bash
npm install
SESSION_SECRET=choose-a-long-secret npm start
```

Open http://localhost:3000

## Deploy

Deploy this repo on any Node host (Render, Railway, a VPS, etc.).
Set `SESSION_SECRET` in the host's environment variables, and set the
same secret on the bot. Note: short session IDs are stored in the
`sessions/` folder, so use a host with a persistent disk if you want
short IDs to survive restarts. Long session IDs need no storage.

> ⚠️ A session ID is a full WhatsApp login. Never share it.
> `sessions/`, `pairing/` and `.env` are gitignored — never commit them.

## Keep-alive & deploy anywhere

The site listens on `PORT`, answers `GET /health`, and self-pings
its public URL every 10 minutes so free tiers stay awake longer.
Set `KEEP_ALIVE_URL` to your app URL (on Render it is automatic
via `RENDER_EXTERNAL_URL`). For true 24/7 on a free tier, also
ping `https://your-app/health` from UptimeRobot.

Deploy configs included:
- **Render:** `render.yaml` (New > Blueprint)
- **Heroku:** `Procfile` + `app.json`
- **Railway:** `railway.toml`
- **Docker:** `Dockerfile` (Koyeb, Fly.io, Coolify, VPS)
