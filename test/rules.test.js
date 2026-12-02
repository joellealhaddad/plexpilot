// Run with: npm test
// These tests pin the calculator to the OFFICIAL worked examples published by
// Juridiqc (Quebec Ministry of Justice) for the 2026 TAL method. If any of these
// fail, the calculator is wrong — not the test.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../public/js/rules-qc');

// A unit paying $1,000/month in a building earning $30,000/yr → 40% share
const forty = { currentRent: 1000, buildingAnnualRevenue: 30000, renewalStart: '2026-07-01' };

test('base adjustment is 3.1% for renewals starting Apr 2 2026 – Apr 1 2027', () => {
  const r = R.estimate({ currentRent: 1000, renewalStart: '2026-07-01' });
  assert.equal(r.ok, true);
  assert.equal(r.lines[0].monthly, '31.00');
  assert.equal(r.newRent, '1031.00');
  assert.equal(r.provisional, false);
});

test('Juridiqc example: taxes $4,000 → $4,164 at 40% share = $1.33/month', () => {
  const r = R.estimate({ ...forty, taxes: [{ previous: 4000, current: 4164 }] });
  assert.equal(r.lines.find((l) => l.key === 'taxes').monthly, '1.33');
});

test('tax increase at or below the base rate adds nothing', () => {
  const r = R.estimate({ ...forty, taxes: [{ previous: 4000, current: 4100 }] }); // +2.5%
  assert.equal(r.lines.find((l) => l.key === 'taxes').monthly, '0.00');
});

test('tax DECREASE does not reduce rent below base (no negative line)', () => {
  const r = R.estimate({ ...forty, taxes: [{ previous: 4000, current: 3000 }] });
  assert.equal(r.lines.find((l) => l.key === 'taxes').monthly, '0.00');
});

test('Juridiqc example: $24,000 roof at 50% share = $50/month', () => {
  const r = R.estimate({ currentRent: 1000, buildingAnnualRevenue: 24000, renewalStart: '2026-07-01', capex: [{ amount: 24000, scope: 'building' }] });
  assert.equal(r.sharePercent, '50.00');
  assert.equal(r.lines.find((l) => l.key === 'capex').monthly, '50.00');
});

test('Juridiqc example: $48,000 kitchen in this unit only = $200/month', () => {
  const r = R.estimate({ ...forty, capex: [{ amount: 48000, scope: 'unit' }] });
  assert.equal(r.lines.find((l) => l.key === 'capex').monthly, '200.00');
});

test('subsidies are deducted before the 5%', () => {
  const r = R.estimate({ ...forty, capex: [{ amount: 48000, subsidy: 24000, scope: 'unit' }] });
  assert.equal(r.lines.find((l) => l.key === 'capex').monthly, '100.00');
});

test('Juridiqc example: $10,000 concierge at 3% share = $25/month', () => {
  const r = R.estimate({ currentRent: 1000, buildingAnnualRevenue: 400000, renewalStart: '2026-07-01', newServices: [{ annualCost: 10000 }] });
  assert.equal(r.sharePercent, '3.00');
  assert.equal(r.lines.find((l) => l.key === 'newServices').monthly, '25.00');
});

test('senior services portion gets 6.7%, rest gets 3.1%', () => {
  const r = R.estimate({ currentRent: 2000, seniorServicesPortion: 500, renewalStart: '2026-07-01' });
  assert.equal(r.lines[0].monthly, '46.50'); // 1500 × 3.1%
  assert.equal(r.lines[1].monthly, '33.50'); // 500 × 6.7%
});

test('July 2027 renewals use the 2026 rate but are flagged provisional', () => {
  const r = R.estimate({ currentRent: 1000, renewalStart: '2027-07-01' });
  assert.equal(r.provisional, true);
});

test('rejects bad input instead of producing a number', () => {
  assert.equal(R.estimate({ currentRent: -5, renewalStart: '2026-07-01' }).ok, false);
  assert.equal(R.estimate({ currentRent: 'abc', renewalStart: '2026-07-01' }).ok, false);
  assert.equal(R.estimate({ currentRent: 1000, renewalStart: '2026-02-30' }).ok, false); // impossible date
  assert.equal(R.estimate({ currentRent: 1000, renewalStart: '2024-07-01' }).ok, false); // old method
  assert.equal(R.estimate({ currentRent: 1000, buildingAnnualRevenue: 5000, renewalStart: '2026-07-01' }).ok, false); // revenue < rent
  assert.equal(R.estimate({ currentRent: 1000, renewalStart: '2026-07-01', capex: [{ amount: 10, subsidy: 50 }] }).ok, false);
});

test('no floating-point drift on cents', () => {
  const r = R.estimate({ currentRent: 1234.56, renewalStart: '2026-07-01' });
  assert.equal(r.lines[0].monthly, '38.27'); // 1234.56 × 0.031 = 38.271
  assert.equal(r.newRent, '1272.83');
});

// ---------- notice windows ----------
test('TAL rule: lease ending June 30 → notice between Jan 1 and Mar 31', () => {
  const w = R.noticeWindow({ leaseType: 'fixed12', endDate: '2027-06-30' });
  assert.equal(w.opens, '2027-01-01');
  assert.equal(w.closes, '2027-03-31');
});

test('lease ending Aug 31 → Mar 1 to May 31', () => {
  const w = R.noticeWindow({ leaseType: 'fixed12', endDate: '2027-08-31' });
  assert.deepEqual([w.opens, w.closes], ['2027-03-01', '2027-05-31']);
});

test('month-end clamping: lease ending May 30 → closes Feb 27 (not Mar 3)', () => {
  const w = R.noticeWindow({ leaseType: 'fixed12', endDate: '2027-05-30' });
  assert.equal(w.closes, '2027-02-27');
});

test('leap year handled', () => {
  const w = R.noticeWindow({ leaseType: 'fixed12', endDate: '2028-05-30' });
  assert.equal(w.closes, '2028-02-28');
});

test('short lease (< 12 months): 1 to 2 months before end', () => {
  const w = R.noticeWindow({ leaseType: 'fixedShort', endDate: '2027-06-30' });
  assert.deepEqual([w.opens, w.closes], ['2027-05-01', '2027-05-31']);
});

test('indeterminate lease uses the effective date of the change', () => {
  const w = R.noticeWindow({ leaseType: 'indeterminate', effectiveDate: '2027-03-01' });
  assert.deepEqual([w.opens, w.closes], ['2027-01-01', '2027-01-31']);
});

test('room: 10 to 20 days, rounded to the safe side', () => {
  const w = R.noticeWindow({ leaseType: 'room', endDate: '2027-06-30' });
  assert.deepEqual([w.opens, w.closes], ['2027-06-11', '2027-06-20']);
});

test('status: open / urgent / missed / sent / late', () => {
  const w = R.noticeWindow({ leaseType: 'fixed12', endDate: '2027-06-30' });
  assert.equal(R.noticeStatus(w, '2026-12-01').status, 'upcoming');
  assert.equal(R.noticeStatus(w, '2027-02-01').status, 'open');
  assert.equal(R.noticeStatus(w, '2027-03-25').status, 'urgent');
  assert.equal(R.noticeStatus(w, '2027-04-01').status, 'missed');
  assert.equal(R.noticeStatus(w, '2027-04-01', '2027-02-10').status, 'sent');
  assert.equal(R.noticeStatus(w, '2027-04-01', '2027-04-01').status, 'late');
});

test('follow-up: tenant 1 month to reply, landlord 1 month to file at TAL', () => {
  const f = R.followUpDeadlines({ noticeReceivedDate: '2027-01-31', refusalReceivedDate: '2027-02-15' });
  assert.equal(f.tenantReplyBy, '2027-02-28');
  assert.equal(f.talApplicationBy, '2027-03-15');
});

test('capex reference year', () => {
  assert.equal(R.capexReferenceYear('2027-06-30'), 2026);
  assert.equal(R.capexReferenceYear('2027-02-28'), 2025);
});

// ---------- user-changeable settings ----------
const with2027 = {
  rateTable: [...R.DEFAULT_SETTINGS.rateTable, { from: '2027-04-02', to: '2028-04-01', base: 0.028, seniorServices: 0.065 }],
};

test('defaults are used when no settings are given', () => {
  const r = R.estimate({ currentRent: 1000, renewalStart: '2026-07-01' }, undefined);
  assert.equal(r.lines[0].monthly, '31.00');
});

test('adding the next period removes the provisional flag and uses the new rate', () => {
  const r = R.estimate({ currentRent: 1000, renewalStart: '2027-07-01' }, with2027);
  assert.equal(r.provisional, false);
  assert.equal(r.lines[0].label, 'Base adjustment (2.8%)');
  assert.equal(r.newRent, '1028.00');
});

test('custom major-work rate is applied and shown in the label', () => {
  const r = R.estimate({ ...forty, capex: [{ amount: 48000, scope: 'unit' }] }, { capexRate: 0.04 });
  const line = r.lines.find((l) => l.key === 'capex');
  assert.equal(line.monthly, '160.00'); // 48000 × 4% ÷ 12
  assert.equal(line.label, 'Major work (4%)');
});

test('a gap between periods gives a clear error, not a wrong number', () => {
  const gap = { rateTable: [{ from: '2025-04-02', to: '2026-04-01', base: 0.045, seniorServices: 0.06 }, { from: '2027-04-02', to: '2028-04-01', base: 0.03, seniorServices: 0.06 }] };
  const r = R.estimate({ currentRent: 1000, renewalStart: '2026-07-01' }, gap);
  assert.equal(r.ok, false);
  assert.match(r.errors.renewalStart, /No rate period/);
});

test('custom urgent threshold', () => {
  const w = R.noticeWindow({ leaseType: 'fixed12', endDate: '2027-06-30' }); // closes Mar 31
  assert.equal(R.noticeStatus(w, '2027-03-11', null).status, 'open'); // 20 days left, default 14
  assert.equal(R.noticeStatus(w, '2027-03-11', null, 21).status, 'urgent');
});

test('validateSettings accepts good values and sorts periods', () => {
  const { values, errors } = R.validateSettings({ rateTable: [...with2027.rateTable].reverse(), capexRate: 0.05, urgentDays: 21 });
  assert.deepEqual(errors, {});
  assert.equal(values.rateTable[0].from, '2025-04-02');
  assert.equal(values.urgentDays, 21);
});

test('validateSettings rejects bad values', () => {
  const bad = R.validateSettings({
    rateTable: [
      { from: '2026-04-02', to: '2027-04-01', base: 0.031, seniorServices: 0.067 },
      { from: '2027-01-01', to: '2027-12-31', base: 0.5, seniorServices: -1 }, // overlaps, rates out of range
      { from: '2024-01-01', to: '2023-01-01', base: 0.03, seniorServices: 0.06 }, // too early, end before start
    ],
    capexRate: '5%',
    urgentDays: 0,
  }).errors;
  assert.ok(bad['rateTable.1.from']); // overlap
  assert.ok(bad['rateTable.1.base']);
  assert.ok(bad['rateTable.1.seniorServices']);
  assert.ok(bad['rateTable.2.from']);
  assert.ok(bad['rateTable.2.to']);
  assert.ok(bad.capexRate);
  assert.ok(bad.urgentDays);
  assert.ok(R.validateSettings({ rateTable: [], capexRate: 0.05, urgentDays: 14 }).errors.rateTable);
});

test('defaults cannot be modified by accident (frozen)', () => {
  assert.throws(() => { 'use strict'; R.DEFAULT_SETTINGS.rateTable[0].base = 0.5; });
  assert.equal(R.DEFAULT_SETTINGS.rateTable[0].base, 0.045);
});
