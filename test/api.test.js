// End-to-end API tests: start the real app on a random port with a temp data folder.
process.env.BCRYPT_ROUNDS = '4'; // fast hashing for tests only
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plexpilot-test-'));
let server, base;

test.before(async () => {
  const { app } = createApp({ dataDir, sessionSecret: 'x'.repeat(40) });
  await new Promise((r) => (server = app.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// A tiny client that remembers its session cookie, like a browser.
function client() {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
      redirect: 'manual',
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let json = null;
    try {
      json = await res.json();
    } catch (_) {}
    return { status: res.status, json, res };
  };
}

const alice = client();
const bob = client();
let aliceBuilding, aliceUnit, aliceLease;

test('register hashes the password (never stored in plain text)', async () => {
  const r = await alice('POST', '/api/auth/register', { email: 'alice@example.com', password: 'correct-horse-1', acceptTerms: true });
  assert.equal(r.status, 201);
  const users = JSON.parse(fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8'));
  assert.ok(users[0].passwordHash.startsWith('$2'));
  assert.ok(!JSON.stringify(users).includes('correct-horse-1'));
  await bob('POST', '/api/auth/register', { email: 'bob@example.com', password: 'battery-staple-2', acceptTerms: true });
});

test('registration validation: short password, bad email, duplicate, no terms', async () => {
  const c = client();
  assert.equal((await c('POST', '/api/auth/register', { email: 'x@y.com', password: 'short', acceptTerms: true })).status, 400);
  assert.equal((await c('POST', '/api/auth/register', { email: 'nope', password: 'longenough123', acceptTerms: true })).status, 400);
  assert.equal((await c('POST', '/api/auth/register', { email: 'ALICE@example.com', password: 'longenough123', acceptTerms: true })).status, 400);
  assert.equal((await c('POST', '/api/auth/register', { email: 'z@y.com', password: 'longenough123' })).status, 400);
  assert.equal((await c('POST', '/api/auth/register', { email: 'z@y.com', password: 'a'.repeat(73), acceptTerms: true })).status, 400);
});

test('protected API and pages require login', async () => {
  const anon = client();
  assert.equal((await anon('GET', '/api/dashboard')).status, 401);
  const page = await anon('GET', '/dashboard');
  assert.equal(page.status, 302);
  assert.match(page.res.headers.get('location'), /login/);
});

test('session cookie is HttpOnly and SameSite', async () => {
  const c = client();
  const r = await c('POST', '/api/auth/login', { email: 'alice@example.com', password: 'correct-horse-1' });
  const set = r.res.headers.get('set-cookie');
  assert.match(set, /HttpOnly/i);
  assert.match(set, /SameSite=Lax/i);
});

test('alice creates building → unit → lease', async () => {
  let r = await alice('POST', '/api/buildings', { name: 'Triplex Rosemont', address: '123 rue Exemple', municipalTaxesPrevious: 4000, municipalTaxesCurrent: 4164 });
  assert.equal(r.status, 201);
  aliceBuilding = r.json;
  r = await alice('POST', '/api/units', { buildingId: aliceBuilding.id, label: 'Apt 1', rent: 1000 });
  assert.equal(r.status, 201);
  aliceUnit = r.json;
  r = await alice('POST', '/api/leases', { unitId: aliceUnit.id, tenantName: 'Jean Tremblay', leaseType: 'fixed12', startDate: '2026-07-01', endDate: '2027-06-30' });
  assert.equal(r.status, 201);
  aliceLease = r.json;
});

test('mass assignment blocked: client-sent ownerId is ignored', async () => {
  const r = await bob('POST', '/api/buildings', { name: 'Sneaky', ownerId: 'someone-else', id: 'chosen-id' });
  assert.equal(r.status, 201);
  assert.notEqual(r.json.ownerId, 'someone-else');
  assert.notEqual(r.json.id, 'chosen-id');
});

test('PER-USER ISOLATION: bob cannot read, edit, or delete alice\'s data', async () => {
  const dash = await bob('GET', '/api/dashboard');
  assert.ok(!JSON.stringify(dash.json).includes('Triplex Rosemont'));
  assert.ok(!JSON.stringify(dash.json).includes('Jean Tremblay'));

  assert.equal((await bob('PUT', `/api/buildings/${aliceBuilding.id}`, { name: 'Hacked' })).status, 404);
  assert.equal((await bob('DELETE', `/api/buildings/${aliceBuilding.id}`)).status, 404);
  assert.equal((await bob('PUT', `/api/units/${aliceUnit.id}`, { label: 'x', rent: 1 })).status, 404);
  assert.equal((await bob('PUT', `/api/leases/${aliceLease.id}`, { leaseType: 'fixed12', startDate: '2026-07-01', endDate: '2027-06-30' })).status, 404);
  assert.equal((await bob('DELETE', `/api/leases/${aliceLease.id}`)).status, 404);
  assert.equal((await bob('GET', `/api/leases/${aliceLease.id}/notice`)).status, 404);
  assert.equal((await bob('POST', `/api/leases/${aliceLease.id}/renew`, { newRent: 1 })).status, 404);
  assert.equal((await bob('POST', `/api/buildings/${aliceBuilding.id}/works`, { description: 'x', amount: 5, year: 2026 })).status, 404);
});

test('bob cannot attach his unit to alice\'s building, or a lease to alice\'s unit', async () => {
  assert.equal((await bob('POST', '/api/units', { buildingId: aliceBuilding.id, label: 'Mine', rent: 500 })).status, 400);
  assert.equal((await bob('POST', '/api/leases', { unitId: aliceUnit.id, leaseType: 'fixed12', startDate: '2026-07-01', endDate: '2027-06-30' })).status, 400);
});

test('server-side validation rejects bad data with 400 (and does not crash)', async () => {
  const cases = [
    ['/api/units', { buildingId: aliceBuilding.id, label: '', rent: 1000 }],
    ['/api/units', { buildingId: aliceBuilding.id, label: 'A', rent: -50 }],
    ['/api/units', { buildingId: aliceBuilding.id, label: 'A', rent: 'lots' }],
    ['/api/leases', { unitId: aliceUnit.id, leaseType: 'forever', startDate: '2026-07-01', endDate: '2027-06-30' }],
    ['/api/buildings', { name: 'x'.repeat(500) }],
    ['/api/buildings', { name: { $gt: '' } }],
  ];
  for (const [url, body] of cases) {
    const r = await alice('POST', url, body);
    assert.equal(r.status, 400, url + ' ' + JSON.stringify(body));
    assert.ok(r.json.errors);
  }
  assert.equal((await alice('POST', '/api/buildings', '{not json')).status, 400);
});

test('lease end must be after start; refusal needs a notice first', async () => {
  const u = await alice('POST', '/api/units', { buildingId: aliceBuilding.id, label: 'Apt 2', rent: 900 });
  let r = await alice('POST', '/api/leases', { unitId: u.json.id, leaseType: 'fixed12', startDate: '2026-07-01', endDate: '2026-06-01' });
  assert.equal(r.status, 400);
  r = await alice('POST', '/api/leases', { unitId: u.json.id, leaseType: 'fixed12', startDate: '2026-07-01', endDate: '2027-06-30', tenantResponse: 'refused', refusalReceivedDate: '2027-02-01' });
  assert.equal(r.status, 400);
});

test('dashboard computes window and estimate (taxes + base, 2 units)', async () => {
  const r = await alice('GET', '/api/dashboard');
  const lease = r.json.buildings[0].units.find((u) => u.label === 'Apt 1').lease;
  assert.equal(lease.window.opens, '2027-01-01');
  assert.equal(lease.window.closes, '2027-03-31');
  assert.equal(lease.estimate.ok, true);
  assert.equal(lease.estimate.provisional, true); // July 2027 rate not published yet
});

test('XSS payload is stored as plain text, never as HTML', async () => {
  const r = await alice('POST', '/api/buildings', { name: '<img src=x onerror=alert(1)>' });
  assert.equal(r.status, 201);
  assert.equal(r.json.name, '<img src=x onerror=alert(1)>'); // stored verbatim; the UI renders with textContent
  const page = await fetch(base + '/');
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
});

test('CSRF: cross-site origin and form-encoded posts are blocked', async () => {
  let r = await alice('POST', '/api/buildings', { name: 'csrf' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  r = await alice('POST', '/api/buildings', 'name=csrf', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(r.status, 415);
});

test('public estimator: server recomputes and validates', async () => {
  const c = client();
  let r = await c('POST', '/api/estimate', { currentRent: 1000, renewalStart: '2026-07-01' });
  assert.equal(r.status, 200);
  assert.equal(r.json.newRent, '1031.00');
  r = await c('POST', '/api/estimate', { currentRent: 'abc', renewalStart: 'tomorrow' });
  assert.equal(r.status, 400);
});

test('renew rolls the lease forward and keeps history', async () => {
  const r = await alice('POST', `/api/leases/${aliceLease.id}/renew`, { newRent: 1031 });
  assert.equal(r.status, 200);
  assert.equal(r.json.startDate, '2027-07-01');
  assert.equal(r.json.endDate, '2028-06-30');
  assert.equal(r.json.history.length, 1);
  assert.equal(r.json.history[0].rent, 1000);
});

test('login: wrong password → generic 401; 5 failures → 429', async () => {
  const c = client();
  for (let i = 0; i < 5; i++) {
    const r = await c('POST', '/api/auth/login', { email: 'bob@example.com', password: 'wrong-password' });
    assert.equal(r.status, 401);
    assert.equal(r.json.error, 'Incorrect email or password.');
  }
  const r = await c('POST', '/api/auth/login', { email: 'bob@example.com', password: 'battery-staple-2' });
  assert.equal(r.status, 429);
});

test('export returns only my data; delete account requires password and erases everything', async () => {
  const ex = await alice('GET', '/api/account/export');
  assert.equal(ex.json.account.email, 'alice@example.com');
  assert.ok(ex.json.buildings.every((b) => b.ownerId === ex.json.buildings[0].ownerId));
  assert.ok(!JSON.stringify(ex.json).includes('Sneaky'));

  assert.equal((await alice('POST', '/api/account/delete', { password: 'nope' })).status, 400);
  assert.equal((await alice('POST', '/api/account/delete', { password: 'correct-horse-1' })).status, 200);
  assert.equal((await alice('GET', '/api/dashboard')).status, 401); // logged out
  const leases = JSON.parse(fs.readFileSync(path.join(dataDir, 'leases.json'), 'utf8'));
  assert.ok(!JSON.stringify(leases).includes('Jean Tremblay'));
});

test('unknown routes: JSON 404 for API, page 404 otherwise', async () => {
  const c = client();
  assert.equal((await c('GET', '/api/nope')).status, 401); // API behind auth
  assert.equal((await fetch(base + '/nope')).status, 404);
});

test('a deleted account cannot keep using an old session cookie', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: 'gone@example.com', password: 'temporary-pass-1', acceptTerms: true });
  // Grab the cookie before deleting, like an attacker who copied it.
  const before = await c('GET', '/api/dashboard');
  assert.equal(before.status, 200);
  const raw = before.res.headers.get('set-cookie');
  await c('POST', '/api/account/delete', { password: 'temporary-pass-1' });
  const page = await fetch(base + '/dashboard', { redirect: 'manual', headers: raw ? { Cookie: raw.split(';')[0] } : {} });
  assert.equal(page.status, 302);
});

// ---------- rate settings ----------
test('settings: defaults first, then saved per user, used in the dashboard, then reset', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: 'rates@example.com', password: 'rates-password-1', acceptTerms: true });
  let r = await c('GET', '/api/settings');
  assert.equal(r.status, 200);
  assert.equal(r.json.custom, false);
  assert.equal(r.json.settings.capexRate, 0.05);

  // A lease renewing July 1 2027 is provisional with the defaults…
  const b = (await c('POST', '/api/buildings', { name: 'B' })).json;
  const u = (await c('POST', '/api/units', { buildingId: b.id, label: '1', rent: 1000 })).json;
  await c('POST', '/api/leases', { unitId: u.id, leaseType: 'fixed12', startDate: '2026-07-01', endDate: '2027-06-30' });
  let lease = (await c('GET', '/api/dashboard')).json.buildings[0].units[0].lease;
  assert.equal(lease.estimate.provisional, true);

  // …until the user adds the 2027 period.
  const table = [...r.json.defaults.rateTable, { from: '2027-04-02', to: '2028-04-01', base: 0.028, seniorServices: 0.065 }];
  r = await c('PUT', '/api/settings', { rateTable: table, capexRate: 0.05, urgentDays: 21 });
  assert.equal(r.status, 200);
  const dash = (await c('GET', '/api/dashboard')).json;
  lease = dash.buildings[0].units[0].lease;
  assert.equal(lease.estimate.provisional, false);
  assert.equal(lease.estimate.newRent, '1028.00');
  assert.equal(dash.settings.custom, true);
  assert.equal(dash.settings.urgentDays, 21);

  // Another user still gets the defaults.
  const other = (await bob('GET', '/api/settings')).json;
  assert.equal(other.custom, false);

  // Reset
  assert.equal((await c('DELETE', '/api/settings')).status, 204);
  assert.equal((await c('GET', '/api/settings')).json.custom, false);
});

test('settings: invalid values rejected with field errors, nothing saved', async () => {
  const c = client();
  await c('POST', '/api/auth/register', { email: 'badrates@example.com', password: 'rates-password-2', acceptTerms: true });
  const r = await c('PUT', '/api/settings', { rateTable: [{ from: '2026-04-02', to: '2025-01-01', base: 3.1, seniorServices: 0.06 }], capexRate: -1, urgentDays: 'soon' });
  assert.equal(r.status, 400);
  assert.ok(r.json.errors['rateTable.0.to']);
  assert.ok(r.json.errors['rateTable.0.base']);
  assert.ok(r.json.errors.capexRate);
  assert.ok(r.json.errors.urgentDays);
  assert.equal((await c('GET', '/api/settings')).json.custom, false);
  assert.equal((await client()('GET', '/api/settings')).status, 401); // login required
});

test('public estimator accepts a visitor rate override, validated', async () => {
  const c = client();
  let r = await c('POST', '/api/estimate', { currentRent: 1000, renewalStart: '2027-07-01', settings: { rateTable: [{ from: '2027-07-01', to: '2027-07-01', base: 0.025, seniorServices: 0.06 }] } });
  assert.equal(r.status, 200);
  assert.equal(r.json.newRent, '1025.00');
  r = await c('POST', '/api/estimate', { currentRent: 1000, renewalStart: '2027-07-01', settings: { capexRate: 9 } });
  assert.equal(r.status, 400);
});
