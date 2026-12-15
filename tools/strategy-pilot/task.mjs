import { frames } from './fixture.mjs'

const observations = { type:'array',description:'只有真正收到并看清上一张草稿拼图才可提交评语。每项 detail 说明帧内实物，不猜声音。',items:{
  type:'object', properties:{
    frame:{type:'integer',enum:frames}, dimension:{type:'string',enum:['visual','elements','assets','motion']},
    detail:{type:'string'}, status:{type:'string',enum:['pass','fail','blocked','unrated']},observed:{type:'boolean'},
  },required:['frame','dimension','status','detail','observed'],
} }

export function task(f, arm) {
  const {knob,needle,images,imprint}=f.ids
  const constraints=`你是视频设计师，在隔离的 DSH DrawAI 临时工程出一条原创样片，独立实现，不复述思考过程。只调用工具，每轮调用一个。
为“拾音 AIR 01”制作 12 秒复古剪纸拼贴短片，1920×1080，30fps，0–359 帧。请观察随附的同产品参考拼图。保留撕裂纸边、前后层次、纸纹和定格节奏。构图、配色分配、标题入场、运镜请自己设计。只能使用工程内原件与本地绘制。参考图只供观看。
0–89 帧产品从至少两层纸后显露。90–239 帧旋钮本身转动，动作锚点第 165 帧±1 帧，并把调谐声移到这一帧。240–359 帧收束。准确出现“把声音带回家”，单独可编辑且末 45 帧完整可读。产品、标题、声音保持分层。不要重新画收音机或误改机身标识。
工程已备好透明三维原件，sourceId=air01，clipId=radio，0–359 帧持续，turns=0，位于第二轨。主轨 main 空着，可放背景，后添叠加轨在产品前。不要重复插入收音机。旋钮 elementId=${knob}，指针 elementId=${needle}，铭牌 elementId=${imprint}。透明撕边 PNG 为红 ${images.red}、绿 ${images.pine}（1536×342，上方透明，下方实色）。透明纸纹 ${images.grain}（640×540）。音乐已铺全长，调谐 cueId=tune 故意放在第 135 帧。没有其他可用原件。
用 motion_preview 传完整的 operations 草稿。系统自动补 path、baseRevision，固定取帧 ${frames.join(',')}。看真实草稿后可修订，修订始终从同一初始工程重新提交完整数组。最多 3 次草稿含无效操作。最后用 motion_edit 选择成功草稿编号，测试程序会将该组原操作原样 apply 到本组空白工程，备份并自动渲染第 120–209 帧，硬要求通过再出全片。工程规格已固定，不必再次设置。允许 set_project_spec（仅相同规格，spec.duration 为秒，等于 12）、insert_clip、update_clip、set_keyframes、set_element_keyframes、create_graphic、create_web_scene、update_audio、add_transition、create_track，以及下方接口文档明确提供时的 create_code_scene。每轮只调用一次。不得使用 shell、外部路径、网络、第三方脚本或自行导出。
set_element_keyframes 用 clipId、elementId、keyframes:[{property:"transform.rotation",frame:整数,value:角度,easing:"easeInOut"}]。set_keyframes 同结构不传 elementId，可用 camera.zoom、camera.centerX、camera.centerY（后两者是百分数）、model.yaw、model.tilt、model.roll、opacity 等。不同属性在同一个数组。update_clip 用 clipId 和 patch，update_audio 用 cueId、patch:{from:帧号}。insert_clip 用 shotId、clipId、startFrame、durationFrames、role:"main"或"overlay"，需要独立轨道可提供唯一 newTrackId。set_keyframes 每次替换该对象原关键帧。标题必须是独立图层的可编辑文字，例如 title 预设或 create_web_scene 的 data-editable="title"，不要只画进画布。`
  const plan = f.plan?.tasks.map(t=>t.guidance).filter(Boolean) || []
  const style=arm==='base' ? (f.suggestion?.steps||[]) :
    [...(f.suggestion?.steps||[]), ...plan]
  if(arm==='stable'||(arm==='auto'&&f.suggestion.mode==='stable'))style.push(
    '分层时可按以下顺序安排。全长 main 铺底、第二轨原件、前景叠加、片尾单独文案。核对两种纸边、纸纤维、投影、至少三帧间隔的跳格变化。图像依赖绑定已登记 ID。画布中可用  drawImage(assets.edge,x,y,w,h)，用 Math.floor(frame/3)*3 控制纸层时间，勿把画面设计简化为纯色矩形。')
  if(arm==='assisted'||(arm==='auto'&&f.suggestion.mode==='assisted'))style.push(
    '可以试试纸层遮挡揭幕、保留产品材料、局部旋钮转动三件事。受控场景可以用 ctx.drawImage(assets.edge,x,y,w,h) 调用已登记的透明图片。')
  const prompt = constraints + '\n本次工程建议\n' + style.join('\n')
  return { prompt, tools:[
    { type:'function',function:{ name:'motion_preview',description:'试制可撤销草稿。按下方当前插件的 operations 字段说明编写。权限仅限本题内镜头、图形、关键帧与音效位移。',
      parameters:{type:'object',properties:{
        operations:{type:'array',description:f.operationsDoc,items:{type:'object',additionalProperties:true}},
        observations,
      },required:['operations']} } },
    { type:'function',function:{ name:'motion_edit',description:'采用已看过的某次可运行草稿，宿主会用对应原始 operations 和 baseRevision 提交 apply。不可提交未预览过的版本。',
      parameters:{type:'object',properties:{ draft:{type:'integer',minimum:1,maximum:3}, observations },
        required:['draft']} } },
  ]}
}
