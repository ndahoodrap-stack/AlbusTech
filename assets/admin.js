import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import {
  todayISO, fmtDayLong, timeLabel,
  capitalize, el, parseISO, durationLabel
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
  slotMinutes: 30,
  slotSaving: false,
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
    email: email || (data.user && data.user.email) || (session && session.email) || '',
    ts: Date.now()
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
  // El módulo de fidelización comparte la misma sesión y puede refrescar el
  // token en localStorage: si hay una versión más nueva, la adoptamos.
  const stored = readSession();
  if (stored && (!session || stored.access_token !== session.access_token)) {
    const storedTime = Number(stored.ts) || Number(stored.expires_at) || 0;
    const currentTime = session ? (Number(session.ts) || Number(session.expires_at) || 0) : 0;
    if (!session || storedTime >= currentTime) session = stored;
  }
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
    'stat-next', 'stat-next-note', 'stat-upcoming', 'stat-upcoming-note', 'live-clock',
    'tab-bookings', 'tab-agenda', 'tab-services', 'tab-costs', 'tab-hours', 'tab-loyalty', 'tab-count',
    'panel-bookings', 'panel-agenda', 'panel-services', 'panel-costs', 'panel-hours', 'panel-loyalty',
    'filter-status', 'filter-range', 'filter-search', 'bookings-count', 'bookings-list',
    'bookings-empty', 'bookings-empty-title', 'bookings-empty-text', 'bookings-error', 'bookings-retry',
    'closures-list', 'closures-empty', 'closure-form', 'closure-day', 'closure-reason', 'closure-error',
    'blocks-list', 'blocks-empty', 'block-form', 'block-day', 'block-start', 'block-end', 'block-reason', 'block-error',
    'services-list', 'services-error', 'services-retry',
    'hours-form', 'hours-editor-body', 'hours-error', 'hours-summary', 'hours-copy-source',
    'hours-copy-all', 'hours-dirty', 'hours-save', 'hours-intro',
    'slot-interval', 'slot-interval-status',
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

  document.querySelectorAll('.stat--action[data-quick]').forEach(button => {
    button.addEventListener('click', () => applyQuickFilter(button.dataset.quick));
  });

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
  if (dom.servicesList) {
    dom.servicesList.addEventListener('submit', onSaveService);
    dom.servicesList.addEventListener('input', onServiceInput);
  }
  document.addEventListener('alubstech:service-price-updated', event => {
    const detail = event.detail || {};
    const service = state.services.find(item => item.id === detail.id);
    if (service && detail.priceNote) service.price_note = detail.priceNote;
    if (dom.servicesList && detail.id && detail.priceNote) {
      const input = dom.servicesList.querySelector(`.service-editor[data-id="${detail.id}"] [name="price"]`);
      if (input) input.value = detail.priceNote;
    }
  });
  if (dom.hoursForm) {
    dom.hoursForm.addEventListener('submit', onSaveHours);
    dom.hoursForm.addEventListener('input', onHoursInput);
    dom.hoursForm.addEventListener('change', onHoursInput);
  }
  if (dom.hoursCopyAll) dom.hoursCopyAll.addEventListener('click', onCopyHoursToAll);
  if (dom.slotInterval) dom.slotInterval.addEventListener('change', onSlotIntervalChange);

  updateLiveClock();
  window.setInterval(updateLiveClock, 30000);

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
  if (meta) meta.setAttribute('content', dark ? '#05070B' : '#E7F6FA');
}

function updateLiveClock() {
  if (!dom.liveClock) return;
  const now = new Date();
  const time = now.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  dom.liveClock.textContent = `En vivo · ${time}`;
}

function showLogin(message) {
  if (dom.adminBoot) dom.adminBoot.hidden = true;
  if (dom.loginView) dom.loginView.hidden = false;
  if (dom.panelView) dom.panelView.hidden = true;
  if (dom.logoutBtn) dom.logoutBtn.hidden = true;
  if (dom.tabCosts) dom.tabCosts.hidden = true;
  if (message) showError(dom.loginError, message);
  else hide(dom.loginError);
  document.title = 'Panel del taller | AlbusTech';
}

function showPanel() {
  if (dom.adminBoot) dom.adminBoot.hidden = true;
  if (dom.loginView) dom.loginView.hidden = true;
  if (dom.panelView) dom.panelView.hidden = false;
  if (dom.logoutBtn) dom.logoutBtn.hidden = false;
  if (dom.tabCosts) dom.tabCosts.hidden = false;
  if (dom.sessionNote) {
    dom.sessionNote.textContent = session && session.email
      ? `Sesión iniciada como ${session.email}.`
      : 'Sesión iniciada.';
  }
  document.title = 'Agenda del taller | AlbusTech';
  document.dispatchEvent(new CustomEvent('alubstech:panel-ready'));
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
  if (dom.hoursSummary) dom.hoursSummary.textContent = 'Cargando horarios.';
  if (dom.hoursDirty) {
    dom.hoursDirty.textContent = 'Sin cambios pendientes';
    dom.hoursDirty.classList.remove('is-dirty');
  }
}

/* ------------------------------------------------------------------ */
/* Datos                                                               */
/* ------------------------------------------------------------------ */

async function loadAll(announce = false) {
  if (state.loading) return;
  state.loading = true;
  hide(dom.bookingsError);
  hide(dom.servicesError);
  hide(dom.hoursError);
  if (dom.refreshBtn) {
    dom.refreshBtn.disabled = true;
    dom.refreshBtn.textContent = 'Actualizando';
  }

  const tasks = {
    bookings: api('/bookings?select=id,code,day,start_time,end_time,customer_name,phone,email,notes,status,service_id,created_at,services(name,duration_min)&order=day.asc,start_time.asc&limit=1000'),
    services: api('/services?select=id,slug,name,description,duration_min,price_note,category,active,sort_order&order=sort_order.asc'),
    closures: api('/closures?select=id,day,reason&order=day.asc'),
    blocks: api('/time_blocks?select=id,day,start_time,end_time,reason&order=day.asc,start_time.asc'),
    hours: api('/business_hours?select=weekday,is_open,open_time,close_time,break_start,break_end&order=weekday.asc'),
    settings: api('/booking_settings?select=slot_minutes&id=eq.1')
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
      if (key === 'settings') {
        const row = Array.isArray(result.value) ? result.value[0] : result.value;
        state.slotMinutes = normalizeSlotMinutes(row && row.slot_minutes);
      }
    } else {
      if (isAuthError(result.reason)) authFailure = result.reason;
      if (key === 'bookings') show(dom.bookingsError);
      if (key === 'services') show(dom.servicesError);
      if (key === 'hours') showError(dom.hoursError, 'No pudimos cargar los horarios guardados. Recargá antes de editar.');
      if (key === 'settings') showError(dom.hoursError, 'No pudimos cargar el intervalo entre turnos. Recargá antes de cambiarlo.');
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

function applyQuickFilter(kind) {
  const tab = document.getElementById('tab-bookings');
  if (tab) activateTab(tab);
  if (dom.filterSearch) dom.filterSearch.value = '';
  if (dom.filterStatus) dom.filterStatus.value = kind === 'pending' ? 'pendiente' : 'todas';
  if (dom.filterRange) {
    dom.filterRange.value = kind === 'today' ? 'hoy' : (kind === 'pending' ? 'todos' : 'proximos');
  }
  renderBookings();
  const panel = dom.panelBookings;
  if (panel && typeof panel.scrollIntoView === 'function') {
    const behavior = document.documentElement.dataset.motion === 'full' ? 'smooth' : 'auto';
    panel.scrollIntoView({ behavior, block: 'start' });
  }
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
  rows.forEach((booking, index) => fragment.appendChild(renderBookingCard(booking, index)));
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

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '--';
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}

function bookingDateParts(iso) {
  const date = parseISO(iso);
  return {
    day: String(date.getUTCDate()),
    month: new Intl.DateTimeFormat('es-AR', { month: 'short', timeZone: 'UTC' }).format(date).replace('.', ''),
    dow: new Intl.DateTimeFormat('es-AR', { weekday: 'short', timeZone: 'UTC' }).format(date).replace('.', '')
  };
}

function renderBookingCard(booking, index = 0) {
  const service = bookingService(booking);
  const date = bookingDateParts(booking.day);
  const card = el('article', {
    class: `booking-card booking-card--${booking.status} reveal`,
    tabindex: '-1',
    style: `--reveal-delay:${Math.min(index, 6) * 30}ms`,
    dataset: { booking: booking.id }
  });

  card.appendChild(el('div', { class: 'booking-card__side' }, [
    el('p', { class: 'booking-card__daynum', text: date.day }),
    el('p', { class: 'booking-card__month', text: date.month }),
    el('p', { class: 'booking-card__dow', text: date.dow }),
    el('p', { class: 'booking-card__side-time', text: `${timeLabel(booking.start_time)} a ${timeLabel(booking.end_time)}` })
  ]));

  const content = el('div', { class: 'booking-card__content' });
  content.appendChild(el('div', { class: 'booking-card__head' }, [
    el('div', { class: 'booking-card__who' }, [
      el('span', { class: 'avatar', 'aria-hidden': 'true', text: initials(booking.customer_name) }),
      el('div', {}, [
        el('p', { class: 'booking-card__name', text: booking.customer_name }),
        el('p', { class: 'booking-card__code', text: booking.code })
      ])
    ]),
    el('span', { class: 'stamp', dataset: { status: booking.status }, text: statusText(booking.status) })
  ]));
  content.appendChild(el('p', {
    class: 'booking-card__when',
    text: `${capitalize(fmtDayLong(booking.day))} · ${timeLabel(booking.start_time)} a ${timeLabel(booking.end_time)}`
  }));

  const serviceText = service
    ? (service.duration_min ? `${service.name} · ${durationLabel(service.duration_min)}` : service.name)
    : 'Servicio no disponible';
  content.appendChild(el('dl', { class: 'booking-card__grid' }, [
    metaPair('Cliente', booking.customer_name),
    metaPair('Teléfono', booking.phone, booking.phone ? `tel:${booking.phone.replace(/\s/g, '')}` : null),
    metaPair('Email', booking.email || 'Sin email', booking.email ? `mailto:${booking.email}` : null),
    metaPair('Servicio', serviceText)
  ]));

  if (booking.notes) {
    content.appendChild(el('p', { class: 'booking-card__notes' }, [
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
  content.appendChild(actions);
  card.appendChild(content);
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
    dom.closuresList.appendChild(el('li', { class: 'mini-item reveal' }, [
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
    dom.blocksList.appendChild(el('li', { class: 'mini-item reveal' }, [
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

  const categoryCounts = new Map();
  state.services.forEach(service => {
    const category = String(service.category || 'General').trim() || 'General';
    categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
  });
  let lastCategory = '';

  state.services.forEach((service, index) => {
    const category = String(service.category || 'General').trim() || 'General';
    if (category !== lastCategory) {
      const count = categoryCounts.get(category) || 0;
      dom.servicesList.appendChild(el('div', { class: 'services-group__head' }, [
        el('p', { class: 'mono-label', text: category }),
        el('span', { class: 'services-group__count', text: `${count} ${count === 1 ? 'servicio' : 'servicios'}` })
      ]));
      lastCategory = category;
    }
    const form = el('form', {
      class: 'service-editor reveal',
      style: `--reveal-delay:${Math.min(index, 6) * 35}ms`,
      dataset: { id: service.id },
      novalidate: true
    });

    const activeLabel = el('label', { class: 'switch switch--sm', for: `svc-active-${service.id}` }, [
      el('input', {
        id: `svc-active-${service.id}`,
        name: 'active',
        type: 'checkbox',
        role: 'switch',
        checked: Boolean(service.active)
      }),
      el('span', { class: 'switch__track', 'aria-hidden': 'true' }, [
        el('span', { class: 'switch__thumb' })
      ]),
      el('span', { class: 'switch__label', text: 'Activo' })
    ]);

    form.appendChild(el('div', { class: 'service-editor__head' }, [
      el('div', { class: 'service-editor__title' }, [
        el('span', { class: 'service-editor__num', text: String(index + 1).padStart(2, '0') }),
        el('div', { class: 'service-editor__body' }, [
          el('label', { for: `svc-name-${service.id}`, text: 'Nombre' }),
          el('input', {
            id: `svc-name-${service.id}`,
            name: 'name',
            type: 'text',
            value: service.name,
            maxlength: '80',
            required: true
          }),
          el('p', { class: 'service-editor__slug', text: `${category} · slug: ${service.slug}` })
        ])
      ]),
      activeLabel
    ]));

    const durationValue = String(service.duration_min);
    form.appendChild(el('div', { class: 'service-editor__grid' }, [
      el('div', { class: 'service-editor__field' }, [
        el('label', { for: `svc-duration-${service.id}` }, [
          document.createTextNode('Duración'),
          el('output', { for: `svc-duration-${service.id}`, text: `${service.duration_min} min` })
        ]),
        el('div', { class: 'duration-control' }, [
          el('input', {
            class: 'duration-range',
            type: 'range',
            min: '15',
            max: '240',
            step: '15',
            value: durationValue,
            'aria-label': `Ajustar duración de ${service.name}`
          }),
          el('input', {
            id: `svc-duration-${service.id}`,
            name: 'duration',
            type: 'number',
            min: '15',
            max: '480',
            step: '15',
            value: durationValue,
            required: true
          })
        ])
      ]),
      el('div', { class: 'service-editor__field' }, [
        el('label', { for: `svc-price-${service.id}`, text: 'Precio' }),
        el('input', {
          id: `svc-price-${service.id}`,
          name: 'price',
          type: 'text',
          value: service.price_note || 'Consultar',
          maxlength: '40'
        })
      ]),
      el('button', {
        class: 'btn btn--small btn--primary service-editor__save',
        type: 'submit'
      }, 'Guardar')
    ]));

    dom.servicesList.appendChild(form);
  });
}

function onServiceInput(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const form = target.closest('.service-editor');
  if (!form) return;
  if (!target.matches('.duration-range') && target.name !== 'duration') return;

  const range = form.querySelector('.duration-range');
  const number = form.querySelector('[name="duration"]');
  const output = form.querySelector('.service-editor__field output');
  if (!range || !number) return;

  const value = Number(target.value);
  if (!Number.isFinite(value) || target.value === '') {
      if (output) output.textContent = 'Sin duración';
    return;
  }

  if (target === number) {
    range.value = String(Math.min(240, Math.max(15, value)));
  } else {
    number.value = String(value);
  }
  if (output) output.textContent = `${value} min`;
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

const DAY_ABBR = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];
const HOURS_FALLBACK = { open_time: '09:00', close_time: '18:00', break_start: '13:00', break_end: '14:00' };

function timeToMinutes(value) {
  const match = /^(\d{2}):(\d{2})/.exec(String(value || ''));
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function formatHoursLabel(totalMinutes) {
  const minutes = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

function hoursRowFor(weekday) {
  const stored = state.hours.find(item => Number(item.weekday) === weekday);
  if (!stored) {
    return {
      weekday,
      is_open: false,
      open_time: HOURS_FALLBACK.open_time,
      close_time: HOURS_FALLBACK.close_time,
      break_start: null,
      break_end: null
    };
  }
  return {
    weekday,
    is_open: Boolean(stored.is_open),
    open_time: stored.open_time ? timeLabel(stored.open_time) : HOURS_FALLBACK.open_time,
    close_time: stored.close_time ? timeLabel(stored.close_time) : HOURS_FALLBACK.close_time,
    break_start: stored.break_start ? timeLabel(stored.break_start) : null,
    break_end: stored.break_end ? timeLabel(stored.break_end) : null
  };
}

function buildDayCard(row, index) {
  const weekday = row.weekday;
  const dayName = WEEKDAYS[weekday];
  const hasBreak = Boolean(row.break_start && row.break_end);

  const openSwitch = el('label', { class: 'switch', for: `hours-open-${weekday}` }, [
    el('input', {
      id: `hours-open-${weekday}`,
      name: 'is_open',
      type: 'checkbox',
      role: 'switch',
      checked: Boolean(row.is_open)
    }),
    el('span', { class: 'switch__track', 'aria-hidden': 'true' }, [
      el('span', { class: 'switch__thumb' })
    ]),
    el('span', { class: 'day-card__day' }, [
      el('span', { class: 'day-card__abbr', text: DAY_ABBR[weekday] }),
      el('span', { class: 'day-card__name', text: dayName })
    ])
  ]);

  const timeField = (name, label, value, aria) => el('label', { class: 'time-field' }, [
    el('span', { text: label }),
    el('input', {
      type: 'time',
      name,
      step: '900',
      value: value || '',
      'aria-label': aria
    })
  ]);

  const breakToggle = el('label', { class: 'switch switch--sm break-toggle', for: `hours-break-${weekday}` }, [
    el('input', {
      id: `hours-break-${weekday}`,
      name: 'has_break',
      type: 'checkbox',
      role: 'switch',
      checked: hasBreak
    }),
    el('span', { class: 'switch__track', 'aria-hidden': 'true' }, [
      el('span', { class: 'switch__thumb' })
    ]),
    el('span', { class: 'switch__label', text: 'Pausa' })
  ]);

  const body = el('div', { class: 'day-card__body' }, [
    el('div', { class: 'day-card__row' }, [
      el('div', {
        class: 'time-pair',
        role: 'group',
        'aria-label': `Horario de atención del ${dayName.toLowerCase()}`
      }, [
        timeField('open_time', 'Abre', row.open_time, `Apertura del ${dayName.toLowerCase()}`),
        el('span', { class: 'time-arrow', 'aria-hidden': 'true', text: '→' }),
        timeField('close_time', 'Cierra', row.close_time, `Cierre del ${dayName.toLowerCase()}`)
      ]),
      breakToggle,
      el('div', {
        class: 'break-pair',
        role: 'group',
        'aria-label': `Pausa del ${dayName.toLowerCase()}`
      }, [
        timeField('break_start', 'Desde', row.break_start, `Inicio de pausa del ${dayName.toLowerCase()}`),
        el('span', { class: 'time-arrow', 'aria-hidden': 'true', text: '→' }),
        timeField('break_end', 'Hasta', row.break_end, `Fin de pausa del ${dayName.toLowerCase()}`)
      ])
    ]),
    el('div', { class: 'day-card__timeline', 'aria-hidden': 'true' }, [
      el('span', { class: 'timeline-track' }, [
        el('span', { class: 'timeline-open' }),
        el('span', { class: 'timeline-break' })
      ]),
      el('span', { class: 'timeline-meta', text: row.is_open ? '' : 'Sin atención' })
    ])
  ]);

  return el('article', {
    class: `day-card reveal${row.is_open ? ' is-open' : ' is-closed'}${hasBreak ? ' has-break' : ''}`,
    style: `--reveal-delay:${index * 35}ms`,
    dataset: { weekday: String(weekday) },
    'aria-label': dayName
  }, [
    el('div', { class: 'day-card__head' }, [
      openSwitch,
      el('span', {
        class: 'day-card__state',
        dataset: { state: row.is_open ? 'open' : 'closed' },
        text: row.is_open ? 'Abierto' : 'Cerrado'
      })
    ]),
    body
  ]);
}

const SLOT_MINUTE_OPTIONS = [15, 30, 45, 60];

function normalizeSlotMinutes(value) {
  const minutes = Number(value);
  return SLOT_MINUTE_OPTIONS.includes(minutes) ? minutes : 30;
}

function slotPhrase(minutes) {
  return `cada ${normalizeSlotMinutes(minutes)} minutos`;
}

function setSlotStatus(text, tone) {
  if (!dom.slotIntervalStatus) return;
  dom.slotIntervalStatus.textContent = text || '';
  dom.slotIntervalStatus.classList.toggle('is-error', tone === 'error');
  dom.slotIntervalStatus.classList.toggle('is-ok', tone === 'ok');
}

function syncSlotUI() {
  const minutes = normalizeSlotMinutes(state.slotMinutes);
  if (dom.slotInterval) dom.slotInterval.value = String(minutes);
  if (dom.hoursIntro) {
    dom.hoursIntro.textContent = `Los turnos se generan ${slotPhrase(minutes)} dentro de este horario, salteando la pausa. Los cierres y bloqueos se aplican por encima.`;
  }
}

async function onSlotIntervalChange() {
  if (!dom.slotInterval || state.slotSaving) return;
  const previous = normalizeSlotMinutes(state.slotMinutes);
  const next = normalizeSlotMinutes(dom.slotInterval.value);
  if (next === previous) return;

  hide(dom.hoursError);
  state.slotSaving = true;
  dom.slotInterval.disabled = true;
  setSlotStatus('Guardando...', '');

  try {
    let saved = await api('/booking_settings?id=eq.1', {
      method: 'PATCH',
      prefer: 'return=representation',
      body: { slot_minutes: next }
    });
    if (!Array.isArray(saved) || !saved.length) {
      saved = await api('/booking_settings?on_conflict=id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: { id: 1, slot_minutes: next }
      });
    }
    if (!Array.isArray(saved) || !saved.length) {
      throw new Error('El servidor no confirmó el nuevo intervalo.');
    }
    state.slotMinutes = next;
    syncSlotUI();
    setSlotStatus(`Guardado: ${slotPhrase(next)}.`, 'ok');
    toast(`La agenda ahora genera turnos ${slotPhrase(next)}.`);
  } catch (error) {
    if (isAuthError(error)) {
      clearSession();
      showLogin(error.message);
      return;
    }
    dom.slotInterval.value = String(previous);
    setSlotStatus('No se pudo guardar.', 'error');
    showError(dom.hoursError, `No se pudo guardar el intervalo entre turnos. ${error.message}`);
  } finally {
    state.slotSaving = false;
    if (dom.slotInterval) dom.slotInterval.disabled = false;
  }
}

function renderHours() {
  syncSlotUI();
  if (!dom.hoursEditorBody) return;
  dom.hoursEditorBody.innerHTML = '';
  const fragment = document.createDocumentFragment();
  DISPLAY_ORDER.forEach((weekday, index) => {
    fragment.appendChild(buildDayCard(hoursRowFor(weekday), index));
  });
  dom.hoursEditorBody.appendChild(fragment);
  syncHoursPreview();
}

function readHoursForm() {
  if (!dom.hoursEditorBody) return [];
  return Array.from(dom.hoursEditorBody.querySelectorAll('.day-card')).map(card => {
    const weekday = Number(card.dataset.weekday);
    const field = name => card.querySelector(`[name="${name}"]`);
    const fallback = hoursRowFor(weekday);
    const isOpen = Boolean(field('is_open').checked);
    const hasBreak = isOpen && Boolean(field('has_break').checked);
    return {
      weekday,
      is_open: isOpen,
      open_time: field('open_time').value || fallback.open_time,
      close_time: field('close_time').value || fallback.close_time,
      break_start: hasBreak ? (field('break_start').value || null) : null,
      break_end: hasBreak ? (field('break_end').value || null) : null
    };
  });
}

function compactHoursRows(rows) {
  return rows.map(row => ({
    weekday: Number(row.weekday),
    is_open: Boolean(row.is_open),
    open_time: timeLabel(row.open_time) || HOURS_FALLBACK.open_time,
    close_time: timeLabel(row.close_time) || HOURS_FALLBACK.close_time,
    break_start: row.is_open && row.break_start ? timeLabel(row.break_start) : null,
    break_end: row.is_open && row.break_end ? timeLabel(row.break_end) : null
  })).sort((a, b) => a.weekday - b.weekday);
}

function syncHoursPreview() {
  if (!dom.hoursEditorBody) return;
  const cards = Array.from(dom.hoursEditorBody.querySelectorAll('.day-card'));
  if (!cards.length) return;
  const rows = readHoursForm();
  let openDays = 0;
  let totalMinutes = 0;
  let invalidCount = 0;

  rows.forEach(row => {
    const card = cards.find(item => Number(item.dataset.weekday) === row.weekday);
    if (!card) return;
    const field = name => card.querySelector(`[name="${name}"]`);
    const openInput = field('open_time');
    const closeInput = field('close_time');
    const breakToggle = field('has_break');
    const breakStartInput = field('break_start');
    const breakEndInput = field('break_end');
    const stateNode = card.querySelector('.day-card__state');
    const openBar = card.querySelector('.timeline-open');
    const breakBar = card.querySelector('.timeline-break');
    const meta = card.querySelector('.timeline-meta');
    const hasBreak = row.is_open && breakToggle.checked;

    openInput.disabled = !row.is_open;
    closeInput.disabled = !row.is_open;
    breakToggle.disabled = !row.is_open;
    breakStartInput.disabled = !hasBreak;
    breakEndInput.disabled = !hasBreak;

    card.classList.toggle('is-open', row.is_open);
    card.classList.toggle('is-closed', !row.is_open);
    card.classList.toggle('has-break', hasBreak);
    if (stateNode) {
      stateNode.textContent = row.is_open ? 'Abierto' : 'Cerrado';
      stateNode.dataset.state = row.is_open ? 'open' : 'closed';
    }

    let invalid = false;
    let text = 'Sin atención';
    if (openBar) openBar.style.width = '0%';
    if (breakBar) breakBar.style.display = 'none';

    if (row.is_open) {
      const openMin = timeToMinutes(row.open_time);
      const closeMin = timeToMinutes(row.close_time);
      if (openMin === null || closeMin === null || closeMin <= openMin) {
        invalid = true;
        text = 'Revisá el cierre';
      } else {
        let effective = closeMin - openMin;
        if (openBar) {
          openBar.style.left = `${(openMin / 1440) * 100}%`;
          openBar.style.width = `${(effective / 1440) * 100}%`;
        }
        text = `${row.open_time} a ${row.close_time}`;
        if (hasBreak) {
          const breakStartMin = timeToMinutes(row.break_start);
          const breakEndMin = timeToMinutes(row.break_end);
          if (!row.break_start || !row.break_end) {
            invalid = true;
            text = 'Completá la pausa';
          } else if (breakStartMin === null || breakEndMin === null || breakEndMin <= breakStartMin) {
            invalid = true;
            text = 'Revisá la pausa';
          } else if (breakStartMin < openMin || breakEndMin > closeMin) {
            invalid = true;
            text = 'La pausa queda fuera del horario';
          } else {
            effective -= breakEndMin - breakStartMin;
            if (breakBar) {
              breakBar.style.display = 'block';
              breakBar.style.left = `${(breakStartMin / 1440) * 100}%`;
              breakBar.style.width = `${((breakEndMin - breakStartMin) / 1440) * 100}%`;
            }
            text += ` · pausa ${row.break_start} a ${row.break_end}`;
          }
        } else {
          text += ' · sin pausa';
        }
        if (invalid) {
          if (openBar) openBar.style.width = '0%';
          if (breakBar) breakBar.style.display = 'none';
        } else {
          openDays += 1;
          totalMinutes += effective;
        }
      }
    }

    if (invalid) invalidCount += 1;
    card.classList.toggle('is-invalid', invalid);
    if (meta) meta.textContent = text;
  });

  if (dom.hoursSummary) {
    if (!state.hours.length) {
      dom.hoursSummary.textContent = 'Sin horarios cargados';
    } else if (invalidCount) {
      dom.hoursSummary.textContent = `${openDays} ${openDays === 1 ? 'día abierto' : 'días abiertos'} · revisá ${invalidCount === 1 ? 'el día marcado' : 'los días marcados'}`;
    } else if (!openDays) {
      dom.hoursSummary.textContent = 'Sin días abiertos esta semana';
    } else {
      dom.hoursSummary.textContent = `${openDays} ${openDays === 1 ? 'día abierto' : 'días abiertos'} · ${formatHoursLabel(totalMinutes)} semanales`;
    }
  }

  const dirty = JSON.stringify(compactHoursRows(state.hours)) !== JSON.stringify(compactHoursRows(rows));
  if (dom.hoursDirty) {
    dom.hoursDirty.textContent = dirty ? 'Cambios sin guardar' : 'Sin cambios pendientes';
    dom.hoursDirty.classList.toggle('is-dirty', dirty);
  }
  if (dom.hoursSave) dom.hoursSave.disabled = !state.hours.length;
}

function onHoursInput(event) {
  const target = event.target;
  if (!(target instanceof Element) || !dom.hoursEditorBody || !dom.hoursEditorBody.contains(target)) return;
  const card = target.closest('.day-card');
  if (!card) return;
  const field = name => card.querySelector(`[name="${name}"]`);
  if (target.name === 'is_open' && target.checked) {
    const openInput = field('open_time');
    const closeInput = field('close_time');
    if (!openInput.value) openInput.value = HOURS_FALLBACK.open_time;
    if (!closeInput.value) closeInput.value = HOURS_FALLBACK.close_time;
  }
  if (target.name === 'has_break' && target.checked) {
    const startInput = field('break_start');
    const endInput = field('break_end');
    if (!startInput.value) startInput.value = HOURS_FALLBACK.break_start;
    if (!endInput.value) endInput.value = HOURS_FALLBACK.break_end;
  }
  hide(dom.hoursError);
  syncHoursPreview();
}

async function onCopyHoursToAll() {
  if (!dom.hoursEditorBody || !dom.hoursCopySource) return;
  const sourceWeekday = Number(dom.hoursCopySource.value);
  const sourceCard = dom.hoursEditorBody.querySelector(`.day-card[data-weekday="${sourceWeekday}"]`);
  if (!sourceCard) return;
  const field = name => sourceCard.querySelector(`[name="${name}"]`);
  const data = {
    is_open: field('is_open').checked,
    open_time: field('open_time').value || HOURS_FALLBACK.open_time,
    close_time: field('close_time').value || HOURS_FALLBACK.close_time,
    has_break: field('has_break').checked,
    break_start: field('break_start').value || HOURS_FALLBACK.break_start,
    break_end: field('break_end').value || HOURS_FALLBACK.break_end
  };
  const sourceName = WEEKDAYS[sourceWeekday].toLowerCase();
  if (!data.is_open) {
    const ok = await askConfirm(
      'Copiar día cerrado',
      `El ${sourceName} está cerrado. ¿Copiar ese estado a todos los días de la semana?`,
      'Copiar igual'
    );
    if (!ok) return;
  }

  dom.hoursEditorBody.querySelectorAll('.day-card').forEach(card => {
    const set = (name, value) => { card.querySelector(`[name="${name}"]`).value = value; };
    card.querySelector('[name="is_open"]').checked = data.is_open;
    card.querySelector('[name="has_break"]').checked = data.is_open ? data.has_break : false;
    set('open_time', data.open_time);
    set('close_time', data.close_time);
    set('break_start', data.is_open && data.has_break ? data.break_start : '');
    set('break_end', data.is_open && data.has_break ? data.break_end : '');
  });
  hide(dom.hoursError);
  syncHoursPreview();
  toast(`Horario del ${sourceName} copiado a todos los días. Guardá para aplicar.`);
}

function validateHoursRows(rows) {
  for (const row of rows) {
    if (!row.is_open) continue;
    const day = WEEKDAYS[row.weekday].toLowerCase();
    if (!row.open_time || !row.close_time) {
      return {
        message: `Completá la apertura y el cierre del ${day}.`,
        weekday: row.weekday,
        field: !row.open_time ? 'open_time' : 'close_time'
      };
    }
    if (row.close_time <= row.open_time) {
      return {
        message: `El cierre del ${day} tiene que ser posterior a la apertura.`,
        weekday: row.weekday,
        field: 'close_time'
      };
    }
    if (!row.break_start && !row.break_end) continue;
    if (!row.break_start || !row.break_end) {
      return {
        message: `La pausa del ${day} necesita hora de inicio y de fin.`,
        weekday: row.weekday,
        field: !row.break_start ? 'break_start' : 'break_end'
      };
    }
    if (row.break_end <= row.break_start) {
      return {
        message: `La pausa del ${day} termina antes de empezar.`,
        weekday: row.weekday,
        field: 'break_end'
      };
    }
    if (row.break_start < row.open_time || row.break_end > row.close_time) {
      return {
        message: `La pausa del ${day} tiene que quedar dentro del horario de atención.`,
        weekday: row.weekday,
        field: 'break_start'
      };
    }
  }
  return null;
}

async function onSaveHours(event) {
  event.preventDefault();
  hide(dom.hoursError);
  const rows = readHoursForm();
  if (!rows.length) return;
  const problem = validateHoursRows(rows);
  if (problem) {
    showError(dom.hoursError, problem.message);
    const card = dom.hoursEditorBody.querySelector(`.day-card[data-weekday="${problem.weekday}"]`);
    const input = card && card.querySelector(`[name="${problem.field}"]`);
    if (input) input.focus();
    return;
  }

  const payload = rows.map(row => ({
    weekday: row.weekday,
    is_open: row.is_open,
    open_time: row.open_time || HOURS_FALLBACK.open_time,
    close_time: row.close_time || HOURS_FALLBACK.close_time,
    break_start: row.is_open ? (row.break_start || null) : null,
    break_end: row.is_open ? (row.break_end || null) : null
  }));

  const submit = dom.hoursSave || dom.hoursForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  submit.textContent = 'Guardando';
  if (dom.hoursCopyAll) dom.hoursCopyAll.disabled = true;

  try {
    const saved = await api('/business_hours?on_conflict=weekday', {
      method: 'POST',
      body: payload,
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    const savedDays = Array.isArray(saved) ? new Set(saved.map(row => Number(row.weekday))) : new Set();
    const allDays = [0, 1, 2, 3, 4, 5, 6].every(day => savedDays.has(day));
    if (!Array.isArray(saved) || saved.length !== 7 || savedDays.size !== 7 || !allDays) {
      throw new Error('El servidor no confirmó los 7 días del horario. Recargá y probá de nuevo.');
    }

    state.hours = saved.map(row => ({
      weekday: Number(row.weekday),
      is_open: Boolean(row.is_open),
      open_time: timeLabel(row.open_time) || HOURS_FALLBACK.open_time,
      close_time: timeLabel(row.close_time) || HOURS_FALLBACK.close_time,
      break_start: row.break_start ? timeLabel(row.break_start) : null,
      break_end: row.break_end ? timeLabel(row.break_end) : null
    })).sort((a, b) => a.weekday - b.weekday);

    renderHours();
    toast('Horario del taller actualizado.');
    const heading = document.getElementById('hours-title');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  } catch (error) {
    if (isAuthError(error)) {
      clearSession();
      showLogin(error.message);
      return;
    }
    showError(dom.hoursError, `No se pudieron guardar los horarios. ${error.message}`);
  } finally {
    submit.textContent = 'Guardar horarios';
    if (dom.hoursCopyAll) dom.hoursCopyAll.disabled = false;
    syncHoursPreview();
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
  document.dispatchEvent(new CustomEvent('alubstech:reveal'));
  document.dispatchEvent(new CustomEvent('alubstech:circuit'));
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
