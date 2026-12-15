import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseFragment } from 'parse5'
import { compileWebScene } from '../lib/motion/web-scene.js'
import { normalizeTimeline } from '../lib/motion/timeline-ops.js'
import { writeTimeline } from '../lib/motion/timeline-store.js'
import { reviseCreative } from '../lib/motion/creative-guard.js'
import { checkBrief } from '../lib/motion/creative-checks.js'
import { inspectLayers, layerFootprint } from '../lib/motion/creative-layers.js'
import { reviewWithEvidence, previewWithEvidence } from '../lib/motion/creative-preview.js'
import { renderProject } from '../lib/motion/render.js'

function rectangle(id, x, color) {
  return { id, recipeId:'graphic', sourceDurationFrames:10, graphic:compileWebScene(parseFragment(
    '<main data-width="320" data-height="180" data-duration="1"><div data-layer="swatch" style="position:absolute;' +
    'background:'+color+';top:0;left:'+x+'px;width:160px;height:180px"></div></main>')) }
}
const scene=normalizeTimeline({ version:2,width:320,height:180,fps:30,durationInFrames:10,
  shots:[rectangle('green',0,'#00ee00'),rectangle('red',80,'#ee0000')],
  tracks:['green','red'].map((id,i)=>({ id:'track-'+id, role:i?'overlay':'main',
    clips:[{ id, shotId:id, startFrame:0,durationFrames:10,keyframes:[{frame:0,property:'opacity',value:1}] }] })) })
const required={origin:'user',level:'required',frame:3,description:'图层在指定位置可见'}
const coverage={...required,id:'hero',check:'visibility',clipId:'green',min:.24,max:.26}
const crossing={...required,id:'collision',check:'overlap',clipId:'red',elementId:'swatch',againstClipId:'green',min:.49,max:.51}
const contrast={...required,id:'ratio',check:'contrast',clipId:'red',elementId:'swatch',ratio:4,min:.49,max:.51}
const rules=[coverage,crossing,{...coverage,id:'tile',area:[0,0,.25,1],min:.99,max:1},contrast]
const t=reviseCreative('',scene,{brief:{rules}})
assert.ok(checkBrief('',t).results.every(v=>v.status==='pending'))
for(const delta of [{clipId:'x'},{frame:10},{area:[0,0,3,4]},{threshold:255},{min:2},{againstClipId:'red'},{againstClipId:'other'}])
  assert.throws(()=>reviseCreative('',scene,{brief:{rules:[{...crossing,...delta}]}}))
assert.throws(()=>reviseCreative('',scene,{brief:{rules:Array.from({length:9},(_,i)=>({...coverage,id:'v'+i}))}}),/8 项/)
const pixel=color=>({width:1,height:1,data:Uint8Array.from([color,10,10,255])})
const overlap=t.creative.brief.rules[1]
assert.equal(layerFootprint(overlap,pixel(0),pixel(0),pixel(200)).pass,false,'missing foreground is not a zero-overlap pass')
assert.equal(layerFootprint(overlap,pixel(200),pixel(0),pixel(16)).overlap,0)
assert.equal(layerFootprint(overlap,pixel(200),pixel(0),pixel(17)).overlap,1)
assert.equal(layerFootprint(overlap,pixel(200),pixel(0),pixel(17)).pass,false)
const measured=t.creative.brief.rules[3]
assert.equal(measured.threshold,2)
const gray=v=>({width:1,height:1,data:Uint8Array.from([v,v,v,255])})
assert.equal(layerFootprint({...measured,ratio:21},gray(255),gray(0)).qualifying,1)
assert.equal(layerFootprint(measured,gray(160),gray(170)).qualifying,0)
assert.equal(layerFootprint({...measured,min:0,max:1},gray(123),gray(123)).pass,false)
for(const ratio of [.9,21.1,'x']) assert.throws(()=>reviseCreative('',scene,{brief:{rules:[{...contrast,ratio}]}}))
const before=JSON.stringify(t)
const signal=AbortSignal.abort(Error('interrupt layer check'))
await assert.rejects(inspectLayers('',t,[3],new Map(),{signal}),/interrupt layer check/)
console.log('PASS layer bounds, invalid targets, hidden foreground, threshold and cancellation')
if(process.argv.includes('--unit'))process.exit(0)

mkdirSync('.tmp',{recursive:true})
const dir=mkdtempSync(resolve('.tmp','layers-'))
try {
  mkdirSync(join(dir,'assets'))
  writeTimeline(dir,t)
  const common={isolatedScenes:true,backend:'drawai',frames:[3,5]}
  function check(report) {
    assert.deepEqual(report.results.map(v=>v.status),['pass','pass','pass','pass'],JSON.stringify(report.results))
    const [a,b,c,d]=report.results
    assert.deepEqual(a.bounds,[0,0,80,180])
    assert.equal(a.coverage,.25)
    assert.equal(b.overlap,80*180)
    assert.equal(b.coverage,.5)
    assert.equal(c.coverage,1)
    assert.equal(d.coverage,.5)
    assert.equal(d.ratio,4)
    assert.equal(d.qualifying,80*180)
  }
  const options={...common,trial:{id:'layers'}}
  const first=await reviewWithEvidence(dir,t,options)
  check(first.report.review)
  const second=await reviewWithEvidence(dir,t,options)
  assert.equal(second.report.proof.replay,true)
  assert.equal(first.report.proof.evidenceId,second.report.proof.evidenceId)
  check(second.report.review)
  check((await previewWithEvidence(dir,t,common)).review)
  assert.equal(before,JSON.stringify(t))
  const observation=new Map()
  const missing=structuredClone(t)
  missing.creative.brief.rules=[{...overlap,elementId:'gone'}]
  await inspectLayers(dir,missing,[3],observation)
  assert.match(checkBrief(dir,missing,observation).results[0].reason,/元素/)
  console.log('PASS actual DOM elements, foreground overlap, visible fraction, cropped area, cached trial and preview agree')
  const output=join(dir,'movie.mp4')
  const full={output,operation:'full',isolatedScenes:true,backend:'drawai',timeline:t}
  const movie=await renderProject(dir,full).promise
  check(JSON.parse(readFileSync(output+'.creative.json','utf8')).checks)
  assert.deepEqual(movie.evidence.failures,[])
  const old=readFileSync(output)
  const wrong=reviseCreative(dir,t,{evidence:false,brief:{rules:[{...crossing,min:0,max:.1}]}},{desktop:true})
  await assert.rejects(renderProject(dir,{...full,timeline:wrong}).promise,/成片复核未通过.*collision/)
  assert.deepEqual(old,readFileSync(output))
  const muted=reviseCreative(dir,t,{evidence:false,brief:{rules:[{...contrast,min:.95,max:1}]}},{desktop:true})
  await assert.rejects(renderProject(dir,{...full,timeline:muted}).promise,/成片复核未通过.*ratio/)
  assert.deepEqual(old,readFileSync(output))
  const pilot=await renderProject(dir,{...full,timeline:reviseCreative(dir,wrong,{evidence:true},{desktop:true}),
    output:join(dir,'pilot.mp4'),frameRange:[2,5]}).promise
  assert.deepEqual(pilot.evidence.failures,['collision'])
  assert.equal(before,JSON.stringify(t))
  console.log('PASS isolated film evidence, failed overlap or contrast preserves prior MP4 with history disabled, pilot stays inspectable')
} finally {rmSync(dir,{recursive:true,force:true,maxRetries:4})}
