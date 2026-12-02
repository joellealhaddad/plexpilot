/*
 * Settings page: lets each landlord change the values that go out of date
 * (TAL rate periods, major-work rate, urgent threshold).
 *
 * The form shows PERCENTAGES (3.1) but the API stores DECIMALS (0.031).
 * toForm()/fromForm() are the only places that convert between the two.
 * Validation runs here (instant feedback) and again on the server, using the
 * same RulesQC.validateSettings() function.
 */
(function () {
  'use strict';
  const { h, api, showErrors, money, fmtDate, toast } = window.PP;
  const R = window.RulesQC;
  const $ = (id) => document.getElementById(id);
  const form = $('settings-form');

  let defaults = null;
  let rows = []; // [{ from, to, base, seniorServices }] in PERCENT while editing

  const toPct = (d) => Math.round(d * 10000) / 100; // 0.031 → 3.1
  const toDec = (p) => (p === '' || p === null || p === undefined ? null : Number(p) / 100); // '3.1' → 0.031

  // ---------- rate-period rows ----------
  function renderRows() {
    $('periods').replaceChildren(
      ...rows.map((r, i) =>
        h('tr', {},
          cell(i, 'from', 'date', r.from, 'Start date'),
          cell(i, 'to', 'date', r.to, 'End date'),
          cell(i, 'base', 'number', r.base, 'Base rate (%)'),
          cell(i, 'seniorServices', 'number', r.seniorServices, "Seniors' services (%)"),
          h('td', {},
            h('button', { class: 'btn btn-light btn-small', type: 'button', 'aria-label': `Remove period ${i + 1}`, disabled: rows.length === 1, onclick: () => { readRows(); rows.splice(i, 1); renderRows(); preview(); } }, 'Remove'))
        )
      )
    );
  }

  function cell(i, key, type, value, label) {
    const name = `rateTable.${i}.${key}`;
    const attrs = { name, type, value: value === null || value === undefined ? '' : value, 'aria-label': `${label}, period ${i + 1}` };
    if (type === 'number') Object.assign(attrs, { min: 0, max: 25, step: 0.01, inputmode: 'decimal' });
    return h('td', {}, h('input', attrs), h('p', { class: 'field-error', 'data-error-for': name }));
  }

  // Copy what's typed in the table back into `rows` (still in percent).
  function readRows() {
    rows = rows.map((_, i) => {
      const v = (k) => form.elements[`rateTable.${i}.${k}`].value;
      return { from: v('from'), to: v('to'), base: v('base'), seniorServices: v('seniorServices') };
    });
  }

  // Build the object the API expects (decimals).
  function fromForm() {
    readRows();
    const days = form.elements.urgentDays.value;
    return {
      rateTable: rows.map((r) => ({ from: r.from, to: r.to, base: toDec(r.base), seniorServices: toDec(r.seniorServices) })),
      capexRate: toDec(form.elements.capexRate.value),
      urgentDays: days === '' ? null : Number(days),
    };
  }

  function toForm(s) {
    rows = s.rateTable.map((r) => ({ from: r.from, to: r.to, base: toPct(r.base), seniorServices: toPct(r.seniorServices) }));
    renderRows();
    form.elements.capexRate.value = toPct(s.capexRate);
    form.elements.urgentDays.value = s.urgentDays;
    $('capex-hint').textContent = `TAL default: ${R.pct(defaults.capexRate)}`;
    $('urgent-hint').textContent = `Default: ${defaults.urgentDays} days`;
  }

  // "+ Add the next period": starts the day after the latest period, lasts one year,
  // copies the latest rates as a starting point for the user to overwrite.
  $('add-period').addEventListener('click', () => {
    readRows();
    const latest = [...rows].filter((r) => R.parseISO(r.to)).sort((a, b) => (a.to < b.to ? 1 : -1))[0];
    const from = latest ? R.addDays(latest.to, 1) : R.EARLIEST_SUPPORTED;
    rows.push({ from, to: R.addDays(R.addMonths(from, 12), -1), base: latest ? latest.base : '', seniorServices: latest ? latest.seniorServices : '' });
    renderRows();
    const input = form.elements[`rateTable.${rows.length - 1}.base`];
    input.focus();
    input.select();
    preview();
  });

  // ---------- live preview ----------
  function preview() {
    const s = fromForm();
    const { values, errors } = R.validateSettings(s);
    const out = $('preview');
    if (Object.keys(errors).length) {
      out.textContent = 'Fix the highlighted values to see a preview.';
      return;
    }
    const date = $('preview-date').value;
    const r = R.estimate({ currentRent: 1000, renewalStart: date }, values);
    if (!r.ok) {
      out.textContent = Object.values(r.errors)[0];
      return;
    }
    // Build the parts first and drop the empty one: replaceChildren(null) would print "null".
    const parts = [h('strong', {}, money(r.newRent)), ` (+${r.increasePercent}%) `, r.provisional ? h('span', { class: 'badge s-urgent' }, 'provisional') : null];
    out.replaceChildren(...parts.filter(Boolean));
  }
  form.addEventListener('input', preview);
  $('preview-date').addEventListener('input', preview);

  function setStatus(custom, updatedAt) {
    $('status').textContent = custom
      ? `You are using your own values (saved ${new Date(updatedAt).toLocaleDateString('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: 'short', day: 'numeric' })}).`
      : `You are using PlexPilot's built-in TAL values (last checked ${fmtDate(R.JURISDICTION.lastVerified)}).`;
  }

  // ---------- load / save / reset ----------
  async function load() {
    const r = await api('GET', '/api/settings');
    if (r.status === 401) return (location.href = '/login.html?next=/settings');
    if (!r.ok) return toast(r.data.error || 'Could not load your settings.');
    defaults = r.data.defaults;
    toForm(r.data.settings);
    setStatus(r.data.custom, r.data.updatedAt);
    const y = Number(new Date().toISOString().slice(0, 4));
    $('preview-date').value = `${new Date().getMonth() > 5 ? y + 1 : y}-07-01`;
    preview();
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = fromForm();
    const { errors } = R.validateSettings(data);
    if (Object.keys(errors).length) return showErrors(form, errors);
    const r = await api('PUT', '/api/settings', data);
    if (!r.ok) return showErrors(form, r.data.errors || { _: r.data.error });
    showErrors(form, {});
    toForm(r.data.settings); // server returns them sorted
    setStatus(true, r.data.updatedAt);
    preview();
    toast('Settings saved. Your dashboard now uses these values.');
  });

  $('reset').addEventListener('click', () => {
    const dlg = $('reset-dialog');
    dlg.returnValue = '';
    dlg.onclose = async () => {
      if (dlg.returnValue !== 'yes') return;
      const r = await api('DELETE', '/api/settings');
      if (!r.ok) return toast(r.data.error || 'Could not reset.');
      toForm(defaults);
      showErrors(form, {});
      setStatus(false);
      preview();
      toast('Back to the TAL defaults.');
    };
    dlg.showModal();
  });

  load();
})();
