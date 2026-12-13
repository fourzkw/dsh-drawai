'use strict';

const byId = id => document.getElementById(id);
const menu = document.querySelector('.menu');
menu.hidden = false;
function toggleMenu(open) {
  byId('links').classList.toggle('open', open);
  menu.setAttribute('aria-expanded', String(open));
}
menu.addEventListener('click', event => {
  const open = menu.getAttribute('aria-expanded') !== 'true';
  toggleMenu(open);
  if (open && event.detail === 0) byId('links').firstElementChild.focus();
});
byId('links').addEventListener('click', () => toggleMenu(false));
document.querySelector('nav').addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    toggleMenu(false);
    menu.focus();
  }
});
const notice = byId('notice');
let noticeTimer;
function announce(message) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  noticeTimer = setTimeout(() => { notice.textContent = ''; }, 4800);
}

// Only the browser demo is simulated. Download a native six-node canvas, with a
// fresh ID so two variations never share a timeline in the same workspace.
const demo = document.querySelector('.demo');
const offer = byId('offer');
const steps = [...demo.querySelectorAll('.steps button')];
const original = '第二杯半价';
const example = offer.value;
let edited = example;
function setStep(index) {
  demo.dataset.step = String(index);
  if (!offer.readOnly) edited = offer.value.trim() || example;
  offer.readOnly = index !== 1;
  offer.value = index === 0 ? original : edited;
  byId('hint').textContent = steps[index].dataset.hint;
  steps.forEach((button, i) => button.setAttribute('aria-pressed', i === index));
}
steps.forEach((button, i) => button.addEventListener('click', () => {
  setStep(i);
  if (i === 1) { offer.focus(); offer.select(); }
}));
demo.querySelector('.steps').hidden = false;
offer.addEventListener('focus', () => { if (!offer.readOnly) offer.select(); });
offer.addEventListener('blur', () => { if (!offer.value.trim()) offer.value = example; });
offer.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing && !offer.readOnly) {
    setStep(2);
    steps[2].focus();
  }
});

byId('download').hidden = false;
byId('download').addEventListener('click', () => {
  const project = JSON.parse(byId('project').textContent);
  project.id = crypto.randomUUID();
  const node = project.pages[0].doc.nodes.find(n => n.id === 'offer');
  node.label = offer.value.trim() || example;
  node.style += demo.dataset.step === '2'
    ? 'fontSize=54;fontColor=#ac401a;fontStyle=1;'
    : 'fontSize=44;fontColor=#243f32;fontStyle=0;';
  const url = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '山野咖啡.drawai';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  announce(notice.dataset.saved);
});

// Keep the real links usable when JavaScript is disabled or opened in a new tab.
const movie = byId('movie');
const shot = document.querySelector('.shot');
const caption = document.querySelector('figcaption');
const tourNote = caption.textContent;
const choices = [...document.querySelectorAll('.choices a')];
function showView(view) {
  const video = view === choices[0];
  choices.forEach(link => link.setAttribute('aria-current', link === view));
  if (!video) {
    movie.pause();
    shot.href = view.href;
    shot.firstElementChild.src = view.href;
    shot.firstElementChild.alt = view.querySelector('strong').textContent;
  }
  movie.hidden = !video;
  shot.hidden = video;
  caption.textContent = video ? tourNote : view.querySelector('span').textContent;
  caption.classList.toggle('mobile-caption', !video);
}
for (const view of choices) {
  view.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    showView(view);
  });
}
document.querySelector('.watch').addEventListener('click', () => {
  showView(choices[0]);
  movie.play().catch(() => { /* Native controls remain available. */ });
});

// Load a small muted clip only on hover. Touch and keyboard users can open
// the full film and prompt together in the existing style library.
const allowPreview = matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)');
for (const item of document.querySelectorAll('.film')) {
  item.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'mouse' || !allowPreview.matches || navigator.connection?.saveData) return;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.loop = true;
    video.setAttribute('aria-hidden', 'true');
    video.src = item.dataset.preview;
    item.querySelector('time').before(video);
    video.play().catch(() => video.remove());
  });
  item.addEventListener('pointerleave', () => {
    const video = item.querySelector('video');
    if (!video) return;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  });
}

const profiles = document.querySelector('.profiles');
const commands = document.querySelectorAll('.command');
profiles.hidden = false;
commands[1].hidden = true;
profiles.querySelectorAll('button').forEach((button, index, all) => {
  button.addEventListener('click', () => {
    all.forEach((tab, i) => {
      tab.setAttribute('aria-pressed', i === index);
      commands[i].hidden = i !== index;
    });
  });
});
for (const button of document.querySelectorAll('[data-copy]')) {
  button.hidden = false;
  button.addEventListener('click', async () => {
    const block = byId(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(block.textContent.trim());
      announce(notice.dataset.copied);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(block);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      announce(notice.dataset.failed);
    }
  });
}
