// Bounded model comparison. Each version runs the real plugin handlers in a
// fresh temporary project library. Never mounts or edits a personal library.
import assert from 'node:assert/strict'
import { cpSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { projectHost } from '../project-test-host.mjs'
import { hash, inspectAudio } from '../creative-works/project.mjs'
import { readTimeline, writeTimeline } from '../../lib/motion/project.js'
import { glbElements } from '../../lib/motion/glb.js'
import { checkBrief } from '../../lib/motion/creative-checks.js'
import { reviseCreative } from '../../lib/motion/creative-guard.js'
import { keyframeValueAt } from '../../lib/motion/keyframes.js'

export const arms = ['base','free','assisted','stable','auto']
export const frames = [0,45,89,120,164,165,166,315,359]
export const route = 'auto/deepseek-v4.1-flash'
const intro = '复古剪纸拼贴。保留纸边、层次、定格节奏、原件和铭牌。配色分配、运镜和文字入场自由。'
const allowed = new Set(['set_project_spec','insert_clip','update_clip','set_keyframes','set_element_keyframes','create_graphic',
  'create_web_scene','create_code_scene','update_audio','add_transition','create_track'])
const issues = result => (result.issues || []).map(v=>({ code:v.code,message:v.message,frame:v.frame })).slice(0,10)
const concise = v => JSON.stringify(v).length>10000 ? null : v
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))

function seedFrom(work) {
  const meta = readJson(join(work, 'production.json'))
  const saved = join(work, 'project', basename(meta.backups[0].path), 'motion')
  const original = readTimeline(saved)
  const allowed = new Set(['air01', ...Object.values(original.shots.find(s=>s.id==='art-leaves').graphic.program.assets)])
  const shots = original.shots.filter(s => allowed.has(s.id))
  const radio = shots.find(s=>s.id==='air01')
  delete radio.graphic.focusDistance
  delete radio.graphic.focusBlur
  const images = original.shots.find(s=>s.id==='art-leaves').graphic.program.assets
  const node = label => glbElements(radio.graphic.glb).find(v=>v.label===label).id
  const ids = { knob:node('调频旋钮'), needle:node('调谐指针'), imprint:node('AIR 01 · 印刷铭牌'), images }
  const seed = { version:2,width:1920,height:1080,fps:30,durationInFrames:360,shots,
    tracks:[{ id:'main', role:'main', kind:'video', clips:[] },
      {id:'product',role:'overlay',kind:'video',clips:[{id:'radio',shotId:'air01',startFrame:0,durationFrames:360}]}],
    audio: original.audio.map(v=>v.role==='sfx' ? {...v,id:'tune',from:135} : {...v,id:'music'}) }
  const files = [...shots.filter(s=>s.file).map(s=>s.file), ...seed.audio.map(a=>a.file)]
  for (const filename of files) if (basename(filename)!==filename) throw Error('unexpected source name')
  const reference = readFileSync(join(work, 'original.mp4.creative.png'))
  const evidence = readJson(join(work, 'original.mp4.creative.json'))
  assert.equal(hash(reference),evidence.sheet.sha256)
  return {saved,seed,ids,reference,files}
}

function requirements(ids) {
  const hard = {origin:'user',level:'required'}
  return { references:[{sourceId:'air01',use:'机身、旋钮及铭牌'},{sourceId:ids.images.red,use:'透明毛边层次'}],
    rules:[
      {...hard,id:'radio',check:'asset',sourceId:'air01',minFrames:150,description:'保留原件，至少覆盖调谐段所需的 150 帧长度'},
      {...hard,id:'cue',check:'cue',cueId:'tune',frame:165,tolerance:1,description:'调谐声 165±1 帧'},
      {...hard,id:'copy',check:'text',text:'把声音带回家',minFrames:45,description:'片尾文案独立可编辑，末尾至少 45 帧'},
      {...hard,id:'imprint',check:'element',elementId:ids.imprint,frame:89,description:'保留铭牌节点'},
      {...hard,id:'dial',check:'element',elementId:ids.knob,frame:165,description:'保留独立旋钮'},
      ...Object.entries(ids.images).map(([key,sourceId])=>({id:key,check:'asset',sourceId,usage:'dependency',description:'核对 '+key+' 原件'})),
      {id:'move',check:'review',frame:165,dimension:'motion',description:'检查旋钮自身转动与声音的同步'},
      {id:'reveal',check:'review',frame:45,dimension:'visual',description:'检查从后层到纸边的显露'},
    ] }
}

export async function fixture(work, out, arm, baseline) {
  if (!arms.includes(arm)) throw Error('unsupported comparison arm')
  const old = arm==='base'
  const entry = old ? (await import(pathToFileURL(join(baseline,'lib','index.js')).href)).apply : undefined
  const {seed,ids,reference,saved,files} = seedFrom(work)
  const assets = Object.fromEntries(files.map(name=>[name,hash(readFileSync(join(saved,'assets',name)))]))
  mkdirSync('.tmp',{recursive:true})
  const root = mkdtempSync(resolve('.tmp','strategy-'))
  const attached = new Map()
  const host = projectHost(root,{entry, attachments:{saveImage({data}) {
    const attachmentId=hash(data)
    attached.set(attachmentId,Buffer.from(data))
    return {attachmentId}
  }}})
  host.connect('candidate')
  const post = async (action,fields) => {
    const { payload } = await host.post('candidate', action, fields)
    assert.ok(payload.ok,payload.error)
    return payload
  }
  function close() {
    host.dispose()
    rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:125})
  }
  try {
    const {ticket} = await post('project-list')
    const {path,id} = await post('project-create',{ticket,title:'拾音 · AIR 01'})
    const {dir} = await post('workbench-session',{path})
    mkdirSync(join(dir,'assets'),{recursive:true})
    for (const file of files) copyFileSync(join(saved,'assets',file),join(dir,'assets',file))
    const writeSeed = old ? (await import(pathToFileURL(join(baseline, 'lib/motion/project.js')).href)).writeTimeline : writeTimeline
    writeSeed(dir,structuredClone(seed))
    const raw = (tool,args) => host.tool('candidate',tool,{...args,path,reveal:false})
    const call = async (tool,args) => JSON.parse((await raw(tool,args)).details)
    const revision = async () => (await call('motion_edit',{action:'get'})).revision
    const capabilities = { modelVersion:route, tools:true }
    const brief = requirements(ids)
    const creative = old ? {mode:'auto',direction:intro} : {mode:arm,fidelity:'style',direction:intro,brief}
    const current = await call('motion_project',{action:'creative',capabilities,baseRevision:await revision(),creative})
    const baseRevision = await revision()
    const basis = readTimeline(dir)
    const suggestion = current.suggestion
    const operationsDoc = host.tools.get('motion_edit').parameters.properties.operations.description
    const source = hash(JSON.stringify({seed,assets,reference:hash(reference)}))
    async function preview(operations, { recheckHtml = false } = {}) {
      if (!Array.isArray(operations) || !operations.length || operations.length > 32) throw Error('一次试制需要 1–32 项操作')
      if (JSON.stringify(operations).length > 30000) throw Error('草稿超过本轮的 30000 字符预算')
      for (const op of operations) {
        if (op.op==='set_project_spec') {
          const expected = { width:1920, height:1080, fps:30, duration:12, durationInFrames:360 }
          if (Object.entries(op.spec||{}).some(([k,v])=>!Object.hasOwn(expected,k)||v!==expected[k]))
            throw Error('本题固定 1920×1080，30 fps，12 秒')
        }
        if (!allowed.has(op.op) || (op.op==='update_audio' && (op.cueId!=='tune' || Object.keys(op.patch||{}).some(k=>k!=='from'))))
          throw Error('本轮不开放该操作或字段 '+op.op)
        if (op.graphic && !(recheckHtml && op.graphic.preset==='html') && !['title','lowerThird','bars','orbit','particles','counter','shape','drawing','code'].includes(op.graphic.preset))
          throw Error('仅可使用工程现有产品和内置基础图形，其他图形可用受控代码或 HTML')
      }
      const answer=await raw('motion_preview',{operations,frames,baseRevision,
        ...(!old && {capabilities,trial:{id:'pilot',limit:3,maxMs:600000}})})
      const report=JSON.parse(answer.details)
      const picture=attached.get(answer.image?.attachmentId)
      if (!picture) throw Error('DSH 未返回草稿图片，不能完成看图复核')
      assert.equal(await revision(),baseRevision)
      return {picture, diagnostics:issues(report), evidenceId:report.proof?.evidenceId,
        checks:report.review?.results?.map(v=>({id:v.id,status:v.status})), previewHash:hash(picture)}
    }
    async function feedback(candidate, results) {
      if (old || !candidate?.evidenceId || !results?.length) return undefined
      const v=await call('motion_project',{action:'feedback',baseRevision,capabilities,evidenceId:candidate.evidenceId,results})
      return {mode:v.suggestion.mode,dimensions:concise(v.suggestion.byDimension||{}),tasks:v.plan?.tasks}
    }
    async function film(name,range) {
      const {jobId}=await call('motion_render',{action:'start',backend:'drawai',...(range&&{range})})
      let job
      const start=Date.now()
      do {
        await delay(700)
        job=await call('motion_render',{action:'status',jobId})
        if(Date.now()-start>600000){
          await call('motion_render',{action:'cancel',jobId})
          throw Error('render timeout')
        }
      } while(['running','queued'].includes(job.status))
      if (job.status!=='done') throw Error(job.error||job.status)
      const file=join(out,name+'.mp4')
      copyFileSync(job.output,file)
      if(job.evidence) for (const ext of ['.creative.png','.creative.json']) copyFileSync(job.output+ext,file+ext)
      const audio=await inspectAudio(file,root,30)
      return {filename:name+'.mp4',sha256:hash(readFileSync(file)),ms:Date.now()-start,
        audio:{...audio,globalFrame:audio.frame+(range?.[0]||0)},info:job.evidence?.info||null}
    }
    async function publish(operations, record, checkpoint) {
      assert.equal(baseRevision,await revision())
      const result=await call('motion_edit',{action:'apply',baseRevision,operations})
      if(!result.revision||result.conflict)throw Error('未能应用已预览的草稿')
      record.applied=true
      const actual=readTimeline(dir)
      const check=reviseCreative(dir,actual,{fidelity:'style',brief},{desktop:true})
      const report=checkBrief(dir,check)
      const clips=actual.tracks.flatMap(t=>t.clips)
      const dial=clips.find(c=>c.shotId==='air01' && c.id==='radio')
      const angles=dial?.elementKeyframes?.[ids.knob]?.filter(k=>k.property==='transform.rotation')||[]
      const angle=f=>keyframeValueAt(angles,'transform.rotation',f,0)
      const moved=angles.some(row=>Math.abs(angle(165)-row.value)>3)
      const error=angles.length ? Math.min(...angles.map(k=>Math.abs(k.frame-165))) : null
      const title=actual.shots.find(s=>s.graphic?.title==='把声音带回家' ||
        Object.values(s.graphic?.props||{}).includes('把声音带回家'))
      const titleClip=clips.find(c=>c.shotId===title?.id||c.parameters?.title==='把声音带回家')
      const titleHeld=!!titleClip&&titleClip.startFrame<=315&&titleClip.startFrame+titleClip.durationFrames>=360
      const preserved=hash(JSON.stringify(actual.shots.find(v=>v.id==='air01')?.graphic?.glb||{}))===
          hash(JSON.stringify(basis.shots.find(v=>v.id==='air01').graphic.glb))
      const onDial=dial?.startFrame<=90 && dial.startFrame+dial.durationFrames>=240
      record.measured={ checks:report.results.map(r=>({id:r.id,status:r.status,actual:r.actual})),
        declaredImageDependencies:report.results.filter(r=>['red','pine','grain'].includes(r.id)&&r.status==='pass').map(r=>r.id),
        preserved,onDial,
        rotationKeys:angles,angleAt165:angle(165),keyErrorFrames:error,moved,titleHeld,
        hardStructure:preserved&&onDial&&report.results.every(v=>v.level!=='required'||v.status==='pass')&&moved&&error!==null&&error<=1&&titleHeld }
      checkpoint()
      const plan=await post('project-backup-plan',{ticket,id})
      const archive=await post('project-backup',{ticket,id,version:plan.version})
      const verified=await post('project-backup-check',{ticket,name:archive.name})
      assert.ok(verified.verified&&verified.digest===archive.digest)
      cpSync(archive.path,join(out,archive.name),{recursive:true})
      record.backup={name:archive.name,digest:archive.digest}
      checkpoint()
      record.pilot=await film('pilot',[120,209])
      checkpoint()
      if(record.measured.hardStructure){
        record.full=await film('film')
        record.measured.audioWithinOneFrame=Math.abs(record.full.audio.globalFrame-165)<=1
        checkpoint()
      }
    }
    // Offline diagnostics only. A disposable project, never a live score.
    async function openDraft(operations) {
      const applied=await call('motion_edit',{action:'apply',baseRevision,operations})
      if (!applied.revision || applied.conflict) throw Error('Draft was not applied')
      const timeline=readTimeline(dir)
      return {timeline,dir,call,raw,revision,attached}
    }
    return { suggestion,plan:current.plan,operationsDoc,source,reference,ids,preview,feedback,publish,close,openDraft,
      basisVersion:baseRevision, imageHash:hash(reference), materials:assets }
  } catch(e) {close();throw e}
}
