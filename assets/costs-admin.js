import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const SESSION_KEY = 'alubstech-admin-session';
const $ = (id) => document.getElementById(id);

let services = [];
let pricing = new Map();
let selectedDevice = null;
let deviceSearch = '';

const DEVICE_CONFIG = {
  pc: { title: 'PC y notebooks', kicker: 'Vista rápida · PC y notebooks' },
  console: { title: 'Consolas y controles', kicker: 'Vista rápida · consolas y controles' }
};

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
  const fallbackPrice = parseMoneyText(service.price_note);
  const row = pricing.get(service.id);
  if (row) {
    const rowPrice = Math.max(0, num(row.price));
    return {
      price: rowPrice > 0 ? rowPrice : fallbackPrice,
      cost: Math.max(0, num(row.cost))
    };
  }
  return { price: fallbackPrice, cost: 0 };
}

function normalizeSearch(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function serviceCategory(service) {
  return String(service.category || 'General').trim() || 'General';
}

// A domicilio y Otros aplican a ambos equipos; el resto se reparte por categoría.
function servicesForDevice(device) {
  return services.filter(service => {
    const category = serviceCategory(service);
    const normalized = normalizeSearch(category);
    const isConsole = normalized.includes('consol');
    const isShared = normalized === 'otros' || normalized === 'a domicilio';
    if (device === 'console') return isConsole || isShared;
    return !isConsole;
  });
}

function findCostRow(serviceId) {
  return Array.from(document.querySelectorAll('.cost-row')).find(row => row.dataset.id === serviceId) || null;
}

function getPreviewPricing(service) {
  const row = findCostRow(service.id);
  if (row && row.dataset.draft === 'true') {
    const priceInput = row.querySelector('[name="price"]');
    const costInput = row.querySelector('[name="cost"]');
    if (priceInput && costInput) {
      return {
        price: Math.max(0, num(priceInput.value)),
        cost: Math.max(0, num(costInput.value)),
        draft: true
      };
    }
  }
  return { ...getPricingForService(service), draft: false };
}

function serviceCountLabel(count) {
  return `${count} ${count === 1 ? 'servicio' : 'servicios'}`;
}

function updateDeviceCounts() {
  document.querySelectorAll('[data-device-count]').forEach(node => {
    const device = node.dataset.deviceCount;
    if (!device) return;
    node.textContent = serviceCountLabel(servicesForDevice(device).length);
  });
}

function renderDevicePreview() {
  const preview = $('costs-device-preview');
  const hint = $('costs-device-hint');
  const groupsBox = $('costs-preview-groups');
  const empty = $('costs-preview-empty');
  const summary = $('costs-preview-summary');
  const title = $('costs-preview-title');
  const kicker = $('costs-preview-kicker');
  const searchInput = $('costs-device-search');
  if (!preview || !groupsBox) return;

  document.querySelectorAll('.costs-device[data-device]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.device === selectedDevice));
  });

  if (!selectedDevice) {
    preview.hidden = true;
    if (hint) hint.hidden = false;
    return;
  }

  if (hint) hint.hidden = true;
  preview.hidden = false;

  const config = DEVICE_CONFIG[selectedDevice] || DEVICE_CONFIG.pc;
  if (title) title.textContent = config.title;
  if (kicker) kicker.textContent = config.kicker;
  if (searchInput && searchInput.value !== deviceSearch) searchInput.value = deviceSearch;

  const all = servicesForDevice(selectedDevice);
  const query = normalizeSearch(deviceSearch).trim();
  const filtered = query
    ? all.filter(service => normalizeSearch([
        service.name,
        serviceCategory(service),
        service.slug,
        service.price_note
      ].join(' ')).includes(query))
    : all;

  if (summary) {
    const categories = new Set(filtered.map(service => serviceCategory(service))).size;
    summary.textContent = query
      ? `${filtered.length} de ${serviceCountLabel(all.length)} · ${categories} ${categories === 1 ? 'categoría' : 'categorías'}`
      : `${serviceCountLabel(all.length)} en ${categories} ${categories === 1 ? 'categoría' : 'categorías'}`;
  }

  groupsBox.innerHTML = '';
  if (!filtered.length) {
    if (empty) {
      empty.hidden = false;
      empty.textContent = query
        ? `No hay servicios que coincidan con "${deviceSearch.trim()}".`
        : 'No hay servicios cargados para este equipo.';
    }
    return;
  }
  if (empty) empty.hidden = true;

  const grouped = new Map();
  filtered.forEach(service => {
    const category = serviceCategory(service);
    if (!grouped.has(category)) grouped.set(category, []);
    grouped.get(category).push(service);
  });

  const fragment = document.createDocumentFragment();
  grouped.forEach((items, category) => {
    const group = document.createElement('div');
    group.className = 'costs-preview-group';
    const head = document.createElement('div');
    head.className = 'costs-preview-group__head';
    head.innerHTML = `<p class="mono-label">${esc(category)}</p><span class="services-group__count">${serviceCountLabel(items.length)}</span>`;
    const grid = document.createElement('div');
    grid.className = 'costs-preview-group__grid';

    items.forEach(service => {
      const { price, cost, draft } = getPreviewPricing(service);
      const profit = price - cost;
      const margin = price > 0 ? (profit / price) * 100 : null;
      const baseText = price > 0 ? moneyText(price) : 'A presupuestar';
      const profitText = price > 0 ? moneyText(profit) : 'A presupuestar';
      const marginText = margin === null ? 'Margen: a definir' : `Margen ${margin.toFixed(1)}%`;
      const card = document.createElement('article');
      card.className = 'preview-service';
      card.dataset.serviceId = service.id;
      card.innerHTML = `
        <div class="preview-service__top">
          <strong class="preview-service__name">${esc(service.name)}</strong>
          <span class="preview-service__duration">${esc(service.duration_min)} min</span>
        </div>
        <p class="preview-service__price"><span class="preview-service__price-label">Precio público</span>${esc(service.price_note || 'Consultar')}${draft ? ' <span class="preview-service__draft">Sin guardar</span>' : ''}</p>
        <dl class="preview-service__metrics">
          <div><dt>Precio base</dt><dd>${esc(baseText)}</dd></div>
          <div><dt>Costo</dt><dd>${esc(moneyText(cost))}</dd></div>
          <div class="${profit < 0 ? 'is-negative' : 'is-profit'}"><dt>Ganancia</dt><dd>${esc(profitText)}<span class="preview-service__margin">${esc(marginText)}</span></dd></div>
        </dl>`;
      grid.appendChild(card);
    });

    group.append(head, grid);
    fragment.appendChild(group);
  });
  groupsBox.appendChild(fragment);
}

async function loadCosts() {
  try {
    const [loadedServices, loadedPricing] = await Promise.all([
      api('services?select=id,slug,name,duration_min,price_note,active,sort_order,category&active=eq.true&order=sort_order.asc'),
      api('service_pricing?select=service_id,price,cost')
    ]);
    services = Array.isArray(loadedServices) ? loadedServices : [];
    pricing = new Map((Array.isArray(loadedPricing) ? loadedPricing : []).map(row => [row.service_id, row]));
    const box = $('costs-load-error');
    if (box) box.hidden = true;
    renderCosts();
    runCalculator();
  } catch (error) {
    showLoadError(`No pudimos cargar los costos. ${error.message}`);
    console.warn('costs load', error.message);
    if (!services.length) {
      document.querySelectorAll('[data-device-count]').forEach(node => { node.textContent = 'Sin datos'; });
    }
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
  updateDeviceCounts();
  if (!services.length) {
    if (empty) empty.hidden = false;
    renderDevicePreview();
    return;
  }
  if (empty) empty.hidden = true;

  const categoryCounts = new Map();
  services.forEach(service => {
    const category = serviceCategory(service);
    categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
  });
  let lastCategory = '';

  services.forEach((service, index) => {
    const category = serviceCategory(service);
    if (category !== lastCategory) {
      const count = categoryCounts.get(category) || 0;
      const head = document.createElement('div');
      head.className = 'costs-group__head';
      head.innerHTML = `<p class="mono-label">${esc(category)}</p><span class="services-group__count">${serviceCountLabel(count)}</span>`;
      list.appendChild(head);
      lastCategory = category;
    }
    const { price, cost } = getPricingForService(service);
    const priceId = `cost-price-${index}`;
    const costId = `cost-cost-${index}`;
    const form = document.createElement('form');
    form.className = 'cost-row reveal';
    form.dataset.id = service.id;
    form.dataset.initialPrice = String(price);
    form.noValidate = true;
    form.innerHTML = `
      <div class="cost-row__head">
        <div class="cost-row__title">
          <strong>${esc(service.name)}</strong>
          <span>${esc(category)} · ${esc(service.slug)} · ${esc(service.duration_min)} min · ${service.active ? 'Activo' : 'Inactivo'}</span>
        </div>
        <button class="btn btn--small btn--primary cost-row__save" type="submit">Guardar</button>
      </div>
      <div class="cost-row__grid">
        <div class="field">
          <label for="${priceId}">Precio base ($)</label>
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
  renderDevicePreview();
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
  if (note) note.textContent = margin === null ? 'Margen: a definir' : `Margen ${margin.toFixed(1)}%`;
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

    const currentNote = String(service.price_note || '').trim();
    const initialPrice = num(form.dataset.initialPrice, NaN);
    const priceChanged = !Number.isFinite(initialPrice) || Math.abs(price - initialPrice) > 0.004;
    let note = currentNote;
    if (!note || priceChanged) note = price > 0 ? moneyText(price) : 'Consultar';

    if (note !== currentNote) {
      await api(`services?id=eq.${encodeURIComponent(service.id)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { price_note: note }
      });
      service.price_note = note;
      document.dispatchEvent(new CustomEvent('alubstech:service-price-updated', {
        detail: { id: service.id, priceNote: note }
      }));
    }
    form.dataset.initialPrice = String(price);
    delete form.dataset.draft;

    const noteLine = form.querySelector('.cost-row__note');
    if (noteLine) noteLine.textContent = `Precio público actual: ${note}`;
    updateRowSummary(form);
    renderDevicePreview();
    toast(`Costos guardados. Precio público: ${note}.`);
  } catch (error) {
    toast(`No se pudo guardar: ${error.message}`);
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Guardar'; }
  }
}

/* ------------------------------------------------------------------ */
/* Calculadora de descuentos                                           */
/* ------------------------------------------------------------------ */

function runCalculator() {
  const priceInput = $('calc-price');
  const typeInput = $('calc-discount-type');
  const discountInput = $('calc-discount-value');
  if (!priceInput || !typeInput || !discountInput) return;

  const price = Math.max(0, num(priceInput.value));
  const type = typeInput.value;
  const discountValue = Math.max(0, num(discountInput.value));
  const discount = type === 'percent'
    ? price * Math.min(100, discountValue) / 100
    : Math.min(price, discountValue);
  const final = Math.max(0, price - discount);

  const set = (id, text) => {
    const node = $(id);
    if (node) node.textContent = text;
  };
  set('calc-subtotal', moneyText(price));
  set('calc-discount', moneyText(discount));
  set('calc-final', moneyText(final));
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
      if (!form) return;
      form.dataset.draft = 'true';
      updateRowSummary(form);
      renderDevicePreview();
    });
  }
  const retry = $('costs-retry');
  if (retry) retry.addEventListener('click', loadCosts);

  const deviceGrid = document.querySelector('.costs-device-grid');
  if (deviceGrid) {
    deviceGrid.addEventListener('click', event => {
      const button = event.target.closest && event.target.closest('.costs-device[data-device]');
      if (!button) return;
      selectedDevice = selectedDevice === button.dataset.device ? null : button.dataset.device;
      deviceSearch = '';
      const searchInput = $('costs-device-search');
      if (searchInput) searchInput.value = '';
      renderDevicePreview();
    });
  }

  const searchInput = $('costs-device-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      deviceSearch = searchInput.value;
      renderDevicePreview();
    });
  }

  const previewClose = $('costs-preview-close');
  if (previewClose) {
    previewClose.addEventListener('click', () => {
      const previous = selectedDevice;
      selectedDevice = null;
      deviceSearch = '';
      if (searchInput) searchInput.value = '';
      renderDevicePreview();
      const trigger = previous ? document.querySelector(`.costs-device[data-device="${previous}"]`) : null;
      if (trigger) trigger.focus();
    });
  }

  const refresh = $('refresh-btn');
  if (refresh) refresh.addEventListener('click', loadCosts);

  const calculator = $('costs-calculator');
  if (calculator) {
    calculator.addEventListener('submit', event => event.preventDefault());
    calculator.addEventListener('input', runCalculator);
    calculator.addEventListener('change', runCalculator);
  }

  document.addEventListener('alubstech:panel-ready', loadCosts);
  document.addEventListener('alubstech:reveal', () => {
    const costsPanel = $('panel-costs');
    if (costsPanel && !costsPanel.hidden) loadCosts();
  });

  const panel = $('panel-view');
  if (panel && !panel.hidden) loadCosts();
  runCalculator();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
else wire();
