<div align="center">

# DrawAI

**可独立使用或内嵌 DeepSeek Harness 的 AI 视觉创作工作台**

[![npm version](https://img.shields.io/npm/v/dsh-drawai)](https://www.npmjs.com/package/dsh-drawai) [![npm downloads](https://img.shields.io/npm/dt/dsh-drawai)](https://www.npmjs.com/package/dsh-drawai) [![GitHub stars](https://img.shields.io/github/stars/fourzkw/dsh-drawai)](https://github.com/fourzkw/dsh-drawai/stargazers) [![License](https://img.shields.io/badge/license-MIT-blue)](https://github.com/fourzkw/dsh-drawai/blob/master/LICENSE)

[官网试改海报](https://fourzkw.github.io/dsh-drawai/) · [快速安装](#快速安装) · [24 秒演示](https://fourzkw.github.io/dsh-drawai/#tour) · [作品展示](#作品展示) · [使用指南](https://fourzkw.github.io/dsh-drawai/styles/guide/) · [English](https://github.com/fourzkw/dsh-drawai/blob/master/README.en.md)

<a href="https://fourzkw.github.io/dsh-drawai/#tour"><img src="https://fourzkw.github.io/dsh-drawai/cover.jpg" alt="DrawAI · AI 起稿，你接着改。观看 24 秒海报编辑演示" width="820"></a>

</div>

用对话画流程图、做动画、剪视频，再亲手调整细节。你和 AI 编辑同一份 `.drawai` 工程。比如你把海报上的「第二杯半价」改成「全场八折」，再让 AI 只放大这一行，店名、日期和插画都留在原位。

> **Windows 本地预览**　独立工作台、全局工程库、离线 DSH 插件与 Codex 接入请看[双入口指南](docs/studio-preview.md)和[实测记录](docs/studio-validation.md)。本分支的预览功能尚未发布。下方 npm 安装命令用于已发布的 DSH 插件。

<a id="安装"></a>

## 快速安装

先安装并启动 [DeepSeek Harness（DSH）](https://www.deepseek.com/zh/harness/)。在终端运行与你使用的版本对应的**一条**命令。

**桌面版**

```powershell
dsh plugin --profile desktop add dsh-drawai@latest
```

**Web 版**（`dsh web`）

```powershell
dsh plugin --profile web add dsh-drawai@latest
```

**完全退出并重启 DSH**，打开一个会话。右侧栏的 **DrawAI 画布** 用于新建或打开工程。在支持全局面板的版本中，还可以从左侧 **DrawAI → 学习中心** 开始练习。

<details>
<summary>更新、兼容性与安装排查</summary>

- 更新桌面版用 `dsh plugin --profile desktop update dsh-drawai@latest`，Web 版将 `desktop` 换成 `web`。
- 找不到入口时，先确认安装的 profile。桌面版与 Web 版分开管理插件，仅刷新页面不会重新加载服务端插件。
- 支持 DSH 0.3.x 和 0.4.x，已在 `0.3.0-rc.1` 和 `0.4.0-alpha.1` 验证。0.1 和 0.2 系列的具体范围见 [package.json](https://github.com/fourzkw/dsh-drawai/blob/master/package.json) 的 `engines.dsh`。
- 从 GitHub 安装、打开旧画布与常见问题见[完整安装指南](https://fourzkw.github.io/dsh-drawai/styles/guide/#ch-1-2)。

</details>

## 核心能力

| 想做什么 | 可以怎样改 | 交付 |
| --- | --- | --- |
| 流程图、架构图、海报 | 拖动节点、双击改字、调整连线和图层，或让 AI 只改选区 | SVG、PNG |
| 图片矢量化 | 导入位图，生成可编辑的 SVG 复刻，与原图对照修改 | SVG、PNG |
| MG 动画、产品演示 | 先看分镜和关键帧，再调整某个镜头、节奏或风格 | MP4、剪映草稿 |
| 实拍剪辑、录屏混剪 | 在多轨时间轴上调整剪点、字幕、旁白、配乐和转场 | MP4、剪映草稿 |

双击画布空白处可以直接写字。按 T 后拖出文字框，按 Shift + 1 查看全图，按 `?` 查看快捷键。更多操作见[画布交互指南](docs/canvas-interactions.md)，包括连线、对齐、缩放和排版检查。

| [可编辑画布](https://fourzkw.github.io/dsh-drawai/styles/guide/media/canvas.jpg) | [剪辑工作台](https://fourzkw.github.io/dsh-drawai/styles/guide/media/workbench.jpg) |
| :---: | :---: |
| [![海报的文字和插画可以单独修改](https://fourzkw.github.io/dsh-drawai/styles/guide/media/canvas.jpg)](https://fourzkw.github.io/dsh-drawai/styles/guide/media/canvas.jpg) | [![素材、预览、属性与多轨时间轴](https://fourzkw.github.io/dsh-drawai/styles/guide/media/workbench.jpg)](https://fourzkw.github.io/dsh-drawai/styles/guide/media/workbench.jpg) |

## 作品展示

点击封面进入放映室，播放样片、查看风格参数和参考提示词。

| [![海上咖啡馆](https://fourzkw.github.io/dsh-drawai/styles/media/03-isometric.jpg)](https://fourzkw.github.io/dsh-drawai/styles/#03-isometric) | [![猫爪下的红线](https://fourzkw.github.io/dsh-drawai/styles/media/05-cel-boil.jpg)](https://fourzkw.github.io/dsh-drawai/styles/#05-cel-boil) | [![屋顶追星记](https://fourzkw.github.io/dsh-drawai/styles/media/20-pixel.jpg)](https://fourzkw.github.io/dsh-drawai/styles/#20-pixel) |
| :---: | :---: | :---: |
| 海上咖啡馆 · 等轴 2.5D | 猫爪下的红线 · 逐帧手绘 | 屋顶追星记 · 像素动画 |
| [![雨过荷香](https://fourzkw.github.io/dsh-drawai/styles/media/23-ink-wash.jpg)](https://fourzkw.github.io/dsh-drawai/styles/#23-ink-wash) | [![周末散步提案](https://fourzkw.github.io/dsh-drawai/styles/media/06-collage.jpg)](https://fourzkw.github.io/dsh-drawai/styles/#06-collage) | [![TARGET ACQUIRED](https://fourzkw.github.io/dsh-drawai/styles/media/22-hud.jpg)](https://fourzkw.github.io/dsh-drawai/styles/#22-hud) |
| 雨过荷香 · 水墨 | 周末散步提案 · 拼贴 | TARGET ACQUIRED · 赛博 HUD |

[风格放映室](https://fourzkw.github.io/dsh-drawai/styles/) 收录 15 支样片。选中喜欢的风格，点 **用此风格创作**，填入自己的主题、画幅和时长。

## 快速开始

### 创作中心

在左侧 **DrawAI → 学习中心** 选一门课，点 **开始实战**。插件会新建独立练习画布。每一步都有快速体验、标准创作、专业制作三版提示词，选一版发到当前会话，核对结果后再继续。

[![DrawAI 创作中心，含海报、标志动画和探店剪辑课程](https://fourzkw.github.io/dsh-drawai/styles/guide/media/creator.jpg)](https://fourzkw.github.io/dsh-drawai/#learn)

**作品案例** 支持离线预览 15 支样片，点分镜时间段即可回看。**我的创作** 保留本会话最近打开的 24 份画布。首次打开的欢迎窗可以从 **公告** 或 **文件 → 欢迎与公告** 重看。

### 第一次绘图

在画布里点 **文件 → 新建画布…**，把这段话发给 AI。

```text
用 DrawAI 画一张暖白底竖版海报，画出山和咖啡杯。
把「山野咖啡」「周六开业」「第二杯半价」分别做成能双击修改的文字节点。
```

双击优惠改成「全场八折」，选中它，再说「请重读画布，只把我选中的优惠改成深橘色粗体，居中放大两成」。不满意可以用 **编辑 → 撤销 AI 改动**。也可以[直接下载官网示例](https://fourzkw.github.io/dsh-drawai/)，放进会话工作区后用 **文件 → 打开…** 继续修改。

### 第一次做视频

先让 AI 用 `motion_setup` 的 `status` 检查环境，缺什么再用 `prepare` 准备。运行时与 FFmpeg 首次下载约数百 MB，之后复用缓存。只画图可以跳过。

```text
用 DrawAI 做一个 6 秒横屏无声片头。深棕线条先勾出山峰，再连成咖啡杯口，
热气升起，最后一秒定格在「山野咖啡」。保留可编辑工程，先给我预览。
```

从画布顶栏进入 **剪辑工作台**。确认节奏后导出 MP4，也可以导出剪映多轨草稿。

[多轨剪辑与动画引擎指南](docs/motion-editing-engine.md)介绍画面编辑、预览加速、分段缓存、子序列和 Blender、Manim、Python 素材生成。

### 用实拍素材剪一支短片

在会话工作区的 `探店素材/` 放至少两段实拍视频，建议合计 15 秒以上。

```text
请看「探店素材/」里的视频，为一支 8 到 12 秒的探店短片选开场、过程和收尾。
先列出文件名和起止时间，我确认后再用 DrawAI 剪初稿，保留原声。
```

## 常见问题

- **支持文生图吗？** 目前暂停文生图。可以用 AI 绘制节点、连线与 SVG，已有文生图节点仍可查看和编辑。插件界面为简体中文。
- **旧文件怎么办？** 首次打开 `.drawio` 时会在同目录生成 `.drawai`，保留原文件和媒体。[查看兼容性与当前限制](https://github.com/fourzkw/dsh-drawai/blob/master/docs/native-canvas.md)
- **剪映里还能改什么？** 视频、叠加轨、音频与字幕按时间轴位置保留。程序化场景和转场会预渲染成片段，请保留原工程。
- **怎样排查问题？** 先看[完整 FAQ](https://fourzkw.github.io/dsh-drawai/styles/guide/#ch-6)。提交 [Issue](https://github.com/fourzkw/dsh-drawai/issues) 时请附 DSH 版本、插件版本、操作步骤及脱敏后的报错。

## 文档导航

- **创作**　[图文指南](https://github.com/fourzkw/dsh-drawai/blob/master/showcase/guide/content.md) · [通用提示词](https://github.com/fourzkw/dsh-drawai/blob/master/showcase/native/prompt-template.md) · [动效制作流程](https://github.com/fourzkw/dsh-drawai/blob/master/docs/motion-video-playbook.md)
- **工程**　[画布](https://github.com/fourzkw/dsh-drawai/blob/master/docs/native-canvas.md) · [视频](https://github.com/fourzkw/dsh-drawai/blob/master/docs/motion-video.md) · [音频](https://github.com/fourzkw/dsh-drawai/blob/master/docs/motion-audio.md) · [视频节点](https://github.com/fourzkw/dsh-drawai/blob/master/docs/video-nodes.md)
- **开发**　[画布工具](https://github.com/fourzkw/dsh-drawai/blob/master/docs/diagram-tools.md) · [系统架构](https://github.com/fourzkw/dsh-drawai/blob/master/docs/motion-architecture.md) · [体验设计](https://github.com/fourzkw/dsh-drawai/blob/master/docs/design.md) · [路线图](https://github.com/fourzkw/dsh-drawai/blob/master/docs/motion-workbench-roadmap.md) · [官网维护](https://github.com/fourzkw/dsh-drawai/blob/master/showcase/README.md)

<details>
<summary>历史设计与阶段验收记录</summary>

[S0 基线与差距审计](https://github.com/fourzkw/dsh-drawai/blob/master/docs/motion-s0-baseline-audit.md) · [S2](https://github.com/fourzkw/dsh-drawai/blob/master/docs/motion-s2-acceptance.md) · [S3](https://github.com/fourzkw/dsh-drawai/blob/master/docs/motion-s3-acceptance.md) · [S4](https://github.com/fourzkw/dsh-drawai/blob/master/docs/motion-s4-acceptance.md) · [S5](https://github.com/fourzkw/dsh-drawai/blob/master/docs/motion-s5-acceptance.md)

</details>

## 开发与贡献

请先读 [AGENTS.md](https://github.com/fourzkw/dsh-drawai/blob/master/AGENTS.md)。从 `develop` 切分支，每个 issue 单独开发。修改 `src/` 时需重新构建，并在同一个提交中包含 `lib/`。

```powershell
npm ci
npm run build
npm run check
npm test
npm run test:motion-sync   # 视频或音频改动
npm run showcase:build     # 官网改动
npm run showcase:check
```

[提交 PR](https://github.com/fourzkw/dsh-drawai/pulls) · [构建与发布](https://github.com/fourzkw/dsh-drawai/blob/master/docs/release.md)

## 开源许可

MIT © 2026 fourzkw。字体、风格素材和按需下载组件的来源与许可见 [LICENSE](https://github.com/fourzkw/dsh-drawai/blob/master/LICENSE) 和 [第三方声明](https://github.com/fourzkw/dsh-drawai/blob/master/showcase/THIRD_PARTY_NOTICES.md)。使用外部素材时请另行核对许可。
