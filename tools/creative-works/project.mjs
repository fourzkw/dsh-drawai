import { measureLoudness } from '../../lib/motion/audiomix.js'
// The sample films use the plugin's own tool handlers in an isolated project
// library. A browser is only started for actual preview or rendering.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Resvg } from '@resvg/resvg-js'
import { motionProjectBrowser } from '../motion-project-browser.mjs'
import { renderProject } from '../../lib/motion/render.js'
import { applyTimelineCommands } from '../../lib/motion/commands.js'
import { readTimeline } from '../../lib/motion/project.js'
import { glbElements, importGlb } from '../../lib/motion/glb.js'
import { board } from '../../lib/motion/contact-board.js'
import { runFfmpeg } from '../../lib/motion/ffmpeg.js'

export const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export const json = (file, obj) => writeFileSync(file, JSON.stringify(obj, null, 2) + '\n')
export const keys = groups => Object.entries(groups).flatMap(([property, values]) =>
  values.map(([frame, value, easing = 'easeInOut']) => ({ frame, property, value, easing })))
export const code = (id, name, fn, durationFrames, options = {}) => ({
  op: 'create_code_scene', sourceId: 'art-' + id, clipId: id, name, durationFrames, runtime: 'canvas',
  source: fn.toString().slice(fn.toString().indexOf('{') + 1, -1).trim(), ...options,
})
export const required = { level: 'required', origin: 'user' }
export const changeTitle = title => ({ op: 'update_clip', clipId: 'headline', patch: { parameters: { title } } })
export function modelParts(bytes) {
  const graphic = { ...importGlb(bytes), turns: 0, background: 'transparent' }
  const elements = glbElements(graphic.glb)
  const element = name => elements.find(v => v.label === name).id
  return { graphic, knob: element('调频旋钮'), needle: element('调谐指针'), plate: element('AIR 01 · 印刷铭牌') }
}
export function product(graphic, frames, options = {}) {
  return [
    { op: 'create_graphic', sourceId: 'air01', name: '拾音 AIR 01 · 原件', graphic: { ...graphic, ...options }, durationFrames: frames },
    { op: 'insert_clip', shotId: 'air01', clipId: 'radio', role: 'overlay', startFrame: 0,
      durationFrames: frames, newTrackId: 'product' },
  ]
}
export function contact(file, pictures, fps = 30, width = 496, columns = 3, before) {
  const height = Math.round(width * 9 / 16)
  const samples = Array.from(pictures.keys(), frame => ({ frame }))
  const w = 12 + columns * (width + 12), h = 12 + Math.ceil(samples.length * (before ? 2 : 1) / columns) * (height + 38)
  writeFileSync(file, board(Resvg, { width, height, w, h, columns }, samples, fps, pictures, before))
}
export async function openProject(out, opts) {
  mkdirSync(out, { recursive: true })
  const f = await motionProjectBrowser(opts.name)
  const { host, base, a, project } = f
  const dir = a.dir
  const assetDir = join(out, 'sources')
  mkdirSync(assetDir, { recursive: true })
  const raw = (tool, args) => host.tool('a', tool, { path: project.path, reveal: false, ...args })
  const call = async (tool, args) => {
    const res = await raw(tool, args)
    return JSON.parse(res.details.trim().split('\n').at(-1))
  }
  const get = () => a.edit({ action: 'get' })
  const rev = async () => (await get()).revision
  const edit = async operations => {
    const r = await a.edit({ action: 'apply', baseRevision: await rev(), operations })
    if (!r.revision || r.conflict) throw Error(JSON.stringify(r).slice(0, 500))
    return r
  }
  const save = (name, bytes) => {
    const file = join(base, 'a', name)
    writeFileSync(file, bytes)
    writeFileSync(join(assetDir, name), bytes)
    return file
  }
  const image = async (name, bytes) => (await call('motion_project', { action: 'import_image',
    file: save(name + '.png', bytes), baseRevision: await rev() })).sourceId
  const audio = async (role, name, bytes, at = 0, gainDb = 0) => (await call('motion_audio',
    { action: 'add', file: save(name + '.wav', bytes), at, gainDb, role, baseRevision: await rev() })).cue
  const creative = async (settings, name = 'brief', edits) => {
    // The model cannot relax a human requirement. Simulate an explicit
    // workbench takeover so the new copy and its check change atomically.
    const v = edits ? await a.call('creative', { baseRevision: await rev(), patch: settings,
      timeline: applyTimelineCommands(readTimeline(dir), edits).timeline }) :
      await call('motion_project', { action: 'creative', baseRevision: await rev(), creative: settings })
    json(join(out, name + '.json'), { settings, review: v.review, issues: v.issues })
    const failures = v.review?.results.filter(r => r.level === 'required' && r.status === 'fail')
    assert.ok(!failures?.length, JSON.stringify(failures))
    return v
  }
  async function backup(name) {
    const post = async (action, args) => {
      const { payload } = await host.post('a', 'project-' + action, args)
      assert.ok(payload.ok, payload.error)
      return payload
    }
    const { ticket } = await post('list')
    const id = project.id
    const plan = await post('backup-plan', { ticket, id })
    const made = await post('backup', { ticket, id, version: plan.version })
    const valid = await post('backup-check', { ticket, name: made.name })
    assert.ok(valid.verified && valid.digest === made.digest)
    const dest = join(out, name, made.name)
    assert.ok(!existsSync(dest))
    cpSync(made.path, dest, { recursive: true })
    return { path: name + '/' + made.name, digest: made.digest, files: made.files }
  }
  async function stills(name, frames) {
    const result = await renderProject(dir, { operation: 'still', frames, backend: 'drawai', isolatedScenes: true }).promise
    const pics = new Map()
    for (const [i, row] of result.frames.entries()) {
      const png = readFileSync(join(dir, '.out', 'qa', row.filename))
      pics.set(frames[i], { png })
      writeFileSync(join(out, name + '-' + frames[i] + '.png'), png)
    }
    contact(join(out, name + '.png'), pics, opts.fps)
    return pics
  }
  async function render(name, range, extra = {}) {
    const started = Date.now()
    const { jobId } = await call('motion_render', { action: 'start', backend: 'drawai', ...(range && { range }), ...extra })
    assert.ok(jobId)
    let job, last = 0
    do {
      await delay(650)
      job = await call('motion_render', { action: 'status', jobId })
      if (Date.now() - last > 30000) {
        console.log(name, Math.round((Date.now() - started) / 1000), 's', JSON.stringify(job.progress || job.status).slice(0, 130))
        last = Date.now()
      }
      if (Date.now() - started > 60*60*1000) {
        await call('motion_render', { action: 'cancel', jobId })
        throw Error('render timeout')
      }
    } while (['running', 'queued'].includes(job.status))
    assert.equal(job.status, 'done', job.error)
    assert.ok(job.evidence?.sha256, 'missing MP4 evidence')
    const movie = join(out, name + '.mp4')
    for (const ext of ['', '.creative.png', '.creative.json']) copyFileSync(job.output + ext, movie + ext)
    assert.equal(hash(readFileSync(movie)), job.evidence.sha256)
    console.log('Done', name, job.evidence.info, job.evidence.failures)
    return { ...job.evidence, ...(job.frameReuse && { frameReuse:job.frameReuse }), filename: basename(movie), seconds: (Date.now() - started) / 1000 }
  }
  async function decoded(name, frames, fps = opts.fps) {
    const input = join(out, name + '.mp4')
    const select = frames.map(n => 'eq(n\\,' + n + ')').join('+')
    await runFfmpeg(['-i', input, '-vf', 'select=' + select, '-fps_mode', 'vfr', '-threads', '2', 'image-%03d.png'], { cwd: base })
    const samples = new Map()
    for (const [i, frame] of frames.entries()) samples.set(frame, { png: readFileSync(join(base, 'image-' + String(i + 1).padStart(3, '0') + '.png')) })
    contact(join(out, name + '-frames.png'), samples, fps)
    return { pictures: samples, audio: await inspectAudio(input, base, fps) }
  }
  try {
    const { width, height, fps, duration } = opts
    await edit([{ op: 'set_project_spec', spec: { width, height, fps, duration } }])
  } catch (err) { await f.close(); throw err }
  return { dir, base, open: a.open, assetDir, get, raw, call, edit, rev, save, image, audio, creative, render, backup, decoded, stills,
    timeline: () => readTimeline(dir), close: f.close }
}

// Keep both channels. A floating-point mono downmix may amplify a centered cue.
export async function inspectAudio(input, base, fps) {
  const audioFile = join(base, 'decoded.pcm')
  await runFfmpeg(['-i', input, '-vn', '-ac', '2', '-ar', '48000', '-f', 'f32le', audioFile], { cwd: base })
  const bytes = readFileSync(audioFile)
  let peak = 0, at = 0, sum = 0
  for (let i = 0; i < bytes.length; i += 4) {
    const value = Math.abs(bytes.readFloatLE(i))
    sum += value * value
    if (value > peak) { peak = value; at = Math.floor(i / 8) }
  }
  return { ...await measureLoudness(input, { cwd: base }), channels: 2, peak, frame: at * fps / 48000, rms: Math.sqrt(sum * 4 / bytes.length), sha256: hash(bytes) }
}
