// Compare two independently timed renders of a common scene. This is a
// fixture for motion fidelity, not an editor-wide ranking or a speed test.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
const width = 960, height = 540, fps = 24, durationInFrames = 72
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
// The marker spans 792 pixels in 72 frames, exactly 11 pixels per frame.
const ticks = Array.from({ length: 60 }, (_, i) =>
  `<i style="transform:rotate(${6 * i}deg);height:${i % 5 ? 6 : 15}px"></i>`).join('')
const body = `<section id="main" data-composition-id="main" data-start="0" data-duration="3" data-width="960" data-height="540">
  <div id="poster" class="clip" data-track-index="0" data-start="0" data-duration="3">
    <div class="brand"><em></em>AIR 01</div>
    <div class="tag">SIGNAL STUDY &nbsp; / &nbsp; 01</div>
    <div class="clipbox"><h1>On air.</h1></div>
    <div class="line"></div>
    <div class="frequency">88.6 <span>MHz</span></div>
    <div class="face">
      <div class="ticks">${ticks}</div>
      <div class="wheel"><div class="needle"></div><div class="tip"></div></div>
      <div class="knob"><strong>FM</strong></div>
    </div>
    <div class="rail"></div><div id="tracker"></div>
  </div>
</section>`
const styling = `#main,#poster{position:relative;width:960px;height:540px;overflow:hidden}
  #poster{color:#fbefce;background:radial-gradient(circle at 74% 47%,#245753,#092c30 65%);font-family:"Noto Sans SC",sans-serif}
  #poster *{box-sizing:border-box;position:absolute;margin:0}
  .brand,.tag{top:50px;line-height:22px;font-size:15px;font-weight:700;letter-spacing:3px}
  .brand{left:96px}.brand em{width:12px;height:12px;top:5px;left:-25px;border-radius:50%;background:#ff994e}
  .tag{right:72px;font-size:12px;letter-spacing:2px}
  .clipbox{left:63px;top:151px;width:458px;height:150px;overflow:hidden}
  h1{font-size:135px;letter-spacing:-8px;line-height:146px;white-space:nowrap}
  .line{width:272px;height:3px;left:73px;top:319px;background:#ff994e;transform-origin:left center}
  .frequency{left:72px;top:342px;font-size:39px;letter-spacing:1px;font-weight:700}
  .frequency span{position:relative!important;font-size:24px;color:#ff994e}
  .face{left:548px;top:110px;width:324px;height:324px;border-radius:50%;box-shadow:0 18px 35px #031e2280;background:#173c3e}
  .ticks,.wheel{inset:0}
  .ticks i{top:10px;left:161px;width:2px;background:#f2d59d;transform-origin:1px 152px}
  .needle{left:160px;top:23px;width:4px;height:135px;background:#ff9139;border-radius:2px}
  .tip{width:12px;height:12px;border-radius:50%;background:#ff9139;left:156px;top:17px}
  .knob{inset:69px;border-radius:50%;border:4px solid #ffbc76;background:linear-gradient(125deg,#ff9943,#dd5122);box-shadow:2px 8px 14px #0005}
  strong{font-size:47px;font-weight:700;line-height:178px;text-align:center;width:100%;color:#fff8e0}
  .rail{left:72px;top:478px;width:816px;height:3px;background:#67837a}
  #tracker{left:72px;top:470px;width:24px;height:20px;border-radius:4px;background:#3affbb}`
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
const gsapKeys = `
  const tl = gsap.timeline({paused:true,defaults:{ease:'none',force3D:false}})
  tl.fromTo('.wheel',{rotation:-120},{rotation:120,duration:3},0)
    .fromTo('h1',{y:150},{y:0,duration:1,ease:'power1.out'},0)
    .fromTo('.frequency',{x:-45,opacity:0},{x:0,opacity:1,duration:1,ease:'power1.out'},.5)
    .fromTo('.line',{scaleX:0},{scaleX:1,duration:1},.25)
    .fromTo('.knob',{scale:.84},{scale:1.08,duration:1.5,yoyo:true,repeat:1},0)
    .fromTo('#tracker',{x:0},{x:792,duration:3},0)
  window.__timelines = {main:tl}`
const native = `<style>${styling}${nativeKeys}</style>${body}`
writeFileSync(join(project, 'drawai.html'), native)
writeFileSync(join(source, 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0}${faces}${styling}</style></head>
<body>${body}<script src="./gsap.min.js"></script><script>${gsapKeys}</script></body></html>`)
copyFileSync(gsap, join(source, 'gsap.min.js'))
const timeline = normalizeTimeline({ version: 2, width, height, fps, durationInFrames, shots: [],
  tracks: [{ id: 'main', role: 'main', clips: [] }] })
const graphic = compileWebScene(parseFragment(native))
const result = applyTimelineCommands(timeline, [
  { op: 'create_graphic', sourceId: 'html', name: 'On air', graphic, durationFrames: durationInFrames },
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
    if (frame[p] < 115 && frame[p + 1] > 205 && frame[p + 2] > 130) { sum += x + .5; pixels++ }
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
    const target = 84 + 11 * frame
    report.push({ frame, target, drawai: marker(a), hyperframes: marker(b),
      whole: rgb(a, b, 0, 0, width, height), type: rgb(a, b, 50, 137, 460, 266), dial: rgb(a, b, 540, 102, 340, 340) })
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
const summary = {
  width, height, fps, frames: report.length,
  rgbMAE: Object.fromEntries(['whole', 'type', 'dial'].map((k) => [k, stats(report.map((r) => r[k]))])),
  markerPixelError: Object.fromEntries(['drawai', 'hyperframes'].map((k) => [k, stats(report.map((r) => Math.abs(r[k] - r.target)))])),
}
writeFileSync(join(project, 'comparison.json'), JSON.stringify({ summary, report }, null, 2))
console.log('Comparison', JSON.stringify(summary))
assert.ok(summary.markerPixelError.drawai.max < 1 && summary.markerPixelError.hyperframes.max < 1)
assert.ok(summary.rgbMAE.whole.max < 4 && summary.rgbMAE.type.max < 7 && summary.rgbMAE.dial.max < 7)
console.log('PASS frame count, whole frame, title, dial and 72 marker positions')
