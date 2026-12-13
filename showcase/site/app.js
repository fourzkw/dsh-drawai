(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const sections = $$('.style');
  const indexItems = $$('.index-item');
  const bySlug = new Map(sections.map((section) => [section.id, section]));
  const search = $('#search');
  const searchStatus = $('#search-status');
  const now = $('#now');
  const toastEl = $('#toast');
  let toastTimer = 0;

  const TABS = new Set(['prompt', 'brief']);

  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove('is-visible'), 1600);
  }

  async function copyText(text, message = '已复制') {
    const value = String(text ?? '');
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      area.remove();
    }
    toast(message);
  }

  /* ---------- tabs + deep links ---------- */

  function parseHash() {
    const raw = window.location.hash.replace(/^#/, '');
    if (!raw) return null;
    let decoded = raw;
    try { decoded = decodeURIComponent(raw); } catch { /* keep raw */ }

    const colon = decoded.indexOf(':');
    if (colon === -1) return { slug: decoded, tab: 'prompt', path: null };

    const slug = decoded.slice(0, colon);
    const rest = decoded.slice(colon + 1);
    if (TABS.has(rest)) return { slug, tab: rest, path: null };
    return { slug, tab: 'prompt', path: null };
  }

  function setHash(section, tab) {
    let next = '#' + section.id;
    if (tab !== 'prompt') next += ':' + tab;
    if (window.location.hash !== next) {
      history.replaceState(null, '', next);
    }
  }

  function openTab(section, tab, updateHash = true) {
    if (!TABS.has(tab)) tab = 'prompt';
    const buttons = $$('.tab', section);
    const panes = $$('.pane', section);
    if (!buttons.some((button) => button.dataset.tab === tab)) {
      tab = buttons[0]?.dataset.tab || tab;
    }

    buttons.forEach((button) => {
      const active = button.dataset.tab === tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });

    panes.forEach((pane) => {
      const active = pane.dataset.pane === tab;
      pane.classList.toggle('is-active', active);
      pane.hidden = !active;
    });

    if (updateHash) setHash(section, tab);
  }

  function applyHash(scroll) {
    const state = parseHash();
    if (!state) return;
    const section = bySlug.get(state.slug);
    if (!section) return;

    if (section.hidden) {
      if (search) search.value = '';
      applySearch();
    }

    openTab(section, state.tab, false);
    // 官网的「查看提示词」链接直达正文。普通风格链接仍从样片开始。
    const prompt = window.location.hash.endsWith(':prompt') && $('.prompt-fold', section);
    if (prompt) prompt.open = true;
    if (scroll || prompt) {
      window.requestAnimationFrame(() => {
        const target = prompt ? $('.prompt-wrap', section) : section;
        target.scrollIntoView({ behavior: 'auto', block: 'start' });
      });
    }
  }

  function initTabs() {
    $$('.tabs').forEach((tablist) => {
      const section = tablist.closest('.style');
      if (!section) return;
      const buttons = $$('.tab', tablist);

      buttons.forEach((button, index) => {
        button.addEventListener('click', () => openTab(section, button.dataset.tab));
        button.addEventListener('keydown', (event) => {
          const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
          if (!delta) return;
          event.preventDefault();
          const target = buttons[(index + delta + buttons.length) % buttons.length];
          target.focus();
          target.click();
        });
      });
    });
  }

  /* ---------- search ---------- */

  function applySearch() {
    if (!search) return;
    const query = search.value.trim().toLowerCase();
    let shown = 0;

    sections.forEach((section) => {
      const match = !query || (section.dataset.search || '').includes(query);
      section.hidden = !match;
      if (match) shown += 1;
    });

    indexItems.forEach((item) => {
      const section = bySlug.get(item.dataset.slug);
      item.hidden = !section || section.hidden;
    });

    if (searchStatus) {
      searchStatus.hidden = !query;
      searchStatus.textContent = query
        ? `显示 ${shown} / ${sections.length} 种风格 · Esc 清空`
        : '';
    }
  }

  function initSearch() {
    if (!search) return;
    search.addEventListener('input', applySearch);
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        search.value = '';
        applySearch();
        search.blur();
      }
      if (event.key === 'Enter') {
        const first = sections.find((section) => !section.hidden);
        if (first) first.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
      }
    });

    document.addEventListener('keydown', (event) => {
      const tag = document.activeElement?.tagName || '';
      if (event.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) {
        event.preventDefault();
        search.focus();
        search.select();
      }
    });
  }

  /* ---------- scrollspy + video ---------- */

  function setActive(section) {
    indexItems.forEach((item) => item.classList.toggle('is-active', item.dataset.slug === section.id));
    if (!now) return;
    const number = $('.style-num', section)?.textContent.trim() || '';
    const title = $('h2', section)?.textContent.trim() || '';
    now.textContent = (number ? number + ' · ' : '') + title;
  }

  function initScrollspy() {
    if (!('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          setActive(entry.target);
        } else {
          $$('video', entry.target).forEach((video) => video.pause());
        }
      });
    }, { rootMargin: '-18% 0px -66% 0px', threshold: 0 });

    sections.forEach((section) => observer.observe(section));
  }

  function initVideos() {
    document.addEventListener('play', (event) => {
      const video = event.target;
      if (!(video instanceof HTMLVideoElement)) return;
      $$('video').forEach((other) => {
        if (other !== video) other.pause();
      });
    }, true);
  }

  /* ---------- copy + template ---------- */

  function templateValue() {
    const node = $('#template-text');
    return node ? node.textContent : '';
  }

  function fillTemplate(button) {
    const base = templateValue();
    if (!base) return '';

    const slots = [
      ['风格', button.dataset.fillStyle],
      ['画幅与帧率', button.dataset.fillSpec],
      ['时长', button.dataset.fillDuration],
    ];

    return slots.reduce((text, [label, value]) => {
      if (!value) return text;
      const pattern = new RegExp(`^(-\\s*${label}\\s*[：:]\\s*).*$`, 'm');
      return text.replace(pattern, `$1${value}`);
    }, base);
  }

  function initTemplate() {
    const view = $('[data-doc]');
    const toggle = $('[data-expand]');
    if (!view || !toggle) return;

    const label = $('span', toggle);
    const sync = (open) => {
      view.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (label) label.textContent = open ? '收起' : '展开全文';
    };

    toggle.addEventListener('click', () => sync(!view.classList.contains('is-open')));
  }

  function initCopy() {
    document.addEventListener('click', (event) => {
      const fillButton = event.target.closest('[data-copy-fill]');
      if (fillButton) {
        const target = document.getElementById('template-fill');
        if (target) copyText(target.textContent, '已复制填空段');
        return;
      }

      const presetButton = event.target.closest('[data-template-style]');
      if (presetButton) {
        const text = fillTemplate(presetButton);
        if (text) copyText(text, '已复制模板，请填写自己的主题');
        return;
      }

      const copyButton = event.target.closest('[data-copy]');
      if (copyButton) {
        const target = document.getElementById(copyButton.dataset.copy);
        if (target) copyText(target._raw ?? target.textContent);
        return;
      }

      const swatch = event.target.closest('.swatch[data-hex]');
      if (swatch) copyText(swatch.dataset.hex);
    });
  }

  /* ---------- boot ---------- */

  initTabs();
  initSearch();
  initScrollspy();
  initVideos();
  initTemplate();
  initCopy();

  applyHash(true);
  window.addEventListener('hashchange', () => applyHash(false));
})();
