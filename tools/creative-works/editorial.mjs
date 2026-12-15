import { code, required } from './project.mjs'
import { ginkgo } from './botanical.mjs'
import { pcm } from './materials.mjs'

function folio() {
  const c=ctx, blue=props.ultra, black='#171918', stock='#f6f4eb'
  const state={ appear:0, turn:0, page:0, final:0, breathe:0, angle:-.13 }
  const sequence=gsap.timeline({paused:true})
    .to(state,{ appear:1, duration:1.12, ease:'power3.out' },.42)
    .to(state,{ page:1, duration:1.07, ease:'power3.inOut' },1.6)
    .to(state,{ turn:1, duration:1.57, ease:'power2.inOut' },1.72)
    .to(state,{ final:1, duration:.94, ease:'power3.inOut' },3.07)
    .to(state,{ angle:.09, duration:4.7, ease:'sine.inOut' },0)
    .to(state,{ breathe:1, duration:1.88, ease:'sine.out' },3.38)
  seek(sequence)
  const {appear,page,turn,final,angle,breathe}=state
  function type(s,x,y,size,face='Arial',color=black,weight='normal',align='left') {
    c.font=weight+' '+size+'px '+face
    c.fillStyle=color;c.textAlign=align;c.fillText(s,x,y)
  }
  function line(x,y,x2,y2,color=black,thick=1) {
    c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2)
    c.strokeStyle=color;c.lineWidth=thick;c.stroke()
  }
  function leaf(x,y,w,rotation) {
    c.save();c.translate(x,y);c.rotate(rotation)
    c.drawImage(assets.specimen,-w*.5,-w*.455,w,w*1300/1540)
    c.restore()
  }
  function crop(x,y,w,h) {
    c.beginPath(); c.rect(x,y,w,h); c.clip()
  }
  c.fillStyle=stock; c.fillRect(0,0,1280,720)
  if(final<1){
    c.save();crop(52,72,1176,578)
    c.save()
    c.translate(0,-166*page)
    type('Folia',38,368+38*(1-appear),390,'Georgia,serif',black,'normal')
    type('07',1217,214,147,'Georgia,serif',black,'normal','right')
    c.restore()
    // Three pages reveal the same connected veins through different crops.
    for(let n=0;n<3;n++){
      const a=Math.max(0,Math.min(1,appear*1.6-n*.3))
      c.save();crop(268+n*329,647-581*a,330,586)
      leaf(805+66*(1-appear),468-44*appear,838+238*page,angle-.24)
      c.restore()
    }
    c.restore()
    type('B O T A N I C A L    S T U D I E S',55,44,13,'Arial',black,'bold')
    type('一本植物志',1225,46,20,'"Microsoft YaHei",sans-serif',black,'normal','right')
    line(54,63,1226,63)
    type('银  杏',57,615,45,'"Microsoft YaHei",sans-serif')
    type('GINKGOACEAE',59,644,14,'Arial',blue,'bold')
    line(54,659,1226,659)
    type('PLATE    /    07',56,687,14)
    type('Dichotomous venation',1226,686,19,'Georgia,serif',black,'italic','right')
    if(page>0){
      c.save();crop(width*(1-page),0,width*page,height)
      c.fillStyle=blue;c.fillRect(0,0,width,height)
      c.save();c.globalCompositeOperation='screen'
      leaf(490+112*turn,695-73*turn,1970-277*turn,.32-.64*turn)
      c.restore()
      type('Ⅱ',49,117,101,'Georgia,serif',stock)
      type('Detail',1214,614,91,'Georgia,serif',stock,'italic','right')
      type('VEIN   /   BIFURCATION',1210,659,17,'Arial',stock,'bold','right')
      c.restore()
    }
  }
  if(final>0){
    c.save();crop(0,0,width*final,height)
    c.fillStyle=stock;c.fillRect(0,0,width,height)
    type('Folia',54,74,55,'Georgia,serif',black)
    type('VOL. 07',563,68,16,'Arial',black,'bold','right')
    line(56,96,563,96);line(56,610,563,610)
    type('银杏',59,217,36,'"Microsoft YaHei",sans-serif',blue,'bold')
    type('B I L O B A',561,217,14,'Arial',blue,'normal','right')
    type('One leaf.',61,475,45,'Georgia,serif',black,'italic')
    type('Two lobes.',61,527,45,'Georgia,serif',black,'italic')
    type('双歧脉序',60,654,20,'"Microsoft YaHei",sans-serif')
    type('LEAF   STUDIES     /     07',562,653,14,'Arial',black,'normal','right')
    c.save()
    crop(625,41,600,628)
    c.fillStyle='#e3e7e8';c.fillRect(625,41,600,628)
    type('07',1178,192,130,'Georgia,serif',stock,'normal','right')
    leaf(927-34*breathe,418-15*breathe,967-93*breathe,-.43+.115*breathe)
    c.restore()
    c.save(); c.translate(1248,670); c.rotate(-Math.PI/2)
    type('G I N K G O   B I L O B A    L .',0,0,13,'Arial',black)
    c.restore()
    c.restore()
  }
}

export const options = {
  name:'Folia · 银杏', width:1280, height:720, duration:6, fps:30, start:111,
  title:'Ginkgo',replacement:'Biloba',frames:[0,6,18,36,52,66,78,86,100,110,120,130,145,158,179],
}
function score() {
  return pcm(6, t => {
    let sample=0
    for(const [i,at] of [0,.17,.67,1.87,2.55,3.3,3.5,3.75,4.35].entries()){
      const a=t-at
      if(a<=0) continue
      const w=2*Math.PI*a*[196,293.66,440,246.94,392,164.81,246.94,329.63,493.88][i]
      sample+=.115*Math.min(1,a*80)*Math.exp(-2.19*a)*(Math.sin(w)+.23*Math.sin(2.003*w)+.14*Math.sin(3.01*w))
    }
    return sample*Math.min(1,(6-t)*1.8)
  })
}
export async function create(p) {
  const specimen=await p.image('ginkgo',ginkgo())
  await p.audio('bgm','folio',score())
  await p.edit([
    code('folio','叶脉 · 三栏裁切与分色',folio,180,{ role:'main',runtime:'gsap',assets:{specimen},
      controls:[{name:'ultra',type:'color',label:'蓝晒底色',default:'#13399a'}] }),
    {op:'create_web_scene',sourceId:'label',clipId:'headline',name:'标本标题',startFrame:111,
      html:`<style>h1{position:absolute;top:227px;left:51px;font-family:Georgia,serif;font-size:152px;font-weight:400;line-height:1.1;margin:0;letter-spacing:-8px;color:#171918;animation:rise .7s ease-out both}
        @keyframes rise{from{transform:translateY(42px);opacity:0}to{transform:translateY(0px);opacity:1}}</style>
        <section data-composition-id="label" data-width="1280" data-height="720" data-duration="2.3"><h1 data-editable="title">${options.title}</h1></section>` },
  ])
  return title=>({ mode:'free',fidelity:'open',direction:'植物志，窄页边和大面积留白，银杏叶片越过衬线主字。蓝晒局部作一次满版，两栏收尾，留白中停顿。',
    requirements:{audioRoles:['bgm']},
    brief:{references:[{sourceId:specimen,use:'同一银杏叶的扇形脉络和蓝晒色调'}],rules:[
      {...required,id:'title',check:'text',clipId:'headline',text:title,minFrames:45,description:'标本名独立可改，保留可读停顿'},
      {...required,id:'plate',check:'asset',sourceId:specimen,usage:'dependency',minFrames:180,description:'全片以同一份透明银杏标本为图像来源'},
      {...required,id:'label',check:'timing',clipId:'headline',startFrame:111,endFrame:180,description:'标题定在末页，不压开篇字样'},
      {id:'wash',check:'color',color:'#13399a',frame:87,tolerance:14,min:.12,description:'蓝晒满版留出纯色'},
      {id:'space',check:'color',color:'#f6f4eb',frame:160,area:[0,.15,.47,.65],min:.72,description:'末页白底和字的面积关系'},
      {id:'veins',check:'review',frame:44,dimension:'assets',description:'叶脉必须能追溯至同一叶柄'},
      {id:'spread',check:'review',frame:60,dimension:'motion',description:'核对分栏到满版的衔接'},
      {id:'grid',check:'review',frame:145,dimension:'visual',description:'标题、英文说明、页脚对齐同一左边线'},
    ]}})
}
