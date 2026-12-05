# 剪辑工程 S0 基线与差距审计

> 审计日期：2026-11-28  
> 原始审计基线：`develop` @ `170785d`，工作区干净
> S1 收口：2026-11-28，统一提交边界与验收样例已补齐
> 对应规划：[剪辑工作台发展规划与优化方案](motion-workbench-roadmap.md)
> 结论：S0 已完成；S1 本轮验收缺口已关闭。持久撤销历史等领域增强不阻塞 S2。
> S2 进展：关键帧、覆盖、吸附、锁定与音频命令见 [S2 验收记录](motion-s2-acceptance.md)；本文件第 3 节保留审计当时状态。

## 1. 审计范围与方法

本次只做代码定位、测试基线和差距记录，不修改业务行为。证据来自当前源码、默认测试集、专项测试和真实画布到成片 E2E。

当前本地 `develop` 领先 `github/develop` 13 个提交，尚未推送或合并远端。本文记录的是本地分支状态，不能视为已发布能力。

## 2. 现有调用链

```mermaid
flowchart LR
  Doc[.drawai 文档] --> ProjectId[持久 project.id]
  ProjectId --> ProjectDir[.drawai-motion/v2/canvas-&lt;id&gt;/]
  ProjectDir --> Timeline[timeline.json]

  Canvas[画布选区] --> Import[canvas-import.js]
  Import --> Assets[assets/]
  Import --> Timeline

  UI[工作台 UI] --> Commands[commands.js]
  AI[motion_edit] --> Commands
  Commands --> Ops[timeline-ops.js]
  Ops --> Save[revision + 原子写盘]
  Save --> Timeline

  Timeline --> Composition[buildComposition]
  Composition --> Preview[preview.js]
  Composition --> Render[render.js]
  Render --> QA[qa.js / pixelqa.js]
```

核心模块：

| 层 | 当前实现 |
|---|---|
| 工程身份 | `src/motion/canvas-project.js`：文档 ID 定位、空白时间线、同文档串行锁 |
| 持久化 | `src/motion/project.js`：读取、revision、临时文件 rename 原子写 |
| 时间线模型 | `src/motion/timeline-ops.js`：多轨、主轨磁吸、叠加轨、裁剪、波纹、分组 |
| revision | `src/motion/timeline.js`：规范化内容的稳定哈希 |
| 命令层 | `src/motion/commands.js`：14 个 L1 命令、批量事务、结构校验 |
| 素材导入 | `src/motion/canvas-import.js`：原文件优先、SVG 快照、来源版本去重 |
| 工作台 | `src/motion/workbench.js`、`workbench-runtime.jsx` |
| 渲染 | `src/motion/entry.jsx`、`preview.js`、`render.js`、`jobs.js` |
| 音画 | `src/motion/audio.js`、`voice.js`、`sync.js`、`audiomix.js` |
| 质检 | `src/motion/qa.js`、`pixelqa.js` |

## 3. 能力矩阵

状态定义：**已实现**表示有代码和运行证据；**部分实现**表示主路径可用但边界未统一；**缺失**表示当前没有对应领域模型或命令。

| 能力 | 状态 | 证据与边界 |
|---|---|---|
| 一份画布一个工程 | 已实现 | 工程目录由文档持久 ID 生成；E2E 验证改名、移动和跨页仍复用同一工程 |
| 画布入口与工作台会话 | 已实现 | 工作台 token、同源校验、只读保护、跨页复用均由 E2E 覆盖 |
| 画布素材导入 | 已实现 | 静态选区生成 SVG；图片/视频优先复制原文件；`originKey + versionHash` 去重并保留旧版本 |
| 稳定素材与片段 ID | 已实现 | 导入素材生成 `source-*`；片段插入、分割、换轨可接受调用方稳定 ID |
| 整数帧时间模型 | 已实现 | 时间轴使用帧；裁剪同时维护 `startFrame`、`durationFrames` 和 `inOffset` |
| 主轨与叠加轨 | 已实现 | 主轨连续、叠加自动分轨、跨轨移动、整体层级交换 |
| 基础剪辑命令 | 已实现 | `insert/split/trim/move/reorder/update/replace/group/ungroup/delete/move_track_layer` |
| 跨轨联动 | 已实现 | 主轨插入/删除与分组删除可显式 `ripple:"all"`，同步叠加、音频和字幕 |
| UI 与 AI 共用命令语义 | 已实现 | 工作台命令日志和 `motion_edit` 都进入 `applyTimelineCommands()` |
| revision 与冲突检测 | 部分实现 | `motion_edit`、命令集保存、工作台删除素材有校验；音频、同步、旁白和整份保存仍需统一 |
| 原子写盘 | 已实现 | `writeTimeline()` 写同目录临时文件后 rename |
| 全路径结构校验 | 部分实现 | 命令层保存前校验；直接调用 `writeTimeline()` 的路径没有统一门禁 |
| 工作台整份保存 | 部分实现 | 有 `baseRevision`，但没有文档锁，且跳过命令层的字段约束 |
| 工程规格与风格写入 | 部分实现 | `motion_project create/theme` 和 `style` 动作未统一文档锁与 revision |
| 音频与旁白 | 部分实现 | 功能可用；`motion_audio`、`motion_sync`、`motion_voice` 直接读写时间线，未进入统一提交边界 |
| 字幕 | 部分实现 | `timeline.subtitles`、旁白生成和导出可用；没有独立字幕命令 |
| 通用关键帧 | 缺失 | 当前只有片段属性、场景内部动画和音乐动作锚点，没有通用关键帧模型与命令 |
| 转场 | 缺失 | 片段级转场没有持久字段、命令或渲染语义 |
| 场景参数化 | 缺失 | 程序化场景可上轨，但没有公开参数 schema 和片段级参数覆盖 |
| 预览与成片导出 | 已实现 | 共用时间轴和 Remotion 合成；真实 E2E 生成两张预览和两条 MP4 |
| QA | 已实现 | 黑场、静止、动能量、空白、安全区、响度、色带、抗锯齿和字体检查 |
| QA 机器定位 | 部分实现 | 可定位到镜头/时间范围；尚未统一返回 `clipId/trackId/sceneId` |
| 撤销/重做 | 部分实现 | 工作台内存历史可用；工程层没有持久事务历史或跨会话恢复 |

## 4. 测试基线

以下命令在审计基线全部通过：

| 命令 | 结果 |
|---|---|
| `node tools/check-package.mjs` | 通过 |
| `npm test` | 通过 |
| `npm run test:motion-commands` | 17 项通过 |
| `npm run test:motion-timeline` | 48 项通过 |
| `npm run test:motion-sync` | 15 项通过 |
| `node tools/check-motion-edit-host.mjs` | 通过 |
| `node tools/check-motion-boundaries.mjs` | 通过 |
| `node tools/check-canvas-motion-e2e.mjs` | 通过，生成真实 MP4 与预览 |

E2E 产物位于 `artifacts/canvas-motion-e2e-2026-11-28T12-42-54-221Z`，覆盖一份工程、两份画布、跨页复用、素材导入、预览和成片。

## 5. 当前 S1 缺口

### P0：缺少唯一时间线提交协调器

当前存在多条持久化写路径：

- `motion_edit apply`：有文档锁、revision 和命令校验，是现有最完整路径。
- 工作台命令集保存：有锁和 revision，但重复实现协调逻辑。
- 工作台整份保存：有 revision，没有文档锁。
- 工作台风格切换：没有 revision 校验。
- `motion_project create`：可能连续写时间线、主题和说明文件，未统一锁。
- `motion_audio`、`motion_sync`、`motion_voice`：直接读时间线后 `writeTimeline()`。
- 画布导入：调用方通常持锁，但导入函数自身不校验传入基准版本。

风险是两个入口交错时覆盖新内容，或绕过命令字段约束写入结构错误的时间线。

### P0：结构校验不是写盘门禁

`validateProjectTimeline()` 可以检查主轨数量、非法引用、片段越界、视频源时长、音频和字幕范围；当前只有命令层在保存前调用它。直接 `writeTimeline()` 的路径不会自动校验。

### P1：事务历史不持久

工作台撤销/重做只保存在当前页面内存。关闭、刷新或另一个客户端写入后，无法恢复同一事务历史。工程层已有 revision，但没有事务 ID、操作日志或持久快照。

### P1：领域命令覆盖不完整

音频、字幕、轨道状态和场景参数仍没有完整命令。它们可以在 S1 后按 S2/S3 逐项增加，不应混入 S1 提交边界改造。

## 6. S1 实施切片

### S1-A：统一时间线提交边界

目标：任何时间线写入都经过同一个函数，自动完成文档锁、revision 检查、结构校验和原子写盘。

计划：

1. 新增 `timeline-commit.js`，提供 `commitTimeline()`。
2. 支持两种提交：整份时间线、命令集。
3. 返回统一结果：`conflict`、`previousRevision`、`revision`、`timeline`、`applied`、`warnings`。
4. `writeTimeline()` 默认执行 `validateProjectTimeline()`，阻止非法结构落盘。
5. 迁移工作台保存、风格切换、`motion_project`、`motion_audio`、`motion_sync`、`motion_voice` 和 `motion_edit`。
6. 为整份保存和领域工具增加可选 `baseRevision`；已有调用保持兼容，新写入优先携带版本。

### S1-B：回归测试

至少覆盖：

- 非法时间线无法通过整份保存或命令保存落盘；
- revision 冲突返回统一结果，磁盘不变；
- 两个提交交错执行时按文档锁串行；
- 命令批次中途失败整批不写；
- `motion_edit` 与工作台保存读写同一 revision；
- 工程保存后重新打开，素材、片段、分组和音轨一致。

### 不在本次 S1 范围

- 通用关键帧与转场；
- 音频/字幕/轨道状态命令化；
- 场景参数 schema；
- 持久撤销历史和数据库迁移；
- 工作台 UI 大规模拆分。

## 7. 结论

当前代码已经具备 S1 所需的大部分基础：稳定素材 ID、整数帧、命令事务、revision、原子写和渲染一致性。S1 不需要重建工程模型，应先补一个唯一提交协调器，把现有能力收口到所有持久化写入口。

完成 S1-A/S1-B 后，S2 再补音频、字幕、轨道和剪辑语义，S3 扩展 AI 查询与可观察性，避免在写入口不统一时继续增加命令。

## 8. S0/S1 验收结果

### S0：已完成

| 验收项 | 结果与证据 |
|---|---|
| 分支、提交和代码地图 | 已记录审计基线；调用链与模块职责见第 2 节和 [架构文档](motion-architecture.md) |
| 能力逐项定性 | 第 3 节按“已实现 / 部分实现 / 缺失”给出代码位置和边界 |
| 最小样例 | `tools/check-canvas-motion-e2e.mjs` 现覆盖多轨、图片、视频、图表、程序化动画和真实音轨 |
| 测试基线 | 全量测试与真实画布到成片 E2E 均可运行，结果见下表和本节产物 |
| 复用与改造建议 | 结论是不重建时间线模型，先收口提交边界；S1 已按此执行 |

最新 E2E 产物位于
`artifacts/canvas-motion-e2e-2026-11-28T13-45-16-657Z`，生成两份预览和两条真实 MP4；
轻量音轨约 1 秒且非静音，程序化动画在第 22、27 帧位于预期位置，重新打开工程后素材和音轨仍在。
该目录属于本机验证产物，按仓库约定不提交。

### S1：本轮验收切片已完成

| 验收项 | 结果与证据 |
|---|---|
| 唯一时间线写入口 | 所有产品源码写入都经过 `commitTimeline()`；回归测试会扫描 `src/`，发现直接调用 `writeTimeline()` 即失败 |
| 文档锁、revision、结构校验、原子写 | 在同一临界区完成；11 项提交器回归覆盖冲突、并发、非法结构、回滚和副作用顺序 |
| 工程初始化幂等 | `createIfMissing` 只创建一次；已有工程只读取返回，不覆盖磁盘内容 |
| 保存往返 | 素材、片段、分组、变换和音轨保存后重新打开保持一致，revision 与底层素材文件可校验 |
| 人类与 AI 共用边界 | 工作台保存、`motion_edit`、导入、风格、音频、同步和旁白都进入同一提交器 |
| 最小纵向链路 | 真实 E2E 覆盖画布素材导入、多轨编辑、预览、两版成片、音频和程序化动画 |

本次收口补测全部通过：

| 命令 | 结果 |
|---|---|
| `node tools/build.mjs` | 通过 |
| `node tools/check-package.mjs` | 通过，`src`/`lib` 同步 |
| `npm test` | 通过 |
| `npm run test:motion-commit` | 11 项通过 |
| `npm run test:motion-sync` | 15 项通过 |
| `npm run test:audio-host` | 通过 |
| `npm run test:motion-workbench` | 通过 |
| `npm run test:canvas-motion-e2e` | 通过，生成真实预览与 MP4 |

### 进入 S2 时的遗留 P1

- 撤销/重做目前是工作台内存历史，尚无跨会话持久事务日志。
- 音频、字幕、轨道状态和场景参数还没有完整的领域命令，应在 S2/S3 继续补齐。
- 素材源更新、替换和删除的版本升级体验仍需在 S2 的真实剪辑链路中验证。

这些遗留项不否定 S1 的提交边界验收，但在后续阶段不能把它们视为已完成能力。
