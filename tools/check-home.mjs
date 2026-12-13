#!/usr/bin/env node
// Check the published paths, including project subdirectories and style hashes.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { marked } from 'marked';
import { parseCanvas } from '../src/canvas-format.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '.tmp', 'drawai-pages');
const host = new URL(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).homepage);
const paths = ['', 'en/', 'styles/', 'styles/guide/'];
const read = file => readFileSync(file, 'utf8');

function elements(html) {
  const result = [];
  function visit(node) {
    if (node.tagName) {
      const attrs = Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]));
      result.push({ tag: node.tagName, attrs, value: node.childNodes[0]?.value });
    }
    node.childNodes?.forEach(visit);
  }
  visit(parse(html));
  return result;
}

const pages = new Map(paths.map(path => {
  const html = read(join(out, path, 'index.html'));
  const nodes = elements(html);
  const ids = new Set(nodes.map(n => n.attrs.id).filter(Boolean));
  return [path, { html, nodes, ids }];
}));

function checkLink(url, source) {
  if (url.origin !== host.origin) return;
  assert(url.pathname.startsWith(host.pathname), source + ' 链接越过项目根目录 ' + url);
  const relative = decodeURIComponent(url.pathname.slice(host.pathname.length));
  const target = pages.get(relative);
  if (!target) {
    const stat = statSync(join(out, relative));
    assert(stat.isFile() && stat.size > 0, source + ' 无效资源 ' + relative);
  } else if (url.hash) {
    const id = decodeURIComponent(url.hash.slice(1)).replace(/:(prompt|brief)$/, '');
    assert(target.ids.has(id), source + ' 无效锚点 ' + url);
  }
}

for (const [path, { nodes, ids, html }] of pages) {
  const page = new URL(path, host);
  for (const { attrs } of nodes) {
    for (const key of ['src', 'href', 'poster', 'data-preview']) {
      if (attrs[key]) checkLink(new URL(attrs[key], page), page);
    }
    if (attrs['data-copy']) assert(ids.has(attrs['data-copy']), page + ' 复制目标不存在');
    if (attrs.property === 'og:image') checkLink(new URL(attrs.content, page), page);
  }
  if (path.startsWith('styles/')) {
    assert(nodes.some(n => n.attrs.class === 'brand' && new URL(n.attrs.href, page).href === host.href));
    continue;
  }
  assert(!html.includes('{{') && !html.includes('undefined'), page + ' 模板未填完整');
  assert.equal(nodes.filter(n => n.tag === 'h1').length, 1);
  assert.equal(nodes.filter(n => n.attrs['data-preview']).length, 6);
  assert.equal(nodes.filter(n => n.attrs['data-hint']).length, 3);
  for (const profile of ['desktop', 'web']) {
    assert(html.includes('dsh plugin --profile ' + profile + ' add dsh-drawai@latest'));
  }
  const project = JSON.parse(nodes.find(n => n.attrs.id === 'project').value);
  project.id = 'preview';
  const { doc } = parseCanvas(JSON.stringify(project));
  assert.equal(doc.nodes.length, 6);
  assert(doc.nodes.some(n => n.id === 'landscape' && n.style.includes('data:image/svg+xml')));
  assert(doc.nodes.some(n => n.id === 'offer' && n.label === '第二杯半价'));
}

for (const file of ['README.md', 'README.en.md']) {
  for (const { attrs } of elements(marked.parse(read(join(root, file))))) {
    for (const link of [attrs.href, attrs.src]) {
      if (!link || link.startsWith('#')) continue;
      if (/^https?:/.test(link)) checkLink(new URL(link), file);
      else assert(statSync(join(root, link.split('#')[0])).size > 0, file + ' 本地引用无效 ' + link);
    }
  }
}
console.log('[home] 中英文首页、下载模板、六支预览、跨页锚点和 README 资源通过检查');
