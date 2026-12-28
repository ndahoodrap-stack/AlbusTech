import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const SESSION_KEY = 'albustech-client-session';
const dom = {
  loginView: document.getElementById('login-view'),
  cardView: document.getElementById('card-view'),
  loginForm: document.getElementById('login-form'),
  username: document.getElementById('username'),
  password: document.getElementById('password'),
  loginError: document.getElementById('login-error'),
  logoutBtn: document.getElementById('logout-btn'),
  clientName: document.getElementById('client-name'),
  clientIdentityName: document.getElementById('client-identity-name'),
  clientIdentityProgress: document.getElementById('client-identity-progress'),
  tierLabel: document.getElementById('tier-label'),
  stamps: document.getElementById('client-slots'),
  statStamps: document.getElementById('stat-stamps'),
  statNext: document.getElementById('stat-next'),
  statNextNote: document.getElementById('stat-next-note'),
  statTier: document.getElementById('stat-tier'),
  frontCard: document.getElementById('client-card-front'),
  backCard: document.getElementById('client-card-back'),
  flipCard: document.getElementById('client-flip-card'),
  flipBtn: document.getElementById('client-flip-btn'),
  flipHint: document.getElementById('client-flip-hint'),
  historyList: document.getElementById('history-list'),
  historyState: document.getElementById('history-state'),
  historyCount: document.getElementById('history-count'),
};

const TIER_NAMES = { gold: 'Nivel 1 · Dorado', green: 'Nivel 2 · Verde', violet: 'Nivel 3 · Violeta' };
const TIER_SEAL_COLORS = { gold: '#d7a93e', green: '#3fae63', violet: '#a86ae0' };

// Logo AlbusTech adaptativo: usa var(--gold) y var(--gold-light) del tier actual
// Basado en AlbusTechLOGO.svg - circuit style logo
const LOGO_SVG = `<svg class="logo-albustech" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 640" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><defs><linearGradient id="albus-gold-grad" x1="25%" y1="80%" x2="75%" y2="20%"><stop offset="0%" stop-color="var(--gold-light, #f1cf75)" /><stop offset="45%" stop-color="var(--gold, #d7a93e)" /><stop offset="100%" stop-color="var(--gold-dark, #b98727)" /></linearGradient><linearGradient id="albus-text-grad" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="var(--gold-light, #f1cf75)" /><stop offset="50%" stop-color="var(--gold, #d7a93e)" /><stop offset="100%" stop-color="var(--gold-dark, #b98727)" /></linearGradient><clipPath id="albus-left-clip"><polygon points="0,0 515,0 330,640 0,640" /></clipPath><clipPath id="albus-right-clip"><polygon points="529,0 800,0 800,640 344,640" /></clipPath><g id="albus-circuit-traces" fill="none" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="306,216 345,216 364,234 402,234 414,223 426,223" /><polyline points="306,227 325,227" /><polyline points="306,248 345,248 362,265 404,265" /><polyline points="346,271 394,271 411,254 446,254" /><polyline points="317,285 375,285 391,301 432,301" /><polyline points="483,234 468,234" /><polyline points="494,249 448,249" /><polyline points="483,267 464,267 446,285 433,285" /><polyline points="494,284 475,284 460,299 445,299" /></g><g id="albus-circuit-nodes"><circle cx="325" cy="227" r="3.8" /><circle cx="426" cy="223" r="3.8" /><circle cx="404" cy="265" r="3.8" /><circle cx="346" cy="271" r="3.8" /><circle cx="446" cy="254" r="3.8" /><circle cx="432" cy="301" r="3.8" /><circle cx="468" cy="234" r="3.8" /><circle cx="433" cy="285" r="3.8" /><circle cx="445" cy="299" r="3.8" /></g><mask id="albus-left-cutout"><rect x="0" y="0" width="800" height="640" fill="#FFFFFF" /><use href="#albus-circuit-traces" stroke="#000000" /><use href="#albus-circuit-nodes" fill="#000000" /></mask></defs><g clip-path="url(#albus-left-clip)" mask="url(#albus-left-cutout)"><path d="M316,192 H484 A10,10 0 0 1 494,202 V310 A10,10 0 0 1 484,320 H316 A10,10 0 0 1 306,310 V202 A10,10 0 0 1 316,192 Z M321,203 A4,4 0 0 0 317,207 V305 A4,4 0 0 0 321,309 H479 A4,4 0 0 0 483,305 V207 A4,4 0 0 0 479,203 Z" fill="url(#albus-gold-grad)" fill-rule="evenodd" /><rect x="319" y="205" width="162" height="102" rx="3" fill="url(#albus-gold-grad)" opacity="0.92" /><polygon points="384,320 416,320 422,337 378,337" fill="url(#albus-gold-grad)" /><polygon points="347,337 453,337 458,346 342,346" fill="url(#albus-gold-grad)" /></g><g clip-path="url(#albus-right-clip)"><rect x="306" y="192" width="188" height="128" rx="10" ry="10" fill="var(--ink-a, #0b0500)" stroke="url(#albus-gold-grad)" stroke-width="2.5" /><rect x="317" y="203" width="166" height="106" rx="4" ry="4" fill="var(--ink-a, #0b0500)" stroke="url(#albus-gold-grad)" stroke-width="2" /><polygon points="384,320 416,320 422,337 378,337" fill="var(--ink-a, #0b0500)" stroke="url(#albus-gold-grad)" stroke-width="2" /><polygon points="347,337 453,337 458,346 342,346" fill="var(--ink-a, #0b0500)" stroke="url(#albus-gold-grad)" stroke-width="2" /><use href="#albus-circuit-traces" stroke="url(#albus-gold-grad)" /><use href="#albus-circuit-nodes" fill="url(#albus-gold-grad)" /></g><path d="M 412,168 C 452,132 484,121 495,135 C 508,152 485,216 436,285 C 387,354 331,401 312,388 C 299,379 306,348 327,310 C 314,342 311,368 321,375 C 336,385 385,340 429,277 C 473,214 493,157 482,144 C 473,133 446,143 412,168 Z" fill="url(#albus-gold-grad)" stroke="var(--gold-dark, #b98727)" stroke-width="0.8" /><g fill="url(#albus-text-grad)" stroke="var(--gold-dark, #b98727)" stroke-width="1.1" stroke-linejoin="round"><path d="M 206,412 L 218,412 L 228,456 L 220,456 L 218,446 L 206,446 L 204,456 L 196,456 Z M 207.5,439 L 216.5,439 L 212,419 Z" /><path d="M 248,412 L 256,412 L 256,449 L 273,449 L 273,456 L 248,456 Z" /><path d="M 294,412 L 313,412 L 318,417 L 318,429 L 314,433 L 319,438 L 319,451 L 314,456 L 294,456 Z M 302,419 L 302,430 L 310,430 L 311,428 L 311,421 L 310,419 Z M 302,437 L 302,449 L 311,449 L 312,447 L 312,439 L 311,437 Z" /><path d="M 341,412 L 349,412 L 349,448 L 351,449 L 358,449 L 360,448 L 360,412 L 368,412 L 368,450 L 362,456 L 347,456 L 341,450 Z" /><path d="M 394,412 L 411,412 L 416,417 L 416,423 L 408,423 L 408,419 L 397,419 L 396,421 L 396,428 L 398,430 L 411,430 L 416,435 L 416,451 L 411,456 L 394,456 L 389,451 L 389,444 L 397,444 L 397,449 L 408,449 L 409,448 L 409,438 L 407,437 L 394,437 L 389,432 L 389,417 Z" /><path d="M 435,412 L 463,412 L 463,419 L 453,419 L 453,456 L 445,456 L 445,419 L 435,419 Z" /><path d="M 483,412 L 508,412 L 508,419 L 491,419 L 491,430 L 505,430 L 505,437 L 491,437 L 491,449 L 508,449 L 508,456 L 483,456 Z" /><path d="M 534,412 L 550,412 L 555,417 L 555,425 L 547,425 L 547,420 L 546,419 L 537,419 L 536,420 L 536,448 L 537,449 L 546,449 L 547,448 L 547,442 L 555,442 L 555,451 L 550,456 L 534,456 L 528,450 L 528,418 Z" /><path d="M 576,412 L 584,412 L 584,430 L 596,430 L 596,412 L 604,412 L 604,456 L 596,456 L 596,437 L 584,437 L 584,456 L 576,456 Z" /></g><g fill="none" stroke="var(--gold-dark, #b98727)" stroke-width="2.1" stroke-linecap="square" stroke-linejoin="miter"><polyline points="145,480 135,480 132,483 132,489 135,492 143,492 146,495 146,502 143,505 134,505 131,502" /><polyline points="184,480 171,480 171,505 184,505" /><line x1="171" y1="492" x2="181" y2="492" /><polyline points="210,505 210,480 221,480 224,483 224,489 221,492 210,492" /><line x1="219" y1="492" x2="224" y2="505" /><polyline points="249,480 256,505 263,480" /><line x1="292" y1="480" x2="292" y2="505" /><polyline points="335,483 332,480 324,480 321,483 321,502 324,505 332,505 335,502" /><line x1="364" y1="480" x2="364" y2="505" /><polygon points="395,480 404,480 407,483 407,502 404,505 395,505 392,502 392,483" /><line x1="435" y1="480" x2="450" y2="480" /><line x1="442.5" y1="492" x2="442.5" y2="505" /><polyline points="488,480 475,480 475,505 488,505" /><line x1="475" y1="492" x2="485" y2="492" /><line x1="480" y1="475" x2="485" y2="471" /><polyline points="527,483 524,480 516,480 513,483 513,502 516,505 524,505 527,502" /><polyline points="552,505 552,480 566,505 566,480" /><line x1="595" y1="480" x2="595" y2="505" /><polyline points="637,483 634,480 626,480 623,483 623,502 626,505 634,505 637,502" /><polygon points="665,480 674,480 677,483 677,502 674,505 665,505 662,502 662,483" /></g></svg>`;

// Sello adaptado de albustechsello.svg: hereda el color del nivel con currentColor
// y la pantalla toma el tono claro del sello. Los ids se numeran por sello para
// que varios SVG inline no compartan defs.
function sealSvg(uid) {
  const top = `seal-top-${uid}`;
  const bottom = `seal-bottom-${uid}`;
  const orbit = `seal-orbit-${uid}`;
  return `<svg class="stamp-seal" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" aria-hidden="true" focusable="false"><defs><path id="${top}" d="M 62,200 A 138,138 0 1,1 338,200" /><path id="${bottom}" d="M 52,200 A 148,148 0 0,0 348,200" /><mask id="${orbit}"><rect x="0" y="0" width="400" height="400" fill="#fff" /><ellipse cx="200" cy="200" rx="34" ry="86" transform="rotate(32 200 200)" fill="#000" /></mask></defs><g fill="none" stroke="currentColor" stroke-width="6"><circle cx="200" cy="200" r="186" /><circle cx="200" cy="200" r="176" stroke-width="1.5" /><circle cx="200" cy="200" r="112" stroke-width="2.5" /><circle cx="62" cy="200" r="3" fill="currentColor" stroke="none" /><circle cx="338" cy="200" r="3" fill="currentColor" stroke="none" /></g><g fill="currentColor" stroke="none" font-family="'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-weight="800"><text font-size="25" letter-spacing="7"><textPath href="#${top}" startOffset="50%" text-anchor="middle">ALBUSTECH</textPath></text><text font-size="14.5" font-weight="600" letter-spacing="4.5"><textPath href="#${bottom}" startOffset="50%" text-anchor="middle">SERVICIO TÉCNICO</textPath></text></g><g transform="translate(0, 2)"><g mask="url(#${orbit})"><rect x="142" y="156" width="116" height="72" rx="7" fill="var(--seal-screen, #fff)" stroke="currentColor" stroke-width="4.5" /><rect x="149" y="163" width="102" height="58" rx="3" fill="var(--seal-screen, #fff)" stroke="currentColor" stroke-width="1.5" /><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="149,176 172,176 182,186 196,186" /><polyline points="149,192 166,192 174,200 186,200" /><polyline points="149,208 164,208 170,213" /><polyline points="251,182 232,182 224,190" /><polyline points="251,202 228,202 218,212 206,212" /></g><g fill="currentColor" stroke="none"><circle cx="198" cy="186" r="2.2" /><circle cx="188" cy="200" r="2.2" /><circle cx="172" cy="213" r="2.2" /><circle cx="222" cy="190" r="2.2" /><circle cx="204" cy="212" r="2.2" /></g><path d="M 191,228 L 188,241 M 209,228 L 212,241" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" /><path d="M 172,242 L 228,242" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" /></g><path d="M 226,125 C 246,133 238,176 212,216 C 186,256 156,278 144,268 C 138,263 141,248 150,230" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" /><path d="M 226,125 C 218,122 206,130 194,144" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" /></g></svg>`;
}

const HISTORY_ICONS = {
  card: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="M3 10h18" /><path d="M7 14.5h4" /></svg>',
  tier: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.5l2.5 5 5.5.8-4 3.9.9 5.5L12 16.1 7.1 18.7 8 13.2 4 9.3l5.5-.8z" /></svg>'
};
const HISTORY_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

let session = readSession();

function readSession() {
  try { const raw = localStorage.getItem(SESSION_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
function storeSession(data, username, resetName) {
  const expiresIn = Number(data.expires_in) || 3600;
  session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || (session && session.refresh_token) || '',
    expires_at: Date.now() + expiresIn * 1000,
    username: username || (session && session.username) || '',
    name: resetName ? '' : (session && session.name) || '',
    ts: Date.now()
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}
function clearSession() { session = null; localStorage.removeItem(SESSION_KEY); }
function show(el, on) { if (el) el.hidden = !on; }
function showError(msg) { dom.loginError.textContent = msg; dom.loginError.hidden = false; }
function hideError() { dom.loginError.hidden = true; dom.loginError.textContent = ''; }

async function authFetch(path, options = {}) {
  const headers = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', ...(options.headers || {}) };
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error_description || data.msg || data.message || 'Error de acceso');
  return data;
}
async function ensureSession() {
  if (!session) throw new Error('Sin sesión');
  if (session.expires_at - Date.now() < 60000) {
    const data = await authFetch('token?grant_type=refresh_token', { method:'POST', body: JSON.stringify({ refresh_token: session.refresh_token }) });
    storeSession(data, session.username);
  }
  return session;
}
async function api(path, options = {}) {
  const s = await ensureSession();
  const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json', ...(options.headers||{}) };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...options, headers });
  const data = await res.json().catch(() => null);
  if (res.status === 401) { clearSession(); throw new Error('Sesión vencida'); }
  if (!res.ok) throw new Error((data && (data.message || data.error)) || 'Error');
  return data;
}

async function login(username, password) {
  const raw = username.trim().toLowerCase();
  // Acepta el usuario corto (mapea al dominio interno) o un email completo ya creado.
  const email = raw.includes('@') ? raw : `${raw}@clientes.albustech.app`;
  const data = await authFetch('token?grant_type=password', { method:'POST', body: JSON.stringify({ email, password }) });
  storeSession(data, username.trim(), true);
}

function buildStamp(num, stamps, discounts, tier) {
  const reward = String(discounts[String(num)] || '').trim();
  const marked = num <= stamps;
  const slot = document.createElement('div');
  slot.className = 'stamp-slot' + (reward ? ' has-benefit' : '') + (marked ? ' is-marked' : '');
  slot.setAttribute('role', 'listitem');
  slot.setAttribute('aria-label', `Casilla ${num}${reward ? ', beneficio ' + reward : ', sin beneficio'}${marked ? ', sellada' : ', sin sellar'}`);

  const token = document.createElement('div');
  token.className = 'stamp' + (reward ? ' has-benefit' : '') + (marked ? ' marked' : '');
  token.setAttribute('aria-hidden', 'true');
  token.style.setProperty('--i', String(num));
  if (marked) token.innerHTML = sealSvg(`${tier}-${num}`);
  else token.textContent = String(num);
  slot.appendChild(token);

  if (reward) {
    const benefit = document.createElement('span');
    benefit.className = 'stamp-benefit';
    benefit.textContent = reward;
    slot.appendChild(benefit);
  }
  return slot;
}

function formatHistoryDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getDate()).padStart(2, '0')} ${HISTORY_MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

function tierShort(tier) {
  return ({ gold: 'Dorado', green: 'Verde', violet: 'Violeta' })[tier] || tier || '';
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

function renderHistory(entries) {
  if (!dom.historyList || !dom.historyState) return;
  const list = Array.isArray(entries) ? entries : [];
  dom.historyList.innerHTML = '';
  if (dom.historyCount) {
    dom.historyCount.textContent = list.length
      ? `${String(list.length).padStart(2, '0')} ${list.length === 1 ? 'movimiento' : 'movimientos'}`
      : 'Sin movimientos';
  }
  if (!list.length) {
    dom.historyState.textContent = 'Todavía no hay movimientos registrados en tu tarjeta.';
    dom.historyState.hidden = false;
    return;
  }
  dom.historyState.hidden = true;

  const fragment = document.createDocumentFragment();
  list.forEach((entry, index) => {
    const kind = ['card', 'stamp', 'tier', 'benefit'].includes(entry.kind) ? entry.kind : 'stamp';
    const li = document.createElement('li');
    li.className = `history-item history-item--${kind} reveal`;
    li.style.setProperty('--reveal-delay', `${Math.min(index, 6) * 60}ms`);

    const mark = document.createElement('span');
    mark.className = 'history-item__mark';
    mark.setAttribute('aria-hidden', 'true');
    if (kind === 'stamp' || kind === 'benefit') mark.innerHTML = sealSvg(`hist-${entry.id ?? index}`);
    else mark.innerHTML = HISTORY_ICONS[kind] || HISTORY_ICONS.card;

    const body = document.createElement('div');
    body.className = 'history-item__body';
    const head = document.createElement('div');
    head.className = 'history-item__head';
    const title = document.createElement('strong');
    title.className = 'history-item__title';
    title.textContent = entry.title || 'Movimiento';
    const time = document.createElement('time');
    time.className = 'history-item__date mono';
    time.dateTime = entry.created_at || '';
    time.textContent = formatHistoryDate(entry.created_at);
    head.append(title, time);
    body.appendChild(head);

    if (entry.service_name) {
      const service = document.createElement('p');
      service.className = 'history-item__service';
      const label = document.createElement('span');
      label.textContent = 'Servicio';
      const value = document.createElement('strong');
      value.textContent = entry.service_name;
      service.append(label, value);
      body.appendChild(service);
    }

    if (entry.detail) {
      const detail = document.createElement('p');
      detail.className = 'history-item__detail';
      detail.textContent = entry.detail;
      body.appendChild(detail);
    }

    const meta = document.createElement('div');
    meta.className = 'history-item__meta';
    const delta = Number(entry.stamps_delta) || 0;
    if (delta !== 0) {
      const chip = document.createElement('span');
      chip.className = 'history-chip' + (delta < 0 ? ' is-negative' : '');
      const amount = Math.abs(delta);
      chip.textContent = `${delta > 0 ? '+' : '-'}${amount} ${amount === 1 ? 'sello' : 'sellos'}`;
      meta.appendChild(chip);
    }
    if (entry.amount !== null && entry.amount !== undefined && entry.amount !== '') {
      const amountValue = Number(entry.amount);
      if (Number.isFinite(amountValue)) {
        const chip = document.createElement('span');
        chip.className = 'history-chip history-chip--amount';
        chip.textContent = `Cobrado ${formatHistoryAmount(amountValue)}`;
        meta.appendChild(chip);
      }
    }
    if (kind === 'benefit') {
      const chip = document.createElement('span');
      chip.className = 'history-chip history-chip--benefit';
      chip.textContent = 'Beneficio';
      meta.appendChild(chip);
    }
    if (kind === 'tier' && entry.tier) {
      const chip = document.createElement('span');
      chip.className = 'history-chip';
      chip.textContent = `Nivel ${tierShort(entry.tier)}`;
      meta.appendChild(chip);
    }
    if (kind !== 'card' && entry.stamps_after !== null && entry.stamps_after !== undefined) {
      const after = document.createElement('span');
      after.className = 'history-item__after mono';
      after.textContent = `${Number(entry.stamps_after)} / 8 sellos`;
      meta.appendChild(after);
    }
    if (meta.childElementCount) body.appendChild(meta);

    li.append(mark, body);
    fragment.appendChild(li);
  });
  dom.historyList.appendChild(fragment);
  document.dispatchEvent(new CustomEvent('alubstech:history-rendered'));
}

async function loadHistory() {
  if (!dom.historyList || !dom.historyState) return;
  dom.historyState.hidden = false;
  dom.historyState.textContent = 'Cargando movimientos...';
  try {
    const s = await ensureSession();
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_my_loyalty_history`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' },
      body: '{}'
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error((data && data.message) || 'No se pudo cargar el historial');
    renderHistory(Array.isArray(data) ? data : []);
  } catch (error) {
    dom.historyList.innerHTML = '';
    dom.historyState.hidden = false;
    dom.historyState.textContent = 'No pudimos cargar el historial en este momento. Probá de nuevo en un rato.';
    if (dom.historyCount) dom.historyCount.textContent = 'No disponible';
  }
}

function renderCard(card) {
  const tier = card.tier || 'gold';
  const name = card.name || 'cliente';
  const total = 8;
  const stamps = Math.max(0, Math.min(total, Number(card.stamps) || 0));
  const discounts = card.discounts || {};

  if (session && card.name && session.name !== card.name) {
    session.name = card.name;
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (error) { /* sin almacenamiento */ }
  }
  dom.clientName.textContent = name;
  dom.clientIdentityName.textContent = name;
  dom.clientIdentityProgress.textContent = `${stamps} / ${total}`;
  dom.tierLabel.textContent = TIER_NAMES[tier] || tier;
  dom.statTier.textContent = (TIER_NAMES[tier] || tier).replace('Nivel ', '');
  dom.frontCard.className = `card tier-${tier}`;
  dom.backCard.className = `card tier-${tier}`;

  // Inject adaptive logo into brand-mark on front card (uses CSS vars --gold/--gold-light from tier)
  const frontBrandMark = dom.frontCard.querySelector('.brand-mark');
  if (frontBrandMark) frontBrandMark.innerHTML = LOGO_SVG;

  dom.stamps.innerHTML = '';
  for (let i = 1; i <= total; i++) dom.stamps.appendChild(buildStamp(i, stamps, discounts, tier));

  dom.statStamps.textContent = `${stamps} / ${total}`;
  let next = null;
  for (let i = stamps + 1; i <= total; i++) {
    if (discounts[String(i)]) { next = { i, v: discounts[String(i)] }; break; }
  }
  if (next) { dom.statNext.textContent = next.v; dom.statNextNote.textContent = `En el sello ${next.i}.`; }
  else { dom.statNext.textContent = stamps >= total ? 'Completa' : '-'; dom.statNextNote.textContent = stamps >= total ? '¡Tarjeta completa!' : 'Sin beneficios configurados por delante.'; }
}

function toggleClientFlip(force) {
  if (!dom.flipCard) return;
  const flipped = typeof force === 'boolean' ? force : !dom.flipCard.classList.contains('is-flipped');
  dom.flipCard.classList.toggle('is-flipped', flipped);
  dom.flipCard.setAttribute('aria-pressed', String(flipped));
  dom.flipCard.setAttribute('aria-label', flipped ? 'Girar tarjeta para ver el anverso' : 'Girar tarjeta para ver los sellos');
  if (dom.flipBtn) { dom.flipBtn.textContent = flipped ? 'Volver al anverso' : 'Ver mis sellos'; dom.flipBtn.setAttribute('aria-pressed', String(flipped)); }
  if (dom.flipHint) dom.flipHint.textContent = flipped
    ? 'Aquí están tus sellos. Pulsá para volver al anverso.'
    : 'Pulsá la tarjeta o usá el botón para girarla.';
}

async function loadCard() {
  const s = await ensureSession();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_my_loyalty_card`, {
    method:'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type':'application/json' },
    body: '{}'
  });
  const data = await res.json().catch(()=>null);
  if (!res.ok) throw new Error((data && data.message) || 'No se pudo cargar la tarjeta');
  if (!data) throw new Error('Tu usuario no tiene una tarjeta asignada. Consultá al taller.');
  renderCard(data);
  dom.loginView.classList.add('hidden');
  dom.cardView.classList.remove('hidden');
  dom.logoutBtn.classList.remove('hidden');
  document.body.classList.add('client-active');
  document.body.dataset.tier = data.tier || 'gold';
  window.scrollTo({ top: 0, behavior: 'auto' });
  document.dispatchEvent(new CustomEvent('alubstech:card-ready', { detail: { tier: data.tier || 'gold' } }));
  loadHistory();
}

async function boot() {
  dom.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault(); hideError();
    const btn = dom.loginForm.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Entrando...';
    try {
      await login(dom.username.value, dom.password.value);
      await loadCard();
    } catch (err) {
      const msg = String(err.message || '');
      let text = msg;
      if (/invalid login credentials/i.test(msg)) text = 'Usuario o contraseña incorrectos. Fijate que el usuario sea el que te dio el taller.';
      else if (/email not confirmed/i.test(msg)) text = 'La cuenta todavía no está confirmada. Pedile al taller que la revise.';
      else if (/too many requests|rate limit/i.test(msg)) text = 'Demasiados intentos. Esperá un momento y probá de nuevo.';
      showError(text);
      clearSession();
    } finally { btn.disabled = false; btn.textContent = 'Entrar'; }
  });
  dom.logoutBtn.addEventListener('click', () => { clearSession(); try { localStorage.removeItem('alubstech-unified-session'); } catch {}; location.reload(); });

  dom.flipCard.addEventListener('click', () => toggleClientFlip());
  dom.flipCard.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleClientFlip(); }
  });
  dom.flipBtn.addEventListener('click', () => toggleClientFlip());
  toggleClientFlip(false);

  if (session) {
    try { await loadCard(); } catch { clearSession(); }
  }
}
boot();
