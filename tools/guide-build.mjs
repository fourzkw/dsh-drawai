#!/usr/bin/env node
/**
 * 渲染 DrawAI 使用指南：showcase/guide/content.md + template.html → showcase/guide/index.html
 *
 * 与 showcase-build.mjs 保持同一种约定：模板里的 {{KEY}} 由这里填值，产物不进版本库。
 * 章节结构由 Markdown 决定：每个 `## N. 标题` 是一个 <section id="ch-N">，
 * 每个 `### N.M 标题` 生成 id="ch-N-M"，目录和锚点都由同一份结构导出。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { common, icon } from './showcase-ui.mjs';
import { illustration, project } from './showcase-poster.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUIDE_DIR = path.join(ROOT, 'showcase', 'guide');
const TEMPLATE = path.join(GUIDE_DIR, 'template.html');
const CONTENT = path.join(GUIDE_DIR, 'content.md');
const OUTPUT = path.join(GUIDE_DIR, 'index.html');

const SITE_URL = `${(process.env.SHOWCASE_URL?.trim() || 'https://fourzkw.github.io/dsh-drawai/styles/').replace(/\/+$/, '')}/`;
const GUIDE_URL = `${SITE_URL}guide/`;

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function countStyles() {
  const catalog = JSON.parse(read(path.join(ROOT, 'src', 'motion', 'mgstyles', 'catalog.json')));
  const list = Array.isArray(catalog) ? catalog : catalog.styles;
  return Array.isArray(list) ? list.length : 0;
}

/** 按 `## ` 切章；代码块内的 ## 不算标题。 */
function splitChapters(markdown) {
  const blocks = [{ lines: [] }];
  let fenced = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && /^##\s+/.test(line)) blocks.push({ lines: [] });
    blocks[blocks.length - 1].lines.push(line);
  }
  return blocks.map((block) => block.lines.join('\n').trim()).filter(Boolean);
}

function parseChapters(markdown) {
  const intro = [];
  const chapters = [];
  for (const text of splitChapters(markdown)) {
    const heading = text.match(/^##\s+(\d+)\.\s*(.+?)\s*$/m);
    if (!heading) {
      intro.push(text);
      continue;
    }
    const subs = [];
    for (const line of text.split(/\r?\n/)) {
      const sub = line.match(/^###\s+(\d+)\.(\d+)\s+(.+?)\s*$/);
      if (sub) subs.push({ num: sub[1], minor: sub[2], title: sub[3] });
    }
    chapters.push({
      num: Number(heading[1]),
      title: heading[2],
      text,
      subs,
    });
  }
  return { intro: intro.join('\n\n'), chapters };
}

function renderChapter(chapter) {
  let subIndex = 0;
  let question = 0;
  const html = marked.parse(chapter.text, { gfm: true })
    .replace(/<h2>.*?<\/h2>/, `<h2 id="heading-${chapter.num}"><span>${String(chapter.num).padStart(2, '0')}</span>${esc(chapter.title)}</h2>`)
    .replace(/<h3>/g, () => `<h3 id="ch-${chapter.num}-${chapter.subs[subIndex++].minor}">`)
    .replace(/<details class="guide-faq">\s*<summary>/g, () =>
      `<details class="guide-faq"><summary id="faq-${++question}">`)
    .replace(/<table>([\s\S]*?)<\/table>/g,
      '<div class="table-scroll" tabindex="0"><table>$1</table></div>')
    .replace(/<div class="guide-figure[^"]*">\s*(<img src="([^"]+)"[^>]*>)/g,
      (match, img, src) => match.replace(img, `<a class="guide-figure-zoom" href="${src}" target="_blank" rel="noreferrer">${img}</a>`));
  return `<section class="guide-chapter" id="ch-${chapter.num}" aria-labelledby="heading-${chapter.num}">\n${html}\n</section>`;
}

function renderToc(chapters) {
  const items = chapters.map(({ num, title, subs }) => {
    const list = subs.map(({ minor, title: subtitle }) =>
      `<li><a href="#ch-${num}-${minor}"><span>${num}.${minor}</span>${esc(subtitle)}</a></li>`).join('');
    return `<li class="guide-toc-item">
      <div><a class="guide-toc-chapter" href="#ch-${num}"><span>${String(num).padStart(2, '0')}</span>${esc(title)}</a>
      ${list ? `<button type="button" aria-expanded="true" aria-label="${esc(title)}小节" aria-controls="subs-${num}" hidden>${icon('more')}</button>` : ''}</div>
      ${list ? `<ul class="guide-toc-sub" id="subs-${num}">${list}</ul>` : ''}
    </li>`;
  });
  return `<ol class="guide-toc-list">\n${items.join('\n')}\n</ol>`;
}

function build() {
  const template = read(TEMPLATE);
  const { intro, chapters } = parseChapters(read(CONTENT));
  if (!chapters.length) throw new Error('content.md 里没有找到 "## N. 标题" 章节');

  const styleCount = countStyles();
  const sections = chapters.reduce((sum, chapter) => sum + chapter.subs.length, 0);
  const content = [intro && marked.parse(intro, { gfm: true }), ...chapters.map(renderChapter)]
    .filter(Boolean)
    .join('\n');

  const values = {
    ...common(true),
    POSTER: illustration.replace('<svg ', '<svg aria-hidden="true" '),
    PROJECT: JSON.stringify(project).replaceAll('<', '\\u003c'),
    GUIDE_URL,
    GUIDE_TOC: renderToc(chapters),
    GUIDE_CONTENT: content,
    GUIDE_CHAPTERS: String(chapters.length),
    GUIDE_SECTIONS: String(sections),
    STYLE_COUNT: String(styleCount),
  };

  const page = template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => {
    if (!(key in values)) throw new Error(`guide/template.html 里有未知占位符 ${match}`);
    return values[key];
  });

  const leftovers = page.match(/\{\{[A-Z_]+\}\}/g);
  if (leftovers) throw new Error(`渲染后仍有未替换的占位符：${[...new Set(leftovers)].join(', ')}`);

  fs.writeFileSync(OUTPUT, page);
  console.log(
    `Guide → showcase/guide/index.html（${chapters.length} 章 · ${sections} 节 · ${styleCount} 种风格）`,
  );
}

build();
