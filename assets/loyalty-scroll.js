/* AlbusTech - experiencia one-page de la tarjeta del cliente.
   Acompaña el scroll vertical: cambia la escena de fondo, mueve el riel
   de secciones y actualiza el progreso. Con movimiento reducido sólo
   cambia el estado activo, sin parallax ni desplazamiento suave. */

const cardView = document.getElementById('card-view');

if (cardView) {
  const sections = Array.from(cardView.querySelectorAll('.client-section'));
  const links = Array.from(document.querySelectorAll('[data-scene-link]'));
  const count = document.getElementById('client-rail-count');
  const fill = document.getElementById('client-rail-fill');

  let activeIndex = -1;
  let activeScene = '';
  let ticking = false;
  let ready = false;

  function motionFull() {
    return document.documentElement.dataset.motion === 'full';
  }

  function setActive(index) {
    if (index === activeIndex) return;
    activeIndex = index;
    const section = sections[index];
    const scene = section ? section.dataset.scene || 'tarjeta' : 'tarjeta';

    sections.forEach((item, i) => item.classList.toggle('is-active', i === index));
    links.forEach(link => {
      const on = link.dataset.sceneLink === scene;
      link.classList.toggle('is-active', on);
      if (on) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
    if (count) {
      const total = String(sections.length).padStart(2, '0');
      count.textContent = `${String(index + 1).padStart(2, '0')} / ${total}`;
    }

    if (scene !== activeScene) {
      activeScene = scene;
      document.body.dataset.scene = scene;
      if (motionFull()) {
        document.dispatchEvent(new CustomEvent('alubstech:circuit'));
      }
    }
  }

  function update() {
    ticking = false;
    if (!ready || !document.body.classList.contains('client-active')) return;
    if (!sections.length) return;

    const doc = document.documentElement;
    const max = Math.max(1, doc.scrollHeight - window.innerHeight);
    const progress = Math.max(0, Math.min(1, window.scrollY / max));
    if (motionFull()) document.body.style.setProperty('--scroll-progress', progress.toFixed(4));
    else document.body.style.removeProperty('--scroll-progress');
    if (fill) fill.style.width = `${Math.max(4, Math.round(progress * 100))}%`;

    const mid = window.innerHeight * 0.5;
    let index = sections.findIndex(section => {
      const rect = section.getBoundingClientRect();
      return rect.top <= mid && rect.bottom > mid;
    });
    if (index < 0) {
      let best = Infinity;
      sections.forEach((section, i) => {
        const rect = section.getBoundingClientRect();
        const distance = Math.min(Math.abs(rect.top - mid), Math.abs(rect.bottom - mid));
        if (distance < best) {
          best = distance;
          index = i;
        }
      });
    }
    setActive(index < 0 ? 0 : index);
  }

  function schedule() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  }

  function scrollToSection(section, behavior) {
    if (!section) return;
    section.scrollIntoView({ behavior, block: 'start' });
  }

  links.forEach(link => {
    link.addEventListener('click', event => {
      const target = document.getElementById((link.getAttribute('href') || '').slice(1));
      if (!target) return;
      event.preventDefault();
      scrollToSection(target, motionFull() ? 'smooth' : 'auto');
      history.replaceState(null, '', `#${target.id}`);
      if (!motionFull()) requestAnimationFrame(update);
    });
  });

  function start() {
    if (ready) return;
    ready = true;
    document.dispatchEvent(new CustomEvent('alubstech:reveal'));
    const initial = sections.find(section => `#${section.id}` === location.hash);
    requestAnimationFrame(() => {
      if (initial) scrollToSection(initial, 'auto');
      update();
      requestAnimationFrame(update);
    });
  }

  document.addEventListener('alubstech:card-ready', start);
  if (document.body.classList.contains('client-active')) start();

  document.addEventListener('alubstech:history-rendered', schedule);
  document.addEventListener('alubstech:circuit', schedule);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);

  new MutationObserver(() => {
    schedule();
    if (!motionFull()) document.body.style.removeProperty('--scroll-progress');
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
}
