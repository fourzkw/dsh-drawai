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
