import assert from 'node:assert/strict'
import { normalizeTimeline, compileTimeline } from '../src/motion/timeline-ops.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { queryTimeline } from '../src/motion/operation-loop.js'
import { sequenceInstances, sequenceTrail, globalSequenceFrame, localSequenceFrame } from '../src/motion/sequence-instances.js'

const track = (clips, locked = false) => ({ id:'main', role:'main', clips, locked })
const clip = (id, shotId, startFrame, durationFrames, inOffset = 0) => ({ id, shotId, startFrame, durationFrames, inOffset })
const inner = (id, shot, from, duration, offset) => ({ id, file:'', recipeId:'sequence', sourceDurationFrames:120,
  sequence:{ tracks:[track([clip('same',shot,from,duration,offset)])] } })
const base = normalizeTimeline({
  version:2, width:640,height:360,fps:30,durationInFrames:120,
  shots:[{ id:'art', name:'产品', recipeId:'image',file:'art.png' },inner('detail','art',0,120,0),inner('cover','detail',5,90,12)],
  tracks:[track([clip('same','cover',0,60,4),clip('second','cover',60,60,9)])],
})
const children = queryTimeline(base,{ select:'instances', ids:['detail'] }).items
assert.deepEqual(children.map((entry) => [entry.instancePath,entry.startFrame,entry.endFrame,entry.localStart,entry.localEnd]), [
  [['same','same'],1,60,12,71], [['second','same'],60,120,16,76],
])
const scoped = queryTimeline(base,{ select:'instances', ids:['detail'],range:{startFrame:75,endFrame:82} })
assert.deepEqual(scoped.items, [children[1]])
assert.equal(globalSequenceFrame(children[1], 20), 64)
assert.equal(globalSequenceFrame(children[1], 12), null)
assert.equal(localSequenceFrame(children[1], 64), 20)
assert.equal(localSequenceFrame(children[1], 3), 16)
const operation = { op:'edit_sequence',sourceId:'detail',instancePath:['second','same'],
  instanceSourceIds:['outer-local','inner-local'], operations:[{ op:'update_clip', clipId:'same', patch:{ opacity:.34 } }] }
const run = (current, op) => applyTimelineCommands(current,[op])
const { timeline,applied } = run(base, operation)
assert.equal(applied[0].sourceId, 'inner-local')
assert.equal(timeline.shots.length, base.shots.length+2)
assert.deepEqual(timeline.shots.slice(0,3), base.shots)
const opacities = (value) => compileTimeline(value).shots.map((s)=>s.childPlan.shots[0].childPlan.shots[0].opacity)
assert.deepEqual(opacities(timeline),[1,.34])
assert.deepEqual(opacities(base),[1,1])
assert.equal(sequenceTrail(timeline, operation.instancePath).at(-1).sourceId, 'inner-local')
const next = run(timeline,{ ...operation, sourceId:'inner-local',operations:[
  { op:'set_keyframes',clipId:'same',keyframes:[{ property:'opacity',frame:22,value:.76 }] },
] }).timeline
assert.equal(next.shots.length, timeline.shots.length)
assert.equal(next.shots.at(-1).sequence.tracks[0].clips[0].keyframes[0].frame, 22)
assert.equal(next.shots[1].sequence.tracks[0].clips[0].keyframes, undefined)
assert.deepEqual(opacities(run(base,{ ...operation, instancePath:undefined }).timeline), [.34,.34])
assert.throws(() => run(base,{ ...operation, instancePath:['same'] }), /引用已变化/)
assert.throws(() => run(base,{ ...operation, instancePath:['wrong'] }), /不存在/)
assert.throws(() => run(base,{ ...operation, instanceSourceIds:['art','art'] }), /唯一/)
const protectedTimeline = structuredClone(base)
protectedTimeline.tracks[0].locked = true
assert.ok(sequenceInstances(protectedTimeline).every((item)=>item.locked))
assert.throws(() => run(protectedTimeline,operation), /锁定/)
assert.throws(() => run(protectedTimeline,{ ...operation,instancePath:undefined }), /锁定/)
const smaller = structuredClone(base)
smaller.tracks[0].clips[0].shotId='detail'
const smallerResult = run(smaller,operation).timeline
assert.equal(smallerResult.shots.length, smaller.shots.length + 1)
assert.equal(smallerResult.tracks[0].clips[1].shotId,'cover')
assert.equal(compileTimeline(smallerResult).shots[1].childPlan.shots[0].childPlan.shots[0].opacity,.34)
console.log('PASS nested references, crop mapping, stable parent/child ids, isolated or shared edits, locks, minimal cloning and repeat edits')

if (!process.argv.includes('--unit')) {
  const { openMotionPreview } = await import('./motion-preview-test.mjs')
  const { Resvg } = await import('@resvg/resvg-js')
  const { mkdirSync, mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { join, resolve } = await import('node:path')
  const { writeTimeline, readTimeline } = await import('../src/motion/project.js')
  const { timelineRevision } = await import('../src/motion/timeline.js')
  mkdirSync('.tmp', { recursive:true })
  const dir = mkdtempSync(resolve('.tmp','instances-'))
  let preview, current = base
  const saves = []
  try {
    mkdirSync(join(dir, 'assets'))
    writeFileSync(join(dir,'assets','art.png'), new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#d19534"/></svg>').render().asPng())
    writeTimeline(dir,current)
    const request = async (body) => {
      if (body.action === 'save') {
        assert.equal(body.baseRevision, timelineRevision(current))
        current = body.operations ? applyTimelineCommands(current,body.operations).timeline : normalizeTimeline(body.timeline)
        writeTimeline(dir,current)
        saves.push(body)
      }
      return { ok:true, revision:timelineRevision(current), applied:body.operations?.length, timeline:current, jobs:[] }
    }
    preview = await openMotionPreview(dir,current,{ editor:{ boot:{ revision:timelineRevision(current), nativeOnly:true },request } })
    const { page } = preview
    const result = await page.evaluate(async () => {
      const el = (css) => document.querySelector(css)
      const button = (name, area = '.wb-seq') => [...document.querySelectorAll(area + ' button')].find((b) => b.textContent.trim() === name)
      const shown = (target, root = '.wb-seq') => el(root + ' iframe.active')?.contentDocument?.querySelector('[data-drawai-frame]')?.dataset.drawaiFrame === String(target)
      const wait = async (predicate, label) => {
        const start = performance.now()
        while (!predicate() && !window.errors.length && performance.now()-start < 12000) await new Promise(requestAnimationFrame)
        if (!predicate() || window.errors.length) throw Error(label + ' ' + JSON.stringify(window.errors) + ' ' + (el('.wb-seq') || document.body).innerText.slice(0,550))
      }
      const input = (css, v, click = false) => {
        const item = el(css)
        if (click) item.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true }))
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(item, String(v))
        item.dispatchEvent(new Event('input',{ bubbles:true }))
      }
      await wait(() => shown(0,'.wb-preview-col'), 'opening')
      el('button[title="下一帧 →"]').click()
      await wait(() => shown(1,'.wb-preview-col'), 'frame one')
      const started = performance.now()
      button('画面编辑','.wb-preview-col').click()
      await wait(() => el('[aria-label="查找当前帧图层"]'),'layers')
      el('[aria-label="查找当前帧图层"]').click()
      await wait(() => el('.wb-layer-list input'),'filter')
      input('.wb-layer-list input','产品')
      await wait(() => document.querySelectorAll('.wb-layer-item').length === 1,'filtered result')
      el('.wb-layer-item').click()
      await wait(() => shown(12) && button('仅改此处')?.getAttribute('aria-pressed') === 'true','specific instance')
      const openMs = Math.round(performance.now()-started)
      if (!button('主合成 1 帧 ↗')) throw Error('mapped frame not shown')
      input('.wb-seq-controls input', 26)
      await wait(() => shown(26) && button('主合成 15 帧 ↗'),'local crop')
      input('.wb-seq-right input[type="range"]', 47, true)
      const value = (n) => el('.wb-seq-right')?.innerText.includes('透明度 ' + n + '%')
      await wait(() => value(47) && button('母版 · 1 处引用'),'only one target')
      button('保存工程').click()
      await wait(() => el('.wb-seq')?.innerText.includes('已保存整个工程'),'saved')
      button('撤销').click()
      await wait(() => value(100) && shown(26) && button('母版 · 2 处引用'),'undo in place')
      button('重做').click()
      await wait(() => value(47) && shown(26),'redo in place')
      button('主合成 15 帧 ↗').click()
      await wait(() => !el('.wb-seq') && shown(15,'.wb-preview-col'),'global seek')
      await wait(() => button('编辑子序列', '.wb-inspector'),'picked parent')
      button('编辑子序列', '.wb-inspector').click()
      await wait(() => shown(19) && button('仅改此处'),'open parent at offset')
      button('进入下一级').click()
      await wait(() => shown(26) && value(47),'open child at offset')
      button('返回主合成').click()
      await wait(() => !el('.wb-seq') && shown(15,'.wb-preview-col'),'preserved main playhead')
      return { errors:window.errors, openMs, totalMs:Math.round(performance.now()-started) }
    })
    assert.equal(saves.length, 1)
    assert.deepEqual(saves[0].operations[0].instancePath, ['same','same'])
    assert.equal(saves[0].operations[0].instanceSourceIds.length, 2)
    assert.deepEqual(opacities(readTimeline(dir)),[.47,1])
    assert.deepEqual(result.errors, [])
    console.log('PASS browser layer search to nested clip, one scoped save, full undo/redo and main-frame return', result)
  } finally { await preview?.close(); rmSync(dir,{ recursive:true,force:true,maxRetries:4 }) }
}

if (process.argv.includes('--dsh')) {
  const { agentFixture } = await import('./check-agent-bridge.mjs')
  const f = await agentFixture()
  try {
    const call = async (args, name = 'motion_edit') => JSON.parse((await f.host.tool('dsh', name, { path:f.path, ...args })).details)
    const group = await call({ action:'apply', baseRevision:f.revision, operations:[
      { op:'capture_sequence',sourceId:'inner',clipIds:['radio-0'] },
      { op:'replace_clip_asset',clipId:'radio-0',shotId:'inner' },
      { op:'capture_sequence',sourceId:'outer',clipIds:['radio-0'] },
      { op:'replace_clip_asset',clipId:'radio-0',shotId:'outer' },
      { op:'replace_clip_asset',clipId:'radio-2',shotId:'outer' },
    ] })
    const result = await call({ action:'query', select:'instances', ids:['inner'] })
    assert.equal(result.items.length, 2)
    const instancePath = result.items[1].instancePath
    assert.deepEqual(instancePath,['radio-2','radio-0'])
    const edit = { op:'edit_sequence', sourceId:'inner',instancePath,instanceSourceIds:['tail-outer','tail-inner'],
      operations:[{ op:'update_clip', clipId:'radio-0', patch:{opacity:.25} }] }
    const args = { baseRevision:group.revision,operations:[edit] }
    const proof = await call({ ...args,frames:[15,95],compare:true },'motion_preview')
    assert.equal(proof.frames[0].sha256,proof.frames[0].beforeSha256)
    assert.notEqual(proof.frames[1].sha256,proof.frames[1].beforeSha256)
    const saved = await call({ ...args,action:'apply' })
    const after = await call({ action:'query',select:'instances',ids:['tail-inner'] })
    assert.deepEqual(after.items[0].instancePath,instancePath)
    const undone = await call({ action:'undo',baseRevision:saved.revision })
    assert.equal(undone.revision,group.revision)
    const redone = await call({ action:'redo',baseRevision:undone.revision })
    assert.equal(redone.revision,saved.revision)
    console.log('PASS DSH nested instance query, before/after pixels, isolated apply, undo and redo')
  } finally { await f.close() }
}
