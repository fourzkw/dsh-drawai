/*
 * 24-egyptian-mural · 称心审判 / WEIGHING OF THE HEART
 * ---------------------------------------------------
 * Pure function of time: renderAt(t) reads the same cues.json that audio.py
 * uses for its score, so picture and sound share one clock.
 *
 * Visual method (for anyone reviewing this as a style template):
 *   1. The 1600 x 900 painting is a single vector SVG made by the pen
 *      primitives in tools/egyptian_mural (flat mineral fills, brush widths).
 *   2. Motion follows the canonical grid: 24 fps, 120 bpm, one 16th = 3 frames.
 *      Structural reveals, assessor waves, the flying heart, wing pulses and
 *      the title reveal all advance on that grid.
 *   3. Nothing is morphed or smeared. Rigid groups (arms, jaw, beam, pans,
 *      head) rotate about true joints; shapes outside the joints never change.
 *   4. The film is silent about light: no gradients, no cast shadows. "Life"
 *      comes from line rhythm, pigment, register and measured movement.
 */

const W = 1600;
const H = 900;
const FPS = 24;
const DURATION = 10;
const TAU = Math.PI * 2;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const clamp01 = (v) => clamp(v, 0, 1);
const lerp = (a, b, u) => a + (b - a) * u;
const easeOutCubic = (u) => 1 - Math.pow(1 - clamp01(u), 3);
const easeInOutCubic = (u) => {
  u = clamp01(u);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* Global state filled by init(). */
const S = {
  cues: null,
  art: null,
  fx: null,
  A: {},
  X: {},
  sparkDefs: [],
};

/* Frame helpers. All picture motion is decided per frame, never by CSS timers. */
function frameOf(t) {
  return Math.floor(t * FPS + 1e-6);
}
function framesSince(t, t0) {
  return frameOf(t) - Math.round(t0 * FPS);
}
function stepEase(t, t0, dur, ease = easeOutCubic) {
  const n = Math.max(1, Math.round(dur * FPS));
  return ease(clamp01(framesSince(t, t0) / n));
}
function setOpacity(el, o) {
  if (!el) return;
  const v = clamp01(o);
  if (el.__op !== v) {
    el.style.opacity = v.toFixed(3);
    el.__op = v;
  }
}
function setAttr(el, name, value) {
  if (!el) return;
  const cache = el.__attr || (el.__attr = {});
  if (cache[name] !== value) {
    el.setAttribute(name, value);
    cache[name] = value;
  }
}
function setTransform(el, value) {
  setAttr(el, 'transform', value);
}
function sampleKeys(t, keys) {
  if (!keys || !keys.length) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const a = keys[i - 1];
      const b = keys[i];
      const u = b[0] === a[0] ? 1 : (t - a[0]) / (b[0] - a[0]);
      return lerp(a[1], b[1], easeInOutCubic(u));
    }
  }
  return keys[keys.length - 1][1];
}
function cameraAt(t, C) {
  const K = C.camera.keys;
  if (t <= K[0][0]) return K[0].slice(1);
  for (let i = 1; i < K.length; i++) {
    if (t <= K[i][0]) {
      const a = K[i - 1];
      const b = K[i];
      const u = easeInOutCubic((t - a[0]) / (b[0] - a[0]));
      return [lerp(a[1], b[1], u), lerp(a[2], b[2], u), lerp(a[3], b[3], u)];
    }
  }
  return K[K.length - 1].slice(1);
}

/* ------------------------------------------------------------------ */
/* Walking rigs: additive travel + two-cycle stride from cues.walk.    */
/* ------------------------------------------------------------------ */
function smooth01(u) {
  u = clamp01(u);
  return u * u * (3 - 2 * u);
}
function gaitAt(t, def) {
  const out = { dx: def && def.base ? def.base : 0, dy: 0, rot: 0, phase: 0, hip: 0, footKeep: 0.75 };
  if (!def || !def.segments) return out;
  for (const seg of def.segments) {
    if (t <= seg.start) continue;
    const dur = seg.end - seg.start;
    const u = clamp01((t - seg.start) / dur);
    const e = smooth01(u);
    out.dx += (seg.dx[1] - seg.dx[0]) * e;
    if (u > 0 && u < 1) {
      const phase = 2 * Math.PI * (seg.cycles || 2) * e;
      const spread = Math.abs(Math.sin(phase));
      out.phase = phase;
      out.dy += (seg.bob || 0) * spread;
      out.rot += (seg.leanDeg || 0) * Math.sin(Math.PI * u);
      out.hip = seg.hipDeg || 0;
      out.footKeep = seg.footKeep === undefined ? 0.75 : seg.footKeep;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 1. FX overlay (ink, heart, burst pools, title plaque)              */
/* ------------------------------------------------------------------ */

function titleMarkup(C) {
  const T = C.title;
  const chars = T.main.split('');
  const [lx, ly] = T.medalLeft;
  const [rx, ry] = T.medalRight;
  /* 题记带不是牌匾：它是壁画最下方那一栏题记，通栏贴在同一种赭黄灰泥上。
     只用平涂矿物色、细红陶线、圣书字栏同款小色块，没有圆角、金属高光或描边字。 */
  const palette = ['#254f63', '#a34830', '#cf9e4a', '#e6d2a6', '#496b58'];
  let blocksTop = '';
  let blocksBot = '';
  for (let x = 48, i = 0; x + 20 <= 1552; x += 24, i++) {
    const col = palette[i % palette.length];
    blocksTop += `<rect x="${x}" y="804" width="20" height="5" fill="${col}"/>`;
    blocksBot += `<rect x="${x}" y="891" width="20" height="3.5" fill="${col}"/>`;
  }
  return `
  <g id="title" opacity="0" font-family="'Noto Serif SC', serif">
    <g id="title-plaque">
      <rect x="30" y="800" width="1540" height="100" fill="#cfa96f"/>
      <line x1="36" y1="811.5" x2="1564" y2="811.5" stroke="#8e3f2d" stroke-width="1.25"/>
      <g>${blocksTop}</g>
      <line x1="36" y1="888" x2="1564" y2="888" stroke="#8e3f2d" stroke-width="1.25"/>
      <g>${blocksBot}</g>
      <line x1="36" y1="897" x2="1564" y2="897" stroke="#254f63" stroke-width="1.0"/>
      <rect x="40" y="817" width="7" height="67" fill="#254f63"/>
      <rect x="49" y="817" width="4" height="67" fill="#a34830"/>
      <rect x="1551" y="817" width="4" height="67" fill="#a34830"/>
      <rect x="1557" y="817" width="7" height="67" fill="#254f63"/>
    </g>
    <g id="medal-left" transform="translate(${lx} ${ly})">
      <circle r="30.5" fill="#e9d7b0" stroke="#7f3929" stroke-width="1.8"/>
      <circle r="25.5" fill="none" stroke="#c99a4b" stroke-width="1.1"/>
      <g transform="scale(0.86)"><g id="medal-eye-inner">${S.fx.medalEye}</g></g>
    </g>
    <g id="medal-right" transform="translate(${rx} ${ry})">
      <circle r="30.5" fill="#e9d7b0" stroke="#7f3929" stroke-width="1.8"/>
      <circle r="25.5" fill="none" stroke="#c99a4b" stroke-width="1.1"/>
      <g transform="scale(0.72)"><g id="medal-feather-inner">${S.fx.medalFeather}</g></g>
    </g>
    <g fill="#9b412c">
      <path d="M 608 846 l 4.5 5.5 l -4.5 5.5 l -4.5 -5.5 Z"/>
      <path d="M 992 846 l 4.5 5.5 l -4.5 5.5 l -4.5 -5.5 Z"/>
    </g>
    <text id="title-kicker" x="438" y="858" text-anchor="middle" font-size="15" font-weight="500" letter-spacing="2.2" fill="#4a2b1c" opacity="0">${esc(T.kicker)}</text>
    <g id="title-chars">
      ${chars.map((ch, i) => `<g class="tchar" data-i="${i}"><text x="${T.charX[i]}" y="870" text-anchor="middle" font-family="'Noto Serif SC', serif" font-size="60" font-weight="700" fill="#1f4658">${esc(ch)}</text></g>`).join('')}
    </g>
    <text id="title-latin" x="1148" y="858" text-anchor="middle" font-family="'Cormorant Garamond', 'Noto Serif SC', serif" font-size="13" font-weight="600" letter-spacing="3.2" fill="#4d2d1d" opacity="0">${esc(T.latin)}</text>
  </g>`;
}

function setupFX(C) {
  const fxHost = document.getElementById('fx');
  const board = C.thoth.board;
  const inkNames = Object.keys(S.fx.inkGlyphs);
  const stampCount = C.thoth.stampCount;
  const cols = board.cols;

  const inkMarkup = Array.from({ length: stampCount }, (_, k) => {
    const col = k % cols;
    const row = Math.floor(k / cols);
    const x = board.x + col * board.dx;
    const y = board.y + row * board.dy;
    const name = inkNames[(k * 3 + row) % inkNames.length];
    return `<g class="inkmark" data-k="${k}" opacity="0" transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${board.scale})">${S.fx.inkGlyphs[name]}</g>`;
  }).join('');

  const LAND_RAYS = 10;
  const BAL_RAYS = 24;
  const VH_TICKS = 24;
  const landLines = Array.from({ length: LAND_RAYS }, () => '<line stroke="#f5df9e" stroke-width="1.9" stroke-linecap="round" opacity="0"/>').join('');
  const balLines = Array.from({ length: BAL_RAYS }, () => '<line stroke="#f5df9e" stroke-width="1.7" stroke-linecap="round" opacity="0"/>').join('');
  const vhTicks = Array.from({ length: VH_TICKS }, () => '<line stroke="#f2d68c" stroke-width="1.5" stroke-linecap="round" opacity="0"/>').join('');
  const trailDots = Array.from({ length: 4 }, () => '<circle r="2" fill="#f1d17f" stroke="#8e5a2c" stroke-width="0.5" opacity="0"/>').join('');

  fxHost.innerHTML = `
    <g id="fx-world">
    <g id="ink-layer">
      <g id="ink-marks">${inkMarkup}</g>
      <line id="ink-progress" x1="${board.x - 0.8}" y1="${(board.y + 4 * board.dy + 0.8).toFixed(2)}" x2="${board.x - 0.8}" y2="${(board.y + 4 * board.dy + 0.8).toFixed(2)}" stroke="#2b1d16" stroke-width="0.8" stroke-linecap="round" opacity="0.85"/>
    </g>
    <g id="fx-under">
      <g id="trail">${trailDots}</g>
      <g id="land-burst">${landLines}</g>
      <circle id="balance-ring" cx="${C.scale.pivot[0]}" cy="${C.scale.pivot[1]}" r="20" fill="none" stroke="#f0d38a" stroke-width="2" opacity="0"/>
      <g id="balance-burst">${balLines}</g>
      <g id="verdict-halo">
        <circle id="vh-ring1" cx="${C.scale.pivot[0]}" cy="${C.scale.pivot[1]}" r="62" fill="none" stroke="#f2d68c" stroke-width="2.2" opacity="0"/>
        <circle id="vh-ring2" cx="${C.scale.pivot[0]}" cy="${C.scale.pivot[1]}" r="92" fill="none" stroke="#f2d68c" stroke-width="1.6" stroke-dasharray="2.5 6" stroke-linecap="round" opacity="0"/>
        <g id="vh-ticks">${vhTicks}</g>
      </g>
    </g>
    <g id="flying-heart" opacity="0">${S.fx.heart}</g>
    <g id="fx-sparkles"></g>
    </g>
    ${titleMarkup(C)}
  `;

  const artHost = document.getElementById('art-host');
  const art = artHost.querySelector('svg');
  const NS = 'http://www.w3.org/2000/svg';

  /* Camera rig: wrap the whole painted wall (art + effect pools) in a movable
     world group; the title plaque stays pinned to screen in FX coordinates. */
  const artWorld = document.createElementNS(NS, 'g');
  artWorld.id = 'art-world';
  const keepAtRoot = new Set(['title', 'desc', 'defs']);
  Array.from(art.children).forEach((ch) => {
    if (!keepAtRoot.has(ch.tagName.toLowerCase())) artWorld.appendChild(ch);
  });
  art.appendChild(artWorld);
  const bgEl = $('#background', art);
  const bgBase = bgEl && bgEl.querySelector('rect');
  if (bgBase) {
    bgBase.setAttribute('x', '-360');
    bgBase.setAttribute('y', '-260');
    bgBase.setAttribute('width', '2320');
    bgBase.setAttribute('height', '1420');
  }
  const grainEl = $('#grain-overlay', art);
  if (grainEl) {
    grainEl.querySelectorAll('rect').forEach((r) => {
      r.setAttribute('x', '-360');
      r.setAttribute('y', '-260');
      r.setAttribute('width', '2320');
      r.setAttribute('height', '1420');
    });
  }
  const wrapActor = (id) => {
    const el = $('#' + id, art);
    if (!el) return null;
    const w = document.createElementNS(NS, 'g');
    w.id = id + '-actor';
    el.parentNode.insertBefore(w, el);
    w.appendChild(el);
    return w;
  };
  S.actors = {
    hunefer: wrapActor('hunefer'),
    anubis: wrapActor('anubis'),
    ammit: wrapActor('ammit'),
    thoth: wrapActor('thoth'),
    horus: wrapActor('horus'),
    isis: wrapActor('isis'),
  };
  S.legs = {
    hunefer: {
      legNear: $('.hunefer-leg-near', art), legFar: $('.hunefer-leg-far', art),
      footNear: $('.hunefer-foot-near', art), footFar: $('.hunefer-foot-far', art),
    },
    anubis: {
      legNear: $('.anubis-leg-near', art), legFar: $('.anubis-leg-far', art),
      footNear: $('.anubis-foot-near', art), footFar: $('.anubis-foot-far', art),
    },
    horus: {
      legNear: $('.horus-leg-near', art), legFar: $('.horus-leg-far', art),
      footNear: $('.horus-foot-near', art), footFar: $('.horus-foot-far', art),
    },
    isis: {
      footNear: $('.isis-foot', art), footFar: null,
      gown: $('.isis-gown', art),
    },
  };
  S.A_world = artWorld;
  const A = {
    wing: $('#wing-motion', art),
    assessors: $$('.assessor', art),
    glyphcols: $$('.glyphcol', art),
    beam: $('.scale-beam', art),
    panL: $('.pan-left', art),
    panR: $('.pan-right', art),
    heartPan: $('.heart-in-pan', art),
    hunefer: $('#hunefer', art),
    hArm: $('.hunefer-arm', art),
    chestHeart: $('.chest-heart', art),
    anubis: $('#anubis', art),
    anubisHead: $('.anubis-head', art),
    ammit: $('#ammit', art),
    ammitJaw: $('.ammit-jaw', art),
    ammitTail: $('.ammit-tail', art),
    thoth: $('#thoth', art),
    thothWrite: $('.thoth-write', art),
    horus: $('#horus', art),
    horusGesture: $('.horus-gesture', art),
    osiris: $('#osiris-group', art),
    isis: $('#isis', art),
    shrine: $('#shrine', art),
    bottomText: $('#bottom-text', art),
    groundLines: $('#ground-lines', art),
    bg: $('#background', art),
    grain: $('#grain-overlay', art),
  };
  const X = {
    fxWorld: $('#fx-world', fxHost),
    inkMarks: $$('.inkmark', fxHost),
    inkProgress: $('#ink-progress', fxHost),
    trailDots: $$('#trail circle', fxHost),
    landLines: $$('#land-burst line', fxHost),
    balanceRing: $('#balance-ring', fxHost),
    balLines: $$('#balance-burst line', fxHost),
    vhRing1: $('#vh-ring1', fxHost),
    vhRing2: $('#vh-ring2', fxHost),
    vhTicks: $$('#vh-ticks line', fxHost),
    heart: $('#flying-heart', fxHost),
    title: $('#title', fxHost),
    plaque: $('#title-plaque', fxHost),
    kicker: $('#title-kicker', fxHost),
    latin: $('#title-latin', fxHost),
    chars: $$('.tchar', fxHost),
    medalL: $('#medal-left', fxHost),
    medalR: $('#medal-right', fxHost),
    eyeInner: $('#medal-eye-inner', fxHost),
    featherInner: $('#medal-feather-inner', fxHost),
  };
  S.X = X;
  S.A = A;

  /* Sparkle pool: every glint is a pure function of (t, def). */
  const E = C.events;
  S.sparkDefs = [
    { t: E.balance, x: 724, y: 430, s: 9, life: 0.5 },
    { t: E.balance + 0.125, x: 440, y: 512, s: 8, life: 0.5 },
    { t: E.verdict, x: 582, y: 343, s: 11, life: 0.5 },
    { t: E.verdict + 0.125, x: 770, y: 332, s: 8, life: 0.5 },
    { t: E.verdict + 0.25, x: 438, y: 449, s: 8, life: 0.5 },
    { t: E.verdict + 0.375, x: 1238, y: 758, s: 7, life: 0.5 },
    { t: E.verdict + 0.5, x: 380, y: 338, s: 7, life: 0.5 },
    { t: E.titleIn, x: 362, y: 758, s: 10, life: 0.375 },
    { t: E.titleMedalLeft + 0.125, x: 1238, y: 758, s: 10, life: 0.375 },
    { t: E.titleMain, x: 800, y: 700, s: 8, life: 0.375 },
    { t: E.titleMain + 0.125, x: 492, y: 756, s: 7, life: 0.375 },
    { t: E.titleMain + 0.25, x: 1108, y: 756, s: 7, life: 0.375 },
    { t: E.titleMain + 0.375, x: 452, y: 790, s: 6, life: 0.375 },
    { t: E.titleTag, x: 1152, y: 800, s: 7, life: 0.375 },
    { t: E.titleHold, x: 396, y: 716, s: 8, life: 0.375 },
    { t: 9.125, x: 1210, y: 722, s: 7, life: 0.375 },
    { t: 9.375, x: 520, y: 720, s: 6, life: 0.375 },
    { t: 9.875, x: 1090, y: 792, s: 6, life: 0.375 },
  ];
  const SPARK_PATH = 'M 0 -1 L 0.16 -0.16 L 0.58 0 L 0.16 0.16 L 0 1 L -0.16 0.16 L -0.58 0 L -0.16 -0.16 Z';
  $('#fx-sparkles', fxHost).innerHTML = S.sparkDefs.map((_, i) =>
    `<g class="spark" data-i="${i}" opacity="0"><path d="${SPARK_PATH}" fill="#f7e3aa"/><path d="${SPARK_PATH}" fill="#fff5d8" transform="scale(0.36)"/></g>`
  ).join('');
  X.sparks = $$('.spark', fxHost);
}

/* ------------------------------------------------------------------ */
/* 2. Motion rules                                                    */
/* ------------------------------------------------------------------ */

function applyEnter(el, t, cfg) {
  if (!el) return;
  const n = Math.max(1, Math.round(cfg.dur * FPS));
  const k = framesSince(t, cfg.start);
  const raw = clamp01(k / n);
  const p = easeOutCubic(raw);
  setOpacity(el, k < 0 ? 0 : Math.min(1, raw * 1.6));
  setTransform(el, `translate(${((cfg.dx || 0) * (1 - p)).toFixed(2)} ${((cfg.dy || 0) * (1 - p)).toFixed(2)})`);
}

function armAngle(t, C) {
  const a = C.arm;
  const E = C.events;
  if (t < E.huneferArmUp) return a.introFrom;
  /* intro: 24° -> -12° overshoot, then settle to 0° */
  if (t < a.introEnd) {
    const u = easeOutCubic((t - E.huneferArmUp) / (a.introEnd - E.huneferArmUp));
    return lerp(a.introFrom, a.introOvershoot, u);
  }
  const settleEnd = a.introEnd + 0.25;
  if (t < settleEnd) {
    const u = easeOutCubic((t - a.introEnd) / 0.25);
    return lerp(a.introOvershoot, 0, u);
  }
  if (t < E.heartDetach) return 0;
  if (t < a.offerLowerEnd) {
    return lerp(0, a.offerLower, easeOutCubic((t - E.heartDetach) / (a.offerLowerEnd - E.heartDetach)));
  }
  if (t < a.praiseStart) return a.offerLower;
  if (t < a.praiseEnd) {
    return lerp(a.offerLower, 0, easeOutCubic((t - a.praiseStart) / (a.praiseEnd - a.praiseStart)));
  }
  if (t < E.verdict) return 0;
  const vEnd = E.verdict + 0.25;
  if (t < vEnd) {
    /* small anticipation: rise over the bar, then settle on the hold angle */
    const u = easeOutCubic((t - E.verdict) / 0.25);
    return lerp(0, a.verdictDeg * 1.25, u);
  }
  const sEnd = E.verdict + 0.5;
  if (t < sEnd) {
    const u = easeOutCubic((t - E.verdict - 0.25) / 0.25);
    return lerp(a.verdictDeg * 1.25, a.verdictDeg, u);
  }
  return a.verdictDeg;
}

function headAngle(t, C) {
  const hd = C.head;
  const E = C.events;
  let deg;
  if (t < E.anubisNod) {
    deg = hd.introFrom;
  } else if (t < hd.introEnd) {
    deg = lerp(hd.introFrom, 0, easeOutCubic((t - E.anubisNod) / (hd.introEnd - E.anubisNod)));
  } else {
    deg = 0;
  }
  const n = Math.max(1, Math.round(0.25 * FPS));
  for (const nod of hd.nods) {
    const k = framesSince(t, nod.at);
    if (k >= 0 && k <= n) {
      const u = k / n;
      deg += nod.deg * Math.sin(Math.PI * u);
    }
  }
  return deg;
}

function scaleAngle(t, C) {
  const sc = C.scale;
  if (t < C.heart.land || t >= C.events.balance) return 0;
  const dt = t - sc.settleStart;
  const raw = -sc.ampDeg * Math.exp(-dt / sc.tau) * Math.sin(TAU * sc.freqHz * dt);
  /* settle exactly to zero at the final "balance" cue */
  const tail = clamp01((sc.settleEnd - t) / 0.25);
  return raw * tail;
}

function panOffsets(deg, C) {
  const sc = C.scale;
  const th = deg * Math.PI / 180;
  const cs = Math.cos(th);
  const sn = Math.sin(th);
  const lx = sc.pivot[0] + (-sc.arm) * cs - 1 * sn;
  const ly = sc.pivot[1] + (-sc.arm) * sn + 1 * cs;
  const rx = sc.pivot[0] + (sc.arm) * cs - 1 * sn;
  const ry = sc.pivot[1] + (sc.arm) * sn + 1 * cs;
  return {
    lx: lx - sc.leftHome[0],
    ly: ly - sc.leftHome[1],
    rx: rx - sc.rightHome[0],
    ry: ry - sc.rightHome[1],
  };
}

function bezier(P0, Cp, P1, u) {
  const v = 1 - u;
  return [
    v * v * P0[0] + 2 * v * u * Cp[0] + u * u * P1[0],
    v * v * P0[1] + 2 * v * u * Cp[1] + u * u * P1[1],
  ];
}

function biteAngle(t, def) {
  if (t < def.start || t > def.end) return 0;
  const u = (t - def.start) / (def.end - def.start);
  if (u < 0.5) return def.deg * easeOutCubic(u * 2);
  return def.deg * (1 - easeOutCubic((u - 0.5) * 2));
}

function thothArmAngle(t, C) {
  const th = C.thoth;
  if (t < th.writeStart) return 0;
  if (t < th.liftStart) {
    const phase = (t - th.stampStart) / th.stampStep;
    if (phase < 0) return 0;
    const idx = Math.floor(phase + 1e-6);
    const u = phase - Math.floor(phase);
    const dir = idx % 2 === 0 ? -1 : 1;
    return dir * th.ampDeg * Math.sin(Math.PI * clamp01(u * 1.45));
  }
  if (t < th.liftEnd) {
    return lerp(0, th.liftDeg, easeOutCubic((t - th.liftStart) / (th.liftEnd - th.liftStart)));
  }
  return th.liftDeg;
}

function horusArmAngle(t, C) {
  const h = C.horus;
  if (t < h.gestureStart) return 0;
  if (t < h.overshootEnd) {
    return lerp(0, h.overshootDeg, easeOutCubic((t - h.gestureStart) / (h.overshootEnd - h.gestureStart)));
  }
  if (t < h.settleEnd) {
    return lerp(h.overshootDeg, h.holdDeg, easeOutCubic((t - h.overshootEnd) / (h.settleEnd - h.overshootEnd)));
  }
  return h.holdDeg;
}

function thothBob(t, C) {
  const th = C.thoth;
  if (t < th.writeStart || t >= th.writeEnd) return 0;
  const phase = (t - th.stampStart) / th.stampStep;
  if (phase < 0 || phase >= th.stampCount) return 0;
  const u = phase - Math.floor(phase);
  /* torso dips with every reed stroke, then comes back up on the next 16th */
  return -1.5 * Math.sin(Math.PI * clamp01(u * 1.45));
}

function ammitLunge(t, C) {
  let dx = 0;
  let dy = 0;
  C.ammit.bites.forEach((bite, i) => {
    const u = (t - bite.start) / (bite.end - bite.start);
    if (u > 0 && u < 1) {
      const env = Math.sin(Math.PI * u);
      dx -= (i === 0 ? 13 : 17) * env;
      dy -= 2.0 * env;
    }
  });
  return { dx, dy };
}

function wingScale(t, C) {
  const w = C.wing;
  let sx;
  const k = framesSince(t, w.openStart);
  if (k < 0) {
    sx = w.openPoses[0].sx;
  } else {
    const idx = Math.min(w.openPoses.length - 1, Math.floor(k / 3));
    sx = w.openPoses[idx].sx;
    if (k >= (w.openPoses.length - 1) * 3) {
      /* gentle breathing once open; 0.8% of a half-wing is barely a pixel at the tip */
      sx += w.restSway * Math.sin(TAU * 0.5 * (t - 1.0));
    }
  }
  for (const pulse of w.pulses) {
    const raw = (t - pulse.at) / 0.5;
    if (raw > 0 && raw < 0.72) {
      const u = raw / 0.72;
      sx *= 1 + (pulse.peak - 1) * Math.sin(Math.PI * u);
    }
  }
  return sx;
}

/* ------------------------------------------------------------------ */
/* 3. renderAt(t): the whole film as one pure function                */
/* ------------------------------------------------------------------ */

function renderAt(t) {
  const C = S.cues;
  const A = S.A;
  const X = S.X;
  const E = C.events;
  t = clamp(t, 0, C.duration);

  /* ---- camera: one framing per beat, eased between beats ---- */
  {
    const [cx, cy, cs] = cameraAt(t, C);
    const cam = `translate(800 450) scale(${cs.toFixed(4)}) translate(${(-cx).toFixed(2)} ${(-cy).toFixed(2)})`;
    setTransform(S.A_world, cam);
    setTransform(X.fxWorld, cam);
  }

  /* ---- background ground-line sweep ---- */
  {
    const g = C.enter.ground;
    const raw = clamp01((t - g.start) / (g.dur));
    const sx = lerp(0.035, 1, easeOutCubic(raw));
    setOpacity(A.groundLines, raw <= 0 ? 0 : 1);
    setTransform(A.groundLines, `translate(800 804) scale(${sx.toFixed(4)} 1) translate(-800 -804)`);
  }

  /* ---- hieroglyph columns: ink-stamp reveal in reading order ---- */
  A.glyphcols.forEach((el, i) => {
    const start = C.glyphs.start + i * C.glyphs.stagger;
    const n = Math.max(1, Math.round(C.glyphs.dur * FPS));
    const k = framesSince(t, start);
    if (k < 0) {
      setOpacity(el, 0);
      return;
    }
    const p = easeOutCubic(clamp01(k / n));
    const dy = C.glyphs.shiftY * (1 - p);
    const o = k === 0 ? 0 : (k >= n ? 1 : Math.min(1, 0.66 + C.glyphs.flash + 0.26 * clamp01(k / n)));
    setOpacity(el, o);
    setTransform(el, `translate(0 ${dy.toFixed(2)})`);
  });

  /* ---- the 42 assessors: wave in, later lift in two waves ---- */
  A.assessors.forEach((el, i) => {
    const cfg = C.assessors;
    const kIn = framesSince(t, cfg.inStart + i * cfg.inStagger);
    const nIn = Math.max(1, Math.round(cfg.inDur * FPS));
    let dy = 0;
    let op = 0;
    if (kIn >= 0) {
      const p = easeOutCubic(clamp01(kIn / nIn));
      dy = cfg.inLift * (1 - p);
      op = kIn === 0 ? 0 : Math.min(1, (kIn / nIn) * 1.8);
    }
    for (const waveAt of [E.balance, E.verdict]) {
      const kW = framesSince(t, waveAt + i * cfg.waveStagger);
      const nW = Math.max(1, Math.round(cfg.waveDur * FPS));
      if (kW > 0 && kW < nW) {
        const u = kW / nW;
        dy += cfg.waveLift * Math.sin(Math.PI * u);
      }
    }
    setOpacity(el, op);
    setTransform(el, `translate(0 ${dy.toFixed(2)})`);
  });

  /* ---- winged sun: opens on threes, pulses before balance and verdict ---- */
  {
    const w = C.wing;
    const sx = wingScale(t, C);
    setTransform(A.wing, `translate(${w.center[0]} ${w.center[1]}) scale(${sx.toFixed(4)} 1) translate(${-w.center[0]} ${-w.center[1]})`);
  }

  /* ---- cast entrances (rigid block moves + hard-edged fades) ---- */
  applyEnter(A.shrine, t, C.enter.shrine);
  applyEnter(A.osiris, t, C.enter.osiris);
  applyEnter(A.hunefer, t, C.enter.hunefer);
  applyEnter(A.anubis, t, C.enter.anubis);
  applyEnter(A.ammit, t, C.enter.ammit);
  applyEnter(A.thoth, t, C.enter.thoth);
  applyEnter(A.horus, t, C.enter.horus);
  applyEnter(A.isis, t, C.enter.isis);
  applyEnter(A.bottomText, t, C.enter.bottomText);

  /* ---- Hunefer's raised arm + the heart in his chest ---- */
  {
    const deg = armAngle(t, C);
    setTransform(A.hArm, `rotate(${deg.toFixed(2)} 22 -462)`);
    setOpacity(A.chestHeart, t < C.heart.detach || t >= C.arm.praiseStart ? 1 : 0);
  }

  /* ---- Anubis: read the beam, nod at each beat ---- */
  {
    const deg = headAngle(t, C);
    setTransform(A.anubisHead, `rotate(${deg.toFixed(2)} -2 -646)`);
  }

  /* ---- balance beam and pans ---- */
  let scaleDeg = 0;
  {
    const deg = scaleDeg = scaleAngle(t, C);
    const off = panOffsets(deg, C);
    setTransform(A.beam, `rotate(${deg.toFixed(3)} ${C.scale.pivot[0]} ${C.scale.pivot[1]})`);
    setTransform(A.panL, `translate(${off.lx.toFixed(2)} ${off.ly.toFixed(2)})`);
    setTransform(A.panR, `translate(${off.rx.toFixed(2)} ${off.ry.toFixed(2)})`);
    setOpacity(A.heartPan, t >= C.heart.land ? 1 : 0);
  }

  /* ---- character bodies: whole-figure actor rigs on top of joint rigs ----
     Hunefer recoils and bows, Anubis leans with the beam, Thoth dips on each
     reed stroke, Ammit lunges, Horus steps into his presentation, Isis bows. */
  {
    const act = C.actions;
    const applyActor = (el, def, extraDx = 0, extraDy = 0, extraRot = 0) => {
      if (!el || !def) return;
      const [px, py] = def.pivot;
      const rot = sampleKeys(t, def.rot) + extraRot;
      const dx = sampleKeys(t, def.dx) + extraDx;
      const dy = sampleKeys(t, def.dy) + extraDy;
      setTransform(el, `translate(${dx.toFixed(2)} ${dy.toFixed(2)}) rotate(${rot.toFixed(3)} ${px} ${py})`);
    };
    /* Legs: near leg swings forward (-angle), far leg mirrors it; each foot
       counter-rotates around the ankle so the sole stays nearly flat. */
    const paintLegs = (id, W, g) => {
      const R = S.legs[id];
      if (!R) return;
      const s = Math.sin(g.phase);
      const near = -g.hip * s;
      const far = g.hip * s;
      if (R.legNear) setTransform(R.legNear, `rotate(${near.toFixed(2)} ${W.legNear[0]} ${W.legNear[1]})`);
      if (R.legFar) setTransform(R.legFar, `rotate(${far.toFixed(2)} ${W.legFar[0]} ${W.legFar[1]})`);
      if (R.footNear) setTransform(R.footNear, `rotate(${(-near * g.footKeep).toFixed(2)} ${W.footNear[0]} ${W.footNear[1]})`);
      if (R.footFar) setTransform(R.footFar, `rotate(${(-far * g.footKeep).toFixed(2)} ${W.footFar[0]} ${W.footFar[1]})`);
      if (R.gown) setTransform(R.gown, `rotate(${(g.hip * 0.35 * s).toFixed(2)} 0 -360)`);
    };
    const W = C.walk || {};
    const gH = gaitAt(t, W.hunefer);
    applyActor(S.actors.hunefer, act.hunefer, gH.dx, gH.dy, gH.rot);
    paintLegs('hunefer', W.hunefer, gH);
    const gA = gaitAt(t, W.anubis);
    applyActor(S.actors.anubis, act.anubis, gA.dx, gA.dy, gA.rot + 0.24 * scaleDeg);
    paintLegs('anubis', W.anubis, gA);
    const gHor = gaitAt(t, W.horus);
    applyActor(S.actors.horus, act.horus, gHor.dx, gHor.dy, gHor.rot);
    paintLegs('horus', W.horus, gHor);
    const gI = gaitAt(t, W.isis);
    applyActor(S.actors.isis, act.isis, gI.dx, gI.dy, gI.rot);
    paintLegs('isis', W.isis, gI);
    const lunge = ammitLunge(t, C);
    applyActor(S.actors.ammit, act.ammit, lunge.dx, lunge.dy);
    applyActor(S.actors.thoth, act.thoth, 0, thothBob(t, C));
  }

  /* ---- flying heart: detaches at the half-bar, arcs in three frames ---- */
  {
    const h = C.heart;
    if (t < h.detach || t >= h.land) {
      setOpacity(X.heart, 0);
    } else {
      const k = Math.min(h.scales.length - 1, Math.floor((t - h.detach) / h.step + 1e-6));
      const us = [0, 0.25, 0.5, 0.75];
      const u = us[k];
      const [x, y] = bezier(h.source, h.control, h.target, u);
      const s = h.scales[k];
      const r = h.rotations[k];
      setOpacity(X.heart, 1);
      setTransform(X.heart, `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${r} ) scale(${s})`);
      /* afterimages: little flecks of pigment left behind on the arc */
      X.trailDots.forEach((dot, j) => {
        const uu = clamp01(u - (j + 1) * 0.06);
        const [tx, ty] = bezier(h.source, h.control, h.target, uu);
        setAttr(dot, 'cx', tx.toFixed(2));
        setAttr(dot, 'cy', ty.toFixed(2));
        setAttr(dot, 'r', (2.4 - j * 0.38).toFixed(2));
        setOpacity(dot, (0.7 - j * 0.15) * (k === 0 ? 0 : 1));
      });
    }
    if (t < h.detach || t >= h.land) {
      X.trailDots.forEach((dot) => setOpacity(dot, 0));
    }
  }

  /* ---- Ammit: tail sway + two jaw beats (the heart may be light, but she still snaps) ---- */
  {
    const am = C.ammit;
    let jaw = 0;
    let tail = 4.5 * Math.sin(TAU * 0.75 * (t - 1.0));
    for (const bite of am.bites) {
      const a = biteAngle(t, bite);
      jaw += a;
      const raw = (t - bite.start) / (bite.end - bite.start);
      if (raw > 0 && raw < 1) tail += 12 * Math.sin(Math.PI * raw);
    }
    setTransform(A.ammitJaw, `rotate(${jaw.toFixed(2)} ${am.jawPivot[0]} ${am.jawPivot[1]})`);
    setTransform(A.ammitTail, `rotate(${tail.toFixed(2)} ${am.tailPivot[0]} ${am.tailPivot[1]})`);
  }

  /* ---- Thoth: reed stroke per 8th note, ink stamps, then lifts the pen ---- */
  {
    const th = C.thoth;
    const deg = thothArmAngle(t, C);
    setTransform(A.thothWrite, `rotate(${deg.toFixed(2)} 28 -554)`);
    const board = th.board;
    let done = 0;
    X.inkMarks.forEach((el, k) => {
      const ks = framesSince(t, th.stampStart + k * th.stampStep);
      const ok = ks >= 0;
      setOpacity(el, ok ? 1 : 0);
      if (ok) {
        done = k + 1;
        const col = k % board.cols;
        const row = Math.floor(k / board.cols);
        const bx = board.x + col * board.dx;
        const by = board.y + row * board.dy;
        /* the new ink glyph blooms for two frames on threes, then sits */
        const sc = ks === 0 ? board.scale * 1.34 : ks === 1 ? board.scale * 1.10 : board.scale;
        setTransform(el, `translate(${bx.toFixed(2)} ${by.toFixed(2)}) scale(${sc.toFixed(4)})`);
      }
    });
    const xEnd = board.x - 0.8 + (board.cols * board.dx - 0.8) * (done / th.stampCount);
    setAttr(X.inkProgress, 'x2', xEnd.toFixed(2));
    setOpacity(X.inkProgress, done > 0 ? 0.85 : 0);
  }

  /* ---- Horus presents the justified dead to Osiris ---- */
  {
    const deg = horusArmAngle(t, C);
    setTransform(A.horusGesture, `rotate(${deg.toFixed(2)} 31 -552)`);
  }

  /* ---- balance burst / verdict halo / landing burst ---- */
  {
    const P = C.scale.pivot;
    const h = C.heart;
    /* landing burst around the left pan */
    const kL = framesSince(t, h.land);
    const nL = 9;
    X.landLines.forEach((ln, i) => {
      if (kL <= 0 || kL > nL) {
        setOpacity(ln, 0);
        return;
      }
      const u = clamp01(kL / nL);
      const ang = (i / X.landLines.length) * TAU + 0.2;
      const r0 = 9 + 22 * easeOutCubic(u);
      const r1 = r0 + 8 * (1 - u * 0.5);
      const cx = h.target[0];
      const cy = h.target[1];
      setAttr(ln, 'x1', (cx + r0 * Math.cos(ang)).toFixed(2));
      setAttr(ln, 'y1', (cy + r0 * Math.sin(ang)).toFixed(2));
      setAttr(ln, 'x2', (cx + r1 * Math.cos(ang)).toFixed(2));
      setAttr(ln, 'y2', (cy + r1 * Math.sin(ang)).toFixed(2));
      setOpacity(ln, Math.pow(1 - u, 1.1));
    });
    /* balance burst: ray ring + expanding ring, fanfare for the tie */
    const kB = framesSince(t, E.balance);
    const nB = 12;
    if (kB > 0 && kB <= nB) {
      const u = clamp01(kB / nB);
      const r0 = 19 + 26 * easeOutCubic(u);
      const r1 = r0 + 8 * (1 - u * 0.45);
      X.balLines.forEach((ln, i) => {
        const ang = (i / X.balLines.length) * TAU + 0.06;
        setAttr(ln, 'x1', (P[0] + r0 * Math.cos(ang)).toFixed(2));
        setAttr(ln, 'y1', (P[1] + r0 * Math.sin(ang)).toFixed(2));
        setAttr(ln, 'x2', (P[0] + r1 * Math.cos(ang)).toFixed(2));
        setAttr(ln, 'y2', (P[1] + r1 * Math.sin(ang)).toFixed(2));
        setOpacity(ln, Math.pow(1 - u, 1.05));
      });
      setAttr(X.balanceRing, 'r', (18 + 42 * easeOutCubic(u)).toFixed(2));
      setOpacity(X.balanceRing, (1 - u) * 0.9);
    } else {
      X.balLines.forEach((ln) => setOpacity(ln, 0));
      setOpacity(X.balanceRing, 0);
    }
    /* verdict halo: double ring and radial ticks around the pivot */
    const kV = framesSince(t, E.verdict);
    const nV = 18;
    if (kV > 0 && kV <= nV) {
      const u = clamp01(kV / nV);
      const e = easeOutCubic(u);
      setAttr(X.vhRing1, 'r', (60 + 18 * e).toFixed(2));
      setAttr(X.vhRing2, 'r', (90 + 24 * e).toFixed(2));
      setOpacity(X.vhRing1, Math.pow(1 - u, 1.3) * 0.95);
      setOpacity(X.vhRing2, Math.pow(1 - u, 1.3) * 0.7);
      const rIn = 53 + 8 * e;
      const rot = 0.16 * e;
      X.vhTicks.forEach((ln, i) => {
        const ang = (i / X.vhTicks.length) * TAU + rot;
        setAttr(ln, 'x1', (P[0] + rIn * Math.cos(ang)).toFixed(2));
        setAttr(ln, 'y1', (P[1] + rIn * Math.sin(ang)).toFixed(2));
        setAttr(ln, 'x2', (P[0] + (rIn + 7.5) * Math.cos(ang)).toFixed(2));
        setAttr(ln, 'y2', (P[1] + (rIn + 7.5) * Math.sin(ang)).toFixed(2));
        setOpacity(ln, Math.pow(1 - u, 1.2) * 0.95);
      });
    } else {
      setOpacity(X.vhRing1, 0);
      setOpacity(X.vhRing2, 0);
      X.vhTicks.forEach((ln) => setOpacity(ln, 0));
    }
  }

  /* ---- colour sparkles ---- */
  S.sparkDefs.forEach((def, i) => {
    const el = X.sparks[i];
    const n = Math.max(1, Math.round(def.life * FPS));
    const k = framesSince(t, def.t);
    if (k < 0 || k > n) {
      setOpacity(el, 0);
      return;
    }
    const u = clamp01(k / n);
    const grow = easeOutCubic(clamp01(u * 2.2));
    const shrink = 1 - 0.55 * easeOutCubic(clamp01((u - 0.45) * 2));
    const sc = def.s * grow * shrink;
    setOpacity(el, Math.pow(Math.sin(Math.PI * clamp01(u)), 0.65));
    setTransform(el, `translate(${def.x} ${def.y}) rotate(${(-18 + 36 * u).toFixed(1)}) scale(${Math.max(0.001, sc).toFixed(3)})`);
  });

  /* ---- title register ---- */
  {
    const T = C.title;
    if (t < E.titleIn) {
      setOpacity(X.title, 0);
    } else {
      const k = framesSince(t, E.titleIn);
      /* 不滑动、不弹跳：颜料在灰泥上由中心向两侧铺开，最后定格为一栏题记。 */
      const np = 12;
      const pp = easeOutCubic(clamp01(k / np));
      setOpacity(X.title, pp);
      const spread = 0.86 + 0.14 * pp;
      setTransform(X.plaque, `translate(800 850) scale(${spread.toFixed(4)} 1) translate(-800 -850)`);
      /* 眉题 */
      const kk = framesSince(t, E.titleKicker);
      const nk = 6;
      if (kk > 0 && kk < nk) {
        const p = easeOutCubic(kk / nk);
        setOpacity(X.kicker, p);
        setTransform(X.kicker, `translate(0 ${(4 * (1 - p)).toFixed(2)})`);
      } else {
        setOpacity(X.kicker, kk >= nk ? 1 : 0);
        setTransform(X.kicker, 'translate(0 0)');
      }
      /* 平涂圆章 */
      const medalPose = (el, t0) => {
        const km = framesSince(t, t0);
        if (km < 0) {
          setOpacity(el, 0);
          return;
        }
        const nm = 5;
        const pm = easeOutCubic(clamp01(km / nm));
        const s = 0.90 + 0.10 * pm;
        const r = -5 * (1 - pm);
        const cx = el === X.medalL ? T.medalLeft[0] : T.medalRight[0];
        const cy = el === X.medalL ? T.medalLeft[1] : T.medalRight[1];
        setOpacity(el, clamp01((km + 1) / 3));
        setTransform(el, `translate(${cx} ${cy}) rotate(${r.toFixed(2)}) scale(${s.toFixed(3)})`);
      };
      medalPose(X.medalL, E.titleMedalLeft);
      medalPose(X.medalR, E.titleMedalLeft + 0.125);
      /* 题字逐字写出：轻微收笔，不放大弹跳 */
      X.chars.forEach((el, i) => {
        const kc = framesSince(t, E.titleMain + i * T.charStagger);
        if (kc < 0) {
          setOpacity(el, 0);
          return;
        }
        const nc = 5;
        const pc = easeOutCubic(clamp01(kc / nc));
        const sc = 1 + (T.charScaleFrom - 1) * (1 - pc);
        const rot = -1.4 * (1 - pc);
        const cx = T.charX[i];
        setOpacity(el, clamp01((kc + 1) / 3));
        setTransform(el, `translate(${cx} 842) rotate(${rot.toFixed(2)}) scale(${sc.toFixed(3)}) translate(${-cx} -842)`);
      });
      /* 拉丁副题 */
      const kl = framesSince(t, E.titleTag);
      const nl = 6;
      if (kl < 0) {
        setOpacity(X.latin, 0);
      } else {
        const p = easeOutCubic(clamp01(kl / nl));
        setOpacity(X.latin, p);
        setAttr(X.latin, 'letter-spacing', lerp(8.5, 3.2, p).toFixed(2));
        setTransform(X.latin, `translate(0 ${(3 * (1 - p)).toFixed(2)})`);
      }
      /* 荷鲁斯之眼在结尾眨一次 */
      const kb = framesSince(t, E.titleBlink);
      const syTable = [1, 0.12, 0.12, 1];
      const sy = syTable[Math.min(syTable.length - 1, Math.max(0, kb))];
      setTransform(X.eyeInner, `scale(1 ${sy})`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* 4. Boot                                                            */
/* ------------------------------------------------------------------ */

async function init() {
  const artHost = document.getElementById('art-host');
  artHost.innerHTML = window.__EGYPT_ART__;
  S.fx = window.__EGYPT_FX__;
  S.cues = await (await fetch('./cues.json', { cache: 'no-store' })).json();
  const C = S.cues;
  setupFX(C);

  await document.fonts.load('700 60px "Noto Serif SC"', C.title.main);
  await document.fonts.load('500 15px "Noto Serif SC"', C.title.kicker);
  await document.fonts.load('600 17px "Noto Serif SC"', C.title.latin);
  await document.fonts.ready;

  window.DEMO = {
    width: 1920,
    height: 1080,
    fps: C.fps,
    duration: C.duration,
    title: C.title.title,
  };
  window.renderAt = (t) => renderAt(t);

  const params = new URLSearchParams(location.search);
  const qt = parseFloat(params.get('t'));
  renderAt(Number.isFinite(qt) ? qt : 0);
  window.__ready = true;

  if (params.get('play') === '1') {
    const t0 = performance.now();
    const tick = (now) => {
      renderAt(((now - t0) / 1000) % C.duration);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

init().catch((err) => {
  console.error('Egyptian mural init failed', err && err.stack || err);
  window.__error = String(err && err.message || err);
});
