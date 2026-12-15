import { code, keys, modelParts, product, required } from './project.mjs'
import { radio, pcm } from './materials.mjs'

function cyclorama() {
  const c=ctx
  const ease=t=>{t=Math.min(1,Math.max(0,t));return t*t*(3-2*t)}
  const enter=ease((frame-63)/59), light=ease((frame-8)/102)
  const x=844+107*light
  const grad=c.createRadialGradient(x,309,4,x,302,900)
  grad.addColorStop(0,props.halo);grad.addColorStop(.38,'#54281e')
  grad.addColorStop(.68,'#221618');grad.addColorStop(1,'#111117')
  c.fillStyle=grad;c.fillRect(0,0,width,height)
  // Grazing light travelling over a curved studio floor.
  c.save()
  c.globalAlpha=enter
  c.translate(904,598)
  c.scale(1,.216)
  const pool=c.createRadialGradient(80,0,1,80,0,785)
  pool.addColorStop(0,'#ef9e6b');pool.addColorStop(.55,'#b44927bc');pool.addColorStop(1,'#9f411500')
  c.fillStyle=pool;c.fillRect(-821,-812,1843,1628)
  c.restore()
  c.save()
  c.globalAlpha=enter
  c.translate(901,587)
  c.scale(1,.115)
  const shadow=c.createRadialGradient(0,0,12,0,0,423)
  shadow.addColorStop(0,'#07020bfa');shadow.addColorStop(.53,'#190d0be3');shadow.addColorStop(1,'#1d0b0300')
  c.fillStyle=shadow;c.fillRect(-530,-521,1060,1042)
  c.restore()
}

function typography() {
  const c=ctx
  const white='#fff4dc', ginger='#faa269'
  function shape(x,y,color) {
    c.save();c.translate(x,y);c.rotate(-.27)
    c.fillStyle=color
    for(let i=-1;i<=1;i++){
      const h=i===0?33:18
      c.fillRect(i*11,-h/2,7,h)
    }
    c.restore()
  }
  function smooth(a,b) {
    const r=Math.max(0,Math.min(1,(frame-a)/(b-a)))
    return r*r*(3-2*r)
  }
  function type(x,y,size,label,ink,weight='normal') {
    c.fillStyle=ink
    c.font=weight+' '+size+'px Arial, "Microsoft YaHei", sans-serif'
    c.fillText(label,x,y)
  }
  c.save()
  c.globalAlpha=smooth(86,121)
  shape(103,181,ginger)
  type(139,189,24,'拾 音',white,'bold')
  c.fillStyle=ginger;c.fillRect(87,404,53,3)
  type(87,462,28,'AIR   01',white,'bold')
  type(88,506,16,'P O R T A B L E    R A D I O',ginger,'bold')
  c.restore()
}

// A pitched pulse with an octave bloom. Independent of product geometry.
function air() {
  return pcm(6, t=>{
    let v=0
    for(const [i,offset] of [0,.23,1.35,2.82,3.16,3.32,3.55].entries()){
      const u=t-offset
      if(u<=0)continue
      const w=Math.PI*2*u*[110,165,220,130.81,196,329.63,440][i]
      v+=(i<2?.084:.065)*Math.min(1,u*14)*Math.exp(-1.5*u)*(Math.sin(w+.65*Math.exp(-4*u)*Math.sin(2*w))+.23*Math.sin(1.996*w))
    }
    return v*Math.min(1,(6-t)*2)
  })
}

export const options = {
  name:'拾音 · Listen', render:{scale:2}, width:1280, height:720, duration:6, fps:30, title:'Listen.', replacement:'Replay.', start:99,
  frames:[0,9,17,28,37,48,59,70,86,94,108,120,135,150,179],
}

export async function create(p) {
  const bytes=radio()
  p.save('air01.glb',bytes)
  const {graphic,knob,needle,plate}=modelParts(bytes)
  await p.audio('bgm','air',air())
  await p.edit([
    code('studio','弧形影棚 · 地面光晕',cyclorama,180,{ role:'main',
      controls:[{ name:'halo',type:'color',label:'影棚光色',default:'#d0723d' }] }),
    ...product(graphic,180,{ color:'#fff1d5', fillPower:1.5, reflection:1.1, ambientPower:.27, rimPower:3.25, roughnessBias:-.075 }),
    {op:'set_keyframes',clipId:'radio',keyframes:keys({
      'camera.zoom':[[0,4.84,'linear'],[42,4.25,'cubic-bezier(.39,0,.2,1)'],[120,1.16],[179,1.12]],
      'camera.centerX':[[0,5.3,'linear'],[41,8.1],[93,-11],[123,-17.5],[179,-17.5]],
      'camera.centerY':[[0,8.8],[41,12.8],[101,-2.2],[139,-3.1]],
      'model.yaw':[[0,-39,'linear'],[42,-28],[90,-24],[129,-14],[179,-6]],
      'model.tilt':[[0,8],[54,3],[92,10],[146,3]],
      'model.roll':[[0,-10],[42,-2],[86,6],[134,0]],
      'light.keyAngle':[[0,78,'linear'],[62,-31],[121,44],[179,9]],
      'light.keyPower':[[0,1.38],[35,3],[73,1.85],[132,2.63]],
      'material.roughnessBias':[[0,.04],[61,-.09],[136,-.005]],
      'camera.focusBlur':[[0,13],[51,13],[119,1.2],[162,1.2]],
      'camera.focusDistance':[[0,5.66],[9,5.41],[29,5.05],[52,5.12],[93,5.49],[151,5.46]],
    }) },
    {op:'set_element_keyframes',clipId:'radio',elementId:knob,keyframes:keys({'transform.rotation':[[16,-68],[49,11]]})},
    {op:'set_element_keyframes',clipId:'radio',elementId:needle,keyframes:keys({'transform.x':[[16,-54],[52,18]]})},
    code('brand','品牌印记与型号',typography,180),
    {op:'create_web_scene',sourceId:'type',clipId:'headline',name:'产品标题',startFrame:99,
      html:`<style>h1{position:absolute;left:80px;top:243px;font-family:Arial,sans-serif;font-size:123px;font-weight:700;line-height:1;margin:0;letter-spacing:-7px;color:#fff4dc;animation:in .8s ease-out both}
      @keyframes in{from{transform:translateY(28px);opacity:0}to{transform:translateY(0px);opacity:1}}</style>
      <section data-composition-id="headline" data-width="1280" data-height="720" data-duration="2.7"><h1 data-editable="title">${options.title}</h1></section>` },
  ])
  return title=>({ mode:'assisted',fidelity:'match',direction:'微距从铝环移焦到旋钮，连续后退展示完整产品。金属反射随光源方位变化，暖光下保持外壳原色。标题在左侧暗部入场。',
    requirements:{audioRoles:['bgm']},
    brief:{references:[{sourceId:'air01',use:'同一 GLB、铝圈材料和原印刷铭牌，保留几何细节'}],rules:[
      {...required,id:'title',check:'text',clipId:'headline',text:title,minFrames:60,description:'标题独立替换'},
      {...required,id:'original',check:'asset',sourceId:'air01',minFrames:180,description:'收音机原件全长独立上轨'},
      {...required,id:'plate',check:'element',elementId:plate,frame:149,min:1,max:1,description:'同一块内嵌贴图铭牌'},
      {...required,id:'dial',check:'pose',clipId:'radio',elementId:knob,property:'transform.rotation',frame:49,value:11,description:'调谐旋钮独立可动'},
      {...required,id:'focus',check:'pose',clipId:'radio',property:'camera.focusDistance',frame:29,value:5.05,description:'对焦移至前景'},
      {id:'highlight',check:'review',dimension:'visual',frame:37,description:'金属反光保持局部细节'},
      {id:'motion',check:'review',dimension:'motion',frame:70,description:'退镜衔接不切断产品结构'},
      {id:'landing',check:'review',dimension:'elements',frame:135,description:'产品不压字，铭牌清楚可见'},
    ]}})
}
