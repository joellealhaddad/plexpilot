(function () {
  'use strict';
  const { api, showErrors } = window.PP;

  api('GET', '/api/auth/me').then((r) => {
    if (!r.data.loggedIn) location.href = '/login.html?next=/account';
    else document.getElementById('email').textContent = r.data.email;
  });

  const form = document.getElementById('delete-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.password.value) return showErrors(form, { password: 'Enter your password.' });
    const r = await api('POST', '/api/account/delete', { password: form.password.value });
    if (r.ok) location.href = '/?deleted=1';
    else showErrors(form, r.data.errors || { _: r.data.error });
  });
})();
