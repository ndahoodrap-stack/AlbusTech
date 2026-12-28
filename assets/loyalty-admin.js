import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const SESSION_KEY = 'alubstech-admin-session';
const FN_URL = `${SUPABASE_URL}/functions/v1/admin-create-client`;
const $ = (id) => document.getElementById(id);

let clients = [];
let tiers = [];
let services = [];
let selectedId = null;
let history = [];
let historySeq = 0;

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

async function fnCall(body) {
  const res = await authFetch(FN_URL, {
    method: 'POST',
    headers: {},
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.message || `Error ${res.status}`);
  return data;
}

function toast(msg) {
  const node = $('toast');
  if (!node) { console.log(msg); return; }
  node.textContent = msg;
  node.hidden = false;
  clearTimeout(node._timer);
  node._timer = setTimeout(() => { node.hidden = true; }, 3200);
}

function showErr(id, msg) {
  const node = $(id);
  if (!node) return;
  node.textContent = msg || '';
  node.hidden = !msg;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '--';
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}

function tierName(t) {
  return ({ gold: 'Dorado', green: 'Verde', violet: 'Violeta' })[t] || t;
}

const HISTORY_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function formatHistoryDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const day = String(date.getDate()).padStart(2, '0');
  const month = HISTORY_MONTHS[date.getMonth()];
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day} ${month} ${date.getFullYear()} · ${hours}:${minutes}`;
}

function formatHistoryAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '';
  const hasCents = Math.abs(amount % 1) > 0.004;
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0
  }).format(amount);
}

function selected() {
  return clients.find(c => c.id === selectedId) || null;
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

async function loadLoyalty() {
  const loadError = $('loyalty-load-error');
  try {
    const [loadedClients, loadedTiers, loadedServices] = await Promise.all([
      api('loyalty_clients?select=id,name,username,tier,stamps,active,created_at&order=created_at.desc'),
      api('loyalty_tiers?select=tier,name,discounts&order=tier.asc'),
      api('services?select=id,name,active&order=sort_order.asc')
    ]);
    clients = (Array.isArray(loadedClients) ? loadedClients : []).map(item => ({
      ...item,
      _saved_stamps: Number(item.stamps) || 0
    }));
    tiers = Array.isArray(loadedTiers) ? loadedTiers : [];
    services = Array.isArray(loadedServices) ? loadedServices : [];
    if (loadError) loadError.hidden = true;
    if (selectedId && !clients.find(item => item.id === selectedId)) selectedId = null;
    renderServiceOptions();
    renderClients();
    renderDetail();
    renderTiersEditor();
    await loadHistory(selectedId);
  } catch (error) {
    if (loadError) {
      loadError.textContent = `No pudimos cargar las tarjetas. ${error.message}`;
      loadError.hidden = false;
    }
    console.warn('loyalty load', error.message);
  }
}

function renderServiceOptions() {
  const list = $('ld-service-options');
  if (!list) return;
  list.innerHTML = services.map(service => `<option value="${esc(service.name)}"></option>`).join('');
}

function renderClients() {
  const list = $('loyalty-clients-list');
  const empty = $('loyalty-clients-empty');
  if (!list) return;
  if (!clients.length) {
    list.innerHTML = '';
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;
  list.innerHTML = clients.map(c => {
    const isSelected = c.id === selectedId;
    const pips = Array.from({ length: 8 }, (_, index) => `<i class="${index < c.stamps ? 'on' : ''}"></i>`).join('');
    return `<li>
      <button class="client-card${isSelected ? ' is-selected' : ''}" type="button" data-sel="${esc(c.id)}" aria-pressed="${isSelected}">
        <span class="avatar avatar--sm" aria-hidden="true">${esc(initials(c.name))}</span>
        <span class="client-card__body">
          <strong>${esc(c.name)}</strong>
          <span class="client-card__meta">@${esc(c.username)} · ${Number(c.stamps) || 0}/8 sellos</span>
          <span class="stamp-pips" aria-hidden="true">${pips}</span>
        </span>
        <span class="tier-badge tier-badge--${esc(c.tier)}">${esc(tierName(c.tier))}</span>
      </button>
    </li>`;
  }).join('');
}

function applyTierUI(tier) {
  document.querySelectorAll('.tier-picker .tier-option').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.tier === tier));
  });
  const badge = $('ld-tier-badge');
  if (badge) {
    badge.className = `tier-badge tier-badge--${tier}`;
    badge.textContent = tierName(tier);
  }
}

function renderDetail() {
  const c = selected();
  const empty = $('loyalty-detail-empty');
  const box = $('loyalty-detail');
  if (!c) {
    if (empty) empty.hidden = false;
    if (box) box.hidden = true;
    resetHistoryState();
    return;
  }
  if (empty) empty.hidden = true;
  if (box) box.hidden = false;
  $('ld-name').textContent = c.name;
  $('ld-user').textContent = `@${c.username}`;
  const avatar = $('ld-avatar');
  if (avatar) avatar.textContent = initials(c.name);
  const tierInput = $('ld-tier');
  if (tierInput) tierInput.value = c.tier;
  applyTierUI(c.tier);
  $('ld-stamps-count').textContent = String(c.stamps);
  showErr('loyalty-detail-error', '');
  renderStamps(c);
}

function setTier(tier) {
  const c = selected();
  if (!c) return;
  c.tier = tier;
  const tierInput = $('ld-tier');
  if (tierInput) tierInput.value = tier;
  applyTierUI(tier);
  renderStamps(c);
  renderClients();
}

function syncStamps(c) {
  const count = $('ld-stamps-count');
  if (count) count.textContent = String(c.stamps);
  renderStamps(c);
  renderClients();
}

function renderStamps(c) {
  const wrap = $('ld-stamps');
  if (!wrap) return;
  wrap.innerHTML = '';
  const tierDiscounts = (tiers.find(item => item.tier === c.tier)?.discounts) || {};
  const checkSvg = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.2 4.2L19 7"></path></svg>';
  const stamps = Math.max(0, Math.min(8, Number(c.stamps) || 0));

  let nextBenefit = null;
  for (let i = stamps + 1; i <= 8; i += 1) {
    const reward = String(tierDiscounts[String(i)] || '').trim();
    if (reward) { nextBenefit = { index: i, reward }; break; }
  }

  const progressFill = $('ld-progress-fill');
  if (progressFill) progressFill.style.width = `${(stamps / 8) * 100}%`;
  const progressNote = $('ld-progress-note');
  if (progressNote) {
    if (stamps >= 8) {
      const lastReward = String(tierDiscounts['8'] || '').trim();
      progressNote.textContent = lastReward
        ? `8 de 8 sellos · tarjeta completa. Beneficio final: ${lastReward}.`
        : '8 de 8 sellos · tarjeta completa.';
      progressNote.dataset.state = 'complete';
    } else if (nextBenefit) {
      const remaining = nextBenefit.index - stamps;
      progressNote.textContent = `${stamps} de 8 sellos · próximo beneficio: ${nextBenefit.reward} en el sello ${nextBenefit.index} (${remaining === 1 ? 'falta 1 sello' : `faltan ${remaining} sellos`}).`;
      progressNote.dataset.state = 'next';
    } else {
      progressNote.textContent = `${stamps} de 8 sellos · sin beneficios configurados por delante.`;
      progressNote.dataset.state = 'empty';
    }
  }

  for (let i = 1; i <= 8; i += 1) {
    const reward = String(tierDiscounts[String(i)] || '').trim();
    const marked = i <= stamps;
    const isNextStamp = i === stamps + 1;
    const isNextBenefit = !marked && nextBenefit !== null && i === nextBenefit.index;
    const missing = i - stamps;
    const stateKey = marked ? 'done' : (isNextBenefit ? 'next-benefit' : (isNextStamp ? 'next' : 'locked'));
    const stateLabel = marked
      ? 'Alcanzado'
      : (isNextBenefit
        ? 'Próximo beneficio'
        : (isNextStamp ? 'Siguiente sello' : `Faltan ${missing} ${missing === 1 ? 'sello' : 'sellos'}`));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `slot-stamp stamp-plan__card is-${stateKey}${reward ? ' has-reward' : ''}`;
    button.dataset.tier = c.tier;
    button.dataset.slot = String(i);
    button.setAttribute('aria-pressed', String(marked));
    button.setAttribute('aria-label', `Sello ${i}${reward ? `: ${reward}` : ': sin beneficio'}. ${marked ? 'Alcanzado' : stateLabel}.`);
    button.title = `Sello ${i}${reward ? `: ${reward}` : ''}`;
    button.innerHTML = `
      <span class="stamp-plan__top">
        <span class="stamp-plan__token">${marked ? checkSvg : i}</span>
        <span class="stamp-plan__slot">Sello ${i}</span>
      </span>
      <span class="stamp-plan__reward${reward ? '' : ' is-empty'}">${reward ? esc(reward) : 'Sin beneficio'}</span>
      <span class="stamp-plan__state">${stateLabel}</span>`;
    button.addEventListener('click', () => {
      const current = Number(c.stamps) || 0;
      c.stamps = current === i ? i - 1 : i;
      syncStamps(c);
    });
    wrap.appendChild(button);
  }

  const hint = $('ld-stamp-hint');
  if (hint) {
    if (stamps >= 8) {
      const lastReward = String(tierDiscounts['8'] || '').trim();
      hint.textContent = lastReward ? `Tarjeta completa. Beneficio final: ${lastReward}.` : 'Tarjeta completa.';
    } else if (nextBenefit) {
      hint.textContent = `Próximo beneficio: ${nextBenefit.reward} en el sello ${nextBenefit.index}. Tocá un sello para marcar hasta ahí.`;
    } else {
      hint.textContent = 'Tocá un sello para marcar hasta ahí.';
    }
  }
}

function resetHistoryState() {
  history = [];
  historySeq += 1;
  const list = $('ld-history-list');
  const state = $('ld-history-state');
  const count = $('ld-history-count');
  if (list) list.innerHTML = '';
  if (count) count.textContent = '';
  if (state) {
    state.classList.remove('is-error');
    state.textContent = 'Seleccioná un cliente para ver su historial.';
    state.hidden = false;
  }
}

async function loadHistory(clientId) {
  const list = $('ld-history-list');
  const state = $('ld-history-state');
  const count = $('ld-history-count');
  const seq = ++historySeq;

  if (!clientId) {
    resetHistoryState();
    return;
  }

  history = [];
  if (list) list.innerHTML = '';
  if (count) count.textContent = 'Cargando';
  if (state) {
    state.classList.remove('is-error');
    state.textContent = 'Cargando movimientos...';
    state.hidden = false;
  }

  try {
    const rows = await api(
      `loyalty_history?client_id=eq.${encodeURIComponent(clientId)}&select=id,kind,title,detail,service_name,amount,stamps_delta,stamps_after,tier,created_at&order=created_at.desc,id.desc&limit=200`
    );
    if (seq !== historySeq || selectedId !== clientId) return;
    history = Array.isArray(rows) ? rows : [];
    renderHistory();
  } catch (error) {
    if (seq !== historySeq || selectedId !== clientId) return;
    history = [];
    if (list) list.innerHTML = '';
    if (count) count.textContent = 'No disponible';
    if (state) {
      state.classList.add('is-error');
      state.textContent = `No pudimos cargar el historial: ${error.message}`;
      state.hidden = false;
    }
    console.warn('loyalty history', error.message);
  }
}

function renderHistory() {
  const list = $('ld-history-list');
  const state = $('ld-history-state');
  const count = $('ld-history-count');
  if (!list || !state) return;
  const entries = Array.isArray(history) ? history : [];
  list.innerHTML = '';
  state.classList.remove('is-error');

  if (count) {
    count.textContent = entries.length
      ? `${String(entries.length).padStart(2, '0')} ${entries.length === 1 ? 'movimiento' : 'movimientos'}`
      : 'Sin movimientos';
  }
  if (!entries.length) {
    state.textContent = 'Este cliente todavía no tiene movimientos registrados.';
    state.hidden = false;
    return;
  }
  state.hidden = true;

  const fragment = document.createDocumentFragment();
  entries.forEach(entry => {
    const kind = ['card', 'stamp', 'tier', 'benefit'].includes(entry.kind) ? entry.kind : 'stamp';
    const item = document.createElement('li');
    item.className = `loyalty-history__item loyalty-history__item--${kind}`;

    const head = document.createElement('div');
    head.className = 'loyalty-history__row';
    const title = document.createElement('strong');
    title.className = 'loyalty-history__title';
    title.textContent = entry.title || 'Movimiento';
    const time = document.createElement('time');
    time.className = 'loyalty-history__date mono';
    time.dateTime = entry.created_at || '';
    time.textContent = formatHistoryDate(entry.created_at);
    head.append(title, time);
    item.appendChild(head);

    if (entry.service_name) {
      const service = document.createElement('p');
      service.className = 'loyalty-history__service';
      const label = document.createElement('span');
      label.textContent = 'Servicio';
      const value = document.createElement('strong');
      value.textContent = entry.service_name;
      service.append(label, value);
      item.appendChild(service);
    }

    if (entry.detail) {
      const detail = document.createElement('p');
      detail.className = 'loyalty-history__detail';
      detail.textContent = entry.detail;
      item.appendChild(detail);
    }

    const meta = document.createElement('div');
    meta.className = 'loyalty-history__meta';
    if (entry.amount !== null && entry.amount !== undefined && entry.amount !== '') {
      const amountValue = Number(entry.amount);
      if (Number.isFinite(amountValue)) {
        const chip = document.createElement('span');
        chip.className = 'loyalty-history__chip is-amount';
        chip.textContent = `Cobrado ${formatHistoryAmount(amountValue)}`;
        meta.appendChild(chip);
      }
    }
    const delta = Number(entry.stamps_delta) || 0;
    if (delta !== 0) {
      const chip = document.createElement('span');
      chip.className = 'loyalty-history__chip' + (delta < 0 ? ' is-negative' : '');
      const amount = Math.abs(delta);
      chip.textContent = `${delta > 0 ? '+' : '-'}${amount} ${amount === 1 ? 'sello' : 'sellos'}`;
      meta.appendChild(chip);
    }
    if (kind === 'benefit') {
      const chip = document.createElement('span');
      chip.className = 'loyalty-history__chip is-benefit';
      chip.textContent = 'Beneficio';
      meta.appendChild(chip);
    }
    if (kind === 'tier' && entry.tier) {
      const chip = document.createElement('span');
      chip.className = 'loyalty-history__chip';
      chip.textContent = `Nivel ${tierName(entry.tier)}`;
      meta.appendChild(chip);
    }
    if (kind !== 'card' && entry.stamps_after !== null && entry.stamps_after !== undefined) {
      const after = document.createElement('span');
      after.className = 'loyalty-history__after mono';
      after.textContent = `${Number(entry.stamps_after)} / 8 sellos`;
      meta.appendChild(after);
    }
    if (meta.childElementCount) item.appendChild(meta);
    fragment.appendChild(item);
  });
  list.appendChild(fragment);
}

async function saveDetail() {
  const c = selected();
  if (!c) return;
  showErr('loyalty-detail-error', '');
  const tierInput = $('ld-tier');
  if (tierInput) c.tier = tierInput.value || c.tier;

  const increased = Number(c.stamps) > Number(c._saved_stamps ?? c.stamps);
  const serviceInput = $('ld-service');
  const amountInput = $('ld-amount');
  let serviceName = null;
  let amount = null;
  if (increased) {
    serviceName = serviceInput ? serviceInput.value.trim() : '';
    const amountRaw = amountInput ? amountInput.value.trim() : '';
    if (!serviceName) {
      showErr('loyalty-detail-error', 'Indicá qué servicio se realizó para este sello.');
      if (serviceInput) serviceInput.focus();
      return;
    }
    if (amountRaw === '') {
      showErr('loyalty-detail-error', 'Indicá cuánto se le cobró al cliente por este servicio.');
      if (amountInput) amountInput.focus();
      return;
    }
    amount = Number(amountRaw.replace(',', '.'));
    if (!Number.isFinite(amount) || amount < 0) {
      showErr('loyalty-detail-error', 'El monto cobrado tiene que ser un número mayor o igual a 0.');
      if (amountInput) amountInput.focus();
      return;
    }
  }

  const button = $('ld-save');
  if (button) { button.disabled = true; button.textContent = 'Guardando'; }
  try {
    await api('rpc/save_loyalty_card', {
      method: 'POST',
      body: {
        p_client_id: c.id,
        p_tier: c.tier,
        p_stamps: c.stamps,
        p_service: serviceName,
        p_amount: amount
      }
    });
    if (serviceInput) serviceInput.value = '';
    if (amountInput) amountInput.value = '';
    toast(increased ? 'Tarjeta guardada con el servicio y el cobro.' : 'Tarjeta guardada.');
    await loadLoyalty();
  } catch (error) {
    showErr('loyalty-detail-error', error.message);
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Guardar cambios'; }
  }
}

function escape(value) {
  return encodeURIComponent(String(value ?? ''));
}

async function createClient(event) {
  event.preventDefault();
  showErr('loyalty-client-error', '');
  const name = $('lc-name').value.trim();
  const username = $('lc-username').value.trim().toLowerCase();
  const password = $('lc-password').value;
  const tier = $('lc-tier').value;
  if (!name || !username || !password) {
    showErr('loyalty-client-error', 'Completá nombre, usuario y contraseña.');
    return;
  }
  if (password.length < 6) {
    showErr('loyalty-client-error', 'La contraseña necesita al menos 6 caracteres.');
    $('lc-password').focus();
    return;
  }
  const button = event.submitter || $('loyalty-client-form').querySelector('button[type="submit"]');
  if (button) { button.disabled = true; button.textContent = 'Creando'; }
  try {
    await fnCall({ action: 'create_client', name, username, password, tier });
    $('loyalty-client-form').reset();
    toast(`Cliente creado. Usuario: ${username}`);
    await loadLoyalty();
  } catch (error) {
    showErr('loyalty-client-error', error.message);
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Crear cliente'; }
  }
}

async function resetPassword(event) {
  event.preventDefault();
  const c = selected();
  if (!c) return;
  showErr('loyalty-detail-error', '');
  const input = $('ld-pass-input');
  const password = input ? input.value : '';
  if (!password || password.length < 6) {
    showErr('loyalty-detail-error', 'La nueva contraseña necesita al menos 6 caracteres.');
    if (input) input.focus();
    return;
  }
  const button = $('ld-pass');
  if (button) { button.disabled = true; button.textContent = 'Actualizando'; }
  try {
    await fnCall({ action: 'reset_password', client_id: c.id, password });
    if (input) input.value = '';
    toast('Contraseña actualizada.');
  } catch (error) {
    showErr('loyalty-detail-error', error.message);
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Actualizar contraseña'; }
  }
}

async function deleteClient() {
  const c = selected();
  if (!c) return;
  showErr('loyalty-detail-error', '');
  const confirmed = await askConfirm(
    'Eliminar cliente',
    `¿Eliminar a ${c.name} (@${c.username})? Se borra su acceso y su tarjeta.`,
    'Eliminar'
  );
  if (!confirmed) return;
  const button = $('ld-delete');
  if (button) { button.disabled = true; button.textContent = 'Eliminando'; }
  try {
    await fnCall({ action: 'delete_client', client_id: c.id });
    selectedId = null;
    toast('Cliente eliminado.');
    await loadLoyalty();
  } catch (error) {
    showErr('loyalty-detail-error', error.message);
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Eliminar cliente'; }
  }
}

function renderTiersEditor() {
  const wrap = $('loyalty-tiers-editor');
  if (!wrap) return;
  const names = { gold: 'Nivel 1 · Dorado', green: 'Nivel 2 · Verde', violet: 'Nivel 3 · Violeta' };
  wrap.innerHTML = '';
  ['gold', 'green', 'violet'].forEach(tier => {
    const data = tiers.find(item => item.tier === tier) || { tier, discounts: {} };
    let slots = '';
    for (let i = 1; i <= 8; i += 1) {
      const value = (data.discounts && data.discounts[String(i)]) || '';
      slots += `<label class="tier-slot"><span>Sello ${i}</span><input type="text" maxlength="24" placeholder="Sin beneficio" value="${esc(value)}" data-tier="${tier}" data-slot="${i}" aria-label="Beneficio del sello ${i} para nivel ${tierName(tier)}"></label>`;
    }
    const card = document.createElement('div');
    card.className = `tier-editor tier-editor--${tier}`;
    card.innerHTML = `
      <div class="tier-editor__head">
        <strong>${names[tier]}</strong>
        <span class="tier-badge tier-badge--${tier}">${tierName(tier)}</span>
      </div>
      <div class="tier-editor__grid">${slots}</div>`;
    wrap.appendChild(card);
  });
}

async function saveTiers() {
  showErr('loyalty-tiers-error', '');
  const button = $('loyalty-tiers-save');
  if (button) { button.disabled = true; button.textContent = 'Guardando'; }
  try {
    const byTier = { gold: {}, green: {}, violet: {} };
    document.querySelectorAll('#loyalty-tiers-editor input[data-tier]').forEach(input => {
      const value = input.value.trim();
      if (value) byTier[input.dataset.tier][input.dataset.slot] = value;
    });
    for (const tier of ['gold', 'green', 'violet']) {
      await api(`loyalty_tiers?tier=eq.${tier}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { discounts: byTier[tier] }
      });
    }
    toast('Beneficios guardados.');
    await loadLoyalty();
  } catch (error) {
    showErr('loyalty-tiers-error', error.message);
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Guardar beneficios'; }
  }
}

function wire() {
  const form = $('loyalty-client-form');
  if (form) form.addEventListener('submit', createClient);
  const saveButton = $('ld-save');
  if (saveButton) saveButton.addEventListener('click', saveDetail);
  const passForm = $('ld-pass-form');
  if (passForm) passForm.addEventListener('submit', resetPassword);
  const deleteButton = $('ld-delete');
  if (deleteButton) deleteButton.addEventListener('click', deleteClient);

  const minus = $('ld-minus');
  if (minus) minus.addEventListener('click', () => {
    const c = selected();
    if (!c) return;
    c.stamps = Math.max(0, c.stamps - 1);
    syncStamps(c);
  });
  const plus = $('ld-plus');
  if (plus) plus.addEventListener('click', () => {
    const c = selected();
    if (!c) return;
    c.stamps = Math.min(8, c.stamps + 1);
    syncStamps(c);
  });
  const reset = $('ld-reset');
  if (reset) reset.addEventListener('click', () => {
    const c = selected();
    if (!c) return;
    c.stamps = 0;
    syncStamps(c);
  });

  const tierPicker = document.querySelector('.tier-picker');
  if (tierPicker) {
    tierPicker.addEventListener('click', event => {
      const button = event.target.closest('button[data-tier]');
      if (!button) return;
      setTier(button.dataset.tier);
    });
  }

  const clientList = $('loyalty-clients-list');
  if (clientList) {
    clientList.addEventListener('click', event => {
      const button = event.target.closest('[data-sel]');
      if (!button) return;
      selectedId = button.dataset.sel;
      const serviceInput = $('ld-service');
      const amountInput = $('ld-amount');
      if (serviceInput) serviceInput.value = '';
      if (amountInput) amountInput.value = '';
      renderClients();
      renderDetail();
      loadHistory(selectedId);
      const selectedButton = clientList.querySelector(`[data-sel="${selectedId}"]`);
      if (selectedButton) selectedButton.focus({ preventScroll: true });
    });
  }

  const saveTiersButton = $('loyalty-tiers-save');
  if (saveTiersButton) saveTiersButton.addEventListener('click', saveTiers);

  document.addEventListener('alubstech:panel-ready', loadLoyalty);
  document.addEventListener('click', event => {
    const tab = event.target.closest && event.target.closest('#tab-loyalty');
    if (tab) loadLoyalty();
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
else wire();
