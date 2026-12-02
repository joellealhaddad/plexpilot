/*
 * The authenticated JSON API: buildings, units, leases, major work, dashboard.
 *
 * AUTHORIZATION RULE (the most important rule in this file):
 *   Every record carries an `ownerId`. Every read/update/delete goes through
 *   `owned()`, which returns the record ONLY if it exists AND belongs to the
 *   logged-in user. Otherwise we answer 404 — not 403 — so an attacker can't
 *   even learn that someone else's record exists.
 *   When a request REFERENCES another record (a unit's buildingId, a lease's
 *   unitId), that reference is checked with owned() too. Otherwise a user could
 *   attach their unit to someone else's building.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const v = require('./validate');
const R = require('../public/js/rules-qc');

const LEASE_TYPES = ['fixed12', 'fixedShort', 'indeterminate', 'room'];
const OCCUPANCY = ['rented', 'owner', 'vacant'];
const RESPONSES = ['pending', 'accepted', 'refused', 'leaving'];

// Today's date in Quebec, regardless of the server's time zone.
function todayQC() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date());
}

function apiRouter(store, sessionStore) {
  const router = express.Router();
  const col = (name) => store.all(name);

  function owned(name, id, userId) {
    if (typeof id !== 'string') return null;
    return col(name).find((r) => r.id === id && r.ownerId === userId) || null;
  }
  const notFound = (res, what) => res.status(404).json({ error: `${what} not found.` });
  const bad = (res, errors) => res.status(400).json({ errors });
  // Defence in depth: a session whose user no longer exists is treated as logged out.
  router.use((req, res, next) => {
    if (col('users').some((u) => u.id === req.session.userId)) return next();
    req.session.destroy(() => res.status(401).json({ error: 'Please log in.' }));
  });

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------------- schemas ----------------
  const buildingSchema = {
    name: (x) => v.text(x, { label: 'Building name', required: true, max: 80 }),
    address: (x) => v.text(x, { label: 'Address', max: 200 }),
    otherAnnualIncome: (x) => v.money(x, { label: 'Other annual income' }),
    municipalTaxesPrevious: (x) => v.money(x, { label: 'Municipal taxes (previous year)' }),
    municipalTaxesCurrent: (x) => v.money(x, { label: 'Municipal taxes (current year)' }),
    schoolTaxesPrevious: (x) => v.money(x, { label: 'School taxes (previous year)' }),
    schoolTaxesCurrent: (x) => v.money(x, { label: 'School taxes (current year)' }),
    insurancePrevious: (x) => v.money(x, { label: 'Insurance (previous year)' }),
    insuranceCurrent: (x) => v.money(x, { label: 'Insurance (current year)' }),
  };
  const unitSchema = {
    buildingId: (x) => v.text(x, { label: 'Building', required: true, max: 64 }),
    label: (x) => v.text(x, { label: 'Unit label', required: true, max: 40 }),
    rent: (x) => v.money(x, { label: 'Monthly rent', required: true, min: 1, max: 100000 }),
    occupancy: (x) => v.oneOf(x || 'rented', OCCUPANCY, { label: 'Occupancy' }),
  };
  const workSchema = {
    description: (x) => v.text(x, { label: 'Description', required: true, max: 120 }),
    amount: (x) => v.money(x, { label: 'Cost', required: true, min: 1 }),
    subsidy: (x) => v.money(x, { label: 'Subsidy or insurance payout' }),
    year: (x) => {
      const n = Number(x);
      return Number.isInteger(n) && n >= 2020 && n <= 2100 ? { value: n } : { error: 'Year must be between 2020 and 2100.' };
    },
    unitId: (x) => (x ? v.text(x, { label: 'Unit', max: 64 }) : { value: null }),
  };
  const leaseSchema = {
    unitId: (x) => v.text(x, { label: 'Unit', required: true, max: 64 }),
    tenantName: (x) => v.text(x, { label: 'Tenant name', max: 80 }),
    leaseType: (x) => v.oneOf(x, LEASE_TYPES, { label: 'Lease type' }),
    startDate: (x) => v.date(x, { label: 'Start date', required: true }),
    endDate: (x) => v.date(x, { label: 'End date' }),
    effectiveDate: (x) => v.date(x, { label: 'Effective date of change' }),
    newBuilding: v.bool,
    proposedRent: (x) => (x === '' || x == null ? { value: null } : v.money(x, { label: 'Proposed rent', min: 1, max: 100000 })),
    noticeSentDate: (x) => v.date(x, { label: 'Date notice was received by tenant' }),
    tenantResponse: (x) => v.oneOf(x || 'pending', RESPONSES, { label: 'Tenant response' }),
    refusalReceivedDate: (x) => v.date(x, { label: 'Date refusal was received' }),
    notes: (x) => v.text(x, { label: 'Notes', max: 500 }),
  };

  // Rules that involve several fields at once.
  function leaseCrossChecks(vals, errors) {
    if (vals.leaseType === 'indeterminate') {
      if (!vals.effectiveDate) errors.effectiveDate = 'Required for an indeterminate lease.';
      vals.endDate = null;
    } else {
      if (!vals.endDate) errors.endDate = 'End date is required.';
      else if (vals.startDate && vals.endDate <= vals.startDate) errors.endDate = 'End date must be after the start date.';
      vals.effectiveDate = null;
    }
    if (vals.tenantResponse === 'refused' && !vals.refusalReceivedDate) errors.refusalReceivedDate = 'Enter when you received the refusal.';
    if (vals.tenantResponse !== 'pending' && !vals.noticeSentDate) errors.noticeSentDate = 'A response can only be recorded after a notice was sent.';
  }

  // ---------------- computed views ----------------
  function buildingRevenue(building, userId) {
    const units = col('units').filter((u) => u.buildingId === building.id && u.ownerId === userId);
    return units.reduce((s, u) => s + u.rent * 12, 0) + (building.otherAnnualIncome || 0);
  }

  // The user's own rate settings, with defaults for anything they haven't changed.
  function settingsFor(userId) {
    const user = col('users').find((u) => u.id === userId);
    return R.withDefaults(user && user.settings);
  }

  function leaseView(lease, unit, building, userId, today) {
    const S = settingsFor(userId);
    const window = R.noticeWindow(lease);
    const status = R.noticeStatus(window, today, lease.noticeSentDate, S.urgentDays);
    const followUp = R.followUpDeadlines({ noticeReceivedDate: lease.noticeSentDate, refusalReceivedDate: lease.refusalReceivedDate });
    let estimate = null;
    if (!window.error) {
      const refYear = R.capexReferenceYear(lease.endDate || R.addDays(window.term, -1));
      const works = (building.works || []).filter((w) => w.year === refYear && (!w.unitId || w.unitId === unit.id));
      estimate = R.estimate({
        currentRent: unit.rent,
        renewalStart: window.term,
        buildingAnnualRevenue: buildingRevenue(building, userId),
        taxes: [
          { previous: building.municipalTaxesPrevious, current: building.municipalTaxesCurrent },
          { previous: building.schoolTaxesPrevious, current: building.schoolTaxesCurrent },
        ],
        insurance: [{ previous: building.insurancePrevious, current: building.insuranceCurrent }],
        capex: works.map((w) => ({ amount: w.amount, subsidy: w.subsidy, scope: w.unitId ? 'unit' : 'building' })),
      }, S);
      if (estimate.ok) estimate.capexReferenceYear = refYear;
    }
    return { ...lease, window, status, followUp, estimate };
  }

  // ---------------- buildings ----------------
  router.get('/buildings', (req, res) => {
    res.json(col('buildings').filter((b) => b.ownerId === req.session.userId));
  });

  router.post('/buildings', wrap(async (req, res) => {
    const { values, errors, ok } = v.check(req.body, buildingSchema);
    if (!ok) return bad(res, errors);
    const b = { id: store.newId(), ownerId: req.session.userId, ...values, works: [], createdAt: new Date().toISOString() };
    col('buildings').push(b);
    await store.save('buildings');
    res.status(201).json(b);
  }));

  router.put('/buildings/:id', wrap(async (req, res) => {
    const b = owned('buildings', req.params.id, req.session.userId);
    if (!b) return notFound(res, 'Building');
    const { values, errors, ok } = v.check(req.body, buildingSchema);
    if (!ok) return bad(res, errors);
    Object.assign(b, values, { updatedAt: new Date().toISOString() });
    await store.save('buildings');
    res.json(b);
  }));

  router.delete('/buildings/:id', wrap(async (req, res) => {
    const uid = req.session.userId;
    const b = owned('buildings', req.params.id, uid);
    if (!b) return notFound(res, 'Building');
    // Cascade: remove its units and their leases.
    const unitIds = new Set(col('units').filter((u) => u.buildingId === b.id && u.ownerId === uid).map((u) => u.id));
    store.data.leases = col('leases').filter((l) => !(l.ownerId === uid && unitIds.has(l.unitId)));
    store.data.units = col('units').filter((u) => !unitIds.has(u.id));
    store.data.buildings = col('buildings').filter((x) => x.id !== b.id);
    await Promise.all([store.save('leases'), store.save('units'), store.save('buildings')]);
    res.status(204).end();
  }));

  // Major work (capital expenditures) belongs to a building.
  router.post('/buildings/:id/works', wrap(async (req, res) => {
    const uid = req.session.userId;
    const b = owned('buildings', req.params.id, uid);
    if (!b) return notFound(res, 'Building');
    const { values, errors, ok } = v.check(req.body, workSchema);
    if (ok && values.subsidy > values.amount) errors.subsidy = 'Subsidy cannot exceed the cost.';
    if (ok && values.unitId) {
      const u = owned('units', values.unitId, uid);
      if (!u || u.buildingId !== b.id) errors.unitId = 'Unit not found in this building.';
    }
    if (Object.keys(errors).length) return bad(res, errors);
    const w = { id: store.newId(), ...values };
    b.works = b.works || [];
    b.works.push(w);
    await store.save('buildings');
    res.status(201).json(w);
  }));

  router.delete('/buildings/:id/works/:workId', wrap(async (req, res) => {
    const b = owned('buildings', req.params.id, req.session.userId);
    if (!b) return notFound(res, 'Building');
    const before = (b.works || []).length;
    b.works = (b.works || []).filter((w) => w.id !== req.params.workId);
    if (b.works.length === before) return notFound(res, 'Work');
    await store.save('buildings');
    res.status(204).end();
  }));

  // ---------------- units ----------------
  router.post('/units', wrap(async (req, res) => {
    const uid = req.session.userId;
    const { values, errors, ok } = v.check(req.body, unitSchema);
    if (ok && !owned('buildings', values.buildingId, uid)) errors.buildingId = 'Building not found.';
    if (Object.keys(errors).length) return bad(res, errors);
    const u = { id: store.newId(), ownerId: uid, ...values, createdAt: new Date().toISOString() };
    col('units').push(u);
    await store.save('units');
    res.status(201).json(u);
  }));

  router.put('/units/:id', wrap(async (req, res) => {
    const uid = req.session.userId;
    const u = owned('units', req.params.id, uid);
    if (!u) return notFound(res, 'Unit');
    const { values, errors, ok } = v.check({ ...req.body, buildingId: u.buildingId }, unitSchema); // can't move units between buildings
    if (!ok) return bad(res, errors);
    Object.assign(u, values, { updatedAt: new Date().toISOString() });
    await store.save('units');
    res.json(u);
  }));

  router.delete('/units/:id', wrap(async (req, res) => {
    const uid = req.session.userId;
    const u = owned('units', req.params.id, uid);
    if (!u) return notFound(res, 'Unit');
    store.data.leases = col('leases').filter((l) => !(l.ownerId === uid && l.unitId === u.id));
    store.data.units = col('units').filter((x) => x.id !== u.id);
    const b = owned('buildings', u.buildingId, uid);
    if (b && b.works) b.works = b.works.filter((w) => w.unitId !== u.id);
    await Promise.all([store.save('leases'), store.save('units'), store.save('buildings')]);
    res.status(204).end();
  }));

  // ---------------- leases ----------------
  router.post('/leases', wrap(async (req, res) => {
    const uid = req.session.userId;
    const { values, errors, ok } = v.check(req.body, leaseSchema);
    if (ok) {
      leaseCrossChecks(values, errors);
      const unit = owned('units', values.unitId, uid);
      if (!unit) errors.unitId = 'Unit not found.';
      else if (unit.occupancy !== 'rented') errors.unitId = 'This unit is marked owner-occupied or vacant.';
      else if (col('leases').some((l) => l.unitId === unit.id)) errors.unitId = 'This unit already has a lease. Edit or renew it instead.';
    }
    if (Object.keys(errors).length) return bad(res, errors);
    const l = { id: store.newId(), ownerId: uid, ...values, history: [], createdAt: new Date().toISOString() };
    col('leases').push(l);
    await store.save('leases');
    res.status(201).json(l);
  }));

  router.put('/leases/:id', wrap(async (req, res) => {
    const uid = req.session.userId;
    const l = owned('leases', req.params.id, uid);
    if (!l) return notFound(res, 'Lease');
    const { values, errors, ok } = v.check({ ...req.body, unitId: l.unitId }, leaseSchema);
    if (ok) leaseCrossChecks(values, errors);
    if (Object.keys(errors).length) return bad(res, errors);
    Object.assign(l, values, { updatedAt: new Date().toISOString() });
    await store.save('leases');
    res.json(l);
  }));

  router.delete('/leases/:id', wrap(async (req, res) => {
    const l = owned('leases', req.params.id, req.session.userId);
    if (!l) return notFound(res, 'Lease');
    store.data.leases = col('leases').filter((x) => x.id !== l.id);
    await store.save('leases');
    res.status(204).end();
  }));

  // Roll the lease into its next term once the renewal is settled.
  // The previous term is kept in `history` (this is the landlord's
  // year-over-year record — the data that makes PlexPilot hard to leave).
  router.post('/leases/:id/renew', wrap(async (req, res) => {
    const uid = req.session.userId;
    const l = owned('leases', req.params.id, uid);
    if (!l) return notFound(res, 'Lease');
    const unit = owned('units', l.unitId, uid);
    if (!unit) return notFound(res, 'Unit');
    if (l.tenantResponse === 'leaving') return bad(res, { tenantResponse: 'The tenant is leaving — end this lease instead of renewing it.' });
    const nr = v.money(req.body && req.body.newRent, { label: 'New rent', required: true, min: 1, max: 100000 });
    if (nr.error) return bad(res, { newRent: nr.error });

    const w = R.noticeWindow(l);
    if (w.error) return bad(res, { lease: w.error });
    l.history = l.history || [];
    l.history.push({
      startDate: l.startDate,
      endDate: l.endDate || R.addDays(w.term, -1),
      rent: unit.rent,
      newRent: nr.value,
      noticeSentDate: l.noticeSentDate,
      outcome: l.noticeSentDate ? l.tenantResponse : 'renewed-same-terms',
      renewedAt: new Date().toISOString(),
    });
    // Same length as the previous term (e.g. 12 months → 12 months).
    if (l.leaseType !== 'indeterminate') {
      const months = Math.max(1, Math.round(R.daysBetween(l.startDate, w.term) / 30.44));
      l.startDate = w.term;
      l.endDate = R.addDays(R.addMonths(w.term, months), -1);
    } else {
      l.startDate = w.term;
      l.effectiveDate = R.addMonths(w.term, 12);
    }
    unit.rent = nr.value;
    Object.assign(l, { noticeSentDate: null, tenantResponse: 'pending', refusalReceivedDate: null, proposedRent: null, updatedAt: new Date().toISOString() });
    await Promise.all([store.save('leases'), store.save('units')]);
    res.json(l);
  }));

  // Data for the printable notice draft.
  router.get('/leases/:id/notice', (req, res) => {
    const uid = req.session.userId;
    const l = owned('leases', req.params.id, uid);
    if (!l) return notFound(res, 'Lease');
    const unit = owned('units', l.unitId, uid);
    const building = unit && owned('buildings', unit.buildingId, uid);
    if (!unit || !building) return notFound(res, 'Lease');
    const view = leaseView(l, unit, building, uid, todayQC());
    res.json({ lease: view, unit, building: { name: building.name, address: building.address }, today: todayQC() });
  });

  // ---------------- dashboard ----------------
  router.get('/dashboard', (req, res) => {
    const uid = req.session.userId;
    const today = todayQC();
    const buildings = col('buildings').filter((b) => b.ownerId === uid);
    const kpi = { units: 0, leases: 0, actionNeeded: 0, missed: 0, atRiskPerYear: 0, provisional: false };
    const out = buildings.map((b) => {
      const units = col('units')
        .filter((u) => u.buildingId === b.id && u.ownerId === uid)
        .map((u) => {
          kpi.units++;
          const l = col('leases').find((x) => x.unitId === u.id && x.ownerId === uid);
          const lease = l ? leaseView(l, u, b, uid, today) : null;
          if (lease) {
            kpi.leases++;
            const s = lease.status.status;
            if (s === 'open' || s === 'urgent') {
              kpi.actionNeeded++;
              // The money a landlord loses for a year if this notice isn't sent.
              if (lease.estimate && lease.estimate.ok) kpi.atRiskPerYear += Number(lease.estimate.increase) * 12;
            }
            if (s === 'missed') kpi.missed++;
            if (lease.estimate && lease.estimate.provisional) kpi.provisional = true;
          }
          return { ...u, lease };
        });
      return { ...b, annualRevenue: buildingRevenue(b, uid), units };
    });
    kpi.atRiskPerYear = kpi.atRiskPerYear.toFixed(2);
    const user = col('users').find((u) => u.id === uid);
    const S = settingsFor(uid);
    res.json({
      today,
      rules: R.JURISDICTION,
      settings: { ...S, custom: !!(user && user.settings), latestPeriodEnds: [...S.rateTable].sort((a, b) => (a.to < b.to ? 1 : -1))[0].to },
      kpi,
      buildings: out,
    });
  });

  // ---------------- rate settings ----------------
  // The values that change over time (TAL rates, major-work rate, alert
  // threshold) are defaults in rules-qc.js that each user can override here.
  router.get('/settings', (req, res) => {
    const user = col('users').find((u) => u.id === req.session.userId);
    res.json({
      settings: settingsFor(req.session.userId),
      defaults: R.DEFAULT_SETTINGS,
      custom: !!user.settings,
      updatedAt: user.settingsUpdatedAt || null,
      rules: R.JURISDICTION,
    });
  });

  router.put('/settings', wrap(async (req, res) => {
    const user = col('users').find((u) => u.id === req.session.userId);
    // Same validation function the Settings page uses in the browser.
    const { values, errors } = R.validateSettings(req.body);
    if (Object.keys(errors).length) return bad(res, errors);
    user.settings = values;
    user.settingsUpdatedAt = new Date().toISOString();
    await store.save('users');
    res.json({ settings: values, custom: true, updatedAt: user.settingsUpdatedAt });
  }));

  // "Reset to defaults": forget the user's values so the built-in defaults apply again.
  router.delete('/settings', wrap(async (req, res) => {
    const user = col('users').find((u) => u.id === req.session.userId);
    delete user.settings;
    delete user.settingsUpdatedAt;
    await store.save('users');
    res.status(204).end();
  }));

  // ---------------- account (privacy: Quebec Law 25) ----------------
  // Right of access / portability: download everything we hold about you.
  router.get('/account/export', (req, res) => {
    const uid = req.session.userId;
    const user = col('users').find((u) => u.id === uid);
    const data = {
      exportedAt: new Date().toISOString(),
      account: { email: user.email, createdAt: user.createdAt, termsAcceptedAt: user.termsAcceptedAt },
      settings: user.settings || null,
      buildings: col('buildings').filter((b) => b.ownerId === uid),
      units: col('units').filter((u) => u.ownerId === uid),
      leases: col('leases').filter((l) => l.ownerId === uid),
    };
    res.setHeader('Content-Disposition', 'attachment; filename="plexpilot-export.json"');
    res.json(data);
  });

  // Right to erasure: delete the account and every record it owns.
  // Asks for the password again so a stolen session alone can't wipe an account.
  router.post('/account/delete', wrap(async (req, res) => {
    const uid = req.session.userId;
    const user = col('users').find((u) => u.id === uid);
    const pw = req.body && req.body.password;
    if (typeof pw !== 'string' || !(await bcrypt.compare(pw, user.passwordHash))) {
      return bad(res, { password: 'Password is incorrect.' });
    }
    for (const name of ['leases', 'units', 'buildings']) store.data[name] = col(name).filter((r) => r.ownerId !== uid);
    store.data.users = col('users').filter((u) => u.id !== uid);
    await Promise.all(['leases', 'units', 'buildings', 'users'].map((n) => store.save(n)));
    await sessionStore.destroyForUser(uid);
    // Destroy THIS request's session too. Otherwise express-session saves it
    // back to the store when the response ends, and the deleted user stays logged in.
    await new Promise((resolve) => req.session.destroy(resolve));
    res.clearCookie('pp.sid');
    res.json({ ok: true });
  }));

  return router;
}

module.exports = { apiRouter, todayQC };
