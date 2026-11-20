// Login and registration forms. The client checks are for convenience only;
// the server re-checks everything (src/auth.js).
(function () {
  'use strict';
  const { api, showErrors, formData } = window.PP;
  const form = document.querySelector('form[data-mode]');
  if (!form) return;
  const mode = form.dataset.mode;

  // Only follow ?next= if it is a path on THIS site. Otherwise an attacker could
  // send a login link that redirects to their own look-alike site (open redirect).
  function safeNext() {
    const next = new URLSearchParams(location.search).get('next') || '/dashboard';
    return next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = formData(form);
    const errors = {};
    if (!data.email) errors.email = 'Enter your email.';
    if (!data.password) errors.password = 'Enter your password.';
    if (mode === 'register') {
      if (data.password && data.password.length < 10) errors.password = 'Password must be at least 10 characters.';
      if (data.password !== data.confirm) errors.confirm = 'Passwords do not match.';
      if (!data.acceptTerms) errors.acceptTerms = 'Please accept the terms to continue.';
    }
    if (Object.keys(errors).length) return showErrors(form, errors);

    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    const body = mode === 'register' ? { email: data.email, password: data.password, acceptTerms: data.acceptTerms } : { email: data.email, password: data.password };
    const r = await api('POST', `/api/auth/${mode}`, body);
    btn.disabled = false;
    if (r.ok) return (location.href = safeNext());
    showErrors(form, r.data.errors || { _: r.data.error });
  });
})();
