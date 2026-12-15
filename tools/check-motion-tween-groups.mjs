import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { parseFragment } from 'parse5'
import { compileWebScene, validateWebScene } from '../src/motion/web-scene.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { tweenFrames, tweenSpan, webEaseAt, webEaseNames, webTweenPose } from '../src/motion/web-tweens.js'

const compile = (html) => compileWebScene(parseFragment(html))
const html = readFileSync(new URL('../examples/motion/refraction.html', import.meta.url), 'utf8')
const original = compile(html)
const tracks = original.scene.motion
const lenses = tracks.filter((t) => t.layer.startsWith('lens-'))
assert.equal(tracks.length, 43)
assert.equal(lenses.length, 34)
assert.deepEqual(lenses.slice(0, 2).map((t) => t.start), [.88, .8640518])
assert.equal(lenses[8].start, .05)
assert.equal(lenses[8].ease, 'sine.out')
assert.equal(lenses[16].start, .88)
assert.equal(lenses[17].start, 2.518)
assert.equal(lenses[33].start, 1.75)
assert.ok(!JSON.stringify(original).includes('gsap'))
// A change to a single segment does not alter any other target or instance.
const custom = graphicOptions(original, { tweens: { 14: { to: { rotationY: 10 }, ease: 'elastic.out' } } })
assert.equal(custom.scene.motion[14].to.rotationY, 10)
assert.equal(custom.scene.motion[13].to.rotationY, 0)
assert.equal(original.scene.motion[14].to.rotationY, 0)
const light = tracks.filter((t) => t.layer === 'disc')
assert.equal(tweenSpan(light[1]), 1.96)
assert.deepEqual([2.61, 3.71, 1.75, 2.79].map((t) => webTweenPose(light, t).x), [65, 0, 0, 65])
for (const ease of webEaseNames) {
  assert.equal(webEaseAt(ease, 0), 0)
  assert.equal(webEaseAt(ease, 1), 1)
  assert.ok(Number.isFinite(webEaseAt(ease, .28)))
}
const scene = (op) => compile('<div data-width="300" data-height="200" data-duration="5">' +
  '<b class="dot"></b>'.repeat(5) + '<i></i></div><script>const tl=gsap.timeline({paused:true});tl.' + op + '</script>').scene
const demo = scene("addLabel('开始',.2).set('.dot',{x:4,stagger:0},0)" +
  ".to('.dot',{x:'+=10',duration:.6,delay:.1,stagger:-.1},'开始+=.1')" +
  ".fromTo('i',{yPercent:20},{yPercent:50,duration:.6},'<+.1')" +
  ".to('i',{yPercent:'-=4',duration:.25},'>+=.1')" +
  ".to('i',{yPercent:0,duration:.25},'+=.1')")
assert.deepEqual(demo.motion.slice(5).map((v) => v.start), [.8, .7, .6, .5, .4, .5, 1.2, 1.55])
assert.deepEqual(demo.motion[6].to, { x: 14 })
assert.deepEqual(demo.motion[11].to, { yPercent: 46 })
const settle = scene("fromTo('i',{x:0},{x:80,duration:.1,ease:'elastic.out'},.2)")
assert.equal(webTweenPose(settle.motion, .3).x, 80)
const extra = ['back.out(2.3)', 'back(0)', 'back.in(3.5)', 'back.inOut(.25)', 'steps(4)', 'steps(11)',
  'elastic.in(.75)', 'elastic.out(1,.32)', 'elastic.out(1.4,0.32)', 'elastic.inOut(0.5,0.45)', 'elastic.inOut(2, .52)']
const together = scene("fromTo('.dot',{x:0},{x:9,duration:.4,ease:'back.out(2.3)'})")
assert.deepEqual(together.motion.map((row) => row.start), [0, 0, 0, 0, 0])
const round = scene("fromTo('.dot',{x:0},{x:9,duration:.4,stagger:.1,repeat:1,repeatDelay:.2,yoyo:true})" +
  ".fromTo('i',{y:0},{y:1,duration:.1},'>')")
assert.deepEqual(round.motion[1].groupGap, [.1, .3])
assert.equal(round.motion[5].start, 1.8)
assert.ok(Math.abs(tweenSpan(round.motion[0]) - 1.8) < 1e-10)
assert.ok(Math.abs(tweenSpan(round.motion[4]) - 1) < 1e-10)
const locate = (clip, graphic = {}, track = { start: 1, duration: 1 }) =>
  tweenFrames(track, { rate: 1, scene: { duration: 5 }, ...graphic }, { startFrame: 100, durationFrames: 100, ...clip }, 20)
assert.deepEqual(locate({}), [120, 130, 140])
assert.deepEqual(locate({}, { reverse: true }), [159, 169, 179])
assert.deepEqual(locate({ inOffset: 31 }), [100, 105, 109])
assert.deepEqual(locate({ durationFrames: 28 }), [120, 124, 127])
assert.deepEqual(locate({ inOffset: 90 }, { loop: true }), [130, 140, 150])
assert.deepEqual(locate({}, { rate: 2 }), [110, 115, 120])
assert.deepEqual(locate({ inOffset: 5, speed: 2 }, { rate: 2 }), [103, 106, 108])
assert.equal(locate({ inOffset: 60 }), null)
assert.equal(locate({ durationFrames: 19 }), null)
assert.deepEqual(locate({ inOffset: 10 }, { loop: true, scene: { duration: 1e-12 } }, { start: 0, duration: 1 }), [100, 100, 100])
console.log('PASS 动画段定位按切分、倍速、循环、反向与时间线边界取可见范围')
for (const t of [0, .14, .25, .3, .4, .75, .86, .9]) {
  for (const row of round.motion.slice(0, 5)) assert.ok(Math.abs(webTweenPose([row], t).x - webTweenPose([row], 1.8 - t).x) < .00001)
}
assert.throws(() => graphicOptions(original, { tweens: { 14: { groupGap: [1, 2] } } }))
for (const invalid of [
  "addLabel('a',0).addLabel('a',1)", "addLabel('a','unknown')",
  "fromTo('i',{x:1},{x:2},'<')", "fromTo('i',{x:1},{x:2},'-=.1')",
  "fromTo('i',{x:1},{x:2},'bad+=.1')", "fromTo('i',{x:1},{x:2},'.5s')",
  "fromTo('i',{x:1},{x:'+=10px'})", "to('i',{x:'+=1'})",
  "fromTo('i',{x:0},{x:1,delay:-1})", "fromTo('i',{x:0},{x:1,repeatDelay:'1'})",
  "fromTo('.dot',{x:0},{x:1,stagger:{each:1,amount:1}})",
  "fromTo('.dot',{x:0},{x:1,stagger:{each:1,from:'random'}})",
  "fromTo('.dot',{x:0},{x:1,stagger:{each:1,onFinish:1}})",
  "fromTo('.dot',{x:0},{x:1,stagger:{each:1,stagger:{each:1}}})",
  "fromTo('.dot',{x:0},{x:1,stagger:.05,repeat:2}).to('.dot',{x:3},1.2)",
  "fromTo('.dot',{x:0},{x:1,stagger:.1}).to('.dot',{x:3,stagger:.1},.2)",
  "fromTo('i',{x:0},{x:1,duration:.1,repeatDelay:.2,repeat:1}).to('i',{x:5},.3)",
]) assert.throws(() => scene(invalid), /HTML 动画/, invalid)
for (const patch of [{ repeatDelay: NaN }, { repeatDelay: -1 }, { repeatDelay: 600 }, { groupGap: [-1, 0] },
  { groupGap: '1' }, { groupGap: [0, 0, 1] }, { groupGap: [600, 600] },
  ...['back.out(9)', 'steps(0)', 'steps(.5)', 'steps(2,true)', 'steps.in(1)', 'back.in(2,2)', 'elastic(0)',
    'elastic.out(1,0)', 'elastic.inOut(1,Infinity)', 'elastic(foo)', 'elastic(.5);alert(2)'].map((ease) => ({ ease }))])
  assert.throws(() => validateWebScene({ ...original.scene, motion: [{ ...light[1], ...patch }] }), /时间线/)
console.log('PASS 标签与相对定位、延迟、错峰、反向求值、逐段覆盖、拒绝歧义或越界')

// Optional oracle only, never shipped. Compare plain numeric targets across
// Multiple group shapes, pauses, numeric eases and arbitrary seek direction.
if (process.argv.includes('--reference')) {
  const { gsap } = createRequire(import.meta.url)(process.env.DRAWAI_GSAP_PATH || 'gsap/dist/gsap.min.js')
  let maxError = 0, samples = 0
  try {
    for (const ease of [...webEaseNames, ...extra]) {
      const reference = gsap.parseEase(ease)
      for (let n = 0; n <= 600; n++) {
        const t = n / 600
        assert.ok(Math.abs(webEaseAt(ease, t) - reference(t)) < 1e-10, ease + ' at ' + t)
      }
    }
    for (const stagger of [.05, -.05, { each: .1, from: 'end' }, { amount: .37, from: 'edges', ease: 'power1.out' },
      { amount: .375, from: 'center', ease: 'sine.out' }]) {
      const group = scene("addLabel('start',.1).fromTo('.dot',{x:0},{x:80,delay:.125,duration:.5,ease:'expo.out',stagger:" +
        JSON.stringify(stagger) + "},'start+=.025').fromTo('i',{x:0},{x:50,duration:.3,repeat:2,repeatDelay:.25,yoyo:true},'>-.05')")
      const tl = gsap.timeline({ paused: true })
      const targets = Array.from({ length: 5 }, () => ({ x: 0 }))
      const last = { x: 0 }
      tl.addLabel('start', .1)
        .fromTo(targets, { x: 0 }, { x: 80, delay: .125, duration: .5, ease: 'expo.out', stagger }, 'start+=.025')
        .fromTo(last, { x: 0 }, { x: 50, duration: .3, repeat: 2, repeatDelay: .25, yoyo: true }, '>-.05')
      const subjects = [...targets, last]
      for (let i = 0; i < 151; i++) {
        const t = ((i * 53) % 151) / 50
        tl.seek(t)
        group.motion.forEach((item, j) => {
          const expected = subjects[j].x
          const actual = webTweenPose([item], t).x
          const error = Math.abs(expected - actual)
          assert.ok(error < .0001, JSON.stringify({ stagger, j, item, t, expected, actual }))
          maxError = Math.max(error, maxError)
          samples++
        })
      }
      tl.kill()
    }
    for (const [stagger, repeat, yoyo, ease] of [
      [undefined, 1, true, 'back.out(2.3)'], [.07, 2, false, 'sine.out'], [.07, 1, true, 'expo.inOut'],
      [-.07, 3, true, 'elastic.out(1.4,0.32)'], [{ amount: .42, from: 'center', ease: 'power2.in' }, 2, true, 'power1.inOut'],
    ]) {
      const options = { x: 97, duration: .4, ease, stagger, repeat, yoyo, repeatDelay: .12 }
      const group = scene("fromTo('.dot',{x:0}," + JSON.stringify(options) + ",.1).fromTo('i',{y:0},{y:1,duration:.2},'>')")
      const targets = Array.from({ length: 5 }, () => ({ x: 0 }))
      const tl = gsap.timeline({ paused: true }).fromTo(targets, { x: 0 }, options, .1)
      assert.ok(Math.abs(tl.duration() - group.motion[5].start) < .000001)
      for (let i = 0; i < 383; i++) {
        const t = ((i * 47) % 383) / 100
        tl.seek(t)
        targets.forEach((target, j) => {
          const actual = webTweenPose([group.motion[j]], t).x
          const error = Math.abs(target.x - actual)
          assert.ok(error < .0001, JSON.stringify({ stagger, j, t, repeat, yoyo, expected: target.x, actual }))
          maxError = Math.max(error, maxError)
          samples++
        })
      }
      tl.kill()
    }
    console.log('PASS GSAP', gsap.version, (webEaseNames.length + extra.length) * 601, '个缓动点，', samples, '个元素位置，最大差', maxError)
  } finally { gsap.ticker.sleep() }
}

if (process.argv.includes('--ui')) {
  const { motionProjectBrowser } = await import('./motion-project-browser.mjs')
  const f = await motionProjectBrowser('折光 · 逐段编辑')
  try {
    const id = 'study'
    const result = await f.a.edit({ action: 'apply', baseRevision: (await f.a.call('reload')).revision, operations: [
      { op: 'create_web_scene', sourceId: 'optical', clipId: id, name: '折光', role: 'main', startFrame: 0, html },
    ] })
    const { page, screenshot } = await f.a.open()
    const edits = await page.evaluate(async () => {
      selectClip()
      if (one('.inspector-toggle').getAttribute('aria-expanded') === 'false') one('.inspector-toggle').click()
      await until(() => one('.wb-tween summary'), '动画段')
      one('.wb-tween summary').click()
      const field = (key) => one('.wb-tween [name="' + key + '"]')
      const select = one('[aria-label="选择动画段"]')
      change(select, '14')
      await until(() => field('to-rotationY')?.value === '0' && field('ease').value === 'sine.out', '光圈 09')
      const jump = async (label, frame) => {
        one('[aria-label="定位动画段' + label + '"]').click()
        await until(() => one('.wb-transport .wb-mini').textContent.trim() === '帧 ' + frame, label + ' ' + frame)
      }
      await jump('开头', 2)
      await jump('中间', 14)
      await jump('结尾', 26)
      change(field('ease'), 'elastic.out')
      await until(() => field('curve-1'), '弹性参数')
      change(field('curve-0'), '1.4')
      change(field('curve-1'), '.32')
      await until(() => one('[aria-label="缓动曲线 elastic.out(1.4,0.32)"]'), '实时预览')
      change(field('to-rotationY'), '10')
      one('.wb-tween button[type="submit"]').click()
      await until(() => select.selectedOptions[0].textContent.includes('◆'), '单段编辑')
      change(select, '24')
      await until(() => field('repeatDelay')?.value === '0.24', '光源停顿')
      change(field('repeatDelay'), '0.1')
      one('.wb-tween button[type="submit"]').click()
      await until(() => select.selectedOptions[0].textContent.includes('◆'), '停顿保存')
      one('[aria-label="撤销"]').click()
      await until(() => field('repeatDelay').value === '0.24', '单步撤销')
      one('[aria-label="重做"]').click()
      await until(() => field('repeatDelay').value === '0.1', '单步重做')
      change(select, '14')
      await until(() => field('to-rotationY')?.value === '10' && field('curve-1')?.value === '0.32', '光圈和周期')
      one('.wb-tween').scrollIntoView({ block: 'center' })
      return { count: select.options.length, selected: select.selectedOptions[0].textContent, ease: field('ease').value }
    })
    assert.equal(edits.count, 43)
    assert.equal(edits.ease, 'elastic.out')
    assert.match(edits.selected, /光圈 09/)
    await screenshot('tween-lens')
    await page.evaluate(async () => {
      one('.wb-save').click()
      await until(() => !one('.wb-save.dirty') && one('.wb-save:disabled'), '保存')
    })
    const saved = await f.b.call('reload')
    assert.notEqual(saved.revision, result.revision)
    const clip = saved.timeline.tracks.flatMap((row) => row.clips).find((clip) => clip.id === id)
    assert.deepEqual(clip.parameters.tweens, { 14: { ease: 'elastic.out(1.4,0.32)', to: { rotationY: 10 } }, 24: { repeatDelay: .1 } })
    assert.deepEqual(saved.timeline.shots.find((s) => s.id === 'optical').graphic.scene.motion, original.scene.motion)
    console.log('PASS 工作台在 43 段里修改光圈 09 和光源，撤销重做、跨工作区重开，原件所有动作保持不变')
  } finally { await f.close() }
}
