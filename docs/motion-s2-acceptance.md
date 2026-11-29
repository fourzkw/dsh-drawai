# 剪辑工程 S2 验收记录

> 验收日期：2026-11-28 · 合并后复验：2026-11-29 · 当前主线：`develop` @ `5d027b7`

> 状态：实现已合并进 `develop`，并在合并后重新执行真实 E2E；S2 完成。

## 1. 验收范围

对应[剪辑工作台发展规划](motion-workbench-roadmap.md)中的 S2：

- 时间轴定位、吸附、轨道锁定、关联组与剪辑语义；
- 插入、移动、裁剪、分割、覆盖、波纹删除与源时间/工程时间映射；
- 通用关键帧求值与可视化编辑；
- 基础音频上轨、编辑与混音；
- 指定帧预览、导出快照、任务状态；
- 预览与导出的图层、坐标、插值和音画时间一致性；
- 边界、联动和黄金样例回归。

高级特效、专业调色、独立字幕工作流和元素级结构化动画不在本轮范围。

## 2. 已实现

| 能力 | 实现与边界 |
|---|---|
| 源时间映射 | `timeline-time.js` 统一 `sourceFrameAt()` / `projectFrameAt()`；静态图固定映射源第 0 帧。ripple 拆分先按原片段计算源偏移，再修改工程起点。 |
| 时间轴命令 | `insert_clip`、`split_clip`、`trim_clip`、`move_clip`、`move_group`、`reorder_main_clip`、`update_clip`、`replace_clip_asset`、`group_clips`、`ungroup_clips`、`delete_clip`、`delete_group`、`delete_asset`、`move_track_layer`、`update_track`、`overwrite_clip`、`set_keyframes`、`add_audio`、`update_audio`、`delete_audio`。 |
| 锁定 | `update_track` 可锁定/解锁；锁定轨道拒绝剪辑、覆盖、关键帧和会触碰该轨的 ripple 联动。 |
| 关联组 | `groupId` 持久保存；分割继承组；`move_group` 只允许纯叠加轨分组整体平移；分组删除可按主轨区间联动。 |
| 覆盖 | `overwrite_clip` 只替换目标轨 `[startFrame, startFrame + durationFrames)`，不搬动后续片段；未传 `role` 默认主轨，显式 `opacity: 0` 原样保存。 |
| 波纹编辑 | 主轨插入、删除和分组删除可显式选择 `ripple: "all"`；默认 `none`，不隐式改动其它轨道。 |
| 吸附 | `snapTargetsOf()` / `snapFrameToTargets()` / `snapClipStart()` 只影响 UI 落点，底层仍写整数帧；目标包括时间轴首尾、片段、音频、字幕边界和播放头。 |
| 通用关键帧 | 支持 `opacity` 与 `transform.x/y/scale/rotation`，局部帧从 0 开始；支持 `linear`、`step`、`easeIn`、`easeOut`、`easeInOut`。预览、导出、命令层和工作台共用 `keyframes.js`。 |
| 关键帧重映射 | 分割、左裁、右裁、覆盖、波纹删除和片段拉长会重映射关键帧；区间边界自动补采样点，保证同一工程帧前后取值连续。 |
| 关键帧 UI | 属性面板可选择属性、在播放头记录、修改值/缓动、删除单个或清空；时间轴片段显示菱形与 `◆N`。 |
| 音频命令 | 音频上轨、位置/时长/增益/淡入淡出/源裁切/循环/旁白避让均进入命令层；非 BGM 强制 `duck=false`，音轨边界夹在片长内。 |
| 预览与导出 | 工作台 Player 与 Remotion 成片共用 `MotionMovie`、`project.js` / `workbenchPlanOf()` 的关键帧和图层数据；导出仍固定 revision 快照并进入任务状态表。 |

## 3. 关键回归

- 删除主轨中间段后，跨删除区间的视频叠加右段保持原源帧，不只保持工程长度。
- 主轨插入显式透明度 0 不再被当成缺省值 1。
- 分割后的左右片段、左裁/右裁后的片段、覆盖两侧片段以及 ripple 拆分片段，都在同一工程帧保持原关键帧值。
- 锁定轨道对直接剪辑和 ripple 联动均明确报错，不会留下部分修改。
- 预览计划与导出 composition 的 clip、关键帧和音轨数据来自同一份时间线。

## 4. 测试证据

| 命令 | 结果 |
|---|---|
| `node tools/build.mjs` | 通过 |
| `node tools/check-package.mjs` | 通过，`src/` 与 `lib/` 同步 |
| `npm test` | 通过（全量宿主、画布、媒体与回归测试） |
| `npm run test:motion-timeline` | 61 项通过 |
| `npm run test:motion-commands` | 27 项通过 |
| `npm run test:motion-workbench` | 通过 |
| `npm run test:motion-workbench-inline` | 通过 |
| `npm run test:motion-edit-host` | 通过 |
| `npm run test:motion-sync` | 15 项通过 |
| `npm run test:canvas-motion-e2e` | 通过，生成真实预览与两条独立 MP4 |

2026-11-29 在 `develop` @ `5d027b7` 重新执行 `npm run test:canvas-motion-e2e`，通过。最新真实 E2E 产物：

```text
artifacts/canvas-motion-e2e-2026-11-29T06-50-41-133Z
```

该样例在图片叠加片段上放置了 `transform.x` 关键帧。第 16 帧时，图片方块从原位置平移到第
160～220 列；真实浏览器预览和导出 MP4 的同帧都命中第 190 列，原位置重新透出主轨绿色画面。
预览为 PNG，成片为 H.264；4:2:0 色度采样会造成单个通道最多 37 的偏差，测试容差设为 48。
两条成片分别为 `job-mx1hdag7-1`、`job-mx1hect4-2`，同时校验了 640×360、30fps、30 帧、1 秒和非静音音轨。

## 5. 后续边界

- 独立字幕增删改命令、旁白替换与字幕同步属于 P1/S4；当前 `timeline.subtitles`、旁白生成和导出仍可用。
- 锚点、颜色、数值和图表元素级关键帧、动画预设属于 P1/S4；本轮只覆盖片段整体透明度与变换。
- 画布音频导入仍复用既有 `addCue` 导入适配器，写入受 `commitTimeline()` 保护；时间轴内的音频编辑已统一到 `add_audio/update_audio/delete_audio`。
- 持久撤销/重做历史仍是 S1 遗留 P1，不阻塞 S2。
- 合并后复验已完成：`check-package`、时间轴/命令专项测试和真实 E2E 均通过；S2 的完成状态以本节和 `develop` 提交历史为准。
