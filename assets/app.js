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
  category: '',
  selectedDay: null,
  selectedTime: null,
  slots: null
};

const dom = {};
const monthCache = new Map();
let calendarToken = 0;
let slotsToken = 0;
let loader = null;
let bookingSubmitting = false;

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

  loader = new LoadingScreen();

  const work = [loadServices(), loadHours(), loadContact(), loadTodayCard(), renderCalendar()];
  const guard = new Promise(resolve => setTimeout(resolve, 8000));
  await Promise.race([Promise.allSettled(work), guard]);
  await loader.finish();
}

function cacheDom() {
  const ids = [
    'theme-toggle', 'nav-toggle', 'primary-nav',
    'today-title', 'today-stamp', 'today-note', 'next-days',
    'service-list', 'services-error', 'service-categories', 'service-chips',
    'cal-title', 'cal-prev', 'cal-next', 'cal-today', 'cal-days', 'cal-progress', 'calendar-error',
    'day-kicker', 'day-title', 'day-stamp', 'slots-wrap', 'live-status',
    'hours-table', 'hours-error',
    'booking-modal', 'booking-form', 'booking-form-view', 'booking-success', 'booking-summary',
    'booking-close', 'booking-cancel',
    'bk-name', 'bk-phone', 'bk-email', 'bk-notes',
    'bk-name-error', 'bk-phone-error', 'bk-email-error', 'bk-notes-error', 'bk-form-error',
    'bk-accept', 'bk-submit'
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

/* ------------------------------------------------------------------ */
/* Interfaz general                                                    */
/* ------------------------------------------------------------------ */

function wireInterface() {
  syncTheme();
  wireBookingModal();

  if (dom.themeToggle) {
    dom.themeToggle.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('alubstech-theme', next); } catch (error) { /* sin almacenamiento */ }
      syncTheme();
    });
  }

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onSystemMotion = () => {
    let saved = null;
    try { saved = localStorage.getItem('alubstech-motion'); } catch (error) { saved = 'reduced'; }
    if (saved === 'full' || saved === 'reduced') return;
    document.documentElement.dataset.motion = motionQuery.matches ? 'reduced' : 'full';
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

  if (dom.serviceCategories) {
    dom.serviceCategories.addEventListener('click', event => {
      const button = event.target.closest('button[data-category]');
      if (!button) return;
      selectCategory(button.dataset.category);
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

function serviceCategory(service) {
  const category = service && typeof service.category === 'string' ? service.category.trim() : '';
  return category || 'Otros';
}

function groupServices(list) {
  const groups = new Map();
  (list || []).forEach(service => {
    const category = serviceCategory(service);
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(service);
  });
  return Array.from(groups, ([category, services]) => ({ category, services }));
}

async function loadServices(force = false) {
  if (force && dom.serviceList) {
    dom.serviceList.innerHTML = '<li class="service-group"><ol class="service-group__grid"><li class="service-skel" aria-hidden="true"></li><li class="service-skel" aria-hidden="true"></li><li class="service-skel" aria-hidden="true"></li><li class="service-skel" aria-hidden="true"></li></ol></li>';
  }
  hide(dom.servicesError);
  try {
    const rows = await restGet('/services?select=id,slug,name,description,duration_min,price_note,category,sort_order&active=eq.true&order=sort_order.asc');
    state.services = Array.isArray(rows) ? rows : [];
    if (state.services.length) {
      const keep = state.service && state.services.find(service => service.id === state.service.id);
      state.service = keep || state.services[0];
      state.category = serviceCategory(state.service);
      renderServices();
      renderServiceChips();
      updateChips();
      if (state.selectedDay) loadDaySlots();
    } else {
      state.service = null;
      state.category = '';
      renderServices();
      renderServiceChips();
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
    state.category = '';
    if (dom.serviceList) {
      dom.serviceList.innerHTML = '';
      dom.serviceList.appendChild(el('li', { class: 'empty-state' }, [
        el('p', { class: 'empty-state__title', text: 'No pudimos cargar los servicios' }),
        el('p', { text: 'Revisá la conexión y volvé a intentar.' })
      ]));
    }
    renderServiceCategories();
    if (dom.serviceChips) dom.serviceChips.innerHTML = '<span class="chip chip--ghost">Sin servicios cargados</span>';
    show(dom.servicesError);
    if (state.selectedDay) renderSlotsError(error);
  }
}

function renderServices() {
  if (!dom.serviceList) return;
  dom.serviceList.innerHTML = '';
  const fragment = document.createDocumentFragment();
  let index = 0;
  groupServices(state.services).forEach(group => {
    const grid = el('ol', { class: 'service-group__grid' });
    group.services.forEach(service => {
      index += 1;
      grid.appendChild(el('li', { class: 'service-row' }, [
        el('p', { class: 'service-row__index mono', text: String(index).padStart(2, '0') }),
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
      ]));
    });
    fragment.appendChild(el('li', { class: 'service-group' }, [
      el('div', { class: 'service-group__head' }, [
        el('p', { class: 'mono-label', text: group.category }),
        el('span', { class: 'service-group__count', text: `${group.services.length} ${group.services.length === 1 ? 'servicio' : 'servicios'}` })
      ]),
      grid
    ]));
  });
  dom.serviceList.appendChild(fragment);
}

function renderServiceCategories() {
  if (!dom.serviceCategories) return;
  dom.serviceCategories.innerHTML = '';
  const groups = groupServices(state.services);
  if (!groups.length) {
    dom.serviceCategories.hidden = true;
    return;
  }
  dom.serviceCategories.hidden = false;
  groups.forEach(group => {
    dom.serviceCategories.appendChild(el('button', {
      class: 'chip chip--cat',
      type: 'button',
      dataset: { category: group.category },
      'aria-pressed': String(group.category === state.category)
    }, [
      el('span', { text: group.category }),
      el('span', { class: 'chip__dur', text: String(group.services.length) })
    ]));
  });
}

function renderServiceChips() {
  renderServiceCategories();
  if (!dom.serviceChips) return;
  dom.serviceChips.innerHTML = '';
  if (!state.services.length) {
    dom.serviceChips.appendChild(el('span', { class: 'chip chip--ghost', text: 'Sin servicios cargados' }));
    return;
  }
  const visible = state.services.filter(service => serviceCategory(service) === state.category);
  if (!visible.length) {
    dom.serviceChips.appendChild(el('span', { class: 'chip chip--ghost', text: 'Elegí una categoría' }));
    return;
  }
  visible.forEach(service => {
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
  if (dom.serviceCategories) {
    dom.serviceCategories.querySelectorAll('button[data-category]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.category === state.category));
    });
  }
  if (!dom.serviceChips) return;
  dom.serviceChips.querySelectorAll('button[data-service]').forEach(button => {
    const active = state.service && button.dataset.service === state.service.id;
    button.setAttribute('aria-pressed', String(Boolean(active)));
  });
}

function selectCategory(category) {
  if (!category || category === state.category) return;
  const first = state.services.find(service => serviceCategory(service) === category);
  if (!first) return;
  state.category = category;
  state.service = first;
  state.selectedTime = null;
  renderServiceChips();
  updateChips();
  if (state.selectedDay) loadDaySlots();
  announce(`Categoría ${category}. Servicio elegido: ${first.name}.`);
}

function selectService(id) {
  const service = state.services.find(item => item.id === id);
  if (!service) return;
  const categoryChanged = state.category !== serviceCategory(service);
  if (state.service && state.service.id === service.id && !categoryChanged) return;
  state.service = service;
  state.category = serviceCategory(service);
  state.selectedTime = null;
  if (categoryChanged) renderServiceChips();
  updateChips();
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
    return;
  }

  if (state.selectedTime && !slots.some(slot => slot.time === state.selectedTime && slot.free !== false)) {
    state.selectedTime = null;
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

function syncSlotButtons() {
  if (!dom.slotsWrap) return;
  dom.slotsWrap.querySelectorAll('button.slot').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.time === state.selectedTime));
  });
}

function findSelectedSlot() {
  if (!state.slots || !Array.isArray(state.slots.slots) || !state.selectedTime) return null;
  const slot = state.slots.slots.find(item => item.time === state.selectedTime);
  return slot && slot.free !== false ? slot : null;
}

function selectSlot(time) {
  if (!state.slots || !Array.isArray(state.slots.slots)) return;
  const slot = state.slots.slots.find(item => item.time === time);
  if (!slot || slot.free === false) return;
  state.selectedTime = time;
  syncSlotButtons();
  openBookingModal();
}

/* ------------------------------------------------------------------ */
/* Modal de reserva                                                    */
/* ------------------------------------------------------------------ */

function bookingFields() {
  return [
    {
      key: 'name',
      input: dom.bkName,
      error: dom.bkNameError,
      validate(value) {
        return value.trim().length >= 2 ? '' : 'Ingresá tu nombre, con al menos 2 caracteres.';
      }
    },
    {
      key: 'phone',
      input: dom.bkPhone,
      error: dom.bkPhoneError,
      validate(value) {
        return value.replace(/\D/g, '').length >= 6 ? '' : 'Ingresá un teléfono con al menos 6 números.';
      }
    },
    {
      key: 'email',
      input: dom.bkEmail,
      error: dom.bkEmailError,
      validate(value) {
        const text = value.trim();
        if (!text) return '';
        return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text) ? '' : 'Revisá el email o dejalo vacío.';
      }
    },
    {
      key: 'notes',
      input: dom.bkNotes,
      error: dom.bkNotesError,
      validate(value) {
        if (!state.service || state.service.slug !== 'otros') return '';
        return value.trim().length >= 5
          ? ''
          : 'Contanos brevemente qué necesitás para poder presupuestar.';
      }
    }
  ];
}

function syncBookingServiceCopy() {
  const isOther = Boolean(state.service && state.service.slug === 'otros');
  const label = document.querySelector('label[for="bk-notes"]');
  const hint = document.getElementById('bk-notes-hint');
  if (label) {
    label.innerHTML = isOther
      ? 'Contanos qué necesitás <span class="fine-note">(obligatorio)</span>'
      : 'Qué traés <span class="fine-note">(opcional)</span>';
  }
  if (dom.bkNotes) {
    dom.bkNotes.placeholder = isOther
      ? 'Ej: Quiero cambiarle la batería y la pantalla a una notebook Lenovo.'
      : '';
  }
  if (hint) {
    hint.textContent = isOther
      ? 'Describí el equipo y lo que necesitás para que podamos presupuestarlo.'
      : 'Marca, modelo y una línea sobre la falla. Ayuda a preparar el diagnóstico.';
  }
}

function showBookingFieldError(field, message) {
  if (!field.error) return;
  field.error.textContent = message;
  field.error.hidden = !message;
  if (message) field.input.setAttribute('aria-invalid', 'true');
  else field.input.removeAttribute('aria-invalid');
}

function validateBookingField(field) {
  const message = field.validate(field.input.value);
  showBookingFieldError(field, message);
  return !message;
}

function clearBookingErrors() {
  bookingFields().forEach(field => showBookingFieldError(field, ''));
  if (dom.bkFormError) {
    dom.bkFormError.textContent = '';
    dom.bkFormError.hidden = true;
  }
}

function syncBookingSubmit() {
  if (!dom.bkSubmit) return;
  const accepted = Boolean(dom.bkAccept && dom.bkAccept.checked);
  dom.bkSubmit.disabled = bookingSubmitting || !accepted;
}

function wireBookingModal() {
  if (!dom.bookingModal) return;
  const dialog = dom.bookingModal;

  bookingFields().forEach(field => {
    if (!field.input) return;
    field.input.addEventListener('blur', () => validateBookingField(field));
    field.input.addEventListener('input', () => {
      if (field.error && !field.error.hidden) validateBookingField(field);
    });
  });

  if (dom.bkAccept) {
    dom.bkAccept.addEventListener('change', () => {
      if (dom.bkAccept.checked && dom.bkFormError && !dom.bkFormError.hidden && /condiciones/i.test(dom.bkFormError.textContent)) {
        dom.bkFormError.hidden = true;
      }
      syncBookingSubmit();
    });
  }

  if (dom.bookingClose) dom.bookingClose.addEventListener('click', () => dialog.close());
  if (dom.bookingCancel) dom.bookingCancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', resetBookingModal);
  if (dom.bookingForm) dom.bookingForm.addEventListener('submit', onBookingSubmit);
  syncBookingSubmit();
}

function resetBookingModal() {
  state.selectedTime = null;
  syncSlotButtons();
  bookingSubmitting = false;
  if (dom.bookingForm) dom.bookingForm.reset();
  if (dom.bkAccept) dom.bkAccept.checked = false;
  clearBookingErrors();
  if (dom.bookingSummary) dom.bookingSummary.innerHTML = '';
  if (dom.bookingFormView) dom.bookingFormView.hidden = false;
  syncBookingServiceCopy();
  if (dom.bookingSuccess) {
    dom.bookingSuccess.hidden = true;
    dom.bookingSuccess.innerHTML = '';
  }
  syncBookingSubmit();
}

function openBookingModal() {
  if (!dom.bookingModal) return;
  const slot = findSelectedSlot();
  if (!slot || !state.service || !state.selectedDay) return;

  if (dom.bookingForm) dom.bookingForm.reset();
  if (dom.bkAccept) dom.bkAccept.checked = false;
  clearBookingErrors();
  bookingSubmitting = false;
  syncBookingSubmit();
  if (dom.bookingSuccess) {
    dom.bookingSuccess.hidden = true;
    dom.bookingSuccess.innerHTML = '';
  }
  if (dom.bookingFormView) dom.bookingFormView.hidden = false;
  syncBookingServiceCopy();

  if (dom.bookingSummary) {
    dom.bookingSummary.innerHTML = '';
    dom.bookingSummary.appendChild(el('span', { class: 'mono-label', text: 'Turno elegido' }));
    dom.bookingSummary.appendChild(el('strong', {
      text: `${capitalize(fmtDayLong(state.selectedDay))}, ${timeLabel(slot.time)} a ${timeLabel(slot.end)}`
    }));
    dom.bookingSummary.appendChild(el('span', { text: state.service.name }));
  }

  if (typeof dom.bookingModal.showModal === 'function') {
    if (!dom.bookingModal.open) dom.bookingModal.showModal();
  } else {
    dom.bookingModal.setAttribute('open', '');
  }
  if (dom.bkName) dom.bkName.focus();
  announce(`Horario elegido: ${timeLabel(slot.time)} a ${timeLabel(slot.end)}. Completá tus datos y aceptá las condiciones.`);
}

async function onBookingSubmit(event) {
  event.preventDefault();
  if (!dom.bookingFormView || dom.bookingFormView.hidden) return;
  if (dom.bkFormError) {
    dom.bkFormError.textContent = '';
    dom.bkFormError.hidden = true;
  }

  const slot = findSelectedSlot();
  if (!slot || !state.service || !state.selectedDay || !state.selectedTime) return;

  let firstInvalid = null;
  bookingFields().forEach(field => {
    const valid = validateBookingField(field);
    if (!valid && !firstInvalid) firstInvalid = field.input;
  });
  if (firstInvalid) {
    firstInvalid.focus();
    announce('Revisá los datos marcados antes de confirmar.');
    return;
  }

  if (!dom.bkAccept || !dom.bkAccept.checked) {
    if (dom.bkFormError) {
      dom.bkFormError.textContent = 'Aceptá las condiciones para confirmar el turno.';
      dom.bkFormError.hidden = false;
    }
    dom.bkAccept.focus();
    announce('Aceptá las condiciones antes de confirmar.');
    return;
  }

  const payload = {
    p_service_id: state.service.id,
    p_day: state.selectedDay,
    p_start_time: state.selectedTime,
    p_name: dom.bkName.value.trim(),
    p_phone: dom.bkPhone.value.trim(),
    p_email: dom.bkEmail.value.trim() || null,
    p_notes: dom.bkNotes.value.trim() || null
  };

  bookingSubmitting = true;
  syncBookingSubmit();
  if (dom.bkSubmit) dom.bkSubmit.textContent = 'Reservando';
  announce('Enviando la reserva.');
  try {
    const booking = await rpc('create_booking', payload);
    state.selectedTime = null;
    syncSlotButtons();
    renderBookingSuccess(booking);
    refreshAfterBooking(payload.p_day);
  } catch (error) {
    const message = messageFromError(error);
    if (dom.bkFormError) {
      dom.bkFormError.textContent = message;
      dom.bkFormError.hidden = false;
    }
    announce(`No se pudo reservar. ${message}`);
    if (/ocup|disponib|cerrad|anticip|horario|servicio/i.test(message)) {
      invalidateMonth(state.selectedDay);
      invalidateMonth(state.today);
      renderCalendar();
      loadTodayCard();
    }
  } finally {
    bookingSubmitting = false;
    if (dom.bkSubmit) dom.bkSubmit.textContent = 'Confirmar turno';
    syncBookingSubmit();
  }
}

function renderBookingSuccess(booking) {
  if (!dom.bookingSuccess || !dom.bookingFormView) return;
  dom.bookingFormView.hidden = true;
  dom.bookingSuccess.hidden = false;
  dom.bookingSuccess.innerHTML = '';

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
    if (dom.bookingModal) dom.bookingModal.close();
    if (state.selectedDay) loadDaySlots();
    const chip = dom.serviceChips && dom.serviceChips.querySelector('button[data-service]');
    if (chip) chip.focus();
  });
  actions.appendChild(again);

  const other = el('button', { class: 'btn btn--small', type: 'button' }, 'Elegir otro día');
  other.addEventListener('click', () => {
    if (dom.bookingModal) dom.bookingModal.close();
    const button = dom.calDays && dom.calDays.querySelector('button.cal-day:not([disabled])');
    if (button) button.focus();
  });
  actions.appendChild(other);

  const close = el('button', { class: 'btn btn--small', type: 'button' }, 'Cerrar');
  close.addEventListener('click', () => {
    if (dom.bookingModal) dom.bookingModal.close();
  });
  actions.appendChild(close);

  wrap.appendChild(actions);
  dom.bookingSuccess.appendChild(wrap);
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
/* Contacto                                                            */
/* ------------------------------------------------------------------ */

async function loadContact() {
  try {
    const rows = await restGet('/contact_settings?select=phone,whatsapp,email,address&id=eq.1');
    const row = Array.isArray(rows) ? rows[0] : rows;
    renderContact(row || {});
  } catch (error) {
    renderContact({});
  }
}

function setContactValue(key, value, buildLink) {
  const node = document.querySelector(`[data-contact="${key}"]`);
  if (!node) return;
  const text = String(value || '').trim();
  node.innerHTML = '';
  if (!text) {
    node.appendChild(el('span', { class: 'placeholder', text: node.dataset.placeholder || '' }));
    return;
  }
  const href = buildLink ? buildLink(text) : '';
  if (!href) {
    node.textContent = text;
    return;
  }
  const isExternal = /^https?:\/\//i.test(href);
  node.appendChild(el('a', {
    href,
    text,
    rel: isExternal ? 'noopener noreferrer' : undefined,
    target: isExternal ? '_blank' : undefined
  }));
}

function renderContact(row) {
  const data = row || {};
  setContactValue('phone', data.phone, text => {
    const digits = text.replace(/[^\d+]/g, '');
    return digits.replace(/\D/g, '').length >= 6 ? `tel:${digits}` : '';
  });
  setContactValue('whatsapp', data.whatsapp, text => {
    if (/^https?:\/\//i.test(text)) return text;
    const digits = text.replace(/\D/g, '');
    return digits.length >= 6 ? `https://wa.me/${digits}` : '';
  });
  setContactValue('email', data.email, text => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text) ? `mailto:${text}` : '');
  setContactValue('address', data.address);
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
