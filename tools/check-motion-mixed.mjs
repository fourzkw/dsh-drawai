import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, linkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { agentFixture } from './check-agent-bridge.mjs'
import { compileScenePack } from '../src/motion/scene-compiler.js'
import { nativeOnly } from '../src/motion/pilot-review.js'
import { workbenchPreviewStatus, nativePreviewKey } from '../src/motion/workbench.js'
import { cachePreviewRange } from '../src/motion/preview-cache.js'
import { renderProject } from '../src/motion/render.js'
import { pictureSlice, previewScenePack } from '../src/motion/scene-pack.js'
import { decodePng } from '../src/raster.js'

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const pixels = (png) => hash(decodePng(png).data)
const f = await agentFixture()
let preview
try {
  const run = async (name, options) => JSON.parse((await f.host.tool('dsh', name, { path: f.path, ...options })).details)
  const sample = (options) => run('motion_preview', { frames: [15, 90], ...options })
  const { dir } = await f.post('workbench-session', { path: f.path })
  const file = 'scene-proof.tsx'
  const entry = join(dir, file), component = join(dir, 'components', 'Panel.tsx')
  mkdirSync(join(dir, 'components'), { recursive: true })
  const body = [
    'import React, { useMemo } from "react"',
    'import {AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig, interpolate, Easing} from "remotion"',
    'import {Panel} from "./components/Panel"',
    'export default function Main({shot}) {',
    ' if(typeof fetch!=="undefined"||typeof document!=="undefined"||typeof process!=="undefined")throw Error("host leaked")',
    ' const frame=useCurrentFrame(),{width,height}=useVideoConfig()',
    ' const left=useMemo(()=>interpolate(frame,[0,30],[0,80],{easing:Easing.linear}),[frame])',
    ' if(shot.clipId!=="probe")throw Error("clip identity")',
    ' return <AbsoluteFill><Sequence from={2}><Panel x={left} width={width} /></Sequence></AbsoluteFill>',
    '}',
  ].join('\n')
  const panel = 'import {useCurrentFrame} from "remotion"; export function Panel({x,width}:{x:number,width:number}) {return <svg width={width} height="80"><rect x={x} y={useCurrentFrame()} width="85" height="48" fill="#13b5aa"/></svg>}'
  writeFileSync(entry, body)
  writeFileSync(component, panel)
  const reg = await run('motion_project', { action: 'register_scene', file, name: 'check', durationFrames: 30, reveal: false })
  const applied = await run('motion_edit', { action: 'apply', baseRevision: reg.revision, operations: [
    { op: 'insert_clip', shotId: reg.sourceId, clipId: 'probe', startFrame: 0, durationFrames: 30, role: 'overlay' },
  ] })
  const { timeline } = await f.read()
  const pack = () => compileScenePack(dir, timeline.shots)
  const original = pack()
  assert.ok(original.modules[file].body, original.modules[file].error)
  const key = nativePreviewKey()
  const session = { dir, bundleKey: key, nativePreviewKey: key }
  assert.equal(workbenchPreviewStatus(session, key, original.revision).scenePack, undefined)
  writeFileSync(component, 'export const x = ;')
  const broken = pack()
  assert.match(broken.modules[file].error, /Panel\.tsx/)
  assert.equal(previewScenePack(null, broken), broken, '首次打开没有可沿用的场景')
  const next = { ...broken, modules: { ...broken.modules, 'scene-b.tsx': { entry: 'scene-b.tsx', body: 'new' } } }
  const fallback = previewScenePack(original, next)
  assert.equal(fallback.revision, broken.revision, '记录已收到的版本，修回原文也能更新')
  assert.equal(fallback.modules[file], original.modules[file])
  assert.equal(fallback.modules['scene-b.tsx'], next.modules['scene-b.tsx'], '其他场景同步更新')
  assert.ok(fallback.previewIssue && !broken.modules[file].body, '不改变渲染和导出使用的原始代码')
  assert.equal(previewScenePack(fallback, original), original, '修复后移除旧提示')
  assert.equal(previewScenePack(fallback, { modules: {} }).modules[file], undefined, '删除的场景不会复活')
  writeFileSync(component, panel.replace('#13b5aa', '#881344'))
  assert.notEqual(workbenchPreviewStatus(session, key, original.revision).scenePack?.revision, original.revision)
  writeFileSync(component, panel)
  writeFileSync(entry, 'import fs from "node:fs"; export default function C(){return fs}')
  assert.match(pack().modules[file].error, /node:fs/)
  writeFileSync(entry, 'import x from "../outside"; export default function C(){return x}')
  const invalid = pack()
  assert.match(invalid.modules[file].error, /不允许/)
  assert.equal(previewScenePack(original, invalid), invalid, '不隐藏依赖路径错误')
  writeFileSync(entry, body)
  const link = join(dir, 'components', 'link.tsx')
  linkSync(component, link)
  assert.match(pack().modules[file].error, /硬链接/)
  unlinkSync(link)
  assert.throws(() => nativeOnly(timeline, 'still'), /兼容引擎/)
  const nested = { shots: [{ id: 'group', startFrame: 10, durationFrames: 10, inOffset: 11,
    childPlan: { shots: [0,1,2].map((i) => ({ id: 'c' + i, startFrame: i * 10, durationFrames: 10 })),
      transitions: [{ id: 'cut', fromClipId: 'c0', toClipId: 'c1', startFrame: 9, durationFrames: 6 }] } }] }
  assert.deepEqual(pictureSlice(nested, [[10,11]]).shots[0].childPlan.shots.map((c) => c.id), ['c0','c1'])
  assert.deepEqual(pictureSlice(nested, [[19,20]]).shots[0].childPlan.shots.map((c) => c.id), ['c2'])
  console.log('PASS scoped TSX imports, hardlink rejection, editor dependency refresh, nested transitions and unchanged external policy')
  let count = 0
  const cache = (frame, change = () => {}) => cachePreviewRange(dir, {
    nativeOnly: true, baseRevision: applied.revision, frame, bundleKey: key,
  }, (_, options) => {
    assert.equal(options.isolatedScenes, true)
    assert.equal(options.composition.shots.some((shot) => shot.sceneModule), frame < 30)
    writeFileSync(options.output, 'cache-' + (++count))
    change()
    return { promise: Promise.resolve() }
  })
  assert.equal((await cache(15)).reused, false)
  assert.equal((await cache(90)).reused, false)
  writeFileSync(join(dir, 'assets', 'unrelated.txt'), 'ignore')
  assert.equal((await cache(15)).reused, true)
  writeFileSync(component, panel.replace('#13b5aa', '#ed8817'))
  assert.equal((await cache(90)).reused, true)
  await assert.rejects(cache(15, () => writeFileSync(component, panel.replace('#13b5aa', '#111112'))), /变动/)
  assert.equal((await cache(15)).reused, false)
  writeFileSync(component, panel)
  assert.equal((await cache(15)).reused, true)
  console.log('PASS local cache reuse across other media and code edits, no stale cache publication')
  if (!process.argv.includes('--unit')) {
    const { openMotionPreview, capturePreview } = await import('./motion-preview-test.mjs')
    const small = { ...timeline, width: 320, height: 180 }
    preview = await openMotionPreview(dir, small, { scenePack: original, nativeOnly: true })
    const { page } = preview
    const status = () => page.evaluate(() => ({ errors: window.test.runtime.resourceStats().layers.errors,
      backend: window.test.backends.at(-1), sessions: document.querySelectorAll('iframe[sandbox]').length }))
    const refs = new Map()
    const times = []
    for (const frame of [15, 90, 15, 9, 12, 23, 4, 21, 18, 15]) {
      const start = performance.now()
      const png = await capturePreview(page, frame)
      times.push(Math.round(performance.now()-start))
      const current = await status()
      assert.deepEqual(current.errors, [], JSON.stringify(current))
      assert.equal(current.backend.includes('TSX'), frame < 30)
      if (frame === 15) {
        const img = decodePng(png)
        const i = (20 * img.width + 60) * 4
        assert.deepEqual([...img.data.slice(i, i+3)], [19,181,170])
      }
      if (refs.has(frame)) assert.equal(pixels(png), refs.get(frame))
      refs.set(frame, pixels(png))
    }
    const seek = times.slice(3).sort((a,b)=>a-b)
    console.log('PASS mixed editor, real React hooks + TSX SVG, seeks in ms including screenshot', { cold: times[0],
      remount: times[2], warmP50: seek[3], warmP95: seek.at(-1) })
    for (const [source, pattern] of [['export default function P(){while(true){}}', /超时/],
      ['export default function P(){return <img src="https://invalid.example/a.png"/>}', /已登记/],
      ['export default function P(){return <div style={{background:"url(https://invalid.example)"}}/>}', /工程时间/]]) {
      writeFileSync(entry, source)
      const replace = (mod) => page.evaluate((module) => {
        const s = window.test
        const next = structuredClone(s.inputs)
        next.inputProps.plan.shots.find((c)=>c.id==='probe').sceneModule = module
        s.runtime.render(next, 0)
      }, mod)
      await replace(pack().modules[file])
      await capturePreview(page, 13)
      assert.match((await status()).errors[0]?.message || '', pattern)
      await replace(original.modules[file])
      assert.equal(pixels(await capturePreview(page, 15)), refs.get(15))
    }
    await preview.close()
    preview = null
    writeFileSync(entry, body)
    const actual = await renderProject(dir, { operation: 'still', timeline: small, isolatedScenes: true, frames: [...refs.keys()],
      onStill(frame, bytes) { assert.equal(pixels(bytes), refs.get(frame), 'editor/export mismatch ' + frame) } }).promise
    assert.match(actual.frames[0].compositor, /TSX/)
    assert.doesNotMatch(actual.frames[1].compositor, /TSX/)
    console.log('PASS watchdog, image and CSS restrictions, pixel-identical preview/export', refs.size)
    if (!process.argv.includes('--editor')) {
      const diagnostics = await run('motion_project', { action: 'inspect' })
      assert.equal(diagnostics.film.backend, 'drawai')
      const draft = await sample({ baseRevision: applied.revision, compare: true, operations: [
        { op: 'update_clip', clipId: 'probe', patch: { opacity: .3 } },
      ] })
      assert.notEqual(draft.frames[0].sha256, draft.frames[0].beforeSha256)
      assert.equal(draft.frames[1].sha256, draft.frames[1].beforeSha256)
      assert.equal((await f.read()).revision, applied.revision)
      const regular = await sample({})
      assert.equal(regular.backend, 'drawai')
      for (const [i, frame] of regular.frames.entries()) assert.equal(hash(readFileSync(frame.file)), draft.frames[i].beforeSha256)
      writeFileSync(entry, 'export default function Broken(){ return ( }')
      await assert.rejects(sample({ frames: [15], review: true }), /scene-proof.tsx/)
      const unrelated = await sample({ frames: [90], review: true })
      assert.equal(unrelated.frames[0].sha256, draft.frames[1].sha256)
      writeFileSync(entry, body)
      const fixed = await sample({ review: true })
      for (const [i, frame] of fixed.frames.entries()) assert.equal(frame.sha256, draft.frames[i].beforeSha256)
      const job = await run('motion_render', { action: 'start', range: [14, 16] })
      assert.equal(job.backend, 'drawai')
      let state
      for (let i = 0; i < 240; i++) {
        state = await run('motion_render', { action: 'status', jobId: job.jobId })
        if (['done','failed','cancelled'].includes(state.status)) break
        await delay(500)
      }
      assert.equal(state.status, 'done', state.error)
      assert.ok(readFileSync(job.output).length > 1024)
      console.log('PASS DSH registration, automatic review/draft/compare, regular output, broken unrelated code and pilot MP4',
        { visible: fixed.frames[0].sha256, unrelated: unrelated.frames[0].sha256 })
    }
  }
} finally { await preview?.close(); await f.close() }
