import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const SESSION_KEY = 'alubstech-admin-session';
const $ = (id) => document.getElementById(id);

let services = [];
let pricing = new Map();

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
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function num(value, fallback = 0) {
  const parsed = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : fallback;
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

function toast(message) {
  const node = $('toast');
  if (!node) { console.log(message); return; }
  node.textContent = message;
  node.hidden = false;
  clearTimeout(node._timer);
  node._timer = setTimeout(() => { node.hidden = true; }, 3400);
}

function showLoadError(message) {
  const box = $('costs-load-error');
  const text = $('costs-load-error-text');
  if (text) text.textContent = message;
  else if (box) box.textContent = message;
  if (box) box.hidden = false;
}

/* ------------------------------------------------------------------ */
/* Datos                                                               */
/* ------------------------------------------------------------------ */

function getPricingForService(service) {
  const row = pricing.get(service.id);
  if (row) {
    return { price: Math.max(0, num(row.price)), cost: Math.max(0, num(row.cost)) };
  }
  return { price: parseMoneyText(service.price_note), cost: 0 };
}

async function loadCosts() {
  try {
    const [loadedServices, loadedPricing] = await Promise.all([
      api('services?select=id,slug,name,duration_min,price_note,active,sort_order&order=sort_order.asc'),
      api('service_pricing?select=service_id,price,cost')
    ]);
    services = Array.isArray(loadedServices) ? loadedServices : [];
    pricing = new Map((Array.isArray(loadedPricing) ? loadedPricing : []).map(row => [row.service_id, row]));
    const box = $('costs-load-error');
    if (box) box.hidden = true;
    renderCosts();
    populateCalculatorServices();
    updateCalculatorFromService();
  } catch (error) {
    showLoadError(`No pudimos cargar los costos. ${error.message}`);
    console.warn('costs load', error.message);
  }
}

/* ------------------------------------------------------------------ */
/* Precios y costos por servicio                                       */
/* ------------------------------------------------------------------ */

function renderCosts() {
  const list = $('costs-services-list');
  const empty = $('costs-services-empty');
  if (!list) return;
  list.innerHTML = '';
  if (!services.length) {
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;

  services.forEach((service, index) => {
    const { price, cost } = getPricingForService(service);
    const priceId = `cost-price-${index}`;
    const costId = `cost-cost-${index}`;
    const form = document.createElement('form');
    form.className = 'cost-row reveal';
    form.dataset.id = service.id;
    form.noValidate = true;
    form.innerHTML = `
      <div class="cost-row__head">
        <div class="cost-row__title">
          <strong>${esc(service.name)}</strong>
          <span>${esc(service.slug)} · ${esc(service.duration_min)} min · ${service.active ? 'Activo' : 'Inactivo'}</span>
        </div>
        <button class="btn btn--small btn--primary cost-row__save" type="submit">Guardar</button>
      </div>
      <div class="cost-row__grid">
        <div class="field">
          <label for="${priceId}">Precio de venta ($)</label>
          <input id="${priceId}" name="price" type="number" min="0" step="0.01" inputmode="decimal" value="${price}">
        </div>
        <div class="field">
          <label for="${costId}">Costo ($)</label>
          <input id="${costId}" name="cost" type="number" min="0" step="0.01" inputmode="decimal" value="${cost}">
        </div>
        <div class="cost-row__summary" data-summary>
          <span class="mono-label">Ganancia</span>
          <strong></strong>
          <span></span>
        </div>
      </div>
      <p class="cost-row__note">Precio público actual: ${esc(service.price_note || 'Consultar')}</p>`;
    list.appendChild(form);
    updateRowSummary(form);
  });
}

function updateRowSummary(form) {
  const priceInput = form.querySelector('[name="price"]');
  const costInput = form.querySelector('[name="cost"]');
  const summary = form.querySelector('[data-summary]');
  if (!priceInput || !costInput || !summary) return;
  const price = Math.max(0, num(priceInput.value));
  const cost = Math.max(0, num(costInput.value));
  const profit = price - cost;
  const margin = price > 0 ? (profit / price) * 100 : null;
  summary.classList.toggle('is-negative', profit < 0);
  const value = summary.querySelector('strong');
  const note = summary.querySelector('span:last-child');
  if (value) value.textContent = moneyText(profit);
  if (note) note.textContent = margin === null ? 'Margen —' : `Margen ${margin.toFixed(1)}%`;
}

async function onSavePricing(event) {
  event.preventDefault();
  const form = event.target.closest('.cost-row');
  if (!form) return;
  const service = services.find(item => item.id === form.dataset.id);
  if (!service) return;

  const priceRaw = form.querySelector('[name="price"]').value.trim();
  const costRaw = form.querySelector('[name="cost"]').value.trim();
  const price = priceRaw === '' ? 0 : num(priceRaw, NaN);
  const cost = costRaw === '' ? 0 : num(costRaw, NaN);
  if (!Number.isFinite(price) || price < 0 || !Number.isFinite(cost) || cost < 0) {
    toast('El precio y el costo tienen que ser números mayores o iguales a 0.');
    return;
  }

  const button = form.querySelector('button[type="submit"]');
  if (button) { button.disabled = true; button.textContent = 'Guardando'; }
  try {
    const rows = await api('service_pricing?on_conflict=service_id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: { service_id: service.id, price, cost }
    });
    const saved = Array.isArray(rows) ? rows[0] : rows;
    pricing.set(service.id, saved || { service_id: service.id, price, cost });

    const note = price > 0 ? moneyText(price) : 'Consultar';
    await api(`services?id=eq.${encodeURIComponent(service.id)}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { price_note: note }
    });
    service.price_note = note;
    document.dispatchEvent(new CustomEvent('alubstech:service-price-updated', {
      detail: { id: service.id, priceNote: note }
    }));

    const noteLine = form.querySelector('.cost-row__note');
    if (noteLine) noteLine.textContent = `Precio público actual: ${note}`;
    updateRowSummary(form);
    populateCalculatorServices();
    updateCalculatorFromService();
    toast(`Costos guardados. Precio público: ${note}.`);
  } catch (error) {
    toast(`No se pudo guardar: ${error.message}`);
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Guardar'; }
  }
}

/* ------------------------------------------------------------------ */
/* Calculadora de costos y descuentos                                  */
/* ------------------------------------------------------------------ */

function populateCalculatorServices() {
  const select = $('calc-service');
  if (!select) return;
  const current = select.value;
  select.innerHTML = `<option value="">Personalizado</option>` + services.map(service =>
    `<option value="${esc(service.id)}">${esc(service.name)}${service.active ? '' : ' (inactivo)'}</option>`
  ).join('');
  if (current && services.some(service => service.id === current)) select.value = current;
}

function updateCalculatorFromService() {
  const select = $('calc-service');
  if (!select || !select.value) return;
  const service = services.find(item => item.id === select.value);
  if (!service) return;
  const { price, cost } = getPricingForService(service);
  const priceInput = $('calc-price');
  const costInput = $('calc-cost');
  if (priceInput) priceInput.value = String(price);
  if (costInput) costInput.value = String(cost);
  runCalculator();
}

function runCalculator() {
  const priceInput = $('calc-price');
  const costInput = $('calc-cost');
  const qtyInput = $('calc-qty');
  const typeInput = $('calc-discount-type');
  const discountInput = $('calc-discount-value');
  if (!priceInput || !costInput || !qtyInput || !typeInput || !discountInput) return;

  const price = Math.max(0, num(priceInput.value));
  const cost = Math.max(0, num(costInput.value));
  const qtyValue = num(qtyInput.value, 1);
  const qty = qtyValue > 0 ? qtyValue : 1;
  const type = typeInput.value;
  const discountValue = Math.max(0, num(discountInput.value));
  const subtotal = price * qty;
  const discount = type === 'percent'
    ? subtotal * Math.min(100, discountValue) / 100
    : Math.min(subtotal, discountValue);
  const final = subtotal - discount;
  const costTotal = cost * qty;
  const profit = final - costTotal;
  const margin = final > 0 ? (profit / final) * 100 : null;

  const set = (id, text) => {
    const node = $(id);
    if (node) node.textContent = text;
  };
  set('calc-subtotal', moneyText(subtotal));
  set('calc-discount', moneyText(discount));
  set('calc-final', moneyText(final));
  set('calc-cost-total', moneyText(costTotal));
  set('calc-profit', moneyText(profit));
  set('calc-margin', margin === null ? '—' : `${margin.toFixed(1)}%`);
  const profitRow = $('calc-profit-row');
  const marginRow = $('calc-margin-row');
  if (profitRow) profitRow.classList.toggle('is-negative', profit < 0);
  if (marginRow) marginRow.classList.toggle('is-negative', profit < 0);
}

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

function wire() {
  const list = $('costs-services-list');
  if (list) {
    list.addEventListener('submit', onSavePricing);
    list.addEventListener('input', event => {
      const form = event.target.closest && event.target.closest('.cost-row');
      if (form) updateRowSummary(form);
    });
  }
  const retry = $('costs-retry');
  if (retry) retry.addEventListener('click', loadCosts);

  const calculator = $('costs-calculator');
  if (calculator) {
    calculator.addEventListener('submit', event => event.preventDefault());
    const onChange = event => {
      if (event.target && event.target.id === 'calc-service') {
        updateCalculatorFromService();
        runCalculator();
      } else {
        runCalculator();
      }
    };
    calculator.addEventListener('input', onChange);
    calculator.addEventListener('change', onChange);
  }

  document.addEventListener('alubstech:panel-ready', loadCosts);
  document.addEventListener('click', event => {
    const tab = event.target.closest && event.target.closest('#tab-costs');
    if (tab) loadCosts();
  });

  const panel = $('panel-view');
  if (panel && !panel.hidden) loadCosts();
  runCalculator();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
else wire();
