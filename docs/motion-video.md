# 画布与剪辑工作台

DrawAI 仍是同一个 DSH 插件，包含两个页面：

- **画布**：原生绘图、节点与元素排布、图表、图片和视频展示、素材整理。连线、图层、选区、撤销和图表导出都在这里。
- **剪辑工作台**：工程素材、时间轴、预览和视频导出。一份 `.drawai` 文档只对应一个剪辑工程，所有画布页共用。

镜头卡和风格卡仍作为特殊素材卡摆在画布上，但它们只用于整理参考；不需要连线，也不会决定镜头顺序或时长。

## 一画布一工程

画布顶栏的「剪辑工作台」是统一入口，空白画布也能进入。第一次点击会创建工程，以后打开同一工程。

工程身份只取 `.drawai` 文档的持久 `project.id`，不取文件名、画布页或视频节点 ID。因此：

- 翻到任意一页再进入，仍打开同一个工程。
- 画布改名、在同一工作区内移动、关闭后重新打开，仍定位到原工程。
- 同时打开两个页面或连续点击入口时，宿主会把同一文档的初始化串行化，只建一个工程。
- 普通视频节点只是可播放、可导入的画布素材；不要再通过空视频节点创建或打开剪辑工作台，也不在节点上提供编辑或绘制视频入口。后续文生视频能力接入前不保留旧创作入口。

工作台显示时占用当前 DrawAI 内容区，画布 iframe 只隐藏、不卸载。返回画布后会恢复原来的页码、视口和选区；剪辑草稿、播放头和剪辑撤销历史留在工作台。

## 推荐工作流

| 步骤 | 操作 | 结果 |
|---|---|---|
| ① 打开工程 | 画布顶栏「剪辑工作台」 | 首次创建；以后复用同一文档工程 |
| ② 加素材 | 「从画布添加」「加入剪辑素材」或「导入本地视频」 | 画面进入素材库；画布音频直接进入对应音轨 |
| ③ 排时间轴 | 素材卡上的「主轨」或「叠加轨」 | 从播放头插入；同一素材可多次使用 |
| ④ 风格与转场 | 镜头卡可作动效参考；在场景或片段属性中选择局部风格，在相邻主轨片段之间添加转场 | 未指定时继承整片风格，转场窗口以原切点为中心 |
| ⑤ 预览 | 工作台播放或 `motion_preview` | 预览和成片使用同一份时间轴 |
| ⑥ 导出 | 工作台「导出成片」或「更多 → 导出剪映草稿」 | MP4 可直接播放；剪映草稿可继续分轨编辑 |

没有“回填画布”步骤：导出不会新增、删除或改写画布节点。

## AI 联动

- `motion_project` 的 `create`、`theme`、`import` 完成写操作后，默认请求宿主打开并聚焦对应 `.drawai` 画布，再进入剪辑工作台；`show` 可显式打开，`open` 仍只读取工程。传 `reveal:false` 可静默操作，包括首次创建。
- 用 `motion_edit {action:"help"}` 查命令示例。按需传 `select`，可选 overview、project、assist、timeline、code、graphics、animation、media、sequence 或 editing。帮助可在创建工程前查看。
- `motion_edit` 负责时间线的细粒度读取和批量修改；每次 `apply` 都是一次原子事务，并推进工程 revision。工作台按 revision 自动载入没有本地草稿的 AI 修改。
- 指令按会话和工程排队：目标画布已经打开时会切到它，尚未打开时会通过 DSH 右侧栏的文件资源入口打开。多个窗口同时运行时，由租约和确认避免重复弹出。
- 工作台每 3 秒检查工程版本与成片任务版本。没有本地草稿时自动载入 AI 写入的新时间轴并就地更新播放器。有草稿时合并新增素材和音轨，遇到时间轴结构或音轨冲突会暂停同步并保留草稿。
- 这个联动要求 DrawAI 客户端插件和当前会话仍在运行。宿主重启、指令超过 2 分钟，或插件客户端未加载时，自动打开会失效；工程内容仍已写入，可从画布顶栏手动进入。

## 从画布加入剪辑素材

有两个入口，都会写入当前 `.drawai` 文档对应的工作台；可一次选择多个画布元素：

- 在工作台「剪辑素材」区点「＋ 从画布添加」，从当前页选择多个元素。按画布顺序分别加入，父组和子节点都选中时，只导入最外层。
- 在画布上选中节点或连线，点选区工具栏「加入剪辑素材」。整个选区合成一份素材，保留明确选中的连线。两个入口都使用当前页和已保存的画布版本。

- **图表、文字、形状和成组静态元素**：按选区边界合成一份透明 SVG 快照，保留文字、内部连线和元素叠放，不铺整页白底。选中容器时会递归带上其子节点和内部连线。
- **单张图片**：优先复制画布引用的原始媒体文件，不用画布上的 data URI 缩略图代替。
- **视频**：复制真实媒体源文件，并读取时长、尺寸和缩略图。
- **音频**：复制音频节点引用的源文件，并按节点里的用途、增益、裁切、淡入淡出和循环设置加入对应音轨。从工作台添加时，落点取当前播放头；从画布工具栏添加时，落点取节点的「开始播放」秒数。音频节点不需要连线视频。
- **镜头卡**：登记卡片 ID、样式 ID、配方、示例和预览；导入后可在素材区把它设为某个主轨片段的动效参考。
- **风格卡**：登记 slug、色板、字体、风格说明和渲染引擎要求；导入后可「设为整片风格」。

普通媒体采用**快照语义**：

1. 导入时把文件复制进工程，登记稳定素材 ID、哈希和版本时间。
2. 画布原件之后怎么改，都不会改变已导入版本。
3. 需要更新时重新选中并导入，生成同源的新版本。
4. 在片段属性里主动「替换片段素材」；只有当前片段换成新版，旧片段继续引用旧版本。

AI 调用 `motion_project {action:"import", nodeIds:[...]}` 时使用同一套分组与媒体识别规则。画面素材见 `sources`，单独导入的音频见 `cues`。用返回的 `revision` 可以继续编辑。

## 工程目录

工程放在工作区下，不放在画布旁边：

```text
<工作区>/.drawai-motion/v2/canvas-<文档 project.id>/
  canvas-project.json   文档 ID 与工程格式标记
  timeline.json         素材来源、主轨/叠加轨、音频、转场和工程设置
  BRIEF.md              当前工程的制作说明
  STYLE.md              设为整片风格后写入的施工说明（可选）
  PROJECT.md            系列工程的本期创作记录（可选）
  theme.ts              风格或主题色板、字体（可选）
  assets/               独立可读的素材文件与清单
  components/           动画场景共享组件（已有场景工程可使用）
  scene-*.tsx           已有动画场景来源（不是新建工程的必需项）
  .out/
    jobs.json           渲染任务历史
    jobs/<jobId>/film.mp4
    jobs/<jobId>/pilot.mp4
    bundle/             Remotion 打包缓存
    qa/                 预览帧、拼图与帧检报告
```

`timeline.json` 使用多轨模型。`shots` 是可上轨的**素材来源清单**，`tracks` 是片段实例：

```json
{
  "version": 2,
  "width": 1920, "height": 1080, "fps": 30, "durationInFrames": 300,
  "shots": [
    { "id": "source-chart-...", "recipeId": "image", "file": "chart-....svg",
      "sourceDurationFrames": 150, "originKey": "selection:chart", "versionHash": "..." },
    { "id": "source-video-...", "recipeId": "video", "file": "clip-....mp4",
      "sourceDurationFrames": 180, "seconds": 6, "width": 1280, "height": 720 }
  ],
  "tracks": [
    { "id": "main", "name": "主镜头", "role": "main", "clips": [
      { "id": "clip-...", "shotId": "source-video-...", "startFrame": 0,
        "durationFrames": 90, "inOffset": 30, "opacity": 1, "groupId": "group-intro" }
    ] },
    { "id": "overlay-1", "name": "画面叠加", "role": "overlay", "clips": [
      { "id": "overlay-...", "shotId": "source-chart-...", "startFrame": 10,
        "durationFrames": 60, "inOffset": 0, "opacity": 1,
        "groupId": "group-intro",
        "transform": { "x": 0, "y": 0, "scale": 1, "rotation": 0, "fit": "contain" } }
    ] },
    { "id": "overlay-2", "name": "画面叠加 2", "role": "overlay", "clips": [
      { "id": "overlay-...", "shotId": "source-video-...", "startFrame": 30,
        "durationFrames": 45, "inOffset": 0, "opacity": 0.8 }
    ] }
  ],
  "audio": []
}
```

- 主轨按 `startFrame` 排序，同轨片段不能重叠。属性面板把主轨片段改长时，后续片段会像磁吸主轨一样整体顺延；缩短时保留空隙。旧版属性面板已经写坏的重叠工程会在打开时按同一规则顺延后段并自动延长片长，原有空隙和镜头顺序不变。
- 叠加片段优先放进第一条不冲突的叠加轨；同位置已有画面时自动新建一条，拖动或改时长撞到同轨片段时也会自动换轨。叠加轨按数组顺序由下到上覆盖，可在片段属性里整轨上移/下移。
- 视频片段最长到源文件结尾；静态图片、SVG 静态图和动画场景没有 5 秒硬上限，时长由剪辑决定。
- 每个片段独立保存来源、起点、时长、源裁入点、透明度和变换。
- 同一 `groupId` 表示持久片段分组；分割出的两段继承分组，解除后清空。点击任一成员会选中整组，删除成员会删除整组。
- 纯叠加轨分组可保持成员相对间距整体平移；含主轨片段的分组不能自由平移，但可整组删除，并按主轨 ripple 规则联动其它轨道。
- 同一素材可以放在多个位置，也可以同时出现在主轨和叠加轨。
- 删除/替换画布原件不会改动已有来源；重新导入只新增版本。

程序化动画一镜一文件。把默认导出 React 组件的 `scene-<名称>.tsx` 放到工程根目录，公用组件放 `components/`。调用 `motion_project {action:"register_scene", file:"scene-intro.tsx", name:"开场", durationFrames:120}` 登记，再把返回的 `sourceId` 作为 `shotId` 上轨。编辑同一文件并重新登记可更新素材，多个片段继续引用原 ID，保留各自的剪辑点。工作台会检测场景和组件源码变化并重建预览。

## 素材区与时间轴

「剪辑素材」区替代旧时间轴工具栏里的 shot ID / 场景文件名下拉框，固定在预览左侧，按剪映式素材库组织：顶部可直接从当前画布页多选元素，下面依次是搜索、全部/媒体/镜头卡/风格卡分类和双列缩略图网格。普通素材的缩略图上显示类型、时长和最新版本角标，卡片内可直接送主轨或叠加轨；镜头卡和风格卡在各自详情中提供专用操作。窄窗口下素材库变为可收起的左侧抽屉，避免挤压预览。

每张素材卡都可以从剪辑工程中删除。仍被时间轴片段使用或作为镜头动效参考的素材会被阻止删除，并提示先移除/替换占用；删除只移除工程素材登记，不改画布原件，也不会影响已经导出的历史成片。

「添加到播放头」的规则：

- **主轨**：在播放头插入；跨过播放头的现有片段会拆开并后移，后续内容顺延。工作台的主轨插入默认同时移动从插入点开始的叠加片段、音频和字幕；跨越插入点的对象保持原位。
- **叠加轨**：从播放头开始叠加，优先放入有空位的叠加轨；全部冲突时自动新建，不会悄悄覆盖同轨画面。必要时延长工程总时长。
- **同一素材重复上轨**：每次创建独立片段，互不影响时长、裁入点、透明度和变换。
- **主动替换版本**：只改当前片段的来源引用，尽量保留位置、长度、裁入点、透明度和变换；新素材更短时，裁入点与片段长度会夹到新素材的可用范围内。

工作台可保存草稿、撤销/重做、拖动重排、拖两端裁剪、按 `S` 在播放头分割、删除片段和调整叠放。按住 Ctrl/⌘ 或 Shift 点击可多选，再用时间轴工具栏「编组」「解组」；点击已分组片段会自动带出整组。纯叠加轨分组可直接整体拖动，主轨分组只能调整单段或整组删除，不能自由平移。工作台删除主轨片段或含主轨成员的分组时默认波纹删除：后续主轨、叠加片段、音频和字幕一起左移，跨越删除区间的叠加片段/音频会拆分保留删除区间外的部分；删除纯叠加分组只移除组内片段。播放头、选中片段、分组状态、时间轴缩放和剪辑撤销历史都属于工作台，不写进画布文档；分组 ID 写入时间轴，保存后可恢复。

### 本地视频和录屏

在剪辑素材区点「导入本地视频」，可直接选择 MP4、WebM、MOV 或 MKV。AI 用 `motion_project {action:"import_video", file:".tmp/screen-capture/take.mp4"}`，路径相对工作区根目录。导入保留原视频，返回素材 ID、时长、尺寸、源帧率和缩略图，可直接上轨或填入素材占位。同名同内容重复导入时复用原 ID。

需要采集真实的软件操作时，可让 AI 先加载 Windows 专用的 `drawai-screen-capture` 技能，再将录好的 MP4 按上述方式导入。录屏技能生成的是素材，不替代时间轴剪辑或最终渲染。

## 素材占位

用时间轴的「加素材占位」创建待补区间，在属性面板调整起止帧，并记录口播、录制内容、比例、景别和标注要求。占位标签只显示在时间轴上。选中时间轴上的占位，在属性面板的「填入主轨素材」选取已导入素材，再点「填入空档」，即可从第一个可用的主轨空档补入。素材较短时，后续片段保持原位，未覆盖部分仍标记待补。

AI 可用 `motion_edit` 的 `add_placeholder`、`update_placeholder`、`delete_placeholder` 和 `fill_placeholder` 操作，用 `query` 的 `select:"placeholders"` 按范围查询待补内容。`endFrame` 为开区间。帧检把占位内无画面和字幕的部分记为预期留白，仍对已填画面和其他位置执行常规检查。

## 镜头卡与风格卡

### 镜头卡

镜头卡是**单镜动效参考**，不进成片画面：

1. 用 `shotcraft_search` 搜索卡片，并再次用 `cardId + styleKey` 读取配方和示例源码。
2. `diagram_apply` 建 `shape:"shotcard"` 节点；摆在哪里、摆几张只用于整理参考，**不要连线**。
3. 选中卡并「加入剪辑素材」。
4. 在工作台素材区展开「预览、配方与镜头参考」，选择某个主轨片段，设为该镜头动效参考。

镜头顺序与时长由时间轴决定。更换卡不会自动改时间轴。

### 风格卡

在工作台打开 **创作 → 整片风格**。视觉风格提供色板、字体、节奏和动效建议。「系列」还提供叙事方法与工程模板。

| 系列 | 在 `PROJECT.md` 里记录 | 可复用的工程组件 |
| --- | --- | --- |
| 假如系列（`24-what-if`） | 本期设定、人物关系、观众与角色分别知道的线索 | `components/what-if.js` 的人物和动作 |
| 光影人物志（`25-biography`） | 关键选择、各年龄的造型、事件和引文出处 | `components/biography.js` 的人物、场景和姓名卡 |

选择系列并保存后，用 `motion_project` 的 `context` 读取工程记录和组件。切换系列会保留已有的 `PROJECT.md` 和改过的组件。已编排的代码片段各自保留源码，修改组件后可按需更新相关片段。

需要比较风格时，打开画布的「创作风格库」。库中直接显示本地封面，选择「光影人物志」可播放《一生山河｜毛泽东·十三章》，随片的代码练习展示晚年回望和青年姓名卡。在窄屏里点击卡片进入详情，点「返回风格列表」继续选择。画布和 `mg_style search` 共用搜索，支持中英文、全角字符与多个关键词，例如「假如，剧情」或「包豪斯 几何」。

也可以将选中的风格卡「添加到画布」，再用「加入剪辑素材」登记，在工作台素材区点「设为整片风格」。使用工具时，`mg_style list` 和 `search` 的 `kind` 区分 `series` 与 `visual`，用 `read` 读详细指南。风格卡通过 `diagram_apply` 添加 `shape:"mgstyle"` 即可，无需连线。

整片风格写入 `timeline.json`，创作指南保存在 `STYLE.md`。默认模式下，示例中的引擎和动作是参考。用户指定的交付项与已有严格模式继续生效。

### 场景和片段风格

在时间轴点击「镜头语义」里的 Scene，或选中某个片段，在属性面板选择内置风格。没有 Scene 时，可以从片段属性「为片段创建场景」。切换到「继承」会清除该级的风格选择和局部参数。工作台会立即更新预览，按「保存」把改动写进工程。

解析顺序为整片、Scene、Clip，后一层覆盖前一层的同名色板、字体和节奏参数。指定不同的风格 slug 会选用它自己的引擎与动效配方。用 `mg_style` 读取对应 slug 的施工包。

程序化场景从组件的 `style` prop 读取 `palette`、`fonts`、`rhythm` 和配方。色板用 `page`、`text`、`accent` 等角色。DOM 也可以通过 `var(--drawai-style-accent)` 和 `var(--drawai-style-font-text)` 使用参数。已有场景写死的颜色或材质需要接入这些参数。图片和视频的风格可作用于片段底色，源画面像素按素材渲染。

### 切点转场

选中有相邻后段的主轨片段，在属性面板添加转场。切点两侧分别渲染，窗口以原切点为中心，向片段外取样时保持该侧最近的有效帧。窗口应落在两段之内，且相邻转场的窗口不能重叠。移位或裁剪使切点暂不可用时，属性面板和审计会列出原因，恢复有效切点后再次应用。

| 类型 | 合成效果 |
|---|---|
| `crossfade` 叠化 | 两侧画面按透明度混合 |
| `wipe` 遮罩擦除 | 从一侧逐步揭示目标画面，方向为 `left`、`right`、`up`、`down` |
| `color_morph` 颜色插值 | 两侧先共享插值后的同名色板角色，再混合画面 |
| `shared_element` 共享元素 | 将两份结构化 SVG 中匹配的元素移动并缩放到共同位置，同时混合其外观 |

共享元素需从画布导入带元素 ID 和边界的 SVG，可配对不同 ID。字幕、叠加轨和独立音轨按原时间线播放。

## 工具

| 工具 | 参数 | 说明 |
|---|---|---|
| `motion_setup` | `action: status\|prepare` | 检查或补齐视频运行时与 FFmpeg，不改剪辑工程 |
| `motion_project` | `create`、`open`、`show`、`context`、`creative`、`inspect`、`theme`、`import`、`register_scene` 等 | 设置工程规格和风格、读取项目笔记、导入素材、登记场景。写入可用 `reveal:false` 留在后台。详细参数见 `motion_edit` 的 `project` 和 `media` 帮助 |
| `motion_edit` | `action: help\|get\|query\|assist\|assignments\|assignment\|propose\|proposals\|apply\|validate\|history\|undo\|redo`、`baseRevision`、`operations[]`、`dryRun`、`includeTimeline` | 用 `help` 按主题查看命令示例。`get` 返回轨道、片段、分组、素材、Scene、字幕和 revision；`query` 按类型、ID、时间范围分页读取，含 `keyframes`（片段级/元素级局部帧与全局帧）和 `quality`（最近质量报告）；`apply` 把一批 L1 命令作为一次事务执行，必须带 `baseRevision`；`undo/redo` 回退或重做仍与当前 revision 对齐的事务；`validate` 检查断引用、片段越界、视频超长、音轨越界、字幕重叠和原生制作引用 |
| `motion_preview` | `path`、`page`、`frames[]`、`cols`、`crop` | 预览当前工程；省略 `frames` 时取主轨前 6 个片段的中点；`crop` 输出 1:1 局部 |
| `motion_render` | `action: start\|status\|list\|cancel`、`jobId`、`frames`、`range` | `start` 立即返回；`range` 出样片，不传 `range` 出整片；没有 `apply`/回填 |
| `motion_qa` | `action: audit\|inspect\|report`、`file`、`freezeSeconds` | `audit` 检查工程和已有帧检，`inspect` 分析当前版本成片，`report` 读取上次检查并标明是否过期 |
| `motion_export` | `action: run\|list`、`format: materials\|jianying-project`、`name`、`subtitles`、`draft`、`file` | 导出剪映多轨草稿或逐镜素材包 |
| `motion_assets` | `action: list\|library\|use\|capture\|gather\|collect\|fetch\|crop\|palette\|page` 等 | 当前工程素材库、捕获与采集 |
| `motion_audio` | `action: list\|add\|remove\|analyze\|apply`、`file` 或 `audioNodeId`、`at`、`role` 等 | 声音上轨、旁白避让、节拍分析 |
| `shotcraft_search` | `query`、`category`、`cardId`、`styleKey`、`limit`、`offset` | 搜索镜头卡；指定卡和样式时返回配方与示例源码 |
| `mg_style` | `action: list\|search\|read\|source\|frames\|install` | 系列和视觉风格索引、创作指南、示例源码与本地参考帧 |
| `motion_spec` | `action: scaffold\|read\|validate` | 可选的画布文字规划；不是建工程前置条件 |
| `motion_task` | `action: list\|status\|cancel\|focus\|remove` | 仅保留旧视频节点任务记录，不再作为新制作入口 |

### AI 时间线编辑

局部风格和转场通过同一个 `motion_edit apply` 批次保存，可以撤销、重做或先用 `dryRun` 预检。`query` 的 `scenes` 和 `clips` 结果提供 `resolvedStyle`，`transitions` 返回切点、合成窗口与暂停原因。

```json
[
  { "op": "set_scene_style", "sceneId": "scene-intro", "styleSlug": "23-ink-wash" },
  { "op": "set_clip_style", "clipId": "clip-a", "style": { "palette": { "accent": "#C4281E" } } },
  { "op": "add_transition", "transitionId": "intro-out", "fromClipId": "clip-a", "toClipId": "clip-b",
    "type": "wipe", "direction": "left", "durationFrames": 16, "easing": "easeInOut" }
]
```

设置局部风格时，`styleSlug: null` 配合 `replace: true` 恢复继承。`update_transition` 传 `transitionId` 和 `patch`，`delete_transition` 只传 `transitionId`。共享元素转场还需 `elements: [{fromElementId, toElementId}]`。

AI 不模拟鼠标拖拽，也不直接改 `timeline.json`。先读 revision，再用一个批次提交原子操作：

```json
{
  "action": "apply",
  "baseRevision": "get 返回的 revision",
  "dryRun": true,
  "operations": [
    { "op": "split_clip", "clipId": "clip-x", "frame": 45 },
    { "op": "insert_clip", "shotId": "source-y", "role": "overlay", "clipId": "overlay-y", "startFrame": 45, "durationFrames": 30 },
    { "op": "group_clips", "clipIds": ["clip-x", "overlay-y"], "groupId": "group-intro" },
    { "op": "update_clip", "clipId": "clip-x", "patch": { "opacity": 0.8 } }
  ]
}
```

基础命令支持 `insert_clip`、`split_clip`、`trim_clip`、`move_clip`、`move_group`、`reorder_main_clip`、`update_clip`、`replace_clip_asset`、`group_clips`、`ungroup_clips`、`delete_clip`、`delete_group`、`delete_asset`、`move_track_layer`、`update_track`、`overwrite_clip`、`set_keyframes`、`add_audio`、`update_audio`、`delete_audio`。S4 增加 `create_scene`、`update_scene`、`set_scene_style`、`delete_scene`、`add_caption`、`update_caption`、`delete_caption`、`sync_captions`、`set_element_keyframes`、`apply_animation_preset`。`group_clips` 至少需要 2 个片段并写入持久 `groupId`，分割继承分组；`ungroup_clips` 用 `groupId` 解除。`move_group` 只适用于纯叠加轨分组，以 `anchorClipId` 为目标起点，保持成员相对间距整体平移；含主轨片段的分组会拒绝自由移动。`delete_group` 删除全部成员，含主轨成员再传 `ripple:"all"` 时按主轨删除区间联动叠加、音频和字幕。主轨插入本来就会拆开跨点片段并顺延后续主轨；`insert_clip` / `delete_clip` 再传 `ripple:"all"` 时，叠加片段、音频和字幕也会从编辑点一起后移或压缩，跨越编辑点的对象按原位置拆分保留。默认 `ripple:"none"`，只改主轨，不联动跨轨内容；裁剪、移动和重排本期不波纹。一次最多 200 项；任一项失败，整批不写盘。`dryRun:true` 只返回将产生的时间线摘要。写盘后 revision 变化，已打开的工作台会自动刷新预览。

### 镜头、字幕与元素动画

时间轴仍是播放与导出的唯一权威。Scene 是镜头语义层，通过 `clipIds`（写盘后落到片段的 `sceneId`）关联一个或多个轨道片段；修改片段边界后，Scene 的 `startFrame/endFrame` 由绑定片段重新推导，不在两处维护播放时间。Scene 可记录 `purpose`、`script`、`sourceCardId`、`sourceAssetId`、`styleSlug` 和局部 `style`，镜头卡或风格卡只作为来源引用，后续卡片变化不会静默覆盖工程。

字幕是独立可编辑对象，保存全片整数帧 `startFrame/endFrame`、文本、样式、可选 `audioCueId`、`shot`、`sceneId` 和词时间戳。`sync_captions` 可按字幕现有 `audioCueId`、显式 `cueId` 或 `shotId` 重新对齐旁白；`words[].offsetFrames/durationFrames` 相对该字幕起点。TTS 提供词时间戳时标 `wordTimingSource:"provider"`；没有时按字符估算并标 `"estimated"`，允许人工修正。

从画布导入 SVG/静态选区时，来源会登记最多 200 个带稳定节点 ID、类型、标签和边界的元素；导出 SVG 的节点组使用 `data-node-id`。`set_element_keyframes` 只接受这些已登记元素，关键帧使用片段局部帧，支持 `opacity`、`transform.x/y/scale/rotation`。分割、左裁、右裁、覆盖和波纹删除会重映射元素关键帧，避免动画在剪辑后错位。`apply_animation_preset` 提供 `fade_in`、`slide_in_left`、`slide_in_right`、`rise_in`、`pop_in`、`pulse`、`highlight`。

工作台时间轴显示镜头语义轨和字幕轨。选择镜头可编辑其风格。字幕可在时间轴上拖动、裁剪、添加和删除，在属性面板修改文字、起止帧、字号、颜色、高亮色、对齐和最大宽度。选中 SVG 片段时属性面板显示已挂元素动画数量。

工作台的插入、分割、裁剪、移动、重排、替换和删除也通过 `src/motion/commands.js` 执行；AI 与人类操作共享同一套结构校验，而不是各自维护一套时间线语义。工作台本地仍保留撤销栈，保存普通片段编辑时优先把这段命令日志作为变更集提交给宿主：宿主在工程锁内按 `baseRevision` 重新读取磁盘时间轴、重放命令、统一校验后原子写盘。若 revision 已变化，整批不写并保留本地草稿。

工作台新增片段、分割出的右段和碰撞换轨会预留稳定 ID，宿主重放不会得到另一套片段/轨道标识。音频编辑、撤销/重做、预览刷新后恢复的旧草稿，或一次超过 200 条命令时，工作台会回退到整份时间轴保存；两条路径都必须通过 revision 并发校验。风格切换、素材导入和素材删除仍是独立的工程级操作，成功后会清空当前待提交命令，避免把已经写盘的改动再次重放。

## 预览、渲染与成片

- 工作台和 `motion_render` 使用同一份 `timeline.json`。预览画质可以临时调低，成片仍按工程规格导出。
- 每次渲染写入独立任务目录 `.out/jobs/<jobId>/`，不会覆盖上一版。样片和整片都保留在历史里。
- 工作台显示渲染进度、任务历史与「打开成片」；成片不会写回画布。
- 工作台返回画布后，后台任务继续轮询；再打开工作台仍能看到同一工程的历史。
- 剪辑点、字幕和音量直接在当前播放器更新。隔离预览支持场景和组件就地更新，保留播放头、编辑焦点、草稿和撤销历史。
- 如果正在输入的代码有语法错误，工作台会尽量保留出错场景的上次画面并提示文件名。其他场景仍可更新，修正后提示自动消失。首次打开没有可复用画面时会显示错误。正式导出始终读取当前工程。

## 声音

画面片段和 `audio[]` 使用同一份时间轴，音量、裁切和淡入淡出随工程保存。

- `motion_audio add` 接受工程素材文件或画布音频节点。
- `role:"bgm"` 默认降低音量，旁白区间可自动避让。
- `motion_audio analyze` 分析节拍；`motion_sync bind` 把切点/动作/音效绑到音乐；渲染后用 `motion_audio_verify` 回测音画同步。
- 工作台时间轴可拖动音频落点、改时长，在属性面板调音量和淡入淡出。

## 工程检查与剪映导出

`motion_qa {action:"audit"}` 可直接检查时间线、缺失素材、场景、字幕、旁白和元素引用。需要核对实际成片时，用 `motion_qa {action:"inspect"}` 测量帧数、黑场、停顿、闪烁、画面边缘和响度。工作台、工具和音画同步核对都优先匹配当前时间线的整片。只有旧片时仍可检查工程，或显式传 `file` 做对照。对照片的时间点以当前时间线为参照，返回 `persisted:false`，保留工程原报告。

当前版本的工具检查保存到 `.out/qa/quality/report.json` 和同目录的 `report.md`，并在 `.out/qa/report.json` 的 `quality` 字段保留一份。工作台里的临时检查不写报告。用 `motion_qa report` 或 `motion_edit query` 读取历史结果时，`stale:true` 表示报告版本与当前版本不同或版本未知。

使用局部风格时，审计和导出按场景源码及它的本地依赖检查引擎、字体和质量证据。报告包含 Scene、Clip 和帧区间。需要记录特定局部偏离时，在 `STYLE.md` 标明对象，例如 `偏离：引擎 [scene:scene-intro] canvas2d 改为 DOM，因为该段使用字体排版`。片段偏离使用 `[clip:clip-id]`。

按问题的 `issueId`、对象 ID 和 `range` 定位。先看证据与建议，再决定是否修改。黑场、静帧和文字重叠可能是有意安排。需要改动时用 `motion_edit apply` 带上最新 `baseRevision`，回执的 `affected` 列出受影响对象。报告中的 `repair` 保留历史统计，同版本重复检查只算一轮。连续三个版本仍有错误时会标记 `exhausted`，仅有提示不会触发这个状态。

工作台的「更多 → 导出剪映草稿」与 `motion_export {action:"run", format:"jianying-project"}` 从已保存的时间线生成工程，工具返回任务 ID，用 `motion_render status` 查看结果。草稿按原落点保留主轨、画面叠加、配音、BGM、音效和可编辑字幕，重叠的同类音效自动分轨。普通视频保留素材裁入点，SVG 转为透明 PNG，程序化场景和转场渲染为单独片段，动态叠加用带透明通道的 MOV。

导出目录包含草稿 JSON、`Resources/`、安装脚本和 `drawai-export.json`。在剪映专业版设置中找到「草稿位置」，在导出目录运行 `node ./install-jianying-draft.mjs "剪映草稿位置的绝对路径"`，再从剪映首页的「本地草稿」打开。安装时会创建独立草稿，时间线和素材面板均使用草稿自带的文件。换电脑时，把完整导出目录复制到目标电脑再安装。清单中会记录预渲染、关键帧缓动、音频处理和字幕样式的差异。

`motion_export {action:"run"}` 默认导出素材包，按整片拆出逐镜无声视频、独立音频文件、清单和可选 SRT。这个模式以已有成片作为画面来源。默认选择当前版本的整片。要用其他成片作对照，可显式传 `file`。

## 渲染规格与主题

- 剪辑工作台可在「更多 → 工程规格」里直接设置片长。AI 可在 `motion_project create` 传 `spec.duration`，或用 `motion_edit` 的 `set_project_spec` 设置。时长按整数帧存储，支持 230 秒等长片。仅改尺寸或帧率时保留原帧数，缩短时若现有内容会越界则拒绝。
- 规格支持 12–30 fps、偶数边长 256–1920，默认 1920×1080 / 30fps。旧短动画规格仍为 2–60 秒。
- `timeline.json` 的 `render` 控制编码与采样，默认 `crf 14 / preset slow / bt709 / scale 1 / samples 1`。`scale² × samples` 预算不超过 8。
- `motion_project create` 的 `theme` / `themeTokens` 写入 `theme.ts`；风格卡会把自身色板和字体合入主题。
- 已有动画场景从 `theme.ts` 读取色板与字体；换主题不会改写手写十六进制。

## 环境与离线

- 渲染需要 Chrome/Edge，可用 `DRAWAI_CHROME_PATH` 指定。
- 预览拼图、视频探测、导出和帧检需要 FFmpeg；可用 `DRAWAI_FFMPEG_PATH` 指定已有程序。
- 首次使用视频运行时和字体素材库需要网络。用 `motion_setup {action:"status"}` 检查视频运行时和 FFmpeg，再用 `{action:"prepare"}` 安装缺失组件；失败时查看工作台错误和宿主日志。
- 完全离线时，字体必须预先放进工程 `assets/`；不能安装新 npm 依赖；`motion_sfx` 不可用；风格参考帧若已本地安装仍可读。

在 Windows PowerShell 中，可用 `$env:DRAWAI_LONG_FORM_E2E = '1'` 后运行 `npm run test:canvas-motion-e2e`，实测 1080p、30 FPS、230 秒工程的保存重开、场景更新、录屏替换、留白、预览和 MP4 导出。

## 与旧流程的边界

| 旧 | 现在 |
|---|---|
| 空视频节点创建/打开工作台 | 画布顶栏统一入口；空白画布也能进入 |
| 每个视频节点一个工程 | 每个 `.drawai` 文档一个工程，所有页共用 |
| 镜头卡连线决定顺序和段长 | 时间轴决定顺序和段长；镜头卡只作动效参考 |
| 风格卡连线到视频 | 导入后在工作台设为整片风格 |
| `motion_render apply` 回填 clip pack | 历史成片留在工程，工作台打开；不回填、不改画布 |
| 时间轴下拉框选 shot ID/场景文件 | 「剪辑素材」区按素材类型管理 |

旧 `motion_task` 记录仍可查看和清理，但新建片子不再通过它启动。
