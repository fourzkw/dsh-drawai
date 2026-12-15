# 画布 AI 工具参考

本文介绍 `diagram_read`、`diagram_apply` 与 `diagram_export`。画布默认使用 `.drawai`，也可处理兼容的 `.drawio` 文件。

### `diagram_apply` —— 模型怎么改图

结构化 ops，改完自动布局并**原子写回**（布局默认 `dagre-tb`，另有 `dagre-lr` / `grid` / `none`）：

| 类别 | ops |
|---|---|
| 增删 | `addNode` `addEdge` `remove` `duplicate` |
| 修改 | `setLabel` `setLabelPos` `setStyle` `setEdge` `move` |
| 结构 | `addLayer` `setLayer` `setLayerProps` `order` |
| 交互 | `highlight`（让画布替你选中，不改文档、不重排） |
| 输出 | `export`（`svg` 落在画布文件旁边；`png` 走浏览器下载）—— 要**不依赖浏览器**出图用 `diagram_export` |
| 图像 | `traceImage`（把工作区里一张位图**逐像素**矢量化成 svg 内容节点） |

- **批量修改**：`setStyle` / `setLabel` / `move` / `remove` 都接受 `ids:[…]`，不必发 N 个 op。
- **`expectRevision`**：把上次 `diagram_read` 返回的 `revision` 传进来 —— 对不上（说明你在 drawio 里同时改过）就**报错，且一个字节都不写**，重读再改。
- **写盘之前就报错**：边引用了不存在的节点会直接失败，并列出已知 id。
- **不动手工摆好的版面**：ops 里自带几何时（`addNode` 给了 `x/y`，或者有 `move`）不会重排 —— 否则"挪 40px"会被布局立刻冲掉。
- **画图形用 `svg`**：`addNode {shape:"svg", svg:"<svg viewBox…>…</svg>", w, h}` 让节点内容就是那段标记（`setStyle {id, svg:"…"}` 换图、`svg:null` 清掉回到矩形）。标记**必须带 `viewBox`**，否则放大缩小时图形不会跟着变；缺 `xmlns` 宿主会补。
- **照着一张位图描矢量图用 `traceImage`**：

  ```
  diagram_apply({ op:"traceImage", image:"refs/角色.png", removeBg:false, x:40, y:40 })
  ```

  它**真的去读那张图的像素**，在宿主里跑一条完整管线：

  | 步骤 | 做什么 |
  |---|---|
  | ① 解码 | PNG 走**自带解码器**（零依赖，只用 `node:zlib`）；JPEG/GIF/WebP 需要宿主装了 sharp |
  | ② 去背景 | **`removeBg` 必填**（无 auto）：`true` = 抠（先识纯色底，否则近白泛洪）；`false` = 整图保留。由模型按图意判断后传入 |
  | ③ 调色板 | k-means（K 默认 12，k-means++ 初始化，多次重启取最优）；背景单独占一色 |
  | ④ 归类 | 3× 双线性超采样 → 3×3 众数滤波 → 降回原分辨率 → 小于 `minArea` 的碎块并进**颜色最接近**的邻色 |
  | ⑤ 轮廓 | 按颜色分 4 连通域，沿**像素格边**建"区域恒在左侧"的有向图，左转优先走闭合环（外环顺时针 / 洞逆时针） |
  | ⑥ 输出 | RDP 简化 + 相对增量编码 → 每色一条 `fill-rule="nonzero"` 的 `<path>`，按面积降序铺 |

  - 默认 **`w/h` = 原图像素尺寸**（裁剪时为裁剪块尺寸）；`viewBox` 使用工作图局部坐标，内容铺满节点框。裁剪时 `x/y` 默认取裁剪原点，按原图像素 1:1 放置；显式 `w/h` 表示裁剪块的目标尺寸。
  - 要更简洁：`colors` 调小、`scale:2|3`（先降采样）、`grid` 调小；要更保真：`epsilon` 调小（默认 2px）、`minArea` 调小（默认 10px²）。
  - 返回的 summary 会报**色数 / 路径数 / 轮廓环数 / 字符数 / 量化图轮廓是否无损**。`labelPartitionComplete` 只验证标签分区完整；`exactPixelCoverage` 还要求最终输出保留全部前景轮廓几何，两者都不代表与原图颜色、细节一致。简化后无法证明无损时 `drawnPixels` 为 `null`。
  - 字符预算充足时不额外按环面积删除小碎片；风格由减色、`epsilon` 与 `minArea` 等参数控制。预算紧时仍会进一步简化、删小环，回执中的 `attempts / appliedEpsilon / loopsDropped / budgetExceeded` 会报告降级与超预算情况。
  - 单次硬上限：SVG 标记 250000 字符（默认预算 248000）；宿主先收紧轮廓，仍超硬上限才报错让你调参。
  - 落盘仍是 drawio **原生**的图片形状（`shape=image` + `image=data:image/svg+xml,<百分号编码>`），drawio 桌面版打开同样画得出来。
  - **它不是"让模型凭印象画"**：形状取决于像素，同一张图同样的参数跑两次结果一致（已纳入自测）。

  **图像节点工具栏绘制**：单选已导入的位图节点，浮动工具栏出现「绘制」（与填充/描边同款悬停悬浮卡片）。卡片内可选碎片数量档位、画风、颜色数与是否去背景；点「让大肥鱼开始画画！」后先分析原图，再从大色块到细节自动逐步展示完整复刻图，展示过程只保留进度条；原图保留，结果在右侧新建 SVG（同尺寸与图层）。最终完整 SVG 一次落盘，过程不逐帧保存，走正常的撤销和保存通道。

  | 碎片数量 | 效果 |
  |---|---|
  | 低 | 粗颗粒棱角色块，保留明显折面与尖角 |
  | 中 | 中等碎片密度，增加装饰与局部轮廓 |
  | 高 | 细密棱角碎片，保留更多发丝、衣饰和五官色块 |

  三档以用户提供的三张碎片画风参考图校准，统一使用减色、超采样归类、受保护的小块合并和折线轮廓管线。高档基准长边为 887px，低/中档采样密度分别约为高档的 64%/80%；小图按自身尺寸等比适配，不虚增分辨率。对于校准原图，工作图分别为 320×569、400×711、499×887，三档都使用 2px 折线容差和 10px² 小块阈值。小图的容差、面积阈值按尺寸归一化；不再使用原始像素标签直出或多轮强力合并来追赶数量目标。

  数量区间按当前图像实际测量：分别计算三档碎片数，结合有效面积、碎片密度给出本图参考范围，不为凑数字破坏已校准的画风。极少色图片降采样后若重新聚类产生更多过渡色碎片，会复用高档调色板，避免低档反而更碎。平坦或孤立同色块图片的三档数量可能相同；颜色数独立控制，内部容量无需选择，超限导致额外简化时提示细节降低。外链或相对路径图片须先导入为内嵌位图。

### `diagram_read` —— 模型怎么看见图

读回：节点 / 边 / 标签、每个单元的**样式键**（就是文件里那串 `style`，另外给出派生的形状、线型、箭头、颜色名便于阅读）、图层表与单元所属层、容器父级 `parent`、页面尺寸、边标签的 `labelX/labelY`、**`revision`**（文件内容指纹）、当前选区。SVG 图形节点的内容单独放在 `svg` 字段里（style 串里的 `image=` 则省略成 `«svg N 字符»`，避免一次读取被 data URI 撑爆）。

- 可以只读一层（`layer`）或只看几个单元（`ids`）—— 大图上能省下不少上下文；过滤时会同时报 `totalNodes` / `totalEdges`，免得漏看。
- `render:true` 会让画布把当前画面渲成 PNG 交给模型"看一眼"；图片走 DSH 的附件服务，**不在工作区落任何文件**。这条路要有人在右侧栏打开着画布 —— QQ / CLI 里没有人能开，见下面的 `diagram_export`。

### 排版检查与预演

`diagram_read({ path, checkLayout: true })` 在结果的 `layoutCheck` 中返回可见节点的文字溢出、文字重叠和图形重叠提示。指定图层或 ID 时，检查范围遵循读取过滤条件。结果包含 `measurement`、`checkedNodes`、`issues` 和 `limited`。当 `limited` 为真时，仍可能有未列出的提示。

更新选区之前，可以先用相同版本和操作做一次预演。

```js
const before = await diagram_read({ path: '流程.drawai', checkLayout: true })
const request = {
  path: '流程.drawai',
  expectRevision: before.revision,
  layout: 'none',
  ops: [{ op: 'setStyle', id: 'n1', fontSize: 20 }],
}
const preview = await diagram_apply({ ...request, dryRun: true })
// 复核 preview.layoutCheck 后，使用相同 request 调用 diagram_apply(request) 写入。
```

把示例路径和节点 ID 换成实际文件与已有节点。预演返回原版本号，在副本上运行图形、连线、图层编辑和指定的布局操作，不写文件，也不增加历史。媒体操作、导出和高亮等有外部效果的操作不能混入预演。正式写入时仍会校验 `expectRevision`。如果版本已变，先重读再预演。

正常改图时，有提示会附带 `layoutCheck`。显式传入 `checkLayout: true` 可以请求空结果，`false` 可以关闭正式写入时的检查。宿主标注 `measurement: "estimated"`。最终排版可在[画布交互指南](canvas-interactions.md#检查重叠与溢出)所述的浏览器检查面板中复核。

### `diagram_export` —— 没有画布也能出成品图

`diagram_apply {op:"export"}` 与 `diagram_read {render:true}` 都要浏览器那一半：只有用户在右侧栏打开着画布，客户端才会接渲染 / 导出请求。纯对话通道（QQ、CLI、定时任务）里没人开得起来，成品图就断了。这个工具把那段路挪到**宿主**：

```
diagram_export({ path:"docs/登录流程.drawai", format:"png" })
→ 写到 docs/登录流程.png，返回 width/height/bytes/fidelity/nodes/edges/warnings
```

| 参数 | 说明 |
|---|---|
| `path` / `page` | 画布路径与页码；不传 = 当前会话聚焦的画布 / 用户正看的那一页 |
| `format` | `svg`（缺省，矢量、零依赖）或 `png`（`@resvg/resvg-js` 栅格化） |
| `scale` | 只对 PNG 有效（缺省 2，1 = 1:1）；单边 ≤16384px、总量 ≤32MP，超了在栅格化**之前**就报错（不会先把内存吃满） |
| `out` | 输出路径（必须在工作区内；相对路径按**画布所在目录**解析），缺省 = 与画布同名、只换扩展名；不能指向 `.drawio` / `.drawai`（那会把画布自己覆盖掉，会直接报错） |
| `theme` | `light`（缺省，白纸黑线，适合交付）/ `dark`（透明底 + 浅色字线） |
| `background` | 背景色，`#rrggbb` 或 `transparent`；缺省浅色白底、深色透明 |
| `padding` | 内容四周留白，缺省 24 |

**它是重画，不是截图**：几何与画布同一套口径（形状、圆角、虚线、箭头、标签换行、文字撑高节点、正交走线的折点、连线标签落点与"字的位置不画线"），但：

- 宿主和编辑器共享分行、字距、段距、文字样式与容器尺寸规则。宿主缺少浏览器字体度量时，会按中英文字符类别、字重和表情字素估算宽度，换行可能略有差异。
- 视频 / 卡片 / 音频这类**有自己浏览器组件**的节点只画通用形状；
- 自环（`from === to`）按客户端同一套形状画：从 `exitX/exitY` 那侧出去、绕到 `entryX/entryY` 那侧回来，存下来的折点照样穿过；
- 隐藏图层里的单元、两端都找不到节点的连线**不画**，也不计入返回的 `nodes` / `edges`（`warnings` 里会说明跳过了哪条）；
- 返回里 `fidelity:"approximate"`，所有降级项都在 `warnings` 数组里逐条列出（超过 20 条时只列前 20 条，`summary` 里给总数）—— 别拿它判断像素级观感（那件事仍然归 `render:true`）。

PNG 的中文靠系统字体：导出件的 `font-family` 里显式列了常见中文字体（微软雅黑 / 苹方 / 冬青黑 / Noto Sans SC / 文泉驿）。装在**没有中文字体**的机器上（某些精简容器），SVG 仍然正确，PNG 可能出豆腐块 —— 这时改用 `format:"svg"`，或先装一个中文字体。

> 两条路的分工：能开画布 → `render:true` 看真实渲染；开不了 → `diagram_export` 拿成品图。这个工具不改变"画布优先"的既有行为（issue #23）。

### 让模型少猜的三条通道

| 通道 | 它解决了什么 |
|---|---|
| **选区上报** | 你在画布上选中什么，模型读得到 —— "把这几个改一下"里的"这几个"（按文件配对、按存在过滤） |
| **当前画布** | 不传 `path` 时默认就是你正打开的那张；切换标签页会主动告诉模型换成了哪张 |
| **结构化返回 + 别名** | 返回的 `created` / `changed` / `removed` 都带 id，不必解析自然语言；`{op:'addNode', as:'start'}` 之后，同一个 ops 数组里就能直接 `from:'start'` |

一段典型的对话是这样的：

```
你：画一张登录流程图，三条分支
模型：diagram_apply(addNode×5 + addEdge×5 + layout:'dagre-tb')
      → 写回 docs/登录流程.drawio，返回 created / changed / removed（含自动分配的 id）

你：（在画布上框选两个节点）把这两个换成绿色
模型：diagram_read → 看到 selection:["n3","n5"] → diagram_apply(setStyle, ids:["n3","n5"], style:"green")

你：这张图导出一份给我
模型：diagram_export(format:"png") → 宿主直接出图，写到画布旁边（不需要你在右侧栏打开画布）
```
