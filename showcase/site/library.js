'use strict';

(() => {
  const { one, all, copy, announce } = site;
  const sections = new Map(all('.style').map(section => [section.id, section]));
  const cards = all('.index-item');
  const gallery = one('#browse');
  const screening = one('#screening');
  const search = one('#search');
  const savedButton = one('#favorites');
  const groups = all('.filters button');
  let group = '';
  let savedOnly = false;
  let selected;
  let lastTile;
  const title = document.title;

  // The featured reel is manual, and never starts playback by itself.
  const features = all('.feature');
  let slide = 0;
  function feature(index) {
    slide = (index + features.length) % features.length;
    features.forEach((el, i) => { el.hidden = i !== slide; });
    one('#position').textContent = String(slide + 1).padStart(2, '0') + ' / ' + String(features.length).padStart(2, '0');
  }
  if (features.length) feature(0);
  one('.reel-nav').hidden = features.length < 2;
  all('[data-step]').forEach(button => button.addEventListener('click', () => feature(slide + Number(button.dataset.step))));

  // Reuse only one muted preview. Do not fetch MP4s on touch or reduced-motion displays.
  const preview = document.createElement('video');
  preview.loop = preview.muted = preview.playsInline = true;
  preview.setAttribute('aria-hidden', 'true');
  const hover = matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)');
  let delay;
  function stopPreview() {
    clearTimeout(delay);
    if (!preview.parentNode) return;
    preview.pause();
    preview.remove();
    preview.removeAttribute('src');
    preview.load();
  }
  for (const card of cards) {
    card.addEventListener('pointerenter', event => {
      if (!hover.matches || event.pointerType === 'touch' || !card.dataset.preview || navigator.connection?.saveData) return;
      clearTimeout(delay);
      delay = setTimeout(() => {
        if (!card.matches(':hover') || gallery.hidden) return;
        preview.src = card.dataset.preview;
        one('.still', card).append(preview);
        preview.play().catch(() => { if (card.contains(preview)) stopPreview(); });
      }, 250);
    });
    card.addEventListener('pointerleave', stopPreview);
  }
  document.addEventListener('visibilitychange', stopPreview);

  const key = 'drawai.gallery.bookmarks';
  let saved = new Set();
  try {
    saved = new Set(JSON.parse(localStorage.getItem(key) || '[]').filter(id => sections.has(id)));
  } catch { /* In-memory bookmarks also work in private mode. */ }
  function filter() {
    stopPreview();
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    let count = 0;
    for (const card of cards) {
      const slug = card.dataset.slug;
      const tile = card.closest('.tile');
      tile.hidden = (savedOnly && !saved.has(slug)) || (group && tile.dataset.group !== group)
        || !terms.every(term => sections.get(slug).dataset.search.includes(term));
      if (!tile.hidden) count++;
    }
    groups.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.group === group)));
    savedButton.setAttribute('aria-pressed', String(savedOnly));
    one('#search-status').textContent = '显示 ' + count + ' 支样片';
    one('.no-results').hidden = count > 0;
    one('.no-results p').textContent = savedOnly && !saved.size
      ? '还没有收藏。点样片下方的书签，即可在这里找到它。'
      : '没有匹配的样片。试试「像素」「水墨」或「竖屏」。';
  }
  for (const card of cards) {
    const { slug } = card.dataset;
    const button = one('.bookmark', card.parentElement);
    button.hidden = false;
    button.setAttribute('aria-pressed', String(saved.has(slug)));
    button.addEventListener('click', () => {
      if (saved.has(slug)) saved.delete(slug);
      else saved.add(slug);
      button.setAttribute('aria-pressed', String(saved.has(slug)));
      try {
        localStorage.setItem(key, JSON.stringify([...saved]));
        announce(saved.has(slug) ? '已在本机收藏' : '已取消收藏');
      } catch { announce('浏览器限制本地存储，收藏仅在当前页面有效'); }
      filter();
    });
  }
  one('.filter-bar').hidden = false;
  groups.forEach(button => button.addEventListener('click', () => {
    group = button.dataset.group;
    filter();
  }));
  savedButton.addEventListener('click', () => {
    savedOnly = !savedOnly;
    filter();
  });
  one('.no-results button').addEventListener('click', () => {
    group = search.value = '';
    savedOnly = false;
    filter();
    groups[0].focus();
  });
  search.addEventListener('input', filter);
  search.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      search.value = '';
      filter();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      cards.find(card => !card.parentElement.hidden)?.click();
    }
  });
  document.addEventListener('find-in-page', () => {
    if (selected) navigate('#index');
    search.focus();
    search.select();
    one('#index').scrollIntoView();
  });
  filter();

  // Fill only the seven lines from the original brief. Never treat user input
  // as HTML, a regular expression or a replacement string.
  const full = one('#template-text');
  const fill = one('#template-fill');
  const original = full.textContent;
  const block = fill.textContent;
  const fields = all('[data-slot]');
  const select = one('.slots select');
  const presets = new Map(all('[data-template-style]').map(el => [el.dataset.templateStyle, el.dataset]));
  function render(values, source = original) {
    return source.replace(/^- ([^：\n]+)：(?:\n  )?\[[^\n]+\]$/gm, (line, key) =>
      values[key] ? '- ' + key + '：' + values[key] : line);
  }
  function preset(slug) {
    const data = presets.get(slug);
    if (!data) return {};
    return { '风格': data.fillStyle, '画幅与帧率': data.fillSpec, '时长': data.fillDuration };
  }
  function refresh() {
    const values = Object.fromEntries(fields.map(el => [el.dataset.slot, el.value.trim()]));
    values['风格'] = preset(select.value)['风格'];
    full.textContent = render(values);
    fill.textContent = render(values, block);
  }
  function setStyle(slug) {
    select.value = slug;
    const defaults = preset(slug);
    for (const el of fields) {
      if (['时长', '画幅与帧率'].includes(el.dataset.slot)) el.value = defaults[el.dataset.slot] || '';
    }
    refresh();
  }
  one('.slots').hidden = false;
  select.addEventListener('change', () => setStyle(select.value));
  fields.forEach(el => el.addEventListener('input', refresh));
  one('[data-reset]').addEventListener('click', () => {
    fields.forEach(el => { el.value = ''; });
    refresh();
    select.focus();
  });
  one('[data-expand]').addEventListener('click', event => {
    const open = one('[data-doc]').classList.toggle('is-open');
    event.currentTarget.setAttribute('aria-expanded', String(open));
    event.currentTarget.textContent = open ? '收起全文' : '展开全文';
    if (!open) one('#template').scrollIntoView();
  });

  function showTab(section, name) {
    if (!one('[data-tab="' + name + '"]', section)) name = one('.tab', section).dataset.tab;
    all('.tab', section).forEach(button => {
      const on = button.dataset.tab === name;
      button.setAttribute('aria-selected', String(on));
      button.classList.toggle('is-active', on);
      button.tabIndex = on ? 0 : -1;
    });
    all('.pane', section).forEach(el => {
      el.hidden = el.dataset.pane !== name;
      el.classList.toggle('is-active', !el.hidden);
    });
  }
  function route(play = false) {
    const [slug, part] = location.hash.slice(1).split(':');
    const section = sections.get(slug);
    const previous = selected;
    stopPreview();
    if (previous !== section && previous) one('video', previous)?.pause();
    selected = section;
    gallery.hidden = one('#studio').hidden = Boolean(section);
    screening.hidden = !section;
    document.title = section ? one('h2', section).textContent + ' · ' + title : title;
    if (!section) {
      if (slug === 'start') one('.setup').open = true;
      const target = document.getElementById(slug);
      if (previous && history.state?.galleryY != null) window.scrollTo(0, history.state.galleryY);
      else if (target && !screening.contains(target)) target.scrollIntoView();
      else if (previous) window.scrollTo(0, history.state?.galleryY || 0);
      return;
    }
    sections.forEach(el => { el.hidden = el !== section; });
    const items = cards.filter(card => !card.parentElement.hidden).map(card => card.dataset.slug);
    const ids = items.includes(slug) ? items : [...sections.keys()];
    const index = ids.indexOf(slug);
    one('.screen-nav').hidden = false;
    one('[data-return-film]').textContent = one('h2', section).textContent + ' ↑';
    one('#now').textContent = (index + 1) + ' / ' + ids.length;
    one('.prev').href = '#' + ids[(index + ids.length - 1) % ids.length];
    one('.next').href = '#' + ids[(index + 1) % ids.length];
    one('.prev').hidden = one('.next').hidden = ids.length < 2;
    showTab(section, part === 'brief' ? 'brief' : 'prompt');
    const fold = one('.prompt-fold', section);
    if (fold) fold.open = part === 'prompt';
    one('h2', section).focus({ preventScroll: true });
    if (part === 'prompt' || part === 'brief') one('.tabs', section).scrollIntoView();
    else window.scrollTo(0, 0);
    if (play) one('video', section)?.play().catch(() => announce('请使用播放器开始播放'));
  }
  function navigate(hash, play) {
    if (!selected) history.replaceState({ galleryY: scrollY }, '', location.href);
    if (hash !== location.hash) history.pushState(null, '', hash);
    route(play);
  }
  document.addEventListener('click', event => {
    const target = event.target.closest('a,button');
    if (!target || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const { dataset } = target;
    if (target.matches('a[href^="#"]')) {
      event.preventDefault();
      if (dataset.edit) setStyle(dataset.edit);
      if (!selected) lastTile = target.matches('.index-item') ? target : null;
      navigate(target.hash, target.hasAttribute('data-screen'));
      if (target.matches('.return') && lastTile) {
        lastTile.scrollIntoView({ block: 'nearest' });
        lastTile.focus({ preventScroll: true });
      }
    } else if (target.hasAttribute('data-return-film')) {
      navigate('#' + selected.id);
    } else if (dataset.tab) {
      showTab(selected, dataset.tab);
      history.replaceState(null, '', '#' + selected.id + ':' + dataset.tab);
    } else if (dataset.hex) copy(dataset.hex, '已复制 ' + dataset.hex);
    else if (dataset.templateStyle) copy(render(preset(dataset.templateStyle)), '已复制风格模板，粘贴后填入你的主题');
    else if (target.hasAttribute('data-copy-fill')) copy(fill.textContent, '已复制填空段');
    else if (target.hasAttribute('data-share')) copy(location.href, '已复制样片链接');
  });
  screening.addEventListener('keydown', event => {
    if (!event.target.matches('.tab')) return;
    const buttons = all('.tab', selected);
    const i = buttons.indexOf(event.target);
    const offsets = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: buttons.length - 1 };
    if (!(event.key in offsets)) return;
    event.preventDefault();
    const next = buttons.at(offsets[event.key] % buttons.length);
    next.focus();
    next.click();
  });
  window.addEventListener('hashchange', () => route());
  route();
})();
