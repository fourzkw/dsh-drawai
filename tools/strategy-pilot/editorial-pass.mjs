// An offline editorial pass on the third draft of the stable follow-up.
// No model calls. Preserve every material, the model's dial animation and
// the timing of the cue. Only stage the opening and the title composition.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fixture, route } from './fixture.mjs'
import { hash, json } from '../creative-works/project.mjs'

const [paper,comparison,output,...flags]=process.argv.slice(2)
if(!paper||!comparison||!output)throw Error('Supply paper, contrast results and a fresh output directory')
const dir=resolve(output,'stable')
if(existsSync(dir))throw Error('Use a fresh directory')
const input=readFileSync(resolve(comparison,'stable','diagnosis.json'))
const prior=JSON.parse(input)
assert.equal(prior.originalChoice,true)
assert.equal(prior.draft,3)
assert.equal(prior.arm,'stable')
const ops=structuredClone(prior.corrected.operations)
const key=(property,values)=>values.map(([frame,value])=>({frame,value,property,easing:'easeInOut'}))
function change(clipId,values){
  const step=ops.findLast(op=>op.op==='set_keyframes'&&op.clipId===clipId)
  step.keyframes=[...step.keyframes.filter(k=>k.property!=='transform.y'),...key('transform.y',values)]
}
change('radio',[[0,690],[15,575],[30,406],[45,245],[60,68],[76,-44],[89,-22],[120,0],[239,0],[300,-8],[359,-8]])
change('red-front',[[0,-115],[22,-80],[45,-30],[89,20],[120,92],[239,92],[300,20],[359,20]])
change('pine-front',[[0,24],[30,104],[45,145],[89,90],[120,138],[239,138],[300,124],[359,124]])
mkdirSync(dir,{recursive:true})
const record={arm:'stable',choice:'offline-editorial',requests:[],source:prior.source,
  input:hash(input),original:prior.operationsHash,operations:ops,
  scope:'原稿离线改编。保留原件、微调旋钮与声音时点，调整纸层、机身入画、字色及片尾分区。不得计入模型成绩。'}
const save=()=>json(join(dir,'result.json'),record)
const start=performance.now()
const draft=await fixture(resolve(paper),dir,'stable')
try {
  assert.equal(record.source,draft.source)
  const {call,raw,attached,revision}=await draft.openDraft(ops)
  const capabilities={modelVersion:route,tools:true}
  const rules=prior.rules
  await call('motion_project',{action:'creative',capabilities,baseRevision:await revision(),creative:{brief:{rules}}})
  const baseRevision=await revision()
  const result=await raw('motion_preview',{baseRevision,capabilities,review:true,trial:{id:'opening'},frames:[0,22,45,89,120,165,239,315,359]})
  const image=attached.get(result.image?.attachmentId)
  assert.ok(image)
  writeFileSync(join(dir,'preview.png'),image)
  const review=JSON.parse(result.details).review
  record.checks=review.results.filter(v=>rules.some(r=>r.id===v.id))
  save()
  assert.equal(record.checks.length,rules.length)
  assert.ok(record.checks.every(v=>v.status==='pass'),JSON.stringify(record.checks.map(v=>[v.id,v.status,v.coverage])))
  assert.equal(await revision(),baseRevision)
  console.log('PASS',record.checks.map(v=>[v.id,v.coverage]))
}finally{draft.close()}
if(!flags.includes('--look')){
  const f=await fixture(resolve(paper),dir,'stable')
  try{
    assert.equal(record.source,f.source)
    await f.publish(ops,record,save)
    assert.ok(record.measured.hardStructure&&record.measured.audioWithinOneFrame)
    assert.equal(record.measured.declaredImageDependencies.length,3)
    console.log('PASS',record.full.info,record.full.audio.globalFrame)
  }finally{
    record.ms=Math.round(performance.now()-start)
    save()
    f.close()
  }
}
