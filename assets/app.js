import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import {
  todayISO, isoFromParts, isoAddDays, parseISO, monthKey,
  fmtDayLong, fmtDayShort, fmtMonthYear, timeLabel, durationLabel,
  capitalize, statusLabel, statusNote, el, motionOn
} from './lib.js?v=2';

const MAX_DAYS_AHEAD = 90;
const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const state = {
  today: '',
  maxDate: '',
  viewYear: 0,
  viewMonth: 0,
  services: [],
  service: null,
  selectedDay: null,
  selectedTime: null,
  slots: null
};

const dom = {};
const monthCache = new Map();
let calendarToken = 0;
let slotsToken = 0;
let loader = null;

/* ------------------------------------------------------------------ */
/* Red                                                                 */
/* ------------------------------------------------------------------ */

function timeoutSignal(ms = 15000) {
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

async function readJson(res) {
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function messageFromError(error) {
  const raw = String(error && error.message ? error.message : error);
  return raw
    .replace(/^P\d{4}:?\s*/i, '')
    .replace(/^PostgREST error:?\s*/i, '')
    .trim();
}

async function restGet(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      Accept: 'application/json'
    },
    signal: timeoutSignal()
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error((data && data.message) || `No se pudo leer la información (${res.status}).`);
  return data;
}

async function rpc(name, args) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(args || {}),
    signal: timeoutSignal()
  });
  const data = await readJson(res);
  if (!res.ok) {
    const message = (data && (data.message || data.hint)) || `No se pudo completar la operación (${res.status}).`;
    throw new Error(message);
  }
  return data;
}

/* ------------------------------------------------------------------ */
/* Caché de disponibilidad                                             */
/* ------------------------------------------------------------------ */

async function ensureMonth(year, month) {
  const key = monthKey(year, month);
  let entry = monthCache.get(key);
  if (!entry) {
    entry = { promise: null, data: null };
    monthCache.set(key, entry);
  }
  if (entry.data) return entry.data;
  if (!entry.promise) {
    entry.promise = rpc('get_month_availability', { p_year: year, p_month: month })
      .then(rows => {
        entry.data = new Map((rows || []).map(row => [row.day, row]));
        return entry.data;
      })
      .catch(error => {
        monthCache.delete(key);
        throw error;
      });
  }
  return entry.promise;
}

function invalidateMonth(iso) {
  const date = parseISO(iso);
  monthCache.delete(monthKey(date.getUTCFullYear(), date.getUTCMonth() + 1));
}

function dataFor(year, month) {
  const entry = monthCache.get(monthKey(year, month));
  return entry ? entry.data : null;
}

function monthIndex(year, month) {
  return year * 12 + (month - 1);
}

/* ------------------------------------------------------------------ */
/* Pantalla de carga                                                   */
/* ------------------------------------------------------------------ */

class LoadingScreen {
  constructor() {
    this.root = document.getElementById('loader');
    this.bar = document.getElementById('loader-bar');
    this.pct = document.getElementById('loader-pct');
    this.status = document.getElementById('loader-status');
    this.label = document.getElementById('loader-label');
    this.skip = document.getElementById('loader-skip');
    this.steps = this.root ? Array.from(this.root.querySelectorAll('.loader__step')) : [];
    this.reduced = !motionOn();
    this.value = 0;
    this.finished = false;
    this.startedAt = performance.now();
    this.minimum = this.reduced ? 320 : 1400;
    this.timer = null;

    if (this.skip) this.skip.addEventListener('click', () => this.finish(true));
    setTimeout(() => {
      if (this.skip && !this.finished) this.skip.classList.add('is-visible');
    }, this.reduced ? 450 : 1050);

    this.paintSteps();
    this.start();
  }

  set(value, text) {
    this.value = Math.max(this.value, Math.min(100, Math.round(value)));
    if (this.bar) this.bar.style.width = `${this.value}%`;
    if (this.pct) this.pct.textContent = String(this.value);
    if (text) {
      if (this.label) this.label.textContent = text;
      if (this.status) this.status.textContent = text;
    }
    this.paintSteps();
  }

  paintSteps() {
    if (!this.steps.length) return;
    const complete = this.value >= 100;
    const activeIndex = complete ? -1 : Math.min(this.steps.length - 1, Math.floor(this.value / 34));
    this.steps.forEach((step, index) => {
      step.classList.toggle('is-done', complete || index < activeIndex);
      step.classList.toggle('is-active', index === activeIndex);
    });
  }

  start() {
    if (this.reduced) {
      this.set(24, 'Preparando la agenda');
      return;
    }
    this.set(6, 'Inicializando terminal');
    this.timer = setInterval(() => {
      if (this.value >= 84) return;
      const next = this.value + Math.max(2, (88 - this.value) * 0.18);
      const text = next < 36 ? 'Inicializando terminal' : next < 70 ? 'Cargando horarios' : 'Armando la agenda';
      this.set(next, text);
    }, 110);
  }

  async finish(force = false) {
    if (this.finished) return;
    this.finished = true;
    if (this.timer) clearInterval(this.timer);

    const elapsed = performance.now() - this.startedAt;
    const settle = this.reduced || force ? 0 : 320;
    const wait = force ? 0 : Math.max(0, this.minimum - elapsed - settle);
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));

    this.set(100, 'Agenda lista');
    if (settle) await new Promise(resolve => setTimeout(resolve, settle));

    const app = document.getElementById('app');
    if (app) app.inert = false;
    if (!this.root) return;
    this.root.dataset.done = 'true';

    if (this.reduced || force) {
      this.root.remove();
    } else {
      setTimeout(() => {
        if (this.root) this.root.remove();
      }, 700);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

window.addEventListener('error', recoverFromCrash);
window.addEventListener('unhandledrejection', recoverFromCrash);

function recoverFromCrash() {
  const app = document.getElementById('app');
  if (app) app.inert = false;
  const overlay = document.getElementById('loader');
  if (!overlay) return;
  overlay.dataset.done = 'true';
  overlay.remove();
}

boot();

async function boot() {
  window.__alubstechBooted = true;
  state.today = todayISO();
  state.maxDate = isoAddDays(state.today, MAX_DAYS_AHEAD);
  const todayDate = parseISO(state.today);
  state.viewYear = todayDate.getUTCFullYear();
  state.viewMonth = todayDate.getUTCMonth() + 1;

  cacheDom();
  wireInterface();
  setupReveal();
  paintFooter();

  loader = new LoadingScreen();

  const work = [loadServices(), loadHours(), loadTodayCard(), renderCalendar()];
  const guard = new Promise(resolve => setTimeout(resolve, 8000));
  await Promise.race([Promise.allSettled(work), guard]);
  await loader.finish();
}

function cacheDom() {
  const ids = [
    'year', 'theme-toggle', 'motion-toggle', 'motion-label', 'nav-toggle', 'primary-nav',
    'today-title', 'today-stamp', 'today-note', 'next-days',
    'service-list', 'services-error', 'service-chips',
    'cal-title', 'cal-prev', 'cal-next', 'cal-today', 'cal-days', 'cal-progress', 'calendar-error',
    'day-kicker', 'day-title', 'day-stamp', 'slots-wrap', 'booking-host', 'live-status',
    'hours-table', 'hours-error'
  ];
  ids.forEach(id => {
    const key = id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    dom[key] = document.getElementById(id);
  });
}

function announce(text) {
  if (!dom.liveStatus) return;
  dom.liveStatus.textContent = '';
  setTimeout(() => { dom.liveStatus.textContent = text; }, 40);
}

function paintFooter() {
  if (dom.year) dom.year.textContent = String(parseISO(state.today).getUTCFullYear());
}

/* ------------------------------------------------------------------ */
/* Interfaz general                                                    */
/* ------------------------------------------------------------------ */

function wireInterface() {
  syncTheme();
  syncMotion();

  if (dom.themeToggle) {
    dom.themeToggle.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('alubstech-theme', next); } catch (error) { /* sin almacenamiento */ }
      syncTheme();
    });
  }

  if (dom.motionToggle) {
    dom.motionToggle.addEventListener('click', () => {
      const next = motionOn() ? 'reduced' : 'full';
      document.documentElement.dataset.motion = next;
      try { localStorage.setItem('alubstech-motion', next); } catch (error) { /* sin almacenamiento */ }
      syncMotion();
      syncReveals();
    });
  }

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onSystemMotion = () => {
    let saved = null;
    try { saved = localStorage.getItem('alubstech-motion'); } catch (error) { saved = 'reduced'; }
    if (saved === 'full' || saved === 'reduced') return;
    document.documentElement.dataset.motion = motionQuery.matches ? 'reduced' : 'full';
    syncMotion();
    syncReveals();
  };
  if (motionQuery.addEventListener) motionQuery.addEventListener('change', onSystemMotion);

  if (dom.navToggle) {
    dom.navToggle.addEventListener('click', () => setNav(!dom.primaryNav.classList.contains('is-open')));
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && dom.primaryNav && dom.primaryNav.classList.contains('is-open')) {
      setNav(false);
      if (dom.navToggle) dom.navToggle.focus();
    }
  });
  document.addEventListener('click', event => {
    if (!dom.primaryNav || !dom.primaryNav.classList.contains('is-open')) return;
    if (dom.primaryNav.contains(event.target) || (dom.navToggle && dom.navToggle.contains(event.target))) return;
    setNav(false);
  });
  if (dom.primaryNav) {
    dom.primaryNav.addEventListener('click', event => {
      if (event.target.closest('a')) setNav(false);
    });
  }
  window.addEventListener('resize', () => {
    if (window.innerWidth > 820) setNav(false);
  });

  if (dom.calPrev) dom.calPrev.addEventListener('click', () => shiftMonth(-1));
  if (dom.calNext) dom.calNext.addEventListener('click', () => shiftMonth(1));
  if (dom.calToday) dom.calToday.addEventListener('click', () => goToday());

  if (dom.calDays) {
    dom.calDays.addEventListener('click', event => {
      const button = event.target.closest('button.cal-day');
      if (!button || button.disabled) return;
      selectDay(button.dataset.day, { focus: true });
    });
    dom.calDays.addEventListener('keydown', onCalendarKeydown);
  }

  document.addEventListener('click', event => {
    const retry = event.target.closest('[data-retry]');
    if (!retry) return;
    const target = retry.dataset.retry;
    if (target === 'services') loadServices(true);
    if (target === 'calendar') renderCalendar();
    if (target === 'hours') loadHours();
  });

  if (dom.serviceList) {
    dom.serviceList.addEventListener('click', event => {
      const button = event.target.closest('[data-service]');
      if (!button) return;
      selectService(button.dataset.service);
      const agenda = document.getElementById('agenda');
      if (agenda) agenda.scrollIntoView({ behavior: motionOn() ? 'smooth' : 'auto', block: 'start' });
    });
  }

  if (dom.serviceChips) {
    dom.serviceChips.addEventListener('click', event => {
      const button = event.target.closest('button[data-service]');
      if (!button) return;
      selectService(button.dataset.service);
    });
  }

  if (dom.slotsWrap) {
    dom.slotsWrap.addEventListener('click', event => {
      const slot = event.target.closest('button.slot');
      if (slot && !slot.disabled) selectSlot(slot.dataset.time);
      const jump = event.target.closest('[data-jump]');
      if (jump) {
        if (jump.dataset.jump === 'calendar') {
          const day = dom.calDays && dom.calDays.querySelector('button.cal-day:not([disabled])');
          if (day) day.focus();
          else if (dom.calDays) dom.calDays.scrollIntoView({ behavior: motionOn() ? 'smooth' : 'auto', block: 'center' });
        }
        if (jump.dataset.jump === 'services') {
          const chip = dom.serviceChips && dom.serviceChips.querySelector('button[data-service]');
          if (chip) chip.focus();
        }
      }
    });
  }
}

function setNav(open) {
  if (!dom.primaryNav || !dom.navToggle) return;
  dom.primaryNav.classList.toggle('is-open', open);
  dom.navToggle.setAttribute('aria-expanded', String(open));
  dom.navToggle.setAttribute('aria-label', open ? 'Cerrar menú de secciones' : 'Abrir menú de secciones');
}

function syncTheme() {
  if (!dom.themeToggle) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  dom.themeToggle.setAttribute('aria-pressed', String(dark));
  dom.themeToggle.setAttribute('aria-label', dark ? 'Activar modo día' : 'Activar modo noche');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#05070B' : '#E8F7FA');
}

function syncMotion() {
  if (!dom.motionToggle) return;
  const on = motionOn();
  dom.motionToggle.setAttribute('aria-pressed', String(on));
  if (dom.motionLabel) dom.motionLabel.textContent = on ? 'Animaciones activadas' : 'Animaciones desactivadas';
}

function setupReveal() {
  const nodes = Array.from(document.querySelectorAll('.reveal'));
  if (!('IntersectionObserver' in window)) {
    nodes.forEach(node => node.classList.add('is-in'));
    return;
  }
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-in');
      observer.unobserve(entry.target);
    });
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.08 });
  nodes.forEach(node => observer.observe(node));
}

function syncReveals() {
  if (!motionOn()) return;
  document.querySelectorAll('.reveal').forEach(node => {
    if (node.getBoundingClientRect().top < window.innerHeight) node.classList.add('is-in');
  });
}

function goToday() {
  const date = parseISO(state.today);
  state.viewYear = date.getUTCFullYear();
  state.viewMonth = date.getUTCMonth() + 1;
  selectDay(state.today);
}

/* ------------------------------------------------------------------ */
/* Servicios                                                           */
/* ------------------------------------------------------------------ */

async function loadServices(force = false) {
  if (force && dom.serviceList) {
    dom.serviceList.innerHTML = '<li class="service-skel" aria-hidden="true"></li><li class="service-skel" aria-hidden="true"></li><li class="service-skel" aria-hidden="true"></li>';
  }
  hide(dom.servicesError);
  try {
    const rows = await restGet('/services?select=id,slug,name,description,duration_min,price_note,sort_order&active=eq.true&order=sort_order.asc');
    state.services = Array.isArray(rows) ? rows : [];
    renderServices();
    renderServiceChips();
    if (state.services.length) {
      const keep = state.service && state.services.find(service => service.id === state.service.id);
      state.service = keep || state.services[0];
      updateChips();
      if (state.selectedDay) loadDaySlots();
    } else {
      state.service = null;
      if (dom.serviceList) {
        dom.serviceList.innerHTML = '';
        dom.serviceList.appendChild(el('li', { class: 'empty-state' }, [
          el('p', { class: 'empty-state__title', text: 'No hay servicios cargados' }),
          el('p', { text: 'El taller todavía no publicó servicios en la agenda.' })
        ]));
      }
    }
  } catch (error) {
    state.services = [];
    state.service = null;
    if (dom.serviceList) {
      dom.serviceList.innerHTML = '';
      dom.serviceList.appendChild(el('li', { class: 'empty-state' }, [
        el('p', { class: 'empty-state__title', text: 'No pudimos cargar los servicios' }),
        el('p', { text: 'Revisá la conexión y volvé a intentar.' })
      ]));
    }
    if (dom.serviceChips) dom.serviceChips.innerHTML = '<span class="chip chip--ghost">Sin servicios cargados</span>';
    show(dom.servicesError);
    if (state.selectedDay) renderSlotsError(error);
  }
}

function renderServices() {
  if (!dom.serviceList) return;
  dom.serviceList.innerHTML = '';
  const fragment = document.createDocumentFragment();
  state.services.forEach((service, index) => {
    const row = el('li', { class: 'service-row' }, [
      el('p', { class: 'service-row__index mono', text: String(index + 1).padStart(2, '0') }),
      el('div', { class: 'service-row__body' }, [
        el('h3', { class: 'service-row__title', text: service.name }),
        el('p', { class: 'service-row__desc', text: service.description || '' })
      ]),
      el('div', { class: 'service-row__meta' }, [
        el('span', { text: durationLabel(service.duration_min) }),
        el('span', { class: 'is-price', text: service.price_note || 'Consultar' })
      ]),
      el('button', {
        class: 'btn btn--row',
        type: 'button',
        dataset: { service: service.id },
        'aria-label': `Reservar ${service.name}`
      }, 'Reservar')
    ]);
    fragment.appendChild(row);
  });
  dom.serviceList.appendChild(fragment);
}

function renderServiceChips() {
  if (!dom.serviceChips) return;
  dom.serviceChips.innerHTML = '';
  if (!state.services.length) {
    dom.serviceChips.appendChild(el('span', { class: 'chip chip--ghost', text: 'Sin servicios cargados' }));
    return;
  }
  state.services.forEach(service => {
    const button = el('button', {
      class: 'chip',
      type: 'button',
      dataset: { service: service.id },
      'aria-pressed': 'false'
    }, [
      el('span', { text: service.name }),
      el('span', { class: 'chip__dur', text: durationLabel(service.duration_min) })
    ]);
    dom.serviceChips.appendChild(button);
  });
  updateChips();
}

function updateChips() {
  if (!dom.serviceChips) return;
  dom.serviceChips.querySelectorAll('button[data-service]').forEach(button => {
    const active = state.service && button.dataset.service === state.service.id;
    button.setAttribute('aria-pressed', String(Boolean(active)));
  });
}

function selectService(id) {
  const service = state.services.find(item => item.id === id);
  if (!service) return;
  if (state.service && state.service.id === service.id) return;
  state.service = service;
  state.selectedTime = null;
  updateChips();
  if (dom.bookingHost) dom.bookingHost.innerHTML = '';
  if (state.selectedDay) loadDaySlots();
  announce(`Servicio elegido: ${service.name}.`);
}

/* ------------------------------------------------------------------ */
/* Calendario                                                          */
/* ------------------------------------------------------------------ */

function isSelectable(iso) {
  return iso >= state.today && iso <= state.maxDate;
}

function bounds() {
  const first = parseISO(state.today);
  const last = parseISO(state.maxDate);
  return {
    min: monthIndex(first.getUTCFullYear(), first.getUTCMonth() + 1),
    max: monthIndex(last.getUTCFullYear(), last.getUTCMonth() + 1)
  };
}

async function renderCalendar() {
  const token = ++calendarToken;
  if (dom.calTitle) dom.calTitle.textContent = fmtMonthYear(state.viewYear, state.viewMonth);
  updateCalendarNav();
  hide(dom.calendarError);
  if (dom.calDays) dom.calDays.innerHTML = '<p class="cal-loading">Cargando disponibilidad</p>';

  try {
    const map = await ensureMonth(state.viewYear, state.viewMonth);
    if (token !== calendarToken) return;
    paintCalendar(map);
  } catch (error) {
    if (token !== calendarToken) return;
    if (dom.calDays) dom.calDays.innerHTML = '<p class="cal-loading">No se pudo cargar este mes.</p>';
    show(dom.calendarError);
    if (dom.calProgress) dom.calProgress.textContent = '';
  }
}

// Un día sólo tiene dos estados públicos: Disponible o Cerrado.
// Los estados de turnos viven en la lista de horarios, nunca en el día.
function publicDayStatus(status) {
  if (status === 'cerrado') return 'cerrado';
  if (status === 'past') return 'past';
  if (status === 'out') return 'out';
  return 'disponible';
}

function effectiveStatus(iso, map) {
  if (iso < state.today) return 'past';
  if (iso > state.maxDate) return 'out';
  const info = map && map.get(iso);
  return publicDayStatus(info && info.status ? info.status : 'nodata');
}

const SHORT_STATUS = {
  disponible: 'Libre',
  cerrado: 'Cerrado',
  past: 'Pasado',
  out: 'Fuera',
  nodata: 'Libre'
};

function paintCalendar(map) {
  if (!dom.calDays) return;
  const year = state.viewYear;
  const month = state.viewMonth;
  const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  dom.calDays.innerHTML = '';
  const fragment = document.createDocumentFragment();

  for (let i = 0; i < firstWeekday; i += 1) {
    fragment.appendChild(el('div', { class: 'cal-day--void', 'aria-hidden': 'true' }));
  }

  const statuses = [];
  for (let day = 1; day <= totalDays; day += 1) {
    const iso = isoFromParts(year, month, day);
    const status = effectiveStatus(iso, map);
    statuses.push(status);
    const long = statusLabel(status);
    const short = SHORT_STATUS[status] || long;
    const selected = state.selectedDay === iso;
    const isToday = iso === state.today;
    const label = `${capitalize(fmtDayLong(iso))}. ${long}.${isSelectable(iso) ? '' : ' No disponible para reservar.'}`;

    const classes = ['cal-day'];
    if (isToday) classes.push('is-today');
    if (selected) classes.push('is-selected');

    const button = el('button', {
      class: classes.join(' '),
      type: 'button',
      dataset: { day: iso, status },
      'aria-label': label,
      'aria-pressed': String(selected),
      tabindex: '-1'
    }, [
      el('span', { class: 'cal-day__num', text: String(day) }),
      el('span', { class: 'cal-day__status' }, [
        el('span', { class: 'st-long', text: long }),
        el('span', { class: 'st-short', text: short })
      ])
    ]);

    if (!isSelectable(iso)) button.disabled = true;
    fragment.appendChild(button);
  }

  dom.calDays.appendChild(fragment);

  const buttons = Array.from(dom.calDays.querySelectorAll('button.cal-day'));
  const focusTarget = buttons.find(button => button.dataset.day === state.selectedDay && !button.disabled)
    || buttons.find(button => !button.disabled)
    || buttons[0];
  buttons.forEach(button => { button.tabIndex = button === focusTarget ? 0 : -1; });

  const open = statuses.filter(status => status === 'disponible' || status === 'pendiente').length;
  if (dom.calProgress) {
    dom.calProgress.textContent = open
      ? `${open} ${open === 1 ? 'día con lugar' : 'días con lugar'}`
      : 'Sin días con lugar este mes';
  }
}

function updateCalendarNav() {
  const limits = bounds();
  const current = monthIndex(state.viewYear, state.viewMonth);
  if (dom.calPrev) dom.calPrev.disabled = current <= limits.min;
  if (dom.calNext) dom.calNext.disabled = current >= limits.max;
}

async function shiftMonth(delta) {
  let year = state.viewYear;
  let month = state.viewMonth + delta;
  if (month < 1) { month = 12; year -= 1; }
  if (month > 12) { month = 1; year += 1; }
  const limits = bounds();
  const target = monthIndex(year, month);
  if (target < limits.min || target > limits.max) return;
  state.viewYear = year;
  state.viewMonth = month;
  await renderCalendar();
}

async function selectDay(iso, options = {}) {
  if (!iso || !isSelectable(iso)) return;
  const date = parseISO(iso);
  const sameMonth = date.getUTCFullYear() === state.viewYear && date.getUTCMonth() + 1 === state.viewMonth;
  state.selectedDay = iso;
  state.selectedTime = null;
  state.slots = null;
  if (dom.bookingHost) dom.bookingHost.innerHTML = '';

  if (!sameMonth) {
    state.viewYear = date.getUTCFullYear();
    state.viewMonth = date.getUTCMonth() + 1;
    await renderCalendar();
  } else if (dataFor(state.viewYear, state.viewMonth)) {
    paintCalendar(dataFor(state.viewYear, state.viewMonth));
  } else {
    await renderCalendar();
  }

  if (options.focus && dom.calDays) {
    const button = dom.calDays.querySelector(`button.cal-day[data-day="${iso}"]`);
    if (button) button.focus();
  }

  setDayHeader(iso, 'loading');
  loadDaySlots();
}

function onCalendarKeydown(event) {
  const button = event.target.closest('button.cal-day');
  if (!button) return;
  const iso = button.dataset.day;
  if (!iso) return;
  const date = parseISO(iso);
  let target = null;

  if (event.key === 'ArrowLeft') target = isoAddDays(iso, -1);
  else if (event.key === 'ArrowRight') target = isoAddDays(iso, 1);
  else if (event.key === 'ArrowUp') target = isoAddDays(iso, -7);
  else if (event.key === 'ArrowDown') target = isoAddDays(iso, 7);
  else if (event.key === 'Home') target = isoFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  else if (event.key === 'End') target = isoFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate());
  else if (event.key === 'PageUp' || event.key === 'PageDown') {
    const delta = event.key === 'PageUp' ? -1 : 1;
    let year = date.getUTCFullYear();
    let month = date.getUTCMonth() + 1 + delta;
    if (month < 1) { month = 12; year -= 1; }
    if (month > 12) { month = 1; year += 1; }
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    target = isoFromParts(year, month, Math.min(date.getUTCDate(), lastDay));
  } else {
    return;
  }

  if (!target) return;
  if (!isSelectable(target)) {
    if (target > state.maxDate || target < state.today) {
      event.preventDefault();
      return;
    }
  }

  event.preventDefault();
  selectDay(target, { focus: true });
}

/* ------------------------------------------------------------------ */
/* Panel del día y horarios                                            */
/* ------------------------------------------------------------------ */

function setStamp(node, status, text) {
  if (!node) return;
  node.dataset.status = status;
  node.textContent = text || statusLabel(status);
}

function setDayHeader(iso, status) {
  if (dom.dayTitle) {
    dom.dayTitle.textContent = iso ? capitalize(fmtDayLong(iso)) : 'Elegí un día en el calendario';
  }
  if (dom.dayKicker) {
    dom.dayKicker.textContent = iso && state.service ? `Servicio: ${state.service.name}` : 'Día elegido';
  }
  setStamp(dom.dayStamp, status);
}

function renderSlotsLoading() {
  if (!dom.slotsWrap) return;
  dom.slotsWrap.innerHTML = '';
  dom.slotsWrap.appendChild(el('p', { class: 'cal-loading', text: 'Buscando horarios libres' }));
}

async function loadDaySlots() {
  if (!state.selectedDay || !state.service) return;
  const token = ++slotsToken;
  setDayHeader(state.selectedDay, 'loading');
  renderSlotsLoading();

  try {
    const data = await rpc('get_day_slots', { p_day: state.selectedDay, p_service_id: state.service.id });
    if (token !== slotsToken) return;
    state.slots = data;
    renderSlots(data);
  } catch (error) {
    if (token !== slotsToken) return;
    renderSlotsError(error);
  }
}

function renderSlots(data) {
  if (!dom.slotsWrap) return;
  const closed = data && data.closed === true;
  setDayHeader(state.selectedDay, publicDayStatus(closed ? 'cerrado' : 'disponible'));
  dom.slotsWrap.innerHTML = '';

  if (closed) {
    const reason = data.reason && data.reason !== 'Cerrado' ? data.reason : '';
    dom.slotsWrap.appendChild(el('div', { class: 'empty-state' }, [
      el('p', { class: 'empty-state__title', text: 'Día cerrado' }),
      reason ? el('p', { text: reason }) : null,
      el('p', { text: 'Elegí otro día.' })
    ]));
    if (dom.bookingHost) dom.bookingHost.innerHTML = '';
    state.selectedTime = null;
    return;
  }

  const slots = Array.isArray(data.slots) ? data.slots : [];
  if (!slots.length) {
    dom.slotsWrap.appendChild(el('div', { class: 'empty-state' }, [
      el('p', { class: 'empty-state__title', text: 'Sin horarios' }),
      el('p', { text: 'Elegí otro día o cambió el servicio.' }),
      el('div', { class: 'success__actions' }, [
        el('button', { class: 'btn btn--small', type: 'button', dataset: { jump: 'calendar' } }, 'Ver otro día'),
        el('button', { class: 'btn btn--small', type: 'button', dataset: { jump: 'services' } }, 'Cambiar servicio')
      ])
    ]));
    state.selectedTime = null;
    if (dom.bookingHost) dom.bookingHost.innerHTML = '';
    return;
  }

  if (state.selectedTime && !slots.some(slot => slot.time === state.selectedTime && slot.free !== false)) {
    state.selectedTime = null;
    if (dom.bookingHost) dom.bookingHost.innerHTML = '';
  }

  dom.slotsWrap.appendChild(el('p', { class: 'slot-note', text: 'Elegí una franja libre.' }));

  const grid = el('div', { class: 'slots' });
  slots.forEach(slot => {
    const stateKey = slot.status || (slot.free !== false ? 'libre' : 'sin_anticipacion');
    const free = slot.free !== false;
    const label = statusLabel(stateKey);
    const button = el('button', {
      class: `slot slot--${stateKey}`,
      type: 'button',
      dataset: { time: slot.time, status: stateKey },
      'aria-pressed': String(free && state.selectedTime === slot.time),
      'aria-label': `${timeLabel(slot.time)} a ${timeLabel(slot.end)}, ${label.toLowerCase()}`
    }, [
      el('span', { class: 'slot__time', text: timeLabel(slot.time) }),
      el('span', { class: 'slot__state', text: label })
    ]);
    if (!free) button.disabled = true;
    if (stateKey === 'sin_anticipacion') button.title = 'Necesitamos 2 horas de anticipación.';
    grid.appendChild(button);
  });
  dom.slotsWrap.appendChild(grid);

  if (state.selectedTime) renderBookingForm();
}

function renderSlotsError(error) {
  setDayHeader(state.selectedDay, 'nodata');
  if (!dom.slotsWrap) return;
  dom.slotsWrap.innerHTML = '';
  dom.slotsWrap.appendChild(el('div', { class: 'empty-state' }, [
    el('p', { class: 'empty-state__title', text: 'No pudimos consultar los horarios' }),
    el('p', { text: messageFromError(error) }),
    el('button', {
      class: 'btn btn--small',
      type: 'button',
      onclick: () => loadDaySlots()
    }, 'Reintentar')
  ]));
}

function selectSlot(time) {
  if (!state.slots || !Array.isArray(state.slots.slots)) return;
  state.selectedTime = state.selectedTime === time ? null : time;
  if (dom.slotsWrap) {
    dom.slotsWrap.querySelectorAll('button.slot').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.time === state.selectedTime));
    });
  }
  if (!state.selectedTime) {
    if (dom.bookingHost) dom.bookingHost.innerHTML = '';
    announce('Horario deseleccionado.');
    return;
  }
  renderBookingForm();
  const slot = state.slots.slots.find(item => item.time === state.selectedTime);
  announce(`Horario elegido: ${timeLabel(time)}${slot ? ` a ${timeLabel(slot.end)}` : ''}. Completá tus datos.`);
}

/* ------------------------------------------------------------------ */
/* Formulario de reserva                                               */
/* ------------------------------------------------------------------ */

function renderBookingForm() {
  if (!dom.bookingHost || !state.service || !state.selectedDay || !state.selectedTime || !state.slots) return;
  const slot = state.slots.slots.find(item => item.time === state.selectedTime);
  if (!slot || slot.free === false) return;

  dom.bookingHost.innerHTML = '';
  const wrap = el('div', { class: 'booking' });
  wrap.appendChild(el('div', { class: 'booking__summary' }, [
    el('span', { class: 'mono-label', text: 'Turno elegido' }),
    el('strong', { text: `${capitalize(fmtDayLong(state.selectedDay))}, ${timeLabel(slot.time)} a ${timeLabel(slot.end)}` }),
    el('span', { text: state.service.name })
  ]));

  const form = el('form', { class: 'booking-form', novalidate: true, 'aria-describedby': 'booking-disclaimer' });
  form.innerHTML = `
    <p class="visually-hidden" id="booking-disclaimer">Los datos se usan sólo para confirmar el turno.</p>
    <div class="field">
      <label for="bk-name">Nombre y apellido</label>
      <input id="bk-name" name="name" type="text" autocomplete="name" minlength="2" maxlength="80" required aria-describedby="bk-name-error">
      <p class="field__error" id="bk-name-error" role="alert" hidden></p>
    </div>
    <div class="field">
      <label for="bk-phone">Teléfono</label>
      <input id="bk-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="30" required aria-describedby="bk-phone-hint bk-phone-error">
      <p class="field__hint" id="bk-phone-hint">Con este número te confirmamos el turno.</p>
      <p class="field__error" id="bk-phone-error" role="alert" hidden></p>
    </div>
    <div class="field">
      <label for="bk-email">Email <span class="fine-note">(opcional)</span></label>
      <input id="bk-email" name="email" type="email" autocomplete="email" maxlength="120" aria-describedby="bk-email-error">
      <p class="field__error" id="bk-email-error" role="alert" hidden></p>
    </div>
    <div class="field">
      <label for="bk-notes">Qué traés <span class="fine-note">(opcional)</span></label>
      <textarea id="bk-notes" name="notes" maxlength="600" rows="3" aria-describedby="bk-notes-hint"></textarea>
      <p class="field__hint" id="bk-notes-hint">Marca, modelo y una línea sobre la falla. Ayuda a preparar el diagnóstico.</p>
    </div>
    <p class="form-error" id="bk-form-error" role="alert" hidden></p>
    <div class="booking__actions">
      <button class="btn btn--primary" type="submit">Confirmar turno</button>
      <p class="fine-note">El turno queda pendiente hasta que lo confirmemos por teléfono.</p>
    </div>
  `;

  const fields = [
    {
      key: 'name',
      input: form.querySelector('#bk-name'),
      error: form.querySelector('#bk-name-error'),
      validate(value) {
        return value.trim().length >= 2 ? '' : 'Ingresá tu nombre, con al menos 2 caracteres.';
      }
    },
    {
      key: 'phone',
      input: form.querySelector('#bk-phone'),
      error: form.querySelector('#bk-phone-error'),
      validate(value) {
        return value.replace(/\D/g, '').length >= 6 ? '' : 'Ingresá un teléfono con al menos 6 números.';
      }
    },
    {
      key: 'email',
      input: form.querySelector('#bk-email'),
      error: form.querySelector('#bk-email-error'),
      validate(value) {
        const text = value.trim();
        if (!text) return '';
        return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text) ? '' : 'Revisá el email o dejalo vacío.';
      }
    }
  ];

  const showFieldError = (field, message) => {
    if (!field.error) return;
    field.error.textContent = message;
    field.error.hidden = !message;
    if (message) field.input.setAttribute('aria-invalid', 'true');
    else field.input.removeAttribute('aria-invalid');
  };

  const validateField = field => {
    const message = field.validate(field.input.value);
    showFieldError(field, message);
    return !message;
  };

  fields.forEach(field => {
    field.input.addEventListener('blur', () => validateField(field));
    field.input.addEventListener('input', () => {
      if (field.error && !field.error.hidden) validateField(field);
    });
  });

  const formError = form.querySelector('#bk-form-error');
  const submit = form.querySelector('button[type="submit"]');

  form.addEventListener('submit', async event => {
    event.preventDefault();
    formError.hidden = true;
    let firstInvalid = null;
    fields.forEach(field => {
      const valid = validateField(field);
      if (!valid && !firstInvalid) firstInvalid = field.input;
    });
    if (firstInvalid) {
      firstInvalid.focus();
      announce('Revisá los datos marcados antes de confirmar.');
      return;
    }

    const payload = {
      p_service_id: state.service.id,
      p_day: state.selectedDay,
      p_start_time: state.selectedTime,
      p_name: form.querySelector('#bk-name').value.trim(),
      p_phone: form.querySelector('#bk-phone').value.trim(),
      p_email: form.querySelector('#bk-email').value.trim() || null,
      p_notes: form.querySelector('#bk-notes').value.trim() || null
    };

    submit.disabled = true;
    submit.textContent = 'Reservando';
    announce('Enviando la reserva.');
    try {
      const booking = await rpc('create_booking', payload);
      state.selectedTime = null;
      renderBookingSuccess(booking);
      refreshAfterBooking(payload.p_day);
    } catch (error) {
      const message = messageFromError(error);
      formError.textContent = message;
      formError.hidden = false;
      submit.disabled = false;
      submit.textContent = 'Confirmar turno';
      announce(`No se pudo reservar. ${message}`);
      if (/ocup|disponib|cerrad|anticip|horario|servicio/i.test(message)) {
        invalidateMonth(state.selectedDay);
        invalidateMonth(state.today);
        renderCalendar();
        loadTodayCard();
      }
    }
  });

  wrap.appendChild(form);
  dom.bookingHost.appendChild(wrap);

  const firstField = form.querySelector('#bk-name');
  if (firstField) {
    wrap.scrollIntoView({ behavior: motionOn() ? 'smooth' : 'auto', block: 'nearest' });
    firstField.focus({ preventScroll: true });
  }
}

function renderBookingSuccess(booking) {
  if (!dom.bookingHost) return;
  dom.bookingHost.innerHTML = '';
  const wrap = el('div', { class: 'success' });
  wrap.appendChild(el('span', { class: 'success__badge' }, 'Turno reservado'));
  const heading = el('h4', { tabindex: '-1', text: 'Quedó anotado en la agenda' });
  wrap.appendChild(heading);
  wrap.appendChild(el('p', { text: 'El turno está pendiente de confirmación. Te vamos a contactar al teléfono que dejaste.' }));

  const codeBox = el('div', { class: 'success__code' }, [
    el('span', { text: 'Código de turno' }),
    el('strong', { text: booking.code || 'Sin código' })
  ]);
  wrap.appendChild(codeBox);

  wrap.appendChild(el('dl', { class: 'success__facts' }, [
    el('div', {}, [el('dt', { text: 'Servicio' }), el('dd', { text: booking.service || '' })]),
    el('div', {}, [el('dt', { text: 'Día' }), el('dd', { text: capitalize(fmtDayLong(booking.day)) })]),
    el('div', {}, [el('dt', { text: 'Horario' }), el('dd', { text: `${timeLabel(booking.start)} a ${timeLabel(booking.end)}` })])
  ]));

  const actions = el('div', { class: 'success__actions' });
  const copy = el('button', { class: 'btn btn--small', type: 'button' }, 'Copiar código');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(booking.code);
      copy.textContent = 'Código copiado';
    } catch (error) {
      copy.textContent = 'No se pudo copiar';
    }
    setTimeout(() => { copy.textContent = 'Copiar código'; }, 2200);
  });
  actions.appendChild(copy);

  const again = el('button', { class: 'btn btn--small', type: 'button' }, 'Reservar otro turno');
  again.addEventListener('click', () => {
    dom.bookingHost.innerHTML = '';
    if (state.selectedDay) loadDaySlots();
    const chip = dom.serviceChips && dom.serviceChips.querySelector('button[data-service]');
    if (chip) chip.focus();
  });
  actions.appendChild(again);

  const other = el('button', { class: 'btn btn--small', type: 'button' }, 'Elegir otro día');
  other.addEventListener('click', () => {
    const button = dom.calDays && dom.calDays.querySelector('button.cal-day:not([disabled])');
    if (button) button.focus();
  });
  actions.appendChild(other);
  wrap.appendChild(actions);

  dom.bookingHost.appendChild(wrap);
  heading.focus();
  announce(`Reserva confirmada. Código ${booking.code}. Queda pendiente de confirmación por teléfono.`);
}

async function refreshAfterBooking(iso) {
  invalidateMonth(iso);
  invalidateMonth(state.today);
  await Promise.allSettled([renderCalendar(), loadTodayCard()]);
  loadDaySlots();
}

/* ------------------------------------------------------------------ */
/* Horarios                                                            */
/* ------------------------------------------------------------------ */

async function loadHours() {
  hide(dom.hoursError);
  try {
    const rows = await restGet('/business_hours?select=weekday,is_open,open_time,close_time,break_start,break_end&order=weekday.asc');
    renderHours(Array.isArray(rows) ? rows : []);
  } catch (error) {
    show(dom.hoursError);
  }
}

const WEEKDAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

function hoursSignature(row) {
  if (!row) return 'none';
  return [row.is_open, timeLabel(row.open_time), timeLabel(row.close_time), timeLabel(row.break_start), timeLabel(row.break_end)].join('|');
}

function renderHours(rows) {
  if (!dom.hoursTable) return;
  const body = dom.hoursTable.querySelector('tbody');
  if (!body) return;
  body.innerHTML = '';
  const byDay = new Map(rows.map(row => [Number(row.weekday), row]));
  const order = [1, 2, 3, 4, 5, 6, 0];
  const groups = [];

  order.forEach(weekday => {
    const row = byDay.get(weekday);
    const signature = hoursSignature(row);
    const previous = groups[groups.length - 1];
    if (previous && previous.signature === signature && previous.days[previous.days.length - 1] !== 0) {
      previous.days.push(weekday);
    } else {
      groups.push({ signature, days: [weekday], row });
    }
  });

  groups.forEach(group => {
    const row = group.row;
    const first = group.days[0];
    const last = group.days[group.days.length - 1];
    let label;
    if (group.days.length === 1) label = WEEKDAY_NAMES[first];
    else if (group.days.length === 2) label = `${WEEKDAY_NAMES[first]} y ${WEEKDAY_NAMES[last].toLowerCase()}`;
    else label = `${WEEKDAY_NAMES[first]} a ${WEEKDAY_NAMES[last].toLowerCase()}`;

    let value = 'Cerrado';
    let detail = '';
    if (row && row.is_open) {
      value = `${timeLabel(row.open_time)} a ${timeLabel(row.close_time)}`;
      if (row.break_start && row.break_end) {
        detail = `Pausa ${timeLabel(row.break_start)} a ${timeLabel(row.break_end)}`;
      }
    }

    const valueCell = el('td', {}, [el('span', { text: value })]);
    if (detail) valueCell.appendChild(el('small', { text: detail }));
    const tr = el('tr', {}, [
      el('th', { scope: 'row', text: label }),
      valueCell
    ]);
    body.appendChild(tr);
  });
}

/* ------------------------------------------------------------------ */
/* Tarjeta de hoy                                                      */
/* ------------------------------------------------------------------ */

async function loadTodayCard() {
  if (!dom.todayTitle) return;
  dom.todayTitle.textContent = capitalize(fmtDayLong(state.today));

  try {
    const date = parseISO(state.today);
    const map = await ensureMonth(date.getUTCFullYear(), date.getUTCMonth() + 1);
    const info = map.get(state.today);
    const status = publicDayStatus(info && info.status ? info.status : 'nodata');
    setStamp(dom.todayStamp, status);
    if (dom.todayNote) dom.todayNote.textContent = statusNote(status);
  } catch (error) {
    setStamp(dom.todayStamp, 'nodata', 'Sin datos');
    if (dom.todayNote) dom.todayNote.textContent = 'No pudimos leer la agenda de hoy. Probá de nuevo en un momento.';
  }

  await renderNextDays();
}

async function renderNextDays() {
  if (!dom.nextDays) return;
  dom.nextDays.innerHTML = '<li class="next-days__placeholder">Cargando disponibilidad</li>';

  const wanted = [1, 2, 3, 4].map(offset => isoAddDays(state.today, offset));
  const keys = [];
  wanted.forEach(iso => {
    const date = parseISO(iso);
    const key = monthKey(date.getUTCFullYear(), date.getUTCMonth() + 1);
    if (!keys.includes(key)) keys.push(key);
  });

  const maps = new Map();
  await Promise.all(keys.map(async key => {
    const [year, month] = key.split('-').map(Number);
    try {
      maps.set(key, await ensureMonth(year, month));
    } catch (error) {
      maps.set(key, null);
    }
  }));

  dom.nextDays.innerHTML = '';
  const fragment = document.createDocumentFragment();
  wanted.forEach(iso => {
    const date = parseISO(iso);
    const key = monthKey(date.getUTCFullYear(), date.getUTCMonth() + 1);
    const map = maps.get(key);
    const info = map && map.get(iso);
    const status = publicDayStatus(info && info.status ? info.status : 'nodata');
    const row = el('li', {}, [
      el('span', { class: 'next-days__day', text: capitalize(fmtDayShort(iso)) }),
      el('span', { class: `next-days__status status-text--${status}`, text: statusLabel(status) })
    ]);
    fragment.appendChild(row);
  });
  dom.nextDays.appendChild(fragment);
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function show(node) { if (node) node.hidden = false; }
function hide(node) { if (node) node.hidden = true; }

/* ------------------------------------------------------------------ */
/* Login unificado (header)                                           */
/* ------------------------------------------------------------------ */

const ADMIN_SESSION_KEY = 'alubstech-admin-session';
const CLIENT_SESSION_KEY = 'albustech-client-session';
const LEGACY_UNIFIED_KEY = 'alubstech-unified-session';

function readStored(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function writeStored(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}
function clearStored(key) {
  try { localStorage.removeItem(key); } catch {}
}

function adminDisplayName(session) {
  const email = String((session && session.email) || '').trim().toLowerCase();
  if (!email || email === 'admin@alubstech.app') return 'Admin';
  const local = email.split('@')[0].replace(/[._-]+/g, ' ').trim();
  if (!local) return 'Admin';
  return local.replace(/\b\w/g, letter => letter.toUpperCase());
}

function clientDisplayName(session) {
  return (session && (session.name || session.username)) || 'Cliente';
}

async function refreshStoredSession(refreshToken) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
    signal: timeoutSignal(10000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error('No se pudo renovar la sesión.');
  return data;
}

async function ensureFreshStoredSession(key) {
  let session = readStored(key);
  if (!session || !session.access_token) return null;
  if (!session.expires_at || session.expires_at - Date.now() < 60000) {
    if (!session.refresh_token) {
      clearStored(key);
      return null;
    }
    try {
      const data = await refreshStoredSession(session.refresh_token);
      session = {
        ...session,
        access_token: data.access_token,
        refresh_token: data.refresh_token || session.refresh_token,
        expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000
      };
      writeStored(key, session);
    } catch {
      clearStored(key);
      return null;
    }
  }
  return session;
}

async function checkAdminToken(token) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/admins?select=user_id&limit=1`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: timeoutSignal(10000)
    });
    if (res.status === 401 || res.status === 403) return false;
    if (!res.ok) return true;
    const rows = await res.json().catch(() => null);
    return Array.isArray(rows) ? rows.length > 0 : true;
  } catch {
    return true;
  }
}

async function checkClientToken(token) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_my_loyalty_card`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: timeoutSignal(10000)
    });
    if (res.status === 401 || res.status === 403) return { valid: false, card: null };
    if (!res.ok) return { valid: true, card: null };
    const card = await res.json().catch(() => null);
    if (!card) return { valid: false, card: null };
    return { valid: true, card };
  } catch {
    return { valid: true, card: null };
  }
}

async function resolveHeaderProfile() {
  const [adminSession, clientSession] = await Promise.all([
    ensureFreshStoredSession(ADMIN_SESSION_KEY),
    ensureFreshStoredSession(CLIENT_SESSION_KEY)
  ]);

  const candidates = [];
  if (adminSession) candidates.push({ role: 'admin', session: adminSession });
  if (clientSession) candidates.push({ role: 'client', session: clientSession });
  candidates.sort((a, b) => {
    const aTime = Number(a.session.ts) || Number(a.session.expires_at) || 0;
    const bTime = Number(b.session.ts) || Number(b.session.expires_at) || 0;
    return bTime - aTime;
  });

  for (const candidate of candidates) {
    if (candidate.role === 'admin') {
      const ok = await checkAdminToken(candidate.session.access_token);
      if (!ok) {
        clearStored(ADMIN_SESSION_KEY);
        continue;
      }
      return { role: 'admin', name: adminDisplayName(candidate.session), href: 'admin.html' };
    }
    const check = await checkClientToken(candidate.session.access_token);
    if (!check.valid) {
      clearStored(CLIENT_SESSION_KEY);
      continue;
    }
    if (check.card && check.card.name && candidate.session.name !== check.card.name) {
      candidate.session.name = check.card.name;
      writeStored(CLIENT_SESSION_KEY, candidate.session);
    }
    return {
      role: 'client',
      name: (check.card && check.card.name) || clientDisplayName(candidate.session),
      href: 'tarjeta.html'
    };
  }
  return null;
}

function renderHeaderProfile(profile) {
  const wrap = document.getElementById('header-user');
  const loginBtn = document.getElementById('unified-login-btn');
  const link = document.getElementById('header-user-link');
  const nameEl = document.getElementById('header-user-name');
  if (!wrap || !loginBtn || !link || !nameEl) return;

  if (!profile) {
    wrap.hidden = true;
    loginBtn.hidden = false;
    return;
  }

  nameEl.textContent = `Hola, ${profile.name}`;
  link.href = profile.href;
  link.setAttribute('aria-label', `Hola, ${profile.name}. Ir a mi perfil`);
  wrap.dataset.role = profile.role;
  wrap.hidden = false;
  loginBtn.hidden = true;
}

async function refreshHeaderProfile() {
  renderHeaderProfile(await resolveHeaderProfile());
}

async function unifiedBoot() {
  const btn = document.getElementById('unified-login-btn');
  const dialog = document.getElementById('unified-login');
  if (!btn || !dialog) return;

  const form = dialog.querySelector('form');
  const username = document.getElementById('unified-username');
  const password = document.getElementById('unified-password');
  const toggle = document.getElementById('unified-toggle-pass');
  const errorEl = document.getElementById('unified-login-error');
  const logoutBtn = document.getElementById('header-logout-btn');

  // La sesión vieja guardaba usuario y contraseña en texto plano.
  clearStored(LEGACY_UNIFIED_KEY);

  await refreshHeaderProfile();

  btn.addEventListener('click', () => {
    hide(errorEl);
    dialog.showModal();
    if (username) username.focus();
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    form.reset();
    hide(errorEl);
    password.type = 'password';
    if (toggle) {
      toggle.setAttribute('aria-pressed', 'false');
      toggle.textContent = 'Mostrar';
    }
  });

  if (toggle) {
    toggle.addEventListener('click', () => {
      const show = password.type === 'password';
      password.type = show ? 'text' : 'password';
      toggle.setAttribute('aria-pressed', String(show));
      toggle.textContent = show ? 'Ocultar' : 'Mostrar';
    });
  }

  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      const tokens = [readStored(ADMIN_SESSION_KEY), readStored(CLIENT_SESSION_KEY)]
        .filter(session => session && session.access_token)
        .map(session => session.access_token);
      tokens.forEach(token => {
        fetch(`${SUPABASE_URL}/auth/v1/logout`, {
          method: 'POST',
          headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` }
        }).catch(() => {});
      });
      clearStored(ADMIN_SESSION_KEY);
      clearStored(CLIENT_SESSION_KEY);
      clearStored(LEGACY_UNIFIED_KEY);
      renderHeaderProfile(null);
    });
  }

  window.addEventListener('storage', event => {
    if (!event.key || [ADMIN_SESSION_KEY, CLIENT_SESSION_KEY, LEGACY_UNIFIED_KEY].includes(event.key)) {
      refreshHeaderProfile();
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hide(errorEl);
    const user = username.value.trim();
    const pass = password.value;
    if (!user || !pass) {
      showError(errorEl, 'Completá usuario y contraseña.');
      return;
    }
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    submit.textContent = 'Entrando...';
    try {
      const profile = await authenticateUser(user, pass);
      form.reset();
      dialog.close();
      renderHeaderProfile(profile);
    } catch (err) {
      showError(errorEl, err.message);
    } finally {
      submit.disabled = false;
      submit.textContent = 'Entrar';
    }
  });
}

async function authenticateUser(username, password) {
  // 1) Intentar como admin (email o "Admin")
  const adminEmail = username.toLowerCase() === 'admin' ? 'admin@alubstech.app' : username;
  const adminResult = await tryAdminLogin(adminEmail, password);
  if (adminResult.success) {
    storeAdminSession(adminResult.authData, adminEmail);
    return { role: 'admin', name: adminDisplayName({ email: adminEmail }), href: 'admin.html' };
  }
  // 2) Intentar como cliente (usuario corto o email completo)
  const clientResult = await tryClientLogin(username, password);
  if (clientResult.success) {
    storeClientSession(clientResult.authData, username, clientResult.card);
    return {
      role: 'client',
      name: (clientResult.card && clientResult.card.name) || username,
      href: 'tarjeta.html'
    };
  }
  throw new Error('Usuario o contraseña incorrectos. Verificá tus datos.');
}

async function tryAdminLogin(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) return { success: false };
  // Verificar que tiene fila en public.admins
  const admins = await checkAdminRows(data.access_token);
  return { success: admins, authData: data };
}

async function checkAdminRows(token) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/admins?select=user_id&limit=1`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, Accept: 'application/json' }
  });
  if (!res.ok) return false;
  const admins = await res.json().catch(() => []);
  return Array.isArray(admins) && admins.length > 0;
}

async function tryClientLogin(username, password) {
  const raw = username.trim().toLowerCase();
  const email = raw.includes('@') ? raw : `${raw}@clientes.albustech.app`;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) return { success: false };
  // Verificar que tiene tarjeta activa
  const cardCheck = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_my_loyalty_card`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${data.access_token}`, 'Content-Type': 'application/json' },
    body: '{}'
  });
  const card = await cardCheck.json().catch(() => null);
  return { success: !!card, authData: data, card };
}

function storeClientSession(authData, username, card) {
  const expiresIn = Number(authData.expires_in) || 3600;
  const session = {
    access_token: authData.access_token,
    refresh_token: authData.refresh_token || '',
    expires_at: Date.now() + expiresIn * 1000,
    username: username || '',
    name: (card && card.name) || '',
    ts: Date.now()
  };
  writeStored(CLIENT_SESSION_KEY, session);
}

function storeAdminSession(authData, email) {
  const expiresIn = Number(authData.expires_in) || 3600;
  const session = {
    access_token: authData.access_token,
    refresh_token: authData.refresh_token || '',
    expires_at: Date.now() + expiresIn * 1000,
    email: email,
    ts: Date.now()
  };
  writeStored(ADMIN_SESSION_KEY, session);
}

function showError(node, msg) {
  if (!node) return;
  node.textContent = msg;
  node.hidden = false;
}

// Iniciar login unificado
unifiedBoot();
