# 剪辑工程 S4 验收记录

> 验收日期：2026-11-28 · 分支：`feat/s4-ai-native-production` · 基线：本地 `develop` @ `dfbe8fd`

> 状态：本分支实现与自动化验收已通过；按仓库规则，合并进 `develop` 并复验后才视为 S4 完成，最终状态以 `develop` 提交历史为准。

## 1. 验收范围

对应[剪辑工作台发展规划](motion-workbench-roadmap.md)中的 S4：

- 时间轴与镜头语义的权威关系；
- 镜头卡/风格卡来源引用和 Scene 元数据；
- 旁白词时间戳、独立字幕轨和语句绑定；
- 结构化 SVG 元素的稳定 ID、元素级动画和动画预设；
- AI 与工作台复用同一套命令、校验和渲染数据；
- 60 秒 / 10 镜头知识讲解工程的结构、查询、剪辑重映射与工作台人工作业面。

## 2. 已实现

| 能力 | 实现与边界 |
|---|---|
| 镜头语义 | `native-production.js` 实现 `createScene/updateScene/setSceneStyle/deleteScene`。Scene 保存目的、讲稿、卡片/素材来源、风格和局部样式；播放时间由绑定片段推导，时间轴仍是唯一排期与导出事实。 |
| 镜头/风格来源 | Scene 可记录 `sourceCardId`、`sourceAssetId`、`styleSlug` 和 `style`。来源卡变化不会被后台静默同步到已实例化 Scene，后续同步必须走显式命令。 |
| 独立字幕 | `addSubtitle/updateSubtitle/deleteSubtitle/syncSubtitles` 管理 `timeline.subtitles`。字幕使用全片整数帧、可选 `audioCueId`、`shot`、`sceneId`、样式和词时间戳。 |
| 旁白绑定 | `motion_voice` 生成稳定 `caption-*`、`voice-*`、`narration-*` ID，并把音轨的 `shotId`、`captionId` 与字幕互相关联；`sync_captions` 可按已有 `audioCueId`、显式 `cueId` 或 `shotId` 重对齐。 |
| 词级时间戳 | provider 提供 `offsetMs/durMs` 时转换为帧并标 `provider`；没有 provider 数据时按字符/词估算并标 `estimated`，不伪装成真实对齐。 |
| 元素稳定 ID | 从画布导入 SVG/静态选区时登记最多 200 个元素（ID、类型、标签、边界）；SVG 导出组保留 `data-node-id`。 |
| 元素级动画 | `setElementKeyframes` 只允许来源素材已登记的元素 ID；关键帧使用片段局部帧，支持 `opacity`、`transform.x/y/scale/rotation` 和常用缓动。 |
| 剪辑重映射 | 分割、左裁、右裁、覆盖和跨轨波纹删除都会重映射片段级与元素级关键帧；分割后的右段从局部第 0 帧接续。 |
| 动画预设 | `applyAnimationPreset` 支持 `fade_in`、`slide_in_left`、`slide_in_right`、`rise_in`、`pop_in`、`pulse`、`highlight`，可批量作用多个元素。 |
| 渲染数据 | `buildComposition()`、工作台预览计划和 `entry.jsx` 共用 Scene、字幕、词时间戳、元素关键帧和旁白数据；字幕支持词级高亮，SVG 元素按稳定 ID 应用变换。 |
| 查询与回执 | S3 的 `query` 现在返回字幕 `audioCueId/words/style`、元素关联片段和动画；`diffTimelines()` 增加元素变化；事务回执可定位新增/修改对象。 |
| 工作台人工作业 | 时间轴增加只读镜头语义轨和可编辑字幕轨。字幕块可选中、拖动、裁剪、添加、删除；属性面板可改文字、起止帧、字号、颜色、高亮色、对齐和最大宽度。选中 SVG 片段会显示元素动画数量。 |
| 打包依赖 | 工作台预览副本包含 `native-production.js`，bundle key 覆盖该模块、关键帧工具和时间工具，避免源码更新后复用旧预览。 |

## 3. 关键回归

- 60 秒 / 30fps / 10 镜头工程可一次事务建齐 Scene、字幕、词时间戳和元素动画。
- 字幕起止帧由命令参数保留，不会退化为默认 2.5 秒；字幕按开始帧稳定排序。
- `sync_captions` 能把指定字幕对齐到指定旁白，并写回 `audioCueId`。
- 元素关键帧在 360 帧处分割后，左右两段都保留各自可见区间，右段含局部第 0 帧。
- 查询可按 Scene、字幕范围和元素 ID 返回稳定对象、时间范围及关联片段。
- `motion_voice` 生成的旁白、字幕和音轨使用同一稳定 ID，并保留缓存中的 provider 词时间戳。
- 非法 Scene 引用、未知元素、空字幕、越界字幕和越界关键帧都会在写盘前拒绝。
- 工作台预览副本具备 `native-production.js`，`src/` 与 `lib/` 同步。

## 4. 测试证据

| 命令 | 结果 |
|---|---|
| `node tools/build.mjs` | 通过 |
| `node tools/check-motion-native-production.mjs` | 通过：60 秒 / 10 Scene、字幕、词时间戳、元素动画、预设、分割重映射与查询视图 |
| `node tools/check-motion-timeline.mjs` | 61 项通过 |
| `node tools/check-motion-commands.mjs` | 27 项通过 |
| `node tools/check-motion-voice.mjs` | 29 项通过 |
| `node tools/check-motion-operation-loop.mjs` | 通过 |
| `node tools/check-motion-workbench-host.mjs` | 通过 |
| `node tools/check-motion-workbench-inline.mjs` | 通过 |
| `node tools/check-package.mjs` | 通过：`src/`、`lib/` 与工具注册同步 |
| `npm test` | 通过；`pretest` 已加入原生制作验收脚本 |

## 5. 边界与未执行项

- 元素级动画当前只支持从画布导入的 SVG 内部节点，不支持任意 AI 生成可执行组件。
- 词时间戳来自 provider 或按字估算，本轮没有接入强制对齐服务，也没有把估算值提升为真实对齐证据。
- Scene 与卡片来源只保留引用，不自动把镜头卡/风格卡的后续变更回写到工程。
- 本轮自动化验证了 60 秒工程结构、命令、查询、预览计划和真实工作台构建；**尚未导出完整 60 秒 MP4 成片**。真实视觉/音频质量检查和局部修复留给 S5；后续真实渲染验收必须单独记录，不能由结构测试代替。

## 6. 后续依赖

- S5 复用 Scene、字幕、元素关键帧和 `clipId/elementId` 定位能力，建立统一问题清单、局部修复和差异复验。
- S6 才进入可编程动画组件、专业效果、参数化批量生产与规模化性能优化。
