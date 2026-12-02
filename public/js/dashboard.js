/*
 * Dashboard: renders buildings → units → leases from GET /api/dashboard,
 * draws the 12-month deadline timeline, filters units live, and handles the
 * add/edit dialogs. All user data is rendered with h() (textContent), never innerHTML.
 */
(function () {
  'use strict';
  const { h, api, showErrors, formData, money, fmtDate, toast } = window.PP;
  const R = window.RulesQC;
  const $ = (id) => document.getElementById(id);

  let state = null; // last GET /api/dashboard response

  const LEASE_TYPE_LABEL = { fixed12: '12+ months', fixedShort: '< 12 months', indeterminate: 'Indeterminate', room: 'Room' };
  const RESPONSE_LABEL = { pending: 'No answer yet', accepted: 'Accepted', refused: 'Refused', leaving: 'Leaving' };

  // ---------------- loading ----------------
  async function load() {
    const r = await api('GET', '/api/dashboard');
    if (r.status === 401) return (location.href = '/login.html?next=/dashboard');
    if (!r.ok) return toast(r.data.error || 'Could not load your dashboard.');
    state = r.data;
    render();
  }

  function render() {
    $('today-line').textContent = `Today is ${fmtDate(state.today)}`;
    $('rules-version').textContent = `rules ${state.rules.rulesVersion}, ${state.settings.custom ? 'with your own rates' : 'verified ' + state.rules.lastVerified}`;
    // Texts that depend on the user's settings instead of hard-coded numbers.
    $('legend-urgent').textContent = `Closes within ${state.settings.urgentDays} days`;
    $('capex-rate-text').textContent = R.pct(state.settings.capexRate);
    renderBanners();
    renderKpis();
    renderTimeline();
    renderBuildings();
    applyFilter();
  }

  function renderBanners() {
    const out = [];
    if (state.kpi.provisional) {
      out.push(
        h('div', { class: 'alert alert-warn' },
          h('p', {}, h('strong', {}, 'Some estimates are provisional. '),
            `Your rate table ends on ${fmtDate(state.settings.latestPeriodEnds)}, so later renewals reuse the last rate. When the TAL publishes the new rate (usually in January), `,
            h('a', { href: '/settings' }, 'add it in Settings'),
            ' and every estimate updates.'))
      );
    }
    $('banners').replaceChildren(...out);
  }

  function renderKpis() {
    const k = state.kpi;
    const kpi = (value, label, cls) => h('div', { class: 'kpi ' + (cls || '') }, h('span', { class: 'value' }, value), h('span', { class: 'label' }, label));
    $('kpis').replaceChildren(
      kpi(String(k.units), k.units === 1 ? 'unit tracked' : 'units tracked'),
      kpi(String(k.actionNeeded), 'notices to send now', k.actionNeeded ? 'attn' : ''),
      kpi(String(k.missed), 'windows missed', k.missed ? 'danger' : ''),
      kpi(money(k.atRiskPerYear), 'per year at stake in open windows', 'money')
    );
  }

  // ---------------- timeline ----------------
  // 12 columns, starting the 1st of the current month. Each lease's legal
  // window becomes a coloured bar positioned by day.
  function renderTimeline() {
    const leases = allUnits().filter((u) => u.lease && !u.lease.window.error);
    $('timeline-section').hidden = leases.length === 0;
    if (!leases.length) return;

    const start = state.today.slice(0, 8) + '01';
    const end = R.addMonths(start, 12);
    const span = R.daysBetween(start, end);
    const pct = (iso) => (Math.min(Math.max(R.daysBetween(start, iso), 0), span) / span) * 100;

    const monthNames = [];
    for (let i = 0; i < 12; i++) {
      const m = R.addMonths(start, i);
      monthNames.push(h('span', {}, new Date(m + 'T00:00:00Z').toLocaleDateString('en-CA', { month: 'short', timeZone: 'UTC' })));
    }
    const rows = [h('div', { class: 'tl-months', 'aria-hidden': 'true' }, h('span'), h('div', { class: 'tl-track' }, ...monthNames))];

    leases
      .sort((a, b) => (a.lease.window.closes < b.lease.window.closes ? -1 : 1))
      .forEach((u) => {
        const w = u.lease.window;
        const s = u.lease.status.status;
        const track = h('div', { class: 'tl-track' });
        if (w.closes >= start && w.opens <= end) {
          const bar = h('div', { class: `tl-bar s-${s}`, title: `${fmtDate(w.opens)} → ${fmtDate(w.closes)}` });
          const left = pct(w.opens);
          bar.style.left = left + '%';
          bar.style.width = Math.max(pct(w.closes) - left, 0.8) + '%';
          track.append(bar);
        }
        const today = h('div', { class: 'tl-today', title: 'Today' });
        today.style.left = pct(state.today) + '%';
        track.append(today);
        const label = `${u.buildingName} · ${u.label}`;
        rows.push(
          h('div', { class: 'tl-row', dataset: { unitId: u.id } },
            h('span', { class: 'tl-label', title: label }, label),
            track,
          )
        );
        // Screen-reader text for the bar (the bar itself is visual only).
        rows[rows.length - 1].setAttribute('aria-label', `${label}: notice window ${fmtDate(w.opens)} to ${fmtDate(w.closes)}, ${u.lease.status.label}`);
      });
    $('timeline').replaceChildren(...rows);
  }

  // ---------------- buildings & units ----------------
  function allUnits() {
    return state.buildings.flatMap((b) => b.units.map((u) => ({ ...u, buildingName: b.name })));
  }

  function renderBuildings() {
    const list = $('buildings');
    $('toolbar').hidden = state.buildings.length === 0;
    if (!state.buildings.length) {
      list.replaceChildren(
        h('div', { class: 'card empty' },
          h('h2', {}, 'Add your first building'),
          h('p', { class: 'muted' }, 'Then add each unit and its lease. PlexPilot works out every notice window and estimate for you.'),
          h('button', { class: 'btn', type: 'button', onclick: () => openBuilding() }, '+ Add a building'))
      );
      return;
    }
    list.replaceChildren(...state.buildings.map(renderBuilding));
  }

  function renderBuilding(b) {
    const works = b.works || [];
    return h('article', { class: 'card building', 'aria-label': b.name },
      h('div', { class: 'building-head' },
        h('div', {},
          h('h2', {}, b.name),
          b.address ? h('p', { class: 'muted small' }, b.address) : null,
          h('p', { class: 'small muted' }, `Annual revenue used for shares: ${money(b.annualRevenue)}`)),
        h('div', { class: 'actions' },
          h('button', { class: 'btn btn-small', type: 'button', onclick: () => openUnit(b) }, '+ Unit'),
          h('button', { class: 'btn btn-light btn-small', type: 'button', onclick: () => openBuilding(b) }, 'Edit'),
          h('button', { class: 'btn btn-light btn-small', type: 'button', onclick: () => confirmDelete(`Delete ${b.name}, all its units and leases?`, `/api/buildings/${b.id}`) }, 'Delete'))
      ),
      b.units.length
        ? h('ul', { class: 'unit-list' }, ...b.units.map((u) => renderUnit(u, b)))
        : h('p', { class: 'muted' }, 'No units yet.'),
      h('div', { class: 'works' },
        h('strong', {}, 'Major work '),
        h('button', { class: 'link-button small', type: 'button', onclick: () => openWork(b) }, 'add'),
        works.length
          ? h('ul', {}, ...works.map((w) => h('li', {},
              `${w.year}: ${w.description}, ${money(w.amount)}`,
              w.subsidy ? ` (−${money(w.subsidy)} subsidy)` : '',
              w.unitId ? ` · ${(b.units.find((u) => u.id === w.unitId) || {}).label || 'unit'} only` : ' · whole building',
              ' ',
              h('button', { class: 'link-button small', type: 'button', onclick: () => confirmDelete(`Remove "${w.description}"?`, `/api/buildings/${b.id}/works/${w.id}`) }, 'remove'))))
          : h('span', { class: 'muted small' }, ' · none recorded'))
    );
  }

  function renderUnit(u, b) {
    const l = u.lease;
    const searchText = [u.label, b.name, l && l.tenantName].filter(Boolean).join(' ').toLowerCase();
    const li = h('li', { class: 'unit', dataset: { search: searchText, status: l ? l.status.status : 'nolease', unitId: u.id } });

    const occ = u.occupancy !== 'rented' ? (u.occupancy === 'owner' ? ' · owner-occupied' : ' · vacant') : '';
    const top = h('div', { class: 'unit-top' },
      h('span', { class: 'unit-title' }, u.label, l && l.tenantName ? h('span', { class: 'muted' }, ` · ${l.tenantName}`) : null, occ ? h('span', { class: 'muted small' }, occ) : null),
      l ? h('span', { class: `badge s-${l.status.status}` }, l.status.label) : null
    );
    li.append(top);

    if (!l) {
      li.append(
        h('dl', {}, h('div', {}, h('dt', {}, 'Rent'), h('dd', {}, money(u.rent)))),
        h('div', { class: 'actions' },
          u.occupancy === 'rented' ? h('button', { class: 'btn btn-small', type: 'button', onclick: () => openLease(u) }, '+ Add lease') : null,
          h('button', { class: 'btn btn-light btn-small', type: 'button', onclick: () => openUnit(b, u) }, 'Edit unit'),
          h('button', { class: 'btn btn-light btn-small', type: 'button', onclick: () => confirmDelete(`Delete ${u.label}?`, `/api/units/${u.id}`) }, 'Delete'))
      );
      return li;
    }

    const w = l.window;
    const est = l.estimate && l.estimate.ok ? l.estimate : null;
    const missed = l.status.status === 'missed';
    const proposed = missed ? u.rent : l.proposedRent || (est && est.newRent);
    const item = (dt, dd) => h('div', {}, h('dt', {}, dt), h('dd', {}, dd));
    li.append(
      h('dl', {},
        item('Rent now', money(u.rent)),
        item(l.leaseType === 'indeterminate' ? 'Change on' : 'Lease ends', fmtDate(l.endDate || l.effectiveDate)),
        item('Send notice', w.error ? '—' : `${fmtDate(w.opens)} – ${fmtDate(w.closes)}`),
        missed
          ? item('Renews at', money(u.rent) + ' (no increase)')
          : item(l.proposedRent ? 'Proposed rent' : 'Estimated rent', proposed ? money(proposed) + (est && !l.proposedRent ? ` (+${est.increasePercent}%)` : '') : '—'),
        l.followUp.tenantReplyBy ? item('Tenant must reply by', fmtDate(l.followUp.tenantReplyBy)) : item('Type', LEASE_TYPE_LABEL[l.leaseType]),
        l.followUp.talApplicationBy ? item('File at TAL by', fmtDate(l.followUp.talApplicationBy)) : item('Response', l.noticeSentDate ? RESPONSE_LABEL[l.tenantResponse] : '—')
      )
    );

    if (l.newBuilding) li.append(h('p', { class: 'alert alert-info small' }, 'Section F applies: special rules limit the tenant\'s right to contest the increase. Check the TAL\'s guidance before sending.'));
    if (l.tenantResponse === 'refused' && l.followUp.talApplicationBy) {
      li.append(h('p', { class: 'alert alert-warn small' }, `Tenant refused. To keep the increase, apply to the TAL by ${fmtDate(l.followUp.talApplicationBy)}, or the lease renews at the current rent.`));
    }

    li.append(
      h('div', { class: 'actions' },
        h('a', { class: 'btn btn-small', href: `/notice/${encodeURIComponent(l.id)}` }, 'Notice draft'),
        h('button', { class: 'btn btn-light btn-small', type: 'button', onclick: () => openLease(u, l) }, 'Update lease'),
        l.tenantResponse !== 'leaving' ? h('button', { class: 'btn btn-light btn-small', type: 'button', onclick: () => openRenew(u, l) }, 'Renew') : null,
        h('button', { class: 'btn btn-light btn-small', type: 'button', onclick: () => openUnit(b, u) }, 'Edit unit'),
        h('button', { class: 'btn btn-light btn-small', type: 'button', onclick: () => confirmDelete(`End and delete the lease for ${u.label}? Its history will be deleted too.`, `/api/leases/${l.id}`) }, 'End lease'))
    );

    if (est && !missed) {
      li.append(
        h('details', { class: 'small' },
          h('summary', {}, 'How the estimate is calculated'),
          h('table', { class: 'breakdown' },
            h('tbody', {}, ...est.lines.map((x) => h('tr', {}, h('td', {}, x.label, h('span', { class: 'detail' }, x.detail)), h('td', { class: 'num' }, money(x.monthly))))),
            h('tfoot', {}, h('tr', {}, h('td', {}, `Total (unit share ${est.sharePercent}%, major work from ${est.capexReferenceYear})`), h('td', { class: 'num' }, money(est.increase)))))
        )
      );
    }
    if (l.history && l.history.length) {
      li.append(
        h('details', { class: 'small' },
          h('summary', {}, `Renewal history (${l.history.length})`),
          h('ul', {}, ...l.history.slice().reverse().map((x) => h('li', {}, `${fmtDate(x.startDate)} – ${fmtDate(x.endDate)}: ${money(x.rent)} → ${money(x.newRent)} (${x.outcome})`))))
      );
    }
    return li;
  }

  // ---------------- live filter (no server round-trip) ----------------
  function applyFilter() {
    const q = $('search').value.trim().toLowerCase();
    const f = $('status-filter').value;
    const match = (status) =>
      f === 'all' ||
      (f === 'action' && (status === 'open' || status === 'urgent')) ||
      (f === 'missed' && (status === 'missed' || status === 'late')) ||
      (f === 'sent' && status === 'sent') ||
      (f === 'nolease' && status === 'nolease');
    let shown = 0;
    let total = 0;
    const visible = new Set();
    document.querySelectorAll('.unit').forEach((li) => {
      total++;
      const ok = (!q || li.dataset.search.includes(q)) && match(li.dataset.status);
      li.hidden = !ok;
      if (ok) {
        shown++;
        visible.add(li.dataset.unitId);
      }
    });
    document.querySelectorAll('.tl-row').forEach((row) => (row.hidden = !visible.has(row.dataset.unitId)));
    $('filter-count').textContent = q || f !== 'all' ? `Showing ${shown} of ${total} units` : '';
  }
  $('search').addEventListener('input', applyFilter);
  $('status-filter').addEventListener('change', applyFilter);

  // ---------------- dialogs ----------------
  // Generic helper: fill a <dialog>'s form, open it, and on "save" call `onSave`.
  // If the server answers 400, its field errors appear next to the inputs and
  // the dialog stays open.
  function openDialog(id, values, onSave) {
    const dlg = $(id);
    const form = dlg.querySelector('form');
    form.reset();
    showErrors(form, {});
    for (const [k, val] of Object.entries(values || {})) {
      const el = form.elements[k];
      if (!el) continue;
      if (el.type === 'checkbox') el.checked = !!val;
      else el.value = val === null || val === undefined ? '' : val;
    }
    form.onsubmit = async (e) => {
      if (!e.submitter || e.submitter.value !== 'save') return; // Cancel just closes
      e.preventDefault();
      e.submitter.disabled = true;
      const r = await onSave(formData(form));
      e.submitter.disabled = false;
      if (r.ok) {
        dlg.close();
        await load();
      } else {
        showErrors(form, r.data.errors || { _: r.data.error || 'Could not save.' });
      }
    };
    dlg.showModal();
    const first = form.querySelector('input:not([type=hidden]), select');
    if (first) first.focus();
    return form;
  }

  function openBuilding(b) {
    $('bd-title').textContent = b ? 'Edit building' : 'Add a building';
    openDialog('building-dialog', b || {}, (data) => (b ? api('PUT', `/api/buildings/${b.id}`, data) : api('POST', '/api/buildings', data)));
  }
  $('add-building').addEventListener('click', () => openBuilding());

  function openUnit(b, u) {
    $('ud-title').textContent = u ? `Edit ${u.label}` : `Add a unit to ${b.name}`;
    openDialog('unit-dialog', u ? { ...u } : { buildingId: b.id, occupancy: 'rented' }, (data) =>
      u ? api('PUT', `/api/units/${u.id}`, data) : api('POST', '/api/units', data)
    );
  }

  function openLease(u, l) {
    $('ld-title').textContent = `${l ? 'Update' : 'Add'} lease · ${u.label}`;
    const defaults = { unitId: u.id, leaseType: 'fixed12', tenantResponse: 'pending' };
    const form = openDialog('lease-dialog', l ? { ...l } : defaults, (data) => (l ? api('PUT', `/api/leases/${l.id}`, data) : api('POST', '/api/leases', data)));
    // Show only the fields that make sense for this lease type / response.
    const sync = () => {
      const ind = form.elements.leaseType.value === 'indeterminate';
      form.querySelector('[data-show=fixed]').hidden = ind;
      form.querySelector('[data-show=indeterminate]').hidden = !ind;
      form.querySelector('[data-show=refused]').hidden = form.elements.tenantResponse.value !== 'refused';
    };
    form.elements.leaseType.onchange = sync;
    form.elements.tenantResponse.onchange = sync;
    sync();
    // Typing a start date pre-fills a 12-month end date (a convenience only).
    form.elements.startDate.onchange = () => {
      const s = form.elements.startDate.value;
      if (R.parseISO(s) && !form.elements.endDate.value && form.elements.leaseType.value === 'fixed12') {
        form.elements.endDate.value = R.addDays(R.addMonths(s, 12), -1);
      }
    };
    if (!l && u.rent) form.elements.proposedRent.placeholder = 'Estimate after saving';
    else if (l && l.estimate && l.estimate.ok) form.elements.proposedRent.placeholder = `Estimate: ${l.estimate.newRent}`;
  }

  function openWork(b) {
    const sel = $('w-unit');
    sel.replaceChildren(h('option', { value: '' }, 'The whole building'), ...b.units.map((u) => h('option', { value: u.id }, `${u.label} only`)));
    openDialog('work-dialog', { buildingId: b.id, year: new Date().getFullYear() - 1 }, (data) => api('POST', `/api/buildings/${b.id}/works`, data));
  }

  function openRenew(u, l) {
    const suggested = l.proposedRent || (l.estimate && l.estimate.ok ? l.estimate.newRent : u.rent);
    const msg =
      l.tenantResponse === 'accepted' ? 'The tenant accepted. Confirm the new rent to start the next term.'
      : l.tenantResponse === 'refused' ? 'The tenant refused. Enter the rent fixed by the TAL (or agreed with the tenant).'
      : !l.noticeSentDate && l.status.status === 'missed' ? 'No notice was sent in time, so the lease renews at the same rent.'
      : 'Use this once the renewal is settled.';
    $('renew-text').textContent = `${u.label}${l.tenantName ? ' · ' + l.tenantName : ''}: ${msg}`;
    const rent = !l.noticeSentDate && l.status.status === 'missed' ? u.rent : suggested;
    openDialog('renew-dialog', { id: l.id, newRent: rent }, (data) => api('POST', `/api/leases/${l.id}/renew`, { newRent: data.newRent }));
  }

  function confirmDelete(text, url) {
    const dlg = $('confirm-dialog');
    $('confirm-text').textContent = text;
    dlg.returnValue = '';
    dlg.onclose = async () => {
      if (dlg.returnValue !== 'yes') return;
      const r = await api('DELETE', url);
      if (!r.ok) return toast(r.data.error || 'Could not delete.');
      toast('Deleted.');
      load();
    };
    dlg.showModal();
  }

  load();
})();
