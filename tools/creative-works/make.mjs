// Run from repo root after node tools/build.mjs. Writes only to a fresh
// output directory. Unlike the fast tests this renders complete H.264 films.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { changeTitle, contact, hash, json, openProject } from './project.mjs'
import { decodePng } from '../../lib/raster.js'

const kind = process.argv[2]
if (!['paper','editorial','product','orbit'].includes(kind)) throw Error('choose paper | editorial | product | orbit')
const { create, options } = await import('./' + kind + '.mjs')
const dest = resolve(process.argv[3] || '.tmp/work-' + kind + '-' + Date.now())
if (existsSync(dest) && readdirSync(dest).length) throw Error('output directory must be empty')
mkdirSync(dest, { recursive: true })
const p = await openProject(dest, options)
const report = { kind, options, renders: [], backups: [] }
function checkpoint() { json(join(dest, 'production.json'), report) }
function sampleDiff(a, b) {
  const { data: x } = decodePng(a.png), { data: y } = decodePng(b.png)
  assert.equal(x.length, y.length)
  let delta = 0
  for (let i = 0; i < x.length; i++) delta += Math.abs(x[i] - y[i])
  return Math.round(delta / x.length * 4 / 3 * 1000) / 1000
}
try {
  const brief = await create(p)
  assert.equal(p.timeline().durationInFrames,options.fps*options.duration,'unexpected material after intended out point')
  await p.creative(brief(options.title))
  if (process.argv.includes('--look')) {
    await p.stills('look', options.frames)
  } else {
    const first = p.timeline()
    report.backups.push(await p.backup('project'))
    checkpoint()
    if (options.pilot) {
      const [start, end] = options.pilot
      report.renders.push(await p.render('pilot', [start,end]))
      const take = await p.decoded('pilot', options.frames.filter(n => n >= start && n <= end).map(n => n - start))
      report.pilot = { ...take.audio, globalFrame: start + take.audio.frame }
      if (options.cue != null) assert.ok(Math.abs(report.pilot.globalFrame - options.cue) <= 1, JSON.stringify(report.pilot))
      checkpoint()
    }
    const films = []
    for (const name of ['original','revised']) {
      if (name === 'revised') {
        await p.creative(brief(options.replacement), 'brief-revised', [changeTitle(options.replacement)])
        const second = p.timeline()
        assert.deepEqual(first.shots, second.shots, 'changing the label altered the originals')
        assert.deepEqual(first.audio, second.audio, 'changing the label altered the soundtrack')
        const clips = t => t.tracks.flatMap(v => v.clips).filter(c => c.id !== 'headline')
        assert.deepEqual(clips(first), clips(second), 'an unrelated layer changed')
        report.backups.push(await p.backup('project-revised'))
        checkpoint()
      }
      const film = await p.render(name, undefined, options.render)
      report.renders.push(film)
      const actual = await p.decoded(name, options.frames)
      assert.ok(actual.audio.peak > .05 && actual.audio.rms > .005)
      if (options.cue != null) assert.ok(Math.abs(actual.audio.frame - options.cue) <= 1)
      film.decodedAudio = actual.audio
      films.push(actual.pictures)
      checkpoint()
    }
    assert.equal(report.renders.at(-1).decodedAudio.sha256, report.renders.at(-2).decodedAudio.sha256)
    report.compare = options.frames.map(frame => ({ frame, rgbMAE: sampleDiff(films[0].get(frame), films[1].get(frame)) }))
    const early = report.compare.filter(v => v.frame < options.start)
    const tail = report.compare.filter(v => v.frame >= options.start)
    // The encoder may change predictions around a cut even for unchanged input.
    assert.ok(early.some(v => v.rgbMAE < 1.5) && tail.some(v => v.rgbMAE > .45))
    const last = options.frames.at(-1)
    contact(join(dest,'titles.png'), new Map([[last,films[1].get(last)]]), options.fps, 736, 2, films[0])
    report.assets = readdirSync(p.assetDir).map(file => ({ file, sha256: hash(readFileSync(join(p.assetDir,file))) }))
    checkpoint()
    console.log('PASS', kind, dest, report.compare)
  }
} finally { await p.close() }
