'use strict';

// Shared controls. Keep real links and readable content when scripts are disabled.
const site = (() => {
  const one = (selector, root = document) => root.querySelector(selector);
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const toast = one('#toast');
  let timer;
  function announce(message) {
    clearTimeout(timer);
    toast.textContent = message;
    timer = setTimeout(() => { toast.textContent = ''; }, 2800);
  }
  async function copy(value, message = '已复制') {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const previous = document.activeElement;
      const field = document.createElement('textarea');
      field.className = 'clipboard';
      field.value = value;
      field.readOnly = true;
      document.body.append(field);
      field.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch { /* Clipboard unavailable. */ }
      field.remove();
      previous.focus({ preventScroll: true });
      if (!copied) return announce('复制失败，请选中文字后手动复制');
    }
    announce(message);
  }
  const menu = one('.menu');
  const links = one('.nav-links');
  menu.hidden = false;
  function nav(open) {
    menu.setAttribute('aria-expanded', String(open));
    links.classList.toggle('open', open);
  }
  document.addEventListener('click', event => {
    if (event.target.closest('.menu')) nav(!links.classList.contains('open'));
    else nav(false);
    const trigger = event.target.closest('[data-copy]');
    if (trigger) copy(document.getElementById(trigger.dataset.copy).textContent);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && links.classList.contains('open')) {
      nav(false);
      menu.focus();
    }
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey ||
        event.target.closest('input,textarea,select,[contenteditable],dialog')) return;
    event.preventDefault();
    nav(false);
    document.dispatchEvent(new Event('find-in-page'));
  });
  document.addEventListener('play', event => {
    if (event.target.tagName !== 'VIDEO') return;
    all('video').forEach(video => { if (video !== event.target) video.pause(); });
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) all('video').forEach(video => video.pause());
  });
  return { one, all, copy, announce };
})();
