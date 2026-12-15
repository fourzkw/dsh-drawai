import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fixture, frames, arms, route } from './fixture.mjs'
import { task } from './task.mjs'
import { hash, json } from '../creative-works/project.mjs'

const [workdir, output, commit, action, ...names] = process.argv.slice(2)
if (!workdir || !output || commit !== 'df6aae0' || !['--probe','--live'].includes(action) ||
  names.some(name=>!arms.includes(name))) throw Error('supply paper output, fresh report folder, df6aae0 and --probe or --live [arm...]')
const work=resolve(workdir), root=resolve(output), baseline=resolve('.tmp','strategy-base-'+commit)
const version=execFileSync('git',['rev-parse','--short=7','HEAD'],{encoding:'utf8'}).trim()
if(action==='--live' && execFileSync('git',['status','--porcelain','--','src','lib'],{encoding:'utf8'}).trim())
  throw Error('Commit matching src and lib before starting a comparison')
const settings={model:route,temperature:.3,max_tokens:12288,thinking:{type:'disabled'},stream:false}
const bound={drafts:3,requests:4,endpointMs:420000,runMs:900000}
const url='http://127.0.0.1:3425/v1/chat/completions'
function credential() {
  const user=join(homedir(),'.dsh')
  const config=readFileSync(join(user,'settings.yaml'),'utf8')
  if(!config.includes('http://127.0.0.1:3425/v1')||!config.includes(route))throw Error('DSH routing group not configured')
  const key=process.env.MAGPIE_GATEWAY_KEY||readFileSync(join(user,'.env'),'utf8')
    .match(/^\s*MAGPIE_GATEWAY_KEY\s*=\s*(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g,'')
  if(!key)throw Error('DSH routing credential missing')
  return key
}
const filter = value => String(value).replace(/[A-Za-z]:[\\/][^ \n，；]+/g,'<project>').slice(0,520)
const inline = (words,bytes) => ({role:'user',content:[{type:'text',text:words},
  ...(bytes ? [{type:'image_url',image_url:{url:'data:image/png;base64,'+bytes.toString('base64')}}] : [])]})
async function completion(messages, tools, request) {
  const start = Date.now()
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential()},
    redirect:'error',signal:AbortSignal.timeout(bound.endpointMs),body:JSON.stringify({...settings,messages,tools,tool_choice:'required'})})
  request.status=response.status
  const data=await response.json()
  request.ms=Date.now()-start
  if(!response.ok)throw Error('路由返回 '+response.status+' '+filter(data.error?.type || data.error?.code || 'unknown')+
    ' '+filter(data.error?.message || '').replace(/Bearer\s+\S+/gi,'[redacted]').replaceAll(credential(),'[redacted]').slice(0,180))
  const choice=data.choices?.[0]
  const u=data.usage||{}
  Object.assign(request,{ model:data.model || null,finish:choice?.finish_reason, input:u.prompt_tokens,output:u.completion_tokens,
    total:u.total_tokens,cached:u.prompt_tokens_details?.cached_tokens,reasoning:u.completion_tokens_details?.reasoning_tokens,
    cost:typeof u.cost==='number'? u.cost:null,provider:typeof data.provider==='string'?data.provider:null })
  if(!choice?.message)throw Error('未收到模型消息')
  return choice.message
}

async function experiment(arm) {
  const out=join(root,arm)
  if(action==='--live' && existsSync(out)) throw Error('实验目录已存在 '+arm)
  const f=await fixture(work,out,arm,baseline)
  const {prompt,tools}=task(f,arm)
  const started=Date.now()
  const record={ arm,protocol:2,settings,bound,frames,engine:arm==='base'?commit:version,source:f.source,imageHash:f.imageHash,
    materials:f.materials,operationsDocHash:hash(f.operationsDoc),suggestion:f.suggestion,tasks:f.plan?.tasks,
    requests:[],trials:[],observations:[],started:new Date().toISOString() }
  const checkpoint=()=>json(join(out,'result.json'),record)
  try {
    if(action==='--probe') {
      const proof=await f.preview([{op:'update_audio',cueId:'tune',patch:{from:165}},
        {op:'set_element_keyframes',clipId:'radio',elementId:f.ids.knob,keyframes:[
          {property:'transform.rotation',frame:129,value:0},{property:'transform.rotation',frame:165,value:-86}]}])
      console.log('PROBE',arm, f.source, f.suggestion.mode,proof.previewHash)
      return
    }
    mkdirSync(out,{recursive:true})
    json(join(out,'input.json'),{prompt,tools})
    checkpoint()
    const messages=[{role:'system',content:'你是 DrawAI 设计工具的使用者。在限定工具中完成样片，操作必须为合法 JSON。只输出工具调用。'},
      inline(prompt,f.reference)]
    const ready=new Map()
    let previous,accepted
    while(record.requests.length<bound.requests && Date.now()-started<bound.runMs){
      const request = { index:record.requests.length+1,images:messages.filter(m=>m.role==='user'&&m.content?.[1]?.type==='image_url').length }
      record.requests.push(request)
      checkpoint()
      const response = await completion(messages,tools,request)
      const [tool]=response.tool_calls||[]
      request.tool=tool?.function?.name
      console.log(arm,'turn',request.index,request.model,'tokens',request.total,request.tool,request.finish)
      checkpoint()
      if(!tool || response.tool_calls.length!==1 || !['motion_preview','motion_edit'].includes(request.tool)){
        request.error='无工具调用或并行调用'
        messages.push({role:'user',content:'请只返回一个 motion_preview 或 motion_edit 工具调用。'})
        continue
      }
      // Retain continuation state only in memory. No hidden model text is logged.
      messages.push({role:'assistant',content:response.content||'',tool_calls:response.tool_calls,
        ...(response.reasoning_content && {reasoning_content:response.reasoning_content})})
      const reply=obj=>messages.push({role:'tool',tool_call_id:tool.id,content:JSON.stringify(obj)})
      let args
      try { args=JSON.parse(tool.function.arguments) }
      catch {request.error='工具参数无法解析';reply({error:request.error});continue}
      if(previous && Array.isArray(args.observations)&&args.observations.length) {
        try {
          const results=args.observations.slice(0,4).map(({frame,dimension,detail,status,observed})=>
            ({frame,dimension,detail:filter(detail).slice(0,320),status,observed}))
          const feedback=await f.feedback(previous,results)
          record.observations.push({draft:previous.number,results,feedback})
        } catch(e){
          request.feedbackError=filter(e.message)
          request.feedbackTargets=args.observations.slice(0,4).map(v=>({dimension:filter(v?.dimension),frame:Number(v?.frame)}))
        }
      }
      if(request.tool==='motion_edit') {
        if(!ready.has(args.draft)){reply({error:'只能选择实际预览成功的草稿编号'});continue}
        accepted=ready.get(args.draft)
        record.choice='model'
        break
      }
      if(record.trials.length>=bound.drafts)break
      const number=record.trials.length+1
      const trial={number}
      record.trials.push(trial)
      const t0=Date.now()
      try {
        json(join(out,'operations-'+number+'.json'),{operations:args.operations})
        const {picture,...receipt}=await f.preview(args.operations,{recheckHtml:true})
        Object.assign(trial,receipt,{ok:true,count:args.operations.length})
        writeFileSync(join(out,'draft-'+number+'.png'),picture)
        previous={...trial,operations:args.operations}
        ready.set(number,previous)
        reply({draft:number,ok:true,diagnostics:receipt.diagnostics.map(v=>({...v,message:filter(v.message||'')})),checks:receipt.checks,
          feedback:record.observations.at(-1)?.feedback})
        messages.push(inline('草稿 '+number+' 的 DSH 真帧拼图。看图后用 motion_edit 选择编号，或以完整数组重新试制。草稿剩余 '+(bound.drafts-number)+' 次。附上实际看到的具体差异。',picture))
      } catch(e) {
        trial.ok=false
        trial.error=filter(e.message)
        reply({error:trial.error,draft:number,remaining:bound.drafts-number})
      }
      trial.ms=Date.now()-t0
      console.log(arm,'draft',number,trial.ok?'rendered':trial.error)
      checkpoint()
      if(!trial.ok&&number===bound.drafts&&!ready.size)break
    }
    // No unapproved edits to the user's project. If the budget ends without
    // a choice, render only a labelled diagnostic in this disposable fixture.
    if(!accepted&&ready.size){accepted=Array.from(ready.values()).at(-1);record.choice='last-successful-diagnostic'}
    if(accepted){
      record.selected=accepted.number
      record.generationMs=Date.now()-started
      checkpoint()
      await f.publish(accepted.operations,record,checkpoint)
    }else record.error='预算内没有可预览草稿'
  } catch(e) {
    record.error=filter(e.message)
    console.log(arm,record.error)
    if(!record.requests.some(r=>r.status===200))throw e
  } finally {
    if(action==='--live'){
      record.ms=Date.now()-started
      record.totalTokens=record.requests.reduce((sum,r)=>sum+(r.total||0),0)
      checkpoint()
      console.log('RESULT',arm,{first:record.trials[0]?.ok,pilot:!!record.pilot,full:!!record.full,tokens:record.totalTokens,ms:record.ms})
    }
    f.close()
  }
}
for (const arm of names.length?[...new Set(names)]:arms) await experiment(arm)
