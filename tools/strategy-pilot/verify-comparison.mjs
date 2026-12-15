// Validate that the measurements shown with the edited sample came from
// these exact lossless frames. Render against fresh copies of the same seed.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fixture } from './fixture.mjs'
import { hash, json } from '../creative-works/project.mjs'
import { decodePng } from '../../lib/raster.js'
import { renderProject } from '../../lib/motion/render.js'

const [paper,root,comparison]=process.argv.slice(2)
if(!paper||!root||!comparison)throw Error('Supply paper, follow-up and contrast results')
const dir=resolve(comparison,'stable')
const prior=JSON.parse(readFileSync(join(dir,'diagnosis.json'),'utf8'))
assert.equal(prior.arm,'stable')
assert.equal(prior.draft,3)
const raw=readFileSync(resolve(root,'stable','operations-3.json'))
assert.equal(prior.operationsHash,hash(raw))
const initial=JSON.parse(raw).operations
const frame=315
const comparisons={}
function difference(one,sequence){
  const a=decodePng(one),b=decodePng(sequence)
  assert.equal(a.width,b.width)
  assert.equal(a.height,b.height)
  let changed=0,maxChannel=0,inTitle=0,sum=0
  const points=[]
  const [x0,y0,w,h]=prior.rules.find(v=>v.id==='contrast-315').area
  for(let i=0;i<a.data.length;i+=4){
    let delta=0
    for(let j=0;j<4;j++){
      const v=Math.abs(a.data[i+j]-b.data[i+j])
      delta=Math.max(delta,v)
      sum+=v
    }
    if(!delta)continue
    const x=i/4%a.width,y=Math.floor(i/4/a.width)
    if(x>=Math.floor(x0*a.width)&&x<Math.ceil((x0+w)*a.width)
      &&y>=Math.floor(y0*a.height)&&y<Math.ceil((y0+h)*a.height))inTitle++
    changed++
    maxChannel=Math.max(maxChannel,delta)
    if(points.length<16)points.push({x,y,delta})
  }
  return {changed,total:a.width*a.height,maxChannel,sum,inTitle,points}
}
for(const tag of ['before','after','corrected']){
  const f=await fixture(resolve(paper),dir,'stable')
  try {
    assert.equal(f.source,prior.source)
    const ops=tag==='before'?initial:tag==='after'?[...initial,...prior.after.operations]:prior.corrected.operations
    const draft=await f.openDraft(ops)
    async function capture(frames){
      let image
      await renderProject(draft.dir,{timeline:draft.timeline,operation:'still',backend:'drawai',isolatedScenes:true,
        frames,onStill:(index,png)=>{if(index===frame)image=png}}).promise
      assert.ok(image)
      return image
    }
    const digest=prior[tag].frames.find(row=>row.frame===frame).sha256
    const sequence=await capture(prior[tag].frames.map(v=>v.frame))
    const single=await capture([frame])
    const delta=difference(single,sequence)
    const target=join(dir,tag+'-'+frame+'.png')
    const saved=existsSync(target)?readFileSync(target):null
    if(saved)assert.equal(hash(saved),digest,'existing reference does not match the recorded measurement')
    // Keep a frozen reference. Report every single-frame / sequence difference,
    // including visually small ones. Never publish a near match as the original.
    const reference=saved||[sequence,single].find(image=>hash(image)===digest)
    if(reference&&!saved)writeFileSync(target,reference,{flag:'wx'})
    const relative=reference?{sequence:difference(reference,sequence),single:difference(reference,single)}:null
    comparisons[tag]={frame,expected:digest,sequence:hash(sequence),single:hash(single),delta,
      exactSequence:hash(sequence)===digest,exactSingle:hash(single)===digest,relative}
    writeFileSync(join(dir,tag+'-'+frame+'-single.png'),single)
    writeFileSync(join(dir,tag+'-'+frame+'-sequence.png'),sequence)
    json(join(dir,'repeat.json'),comparisons)
    console.log(tag,{recorded:!!reference,changed:delta.changed,max:delta.maxChannel,inTitle:delta.inTitle})
    assert.ok(reference,'neither re-render reproduces the recorded frame. Keep the failure for inspection')
    for(const row of [delta,...Object.values(relative)]){
      assert.equal(row.inTitle,0,'title region changed on replay')
      assert.ok(row.maxChannel<=1,'changed pixels exceed one channel step')
    }
  }finally{f.close()}
}
