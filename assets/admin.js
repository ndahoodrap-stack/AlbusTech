import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import {
  todayISO, fmtDayLong, timeLabel,
  capitalize, el
} from './lib.js';

const SESSION_KEY = 'alubstech-admin-session';
const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const state = {
  bookings: [],
  services: [],
  closures: [],
  blocks: [],
  hours: [],
  loading: false,
  tab: 'bookings'
};

let session = readSession();

const dom = {};

class AuthError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AuthError';
  }
}

/* ------------------------------------------------------------------ */
/* Acceso                                                              */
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

function storeSession(data, email) {
  const expiresIn = Number(data.expires_in) || 3600;
  session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || (session && session.refresh_token) || '',
    expires_at: Date.now() + expiresIn * 1000,
    email: email || (data.user && data.user.email) || (session && session.email) || ''
  };
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (error) { /* sin almacenamiento */ }
}

function clearSession() {
  session = null;
  try { localStorage.removeItem(SESSION_KEY); } catch (error) { /* sin almacenamiento */ }
}

async function readJson(res) {
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function authCall(path, options = {}) {
  const headers = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: options.method || 'POST',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await readJson(res);
  if (!res.ok) {
    const message = (data && (data.msg || data.message || data.error_description || data.error)) || 'No se pudo completar el acceso.';
    const error = new Error(message);
    error.status = res.status;
    throw error;
  }
  return data;
}

async function refreshSession() {
  if (!session || !session.refresh_token) throw new AuthError('La sesión venció. Volvé a entrar.');
  try {
    const data = await authCall('token?grant_type=refresh_token', {
      method: 'POST',
      body: { refresh_token: session.refresh_token }
    });
    if (!data || !data.access_token) throw new Error('sin token');
    storeSession(data, session.email);
  } catch (error) {
    clearSession();
    throw new AuthError('La sesión venció. Volvé a entrar.');
  }
}

async function ensureSession() {
  if (!session) throw new AuthError('Necesitás iniciar sesión.');
  if (!session.expires_at || session.expires_at - Date.now() < 60000) {
    await refreshSession();
  }
  return session;
}

async function api(path, options = {}) {
  let current = await ensureSession();
  const request = token => {
    const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, Accept: 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.prefer) headers.Prefer = options.prefer;
    return fetch(`${SUPABASE_URL}/rest/v1${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
  };

  let res = await request(current.access_token);
  if (res.status === 401 && !options.retried) {
    await refreshSession();
    current = session;
    res = await request(current.access_token);
    options.retried = true;
  }

  const data = await readJson(res);
  if (res.status === 401) {
    clearSession();
    throw new AuthError('La sesión venció. Volvé a entrar.');
  }
  if (!res.ok) {
    const message = (data && (data.message || data.hint || data.details)) || `La operación falló (${res.status}).`;
    throw new Error(message);
  }
  return data;
}

async function signIn(email, password) {
  const data = await authCall('token?grant_type=password', {
    method: 'POST',
    body: { email, password }
  });
  if (!data || !data.access_token) throw new Error('No se pudo iniciar sesión.');
  storeSession(data, email);
  return data;
}

async function verifyAdminAccess() {
  const rows = await api('/admins?select=user_id&limit=1');
  if (!Array.isArray(rows) || !rows.length) {
    throw new AuthError('Esta cuenta no tiene acceso al panel del taller.');
  }
}

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

boot();

async function boot() {
  cacheDom();
  wireInterface();
  syncTheme();
  setDateMinimums();

  if (!session) {
    showLogin();
    return;
  }

  try {
    await verifyAdminAccess();
    showPanel();
    await loadAll();
  } catch (error) {
    clearSession();
    showLogin(isAuthError(error) ? error.message : 'No pudimos validar la sesión. Volvé a entrar.');
  }
}

function cacheDom() {
  const ids = [
    'admin-boot', 'login-view', 'panel-view', 'login-form', 'login-email', 'login-password',
    'login-error', 'toggle-pass', 'logout-btn', 'theme-toggle', 'refresh-btn', 'updated-note',
    'session-note', 'panel-title', 'stat-pending', 'stat-pending-note', 'stat-today', 'stat-today-note',
    'stat-next', 'stat-next-note', 'stat-upcoming', 'stat-upcoming-note',
    'tab-bookings', 'tab-agenda', 'tab-services', 'tab-hours', 'tab-count',
    'panel-bookings', 'panel-agenda', 'panel-services', 'panel-hours',
    'filter-status', 'filter-range', 'filter-search', 'bookings-count', 'bookings-list',
    'bookings-empty', 'bookings-empty-title', 'bookings-empty-text', 'bookings-error', 'bookings-retry',
    'closures-list', 'closures-empty', 'closure-form', 'closure-day', 'closure-reason', 'closure-error',
    'blocks-list', 'blocks-empty', 'block-form', 'block-day', 'block-start', 'block-end', 'block-reason', 'block-error',
    'services-list', 'services-error', 'services-retry',
    'hours-form', 'hours-editor-body', 'hours-error',
    'confirm-dialog', 'confirm-title', 'confirm-text', 'confirm-accept', 'toast'
  ];
  ids.forEach(id => {
    const key = id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    dom[key] = document.getElementById(id);
  });
}

function isAuthError(error) {
  return Boolean(error && (error.name === 'AuthError' || error.status === 401));
}

function setDateMinimums() {
  const today = todayISO();
  if (dom.closureDay) dom.closureDay.min = today;
  if (dom.blockDay) dom.blockDay.min = today;
}

/* ------------------------------------------------------------------ */
/* Interfaz general                                                    */
/* ------------------------------------------------------------------ */

function wireInterface() {
  if (dom.themeToggle) {
    dom.themeToggle.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('alubstech-theme', next); } catch (error) { /* sin almacenamiento */ }
      syncTheme();
    });
  }

  if (dom.loginForm) dom.loginForm.addEventListener('submit', onLogin);
  if (dom.togglePass) dom.togglePass.addEventListener('click', togglePassword);
  if (dom.logoutBtn) dom.logoutBtn.addEventListener('click', onLogout);
  if (dom.refreshBtn) dom.refreshBtn.addEventListener('click', () => loadAll(true));

  if (dom.filterStatus) dom.filterStatus.addEventListener('change', renderBookings);
  if (dom.filterRange) dom.filterRange.addEventListener('change', renderBookings);
  if (dom.filterSearch) {
    dom.filterSearch.addEventListener('input', () => {
      renderBookings();
    });
  }

  if (dom.bookingsList) {
    dom.bookingsList.addEventListener('click', event => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const card = button.closest('[data-booking]');
      const booking = state.bookings.find(item => item.id === (card && card.dataset.booking));
      if (!booking) return;
      changeBookingStatus(booking, button.dataset.action);
    });
  }

  if (dom.bookingsRetry) dom.bookingsRetry.addEventListener('click', () => loadAll(true));
  if (dom.servicesRetry) dom.servicesRetry.addEventListener('click', () => loadAll(true));

  if (dom.closureForm) dom.closureForm.addEventListener('submit', onAddClosure);
  if (dom.blockForm) dom.blockForm.addEventListener('submit', onAddBlock);
  if (dom.closuresList) dom.closuresList.addEventListener('click', onListDelete);
  if (dom.blocksList) dom.blocksList.addEventListener('click', onListDelete);
  if (dom.servicesList) dom.servicesList.addEventListener('submit', onSaveService);
  if (dom.hoursForm) dom.hoursForm.addEventListener('submit', onSaveHours);

  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  tabs.forEach(tab => {
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', event => {
      const index = tabs.indexOf(tab);
      let nextIndex = null;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
      if (event.key === 'Home') nextIndex = 0;
      if (event.key === 'End') nextIndex = tabs.length - 1;
      if (nextIndex === null) return;
      event.preventDefault();
      activateTab(tabs[nextIndex], true);
    });
  });

  window.addEventListener('error', () => {
    const boot = document.getElementById('admin-boot');
    if (boot) boot.hidden = true;
  });
}

function syncTheme() {
  if (!dom.themeToggle) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  dom.themeToggle.setAttribute('aria-pressed', String(dark));
  dom.themeToggle.setAttribute('aria-label', dark ? 'Activar modo día' : 'Activar modo noche');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#12100D' : '#F2ECE1');
}

function showLogin(message) {
  if (dom.adminBoot) dom.adminBoot.hidden = true;
  if (dom.loginView) dom.loginView.hidden = false;
  if (dom.panelView) dom.panelView.hidden = true;
  if (dom.logoutBtn) dom.logoutBtn.hidden = true;
  if (message) showError(dom.loginError, message);
  else hide(dom.loginError);
  document.title = 'Panel del taller | AlbusTech';
}

function showPanel() {
  if (dom.adminBoot) dom.adminBoot.hidden = true;
  if (dom.loginView) dom.loginView.hidden = true;
  if (dom.panelView) dom.panelView.hidden = false;
  if (dom.logoutBtn) dom.logoutBtn.hidden = false;
  if (dom.sessionNote) {
    dom.sessionNote.textContent = session && session.email
      ? `Sesión iniciada como ${session.email}.`
      : 'Sesión iniciada.';
  }
  document.title = 'Agenda del taller | AlbusTech';
}

async function onLogin(event) {
  event.preventDefault();
  hide(dom.loginError);
  let email = dom.loginEmail.value.trim();
  const password = dom.loginPassword.value;
  // Permite usuario corto "Admin" (mapeado al usuario admin en Supabase Auth)
  if (email.toLowerCase() === 'admin') email = 'admin@alubstech.app';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    showError(dom.loginError, 'Ingresá un email válido.');
    dom.loginEmail.focus();
    return;
  }
  if (!password) {
    showError(dom.loginError, 'Ingresá la contraseña.');
    dom.loginPassword.focus();
    return;
  }

  const submit = dom.loginForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  submit.textContent = 'Entrando';
  try {
    await signIn(email, password);
    await verifyAdminAccess();
    dom.loginForm.reset();
    showPanel();
    await loadAll();
    toast('Sesión iniciada.');
    if (dom.panelTitle) dom.panelTitle.focus();
  } catch (error) {
    clearSession();
    if (isAuthError(error)) {
      showError(dom.loginError, error.message);
    } else if (error.status === 400) {
      showError(dom.loginError, 'Email o contraseña incorrectos.');
    } else {
      showError(dom.loginError, 'No pudimos iniciar sesión. Revisá la conexión y probá de nuevo.');
    }
  } finally {
    submit.disabled = false;
    submit.textContent = 'Entrar al panel';
  }
}

function togglePassword() {
  const isPassword = dom.loginPassword.type === 'password';
  dom.loginPassword.type = isPassword ? 'text' : 'password';
  dom.togglePass.setAttribute('aria-pressed', String(isPassword));
  dom.togglePass.textContent = isPassword ? 'Ocultar' : 'Mostrar';
}

async function onLogout() {
  if (session) {
    try {
      await authCall('logout', { method: 'POST', token: session.access_token });
    } catch (error) { /* el token local se descarta igual */ }
  }
  clearSession();
  try { localStorage.removeItem('alubstech-unified-session'); } catch {}
  resetPanel();
  showLogin();
  toast('Sesión cerrada.');
  const heading = document.getElementById('login-title');
  if (heading) heading.focus();
}

function resetPanel() {
  state.bookings = [];
  state.services = [];
  state.closures = [];
  state.blocks = [];
  state.hours = [];
  if (dom.bookingsList) dom.bookingsList.innerHTML = '';
  if (dom.servicesList) dom.servicesList.innerHTML = '';
  if (dom.closuresList) dom.closuresList.innerHTML = '';
  if (dom.blocksList) dom.blocksList.innerHTML = '';
  if (dom.hoursEditorBody) dom.hoursEditorBody.innerHTML = '';
}

/* ------------------------------------------------------------------ */
/* Datos                                                               */
/* ------------------------------------------------------------------ */

async function loadAll(announce = false) {
  if (state.loading) return;
  state.loading = true;
  hide(dom.bookingsError);
  hide(dom.servicesError);
  if (dom.refreshBtn) {
    dom.refreshBtn.disabled = true;
    dom.refreshBtn.textContent = 'Actualizando';
  }

  const tasks = {
    bookings: api('/bookings?select=id,code,day,start_time,end_time,customer_name,phone,email,notes,status,service_id,created_at,services(name,duration_min)&order=day.asc,start_time.asc&limit=1000'),
    services: api('/services?select=id,slug,name,description,duration_min,price_note,active,sort_order&order=sort_order.asc'),
    closures: api('/closures?select=id,day,reason&order=day.asc'),
    blocks: api('/time_blocks?select=id,day,start_time,end_time,reason&order=day.asc,start_time.asc'),
    hours: api('/business_hours?select=weekday,is_open,open_time,close_time,break_start,break_end&order=weekday.asc')
  };

  const entries = Object.entries(tasks);
  const results = await Promise.allSettled(entries.map(([, promise]) => promise));

  let authFailure = null;
  results.forEach((result, index) => {
    const key = entries[index][0];
    if (result.status === 'fulfilled') {
      if (key === 'bookings') state.bookings = Array.isArray(result.value) ? result.value : [];
      if (key === 'services') state.services = Array.isArray(result.value) ? result.value : [];
      if (key === 'closures') state.closures = Array.isArray(result.value) ? result.value : [];
      if (key === 'blocks') state.blocks = Array.isArray(result.value) ? result.value : [];
      if (key === 'hours') state.hours = Array.isArray(result.value) ? result.value : [];
    } else {
      if (isAuthError(result.reason)) authFailure = result.reason;
      if (key === 'bookings') show(dom.bookingsError);
      if (key === 'services') show(dom.servicesError);
    }
  });

  if (authFailure) {
    state.loading = false;
    if (dom.refreshBtn) {
      dom.refreshBtn.disabled = false;
      dom.refreshBtn.textContent = 'Actualizar datos';
    }
    clearSession();
    resetPanel();
    showLogin(authFailure.message);
    return;
  }

  renderAll();
  if (dom.updatedNote) {
    const now = new Date();
    dom.updatedNote.textContent = `Actualizado ${now.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}`;
  }
  if (announce) toast('Datos actualizados.');

  state.loading = false;
  if (dom.refreshBtn) {
    dom.refreshBtn.disabled = false;
    dom.refreshBtn.textContent = 'Actualizar datos';
  }
}

function renderAll() {
  renderBookings();
  renderClosures();
  renderBlocks();
  renderServices();
  renderHours();
  renderStats();
}

/* ------------------------------------------------------------------ */
/* Turnos                                                              */
/* ------------------------------------------------------------------ */

function statusText(status) {
  const map = { pendiente: 'Pendiente', confirmada: 'Confirmada', completada: 'Completada', cancelada: 'Cancelada' };
  return map[status] || status;
}

function bookingService(booking) {
  if (!booking) return null;
  if (Array.isArray(booking.services)) return booking.services[0] || null;
  return booking.services || null;
}

function renderStats() {
  const today = todayISO();
  const pending = state.bookings.filter(booking => booking.status === 'pendiente');
  const todayActive = state.bookings.filter(booking => booking.day === today && (booking.status === 'pendiente' || booking.status === 'confirmada'));
  const upcomingActive = state.bookings
    .filter(booking => booking.day >= today && (booking.status === 'pendiente' || booking.status === 'confirmada'))
    .sort((a, b) => `${a.day}${a.start_time}`.localeCompare(`${b.day}${b.start_time}`));
  const next = upcomingActive[0] || null;

  if (dom.statPending) dom.statPending.textContent = String(pending.length);
  if (dom.statPendingNote) {
    dom.statPendingNote.textContent = pending.length
      ? (pending.length === 1 ? 'Un turno esperando confirmación.' : `${pending.length} turnos esperando confirmación.`)
      : 'No hay turnos por confirmar.';
  }
  if (dom.statToday) dom.statToday.textContent = String(todayActive.length);
  if (dom.statTodayNote) {
    dom.statTodayNote.textContent = todayActive.length
      ? `Turnos activos para ${capitalize(fmtDayLong(today))}.`
      : 'Hoy no hay turnos activos.';
  }
  if (dom.statNext) {
    dom.statNext.textContent = next ? timeLabel(next.start_time) : 'Sin turnos';
  }
  if (dom.statNextNote) {
    dom.statNextNote.textContent = next
      ? `${capitalize(fmtDayLong(next.day))} · ${next.customer_name}`
      : 'No hay turnos próximos.';
  }
  if (dom.statUpcoming) dom.statUpcoming.textContent = String(upcomingActive.length);
  if (dom.statUpcomingNote) {
    dom.statUpcomingNote.textContent = upcomingActive.length
      ? 'Turnos activos por delante.'
      : 'La agenda próxima está vacía.';
  }
  if (dom.tabCount) dom.tabCount.textContent = String(pending.length);
}

function renderBookings() {
  if (!dom.bookingsList) return;
  const status = dom.filterStatus ? dom.filterStatus.value : 'todas';
  const range = dom.filterRange ? dom.filterRange.value : 'proximos';
  const search = dom.filterSearch ? dom.filterSearch.value.trim().toLowerCase() : '';
  const today = todayISO();

  let rows = state.bookings.slice();
  if (status !== 'todas') rows = rows.filter(booking => booking.status === status);
  if (range === 'proximos') rows = rows.filter(booking => booking.day >= today);
  if (range === 'hoy') rows = rows.filter(booking => booking.day === today);
  if (range === 'pasados') rows = rows.filter(booking => booking.day < today);

  if (search) {
    rows = rows.filter(booking => {
      const service = bookingService(booking);
      return [booking.code, booking.customer_name, booking.phone, booking.email, service && service.name]
        .filter(Boolean).join(' ').toLowerCase().includes(search);
    });
  }

  rows.sort((a, b) => {
    const left = `${a.day} ${a.start_time}`;
    const right = `${b.day} ${b.start_time}`;
    return range === 'pasados' ? right.localeCompare(left) : left.localeCompare(right);
  });

  dom.bookingsList.innerHTML = '';
  const fragment = document.createDocumentFragment();
  rows.forEach(booking => fragment.appendChild(renderBookingCard(booking)));
  dom.bookingsList.appendChild(fragment);

  if (dom.bookingsCount) {
    dom.bookingsCount.textContent = rows.length === 1 ? '1 turno' : `${rows.length} turnos`;
  }

  const showEmpty = rows.length === 0;
  if (dom.bookingsEmpty) dom.bookingsEmpty.hidden = !showEmpty;
  if (showEmpty) {
    let title = 'No hay turnos para mostrar';
    let text = 'Probá con otro filtro o esperá a que entre una reserva nueva.';
    if (!state.bookings.length) {
      title = 'Todavía no hay reservas';
      text = 'Cuando alguien reserve desde el sitio, el turno aparece acá para confirmar.';
    } else if (range === 'hoy') {
      title = 'Hoy no hay turnos';
      text = 'Podés revisar los próximos turnos o cambiar el filtro de fechas.';
    } else if (search) {
      title = 'No encontramos coincidencias';
      text = 'Probá con otro nombre, teléfono o código de turno.';
    }
    if (dom.bookingsEmptyTitle) dom.bookingsEmptyTitle.textContent = title;
    if (dom.bookingsEmptyText) dom.bookingsEmptyText.textContent = text;
  }

  renderStats();
}

function renderBookingCard(booking) {
  const service = bookingService(booking);
  const card = el('article', {
    class: `booking-card booking-card--${booking.status}`,
    dataset: { booking: booking.id }
  });

  const head = el('div', { class: 'booking-card__head' }, [
    el('div', {}, [
      el('p', { class: 'booking-card__code', text: booking.code }),
      el('p', { class: 'booking-card__when', text: `${capitalize(fmtDayLong(booking.day))} · ${timeLabel(booking.start_time)} a ${timeLabel(booking.end_time)}` })
    ]),
    el('span', { class: 'stamp', dataset: { status: booking.status }, text: statusText(booking.status) })
  ]);
  card.appendChild(head);

  const facts = el('dl', { class: 'booking-card__grid' }, [
    metaPair('Cliente', booking.customer_name),
    metaPair('Teléfono', booking.phone, booking.phone ? `tel:${booking.phone.replace(/\s/g, '')}` : null),
    metaPair('Email', booking.email || 'Sin email', booking.email ? `mailto:${booking.email}` : null),
    metaPair('Servicio', service ? service.name : 'Servicio no disponible')
  ]);
  card.appendChild(facts);

  if (booking.notes) {
    card.appendChild(el('p', { class: 'booking-card__notes' }, [
      el('span', { class: 'mono-label', text: 'Nota del cliente' }),
      el('span', { text: booking.notes })
    ]));
  }

  const actions = el('div', { class: 'booking-card__actions' });
  const addAction = (label, status, primary = false) => {
    const button = el('button', {
      class: `btn btn--small${primary ? ' btn--primary' : ''}`,
      type: 'button',
      dataset: { action: status },
      'aria-label': `${label} ${booking.code}`
    }, label);
    actions.appendChild(button);
  };

  if (booking.status === 'pendiente') {
    addAction('Confirmar', 'confirmada', true);
    addAction('Cancelar', 'cancelada');
  } else if (booking.status === 'confirmada') {
    addAction('Completar', 'completada', true);
    addAction('Cancelar', 'cancelada');
  } else {
    addAction('Reabrir', 'pendiente');
  }
  card.appendChild(actions);
  return card;
}

function metaPair(label, value, href) {
  const dd = el('dd');
  if (href) {
    dd.appendChild(el('a', { href, text: value }));
  } else {
    dd.appendChild(document.createTextNode(value || 'Sin dato'));
  }
  return el('div', {}, [
    el('dt', { text: label }),
    dd
  ]);
}

async function changeBookingStatus(booking, status) {
  if (status === booking.status) return;
  const labels = {
    confirmada: ['Confirmar turno', `¿Confirmás el turno ${booking.code} de ${booking.customer_name}?`],
    completada: ['Completar turno', `¿Marcás como completado el turno ${booking.code}?`],
    cancelada: ['Cancelar turno', `Se libera el horario del ${capitalize(fmtDayLong(booking.day))} a las ${timeLabel(booking.start_time)}. El turno queda como cancelado, no se borra.`],
    pendiente: ['Reabrir turno', `El turno ${booking.code} vuelve a quedar pendiente de confirmación.`]
  };
  const [title, message] = labels[status] || ['Cambiar estado', '¿Confirmás el cambio?'];
  const ok = await askConfirm(title, message, status === 'cancelada' ? 'Sí, cancelar' : 'Confirmar');
  if (!ok) return;

  const card = dom.bookingsList && dom.bookingsList.querySelector(`[data-booking="${booking.id}"]`);
  if (card) {
    card.classList.add('is-busy');
    card.querySelectorAll('button').forEach(button => { button.disabled = true; });
  }

  try {
    const rows = await api(`/bookings?id=eq.${booking.id}`, {
      method: 'PATCH',
      body: { status },
      prefer: 'return=representation'
    });
    const updated = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (updated) Object.assign(booking, updated);
    else booking.status = status;
    renderBookings();
    const updatedCard = dom.bookingsList && dom.bookingsList.querySelector(`[data-booking="${booking.id}"]`);
    if (updatedCard) {
      updatedCard.tabIndex = -1;
      updatedCard.focus();
    } else if (dom.filterStatus) {
      dom.filterStatus.focus();
    }
    toast(`Turno ${booking.code}: ${statusText(status).toLowerCase()}.`);
  } catch (error) {
    if (isAuthError(error)) {
      clearSession();
      showLogin(error.message);
      return;
    }
    toast(`No se pudo cambiar el turno: ${error.message}`);
    renderBookings();
  }
}

/* ------------------------------------------------------------------ */
/* Cierres y bloqueos                                                  */
/* ------------------------------------------------------------------ */

function renderClosures() {
  if (!dom.closuresList) return;
  dom.closuresList.innerHTML = '';
  const rows = state.closures.slice().sort((a, b) => a.day.localeCompare(b.day));
  rows.forEach(closure => {
    dom.closuresList.appendChild(el('li', { class: 'mini-item' }, [
      el('div', {}, [
        el('strong', { text: capitalize(fmtDayLong(closure.day)) }),
        el('span', { class: 'mini-item__meta', text: closure.reason || 'Cerrado' })
      ]),
      el('button', {
        class: 'btn btn--small btn--row',
        type: 'button',
        dataset: { delete: 'closure', id: closure.id, label: capitalize(fmtDayLong(closure.day)) }
      }, 'Eliminar')
    ]));
  });
  if (dom.closuresEmpty) dom.closuresEmpty.hidden = rows.length > 0;
}

function renderBlocks() {
  if (!dom.blocksList) return;
  dom.blocksList.innerHTML = '';
  const rows = state.blocks.slice().sort((a, b) => `${a.day}${a.start_time}`.localeCompare(`${b.day}${b.start_time}`));
  rows.forEach(block => {
    dom.blocksList.appendChild(el('li', { class: 'mini-item' }, [
      el('div', {}, [
        el('strong', { text: `${capitalize(fmtDayLong(block.day))}, ${timeLabel(block.start_time)} a ${timeLabel(block.end_time)}` }),
        el('span', { class: 'mini-item__meta', text: block.reason || 'No disponible' })
      ]),
      el('button', {
        class: 'btn btn--small btn--row',
        type: 'button',
        dataset: { delete: 'block', id: block.id, label: `${fmtDayLong(block.day)} ${timeLabel(block.start_time)}` }
      }, 'Eliminar')
    ]));
  });
  if (dom.blocksEmpty) dom.blocksEmpty.hidden = rows.length > 0;
}

async function onAddClosure(event) {
  event.preventDefault();
  hide(dom.closureError);
  const day = dom.closureDay.value;
  const reason = dom.closureReason.value.trim() || 'Cerrado';
  if (!day) {
    showError(dom.closureError, 'Elegí el día que querés cerrar.');
    dom.closureDay.focus();
    return;
  }
  if (day < todayISO()) {
    showError(dom.closureError, 'No se puede cerrar un día que ya pasó.');
    return;
  }
  const submit = dom.closureForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const rows = await api('/closures', {
      method: 'POST',
      body: { day, reason },
      prefer: 'return=representation'
    });
    const created = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (created) state.closures.push(created);
    dom.closureForm.reset();
    dom.closureReason.value = 'Feriado';
    renderClosures();
    toast(`Día cerrado: ${capitalize(fmtDayLong(day))}.`);
  } catch (error) {
    if (isAuthError(error)) {
      clearSession();
      showLogin(error.message);
      return;
    }
    const message = /duplicate|unique|llave duplicada/i.test(error.message)
      ? 'Ese día ya está cerrado.'
      : error.message;
    showError(dom.closureError, message);
  } finally {
    submit.disabled = false;
  }
}

async function onAddBlock(event) {
  event.preventDefault();
  hide(dom.blockError);
  const day = dom.blockDay.value;
  const start = dom.blockStart.value;
  const end = dom.blockEnd.value;
  const reason = dom.blockReason.value.trim() || 'No disponible';

  if (!day || !start || !end) {
    showError(dom.blockError, 'Completá el día, la hora de inicio y la de fin.');
    return;
  }
  if (day < todayISO()) {
    showError(dom.blockError, 'No se puede bloquear un día que ya pasó.');
    return;
  }
  if (end <= start) {
    showError(dom.blockError, 'La hora de fin tiene que ser posterior a la de inicio.');
    dom.blockEnd.focus();
    return;
  }

  const submit = dom.blockForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const rows = await api('/time_blocks', {
      method: 'POST',
      body: { day, start_time: start, end_time: end, reason },
      prefer: 'return=representation'
    });
    const created = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (created) state.blocks.push(created);
    dom.blockForm.reset();
    dom.blockReason.value = 'No disponible';
    renderBlocks();
    toast(`Franja bloqueada: ${capitalize(fmtDayLong(day))}, ${start} a ${end}.`);
  } catch (error) {
    if (isAuthError(error)) {
      clearSession();
      showLogin(error.message);
      return;
    }
    showError(dom.blockError, error.message);
  } finally {
    submit.disabled = false;
  }
}

async function onListDelete(event) {
  const button = event.target.closest('button[data-delete]');
  if (!button) return;
  const type = button.dataset.delete;
  const id = button.dataset.id;
  const label = button.dataset.label;
  const ok = await askConfirm(
    type === 'closure' ? 'Eliminar cierre' : 'Eliminar bloqueo',
    `Se libera la agenda de ${label}. Esta acción no afecta turnos ya reservados.`,
    'Eliminar'
  );
  if (!ok) return;

  button.disabled = true;
  const section = button.closest('.admin-section');
  try {
    await api(`/${type === 'closure' ? 'closures' : 'time_blocks'}?id=eq.${id}`, {
      method: 'DELETE',
      prefer: 'return=minimal'
    });
    if (type === 'closure') state.closures = state.closures.filter(item => item.id !== id);
    else state.blocks = state.blocks.filter(item => item.id !== id);
    renderClosures();
    renderBlocks();
    const heading = section && section.querySelector('h2');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
    toast(type === 'closure' ? 'Cierre eliminado.' : 'Bloqueo eliminado.');
  } catch (error) {
    if (isAuthError(error)) {
      clearSession();
      showLogin(error.message);
      return;
    }
    toast(`No se pudo eliminar: ${error.message}`);
    button.disabled = false;
  }
}

/* ------------------------------------------------------------------ */
/* Servicios                                                           */
/* ------------------------------------------------------------------ */

function renderServices() {
  if (!dom.servicesList) return;
  dom.servicesList.innerHTML = '';
  if (!state.services.length) {
    dom.servicesList.appendChild(el('div', { class: 'empty-state' }, [
      el('p', { class: 'empty-state__title', text: 'No hay servicios cargados' }),
      el('p', { text: 'Los servicios base se crean con la puesta en marcha del sitio.' })
    ]));
    return;
  }

  state.services.forEach(service => {
    const form = el('form', {
      class: 'service-editor',
      dataset: { id: service.id },
      novalidate: true
    });

    form.appendChild(el('div', { class: 'service-editor__body' }, [
      el('label', { for: `svc-name-${service.id}`, text: 'Nombre' }),
      el('input', {
        id: `svc-name-${service.id}`,
        name: 'name',
        type: 'text',
        value: service.name,
        maxlength: '80',
        required: true
      }),
      el('p', { class: 'service-editor__slug', text: `slug: ${service.slug}` })
    ]));

    form.appendChild(el('div', { class: 'service-editor__field' }, [
      el('label', { for: `svc-duration-${service.id}`, text: 'Duración (min)' }),
      el('input', {
        id: `svc-duration-${service.id}`,
        name: 'duration',
        type: 'number',
        min: '15',
        max: '480',
        step: '15',
        value: String(service.duration_min),
        required: true
      })
    ]));

    form.appendChild(el('div', { class: 'service-editor__field' }, [
      el('label', { for: `svc-price-${service.id}`, text: 'Precio' }),
      el('input', {
        id: `svc-price-${service.id}`,
        name: 'price',
        type: 'text',
        value: service.price_note || 'Consultar',
        maxlength: '40'
      })
    ]));

    const activeLabel = el('label', { class: 'check', for: `svc-active-${service.id}` }, [
      el('input', {
        id: `svc-active-${service.id}`,
        name: 'active',
        type: 'checkbox',
        checked: Boolean(service.active)
      }),
      el('span', { text: 'Activo' })
    ]);
    form.appendChild(activeLabel);

    form.appendChild(el('button', {
      class: 'btn btn--small btn--primary',
      type: 'submit'
    }, 'Guardar'));

    dom.servicesList.appendChild(form);
  });
}

async function onSaveService(event) {
  event.preventDefault();
  const form = event.target.closest('.service-editor');
  if (!form) return;
  const service = state.services.find(item => item.id === form.dataset.id);
  if (!service) return;

  const name = form.querySelector('[name="name"]').value.trim();
  const duration = Number(form.querySelector('[name="duration"]').value);
  const price = form.querySelector('[name="price"]').value.trim() || 'Consultar';
  const active = form.querySelector('[name="active"]').checked;

  if (name.length < 2) {
    toast('El nombre del servicio necesita al menos 2 caracteres.');
    form.querySelector('[name="name"]').focus();
    return;
  }
  if (!Number.isFinite(duration) || duration < 15 || duration > 480) {
    toast('La duración tiene que estar entre 15 y 480 minutos.');
    form.querySelector('[name="duration"]').focus();
    return;
  }

  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  submit.textContent = 'Guardando';
  try {
    const rows = await api(`/services?id=eq.${service.id}`, {
      method: 'PATCH',
      body: { name, duration_min: duration, price_note: price, active },
      prefer: 'return=representation'
    });
    const updated = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (updated) Object.assign(service, updated);
    else Object.assign(service, { name, duration_min: duration, price_note: price, active });
    toast(`Servicio guardado: ${name}.`);
  } catch (error) {
    if (isAuthError(error)) {
      clearSession();
      showLogin(error.message);
      return;
    }
    toast(`No se pudo guardar el servicio: ${error.message}`);
  } finally {
    submit.disabled = false;
    submit.textContent = 'Guardar';
  }
}

/* ------------------------------------------------------------------ */
/* Horarios                                                            */
/* ------------------------------------------------------------------ */

function renderHours() {
  if (!dom.hoursEditorBody) return;
  dom.hoursEditorBody.innerHTML = '';
  const byDay = new Map(state.hours.map(row => [Number(row.weekday), row]));

  DISPLAY_ORDER.forEach(weekday => {
    const row = byDay.get(weekday) || { weekday, is_open: false, open_time: '09:00', close_time: '18:00', break_start: null, break_end: null };
    const tr = el('tr', { dataset: { weekday: String(weekday) } });
    tr.appendChild(el('th', { scope: 'row' }, [
      el('label', { class: 'check', for: `hours-open-${weekday}` }, [
        el('input', {
          id: `hours-open-${weekday}`,
          name: 'is_open',
          type: 'checkbox',
          checked: Boolean(row.is_open)
        }),
        el('span', { text: WEEKDAYS[weekday] })
      ])
    ]));

    const timeCell = (name, value, label) => el('td', { dataset: { label } }, [
      el('label', { class: 'visually-hidden', for: `hours-${name}-${weekday}`, text: `${label} del ${WEEKDAYS[weekday].toLowerCase()}` }),
      el('input', {
        id: `hours-${name}-${weekday}`,
        name,
        type: 'time',
        step: '900',
        value: value ? timeLabel(value) : ''
      })
    ]);

    tr.appendChild(timeCell('open_time', row.open_time, 'Hora de apertura'));
    tr.appendChild(timeCell('close_time', row.close_time, 'Hora de cierre'));
    tr.appendChild(timeCell('break_start', row.break_start, 'Inicio de pausa'));
    tr.appendChild(timeCell('break_end', row.break_end, 'Fin de pausa'));
    dom.hoursEditorBody.appendChild(tr);
  });
}

async function onSaveHours(event) {
  event.preventDefault();
  hide(dom.hoursError);
  const rows = Array.from(dom.hoursEditorBody.querySelectorAll('tr')).map(tr => {
    const weekday = Number(tr.dataset.weekday);
    const read = name => tr.querySelector(`[name="${name}"]`).value;
    return {
      weekday,
      is_open: tr.querySelector('[name="is_open"]').checked,
      open_time: read('open_time'),
      close_time: read('close_time'),
      break_start: read('break_start'),
      break_end: read('break_end')
    };
  });

  for (const row of rows) {
    if (!row.is_open) continue;
    if (!row.open_time || !row.close_time) {
      showError(dom.hoursError, `Completá la apertura y el cierre del ${WEEKDAYS[row.weekday].toLowerCase()}.`);
      return;
    }
    if (row.close_time <= row.open_time) {
      showError(dom.hoursError, `El cierre del ${WEEKDAYS[row.weekday].toLowerCase()} tiene que ser posterior a la apertura.`);
      return;
    }
    if ((row.break_start && !row.break_end) || (!row.break_start && row.break_end)) {
      showError(dom.hoursError, `La pausa del ${WEEKDAYS[row.weekday].toLowerCase()} necesita hora de inicio y de fin.`);
      return;
    }
    if (row.break_start && row.break_end) {
      if (row.break_end <= row.break_start) {
        showError(dom.hoursError, `La pausa del ${WEEKDAYS[row.weekday].toLowerCase()} termina antes de empezar.`);
        return;
      }
      if (row.break_start < row.open_time || row.break_end > row.close_time) {
        showError(dom.hoursError, `La pausa del ${WEEKDAYS[row.weekday].toLowerCase()} tiene que quedar dentro del horario de atención.`);
        return;
      }
    }
  }

  const submit = dom.hoursForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  submit.textContent = 'Guardando';
  try {
    await Promise.all(rows.map(row => api(`/business_hours?weekday=eq.${row.weekday}`, {
      method: 'PATCH',
      body: {
        is_open: row.is_open,
        open_time: row.open_time || '09:00',
        close_time: row.close_time || '18:00',
        break_start: row.break_start || null,
        break_end: row.break_end || null
      },
      prefer: 'return=minimal'
    })));
    state.hours = rows.map(row => ({
      weekday: row.weekday,
      is_open: row.is_open,
      open_time: row.open_time || '09:00',
      close_time: row.close_time || '18:00',
      break_start: row.break_start || null,
      break_end: row.break_end || null
    }));
    renderHours();
    toast('Horario del taller actualizado.');
  } catch (error) {
    if (isAuthError(error)) {
      clearSession();
      showLogin(error.message);
      return;
    }
    showError(dom.hoursError, error.message);
  } finally {
    submit.disabled = false;
    submit.textContent = 'Guardar horarios';
    submit.focus({ preventScroll: true });
  }
}

/* ------------------------------------------------------------------ */
/* Pestañas                                                            */
/* ------------------------------------------------------------------ */

function activateTab(tab, focus = false) {
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  tabs.forEach(item => {
    const selected = item === tab;
    item.setAttribute('aria-selected', String(selected));
    item.tabIndex = selected ? 0 : -1;
    const panel = document.getElementById(item.getAttribute('aria-controls'));
    if (panel) panel.hidden = !selected;
  });
  state.tab = tab.id.replace('tab-', '');
  if (focus) tab.focus();
}

/* ------------------------------------------------------------------ */
/* Diálogo, avisos y utilidades                                        */
/* ------------------------------------------------------------------ */

function askConfirm(title, message, confirmLabel = 'Confirmar') {
  if (!dom.confirmDialog || typeof dom.confirmDialog.showModal !== 'function') {
    return Promise.resolve(window.confirm(message));
  }
  dom.confirmTitle.textContent = title;
  dom.confirmText.textContent = message;
  dom.confirmAccept.textContent = confirmLabel;
  dom.confirmDialog.returnValue = 'cancel';
  return new Promise(resolve => {
    const onClose = () => {
      dom.confirmDialog.removeEventListener('close', onClose);
      resolve(dom.confirmDialog.returnValue === 'confirm');
    };
    dom.confirmDialog.addEventListener('close', onClose);
    dom.confirmDialog.showModal();
  });
}

let toastTimer = null;
function toast(message) {
  if (!dom.toast) return;
  dom.toast.textContent = message;
  dom.toast.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (dom.toast) dom.toast.hidden = true;
  }, 3600);
}

function showError(node, message) {
  if (!node) return;
  node.textContent = message;
  node.hidden = false;
}

function hide(node) { if (node) node.hidden = true; }
function show(node) { if (node) node.hidden = false; }
