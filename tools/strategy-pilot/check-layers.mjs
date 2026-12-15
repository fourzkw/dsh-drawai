// Follow-up to the frozen trial. No model access. Detect static openings and
// title collisions and contrast, then try labelled editorial changes.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fixture, route } from './fixture.mjs'
import { hash, json } from '../creative-works/project.mjs'

const [paper,root,output,...selected]=process.argv.slice(2)
const examples={free:3,assisted:3,stable:1,auto:1}
if (!paper||!root||!output||selected.some(v=>!Object.hasOwn(examples,v))) throw Error('Supply paper, evaluation, output folder and optional examples')
const load=path=>JSON.parse(readFileSync(path,'utf8'))
const points=[0,45,89,165,315,359]
const capabilities={modelVersion:route,tools:true}
const keys=(property,values)=>values.map(([frame,value])=>({property,frame,value,easing:'easeInOut'}))

for(const arm of (selected.length?selected:Object.keys(examples))){
  const out=resolve(output,arm)
  if(existsSync(join(out,'before.png')))throw Error('Use a fresh comparison directory')
  const original=load(join(root,arm,'result.json'))
  const n=original.selected ?? examples[arm]
  assert.ok(Number.isInteger(n)&&n>=1&&n<=3)
  const file=join(root,arm,'operations-'+n+'.json')
  const ops=load(file).operations
  const f=await fixture(resolve(paper),out,arm)
  try{
    assert.equal(f.source,original.source)
    const draft=await f.openDraft(ops)
    const {timeline,call,revision}=draft
    const radio=timeline.tracks.flatMap(t=>t.clips).find(c=>c.id==='radio')
    const title=ops.find(op=>op.html?.includes('把声音带回家')).clipId
    const rules=[
      ...[0,45,89].map(frame=>({id:'appearance-'+frame,clipId:'radio',check:'visibility',frame,
        ...(frame===0?{max:.02}:{min:.02}),description:'按遮挡到揭开的意图核对原件在画面的可见比例'})),
      {id:'visible-dial',clipId:'radio',elementId:f.ids.knob,check:'visibility',frame:165,min:.001,description:'调谐时检查旋钮可见面积'},
      ...[315,359].map(frame=>({id:'type-'+frame,clipId:title,againstClipId:'radio',check:'overlap',frame,
        max:.01,description:'检查标题层和机身是否争抢空间'})),
      ...[315,359].map(frame=>({id:'contrast-'+frame,clipId:title,check:'contrast',frame,
        ratio:3,min:.75,threshold:2,area:[.055,.36,.38,.13],description:'核对标题区域内的明暗对比，仅用于此构图的诊断'}))
    ]
    const preferences=await call('motion_project',{action:'creative',capabilities,baseRevision:await revision(),creative:{brief:{rules}}})
    const baseRevision=await revision()
    const data={arm,draft:n,originalChoice:original.selected===n&&original.choice==='model',source:f.source,
      operationsHash:hash(readFileSync(file)),rules,mode:preferences.suggestion.mode,
      scope:'原始操作离线重放，后续诊断及人工定义的候选均不计入首轮成绩'}
    mkdirSync(out,{recursive:true})
    async function trial(tag,operations,ctx=draft,version=baseRevision){
      const answer=await ctx.raw('motion_preview',{baseRevision:version,review:true,capabilities,frames:points,trial:{id:'layout'},...(operations&&{operations})})
      const report=JSON.parse(answer.details)
      const image=ctx.attached.get(answer.image?.attachmentId)
      assert.ok(image)
      writeFileSync(join(out,tag+'.png'),image)
      const checks=report.review.results.filter(v=>rules.some(r=>r.id===v.id))
      assert.equal(checks.length,rules.length)
      assert.ok(checks.every(v=>v.status!=='pending'),JSON.stringify(checks))
      const stats=Object.fromEntries(checks.map(v=>[v.id,v.coverage]))
      data[tag]={operations,sha256:hash(image),evidenceId:report.proof.evidenceId,stats,checks,
        frames:report.frames.map(({frame,sha256})=>({frame,sha256}))}
      json(join(out,'diagnosis.json'),data)
      console.log(arm,tag,JSON.stringify(stats))
    }
    await trial('before')
    if(data.originalChoice){
      assert.ok(!radio.keyframes.some(k=>k.property==='transform.x'))
      const reframe=[{op:'set_keyframes',clipId:'radio',keyframes:[
        ...radio.keyframes,...keys('transform.x',[[0,0],[239,0],[300,440],[359,440]]),
      ]}]
      await trial('after',reframe)
      assert.ok(data.after.stats['type-315']<data.before.stats['type-315'])
      assert.ok(data.after.stats['type-359']<=.01)
      assert.equal(data.after.stats['visible-dial'],data.before.stats['visible-dial'])
      assert.equal(await revision(),baseRevision)
      if(arm==='stable' && n===3 && ops.some(v=>v.clipId==='bg'&&v.html?.includes('H760 L700'))){
        // Rebuild from the recorded operations in a second disposable library.
        // Changing title colours only in the foreground avoids adding a large
        // card to the pixel denominator. The extended panel belongs to bg.
        const corrected=structuredClone(ops)
        const letters=corrected.find(v=>v.clipId===title&&v.html)
        letters.html=letters.html.replace('color:#0f4a44','color:#fff5dc')
          .replace(';text-shadow:6px 6px 0 #e8b23a','').replace('color:#1d6a5f','color:#b9d6bd')
        const bg=corrected.find(v=>v.clipId==='bg'&&v.html)
        bg.html=bg.html.replace('H760 L700','H920 L860').replace('M760 0 L700','M920 0 L860')
        corrected.push(...reframe)
        const second=await fixture(resolve(paper),out,arm)
        try{
          const copy=await second.openDraft(corrected)
          await copy.call('motion_project',{action:'creative',capabilities,baseRevision:await copy.revision(),creative:{brief:{rules}}})
          const version=await copy.revision()
          await trial('corrected',undefined,copy,version)
          assert.equal(await copy.revision(),version)
          data.corrected.operations=corrected
          data.corrected.source='离线编排，调整机身位置、标题与背景，不属于模型成绩'
          json(join(out,'diagnosis.json'),data)
        }finally{second.close()}
      }
    }
  }finally{f.close()}
}
