import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import { motionProjectBrowser } from './motion-project-browser.mjs'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { expandSceneEdits } from '../src/motion/web-authoring.js'
import { validateWebScene } from '../src/motion/web-scene.js'
import { compileTimeline } from '../src/motion/timeline-ops.js'
import { decisionHash, guardCreativeCommit, reviseCreative, rangeState } from '../src/motion/creative-guard.js'
import { checkBrief } from '../src/motion/creative-checks.js'
import { readTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { decodePng } from '../src/raster.js'

const f = await motionProjectBrowser('替换产品图')
const { a, project, host } = f
const command = (t, ...ops) => applyTimelineCommands(t, ops).timeline
const patch = (parameters) => ({ op:'update_clip', clipId:'first', patch:{parameters} })
const stamp = (t, startFrame) => decisionHash(rangeState(a.dir, t, { startFrame, endFrame:startFrame + 20 }))
try {
  const files = []
  for (const [name, fill] of [['red','#dd1100'],['blue','#1144ee']]) {
    const file = join(f.base,'a',name+'.png')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">
      <rect x="4" y="4" width="312" height="172" rx="30" fill="${fill}"/></svg>`
    writeFileSync(file,new Resvg(svg).render().asPng())
    const data = await host.tool('a','motion_project',{ path:project.path,action:'import_image',file,reveal:false })
    files.push(JSON.parse(data.details).sourceId)
  }
  const [red, blue] = files
  const web = (attrs) => expandSceneEdits([{ op:'create_web_scene',clipId:'tile',sourceId:'web',role:'main',
    newTrackId:'sheet',durationFrames:30, html:'<div data-height="360" data-width="640" data-duration="1">' +
    '<img '+attrs+' style="width:640px;height:360px"><b data-editable="title">原件</b></div>' }],30)
  for (const attr of ['src="https://example.invalid/ext.png"', 'src="../not-allowed.png"', 'src="data:x"',
    'src="/x"', 'src="a" srcset="other"', 'src="file" onload="noop()"','src="x" data-slot="constructor"',
    'src="a" data-source-id="b"', 'src="x" data-editable="title"'])
    assert.throws(()=>web(attr), /HTML 动画/)
  const standalone=web('data-source-id="'+red+'" data-slot="paper"')
  assert.deepEqual(standalone[0].graphic,web('src="'+red+'" data-slot="paper"')[0].graphic)
  assert.ok(!Object.hasOwn(standalone[0].graphic.scene.root.children[0].attrs,'src'))
  assert.deepEqual(standalone[0].graphic,web('src="" data-source-id="'+red+'" data-slot="paper"')[0].graphic)
  const svgImage = (attrs,extra='')=>expandSceneEdits([{op:'create_web_scene',clipId:'tile',sourceId:'web',role:'main',
    durationFrames:30,html:'<section data-width="640" data-height="360" data-duration="1">'+
    '<svg width="640" height="360" viewBox="0 0 640 360"><g><image width="640" height="360" preserveAspectRatio="none" '+
    attrs+' /></g>'+extra+'</svg></section>'}],30)
  const svgAttrs='data-slot="paper" data-source-id="'+red+'"'
  const svgOps=svgImage(svgAttrs)
  assert.deepEqual(svgOps[0].graphic,svgImage(svgAttrs+' href=""')[0].graphic)
  assert.equal(svgOps[0].graphic.assets.paper,red)
  for(const bad of ['href="file.png"','href="https://example.invalid/file.png"','xlink:href="data:,x"','src="x"','onload="x"'])
    assert.throws(()=>svgImage(svgAttrs+' '+bad),/HTML 动画/)
  assert.throws(()=>svgImage('href="" data-slot="paper"'),/HTML 动画/)
  assert.throws(()=>svgImage(svgAttrs,'<clipPath id="box"><image '+svgAttrs+'/></clipPath>'),/HTML 动画/)
  const badSvg=structuredClone(svgOps[0].graphic.scene)
  badSvg.root.children[0].children[0].children[0].attrs.href='x'
  assert.throws(()=>validateWebScene(badSvg),/HTML 动画/)
  const tampered=structuredClone(standalone[0].graphic.scene)
  tampered.root.children[0].attrs.src='https://example.invalid/remote.png'
  assert.throws(()=>validateWebScene(tampered), /HTML 动画/)
  const baseRevision = (await a.edit({ action:'get' })).revision
  await a.edit({ action:'apply', baseRevision, operations:[
    {op:'set_project_spec',spec:{width:640,height:360,duration:2,fps:30}},
    {op:'create_code_scene',sourceId:'pack',clipId:'first',name:'产品主图',role:'main',durationFrames:30,
      source:'ctx.drawImage(assets.pack,props.x,0,width,height)',assets:{pack:red},
      controls:[{name:'x',type:'number',label:'横移',min:0,max:100,default:0}]},
    {op:'insert_clip',role:'main',shotId:'pack',clipId:'second',startFrame:30,durationFrames:30},
    {op:'set_keyframes',clipId:'first',keyframes:[{frame:0,property:'param.x',value:0},{frame:20,property:'param.x',value:16}]},
    patch({props:{x:12}}),
  ] })
  const original = readTimeline(a.dir)
  const plain = { ...original, tracks:[{id:'main',role:'main',kind:'video',clips:[]}], shots:original.shots.filter(v=>v.recipeId==='image') }
  const html = command(plain,...standalone, {op:'insert_clip',role:'main',shotId:'web',clipId:'copy',startFrame:30,durationFrames:30})
  const webPatch = assets=>({op:'update_clip',clipId:'tile',patch:{parameters:{assets,title:'新文案'}}})
  const alt = command(html,webPatch({paper:blue}))
  const vector = command(plain,...svgOps,{op:'insert_clip',role:'main',shotId:'web',clipId:'copy',startFrame:30,durationFrames:30},
    {op:'update_clip',clipId:'tile',patch:{parameters:{assets:{paper:blue}}}})
  assert.deepEqual(compileTimeline(vector).shots.map(v=>v.graphic.assets.paper),[blue,red])
  assert.equal(compileTimeline(alt).shots[0].graphic.title,'新文案')
  const textOnly=command(alt,{op:'update_clip',clipId:'tile',patch:{parameters:{title:'再修改'}}})
  assert.equal(compileTimeline(textOnly).shots[0].graphic.assets.paper,blue)
  assert.equal(compileTimeline(alt).shots[0].codeAssets.paper,plain.shots.find(s=>s.id===blue).file)
  assert.equal(compileTimeline(alt).shots[1].graphic.assets.paper,red)
  assert.throws(()=>command(html,webPatch({x:blue})),/未声明/)
  assert.throws(()=>command(html,webPatch({paper:'missing'})),/已登记/)
  assert.throws(()=>command(html,webPatch({paper:'web'})),/已登记/)
  assert.throws(()=>command(html,webPatch({paper:'../x'})),/来源 ID/)
  assert.notEqual(stamp(html,0),stamp(alt,0))
  assert.equal(stamp(html,30),stamp(alt,30))
  const material = reviseCreative(a.dir,html,{brief:{rules:[
    {id:'hero',description:'透明原件',check:'asset',usage:'dependency',clipId:'tile',sourceId:red,origin:'user',level:'required'},
  ]}})
  assert.equal(checkBrief(a.dir,material).results[0].status,'pass')
  assert.equal(checkBrief(a.dir,command(material,webPatch({paper:blue}))).results[0].status,'fail')
  console.log('PASS HTML binding by slot, scoped references, instance replacement and missing or external image rejection')
  const changed = command(original,patch({assets:{pack:blue}}))
  assert.deepEqual(compileTimeline(changed).shots.map(v=>v.graphic.program.assets.pack),[blue,red])
  assert.equal(compileTimeline(changed).shots[0].graphic.props.x,12)
  assert.equal(compileTimeline(command(changed,patch({props:{x:23}}))).shots[0].graphic.program.assets.pack,blue)
  assert.equal(compileTimeline(command(changed,patch({assets:{}}))).shots[0].graphic.program.assets.pack,red)
  assert.throws(()=>command(changed,patch({assets:{other:blue}})),/没有声明图片/)
  for (const id of ['..','bad.png','../file',false,'pack']) assert.throws(()=>command(changed,patch({assets:{pack:id}})),/图片/)
  assert.throws(()=>command(changed,{op:'update_code_scene', sourceId:'pack', assets:{}}),/没有声明图片/)
  const locked = reviseCreative(a.dir, original, {lock:[{kind:'clip',id:'first'}]})
  assert.throws(()=>guardCreativeCommit(a.dir,locked,command(locked,patch({assets:{pack:blue}})),false),/锁定/)
  const pinned = reviseCreative(a.dir, changed, {brief:{rules:[
    {id:'hero',description:'产品原件',check:'asset',usage:'dependency',clipId:'first',sourceId:red,origin:'user',level:'required'},
  ]}})
  assert.equal(checkBrief(a.dir,pinned).results[0].status,'fail')
  assert.notEqual(stamp(original,0),stamp(changed,0))
  assert.equal(stamp(original,30),stamp(changed,30))
  const file = join(a.dir,'assets',changed.shots.find(s=>s.id===blue).file)
  const bytes = readFileSync(file)
  const before = [stamp(changed,0),stamp(changed,30)]
  try {
    writeFileSync(file,Buffer.concat([bytes,Buffer.from('changed')]))
    assert.notEqual(stamp(changed,0),before[0])
    assert.equal(stamp(changed,30),before[1])
  } finally { writeFileSync(file,bytes) }
  console.log('PASS instance image slots, independent props and keys, range identity, explicit lock and pinned material')
  if (!process.argv.includes('--unit')) {
    for (const sample of [alt, vector]) {
      const probe = []
      await renderProject(a.dir,{timeline:sample,operation:'still',backend:'drawai',frames:[8,38,8],
        onStill:(_frame,bytes)=>{
          const {data,width,height}=decodePng(bytes)
          const i=4*(width*(height/2)+width/2)
          probe.push([...data.slice(i,i+3)])
        }
      }).promise
      assert.deepEqual(probe,[[17,68,238],[221,17,0],[17,68,238]])
      console.log('PASS',sample===alt?'HTML':'SVG','image decode on first capture, reverse seek and shared second instance',probe)
    }
    const { page,stop } = await a.open()
    try {
      const timings = await page.evaluate(async ({red,blue})=>{
        const select=()=>window.one('[aria-label="场景图片 pack"]')
        const chosen=async id=>window.until(()=>select()?.value===id,'select '+id)
        const t0=performance.now()
        window.selectClip(0)
        await chosen(red)
        window.change(select(),blue)
        await chosen(blue)
        const replace=Math.round(performance.now()-t0)
        document.querySelector('[aria-label="撤销"]').click()
        await chosen(red)
        document.querySelector('[aria-label="重做"]').click()
        await chosen(blue)
        const save=window.one('.wb-save')
        await window.until(()=>!save.disabled,'save enabled')
        save.click()
        await window.until(()=>save.getAttribute('aria-label')==='时间轴已保存','saved')
        return {replace,undoRedoSave:Math.round(performance.now()-t0)}
      },{red,blue})
      console.log('Workbench smoke ms',timings)
    } finally { await stop() }
    const saved = readTimeline(a.dir)
    assert.deepEqual(saved.shots,original.shots)
    assert.deepEqual(saved.tracks[0].clips[0].keyframes,original.tracks[0].clips[0].keyframes)
    assert.deepEqual(saved.tracks[0].clips[1],original.tracks[0].clips[1])
    const result=await renderProject(a.dir,{operation:'still',backend:'drawai',frames:[8,38,8]}).promise
    const colors=result.frames.map(row=>{
      const {data,width,height}=decodePng(readFileSync(join(a.dir,'.out','qa',row.filename)))
      const k=4*(width*(height/2)+width/2)
      return [...data.slice(k,k+3)]
    })
    assert.deepEqual(colors,[[17,68,238],[221,17,0],[17,68,238]])
    console.log('PASS actual editor replace, undo, redo, save and independent decoded colors',colors)
  }
} finally {await f.close()}
