// Phase Shift: one original composition across all frame-source families.
// Three.js, Pixi, GSAP and GLSL are authored through controlled code scenes.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { code, required, keys } from './project.mjs'
import { movingBadge } from '../motion-lottie-fixture.mjs'
import { runFfmpeg } from '../../lib/motion/ffmpeg.js'
import { pcm } from './materials.mjs'

export const options = {
  name:'相位 · Phase Shift',width:1280,height:720,fps:24,duration:6,
  start:39,title:'Phase',replacement:'Light',
  frames:[0,10,18,28,36,44,52,63,75,88,100,111,120,130,143],
}

// A gently travelling field of colour encoded as a conventional independent
// video. It remains replaceable, with no dependency on procedural playback.
async function sky(p) {
  const w=480,h=270
  async function* frames(){
    for(let f=0;f<144;f++){
      const pixels=Buffer.alloc(w*h*3)
      const shift=Math.sin(f*.033)*.11, k=1.4+Math.sin(.022*f)
      for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++){
        const u=x/w,v=y/h
        const light=Math.exp(-6*(1.36*(u-.7+shift)**2+(v-.6)**2))
        const violet=Math.exp(-12*((u-.52-shift)**2+(v-.27-.22*Math.sin(u*3+k))**2))
        const blue=Math.exp(-20*((u-.88)**2+(v-.86-shift)**2))
        pixels[i++]=7+light*16+violet*38
        pixels[i++]=8+light*26+violet*13+blue*27
        pixels[i++]=18+light*55+violet*65+blue*36
      }
      yield pixels
    }
  }
  const name='nocturne.mp4'
  await runFfmpeg(['-f','rawvideo','-pix_fmt','rgb24','-s',w+'x'+h,'-framerate','24','-i','pipe:0',
    '-an','-c:v','libx264','-crf','12','-pix_fmt','yuv420p','-g','12',name],{cwd:p.base,input:frames()})
  return (await p.call('motion_project',{action:'import_video',name:'夜空 · 流动色域',
    file:p.save(name,readFileSync(join(p.base,name))),baseRevision:await p.rev()})).sourceId
}

function score(){
  const tau=2*Math.PI
  return pcm(6,t=>{
    const attack=u=>Math.min(1,Math.max(0,u*120))
    const chord=[146.832,174.614,220,329.628,440,493.88]
    let s=0
    for(let i=0;i<chord.length;i++) {
      const hz=chord[i], w=tau*hz*t
      s+=.022*Math.sin(w+.6*Math.sin(.88*t+i))*(.56+.44*Math.sin(.9*t+i))
      const u=t-.96-i*.11
      if(u>0) s+=.068*Math.exp(-1.3*u)*attack(u)*Math.sin(tau*hz*2*u+.7*Math.sin(tau*hz*2.008*u)*Math.exp(-5*u))
    }
    for(const [i,off] of [0,1.32,1.72,2.2,2.37,3.5,4.21,4.9].entries()){
      const u=t-off
      if(u<0)continue
      s+=attack(u)*(.13*Math.exp(-6*u)*Math.sin(tau*(55*u+2*(1-Math.exp(-28*u))))+
        .038*Math.exp(-2.1*u)*Math.sin(tau*(chord[i%chord.length]*u*2+.15*Math.sin(tau*u*3))))
    }
    s+=.025*Math.sin(tau*(87*t+65*t*t))*Math.exp(-4*(t-1.1)**2)
    return Math.min(1,attack(t),(6-t)*1.3)*s
  })
}

const halo=`
void main(){
  vec2 xy=vec2(uv.x,1.-uv.y)*vec2(1280.,720.);
  float tt=smoothstep(0.,2.4,time);
  vec2 p=(xy-mix(vec2(640.,360.),vec2(893.,349.),tt))/720.;
  float radius=mix(.74,.334,tt)+.005*sin(3.*time);
  float d=length(p)-radius;
  float band=exp(-abs(d)*24.);
  float fine=1.-smoothstep(.0003,.0017,abs(d));
  vec3 ice=vec3(.28,.47,1.);
  vec3 flame=vec3(1.,.44,.19);
  vec3 col=mix(ice,flame,.5+.5*sin(atan(p.y,p.x)-time*.62));
  float grain=fract(sin(dot(floor(xy),vec2(12.9898,78.233)))*43758.5453);
  float a=clamp((.24*band+.68*fine+.055*grain)*p_power,0.,1.);
  outColor=vec4(col*a,a);
}`

function constellations(){
  const g=new PIXI.Graphics()
  const t=time
  const fog=new PIXI.ParticleContainer()
  stage.addChild(fog,g)
  for(let i=0;i<340;i++){
    const w=random(),v=random(),u=random()
    const x=(w*width+time*18*u)%width
    const y=v*height+Math.sin(t*.3+u*4)*5
    const q=Math.pow(u,3)
    const size=.45+q*1.4
    const alpha=(.32+.65*q)*(.61+.39*Math.sin(v*530+t*2))
    fog.addParticle(new PIXI.Particle({texture:PIXI.Texture.WHITE,x,y,scaleX:size,scaleY:size,alpha,tint:0xc2d6fe}))
    if(i%32===0){
      const r=1.4+2*alpha
      g.moveTo(x-r,y).lineTo(x+r,y).moveTo(x,y-r).lineTo(x,y+r)
        .stroke({width:.9,color:0xecf3ff,alpha:.41})
    }
  }
}

function sculpture(){
  const smooth=v=>{const u=Math.min(1,Math.max(0,v));return u*u*(3-2*u)}
  const enter=smooth(frame/57)
  const orbit=.88*Math.exp(-frame*.031)+.0039*frame
  const knot=new THREE.TorusKnotGeometry(1,.304,320,54,2,3)
  const polished=new THREE.ShaderMaterial({
    uniforms:{t:{value:time},pink:{value:props.warmth}},
    vertexShader:`varying vec3 vn;varying vec3 eye;varying vec2 tex;
      void main(){
        vec4 v=modelViewMatrix*vec4(position,1.);
        vn=normalMatrix*normal;eye=-v.xyz;tex=uv;
        gl_Position=projectionMatrix*v;
      }`,
    fragmentShader:`varying vec3 vn;varying vec3 eye;varying vec2 tex;
      uniform float t;uniform float pink;
      float light(float x,float c,float s){return exp(-pow(abs(x-c)/s,2.));}
      void main(){
        vec3 n=normalize(vn),v=normalize(eye),r=reflect(-v,n);
        float edge=pow(1.-abs(dot(v,n)),2.);
        float x=dot(r,normalize(vec3(.4*cos(t*.68),1.,.42)))+.09*sin(tex.x*25.132741+t);
        float stripe=.5+.5*cos(6.283185*(tex.y*7.+tex.x));
        float c=light(x,.48,.27)+.47*light(x,-.85,.13);
        vec3 cool=vec3(.24,.65,1.);
        vec3 hot=vec3(1.,.38,.22);
        vec3 col=mix(vec3(.048,.055,.15),vec3(.33,.18,.75),.5+.5*r.z);
        float shift=smoothstep(-.6,.67,r.x+.22*sin(6.283185*tex.x+t));
        col+=c*mix(cool,hot,shift*pink);
        col+=vec3(.77,.9,1.)*(.73*light(x,.46,.082)+.43*light(x,-.38,.03));
        col+=vec3(1.,.9,.86)*light(x,.17,.025)*(.62+.38*stripe);
        col+=vec3(.23,.52,.93)*edge;
        col+=.12*light(x,-.01,.09)*stripe;
        col*=.79+.21*n.y;
        col+=vec3(.95,.82,.74)*smoothstep(.955,1.,edge);
        gl_FragColor=vec4(col,1.);
      }`,
  })
  const m=new THREE.Mesh(knot,polished)
  scene.add(m)
  camera.position.z=3.1+2.85*enter
  camera.setViewOffset(width,height,-253*enter,11*enter,width,height)
  m.rotation.set(orbit-.4,.67*Math.cos(.69*time)+.9*(1-enter),-.21+.54*time)
  m.scale.setScalar(.935+.505*(1-enter))
}

function notation(){
  const c=ctx, d={reveal:0,step:0,fade:0}
  const tl=gsap.timeline({paused:true})
  tl.to(d,{duration:1.22,reveal:1,ease:'power3.inOut'},.86)
    .to(d,{duration:.73,fade:1,ease:'sine.out'},1.74)
    .to(d,{duration:3.8,step:1,ease:'power1.inOut'},1.2)
  const markers=Array.from({length:37},()=>({h:0}))
  tl.to(markers,{duration:.59,h:1,ease:'power2.out',stagger:.013},1.54)
  seek(tl)
  c.save()
  c.translate(893,349)
  c.globalAlpha=d.reveal
  c.rotate(-.43+.25*Math.sin(time*.71))
  c.strokeStyle='rgba(207,216,255,.65)'
  c.lineWidth=1.2
  c.beginPath()
  c.ellipse(0,0,322,145,0,0,d.reveal*2*Math.PI)
  c.stroke()
  c.fillStyle='#fb825f'
  const a=-Math.PI*.31+d.step*Math.PI*1.49
  c.beginPath();c.arc(322*Math.cos(a),145*Math.sin(a),5.2,0,Math.PI*2);c.fill()
  c.restore()
  c.fillStyle='#fd8963'
  for(const [j,v] of markers.entries()){
    const h=v.h*(4+14*Math.pow(.5+.5*Math.sin(3.14*j/36),2)*(.5+.5*Math.sin(.96*j+5.5*time)))
    c.fillRect(84+j*8.5,536-h,3,h*2)
  }
}

function beacon(){
  const source=movingBadge()
  const layer=source.layers[0]
  const prop=k=>({a:0,k})
  const anim=(a,b)=>({a:1,k:[{t:0,s:a,e:b,o:{x:.33,y:.33},i:{x:.67,y:.67}},{t:144,s:b}]})
  const segment=layer.shapes[1]
  segment.it[0].s=prop([5.5,39])
  segment.it[0].r=prop(2.75)
  segment.it[1].c=prop([1,.55,.36,1])
  Object.assign(layer,{nm:'Eight · 八芒标',ip:0,op:144})
  layer.ks.p=prop([99,73,0])
  layer.ks.r=anim([0],[210])
  layer.shapes=Array.from({length:4},(_,i)=>{
    const ray=structuredClone(segment)
    ray.it[2].r=prop(i*45)
    return ray
  })
  return {...source,w:1280,h:720,fr:24,ip:0,op:144}
}

const details=`import React from 'react'
import { AbsoluteFill, useCurrentFrame, interpolate } from 'remotion'
export default function Register(){
  const f=useCurrentFrame()
  const t=interpolate(f,[23,44],[0,1],{extrapolateLeft:'clamp',extrapolateRight:'clamp'})
  const line={position:'absolute',fontSize:17,letterSpacing:3}
  return <AbsoluteFill style={{color:'#eeeaf5',fontFamily:'Arial, sans-serif',opacity:t}}>
    <div style={{...line,top:64,left:135,fontWeight:700}}>ORBITAL STUDIES</div>
    <div style={{...line,top:64,right:76}}>N° 03</div>
    <svg width={1280} height={720}>
      <path d="M 84 614 H 1196" fill="none" stroke="#f4f0fa" strokeOpacity={.28}/>
      <path d={'M 84 614 H '+(84+1112*f/143)} fill="none" stroke="#fa966b" strokeWidth={2}/>
    </svg>
    <div style={{...line,bottom:57,left:84,color:'#b6bada'}}>2 × 3 &nbsp; / &nbsp; TORUS KNOT</div>
    <div style={{...line,right:76,bottom:57,fontFamily:'monospace'}}>{String(Math.floor(f)).padStart(3,'0')} &nbsp; / &nbsp; 143</div>
  </AbsoluteFill>
}`

export async function create(p){
  const background=await sky(p)
  const file='scene-register.tsx'
  writeFileSync(join(p.dir,file),details)
  writeFileSync(join(p.assetDir,file),details)
  const metric=await p.call('motion_project',{action:'register_scene',file,durationFrames:144,name:'帧码与编号'})
  const star=beacon()
  const icon=await p.call('motion_project',{action:'import_lottie',file:p.save('asterisk.json',Buffer.from(JSON.stringify(star))),
    baseRevision:await p.rev(),name:'八芒标'})
  const lower=options.start
  await p.edit([
    {op:'insert_clip',shotId:background,role:'main',clipId:'night',startFrame:0,durationFrames:144},
    {op:'create_code_scene',sourceId:'light',name:'光晕 · 干涉环',clipId:'ring',runtime:'shader',
      durationFrames:144,source:halo,controls:[{name:'power',label:'光晕亮度',type:'number',default:1,min:0,max:2,step:.01}]},
    code('particles','星尘粒子',constellations,144,{runtime:'pixi',seed:27}),
    code('orbit','轨道 · 振幅',notation,144,{runtime:'gsap'}),
    code('knot','双色环结',sculpture,144,{runtime:'three',controls:[
      {name:'warmth',type:'number',label:'暖光占比',min:0,max:1,default:1,step:.01}]}),
    {op:'set_keyframes',clipId:'knot',keyframes:keys({'param.warmth':[[0,.32],[42,1],[89,.64],[143,1]]})},
    {op:'insert_clip',shotId:icon.sourceId,clipId:'emblem',role:'overlay',startFrame:0,durationFrames:144},
    {op:'insert_clip',shotId:metric.sourceId,clipId:'register',role:'overlay',startFrame:0,durationFrames:144},
    {op:'create_web_scene',clipId:'headline',sourceId:'title',name:'双行主标题',startFrame:lower,durationFrames:144-lower,
      html:`<style>
      h1,h2{position:absolute;left:74px;margin:0;font-family:Arial,sans-serif;font-size:148px;font-weight:700;letter-spacing:-9px;line-height:1.1}
      h1{top:170px;color:#fff5dd;animation:in .73s ease-out both}
      h2{top:302px;color:#aca5ff;animation:in .72s .18s ease-out both}
      @keyframes in{from{opacity:0;transform:translateY(65px)}to{opacity:1;transform:translateY(0px)}}</style>
      <section data-width="1280" data-height="720" data-duration="4.375"><h1 data-editable="title">`+options.title+`</h1><h2 data-editable="subtitle">Shift</h2></section>`},
    {op:'add_caption',captionId:'lyric',text:'万物在一束光里交汇',startFrame:68,endFrame:119,
      style:{fontSize:21,fontWeight:400,bottom:43,color:'#dedcf8',backgroundColor:'rgba(0,0,0,0)'}},
  ])
  await p.audio('bgm','overtones',score())
  return title=>({mode:'free',fidelity:'open',direction:'用冷蓝与暖橙的反射勾勒三叶结。镜头从曲面内部移到全景，低频脉冲带出双行标题。',
    requirements:{audioRoles:['bgm']},brief:{rules:[
      {...required,id:'title',check:'text',clipId:'headline',text:title,minFrames:80,description:'首行标题保持可编辑'},
      {...required,id:'video',check:'asset',sourceId:background,minFrames:144,description:'使用独立的流动星空视频'},
      {id:'shape',check:'review',dimension:'motion',frame:60,description:'退镜连贯，轨道穿过结的空隙'},
      {id:'surface',check:'review',dimension:'visual',frame:100,description:'曲面高光保留细节，叠加层没有黑底'},
    ]}})
}
