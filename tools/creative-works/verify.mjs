import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { decodePcm } from '../../lib/motion/beats.js'
import { matchTransient } from '../../lib/motion/sync.js'
import { projectHost } from '../project-test-host.mjs'
import { assertCreativeDelivery } from '../../lib/motion/creative-guard.js'
import { readTimeline } from '../../lib/motion/project.js'
import { renderProject } from '../../lib/motion/render.js'
import { hash, inspectAudio, json, contact } from './project.mjs'

async function locateSwitch(source, output, fps) {
  const decode=async file=>{
    const {pcm,sampleRate}=await decodePcm(file)
    const samples=Float64Array.from({length:pcm.length/2},(_,i)=>pcm.readInt16LE(i*2)/32768)
    return {samples,sampleRate}
  }
  const a=await decode(source), b=await decode(output)
  assert.equal(a.sampleRate,b.sampleRate)
  // Same search interval for both edits, including their two candidate times.
  const hit=matchTransient(a.samples,b.samples,0,3.1,a.sampleRate,.4)
  assert.ok(hit,'switch signal missing or ambiguous')
  return {...hit, frame:hit.at*fps}
}

async function verify(out) {
  const report = JSON.parse(readFileSync(join(out,'production.json'),'utf8'))
  const { options, backups, renders, assets } = report
  const handoff = report.kind === 'handoff'
  assert.equal(backups.length, 2)
  mkdirSync('.tmp', { recursive:true })
  const root = mkdtempSync(resolve('.tmp','works-verify-'))
  try {
    for (const asset of assets) assert.equal(hash(readFileSync(join(out, 'sources', asset.file))), asset.sha256)
    for (const film of renders) {
      const movie = join(out,film.filename)
      const evidence = JSON.parse(readFileSync(movie + '.creative.json', 'utf8'))
      assert.equal(hash(readFileSync(movie)), evidence.sha256)
      assert.equal(film.sha256, evidence.sha256)
      assert.equal(hash(readFileSync(movie + '.creative.png')), evidence.sheet.sha256)
      assert.deepEqual(evidence.checks.results.filter(v=>v.level==='required' && v.status!=='pass'),[])
      const sound = await inspectAudio(movie,root,options.fps)
      assert.ok(sound.truePeakDb != null && sound.truePeakDb < 0 && sound.rms > .005, JSON.stringify(sound))
      if (film.filename === 'pilot.mp4') {
        report.pilot = {...sound,globalFrame:sound.frame+options.pilot[0]}
        assert.ok(Math.abs(report.pilot.globalFrame-options.cue)<=1)
      } else {
        film.decodedAudio = sound
        if (options.cue != null) {
          const shift = handoff && film.filename==='revised.mp4' ? 6 : 0
          const cue=handoff ? await locateSwitch(join(out,'sources','switch.wav'),movie,options.fps) : sound
          if(handoff) film.switch=cue
          assert.ok(Math.abs(cue.frame-options.cue-shift)<=1)
        }
      }
      console.log(film.filename, 'dBTP',sound.truePeakDb,'LUFS',sound.integratedLufs,'peak at',sound.frame)
    }
    assert.equal(renders.at(-2).decodedAudio.sha256===renders.at(-1).decodedAudio.sha256,!handoff)
    if (handoff) {
      const delta=renders[1].switch.frame-renders[0].switch.frame
      console.log('Sound alignment',renders.map(v=>v.switch),'shift',delta)
      assert.ok(Math.abs(delta-6)<.05)
    }
    const pictures = []
    const frames = handoff ? [0,29,90,96,164,224] : [options.cue ?? Math.floor(options.start*.7), options.duration*options.fps-1]
    for (const [i,item] of backups.entries()) {
      const base = join(root, 'copy-' + i)
      const host = projectHost(base)
      host.connect('a')
      const post = async (action, data) => {
        const { payload } = await host.post('a',action,data)
        assert.ok(payload.ok, payload.error)
        return payload
      }
      try {
        const { ticket } = await post('project-list')
        const { directory } = await post('project-backups', { ticket })
        assert.ok(resolve(directory).startsWith(base+sep))
        const name = basename(item.path)
        cpSync(join(out,item.path),join(directory,name),{recursive:true})
        const check = await post('project-backup-check',{ ticket, name })
        assert.ok(check.verified && check.digest===item.digest)
        const restored = await post('project-backup-restore',{ ticket,name })
        const { dir } = await post('workbench-session',{ path: restored.path })
        const timeline = readTimeline(dir)
        assertCreativeDelivery(dir,timeline)
        assert.equal(timeline.durationInFrames,options.duration*options.fps - (handoff && i===1 ? 15 : 0))
        const result = await renderProject(dir,{ operation:'still', backend:'drawai', isolatedScenes:true, frames }).promise
        pictures.push(new Map(result.frames.map((row,j)=>[frames[j],{png: readFileSync(join(dir,'.out','qa',row.filename))}])))
        console.log('Restored',name,check.files,'files',result.frames.map(row=>row.sha256.slice(0,10)))
      } finally { host.dispose() }
    }
    const same = frames.map(frame=>hash(pictures[0].get(frame).png)===hash(pictures[1].get(frame).png))
    assert.deepEqual(same,handoff ? [true,false,false,false,false,false] : [true,false])
    contact(join(out,'restored.png'),pictures[1],options.fps,handoff ? 470 : 692,handoff ? 3 : 2,pictures[0])
    report.restore = { frames, same, sha256:pictures.map(group=>[...group.values()].map(row=>hash(row.png))) }
    json(join(out,'production.json'),report)
    console.log('PASS',report.kind,'isolated restoration, raw frames and stereo PCM')
  } finally { rmSync(root,{recursive:true,force:true,maxRetries:5}) }
}

if (process.argv.length < 3) throw Error('Supply generated work directories')
for (const dir of process.argv.slice(2)) await verify(resolve(dir))
