// Compare two independently timed renders of a common scene. This is a
// fixture for motion fidelity, not an editor-wide ranking or a speed test.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseFragment } from 'parse5'
import { generateSource } from '../src/motion/generate-source.mjs'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { availableBundledFontFaces, writeBundledFonts } from '../src/motion/fonts.js'
import { compileWebScene } from '../src/motion/web-scene.js'
import { normalizeTimeline } from '../src/motion/timeline.js'
import { writeTimeline } from '../src/motion/project.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { renderProject } from '../src/motion/render.js'

const executable = process.env.DRAWAI_HYPERFRAMES_CLI
const require = createRequire(executable ? resolve(executable) : import.meta.url)
const gsap = process.env.DRAWAI_GSAP_PATH || require.resolve('gsap/dist/gsap.min.js')
const refraction = process.argv.includes('--refraction')
const width = 960, height = 540, fps = 24, durationInFrames = refraction ? 96 : 72
const temp = resolve('.tmp')
mkdirSync(temp, { recursive: true })
const project = mkdtempSync(join(temp, 'drawai-compare-'))
const source = join(project, 'scenes')
mkdirSync(source)
mkdirSync(join(project, 'assets'))
console.log('Comparison project', project)
// A generic system family can be remapped by either renderer. Give both
// sides the same local font binaries and include those in the source hash.
writeBundledFonts(project)
const fonts = availableBundledFontFaces(project).filter((f) => f.family === 'Noto Sans SC')
assert.ok(fonts.length)
for (const f of fonts) copyFileSync(join(project, 'assets', 'fonts', f.file), join(source, f.file))
const faces = fonts.map((f) => `@font-face{font-family:"Noto Sans SC";font-style:${f.style || 'normal'};font-weight:${f.weight};src:url("./${f.file}")}`).join('\n')

// The structure, paint, fonts, timing and cubic/quadratic curves are shared.
// Both designs have a 792-pixel reference movement measured independently.
const example = readFileSync(new URL('../examples/motion/' + (refraction ? 'refraction' : 'on-air') + '.html', import.meta.url), 'utf8')
const [, styling, body, gsapKeys] = example.match(/<style>([\s\S]+?)<\/style>\s*(<section[\s\S]+?<\/section>)\s*<script type="text\/plain">([\s\S]+?)<\/script>/)
const nativeKeys = `
  .wheel{animation:spin 3s linear both}
  h1{animation:rise 1s cubic-bezier(.333333,.666667,.666667,1) both}
  .frequency{animation:enter 1s .5s cubic-bezier(.333333,.666667,.666667,1) both}
  .line{animation:bar 1s .25s linear both}
  .knob{animation:pulse 1.5s linear alternate 2 both}
  #tracker{animation:move 3s linear both}
  @keyframes spin{from{transform:rotate(-120deg)}to{transform:rotate(120deg)}}
  @keyframes rise{from{transform:translateY(150px)}to{transform:translateY(0)}}
  @keyframes enter{from{transform:translateX(-45px);opacity:0}to{transform:translateX(0);opacity:1}}
  @keyframes bar{from{transform:scaleX(0)}to{transform:scaleX(1)}}
  @keyframes pulse{from{transform:scale(.84)}to{transform:scale(1.08)}}
  @keyframes move{from{transform:translateX(0)}to{transform:translateX(792px)}}`
const convert = refraction || process.argv.includes('--import-gsap')
const notation = `<script src="./gsap.min.js"></script><script>${gsapKeys}</script>`
const native = convert ? `<style>${styling}</style>${body}${notation}` : `<style>${styling}${nativeKeys}</style>${body}`
writeFileSync(join(project, 'drawai.html'), native)
writeFileSync(join(source, 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0}${faces}${styling}</style></head>
<body>${body}${notation}</body></html>`)
copyFileSync(gsap, join(source, 'gsap.min.js'))
const timeline = normalizeTimeline({ version: 2, width, height, fps, durationInFrames, shots: [],
  tracks: [{ id: 'main', role: 'main', clips: [] }] })
const graphic = compileWebScene(parseFragment(native))
if (convert) {
  assert.equal(graphic.scene.motion.length, refraction ? 43 : 6)
  assert.equal(JSON.stringify(graphic).includes('gsap'), false)
}
const result = applyTimelineCommands(timeline, [
  { op: 'create_graphic', sourceId: 'html', name: refraction ? '折光' : 'On air', graphic, durationFrames: durationInFrames },
  { op: 'insert_clip', clipId: 'card', role: 'main', shotId: 'html', startFrame: 0, durationFrames: durationInFrames },
])
writeTimeline(project, result.timeline)
const job = renderProject(project, { operation: 'full', backend: 'drawai', render: { crf: 14, preset: 'medium' } })
assert.equal(job.backend, 'drawai')
assert.equal((await job.promise).frames, durationInFrames)
const hf = await generateSource(project, { engine: 'hyperframes', input: 'scenes/index.html', id: 'reference',
  dependency: fonts.map((f) => 'scenes/' + f.file), executable })
const files = [job.output, join(project, 'assets', hf.file)]
console.log('DrawAI and HyperFrames outputs', files)

// Decode without frame duplication, with the color metadata present on each
// film. RGB error includes encoder settings, chroma subsampling and fonts.
const bytes = width * height * 3
const planes = files.map((_, n) => join(project, n + '.rgb'))
const descriptors = []
const report = []
function marker(frame) {
  let sum = 0, pixels = 0
  for (let y = 472; y < 488; y++) for (let x = 50; x < 910; x++) {
    const p = (width * y + x) * 3
    if (refraction ? frame[p] > 188 && frame[p + 1] < 125 && frame[p + 2] < 104 :
      frame[p] < 115 && frame[p + 1] > 205 && frame[p + 2] > 130) { sum += x + .5; pixels++ }
  }
  assert.ok(pixels > 240, '缺少定位色块')
  return sum / pixels
}
function rgb(a, b, x, y, w, h) {
  let sum = 0
  for (let row = y; row < y + h; row++) {
    const first = (width * row + x) * 3
    for (let i = first; i < first + w * 3; i++) sum += Math.abs(a[i] - b[i])
  }
  return sum / (w * h * 3)
}
try {
  for (const [i, file] of files.entries()) {
    await runFfmpeg(['-i', file, '-an', '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', planes[i]], { cwd: project })
    assert.equal(statSync(planes[i]).size, bytes * durationInFrames, '成片尺寸或帧数错误')
    descriptors.push(openSync(planes[i], 'r'))
  }
  const buffers = files.map(() => Buffer.alloc(bytes))
  for (let frame = 0; frame < durationInFrames; frame++) {
    for (let i = 0; i < 2; i++) {
      assert.equal(readSync(descriptors[i], buffers[i], 0, bytes, frame * bytes), bytes)
    }
    const [a, b] = buffers
    const target = 84 + 792 * frame / durationInFrames
    report.push({ frame, target, drawai: marker(a), hyperframes: marker(b),
      whole: rgb(a, b, 0, 0, width, height), type: rgb(a, b, 50, 137, refraction ? 330 : 460, 266),
      [refraction ? 'lens' : 'dial']: refraction ? rgb(a, b, 390, 85, 520, 380) : rgb(a, b, 540, 102, 340, 340) })
  }
} finally {
  for (const fd of descriptors) closeSync(fd)
  for (const file of planes) rmSync(file, { force: true })
}
function stats(values) {
  values.sort((a, b) => a - b)
  const round = (n) => +n.toFixed(4)
  return { mean: round(values.reduce((a, b) => a + b, 0) / values.length),
    p95: round(values[Math.ceil(.95 * values.length) - 1]), max: round(values.at(-1)) }
}
const subject = refraction ? 'lens' : 'dial'
const summary = {
  width, height, fps, frames: report.length, drawaiSource: convert ? 'converted-timeline' : 'css',
  rgbMAE: Object.fromEntries(['whole', 'type', subject].map((k) => [k, stats(report.map((r) => r[k]))])),
  markerPixelError: Object.fromEntries(['drawai', 'hyperframes'].map((k) => [k, stats(report.map((r) => Math.abs(r[k] - r.target)))])),
}
writeFileSync(join(project, 'comparison.json'), JSON.stringify({ summary, report }, null, 2))
console.log('Comparison', JSON.stringify(summary))
assert.ok(summary.markerPixelError.drawai.max < 1 && summary.markerPixelError.hyperframes.max < 1)
assert.ok(summary.rgbMAE.whole.max < 4 && summary.rgbMAE.type.max < 7 && summary.rgbMAE[subject].max < 7)
console.log('PASS frame count, whole frame, title,', subject, 'and', durationInFrames, 'marker positions')
