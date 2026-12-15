// Offline re-render of exactly one model-selected draft. Never overwrite a
// recorded trial, and do not run completion requests from a recovery script.
import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fixture, arms } from './fixture.mjs'
import { hash, json } from '../creative-works/project.mjs'

const [work,source,out,arm]=process.argv.slice(2)
if(!work||!source||!out||!arms.includes(arm))throw Error('Supply paper, original experiment, new output directory and arm')
const load=file=>readFileSync(resolve(source,arm,file))
const prior=JSON.parse(load('result.json'))
const trial=prior.trials.find(v=>v.number===prior.selected)
assert.equal(prior.choice,'model')
assert.equal(prior.arm,arm)
assert.ok(trial?.ok && Number.isSafeInteger(trial.number))
const data=load('operations-'+trial.number+'.json')
const {operations}=JSON.parse(data)
const dir=resolve(out,arm)
if(existsSync(dir))throw Error('Use a fresh directory')
mkdirSync(dir,{recursive:true})
const f=await fixture(resolve(work),dir,arm,resolve('.tmp/strategy-base-df6aae0'))
const start=performance.now()
const record={arm,source:prior.source,selected:trial.number,choice:'offline-retry',requests:[],
  original:hash(load('result.json')),operations:hash(data)}
const save=()=>json(join(dir,'result.json'),record)
try {
  assert.equal(prior.source,f.source)
  assert.equal(prior.imageHash,f.imageHash)
  const {picture,previewHash}=await f.preview(operations,{recheckHtml:true})
  record.sameSheet=trial.previewHash===previewHash
  writeFileSync(join(dir,'preview.png'),picture)
  await f.publish(operations,record,save)
  assert.equal(record.measured.hardStructure,prior.measured.hardStructure)
  console.log(arm,{sameSheet:record.sameSheet,structure:record.measured.hardStructure,pilot:record.pilot?.info,full:record.full?.info})
} finally {
  record.ms=Math.round(performance.now()-start)
  save()
  f.close()
}
