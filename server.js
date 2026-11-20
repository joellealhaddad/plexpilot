/*
 * Entry point: `npm start`.
 * All configuration comes from environment variables (see .env.example).
 * No secrets live in the source code.
 */
const path = require('path');

// Load .env in development if present (tiny parser, no extra dependency).
try {
  const fs = require('fs');
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
    }
  }
} catch (_) {}

const { createApp } = require('./src/app');

const production = process.env.NODE_ENV === 'production';
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret || sessionSecret.length < 32) {
  if (production) {
    console.error('SESSION_SECRET must be set (32+ characters) in production. Refusing to start.');
    process.exit(1);
  }
  console.warn('⚠ SESSION_SECRET not set — using an insecure development secret.');
}

const { app } = createApp({
  dataDir: process.env.DATA_DIR || path.join(__dirname, 'data'),
  sessionSecret: sessionSecret || 'dev-only-insecure-secret-change-me-please',
  production,
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`PlexPilot running on http://localhost:${port} (${production ? 'production' : 'development'})`));
