# DrawAI 代码场景

DSH 在当前画布用 `motion_edit` 的 `get` 取得版本。把下列操作放入 `motion_preview` 的 `operations` 并给出 `baseRevision`、`frames` 和可选的 `compare:true` 进行无写入试制。确认结果后，`motion_edit` 用同一版本和操作数组执行 `apply`。代码绘制不需要额外授权。

```json
{
  "op": "create_code_scene",
  "runtime": "canvas",
  "sourceId": "badge",
  "clipId": "badge-intro",
  "role": "overlay",
  "startFrame": 0,
  "durationFrames": 121,
  "seed": 7,
  "controls": [
    {"name":"radius","type":"number","min":8,"max":180,"step":1,"default":48,"label":"半径"},
    {"name":"ink","type":"color","default":"#58DFC4"}
  ],
  "source": "ctx.fillStyle=props.ink;ctx.beginPath();ctx.arc(width*(.2+.6*progress),height/2,props.radius,0,Math.PI*2);ctx.fill()"
}
```

## 时间和图层

JS 写同步函数体，画面起始为透明。帧内重新计算布局和运动。`width,height` 是工程逻辑像素。`frame,time,progress,durationFrames` 分别为来源帧、来源秒、归一化进度和场景长度。`localFrame` 是裁切后的片段局部帧。用 `fps`、`seed`、`random()` 生成可重复画面。请勿将前一帧的全局变量作为下一帧的输入。需要历史的模拟可按固定步长从初始状态回放。

| runtime | 绘制 API | 范围 |
| --- | --- | --- |
| canvas | `ctx` | OffscreenCanvas 2D，支持覆盖透明图层 |
| gsap | `gsap`、`seek(tl)` 和 `ctx` | 对象属性、时间线、嵌套、标签、错峰、重复、往返与 MotionPath。显式编程用，未挂载 DOM 插件 |
| pixi | `PIXI`、`stage`、`renderer` | 向舞台添加精灵、容器、遮罩、滤镜和粒子。渲染器统一提交，停用独立 Ticker |
| three | `THREE`、`scene`、`camera`、`renderer` | 透视相机初始位置 (0,0,5)。可调整相机并添加几何体、灯光与材质 |
| shader | GLSL ES 3.00 片段着色器主体 | 写 `void main()` 并输出 `outColor`。内置 `uv`、`resolution`、`time`、`frame`、`progress`、`seed`，参数为 `p_名称`，图片为 `image_名称` |

```js
const marker = {x: 24, y: height / 2}
const tl = gsap.timeline({paused:true})
tl.to(marker, {duration:1.5, x:width-24, ease:'power2.inOut', repeat:1, yoyo:true})
seek(tl)
ctx.fillStyle = '#95dcd2'
ctx.fillRect(marker.x-12, marker.y-12, 24, 24)
```

## 接手和修正

- 在工作台选择片段，右侧可调整该实例。`update_clip.patch.parameters.props` 覆盖声明的字段，修改前保留其他覆盖。参数支持 number、boolean、color 和 text。数字默认支持 `set_keyframes` 的 `param.radius` 等轨道，`animatable:false` 关闭。
- `motion_edit` 用 `action:"query",select:"code",ids:["badge"]` 分页读取源码，`update_code_scene` 用 `sourceId` 和 `source` 更新母版。已引用的参数无法直接删去。锁定的引用会拒绝改动。工作台源码区显示引用数，修改可通过工程历史撤销。
- 在创建或更新命令中写 `assets:{"logo":"已登记的图片来源ID"}`，JS 得到 `assets.logo` 位图。支持 PNG、JPEG、WebP。每个场景最多 8 张，单张文件上限 16 MiB，合计不超过 16M 像素。普通 HTML 导入继续采用静态白名单。
- 源码上限 128 KiB，最多 32 个参数。画面在不共享宿主源的受限 Worker 内绘制，禁止网络和脚本导入。单帧调用超过 1.25 秒终止，初始化单独限时。每个渲染页面最多 16 个并行场景、64M 输出像素，单层 16M。这里限制显式分配的画布，JS 堆和 GPU 驱动还受浏览器自身资源管理影响。
- 预览失败时检查图层、帧号和行号，先局部修正，再按同帧重试。正式输出缺层会报错。消息中的版本、当前帧和引用资料随工程更新。GSAP 的使用范围见 [标准许可](https://gsap.com/community/standard-license/)。
- `npm run test:motion-code` 覆盖受控环境、逐像素截图与 DSH 调用。`node tools/check-motion-code.mjs --bundle` 验证包含 React 视频运行时的预览。

## DSH 里的 React 场景

在工程根目录写 `scene-intro.tsx`，使用 `motion_project.register_scene` 登记后，以返回的 `sourceId` 作为 `insert_clip.shotId`。同一来源可上轨多次。改文件后工作台重读组件内容，再次登记会保留来源 ID、片段和剪辑点。引用图片时在登记参数 `referenceIds` 中列出已登记的 PNG、JPEG、WebP 来源 ID，通过 `<Img src={assets[id]} />` 引用。

```tsx
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion'

export default function Intro({ parameters, style }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const y = interpolate(frame, [0, fps * 0.45], [38, 0], { extrapolateRight: 'clamp' })
  return <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
    <div style={{ color: style?.palette?.text ?? '#f1ece1', fontSize: 64, transform: 'translateY(' + y + 'px)' }}>
      {parameters.title ?? '云的来信'}
    </div>
  </AbsoluteFill>
}
```

- 使用真正的 React 静态渲染，每个采样点重建模块状态。提供 `useCurrentFrame`、`useVideoConfig`、`AbsoluteFill`、`Sequence`、`Freeze`、`interpolate`、`interpolateColors`、常用 `Easing`、`spring`、`random`、`Img` 兼容接口。弹簧、随机序列和颜色插值实现与 Remotion 存在区别，迁移作品时请按同帧复核。
- 组件请写成由帧号和属性决定的纯函数。可导入工程内 `components/`、`theme.ts`、`scene-kit/det`、`scene-kit/grow`。不运行需要 DOM、副作用钩子、外部包、网络、独立时钟或任意样式表的组件。单文件上限 256 KiB，依赖总计 768 KiB、48 个文件，单帧结果最多 2 MiB、12000 个节点。限制以内的行内样式及 SVG 经筛选后进入独立的样式作用域。
- 普通抽帧、试制、对照、工作台和视频输出使用同一套求值代码。预览失败时返回片段、帧号、文件与原因。不会为了绕开错误而把项目脚本交回宿主执行。第 0–29 帧的场景损坏不妨碍单独检查第 90 帧，转场与子序列根据实际区间保留依赖。
- `npm run test:motion-mixed` 覆盖 DSH 宿主、像素比对、改码恢复、局部缓存、越界依赖和试制导出。

## 精确抽帧和导出

工作台点「采样」打开播放头处的精确画面。调整样本数和快门角度后会自动抽帧，关闭或连续调整会取消上一次请求。界面里的采样选择用于本次工作台会话的 DrawAI 导出。播放器、低清预览和播放区间缓存使用单个时间样本。精细 2× 另行提高空间分辨率。

- DSH 的 `motion_preview` 和 `motion_render` 可传 `samples:4, shutter:0.5, sampleCaptions:false`。时间样本为 1 至 16 的整数，快门比例 0–1。抽帧使用工程尺寸，成片可另传 `scale:2`。需要长期保存的默认值可使用工程 `render` 字段。
- 1 个样本或零快门取当前帧。多个样本均匀覆盖从当前帧起算的快门区间，取各区间中点。片段最后一帧保持末姿，不跨硬切。先在每个时刻合成可见图层，再以线性 sRGB 等权累积。字幕默认在整数帧求值。
- 用返回的 `exposure` 检查实际样本数、帧内偏移、快门与累积方式。多采样的单张合成图上限为 16M 像素，计入 2× 空间倍率。超限会报告错误。图像解码和累积在可中止的工作线程完成。
- `npm run test:motion-temporal` 对照 1、4、8 采样的运动边缘、静止帧和硬切，检查 JS、TSX 与位置关键帧，并从 H.264 样片解码复核。

## 仅替换当前片段的图片

先在工程中导入 PNG、JPEG 或 WebP。选中代码片段，在“代码场景属性”中按图片名称选择新图。默认项恢复母版图片。修改不影响同一母版的其他片段。进入复用的子序列时先选当前实例。

模型可以用 `update_clip` 传 `patch.parameters.assets = {hero: "图片来源ID"}`。只能覆盖已声明的名称。一次提交替换整个图片覆盖组，其他未列出的图片恢复默认。参数组 `props` 和图片组 `assets` 分开更新，传空组重置该组，`parameters: null` 重置两组。需要全部引用都变动时再使用 `update_code_scene`。切换图片后仍要核对 `usage: "dependency"` 的原件要求。

在被动 HTML 场景里，普通图片和内联 SVG 共用同一套插槽。例如 `<img data-slot="paper" data-source-id="已登记图片ID">` 和 `<svg width="480" height="320"><image data-slot="paper" data-source-id="已登记图片ID" width="480" height="320" preserveAspectRatio="none"/></svg>`。同名插槽共享同一来源。导入时会清除模板留下的空 `src=""` 或空 `href=""`。不写文件路径、网址、xlink 属性或嵌套图片内容，复用时仅替换插槽。图片只能来自已登记的受支持位图。

## 成片局部重渲染

DSH 的 DrawAI 样片与成片默认复用同一工程中完成过的无损合成帧。可以在“采样”中取消“导出复用未变动的无损帧”，或在 `motion_render` 启动时传 `reuseFrames:false` 重新绘制全部画面。该开关不改变交互预览、精确抽帧和生成画面证据的逻辑。

- 每次仍会混音、编码和检查交付要求。工作台任务卡和 `motion_render.status` 的 `frameReuse` 报告 `reused`、`rendered` 以及受限未存的 `bypassed`（属于重绘帧）。缓存命中不等于跳过编码。
- 按每个快门时刻检查可见片段、层序、转场双方、子序列局部帧和字幕。指纹包含渲染参数、浏览器版本、合成组件、编译后的代码、已注册的图像和字体内容。独立音轨变化无需重绘画面。若脚本依赖工程外的时钟、未声明的状态或系统字体刚发生变化，关闭复用并检查同帧重复性。
- 每个插件实例共用上限 96 MiB 和 900 张 PNG。只在内存保存，空闲 5 分钟或插件退出即释放。一个任务读取图片与视频的摘要预算是 256 MiB，超过预算的来源在可见时直接重新绘制。不会读入工程内既有的同名缓存、预览代理或上次 MP4。渲染中途修改输入、取消任务或交付检查失败时，新帧不进入可复用集合。
- `npm run test:motion-frame-store` 验证播放头时间映射、合成组、内存释放、精确重绘和取消。加 `-- --out 空目录` 可保留对照视频及解码后的 RGB 哈希。测试包含完整重算参照，不使用文件大小判断画质。
