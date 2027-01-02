import { SUPABASE_URL, SUPABASE_KEY, TIMEZONE, SITE_NAME } from './config.js';

const SESSION_KEY = 'alubstech-admin-session';
const $ = (id) => document.getElementById(id);

const STATUS_LABELS = {
  emitida: 'Emitida',
  pagada: 'Pagada',
  anulada: 'Anulada'
};

let invoices = [];
let clients = [];
let bookings = [];
let services = [];
let pricing = new Map();
let tiers = [];
let contact = {};
let sources = [];
let currentIssuer = {};
let editingId = null;
let linkedClientId = null;
let initialized = false;
let loaded = false;
let loading = false;
let saving = false;
let formDirty = false;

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
    let message = (data && (data.message || data.hint || data.details || data.error_description || data.error)) || `Error ${res.status}`;
    if (res.status === 409 || /duplicate key/i.test(message)) {
      message = 'Ya existe una factura con ese número. Probá con otro.';
    }
    const error = new Error(message);
    error.status = res.status;
    throw error;
  }
  return data;
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function round2(value) {
  const n = Number(value) || 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function parseDecimal(value, fallback = 0) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!text) return fallback;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function moneyText(value) {
  const amount = Number(value) || 0;
  const hasCents = Math.abs(amount % 1) > 0.004;
  const formatted = new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0
  }).format(Math.abs(amount));
  return `${amount < 0 ? '-' : ''}$ ${formatted}`;
}

function parseMoneyText(text) {
  if (!text) return 0;
  const match = String(text).match(/\d[\d.,]*/);
  if (!match) return 0;
  let raw = match[0];
  const lastComma = raw.lastIndexOf(',');
  const lastDot = raw.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) raw = raw.replace(/\./g, '').replace(',', '.');
    else raw = raw.replace(/,/g, '');
  } else if (lastComma >= 0) {
    raw = /,\d{1,2}$/.test(raw) ? raw.replace(',', '.') : raw.replace(/,/g, '');
  } else if (lastDot >= 0 && /\.\d{3}(\.|$)/.test(raw)) {
    raw = raw.replace(/\./g, '');
  }
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function quantityText(value) {
  const amount = Number(value) || 0;
  return new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  }).format(amount);
}

function rateText(value) {
  const amount = Number(value) || 0;
  return new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  }).format(amount);
}

function inputNumber(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '0';
  return String(round2(amount));
}

function todayISO() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(new Date());
}

function isoDateObject(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value) {
  const date = isoDateObject(value);
  if (!date) return '';
  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(date);
}

function toast(message) {
  const node = $('toast');
  if (!node) { console.log(message); return; }
  node.textContent = message;
  node.hidden = false;
  clearTimeout(node._timer);
  node._timer = setTimeout(() => { node.hidden = true; }, 3600);
}

function showFormError(message) {
  const node = $('invoice-error');
  if (!node) return;
  node.textContent = message || '';
  node.hidden = !message;
}

function showLoadError(message) {
  const box = $('invoices-load-error');
  const text = $('invoices-load-error-text');
  if (text) text.textContent = message || '';
  if (box) box.hidden = !message;
}

function showTierLoadError(message) {
  const box = $('invoices-tiers-error');
  const text = $('invoices-tiers-error-text');
  if (text) text.textContent = message || '';
  if (box) box.hidden = !message;
}

function setSaveStatus(message) {
  const node = $('inv-save-status');
  if (node) node.textContent = message || '';
}

function askConfirm(title, message, confirmLabel = 'Confirmar') {
  const dialog = $('confirm-dialog');
  if (!dialog || typeof dialog.showModal !== 'function') {
    return Promise.resolve(window.confirm(message));
  }
  const heading = $('confirm-title');
  const text = $('confirm-text');
  const accept = $('confirm-accept');
  if (heading) heading.textContent = title;
  if (text) text.textContent = message;
  if (accept) accept.textContent = confirmLabel;
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    const onClose = () => {
      dialog.removeEventListener('close', onClose);
      resolve(dialog.returnValue === 'confirm');
    };
    dialog.addEventListener('close', onClose);
    dialog.showModal();
  });
}

/* ------------------------------------------------------------------ */
/* Datos                                                               */
/* ------------------------------------------------------------------ */

function normalizeInvoice(row) {
  const items = Array.isArray(row && row.items) ? row.items : [];
  return {
    ...row,
    items: items.map(item => ({
      description: String((item && item.description) || ''),
      quantity: Number(item && item.quantity) || 0,
      unit_price: Number(item && item.unit_price) || 0
    })),
    discount: Number(row && row.discount) || 0,
    discount_type: row && row.discount_type === 'percent' ? 'percent' : 'amount',
    discount_value: row && row.discount_value !== undefined && row.discount_value !== null
      ? Number(row.discount_value) || 0
      : Number(row && row.discount) || 0,
    tax_rate: Number(row && row.tax_rate) || 0,
    subtotal: Number(row && row.subtotal) || 0,
    total: Number(row && row.total) || 0,
    issuer: row && row.issuer && typeof row.issuer === 'object' ? row.issuer : {}
  };
}

function contactSnapshot() {
  return {
    phone: String(contact.phone || '').trim(),
    whatsapp: String(contact.whatsapp || '').trim(),
    email: String(contact.email || '').trim(),
    address: String(contact.address || '').trim()
  };
}

function hasIssuer(value) {
  if (!value || typeof value !== 'object') return false;
  return ['phone', 'whatsapp', 'email', 'address'].some(key => String(value[key] || '').trim() !== '');
}

function buildSources() {
  const byName = new Map();

  function ensure(name) {
    const display = String(name || '').trim();
    if (!display) return null;
    const key = display.toLowerCase();
    let item = byName.get(key);
    if (!item) {
      item = { name: display, phone: '', email: '', loyaltyId: null, username: '' };
      byName.set(key, item);
    }
    return item;
  }

  clients.forEach(client => {
    const item = ensure(client.name);
    if (!item) return;
    if (!item.loyaltyId && client.id) item.loyaltyId = client.id;
    if (!item.username && client.username) item.username = client.username;
  });

  bookings.forEach(booking => {
    const item = ensure(booking.customer_name);
    if (!item) return;
    if (!item.phone && booking.phone) item.phone = String(booking.phone).trim();
    if (!item.email && booking.email) item.email = String(booking.email).trim();
  });

  invoices.forEach(invoice => {
    const item = ensure(invoice.client_name);
    if (!item) return;
    if (!item.phone && invoice.client_phone) item.phone = String(invoice.client_phone).trim();
    if (!item.email && invoice.client_email) item.email = String(invoice.client_email).trim();
    if (!item.loyaltyId && invoice.client_id) item.loyaltyId = invoice.client_id;
  });

  sources = Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function sourceLabel(source) {
  const bits = [];
  if (source.username) bits.push(`@${source.username}`);
  if (source.phone) bits.push(source.phone);
  else if (source.email) bits.push(source.email);
  return bits.length ? `${source.name} (${bits.join(' · ')})` : source.name;
}

function renderClientOptions() {
  const pick = $('inv-client-pick');
  if (!pick) return;
  const previous = pick.value;
  pick.innerHTML = '<option value="">Nuevo cliente o completar a mano</option>' +
    sources.map((source, index) => `<option value="${index}">${esc(sourceLabel(source))}</option>`).join('');
  if (previous && sources[Number(previous)]) pick.value = previous;
  else pick.value = '';
}

function servicePrice(service) {
  const row = pricing.get(service.id);
  const priced = row ? Number(row.price) : 0;
  if (Number.isFinite(priced) && priced > 0) return priced;
  return parseMoneyText(service.price_note);
}

function renderServiceOptions() {
  const pick = $('inv-add-service');
  if (!pick) return;
  pick.innerHTML = '<option value="">Elegir servicio...</option>' +
    services.map(service => `<option value="${esc(service.id)}">${esc(service.name)}</option>`).join('');
  if (!services.length) {
    pick.innerHTML = '<option value="">Sin servicios cargados</option>';
    pick.disabled = true;
  } else {
    pick.disabled = false;
  }
}

function tierDiscountEntries(discounts) {
  if (!discounts || typeof discounts !== 'object') return [];
  return Object.entries(discounts)
    .map(([slot, value]) => ({ slot: Number(slot), label: String(value ?? '').trim() }))
    .filter(entry => Number.isFinite(entry.slot) && entry.slot >= 1 && entry.label)
    .sort((a, b) => a.slot - b.slot);
}

function renderTiersReference() {
  const list = $('invoice-tiers');
  const state = $('invoices-tiers-state');
  if (!list) return;
  const tierNames = { gold: 'Nivel 1 · Dorado', green: 'Nivel 2 · Verde', violet: 'Nivel 3 · Violeta' };
  const tierBadges = { gold: 'Dorado', green: 'Verde', violet: 'Violeta' };
  const order = { gold: 0, green: 1, violet: 2 };
  const rows = Array.isArray(tiers) ? [...tiers] : [];
  rows.sort((a, b) => {
    const left = a && a.tier in order ? order[a.tier] : 99;
    const right = b && b.tier in order ? order[b.tier] : 99;
    return left - right;
  });

  if (!rows.length) {
    list.innerHTML = '';
    if (state) {
      state.hidden = false;
      state.textContent = 'No hay beneficios configurados en Tarjetas.';
    }
    return;
  }

  if (state) {
    state.hidden = true;
    state.textContent = '';
  }
  list.innerHTML = rows.map(tier => {
    const key = String(tier.tier || '');
    const name = tierNames[key] || String(tier.name || key || 'Nivel');
    const entries = tierDiscountEntries(tier.discounts);
    const benefits = entries.length
      ? `<ul class="invoice-tier__list">${entries.map(entry => `
          <li class="invoice-tier-benefit">
            <span class="invoice-tier-benefit__stamp">Sello ${esc(entry.slot)}</span>
            <span class="invoice-tier-benefit__value">${esc(entry.label)}</span>
          </li>`).join('')}</ul>`
      : '<p class="invoice-tier__empty">Sin beneficios configurados.</p>';
    return `<article class="invoice-tier invoice-tier--${esc(key)}">
      <div class="invoice-tier__head">
        <h3 class="invoice-tier__name">${esc(name)}</h3>
        <span class="tier-badge tier-badge--${esc(key)}">${esc(tierBadges[key] || name)}</span>
      </div>
      ${benefits}
    </article>`;
  }).join('');
}

function handleTiersFailure(error) {
  tiers = [];
  const list = $('invoice-tiers');
  if (list) list.innerHTML = '';
  const state = $('invoices-tiers-state');
  if (state) {
    state.hidden = true;
    state.textContent = '';
  }
  showTierLoadError(`No pudimos cargar los descuentos por nivel. ${(error && error.message) || 'Revisá la conexión y probá de nuevo.'}`);
}

async function loadData() {
  if (loading) return;
  loading = true;
  showLoadError('');
  showTierLoadError('');
  const historyState = $('invoices-history-state');
  if (historyState) {
    historyState.hidden = false;
    historyState.textContent = 'Cargando facturas...';
  }
  const tierState = $('invoices-tiers-state');
  if (tierState) {
    tierState.hidden = false;
    tierState.textContent = 'Cargando descuentos por nivel...';
  }
  const tierList = $('invoice-tiers');
  if (tierList) tierList.innerHTML = '';

  const results = await Promise.allSettled([
    api('invoices?select=id,number,issued_at,due_at,status,client_id,client_name,client_doc,client_email,client_phone,client_address,items,discount,discount_type,discount_value,tax_rate,subtotal,total,notes,issuer,created_at,updated_at&order=issued_at.desc,created_at.desc&limit=500'),
    api('loyalty_clients?select=id,name,username,created_at&order=created_at.desc&limit=500'),
    api('bookings?select=id,customer_name,phone,email,day,created_at&order=created_at.desc&limit=1000'),
    api('services?select=id,name,price_note,active,sort_order&active=eq.true&order=sort_order.asc'),
    api('service_pricing?select=service_id,price'),
    api('contact_settings?select=phone,whatsapp,email,address&id=eq.1'),
    api('loyalty_tiers?select=tier,name,discounts&order=tier.asc')
  ]);
  loading = false;

  const value = (index, fallback) => (results[index].status === 'fulfilled' ? results[index].value : fallback);

  if (results[0].status === 'rejected') {
    const error = results[0].reason || {};
    if (historyState) {
      historyState.hidden = false;
      historyState.textContent = 'No pudimos cargar las facturas.';
    }
    showLoadError(`No pudimos cargar las facturas. ${error.message || 'Revisá la conexión y probá de nuevo.'}`);
    const empty = $('invoices-history-empty');
    if (empty) empty.hidden = true;
    if (results[6].status === 'fulfilled') {
      tiers = Array.isArray(results[6].value) ? results[6].value : [];
      renderTiersReference();
    } else {
      handleTiersFailure(results[6].reason);
    }
    console.warn('invoices load', error.message || error);
    return;
  }

  invoices = (Array.isArray(value(0, [])) ? value(0, []) : []).map(normalizeInvoice);
  clients = Array.isArray(value(1, [])) ? value(1, []) : [];
  bookings = Array.isArray(value(2, [])) ? value(2, []) : [];
  services = Array.isArray(value(3, [])) ? value(3, []) : [];
  pricing = new Map((Array.isArray(value(4, [])) ? value(4, []) : []).map(row => [row.service_id, row]));
  const contactRows = value(5, []);
  const contactRow = Array.isArray(contactRows) ? contactRows[0] : contactRows;
  contact = contactRow && typeof contactRow === 'object' ? contactRow : {};
  if (results[6].status === 'fulfilled') {
    tiers = Array.isArray(results[6].value) ? results[6].value : [];
    renderTiersReference();
  } else {
    handleTiersFailure(results[6].reason);
  }

  loaded = true;
  buildSources();
  renderClientOptions();
  renderServiceOptions();

  if (!initialized) {
    initialized = true;
    initNewInvoice();
  } else if (!editingId) {
    currentIssuer = contactSnapshot();
    renderPreview();
  }
  renderHistory();
}

/* ------------------------------------------------------------------ */
/* Formulario                                                          */
/* ------------------------------------------------------------------ */

function blankItem() {
  return { description: '', quantity: 1, unit_price: '' };
}

function itemRowHtml(item, index) {
  const quantity = item.quantity === '' || item.quantity === undefined || item.quantity === null ? 1 : item.quantity;
  const price = item.unit_price === undefined || item.unit_price === null ? '' : item.unit_price;
  return `
    <div class="invoice-item" data-item>
      <div class="field invoice-item__desc">
        <label for="inv-item-desc-${index}">Descripción</label>
        <input id="inv-item-desc-${index}" data-field="description" type="text" maxlength="120" value="${esc(item.description)}" placeholder="Ej: Cambio de pantalla" autocomplete="off">
      </div>
      <div class="field invoice-item__qty">
        <label for="inv-item-qty-${index}">Cant.</label>
        <input id="inv-item-qty-${index}" data-field="quantity" type="number" min="0.01" step="0.01" inputmode="decimal" value="${esc(quantity)}">
      </div>
      <div class="field invoice-item__price">
        <label for="inv-item-price-${index}">Precio unit. ($)</label>
        <input id="inv-item-price-${index}" data-field="unit_price" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(price)}" placeholder="0">
      </div>
      <div class="invoice-item__total">
        <span>Importe</span>
        <strong data-line-total>$ 0</strong>
      </div>
      <button class="icon-btn icon-btn--danger invoice-item__remove" type="button" data-remove-item aria-label="Quitar concepto ${index + 1}">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"></path></svg>
      </button>
    </div>`;
}

function reindexItemRows() {
  const rows = Array.from(document.querySelectorAll('#invoice-items [data-item]'));
  rows.forEach((row, index) => {
    const desc = row.querySelector('[data-field="description"]');
    const qty = row.querySelector('[data-field="quantity"]');
    const price = row.querySelector('[data-field="unit_price"]');
    const remove = row.querySelector('[data-remove-item]');
    if (desc) desc.id = `inv-item-desc-${index}`;
    if (qty) qty.id = `inv-item-qty-${index}`;
    if (price) price.id = `inv-item-price-${index}`;
    const labelFor = { description: `inv-item-desc-${index}`, quantity: `inv-item-qty-${index}`, unit_price: `inv-item-price-${index}` };
    row.querySelectorAll('[data-field]').forEach(input => {
      const label = input.closest('.field')?.querySelector('label');
      if (label && labelFor[input.dataset.field]) label.htmlFor = labelFor[input.dataset.field];
    });
    if (remove) remove.setAttribute('aria-label', `Quitar concepto ${index + 1}`);
  });
}

function renderItems(items) {
  const box = $('invoice-items');
  if (!box) return;
  const list = Array.isArray(items) && items.length ? items : [blankItem()];
  box.innerHTML = list.map((item, index) => itemRowHtml(item, index)).join('');
  reindexItemRows();
  updateLineTotals();
  renderPreview();
}

function readRawItems() {
  return Array.from(document.querySelectorAll('#invoice-items [data-item]')).map(row => ({
    description: (row.querySelector('[data-field="description"]')?.value || '').trim(),
    quantityRaw: (row.querySelector('[data-field="quantity"]')?.value || '').trim(),
    priceRaw: (row.querySelector('[data-field="unit_price"]')?.value || '').trim()
  }));
}

function readDraft() {
  const items = [];
  readRawItems().forEach(raw => {
    const quantity = raw.quantityRaw === '' ? NaN : parseDecimal(raw.quantityRaw, NaN);
    const price = raw.priceRaw === '' ? 0 : parseDecimal(raw.priceRaw, NaN);
    const untouched = !raw.description && (raw.quantityRaw === '' || quantity === 1) && (raw.priceRaw === '' || price === 0);
    if (untouched) return;
    items.push({ description: raw.description, quantity, unit_price: price });
  });

  const subtotal = round2(items.reduce((sum, item) => {
    const quantity = Number.isFinite(item.quantity) ? item.quantity : 0;
    const price = Number.isFinite(item.unit_price) ? item.unit_price : 0;
    return sum + round2(quantity * price);
  }, 0));

  const discountType = $('inv-discount-type')?.value === 'amount' ? 'amount' : 'percent';
  const discountRaw = parseDecimal($('inv-discount')?.value, 0);
  const taxRateRaw = parseDecimal($('inv-tax-rate')?.value, 0);
  let discount = 0;
  if (Number.isFinite(discountRaw) && discountRaw >= 0) {
    if (discountType === 'percent') {
      if (discountRaw <= 100) discount = round2(subtotal * discountRaw / 100);
    } else {
      discount = round2(Math.min(discountRaw, subtotal));
    }
  }
  const taxRate = Number.isFinite(taxRateRaw) ? Math.min(100, Math.max(0, taxRateRaw)) : 0;
  const taxable = round2(Math.max(0, subtotal - discount));
  const tax = round2(taxable * taxRate / 100);
  const total = round2(taxable + tax);

  return {
    number: ($('inv-number')?.value || '').trim(),
    issued_at: $('inv-issued')?.value || '',
    due_at: $('inv-due')?.value || '',
    status: STATUS_LABELS[$('inv-status')?.value] ? $('inv-status').value : 'emitida',
    client_name: ($('inv-client-name')?.value || '').trim(),
    client_doc: ($('inv-client-doc')?.value || '').trim(),
    client_email: ($('inv-client-email')?.value || '').trim(),
    client_phone: ($('inv-client-phone')?.value || '').trim(),
    client_address: ($('inv-client-address')?.value || '').trim(),
    notes: ($('inv-notes')?.value || '').trim(),
    items,
    subtotal,
    discountType,
    discountRaw,
    discount,
    taxRateRaw,
    taxRate,
    tax,
    total
  };
}

function validISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const date = isoDateObject(value);
  if (!date) return false;
  return date.toISOString().slice(0, 10) === value;
}

function validateDraft(draft) {
  if (!draft.number) return 'Indicá el número de factura.';
  if (draft.number.length > 40) return 'El número de factura no puede superar los 40 caracteres.';
  if (!validISODate(draft.issued_at)) return 'Elegí una fecha de emisión válida.';
  if (draft.due_at && !validISODate(draft.due_at)) return 'Revisá la fecha de vencimiento.';
  if (draft.due_at && draft.due_at < draft.issued_at) return 'El vencimiento no puede ser anterior a la fecha de emisión.';
  if (draft.client_name.length < 2) return 'Completá el nombre o la razón social del cliente (mínimo 2 caracteres).';
  if (draft.client_name.length > 120) return 'El nombre del cliente no puede superar los 120 caracteres.';
  if (draft.client_doc.length > 30) return 'El CUIT o DNI no puede superar los 30 caracteres.';
  if (draft.client_phone.length > 40) return 'El teléfono no puede superar los 40 caracteres.';
  if (draft.client_email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(draft.client_email)) return 'Revisá el email del cliente o dejalo vacío.';
  if (draft.client_email.length > 120) return 'El email no puede superar los 120 caracteres.';
  if (draft.client_address.length > 160) return 'La dirección no puede superar los 160 caracteres.';
  if (!draft.items.length) return 'Agregá al menos un concepto a la factura.';
  if (draft.items.length > 100) return 'La factura admite hasta 100 conceptos.';
  for (let i = 0; i < draft.items.length; i += 1) {
    const item = draft.items[i];
    if (!item.description) return `Completá la descripción del concepto ${i + 1}.`;
    if (item.description.length > 120) return `La descripción del concepto ${i + 1} no puede superar los 120 caracteres.`;
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) return `La cantidad del concepto ${i + 1} tiene que ser mayor que 0.`;
    if (!Number.isFinite(item.unit_price) || item.unit_price < 0) return `El precio del concepto ${i + 1} tiene que ser 0 o mayor.`;
  }
  if (draft.discountType === 'percent') {
    if (!Number.isFinite(draft.discountRaw) || draft.discountRaw < 0 || draft.discountRaw > 100) return 'El descuento porcentual tiene que estar entre 0 y 100.';
  } else {
    if (!Number.isFinite(draft.discountRaw) || draft.discountRaw < 0) return 'El descuento tiene que ser 0 o mayor.';
    if (draft.discountRaw > draft.subtotal) return 'El descuento no puede superar el subtotal.';
  }
  if (!Number.isFinite(draft.taxRateRaw) || draft.taxRateRaw < 0 || draft.taxRateRaw > 100) return 'El IVA tiene que estar entre 0 y 100.';
  if (draft.notes.length > 600) return 'Las notas no pueden superar los 600 caracteres.';
  return '';
}

function updateLineTotals() {
  document.querySelectorAll('#invoice-items [data-item]').forEach(row => {
    const quantity = parseDecimal(row.querySelector('[data-field="quantity"]')?.value, 0);
    const price = parseDecimal(row.querySelector('[data-field="unit_price"]')?.value, 0);
    const total = round2((Number.isFinite(quantity) ? quantity : 0) * (Number.isFinite(price) ? price : 0));
    const node = row.querySelector('[data-line-total]');
    if (node) node.textContent = moneyText(total);
  });
}

function issuerBlockHtml() {
  const issuer = currentIssuer || {};
  const lines = [];
  if (issuer.address) lines.push(esc(issuer.address));
  if (issuer.phone) lines.push(`Tel. ${esc(issuer.phone)}`);
  if (issuer.whatsapp && issuer.whatsapp !== issuer.phone) lines.push(`WhatsApp ${esc(issuer.whatsapp)}`);
  if (issuer.email) lines.push(esc(issuer.email));
  return lines.map(line => `<p>${line}</p>`).join('');
}

function brandHtml() {
  const name = String(SITE_NAME || 'AlbusTech');
  const suffix = 'Tech';
  if (name.length > suffix.length && name.slice(-suffix.length) === suffix) {
    return `${esc(name.slice(0, -suffix.length))}<span>${esc(suffix)}</span>`;
  }
  return esc(name);
}

function clientBlockHtml(draft) {
  const lines = [];
  if (draft.client_doc) lines.push(`CUIT / DNI: ${esc(draft.client_doc)}`);
  if (draft.client_email) lines.push(esc(draft.client_email));
  if (draft.client_phone) lines.push(`Tel. ${esc(draft.client_phone)}`);
  if (draft.client_address) lines.push(esc(draft.client_address));
  return lines.map(line => `<p>${line}</p>`).join('');
}

function buildSheetHtml(draft) {
  const status = STATUS_LABELS[draft.status] ? draft.status : 'emitida';
  const items = draft.items || [];
  const rows = items.length
    ? items.map(item => {
        const quantity = Number.isFinite(item.quantity) ? item.quantity : 0;
        const price = Number.isFinite(item.unit_price) ? item.unit_price : 0;
        const lineTotal = round2(quantity * price);
        return `<tr>
          <td>${esc(item.description || 'Concepto sin descripción')}</td>
          <td>${esc(quantityText(quantity))}</td>
          <td>${esc(moneyText(price))}</td>
          <td>${esc(moneyText(lineTotal))}</td>
        </tr>`;
      }).join('')
    : '<tr class="invoice-sheet__empty-row"><td colspan="4">Agregá conceptos para ver el detalle de la factura.</td></tr>';

  const totalsRows = [
    `<div><dt>Subtotal</dt><dd>${esc(moneyText(draft.subtotal))}</dd></div>`
  ];
  if (draft.discount > 0) {
    const label = draft.discountType === 'percent'
      ? `Descuento (${esc(rateText(draft.discountRaw))}%)`
      : 'Descuento';
    totalsRows.push(`<div><dt>${label}</dt><dd>${esc(moneyText(-draft.discount))}</dd></div>`);
  }
  if (draft.taxRate > 0) {
    totalsRows.push(`<div><dt>IVA (${esc(rateText(draft.taxRate))}%)</dt><dd>${esc(moneyText(draft.tax))}</dd></div>`);
  }
  totalsRows.push(`<div class="is-total"><dt>Total</dt><dd>${esc(moneyText(draft.total))}</dd></div>`);

  const issuerContact = [currentIssuer && currentIssuer.email, currentIssuer && (currentIssuer.phone || currentIssuer.whatsapp)]
    .filter(Boolean)
    .map(esc)
    .join(' · ');

  return `<article class="invoice-sheet is-${esc(status)}" aria-label="Vista previa de la factura ${esc(draft.number || 'sin número')}">
    <header class="invoice-sheet__header">
      <div class="invoice-sheet__brand">
        <p class="invoice-sheet__name">${brandHtml()}</p>
        <p class="invoice-sheet__tag">Servicio técnico</p>
      </div>
      <div class="invoice-sheet__id">
        <p class="invoice-sheet__doc">Factura</p>
        <p class="invoice-sheet__number">${esc(draft.number || 'Sin número')}</p>
        <span class="invoice-sheet__status is-${esc(status)}">${esc(STATUS_LABELS[status])}</span>
      </div>
    </header>

    <div class="invoice-sheet__meta">
      <div class="invoice-sheet__block">
        <p class="invoice-sheet__label">Emisor</p>
        <strong>${esc(SITE_NAME)}</strong>
        ${issuerBlockHtml()}
      </div>
      <div class="invoice-sheet__block">
        <p class="invoice-sheet__label">Facturar a</p>
        <strong>${esc(draft.client_name || 'Cliente sin definir')}</strong>
        ${clientBlockHtml(draft)}
      </div>
      <div class="invoice-sheet__dates">
        <div>
          <span>Emisión</span>
          <strong>${esc(formatDate(draft.issued_at) || 'Sin fecha')}</strong>
        </div>
        <div>
          <span>Vencimiento</span>
          <strong>${esc(formatDate(draft.due_at) || 'Sin vencimiento')}</strong>
        </div>
      </div>
    </div>

    <table class="invoice-sheet__table">
      <thead>
        <tr>
          <th scope="col">Descripción</th>
          <th scope="col">Cant.</th>
          <th scope="col">Precio unit.</th>
          <th scope="col">Importe</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>

    <div class="invoice-sheet__bottom">
      <div class="invoice-sheet__notes">
        ${draft.notes ? `<p class="invoice-sheet__label">Notas y forma de pago</p><p>${esc(draft.notes)}</p>` : ''}
      </div>
      <dl class="invoice-sheet__totals">
        ${totalsRows.join('')}
      </dl>
    </div>

    <div class="invoice-sheet__foot">
      <span>Gracias por confiar en ${esc(SITE_NAME)}.</span>
      ${issuerContact ? `<span>${issuerContact}</span>` : ''}
    </div>
  </article>`;
}

function updateDiscountUI(draft) {
  const isPercent = draft.discountType === 'percent';
  const label = $('inv-discount-label');
  const input = $('inv-discount');
  const hint = $('inv-discount-hint');
  if (label) label.textContent = isPercent ? 'Descuento (%)' : 'Descuento ($)';
  if (input) {
    if (isPercent) input.max = '100';
    else input.removeAttribute('max');
  }
  if (!hint) return;
  if (!isPercent) {
    hint.textContent = 'Se resta directamente del subtotal.';
    return;
  }
  const pct = draft.discountRaw;
  if (!Number.isFinite(pct) || pct < 0) {
    hint.textContent = 'Ingresá un porcentaje entre 0 y 100.';
  } else if (pct > 100) {
    hint.textContent = 'El porcentaje tiene que estar entre 0 y 100.';
  } else if (pct > 0 && draft.subtotal > 0) {
    hint.textContent = `${rateText(pct)}% de ${moneyText(draft.subtotal)} = ${moneyText(draft.discount)}.`;
  } else {
    hint.textContent = 'Se calcula sobre el subtotal de los conceptos.';
  }
}

function renderPreview() {
  const stage = $('invoice-preview');
  if (!stage) return;
  const draft = readDraft();
  stage.innerHTML = buildSheetHtml(draft);
  updateDiscountUI(draft);
}

function markDirty() {
  formDirty = true;
  const state = $('invoice-preview-state');
  if (state) {
    state.textContent = editingId ? 'Cambios sin guardar' : 'Sin guardar';
    state.classList.remove('is-saved');
  }
}

function updateEditorMode() {
  const editing = Boolean(editingId);
  const title = $('invoice-editor-title');
  const kicker = $('invoice-editor-kicker');
  const duplicate = $('inv-duplicate');
  const remove = $('inv-delete');
  const save = $('inv-save');
  const state = $('invoice-preview-state');
  if (title) title.textContent = editing ? 'Editar factura' : 'Nueva factura';
  if (kicker) kicker.textContent = editing ? 'Factura guardada' : 'Comprobante para clientes';
  if (duplicate) duplicate.hidden = !editing;
  if (remove) remove.hidden = !editing;
  if (save && !saving) save.textContent = editing ? 'Guardar cambios' : 'Guardar factura';
  if (state) {
    state.textContent = editing ? 'Guardada' : 'Sin guardar';
    state.classList.toggle('is-saved', editing);
  }
}

function setFormFromInvoice(data) {
  $('inv-id').value = data.id || '';
  $('inv-number').value = data.number || '';
  $('inv-status').value = STATUS_LABELS[data.status] ? data.status : 'emitida';
  $('inv-issued').value = data.issued_at || todayISO();
  $('inv-due').value = data.due_at || '';
  $('inv-client-name').value = data.client_name || '';
  $('inv-client-doc').value = data.client_doc || '';
  $('inv-client-phone').value = data.client_phone || '';
  $('inv-client-email').value = data.client_email || '';
  $('inv-client-address').value = data.client_address || '';
  $('inv-discount-type').value = data.discount_type === 'percent' ? 'percent' : 'amount';
  $('inv-discount').value = inputNumber(data.discount_value !== undefined && data.discount_value !== null ? data.discount_value : data.discount);
  $('inv-tax-rate').value = inputNumber(data.tax_rate);
  $('inv-notes').value = data.notes || '';
  const items = Array.isArray(data.items) && data.items.length
    ? data.items.map(item => ({
        description: String(item.description || ''),
        quantity: inputNumber(item.quantity === 0 ? 0 : item.quantity),
        unit_price: item.unit_price === 0 || item.unit_price === '0' ? '0' : String(item.unit_price ?? '')
      }))
    : [blankItem()];
  renderItems(items);
  syncClientPickerForInvoice(data);
  showFormError('');
}

function syncClientPickerForInvoice(invoice) {
  const pick = $('inv-client-pick');
  if (!pick) return;
  let index = -1;
  if (invoice && invoice.client_id) {
    index = sources.findIndex(source => source.loyaltyId === invoice.client_id);
  }
  if (index < 0 && invoice && invoice.client_name) {
    const name = String(invoice.client_name).trim().toLowerCase();
    index = sources.findIndex(source => source.name.toLowerCase() === name);
  }
  pick.value = index >= 0 ? String(index) : '';
}

function nextInvoiceNumber() {
  let max = 0;
  let prefix = 'FAC-';
  let width = 4;
  invoices.forEach(invoice => {
    const match = String(invoice.number || '').trim().match(/^(.*?)(\d+)$/);
    if (!match) return;
    const value = Number(match[2]);
    if (!Number.isFinite(value)) return;
    if (value > max) {
      max = value;
      prefix = match[1] || 'FAC-';
      width = Math.max(4, match[2].length);
    }
  });
  return `${prefix}${String(max + 1).padStart(width, '0')}`;
}

function initNewInvoice() {
  editingId = null;
  linkedClientId = null;
  formDirty = false;
  currentIssuer = contactSnapshot();
  setFormFromInvoice({
    id: '',
    number: nextInvoiceNumber(),
    status: 'emitida',
    issued_at: todayISO(),
    due_at: '',
    client_id: null,
    client_name: '',
    client_doc: '',
    client_phone: '',
    client_email: '',
    client_address: '',
    items: [blankItem()],
    discount: 0,
    discount_type: 'percent',
    discount_value: 0,
    tax_rate: 0,
    notes: ''
  });
  updateEditorMode();
  renderHistory();
  setSaveStatus('Completá los datos y guardá la factura.');
}

function loadInvoice(id) {
  const invoice = invoices.find(item => item.id === id);
  if (!invoice) return;
  editingId = invoice.id;
  linkedClientId = invoice.client_id || null;
  formDirty = false;
  currentIssuer = hasIssuer(invoice.issuer) ? invoice.issuer : contactSnapshot();
  setFormFromInvoice(invoice);
  updateEditorMode();
  renderHistory();
  setSaveStatus(`Editando ${invoice.number}.`);
  const split = document.querySelector('#panel-invoices .admin-split');
  if (split) {
    const motion = document.documentElement.dataset.motion === 'full';
    split.scrollIntoView({ behavior: motion ? 'smooth' : 'auto', block: 'start' });
  }
}

function onClientPickChange() {
  const pick = $('inv-client-pick');
  if (!pick) return;
  if (!pick.value) {
    linkedClientId = null;
    $('inv-client-name').value = '';
    $('inv-client-doc').value = '';
    $('inv-client-phone').value = '';
    $('inv-client-email').value = '';
    $('inv-client-address').value = '';
  } else {
    const source = sources[Number(pick.value)];
    if (!source) return;
    linkedClientId = source.loyaltyId || null;
    $('inv-client-name').value = source.name || '';
    $('inv-client-phone').value = source.phone || '';
    $('inv-client-email').value = source.email || '';
    $('inv-client-doc').value = '';
    $('inv-client-address').value = '';
  }
  showFormError('');
  markDirty();
  renderPreview();
}

function addItemRow(item, replaceSingleBlank = true) {
  const box = $('invoice-items');
  if (!box) return;
  const rows = Array.from(box.querySelectorAll('[data-item]'));
  if (replaceSingleBlank && rows.length === 1) {
    const qtyInput = rows[0].querySelector('[data-field="quantity"]');
    const priceInput = rows[0].querySelector('[data-field="unit_price"]');
    const descInput = rows[0].querySelector('[data-field="description"]');
    const qty = parseDecimal(qtyInput?.value, 1);
    const price = parseDecimal(priceInput?.value, 0);
    const blank = !(descInput?.value || '').trim() && (qty === 1) && (price === 0);
    if (blank) {
      box.innerHTML = itemRowHtml(item, 0);
      reindexItemRows();
      updateLineTotals();
      renderPreview();
      return;
    }
  }
  const wrapper = document.createElement('div');
  wrapper.innerHTML = itemRowHtml(item, rows.length);
  const row = wrapper.firstElementChild;
  if (row) box.appendChild(row);
  reindexItemRows();
  updateLineTotals();
  renderPreview();
}

function onAddItem() {
  addItemRow(blankItem(), true);
  markDirty();
  showFormError('');
  const rows = document.querySelectorAll('#invoice-items [data-item]');
  const last = rows[rows.length - 1];
  const input = last && last.querySelector('[data-field="description"]');
  if (input) input.focus();
}

function onAddService() {
  const pick = $('inv-add-service');
  if (!pick || !pick.value) return;
  const service = services.find(item => item.id === pick.value);
  pick.value = '';
  if (!service) return;
  addItemRow({ description: service.name, quantity: 1, unit_price: servicePrice(service) }, true);
  markDirty();
  showFormError('');
  renderPreview();
}

function onRemoveItem(event) {
  const button = event.target.closest && event.target.closest('[data-remove-item]');
  if (!button) return;
  const row = button.closest('[data-item]');
  if (!row) return;
  const box = $('invoice-items');
  if (!box) return;
  const rows = Array.from(box.querySelectorAll('[data-item]'));
  if (rows.length <= 1) {
    row.querySelectorAll('input').forEach(input => {
      if (input.dataset.field === 'quantity') input.value = '1';
      else if (input.dataset.field === 'unit_price') input.value = '';
      else input.value = '';
    });
  } else {
    row.remove();
  }
  reindexItemRows();
  markDirty();
  showFormError('');
  updateLineTotals();
  renderPreview();
}

/* ------------------------------------------------------------------ */
/* Guardar, duplicar, eliminar                                         */
/* ------------------------------------------------------------------ */

function setSaving(flag) {
  saving = flag;
  const button = $('inv-save');
  if (!button) return;
  button.disabled = flag;
  button.textContent = flag ? 'Guardando...' : (editingId ? 'Guardar cambios' : 'Guardar factura');
  const newButton = $('inv-new');
  if (newButton) newButton.disabled = flag;
  const duplicate = $('inv-duplicate');
  if (duplicate) duplicate.disabled = flag;
  const remove = $('inv-delete');
  if (remove) remove.disabled = flag;
}

function invoicePayload(draft) {
  return {
    number: draft.number,
    issued_at: draft.issued_at,
    due_at: draft.due_at || null,
    status: draft.status,
    client_id: linkedClientId || null,
    client_name: draft.client_name,
    client_doc: draft.client_doc,
    client_email: draft.client_email,
    client_phone: draft.client_phone,
    client_address: draft.client_address,
    items: draft.items.map(item => ({
      description: item.description,
      quantity: Number(item.quantity),
      unit_price: round2(item.unit_price)
    })),
    discount: round2(draft.discount),
    discount_type: draft.discountType,
    discount_value: round2(draft.discountRaw),
    tax_rate: round2(draft.taxRate),
    subtotal: round2(draft.subtotal),
    total: round2(draft.total),
    notes: draft.notes,
    issuer: currentIssuer || {}
  };
}

async function onSave(event) {
  event.preventDefault();
  if (saving) return;
  showFormError('');
  const draft = readDraft();
  const error = validateDraft(draft);
  if (error) {
    showFormError(error);
    const box = $('invoice-error');
    if (box) box.scrollIntoView({ block: 'nearest' });
    return;
  }

  const wasEditing = Boolean(editingId);
  setSaving(true);
  try {
    const payload = invoicePayload(draft);
    const rows = wasEditing
      ? await api(`invoices?id=eq.${encodeURIComponent(editingId)}`, {
          method: 'PATCH',
          prefer: 'return=representation',
          body: payload
        })
      : await api('invoices', {
          method: 'POST',
          prefer: 'return=representation',
          body: payload
        });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) throw new Error('No recibimos la factura guardada.');
    const saved = normalizeInvoice(row);
    const index = invoices.findIndex(item => item.id === saved.id);
    if (index >= 0) invoices[index] = saved;
    else invoices.unshift(saved);
    editingId = saved.id;
    linkedClientId = saved.client_id || null;
    formDirty = false;
    currentIssuer = hasIssuer(saved.issuer) ? saved.issuer : currentIssuer;
    buildSources();
    renderClientOptions();
    syncClientPickerForInvoice(saved);
    updateEditorMode();
    renderHistory();
    renderPreview();
    const time = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    setSaveStatus(wasEditing ? `Cambios guardados a las ${time}.` : `Factura guardada a las ${time}.`);
    toast(wasEditing ? 'Factura actualizada.' : 'Factura guardada.');
  } catch (error) {
    showFormError(`No se pudo guardar la factura: ${error.message}`);
    toast('No se pudo guardar la factura.');
  } finally {
    setSaving(false);
  }
}

async function onDuplicate() {
  if (!editingId || saving) return;
  const draft = readDraft();
  const original = invoices.find(item => item.id === editingId);
  if (!original) return;
  editingId = null;
  linkedClientId = original.client_id || null;
  formDirty = true;
  currentIssuer = hasIssuer(original.issuer) ? original.issuer : contactSnapshot();
  setFormFromInvoice({
    id: '',
    number: nextInvoiceNumber(),
    status: 'emitida',
    issued_at: todayISO(),
    due_at: '',
    client_id: original.client_id || null,
    client_name: draft.client_name,
    client_doc: draft.client_doc,
    client_phone: draft.client_phone,
    client_email: draft.client_email,
    client_address: draft.client_address,
    items: draft.items.length ? draft.items : [blankItem()],
    discount: draft.discount,
    discount_type: draft.discountType,
    discount_value: draft.discountRaw,
    tax_rate: draft.taxRateRaw,
    notes: draft.notes
  });
  updateEditorMode();
  markDirty();
  renderHistory();
  setSaveStatus('Copia lista. Guardala para crear una factura nueva.');
  toast('Factura duplicada como borrador.');
}

async function onDelete() {
  if (!editingId || saving) return;
  const invoice = invoices.find(item => item.id === editingId);
  if (!invoice) return;
  const ok = await askConfirm(
    `¿Eliminar la factura ${invoice.number}?`,
    'Se borra del historial y no se puede recuperar.',
    'Eliminar'
  );
  if (!ok) return;
  setSaving(true);
  try {
    await api(`invoices?id=eq.${encodeURIComponent(editingId)}`, {
      method: 'DELETE',
      prefer: 'return=minimal'
    });
    invoices = invoices.filter(item => item.id !== invoice.id);
    initNewInvoice();
    renderClientOptions();
    renderPreview();
    setSaveStatus('Factura eliminada.');
    toast('Factura eliminada.');
  } catch (error) {
    showFormError(`No se pudo eliminar la factura: ${error.message}`);
    toast('No se pudo eliminar la factura.');
  } finally {
    setSaving(false);
  }
}

async function onNewInvoice() {
  if (saving) return;
  if (formDirty) {
    const ok = await askConfirm(
      '¿Empezar una factura nueva?',
      'Se van a descartar los cambios que no guardaste en la factura actual.',
      'Descartar y crear'
    );
    if (!ok) return;
  }
  initNewInvoice();
  toast('Factura nueva lista para completar.');
}

/* ------------------------------------------------------------------ */
/* Historial                                                           */
/* ------------------------------------------------------------------ */

function getFilteredInvoices() {
  const search = ($('invoice-history-search')?.value || '').trim().toLowerCase();
  const status = $('invoice-history-status')?.value || 'todas';
  return invoices
    .filter(invoice => status === 'todas' || invoice.status === status)
    .filter(invoice => {
      if (!search) return true;
      const haystack = [invoice.number, invoice.client_name, invoice.client_email, invoice.client_phone]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(search);
    })
    .sort((a, b) => {
      const left = `${a.issued_at || ''} ${a.created_at || ''}`;
      const right = `${b.issued_at || ''} ${b.created_at || ''}`;
      return right.localeCompare(left);
    });
}

function renderHistory() {
  const list = $('invoices-history-list');
  const empty = $('invoices-history-empty');
  const emptyTitle = $('invoices-history-empty-title');
  const emptyText = $('invoices-history-empty-text');
  const state = $('invoices-history-state');
  const count = $('invoice-history-count');
  if (!list) return;

  const filtered = getFilteredInvoices();
  list.innerHTML = '';

  if (count) {
    if (filtered.length === invoices.length) {
      count.textContent = `${String(invoices.length).padStart(2, '0')} ${invoices.length === 1 ? 'factura' : 'facturas'}`;
    } else {
      count.textContent = `${String(filtered.length).padStart(2, '0')} de ${String(invoices.length).padStart(2, '0')}`;
    }
  }

  if (!loaded) {
    if (empty) empty.hidden = true;
    if (state) state.hidden = false;
    return;
  }

  if (state) {
    state.hidden = true;
    state.textContent = '';
  }

  if (!filtered.length) {
    if (empty) empty.hidden = false;
    if (emptyTitle) {
      emptyTitle.textContent = invoices.length ? 'No encontramos facturas con ese filtro' : 'Todavía no hay facturas';
    }
    if (emptyText) {
      emptyText.textContent = invoices.length
        ? 'Probá con otro número, cliente o estado.'
        : 'Armá la primera factura con el formulario de arriba y guardala para verla acá.';
    }
    return;
  }

  if (empty) empty.hidden = true;
  const fragment = document.createDocumentFragment();
  filtered.forEach(invoice => {
    const status = STATUS_LABELS[invoice.status] ? invoice.status : 'emitida';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `invoice-history-card${invoice.id === editingId ? ' is-selected' : ''}`;
    button.dataset.invoiceId = invoice.id;
    button.setAttribute('aria-pressed', String(invoice.id === editingId));
    button.setAttribute('aria-label', `Abrir factura ${invoice.number} de ${invoice.client_name}, ${STATUS_LABELS[status]}, ${moneyText(invoice.total)}`);
    button.innerHTML = `
      <span class="invoice-history-card__head">
        <span class="invoice-history-card__number">${esc(invoice.number)}</span>
        <span class="invoice-status invoice-status--${esc(status)}">${esc(STATUS_LABELS[status])}</span>
      </span>
      <span class="invoice-history-card__client">${esc(invoice.client_name)}</span>
      <span class="invoice-history-card__meta">
        <span>${esc(formatDate(invoice.issued_at) || 'Sin fecha')}</span>
        <span class="invoice-history-card__total">${esc(moneyText(invoice.total))}</span>
      </span>`;
    fragment.appendChild(button);
  });
  list.appendChild(fragment);
}

async function onHistoryClick(event) {
  const button = event.target.closest && event.target.closest('[data-invoice-id]');
  if (!button) return;
  const id = button.dataset.invoiceId;
  if (id === editingId) return;
  if (formDirty) {
    const ok = await askConfirm(
      '¿Abrir otra factura?',
      'Se van a descartar los cambios sin guardar de la factura actual.',
      'Descartar cambios'
    );
    if (!ok) return;
  }
  loadInvoice(id);
}

/* ------------------------------------------------------------------ */
/* Descarga en PDF (diálogo de impresión del navegador)                */
/* ------------------------------------------------------------------ */

function buildPrintDocument(draft, sheetHtml) {
  const base = document.baseURI;
  const styles = new URL('assets/styles.css?v=4', base).href;
  const invoiceStyles = new URL('assets/invoice.css?v=2', base).href;
  const title = `Factura ${draft.number} - ${draft.client_name}`;
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<base href="${esc(base)}">
<link rel="stylesheet" href="${esc(styles)}">
<link rel="stylesheet" href="${esc(invoiceStyles)}">
<style>
  @page { size: A4; margin: 10mm; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html { font-size: 17px; }
  html, body { margin: 0; padding: 0; background: #ffffff; }
  body { background: #ffffff !important; }
  .invoice-sheet {
    max-width: none;
    width: auto;
    margin: 0;
    padding: 9mm 9mm 8mm;
    border: 1px solid #d5e3e9;
    border-top: 6px solid #0e7490;
    box-shadow: none;
    font-size: 15px;
    line-height: 1.5;
  }
  .invoice-sheet.is-one-page {
    display: flex;
    flex-direction: column;
    min-height: 276mm;
  }
  .invoice-sheet.is-one-page .invoice-sheet__foot { margin-top: auto; }
  .invoice-sheet__header { padding-bottom: 1.05rem; }
  .invoice-sheet__name { font-size: 1.9rem; }
  .invoice-sheet__meta { padding: 1.05rem 0; gap: 1.15rem; }
  .invoice-sheet__table { margin-top: 1.05rem; }
  .invoice-sheet__table th:nth-child(2) { width: 3.15rem; }
  .invoice-sheet__table th:nth-child(3) { width: 6rem; }
  .invoice-sheet__table th:nth-child(4) { width: 4.4rem; }
  .invoice-sheet__table thead { display: table-header-group; }
  .invoice-sheet__table tr { break-inside: avoid; }
  .invoice-sheet__table th { padding: .5rem .55rem; }
  .invoice-sheet__table td { padding: .58rem .55rem; }
  .invoice-sheet__bottom { margin-top: 1.05rem; }
  .invoice-sheet__notes, .invoice-sheet__totals { break-inside: avoid; }
  .invoice-sheet__totals { width: min(320px, 100%); padding: .8rem .95rem; }
  .invoice-sheet__foot { margin-top: 1.25rem; padding-top: .75rem; break-inside: avoid; }
</style>
</head>
<body>${sheetHtml}</body>
</html>`;
}

function fitPrintSheet(win) {
  const doc = win && win.document;
  if (!doc || !doc.documentElement) return;
  const sheet = doc.querySelector('.invoice-sheet');
  if (!sheet) return;
  const root = doc.documentElement;
  const pxPerMm = 96 / 25.4;
  const targetPx = 276 * pxPerMm;
  const baseRoot = 17;
  const maxRoot = 23.5;
  root.style.fontSize = `${baseRoot}px`;
  sheet.classList.remove('is-one-page');
  const natural = sheet.getBoundingClientRect().height;
  if (!natural || natural > targetPx) return;
  let size = Math.min(maxRoot, baseRoot * (targetPx / natural));
  root.style.fontSize = `${size}px`;
  if (sheet.getBoundingClientRect().height > targetPx) {
    let low = baseRoot;
    let high = size;
    for (let step = 0; step < 7; step += 1) {
      const mid = (low + high) / 2;
      root.style.fontSize = `${mid}px`;
      if (sheet.getBoundingClientRect().height <= targetPx) low = mid;
      else high = mid;
    }
    size = low;
  }
  root.style.fontSize = `${Math.floor(size * 10) / 10}px`;
  if (sheet.getBoundingClientRect().height <= targetPx) sheet.classList.add('is-one-page');
}

function onDownloadPdf() {
  showFormError('');
  const draft = readDraft();
  const error = validateDraft(draft);
  if (error) {
    showFormError(error);
    const box = $('invoice-error');
    if (box) box.scrollIntoView({ block: 'nearest' });
    toast('Revisá la factura antes de descargarla.');
    return;
  }

  const html = buildPrintDocument(draft, buildSheetHtml(draft));
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.setAttribute('scrolling', 'no');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:190mm;height:277mm;border:0;opacity:0;pointer-events:none;overflow:hidden;';
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    frame.remove();
  };
  frame.addEventListener('load', () => {
    const win = frame.contentWindow;
    if (!win) {
      cleanup();
      toast('No pudimos abrir la vista de impresión.');
      return;
    }
    const trigger = () => {
      try {
        try { fitPrintSheet(win); } catch (fitError) { /* conserva el layout base */ }
        win.addEventListener('afterprint', () => setTimeout(cleanup, 60), { once: true });
        win.focus();
        win.print();
        setTimeout(cleanup, 60000);
      } catch (error) {
        cleanup();
        toast('No pudimos abrir el diálogo de impresión.');
      }
    };
    const fonts = win.document && win.document.fonts;
    if (fonts && fonts.ready) {
      fonts.ready.then(() => setTimeout(trigger, 80)).catch(() => setTimeout(trigger, 120));
    } else {
      setTimeout(trigger, 120);
    }
  }, { once: true });
  frame.srcdoc = html;
  document.body.appendChild(frame);
  toast('Se abrió el diálogo de impresión. Elegí «Guardar como PDF».');
}

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

function onFormInput(event) {
  if (event.target && event.target.id === 'inv-client-name') {
    linkedClientId = null;
    const pick = $('inv-client-pick');
    if (pick) pick.value = '';
  }
  if (event.target && event.target.closest && event.target.closest('#invoice-items')) {
    updateLineTotals();
  }
  showFormError('');
  markDirty();
  renderPreview();
}

function onFormChange(event) {
  if (event.target && event.target.id === 'inv-client-pick') return;
  updateLineTotals();
  showFormError('');
  markDirty();
  renderPreview();
}

function wire() {
  const form = $('invoice-form');
  if (form) {
    form.addEventListener('submit', onSave);
    form.addEventListener('input', onFormInput);
    form.addEventListener('change', onFormChange);
  }

  const clientPick = $('inv-client-pick');
  if (clientPick) clientPick.addEventListener('change', onClientPickChange);

  const items = $('invoice-items');
  if (items) items.addEventListener('click', onRemoveItem);

  const addItem = $('inv-add-item');
  if (addItem) addItem.addEventListener('click', onAddItem);

  const addService = $('inv-add-service');
  if (addService) addService.addEventListener('change', onAddService);

  const newButton = $('inv-new');
  if (newButton) newButton.addEventListener('click', onNewInvoice);

  const duplicate = $('inv-duplicate');
  if (duplicate) duplicate.addEventListener('click', onDuplicate);

  const remove = $('inv-delete');
  if (remove) remove.addEventListener('click', onDelete);

  const download = $('inv-download');
  if (download) download.addEventListener('click', onDownloadPdf);

  const retry = $('invoices-retry');
  if (retry) retry.addEventListener('click', loadData);

  const tiersRetry = $('invoices-tiers-retry');
  if (tiersRetry) tiersRetry.addEventListener('click', loadData);

  const historyList = $('invoices-history-list');
  if (historyList) historyList.addEventListener('click', onHistoryClick);

  const search = $('invoice-history-search');
  if (search) search.addEventListener('input', renderHistory);

  const status = $('invoice-history-status');
  if (status) status.addEventListener('change', renderHistory);

  document.addEventListener('alubstech:panel-ready', loadData);
  document.addEventListener('click', event => {
    const tab = event.target.closest && event.target.closest('#tab-invoices');
    if (tab && !loaded) loadData();
  });

  const panel = $('panel-view');
  if (panel && !panel.hidden && !loaded) loadData();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
else wire();
