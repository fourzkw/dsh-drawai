<div align="center">

# DrawAI

**AI 原生视觉创作工作台**

从一张图，到一部视频。<br>
让 AI 和你在同一份可编辑工程中共同创作。

[![npm version](https://img.shields.io/npm/v/dsh-drawai)](https://www.npmjs.com/package/dsh-drawai) [![npm downloads](https://img.shields.io/npm/dt/dsh-drawai)](https://www.npmjs.com/package/dsh-drawai) [![GitHub stars](https://img.shields.io/github/stars/fourzkw/dsh-drawai)](https://github.com/fourzkw/dsh-drawai/stargazers) [![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[快速安装](#快速安装) · [第一次绘图](#第一次绘图) · [第一次做视频](#第一次做视频) · [作品展示](#作品展示) · [风格放映室](https://fourzkw.github.io/dsh-drawai/styles/)

<a href="docs/media/motion-showcase.mp4"><img src="docs/media/motion-showcase.jpg" width="100%" alt="科幻 HUD 程序化动效样片"></a>

<sub>程序化动效样片《TARGET ACQUIRED》 · 10 秒 · 点击播放</sub>

</div>

DrawAI 是装进 DeepSeek Harness 的视觉创作插件：右侧栏是可编辑画布，从画布顶栏进入多轨剪辑工作台。对话中的 AI 读写的不是一张成品图，而是和你同一份 `.drawai` 工程——你拖动节点、改字、剪片段，AI 可以接着在同一份文件上继续改。它适合做流程图、架构图、信息图、图片矢量化，也适合做 MG 动画、数据可视化、产品演示和素材混剪。

> 文生图暂未开放；已有文生图节点里的图片和数据仍可显示与编辑。

## 作品展示

以下均为 DrawAI 实际产出的样片，封面可点击播放。

| 赛博 HUD | 扁平矢量 | 等轴 2.5D |
|:---:|:---:|:---:|
| [<img src="showcase/media/22-hud.jpg" width="100%" alt="TARGET ACQUIRED · 赛博 HUD 动效">](showcase/media/22-hud.mp4) | [<img src="showcase/media/01-flat-vector.jpg" width="100%" alt="GROW DAY · 扁平矢量动画">](showcase/media/01-flat-vector.mp4) | [<img src="showcase/media/03-isometric.jpg" width="100%" alt="COAST CAFÉ · 等轴 2.5D 动画">](showcase/media/03-isometric.mp4) |
| **TARGET ACQUIRED**<br>程序化动效 · 10 秒 | **GROW DAY**<br>品牌动画 · 11.1 秒 | **COAST CAFÉ**<br>三维场景 · 12.1 秒 |
| [<img src="showcase/media/02-line-art.jpg" width="100%" alt="海的来信 · 一笔画动画">](showcase/media/02-line-art.mp4) | [<img src="showcase/media/06-collage.jpg" width="100%" alt="周末散步提案 · 拼贴动画">](showcase/media/06-collage.mp4) | [<img src="showcase/media/23-ink-wash.jpg" width="100%" alt="雨过荷香 · 水墨动画">](showcase/media/23-ink-wash.mp4) |
| **海的来信**<br>线条叙事 · 12.1 秒 | **周末散步提案**<br>拼贴设计 · 12.1 秒 | **雨过荷香**<br>东方美学 · 12.1 秒 |

更多样片、色板、字体、节奏和可复制提示词见[风格放映室](https://fourzkw.github.io/dsh-drawai/styles/)。

## 核心能力

### Canvas · 可编辑画布

画布负责画图、排版和整理素材，产出的始终是节点和连线，不是压平的图片。

- 形状、独立文字、表格、SVG 与位图节点，支持连线、图层、多页、对齐、查找和撤销。
- 导入图片后可生成可编辑的 SVG 复刻；视频可播放、抽帧、导出，或加入剪辑工程。
- 对话描述需求，AI 读取画布现状后直接增删改；你也可以拖动、双击改字、拉连线，或在选区内继续对话。
- 导出 SVG / PNG。

<img src="docs/picture/整体界面图.png" width="820" alt="DrawAI 画布：左侧原图与右侧 SVG 复刻">

<sub>画布与图片复刻：左为原图，右为可编辑的 SVG 复刻。</sub>

### Studio · 剪辑工作台

从画布顶栏进入。每份 `.drawai` 文档对应一个剪辑工程，翻页、改名或移动都不会丢。

- 多轨时间线：主轨、叠加轨、独立字幕、旁白、配乐与音效。
- 片段裁剪、关键帧、切点转场、局部风格和素材占位。
- 程序化动画、本地视频、录屏和画布元素可以混在同一条片子里。
- 导出 MP4；需要继续精剪时，导出剪映多轨草稿。

<img src="showcase/guide/media/workbench.jpg" width="900" alt="DrawAI 剪辑工作台：素材、预览、属性和多轨时间轴">

<sub>剪辑工作台：左侧素材、中间预览、右侧属性、底部多轨时间轴。</sub>

### Agent · AI 协作创作

你描述目标，AI 读工程、拆解任务并直接操作；过程可打断，结果可接管。

- **改画布**：加节点、连线、改样式，按选区或整页批量调整。
- **做视频**：规划分镜、编写动画场景、组织时间轴、合成旁白、按音乐踩点。
- **检查与修改**：先出关键帧和样片，跑工程审计与成片帧检，再按问题局部修。
- **继续协作**：你的手动修改和 AI 的下一步修改落在同一份工程里，不需要导出再导入。

## 快速安装

当前源码支持 DSH 0.3.x，已在 `0.3.0-rc.1` 上验证，并保留原有的 0.1 和 0.2 版本范围。具体范围见 [package.json](package.json) 的 `engines.dsh`。

先安装并启动 DeepSeek Harness，再按实际使用的 profile 安装插件：

```powershell
# DeepSeek Harness 桌面版
dsh plugin --profile desktop add dsh-drawai@latest

# 使用 dsh web 时，安装到 web profile
dsh plugin --profile web add dsh-drawai@latest
```

安装后**完全重启宿主**（不是刷新页面），在右侧栏打开「DrawAI 画布」。

```powershell
# 更新
dsh plugin --profile desktop update dsh-drawai@latest

# 从 GitHub 安装仓库当前版本，适合提前试未发布的改动
dsh plugin --profile web add github:fourzkw/dsh-drawai
```

## 快速开始

### 欢迎与公告

第一次打开左侧 **DrawAI** 或右侧空白的 **DrawAI 画布** 时，可以从欢迎窗选择练习或浏览样片。打开已有画布时不会自动弹窗。关闭后，同一条公告在当前客户端只显示一次。随时可从创作中心顶部的 **公告** 或画布的 **文件 → 欢迎与公告** 重看。

如果 DrawAI 帮到了你，欢迎到 [GitHub 给项目点个 Star](https://github.com/fourzkw/dsh-drawai)。欢迎窗里也能找到作者的 [四季列车](https://github.com/fourzkw/four-seasons-train#deepseek-harness) 和 [灵伴 LingPet](https://github.com/fourzkw/lingpet)。访问外部项目、点星和安装都由你决定。

### 在 DSH 里跟做

在支持全局面板的 DSH 中，点左侧栏 **DrawAI → 学习中心**，选择「山野咖啡开业海报」「让咖啡标志动起来」或「让 AI 剪探店短片」。每一步都可以切换「快速体验」「标准创作」「专业制作」，对照写法说明和检查要点看结果。点 **开始实战** 后，插件会在当前会话工作区新建独立的练习画布。将右侧提示词复制到会话，按需修改后发送。看完 AI 的结果，再点「下一步」。

**让 AI 剪探店短片** 用自己的实拍视频练习。在工作区准备至少两段视频，建议合计 15 秒以上。第一步填入素材文件夹的相对路径，让 AI 按画面和时间码选镜。核对后让它剪出 8 至 12 秒的初稿、加字幕并检查原声，再试着把第一个剪点提前半秒，最后验片并导出 MP4。填写路径只会替换提示词中的文件夹名。制作视频需准备视频运行时。

**作品案例** 里的 15 支样片可离线预览。点「分镜拆解」里的时间段可以回看对应的镜头。「跟着制作」从同题初稿开始，再练习修改一个细节。换主题的示例放在「举一反三」，样片的历史资料单列在「制作记录」。

**我的创作** 保留当前会话最近打开的 24 份画布。练习进度、提示词版本、剪辑素材位置和星标收藏都保存在本机客户端。

### 第一次绘图

1. 打开右侧栏「DrawAI 画布」，点 **文件 → 新建画布…**。
2. 在对话里描述你要的图，例如：

   > 在当前画布画一个用户登录流程：输入账号密码，验证成功进入首页，失败时提示重试。

3. AI 会读取画布现状，把节点和连线作为一批操作写入，画布实时刷新。
4. 不满意就继续对话，或直接拖动节点、双击改字；**编辑 → 撤销 AI 改动**可以只回退 AI 这一步。
5. 完成后 **导出 → SVG / PNG**。

### 第一次做视频

首次使用视频功能，先让 AI 检查并准备运行时：

> 先用 motion_setup 的 status 检查视频运行时和 FFmpeg 是否就绪；缺什么就用 prepare 安装。

首次会下载视频运行时与 FFmpeg（数百 MB），字体、素材和风格参考帧按需获取；之后复用缓存。

1. 新建或打开一张画布，点顶栏的「剪辑工作台」。
2. 把主题、时长、画幅和风格说清，例如：

   > 帮我制作一段 15 秒的科技风产品介绍动画：深蓝色背景、流畅的文字动效、几何图形和适当的镜头转场。创建可编辑的视频工程，完成后打开剪辑工作台供我预览。

3. AI 会创建剪辑工程、规划分镜、编写动画场景或导入素材，把片段排上时间轴，先出关键帧。
4. 在工作台里预览、改片段、加字幕、上音乐；也可以回到画布改素材。
5. 导出 MP4；需要继续精剪时，选「导出剪映草稿」。

没有现成素材也能做：程序化动画由 AI 编写场景并按帧渲染；有实拍、录屏或图片时，导入后和动画混在同一条时间轴上。

## 创作工作流

| 阶段 | 你做什么 | AI 做什么 |
|---|---|---|
| 定义 | 主题、时长、画幅、风格、交付目标 | 拆解分镜与制作方案 |
| 搭建 | 建画布、导入参考和素材 | 建工程、写场景、排时间轴 |
| 确认 | 看关键帧和样片，指出方向 | 先出预览，按反馈修改 |
| 接管 | 改节点、剪片段、调字幕和音轨 | 在同一工程里继续改 |
| 交付 | 确认成片 | 渲染 MP4、导出剪映草稿、跑质检 |

这条流程的关键不是「一次生成」，而是**工程可编辑、过程可干预、局部可修改**。不满意一个镜头、一句字幕或一个颜色，改那一处即可，不需要整段重做。

## 使用教程

| 入口 | 内容 |
|---|---|
| [图文使用指南](showcase/guide/content.md)（[在线版](https://fourzkw.github.io/dsh-drawai/styles/guide/)） | 安装、画布、视频、工作台、风格与 FAQ，按截图逐步讲 |
| [风格放映室](https://fourzkw.github.io/dsh-drawai/styles/) | 内置风格样片、色板、字体、节奏和可复制提示词 |
| [动效视频制作流程与规范](docs/motion-video-playbook.md) | 从需求、分镜、制作到验收的完整流程 |
| [通用提示词模板](showcase/native/prompt-template.md) | 填完主题、时长、画幅和风格，直接发给 AI |
| [画布操作](docs/native-canvas.md) · [视频工程](docs/motion-video.md) | 画布交互、导入导出、时间轴、字幕、音频与转场的技术细节 |

## 内置风格与素材

DrawAI 内置多套整片视觉风格，覆盖扁平矢量、线条、等轴 2.5D、逐帧手绘、拼贴、液态、形变、包豪斯、复古霓虹、玻璃拟态、综艺花字、贴纸科普、像素、赛博 HUD、水墨等方向。每种风格包含色板、字体、节奏、动效语法和引擎要求。

- **整片风格**：一条片子选一种，写入工程设置与主题。
- **局部覆盖**：可以给某个 Scene 或单个片段指定风格；解析顺序是整片 → Scene → 片段。
- **参考卡**：镜头卡用于单镜运动参考，风格卡用于整片视觉语言。卡片只帮助整理参考，不决定镜头顺序；顺序和时长由时间轴决定。
- **素材**：画布元素、本地图片/视频/音频、录屏、品牌素材；没拍到的镜头可以先加素材占位，之后再补。

入口：[风格放映室](https://fourzkw.github.io/dsh-drawai/styles/) · [素材与音频](docs/motion-audio.md) · [视频节点](docs/video-nodes.md)

## 常见问题

**安装后右侧栏没有「DrawAI 画布」？** 确认插件装进了正在使用的 profile（桌面版是 `desktop`，`dsh web` 是 `web`），并完全重启宿主。只刷新页面不会重新加载服务端插件。

**打开面板后是空的？** 面板不会自动建文件。用 **文件 → 新建画布…** 创建，或用 **文件 → 打开…** 选择已有的 `.drawai` / `.drawio`。

**旧的 `.drawio` 文件还能用吗？** 可以。界面首次打开时会迁移到同目录的 `.drawai`，原文件和媒体目录保留；迁移后如果原文件被外部修改，会提示冲突，由你选择保留哪一版。详见[原生画布与兼容说明](docs/native-canvas.md)。

**第一次做视频很慢，是在下载什么？** 可能在准备视频运行时（约 260 MB）、FFmpeg（约 110 MB）、动效字体与素材库（约 145 MB，按需）或风格参考帧（约 40 MB，可选）。它们分别缓存，只装一次；之后预览会复用打包缓存。

**能导出到剪映继续编辑吗？** 可以。工作台「导出剪映草稿」会生成完整工程目录，主轨、叠加、配音、BGM、音效和可编辑字幕按原落点保留。程序化场景和转场会预渲染成片段，差异清单写在导出目录里。

### 当前限制

- 界面语言目前为简体中文；多页可切换和编辑，但尚不支持在界面中新建页。
- `.drawio.svg`、`.png`、`.html` 这类内嵌载体不支持；部分 drawio 特有样式和单元会保留但不渲染，外链或相对路径图片不会直接显示。
- 画布导出支持 SVG 与 PNG，不提供 PDF 导出。
- 音频节点需要加入视频工程时间轴才会进入成片；旁白依赖本机可用的合成服务或系统语音，首次使用可能提示安装 `edge-tts`。

## 文档导航

| 读者 | 入口 |
|---|---|
| 新用户 | [图文使用指南](showcase/guide/content.md) · [快速开始](#快速开始) · [常见问题](#常见问题) |
| 创作 | [画布](docs/native-canvas.md) · [视频工程](docs/motion-video.md) · [音频](docs/motion-audio.md) · [视频节点](docs/video-nodes.md) |
| 技术参考 | [系统架构](docs/motion-architecture.md) · [画布 AI 工具](docs/diagram-tools.md) · [设计文档](docs/design.md) |
| 开发与发布 | [路线图](docs/motion-workbench-roadmap.md) · [制作规范](docs/motion-video-playbook.md) · [发布流程](docs/release.md) · [协作规范](AGENTS.md) |

<details>
<summary>历史设计与阶段验收记录</summary>

- [S0 基线与差距审计](docs/motion-s0-baseline-audit.md)
- [S2 验收记录](docs/motion-s2-acceptance.md)
- [S3 验收记录](docs/motion-s3-acceptance.md)
- [S4 验收记录](docs/motion-s4-acceptance.md)
- [S5 验收记录](docs/motion-s5-acceptance.md)

</details>

## 开发与贡献

欢迎 Issue 和 PR。开始前先读 [AGENTS.md](AGENTS.md)：主线是 `develop`，一个 issue 一个分支，`src/` 与构建产物 `lib/` 必须放在同一个提交。

```powershell
npm install
npm run build              # src/ → lib/
npm run check              # DSH 版本兼容性、构建产物同步、工具注册、诊断端点
npm test                   # 全量测试
npm run test:motion-sync   # 改到视频/音频时额外跑
```

CI 会在构建后校验 `src` 与 `lib` 没有差异。提交格式为 `<type>(<scope>): <结果>`，标题用中文，正文写原因、影响面和验证方式。

- [Issues](https://github.com/fourzkw/dsh-drawai/issues)
- [Pull requests](https://github.com/fourzkw/dsh-drawai/pulls)
- [构建与发布](docs/release.md)

## 开源许可

MIT © 2026 fourzkw。第三方字体、风格素材及按需下载组件的许可和来源见 [LICENSE](LICENSE) 与 [第三方素材许可](showcase/THIRD_PARTY_NOTICES.md)；使用外部音效等素材时，请另行核对其许可。

<p align="center"><sub>DrawAI · 让 AI 和你一起创作</sub></p>
