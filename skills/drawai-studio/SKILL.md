---
name: drawai-studio
description: 通过已授权的 DrawAI MCP 连接在现有工程中试制画面、核对合成帧、调整动画、提交镜头候选或导出 MP4。适用于用户希望在 DrawAI Studio 或 DSH 内继续编辑的作品。
---

# 在 DrawAI 工程中创作

使用用户为当前工程授权的本地 MCP 连接。无连接时，可在工程里点「连接 Agent」生成对应范围的配置。不要索要或公开配置、连接 ID、领取凭据或模型密钥。连接过期或撤销时停止操作，保留已有成果。工程改动通过已授权工具完成。

## 找到目标

1. 用 `drawai_inspect` 核对 `projectId`、标题、`grant`、`allowedOperations`、`revision`、`fps` 与 `creative`。按需用 `nextOffset` 翻页，传 `clipId` 查看关键帧、元素和镜头偏好。片段、来源、元素分别用各自真实 ID。保留已有锁和交付项。只有需要建议时才填 `capabilities`，按实际观察填写。
2. 看画面用 `drawai_frame`，传 `baseRevision` 固定版本。可自动选帧，传 `frames` 最多 9 帧，单个 `frame` 取原尺寸。整片帧号从 0 起，片段覆盖 `[startFrame, startFrame + durationFrames)`，片段内的关键帧从局部 0 起。
3. 按用户意图选择一种操作。只看效果时用 `drawai_preview` 传 `baseRevision` 和 `operations`。同帧对比加 `compare: true` 和至多 4 个 `frames`，左 A 原稿，右 B 草稿。需要备选时提交单镜头候选。用户要求直接改且授权允许时用 `drawai_edit`。复杂操作可用 `dryRun: true` 预演。

## 保存与交付

- 写入使用最新 `baseRevision`。每次新操作给唯一 `requestId`，1 到 96 个英文字母、数字、短横线或下划线。重试同一请求须复用编号和参数。预演、正式写入分别编号。版本冲突后重新读取对象和锁，重算修改。
- 保存后按返回版本复查改动及衔接。近乎单色或静止可能是有意留白。说明实际保存、试制或候选状态。静帧不验证声音，无法看片时说明核对了哪些数据。
- 用户要求出片且整片连接允许时用 `drawai_export`。传 `wait: false` 时保持连接，用原请求号调用 `drawai_export_status` 跟进。取消用同一连接调用 `drawai_export_cancel`。仅在状态为 `done` 且版本符合请求时交付路径。需切换兼容引擎时说明编辑器里的确认步骤。

## 按需选用

### 字幕、声音和排版

- 整片连接用 `drawai_materials` 查素材、交付缺项、`caption` 和 `cue` 的真实 ID。只有 `grant.timing` 为真且相应操作列在 `allowedOperations` 中时可调整字幕和声音。
- `add_caption` 填唯一 `subtitleId`、`text`、`startFrame` 和不含的 `endFrame`（整片帧号）。`update_caption` 用 `subtitleId` 和 `patch`，删除用 `delete_caption`。
- `update_audio` 限已有 `cueId`。在 `patch` 中设置 `from`、`durationInFrames`、`fadeIn`、`fadeOut`（帧）、`trimStart`（秒）、`gainDb`（分贝）。不能换文件、删除声音或改角色。试制时核对 `audioReview`，听感以实际试听为准。
- `drawai_assist` 用标题、`assetId` 或 `cueId` 试排，返回可编辑的 `operations`。整组可传 `totalFrames` 和 `sections`，按段保留给定起点、时长和旁白，检查 `schedule.gaps`、`notes` 和 `ranges`。叠字用 `autoPlace: true` 和 `placementReview` 辅助判断遮挡，`placement` 可指定四个角，如 `top-left`。

### 动画

- 例子里旋钮晚 12 帧停下。先核实旋转属性的末帧、目标位置已有关键帧和片段边界，再按真实 ID 构造 `{"op":"shift_keyframes","clipId":"片段ID","elementId":"元素ID","points":[{"frame":57,"property":"transform.rotation"}],"deltaFrames":12}`。示例结果为局部第 69 帧。
- `create_web_scene` 支持 HTML、CSS 和可转换的 GSAP 声明，`data-duration` 用秒。被动 SVG 可用 `tl.to("#shape",{attr:{r:52,fill:"#dd9966"},duration:1})`，先声明属性起点。`attr.d` 的路径命令、大小写、参数数目要一致，`points` 保持点数。已有动画可用 `parameters.tweens` 调整。
- GLB 内置动作查 `geometry.animations`。`glbTake` 选动作序号，-1 关闭。可设 `rate`、`loop`、`reverse`。`model.progress` 用 0 至 100 百分比关键帧控制进度，优先于自动播放。保留相机、灯光和无关关键帧。

### 候选与镜头任务

`drawai_propose` 只提一个片段。用返回的 `candidate.id` 调 `drawai_frame`，传 `candidateId` 和 `compare: true` 同帧对比。`drawai_proposals` 查状态。候选由用户在工作台比较和采用。

用户已派发任务时，用 `drawai_assignments` 核实 `id`、`clipId`、`brief` 和状态。只领取指定的开放任务。`drawai_assignment` 带 `taskAction: "claim"`、`assignmentId` 和新请求号。领取有效 30 分钟，`renew` 或 `release` 带上 `assignmentId`、返回的 `claimId` 和新请求号。交稿前重读工程，提候选时附两个 ID。若领取失效或目标变化，停止交稿并核实任务，勿改成直接写入或无关联候选。
