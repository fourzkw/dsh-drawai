// Per plugin instance, host memory only. Preview frames, compressed video,
// project-supplied files and unfinished jobs are never cache entries.
import { createHash } from 'node:crypto'
import { createReadStream, realpathSync, statSync } from 'node:fs'
import { buildRenderGraph, evaluateFrame } from '../render-graph.js'
import { indexCaptions } from '../compositor/composition-planner.js'
import { allPlanClips } from '../sequences.js'
import { pictureFiles, picturePlan, stageFiles } from './stage-server.js'

const MiB = 1024 * 1024
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const stamp = file => {
  const s = statSync(file, { bigint: true })
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('/')
}

export function createExportFrames({ budget = 96 * MiB, limit = 900, idleMs = 5 * 60_000 } = {}) {
  if (![budget,limit,idleMs].every(n=>Number.isSafeInteger(n) && n > 0)) throw Error('无损帧缓存需要正整数预算')
  const rows = new Map()
  let used = 0, timer, closed = false
  const remove = key => {
    used -= rows.get(key).bytes.length
    rows.delete(key)
  }
  function expire() {
    clearTimeout(timer)
    rows.clear()
    used = 0
  }
  function touch(key, row) {
    rows.delete(key)
    rows.set(key, row)
    clearTimeout(timer)
    timer = setTimeout(expire, idleMs)
    timer.unref?.()
  }
  return {
    close() { closed = true; expire() },
    size: () => ({ bytes: used, frames: rows.size, budget, limit }),
    begin() {
      const token = {}
      let done = false, seen = 0, count = 0
      const stats = { reused: 0, rendered: 0, bypassed: 0, budget }
      return {
        stats,
        async frame(key, capture) {
          const entry = key && rows.get(key)
          if (!done && entry && !entry.owner) {
            stats.reused++
            seen += entry.bytes.length
            count++
            touch(key, entry)
            return { bytes: Buffer.from(entry.bytes), backend: entry.backend }
          }
          const result = await capture()
          stats.rendered++
          const { bytes, backend } = result
          // Retain the prefix rather than continuously evicting the next
          // hit while re-encoding a film larger than the entire cache.
          if (closed || done || !key || bytes.length > budget || ++count > limit ||
            (seen += bytes.length) > budget || rows.has(key)) {
            stats.bypassed++
            return result
          }
          while (rows.size >= limit || used + bytes.length > budget) remove(rows.keys().next().value)
          const copy = Buffer.allocUnsafeSlow(bytes.length)
          copy.set(bytes)
          used += copy.length
          touch(key, { owner: token, bytes: copy, backend })
          return result
        },
        finish(success) {
          if (done) return
          done = true
          for (const [key, row] of rows) if (row.owner === token) {
            if (success) row.owner = null
            else remove(key)
          }
        },
      }
    },
  }
}

// Include the files actually served, not just source names, mtimes or
// revision counters. Avoid reading multi-GB footage twice: its visible
// frames are ineligible for reuse, other shots can still hit.
export async function freezeFrameInputs(dir, plan, assets, fonts, signal, maxHashBytes = 256 * MiB) {
  const stamps = new Map(), hashes = new Map()
  function check(file) {
    const expected = stamps.get(file)
    if (expected && stamp(file) !== expected) throw Error('合成期间素材、字体或渲染组件已变化，请重新导出')
  }
  for (const file of new Set(assets.values())) stamps.set(file, stamp(file))
  async function read(file, required) {
    signal.throwIfAborted()
    if (hashes.has(file)) return hashes.get(file)
    if (!stamps.has(file)) stamps.set(file, stamp(file))
    const size = statSync(file).size
    if (!required && size > maxHashBytes) return null
    if (!required) maxHashBytes -= size
    const hash = createHash('sha256')
    for await (const bytes of createReadStream(file, { signal, highWaterMark: MiB })) hash.update(bytes)
    check(file)
    const result = hash.digest('hex')
    hashes.set(file, result)
    return result
  }
  const files = new Map(), dependencies = []
  for (const [name, file] of stageFiles) dependencies.push([name, await read(file,true)])
  for (const {path, ...face} of fonts) dependencies.push([face, await read(path,true)])
  for (const clip of allPlanClips(plan)) for (const file of pictureFiles(clip))
    if (!files.has(file)) files.set(file,await read(assets.get(file),false))
  return {
    verify() {
      signal.throwIfAborted()
      for (const file of stamps.keys()) check(file)
    },
    keys(stage) {
      return frameKeys(plan, { root: realpathSync(dir), dependencies, browser: stage.browser }, files, stage.exposure)
    },
  }
}

// Evaluate the actual active set at each shutter offset. Hash each source
// once, then walk nested sequence clocks instead of serializing entire
// projects or embedded GLBs for every frame.
export function frameKeys(plan, environment, files, exposure) {
  const root = picturePlan(plan)
  function prepare(group) {
    const { shots, transitions, subtitles, ...config } = group
    const graph = buildRenderGraph(group)
    const captions = indexCaptions(subtitles)
    const signature = digest(config)
    const clips = new Map()
    for (const clip of shots) {
      const { childPlan, ...source } = clip
      const refs = pictureFiles(clip).map(file => files.get(file))
      const key = refs.every(Boolean) ? digest([source,refs]) : null
      clips.set(clip, { key, child:childPlan && prepare(childPlan) })
    }
    return (frame, captionFrame) => {
      const {layers, transition, from, to} = evaluateFrame(graph, frame)
      const visible = []
      for (const {clip,state} of layers) {
        const { key, child } = clips.get(clip)
        const nested = child && child(state.sourceFrame)
        if (!key || child && !nested) return null
        visible.push([key,nested])
      }
      const partners = transition ? [from,to].map(clip => clips.get(clip)?.key) : []
      if (!partners.every(Boolean)) return null
      return [signature, transition, partners, visible, captionFrame == null ? [] : captions(captionFrame)]
    }
  }
  const evaluate=prepare(root), config=digest([environment, exposure])
  return index => {
    const samples = exposure.offsets.map(offset => evaluate(index+offset,exposure.sampleCaptions ? index+offset : index))
    return samples.every(Boolean) ? digest([config,index,samples]) : null
  }
}
