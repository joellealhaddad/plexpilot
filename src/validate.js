/*
 * Server-side validation helpers.
 *
 * The browser also validates, but that is only for convenience: anyone can
 * send a request with curl and skip the browser entirely. EVERY value that
 * reaches the data store passes through one of these functions first.
 *
 * Each helper returns { value } on success or { error } on failure.
 */
const { parseISO } = require('../public/js/rules-qc');

function text(v, { label, min = 0, max = 200, required = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') return { error: `${label} must be text.` };
  const s = v.trim();
  if (required && !s) return { error: `${label} is required.` };
  if (s.length < min) return { error: `${label} must be at least ${min} characters.` };
  if (s.length > max) return { error: `${label} must be at most ${max} characters.` };
  // Strip control characters (except newline/tab) that have no business in a form field.
  return { value: s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '') };
}

function money(v, { label, required = false, min = 0, max = 10000000 } = {}) {
  if (v === '' || v === undefined || v === null) {
    return required ? { error: `${label} is required.` } : { value: 0 };
  }
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n)) return { error: `${label} must be a number.` };
  if (n < min) return { error: `${label} must be at least $${min}.` };
  if (n > max) return { error: `${label} is too large.` };
  return { value: Math.round(n * 100) / 100 }; // store to the cent
}

function date(v, { label, required = false } = {}) {
  if (v === '' || v === undefined || v === null) {
    return required ? { error: `${label} is required.` } : { value: null };
  }
  if (!parseISO(v)) return { error: `${label} must be a valid date (YYYY-MM-DD).` };
  return { value: v };
}

function oneOf(v, allowed, { label } = {}) {
  if (!allowed.includes(v)) return { error: `${label} is not a valid choice.` };
  return { value: v };
}

function bool(v) {
  return { value: v === true || v === 'true' || v === 'on' };
}

function email(v) {
  const r = text(v, { label: 'Email', required: true, max: 254 });
  if (r.error) return r;
  const e = r.value.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { error: 'Enter a valid email address.' };
  return { value: e };
}

/*
 * Run a schema of { field: (value) => result } over a request body.
 * Unknown fields are IGNORED (never copied), which blocks "mass assignment",
 * e.g. a client sending { ownerId: 'someone-else' } to steal a record.
 */
function check(body, schema) {
  const values = {};
  const errors = {};
  for (const [field, fn] of Object.entries(schema)) {
    const r = fn(body ? body[field] : undefined);
    if (r.error) errors[field] = r.error;
    else values[field] = r.value;
  }
  return { values, errors, ok: Object.keys(errors).length === 0 };
}

module.exports = { text, money, date, oneOf, bool, email, check };
