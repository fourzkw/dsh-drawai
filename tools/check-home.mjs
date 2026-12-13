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
  const names = nodes.map(n => n.attrs.id).filter(Boolean);
  const ids = new Set(names);
  assert.equal(ids.size, names.length, path + ' ID 重复');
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
    for (const key of ['aria-controls', 'aria-labelledby']) {
      for (const id of attrs[key]?.split(/\s+/) || []) assert(ids.has(id), page + ' 缺少 ' + key + ' 目标 ' + id);
    }
    if (attrs.property === 'og:image') checkLink(new URL(attrs.content, page), page);
  }
  assert.equal(nodes.filter(n => n.tag === 'h1').length, 1);
  if (path.startsWith('styles/')) {
    assert(nodes.some(n => n.attrs.class === 'brand' && new URL(n.attrs.href, page).href === host.href));
    assert(ids.has('search'), page + ' 搜索框缺失');
  }
  if (path === 'styles/') {
    const films = JSON.parse(read(join(out, 'styles/media/manifest.json'))).films.filter(f => f.film);
    const cards = nodes.filter(n => n.attrs.class === 'index-item');
    assert.equal(cards.length, films.length);
    assert.equal(nodes.filter(n => n.attrs.class === 'bookmark').length, cards.length);
    for (const { slug } of films) {
      const card = cards.find(n => n.attrs['data-slug'] === slug);
      assert.equal(card?.attrs.href, '#' + slug, '缺少样片入口 ' + slug);
      assert.equal(card.attrs['data-preview'], '../previews/' + slug + '.mp4');
      assert(nodes.some(n => n.attrs['data-edit'] === slug), '模板缺少入口 ' + slug);
      assert(nodes.some(n => n.tag === 'option' && n.attrs.value === slug), '模板缺少选项 ' + slug);
      assert(pages.get('styles/guide/').nodes.some(n => n.attrs.href === '../#' + slug), '指南缺少对应样片 ' + slug);
    }
    assert.deepEqual(nodes.map(n => n.attrs['data-slot']).filter(Boolean),
      ['风格', '主题', '时长', '画幅与帧率', '画面内容与节奏', '结尾文字', '其他要求']);
    continue;
  }
  assert(!html.includes('{{') && !html.includes('undefined'), page + ' 模板未填完整');
  if (path === 'styles/guide/') {
    assert.equal(nodes.find(n => n.attrs.id === 'project').value, pages.get('').nodes.find(n => n.attrs.id === 'project').value);
    for (const id of ['download', 'g-p7', 'g-p8', 'update-web', 'update-desktop']) assert(ids.has(id), '缺少 ' + id);
  } else {
    assert.equal(nodes.filter(n => n.attrs['data-preview']).length, 6);
    assert.equal(nodes.filter(n => n.attrs['data-hint']).length, 3);
  }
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
console.log('[home] 中英文首页、放映室预览、指南、工程下载、跨页锚点和 README 资源通过检查');
