// Original HTML/CSS motion study. All motion is on DrawAI's local clock.
// Run with --render to keep a new editable test project and a native MP4.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compareScenePixels } from './scene-pixels.mjs'
import { runCli } from '../lib/studio/cli.js'

export function tideScene() {
  const many = (count, make) => Array.from({ length: count }, (_, i) => make(i)).join('')
  const threads = many(56, (i) => {
    const v = i / 55
    const alpha = (.55 + .36 * Math.sin(Math.PI * v)).toFixed(3)
    const hue = 182 + 32 * Math.sin(v * Math.PI) - 165 * Math.pow(v, 4)
    const tint = 'hsla(' + hue.toFixed(1) + ',91%,74%,' + alpha + ')'
    return '<i style="--a:' + (i * 3.45 - 80).toFixed(2) + 'deg;--d:' + (-i * .039).toFixed(3) +
      's;--r:' + (32 + 9 * Math.sin(v * Math.PI)).toFixed(2) + '%;color:' + tint + '"><b></b></i>'
  })
  const ticks = many(61, (i) => '<span style="height:' + (i % 10 ? i % 5 ? 5 : 10 : 17) + 'px"></span>')
  return `<style>
    .field{width:1280px;height:720px;overflow:hidden;position:relative;color:#edf5ef;
      background:radial-gradient(ellipse at 71% 50%,#153d4f 0%,#0a1e31 37%,#071122 67%,#060e1b 90%);
      font-family:"Noto Sans SC",sans-serif}
    .type{position:absolute;left:82px;top:226px;z-index:2}
    .type h1{margin:0 0 22px -6px;font-size:142px;font-family:"Noto Serif SC",serif;
      line-height:1.22;font-weight:500;letter-spacing:9px;white-space:nowrap}
    .roman{display:flex;align-items:center;gap:22px;letter-spacing:5px;font:500 30px/1.2 Arial,sans-serif;letter-spacing:4px;color:#edf5ef}
    .roman b{display:block;width:48px;height:2px;background:#ff9763}
    .disc{position:absolute;width:624px;height:624px;top:48px;left:542px}
    .disc i,.disc i b,.gauge,.line{position:absolute;display:block}
    .disc i{inset:0;transform:rotate(var(--a))}
    .disc i b{width:88%;height:var(--r);left:6%;top:31%;border:1.55px solid currentColor;border-radius:50%;
      box-shadow:0 0 6px rgba(114,244,255,.08);animation:fold 5s ease-in-out var(--d) infinite}
    @keyframes fold{0%,100%{transform:translateY(-20%) rotate(-9deg) scaleY(.74)}
      52%{transform:translateY(28%) rotate(18deg) scaleY(1.13)}}
    .orb{position:absolute;left:825px;top:331px;width:58px;height:58px;border-radius:50%;
      box-shadow:0 0 46px #ff825469;background:radial-gradient(circle at 31% 19%,#fff1c3,#ffac67 36%,#ff643c 72%,#d84527)}
    .small{position:absolute;font:16px/1.35 "Consolas",monospace;letter-spacing:2px;white-space:nowrap;color:#bbd1d8}
    .key{color:#ffae77}.marker{display:inline-block;width:9px;height:9px;background:currentColor;border-radius:50%;margin-right:18px}
    .gauge{display:flex;align-items:center;justify-content:space-between;left:83px;top:577px;width:330px;height:24px}
    .gauge span{background:#6e97a7;width:1.5px}
    .cursor{display:block;position:absolute;left:83px;top:573px;background:#ff9968;width:3px;height:33px}
    .line{left:84px;top:108px;width:368px;height:1px;background:#476276}
    .side{right:55px;top:295px;color:#7fa5b2;writing-mode:vertical-rl}
    .halo{position:absolute;left:542px;top:48px;width:624px;height:624px;border:1px solid #47758472;border-radius:50%}
    .halo:before,.halo:after{content:"";position:absolute;top:50%;width:14px;height:1px;background:#698797}
    .halo:before{left:-7px}.halo:after{right:-7px}
    </style>
    <section data-width="1280" data-height="720" data-duration="5" class="field">
      <div class="small key" style="top:69px;left:84px"><i class="marker"></i>OCEAN STUDIES</div>
      <div class="small" style="top:69px;left:397px">N°04</div><div class="line"></div>
      <div class="halo"></div>
      <div class="disc" id="loops" data-layer="loops" data-label="潮线">${threads}</div>
      <div class="orb" data-layer="sun" data-label="日轮"></div>
      <div class="type" id="caption" data-layer="caption" data-label="主标题">
        <h1 data-editable="title">潮汐</h1><div class="roman"><span data-editable="deck">TIDAL</span><b></b>FIELD</div>
      </div>
      <div class="gauge">${ticks}</div><i class="cursor" id="cursor" data-layer="cursor" data-label="相位"></i>
      <div class="small" style="top:618px;left:83px">00°</div><div class="small" style="top:618px;left:369px">360°</div>
      <div class="small side" data-editable="index">LUNAR CYCLE</div>
    </section>
    <script type="text/plain">
      const t = gsap.timeline({paused:true})
      t.fromTo("#loops",{rotation:-12},{rotation:78,duration:5,ease:"none"},0)
      t.fromTo("#caption",{x:-38,opacity:0},{x:0,opacity:1,duration:1.25,ease:"power3.out"},0)
      t.fromTo("#cursor",{x:0},{x:330,duration:5,ease:"none"},0)
    </script>`
}

export function tideEdit() {
  return { op: 'create_web_scene', clipId: 'tide', sourceId: 'tide-design',
    name: '潮汐 · 相位研究', role: 'main', startFrame: 0, html: tideScene() }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  mkdirSync('.tmp', { recursive: true })
  const root = mkdtempSync(resolve('.tmp', 'drawai-field-'))
  process.env.DRAWAI_HOME = join(root, 'library-profile')
  delete process.env.DRAWAI_PROJECT_LIBRARY
  delete process.env.DSH_HOME
  const { id } = await runCli(['create', '--title', '潮汐 · Tidal Field'])
  const project = ['--project', id]
  const before = await runCli(['inspect', ...project])
  const request = { baseRevision: before.revision, requestId: 'study', operations: [tideEdit()] }
  const input = join(root, 'tide.json')
  writeFileSync(join(root, 'tide.html'), request.operations[0].html)
  writeFileSync(input, JSON.stringify(request, null, 2))
  const action = [...project, '--allow-edit', '--input', input]
  const frames = [1, 2.5, 4].map((seconds) => Math.floor(before.fps * seconds))
  const poster = join(root, 'poster.png')
  const probe = await runCli(['preview', ...action, '--frame', String(frames[1]), '--out', poster])
  assert.equal((await runCli(['inspect', ...project])).revision, before.revision)
  const saved = await runCli(['edit', ...action])
  assert.equal(saved.revision, probe.draftRevision)
  const check = await runCli(['frame', ...project, '--frame', String(frames[1]), '--out', join(root, 'again.png')])
  const diff = compareScenePixels(readFileSync(poster), readFileSync(check.output))
  assert.equal(diff.before, probe.sha256)
  assert.equal(diff.after, check.sha256)
  console.log('Pixels', JSON.stringify(diff))
  const film = process.argv.includes('--render') && await runCli(['export', ...project, '--allow-export',
    '--json', JSON.stringify({ requestId: 'film', baseRevision: saved.revision })])
  if (film) assert.equal(readFileSync(film.output).toString('ascii', 4, 8), 'ftyp')
  console.log('Tide', JSON.stringify({ root, id, poster, width: before.width, height: before.height, fps: before.fps,
    frames, revision: saved.revision, file: film?.output }))
}
