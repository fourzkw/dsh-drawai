#!/usr/bin/env node
// Assemble the same Pages tree for local preview, CI and deployment.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { styleWithSvgMarkup } from '../src/style-kernel.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const showcase = join(root, 'showcase');
const home = join(showcase, 'home');
const out = join(root, '.tmp', 'drawai-pages');
const read = file => readFileSync(join(home, file), 'utf8');
const template = read('template.html');
const copy = JSON.parse(read('copy.json'));
const films = JSON.parse(readFileSync(join(showcase, 'media/manifest.json'), 'utf8')).films;
const library = (process.env.SHOWCASE_URL?.trim() || 'https://fourzkw.github.io/dsh-drawai/styles/').replace(/\/+$/, '') + '/';
const site = new URL('../', library).href;
const featured = [
  ['03-isometric', '海上咖啡馆', 'Coast Café'],
  ['05-cel-boil', '猫爪下的红线', 'The Red Yarn'],
  ['20-pixel', '屋顶追星记', 'Rooftop Stargazer'],
  ['23-ink-wash', '雨过荷香', 'After the Rain'],
  ['06-collage', '周末散步提案', 'A Weekend Walk'],
  ['22-hud', '赛博 HUD', 'Target Acquired'],
];

mkdirSync(join(out, 'en'), { recursive: true });
mkdirSync(join(out, 'previews'), { recursive: true });
for (const file of ['index.html', 'site', 'media', 'native', 'guide/index.html', 'guide/media', 'guide/content.md', 'THIRD_PARTY_NOTICES.md']) {
  cpSync(join(showcase, file), join(out, 'styles', file), { recursive: true });
}
for (const file of ['home.css', 'home.js', 'mountains.svg', 'cover.jpg', 'tour.jpg', 'tour.mp4', 'tour.en.vtt']) {
  cpSync(join(home, file), join(out, file));
}
for (const [slug] of featured) {
  cpSync(join(root, 'src/creator-previews', slug + '.mp4'), join(out, 'previews', slug + '.mp4'));
}

// Mirror the recorded poster. Embed the illustration in the document, so the
// download can be opened in a different workspace without a media directory.
const label = (id, text, y, h, size, bold = false) => ({
  id, label: text, x: 72, y, w: 456, h,
  style: 'text=1;html=0;fillColor=none;strokeColor=none;align=center;verticalAlign=middle;fontFamily=Microsoft YaHei;'
    + (size ? 'fontSize=' + size + ';fontColor=#243f32;fontStyle=' + Number(bold) + ';' : ''),
});
const nodes = [
  { id: 'paper', label: '', x: 60, y: 35, w: 480, h: 640, style: 'rounded=0;fillColor=#fbf1da;strokeColor=none;' },
  label('shop', '山野咖啡', 77, 96, 64, true),
  label('brand', 'M O U N T A I N   C O F F E E', 173, 40, 18, true),
  { id: 'landscape', label: '', x: 60, y: 227, w: 480, h: 248, style: styleWithSvgMarkup('', read('mountains.svg').trim()) },
  label('date', '周六开业', 485, 50, 28),
  label('offer', '第二杯半价', 545, 88),
];
const project = {
  format: 'dsh-drawai', schemaVersion: 1,
  pages: [{ id: 'poster', name: '山野咖啡', doc: { version: 2, meta: { layout: 'none' }, nodes, edges: [] } }],
};
const escape = s => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
for (const [index, lang] of ['zh-CN', 'en'].entries()) {
  const base = index ? '../' : './';
  const labels = Object.fromEntries(Object.entries(copy).map(([key, pair]) => [key, escape(pair[index])]));
  const gallery = featured.map(([slug, zh, en]) => {
    const film = films.find(item => item.slug === slug && item.film);
    const url = base + 'styles/#' + slug;
    const name = escape(index ? en : zh);
    return `<article>
        <a class="film" href="${url}" data-preview="${base}previews/${slug}.mp4">
          <img src="${base}styles/${film.poster}" alt="${name}" loading="lazy" width="${film.w}" height="${film.h}">
          <time datetime="PT${film.duration}S">▶ ${Number(film.duration.toFixed(1))}s</time>
        </a>
        <div class="film-info"><h3>${name}</h3><a href="${url}:prompt" aria-label="${name} · ${labels.promptLink}">${labels.promptLink} ↗</a></div>
      </article>`;
  }).join('\n      ');
  const values = {
    ...labels, lang, base, gallery, site, url: site + (index ? 'en/' : ''),
    switchLang: index ? 'zh-CN' : 'en', switchUrl: index ? '../' : 'en/',
    defaultTrack: index ? 'default' : '', project: JSON.stringify(project).replaceAll('<', '\\u003c'),
  };
  const page = template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error('缺少首页文案 ' + key);
    return values[key];
  });
  writeFileSync(join(out, index ? 'en/index.html' : 'index.html'), page);
}
console.log('[showcase] 产品首页与放映室已组装到 .tmp/drawai-pages');
