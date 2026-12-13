#!/usr/bin/env node
/**
 * 把 src/motion/mgstyles 的 catalog / brief，以及 showcase/native 的本地提示词
 * 生成为 showcase/index.html（构建期静态 HTML，不依赖浏览器端数据渲染）。
 *
 * 生成物：
 *   showcase/index.html
 *
 * 样片位默认留空；如果 showcase/media/manifest.json 配置了 DrawAI 自产样片，build 会读取并渲染。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { common, icon } from './showcase-ui.mjs';
import { nativePromptBody } from './creator-archive.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MG = path.join(ROOT, 'src', 'motion', 'mgstyles');
const SHOWCASE = path.join(ROOT, 'showcase');
const TEMPLATE = path.join(SHOWCASE, 'template.html');
const OUTPUT = path.join(SHOWCASE, 'index.html');
const MEDIA_MANIFEST = path.join(SHOWCASE, 'media', 'manifest.json');
const NATIVE_DIR = path.join(SHOWCASE, 'native');
const NATIVE_STYLES = path.join(NATIVE_DIR, 'styles.json');
const NATIVE_PROMPTS = path.join(NATIVE_DIR, 'prompts');
const NATIVE_TEMPLATE = path.join(NATIVE_DIR, 'prompt-template.md');
const NATIVE_START = path.join(NATIVE_DIR, 'start-prompt.txt');

const SITE_URL = (process.env.SHOWCASE_URL || 'https://fourzkw.github.io/dsh-drawai/styles/').replace(/\/?$/, '/');

const PALETTE_ROLES = ['page', 'surface', 'field', 'text', 'muted', 'accent', 'border'];
const ROLE_LABELS = {
  page: '纸 / 底',
  surface: '面',
  field: '场',
  text: '墨 / 字',
  muted: '次级',
  accent: '强调',
  border: '描边',
  extra: '补充',
};

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const isHex = (value) => /^#[0-9a-f]{3,8}$/i.test(String(value));

const formatSeconds = (value) => {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const rounded = Math.round(seconds * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}s`;
};

const displayNumber = (index) => String(index + 1).padStart(2, '0');

function readText(file, label) {
  if (!fs.existsSync(file)) {
    throw new Error(`缺少${label}：${path.relative(ROOT, file)}`);
  }
  return fs.readFileSync(file, 'utf8');
}

function readOptional(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function briefFile(style) {
  return path.join(MG, style.brief);
}

function cleanBrief(markdown) {
  const lines = markdown
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => {
      const text = line.trim();
      if (!text) return true;
      if (/^>\s?/.test(text)) return false;
      if (/^上游\s*[:：]/.test(text)) return false;
      if (/^提示词原文用/.test(text)) return false;
      if (/^`?(?:\.\.\/)?(?:src\/motion\/mgstyles\/upstream\/)?demos\//.test(text)) return false;
      return true;
    });

  return lines
    .join('\n')
    .replace(/src\/motion\/mgstyles\/upstream\/demos\/[^\s`)]+/g, '参考实现')
    .replace(/`demos\/[^`]*`/g, '`参考实现`')
    .replace(/demos\/[a-z0-9-]+\//g, '参考实现/')
    .replace(/mg-styles-15/gi, '参考项目')
    .replace(/huashu-art-motion/gi, '参考项目')
    .replace(/upstream\/LICENSE/g, '许可')
    .replace(/上游/g, '参考实现')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function renderBrief(markdown) {
  const lines = cleanBrief(markdown).split('\n');
  const intro = [];
  const sections = [];
  let current = null;

  for (const line of lines) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      current = { title: heading[1], lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    } else {
      intro.push(line);
    }
  }

  const introText = intro.join('\n').replace(/^#\s+.*(?:\n)+/, '').trim();

  const parts = [];
  if (introText) {
    try {
      parts.push(`<div class="md">${marked.parse(introText)}</div>`);
    } catch {
      parts.push(`<div class="md"><p>${esc(introText)}</p></div>`);
    }
  }

  sections.forEach((section, index) => {
    const body = section.lines.join('\n');
    let html = '';
    try {
      html = marked.parse(body);
    } catch {
      html = `<p>${esc(body)}</p>`;
    }
    const open = index < 3 ? ' open' : '';
    parts.push(
      `<details class="brief-section"${open}>` +
        `<summary>${esc(section.title)}</summary>` +
        `<div class="md">${html}</div>` +
      `</details>`,
    );
  });

  return parts.join('\n');
}

// Display titles and groups are editorial. The source film names, timings,
// prompts and canonical fragment identifiers come from the manifests.
const program = {
  '01-flat-vector': ['一颗种子的奇妙生长', '图形设计'],
  '02-line-art': ['海的来信', '手绘插画'],
  '03-isometric': ['海上咖啡馆', '图形设计'],
  '05-cel-boil': ['猫爪下的红线', '手绘插画'],
  '06-collage': ['周末散步提案', '字体与拼贴'],
  '07-liquid': ['一滴灵感', '光影特效'],
  '08-morph': ['一形万象', '图形设计'],
  '09-bauhaus': ['今天的节奏', '图形设计'],
  '10-synthwave': ['霓虹律动', '复古科技'],
  '12-aurora-glass': ['夜空电台', '光影特效'],
  '18-hanazi': ['今天的小确幸', '字体与拼贴'],
  '19-paperclip': ['水滴的旅行', '手绘插画'],
  '20-pixel': ['屋顶追星记', '复古科技'],
  '22-hud': ['TARGET ACQUIRED', '复古科技'],
  '23-ink-wash': ['雨过荷香', '手绘插画'],
};
const features = [
  ['20-pixel', '和小机器人一起，越过屋顶追星。'],
  ['02-line-art', '金线游过深海，绘出一封来信。'],
  ['10-synthwave', '跟着节拍，沿霓虹街道驶向落日。'],
];

function genre(style) {
  return style.name.split('·')[0];
}

function tile(style, film, index) {
  const [title, group] = program[style.slug] || [film?.title || style.name, '其他'];
  const slug = esc(style.slug);
  const poster = film?.poster ? `<img src="${esc(film.poster)}" width="${film.w}" height="${film.h}" alt="" ${index > 2 ? 'loading="lazy"' : ''}>` : '';
  const preview = fs.existsSync(path.join(ROOT, 'src/creator-previews', style.slug + '.mp4'))
    ? ` data-preview="../previews/${slug}.mp4"` : '';
  return `<article class="tile" data-group="${esc(group)}">
    <a class="index-item" href="#${slug}" data-slug="${slug}"${preview}>
      <span class="still${film?.h > film?.w ? ' portrait' : ''}">${poster}
        <span class="index-num">${displayNumber(index)}</span>
        ${film?.duration ? `<time>${formatSeconds(film.duration)}</time>` : ''}
        <span class="watch">${icon('play')}</span>
      </span>
      <span class="title-line"><strong>${esc(title)}</strong></span>
      <span class="genre">${esc(genre(style))} · ${film?.h > film?.w ? '竖屏' : '横屏'}</span>
    </a>
    <button class="bookmark" type="button" aria-label="收藏《${esc(title)}》" aria-pressed="false" title="保存在当前浏览器" hidden>${icon('mark')}</button>
  </article>`;
}

function renderFeature([slug, copy], index) {
  const style = styles.find(item => item.slug === slug);
  const film = media.get(slug);
  if (!style || !film?.poster) return '';
  return `<article class="feature"${index ? ' hidden' : ''}>
    <img class="feature-art" src="${esc(film.poster)}" width="${film.w}" height="${film.h}" alt="" ${index ? 'loading="lazy"' : 'fetchpriority="high"'}>
    <div class="feature-copy">
      <h2>${esc(program[slug][0])}</h2>
      <p class="film-meta">${esc(genre(style))}<span>·</span>${formatSeconds(film.duration)}<span>·</span>${esc(style.rhythm.aspect)}</p>
      <p class="logline">${esc(copy)}</p>
      <div class="feature-actions">
        <a href="#${slug}" class="primary" data-screen>${icon('play')}观看样片</a>
        <a href="#${slug}:prompt">查看提示词 ${icon('next')}</a>
      </div>
    </div>
  </article>`;
}

/* ---------- 通用制作模板 ---------- */

function templateFillBlock(body) {
  const start = body.indexOf('【本次内容】');
  if (start < 0) return '';
  const closing = body.indexOf('以上信息已经确定', start);
  if (closing < 0) return body.slice(start).trim();
  const stop = body.indexOf('\n\n', closing);
  return body.slice(start, stop < 0 ? body.length : stop).trim();
}

function templateSlots(fill) {
  const lines = fill.split('\n');
  const slots = [];

  lines.forEach((line, index) => {
    const match = /^-\s*([^：:]+?)\s*[：:]\s*(.*)$/.exec(line);
    if (!match) return;
    let hint = match[2].trim();
    if (!hint) hint = (lines[index + 1] || '').trim().replace(/^-\s*/, '');
    hint = hint.replace(/^\[/, '').replace(/\]$/, '').replace(/^填写/, '').trim();
    if (hint) slots.push([match[1].trim(), hint]);
  });

  return slots.slice(0, 10);
}

function templateSpec(style) {
  const rhythm = style.rhythm || {};
  const sizes = { '16:9': '1920×1080', '9:16': '1080×1920', '1:1': '1080×1080', '4:3': '1440×1080' };
  const size = sizes[rhythm.aspect] || '';
  if (!size) return '';
  const fps = rhythm.fps ? `${rhythm.fps} fps` : '';
  return [size, fps].filter(Boolean).join('、');
}

function renderTemplate(markdown) {
  const body = nativePromptBody(markdown);
  if (!body) return '';
  const fill = templateFillBlock(body);
  const slots = templateSlots(fill);
  const presets = styles.map(style => `<option value="${esc(style.slug)}">${esc(style.name)}</option>`).join('');
  const fields = slots.map(([label, hint], i) => {
    const attrs = `name="slot${i}" data-slot="${esc(label)}"`;
    const placeholder = `placeholder="${esc(hint)}"`;
    const control = i === 0
      ? `<select ${attrs}><option value="">选择一种风格</option>${presets}</select>`
      : i === 4 ? `<textarea ${attrs} ${placeholder} rows="2"></textarea>`
        : `<input ${attrs} ${placeholder}>`;
    return `<label class="slot"><span>${esc(label)}</span>${control}</label>`;
  }).join('');
  return `<section class="briefing" id="template" aria-labelledby="template-title">
    <div class="wrap">
      <p class="eyebrow">制作短片</p>
      <h2 id="template-title">通用制作模板</h2>
      <p>选择风格，填入故事，再复制到 DSH 会话。未填项会保留示例。<a href="#start">准备视频环境 ↑</a></p>
      <div class="briefing-body">
        <div class="slots" hidden>${fields}<button type="button" class="link" data-reset>重置模板</button></div>
        <div class="briefing-doc">
          <div class="doc-bar">
            <span>提示词预览</span>
            <button class="copy" type="button" data-copy-fill>复制填空段</button>
            <button class="copy is-accent" type="button" data-copy="template-text">复制完整模板</button>
          </div>
          <div class="doc-view" data-doc><pre class="code doc-text" id="template-text">${esc(body)}</pre></div>
          <button class="doc-toggle" type="button" data-expand aria-expanded="false" aria-controls="template-text">展开全文</button>
          <pre id="template-fill" hidden>${esc(fill)}</pre>
        </div>
      </div>
    </div>
  </section>`;
}

function renderStart(prompt) {
  const text = prompt.replace(/\r\n?/g, '\n').trim();
  if (!text) return '';
  return `<section class="briefing start" id="start" aria-labelledby="start-title">
    <div class="wrap">
      <p class="eyebrow">第一次用 DrawAI</p>
      <h2 id="start-title">把喜欢的风格用到自己的片子里</h2>
      <ol class="start-steps">
        <li class="start-step"><h3>准备视频环境</h3><p><a href="guide/#ch-1-2">安装插件</a>后，将下方提示词发给 AI，检查视频运行时和 FFmpeg。</p></li>
        <li class="start-step"><h3>选一支样片</h3><p>打开<a href="#index">样片详情</a>，点「用此风格创作」。复制的模板已填入风格、时长和画幅。</p></li>
        <li class="start-step"><h3>换成你的故事</h3><p>在<a href="#template">制作模板</a>里补上主题和结尾文字。发给 AI 后，在剪辑工作台调整和导出。</p></li>
      </ol>
      <details class="setup"><summary>环境检查提示词与下载说明</summary>
        <div class="doc-bar"><a href="guide/#ch-3-3">查看组件大小和安装位置 ↗</a><button class="copy is-accent" type="button" data-copy="start-prompt">复制提示词</button></div>
        <pre class="code prompt" id="start-prompt">${esc(text)}</pre>
        <p>本机已有组件会复用。字体、素材包和参考帧会按需获取。使用本地 Chrome 或 Edge 渲染，缺少浏览器时可能额外下载内核。</p>
        <p>在线音效和品牌素材需要网络。旁白优先使用 edge-tts，也可使用本机语音。网络受限时，可通过 <code>DRAWAI_RUNTIME_REGISTRY</code> 指定运行时镜像，或用 <code>DRAWAI_FFMPEG_PATH</code> 指向已有的 FFmpeg。</p>
      </details>
    </div>
  </section>`;
}

function renderPrompt(style, markdown) {
  if (!markdown || !markdown.trim()) return '';

  const body = nativePromptBody(markdown);
  const bodyId = `prompt-${style.slug}`;
  const duration = Number(style.rhythm?.duration);
  const durationLabel = Number.isFinite(duration) && duration > 0 ? `${duration} 秒` : '';

  return `<div class="prompt-wrap">
    <div class="prompt-bar">
      <div class="prompt-meta">
        <span class="prompt-kicker">中文提示词</span>
        <span>${body.length} 字符</span>
      </div>
      <div class="prompt-actions">
        <button class="copy" type="button" data-copy="${bodyId}">复制原提示词</button>
        <button class="copy is-accent" type="button" data-template-style="${esc(style.slug)}"
          data-fill-style="${esc(`${style.name}（${style.slug}）`)}"
          data-fill-spec="${esc(templateSpec(style))}"
          data-fill-duration="${esc(durationLabel)}"
          title="复制模板，填写自己的主题">用此风格创作</button>
      </div>
    </div>
    <p class="prompt-hint">原提示词是这支样片的制作记录，可能含旧版视频节点与回填步骤。</p>
    <p class="prompt-new">「用此风格创作」会复制适用于当前工作台的模板。也可以<a href="#template" data-edit="${esc(style.slug)}">先填写自己的主题 ${icon('next')}</a></p>
    <details class="prompt-fold">
      <summary>阅读原提示词</summary>
      <div class="prompt-fold-body">
        <pre class="code prompt" id="${bodyId}">${esc(body)}</pre>
      </div>
    </details>
  </div>`;
}

function renderPlayer(style, film, number) {
  const rhythm = style.rhythm || {};
  const portrait = rhythm.aspect === '9:16' || (film && film.h > film.w);
  const width = film?.w || (portrait ? 720 : 1280);
  const height = film?.h || (portrait ? 1280 : 720);
  const ratio = `${width} / ${height}`;

  const videoRel = film?.video || null;
  const posterRel = film?.poster || null;
  const upstream = /mg-styles-15/i.test(film?.source || '');
  const hasVideo = Boolean(
    film &&
    film.film !== false &&
    !upstream &&
    videoRel &&
    fs.existsSync(path.join(SHOWCASE, videoRel)),
  );
  const hasPoster = hasVideo && posterRel && fs.existsSync(path.join(SHOWCASE, posterRel));
  const durationLabel = formatSeconds(film?.duration ?? rhythm.duration);

  if (!hasVideo) {
    return {
      html: `<figure class="player" data-film="false" style="--ratio:${ratio}">
        <div class="poster-missing">
          <span class="ghost" aria-hidden="true">${esc(number)}</span>
          <div class="poster-palette" aria-hidden="true">
            ${(style.colors || []).filter(isHex).slice(0, 8).map((color) => `<span style="--sw:${esc(color)}"></span>`).join('')}
          </div>
        </div>
      </figure>`,
      hasVideo: false,
      portrait,
    };
  }

  return {
    html: `<figure class="player" data-film="true" style="--ratio:${ratio}">
      <video controls playsinline preload="none" width="${width}" height="${height}"${hasPoster ? ` poster="${esc(posterRel)}"` : ''} aria-label="${esc(style.name)} 样片">
        <source src="${esc(videoRel)}" type="video/mp4">
      </video>
      <figcaption>
        <span class="badge">DrawAI 样片</span>
        <span>${film?.title ? `${esc(film.title)} · ` : ''}${width}×${height} · ${durationLabel || '—'}</span>
      </figcaption>
    </figure>`,
    hasVideo: true,
    portrait,
  };
}

function renderPalette(style) {
  const palette = style.palette || {};
  const entries = [];
  const seen = new Set();

  for (const role of PALETTE_ROLES) {
    const value = palette[role];
    if (!isHex(value)) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push([role, value]);
  }

  for (const [role, value] of Object.entries(palette)) {
    if (PALETTE_ROLES.includes(role) || !isHex(value)) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push([role, value]);
  }

  for (const value of style.colors || []) {
    if (!isHex(value)) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(['extra', value]);
  }

  if (!entries.length) return '<p class="note">目录里没有可用色板。</p>';

  return `<div class="swatches">${entries.slice(0, 12).map(([role, value]) => `
    <button class="swatch" type="button" data-hex="${esc(value)}" title="复制 ${esc(value)}" aria-label="复制色值 ${esc(value)}">
      <span class="swatch-chip" style="--sw:${esc(value)}"></span>
      <span class="swatch-label">${esc(ROLE_LABELS[role] || role)}</span>
      <code>${esc(value)}</code>
    </button>`).join('')}</div>`;
}

function renderFacts(style, engines, film) {
  const rhythm = style.rhythm || {};
  const facts = [
    ['画幅', rhythm.aspect || '—'],
    ['帧率', rhythm.fps ? `${rhythm.fps} fps` : '—'],
    ['基准片长', formatSeconds(rhythm.duration) || '—'],
  ];

  if (film?.duration && Number(film.duration) !== Number(rhythm.duration)) {
    facts.push(['样片时长', formatSeconds(film.duration) || '—']);
  }

  facts.push(
    ['BPM', rhythm.bpm ?? '—'],
    ['切点', rhythm.cutFrames ? `${rhythm.cutFrames} 帧` : '—'],
    ['引擎', engines.length ? engines.join(' + ') : '—'],
  );

  return `<dl class="facts">${facts.map(([label, value]) => `
    <div class="fact"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
}

function renderFonts(style) {
  const fonts = style.fonts;
  if (!fonts) return '<p class="note">目录里没有字体记录。</p>';

  if (typeof fonts === 'string') {
    return `<div class="chips"><span class="chip" title="${esc(fonts)}">${esc(fonts.split(',')[0].replace(/["']/g, ''))}</span></div>`;
  }

  const rows = [
    ['display', '标题'],
    ['text', '正文'],
    ['mono', '等宽'],
  ].filter(([key]) => fonts[key]);

  if (!rows.length) return '<p class="note">目录里没有字体记录。</p>';

  return `<div class="chips">${rows.map(([key, label]) => {
    const full = String(fonts[key]);
    const first = full.split(',')[0].replace(/["']/g, '').trim();
    return `<span class="chip" title="${esc(full)}">${esc(label)} · ${esc(first)}</span>`;
  }).join('')}</div>`;
}

function renderMotion(style) {
  const motion = style.motion || {};
  const chips = [];

  if (motion.transitions) {
    chips.push(`转场 ${motion.transitions === 'cut' ? '硬切' : motion.transitions === 'wipe' ? '擦除' : motion.transitions}`);
  }
  if (motion.camera) chips.push('相机运动');
  if (motion.impact) chips.push('冲击帧');
  if (motion.grain) {
    const value = motion.grain;
    chips.push(typeof value === 'string' || typeof value === 'number' ? `颗粒 ${value}` : '颗粒');
  }
  if (motion.motionBlur) {
    const blur = motion.motionBlur;
    chips.push(`运动模糊 ${blur.samples ?? '?'}× / ${blur.shutter ?? '?'}`);
  }
  if (motion.feather) chips.push('羽化');
  if (Array.isArray(motion.secondary) && motion.secondary.length) {
    chips.push(`次级 ${motion.secondary.join(' · ')}`);
  }

  if (!chips.length) return '<p class="note">没有记录动效默认值。</p>';
  return `<div class="chips">${chips.map((chip) => `<span class="chip">${esc(chip)}</span>`).join('')}</div>`;
}

function renderSignature(style) {
  const signature = Array.isArray(style.signature) ? style.signature.slice(0, 6) : [];
  if (!signature.length) return '';
  return `<ul class="sig">${signature.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`;
}

function renderSection(style, film, mediaState, number) {
  const title = program[style.slug]?.[0] || film?.title || style.name;
  const rhythm = style.rhythm || {};
  const engines = Array.isArray(style.engines) && style.engines.length ? style.engines : (style.engine ? [style.engine] : []);
  const portrait = rhythm.aspect === '9:16' || (film && film.h > film.w);
  const player = renderPlayer(style, film, number);
  if (player.hasVideo) mediaState.filmCount += 1;

  const searchText = [
    style.slug, number, film?.title, ...(program[style.slug] || []),
    film?.h > film?.w ? '竖屏 9:16' : '横屏 16:9',
    style.name,
    style.en,
    style.heading,
    style.oneLiner,
    (style.tags || []).join(' '),
    (style.signature || []).join(' '),
  ].filter(Boolean).join(' ').toLowerCase();

  const promptText = readOptional(path.join(NATIVE_PROMPTS, `${style.slug}.md`));
  const hasPrompt = Boolean(promptText && promptText.trim());
  const briefText = readText(briefFile(style), '移植说明');
  const briefHtml = renderBrief(briefText);

  const tabs = [
    ...(hasPrompt ? [['prompt', '提示词']] : []),
    ['brief', '制作说明'],
  ];

  const tabButtons = tabs.map(([key, label], index) => {
    const tabId = `tab-${key}-${style.slug}`;
    const paneId = `pane-${key}-${style.slug}`;
    return `<button class="tab${index === 0 ? ' is-active' : ''}" type="button" role="tab"
      id="${tabId}" aria-controls="${paneId}" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}"
      data-tab="${key}">${esc(label)}</button>`;
  }).join('');

  const panes = `
    ${hasPrompt ? `<section class="pane is-active" id="pane-prompt-${style.slug}" role="tabpanel" aria-labelledby="tab-prompt-${style.slug}" data-pane="prompt">
      ${renderPrompt(style, promptText)}
    </section>` : ''}

    <section class="pane${hasPrompt ? '' : ' is-active'}" id="pane-brief-${style.slug}" role="tabpanel" aria-labelledby="tab-brief-${style.slug}" data-pane="brief"${hasPrompt ? ' hidden' : ''}>
      <div class="brief">${briefHtml}</div>
    </section>

    `;

  return `<section class="style${portrait ? ' is-portrait' : ''}" id="${esc(style.slug)}" data-slug="${esc(style.slug)}" data-search="${esc(searchText)}" data-film="${player.hasVideo}">
    <header class="style-head">
      <p class="eyebrow">${esc(style.name)}</p>
      <h2 tabindex="-1">${esc(title)}</h2>
      <p class="style-lede">${esc(style.oneLiner)}</p>
    </header>
    <div class="style-body">
      <div class="stage">
        ${player.html}
        <div class="tabs" role="tablist" aria-label="${esc(style.name)} 内容">${tabButtons}</div>
        <div class="panes">${panes}</div>
      </div>
      <aside class="spec">
        <h3>风格参数</h3>
        ${renderFacts(style, engines, film)}

        <div class="spec-block">
          <h3>色板 <small>点击复制色值</small></h3>
          ${renderPalette(style)}
        </div>

        <div class="spec-block">
          <details><summary>字体与动效</summary><h3>字体</h3>
          ${renderFonts(style)}
          <h3>动效默认值</h3>
          ${renderMotion(style)}</details>
        </div>

        <div class="spec-block">
          <details><summary>参考风格细节</summary>
          <p class="note">以下为参考风格的实现细节，不一定出现在上方样片中。</p>
          ${renderSignature(style)}</details>
        </div>

        ${style.engineNote ? `<div class="spec-block"><h3>引擎说明</h3><p class="note">${esc(style.engineNote)}</p></div>` : ''}
      </aside>
    </div>
  </section>`;
}

/* ---------- load ---------- */

if (!fs.existsSync(TEMPLATE)) {
  throw new Error(`缺少模板：${path.relative(ROOT, TEMPLATE)}`);
}

const catalog = JSON.parse(readText(path.join(MG, 'catalog.json'), '目录'));
if (!Array.isArray(catalog.styles) || !catalog.styles.length) {
  throw new Error('catalog.json 里没有 styles');
}

const nativeStyles = fs.existsSync(NATIVE_STYLES)
  ? JSON.parse(readText(NATIVE_STYLES, '本地风格参数'))
  : {};
const styles = catalog.styles.map((style) => (
  nativeStyles[style.slug] ? { ...style, ...nativeStyles[style.slug] } : style
));

const media = new Map();
if (fs.existsSync(MEDIA_MANIFEST)) {
  try {
    const manifest = JSON.parse(fs.readFileSync(MEDIA_MANIFEST, 'utf8'));
    for (const item of manifest.films || manifest.items || []) {
      if (!item?.slug) continue;
      if (/mg-styles-15/i.test(item.source || '')) continue;
      media.set(item.slug, item);
    }
  } catch (error) {
    console.warn(`[showcase] 读取媒体 manifest 失败，按无媒体处理：${error.message}`);
  }
} else {
  console.warn('[showcase] 没有 showcase/media/manifest.json，所有样片位留空。');
}

const mediaState = { filmCount: 0 };
const sections = styles.map((style, index) => renderSection(style, media.get(style.slug), mediaState, displayNumber(index)));

const index = styles.map((style, i) => tile(style, media.get(style.slug), i)).join('');
const shortNames = { '图形设计': '图形', '手绘插画': '手绘', '字体与拼贴': '拼贴', '复古科技': '科技', '光影特效': '光影' };
const groups = new Set(styles.map(style => program[style.slug]?.[1] || '其他'));
const filters = ['', ...groups].map(group =>
  `<button type="button" data-group="${esc(group)}" aria-pressed="${!group}">${group ? `<span class="wide">${esc(group)}</span><span class="short">${esc(shortNames[group] || group)}</span>` : '全部 <span class="count">' + styles.length + '</span>'}</button>`
).join('');
const featuredFilms = features.filter(([slug]) => media.get(slug)?.poster);
const firstFilm = media.get(featuredFilms[0]?.[0]);
const ogImage = firstFilm ? new URL(firstFilm.poster, SITE_URL).toString() : '';
const ogImageMeta = ogImage ? `<meta property="og:image" content="${esc(ogImage)}">` : '';

const templateMarkdown = readText(NATIVE_TEMPLATE, '通用制作模板');
const templateHtml = renderTemplate(templateMarkdown);
if (!templateHtml) throw new Error('通用制作模板没有正文：showcase/native/prompt-template.md');

const startHtml = renderStart(readText(NATIVE_START, '开始使用提示词'));
if (!startHtml) throw new Error('开始使用提示词为空：showcase/native/start-prompt.txt');

const values = {
  ...common(),
  FEATURES: featuredFilms.map(renderFeature).join(''),
  FILTERS: filters,
  SITE_URL,
  OG_IMAGE_META: ogImageMeta,
  FILM_COUNT: String(mediaState.filmCount),
  INDEX: index,
  SECTIONS: sections.join('\n'),
  TEMPLATE: templateHtml,
  START: startHtml,
};

let html = fs.readFileSync(TEMPLATE, 'utf8');
html = html.replace(/\{\{([A-Z_]+)\}\}/g, (_, key) => {
  if (!(key in values)) throw new Error(`模板占位符没有值：${key}`);
  return values[key];
});

fs.writeFileSync(OUTPUT, html, 'utf8');

console.log(`[showcase] 写 ${path.relative(ROOT, OUTPUT)}`);
console.log(`[showcase] ${styles.length} 个风格 · ${mediaState.filmCount} 条样片 · ${fs.statSync(OUTPUT).size.toLocaleString()} bytes`);
