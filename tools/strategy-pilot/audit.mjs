// Rerender a copy of an actual model project. The changed variants here are
// diagnostics, never repairs to the live score or to a user's project.
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { decodePng } from '../../lib/raster.js'
import { readTimeline } from '../../lib/motion/project.js'
import { renderProject } from '../../lib/motion/render.js'
import { applyTimelineCommands } from '../../lib/motion/commands.js'
import { reviseCreative } from '../../lib/motion/creative-guard.js'
import { graphicOptions } from '../../lib/motion/graphics.js'
import { glbElements } from '../../lib/motion/glb.js'
import { runFfmpeg } from '../../lib/motion/ffmpeg.js'
import { arms } from './fixture.mjs'
import { contact, hash, inspectAudio, json } from '../creative-works/project.mjs'

const checkFrames=[0,45,89,90,120,164,165,166,209,239,240,315,359]
const titleFrames=[315,337,359]
const action=[120,165,209]
const paper=[0,45,89]
const title='把声音带回家'
const replacement='把时光带回家'
const load=file=>JSON.parse(readFileSync(file,'utf8'))
const clips=t=>t.tracks.flatMap(track=>track.clips)
const radio=t=>clips(t).find(v=>v.id==='radio')
const changed=(a,b,i)=>Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>16
function difference(original, variant, withoutProduct) {
  const {width:w,height:h,data:a}=decodePng(original.png)
  const b=decodePng(variant.png).data
  const c=withoutProduct && decodePng(withoutProduct.png).data
  let pixels=0,overlap=0,x0=w,y0=h,x1=-1,y1=-1
  for(let i=0;i<a.length;i+=4){
    if(!changed(a,b,i))continue
    const x=(i/4)%w,y=Math.floor(i/(4*w))
    x0=Math.min(x0,x);y0=Math.min(y0,y)
    x1=Math.max(x1,x);y1=Math.max(y1,y)
    pixels++
    if(c&&changed(b,c,i))overlap++
  }
  return {pixels,box:pixels?[x0,y0,x1,y1]:null,
    touchesBorder:pixels>0&&(x0===0||y0===0||x1===w-1||y1===h-1),...(c&&{overlap})}
}
function hideProduct(timeline){
  const clone=structuredClone(timeline)
  const r=radio(clone)
  r.opacity=0
  if(r.keyframes)r.keyframes=r.keyframes.filter(k=>k.property!=='opacity')
  return clone
}
function editTitle(timeline,text) {
  for (const clip of clips(timeline)) {
    const source=timeline.shots.find(s=>s.id===clip.shotId)
    if(!source?.graphic)continue
    const g=graphicOptions(source.graphic,clip.parameters)
    const k=['title','subtitle'].find(key=>g[key]===title)
    const field=Object.keys(g.texts||{}).find(key=>g.texts[key]===title)
    if(!k&&!field)continue
    const parameters=k?{[k]:text}:{texts:{...g.texts,[field]:text}}
    const operation={op:'update_clip',clipId:clip.id,patch:{parameters:{...clip.parameters,...parameters}}}
    return {operation,timeline:applyTimelineCommands(timeline,[operation]).timeline}
  }
  return {}
}
async function samples(dir,timeline,frames){
  const result=new Map()
  await renderProject(dir,{timeline,operation:'still',backend:'drawai',isolatedScenes:true,frames,
    onStill:(frame,png)=>result.set(frame,{png})}).promise
  assert.equal(result.size,frames.length)
  return result
}
async function decode(out,root,file,frames) {
  const path=join(out,file)
  const checkpoints=frames.map(n=>'eq(n\\,'+n+')').join('+')
  await runFfmpeg(['-i',path,'-vf','select='+checkpoints,'-fps_mode','vfr','-threads','2','frame-%03d.png'],{cwd:root})
  const pictures=new Map(frames.map((n,i)=>[n,{png:readFileSync(join(root,'frame-'+String(i+1).padStart(3,'0')+'.png'))}]))
  contact(path+'.audit.png',pictures,30,400,3)
  return [...pictures].map(([frame,p])=>({frame,sha256:hash(p.png)}))
}

async function audit(out) {
  const record=load(join(out,'result.json'))
  if(!record.backup){console.log(record.arm,'no candidate');return}
  if(!record.ms)throw Error('unfinished run')
  const saved=record.backup.name
  assert.ok(saved===basename(saved)&&/^[\w-]+\.drawai-backup$/.test(saved))
  const root=mkdtempSync(resolve('.tmp','audit-'))
  const dir=join(root,'motion')
  try{
    cpSync(join(out,saved,'motion'),dir,{recursive:true})
    const timeline=readTimeline(dir)
    const facts={arm:record.arm,backup:record.backup,checkFrames,deltaThreshold:16}
    const save=()=>json(join(out,'audit.json'),facts)
    const frames=[...checkFrames,337].sort((a,b)=>a-b)
    const original=await samples(dir,timeline,frames)
    const clean=await samples(dir,hideProduct(timeline),[...paper,...action])
    const frozen=structuredClone(timeline)
    const dial=glbElements(timeline.shots.find(s=>s.id==='air01').graphic.glb).find(v=>v.label==='调频旋钮')
    const keys=radio(frozen).elementKeyframes?.[dial.id]?.filter(k=>k.property==='transform.rotation')||[]
    if(keys.length){
      const angle=keys[0].value
      keys.forEach(k=>k.value=angle)
      const fixed=await samples(dir,frozen,action)
      facts.frozenAt=angle
      facts.dialDifference=action.map(frame=>({frame,...difference(original.get(frame),fixed.get(frame))}))
      contact(join(out,'dial.png'),fixed,30,500,3,new Map(action.map(n=>[n,original.get(n)])))
    }
    facts.radioDifference=[...paper,...action].map(frame=>({frame,...difference(original.get(frame),clean.get(frame))}))
    facts.openingDifference=paper.slice(1).map(frame=>({frame,...difference(original.get(frame),original.get(0))}))
    save()
    console.log(record.arm,'visible product',facts.radioDifference.map(v=>v.pixels),'dial',facts.dialDifference?.map(v=>v.pixels))
    if(record.full){
      assert.equal(hash(readFileSync(join(out,'film.mp4'))),record.full.sha256)
      facts.decoded=await decode(out,root,'film.mp4',checkFrames)
      facts.audio=await inspectAudio(join(out,'film.mp4'),root,30)
      assert.equal(facts.audio.sha256,record.full.audio.sha256)
      save()
    }
    const {timeline:blank}=editTitle(timeline,'　')
    if(!blank){facts.title='missing';save();return}
    const noText=await samples(dir,blank,titleFrames)
    const both=await samples(dir,hideProduct(blank),titleFrames)
    facts.title=titleFrames.map(frame=>({frame,...difference(original.get(frame),noText.get(frame),both.get(frame))}))
    const {timeline:edited,operation}=editTitle(timeline,replacement)
    facts.edit=operation
    const existing=edited.creative?.brief?.rules.find(v=>v.id==='copy')
    const next=existing?reviseCreative(dir,edited,{brief:{rules:[{...existing,text:replacement}]}},{desktop:true}):edited
    assert.deepEqual(radio(next),radio(timeline))
    assert.deepEqual(next.audio,timeline.audio)
    const revised=await samples(dir,next,frames)
    facts.actionDiff=action.map(frame=>({frame,...difference(original.get(frame),revised.get(frame))}))
    console.log(record.arm,'action difference',facts.actionDiff)
    facts.unchangedBeforeTitle=action.every(n=>hash(original.get(n).png)===hash(revised.get(n).png))
    facts.visibleChange=titleFrames.map(frame=>({frame,...difference(original.get(frame),revised.get(frame))}))
    contact(join(out,'title.png'),new Map(titleFrames.map(n=>[n,revised.get(n)])),30,490,3,new Map(titleFrames.map(n=>[n,original.get(n)])))
    console.log(record.arm,'title',facts.title,'unchanged earlier',facts.unchangedBeforeTitle)
    save()
    if(record.full) {
      const file=join(out,'title-replaced.mp4')
      await renderProject(dir,{operation:'full',isolatedScenes:true,backend:'drawai',timeline:next,output:file}).promise
      const audio=await inspectAudio(file,root,30)
      const second=await decode(out,root,'title-replaced.mp4',checkFrames)
      facts.replacement={sha256:hash(readFileSync(file)),sameAudio:audio.sha256===facts.audio.sha256,
        sameEncodedAction:action.map(frame=>second.find(v=>v.frame===frame).sha256===facts.decoded.find(v=>v.frame===frame).sha256),
        audio,decoded:second}
      save()
      console.log(record.arm,'post-edit export',facts.replacement.sameAudio,'same PCM')
    }
  }finally{rmSync(root,{recursive:true,force:true,maxRetries:5})}
}
const [, ,base,...names]=process.argv
if(!base||names.some(n=>!arms.includes(n)))throw Error('Supply evaluation root and optional arm names')
mkdirSync('.tmp',{recursive:true})
for(const name of names.length?names:arms){
  const candidate=resolve(base,name)
  if(!existsSync(join(candidate,'result.json')))throw Error('Missing trial '+name)
  await audit(candidate)
}
