'use strict';

(() => {
  const { one, all, copy, announce } = site;
  const toc = one('.guide-toc');
  const aside = one('.guide-aside');
  const bar = one('.guide-bar');
  const toggle = one('button', bar);
  const search = one('#search');
  const results = one('#results');
  const narrow = matchMedia('(max-width: 900px)');
  const links = new Map(all('.guide-toc-list a').map(el => [el.hash.slice(1), el]));
  const headings = [...links.keys()].map(id => document.getElementById(id));
  const chapters = all('.guide-chapter');
  const progress = one('.guide-progress');
  const toTop = one('.to-top');
  let active;

  function toggleList(button, show) {
    button.setAttribute('aria-expanded', String(show));
    document.getElementById(button.getAttribute('aria-controls')).hidden = !show;
  }
  all('.guide-toc-item button').forEach((button, index) => {
    button.hidden = false;
    toggleList(button, index === 0);
    button.addEventListener('click', () => toggleList(button, button.getAttribute('aria-expanded') !== 'true'));
  });
  function setCurrent(el) {
    if (!el || active === el) return;
    const chapter = el.closest('.guide-chapter');
    links.get(active?.id)?.removeAttribute('aria-current');
    const current = links.get(el.id);
    current.setAttribute('aria-current', 'location');
    const group = current.closest('li.guide-toc-item');
    if (active?.closest('.guide-chapter') !== chapter) {
      all('.guide-toc-item').forEach(item => {
        item.classList.toggle('current', item === group);
        const disclosure = one('button', item);
        if (disclosure) toggleList(disclosure, item === group);
      });
    }
    active = el;
    one('span', toggle).textContent = one('.guide-toc-chapter', group).lastChild.textContent;
    if (!narrow.matches && !toc.matches(':hover') && !toc.hidden) {
      const panel = one('#guide-panel');
      const box = current.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      if (box.top < bounds.top + 64 || box.bottom > bounds.bottom - 10) {
        panel.scrollTop += box.top - bounds.top - bounds.height / 2;
      }
    }
  }
  function sync() {
    const offset = aside.getBoundingClientRect().top + (narrow.matches ? bar.offsetHeight : 0) + 27;
    let current = headings[0];
    for (const el of headings) {
      if (el.getBoundingClientRect().top > offset) break;
      current = el;
    }
    const max = document.documentElement.scrollHeight - innerHeight;
    setCurrent(scrollY >= max - 1 ? headings.at(-1) : current);
    progress.style.transform = 'scaleX(' + Math.min(1, scrollY / Math.max(1, max)) + ')';
    toTop.hidden = scrollY < innerHeight;
  }
  let frame;
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; sync(); });
  }
  function openPanel(show) {
    aside.classList.toggle('open', show && narrow.matches);
    toggle.setAttribute('aria-expanded', String(show && narrow.matches));
  }
  bar.hidden = false;
  toggle.addEventListener('click', () => openPanel(!aside.classList.contains('open')));
  function find() {
    openPanel(true);
    search.focus();
    search.select();
  }
  one('button:last-child', bar).addEventListener('click', find);
  document.addEventListener('find-in-page', find);
  document.addEventListener('click', event => {
    if (!aside.contains(event.target) || event.target.closest('a')) openPanel(false);
  });
  narrow.addEventListener('change', () => { openPanel(false); schedule(); });

  // Use the actual guide text as the index. Individual answers and closed
  // installation instructions remain searchable even before being expanded.
  const entries = [];
  const clean = s => s.replace(/\s+/g, ' ').trim();
  for (const chapter of chapters) {
    let item;
    for (const el of chapter.children) {
      if (el.matches('h3,.guide-faq')) {
        const anchor = el.matches('h3') ? el : one('summary', el);
        item = { id: anchor.id, title: clean(anchor.textContent), body: '', chapter };
        entries.push(item);
      } else if (item) {
        item.body += ' ' + clean(el.textContent);
      }
      if (el.matches('.guide-faq')) item.body = clean(one('.md', el).textContent);
    }
  }
  search.parentElement.hidden = false;
  const output = one('div', results);
  function filter() {
    const value = search.value.trim().toLowerCase();
    output.replaceChildren();
    results.hidden = !value;
    toc.hidden = Boolean(value);
    if (!value) return;
    const terms = value.split(/\s+/);
    const list = entries.filter(item => {
      const text = (item.title + ' ' + item.body + ' ' + one('h2', item.chapter).textContent).toLowerCase();
      return terms.every(term => text.includes(term));
    });
    const rank = item => item.title.toLowerCase().includes(terms[0]) ? 0 : 1;
    list.sort((a, b) => rank(a) - rank(b));
    one('p', results).textContent = list.length ? '找到 ' + list.length + ' 个结果' : '没有结果，试试「剪映」或「安装」';
    for (const { id, title, body } of list) {
      const pos = body.toLowerCase().indexOf(terms[0]);
      const start = Math.max(0, pos - 16);
      const link = document.createElement('a');
      link.href = '#' + id;
      link.textContent = title;
      const excerpt = document.createElement('small');
      excerpt.textContent = (start ? '…' : '') + body.slice(start, start + 56).trim() + (body.length > start + 56 ? '…' : '');
      link.append(excerpt);
      output.append(link);
    }
  }
  search.addEventListener('input', filter);
  function reset() {
    search.value = '';
    filter();
  }
  search.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      // Focus moves to a summary for FAQ results. Do not let the same Enter
      // immediately toggle the newly expanded answer closed.
      event.preventDefault();
      one('a', results)?.click();
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      one('a', results)?.focus();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (search.value) { reset(); search.focus(); }
    else if (aside.classList.contains('open')) { openPanel(false); toggle.focus(); }
  });

  function reveal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    const fold = el.closest('details');
    if (fold) fold.open = true;
    el.scrollIntoView();
    schedule();
  }
  output.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const id = link.hash.slice(1);
    const extra = document.querySelector('.advanced');
    if (id === 'ch-1-2' && extra.textContent.toLowerCase().includes(search.value.trim().toLowerCase())) extra.open = true;
    reset();
    openPanel(false);
    if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    reveal(id);
    const destination = document.getElementById(id);
    if (!destination.matches('summary')) destination.tabIndex = -1;
    destination.focus({ preventScroll: true });
  });
  for (const heading of headings) {
    const node = heading.matches('h3') ? heading : one('h2', heading);
    const button = document.createElement('button');
    button.className = 'permalink';
    button.type = 'button';
    button.textContent = '#';
    button.setAttribute('aria-label', '复制章节链接 ' + node.textContent);
    button.addEventListener('click', () => copy(new URL('#' + heading.id, location.href).href, '已复制章节链接'));
    node.append(button);
  }
  const download = one('#download');
  download.hidden = false;
  download.addEventListener('click', () => {
    downloadPoster('第二杯半价');
    announce('请将下载的工程放进当前会话的工作区');
  });

  const dialog = one('#zoom');
  const image = one('img', dialog);
  if (dialog.showModal) {
    for (const link of all('.guide-figure-zoom')) {
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        image.src = one('a', dialog).href = link.href;
        image.alt = one('img', link).alt;
        dialog.showModal();
      });
    }
    dialog.addEventListener('click', event => {
      if (event.target === dialog || event.target.closest('button')) dialog.close();
    });
  }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  window.addEventListener('hashchange', () => reveal(location.hash.slice(1)));
  if (location.hash) reveal(location.hash.slice(1));
  sync();
})();
