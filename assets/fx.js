/* AlbusTech - capa de interacción extra.
   Mueve un spotlight cian (variables --fx-x / --fx-y) sobre paneles,
   días del calendario, horarios y fichas cuando el puntero se acerca.
   Además anima el fondo de circuitos del panel y revela las secciones
   al hacer scroll o cambiar de pestaña. Sólo actúa con
   html[data-motion="full"]: con movimiento reducido todo queda quieto. */

const TARGETS = '.panel, .today-card, .cal-day, .slot, .service-row, .stat, .booking-card, .mini-item, .client-card, .service-editor, .day-card';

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

/* ------------------------------------------------------------------ */
/* Fondo de circuitos: redibujo breve al cambiar de pestaña            */
/* ------------------------------------------------------------------ */

const panelBg = document.querySelector('.panel-bg');
let circuitAnimations = [];

function stopCircuits() {
  circuitAnimations.forEach(animation => {
    try { animation.cancel(); } catch (error) { /* animación ya terminada */ }
  });
  circuitAnimations = [];
}

function pulseCircuits() {
  if (!motionFull() || !panelBg) return;
  if (typeof panelBg.querySelectorAll !== 'function') return;

  const paths = Array.from(panelBg.querySelectorAll('.panel-bg__traces path'));
  const nodes = Array.from(panelBg.querySelectorAll('.panel-bg__nodes circle'));
  if (!paths.length || typeof paths[0].animate !== 'function') return;

  stopCircuits();

  paths.forEach((path, index) => {
    circuitAnimations.push(path.animate(
      [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
      {
        duration: 780,
        delay: index * 26,
        easing: 'cubic-bezier(.22, .61, .36, 1)',
        fill: 'backwards'
      }
    ));
  });

  nodes.forEach((node, index) => {
    circuitAnimations.push(node.animate(
      [{ opacity: 0 }, { opacity: 0.5 }],
      {
        duration: 440,
        delay: 160 + index * 34,
        easing: 'ease-out',
        fill: 'backwards'
      }
    ));
  });
}

document.addEventListener('alubstech:circuit', pulseCircuits);
document.addEventListener('alubstech:stage', pulseCircuits);

/* En la pagina principal los circuitos arrancan cuando se va el loader. */
function pulseWhenReady() {
  if (!document.querySelector('.panel-bg') || !document.getElementById('app')) return;
  let fired = false;
  const fire = () => {
    if (fired) return;
    fired = true;
    pulseCircuits();
  };
  if (!document.getElementById('loader')) {
    fire();
    return;
  }
  if ('MutationObserver' in window) {
    const observer = new MutationObserver(() => {
      if (!document.getElementById('loader')) {
        observer.disconnect();
        fire();
      }
    });
    observer.observe(document.body, { childList: true });
  }
  window.addEventListener('load', () => {
    setTimeout(() => {
      if (!document.getElementById('loader')) fire();
    }, 0);
  }, { once: true });
}

pulseWhenReady();

/* ------------------------------------------------------------------ */
/* Revelado suave de secciones, tarjetas y filas del panel             */
/* ------------------------------------------------------------------ */

let revealObserver = null;
let scanFrame = null;

function revealAll() {
  document.querySelectorAll('.admin-body .reveal').forEach(node => {
    node.classList.add('is-in');
  });
}

function scanReveal() {
  const nodes = document.querySelectorAll('.admin-body .reveal');
  if (!nodes.length) return;

  if (!motionFull()) {
    nodes.forEach(node => node.classList.add('is-in'));
    return;
  }

  if (!revealObserver) {
    revealAll();
    return;
  }

  nodes.forEach(node => {
    if (node.dataset.revealReady === '1') return;
    node.dataset.revealReady = '1';
    revealObserver.observe(node);
  });
}

function scheduleRevealScan() {
  if (scanFrame) return;
  scanFrame = requestAnimationFrame(() => {
    scanFrame = null;
    scanReveal();
  });
}

function setupReveal() {
  if (!document.body || !document.body.classList.contains('admin-body')) return;

  if ('IntersectionObserver' in window) {
    revealObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-in');
        revealObserver.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });
  }

  scanReveal();

  if ('MutationObserver' in window) {
    const domObserver = new MutationObserver(mutations => {
      for (const mutation of mutations) {
        if (mutation.addedNodes && mutation.addedNodes.length) {
          scheduleRevealScan();
          break;
        }
      }
    });
    domObserver.observe(document.body, { childList: true, subtree: true });
  }

  document.addEventListener('alubstech:reveal', scheduleRevealScan);
  window.addEventListener('load', scheduleRevealScan, { once: true });
}

setupReveal();
