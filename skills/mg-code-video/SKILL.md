---
name: mg-code-video
description: 在 DrawAI 里用画布素材、镜头卡与风格卡组织剪辑工程，编辑时间轴、预览并导出 MP4；也覆盖代码绘制 MG、音乐可视化和程序化 MV 的确定性渲染方法。
---

# 代码绘制 MG 视频

沿用用户的制作环境。先看目标、素材、交付方式和现有工程设置。用户只需要规划、短段试制或工作台预览时，做到指定阶段即可。简单改动直接处理目标镜头。

## 使用 DrawAI

一份 `.drawai` 文档的所有画布页共用同一个剪辑工程。画布用来画图和整理素材，工作台用来编辑时间线、预览与导出。使用用户指明的工程，保留原有画幅、帧率和约束。

1. 已有工程用 `motion_project open` 查看概览，`motion_edit get` 取对象 ID 和 `revision`。大工程用 `query` 按时间或对象读取。空白画布可直接 `motion_project create`，无需创建视频节点。后台操作传 `reveal:false`，展示工作台用 `show`。
2. 素材用 `motion_assets list` 查看，`library` 搜索内置素材，`use` 导入选中项。画布选区用 `motion_project {action:"import",nodeIds:[...]}`，相当于「加入剪辑素材」。静态元素合成透明 SVG，单张图片与视频优先原件。导入后保留独立版本，源图有变时重新导入并替换目标片段。已有文件用 `import_image`、`import_video` 等。
3. 需要改画布时用 `diagram_read` 确认路径、选区和版本。`diagram_apply` 指定 `path` 和 `expectRevision`，手工坐标用 `layout:"none"`。镜头卡和风格卡不需要连线。可用 `motion_spec` 在画布上放分镜表、风格与旁白文字。
4. 用 `motion_edit {action:"apply",baseRevision,operations:[...]}` 整批提交。预演可用 `dryRun:true`。冲突后重读并重算，保留他人改动和锁。用 `motion_edit {action:"help",select:"code"}` 看代码场景用法，其他主题包括 `media`、`editing`、`assist` 和 `project`。
5. `motion_audio` 管理上轨、旁白避让和节拍，`motion_voice` 管理旁白与字幕，`motion_sync` 绑定动作与拍点。只使用用户提供或明确允许的素材。

## 内容与风格

内容复杂时先按段落梳理镜头。每一镜让观众得到什么信息，动作从何而来，上一镜如何引到下一镜。观众和角色可以在不同时间理解同一线索。画面、台词和音效各自承担信息，给阅读和反应留时间。用共同形状、运动方向、空间位置或语义关系衔接镜头。

- `mg_style` 提供整片视觉风格与系列指南。光影人物志可读 `25-biography`，假如系列可读 `24-what-if`，通过 `motion_project create` 的 `style` 使用。需要时用 `motion_project context` 读 `STYLE.md`、本期 `PROJECT.md` 和组件。光影人物志先核对生平与引文，再试画同一人物在不同年龄的动作。只在当前工程存相关资料与设定。
- `shotcraft_search` 可选单镜动效，`cardId` 和 `styleKey` 查配方及示例。卡片的数量和摆位不决定片段顺序或时长。
- 已有创作摘要通常足够。按需用 `motion_project creative` 看详情或传 `baseRevision` 更新方向、参考、逐镜偏好和交付项。只把用户明确要求设为硬性条件。保留已有的 `strict` 约束，`guide` 允许其他实现。
- `free` 可自主设计画面，`assisted` 可结合组件和自定义层，`stable` 可用 `motion_edit assist` 试排。自动建议按本次真实能力与预览结果调整。程序化场景试绘失败时保留源码，优先局部修正。备选方案可通过 `propose` 提交。
- 涉及本技能收录的参考片时，查阅[来源与证据边界](references/source.md)。需要视觉细节时查[画面规则与实现配方](references/visual-language.md)，区分可见特征与实现建议。

## 按帧绘制

时间线用整数帧，片段覆盖区间左闭右开。关键帧按片段局部帧计，字幕按全片帧计。按内容选 Canvas 2D、WebGL 或已有技术栈。让主要动作有铺垫、变化和停留。用少量可复用图元统一色板、字号、线宽和留白。

- 绘制入口如 `renderFrame(frameIndex)`，用 `t = frameIndex / fps` 直接求值，支持跳转与乱序渲染。随机变化用固定种子和对象标识，物理或粒子模拟用解析解或可复位的固定步长。
- 截帧前等待字体、图片、着色器就绪，核对实际像素尺寸。逐帧重置绘制状态，图层成对保存和恢复，后期处理分开读写纹理。预览与导出共用时间线和绘制逻辑。
- 保留素材来源、相对路径和可编辑参数。缺少素材时定位缺项，避免静默输出空画面。独立离线渲染时从 0 到 N−1 输出帧流，交给 FFmpeg 编码并封装音频。

## 预览和交付

- `motion_preview` 可查看切镜前后、文字密集处与关键动作，`crop` 查原尺寸细节。带 `baseRevision`、`operations` 和 `compare:true` 可将草稿与原稿同帧对比。节奏、转场和听感需实际播放核对。
- 要 MP4 时用 `motion_render start`。样片传包含首尾的 `range`，整片省略该项。用返回的 `jobId` 查 `status`。成片保存在工程 `.out/jobs/<jobId>/`，工作台可打开历史成片。交接剪映用 `motion_export`。
- 按需用「检查」或 `motion_qa` 核对工程与成片，结合意图判断黑场、停顿或重叠。交付时说明实际完成的预览或导出、文件位置、已核对的项目和仍有的限制。避免额外生成重复备份与过程文档。
