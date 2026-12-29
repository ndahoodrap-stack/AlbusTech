import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const SESSION_KEY = 'alubstech-admin-session';
const $ = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ */
/* Sesión y API (solo admin, misma sesión que admin.js)                */
/* ------------------------------------------------------------------ */

function readSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.access_token || !parsed.refresh_token) return null;
    return parsed;
  } catch (error) {
    return null;
  }
}

async function refreshSession() {
  const current = readSession();
  if (!current || !current.refresh_token) throw new Error('La sesión venció. Volvé a entrar.');
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: current.refresh_token })
    });
  } catch (error) {
    throw new Error('No pudimos renovar la sesión. Revisá la conexión.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    try { localStorage.removeItem(SESSION_KEY); } catch (error) { /* sin almacenamiento */ }
    throw new Error('La sesión venció. Volvé a entrar.');
  }
  const next = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || current.refresh_token,
    expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    email: current.email || (data.user && data.user.email) || '',
    ts: Date.now()
  };
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(next)); } catch (error) { /* sin almacenamiento */ }
  return next;
}

async function getToken() {
  let session = readSession();
  if (!session || !session.access_token) throw new Error('Sesión no iniciada.');
  if (!session.expires_at || session.expires_at - Date.now() < 60000) {
    session = await refreshSession();
  }
  return session.access_token;
}

async function authFetch(url, options = {}) {
  const run = async token => fetch(url, {
    ...options,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${token}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    }
  });

  let res = await run(await getToken());
  if (res.status === 401) {
    const next = await refreshSession();
    res = await run(next.access_token);
    if (res.status === 401) {
      try { localStorage.removeItem(SESSION_KEY); } catch (error) { /* sin almacenamiento */ }
      throw new Error('La sesión venció. Volvé a entrar.');
    }
  }
  return res;
}

async function api(path, options = {}) {
  const headers = {};
  if (options.prefer) headers.Prefer = options.prefer;
  const body = options.body === undefined || options.body === null
    ? undefined
    : (typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
  const res = await authFetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: options.method || 'GET',
    headers,
    body
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (error) { data = null; }
  }
  if (!res.ok) {
    const message = (data && (data.message || data.hint || data.details || data.error_description || data.error)) || `Error ${res.status}`;
    throw new Error(message);
  }
  return data;
}

/* ------------------------------------------------------------------ */
/* Contacto público                                                    */
/* ------------------------------------------------------------------ */

let loaded = false;

function showError(message) {
  const node = $('contact-error');
  if (!node) return;
  node.textContent = message;
  node.hidden = !message;
}

function setStatus(text) {
  const node = $('contact-status');
  if (node) node.textContent = text || '';
}

function fillForm(row) {
  const data = row || {};
  const fields = ['phone', 'whatsapp', 'email', 'address'];
  fields.forEach(key => {
    const input = $(`contact-${key}`);
    if (input) input.value = data[key] || '';
  });
}

async function loadContact() {
  const form = $('contact-form');
  if (!form) return;
  showError('');
  try {
    const rows = await api('contact_settings?select=phone,whatsapp,email,address&id=eq.1');
    const row = Array.isArray(rows) ? rows[0] : rows;
    fillForm(row);
    loaded = true;
    setStatus('Datos cargados.');
  } catch (error) {
    setStatus('');
    showError(`No pudimos cargar los datos de contacto: ${error.message}`);
  }
}

async function onSaveContact(event) {
  event.preventDefault();
  showError('');
  const phone = ($('contact-phone')?.value || '').trim();
  const whatsapp = ($('contact-whatsapp')?.value || '').trim();
  const email = ($('contact-email')?.value || '').trim();
  const address = ($('contact-address')?.value || '').trim();

  if (phone.length > 40) return showError('El teléfono es demasiado largo.');
  if (whatsapp.length > 120) return showError('El WhatsApp es demasiado largo.');
  if (email.length > 120) return showError('El email es demasiado largo.');
  if (address.length > 160) return showError('La dirección es demasiado larga.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return showError('Revisá el email o dejalo vacío.');
  }

  const button = $('contact-save');
  if (button) { button.disabled = true; button.textContent = 'Guardando'; }
  setStatus('');
  try {
    const saved = await api('contact_settings?on_conflict=id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: { id: 1, phone, whatsapp, email, address, updated_at: new Date().toISOString() }
    });
    const row = Array.isArray(saved) ? saved[0] : saved;
    fillForm(row || { phone, whatsapp, email, address });
    loaded = true;
    const time = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    setStatus(`Guardado ${time}.`);
  } catch (error) {
    showError(`No se pudo guardar el contacto: ${error.message}`);
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Guardar contacto'; }
  }
}

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

function wire() {
  const form = $('contact-form');
  if (form) form.addEventListener('submit', onSaveContact);

  document.addEventListener('alubstech:panel-ready', loadContact);
  document.addEventListener('click', event => {
    const tab = event.target.closest && event.target.closest('#tab-contact');
    if (tab) loadContact();
  });

  const panel = $('panel-view');
  if (panel && !panel.hidden && !loaded) loadContact();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
else wire();
