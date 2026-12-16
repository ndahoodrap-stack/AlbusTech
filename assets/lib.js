import { TIMEZONE } from './config.js';

const TZ = TIMEZONE;

export function todayISO() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

export function isoFromParts(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}

export function isoAddDays(iso, days) {
  const date = parseISO(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function monthKey(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function fmtDayLong(iso) {
  return new Intl.DateTimeFormat('es-AR', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC'
  }).format(parseISO(iso));
}

export function fmtDayShort(iso) {
  return new Intl.DateTimeFormat('es-AR', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'
  }).format(parseISO(iso)).replace(/\./g, '');
}

export function fmtMonthYear(year, month) {
  const text = new Intl.DateTimeFormat('es-AR', {
    month: 'long', year: 'numeric', timeZone: 'UTC'
  }).format(new Date(Date.UTC(year, month - 1, 15)));
  return text.replace(' de ', ' ');
}

export function timeLabel(value) {
  return String(value || '').slice(0, 5);
}

export function addMinutes(time, minutes) {
  const [h, m] = timeLabel(time).split(':').map(Number);
  const total = h * 60 + m + minutes;
  const hh = String(Math.floor(total / 60) % 24).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function durationLabel(minutes) {
  const m = Number(minutes) || 0;
  if (m < 60) return `${m} min`;
  const hours = Math.floor(m / 60);
  const rest = m % 60;
  const hourText = hours === 1 ? '1 hora' : `${hours} horas`;
  return rest ? `${hourText} ${rest} min` : hourText;
}

export function capitalize(text) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

export function statusNote(status) {
  switch (status) {
    case 'disponible': return 'Hay lugar y ningún turno tomado todavía.';
    case 'pendiente': return 'Hay reservas esperando confirmación. Todavía queda lugar.';
    case 'ocupado': return 'No queda margen para un turno nuevo ese día.';
    case 'cerrado': return 'El taller no atiende ese día.';
    case 'past': return 'Ese día ya pasó.';
    case 'out': return 'Todavía falta para abrir la agenda de ese día.';
    default: return 'Sin datos de disponibilidad.';
  }
}

export function statusLabel(status) {
  const map = {
    disponible: 'Disponible',
    pendiente: 'Pendiente',
    ocupado: 'Ocupado',
    cerrado: 'Cerrado',
    past: 'Pasado',
    out: 'Fuera de plazo',
    loading: 'Consultando',
    empty: 'Sin elegir'
  };
  return map[status] || 'Sin datos';
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style') node.setAttribute('style', value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

export function prefersReducedMotion() {
  return document.documentElement.dataset.motion !== 'full';
}

export function motionOn() {
  return document.documentElement.dataset.motion === 'full';
}
