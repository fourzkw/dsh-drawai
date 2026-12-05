# 剪辑工程 S5 验收记录

> 验收日期：2026-11-28 · 合并后真实成片复验：2026-11-29 · 当前主线：`develop` @ `5d027b7`

> 状态：实现已合并进 `develop`，“注入问题 → 完整成片 → 定位 → 局部修复 → 重导出 → 复检”的真实闭环已通过。本轮字幕定位修复与验收脚本尚未提交，按仓库规则提交后才标记最终完成。

## 1. 验收范围

对应[剪辑工作台发展规划](motion-workbench-roadmap.md)中的 S5：

- 确定性工程校验与视觉/音频启发式检查分层；
- 统一问题 ID、严重性、对象、时间范围、证据、建议和置信度；
- 片段级/元素级关键帧与区间观察；
- 通过统一命令层做局部修复，保留 revision、锁定与差异约束；
- 持久修复轮次上限、帧检过期识别和人工介入提示；
- 注入错误样例下的定位、修复、无关内容保留和可重复性回归。

## 2. 已实现

| 能力 | 实现与边界 |
|---|---|
| 工程质量审计 | `quality.js` 汇总 `validateProjectTimeline()`、素材文件存在性、Scene/字幕/旁白/元素引用、空 Scene 和缺失音轨文件。 |
| 检查分层 | `analysis.deterministic` 记录时间线与工程文件检查；`analysis.heuristic` 记录帧检版本、帧检结论、是否过期和证据路径。两类问题都在同一份清单中保留来源。 |
| 稳定问题定位 | 每条问题包含 `issueId`、`severity`、`code`、`detector`、`objectType/objectId`、可定位时的 `sceneId/clipId/elementId/trackId`、`range`、`evidence`、`recommendation` 和 `confidence`。同一输入的 `issueId` 稳定并自动去重。 |
| 帧检归并 | 复用 `qa.js`/`pixelqa.js` 的帧数、黑场、静止、动能量、空画面、闪烁、安全区、色带、AA、字体和音频检查；按消息/证据中的 shot、clip 与秒数映射到片段和 Scene。 |
| 帧检过期 | 帧检报告写入 `timelineRevision`。当前工程 revision 已变化时，旧帧检不再作为有效证据，只返回 `render_stale` 提醒重新出片复查。 |
| 报告 | 独立报告写入 `.out/qa/quality/report.json`、可读摘要 `report.md`，并镜像到 `.out/qa/report.json` 的 `quality` 字段。`motion_qa report` 优先返回质量报告，兼容旧帧检报告。 |
| 关键帧观察 | `motion_edit query {select:"keyframes"}` 同时返回片段级和元素级关键帧，含 `clipId/elementId/scope/localFrame/globalFrame/property/value/easing`；`range` 按全局帧过滤。 |
| 差异回执 | `diffTimelines()` 的片段视图包含完整片段级与元素级关键帧，关键帧数值变化不再被“数量相同”掩盖。 |
| 局部修复 | 审计本身不写时间线。AI 根据 issue 调用 `motion_edit apply`，继续使用 `baseRevision`、整批原子校验、轨道锁定和 `affected` 差异回执。 |
| 轮次限制 | `.out/qa/quality/loop.json` 持久记录 `startRevision/revision/attempts/status/history`。同一 revision 重复审计不重复计数；每出现一个新 revision 记一轮，最多 3 轮；仍未通过标记 `exhausted`，提示人工介入。 |
| 工具接入 | `motion_qa` 支持 `audit`、`inspect`、`report`；`inspect` 帧检完成后自动审计并写报告。`motion_edit query` 支持 `quality` 和 `keyframes`。 |
| 字幕修复缺陷 | 修复 `update_caption` 更新起止帧时写入错误字段的问题；现在 `startFrame/endFrame` 会真正落盘，局部修复字幕越界和重叠可被自动化验证。 |

## 3. 关键回归

- 注入缺失 Scene、未知 SVG 元素、空字幕、字幕重叠、越界字幕、缺失旁白/Scene/素材引用、缺失素材文件和空 Scene，均返回可定位对象与帧范围。
- 帧检 `black`、`energy`、`margin-left`、`audio-peak` 和 `font` 能映射到片段/Scene，保留证据、建议与相应置信度；`pass` 检查不进入问题清单。
- 同一输入审计两次的 `issueId` 集合完全一致，题单内无重复 ID。
- 旧 revision 的帧检只产生 `render_stale`，不会把旧画面的黑场或字体问题冒充当前工程结论。
- 片段级和元素级关键帧都能按全局帧区间、clip ID 或 element ID 查询。
- 修改关键帧后 `diffTimelines()` 返回前后完整关键帧，而不是只比较数量。
- 一组字幕、Scene 和片段引用修复后审计通过；差异只涉及目标片段、两条字幕和空 Scene，未涉及素材与音轨不变。
- 锁定轨道上的关键帧修复被命令层拒绝，原时间线不变。
- 修复轮次按 `r1 → r2 → r3` 增加，同 revision 重复审计不增加，第三轮仍有错误时标记 `exhausted`。
- 真实宿主工具完成 `motion_qa audit`、`motion_qa report`、`motion_edit query quality/keyframes` 的读写闭环。

## 4. 测试证据

| 命令 | 结果 |
|---|---|
| `node tools/build.mjs` | 通过 |
| `node tools/check-package.mjs` | 通过：`src/`、`lib/` 与工具注册同步 |
| `node tools/check-motion-quality.mjs` | 通过：13 项质量闭环检查 |
| `node tools/check-motion-qa.mjs` | 通过：16 项帧检与真实样片检查 |
| `node tools/check-motion-native-production.mjs` | 通过：60 秒 / 10 Scene 结构、字幕、元素动画与查询 |
| `node tools/check-motion-timeline.mjs` | 61 项通过 |
| `node tools/check-motion-commands.mjs` | 27 项通过 |
| `node tools/check-motion-operation-loop.mjs` | 通过 |
| `node tools/check-motion-edit-host.mjs` | 通过 |
| `node tools/check-motion-workbench-host.mjs` | 通过 |
| `node tools/check-motion-workbench-inline.mjs` | 通过 |
| `npm test` | 通过；`check-motion-quality.mjs` 已纳入全量测试链 |
| `npm run test:motion-s4s5-e2e` | 通过：1800 帧真实成片、注入安全区问题、单片段修复、重导出与终版 `pass` |

第一次全量 `npm test` 在 `check-motion-boundaries.mjs` 的 Windows 原子重命名处出现一次 `EPERM` 文件占用；该脚本单独复跑通过，随后第二次完整 `npm test` 全部通过。该项按环境偶发文件占用记录，不视为代码回归。

## 5. 真实闭环与边界

2026-11-29 在 `develop` @ `5d027b7` 执行 `npm run test:motion-s4s5-e2e`，产物位于：

```text
artifacts/motion-s4s5-e2e-2026-11-29T07-05-52-377Z
```

闭环结果：

| 环节 | 证据 |
|---|---|
| 首版真实成片 | `job-mx1hwzqo-2`，1280×720 / 30fps / 1800 帧；在左侧安全区注入一条覆盖全片的 `edge-marker` |
| 首版审计 | 质量 `warn`，`render_margin_left` 的范围为 `[0,1799)`；识别为可定位警告，其余为设计空拍 info |
| 局部修复 | `tx-58765dd5-4c0e-4260-837b-c484c8161393`，revision `51c022e208adb313 → c9fb85f888a4391b`；`affected.clips` 仅 `chart-clip`，audio/subtitles/scenes 均为空 |
| 终版重导出 | `job-mx1i0q3t-3`，1800 帧 / 60.100 秒；质量 `pass`，14 项检查通过，0 error / 0 warning |
| 终版证据 | 四边安全区干净、动能量正常（最低一镜中位 1.06）、无色带、无闪烁、无黑场；响度 -14.7 LUFS，真峰值 -1.9 dBTP |
| 成片指纹 | 35,246,155 bytes；SHA-256 `89c71e329498cb57f2bf23ba6dc2e545b1e95ddf4862cf0943eb29f9a0cf6ec8` |

这一轮还暴露出一个确定性检查没有覆盖、但人工复核能立即发现的缺陷：字幕曾因共享渲染器误用 `AbsoluteFill` 而垂直居中，遮挡标题。修复落在 `src/motion/entry.jsx` 并同步重建 `lib/motion/entry.jsx`；真实成片新增底部/中段像素断言（Y=110.69 / 203.23），后续回归不能只依赖 `pass` 文本。

仍保留的边界：

- 视觉/音频检查复用现有确定性/启发式帧检，不等同于审美评审或模型级内容理解。问题带置信度，低置信度结论需要人工复核。
- 质量报告不会自动改写时间线，也没有无确认的自动修复。AI 必须显式调用统一命令层，并继续受 revision、锁定和“一次事务最多 200 操作”的限制。
- 修复轮次按工程 revision 变化计数。用户或其它工具在同一质量闭环期间的人工修改也会形成新 revision；这会把轮次推向上限，但不会覆盖修改，最终以 `exhausted` 要求人工判断。
- 片段级差异现在包含完整关键帧；Scene/字幕/音轨仍有各自的差异粒度，尚未提供逐属性 patch 列表。
- 本轮注入的是视觉警告而非渲染失败；确定性结构错误、过期 revision 和锁定冲突仍由专项测试覆盖，不能用真实样片代替这些边界测试。

## 6. 后续阶段

S0–S5 已覆盖工程基础、剪辑渲染、AI 操作闭环、原生制作和质量闭环。规划只剩 **S6 高级能力**：可编程组件、专业效果、参数化批量生产、性能扩展与安全隔离。S6 应先依据性能基线和真实制作需求确定瓶颈，不提前引入任意宿主代码执行。
