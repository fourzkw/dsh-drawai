import { code, keys, modelParts, product, required } from './project.mjs'
import { radio, paper, music, tuning } from './materials.mjs'

// Each function body below becomes a separate editable program, evaluated by
// DrawAI's deterministic scene runtime. All positions are in 1920 x 1080.
function landscape() {
  const c = ctx, f = Math.floor(frame / 3) * 3
  const red = props.red, dark = '#0c4844', sand = '#f5e7c9', saffron = '#f8bd43', ice = '#a7cebe'
  const cut = (a, b) => Math.max(0, Math.min(1, (f - a) / (b - a)))
  const slide = (a, b) => 1 - (1 - cut(a, b)) ** 3
  function circle(x, y, r, ink) {
    c.fillStyle = ink; c.beginPath(); c.arc(x, y, r, 0, Math.PI*2); c.fill()
  }
  function polygon(vertices, color) {
    c.beginPath()
    for (const [x, y] of vertices) c.lineTo(x, y)
    c.closePath(); c.fillStyle = color; c.fill()
  }
  function lettering(word, x, y, size, color, weight = 900) {
    c.fillStyle = color
    c.font = weight + ' ' + size + 'px "Arial Black", Arial, "Microsoft YaHei", sans-serif'
    c.fillText(word, x, y)
  }
  function screen(x, y, cols, rows, gap, color) {
    c.fillStyle = color
    for (let j = 0; j < rows; ++j) for (let i = 0; i < cols; ++i) {
      const s = (rows-j)/rows*gap*.32
      c.beginPath(); c.arc(x+(i+(j%2)*.5)*gap,y+gap*j,s,0,Math.PI*2); c.fill()
    }
  }
  function star(x,y,r,angle) {
    c.save(); c.translate(x,y); c.rotate(angle)
    polygon(Array.from({length:16}, (_,i) => {
      const len = i%2 ? r*.38 : r
      return [len*Math.cos(i*Math.PI/8),len*Math.sin(i*Math.PI/8)]
    }), dark)
    circle(0,0,r*.22,saffron)
    c.restore()
  }
  c.fillStyle = sand; c.fillRect(0, 0, width, height)
  const middle = f >= 105 && f < 240
  const end = f >= 240
  if (middle) {
    // Cut to the dial at poster scale. Matte is offset left so the dial
    // remains visible on the right even at the closest camera distance.
    c.fillStyle = dark; c.fillRect(0,0,width,height)
    for (let i = 13; i > 0; --i) {
      const radius = i*93 + (f % 36)*2.5
      circle(1250,630,radius,i%2 ? '#18635d' : dark)
    }
    screen(45,70,28,18,19,'#5f9081')
    c.save(); c.translate(1200,530); c.rotate(-.08)
    c.shadowBlur = 14; c.shadowOffsetY = 13; c.shadowColor = '#071e1e77'
    c.fillStyle = '#f09639'; c.fillRect(-635,-540,1350,1050)
    c.restore()
  } else {
    const sunX = end ? 1410 : 1095 + 45*slide(35,100)
    const sunY = end ? 517 : 464
    const r = 451 - 40*slide(39,90)
    c.save(); c.translate(sunX,sunY); c.rotate(f*.00068)
    c.shadowColor='#45241938'; c.shadowOffsetX=8; c.shadowOffsetY=13; c.shadowBlur=10
    circle(0,0,r,end ? red : saffron)
    c.shadowColor='transparent'
    c.beginPath(); c.arc(0,0,r,0,Math.PI*2); c.clip()
    screen(-423,-423,55,26,16,end ? '#cb3820' : '#ef8a2d')
    c.restore()
    const ridge = (x, y, color) => {
      c.save(); c.translate(x, y)
      polygon([[-520,371],[-100,159],[100,224],[520,89],[730,175],[1040,6],[1250,114],[1580,-24],[2020,79],[2260,-31],[2260,720],[-520,720]], color)
      c.restore()
    }
    ridge(127-91*slide(24,95),600,ice)
    ridge(-180+130*slide(30,96),735,dark)
    // Late-afternoon roofs and windows, individually cut and misregistered.
    for (let i = 0; i < 12; i++) {
      const x = 43+i*179 + (end? 41 : 23*slide(40,100)), y = 863+Math.sin(i*73)*41
      const w=57+22*random()
      polygon([[x-w,y],[x+13,y-70],[x+w,y-11],[x+w,1100],[x-w,1100]],i%2 ? sand : '#e5a74a')
      polygon([[x-w-13,y],[x+11,y-88],[x+w+15,y-8],[x+w+6,y+6],[x+8,y-56],[x-w-5,y+11]],red)
      c.fillStyle=dark
      for(let k=0;k<3;k++) c.fillRect(x-w+13+k*30,y+13,17,34)
    }
    if (!end) {
      c.save()
      c.translate(-740*(1-slide(19,45)),5)
      c.rotate(-.054)
      polygon([[41,182],[714,165],[656,396],[33,404]],dark)
      lettering('AIR',75,369,214,sand)
      lettering('01',489,360,129,'#fbb943')
      c.restore()
      const x=112, y=502
      for(let i=0;i<3;i++) {
        c.save(); c.translate(x+184*i,y+i*23); c.rotate(-.08+i*.064)
        c.fillStyle=i===1 ? dark : red; c.fillRect(-9,-11,176,52)
        lettering(['PORTABLE','STEREO','RADIO'][i],10,25,28,sand)
        c.restore()
      }
      star(595,100,55,.035*f)
    } else {
      screen(50,109,18,7,14,'#e9ae81')
      c.save(); c.translate(106,306); c.rotate(-.044)
      c.fillStyle = red; c.fillRect(0,-76,365,96)
      lettering('AIR  01',17,2,84,sand)
      c.restore()
      star(802,284,60,.04*f)
      lettering('FM   87.5  —  108   MHz',112,667,31,dark)
      c.fillStyle = dark; c.fillRect(112,595,712,4)
      for(let n=0;n<45;n++) c.fillRect(112+n*16,595,3,n%5 ? 13:26)
      c.fillStyle=red; c.fillRect(685,579,8,49)
    }
    c.save()
    c.translate(end ? 1370 : 1150, 872)
    c.scale(1,.155)
    c.shadowColor='#072427a3'; c.shadowBlur=38
    circle(0,0,466,'#09211f80')
    c.restore()
  }
  c.fillStyle = c.createPattern(assets.grain,'repeat')
  c.fillRect(0,0,width,height)
}

function overlays() {
  const c=ctx, f=Math.floor(frame/3)*3
  const red='#eb4c27', pine='#0c4844', cream='#f8ebcb', gold='#ffbe40'
  const sat=t=>Math.min(1,Math.max(0,t))
  const ease=(a,b)=>1-(1-sat((f-a)/(b-a)))**2
  function edge(asset, ink, x, y, angle, stretch=1) {
    c.save(); c.translate(x,y); c.rotate(angle)
    c.shadowColor='#27171364'; c.shadowBlur=15; c.shadowOffsetY=-8
    c.drawImage(asset,-1320,-113*stretch,2640,519*stretch)
    c.shadowColor='transparent'
    c.fillStyle=ink; c.fillRect(-1320,342*stretch,2640,1740)
    c.restore()
  }
  function text(word,x,y,size,color) {
    c.font='900 '+size+'px "Arial Black", Arial, "Microsoft YaHei", sans-serif'
    c.fillStyle=color; c.fillText(word,x,y)
  }
  function bird(x,y,r) {
    c.save(); c.translate(x,y); c.rotate(r)
    c.shadowColor='#2915055c'; c.shadowBlur=6; c.shadowOffsetY=9
    const shape=(color,d)=>{ c.fillStyle=color; c.fill(new Path2D(d)) }
    shape(cream,'M-139 -6L-201 -43L-106 -33L-19 -98L68 -69L92 -13L141 4L79 23Q-6 96 -87 34Z')
    c.shadowColor='transparent'
    shape(red,'M85 -17L146 4L81 22Z')
    shape(pine,'M-144 -83Q-11 -104 1 8Q-89 44 -144 -83')
    shape(gold,'M-117 -62L-41 -25L-65 -13Z')
    shape('#101c1c','M54 -44A9 9 0 1 0 54.1 -44Z')
    c.restore()
  }
  if (f<105) {
    const a=ease(9,60), b=ease(22,84)
    edge(assets.pine,pine,960,147+a*805,.14)
    edge(assets.red,red,960,500+b*528,-.072)
    // Pull the entire introductory cover off the top in cut-paper steps.
    if (f<39) {
      c.save(); c.translate(0,-1130*ease(9,38))
      edge(assets.pine,pine,960,785,Math.PI-.055)
      c.save(); c.rotate(-.062)
      text('拾音',144,438,327,cream)
      text('AIR 01',193,639,145,gold)
      c.restore()
      c.fillStyle=gold;c.fillRect(152,104,644,7)
      text('S O U N D    O F    H O M E',139,701,34,cream)
      c.translate(1375,441);c.rotate(.029*f)
      function disc(r, fill) {c.beginPath();c.arc(0,0,r,0,Math.PI*2);c.fillStyle=fill;c.fill()}
      c.shadowColor='#27171365';c.shadowOffsetY=16;c.shadowBlur=24
      disc(369,cream);c.shadowColor='transparent'
      disc(347,'#101f21')
      for(let i=0;i<16;i++){
        c.beginPath();c.arc(0,0,155+11*i,0,Math.PI*2);c.lineWidth=2;c.strokeStyle='#38514f';c.stroke()
      }
      for(let i=0;i<3;i++){
        c.rotate(2.094);c.fillStyle='#f5fff51a';c.beginPath();c.moveTo(0,0);c.arc(0,0,338,1,1.32);c.fill()
      }
      disc(142,red);disc(54,gold);disc(20,pine)
      c.restore()
    }
    if (f>=54) bird(1746-53*ease(55,84),313-16*Math.sin(f*.17),-.22+.04*Math.cos(f*.19))
  } else if (f<240) {
    const turn=ease(141,165), pin=370+turn*331
    c.save(); c.translate(-80,0); c.rotate(-.12)
    c.fillStyle=pine; c.fillRect(-160,-50,711,1280)
    c.restore()
    c.save(); c.translate(52,134); c.rotate(-.061)
    c.shadowColor='#0e231e8c'; c.shadowBlur=7; c.shadowOffsetY=10
    c.fillStyle=cream; c.fillRect(0,0,514,240)
    c.shadowColor='transparent'
    text('FM',34,84,61,pine)
    text('MHz',381,75,38,pine)
    text((88.1+turn*13.6).toFixed(1),22,211,151,red)
    c.restore()
    for(let i=0;i<3;i++){
      const amp=42+Math.abs(Math.cos((f-i*11)*.12))*53
      c.beginPath(); c.arc(117,572,amp+i*59,-1,1); c.strokeStyle=i===1?gold:cream; c.lineWidth=14;c.stroke()
    }
    c.fillStyle=gold; c.beginPath(); c.arc(117,572,16,0,Math.PI*2); c.fill()
    if(f>=165 && f<209){
      const d=(f-165)/45
      c.save(); c.translate(1242,678)
      for(let i=0;i<11;i++){
        c.rotate(2*Math.PI/11)
        c.fillStyle=i%2?cream:gold
        c.fillRect(303+253*d,-10,137*(1-d),21*(1-d*.7))
      }
      c.restore()
    }
    edge(assets.red,red,945,986,-.04)
    for(let i=0;i<33;i++){
      c.fillStyle=cream;c.fillRect(42+i*24,1010-(i%4?15:30),5,i%4?30:60)
    }
    c.fillStyle=pine;c.fillRect(pin,961,12,97)
  } else {
    edge(assets.pine,pine,960,947,.048)
    edge(assets.red,red,960,1045,-.031)
    c.save(); c.translate(1600+470*(1-ease(250,281)),214); c.scale(.72,.72)
    bird(-71,-34+.7*Math.sin(f*.3),-.12)
    c.restore()
    text('拾音',97,1021,49,cream)
    text('P O R T A B L E    R A D I O',228,1020,24,cream)
  }
  for (const [at,asset,ink] of [[105,assets.red,red],[240,assets.pine,pine]]) {
    const d=(f-at)/15
    if(Math.abs(d)<1) {
      c.save()
      c.translate(960,540); c.rotate(Math.PI*.505)
      c.translate(0,-2460*d)
      c.drawImage(asset,-1360,-1140,2720,489)
      c.fillStyle=ink; c.fillRect(-1360,-705,2720,1410)
      c.rotate(Math.PI)
      c.drawImage(asset,-1360,-1140,2720,489)
      c.restore()
    }
  }
  // Final fibrous grain is a separate registered procedural transparent texture.
  c.globalAlpha=.51
  c.fillStyle=c.createPattern(assets.grain,'repeat'); c.fillRect(0,0,width,height)
}

export const options = {
  name: '拾音 · 空气里的纸城', width: 1920, height: 1080, duration: 12, fps: 30, pilot: [120,209],
  title: '把声音带回家', replacement: '把时光带回家', start: 261, cue: 165,
  frames: [0, 21, 45, 89, 90, 105, 120, 150, 164, 165, 166, 180, 209, 239, 240, 275, 315, 359],
}
export async function prepare(p) {
  const bytes = radio()
  p.save('air01.glb', bytes)
  const { graphic, knob, needle, plate } = modelParts(bytes)
  const assets = {}
  for (const [key, png] of Object.entries(paper())) assets[key] = await p.image(key, png)
  const sound = await p.audio('sfx', 'tune', tuning(), 5.5)
  await p.audio('bgm', 'little-town', music(12), 0)
  return { graphic, knob, needle, plate, assets, sound }
}

export async function create(p) {
  const { graphic, knob, needle, plate, assets, sound } = await prepare(p)
  const f = options.duration * options.fps
  await p.edit([
    code('town', '纸城 · 铅印与剪影', landscape, f, { role:'main', seed:33, assets:{ grain:assets.grain },
      controls:[{ name:'red', label:'海报套色', type:'color', default:'#eb4c27' }] }),
    ...product(graphic, f, { color: '#fff3da', keyPower: 2.9, reflection: 1.28 }),
    { op: 'set_keyframes', clipId: 'radio', keyframes: keys({
      'camera.zoom': [[0,.96],[42,1.21],[89,1.32],[99,1.34],[105,2.14],[147,2.55],[165,3.4],[175,3.24],[222,2.74],[236,2.31],[240,1.29],[300,1.09]],
      'camera.centerX': [[0,-9],[100,-9],[105,5.5],[165,8.6],[232,5.6],[240,-18]],
      'camera.centerY': [[0,-2],[89,-1],[100,-1],[105,2],[165,7.9],[230,4],[240,0]],
      'model.yaw': [[0,-34],[62,-8],[100,-15],[121,-3],[165,4],[237,-9],[280,-16],[359,-9]],
      'model.roll': [[0,-14],[48,5],[77,3],[100,7],[140,2],[165,0],[216,-4],[256,6],[315,1]],
      'model.tilt': [[0,14],[90,5],[150,1],[235,6],[292,4]],
      'light.keyAngle': [[0,5],[115,32],[165,19],[211,70],[291,8]],
    }) },
    { op:'set_element_keyframes',clipId:'radio',elementId:knob,keyframes:keys({
      'transform.rotation':[[135,0],[150,-34],[161,-61],[165,-104],[171,-96],[200,-96]],
    }) },
    { op:'set_element_keyframes',clipId:'radio',elementId:needle,keyframes:keys({
      'transform.x':[[131,-82],[150,-28],[162,-14],[165,52],[174,46]],
    }) },
    code('leaves', '撕纸过渡 · 调频刻度 · 信使', overlays, f, { assets, seed:19 }),
    { op:'create_web_scene',name:'结尾文案',sourceId:'text',clipId:'headline',startFrame:options.start,
      html:`<style>h1{position:absolute;left:100px;top:355px;margin:0;font-family:"Noto Sans SC",sans-serif;font-size:117px;font-weight:900;letter-spacing:2px;line-height:1.35;color:#0c4844;animation:enter .6s ease-out both}
      @keyframes enter{from{transform:translateY(72px);opacity:0}to{transform:translateY(0px);opacity:1}}</style>
      <section data-composition-id="line" data-width="1920" data-height="1080" data-duration="3.3"><h1 data-editable="title">${options.title}</h1></section>` },
  ])
  return title => ({ mode:'auto', fidelity:'style',
    direction:'旧式广播海报。纸城剪影、孔版错印、前后撕纸层和三帧一跳的节奏。收音机从纸层中出现，旋钮与声音对齐，结尾静置。',
    requirements:{ audioRoles:['bgm','sfx'] },
    brief:{ references:[{ sourceId:'air01', use:'保留机身、独立旋钮和印刷铭牌' },
      { sourceId:assets.pine, use:'毛边纸层和阴影', ignore:'不强制配色' }],
    rules:[
      { ...required, id:'original',check:'asset',sourceId:'air01',minFrames:f,description:'产品原件全长独立上轨' },
      ...Object.entries(assets).map(([key,sourceId])=>({ id:key, check:'asset', sourceId, usage:'dependency',minFrames:f,description:'登记纸纹或透明撕边 '+key })),
      { ...required,id:'knob',check:'pose',clipId:'radio',frame:165,elementId:knob,property:'transform.rotation',value:-104,tolerance:.2,description:'独立旋钮在调谐声到达时转到峰值' },
      { ...required,id:'sound',check:'cue',cueId:sound.id,frame:165,tolerance:1,description:'调谐声音轨起点' },
      { ...required,id:'imprint',check:'element',elementId:plate,frame:89,min:1,max:1,description:'保留独立印刷铭牌' },
      { ...required,id:'title',check:'text',text:title,clipId:'headline',minFrames:45,description:'末尾文案单独可改' },
      { ...required,id:'hold',check:'timing',clipId:'headline',startFrame:options.start,endFrame:360,description:'标题保留至结尾' },
      { id:'fibres',check:'review',dimension:'visual',frame:45,description:'前景纤维、投影和纸层不能变成平涂矩形' },
      { id:'moment',check:'review',dimension:'motion',frame:164,description:'对照 164、165、166 帧检查旋钮与指针' },
      { id:'type',check:'review',dimension:'elements',frame:315,description:'末 45 帧完整可读，正文不压产品' },
      { id:'ink',check:'color',frame:315,color:'#0c4844',area:[.04,.3,.41,.22],min:.05,tolerance:30,description:'墨绿片尾字覆盖范围' },
      { id:'reveal',check:'review',dimension:'assets',frame:120,description:'外壳为真实模型，近景仍可辨认旋钮' },
    ] } })
}
