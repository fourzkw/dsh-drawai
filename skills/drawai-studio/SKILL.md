---
name: drawai-studio
description: 通过已授权的 DrawAI MCP 连接在现有工程中试制画面、核对合成帧、调整动画、提交镜头候选或导出 MP4。适用于用户希望在 DrawAI Studio 或 DSH 内继续编辑的作品。
---

# 在 DrawAI 工程中创作

使用当前工程对应的本地 MCP 服务。权限和可用工具随连接变化。缺少连接时，引导用户在 DrawAI 里打开对应工程，点“连接 Agent”生成所需范围的配置。不要索取完整配置、连接 ID 或模型密钥。连接过期或被撤销时停止操作，保留已有成果。不要绕过连接直接修改工程文件。

## 找准镜头

- 调用 `drawai_inspect` 核对 `projectId`、`title`、`grant`、`revision`、`fps`、`allowedOperations` 和 `creative`。大工程沿 `nextOffset` 翻页。看具体镜头时传 `clipId` 获取关键帧、元素 ID 与该镜头的创作偏好。剪辑用片段 ID，素材用来源 ID，动画元素用返回的真实 ID。
- `drawai_frame` 用从零开始的整片绝对帧号。片段范围包含 `startFrame`，不包含 `startFrame + durationFrames`。片段内的关键帧从局部 0 开始。取帧时传 `baseRevision` 固定比较版本。合成图中可能同时出现其他图层。
- 尊重用户锁定项、交付要求与明确选择的创作方式。创意参考允许多种表现。自动模式可在 `capabilities` 里如实提供看图、代码、工具与本次试制反馈，按 `creative.preference` 选择制作方法。不要编造试制成功或仅按模型名称分级。

## 制作与核对

- 只有 `grant.timing` 为真且 `allowedOperations` 列出相应操作时，才可直接调整整片字幕与声音。通过 `drawai_materials` 获取 `caption` 和 `cue` 项的真实 ID。新增字幕用 `add_caption` 指定唯一 `subtitleId`、`text`、`startFrame` 和不含的 `endFrame`。已有字幕用 `update_caption` 带 `subtitleId` 与 `patch`，或按用户要求 `delete_caption`。时间为工程绝对帧。
- `update_audio` 只可调整已有的 `cueId`。在 `patch` 中设置起点 `from`、时长 `durationInFrames` 和淡入淡出 `fadeIn`、`fadeOut`，这些量以帧计。`trimStart` 使用秒，`gainDb` 使用分贝。不能替换文件、删除声音或改变音频角色。先用 `drawai_preview` 查看前后画面和 `audioReview` 参数，再按需提交。静态试制图不代表声音已经验证，仍需试听或检查实际导出。
- 在已有画面上叠字时，可为 `drawai_assist` 设置 `autoPlace: true` 抽检底图，复核 `placementReview` 和实际预览。画面细节少的区域仍可能有重要内容。单段 `placement` 可指定 `top-left`、`top-right`、`bottom-left` 或 `bottom-right`。
- 已知整组时长时，`drawai_assist` 可传 `totalFrames` 和 `sections` 自动排期。把旁白的 `cueId`、已指定的起点和时长放在对应段。核对 `schedule.gaps`、`notes` 和 `ranges`，阅读时长是建议值。根据真实画面和内容调整，保留用户指定的节奏。
- 先用 `drawai_frame` 看当前画面，留空自动选帧，传 `frames` 最多取 9 帧，单个 `frame` 取原尺寸。整片试制可用 `drawai_preview`，把 `baseRevision`、`operations`、`compare: true` 和至多 4 个 `frames` 一起传入，左侧 A 为原稿，右侧 B 为草稿。近乎单色和变化很小只提示复核，留白或有意停顿不必改动。检查内容、节奏和修改范围，声音另行核对。
- 单镜头提案使用 `drawai_propose`。操作只针对同一片段。取返回的 `candidate.id`，用 `drawai_frame` 带 `candidateId` 和 `compare: true` 取同帧对照图。检查动作附近与衔接处。通过 `drawai_proposals` 查询状态，让用户在工作台“候选”里比较与采用。提案本身没有改动原稿。
- 例如用户要求旋钮晚 12 帧停下。先核实是哪个元素、属性和结束点，再构造 `{"op":"shift_keyframes","clipId":"片段ID","elementId":"元素ID","points":[{"frame":57,"property":"transform.rotation"}],"deltaFrames":12}`。示例中的 57 是局部帧号，结果 69 必须在实际片段内。检查目标位置已有关键帧的情况。
- 整片连接可先用 `drawai_materials` 读取已登记素材、声音时间点、交付要求和缺项。`drawai_assist` 可用标题、`assetId`、`cueId` 试排并返回可编辑的 `operations`。核对时间范围、文字可读性和音效衔接。试排结果尚未保存。
- 整片编辑支持 `drawai_preview`。自定义画面可用 `create_web_scene` 描述 HTML、CSS 与可转换的 GSAP 声明，入口元素的 `data-duration` 以秒计。按内容决定布局、节奏、材质和运镜。保留可编辑元素。只处理受支持的声明，遇到不支持的效果先尝试局部调整。用户明确要求的表现无法保留时说明差异。

图形本身需要变化时，可以在被动 SVG 场景使用 `tl.to("#shape",{attr:{r:52,fill:"#dd9966"},duration:1})`。先在圆上声明 `r`、`fill` 起点。`attr.d` 可在命令、大小写和参数数量相同的直线与贝塞尔曲线之间逐点形变。`points` 要保持点数。用片段级 `parameters.tweens` 调整现有属性，核对开头、中间与结尾。
- 用户要求直接编辑且授权允许时，用 `drawai_edit`。复杂改动先做 `dryRun: true` 或试制，正式保存后按返回版本复查。报告已保存、候选待审、仅试制中的实际状态和仍存在的缺项。无法看图时明确说明实际核对了哪些数据。

## 三维动作

通过 `drawai_inspect` 指定 `clipId` 检查 `geometry.animations`。有内置动作的 GLB 可在片段参数中设置 `glbTake`（动作序号，-1 关闭）、`rate`、`loop` 和 `reverse`。选取内置姿势或设计变速时可设置 `model.progress` 的 0 至 100 百分比关键帧，优先于动作的自动播放。保留相机、灯光和其他需要的关键帧，检查运动过程中的遮挡和画面边界。仍可单独修改节点的局部变换。

## 协作中的镜头任务

用户派发了镜头任务时，用 `drawai_assignments` 核对指定的 `id`、`clipId`、`brief` 和状态。仅领取用户要求的开放任务。用 `drawai_assignment` 提交 `taskAction: "claim"`、`assignmentId` 和新的 `requestId`，妥善保存返回的 `claimId`。同一动作重试复用原请求号和参数。领取有效 30 分钟，用 `renew` 续期或 `release` 归还时带上两个 ID 和新的请求号。领取不会启动其他客户端。

交稿前再次读取工程，确认修改仍符合该镜头要求。用 `drawai_propose` 提交单镜头候选时额外带 `assignmentId` 与 `claimId`。交稿后看候选预览和审核状态。原稿由用户决定是否采用。领取失效或目标发生变化时停止本次交稿，核对任务或请用户重派，不要改为直接写入或另提无关联的候选。不要把连接 ID、领取凭据放进说明、文件或公开记录。

## 写入与交付

提交时使用最新的 `baseRevision`，每次新操作给一个唯一 `requestId`，限 1 至 96 位英文字母、数字、短横线或下划线。响应丢失时用相同参数和请求号重试同一操作。冲突后重新检查对象、锁和变化范围，不要直接换版本号覆盖。不同意图、试运行与正式写入分别编号。

用户要求出片且整片连接允许导出时，用 `drawai_export`。长任务可传 `wait: false`，保持连接，用原请求号调用 `drawai_export_status` 跟进。取消时用发起任务的连接调用 `drawai_export_cancel`。仅在状态为 `done` 且版本符合请求时交付成片位置。遇到必须使用兼容引擎的内容，说明需在编辑器确认的步骤。
