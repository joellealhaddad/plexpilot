/*
 * Shared front-end helpers.
 *
 * XSS RULE FOR THIS PROJECT: user data is NEVER inserted with innerHTML.
 * Everything goes through h(), which uses textContent / createElement, so a
 * building named "<img src=x onerror=alert(1)>" shows up as harmless text.
 * The server also sends a Content-Security-Policy as a second line of defence.
 */
(function () {
  'use strict';

  // h('p', { class: 'x' }, 'text', childNode) → <p class="x">text…</p>
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, val] of Object.entries(attrs || {})) {
      if (val === null || val === undefined || val === false) continue;
      if (k === 'class') el.className = val;
      else if (k === 'dataset') Object.assign(el.dataset, val);
      else if (k.startsWith('on') && typeof val === 'function') el.addEventListener(k.slice(2), val);
      else el.setAttribute(k, val === true ? '' : String(val));
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  // fetch wrapper: JSON in, JSON out, never throws on HTTP errors.
  async function api(method, url, body) {
    try {
      const res = await fetch(url, {
        method,
        credentials: 'same-origin',
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      let data = null;
      if (res.status !== 204) {
        try {
          data = await res.json();
        } catch (_) {}
      }
      return { ok: res.ok, status: res.status, data: data || {} };
    } catch (e) {
      return { ok: false, status: 0, data: { error: 'Network error — check your connection and try again.' } };
    }
  }

  // Show server (or client) validation errors next to the matching inputs.
  function showErrors(form, errors) {
    form.querySelectorAll('.field-error').forEach((p) => (p.textContent = ''));
    form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
    let general = [];
    let first = null;
    for (const [field, msg] of Object.entries(errors || {})) {
      const input = form.elements[field];
      const slot = form.querySelector(`[data-error-for="${field}"]`);
      if (input && slot) {
        slot.textContent = msg;
        (input.length && !input.tagName ? input[0] : input).setAttribute('aria-invalid', 'true');
        first = first || input;
      } else general.push(msg);
    }
    const box = form.querySelector('.form-error');
    if (box) box.textContent = general.join(' ');
    if (first && first.focus) first.focus();
  }

  function formData(form) {
    const out = {};
    for (const el of form.elements) {
      if (!el.name) continue;
      if (el.type === 'checkbox') out[el.name] = el.checked;
      else if (el.type === 'radio') {
        if (el.checked) out[el.name] = el.value;
      } else out[el.name] = el.value;
    }
    return out;
  }

  const money = (n) => Number(n).toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });

  function fmtDate(iso) {
    if (!iso) return '—';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-CA', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
  }

  function toast(msg) {
    let t = document.getElementById('toast');
    if (!t) {
      t = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
      document.body.append(t);
    }
    t.textContent = msg;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => (t.textContent = ''), 3000);
  }

  // Adjust the nav for logged-in users on public pages.
  async function initNav() {
    const slot = document.querySelector('[data-nav-auth]');
    if (!slot) return;
    const r = await api('GET', '/api/auth/me');
    slot.replaceChildren(
      ...(r.ok && r.data.loggedIn
        ? [h('li', {}, h('a', { href: '/dashboard', class: 'btn btn-light btn-small' }, 'My dashboard'))]
        : [h('li', {}, h('a', { href: '/login.html' }, 'Log in')), h('li', {}, h('a', { href: '/register.html', class: 'btn btn-light btn-small' }, 'Start free'))])
    );
  }

  async function logout() {
    await api('POST', '/api/auth/logout', {});
    location.href = '/';
  }

  document.addEventListener('DOMContentLoaded', () => {
    initNav();
    document.querySelectorAll('[data-logout]').forEach((b) => b.addEventListener('click', logout));
  });

  window.PP = { h, api, showErrors, formData, money, fmtDate, toast };
})();
