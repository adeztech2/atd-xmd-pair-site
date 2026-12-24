// Keep-alive self-ping for cloud hosts (Render, Heroku, Railway,
// Koyeb, Fly.io, VPS, Docker...).
//
// Free tiers sleep when they get no HTTP traffic. The pair website
// already listens on PORT and answers GET /health; this pings its
// own public URL every few minutes to stay awake longer.
//   - On Render, RENDER_EXTERNAL_URL is set automatically.
//   - Anywhere else, set KEEP_ALIVE_URL=https://your-pair-site-url
//   - Interval: KEEP_ALIVE_INTERVAL_MINUTES (default 10)
//
// Note: some free tiers still sleep despite self-pings. For true
// 24/7, also ping /health from an external monitor like UptimeRobot,
// or use a paid plan.
function startKeepAlive() {
  const publicUrl = (
    process.env.KEEP_ALIVE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    ''
  ).replace(/\/+$/, '');
  const intervalMinutes = Math.max(
    1,
    Number(process.env.KEEP_ALIVE_INTERVAL_MINUTES) || 10
  );

  if (!publicUrl) {
    console.log(
      '💡 Set KEEP_ALIVE_URL=https://your-pair-site-url to enable keep-alive self-ping'
    );
    return null;
  }

  const ping = async () => {
    try {
      await fetch(`${publicUrl}/health`);
      console.log(`💓 Keep-alive ping -> ${publicUrl}/health`);
    } catch (error) {
      console.log('Keep-alive ping failed:', error.message);
    }
  };
  const timer = setInterval(ping, intervalMinutes * 60 * 1000);
  if (timer.unref) timer.unref();
  console.log(
    `💓 Keep-alive self-ping every ${intervalMinutes} min -> ${publicUrl}/health`
  );
  return timer;
}

module.exports = { startKeepAlive };
