/*
 * Public estimator: recalculates on every keystroke (dynamic DOM feature),
 * using the SAME rules file the server uses. "Verify with the server" sends
 * the inputs to POST /api/estimate, which validates and recomputes.
 */
(function () {
  'use strict';
  const { h, api, showErrors, money, fmtDate } = window.PP;
  const R = window.RulesQC;

  const form = document.getElementById('estimate-form');
  const $ = (id) => document.getElementById(id);

  // Default end date: the next June 30 (most Quebec leases end then).
  function nextJune30() {
    const now = new Date();
    const y = now.getMonth() > 5 ? now.getFullYear() + 1 : now.getFullYear();
    return `${y}-06-30`;
  }
  $('endDate').value = nextJune30();
  document.getElementById('rules-version').textContent = `Rules ${R.JURISDICTION.rulesVersion}, verified ${R.JURISDICTION.lastVerified}.`;

  function syncLeaseType() {
    const ind = form.leaseType.value === 'indeterminate';
    $('endDate-field').hidden = ind;
    $('effectiveDate-field').hidden = !ind;
  }

  // Turn the form into the input object expected by RulesQC.estimate()
  function readInput() {
    const f = form.elements;
    const win = R.noticeWindow({ leaseType: f.leaseType.value, endDate: f.endDate.value, effectiveDate: f.effectiveDate.value });
    const pair = (a, b) => (f[a].value || f[b].value ? [{ previous: f[a].value, current: f[b].value }] : []);
    const input = {
      currentRent: f.currentRent.value,
      renewalStart: win.term,
      buildingAnnualRevenue: f.buildingAnnualRevenue.value,
      taxes: [...pair('munPrev', 'munCur'), ...pair('schPrev', 'schCur')],
      insurance: pair('insPrev', 'insCur'),
      capex: f.capexAmount.value ? [{ amount: f.capexAmount.value, subsidy: f.capexSubsidy.value, scope: f.capexScope.value }] : [],
    };
    return { input, win, ...readSettings(win.term) };
  }

  /*
   * Optional rate overrides typed by the visitor. Blank = TAL default.
   * A typed base rate becomes a one-day rate period covering exactly this
   * renewal date, so it replaces the default for this estimate only.
   * Returns { settings } (undefined when nothing was typed) and any { settingsErrors }.
   */
  function readSettings(term) {
    const f = form.elements;
    const def = R.parseISO(term) ? R.rateFor(term) : null;
    // Show the default that applies to this renewal date under each field.
    $('baseRate-hint').textContent = def ? `TAL default for this date: ${R.pct(def.base)}${def.provisional ? ' (provisional)' : ''}` : '';
    $('capexRate-hint').textContent = `TAL default: ${R.pct(R.DEFAULT_SETTINGS.capexRate)}`;
    f.baseRate.placeholder = def ? String(Math.round(def.base * 10000) / 100) : '';
    f.capexRate.placeholder = String(R.DEFAULT_SETTINGS.capexRate * 100);

    const custom = {};
    if (f.baseRate.value !== '' && def) {
      custom.rateTable = [{ from: term, to: term, base: Number(f.baseRate.value) / 100, seniorServices: def.seniorServices }];
    }
    if (f.capexRate.value !== '') custom.capexRate = Number(f.capexRate.value) / 100;
    if (!Object.keys(custom).length) return { settings: undefined, settingsErrors: {} };

    const { values, errors } = R.validateSettings({ ...R.withDefaults(), ...custom });
    // Point validation messages at the inputs the visitor actually sees.
    const mapped = {};
    if (errors['rateTable.0.base']) mapped.baseRate = errors['rateTable.0.base'];
    if (errors.capexRate) mapped.capexRate = errors.capexRate;
    return { settings: Object.keys(errors).length ? undefined : custom, settingsErrors: mapped, validSettings: values };
  }

  function render(result, win) {
    $('result-empty').hidden = true;
    $('result').hidden = false;
    $('provisional').textContent = result.provisional
      ? `Provisional: the TAL publishes the rate for renewals after ${fmtDate(result.rate.to)} in January. This uses the latest published rate (${R.pct(result.rate.base)}). If the new rate is out, type it under "Rates".`
      : '';
    $('newRent').textContent = money(result.newRent) + ' / month';
    $('increase').textContent = `+${money(result.increase)} per month (${result.increasePercent}%) from ${money(result.currentRent)}`;

    const status = R.noticeStatus(win, new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date()));
    $('window').replaceChildren(
      h('span', { class: 'small muted' }, 'Send the notice between'),
      h('br'),
      h('strong', {}, `${fmtDate(win.opens)} and ${fmtDate(win.closes)}`),
      h('br'),
      h('span', { class: `badge s-${status.status}` }, status.label),
      h('p', { class: 'small muted' }, win.rule)
    );
    $('lines').replaceChildren(
      ...result.lines.map((l) => h('tr', {}, h('td', {}, l.label, h('span', { class: 'detail' }, l.detail)), h('td', { class: 'num' }, money(l.monthly))))
    );
    $('total').textContent = money(result.increase);
  }

  function update() {
    syncLeaseType();
    $('verified').hidden = true;
    const { input, win, settings, settingsErrors, validSettings } = readInput();
    const errors = { ...settingsErrors };
    if (win.error) errors[form.leaseType.value === 'indeterminate' ? 'effectiveDate' : 'endDate'] = win.error;
    if (!form.currentRent.value) {
      // Don't shout at someone who simply hasn't typed yet.
      showErrors(form, errors);
      $('result').hidden = true;
      $('result-empty').hidden = false;
      return null;
    }
    const result = win.error || Object.keys(settingsErrors).length ? null : R.estimate(input, settings && validSettings);
    if (!result || !result.ok) {
      Object.assign(errors, result ? result.errors : {});
      if (errors.renewalStart) errors.endDate = errors.renewalStart;
      showErrors(form, errors);
      $('result').hidden = true;
      $('result-empty').hidden = false;
      return null;
    }
    showErrors(form, {});
    render(result, win);
    return { input, win, result, settings };
  }

  form.addEventListener('input', update);
  form.addEventListener('change', update);
  form.addEventListener('reset', () => setTimeout(() => { $('endDate').value = nextJune30(); update(); }, 0));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const local = update();
    if (!local) {
      if (!form.currentRent.value) showErrors(form, { currentRent: 'Enter the current monthly rent.' });
      return;
    }
    const r = await api('POST', '/api/estimate', local.settings ? { ...local.input, settings: local.settings } : local.input);
    if (!r.ok) return showErrors(form, r.data.errors || { _: r.data.error });
    render(r.data, local.win);
    const v = $('verified');
    v.hidden = false;
    v.textContent = r.data.newRent === local.result.newRent ? `✓ Server check matches (rules ${r.data.rulesVersion}).` : '⚠ Server result differs: showing the server result.';
  });

  syncLeaseType();
})();
