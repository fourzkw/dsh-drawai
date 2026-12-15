import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { readDotLottie } from '../src/motion/lottie-import.js'
import { lottieSummary, validateLottie, lottieInstance } from '../src/motion/lottie.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { movingBadge } from './motion-lottie-fixture.mjs'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { decodePng } from '../src/raster.js'

function zip(files) {
  const chunks = [], entries = []
  let offset = 0
  for (const [name, value] of Object.entries(files)) {
    const raw = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))
    const data = deflateRawSync(raw)
    const entry = Buffer.alloc(30)
    const path = Buffer.from(name)
    let crc = -1
    for (const byte of raw) {
      crc ^= byte
      for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
    entry.writeUInt32LE(0x04034b50)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(8, 8)
    entry.writeUInt32LE(~crc >>> 0, 14)
    entry.writeUInt32LE(data.length, 18)
    entry.writeUInt32LE(raw.length, 22)
    entry.writeUInt16LE(path.length, 26)
    const row = Buffer.alloc(46)
    row.writeUInt32LE(0x02014b50)
    row.writeUInt16LE(20, 4)
    entry.copy(row, 6, 4)
    row.writeUInt32LE(offset, 42)
    chunks.push(entry, path, data)
    entries.push(row, path)
    offset += entry.length + path.length + data.length
  }
  const index = Buffer.concat(entries)
  const tail = Buffer.alloc(22)
  tail.writeUInt32LE(0x06054b50)
  tail.writeUInt16LE(entries.length / 2, 8)
  tail.writeUInt16LE(entries.length / 2, 10)
  tail.writeUInt32LE(index.length, 12)
  tail.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, index, tail])
}
const icon = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><rect width="72" height="72" fill="#ff8000"/></svg>').render().asPng()
const prop = (k) => ({ a: 0, k })
const design = movingBadge()
const ks = { p: prop([180, 30, 0]), a: prop([0,0,0]), s: prop([100,100,100]), o: prop(100), r: prop(0) }
const mask = { inv: false, mode: 'a', o: prop(100), x: prop(0),
  pt: prop({ i: Array.from({ length: 4 }, () => [0,0]), o: Array.from({ length: 4 }, () => [0,0]),
    v: [[0,0],[36,0],[36,72],[0,72]], c: true }) }
design.layers.push({ ind: 2, nm: 'Image', ty: 2, refId: 'tile', sr: 1, ks, st: 0, ip: 12, op: 72, bm: 0,
  hasMask: true, masksProperties: [mask] })
design.assets = [{ id: 'tile', w: 72, h: 72, p: 'image.png', u: 'i/', e: 0 }]
const manifest = { version: '2', animations: [{ id: 'intro' }, { id: 'edit' }], initial: { animation: 'edit' } }
const files = { 'manifest.json': manifest, 'a/intro.json': movingBadge(), 'a/edit.json': design, 'i/image.png': icon }
const archive = zip(files)
const pack = await readDotLottie(archive)
assert.equal(pack.selected, 'edit')
assert.deepEqual(pack.ids, ['intro', 'edit'])
assert.equal((await readDotLottie(archive, { animationId: 'intro' })).animation.layers.length, 1)
const legacy = structuredClone(design)
legacy.assets[0].u = 'images/'
const v1 = await readDotLottie(zip({ 'manifest.json': { version: '1', animations: [{ id: 'badge' }] },
  'animations/badge.json': legacy, 'images/image.png': icon }))
assert.deepEqual(v1.animation, pack.animation)
await assert.rejects(readDotLottie(archive, { animationId: 'bogus' }), /找不到/)
await assert.rejects(readDotLottie(zip({ ...files, '../bad': Buffer.alloc(2) })), /路径/)
await assert.rejects(readDotLottie(zip({ ...files, 'i/image.png': Buffer.alloc(2500000) })), /超出/)
await assert.rejects(readDotLottie(zip({ ...files, 'i/image.png': Buffer.from('bad') })), /PNG/)
const damaged = Buffer.from(archive)
damaged[damaged.readUInt32LE(damaged.length - 6) + 16] ^= 1
await assert.rejects(readDotLottie(damaged), /校验/)
assert.throws(() => validateLottie(design), /内嵌/)
const report = lottieSummary(pack.animation)
assert.equal(report.images, 1)
assert.equal(report.masks, 1)
assert.deepEqual(report.layers[1].fields, ['hidden', 'opacity', 'x', 'y'])
const base = graphicOptions({ preset: 'lottie', animation: pack.animation })
assert.throws(() => graphicOptions(base, { layerEdits: { 'layer-1': { color: '#ffffff' } } }), /不支持/)
assert.throws(() => graphicOptions(base, { layerEdits: { 'layer-5': { hidden: true } } }), /找不到/)
const layerEdits = { 'layer-0': { x: 30, color: '#ff00ff', opacity: 50 }, 'layer-1': { x: 80 } }
const result = lottieInstance(graphicOptions(base, { layerEdits }))
assert.equal(result.layers[0].ks.p.k[0].s[0], 82)
assert.equal(result.layers[0].ks.o.k, 50)
assert.equal(pack.animation.layers[0].ks.p.k[0].s[0], 52)
assert.deepEqual(result.layers[0].shapes[0].it[1].c.k, [1,0,1,1])
console.log('PASS dotLottie v1/v2, multi-animation selection, compressed images, limits, CRC and per-layer edits')
if (process.argv.includes('--unit')) process.exit(0)

const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const dir = mkdtempSync(join(tmp, 'lottie-pack-'))
try {
  mkdirSync(join(dir, 'assets'))
  const timeline = normalizeTimeline({ version: 2, width: 480, height: 270, fps: 30, durationInFrames: 180,
    shots: [{ id: 'item', recipeId: 'graphic', graphic: base, sourceDurationFrames: 60 }],
    tracks: [{ id: 'main', role: 'main', clips: [{}, { layerEdits }, { layerEdits: { 'layer-1': { hidden: true } } }]
      .map((parameters, i) => ({ id: 'part' + i, shotId: 'item', startFrame: i * 60, durationFrames: 60, parameters })) }] })
  writeTimeline(dir, timeline)
  const job = await renderProject(dir, { backend: 'drawai', operation: 'still', frames: [0, 60, 120, 30, 60] }).promise
  const pictures = job.frames.map(({ filename }) => decodePng(readFileSync(join(dir, '.out', 'qa', filename))))
  function pixel(i, x, y, expected) {
    const at = (y * pictures[i].width + x) * 4
    const rgb = [...pictures[i].data.slice(at, at + 3)]
    assert.ok(rgb.every((v, c) => Math.abs(v - expected[c]) < 4), JSON.stringify({ i, x, y, rgb, expected }))
  }
  pixel(0, 198, 42, [255,128,0])
  pixel(0, 230, 42, [0,0,0])
  pixel(1, 198, 42, [0,0,0])
  pixel(1, 278, 42, [255,128,0])
  pixel(1, 82, 135, [128,0,128])
  pixel(2, 198, 42, [0,0,0])
  assert.equal(job.frames[1].sha256, job.frames.at(-1).sha256)
  console.log('PASS embedded PNG, vector mask, independently moved, recolored and hidden layers, repeat seeks')
} finally { rmSync(dir, { force: true, recursive: true, maxRetries: 3 }) }
const { agentFixture } = await import('./check-agent-bridge.mjs')
const f = await agentFixture()
try {
  const session = await f.post('workbench-session', { path: f.path })
  assert.ok(realpathSync(session.dir).startsWith(realpathSync(f.root) + sep))
  const file = join(session.dir, 'icons.lottie')
  writeFileSync(file, archive)
  const payload = await f.host.tool('dsh', 'motion_project', { action: 'import_lottie', path: f.path, file,
    animationId: 'edit', baseRevision: f.revision, reveal: false })
  const imported = JSON.parse(payload.details)
  assert.equal(imported.selected, 'edit')
  assert.equal(imported.editable.images, 1)
  assert.equal(imported.editable.masks, 1)
  console.log('PASS DSH imports dotLottie and identifies editable layer boundaries')
} finally { await f.close() }
