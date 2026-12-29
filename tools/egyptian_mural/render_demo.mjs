#!/usr/bin/env node
/**
 * 25-egyptian-mural — 无依赖逐帧渲染 + 编码脚本
 *
 * 原理：Chrome 启动时开 --remote-debugging-port，Node 通过内置 WebSocket
 * 连接 CDP；每帧调用页面暴露的纯函数 window.renderAt(t) 并用
 * Page.captureScreenshot 截取 1920×1080 画面，最后交给 ffmpeg 合成。
 *
 * 环境：Node >= 22（内置 WebSocket / fetch）、Chrome 或 Edge、ffmpeg、python（仅用于起本地静态服务器）。
 * 用法：
 *   node tools/egyptian_mural/render_demo.mjs
 *   node tools/egyptian_mural/render_demo.mjs --base http://127.0.0.1:8123 --fps 24 --width 1920 --height 1080
 *   node tools/egyptian_mural/render_demo.mjs --chrome "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const DEMO_REL = 'demos/25-egyptian-mural';
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const FPS = Number(opt('fps', 24));
const DURATION = Number(opt('duration', 10));
const WIDTH = Number(opt('width', 1920));
const HEIGHT = Number(opt('height', 1080));
const PORT = Number(opt('port', 9333));
const OUT_DIR = path.resolve(REPO, opt('out', `${DEMO_REL}/out`));
const FRAMES_DIR = path.join(OUT_DIR, 'frames');
const MP4 = path.join(OUT_DIR, opt('mp4', 'weighing_of_the_heart.mp4'));
const AUDIO = path.resolve(REPO, opt('audio', `${DEMO_REL}/out/audio.wav`));
const FRAMES = Math.round(FPS * DURATION);
const BASE = (opt('base', '') || '').replace(/\/+$/, '');

function findChrome() {
  const explicit = opt('chrome', process.env.CHROME_PATH || '');
  if (explicit && existsSync(explicit)) return explicit;
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error('找不到 Chrome/Edge，请用 --chrome 指定路径或设置 CHROME_PATH');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs = 20000, step = 150) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await sleep(step);
  }
  throw new Error(`等待超时：${last?.message || 'condition not met'}`);
}

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => { this.ws.addEventListener('open', res, { once: true }); this.ws.addEventListener('error', rej, { once: true }); });
    this.ws.addEventListener('message', (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`)); else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, awaitPromise = false) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error(`页面脚本错误：${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result?.value;
  }
  close() { try { this.ws?.close(); } catch {} }
}

let server = null, chrome = null;
let tmpProfile = null;
try {
  mkdirSync(FRAMES_DIR, { recursive: true });
  let base = BASE;
  if (!base) {
    const port = Number(opt('http-port', 8123));
    base = `http://127.0.0.1:${port}`;
    try { await fetch(`${base}/${DEMO_REL}/index.html`, { signal: AbortSignal.timeout(600) }); }
    catch {
      server = spawn('python', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: REPO, stdio: 'ignore' });
      await waitFor(async () => (await fetch(`${base}/${DEMO_REL}/index.html`, { signal: AbortSignal.timeout(600) })).ok, 10000);
    }
  }
  tmpProfile = path.join(os.tmpdir(), `egyptian-wh-cdp-${process.pid}`);
  rmSync(tmpProfile, { recursive: true, force: true });
  const chromePath = findChrome();
  const chromeArgs = [
    '--headless=new', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--disable-crash-reporter', '--disable-breakpad', '--allow-file-access-from-files',
    `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*', `--user-data-dir=${tmpProfile}`,
    `--window-size=${WIDTH},${HEIGHT}`, '--force-device-scale-factor=1', 'about:blank',
  ];
  chrome = spawn(chromePath, chromeArgs, { stdio: 'ignore' });
  const targets = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(800) })).json();
    return list.find((x) => x.type === 'page') ? list : null;
  }, 20000);
  const page = targets.find((x) => x.type === 'page');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  const url = `${base}/${DEMO_REL}/index.html?render=1`;
  await cdp.send('Page.navigate', { url });
  await waitFor(async () => (await cdp.eval('window.__ready === true && typeof window.renderAt === "function"')), 25000);
  await cdp.eval('document.fonts.ready.then(() => true)', true);
  console.log(`[render] ${WIDTH}x${HEIGHT} @ ${FPS}fps × ${FRAMES} frames → ${MP4}`);
  for (let f = 0; f < FRAMES; f++) {
    const t = f / FPS;
    await cdp.eval(`(async () => { window.renderAt(${t}); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return true; })()`, true);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    writeFileSync(path.join(FRAMES_DIR, `frame_${String(f).padStart(4, '0')}.png`), Buffer.from(shot.data, 'base64'));
    if (f % 24 === 0 || f === FRAMES - 1) console.log(`[render] frame ${f + 1}/${FRAMES} (t=${t.toFixed(3)}s)`);
  }
  await cdp.send('Browser.close').catch(() => {});
  cdp.close();
  if (!existsSync(AUDIO)) throw new Error(`缺少音频：${AUDIO}（先运行 python ${DEMO_REL}/audio.py）`);
  const ffArgs = [
    '-y', '-hide_banner', '-loglevel', 'error', '-stats',
    '-framerate', String(FPS), '-i', path.join(FRAMES_DIR, 'frame_%04d.png'),
    '-i', AUDIO,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    '-c:a', 'aac', '-b:a', '256k', '-ar', '48000',
    '-t', String(DURATION), MP4,
  ];
  const ff = spawnSync(opt('ffmpeg', 'ffmpeg'), ffArgs, { stdio: 'inherit' });
  if (ff.status !== 0) throw new Error(`ffmpeg 退出码 ${ff.status}`);
  if (!flag('keep-frames')) rmSync(FRAMES_DIR, { recursive: true, force: true });
  console.log(`[ok] ${MP4}`);
} finally {
  try { chrome?.kill(); } catch {}
  try { server?.kill(); } catch {}
  if (tmpProfile) rmSync(tmpProfile, { recursive: true, force: true });
}
