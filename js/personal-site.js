(function () {
  'use strict';
  var root = document.documentElement;
  var english = root.lang === 'en';
  var themeButton = document.getElementById('theme-toggle');
  var colorPreference = window.matchMedia('(prefers-color-scheme: dark)');
  var motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  var savedTheme = null;
  try { savedTheme = localStorage.getItem('yuchen-theme'); } catch (_) {}

  function applyTheme(theme) {
    root.dataset.theme = theme;
    if (!themeButton) return;
    var label = theme === 'dark'
      ? (english ? 'Switch to light theme' : '切换浅色主题')
      : (english ? 'Switch to dark theme' : '切换深色主题');
    themeButton.setAttribute('aria-label', label);
    themeButton.title = label;
  }
  applyTheme(savedTheme === 'dark' || savedTheme === 'light' ? savedTheme : (colorPreference.matches ? 'dark' : 'light'));
  if (themeButton) themeButton.addEventListener('click', function () {
    savedTheme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(savedTheme);
    try { localStorage.setItem('yuchen-theme', savedTheme); } catch (_) {}
  });
  colorPreference.addEventListener('change', function (event) {
    if (!savedTheme) applyTheme(event.matches ? 'dark' : 'light');
  });

  function syncLanguageAnchors() {
    document.querySelectorAll('.language-switch a').forEach(function (anchor) {
      var destination = new URL(anchor.href);
      destination.hash = window.location.hash;
      anchor.href = destination.href;
    });
  }
  window.addEventListener('hashchange', syncLanguageAnchors);
  syncLanguageAnchors();

  var backTop = document.getElementById('back-top');
  var scrollFrame = 0;
  function updateScroll() {
    scrollFrame = 0;
    var available = root.scrollHeight - window.innerHeight;
    root.style.setProperty('--progress', (available > 0 ? Math.min(100, window.scrollY / available * 100) : 0) + '%');
    if (backTop) backTop.classList.toggle('is-visible', window.scrollY > 600);
  }
  function scheduleScroll() {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll);
  }
  window.addEventListener('scroll', scheduleScroll, { passive: true });
  window.addEventListener('resize', scheduleScroll);
  window.addEventListener('load', updateScroll);
  updateScroll();
  if (backTop) backTop.addEventListener('click', function () {
    window.scrollTo({ top: 0, behavior: motionPreference.matches ? 'auto' : 'smooth' });
    document.getElementById('main').focus({ preventScroll: true });
  });

  var revealObserver;
  function revealAll() {
    document.querySelectorAll('.reveal-pending').forEach(function (el) { el.classList.remove('reveal-pending'); });
    if (revealObserver) revealObserver.disconnect();
  }
  if (!motionPreference.matches && 'IntersectionObserver' in window) {
    revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.remove('reveal-pending');
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.04 });
    document.querySelectorAll('[data-reveal]').forEach(function (el) {
      if (el.getBoundingClientRect().top > window.innerHeight) el.classList.add('reveal-pending');
      revealObserver.observe(el);
    });
    document.addEventListener('focusin', function (event) {
      var section = event.target.closest('[data-reveal]');
      if (section) section.classList.remove('reveal-pending');
    });
    motionPreference.addEventListener('change', function (event) { if (event.matches) revealAll(); });
    window.addEventListener('beforeprint', revealAll);
  }

  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches && !motionPreference.matches) {
    document.querySelectorAll('[data-spotlight]').forEach(function (card) {
      card.addEventListener('pointermove', function (event) {
        if (motionPreference.matches) return;
        var box = card.getBoundingClientRect();
        card.style.setProperty('--pointer-x', (event.clientX - box.left) + 'px');
        card.style.setProperty('--pointer-y', (event.clientY - box.top) + 'px');
      }, { passive: true });
    });
  }

  var imageDialog = document.getElementById('image-dialog');
  var image = document.getElementById('expanded-image');
  var imageCaption = document.getElementById('image-caption');
  var imageOpener;
  if (imageDialog && image && imageCaption) {
    document.querySelectorAll('[data-image]').forEach(function (button) {
      button.addEventListener('click', function () {
        if (typeof imageDialog.showModal !== 'function') {
          window.open(button.dataset.image, '_blank', 'noopener');
          return;
        }
        imageOpener = button;
        image.src = button.dataset.image;
        image.alt = button.dataset.caption || '';
        imageCaption.textContent = button.dataset.caption || '';
        imageDialog.showModal();
      });
    });
    document.getElementById('close-image').addEventListener('click', function () { imageDialog.close(); });
    imageDialog.addEventListener('click', function (event) {
      if (event.target !== imageDialog) return;
      var box = imageDialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) imageDialog.close();
    });
    imageDialog.addEventListener('close', function () {
      image.removeAttribute('src');
      if (imageOpener) imageOpener.focus({ preventScroll: true });
    });
  }
})();
