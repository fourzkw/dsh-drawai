// An editable study in camera depth, generated geometry and separable bloom.
// Run with --render to encode the entire loop, otherwise write three stills.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { normalizeTimeline } from '../src/motion/timeline-ops.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { expandSceneEdits } from '../src/motion/web-authoring.js'
import { writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'

const width = 1280, height = 720, fps = 24, durationFrames = 96
const scene = (id, name, runtime, source, options = {}) => ({
  op: 'create_code_scene', sourceId: 'study-' + id, clipId: id, durationFrames, name, runtime, source, ...options,
})
const dust = scene('dust', '微尘', 'canvas', `
const a = 2*Math.PI*frame/durationFrames
const glow=ctx.createRadialGradient(630,440,20,650,400,780)
glow.addColorStop(0,'#194e68')
glow.addColorStop(.37,'#0a233f')
glow.addColorStop(.85,'#060a19')
glow.addColorStop(1,'#03060f')
ctx.fillStyle=glow
ctx.fillRect(0,0,width,height)
const noise=require('simplex-noise').createNoise3D(random)
const scatter=require('./scatter')
for(let i=0;i<920;i++){
  let x=random()*width, y=random()*height
  const z=random()**4, r=.28+z*1.35
  const phase=6.28*random()
  x += (3+z*43)*Math.sin(a+phase)
  y += (6+z*26)*Math.cos(a+phase)
  const brightness=.24+.7*(.5+.5*noise(x/340,y/280,Math.sin(a)))
  scatter(ctx,x,y,r,brightness*(.6+.36*Math.cos(phase+a)), i%9===0)
}`, { role: 'main', libraries: ['simplex-noise'], modules: { scatter: `
module.exports=(c,x,y,r,alpha,warm)=>{
  c.fillStyle=warm?'#ffb787':'#a0ecff'
  c.globalAlpha=alpha
  c.beginPath(); c.arc(x,y,r,0,Math.PI*2); c.fill()
}` } })
const vertexShader = `
varying vec3 N, V, P;
varying vec2 coord;
void main(){
  vec4 pos=modelViewMatrix*vec4(position,1.);
  N=normalize(normalMatrix*normal);
  V=-pos.xyz; P=position; coord=uv;
  gl_Position=projectionMatrix*pos;
}`
const fragmentShader = `
varying vec3 N,V,P;
varying vec2 coord;
uniform float phase;
void main(){
  vec3 n=normalize(N), v=normalize(V), ref=reflect(-v,n);
  float rim=pow(1.-clamp(dot(v,n),0.,1.),2.);
  float a=coord.x*6.283185;
  float b=coord.y*6.283185;
  float wave=sin(3.*a-2.*b+phase);
  float ribs=.5+.5*cos(62.*b+4.*sin(3.*a-phase)+phase*4.);
  float bands=.5+.5*cos(4.*b+6.*a+phase);
  float iridescence=smoothstep(-.63,.75,n.x+.53*wave+.35*sin(phase)+.52*P.y);
  vec3 ice=mix(vec3(.015,.1,.23),vec3(.16,.92,1.),.65+.3*bands);
  vec3 flame=mix(vec3(.48,.08,.35),vec3(1.,.61,.22),.55+.43*wave);
  vec3 body=mix(ice,flame,iridescence);
  vec3 key=normalize(vec3(-.45,.88,.7));
  float sheen=pow(max(0.,dot(ref,key)),6.)+.45*pow(max(0.,-ref.x),12.);
  float spec=pow(max(0.,dot(ref,key)),32.);
  float side=pow(max(0.,dot(ref,normalize(vec3(.68,-.52,-.46)))),9.);
  float front=pow(max(dot(n,v),.0),.45);
  vec3 rgb=body*(.20+.67*max(dot(n,key),0.)+.4*sheen+.88*side+.31*bands);
  rgb*=mix(.66,1.12,ribs)*front;
  rgb+=sheen*vec3(.30,.39,.64)+spec*.65+side*vec3(.44,.14,.054);
  rgb+=rim*mix(vec3(.08,.63,.87),vec3(1.,.54,.2),iridescence);
  rgb+=pow(ribs,12.)*body*.26;
  gl_FragColor=vec4(rgb,1.);
}`
const knot = scene('knot', '光纤结', 'three', `
const phase=2*Math.PI*frame/durationFrames
camera.near=2;camera.far=9;camera.position.z=5.92;camera.updateProjectionMatrix()
const geometry=new THREE.TorusKnotGeometry(1.08,.35,360,80,2,3)
const material=new THREE.ShaderMaterial({vertexShader:${JSON.stringify(vertexShader)},fragmentShader:${JSON.stringify(fragmentShader)},uniforms:{phase:{value:phase}}})
const shape=new THREE.Mesh(geometry,material)
shape.rotation.set(.31+.28*Math.cos(phase), .45*Math.sin(phase),phase+.6)
shape.position.y=.09*Math.sin(phase)
scene.add(shape)`)
const blur = (axis, name) => `
void main(){
  vec2 d = vec2(${axis}) / resolution;
  vec3 c = texture(${name},uv).rgb*.22;
  for(int i=1;i<=5;i++){
    float x=float(i);
    c += (texture(${name},uv+d*x).rgb + texture(${name},uv-d*x).rgb)*.18*exp(-x*x*.13);
  }
  outColor=vec4(c,1.);
}`
const post = scene('lens', '景深与辉光', 'shader', `
void main(){
  float z=texture(input_depth,uv).r;
  vec3 rgb=texture(input_image,uv).rgb;
  float back=smoothstep(.37,.75,z)*(1.-step(.99,z));
  vec3 glow=texture(pass_bloom,uv).rgb;
  rgb=mix(rgb,vec3(.014,.06,.135),back*.54);
  rgb+=glow*p_gain;
  float grain=fract(sin(dot(gl_FragCoord.xy+frame,vec2(12.9898,78.233)))*43758.5453);
  outColor=vec4(rgb+(grain-.5)*.024,1.);
}`, {
  output: 'replace', inputs: { image: { type: 'composite' }, depth: { type: 'depth', clipId: 'knot' } },
  controls: [{ name: 'gain', label: '光晕强度', type: 'number', min: 0, max: 2, default: .76 }],
  passes: [
    { name: 'light', scale: .5, source: 'void main(){vec3 c=texture(input_image,uv).rgb; outColor=vec4(c*smoothstep(.48,.98,max(c.r,max(c.b,c.g))),1.);}' },
    { name: 'horizontal', scale: .25, source: blur('1.8,0.', 'pass_light') },
    { name: 'bloom', scale: .25, source: blur('0.,1.8', 'pass_horizontal') },
  ],
})
const empty = normalizeTimeline({ version: 2, width, height, fps, durationInFrames: durationFrames, shots: [],
  tracks: [{ id: 'main', kind: 'video', role: 'main', clips: [] }] })
const edits = [dust, knot, post]
const timeline = applyTimelineCommands(empty, expandSceneEdits(edits, fps)).timeline
const root = resolve(process.env.DRAWAI_DEMO_ROOT || '.tmp')
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(join(root, 'DrawAI-Prism-'))
console.log('Project', dir)
mkdirSync(join(dir, 'assets'))
writeTimeline(dir, timeline)
writeFileSync(join(dir, 'operations.json'), JSON.stringify(edits, null, 2))
const opts = { backend: 'drawai', isolatedScenes: true, timeline, render: { samples: 2, shutter: .35 } }
if (process.argv.includes('--render')) {
  const output = join(dir, 'Prism.mp4')
  const result = await renderProject(dir, { ...opts, operation: 'full', output }).promise
  console.log(output, result.qa?.frames.map((v) => v.frame))
} else await renderProject(dir, { ...opts, operation: 'still', frames: [0, 29, 67],
  onStill: (frame, bytes) => writeFileSync(join(dir, frame + '.png'), bytes) }).promise
