/*
 * Registration, login, logout, and the requireAuth guard.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const v = require('./validate');

const ROUNDS = Number(process.env.BCRYPT_ROUNDS) || 12;
// Used when the email doesn't exist, so a failed login takes the same time
// whether or not the account exists (prevents probing for registered emails).
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', ROUNDS);

// --- simple in-memory brute-force limiter: 5 failures per email+IP per 15 min ---
const failures = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
function limiterKey(req, emailAddr) {
  return req.ip + '|' + emailAddr;
}
function isLocked(key) {
  const f = failures.get(key);
  if (!f) return false;
  if (Date.now() - f.first > WINDOW_MS) {
    failures.delete(key);
    return false;
  }
  return f.count >= MAX_FAILURES;
}
function recordFailure(key) {
  const f = failures.get(key);
  if (!f || Date.now() - f.first > WINDOW_MS) failures.set(key, { count: 1, first: Date.now() });
  else f.count++;
}

function password(p) {
  if (typeof p !== 'string' || p.length < 10) return { error: 'Password must be at least 10 characters.' };
  // bcrypt silently ignores everything after 72 BYTES. Reject longer passwords
  // instead of letting two different passwords hash the same.
  if (Buffer.byteLength(p, 'utf8') > 72) return { error: 'Password must be at most 72 bytes.' };
  return { value: p };
}

// Middleware for API routes: 401 JSON if not logged in.
function requireAuth(req, res, next) {
  if (req.session && req.session.userId) return next();
  res.status(401).json({ error: 'Please log in.' });
}

// Middleware for HTML pages: redirect to the login page if not logged in.
function requireAuthPage(req, res, next) {
  if (req.session && req.session.userId) return next();
  res.redirect('/login.html?next=' + encodeURIComponent(req.originalUrl));
}

function authRouter(store) {
  const router = express.Router();
  const users = () => store.all('users');

  // Start a fresh session (new ID) after login/registration. Reusing the
  // pre-login session ID would allow "session fixation" attacks.
  function logIn(req, user) {
    return new Promise((resolve, reject) => {
      req.session.regenerate((err) => {
        if (err) return reject(err);
        req.session.userId = user.id;
        req.session.save((e) => (e ? reject(e) : resolve()));
      });
    });
  }

  router.post('/register', async (req, res, next) => {
    try {
      const { values, errors, ok } = v.check(req.body, {
        email: v.email,
        password,
        acceptTerms: v.bool,
      });
      if (ok && !values.acceptTerms) errors.acceptTerms = 'You must accept the terms to create an account.';
      if (ok && users().some((u) => u.email === values.email)) errors.email = 'An account with this email already exists.';
      if (Object.keys(errors).length) return res.status(400).json({ errors });

      const user = {
        id: store.newId(),
        email: values.email,
        passwordHash: await bcrypt.hash(values.password, ROUNDS),
        termsAcceptedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      users().push(user);
      await store.save('users');
      await logIn(req, user);
      res.status(201).json({ email: user.email });
    } catch (e) {
      next(e);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const em = v.email(req.body && req.body.email);
      const pw = req.body && req.body.password;
      if (em.error || typeof pw !== 'string') return res.status(400).json({ error: 'Email and password are required.' });

      const key = limiterKey(req, em.value);
      if (isLocked(key)) return res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });

      const user = users().find((u) => u.email === em.value);
      const ok = await bcrypt.compare(pw, user ? user.passwordHash : DUMMY_HASH);
      if (!user || !ok) {
        recordFailure(key);
        // Same message for "no such user" and "wrong password".
        return res.status(401).json({ error: 'Incorrect email or password.' });
      }
      failures.delete(key);
      await logIn(req, user);
      res.json({ email: user.email });
    } catch (e) {
      next(e);
    }
  });

  router.post('/logout', (req, res, next) => {
    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie('pp.sid');
      res.json({ ok: true });
    });
  });

  router.get('/me', (req, res) => {
    const user = req.session.userId && users().find((u) => u.id === req.session.userId);
    if (!user) return res.json({ loggedIn: false });
    res.json({ loggedIn: true, email: user.email }); // never send the password hash
  });

  return router;
}

module.exports = { authRouter, requireAuth, requireAuthPage, password, _failures: failures };
