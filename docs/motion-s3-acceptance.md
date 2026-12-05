# 剪辑工程 S3 验收记录

> 验收日期：2026-11-28 · 合并后复验：2026-11-29 · 当前主线：`develop` @ `5d027b7`

> 状态：实现已合并进 `develop`，并在合并后重新执行操作闭环专项验收；S3 完成。

## 1. 验收范围

对应[剪辑工作台发展规划](motion-workbench-roadmap.md)中的 S3：

- 按工程、轨道、片段、素材、音频、字幕、分组、镜头和元素查询；
- 时间范围、稳定 ID 与游标分页；
- 批量编辑的事务回执、结构化校验与影响面；
- 跨会话撤销/重做和过期 revision 保护；
- 渲染任务、最近 QA 和事务历史观察；
- 创建、连续编辑、非法请求、撤销、预览和导出的最小 AI 闭环。

## 2. 已实现

| 能力 | 实现与边界 |
|---|---|
| 范围查询 | `operation-loop.js` 的 `queryTimeline()` 支持 `project/tracks/clips/assets/audio/subtitles/groups/scenes/elements/all`。`range` 是整数帧半开区间 `[startFrame,endFrame)`，`ids` 过滤稳定 ID，`limit` 上限 200，`cursor` 使用上一页 `nextCursor`。 |
| 查询语义 | 片段按与查询区间相交返回；素材附带使用次数、引用片段和覆盖范围；分组、镜头聚合成员与时间范围；元素返回 `assetId` 与稳定元素 ID。 |
| 影响面 | `diffTimelines()` 比较提交前后时间线，返回各类实体的新增、更新、删除，并汇总受影响时间范围。 |
| 批量编辑 | `motion_edit apply` 仍只走 `commitTimeline()`；一次最多 200 个命令，任一失败整批不写盘。回执包含 `success`、新旧 revision、`transactionId`、`applied`、`warnings`、`affected` 和时间线摘要。 |
| 试运行 | `dryRun:true` 返回同一套影响面与校验结果，不写时间线、不写事务历史、不推进 revision。 |
| 持久历史 | `transaction-history.js` 将 AI 事务写入工程 `.out/history/transactions.json`，保存前后快照、操作、应用结果和影响面；最多保留最近 40 笔。 |
| 撤销/重做 | `motion_edit undo/redo` 必须携带当前 `baseRevision`。省略 `transactionId` 时选择最新可撤销/重做事务；显式 ID 仍校验 revision 和事务顺序，不能覆盖人工或 AI 后续修改。 |
| 结构化校验 | `motion_edit validate` 返回 `success/revision/errors/warnings`，每条问题包含严重性、稳定的机器码与消息。 |
| 观察接口 | `query select:render` 读取渲染任务状态、输出和 revision；`select:qa` 读取最近 QA 报告；`select:history` 分页读取事务历史，`history` 动作同时给出 `undoable` / `redoable`。 |
| 一致性修复 | `writeTimeline()` 的写入规范化顺序与 `readTimeline()` 对齐，先补音轨再解析同步；连续 AI 编辑拿到的 revision 与下一次读取一致。 |

## 3. 边界与已知限制

- 持久事务历史目前只覆盖经 `motion_edit apply` 提交的 AI 编辑；工作台保存、`motion_audio`、`motion_sync`、`motion_voice` 等人工/领域写入口仍受 revision 和原子提交保护，但不会自动产生可撤销的 S3 事务记录。
- 事务历史是时间线落盘后的同锁副作用。若历史文件写入失败，工具会返回 `history_write_failed` 提醒；时间线修改已经成功，本次修改不能跨会话撤销。
- 查询中的 `scenes/elements` 已支持读取现有字段，但 S3 不创建完整镜头语义、元素级动画或独立字幕命令；这些属于 S4。
- `motion_qa` 的视觉与音频启发式检查仍以现有帧检报告为主，尚不提供可定位到 `clipId/elementId` 的统一问题清单；这属于 S5。

## 4. 关键回归

- 范围查询使用半开区间，跨区间边界的片段不会被漏掉。
- 分页游标可连续读取下一页；非法区间、未知选择类型和越界游标明确报错。
- 非法批次中途失败时，时间线文件字节不变，历史不增加。
- 同一 revision 的事务可撤销并重做；撤销后目标 revision 与提交前一致。
- 显式 `transactionId` 可读取完整前后快照，不再因历史视图裁剪快照而失败。
- 人工提交使历史 revision 过期后，旧事务不能再覆盖新时间线。
- 只读会话拒绝 `apply` 与 `undo/redo`。

## 5. 测试证据

| 命令 | 结果 |
|---|---|
| `node tools/build.mjs` | 通过 |
| `node tools/check-motion-operation-loop.mjs` | 通过：范围查询、ID 过滤、分页、dry-run、事务回执、持久撤销/重做、过期保护、渲染/QA 观察 |
| `node tools/check-motion-timeline.mjs` | 61 项通过 |
| `node tools/check-motion-commands.mjs` | 27 项通过 |
| `node tools/check-motion-commit.mjs` | 11 项通过 |
| `node tools/check-motion-edit-host.mjs` | 通过 |
| `node tools/check-package.mjs` | 通过，`src/` 与 `lib/` 同步 |
| `npm test` | 通过（已纳入 `check-motion-operation-loop.mjs`） |

2026-11-29 在 `develop` @ `5d027b7` 重新执行 `node tools/check-motion-operation-loop.mjs`，输出：

```text
Motion operation loop checks passed: scoped queries, transaction receipts,
persistent undo/redo, stale-write protection, render and QA observation
```

## 6. 后续依赖

- S4 使用 S3 的查询层建立镜头语义、旁白字幕和元素级动画，并继续通过 `motion_edit apply` 提交。
- S5 使用 `affected`、`query render/qa` 和事务撤销构建问题定位、局部修复与差异复验。
