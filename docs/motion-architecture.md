# 剪辑工程架构与代码地图

> 评估日期：2026-11-28  
> 代码基线：S1 完成分支（基于 `develop` @ `ddc2380`）。
> 本文描述当前实现和整理顺序。领先远端的提交尚未合并、尚未发布，不能当作已经交付的能力。

## 1. 结论

剪辑工作台已经从“每个视频节点各自带一套动效工程”迁移到“一份 `.drawai` 文档对应一个剪辑工程”。当前最值得保留的架构成果不是界面，而是下面四层边界：

1. **工程身份**只取画布文档的持久 `project.id`，不取文件名、页号或节点 ID。
2. **时间线数据**统一使用整数帧，片段同时记录时间线时间和源素材时间。
3. **UI 与 AI**共用 `applyTimelineCommands()`，不再各维护一套剪辑语义。
4. **保存**统一经过 `commitTimeline()`：文档锁、revision、结构校验、原子写与同锁副作用一次完成。

当前主要技术债集中在两处：

- `workbench-runtime.jsx` 一个文件同时包含样式、数据合并、命令日志、工作台状态、全部面板和时间轴组件，已有 2269 行。
- `timeline-ops.js` 同时承担模型归一化、轨道放置、波纹编辑、分组、素材引用和校验，已有 1211 行。

时间线写入口已经收口；后续代码整理按“纯逻辑 / UI / 宿主 I/O / 兼容层”拆文件。

## 2. 实际调用链

```mermaid
flowchart LR
  Doc[.drawai 文档] --> Id[持久 project.id]
  Id --> Dir[.drawai-motion/v2/canvas-&lt;id&gt;/]
  Dir --> Timeline[timeline.json]

  Canvas[画布选区] --> Import[canvas-import.js]
  Import --> Assets[assets/]
  Import --> Timeline

  UI[剪辑工作台 UI] --> Commands[commands.js]
  AI[motion_edit] --> Commands
  Commands --> Ops[timeline-ops.js]
  Commands --> Commit[timeline-commit.js]
  Audio[音频 / 同步 / 旁白 / 导入] --> Commit
  Commit --> Save[锁 + revision + 结构校验 + 原子写盘]
  Save --> Timeline

  Timeline --> Composition[composition]
  Composition --> Preview[预览]
  Composition --> Render[成片渲染]
  Render --> QA[motion_qa / quality.js]
  Timeline --> QA
  QA --> AI
```

关键文件对应关系：

| 层 | 文件 | 职责 |
|---|---|---|
| 宿主入口 | `src/drawai-host.js` | 为 DSH 和 Studio 装配服务，按序注册工具与路由，管理资源释放 |
| 剪辑工具 | `src/host-motion-tools.js` | 定义剪辑工具，创建与工作台共享的渲染队列和帧导出器 |
| 工作台 | `src/host-workbench.js` | 管理工作台会话、素材和预览，处理时间线读写和渲染请求 |
| 画布客户端 | `src/client.js`、`src/canvas-*.js` | 画布编辑、选区上报、进入工作台，详见[多入口共用的代码](design.md#多入口共用的代码) |
| 工程身份 | `src/motion/canvas-project.js` | 文档 ID 到工程目录、空白时间线、同文档串行锁 |
| 工程持久化 | `src/motion/project.js` | 读取、规范化、revision、原子写、composition、旧工程模板 |
| 时间线模型与操作 | `src/motion/timeline-ops.js` | 多轨模型、主轨/叠加轨、裁剪、插入、删除、分组、波纹、素材引用 |
| 时间线 revision | `src/motion/timeline.js` | 复用纯操作模块，补 Node 哈希与稳定序列化 |
| 命令层 | `src/motion/commands.js` | L1 命令解析、批量执行、结构校验、AI 轻量视图 |
| 统一提交 | `src/motion/timeline-commit.js` | 文档锁、revision 冲突、结构校验、原子写和同锁副作用 |
| 画布素材导入 | `src/motion/canvas-import.js` | 选区快照、图片/视频/音频落盘、版本与来源登记 |
| 工作台打包 | `src/motion/workbench.js` | 生成 `.gen` 副本、计算 bundle key、构建 Remotion 预览 |
| 工作台 UI | `src/motion/workbench-runtime.jsx` | 素材库、时间轴、属性面板、撤销重做、保存与轮询 |
| 渲染入口 | `src/motion/entry.jsx` | 时间线到 Remotion 合成 |
| 预览与渲染 | `src/motion/preview.js`、`render.js`、`jobs.js` | 静帧拼图、Remotion 渲染、异步任务 |
| 音频 | `src/motion/audio.js`、`audiomix.js`、`beats.js`、`sfx.js`、`voice.js`、`sync.js` | 音轨、混音、节拍、旁白、音画绑定 |
| 素材与风格 | `src/motion/assets.js`、`asset-pack.js`、`media-catalog.js`、`style-engine.js`、`theme.js` | 素材库、素材包、风格门禁、主题 |
| 质量闭环 | `src/motion/qa.js`、`pixelqa.js`、`quality.js`、`operation-loop.js` | 工程校验、素材/引用检查、帧检归并、稳定问题定位、关键帧观察与修复轮次 |
| 导出 | `src/motion/export.js`、`delivery.js` | 剪映素材包、字幕、交付文件 |
| 兼容层 | `src/motion/cards.js`、`src/motion-project.js`、`src/motion-core.js`、`src/motion-tasks.js` | 旧视频节点、镜头卡排期与场景模板；新流程不再从这些入口创建工程 |

## 3. 必须保留的不变量

整理代码时，下面这些约束不能被“简化”掉：

### 3.1 时间

- 工程时间统一是整数帧。
- 片段至少有 `startFrame`、`durationFrames`、`inOffset`。
- `startFrame` 是时间线位置；`inOffset` 是源素材裁入点。
- 视频的可用上限是 `sourceDurationFrames - inOffset`；静态图片和 SVG 不设源时长上限。
- 所有坐标转换在边界处完成，渲染层不再猜秒与帧。

### 3.2 命令

- `timeline-ops.js` 必须是纯函数，不读写磁盘、不依赖浏览器。
- `commands.js` 也是纯函数；批量操作中途失败不能返回半成品。
- 工作台不能直接调用底层 `OPS.*` 修改时间线；已有 `check-motion-commands.mjs` 专门守这条。
- AI 不应直接修改 `timeline.json`，只能走 `motion_edit`。

### 3.3 版本与保存

- revision 只由规范化时间线内容决定，不含 `revision`、`sync.resolved` 等派生字段。
- `commitTimeline()` 是工作台、AI 工具、导入、音频、同步和旁白共用的唯一时间线提交入口。
- `writeTimeline()` 保留“同目录临时文件 + rename”的原子替换，并在落盘前执行结构校验；只由提交器和工程初始化调用。
- UI 与 AI 写入都要带 `baseRevision`，冲突时保留草稿、不覆盖磁盘。
- 同一文档的初始化、导入和保存要串行化。
- 写盘前应经过结构校验，错误时间线不能落盘。

### 3.4 程序化场景

- `scene-*.tsx` 仍是第一等片段来源，不应为了可视化剪辑把它转成视频后再编辑。
- 工作台打包 key 只覆盖会进入代码的内容，不包含片段时序；拖动播放头不应触发重新打包。
- 场景源码变化、素材版本变化或风格变化必须让预览缓存失效。

## 4. 当前热点

| 位置 | 现状 | 风险 | 建议动作 | 优先级 |
|---|---|---|---|---|
| `src/motion/workbench-runtime.jsx` | 2269 行，含 CSS、工具函数、命令日志、状态、素材库、属性面板、时间轴 | 任一 UI 改动都容易碰状态与保存逻辑；review 面过大 | 先抽纯 helper 与 API，再拆素材库、时间轴、属性面板；保持入口文件只负责挂载和顶层状态 | P1 |
| `src/motion/timeline-ops.js` | 1211 行，模型、轨道、波纹、分组、校验混在一起 | 新命令增加时冲突概率高；难单独测轨道或波纹规则 | 拆成 model、tracks、ripple、groups、sources、validation，保留 `timeline-ops.js` 作为 re-export 兼容层 | P1 |
| `src/motion/project.js` | 476 行，新工程持久化与旧场景模板、storyboard、Markdown 共存 | 新保存逻辑容易继续被旧模板逻辑缠绕 | 拆出 `timeline-store.js` 与 `legacy-project-scaffold.js` | P1 |
| 工程写入口 | `commitTimeline()` 已覆盖 `motion_edit`、工作台保存/删除/风格、`motion_project`、画布导入、音频、同步和旁白 | 后续新增写入口若绕过提交器，仍可能破坏并发与结构约束 | 用 `check-motion-commit` 守唯一提交边界；新增领域命令只写纯函数并交给提交器 | P1 |
| `workbench-runtime.jsx` 与 `timeline-ops.js` | 工作台自己实现了 `mainTrackOf`、`overlayTracksOf`、`sourceMapOf` 等读取 helper | 两套读取规则可能漂移 | 优先复用 `OPS` 导出的只读 helper，UI 只做展示派生 | P2 |
| `.gen` 副本协议 | 工作台运行时要复制 `commands.js`、`timeline-ops.js` 并重写 import | 新增依赖时容易漏拷贝；key 没覆盖新文件会复用旧 bundle | 生成器输出 manifest，测试比对源文件与生成的依赖闭包 | P1 |
| `shots` 字段名 | 现在实际语义是“素材来源”，但仍沿用旧名 `shots` | 与“一个镜头 = 一个时间线片段”的直觉冲突 | v3 引入 `sources` 并由适配器读取旧 `shots`；不在小版本里直接全量改名 | P2 |
| 旧 `motion_task` / 节点工程 | 仍保留任务查询和旧工程兼容 | 新功能可能继续被旧入口牵引 | 冻结新增能力，只修安全性；旧工程迁移单独立项 | P2 |

## 5. 建议拆分结构

以下是目标结构，不要求一次搬完：

```text
src/motion/
├── core/
│   ├── timeline-model.js
│   ├── timeline-tracks.js
│   ├── timeline-ripple.js
│   ├── timeline-groups.js
│   ├── timeline-sources.js
│   ├── timeline-validation.js
│   └── commands.js
├── project/
│   ├── canvas-project.js
│   ├── timeline-store.js
│   └── canvas-import.js
├── workbench/
│   ├── runtime.jsx
│   ├── api.js
│   ├── state.js
│   ├── styles.js
│   └── components/
├── pipeline/
│   ├── entry.jsx
│   ├── preview.js
│   ├── render.js
│   ├── jobs.js
│   └── export.js
├── media/
├── audio/
├── style/
├── qa/
└── legacy/
```

拆分原则：

1. `core/` 不出现 `node:fs`、React、Remotion、浏览器 API。
2. `project/` 负责路径、锁、revision、原子写和素材快照。
3. `workbench/` 只负责交互和调用工作台 API。
4. `pipeline/` 负责 Remotion 合成、任务与导出。
5. `legacy/` 只接收旧视频节点和旧任务代码，不再被新功能引用。

## 6. 整理顺序

### R0：先合并当前基线

当前 12 个提交已经完成文档级工程、统一命令、分组、跨轨联动和素材替换修复。先让这批提交通过完整测试并合并进 `develop`，不要在上面继续叠一个新的大重构。本文的代码地图是后续拆分的基线。

### R1：统一工程提交边界（已完成）

这一阶段已建立并迁移统一提交边界：

- 所有时间线写入入口都经过同一个提交函数。
- 统一使用文档级锁。
- 统一校验 `baseRevision`。
- 统一调用结构校验。
- 无论命令集保存还是整份时间线保存，失败都不得改盘。

回归入口为 `node tools/check-motion-commit.mjs`，并纳入 `npm test`。

### R2：拆 `workbench-runtime.jsx` 的纯逻辑

第一批只移动无 React 状态依赖的代码：

- 时间线与素材读取 helper；
- 命令 ID 预留与日志压缩；
- 工作台 API 请求；
- UI 临时状态序列化。

入口、布局和组件先留在原文件，确保截图与交互不变。之后再把素材库、时间轴、属性面板做成模块。

当前工作台由 `workbench.js` 复制到工程目录后打包。拆分后必须同步改造复制逻辑，让新模块进入 bundle key 和依赖闭包；否则会出现“源码已改、预览仍用旧 bundle”。

### R3：拆 `timeline-ops.js`

按操作语义拆，不按行数平均拆：

- 归一化与查询：model
- 主轨/叠加轨放置：tracks
- 插入/删除波纹：ripple
- 编组与整体移动：groups
- 素材引用与版本替换：sources
- 不变量与错误码：validation

保留 `timeline-ops.js` 把所有公开函数 re-export，先保证宿主、工作台和测试的 import 不变。等所有调用方迁移后，再决定是否删除兼容门面。

### R4：拆工程持久化与旧模板

把 `project.js` 分成：

- `timeline-store.js`：读、规范化、revision、校验、原子写、冲突处理。
- `composition.js`：时间线到渲染 composition。
- `legacy-project-scaffold.js`：旧 `scene-*.tsx`、storyboard、BRIEF/STYLE 生成。

新画布工程路径只依赖前两项。

### R5：引入 v3 素材/场景模型

只有在 R1 的命令与提交边界稳定后，才做数据模型升级。建议采用适配器，而不是一次替换：

- 读取同时接受 v2 `shots` 与 v3 `sources`。
- 新写统一输出 v3。
- v2 片段继续可渲染。
- 旧 `motion_task` 工程不自动迁移。

## 7. 每次拆分都必须守住的测试

| 改动 | 最低测试 |
|---|---|
| 命令层、轨道、分组、波纹 | `npm run test:motion-commands` + `npm run test:motion-timeline` |
| AI 工具或工作台保存 | `node tools/check-motion-edit-host.mjs` |
| 画布工程身份与导入 | `node tools/check-canvas-motion-e2e.mjs` |
| 工作台 UI / bridge | `npm run test:motion-workbench` + `node tools/check-motion-ui-bridge.mjs` |
| 渲染、预览或场景入口 | `node tools/check-render.mjs` + 相关 motion 渲染测试 |
| `src/` 任意改动 | `node tools/build.mjs` + `node tools/check-package.mjs` |
| 发布前 | `npm test` + `npm run release:check` |

拆分 PR 的验收标准不是“文件变短”，而是：

1. 行为不变；
2. 公开 import 不变；
3. 构建产物同步；
4. 上述测试仍通过；
5. 没有把旧代码复制成第二份实现。

## 8. 不要做的事

- 不要在未合并的 12 个提交上直接搬整个 `src/motion` 目录。
- 不要为了文件大小拆 `src/index.js` 或 `src/client.js`；它们有独立的构建和宿主加载约束，应与剪辑核心分开治理。
- 不要手改 `lib/`。所有源码改动后重新 build，并把 `src/` 与 `lib/` 放在同一提交。
- 不要把 `timeline-ops.js` 的公开函数复制进工作台；工作台只能调用命令层或只读 helper。
- 不要在重构 PR 里顺手改剪辑语义。语义变更必须独立提交、独立测试。
- 不要删除旧任务模块，除非同时给出用户可见的迁移方案和数据保留策略。

## 9. 代码整理完成标准

- 新加入的持久化写入口不需要开发者自己记得加锁或校验。
- 任一时间线写入都经过 `commitTimeline()`，冲突或校验失败时磁盘仍停在上一个合法 revision。
- UI 和 AI 修改同一类数据时，只有一个命令实现。
- `timeline-ops.js`、`workbench-runtime.jsx`、`project.js` 的职责可以由文件名直接说明。
- 旧视频节点代码被隔离，不再出现在新制作流程的调用链里。
- 任一时间线写入失败后，磁盘仍是上一个合法 revision。
- 新增命令、工作台组件或场景参数时，测试能指出该改哪些边界，而不是靠全文搜索。
