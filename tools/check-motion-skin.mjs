import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { AnimationMixer, LoopOnce, Matrix4, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { packGlb } from './motion-glb-fixture.mjs'
import { importGlb, glbSummary, decodeGlb } from '../src/motion/glb.js'
import { buildImportedModel } from '../src/motion/adapters/glb-model.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'
import { decodePng } from '../src/raster.js'

// A two-joint flexible ribbon. The mesh has a deliberately non-identity
// transform. Both the reference and DrawAI must bind in the joint space.
function ribbon(change,integer=false) {
  const data=[],bufferViews=[],accessors=[]
  let length=0
  function put(values,type,componentType=5126,extra={}) {
    const count=values.length/({SCALAR:1,VEC3:3,VEC4:4,MAT4:16})[type]
    const ArrayType=componentType===5126?Float32Array:componentType===5123?Uint16Array:Uint8Array
    const bytes=Buffer.from(new ArrayType(values).buffer)
    const bufferView=bufferViews.push({buffer:0,byteOffset:length,byteLength:bytes.length})-1
    const pad=Buffer.alloc((4-bytes.length%4)%4)
    data.push(bytes,pad)
    length+=bytes.length+pad.length
    return accessors.push({bufferView,componentType,count,type,...extra})-1
  }
  const positions=[],indices=[],weights=[],jointIds=[],morph=[]
  for(let row=0;row<5;row++) {
    const y=row/2
    for(const side of [-1,1]) {
      positions.push(side*.25,y,0)
      const k=row<2?0:row===2?integer?128/255:.5:1
      jointIds.push(0,1,0,0)
      weights.push(...(integer?[Math.round((1-k)*255),Math.round(k*255),0,0]:[1-k,k,0,0]))
      morph.push(side*.1*y,0,0)
    }
    if(row){const i=2*(row-1);indices.push(i,i+1,i+3,i,i+3,i+2)}
  }
  const attributes={
    POSITION:put(positions,'VEC3',5126,{min:[-.25,0,0],max:[.25,2,0]}),
    JOINTS_0:put(jointIds,'VEC4',integer?5123:5121),
    WEIGHTS_0:put(weights,'VEC4',integer?5121:5126,integer?{normalized:true}:{})
  }
  const primitive={attributes,indices:put(indices,'SCALAR',5123),
    targets:[{POSITION:put(morph,'VEC3',5126,{min:[-.2,0,0],max:[.2,0,0]})}],material:0}
  const a=new Matrix4(),b=new Matrix4().makeTranslation(0,-1,0)
  const inverseBindMatrices=put([...a.elements,...b.elements],'MAT4')
  const input=put([0,2,4],'SCALAR',5126,{min:[0],max:[4]})
  const animations=[-1,1].map((dir,i)=>{
    const pose=put([0,dir*.75,dir*1.3].flatMap(r=>[0,0,Math.sin(r/2),Math.cos(r/2)]),'VEC4')
    const fold=put(i?[0,.15,.25]:[0,.45,.85],'SCALAR')
    return {name:'Arc'+i,samplers:[{input,output:pose},{input,output:fold}],channels:[
      {sampler:0,target:{node:2,path:'rotation'}},{sampler:1,target:{node:0,path:'weights'}}
    ]}
  })
  const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1]}],
    nodes:[{mesh:0,skin:0,translation:[2,0,0],name:'Ribbon'},{name:'Anchor',children:[2]},
      {name:'Fold',translation:[0,1,0]}],
    skins:[{skeleton:1,joints:[1,2],inverseBindMatrices}],
    meshes:[{primitives:[primitive],weights:[0]}],
    materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorFactor:[.9,.24,.07,1],metallicFactor:0}}],
    buffers:[{byteLength:length}],bufferViews,accessors,animations}
  const binary=Buffer.concat(data)
  change?.(doc,primitive,binary)
  return packGlb(doc,binary)
}
for (const mutate of [
  d=>d.skins[0].joints.push(1), d=>d.skins[0].joints[0]=129,
  d=>d.skins[0].skeleton=0,d=>d.scenes[0].nodes=[0],d=>d.nodes[0].skin=12,
  d=>d.skins[0].inverseBindMatrices=0,d=>delete d.nodes[0].mesh,
  d=>d.accessors[d.skins[0].inverseBindMatrices].count=1,
  d=>d.accessors[1].normalized=true, d=>d.accessors[2].count=1,
  (d,p)=>delete p.attributes.JOINTS_0, (d,p)=>p.attributes.WEIGHTS_1=2,
  (d,p,b)=>b.writeFloatLE(.1,d.bufferViews[2].byteOffset),
  (d,p,b)=>b.writeUInt8(2,d.bufferViews[1].byteOffset+3),
  (d,p,b)=>b.writeFloatLE(NaN,d.bufferViews[2].byteOffset),
  (d,p,b)=>b.writeFloatLE(1,d.bufferViews[d.skins[0].inverseBindMatrices].byteOffset+12)
])assert.throws(()=>importGlb(ribbon(mutate)),/GLB/)
const missing=importGlb(ribbon(d=>delete d.skins[0].inverseBindMatrices))
assert.equal(decodeGlb(missing.glb).roots[0].skin.inverse,undefined)
let total=0,worst=0
const vertex=(mesh,i)=>mesh.getVertexPosition(i,new Vector3()).applyMatrix4(mesh.matrixWorld)
for (const integer of [false,true]){
  const data=ribbon(null,integer)
  const graphic=graphicOptions(importGlb(data))
  const summary=glbSummary(graphic.glb)
  assert.deepEqual([summary.skins,summary.joints,summary.jointIds],[1,2,['node-1','node-2']])
  const runtime=buildImportedModel(graphic.glb)
  const root=runtime.object.children[0]
  const reference=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),'')
  let mesh,expected
  root.traverse(o=>{if(o.isSkinnedMesh)mesh=o})
  reference.scene.traverse(o=>{if(o.isSkinnedMesh)expected=o})
  assert.ok(mesh?.skeleton&&expected?.skeleton)
  assert.deepEqual(mesh.skeleton.bones.map(v=>v.isBone),[true,true])
  const mixer=new AnimationMixer(reference.scene)
  const actions=reference.animations.map(clip=>{
    const action=mixer.clipAction(clip).setLoop(LoopOnce,1)
    action.clampWhenFinished=true
    return action.play()
  })
  try {
    for (const blend of [0,.25,.5,1]){
      for (const [i,a] of actions.entries()) a.reset().setEffectiveWeight(i?blend:1-blend).play()
      for(const f of [...Array(121).keys(),48,120,0]){
        const time=f/30
        for(const a of actions)a.paused=false
        mixer.setTime(time)
        reference.scene.updateMatrixWorld(true)
        runtime.animate({graphic:{...graphic,blendTake:1,blend:blend*100}},f,.012,time)
        runtime.object.updateMatrixWorld(true)
        const undo=root.matrixWorld.clone().invert()
        for(let i=0;i<10;i++){
          const v=vertex(mesh,i).applyMatrix4(undo)
          const error=v.distanceTo(vertex(expected,i))
          worst=Math.max(error,worst)
          assert.ok(error<1e-5,JSON.stringify({f,blend,i,error,integer,actual:v.toArray(),expected:vertex(expected,i).toArray()}))
          total++
        }
      }
    }
    runtime.animate({graphic},0,.01,0)
    runtime.object.updateMatrixWorld(true)
    const start=vertex(mesh,9)
    const joint={'node-2':[{frame:0,property:'transform.rotation',value:35}]}
    runtime.animate({graphic,elementKeyframes:joint},0,.01,0)
    runtime.object.updateMatrixWorld(true)
    assert.ok(start.distanceTo(vertex(mesh,9))>.2)
    runtime.animate({graphic},0,.01,0)
    runtime.object.updateMatrixWorld(true)
    assert.ok(start.distanceTo(vertex(mesh,9))<1e-7)
    mesh.skeleton.computeBoneTexture()
    assert.ok(mesh.skeleton.boneTexture)
  } finally {
    runtime.dispose()
    assert.equal(mesh.skeleton.boneTexture,null)
    mixer.stopAllAction()
    expected.geometry.dispose()
    expected.material.dispose()
    expected.skeleton.dispose()
  }
}
console.log('PASS joint palettes, bind matrices, integer weights, morph + skeletal blend, reverse seek, editable joints and texture disposal',total,'vertices, max distance',worst)
if(process.argv.includes('--unit'))process.exit(0)

mkdirSync('.tmp',{recursive:true})
const dir=mkdtempSync(resolve('.tmp','skinned-'))
try {
  mkdirSync(join(dir,'assets'))
  const graphic=graphicOptions(importGlb(ribbon(null,true)))
  const timeline=normalizeTimeline({version:2,width:480,height:270,fps:30,durationInFrames:121,
    shots:[{id:'ribbon',recipeId:'graphic',graphic,sourceDurationFrames:121}],
    tracks:[{id:'main',role:'main',clips:[{id:'wave',shotId:'ribbon',startFrame:0,durationFrames:121}]}]})
  writeTimeline(dir,timeline)
  const pictures=[]
  const r=await renderProject(dir,{operation:'still',backend:'drawai',frames:[0,120,48,120],
    onStill:(f,png)=>pictures.push(decodePng(png))}).promise
  const xMax=pictures.map(({data,width})=>{
    let max=-1
    for(let i=0;i<data.length;i+=4)if(data[i]>70)max=Math.max(max,i/4%width)
    return max
  })
  assert.equal(r.frames[1].sha256,r.frames[3].sha256)
  assert.deepEqual(pictures[1].data,pictures[3].data)
  assert.ok(xMax[1]>xMax[2]+10&&xMax[2]>xMax[0]+15,JSON.stringify(xMax))
  const job=await renderProject(dir,{operation:'full',frameRange:[45,59],backend:'drawai',output:join(dir,'fold.mp4')}).promise
  assert.equal(job.frames,15)
  console.log('PASS Chromium animated skin, decoded edges, deterministic seek and 15-frame H.264 pilot',xMax)
} finally {rmSync(dir,{recursive:true,force:true,maxRetries:5})}
