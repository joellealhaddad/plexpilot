/*
 * npm run seed → creates a demo account with buildings, units and leases whose
 * dates are RELATIVE TO TODAY, so the dashboard always shows every status
 * (open, urgent, missed, sent/refused, upcoming) during a live demo.
 *
 *   email:    demo@plexpilot.test
 *   password: demo-password-2026
 *
 * Re-running the script replaces the demo account's data (other accounts are untouched).
 * All tenant names are fictional.
 */
const path = require('path');
const bcrypt = require('bcryptjs');
const { Store } = require('../src/db');
const { todayQC } = require('../src/api');
const R = require('../public/js/rules-qc');

const EMAIL = 'demo@plexpilot.test';
const PASSWORD = 'demo-password-2026';

async function main() {
  const store = new Store(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
  const today = todayQC();
  const year = Number(today.slice(0, 4));

  // Remove any previous demo data.
  const old = store.all('users').find((u) => u.email === EMAIL);
  if (old) {
    for (const name of ['leases', 'units', 'buildings']) store.data[name] = store.all(name).filter((r) => r.ownerId !== old.id);
    store.data.users = store.all('users').filter((u) => u.id !== old.id);
  }

  const now = new Date().toISOString();
  const user = { id: store.newId(), email: EMAIL, passwordHash: await bcrypt.hash(PASSWORD, 12), termsAcceptedAt: now, createdAt: now };
  store.all('users').push(user);
  const owner = user.id;

  const building = (name, address, extra) => {
    const b = { id: store.newId(), ownerId: owner, name, address, otherAnnualIncome: 0, works: [], createdAt: now, ...extra };
    store.all('buildings').push(b);
    return b;
  };
  const unit = (b, label, rent, occupancy = 'rented') => {
    const u = { id: store.newId(), ownerId: owner, buildingId: b.id, label, rent, occupancy, createdAt: now };
    store.all('units').push(u);
    return u;
  };
  const lease = (u, fields) => {
    const l = {
      id: store.newId(), ownerId: owner, unitId: u.id, tenantName: '', leaseType: 'fixed12', endDate: null, effectiveDate: null,
      newBuilding: false, proposedRent: null, noticeSentDate: null, tenantResponse: 'pending', refusalReceivedDate: null, notes: '', history: [], createdAt: now, ...fields,
    };
    store.all('leases').push(l);
    return l;
  };
  const yearLease = (endDate) => ({ startDate: R.addDays(R.addMonths(R.addDays(endDate, 1), -12), 0), endDate });

  // --- Building 1: classic triplex, all leases end June 30 next year (upcoming) ---
  const juneEnd = `${today.slice(5) > '03-31' ? year + 1 : year}-06-30`;
  const b1 = building('Triplex Rosemont', '5120 rue Fabre, Montréal', {
    municipalTaxesPrevious: 4000, municipalTaxesCurrent: 4164,
    schoolTaxesPrevious: 828, schoolTaxesCurrent: 845,
    insurancePrevious: 3200, insuranceCurrent: 3550,
  });
  const a1 = unit(b1, '5120', 1150);
  const a2 = unit(b1, '5122', 980);
  unit(b1, '5124', 1100, 'owner');
  b1.works.push({ id: store.newId(), description: 'Roof membrane replaced', amount: 24000, subsidy: 0, year: R.capexReferenceYear(juneEnd), unitId: null });
  b1.works.push({ id: store.newId(), description: 'Kitchen renovation', amount: 18000, subsidy: 3000, year: R.capexReferenceYear(juneEnd), unitId: a2.id });
  const l1 = lease(a1, { tenantName: 'Marie Gagnon', ...yearLease(juneEnd) });
  l1.history.push({ startDate: R.addMonths(l1.startDate, -12), endDate: R.addDays(l1.startDate, -1), rent: 1100, newRent: 1150, noticeSentDate: `${year - 1}-02-14`, outcome: 'accepted', renewedAt: now });
  lease(a2, { tenantName: 'Karim Benali', ...yearLease(juneEnd) });

  // --- Building 2: duplex + room with deadlines happening NOW ---
  const b2 = building('Duplex Verdun', '842 rue Galt, Verdun', {
    municipalTaxesPrevious: 3100, municipalTaxesCurrent: 3180, schoolTaxesPrevious: 610, schoolTaxesCurrent: 622,
    insurancePrevious: 2400, insuranceCurrent: 2475, otherAnnualIncome: 600,
  });
  // Open window, ~25 days left (indeterminate lease: window ends 1 month + 1 day before the change)
  const openClose = R.addDays(today, 25);
  lease(unit(b2, 'Upper', 1325), { tenantName: 'Sophie Lavoie', leaseType: 'indeterminate', startDate: `${year - 3}-07-01`, effectiveDate: R.addMonths(R.addDays(openClose, 1), 1) });
  // Urgent: window closes in 6 days
  const urgentClose = R.addDays(today, 6);
  lease(unit(b2, 'Lower', 1210), { tenantName: 'Luc Côté', leaseType: 'indeterminate', startDate: `${year - 5}-09-01`, effectiveDate: R.addMonths(R.addDays(urgentClose, 1), 1) });

  // --- Building 3: a missed window and a refusal in progress ---
  const b3 = building('Plex Limoilou', '1450 3e Avenue, Québec', {
    municipalTaxesPrevious: 2900, municipalTaxesCurrent: 2990, schoolTaxesPrevious: 540, schoolTaxesCurrent: 552,
    insurancePrevious: 1900, insuranceCurrent: 1950,
  });
  // Missed: lease ends in ~2 months, so the 3-month deadline has passed.
  const missedEnd = R.addDays(R.addMonths(today.slice(0, 8) + '01', 3), -1);
  lease(unit(b3, 'Apt 1', 875), { tenantName: 'Nadia Roy', ...yearLease(missedEnd) });
  // Sent & refused: lease ends in ~4.5 months; notice sent 30 days ago; refusal 10 days ago → TAL deadline in ~20 days.
  const sentEnd = R.addDays(R.addMonths(today.slice(0, 8) + '01', 5), -1);
  lease(unit(b3, 'Apt 2', 920), {
    tenantName: 'Olivier Bouchard', ...yearLease(sentEnd), proposedRent: 960,
    noticeSentDate: R.addDays(today, -30), tenantResponse: 'refused', refusalReceivedDate: R.addDays(today, -10),
  });

  await Promise.all(['users', 'buildings', 'units', 'leases'].map((n) => store.save(n)));
  console.log(`Demo account ready → ${EMAIL} / ${PASSWORD}  (today = ${today})`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
