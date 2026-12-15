import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { createExportFrames, frameKeys } from '../lib/motion/export/frame-store.js'
import { exposureSamples } from '../lib/motion/export/temporal.js'
import { renderProject } from '../lib/motion/render.js'
import { runFfmpeg } from '../lib/motion/ffmpeg.js'
import { hash, json, openProject } from './creative-works/project.mjs'
import { picture } from './creative-works/materials.mjs'

const store = createExportFrames({ budget:8, limit:2, idleMs:50 })
const draw = async () => ({ bytes: Buffer.from('1234'), backend:'fixture' })
const first = store.begin()
for (const id of ['a','b','c']) await first.frame(id,draw)
assert.equal(store.size().bytes,8)
assert.equal(first.stats.bypassed,1)
const pending=store.begin()
await pending.frame('a',draw)
assert.equal(pending.stats.reused,0)
pending.finish(false)
first.finish(true)
const next=store.begin()
const result=await next.frame('a',draw)
result.bytes.fill(0)
assert.equal((await next.frame('a',draw)).bytes.toString(),'1234')
assert.equal(next.stats.reused,2)
next.finish(true)
await delay(100)
assert.equal(store.size().frames,0)
const failed=store.begin()
await failed.frame('b',draw)
failed.finish(false)
assert.equal(store.size().bytes,0)
store.close()

const shot=(id,startFrame,file)=>({ id, startFrame, durationFrames:10, recipeId:'image', file })
const fileA='a.png', fileB='b.png', a=shot('a',0,fileA), b=shot('b',10,fileB)
const plan={ width:320,height:180,fps:24,durationFrames:20,shots:[a,b] }
const changed= { ...plan,shots:[a,{...b,opacity:.4}] }
const key=(p, opts={}, A='a', B='b', env='A')=>frameKeys(p,env,new Map([[fileA,A],[fileB,B]]),exposureSamples(opts))
const changedAt=(x,y)=>Array.from({length:20},(_,i)=>i).filter(i=>x(i)!==y(i))
const seq=(start,end)=>Array.from({length:end-start},(_,i)=>i+start)
assert.deepEqual(changedAt(key(plan),key(changed)),seq(10,20))
assert.deepEqual(changedAt(key(plan),key(plan,{},'edited')),seq(0,10))
assert.deepEqual(changedAt(key(plan),key(plan,{},'a','edited')),seq(10,20))
assert.equal(key(plan,{},'a',null)(10),null)
assert.ok(key(plan,{},'a',null)(9))
assert.deepEqual(changedAt(key(plan),key({...plan,subtitles:[{startFrame:2,endFrame:5,text:'New'}]})),[2,3,4])
assert.deepEqual(changedAt(key(plan),key({...plan,audio:[{file:'voice.wav'}]})),[])
assert.deepEqual(changedAt(key(plan),key(plan,{samples:4,shutter:.4})),seq(0,20))
assert.deepEqual(changedAt(key(plan),key(plan,{},'a','b','Chrome update')),seq(0,20))
assert.deepEqual(changedAt(key(plan),key({...plan,render:{scale:2}})),seq(0,20))
const transition={type:'crossfade',startFrame:8,durationFrames:4,endFrame:12,fromClipId:'a',toClipId:'b'}
const overlap={...plan,transitions:[transition]}
assert.deepEqual(changedAt(key(overlap),key({...changed,transitions:[transition]})),seq(8,20))
const nest=child=>({...plan,shots:[{id:'s',recipeId:'sequence',startFrame:0,durationFrames:10,inOffset:0,
  sourceDurationFrames:20,speed:2,childPlan:child}]})
assert.deepEqual(changedAt(key(nest(plan)),key(nest(changed))),seq(5,10))
console.log('PASS lossless memory ceiling, idle release, failed/unpublished jobs, samples, nested 2x, caption, input and transition coverage')

if(!process.argv.includes('--unit')) await run()
async function run(){
  mkdirSync('.tmp',{recursive:true})
  const arg=process.argv.indexOf('--out')
  const out=arg<0 ? mkdtempSync(resolve('.tmp','reuse-')) : resolve(process.argv[arg+1])
  if(existsSync(out)&&readdirSync(out).length) throw Error('Use an empty output directory')
  const p=await openProject(out,{name:'无损复用 · 三层',width:640,height:360,duration:1,fps:24})
  const report=[]
  try{
    const panel=color=>picture(80,80,'<circle cx="40" cy="40" r="39" fill="'+color+'"/>')
    const id=await p.image('disc',panel('#ff6845'))
    const file='scene-incremental.tsx', entry=join(p.dir,file)
    const component=color=>'import {useCurrentFrame} from "remotion"; export default function Chip(){return <div style={{position:"absolute",top:52,left:68+useCurrentFrame()*5,width:210,height:48,background:"'+color+'"}}/>}'
    writeFileSync(entry,component('#4debb4'))
    const scene=await p.call('motion_project',{action:'register_scene',file,durationFrames:16,name:'Color'})
    await p.edit([
      {op:'create_code_scene',sourceId:'bg',clipId:'paint',role:'main',durationFrames:24,runtime:'canvas',
        source:'ctx.fillStyle="#0b2933";ctx.fillRect(0,0,width,height);ctx.fillStyle="#fac25b";ctx.fillRect(frame*16,288,100,12)'},
      {op:'insert_clip',shotId:scene.sourceId,clipId:'chip',role:'overlay',startFrame:0,durationFrames:16},
      {op:'create_web_scene',sourceId:'copy',clipId:'title',startFrame:16,durationFrames:8,
        html:'<section data-width="640" data-height="360" data-duration="1"><b data-editable="title" style="position:absolute;left:105px;top:80px;font-size:100px;color:#f5dec3">First</b></section>'},
      {op:'create_code_scene',sourceId:'dot',clipId:'dot',durationFrames:8,startFrame:8,assets:{disc:id},
        source:'ctx.drawImage(assets.disc,336+frame*7,114)'},
    ])
    await p.creative({mode:'free',fidelity:'open',direction:'三层局部重绘验证'})
    const movie=async(name,count,settings={})=>{
      const meta=await p.render(name,null,settings)
      if(count===null) assert.equal(meta.frameReuse,undefined)
      else {
        assert.equal(meta.frameReuse.reused,count,name+' '+JSON.stringify(meta.frameReuse))
        assert.equal(meta.frameReuse.rendered,24-count)
      }
      const raw=join(p.base,'video.raw')
      await runFfmpeg(['-i',join(out,name+'.mp4'),'-pix_fmt','rgb24','-f','rawvideo',raw],{cwd:p.base})
      const bytes=readFileSync(raw)
      assert.equal(bytes.length,24*640*360*3)
      report.push({name,seconds:meta.seconds,cache:meta.frameReuse,pixels:hash(bytes),sha256:meta.sha256})
      console.log('Decoded',report.at(-1))
      json(join(out,'comparison.json'),report)
      return hash(bytes)
    }
    const before=await movie('initial',0)
    await p.edit([{op:'update_clip',clipId:'title',patch:{parameters:{title:'Edited'}}}])
    const edit=await movie('edit',16)
    assert.notEqual(before,edit)
    const repeat=await movie('all-hits',24)
    assert.equal(repeat,edit)
    writeFileSync(entry,component('#77aaff'))
    const fresh=await movie('component',8)
    assert.notEqual(fresh,edit)
    const asset=join(p.dir,'assets',p.timeline().shots.find(v=>v.id===id).file)
    writeFileSync(asset,panel('#e3d9ff'))
    const last=await movie('material',16)
    assert.notEqual(last,fresh)
    assert.equal(await movie('from-scratch',null,{reuseFrames:false}),last)
    await p.edit([{op:'add_caption',text:'Sub',captionId:'caption',startFrame:4,endFrame:12}])
    const captioned=await movie('caption',16)
    assert.notEqual(captioned,last)
    assert.equal(captioned,await movie('caption-from-scratch',null,{reuseFrames:false}))
    await movie('shutter',0,{samples:2,shutter:.7})
    const small=createExportFrames()
    const options={operation:'full',backend:'drawai',isolatedScenes:true,frameStore:small,output:join(out,'protected.mp4')}
    writeFileSync(options.output,'keep')
    const abort=new AbortController()
    await assert.rejects(renderProject(p.dir,{...options,signal:abort.signal,onProgress(msg){
      if(msg.phase==='rendering' && msg.progress>.2) abort.abort(Error('stop'))
    }}).promise,/stop|取消|abort/i)
    assert.equal(small.size().bytes,0)
    await assert.rejects(renderProject(p.dir,{...options,onProgress(msg){
      if(msg.phase==='rendering' && msg.progress>.8) writeFileSync(asset,panel('#141414'))
    }}).promise,/已变化/)
    assert.equal(small.size().bytes,0)
    assert.equal(readFileSync(options.output,'utf8'),'keep')
    rmSync(options.output)
    small.close()
    console.log('PASS DSH lossless incremental rendering, force rebuild pixel proof, cancel + mid-flight changes kept prior deliverable')
  }finally{
    await p.close()
    if(arg<0) rmSync(out,{recursive:true,force:true,maxRetries:5})
  }
}
