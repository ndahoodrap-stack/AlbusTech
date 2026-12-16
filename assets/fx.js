/* AlbusTech - capa de interacción extra.
   Mueve un spotlight dorado (variables --fx-x / --fx-y) sobre paneles,
   días del calendario, horarios y fichas cuando el puntero se acerca.
   Sólo actúa con html[data-motion="full"]: con movimiento reducido el
   sitio queda idéntico en función y los glows estáticos se ven igual. */

const TARGETS = '.panel, .today-card, .cal-day, .slot, .service-row, .stat, .booking-card, .mini-item';

let raf = null;
let current = null;
let px = 0;
let py = 0;

function motionFull() {
  return document.documentElement.dataset.motion === 'full';
}

function clearSpot() {
  if (current) {
    current.style.removeProperty('--fx-x');
    current.style.removeProperty('--fx-y');
    current = null;
  }
}

function flush() {
  raf = null;
  if (!current) return;
  current.style.setProperty('--fx-x', `${px}px`);
  current.style.setProperty('--fx-y', `${py}px`);
}

document.addEventListener('pointermove', event => {
  if (!motionFull()) {
    clearSpot();
    return;
  }
  if (event.pointerType === 'touch') return;

  const target = event.target instanceof Element ? event.target.closest(TARGETS) : null;
  if (target !== current) {
    clearSpot();
    current = target;
  }
  if (!current) return;

  const rect = current.getBoundingClientRect();
  px = Math.round(event.clientX - rect.left);
  py = Math.round(event.clientY - rect.top);
  if (!raf) raf = requestAnimationFrame(flush);
}, { passive: true });

document.addEventListener('pointerleave', clearSpot, { passive: true });
document.addEventListener('pointerdown', () => {
  if (raf) {
    cancelAnimationFrame(raf);
    raf = null;
  }
  flush();
}, { passive: true });