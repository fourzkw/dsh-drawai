import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseFragment } from 'parse5'
import { compileWebScene, validateWebScene } from '../src/motion/web-scene.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { webTweenPose } from '../src/motion/web-tweens.js'

const pathA = 'M 12 93 C 70 8 90 28 150 98 Q 180 122 231 77 L 250 144 Z'
const pathB = 'M 22 73 C 92 92 82 78 170 48 Q 190 42 235 98 L 225 134 Z'
const markup = `<svg data-width="320" data-height="180" data-duration="2.5" viewBox="0 0 320 180">
  <defs><linearGradient id="warm"><stop id="hot" offset="0.2" stop-color="#189b32"/><stop offset="1" stop-color="#03f"/></linearGradient></defs>
  <path id="test" d="${pathA}" stroke="url(#warm)" fill="none"/>
  <circle id="orb" r="8" cx="61" cy="53" fill="#123456"/>
  <polygon id="mark" points="20,31 60,25 94,50"/>
  <line id="ray" x1="12" x2="250" y1="101" y2="137" stroke="#fff"/>
</svg>`
const operations = `tl.fromTo('#test',{attr:{d:'${pathA}'}},{attr:{d:'${pathB}'},duration:1.5,ease:'sine.inOut'},0)
  .to('#orb',{attr:{r:31,cx:207,cy:142,fill:'#b8d6a0'},duration:1,repeat:1,yoyo:true,ease:'power2.out'},0)
  .to('#mark',{attr:{points:'51,108 88,68 177,112'},duration:2,ease:'none'},0)
  .to('#hot',{attr:{offset:.8,'stop-color':'#dc3128'},duration:2,ease:'none'},0)
  .to('#ray',{attr:{x1:192,y2:42},duration:.75,ease:'power1.in'},0)
  .to('#ray',{attr:{x1:'-=66',y2:72},duration:1,ease:'power1.inOut'},.75);`
const timeline = `const tl=gsap.timeline({paused:true});`
const script = (body) => `<script>${timeline}${body}</script>`
const compile = (body) => compileWebScene(parseFragment(markup + script(body)))
const graphic = compile(operations)
const { scene } = graphic
assert.equal(scene.motion.length, 6)
const byLayer = (layer) => scene.motion.filter((item) => item.layer === layer)
assert.equal(webTweenPose(byLayer('ray'), 2)['attr.x1'], 126)
assert.equal(webTweenPose(byLayer('orb'), 1)['attr.fill'], '#b8d6a0')
assert.equal(webTweenPose(byLayer('orb'), 0)['attr.r'], 8)
assert.equal(webTweenPose(byLayer('test'), .75)['attr.d'], 'M 17 83 C 81 50 86 53 160 73 Q 185 82 233 87.5 L 237.5 139 Z')
const changed = graphicOptions(graphic, { tweens: { 1: { to: { 'attr.r': 58, 'attr.fill': '#3cf' } } } })
assert.equal(webTweenPose([changed.scene.motion[1]], 1)['attr.r'], 58)
assert.equal(webTweenPose(byLayer('orb'), 1)['attr.r'], 31)
assert.throws(() => graphicOptions(graphic, { tweens: { 1: { to: { 'attr.r': -1 } } } }))
assert.throws(() => graphicOptions(graphic, { tweens: { 0: { to: { 'attr.d': 'M 0 0 L 380 342' } } } }))
assert.throws(() => graphicOptions(graphic, { tweens: { 1: { to: { 'attr.fill': 'none' } } } }))
for (const text of ['M 20 31 L 20', 'M 0 1 A 10 20 0 0 1 40 50', 'L 0 1', 'M 0 1 L 1e999 0', 'M 2 3 Z 1 2',
  'M0,0,,20,36', 'M 3 4 Q 5 7 8', 'M 2 3 Z,', 'M 3 5 ' + '2 4 '.repeat(260)]) {
  assert.throws(() => compile(`tl.set('#test',{attr:{d:'${text}'}})`), /SVG/)
}
for (const body of [
  "tl.to('#orb',{attr:{r:-1}})", "tl.set('#orb',{attr:{d:'M 3 4'}})", "tl.set('#test',{attr:{style:'display:none'}})",
  "tl.to('#orb',{attr:{fill:'url(#warm)'}})", "tl.set('#mark',{attr:{points:'2 3 5'}})",
  "tl.to('#mark',{attr:{points:'2 3 4 5'}})", "tl.to('#test',{attr:{d:'M 0 0 S 2 3 4 5'}})",
  "tl.set('#test',{attr:{href:'file:abc'}})", "tl.set('#orb',{attr:{onclick:'x'}})",
  "tl.set('#orb',{attr:{'__proto__':'n'}})", "tl.set('#hot',{attr:{offset:1.1}})", "tl.set('#orb',{attr:{cx:'2px'}})",
  "tl.set('#orb',{attr:{}})", "tl.to('#orb',{attr:{r:44},duration:1},0).to('#orb',{attr:{r:32},duration:1},.8)",
]) assert.throws(() => compile(body), /HTML 动画/)
for (const bad of ['attr.onerror', 'attr.style', 'attr.href', 'attr.__proto__', 'attr.fill', 'attr.points']) {
  const edit = structuredClone(scene)
  edit.motion[1].from[bad] = edit.motion[1].to[bad] = 'not-an-attribute'
  assert.throws(() => validateWebScene(edit), /SVG/)
}
const relative = compile(`tl.fromTo('#test',{attr:{d:'m-1 0q8-1 2 8z'}},{attr:{d:'m-3 4q2-3 2 6z'},duration:1,ease:'none'})`)
assert.equal(webTweenPose(relative.scene.motion, .5)['attr.d'], 'm -2 2 q 5 -2 2 7 z')
assert.throws(() => compileWebScene(parseFragment('<div id="test" data-width="20" data-height="20" data-duration="2"></div>' +
  script("tl.set('#test',{attr:{cx:2}})"))), /SVG/)
console.log('PASS 渐变、填色、位置、半径、多边形和同结构路径，拒绝越界、未验证属性及结构不匹配')

if (process.argv.includes('--reference')) {
  const { openBrowser } = await import('@remotion/renderer')
  const { headlessBrowserOptions } = await import('../src/motion/headless-browser.js')
  const { browserExecutable } = await import('../src/motion/capture.js')
  const gsap = process.env.DRAWAI_GSAP_PATH
  assert.ok(gsap && existsSync(gsap), '请设置 DRAWAI_GSAP_PATH 指向本机 gsap.min.js')
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync(resolve('.tmp', 'attribute-reference-'))
  const browser = await openBrowser('chrome', headlessBrowserOptions(browserExecutable(), { logLevel: 'error' }))
  try {
    // The local fixture contains only the constant markup and test calls above.
    const page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0,
      onBrowserLog: null, onLog: () => {} })
    const file = join(dir, 'compare.html')
    writeFileSync(file, '<!doctype html><script src="' + pathToFileURL(gsap).href + '"></script>' +
      markup + script(operations + 'window.tween=tl;'))
    await page.goto({ url: pathToFileURL(file).href, timeout: 15000 })
    const samples = await page.evaluate(async () => {
      const ctx = document.createElement('canvas').getContext('2d')
      const pick = (id, keys) => keys.map((key) => {
        const raw = document.getElementById(id).getAttribute(key)
        if (key === 'fill' || key === 'stop-color') { ctx.fillStyle = raw; return ctx.fillStyle }
        return raw
      })
      const output = []
      for (let i = 0; i <= 500; i++) {
        const t = (i * 173 % 501) / 250
        window.tween.seek(t)
        output.push([t, ...pick('test', ['d']), ...pick('orb', ['cx', 'cy', 'r', 'fill']), ...pick('mark', ['points']),
          ...pick('hot', ['offset', 'stop-color']), ...pick('ray', ['x1', 'y2'])])
      }
      return output
    })
    const values = (str) => String(str).match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi).map(Number)
    const color = (str) => [1, 3, 5].map((i) => parseInt(str.slice(i, i + 2), 16))
    const pairs = [['test', 'd'], ['orb', 'cx'], ['orb', 'cy'], ['orb', 'r'], ['orb', 'fill'],
      ['mark', 'points'], ['hot', 'offset'], ['hot', 'stop-color'], ['ray', 'x1'], ['ray', 'y2']]
    let compared = 0, max = 0, maxColor = 0
    for (const [t, ...row] of samples) pairs.forEach(([layer, key], i) => {
      const field = webTweenPose(byLayer(layer), t)['attr.' + key]
      const paint = key === 'fill' || key === 'stop-color'
      const parse = paint ? color : values
      const expected = parse(row[i]), actual = parse(field)
      assert.equal(actual.length, expected.length)
      for (let j = 0; j < actual.length; j++) {
        const error = Math.abs(expected[j] - actual[j])
        assert.ok(error <= (paint ? 1 : .00011), JSON.stringify({ t, key, actual, expected }))
        if (paint) maxColor = Math.max(maxColor, error)
        else max = Math.max(max, error)
        compared++
      }
    })
    console.log('PASS 与真实 GSAP AttrPlugin 乱序定位比较', { times: samples.length, compared, max, maxColor })
  } finally {
    await browser.close({ silent: true })
    await rm(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
