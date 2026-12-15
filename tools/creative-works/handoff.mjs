// Repeatable user handoff exercise using real editor controls and the saved
// timeline. Pass --out <empty directory> for full before/after MP4s and backups.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { keys, modelParts, json, contact, hash, openProject } from './project.mjs'
import { radio, music, tuning } from './materials.mjs'
import { renderProject } from '../../lib/motion/render.js'

const arg=process.argv.indexOf('--out')
if(arg>=0 && !process.argv[arg+1]) throw Error('Specify a new or empty directory after --out')
mkdirSync('.tmp',{recursive:true})
const dest=arg>=0 ? resolve(process.argv[arg+1]) : mkdtempSync(resolve('.tmp','handoff-'))
if(existsSync(dest) && readdirSync(dest).length) throw Error('Specify a fresh output directory')
const options={name:'拾音 · 换镜',width:960,height:540,fps:30,duration:8,start:120,cue:90}
const report={kind:'handoff',options,backups:[],renders:[]}
const p=await openProject(dest,options)
const checkpoint=()=>json(join(dest,'production.json'),report)

async function build(){
  const bytes=radio()
  p.save('air01.glb',bytes)
  const {graphic,knob}=modelParts(bytes)
  const amber='#f3bd5b'
  await p.edit([
    {op:'create_graphic',sourceId:'air01',name:'拾音 · 旋钮与焦点',durationFrames:120,
      graphic:{...graphic,background:amber,color:'#fff1d5',fillPower:1.5,reflection:1.1,rimPower:3}},
    {op:'insert_clip',role:'main',shotId:'air01',clipId:'radio',durationFrames:120,startFrame:0},
    {op:'set_keyframes',clipId:'radio',keyframes:keys({
      'model.yaw':[[0,-27],[44,5],[96,-7],[119,26]],
      'model.tilt':[[0,9],[58,1],[119,14]],
      'camera.zoom':[[0,1.2],[29,3.76],[72,3],[100,2.9],[119,1.2]],
      'camera.centerX':[[0,0],[29,9.1],[91,8.4],[119,0]],
      'camera.centerY':[[0,0],[29,10],[91,8],[119,0]],
      'camera.focusBlur':[[0,0],[14,14],[40,14],[58,0],[119,0]],
      'camera.focusDistance':[[0,5.6],[29,5.05],[49,5.62]],
      'light.keyAngle':[[0,31],[71,0],[119,39]]
    })},
    {op:'set_element_keyframes',clipId:'radio',elementId:knob,
      keyframes:keys({'transform.rotation':[[79,0],[90,-104],[110,-94]]})},
  ])
  const photos=[]
  await renderProject(p.dir,{operation:'still',backend:'drawai',frames:[0,119],onStill:(_f,png)=>photos.push(png)}).promise
  assert.equal(photos.length,2)
  assert.notEqual(hash(photos[0]),hash(photos[1]))
  const first=await p.image('air-left',photos[0]), second=await p.image('air-right',photos[1])
  await p.edit([{op:'create_web_scene',sourceId:'campaign',role:'main',clipId:'copy',name:'第二镜 · 产品图与文案',
    startFrame:120,durationFrames:120,html:`<style>
    @keyframes rise{from{transform:translateY(45px);opacity:0}to{transform:translateY(0px);opacity:1}}
    @keyframes slide{from{transform:translateX(24px)}to{transform:translateX(0px)}}
    section{background:#f3bd5b;color:#fff4d8;font-family:Arial,sans-serif}
    img{position:absolute;left:319px;top:42px;width:810px;height:456px;animation:slide .4s ease-out both}
    article{position:absolute;left:0;top:0;width:500px;height:540px;background:#112f33}
    h1{position:absolute;left:48px;top:190px;margin:0;font-size:100px;line-height:1.25;letter-spacing:-5px;animation:rise .48s ease-out both}
    span{position:absolute;left:53px;top:72px;font-weight:700;font-size:18px;letter-spacing:5px;color:#f3bd5b}
    p{position:absolute;left:53px;top:422px;margin:0;font-size:14px;font-weight:700;letter-spacing:3px}
    </style><section data-width="960" data-height="540" data-duration="4">
    <img data-slot="hero" data-source-id="`+first+`"><article><span>AIR 01</span>
    <h1 data-editable="title">Listen.</h1><p>THE PORTABLE RADIO</p></article></section>`}])
  const sound=await p.audio('sfx','switch',tuning(),3)
  const bgm=await p.audio('bgm','signal',music(8),0,-2)
  await p.edit([{op:'update_audio',cueId:bgm.id,patch:{fadeOut:18}}])
  await p.creative({mode:'assisted',fidelity:'style',direction:'用暖色产品特写交代旋钮动作，尾卡保留独立标题和产品图。',
    brief:{rules:[{id:'pose',description:'调频动作跟随音效，使用独立旋钮',check:'review',dimension:'motion',level:'guide',origin:'user'}]}})
  return {knob,first,second,click:sound.id,bgm:bgm.id}
}

async function workbench(){
  const {page,stop}=await p.open()
  try{
    return await page.evaluate(async ({knob,first,second,click})=>{
      const {one,button,until,change}=window
      const entry=name=>one('[aria-label="'+name+'"]')
      const select=async (id,find)=>{
        const clip=one('.wb-clip[data-clip-id="'+id+'"]')
        if(!clip.classList.contains('selected')){
          clip.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0}))
          window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0}))
        }
        await until(()=>clip.classList.contains('selected') && find(),'选择 '+id)
      }
      const type=(item,value)=>{item.focus();change(item,String(value));item.blur()}
      const actions=[]
      async function task(id,edit,original,changed){
        const t=performance.now()
        await edit()
        await until(changed,id+' 修改')
        const firstMs=Math.round(performance.now()-t)
        entry('撤销').click()
        await until(original,id+' 撤销')
        entry('重做').click()
        await until(changed,id+' 重做')
        actions.push({id,firstMs,withUndoRedoMs:Math.round(performance.now()-t),undo:1,redo:1})
      }
      const photo=()=>entry('场景图片 hero'), text=()=>entry('动效标题')
      await task('image',async()=>{
        await select('copy',photo)
        if(photo().value!==first) throw Error('original image')
        change(photo(),second)
      },()=>photo()?.value===first,()=>photo()?.value===second)
      await task('title',async()=>{
        if(text().value!=='Listen.') throw Error('original title '+text().value)
        type(text(),'Replay.')
      },()=>text()?.value==='Listen.' && photo()?.value===second,()=>text()?.value==='Replay.')
      const target=()=>entry('关键帧目标')
      const dot=n=>one('.wb-kf-dot[data-property="transform.rotation"][data-frame="'+n+'"]')
      const sound=()=>parseFloat(one('.wb-clip.sfx').style.left)
      const before=sound()
      await task('dial-and-sound',async()=>{
        await select('radio',target)
        change(target(),knob)
        await until(()=>dot(90),'旋钮峰值')
        dot(90).click()
        const link=()=>entry('同时移动音效')
        await until(link,'联动音效')
        change(link(),click)
        await until(()=>link()?.value===click,'选择对应音效')
        type(entry('关键帧偏移帧数'),6)
        button('平移','.wb-kf-options').click()
      },()=>dot(90)&&sound()===before,()=>dot(96)&&Math.abs(sound()/before-96/90)<.001)
      const focus=()=>[...document.querySelectorAll('.wb-keyframe-row')].find(row=>
        row.querySelector('span').textContent.includes('对焦距离 @ 29'))?.querySelector('.value')
      await task('focus',async()=>{
        change(target(),'')
        await until(focus,'焦点')
        if(+focus().value!==5.05) throw Error('original focus')
        type(focus(),6.15)
      },()=>Number(focus()?.value)===5.05,()=>Number(focus()?.value)===6.15)
      const duration=seconds=>one('.wb-meta').textContent.includes(seconds+'s') &&
        one('.wb-clip.bgm .meta').textContent.includes(seconds+'s')
      await task('trim',async()=>{
        button('工程规格').click()
        const seconds=()=>one('input[name="duration"]')
        await until(seconds,'工程规格')
        type(seconds(),7.5)
        await until(()=>entry('同步裁短片尾'),'裁尾预检')
        entry('同步裁短片尾').click()
        button('应用规格').click()
      },()=>duration('8.00'),()=>duration('7.50'))
      const t=performance.now()
      const save=()=>one('.wb-save')
      await until(()=>!save().disabled,'保存')
      save().click()
      await until(()=>save().getAttribute('aria-label')==='时间轴已保存','时间轴落盘')
      return {method:'automated editor DOM events, excludes human search and video rendering',actions,
        saveMs:Math.round(performance.now()-t),errors:window.errors}
    },report.bindings)
  }catch(e){
    console.log(await page.evaluate(()=>({error:window.errors,selected:one('.wb-clip.selected')?.dataset.clipId,
      text:one('.wb-keyframe-editor')?.textContent.slice(0,140),alerts:[...document.querySelectorAll('[role="alert"]')].map(e=>e.textContent),
      controls:[...document.querySelectorAll('.wb-field [aria-label]')].map(v=>v.getAttribute('aria-label')).slice(0,34)})))
    throw e
  }finally{await stop()}
}

try{
  report.bindings=await build()
  const before=p.timeline()
  assert.equal(before.durationInFrames,240)
  console.log('Prepared',report.bindings,before.tracks[0].clips.map(c=>[c.id,c.durationFrames]),before.audio.map(a=>[a.role,a.from,a.durationInFrames]))
  if(arg>=0){
    report.backups.push(await p.backup('project'))
    report.renders.push(await p.render('original'))
    checkpoint()
  }
  report.automation=await workbench()
  console.log('Workbench',report.automation)
  const after=p.timeline()
  const {knob,second,click,bgm}=report.bindings
  const [a,b]=after.tracks[0].clips
  assert.equal(after.durationInFrames,225)
  assert.equal(a.durationFrames,120)
  assert.equal(b.startFrame,120)
  assert.equal(b.durationFrames,105)
  assert.equal(b.parameters.assets.hero,second)
  assert.equal(b.parameters.title,'Replay.')
  assert.deepEqual(a.elementKeyframes[knob].map(v=>v.frame),[79,96,110])
  assert.equal(a.keyframes.find(v=>v.property==='camera.focusDistance' && v.frame===29).value,6.15)
  assert.equal(after.audio.find(v=>v.id===bgm).durationInFrames,225)
  assert.equal(after.audio.find(v=>v.id===click).from,96)
  assert.deepEqual(after.shots.map(v=>v.graphic),before.shots.map(v=>v.graphic))
  console.log('PASS saved real editor handoff, unchanged masters')
  if(arg>=0){
    report.assets=readdirSync(p.assetDir).map(file=>({file,sha256:hash(readFileSync(join(p.assetDir,file)))}))
    report.backups.push(await p.backup('project-revised'))
    report.renders.push(await p.render('revised'))
    checkpoint()
    const frames=[0,29,66,90,96,119,120,164,224]
    const original=await p.decoded('original',frames)
    const revised=await p.decoded('revised',frames)
    report.renders[0].decodedAudio=original.audio
    report.renders[1].decodedAudio=revised.audio
    const selected=group=>new Map([29,90,164].map(f=>[f,group.pictures.get(f)]))
    contact(join(dest,'edits.png'),selected(revised),30,486,3,selected(original))
    checkpoint()
    console.log('Run verify.mjs on the same directory to check waveform alignment and restores.')
  }
}finally{
  await p.close()
  if(arg<0) rmSync(dest,{recursive:true,force:true,maxRetries:5})
}
