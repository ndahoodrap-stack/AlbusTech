const rail = document.getElementById('page-rail');

if (rail) {
  const stages = Array.from(rail.querySelectorAll('.stage'));
  const steps = stages.map(stage => Number(stage.dataset.step)).filter(value => Number.isFinite(value));
  const total = String(steps.length ? Math.max(...steps) : stages.length).padStart(2, '0');
  const navLinks = Array.from(document.querySelectorAll('[data-panel-link]'));
  const count = document.getElementById('rail-count');
  const fill = document.getElementById('rail-fill');
  const prev = document.getElementById('rail-prev');
  const next = document.getElementById('rail-next');

  let active = 0;
  let painted = -1;
  let ticking = false;
  let wheelLocked = false;

  function motionFull() {
    return document.documentElement.dataset.motion === 'full';
  }

  function indexOf(id) {
    return stages.findIndex(stage => stage.id === id);
  }

  function goTo(target, options = {}) {
    const index = typeof target === 'number'
      ? Math.max(0, Math.min(stages.length - 1, target))
      : indexOf(target);
    if (index < 0) return;

    const stage = stages[index];
    const left = stage.offsetLeft;
    rail.scrollTo({
      left,
      behavior: options.behavior || (motionFull() ? 'smooth' : 'auto')
    });
    active = index;
    setActive(index);
  }

  function setActive(index) {
    active = index;
    if (index !== painted) {
      painted = index;
      document.dispatchEvent(new CustomEvent('alubstech:stage'));
    }
    const step = (stages[index] && stages[index].dataset.step) || String(index + 1).padStart(2, '0');
    if (count) count.textContent = `${step} / ${total}`;
    if (fill) fill.style.width = `${((index + 1) / stages.length) * 100}%`;
    if (prev) prev.disabled = index === 0;
    if (next) next.disabled = index === stages.length - 1;

    navLinks.forEach(link => {
      const id = (link.getAttribute('href') || '').slice(1);
      const on = indexOf(id) === index;
      link.classList.toggle('is-active', on);
      if (on) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
  }

  function nearestIndex() {
    let best = 0;
    let distance = Infinity;
    stages.forEach((stage, index) => {
      const current = Math.abs(stage.offsetLeft - rail.scrollLeft);
      if (current < distance) {
        distance = current;
        best = index;
      }
    });
    return best;
  }

  function applyParallax() {
    if (!motionFull()) {
      rail.querySelectorAll('[data-depth]').forEach(layer => {
        layer.style.removeProperty('--parallax');
      });
      return;
    }

    const viewportCenter = rail.scrollLeft + rail.clientWidth / 2;
    stages.forEach(stage => {
      const center = stage.offsetLeft + stage.offsetWidth / 2;
      const delta = viewportCenter - center;
      stage.querySelectorAll('[data-depth]').forEach(layer => {
        const depth = Number(layer.dataset.depth) || 0;
        layer.style.setProperty('--parallax', `${(delta * depth).toFixed(1)}px`);
      });
    });
  }

  function update() {
    ticking = false;
    setActive(nearestIndex());
    applyParallax();
  }

  function scheduleUpdate() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  }

  function scrollableInside(node) {
    let current = node instanceof Element ? node : null;
    while (current && current !== rail) {
      if (current.classList.contains('stage')) break;
      const style = getComputedStyle(current);
      const canScroll = /(auto|scroll)/.test(style.overflowY) && current.scrollHeight > current.clientHeight + 2;
      if (canScroll) return current;
      current = current.parentElement;
    }
    return null;
  }

  rail.addEventListener('scroll', scheduleUpdate, { passive: true });

  rail.addEventListener('wheel', event => {
    if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const stage = event.target instanceof Element ? event.target.closest('.stage') : null;
    const scroller = scrollableInside(event.target)
      || (stage && stage.scrollHeight > stage.clientHeight + 2 ? stage : null);
    if (scroller) {
      const atTop = scroller.scrollTop <= 0;
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      if ((event.deltaY < 0 && !atTop) || (event.deltaY > 0 && !atBottom)) return;
    }

    event.preventDefault();
    const direction = Math.sign(event.deltaY);
    if (!direction || wheelLocked) return;
    wheelLocked = true;
    goTo(active + direction);
    setTimeout(() => { wheelLocked = false; }, 600);
  }, { passive: false });

  // En celular el gesto vertical también avanza entre paneles, igual que la rueda en PC.
  // Si el panel tiene contenido propio para scrollear, primero se recorre ese contenido.
  let touchStartX = 0;
  let touchStartY = 0;
  let touchScroller = null;
  let touchAtTop = true;
  let touchAtBottom = true;
  let touchIgnored = false;

  rail.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) {
      touchIgnored = true;
      return;
    }
    touchIgnored = false;
    const touch = event.touches[0];
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;

    const stage = event.target instanceof Element ? event.target.closest('.stage') : null;
    touchScroller = scrollableInside(event.target);
    if (!touchScroller && stage && stage.scrollHeight > stage.clientHeight + 2) {
      touchScroller = stage;
    }
    if (touchScroller) {
      touchAtTop = touchScroller.scrollTop <= 0;
      touchAtBottom = touchScroller.scrollTop + touchScroller.clientHeight >= touchScroller.scrollHeight - 2;
    } else {
      touchAtTop = true;
      touchAtBottom = true;
    }
  }, { passive: true });

  rail.addEventListener('touchend', event => {
    if (touchIgnored || !event.changedTouches.length) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - touchStartX;
    const dy = touch.clientY - touchStartY;
    if (Math.abs(dy) < 46 || Math.abs(dy) < Math.abs(dx) * 1.25) return;
    const direction = dy < 0 ? 1 : -1;
    if (touchScroller) {
      const canScroll = direction > 0 ? !touchAtBottom : !touchAtTop;
      if (canScroll) return;
    }
    goTo(active + direction);
  }, { passive: true });

  rail.addEventListener('touchcancel', () => { touchIgnored = true; }, { passive: true });

  document.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || link.classList.contains('skip-link')) return;
    const id = link.getAttribute('href').slice(1);
    if (indexOf(id) < 0) return;
    event.preventDefault();
    goTo(id);
    history.replaceState(null, '', `#${id}`);
  });

  if (prev) prev.addEventListener('click', () => goTo(active - 1));
  if (next) next.addEventListener('click', () => goTo(active + 1));

  document.addEventListener('keydown', event => {
    if (document.querySelector('dialog[open]')) return;
    const app = document.getElementById('app');
    if (app && app.inert) return;
    const target = event.target;
    if (target instanceof Element && target.closest('a, input, textarea, select, button, [contenteditable="true"], .cal-day')) return;

    if (event.key === 'ArrowRight' || event.key === 'PageDown') {
      event.preventDefault();
      goTo(active + 1);
    } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      event.preventDefault();
      goTo(active - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      goTo(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      goTo(stages.length - 1);
    }
  });

  window.addEventListener('resize', () => {
    scheduleUpdate();
    goTo(active, { behavior: 'auto' });
  });

  new MutationObserver(() => {
    scheduleUpdate();
    if (!motionFull()) rail.classList.remove('is-scrolling');
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });

  const initial = indexOf(location.hash.slice(1));
  if (initial >= 0) goTo(initial, { behavior: 'auto' });
  setActive(active);
  applyParallax();
}
