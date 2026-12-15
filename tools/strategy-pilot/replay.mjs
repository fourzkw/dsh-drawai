// Offline only. Re-submit original rejected calls to the plugin, admitting
// passive HTML to separate a pilot filter rejection from an engine error.
import assert from 'node:assert/strict'
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fixture, arms } from './fixture.mjs'
import { json, hash } from '../creative-works/project.mjs'

const [work, output, dest, ...names]=process.argv.slice(2)
if (!work||!output||!dest||names.some(a=>!arms.includes(a)))throw Error('Supply paper, original evaluation, new replay folder and optional arm names')
const load=file=>JSON.parse(readFileSync(file,'utf8'))
for(const arm of (names.length?names:arms)){
  const source=resolve(output,arm)
  const record=load(join(source,'result.json'))
  const dir=resolve(dest,arm)
  if(existsSync(dir))throw Error('Use a new replay folder')
  mkdirSync(dir,{recursive:true})
  const f=await fixture(resolve(work),dir,arm,resolve('.tmp/strategy-base-df6aae0'))
  try{
    const rows=[]
    assert.equal(record.source,f.source)
    for(const trial of record.trials) {
      const file=join(source,'operations-'+trial.number+'.json')
      if(!existsSync(file))continue
      const {operations}=load(file)
      const row={draft:trial.number,sha256:hash(readFileSync(file)),original:trial.ok,originalError:trial.error}
      try{
        const {picture,...proof}=await f.preview(operations,{recheckHtml:true})
        row.ok=true
        row.previewHash=proof.previewHash
        if(trial.ok)row.identical=trial.previewHash===row.previewHash
        writeFileSync(join(dir,'draft-'+trial.number+'.png'),picture)
      }catch(e){
        row.ok=false
        row.error=String(e.message).replace(/[A-Za-z]:[\\/][^ \n，；]+/g,'<project>').slice(0,500)
      }
      rows.push(row)
      console.log(arm,trial.number,row.ok?'rendered':row.error,row.identical??'')
    }
    json(join(dir,'replay.json'),{arm,source:f.source,rows})
  }finally{f.close()}
}
