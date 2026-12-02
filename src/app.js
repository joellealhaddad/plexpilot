/*
 * Builds the Express app. Kept separate from server.js so tests can create
 * an app with a throwaway data folder.
 */
const path = require('path');
const express = require('express');
const session = require('express-session');
const { Store } = require('./db');
const { JsonSessionStore } = require('./session-store');
const { authRouter, requireAuth, requireAuthPage } = require('./auth');
const { apiRouter } = require('./api');
const R = require('../public/js/rules-qc');

function createApp({ dataDir, sessionSecret, production = false }) {
  const store = new Store(dataDir);
  const sessionStore = new JsonSessionStore(store);
  const app = express();

  app.disable('x-powered-by'); // don't advertise the framework
  if (production) app.set('trust proxy', 1); // Render terminates HTTPS at its proxy

  // ---- security headers ----
  app.use((req, res, next) => {
    // Content-Security-Policy: only run scripts/styles served by us. Even if an
    // attacker managed to inject <script> into a page, the browser would refuse it.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  app.use(express.json({ limit: '20kb' })); // reject huge bodies

  app.use(
    session({
      name: 'pp.sid',
      secret: sessionSecret,
      store: sessionStore,
      resave: false,
      saveUninitialized: false, // no cookie until someone logs in
      rolling: true,
      cookie: {
        httpOnly: true, // JavaScript can't read it → XSS can't steal the session
        sameSite: 'lax', // not sent on cross-site POSTs → blocks most CSRF
        secure: production, // HTTPS only in production
        maxAge: 1000 * 60 * 60 * 24 * 7, // 7 days
      },
    })
  );

  // ---- CSRF defence for the API ----
  // Every state-changing API call must be JSON. A malicious site can submit an
  // HTML <form> to us, but a form can't send Content-Type: application/json,
  // and a cross-site fetch() with JSON triggers a CORS preflight we never allow.
  // We also reject requests whose Origin header is another site.
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
      const origin = req.get('origin');
      if (origin && origin !== `${req.protocol}://${req.get('host')}`) {
        return res.status(403).json({ error: 'Cross-site request blocked.' });
      }
      if (req.method !== 'DELETE' && !req.is('application/json')) {
        return res.status(415).json({ error: 'Requests must be JSON.' });
      }
    }
    next();
  });

  // ---- public API ----
  // The free estimator. The browser computes it live; the server recomputes
  // it with the same rules file so a tampered client can't fake a result.
  // Visitors may override the rates in the estimator (body.settings); those
  // values go through the same validateSettings() as a logged-in user's.
  app.post('/api/estimate', (req, res) => {
    const body = req.body || {};
    let settings;
    if (body.settings !== undefined) {
      const merged = { ...R.withDefaults(), ...(body.settings && typeof body.settings === 'object' ? body.settings : {}) };
      const { values, errors } = R.validateSettings(merged);
      if (Object.keys(errors).length) return res.status(400).json({ ok: false, errors });
      settings = values;
    }
    const r = R.estimate(body, settings);
    if (!r.ok) return res.status(400).json(r);
    res.json(r);
  });
  app.post('/api/notice-window', (req, res) => {
    const w = R.noticeWindow(req.body || {});
    if (w.error) return res.status(400).json({ errors: { endDate: w.error } });
    res.json(w);
  });

  app.use('/api/auth', authRouter(store));
  app.use('/api', requireAuth, apiRouter(store, sessionStore));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // ---- private pages (HTML outside /public, only served when logged in) ----
  const views = path.join(__dirname, '..', 'views');
  app.get('/dashboard', requireAuthPage, (req, res) => res.sendFile(path.join(views, 'dashboard.html')));
  app.get('/settings', requireAuthPage, (req, res) => res.sendFile(path.join(views, 'settings.html')));
  app.get('/account', requireAuthPage, (req, res) => res.sendFile(path.join(views, 'account.html')));
  app.get('/notice/:id', requireAuthPage, (req, res) => res.sendFile(path.join(views, 'notice.html')));

  // ---- public static files ----
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

  // ---- 404 and error handlers ----
  app.use((req, res) => res.status(404).sendFile(path.join(__dirname, '..', 'public', '404.html')));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large.' });
    console.error(err); // full detail in the server log only
    res.status(500).json({ error: 'Something went wrong. Please try again.' }); // never leak stack traces
  });

  return { app, store, sessionStore };
}

module.exports = { createApp };
