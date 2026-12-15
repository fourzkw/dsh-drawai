// Combine the five frozen trials without retouching, or counting post-hoc
// replays as successes. A blind packet never contains its own answer key.
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, utimesSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { arms, frames, route } from './fixture.mjs'
import { hash, json } from '../creative-works/project.mjs'

const [root] = process.argv.slice(2)
if (!root) throw Error('Supply a complete evaluation directory')
const dir=resolve(root)
const read=file=>JSON.parse(readFileSync(join(dir,file),'utf8'))
const digest=file=>hash(readFileSync(join(dir,file)))
const packets=arms.map(arm=>read(arm+'/result.json'))
const first=packets[0]
const names={base:'原版',free:'自由',assisted:'辅助',stable:'稳定',auto:'自动'}
const count=fn=>packets.filter(fn).length
const candidates=[]
const run=packets.map((r,i)=>{
  assert.equal(r.arm,arms[i])
  assert.ok(r.ms>0)
  for(const key of ['settings','bound','source','materials','imageHash','frames'])assert.deepEqual(r[key],first[key])
  assert.deepEqual(r.frames,frames)
  assert.equal(r.settings.model,route)
  assert.ok(r.requests.length<=r.bound.requests && r.trials.length<=r.bound.drafts)
  assert.equal(r.totalTokens,r.requests.reduce((n,o)=>n+(o.total||0),0))
  const arm=r.arm
  const input=read(arm+'/input.json')
  assert.equal(hash(input.tools[0].function.parameters.properties.operations.description),r.operationsDocHash)
  const prefix=input.prompt.split('\n本次工程建议\n')[0]
  assert.equal(prefix,read('base/input.json').prompt.split('\n本次工程建议\n')[0])
  for(const trial of r.trials)if(trial.ok)assert.equal(digest(arm+'/draft-'+trial.number+'.png'),trial.previewHash)
  if(r.selected)assert.ok(r.trials.find(v=>v.number===r.selected)?.ok)
  for(const film of [r.pilot,r.full].filter(Boolean)) {
    assert.equal(digest(arm+'/'+film.filename),film.sha256)
    if(film.info){
      assert.deepEqual(film.info,{width:1920,height:1080,fps:30,frames:film===r.full?360:90,audio:true})
      const receipt=read(arm+'/'+film.filename+'.creative.json')
      assert.equal(receipt.sha256,film.sha256)
      assert.equal(digest(arm+'/'+film.filename+'.creative.png'),receipt.sheet.sha256)
    }
  }
  let audit
  if(r.full){
    assert.ok(r.measured.hardStructure&&r.applied&&r.backup)
    audit=read(arm+'/audit.json')
    assert.equal(audit.backup.digest,r.backup.digest)
    assert.equal(audit.audio.sha256,r.full.audio.sha256)
    assert.equal(digest(arm+'/title-replaced.mp4'),audit.replacement.sha256)
    assert.equal(audit.decoded.length,13)
    if (r.choice==='model') candidates.push(arm)
  }
  return {arm,name:names[arm],engine:r.engine,mode:r.suggestion.mode,
    first:!!r.trials[0]?.ok,successes:r.trials.filter(v=>v.ok).length,
    total:r.trials.length,selected:r.selected,choice:r.choice,structure:r.measured?.hardStructure,
    pilot:!!r.pilot,full:!!r.full,seconds:r.ms/1000,requests:r.requests.length,tokens:r.totalTokens,
    imagesPerRequest:r.requests.map(v=>v.images),reportedModel:[...new Set(r.requests.map(v=>v.model))],
    costFields:r.requests.map(v=>v.cost),feedback:r.observations.length,feedbackErrors:r.requests.map(v=>v.feedbackError).filter(Boolean),
    failures:r.trials.filter(v=>!v.ok).map(v=>({draft:v.number,error:v.error})),error:r.error,
    declarations:r.measured?.declaredImageDependencies,audio:r.full?.audio.globalFrame,keyError:r.measured?.keyErrorFrames,
    openingPixels:audit?.openingDifference.map(v=>v.pixels),dialPixels:audit?.dialDifference?.find(v=>v.frame===165).pixels,
    textOverlap:Array.isArray(audit?.title)?audit.title.map(v=>v.overlap):null,
    titleTouchesBorder:Array.isArray(audit?.title)?audit.title.some(v=>v.touchesBorder):null,
    unchangedBeforeTitle:audit?.unchangedBeforeTitle,actionDelta:audit?.actionDiff.map(v=>v.pixels),
    sameAudio:audit?.replacement?.sameAudio,visibleTitleChange:audit?.visibleChange?.map(v=>v.pixels)}
})
const summary={source:first.source,reference:first.imageHash,settings:first.settings,bound:first.bound,
  first:count(v=>v.trials[0]?.ok),preview:count(v=>v.trials.some(t=>t.ok)),modelSelected:count(v=>v.choice==='model'),
  full:count(v=>v.full),hardStructure:count(v=>v.measured?.hardStructure),requests:run.reduce((n,v)=>n+v.requests,0),
  tokens:run.reduce((n,v)=>n+v.tokens,0),run}
json(join(dir,'summary.json'),summary)

const blind=join(dir,'blind')
mkdirSync(blind,{recursive:true})
const keyFile='blind-key.json'
let key
if(existsSync(join(dir,keyFile))){
  key=read(keyFile)
  assert.deepEqual([...Object.values(key)].sort(),[...candidates].sort())
  assert.deepEqual(Object.keys(key),candidates.map((_,i)=>String.fromCharCode(65+i)))
}else{
  const shuffled=[...candidates]
  for(let i=shuffled.length-1;i>0;i--){
    const j=randomInt(i+1)
    ;[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]]
  }
  key=Object.fromEntries(shuffled.map((arm,i)=>[String.fromCharCode(65+i),arm]))
  json(join(dir,keyFile),key)
}
for(const [letter,arm] of Object.entries(key)){
  for(const [file,suffix] of [['film.mp4','.mp4'],['film.mp4.audit.png','.png'],['pilot.mp4','-action.mp4']]){
    const path=join(blind,letter+suffix)
    copyFileSync(join(dir,arm,file),path)
    assert.equal(digest('blind/'+letter+suffix),digest(arm+'/'+file))
    utimesSync(path,1704067200,1704067200)
  }
}
if(Object.keys(key).length===2)copyFileSync(new URL('./blind.html',import.meta.url),join(blind,'index.html'))
const reference=join(dir,'..','paper','original.mp4.creative.png')
assert.equal(hash(readFileSync(reference)),first.imageHash)
copyFileSync(reference,join(blind,'reference.png'))
const labels=Object.keys(key)
for(const reviewer of [1,2]){
  const sheet=join(blind,'reviewer-'+reviewer+'.csv')
  if(existsSync(sheet))continue
  const rows=['左,右,维度,判断（左或右或平局或无法判断）,帧号,具体原因']
  for(let i=0;i<labels.length;i++)for(let j=i+1;j<labels.length;j++){
    const pair=reviewer===1?[labels[i],labels[j]]:[labels[j],labels[i]]
    for(const dim of ['纸感和层次','元素统一','构图和清晰度','动作与节奏','原创处理'])rows.push([...pair,dim,'','',''].join(','))
  }
  writeFileSync(sheet,'\ufeff'+rows.join('\r\n')+'\r\n')
}
writeFileSync(join(blind,'README.md'),'# 拾音 · 双人独立评阅\n\n先看 reference.png。画幅、调谐位置与文案相同。比较开场纸层揭示、5.5 秒处旋钮与声音、片尾 1.5 秒文字。构图和运镜可以自由处理。请戴耳机或使用熟悉的播放设备观看各条 12 秒成片，再用 3 秒片段和实帧排查细节。两位评阅人各自填写一张表，可平局，可标记无法判断。只在意见固定后查看目录外的分组表。技术问题和审美意见分开写。\n')
console.log('Verified',arms.length,'trials,',summary.requests,'requests,',summary.tokens,'reported tokens,',candidates.length,'anonymous films')
console.table(run.map(({arm,successes,full,dialPixels,textOverlap,actionDelta,sameAudio})=>({arm,successes,full,dialPixels,textOverlap,actionDelta,sameAudio})))
