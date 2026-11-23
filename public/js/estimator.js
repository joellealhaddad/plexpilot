
/*
 * Public estimator: recalculates on every keystroke (dynamic DOM feature),
 * using the SAME rules file the server uses.
 * "Verify with the server" sends inputs to POST /api/estimate,
 * which validates and recomputes the estimate.
 */
(function () {
  'use strict';

  const { h, api, showErrors, money, fmtDate } = window.PP;
  const R = window.RulesQC;

  const form = document.getElementById('estimate-form');
  const $ = (id) => document.getElementById(id);

  // Default end date: the next June 30.
  function nextJune30() {
    const now = new Date();
    const y =
      now.getMonth() > 5
        ? now.getFullYear() + 1
        : now.getFullYear();

    return `${y}-06-30`;
  }

  $('endDate').value = nextJune30();

  $('rules-version').textContent =
    `Rules ${R.JURISDICTION.rulesVersion}, ` +
    `verified ${R.JURISDICTION.lastVerified}.`;

  // Show the correct date field for the selected lease type.
  function syncLeaseType() {
    const ind = form.leaseType.value === 'indeterminate';

    $('endDate-field').hidden = ind;
    $('effectiveDate-field').hidden = !ind;
  }

  // Collect the form values for the Quebec calculation rules.
  function readInput() {
    const f = form.elements;

    const win = R.noticeWindow({
      leaseType: f.leaseType.value,
      endDate: f.endDate.value,
      effectiveDate: f.effectiveDate.value
    });

    const pair = (a, b) =>
      f[a].value || f[b].value
        ? [{
            previous: f[a].value,
            current: f[b].value
          }]
        : [];

    const input = {
      currentRent: f.currentRent.value,
      renewalStart: win.term,
      buildingAnnualRevenue: f.buildingAnnualRevenue.value,

      taxes: [
        ...pair('munPrev', 'munCur'),
        ...pair('schPrev', 'schCur')
      ],

      insurance: pair('insPrev', 'insCur'),

      capex: f.capexAmount.value
        ? [{
            amount: f.capexAmount.value,
            subsidy: f.capexSubsidy.value,
            scope: f.capexScope.value
          }]
        : []
    };

    return { input, win };
  }

  // Display the calculated rent and notice information.
  function render(result, win) {
    $('result-empty').hidden = true;
    $('result').hidden = false;

    $('provisional').textContent = result.provisional
      ? `Provisional: the TAL publishes the rate for renewals ` +
        `after ${fmtDate(result.rate.to)} in January. ` +
        `This uses the latest published rate ` +
        `(${(result.rate.base * 100).toFixed(1)}%).`
      : '';

    $('newRent').textContent =
      money(result.newRent) + ' / month';

    $('increase').textContent =
      `+${money(result.increase)} per month ` +
      `(${result.increasePercent}%) ` +
      `from ${money(result.currentRent)}`;

    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Toronto'
    }).format(new Date());

    const status = R.noticeStatus(win, today);

    $('window').replaceChildren(
      h('span', { class: 'small muted' }, 'Send the notice between'),
      h('br'),
      h('strong', {}, `${fmtDate(win.opens)} and ${fmtDate(win.closes)}`),
      h('br'),
      h('span', { class: `badge s-${status.status}` }, status.label),
      h('p', { class: 'small muted' }, win.rule)
    );

    $('lines').replaceChildren(
      ...result.lines.map((line) =>
        h(
          'tr',
          {},
          h(
            'td',
            {},
            line.label,
            h('span', { class: 'detail' }, line.detail)
          ),
          h(
            'td',
            { class: 'num' },
            money(line.monthly)
          )
        )
      )
    );

    $('total').textContent = money(result.increase);
  }

  // Recalculate whenever the user changes the form.
  function update() {
    syncLeaseType();
    $('verified').hidden = true;

    const { input, win } = readInput();
    const errors = {};

    if (win.error) {
      const dateField =
        form.leaseType.value === 'indeterminate'
          ? 'effectiveDate'
          : 'endDate';

      errors[dateField] = win.error;
    }

    if (!form.currentRent.value) {
      showErrors(form, errors);

      $('result').hidden = true;
      $('result-empty').hidden = false;

      return null;
    }

    const result = win.error
      ? null
      : R.estimate(input);

    if (!result || !result.ok) {
      Object.assign(errors, result ? result.errors : {});

      if (errors.renewalStart) {
        errors.endDate = errors.renewalStart;
      }

      showErrors(form, errors);

      $('result').hidden = true;
      $('result-empty').hidden = false;

      return null;
    }

    showErrors(form, {});
    render(result, win);

    return { input, win, result };
  }

  // Update the estimate as the user types or changes a field.
  form.addEventListener('input', update);
  form.addEventListener('change', update);

  // Restore the default date when the form is cleared.
  form.addEventListener('reset', () => {
    setTimeout(() => {
      $('endDate').value = nextJune30();
      update();
    }, 0);
  });

  // Verify the estimate using the server.
  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const local = update();

    if (!local) {
      if (!form.currentRent.value) {
        showErrors(form, {
          currentRent: 'Enter the current monthly rent.'
        });
      }

      return;
    }

    const button = form.querySelector('button[type="submit"]');

    // Prevent multiple requests while verification is running.
    if (button.disabled) {
      return;
    }

    const originalText = button.textContent;

    button.disabled = true;
    button.textContent = 'Verifying...';

    try {
      const r = await api(
        'POST',
        '/api/estimate',
        local.input
      );

      if (!r.ok) {
        showErrors(
          form,
          r.data.errors || {
            _: r.data.error || 'Verification failed.'
          }
        );

        return;
      }

      render(r.data, local.win);

      const verified = $('verified');
      verified.hidden = false;

      verified.textContent =
        r.data.newRent === local.result.newRent
          ? `✓ Server check matches (rules ${r.data.rulesVersion}).`
          : '⚠ Server result differs: showing the server result.';

    } catch {
      showErrors(form, {
        _: 'Unable to verify right now. Please try again.'
      });

    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  });

  // Set the correct fields when the page first loads.
  syncLeaseType();
})();
