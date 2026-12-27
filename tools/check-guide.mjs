#!/usr/bin/env node
/**
 * 检查展示站「使用指南」页：构建产物是否完整、锚点是否闭合、本地引用是否都存在。
 * 与 check-showcase.mjs 的分工：这里只管 showcase/guide/ 和它引用的媒体。
 * 需要在 `node tools/guide-build.mjs` 之后运行。
 */
import fs from 'node:fs';
import { common } from './showcase-ui.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOWCASE = path.join(ROOT, 'showcase');
const GUIDE = path.join(SHOWCASE, 'guide');
const OUTPUT = path.join(GUIDE, 'index.html');
const problems = [];

function fail(message) {
  problems.push(message);
}

function exists(file) {
  try {
    fs.accessSync(file);
    return true;
  } catch {
    return false;
  }
}

function must(file, label) {
  if (!exists(file)) fail(`缺少${label}：${path.relative(ROOT, file)}`);
  return exists(file);
}

/* ---------- 源文件 ---------- */
must(path.join(GUIDE, 'template.html'), '指南模板');
must(path.join(GUIDE, 'content.md'), '指南正文');

const images = ['interface.png', 'flow.png', 'trace.png', 'icons.png'];
for (const name of images) {
  const file = path.join(GUIDE, 'media', name);
  if (!exists(file)) {
    fail(`缺少教程配图：showcase/guide/media/${name}`);
    continue;
  }
  const size = fs.statSync(file).size;
  if (size < 20 * 1024) fail(`教程配图过小，可能没有复制成功：${name}（${size} B）`);
}

const sampleVideo = path.join(SHOWCASE, 'media', '22-hud.mp4');
const samplePoster = path.join(SHOWCASE, 'media', '22-hud.jpg');
must(sampleVideo, '样片视频');
must(samplePoster, '样片封面');

/* ---------- 构建产物 ---------- */
if (!exists(OUTPUT)) {
  console.error('缺少指南产物：先运行 node tools/guide-build.mjs');
  process.exit(1);
}
const html = fs.readFileSync(OUTPUT, 'utf8');

if (html.includes('{{')) fail('指南产物里还有未替换的 {{占位符}}');

const sections = [...html.matchAll(/<section class="guide-chapter" id="(ch-\d+)" aria-labelledby="heading-\d+">/g)].map((m) => m[1]);
if (sections.length !== 6) fail(`章节数应为 6，实际 ${sections.length}：${sections.join(', ')}`);
sections.forEach((id, index) => {
  if (id !== `ch-${index + 1}`) fail(`章节 id 不连续：第 ${index + 1} 个是 ${id}`);
});

const headings = [...html.matchAll(/<h2 id="heading-(\d+)">/g)].map((m) => `ch-${m[1]}`);
if (headings.length !== sections.length) fail(`h2 数量 ${headings.length} 与章节数 ${sections.length} 不一致`);
headings.forEach((id, index) => {
  if (id !== sections[index]) fail(`第 ${index + 1} 个 h2 的 id ${id} 与章节 ${sections[index]} 不一致`);
});

/* ---------- 目录锚点 ---------- */
const toc = html.match(/<nav class="guide-toc"[\s\S]*?<\/nav>/);
if (!toc) {
  fail('找不到目录 <nav class="guide-toc">');
} else {
  const hrefs = [...toc[0].matchAll(/href="#(ch-[\d-]+)"/g)].map((m) => m[1]);
  if (hrefs.length < 30) fail(`目录条目太少：${hrefs.length}`);
  const ids = new Set([...html.matchAll(/id="(ch-[\d-]+)"/g)].map((m) => m[1]));
  for (const href of hrefs) if (!ids.has(href)) fail(`目录指向不存在的锚点：#${href}`);
  for (const id of ids) if (!hrefs.includes(id)) fail('目录缺少条目 #' + id);
  if (ids.size - sections.length !== 38) fail('应保留 38 个小节锚点');
  const unique = new Set(hrefs);
  if (unique.size !== hrefs.length) fail('目录里有重复锚点');
}

/* ---------- 提示词复制块 ---------- */
const promptIds = [...html.matchAll(/<pre class="code prompt" id="(g-p\d+)">/g)].map((m) => m[1]);
if (promptIds.length < 8) fail(`可复制提示词太少：${promptIds.length}`);
if (new Set(promptIds).size !== promptIds.length) fail('提示词 id 有重复');
for (const id of promptIds) {
  if (!html.includes(`data-copy="${id}"`)) fail(`提示词 ${id} 没有对应的复制按钮`);
}

/* ---------- FAQ ---------- */
const faqCount = (html.match(/<details class="guide-faq">/g) || []).length;
if ((html.match(/<summary id="faq-\d+">/g) || []).length !== faqCount) fail('常见问题需要逐项锚点');
if (faqCount < 13) fail(`常见问题条目太少：${faqCount}`);

/* ---------- 本地引用 ---------- */
const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
  .map((m) => m[1])
  .filter((ref) => !/^(https?:|mailto:|#|data:)/.test(ref));
for (const ref of new Set(refs)) {
  const clean = ref.split('#')[0].split('?')[0];
  if (!clean) continue;
  const target = path.resolve(GUIDE, clean);
  if (!exists(target)) fail(`本地引用不存在：${ref}`);
}

/* ---------- 关键内容 ---------- */
const required = [
  'dsh plugin --profile desktop add dsh-drawai@latest',
  'motion_setup',
  '剪辑工作台',
  '导出剪映草稿',
  '设为整片风格', '假如系列', '检查成片', '制作模板',
  'diagram_apply',
  '常见问题',
];
for (const text of required) {
  if (!html.includes(text)) fail(`正文缺少关键内容：${text}`);
}

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'motion', 'mgstyles', 'catalog.json'), 'utf8'));
const styleCount = (Array.isArray(catalog) ? catalog : catalog.styles).length;
if (!html.includes(`${styleCount} 种视觉风格`)) fail(`正文里的风格数量与 catalog 不一致（应为 ${styleCount}）`);

/* ---------- 模板占位符 ---------- */
const template = fs.readFileSync(path.join(GUIDE, 'template.html'), 'utf8');
const allowed = new Set([...Object.keys(common(true)), 'PROJECT', 'POSTER', 'GUIDE_URL', 'GUIDE_TOC', 'GUIDE_CONTENT', 'GUIDE_CHAPTERS', 'GUIDE_SECTIONS', 'STYLE_COUNT']);
for (const match of template.matchAll(/\{\{([A-Z_]+)\}\}/g)) {
  if (!allowed.has(match[1])) fail(`模板里有未定义的占位符：${match[0]}`);
}

finish();

function finish() {
  if (problems.length) {
    console.error(`使用指南检查未通过（${problems.length} 项）：`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`使用指南检查通过（${sections.length} 章 · ${(html.match(/<h3 id="/g) || []).length} 节 · ${faqCount} 条 FAQ）`);
}
