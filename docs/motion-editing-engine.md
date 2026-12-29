# DrawAI 剪辑引擎与多引擎工作流

参见[原规划 P0–P10 进度与实测数据](motion-architecture-status.md)，包括逐帧对照、四轨长播、百段换源、浏览器兼容性和已知限制。

## 在工作台剪辑

1. 从画布打开剪辑工作台。在素材卡上点「试播」查看图片或原始视频。「返回成片」会保留工程播放头的位置。
2. 用「按顺序追加未上轨素材」把可播放且未被占用的素材按素材库顺序追加到主轨。一次最多 200 个。已有镜头可以继续单独插入、替换和重排。
3. 暂停后打开「画面编辑」。可移动选中的画面、拖动角上的手柄缩放和旋转。靠近中心时自动对齐，按住 Alt 临时关闭对齐，Esc 取消本次拖动。已有关键帧的通道在当前局部帧记录变换。一次拖动只产生一条撤销记录。
4. 视频可选 0.5、1、1.5、2、3 或 4 倍速。主轨变速会同步移动后续主轨片段，保留原有间隔。叠加轨、旁白和字幕保持工程时间，修改后请检查卡点。属性面板还可调四边裁剪、蒙版、效果和叠加轨混合模式。
5. 多选画面片段后点「存为子序列」。素材库里会多一个可复用的子序列，原片段保留。它保存相对位置、图层、关键帧、片段原声和内部转场。独立音轨、字幕和分镜仍归外层工程管理。子序列最多嵌套 8 层，循环引用会被拒绝。
6. 桌面布局可以拖动素材库、属性面板和时间轴的分隔条。双击恢复默认尺寸。浏览器会保存布局。可用「放大预览」临时集中查看画面。

## 添加动态图形

把播放头放到需要的帧，点时间轴工具栏的「＋ 动效」，选择动态标题、信息条、数字计数、柱状图、环形动效或粒子曲面。工作台会新建一个默认三秒的素材，插入叠加轨并打开属性。两步可以一起撤销。素材卡可以再上主轨或叠加轨。每个片段分别设置文字、强调色、背景和数据，「恢复素材默认值」只作用于当前片段。

动态标题按短边适配横屏和竖屏。拉长片段后标题会停留、环形动画会继续旋转。分割或左裁会保留源帧，字幕、蒙版、透明度和运动关键帧仍可独立设置。播放与导出共用同一个 Canvas 2D 绘制函数，中文使用素材包中的 Noto Sans SC。

也可通过 `motion_edit` 的 `apply` 运行以下操作。在空工程中将柱状图放到主轨，然后单独改变这个片段的最后一列。`update_clip` 的 `parameters` 会整体替换该片段的局部参数，传 `null` 恢复素材默认值。

```json
[
  { "op": "create_graphic", "sourceId": "growth", "durationFrames": 96,
    "graphic": { "preset": "bars", "title": "季度交付量", "subtitle": "春,夏,秋,冬",
      "values": [18, 30, 32, 40], "background": "#10223c", "accent": "#66f5ce" } },
  { "op": "insert_clip", "shotId": "growth", "role": "main", "startFrame": 0, "clipId": "first" },
  { "op": "update_clip", "clipId": "first", "patch": { "parameters": { "values": [18, 30, 32, 42] } } }
]
```

`preset` 可用 `title`、`lowerThird`、`counter`、`bars`、`orbit` 或 `particles`。颜色 `color`、`accent`、`background` 使用六位十六进制，背景也可填 `transparent`。`counter` 使用 `value` 和 `suffix`。`bars` 使用 1 到 24 个非负数字和逗号分隔的列名。图形只保存数据，工程文件中无需脚本。

粒子曲面使用同一网格上的 3,840 个点，在三维空间中变形、旋转，再按深度投影。`form` 可选自动变形 `cycle`、球面 `sphere`、波浪 `wave` 或圆环 `torus`。源时长决定一轮变化的周期。文字留空时整幅画面留给粒子，可在上方另加标题或图形。

### 编辑 Three.js 模型

从「＋ 动效」选择「Three.js 三维模型」。属性面板可以替换模型、选择缎面、金属或线框材质，调整主色、高光、俯仰角和转速。负圈数反向旋转，零圈固定姿态。每个片段使用素材时长计算一轮运动，裁入、分割和嵌套时保留原有进度。

```json
[
  {"op":"create_graphic","sourceId":"demo3d","durationFrames":120,
   "graphic":{"preset":"three","model":"rings","surface":"metal","accent":"#58dfdd","turns":-1,"tilt":20}},
  {"op":"insert_clip","shotId":"demo3d","role":"overlay","startFrame":0}
]
```

模型 `model` 支持环面结 `knot`、同心环 `rings`、魔方 `cube` 和晶体 `crystal`。材质 `surface` 支持 `satin`、`metal`、`wire`。`turns` 范围为 −8 到 8，`tilt` 范围为 −90° 到 90°。渲染需要 WebGL 2，编辑器、播放器与导出页按需读取插件内的 Three.js 模块。每页三维实例共用绘制上下文，实例分别持有自己的场景和透明画面。

### 导入本地 GLB 模型

三维片段的「三维取景」支持直接按目标画幅渲染局部特写。镜头倍率 `zoom` 取 0.25–8，`centerX` 和 `centerY` 是相对原画面中心的偏移百分比（−50 到 50，右、下为正）。例如把取景中心 X 设为 10 并放大四倍，原画面宽度 60% 处会落在成片正中。取景不会创建八倍大小的中间画布。

将关键帧目标切回「整个片段」，可为 `camera.zoom`、`camera.centerX`、`camera.centerY`、`model.tilt` 设置动画。GLB 另外支持 `model.yaw` 和 `model.roll`，关键帧允许 ±1440°。朝向与自动旋转的圈数叠加，需要精确指定角度时把 `turns` 设为 0。AI 使用 `set_keyframes` 在片段局部帧记录同名属性。替换为普通素材时保留常规变换和透明度，去除不再适用的三维属性。

通过「＋ 动效 → 导入 GLB 模型…」添加文件，或先用 `motion_project` 的 `import_glb` 登记模型，再用返回的 `sourceId` 插入片段。原文件的数据保存在素材中，同一素材可以上轨多次。AI 查看工程时只返回网格、材质和三角形等摘要。属性面板可以保留原材质或覆盖成缎面、金属、线框，并设置旋转、起始朝向、俯仰和翻滚角。

```json
{"tool":"motion_project","action":"import_glb","file":"radio.glb","name":"收音机"}
```

可在主时间线或子场景的「关键帧目标」里选择模型节点。名称来自 GLB，ID 按原始节点索引生成，例如 `node-2`。AI 可用 `query` 查询 `elements`，按素材 ID 筛选后在对应片段上执行 `set_element_keyframes` 或 `apply_animation_preset`。移动沿节点的局部 X、Y 轴，单位为按模型中心平面折算的工程像素，投影和父级缩放会影响实际屏幕位移。旋转绕节点局部 Z 轴，缩放以导入时的节点原点为中心。子节点继承父节点的变换和透明度。模型自带的矩阵、其他片段和原文件保持不变。

导入器读取 [glTF 2.0 二进制格式](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html) 的自包含子集。单个文件最多 1 MiB，只使用默认场景，须自包含一个二进制缓冲区。支持节点层级与变换、索引或非索引三角网格、顶点法线和颜色、基础色、金属度、粗糙度及自发光。最多 512 个节点、128 组网格和 128 种材质，按实例累计最多 256 个绘制单元和 25 万个三角形。支持稀疏访问器、三角带、三角扇及最多 8 个位置形变目标，可带法线。请先内嵌缓冲与贴图、移除扩展并解压压缩网格。渲染器根据初始网格居中并使用统一的摄影棚光照，运动范围较大的模型需要检查画面边缘。

支持自包含 GLB 关节蒙皮。上限为 32 副骨架，每副 128 个关节，合计 512 个关节引用。每个顶点支持一组 JOINTS_0 与 WEIGHTS_0，最多 4 项有效影响。浮点权重或归一化的无符号 8/16 位整数权重均可。缺失逆绑定矩阵时使用单位矩阵。越界关节、错误矩阵、异常权重与多组影响会在导入时给出错误。参见 [Khronos 蒙皮说明](https://github.khronos.org/glTF-Tutorials/gltfTutorial/gltfTutorial_020_Skins.html)。

在模型的元素列表选择关节，局部偏移叠加在动作片段之后。修改整个人物位置用片段变换，移动肢体使用关节。支持导入已有权重，没有绑定、自动布骨与权重绘制工具。动作可以和形变同时混合。运行 `npm run test:motion-skin` 对照 [Three.js SkinnedMesh](https://threejs.org/docs/pages/SkinnedMesh.html) 的加载结果，检查重复定位、骨架纹理释放与真实 H.264 片段。

贴图放进同一 GLB 的 bufferView，支持静态 PNG、JPEG 和第一套 UV（`TEXCOORD_0`）。基础色和自发光按 sRGB 读取，法线、环境遮蔽、粗糙度、金属度按数据读取，遮蔽用红色通道，粗糙度用绿色通道，金属度用蓝色通道。保留原采样方式和重复、镜像或边缘钳制。最多 16 张图与 16 个纹理，每边不超过 2048 像素，图片合计与按纹理引用合计分别不超过 4,194,304 像素，文件仍限 1 MiB。切换覆盖材质后可以再选原材质恢复贴图。模型检查只返回数量与像素总数。

素材的 `model` 固定为 `glb`。在 `patch.parameters` 中用 `surface: "original"` 保留原材质。设置 `turns: 0` 可固定模型，`yaw` 和 `roll` 各为 −180° 到 180°，`tilt` 为 −90° 到 90°。正式渲染和浏览器预览共用 Three.js 适配器。

#### 模型内置动作

支持 [glTF 节点动画](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#animations) 中的位移、旋转和缩放通道，以及阶梯、线性和三次样条插值。旋转使用四元数。每个文件最多 32 套动作、合计 1,024 条通道和 20 万个采样点。每套动作最多 512 条通道，时间以秒计，上限两小时。导出时为动画节点保留独立的位移、旋转和缩放，避免合成矩阵或使用稀疏访问器。时间输入需要提供与数据一致的最小值和最大值。

在「属性 → 模型内置动作」选择动作或关闭，默认播放第一套。用 `glbTake` 传从 0 开始的序号，-1 表示初始姿势。模型摘要 `geometry.animations` 含序号、名称、秒数和通道数。倍速 `rate` 取 0.1 至 8，`loop`、`reverse` 控制循环与反向。初次导入按第一套动作的时长上轨，换动作后原片段长度保持不变。需要播放更多轮时可延长片段。

在「整个片段」记录 `model.progress` 关键帧，直接指定动画进度百分比。这里的 0 和 100 分别代表动作起点和终点。下例在 30 至 50 帧定格，然后回放部分动作。进度曲线优先于动作的自动倍速、循环与反向。删除所有动作进度点即可恢复。自动动作按素材时间计算，额外的节点关键帧按剪辑时间叠加，可以独立修改。使用 `set_keyframes` 时记得一并保留需要的其他关键帧。

```json
{"op":"set_keyframes","clipId":"flower","keyframes":[
  {"property":"model.progress","frame":0,"value":0,"easing":"easeInOut"},
  {"property":"model.progress","frame":30,"value":85},
  {"property":"model.progress","frame":50,"value":85,"easing":"easeInOut"},
  {"property":"model.progress","frame":80,"value":35}
]}
```

可用 `npm.cmd run test:motion-glb-animation` 比较同一模型在 DrawAI 与 Three.js 自带加载器中的姿势，用 `npm.cmd run test:motion-glb-animation:ui` 检查工作台和 Agent 提案，用 `npm.cmd run test:motion-bloom -- --film --remotion` 复核《花时》的预览、切分和两种渲染方式。

### 导入 Lottie 矢量动画

把播放头移到目标位置，在「＋ 动效」选择「导入 Lottie JSON…」。导入后会创建本地素材并上轨。原始矢量数据保存在工程内，移动原文件不会影响剪辑。属性区可设置循环、反向、倍速、透明背景和统一着色。每个引用的设置独立。导入与插入可以一次撤销。

AI 可以通过 `motion_project` 的 `import_lottie` 操作直接登记工作区内的 JSON。将返回的 `sourceId` 用作 `insert_clip` 的 `shotId`。也可以用 `create_graphic` 的 `graphic.preset = "lottie"` 和 `graphic.animation` 传入动画对象。

```json
{"tool":"motion_project","action":"import_lottie","file":"assets/badge.json","name":"开场徽标"}
```

支持不超过 512 KiB 的自包含二维矢量 JSON，可含形状、纯色、空对象和内嵌预合成。请先将文字转为路径，移除表达式、重复器、外链、图像和音频。使用轻量版 [lottie-web](https://github.com/airbnb/lottie-web) 画到透明画布，按原始帧率和工程播放头定位。`loop` 默认开启，`reverse` 和 `tint` 默认关闭。`rate` 为 0.1 到 8，统一着色使用 `accent`。改变速度保留当前片段的长度。

### 导入 HTML 动画

「＋ 动效 → 导入 HTML 动画…」可以把自包含的 CSS 关键帧片头、角标或字幕卡放到当前播放头。可直接试用 [三秒字卡](../examples/motion/studio-title.html)。导入后可以移走原文件。选中片段即可调整文字、颜色、速度、循环和反向，其他引用保留原文。

- 用单个容器声明 `data-width`、`data-height` 和 `data-duration`，时长以秒计。画面等比居中，默认透明，文字颜色为 `var(--ink)`，强调色为 `var(--accent)`。
- 用 `<style>` 内的 `@keyframes` 定义运动。子元素可声明相对父元素的 `data-start` 和 `data-duration`。CSS 延迟从该元素的起点计算，播放头控制动画时间。默认到末尾停在最后一帧，`loop` 可改成循环。
- 给纯文字元素设置 `data-editable`。标题和副标题沿用 `title`、`subtitle`，其余名称由模板指定，如 `price` 或 `城市`。同名字段一起更新，每个字段最多 200 字符。可用「恢复素材默认值」撤销当前片段的参数覆盖。编辑框只接受文本。
- AI 通过 `motion_project` 的 `import_html` 登记工作区文件，然后用返回的 `sourceId` 插入片段。`update_clip` 的 `patch.parameters` 可以调整上述参数。

```json
{"tool":"motion_project","action":"import_html","file":"examples/motion/studio-title.html","name":"字卡"}
```

单个文件和编译后的场景各限 192 KiB，画布边长最多 8192，最长 600 秒。导入和播放时都检查场景树。接受文字、布局、内联矢量图形、自包含样式和下述可静态读取的时间线。不会执行项目脚本或加载外部资源。

### 在画面里画矢量路径

可直接写内联 `<svg viewBox="0 0 1280 720">`，也可用 SVG 作为带时长和尺寸的根元素。支持分组、几何图形、路径、文字、线性与径向渐变、几何裁剪。渐变和裁剪请在同一场景中定义，通过属性 `fill="url(#sky)"`、`stroke="url(#ink)"` 或 `clip-path="url(#disk)"` 引用唯一 ID。使用 `text` 或 `tspan` 的 `data-editable` 保留可改文案。外链图片、复用节点、脚本、SMIL 和嵌入其他文档均不支持。

在 `path` 上设置 `pathLength="100" stroke-dasharray="100 100"`，从 100 到 0 改变 `strokeDashoffset` 就能依路径长度逐步描画。还可编辑 `strokeWidth`、`fillOpacity` 和 `strokeOpacity`。工作台选择「＋ 动效 → 导入 HTML 动画」，选中片段后在属性栏展开「编辑动画段」。

运行 `npm run test:motion-vectors -- --film --ui` 生成[《暮山》](../examples/motion/ridge.mjs)的独立 HTML 和带立体声配乐的 6 秒影片。样例的静态几何由生成器预先写好，导入和回放都不需要运行生成器。加 `--remotion` 可在已具备兼容运行时的机器上对照 9 帧成像。

### 导入 GSAP 时间线

将 [On air 片头](../examples/motion/on-air.html) 作为 HTML 动画导入。工作台将静态声明转成 6 段数值动画。可修改标题、调速、反播、剪切，也可选「关键帧目标」为表盘等元素叠加位移或旋转。预览和两种导出都按同一源帧求值。原始脚本和库引用不会写入工程。

在「编辑动画段」中选中目标与时段，调整开始、时长、缓动、重复和往返，或直接修改起点和终点。点「应用此段」确认，一次撤销还原整次调整。「恢复此段」只移除所选段的修改。时间从源素材开头算，修改后不会自动移动相邻段，也不会改变其他片段或原素材。

通过 `motion_edit` 查询 `elements`，从返回的 `tweens` 中取得源动画 `index`，每一段都有独立的起止数值。下面的例子将 On air 片头第一段表针旋转的终点改为 95 度。实际操作时使用查询得到的片段 ID 和索引，合并已有 `parameters` 再回写。预设 `set` 只用于指定初值，未列入可编辑动画段。

```json
{"op":"update_clip","clipId":"card","patch":{"parameters":{"tweens":{"0":{"ease":"power2.inOut","to":{"rotation":95}}}}}}
```

```html
<section data-width="960" data-height="540" data-duration="3">
  <h1 data-editable="title">On air.</h1>
</section>
<script type="text/plain">
  const tl = gsap.timeline({paused:true})
  tl.fromTo('h1',{y:120,opacity:0},{y:0,opacity:1,duration:1,ease:'power1.out'},0)
</script>
```

- 支持一个时间线变量、一个声明块、最多 256 段。接受普通 `<script>` 或纯文本声明。可识别本地 `gsap.min.js` 引用及对应 `data-composition-id` 的 `window.__timelines` 登记，导入时不会读取所引用的文件。
- 目标可用标签、`.class` 或 `#id`。类名或标签匹配多个元素时默认同时运动，ID 需要唯一。每个元素会获得独立图层。要错峰可在 `stagger` 中填秒数或 `{amount:.8, from:'center', ease:'sine.out'}`。支持 `each` 或 `amount` 二选一，方向可为 start、end、center、edges。设置组内 ease 会同时改变分布与单个元素的缓动。展开后最多 128 个图层与字段、256 段动画。错峰组支持整组 `repeat`、间隔和往返。每个子动画会记录每轮首尾的等待时间，逐段编辑时保留这两个间隔。
- 用 `fromTo` 明确给出相同的起止属性，或在零秒用 `set` 设初值再用 `to`。终点也可填写 `'+=20'` 或 `'-=5'`。同一属性按时间顺序排列，不能重叠。支持初始等待 `delay`、时长 `duration`、重复 `repeat`（0–100）、间隔 `repeatDelay` 和往返 `yoyo`。时间以秒计。
- 不填位置时从当前时间线末尾追加。可用 `addLabel('turn',1.75)` 声明时间点，再填 `'turn'`、`'turn+=.2'`、`'<.1'`（上一组起点后 0.1 秒）或 `'>-.2'`（上一组终点前 0.2 秒）。导入时换算为可独立编辑的绝对时间。
- 可用 `x`、`y`、`xPercent`、`yPercent`、`rotation`、`rotationX`、`rotationY`、`skewX`、`skewY`、`scale`、`scaleX`、`scaleY` 和 `opacity`。百分比参照目标自身宽高，旋转用度，透视距离可在父层 CSS 指定。缓动支持线性、power1 至 power4、sine、expo、circ、back、elastic 和 bounce 的默认形式及 in、out、inOut。工作台和导入器也支持 `back.out(2.3)`、`elastic.inOut(1.4,0.32)` 和 `steps(8)` 一类的参数。回弹幅度为 0–8，弹性振幅及周期均为 0.05–4，阶梯数为 1–120 的整数。可在「编辑动画段」预览缓动曲线，单次提交后可撤销。变换会占用目标的 transform，原有装饰变换可放到父层。
- 不解析循环语句、函数、插件、动态表达式、外部依赖或自定义载入逻辑。需要这些能力的可信工程可用下文的 HyperFrames 命令离线生成透明视频。

### 给场景内的元素加关键帧

主时间轴和子序列都可以选中 HTML 或结构化 SVG 片段，在右侧「关键帧目标」选择整个片段或其中一个元素。移动播放头，选位置、缩放、旋转或透明度后点「记录」，可逐条调整数值和缓动。也可以选淡入、浮现、滑入、弹出、脉冲或强调。预设从播放头开始，会替换所选元素的原有关键帧。时间轴上的菱形标记合并相同帧号。

HTML 用 `data-layer` 标记可移动的元素或容器，用 `data-label` 提供显示名称。未指定图层名时，文字字段也可直接作为动画目标。同名元素共用一份关键帧。图层和字段名称以字母、汉字或下划线开头，可包含数字、句点和短横线，长度上限为 64 个字符，合计最多 128 个不同名称。

```html
<div data-width="960" data-height="540" data-duration="3">
  <div data-layer="offer" data-label="报价卡" style="padding:100px;font-size:72px">
    ¥ <span data-editable="price" data-label="价格">129</span>
  </div>
</div>
```

AI 用 `motion_edit` 查询 `select: "elements"` 获取目标，再用以下操作更新。传入 `parameters` 会替换该片段的整组参数，保留其他覆盖项时请一并传入。子序列使用 `edit_sequence` 包裹操作。

```json
[
  {"op":"update_clip","clipId":"card","patch":{"parameters":{"texts":{"price":"88"}}}},
  {"op":"apply_animation_preset","clipId":"card","elementId":"offer","preset":"rise_in","durationFrames":12},
  {"op":"set_element_keyframes","clipId":"card","elementId":"price","keyframes":[
    {"frame":8,"property":"transform.x","value":24,"easing":"easeOut"},
    {"frame":17,"property":"transform.x","value":0}
  ]}
]
```

### 自定义运动曲线

在两个关键帧中选前一个，将缓动改成「贝塞尔」。横轴表示经过的时间，纵轴表示已完成的进度。选「快起」「平滑」「慢起」后可以直接拖动两端的控制柄，也可以输入四个坐标。拖动中按 Esc 取消，松手确认，一次撤销即可恢复。转场也有相同的曲线，需点「添加转场」或「更新转场」生效。

`motion_edit` 可给关键帧、元素动画、动画预设和转场传入 `"easing":"cubic-bezier(0.16,0.78,0.32,1)"`，与 HTML 动画共用曲线。工程要求四个坐标均为 0 到 1 之间的小数或整数，含两端。这样透明度、缩放和镜头倍率都在设定范围内。保留 `linear`、`step`、`easeIn`、`easeOut`、`easeInOut` 原有语义。

分割、裁边和在曲线中补录当前值时，原有的阶梯、缓入、缓出、缓入缓出及贝塞尔轨迹会保留。跨过切点的非线性区间会在关键帧上保存 `easingRange`，例如 `[0.4,1]` 表示沿用原曲线的后六成。用 `motion_edit` 查询后批量回写时请保留该字段。在属性区更换缓动会从完整新曲线开始。

元素关键帧用片段局部帧号、素材像素和角度。分割后右半段的关键帧从 0 重新计时，CSS 动画继续使用素材时间。HTML 元素的位移、旋转和缩放使用 CSS 独立变换属性，可与模板的 `transform` 叠加。被关键帧接管的属性优先于模板里的同名样式，清除后恢复。替换为其他动态图形素材时清除原有字段和元素动画。

## 预览与导出

| 入口 | 执行方式 | 使用范围 |
| --- | --- | --- |
| 兼容预览（默认） | Remotion Player | 含 TSX、嵌套、字幕、转场、效果的工程 |
| 混合预览 | DrawAI 时钟、浏览器视频解码、WebGL 2、DOM、Web Audio | 多轨媒体、字幕、叠化、遮罩和程序化场景可在同一画面中播放 |
| 缓存本段 | 预渲染播放头所在的 3 秒区间 | 重复检查复杂镜头。字幕和独立音轨仍由播放器实时处理 |
| 自动（优先 DrawAI） | 先判断独立合成，再判断整片直剪，最后使用 Remotion | 不确定工程能走哪个引擎时使用 |
| 标准渲染（已安装视频运行时时默认） | Remotion 和 FFmpeg | 正式合成、抽帧检查、样片 |
| DrawAI 合成 | 本机 Chrome 或 Edge 逐帧合成，FFmpeg 编码 | 常规视频、图片、动态图形、字幕、多轨特效、透明 WebM，支持样片和抽帧 |
| 优先直剪 | FFmpeg 解码、拼接、重新编码 | 1 到 24 段连续无空隙的主轨视频，保留视频原声 |
| 导出剪映草稿 | 保留可表达的轨道，复杂片段先渲染 | TSX、动态图形与子序列转为视频。跨轨混合会将画面合成一轨，保留独立声音和字幕 |

预览引擎选「混合预览」后，右侧显示当前画面实际使用的引擎组合。浏览器会记住上次选择。视频运行时已安装且没有偏好时先使用兼容预览。

**未安装 Remotion 时**，插件附带的编辑器直接使用 DrawAI 媒体播放器，默认选择「混合预览」和「DrawAI 合成」。可以打开空工程、剪辑、播放、编辑子序列和保存。支持的媒体可以独立预渲染、截帧和导出。遇到需要兼容播放器的图层，会在对应位置显示提示。用 `motion_setup` 的 `prepare` 安装视频运行时后，重新打开工作台即可使用兼容路径。FFmpeg 和内置字体包分别按功能需要准备。

- 普通视频、位图和两段普通媒体的叠化由 WebGL 2 绘制。连续贴图按轨道顺序合并，遇到 DOM 图层或主轨隔离边界就分组。最多同时使用四个 GPU 组，其余用 DOM 显示。浏览器负责解码。
- 字幕在最上层显示。视频、图片和画布纹理可以直接在 WebGL 2 内裁剪、套圆形、椭圆或圆角蒙版，应用黑白、怀旧、高对比或鲜艳效果，并在工程坐标中执行四向划像。模糊及叠加轨的特殊混合模式转到 DOM。子序列按各自的局部帧播放，内层使用 DOM 与 Canvas 2D 隔离图层。颜色插值转场会混合页面背景及模板引用的主题色，例如 `var(--drawai-style-accent)`。React 场景及涉及它的颜色插值转场在对应区域挂载 Remotion 播放器。预渲染缓存只在覆盖的区间内替代画面。
- DrawAI 导出的结构化 SVG 用独立 DOM 树显示，在时间轴上可用 `set_element_keyframes` 和 `apply_animation_preset` 动画化单个节点。两张相邻的图可以用 `shared_element` 配对已登记边界的节点。节点单独移动和叠化，其它图形仍留在原图层。独立合成支持自包含的画布图元、文字、渐变、标记和内嵌的 PNG、JPEG、WebP。不支持外部引用、脚本、嵌入网页和自带播放时钟的 SVG 动画。
- 播放时优先使用正在运行的音频时钟，其余时间使用单调时钟。拖动与暂停按工程帧定位。没有 WebGL 2 或 GPU 上下文丢失时保留解码器和播放位置，改用 DOM 与 Canvas 2D。浏览器解码等无法继续的错误会切回兼容预览并显示原因。
- 混合预览按工程时间提前一秒准备最多 8 个即将进入的音频片段。10 秒以内的片段可使用 Web Audio 预解码，在同一音频时钟上安排开始、停止、循环、淡入淡出和避让。暂停、跳转或修改时间轴会撤销旧的发声安排。连续播放时，视频和流式音频会在原速度的 ±4% 内微调以接近时钟。暂停定位与正式导出保留指定速度和源帧。
- 均衡档下，每个播放器的短音频缓存最多 24 项、16 MiB 已解码样本和 4 个同时加载任务。单文件超过 2 MiB、解码时长超过 12 秒、未提供长度或预解码失败时改用浏览器音频元素。此预算不含已交给音频设备的节点、流式素材和浏览器内部缓冲。
- 在混合预览中，若浏览器仍报告音频运行但采样时钟连续 65 毫秒没有推进，播放器会保留已经排好的短音效，暂停独立视频与流式音频。音频时钟恢复后重新定位画面。「预览资源」显示这类等待的次数。明确切换为暂停状态的音频上下文沿用系统时钟接续逻辑。
- 兼容预览与标准渲染仍使用 Remotion。混合预览的 TSX 场景也依赖 Remotion，导出继续使用原素材。不同浏览器的颜色管理、代理素材和实时解码可能影响预览，交付前用正式渲染抽帧核对。

大视频优先使用 960×540 范围内的代理，关键帧间隔上限为 15 帧。新版代理在缩放时转换为 BT.709 并写入色彩标记。打开含代理视频的工程，在混合预览里可以切换「代理跳帧方式」。这个选择只影响暂停和拖动，不改变连续播放、原声和交付规格。

| 模式 | 定位新画面 | 重复查看 |
| --- | --- | --- |
| 自动（默认） | 浏览器视频元素 | 复用已解码画面 |
| WebCodecs | 按需加载 [Mediabunny](https://mediabunny.dev/guide/media-sinks) 读取 MP4 代理的目标帧。解码失败或超时会改用视频元素 | 复用已解码画面 |
| 不缓存 | 浏览器视频元素 | 每次按源时间定位 |

点击预览区的引擎名称打开「预览资源」。暂停后可以切换预算档，选择保存在当前浏览器、当前站点，切换时重建预览缓存并保留播放头。主合成和嵌套图层在同一个播放器内共享预算。另开的子序列播放器有独立预算。正式导出不使用这个设置。

| 档位 | 代理帧与音频合计 | 其中短音频 | 代理帧数 | WebCodecs 读取器 | 合成纹理估算 | GPU 分组 |
|---|---:|---:|---:|---:|---:|---:|
| 节省 | 24 MiB | 8 MiB | 16 | 2 | 64 MiB | 2 |
| 均衡（默认） | 48 MiB | 16 MiB | 32 | 4 | 128 MiB | 4 |
| 扩展 | 96 MiB | 32 MiB | 64 | 6 | 256 MiB | 4 |

均衡和扩展档在主预览播放时各提前准备下一段视频和下一个三维场景，窗口为一秒。隐藏模型的首帧不进入当前合成。每个场景退场时释放模型，播放期间相邻三维场景可共用一个渲染器和环境光照。空闲最长保留 90 秒，暂停、手动释放缓存和关闭播放器都会结束这段保留期。节省档、暂停拖动及正式输出按需装载模型。

面板显示缓存命中次数、读取器数、等待解码的音频及使用中的缓存。「释放空闲缓存」关闭空闲读取器，保留正在绘制的帧和已安排播放的声音。空间不足时优先淘汰较久未使用的缓存。合成器按源纹理与输出画布每像素 4 字节估算，超出预算时将整组移交 DOM，保持叠放次序。估算不含驱动、三维场景和浏览器的额外开销。

每个读取器的压缩数据缓存上限为 4 MiB，独立于上表。解码结果按代理地址和源时间复用，按 4 字节每像素估算。每个文件只处理一个在途解码请求，拖动后只保留每个片段最后指定的目标，开始播放时释放读取器。关闭播放器时释放缓存帧。

「缓存本段」可把复杂合成预先写成小段视频。缓存前先保存工程。绿色区段表示缓存已启用，修改有关片段、转场或场景后会失效。工作台最多保留 64 个启用区段。「停用缓存」只取消使用，磁盘文件保留供复用。关闭工程后可在 `.out/workbench/preview-media/videos/` 识别 `range-*.mp4` 分段文件。导出始终读取工程素材和场景。

在「预览资源 → 工程磁盘缓存」点击「检查用量」，可以分开查看视频代理、预览图和预渲染分段。选择目标用量后，先检查预计数量与大小，再点「清理旧缓存 → 确认清理」。默认目标为 1 GiB，可改成 256 MiB、4 GiB 或全部可清理项。检查和清理均限当前工程的预览目录，不改工程版本。打开工程、切换资源档位和关闭窗口不会自动删除磁盘预览。

工作台根据修改时间，优先清理超过 24 小时的较早文件。当前素材派生的预览、同一服务中活跃窗口使用过的预览、临时文件、链接、未识别的名称和成片会保留，因此实际用量可能超过目标。确认前如果入选文件或其引用发生变化，请重新检查。只读画布可以查看用量。运行 `node tools/check-motion-storage.mjs` 验证检查清单与路径范围，运行 `npm run test:motion-workbench` 验证跨窗口保护与只读行为。

### 给一个片段调色

选中片段，展开右侧「调色」。可调亮度、对比度、饱和度和色相，点击「重置调色」会保留裁剪、蒙版和预设效果。调整只作用于这个片段。混合预览与 DrawAI 合成优先用着色器计算，DOM 和兼容渲染按相同顺序使用 CSS 滤镜。先应用画面效果，再依次执行四个调色参数。

AI 在 `update_clip` 的 `patch.appearance` 内传 `grade`。亮度和对比度为 0–200，饱和度为 0–300，三者的默认值都是 100。色相范围为 −180 至 180 度，默认值为 0。书写时均用数字。`appearance` 按整体替换，如要保留蒙版或效果请带上原字段。

```json
{"op":"update_clip","clipId":"intro","patch":{"appearance":{"mask":"rounded","grade":{"brightness":105,"contrast":110,"saturation":86,"hue":-12}}}}
```

### AI 检查与抽帧

先检查工程结构，再查看实际画面。已保存的工程可在只读会话使用第一条命令。以下示例按行分别调用。

```json
{"tool":"motion_project","action":"inspect","path":"Motion.drawai"}
{"tool":"motion_preview","backend":"auto","sampling":"auto","path":"Motion.drawai"}
{"tool":"motion_render","action":"start","backend":"auto","path":"Motion.drawai"}
```

- `inspect` 只读取当前工程和运行时状态。返回工程版本、可见片段数、引擎种类、嵌套深度、字体需求、预览与整片的自动选路及回退原因。不会创建工程、执行场景、加载素材或检测具体文件能否解码。`runtimeReady` 只表示 Remotion 视频运行时状态。
- `motion_preview` 的 `samples` 标出选帧原因、片段 ID 和子序列路径。默认对简单主轨取每段 60% 处，对多轨、长工程和嵌套工程分散选择最多 9 帧，纳入转场、字幕及关键帧。`sampling:"main"` 固定使用前 6 个主轨片段，`sampling:"timeline"` 按全片选帧，指定 `frames` 会覆盖自动选择。拼图按帧数排版，也可指定 `cols`。
- `backend:"auto"` 按工程结构优先使用 DrawAI。无法独立渲染时，符合直剪条件的完整成片使用 FFmpeg，其他情况使用 Remotion。工具省略 `backend` 且已安装视频运行时会沿用标准渲染，未安装时采用自动模式。需要对照预览和输出时，两次显式传相同的 `backend`，核对实际返回的引擎和工程版本。
- 结构检查无法判断实际效果。交付前检查拼图、片段边界和成片音画，必要时指定帧号与 `crop` 查看 1:1 局部。

### 帧锚点

在 DSH 或独立 Studio 的剪辑工作台保存修改，停在目标帧，打开「更多 → 复制帧锚点」。多个片段重叠时，核对目标轨道和片段。可选中一个可动画元素，也可关联当前字幕。复制失败时，手动复制已选中的文本。

`frameRef` 记录工程、版本、片段、可选的元素和字幕，以及从 0 开始的全片帧号和片段内帧号。片段包含起点，不含终点。例如片段从第 40 帧开始，全片第 64 帧对应片段内第 24 帧。查询使用全片帧号，写关键帧使用片段内帧号。导出帧率不影响锚点。

在 DSH 中把复制的对象或 JSON 字符串作为 `frameRef` 传给 `motion_edit`。以下示例中的 `ref` 代表复制的完整内容。

```js
// 查看目标帧已有的关键帧
{ action: "query", frameRef: ref, select: "keyframes" }

// 试运行。确认后去掉 dryRun 提交
{ action: "apply", frameRef: ref, keyframe: { property: "opacity", value: 0.8 }, dryRun: true }
```

- 查询默认返回片段，可选 `clips`、`tracks`、`assets` 或 `keyframes`。查询 `elements` 需选择元素，查询 `subtitles` 需选择字幕，`audio` 还需要字幕关联音频。
- 修改只接收属性 `property`、数值 `value` 和可选缓动 `easing`。有元素时修改元素关键帧，否则修改片段关键帧。关联字幕只用于定位，字幕文本和声音保持原样。
- 不要同时传 `ids`、`range` 或 `operations`。可省略 `baseRevision`，若传入须与锚点版本一致。提交后使用返回的新 `frameRef`。其他人已修改工程时，请重新加载并复制锚点。

Studio 的连接权限和工具见[用帧锚点指定位置](studio-preview.md#用帧锚点指定位置)。

### 导出规格

在 DSH 插件或独立 Studio 的剪辑工作台选择「更多 → 导出规格」。默认跟随工程的尺寸和帧率。横向预设有 1080p、4K、8K，帧率预设有 30、60、120 fps。画面比例不同时等比缩放并留黑边。更高的导出帧率会重复帧，较低的帧率会抽帧。没有运动插值。时长按最接近的整帧取整，样片至少保留一帧。

`motion_project create` 的 `render` 和以下 `motion_edit apply` 操作保存工程的导出默认值。修改导出规格时保留原时间轴、字幕、关键帧和音轨。样片的范围仍以工程帧号表示，抽帧预览、图层和代理保留工程规格。

```json
{"op":"set_render_settings","render":{"width":3840,"height":2160,"fps":60,"codec":"h265","pixelFormat":"yuv420p10le"}}
{"op":"set_render_settings","render":{"width":null,"height":null,"fps":null}}
```

`motion_render start` 的 `render` 仅覆盖本次导出。同名顶层参数 `scale`、`samples`、`shutter` 和 `sampleCaptions` 优先。导出宽高需要成对设置并使用偶数。切换编码器时，未指定的 CRF 会重置为新编码器的默认值。

```json
{"tool":"motion_render","action":"start","render":{"fps":120,"codec":"av1","crf":40,"pixelFormat":"yuv420p"}}
```

输出采用 BT.709。10 位表示成片编码位深，无法还原源素材缺失的色彩。部分播放器无法硬解 H.264 High 10。FFmpeg 缺少指定编码器或位深时会提示更换组合。8K、AV1 和多重采样开销较大，建议先导出几帧样片。DrawAI 时间多采样的单帧画幅上限为 16M 像素，8K 请用单次采样。

### 使用 DrawAI 独立合成

在工作台顶部打开「更多」，将成片导出引擎设为「DrawAI 合成」，然后点「导出成片」。工具调用也支持指定同一引擎。

```json
{"tool":"motion_preview","backend":"drawai","frames":[0,12,23]}
{"tool":"motion_render","action":"start","backend":"drawai","range":[0,23]}
{"tool":"motion_render","action":"start","backend":"drawai"}
{"tool":"motion_render","action":"start","backend":"drawai","scale":2}
```

- 帧号从 0 开始，样片区间包含两端。抽帧和成片共用渲染图、图层顺序、字幕、逐词高亮和效果。音频沿用源片裁入点、变速、淡入淡出、循环和旁白避让。独立音轨的整片响度归一沿用 `audioMix.normalize` 设置。
- 支持浏览器可解码的 MP4、M4V、WebM、PNG、JPEG、GIF、WebP、AVIF、内置动态图形、独立静态 SVG、结构化 SVG 及其嵌套子序列，支持叠化、擦除、颜色插值和共享元素转场。成片使用偶数宽高、1 或 2 倍空间采样、H.264 / H.265 / AV1、8 或 10 位 4:2:0、BT.709 和 44.1 或 48 kHz。TSX 场景、缺少元素登记的共享转场或其他输出规格会在开始前切换到标准渲染并提示原因。浏览器无法解码具体文件时会报错，可以改选标准渲染。
- 成片引擎里选择「DrawAI 精细 2×」或给 `motion_render` 传 `scale: 2`，可对整片或样片做空间超采样。保持工程坐标不变，DOM、SVG、字幕、三维场景和图形在两倍宽高绘制，FFmpeg 用 Lanczos 缩回原尺寸。预览和单帧截取保持原尺寸。渲染过程的 QA 样图和海报保留高分辨率。每帧处理的像素约为原来的四倍，显存紧张时可选普通合成。低分辨率的原始视频和位图不会增加细节。
- 未登记元素的静态 SVG 以独立图片保留固有比例，适合图标、标志和矢量背景。独立导出支持基本形状、路径、渐变、片内引用和简单静态样式。脚本、外部引用、SMIL、CSS 动画和部分内嵌图片会在读取时提示不支持。要编辑节点或使用共享元素转场，请使用结构化画布 SVG。
- GIF、WebP 和 AVIF 通过 [WebCodecs ImageDecoder](https://www.w3.org/TR/webcodecs/#imagedecoder-interface) 定位。请用支持相应格式的 Chromium 内核浏览器，通过本机地址或 HTTPS 打开。动图采用原始帧时长和循环次数，有限循环结束后停在末帧。首次跳到远处会先读取此前各帧时长。每个可见实例保留一个画布，原文件与解码器内部内存未计入代理帧缓存预算。
- 这条输出路径需要本机 Chrome 或 Edge、FFmpeg。有字幕、动态图形或结构化 SVG 时还需要 DrawAI 字体包。可通过 `DRAWAI_CHROME_PATH` 指定浏览器。受支持的截帧和成片不加载 Remotion 运行时，不生成项目 JSX。工作台编辑器和独立播放器随插件构建，打开工程时可以直接使用。
- DrawAI 在独立临时浏览器目录中打开本地合成页。每次只提供本次使用的模块和素材。截图通过管道送入编码器。临时磁盘需要容纳未交付的 MP4、混音及当前解码音轨。48 kHz 双声道浮点音频每条每分钟约 23 MB。成功后替换目标，取消或失败时清理临时文件。

「优先直剪」仅用于完整成片，要求 H.264、BT.709、YUV 4:2:0、偶数宽高、1 倍输出。支持 MP4、MOV、MKV 和 WebM 输入。叠加、变换、变速、独立音轨、字幕、转场或其他不支持的规格自动回退标准渲染。可通过 `motion_render` 的 `backend` 指定 `ffmpeg` 或 `remotion`。

## 增加代码动画

**帧驱动场景**沿用 `scene-*.tsx`。组件可使用 `useCurrentFrame()`，并通过 `parameters` 接收每个片段独立的 JSON 参数。可以在同一套 React 场景中使用 SVG、Canvas 或 Three.js。

**离线动画**先生成 MP4 或透明 WebM，再由工作台作为视频进行剪辑。HyperFrames、Blender、Manim、Python 是可选外部环境。只在本地对可信工程显式运行命令。打开时间轴、试播和导出不会自动运行外部脚本。

在仓库根目录执行以下任一命令。`--project` 指向已有 `timeline.json` 的视频工程目录。入口与依赖文件相对该目录解析。

```powershell
npm run motion:generate -- --project D:\film --engine blender --input scenes\intro.blend --id intro
npm run motion:generate -- --project D:\film --engine manim --input scenes\chart.py --scene Chart --id chart
npm run motion:generate -- --project D:\film --engine python --input scenes\plot.py --dependency data.csv --id plot
```

- [Blender](https://docs.blender.org/manual/en/dev/advanced/command_line/arguments.html) 默认使用 `blender`。也可用 `--bpy --executable <Python路径>` 调用装有 bpy 的 Python。按工程帧率换算场景时间，逐帧生成 RGB 图片并编码。此入口不保留透明通道和 Blender 内部配乐。
- [Manim Community](https://docs.manim.community/en/stable/guides/configuration.html) 使用 `--scene` 指定场景类名。可用 `--executable` 指定 `manim` 的路径。
- 自定义 Python 脚本接收 `--width`、`--height`、`--fps` 和 `--output`，需写出可解码的 MP4。可用它包装其他本地生成工具。
- 用重复的 `--dependency` 列出外部资源。缓存依据入口、依赖内容、引擎、场景、分辨率和帧率判断。更新工具版本或未声明的资源后可加 `--force`。固定 `--id` 可以在重生成时沿用时间线引用。不指定时，内容变化将创建新的素材 ID。工程在生成期间被编辑会触发版本冲突保护。

### 使用 HyperFrames 制作透明叠层

工作台不捆绑 GSAP。需要使用 GSAP 时，请根据 [GSAP 标准许可](https://gsap.com/community/standard-license/) 核对适用范围，尤其是可视化动画编辑工具的使用条件。

在可信工程的 `scenes\title\index.html` 编写 HyperFrames 合成，根元素和页面都用透明背景。若依赖 GSAP，将本地脚本放在同一目录，或用 `--dependency` 补齐额外文件。建议场景与工程使用相同的宽高。以下命令在独立目录安装已验证的版本，需 Node.js 22 或更新版本、Chrome 或 Edge、FFmpeg 和 ffprobe。已有安装可直接指定入口。

```powershell
$hf = Join-Path $HOME '.drawai-hyperframes'
npm install --prefix $hf --ignore-scripts --save-exact hyperframes@0.9.7 gsap@3.15.0
$env:DRAWAI_HYPERFRAMES_CLI = Join-Path $hf 'node_modules/hyperframes/bin/hyperframes.mjs'
$env:HYPERFRAMES_BROWSER_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run motion:generate -- --project D:\film --engine hyperframes --input scenes/title/index.html --id title --transparent
```

回到素材库，选择 `title` 加到叠加轨。再次编辑 HTML 后，用相同的 ID 重跑生成命令即可保留时间轴的引用。未加 `--transparent` 时生成普通 MP4。透明 WebM 跳过不支持透明通道的代理和直剪，正式渲染按透明视频取帧。剪映对透明视频的支持取决于客户端。

生成命令在临时目录里复制入口和工程内的本地依赖。它跟踪 HTML 的 `src`、`poster`、`data-composition-src` 与 `link href`，包含嵌套 HTML。CSS 中的 `url()`、动态导入和由 JavaScript 选择的文件需逐个加 `--dependency`，路径相对工程根目录。远程资源不会被纳入内容校验，建议使用本地资源。外部工具只接受命令行或环境变量里指定的可执行文件。生成副本不能隔离不可信代码。

运行 `npm run test:motion-hyperframes` 可以实测 GSAP 动画生成、缓存命中、透明叠加和正式抽帧。测试通过上述环境变量查找工具，另装 GSAP 时可设置 `DRAWAI_GSAP_PATH` 指向 `gsap.min.js`。

## AI 排布命令

以下数组可以传给 `motion_edit` 的 `apply` 操作，使用工程中实际存在的素材 ID 和当前版本。先按顺序追加两个镜头，再将其存成可复用的片头，最后只修改子序列中的图表参数。

```json
[
  { "op": "arrange_sources", "shotIds": ["intro", "chartScene"], "idPrefix": "opening" },
  { "op": "capture_sequence", "sourceId": "opening-seq", "clipIds": ["opening-0", "opening-1"], "name": "片头" },
  { "op": "edit_sequence", "sourceId": "opening-seq", "operations": [
    { "op": "update_clip", "clipId": "opening-1", "patch": { "parameters": { "title": "季度趋势" } } }
  ] }
]
```

这里的 `chartScene` 是已登记并读取 `parameters.title` 的 TSX 场景。使用 `insert_clip` 或 `replace_clip_asset` 引用 `opening-seq` 后，`edit_sequence` 的修改会出现在所有引用位置。

工作台里可以在子序列素材卡点「编辑」，也可以选中时间轴片段，在属性区点「编辑子序列」。在局部时间轴选择片段，使用「画面编辑」移动、缩放或旋转画面，或在右侧设置变换、蒙版、关键帧、转场和片段长度。可以分割、替换、删除或加入新素材。双击嵌套片段或点「进入下一级」继续编辑，顶部路径返回上一层。

进入子序列会暂停主合成。各层分别保留播放头，撤销与重做使用整个工程的历史。「返回主合成」保留未保存修改，「保存工程」保存当前整个工程。子序列是共享素材，修改会同步影响所有引用。

## 用同一份工程试做成片

### 收音机产品样片

在仓库根目录执行 `npm run demo:motion-radio`，或加 `-- --stills` 只渲染九张图。程序在 `.tmp/drawai-radio-*` 生成 12 秒产品片、`Motion.drawai`、`.drawai-motion`、`radio.glb`、三份 HTML、SVG 和本地合成的音乐音效。将该文件夹用作工作区，打开画布进入剪辑工作台。独立导出使用支持 WebGL 2 的 Chrome 或 Edge、FFmpeg 及 DrawAI 字体资源。

| 工程帧 | 观察内容 | 怎么改 |
|---|---|---|
| 0–71 | 开场产品和标题 | 在 HTML 片段里编辑品名、系列和副标题 |
| 72–143 | 表盘特写 | 在三维片段的关键帧目标中选择调谐指针 `node-99` 或调频旋钮 `node-138` |
| 144–215 | 扬声器和 29 个频带 | 单独调整频谱图层的位置、颜色、倍速或透明度 |
| 216–287 | 拉回全景和尾标 | 选择整个三维片段修改取景中心、倍率和朝向 |

生成脚本从指针曲线计算读数，从音乐采样提取频谱，随后将二者存为按工程时间播放的 HTML 动画。在工作台替换音乐或修改指针后，需要另行更新频谱和读数。特写中机身延伸至画面边缘，自动帧检会提示复核安全区。

### 三维与 HTML 合成样片

在仓库根目录执行 `npm run demo:motion-studio` 会生成另一份 12 秒、1280 × 720、24 fps 的工程。需要支持 WebGL 2 的浏览器、FFmpeg 及字体素材包。追加 `-- --stills` 可以只生成九个检查帧。工作区位于 `.tmp/drawai-studio-*`，以它为根打开 `Motion.drawai`，进入剪辑工作台并选择「混合预览」。

三个章节使用同一份可编辑的 HTML 字卡、Lottie 刻度和 Three.js 模型。第 32、106、182 帧分别显示立方阵、环面结和同心环。第 257 帧同一模型的三个引用同时可见。每个片段可以单独编辑，SVG 控制光晕、阴影和进度。工作区内的 `studio-title.html` 和 `studio-dial.json` 也可单独导入其他工程。

### 粒子与透明叠层样片

在仓库根目录运行 `npm run demo:motion-drawai`。需要 Chrome 或 Edge、FFmpeg 和字体包。脚本在 `.tmp/drawai-form-study-*` 创建独立工程，打印工程目录和成片路径。默认流程无需 Remotion 或 HyperFrames。

工程时长 12 秒，1280 × 720，24 fps。六条画面轨组合 SVG 背景、节点动画、三维粒子、标题与刻度。音乐和三个转场音效由脚本在本地合成。

将打印的 `Workspace` 目录作为工作区根目录，打开其中的 `Motion.drawai`，再打开剪辑工作台。画布上的四张卡片是分镜说明，时间轴中的片段可以调整配色、动画时机和混音。复制时请一起保留同级的 `.drawai-motion` 文件夹。

- 只检查九个关键位置可运行 `npm run demo:motion-drawai -- --stills`。PNG 位于工程的 `.out/qa/`。
- 若要对照透明动画层，安装 HyperFrames CLI 和 GSAP 后运行 `npm run demo:motion-drawai -- --hyperframes`。可用 `DRAWAI_HYPERFRAMES_CLI` 指向本地 CLI 入口，`DRAWAI_GSAP_PATH` 指向 `gsap.min.js`。此模式将刻度替换为独立反转的 GSAP 外圈和卫星，先生成透明 WebM，再由 DrawAI 合成整片。两种模式会创建不同的工程。

## 实现与验证

### 对照 HyperFrames 的运动位置

按上文配置本地 HyperFrames 和 GSAP 后，运行 `npm run bench:motion-hyperframes`。测试在 `.tmp/drawai-compare-*` 创建两个版本的片头。它们共享 HTML 结构、版式、字体文件和运动曲线。DrawAI 使用 CSS 关键帧，HyperFrames 用 GSAP 时间线，输出均为 960 × 540、24 fps、3 秒 H.264。

程序解码两份成片的每一帧并生成 `comparison.json`。其中 `markerPixelError` 是色块中心相对设计位置的绝对像素误差，`rgbMAE` 是全画面、标题区和表盘区的逐通道平均绝对误差，每通道范围为 0–255。验收要求每份成片有 72 帧，每帧定位误差小于 1 像素，全画面误差小于 4，标题和表盘各小于 7。测量包含压缩、色度采样和字体栅格化差异。该例只覆盖一组确定性排版、旋转、缩放、位移与透明度动画。

加 `-- --import-gsap` 后，DrawAI 直接转换供 HyperFrames 使用的相同 6 段声明，HyperFrames 执行 GSAP，双方仍分别加载相同字体。运行 `npm run test:motion-html -- --timeline` 验证分割、嵌套、时间位置、倒序定位、双预览与两种导出。

加 `-- --refraction` 对照[折光](../examples/motion/refraction.html)的 96 帧。该片头把 17 个光圈、光源、标题、轨道等展开为 43 段，涵盖时间标签、群组错峰、轴向翻转、相对位置和带停顿的往返。运行 `npm run test:motion-tweens -- --ui` 验证只修改第 9 个光圈与光源，撤销重做后用另一工作区重开。设置 `DRAWAI_GSAP_PATH` 后加 `--reference`，可独立对照每种缓动及多组乱序采样值。

时间轴在装入或替换合成计划时建立区间索引。跳到任意帧时，只处理当前生效的片段、缓存、字幕和独立音轨。旁白避让查找包含两端的音量渐变。重叠字幕保持原有层序，重叠的缓存沿用原来先匹配的条目。导出时忽略预览缓存。

用 `npm run bench:motion-timeline` 对照顺序扫描和索引查询。用例模拟 30 fps、2 小时的时间轴，包含 7,201 个画面片段、10,800 条字幕和 9,001 个音频片段。为检查重叠优先级，测试直接传入 2,400 个缓存区间，超过工作台实际启用的 64 段上限。时间统计分开列出建立索引、4,096 次随机查询的耗时。查询仅统计字幕、音轨、避让和缓存定位，不含已经有索引的画面查找、媒体解码、绘制或界面更新。

- [timeline-ops.js](../src/motion/timeline-ops.js) 的 `compileTimeline` 生成共享合成计划。[render-graph.js](../src/motion/render-graph.js) 按帧查找可见图层、转场两端、关键帧和下一段待解码视频。时间范围采用左闭右开区间，源帧由裁入点加局部帧乘倍速得到。
- [playback.js](../src/motion/playback.js) 合并同一刷新周期的拖动请求，松手再请求最终帧。[transport-clock.js](../src/motion/core/transport-clock.js) 维护工程位置和循环。[engine-registry.js](../src/motion/core/engine-registry.js) 按片段实例管理资源。[composition-planner.js](../src/motion/compositor/composition-planner.js) 选择可见画面与合成组。[audio-plan.js](../src/motion/audio-plan.js) 为两种预览提供一致的增益、淡入淡出和旁白避让规则。
- `npm run test:motion-hybrid` 使用本机 Chrome 或 Edge，检查多轨前后遮挡、TSX 局部帧、逐字字幕、叠化、效果切换、GPU 中断、引擎切换和释放。它还会抽取五个正式渲染帧，用相同的颜色断言核对预览。需要视频运行时、FFmpeg 和素材包。
- `npm run test:motion-drawai` 将视频运行时指向不存在的目录，使用合成测试素材验证 48 fps 半速定位、中文逐词字幕、蒙版与效果、拼图、成片、样片、音频频率、取消和清理。测试需要本机 Chrome 或 Edge、FFmpeg 和字体包。
- `npm run test:motion-sequences` 对同一子序列同时使用两种裁入点，检查两层嵌套的局部帧、原声起止、重叠音量、工作台预览和 DrawAI 导出的对应像素。
- `npm run test:motion-sequence-editor` 在真实浏览器中操作工作台，检查同名片段隔离、局部关键帧、命令保存与磁盘读回、分割、撤销重做、分层返回和播放器释放。该测试也会实际拖动贝塞尔控制柄，检查撤销、重做、保存并对照浏览器动画时序。
- `npm run test:motion-standalone` 将视频运行时指向空目录，检查预编译工作台、独立预览、缓存复用和成片。浏览器测试驱动使用仓库的开发依赖。
- `npm run test:motion-playback` 以四条不同颜色与裁入点的代理视频、逐秒字幕和 24 毫秒提示音检查实际播放。测试通过 Web Audio 分析器观察混音信号，再检查播放中跳转、暂停和恢复。测试还会模拟音频设备的采样时钟停住 1.3 秒，确认四路视频冻结、时钟恢复、下一声提示音及四路视频重定位。加 `-- --bundle` 可测装有视频运行时的混合播放器。
- `npm run bench:motion-sources` 用 100 个不同的 320×180 H.264 文件、20 个 Three.js 场景组成 30 分钟工程。逐个跳到片段的不同时间，读回截图中的媒体编号与时间标记，检查切点预加载、快速改目标及关闭后的资源释放。加 `-- --bundle` 可验证包含兼容运行时的混合播放器。`captureP95Ms` 含等待浏览器提交画面、额外一帧与截图的时间。该模式不连续播放整片。
- `npm run bench:motion-sources -- --continuous` 连播同样时长的 1080p、24 fps 时间轴，换用 100 段 960×540 运动图案。每段在首次提交及约四分之一、四分之三处读回 WebGL 画布，核对视频编号、时间标记和叠加模型。首段从第一个非零帧起算。测试记录提交帧数、切点间隔、视频实例及 WebGL 上下文峰值，独立统计视频，不含音轨。可加 `--smoke` 缩短到 6 段、24 秒。报告保存在 `.tmp/source-playback-*.json`。
- `npm run bench:motion-endurance` 使用连续时间戳的四个 960×540 文件，默认实播 1 小时。素材图案每 10 秒重复，工程时间不回绕，播放器不中途重启。每秒一个 24 毫秒测试音，AudioWorklet 在混音输出的并行支路记录实际采样位置。`pulseDrift` 以第一个测试音为基准检查相邻秒点的累积偏差，`onset` 对照工程时钟。报告按分钟增量写入 `.tmp/endurance-*.json`。`-- --seconds=64 --bundle` 可短测带兼容运行时的混合播放器。分位数使用百分之一帧直方图，达到 12 帧的尾部合并，最大值单独记录。
  - `timing.longestTickMs` 是浏览器回调的最大间隔，`stationaryAudioMs` 是回调连续读到同一音频时间的最长观察时长，`maxTickLagMs` 是相邻两次采样中系统经过时间超过音频经过时间的最大差值。`pausedContextTicks` 统计未观察到音频运行的回调次数，`holdsSinceStart` 是播放器检测到采样时钟停顿的累计次数。它们有助于区分主线程和音频时钟停顿，无法直接判断具体硬件原因。
- `npm run bench:motion-playback` 默认测 12 秒连续播放，可加 `-- --seconds=60` 或 `-- --project=工程目录`。后者指向受信任的测试工程，目录内需包含 `timeline.json` 与本地素材，运行时会在其中准备工作台缓存。`observed` 统计动画回调观察到的不同合成帧，`mediaTimeErrorFrames` 统计视频元素时间相对当前整数工程帧的绝对偏差，`callbackErrorFrames` 统计视频帧回调时的偏差，均扣除裁入点。音效通过分析器检测，未测量显示器和声卡的物理延迟。报告写入 `.tmp/playback-*.json`。
- `npm run test:motion-graphics` 为六类 Canvas 2D 图形对比混合预览、DrawAI 和 Remotion 导出帧，检查裁切进度、多实例独立性、背景透明度和工程读回。
- `npm run test:motion-textures -- --ui --film --remotion` 生成五秒《一口柚》，检查贴图导入、缩略图、跨工作区重开、PNG 与 JPEG、材质切换、镜头切分和倒序预览。加 `--film` 时保留 GLB、HTML、时间线、配乐、抽帧及 MP4。
- `npm run test:motion-three` 验证三维模型的独立播放、倒序跳帧、同源实例和按需加载，检查取消预加载、独立镜头和 GLB 节点动画，比较实际导出像素。
- `npm run test:motion-lottie` 对照源帧率不同、非零起始帧的矢量动画，检查切点、循环、反向播放和透明实例。
- `npm run test:motion-html` 对照 11 个时间点，检查 CSS 关键帧、局部延迟、暂停、倒拖、文案覆盖和嵌套首帧。
- `npm run test:motion-palette` 对比 HTML 动画和页面背景的颜色插值，核对倒序播放、独立导出与标准渲染。
- `npm run test:motion-grade` 检查四个调色参数、预设效果、转动后的蒙版、裁剪、透明度和四向划像。在同一底色上对比 GPU、丢失 GPU 后的 DOM、独立导出与 Remotion，单独验证 PNG 透明通道。
- `npm run test:motion-images` 从素材导入开始检查变帧时长 GIF、动态 WebP、静态 AVIF，核对同源双实例、切开后的时间、连续改目标、倒序拖动和两条输出路径的 22 帧像素。
- `npm run test:motion-drawing` 直接调用画布 SVG 导出器，检查节点动画、共享元素转场、叠放顺序、首次缓存、倒序跳帧和正式渲染。独立合成按黑底比较，兼容 PNG 单独检查透明通道。
- `npm run test:motion-resources` 验证共享缓存的淘汰、播放保护、两张 4K 图片在不同预算下的分组合成与取色。可追加 `-- --bundle` 测试带兼容运行时的混合预览。`npm run test:motion-sequence-editor` 同时检查工作台切换预算、空闲清理和播放头保持。
- `npm run test:motion-proxies` 测试独立播放器，追加 `-- --bundle` 测试带 Remotion 运行时的混合预览。四条代理轨道使用不同 URL 和裁入点。测试检查像素、快速切换、内存预算、播放恢复和解码降级。记录 20 个新位置和 20 次回看，从发出跳帧请求计到所有图层完成合成提交，不包括显示器刷新。
- [preview-cache.js](../src/motion/preview-cache.js) 校验工程版本、场景与素材，渲染完成后复查并发布缓存。[render.js](../src/motion/render.js) 决定成片后端。普通剪辑通过运行时参数更新。场景显式导入 `timeline.json` 时，Webpack 会将它作为编译依赖。
- `npm run test:motion-engine` 覆盖命令、求值、嵌套和缓存。装有视频运行时与素材包时，用 `npm run test:motion-engine:render` 验证真实导出的帧数、像素、声音及打包复用。用 `npm run test:motion-sync -- --remotion` 检查音画同步。
- `npm run bench:motion-preview` 生成 1080p、30 fps 测试图，在本机无头 Chrome 或 Edge 上比较两种引擎和原片、代理。每组在预热后正反向各跳转 24 次。P95 统计所有可见视频提交目标源帧 ±1 帧所需的时间，`allExact` 统计所有轨道都精确命中的次数。四路使用同一内容的不同 URL 和偏移。该指标不含 UI 与 GPU 显示延迟，不能推断真实工程连续播放帧率。原始统计保存在 `.tmp/seek-*.json`。
