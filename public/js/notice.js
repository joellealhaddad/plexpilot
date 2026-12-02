/*
 * Printable notice draft. Data comes from GET /api/leases/:id/notice (which
 * checks ownership). The landlord's name/address are typed here and only live
 * in the page — we don't need to store them.
 * Printing uses the browser's print dialog + the @media print rules in style.css.
 */
(function () {
  'use strict';
  const { h, api, money, fmtDate } = window.PP;
  const R = window.RulesQC;
  const $ = (id) => document.getElementById(id);

  const leaseId = decodeURIComponent(location.pathname.split('/').pop());
  const form = $('landlord-form');
  let data = null;

  const DURATION = { fixed12: 'same length as the current lease', fixedShort: 'same length as the current lease', indeterminate: 'indeterminate (unchanged)', room: 'same length as the current lease' };

  function render() {
    const l = data.lease;
    const w = l.window;
    const f = form.elements;
    const current = Number(data.unit.rent);
    const proposed = Number(f.rent.value) || 0;
    const diff = proposed - current;
    const pct = current ? ((diff / current) * 100).toFixed(2) : '0';
    const newEnd = l.leaseType === 'indeterminate' ? null : R.addDays(R.addMonths(w.term, Math.max(1, Math.round(R.daysBetween(l.startDate, w.term) / 30.44))), -1);
    const replyBy = f.date.value && R.parseISO(f.date.value) ? R.addMonths(f.date.value, 1) : null;
    const dwelling = [data.building.address || data.building.name, data.unit.label].filter(Boolean).join(', ');
    const blank = (v, width) => v || '_'.repeat(width || 20);

    const parts = [
      h('h1', {}, 'Notice of rent increase and modification of the lease'),
      h('p', { class: 'subtitle' }, 'Renewal of the lease of a dwelling (arts. 1942 and 1943 C.c.Q.)'),
      h('p', {}, h('strong', {}, 'To (tenant): '), blank(l.tenantName, 30)),
      h('p', {}, h('strong', {}, 'Dwelling: '), dwelling),
      h('p', {}, h('strong', {}, 'From (landlord): '), blank(f.name.value, 30), f.address.value ? `, ${f.address.value}` : ''),
      h('p', {},
        l.leaseType === 'indeterminate'
          ? `I am writing to inform you that I intend to modify the conditions of your lease as of ${fmtDate(w.term)}, as follows:`
          : `Your lease ends on ${fmtDate(l.endDate)}. I intend to renew it with the following modifications, as of ${fmtDate(w.term)}:`),
      h('table', {},
        h('tbody', {},
          h('tr', {}, h('th', { scope: 'row' }, 'Current rent'), h('td', {}, money(current) + ' per month')),
          h('tr', {}, h('th', { scope: 'row' }, 'New rent'), h('td', {}, proposed ? money(proposed) + ' per month' : '________')),
          h('tr', {}, h('th', { scope: 'row' }, 'Increase'), h('td', {}, proposed ? `${money(diff)} per month (${pct}%)` : '________')),
          h('tr', {}, h('th', { scope: 'row' }, 'Duration of renewed lease'), h('td', {}, newEnd ? `${fmtDate(w.term)} to ${fmtDate(newEnd)} (${DURATION[l.leaseType]})` : DURATION[l.leaseType])),
          h('tr', {}, h('th', { scope: 'row' }, 'Other modifications'), h('td', {}, 'None'))
        )
      ),
      h('h2', {}, 'Your options'),
      h('p', {}, 'You must answer within one month of receiving this notice', replyBy ? ` (by ${fmtDate(replyBy)} if received on ${fmtDate(f.date.value)})` : '', '. You may:'),
      h('ol', { class: 'options' },
        h('li', {}, 'accept the renewal of the lease with the modifications;'),
        h('li', {}, 'refuse the modifications and renew the lease. The landlord may then apply to the Tribunal administratif du logement within one month to have the rent fixed; or'),
        h('li', {}, 'not renew the lease and leave the dwelling at the end of the lease.')
      ),
      h('p', {}, 'If you do not answer within one month, you are deemed to have accepted the renewal with the modifications.'),
      l.newBuilding ? h('p', {}, h('strong', {}, 'Note: '), 'Section F of the lease applies to this dwelling. Special rules apply; refer to section F of your lease.') : null,
      h('div', { class: 'sig' },
        h('div', {}, 'Landlord signature'),
        h('div', {}, 'Date: ', f.date.value ? fmtDate(f.date.value) : ''))
    ];
    // replaceChildren() would print a literal "null" for skipped parts, so filter them out.
    $('notice').replaceChildren(...parts.filter(Boolean));
  }

  function updateTiming() {
    const t = $('timing');
    const d = form.elements.date.value;
    const w = data.lease.window;
    if (R.parseISO(d) && !w.error && (d < w.opens || d > w.closes)) {
      t.hidden = false;
      t.textContent = `Warning: ${fmtDate(d)} is outside the legal notice window (${fmtDate(w.opens)} – ${fmtDate(w.closes)}). The tenant must RECEIVE the notice inside that window.`;
    } else t.hidden = true;
  }

  async function load() {
    const r = await api('GET', `/api/leases/${encodeURIComponent(leaseId)}/notice`);
    if (r.status === 401) return (location.href = '/login.html?next=' + encodeURIComponent(location.pathname));
    if (!r.ok) {
      $('notice').replaceChildren(h('p', {}, r.data.error || 'Notice not found.'), h('a', { href: '/dashboard' }, 'Back to dashboard'));
      return;
    }
    data = r.data;
    const l = data.lease;
    const est = l.estimate && l.estimate.ok ? l.estimate : null;
    form.elements.rent.value = l.proposedRent || (est ? est.newRent : '');
    const w = l.window;
    // Default the date to today if the window is open, otherwise its first day.
    form.elements.date.value = !w.error && data.today >= w.opens && data.today <= w.closes ? data.today : w.error ? data.today : w.opens;
    if (est && est.provisional && !l.proposedRent) {
      $('provisional').hidden = false;
      $('provisional').replaceChildren(
        'The proposed rent uses a provisional rate (next year\'s TAL rate is published in January). ',
        h('a', { href: '/settings' }, 'Add the new rate in Settings'),
        ' or type the rent yourself below, and re-check before sending.'
      );
    }
    updateTiming();
    render();
  }

  form.addEventListener('input', () => {
    if (!data) return;
    updateTiming();
    render();
    $('print').disabled = !form.elements.verified.checked;
  });
  $('print').addEventListener('click', () => window.print());

  load();
})();
