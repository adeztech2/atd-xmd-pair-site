// Keep-alive self-ping for Render/Heroku/Railway free tiers.
// On Render, RENDER_EXTERNAL_URL is automatic; elsewhere set KEEP_ALIVE_URL.
export function startKeepAlive() {
  const url = (process.env.KEEP_ALIVE_URL || process.env.RENDER_EXTERNAL_URL || '')
    .replace(/\/+$/, '');
  const minutes = Math.max(1, Number(process.env.KEEP_ALIVE_INTERVAL_MINUTES) || 10);
  if (!url) {
    console.log('💡 Set KEEP_ALIVE_URL to enable keep-alive self-ping');
    return null;
  }
  const timer = setInterval(() => {
    fetch(`${url}/health`)
      .then(() => console.log('💓 Keep-alive ping ok'))
      .catch((e) => console.log('Keep-alive ping failed:', e.message));
  }, minutes * 60_000);
  timer.unref?.();
  console.log(`💓 Self-ping every ${minutes} min -> ${url}/health`);
  return timer;
}
