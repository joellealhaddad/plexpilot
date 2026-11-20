/*
 * PlexPilot — Quebec rent-adjustment rules (TAL method in force since 2026-01-01)
 *
 * This ONE file is loaded by the browser (live estimator) AND required by the
 * server (validation + dashboard). Keeping a single source of truth means the
 * number a landlord sees while typing is exactly the number the server saves.
 *
 * Every rule below cites where it comes from. If the TAL changes a rule, this is
 * the only file to edit, and test/rules.test.js must still pass.
 *
 * Sources (checked Nov 2026):
 *  - Rates: quebec.ca news "Le calcul de l'ajustement des loyers en 2026"
 *  - Method + worked examples: Juridiqc, "Nouvel outil de calcul du TAL : mode d'emploi"
 *  - Notice windows: TAL forms 806/807/819 (arts. 1942, 1945, 1947 C.c.Q.)
 *
 * All money is handled in integer CENTS to avoid floating-point drift
 * (0.1 + 0.2 !== 0.3). We only convert to dollars for display.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RulesQC = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const JURISDICTION = {
    code: 'QC',
    name: 'Québec',
    rulesVersion: 'qc-2026.1',
    lastVerified: '2026-11-19',
    sourceUrl: 'https://www.tal.gouv.qc.ca/',
  };

  // Rates are keyed by the date the RENEWED lease starts (day after the old one ends).
  // The TAL publishes next year's rates in January, so for most July-1st renewals
  // being prepared in the fall, the rate is not known yet → we flag it "provisional".
  const RATE_TABLE = [
    { from: '2025-04-02', to: '2026-04-01', base: 0.045, seniorServices: 0.06 },
    { from: '2026-04-02', to: '2027-04-01', base: 0.031, seniorServices: 0.067 },
  ];

  const CAPEX_RATE = 0.05; // fixed 5% under the 2026 method

  // ---------- date helpers (pure, UTC, 'YYYY-MM-DD' strings) ----------
  // Using UTC everywhere avoids the classic bug where a date shifts by one day
  // depending on the server's time zone.
  const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

  function parseISO(s) {
    if (typeof s !== 'string' || !ISO_RE.test(s)) return null;
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    // Reject impossible dates like 2026-02-30 (Date would silently roll them over)
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return dt;
  }
  function toISO(dt) {
    return dt.toISOString().slice(0, 10);
  }
  function addDays(iso, n) {
    const dt = parseISO(iso);
    dt.setUTCDate(dt.getUTCDate() + n);
    return toISO(dt);
  }
  // Add months, clamping to the last day of the month (Mar 31 - 1 month = Feb 28/29)
  function addMonths(iso, n) {
    const dt = parseISO(iso);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + n;
    const d = dt.getUTCDate();
    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return toISO(new Date(Date.UTC(y, m, Math.min(d, lastDay))));
  }
  function daysBetween(fromIso, toIso) {
    return Math.round((parseISO(toIso) - parseISO(fromIso)) / 86400000);
  }

  // ---------- rates ----------
  function rateFor(renewalStartIso) {
    const exact = RATE_TABLE.find((r) => renewalStartIso >= r.from && renewalStartIso <= r.to);
    if (exact) return { ...exact, provisional: false };
    const latest = RATE_TABLE[RATE_TABLE.length - 1];
    if (renewalStartIso > latest.to) {
      // Not published yet: use the latest known rate but SAY SO loudly.
      return { ...latest, provisional: true };
    }
    return null; // before the new method existed → we don't support it
  }

  // ---------- notice windows (art. 1942 C.c.Q.) ----------
  // leaseType: 'fixed12' (12 months or more), 'fixedShort' (< 12 months),
  //            'indeterminate', 'room'
  // For fixed leases, `endDate` is the last day of the lease. For indeterminate
  // leases, pass the date the change should take effect as `endDate`'s day-after
  // (we accept `effectiveDate` for clarity).
  //
  // Rule of thumb that matches the TAL's own guidance: a lease ending June 30
  // must get its notice between January 1 and March 31.
  // We compute from the "term" = first day of the renewed lease (July 1):
  //   opens  = term − 6 months           → Jan 1
  //   closes = term − 3 months − 1 day   → Mar 31
  function noticeWindow({ leaseType, endDate, effectiveDate }) {
    let term;
    if (leaseType === 'indeterminate') {
      if (!parseISO(effectiveDate)) return { error: 'A valid effective date is required for an indeterminate lease.' };
      term = effectiveDate;
    } else {
      if (!parseISO(endDate)) return { error: 'A valid lease end date is required.' };
      term = addDays(endDate, 1);
    }
    let opens, closes, rule;
    switch (leaseType) {
      case 'fixed12':
        opens = addMonths(term, -6);
        closes = addDays(addMonths(term, -3), -1);
        rule = 'Lease of 12 months or more: between 3 and 6 months before the end of the lease.';
        break;
      case 'fixedShort':
        opens = addMonths(term, -2);
        closes = addDays(addMonths(term, -1), -1);
        rule = 'Lease of less than 12 months: between 1 and 2 months before the end of the lease.';
        break;
      case 'indeterminate':
        opens = addMonths(term, -2);
        closes = addDays(addMonths(term, -1), -1);
        rule = 'Indeterminate lease: between 1 and 2 months before the proposed change.';
        break;
      case 'room':
        // Day-based window. We round toward the SAFER side (open later, close earlier).
        opens = addDays(term, -20);
        closes = addDays(term, -11);
        rule = 'Room: between 10 and 20 days before the end of the lease (or the proposed change).';
        break;
      default:
        return { error: 'Unknown lease type.' };
    }
    return { term, opens, closes, rule };
  }

  // Where is a lease in its renewal cycle, as of `today`?
  // Returns a status the dashboard colours: upcoming / open / urgent / missed / sent
  function noticeStatus(window, today, noticeSentDate) {
    if (window.error) return { status: 'invalid', label: window.error };
    if (noticeSentDate) {
      const ok = noticeSentDate >= window.opens && noticeSentDate <= window.closes;
      return ok
        ? { status: 'sent', label: 'Notice sent on time' }
        : { status: 'late', label: 'Notice sent OUTSIDE the legal window — check with the TAL' };
    }
    if (today < window.opens) return { status: 'upcoming', label: 'Window opens in ' + daysBetween(today, window.opens) + ' days', daysLeft: daysBetween(today, window.closes) };
    if (today > window.closes) return { status: 'missed', label: 'Window closed — lease renews on the same terms' };
    const left = daysBetween(today, window.closes);
    return { status: left <= 14 ? 'urgent' : 'open', label: left + ' day' + (left === 1 ? '' : 's') + ' left to send notice', daysLeft: left };
  }

  // Tenant has 1 month from receiving the notice to refuse (art. 1945).
  // Landlord has 1 month from receiving a refusal to apply to the TAL (art. 1947).
  function followUpDeadlines({ noticeReceivedDate, refusalReceivedDate }) {
    const out = {};
    if (parseISO(noticeReceivedDate)) out.tenantReplyBy = addMonths(noticeReceivedDate, 1);
    if (parseISO(refusalReceivedDate)) out.talApplicationBy = addMonths(refusalReceivedDate, 1);
    return out;
  }

  // Reference year for capital expenditures (Juridiqc):
  // lease ending Apr 1–Dec 31 → previous calendar year; Jan 1–Mar 31 → the year before that.
  function capexReferenceYear(endDate) {
    const dt = parseISO(endDate);
    if (!dt) return null;
    const y = dt.getUTCFullYear();
    const md = endDate.slice(5);
    return md >= '04-01' ? y - 1 : y - 2;
  }

  // ---------- money helpers ----------
  const toCents = (dollars) => Math.round(Number(dollars) * 100);
  const toDollars = (cents) => (cents / 100).toFixed(2);

  // ---------- the estimate ----------
  /*
   * input (all money in DOLLARS as numbers; optional fields may be 0/absent):
   *   currentRent            monthly rent of this dwelling
   *   renewalStart           'YYYY-MM-DD' first day of the renewed lease
   *   buildingAnnualRevenue  all rents ×12 (+ estimated rent for vacant/owner units) + other income.
   *                          Omit/0 → we treat this dwelling as the whole building (share = 100%).
   *   seniorServicesPortion  part of monthly rent for personal services (RPA only, lease annex 6)
   *   taxes:     [{ previous, current }]  municipal, school, service taxes (annual, whole building)
   *   insurance: [{ previous, current }]  annual premiums (whole building)
   *   capex:     [{ amount, subsidy, scope: 'building'|'unit' }]
   *   newServices: [{ annualCost, subsidy }]
   */
  function validateInput(input) {
    const errors = {};
    const num = (v) => (v === '' || v === null || v === undefined ? 0 : Number(v));
    const isMoney = (v) => Number.isFinite(v) && v >= 0 && v <= 10000000;

    const rent = num(input.currentRent);
    if (!isMoney(rent) || rent <= 0) errors.currentRent = 'Enter the current monthly rent (more than $0).';
    if (!parseISO(input.renewalStart)) errors.renewalStart = 'Enter a valid date (YYYY-MM-DD).';

    const revenue = num(input.buildingAnnualRevenue);
    if (!isMoney(revenue)) errors.buildingAnnualRevenue = 'Revenue must be a positive amount.';
    else if (revenue > 0 && revenue < rent * 12) errors.buildingAnnualRevenue = "Building revenue can't be less than this unit's annual rent ($" + (rent * 12).toFixed(2) + ').';

    const seniors = num(input.seniorServicesPortion);
    if (!isMoney(seniors) || seniors > rent) errors.seniorServicesPortion = 'Must be between $0 and the current rent.';

    const checkPairs = (list, key) => {
      (list || []).forEach((p, i) => {
        if (!isMoney(num(p.previous)) || !isMoney(num(p.current))) errors[key + '.' + i] = 'Amounts must be positive numbers.';
      });
    };
    checkPairs(input.taxes, 'taxes');
    checkPairs(input.insurance, 'insurance');
    (input.capex || []).forEach((c, i) => {
      if (!isMoney(num(c.amount)) || !isMoney(num(c.subsidy)) || num(c.subsidy) > num(c.amount)) errors['capex.' + i] = 'Cost must be positive and at least the subsidy.';
      if (c.scope && c.scope !== 'building' && c.scope !== 'unit') errors['capex.' + i] = 'Invalid scope.';
    });
    (input.newServices || []).forEach((s, i) => {
      if (!isMoney(num(s.annualCost)) || !isMoney(num(s.subsidy)) || num(s.subsidy) > num(s.annualCost)) errors['newServices.' + i] = 'Cost must be positive and at least the subsidy.';
    });
    if (!errors.renewalStart && !rateFor(input.renewalStart)) errors.renewalStart = 'PlexPilot only supports renewals under the 2026 TAL method (starting after April 1, 2025).';
    return errors;
  }

  function estimate(input) {
    const errors = validateInput(input);
    if (Object.keys(errors).length) return { ok: false, errors };

    const n = (v) => Number(v) || 0;
    const rate = rateFor(input.renewalStart);
    const rentC = toCents(input.currentRent);
    const seniorsC = toCents(n(input.seniorServicesPortion));
    const revenueC = toCents(n(input.buildingAnnualRevenue)) || rentC * 12;
    // Dwelling share of building revenue. Kept as a ratio of integers until the last step.
    const shareNum = rentC * 12;
    const shareDen = revenueC;

    const lines = [];
    const push = (key, label, monthlyC, detail) => lines.push({ key, label, monthlyCents: monthlyC, monthly: toDollars(monthlyC), detail });

    // 1. Base: rent (minus senior-services part) × base %, senior part × services %
    const baseC = Math.round((rentC - seniorsC) * rate.base);
    push('base', 'Base adjustment (' + (rate.base * 100).toFixed(1) + '%)', baseC, 'Applied to $' + toDollars(rentC - seniorsC) + ' of rent.');
    if (seniorsC > 0) {
      const sC = Math.round(seniorsC * rate.seniorServices);
      push('seniorServices', 'Personal services (' + (rate.seniorServices * 100).toFixed(1) + '%)', sC, 'Applied to $' + toDollars(seniorsC) + ' of rent.');
    }

    // 2. Taxes & insurance: only the part of the increase ABOVE the base % counts.
    //    excess$ = (current − previous) − previous × base   (≡ (Δ% − base%) × previous)
    //    monthly = excess$ × share ÷ 12
    const excessLine = (key, label, pairs) => {
      let excessTotalC = 0;
      (pairs || []).forEach((p) => {
        const prevC = toCents(n(p.previous));
        const curC = toCents(n(p.current));
        const excessC = curC - prevC - Math.round(prevC * rate.base);
        if (excessC > 0) excessTotalC += excessC;
      });
      if ((pairs || []).length) {
        const monthlyC = Math.round((excessTotalC * shareNum) / shareDen / 12);
        push(key, label, monthlyC, excessTotalC > 0 ? '$' + toDollars(excessTotalC) + ' above the base rate, × your share ÷ 12.' : 'Increase at or below the base rate → no extra adjustment.');
      }
    };
    excessLine('taxes', 'Taxes', input.taxes);
    excessLine('insurance', 'Insurance', input.insurance);

    // 3. Capital expenditures: (cost − subsidy) × 5% × share ÷ 12.
    //    Work done only on this unit uses a 100% share.
    if ((input.capex || []).length) {
      let monthlyC = 0;
      input.capex.forEach((c) => {
        const netC = toCents(n(c.amount)) - toCents(n(c.subsidy));
        const yearlyC = netC * CAPEX_RATE;
        monthlyC += c.scope === 'unit' ? yearlyC / 12 : (yearlyC * shareNum) / shareDen / 12;
      });
      push('capex', 'Major work (5%)', Math.round(monthlyC), 'Net cost × 5% × your share ÷ 12.');
    }

    // 4. New services / accessories: (annual cost − subsidy) × share ÷ 12
    if ((input.newServices || []).length) {
      let yearlyC = 0;
      input.newServices.forEach((s) => (yearlyC += toCents(n(s.annualCost)) - toCents(n(s.subsidy))));
      push('newServices', 'New services', Math.round((yearlyC * shareNum) / shareDen / 12), 'Annual cost × your share ÷ 12.');
    }

    const increaseC = lines.reduce((sum, l) => sum + l.monthlyCents, 0);
    return {
      ok: true,
      rulesVersion: JURISDICTION.rulesVersion,
      provisional: rate.provisional,
      rate: { base: rate.base, seniorServices: rate.seniorServices, from: rate.from, to: rate.to },
      sharePercent: ((shareNum / shareDen) * 100).toFixed(2),
      lines,
      currentRent: toDollars(rentC),
      increase: toDollars(increaseC),
      increasePercent: ((increaseC / rentC) * 100).toFixed(2),
      newRent: toDollars(rentC + increaseC),
    };
  }

  return {
    JURISDICTION,
    RATE_TABLE,
    CAPEX_RATE,
    parseISO,
    addDays,
    addMonths,
    daysBetween,
    rateFor,
    noticeWindow,
    noticeStatus,
    followUpDeadlines,
    capexReferenceYear,
    validateInput,
    estimate,
  };
});
