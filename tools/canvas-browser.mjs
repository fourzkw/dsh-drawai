// Mount the production canvas in a real browser with a local, in-memory document.
// Only the host I/O is stubbed. All edits go through the actual UI and its undo stack.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { build } from 'esbuild'
import { openBrowser } from '@remotion/renderer'
import { headlessBrowserOptions } from '../src/motion/headless-browser.js'
import { composeClientBody } from './build.mjs'

export async function withCanvas(document, run, options = {}) {
  const initial = { version: 2, revision: 'initial', meta: { pinned: true },
    layers: [{ id: '1', name: '画布', visible: true, locked: false }], nodes: [], edges: [], ...document }
  const entry = `import ReactRuntime from 'react';import {createRoot} from 'react-dom/client';
const module={exports:{}};const require=()=>ReactRuntime;
${options.body || composeClientBody()}
// Existing tests use Chinese menu labels, independent of the browser locale.
drawaiSetHostLanguage(${JSON.stringify(options.hostLanguage ?? 'zh-CN')});
client={get:()=>undefined,interval:()=>()=>{},timeout:(fn,ms)=>{const id=setTimeout(fn,ms);return ()=>clearTimeout(id)}};
window.saved=${JSON.stringify(initial)};
window.writes=0;
window.canvasErrors=[];window.addEventListener('error',e=>window.canvasErrors.push(e.message));
window.fetch=async(_url,options)=>{
 const req=JSON.parse(options.body);
 if(req.doc){window.saved=JSON.parse(JSON.stringify(req.doc));window.writes++}
 return {ok:true,json:async()=>({ok:true,exists:true,doc:window.saved,revision:'test',pageIndex:0,pageCount:1,pageNames:['画布'],jobs:[],focus:null,...${JSON.stringify(options.host || {})}})};
};
document.head.appendChild(Object.assign(document.createElement('style'),{textContent:CSS+(typeof creatorCss==='string'?creatorCss:'')+'body{margin:0;background:#f6f5f9;font:14px system-ui}'}));
createRoot(document.getElementById('app')).render(React.createElement(CanvasView,{sessionId:'test',path:'demo.drawai',active:true}));`
  const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'js' },
    bundle: true, write: false, platform: 'browser', format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' }, logOverride: { 'duplicate-object-key': 'silent' } })
  const server = createServer((req, res) => {
    if (options.serve?.(req, res)) return
    res.setHeader('Content-Type', 'text/html;charset=utf-8')
    res.end('<!doctype html><div id="app" style="position:absolute;inset:0"></div><script>' + bundle.outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script>')
  })
  await new Promise((resolve, reject) => { server.on('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const executable = process.env.DRAWAI_CHROME_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => existsSync(path))
  let browser
  try {
    browser = await openBrowser('chrome', headlessBrowserOptions(executable, { logLevel: 'error' }))
    const page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0, onBrowserLog: null, onLog: () => {} })
    const viewport = (width, height) => page.setViewport({ width, height, deviceScaleFactor: 1 })
    await viewport(options.width || 1200, options.height || 800)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto({ url: 'http://127.0.0.1:' + server.address().port, timeout: 30000 })
    const send = (method, args) => page._client().send(method, args)
    const evaluate = (fn, arg) => page.evaluate(fn, arg)
    const waitFor = async (predicate, arg) => {
      const start = Date.now()
      do {
        if (await evaluate(predicate, arg)) return
        if (errors.length) break
        await new Promise(resolve => setTimeout(resolve, 24))
      } while (Date.now() - start < 6000)
      const state = await evaluate(() => ({ ready: document.readyState, content: document.body.innerText.slice(0, 280), writes: window.writes, errors: window.canvasErrors }))
      throw new Error('Timed out: ' + predicate + '\n' + errors.join('\n') + '\n' + JSON.stringify(state))
    }
    const tick = () => evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))
    const box = async selector => {
      const rect = await evaluate(selector => {
        const el = window.document.querySelector(selector)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, left: r.left, right: r.right, bottom: r.bottom, w: r.width, h: r.height }
      }, selector)
      assert.ok(rect, 'missing element ' + selector)
      return rect
    }
    const mouse = (type, point, opts) => send('Input.dispatchMouseEvent', {
      type, x: point.x, y: point.y, button: 'left', clickCount: 1, ...opts,
    })
    const click = async (target, count = 1) => {
      const point = typeof target === 'string' ? await box(target) : target
      for (let clickCount = 1; clickCount <= count; clickCount++) {
        await mouse('mousePressed', point, { clickCount })
        await mouse('mouseReleased', point, { clickCount })
      }
      await tick()
    }
    const drag = async (start, end, opts = {}) => {
      await mouse('mousePressed', start, opts)
      for (const k of [.2, .6, 1]) await mouse('mouseMoved', { x: start.x + (end.x - start.x) * k, y: start.y + (end.y - start.y) * k }, opts)
      await mouse('mouseReleased', end, opts)
      await tick()
    }
    const key = async (key, modifiers = 0) => {
      const code = key === ' ' ? 'Space' : /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key
      const windowsVirtualKeyCode = ({ Enter: 13, Escape: 27, Backspace: 8, F2: 113, Delete: 46, ArrowRight: 39, ArrowLeft: 37 })[key] ?? key.toUpperCase().charCodeAt(0)
      const text = modifiers & 6 ? '' : key === 'Enter' ? '\r' : key.length === 1 ? key : ''
      const base = { key, code, modifiers, windowsVirtualKeyCode }
      await send('Input.dispatchKeyEvent', { ...base, type: 'keyDown', text })
      await send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' })
      await tick()
    }
    const insert = async text => { await send('Input.insertText', { text }); await tick() }
    const shot = async name => {
      if (!process.env.DRAWAI_SCREENSHOTS) return
      mkdirSync('.tmp/canvas-checks', { recursive: true })
      const { value: { data } } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      writeFileSync('.tmp/canvas-checks/' + name + '.png', Buffer.from(data, 'base64'))
    }
    await waitFor(() => !!window.document.querySelector('.drawai-canvas > svg'))
    await tick()
    try { await run({ page, send, viewport, evaluate, waitFor, tick, box, click, drag, mouse, key, insert, shot }) }
    catch (error) { await shot('failure'); throw error }
    assert.deepEqual(errors, [], 'no uncaught browser errors')
  } finally {
    if (browser) await browser.close({ silent: true })
    await new Promise(resolve => server.close(resolve))
  }
}
