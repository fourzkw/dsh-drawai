<div align="center">

# DrawAI

**可独立使用或内嵌 DeepSeek Harness 的 AI 视觉创作工作台**

[![npm version](https://img.shields.io/npm/v/dsh-drawai)](https://www.npmjs.com/package/dsh-drawai) [![npm downloads](https://img.shields.io/npm/dt/dsh-drawai)](https://www.npmjs.com/package/dsh-drawai) [![GitHub stars](https://img.shields.io/github/stars/fourzkw/dsh-drawai)](https://github.com/fourzkw/dsh-drawai/stargazers) [![License](https://img.shields.io/badge/license-MIT-blue)](https://github.com/fourzkw/dsh-drawai/blob/develop/LICENSE)

[官网试改海报](https://fourzkw.github.io/dsh-drawai/) · [快速安装](#快速安装) · [24 秒演示](https://fourzkw.github.io/dsh-drawai/#tour) · [作品展示](#作品展示) · [使用指南](https://fourzkw.github.io/dsh-drawai/styles/guide/) · [English](https://github.com/fourzkw/dsh-drawai/blob/develop/README.en.md)

<a href="https://fourzkw.github.io/dsh-drawai/#tour"><img src="https://fourzkw.github.io/dsh-drawai/cover.jpg" alt="DrawAI · AI 起稿，你接着改。观看 24 秒海报编辑演示" width="820"></a>

</div>

用对话画流程图、做动画、剪视频，再亲手调整细节。你和 AI 编辑同一份 `.drawai` 工程。比如你把海报上的「第二杯半价」改成「全场八折」，再让 AI 只放大这一行，店名、日期和插画都留在原位。

### 界面语言

DSH 插件和独立 Studio 都可以在顶栏选择 **简体中文**、**English** 或 **自动**。自动模式优先跟随 DSH 的界面语言，未提供时跟随浏览器语言。浏览器语言不受支持时使用简体中文。

切换后，画布、工程库、学习中心和剪辑工作台会立即更新。工程名、画布文字、字幕和素材保持原样。DSH 将选择保存在当前浏览器中，Studio 将选择保存在本机数据目录中，重启后仍然有效。只读 Studio 会话中的语言切换仅在当前会话生效。

Agent 工具在宿主启动时注册。如需英文工具说明和参数描述，请先设置环境变量 `DRAWAI_LOCALE=en`，再启动或重启 DSH 或 Studio。工具名和参数不变。完整指南和部分诊断信息仍为中文。

**选择使用方式**　已使用 DeepSeek Harness 的用户可以直接[安装稳定版插件](#快速安装)。想在 Windows 上独立使用，或让 Codex 参与分镜创作，可以[从源码试用 DrawAI Studio](#试用独立工作台)。[0.6.0 发布说明](https://github.com/fourzkw/dsh-drawai/blob/v0.6.0/docs/release.md)介绍了工程库、剪辑和升级注意事项。

<a id="安装"></a>

## 快速安装

**使用 DSH 0.4？** 请安装或更新至 DrawAI `0.6.0` 或更高版本。已在 DSH Web `0.4.0-rc.1` 和 `0.3.0-rc.5` 验证侧栏、画布读写和自动刷新。兼容范围包含 `0.4.0` 正式版及后续 `0.4.x`，正式版尚未实测。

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
- DSH 0.1、0.2、0.3 系列的兼容范围保持不变，已在 `0.3.0-rc.1` 验证。完整范围见 [package.json](https://github.com/fourzkw/dsh-drawai/blob/develop/package.json) 的 `engines.dsh`。
- 从 GitHub 安装、打开旧画布与常见问题见[完整安装指南](https://fourzkw.github.io/dsh-drawai/styles/guide/#ch-1-2)。

</details>

## 试用独立工作台

DrawAI Studio 目前提供 Windows 本地预览，可以独立运行。若在 DSH 中也安装了 DrawAI `0.6.0` 或更高版本，两个入口就能在同一台电脑、同一系统用户下共用工程。上面的 `@latest` 命令只安装 DSH 插件。

安装 Node.js 22 和 Chrome 或 Edge，检出仓库的 `develop` 分支，在仓库根目录运行以下命令。

```powershell
npm ci
npm run build
npm run studio
```

- **换个工作区继续剪。** 在 **文件 → 打开…** 搜索工程名，即可继续编辑同一份画布和时间线。旧文件从 **文件 → 打开工作区文件…** 打开。换机前请用 **工程备份** 保存并校验素材。[工程库与恢复](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/global-projects.md)
- **把一个镜头交给 Codex。** 在 Studio 打开工程，点 **连接 Agent**，选择片段、有效时长和“只提交候选”。收到提案后，在相同帧上比较原稿和候选，确认后再采用。[连接与授权指南](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/studio-preview.md)
- **检查本机环境。** 运行 `npm run agent -- doctor`，查看浏览器、FFmpeg 和素材状态。独立安装包、便携包和离线插件的验证范围见[Windows 实测记录](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/studio-validation.md)。

## 核心能力

| 想做什么 | 可以怎样改 | 交付 |
| --- | --- | --- |
| 流程图、架构图、海报 | 拖动节点、双击改字、调整连线和图层，或让 AI 只改选区 | SVG、PNG |
| 图片矢量化 | 导入位图，生成可编辑的 SVG 复刻，与原图对照修改 | SVG、PNG |
| MG 动画、产品演示 | 先看分镜和关键帧，再调整某个镜头、节奏或风格 | MP4、剪映草稿 |
| 实拍剪辑、录屏混剪 | 在多轨时间轴上调整剪点、字幕、旁白、配乐和转场 | MP4、剪映草稿 |

双击画布空白处可以直接写字。按 T 后拖出文字框，按 Shift + 1 查看全图，按 `?` 查看快捷键。更多操作见[画布交互指南](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/canvas-interactions.md)，包括连线、对齐、缩放和排版检查。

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

**作品案例** 支持离线预览 15 支样片，点分镜时间段即可回看。从 **我的创作** 可以继续练习或打开之前的作品。首次打开的欢迎窗可以从 **公告** 或 **文件 → 欢迎与公告** 重看。

### 第一次绘图

在画布里点 **文件 → 新建画布…**，把这段话发给 AI。

```text
用 DrawAI 画一张暖白底竖版海报，画出山和咖啡杯。
把「山野咖啡」「周六开业」「第二杯半价」分别做成能双击修改的文字节点。
```

双击优惠改成「全场八折」，选中它，再说「请重读画布，只把我选中的优惠改成深橘色粗体，居中放大两成」。不满意可以用 **编辑 → 撤销 AI 改动**。也可以[下载官网示例](https://fourzkw.github.io/dsh-drawai/)，放进会话工作区后从 **文件** 菜单打开。使用工程库的版本请选择 **打开工作区文件…**。

### 第一次做视频

先让 AI 用 `motion_setup` 的 `status` 检查环境，缺什么再用 `prepare` 准备。运行时与 FFmpeg 首次下载约数百 MB，之后复用缓存。只画图可以跳过。

```text
用 DrawAI 做一个 6 秒横屏无声片头。深棕线条先勾出山峰，再连成咖啡杯口，
热气升起，最后一秒定格在「山野咖啡」。保留可编辑工程，先给我预览。
```

从画布顶栏进入 **剪辑工作台**。确认节奏后导出 MP4，也可以导出剪映多轨草稿。

[多轨剪辑与动画引擎指南](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-editing-engine.md)介绍画面编辑、预览加速、分段缓存、子序列和 Blender、Manim、Python 素材生成。

### 用「假如系列」和「光影人物志」讲故事

在剪辑工作台打开 **创作 → 整片风格 → 系列**，选「假如系列」或「光影人物志」，填一句这期的想法，点 **保存设置**。也可以从画布的 **创作风格库** 搜索系列名称添加风格卡，或直接告诉 AI 想做哪一期。

风格库有 15 种视觉风格和 2 个系列。点选卡片可看创作要点，选择「光影人物志」可直接播放本地样片《一生山河｜毛泽东·十三章》。画布和 AI 都支持用中英文或多个关键词搜索，例如「包豪斯 几何」「What If」和「人物传记」。

```text
用 DrawAI 的「假如系列」做一期《假如你每天能暂停时间一分钟》。
观众从标题就知道规则，主角要通过两次经历才发现。先给我看前两幕。
```

```text
参考「光影人物志」的样片《一生山河｜毛泽东·十三章》，用扁平插画讲人物的经历。
先试画两个年龄的侧脸，观察光线和动作怎样交代时间变化。
用一件物品连接开头和结尾，时长根据故事和字幕调整。
```

设为整片风格后，`STYLE.md` 提供叙事和画面指南。「假如系列」可在 `PROJECT.md` 记录人物关系、规则和线索，复用 `components/what-if.js` 里的人物动作。「光影人物志」可记录各年龄的造型、事件与引文出处，用 `components/biography.js` 试绘人物、场景和姓名卡。

重复应用会保留本期记录和组件修改。已经做好的镜头保留自己的代码，调整组件后可让 AI 更新指定镜头。

### 用实拍素材剪一支短片

在会话工作区的 `探店素材/` 放至少两段实拍视频，建议合计 15 秒以上。

```text
请看「探店素材/」里的视频，为一支 8 到 12 秒的探店短片选开场、过程和收尾。
先列出文件名和起止时间，我确认后再用 DrawAI 剪初稿，保留原声。
```

在 DSH 插件或独立 Studio 的剪辑工作台打开 **更多 → 导出规格**，选择 1080p、4K 或 8K，30、60 或 120 fps，以及 H.264、H.265 或 AV1 的 8 位或 10 位输出。切换导出帧率会按时间抽帧或重复帧，工程时长、剪辑点和音轨位置保持不变。详见[导出规格](docs/motion-editing-engine.md#导出规格)。

### 让 AI 修改指定帧

在 DSH 插件或独立 Studio 的剪辑工作台保存修改，把播放头停在目标帧，打开 **更多 → 复制帧锚点**。选择片段和要调整的元素，复制 `frameRef`，粘贴到已连接该工程的 AI 对话中。

> 把这一帧所选元素的透明度调到 0.8。先试运行，等我确认再保存。

工程更新后请重新复制。详见[帧锚点的查询与修改](docs/motion-editing-engine.md#帧锚点)和 [Studio 授权说明](docs/studio-preview.md#用帧锚点指定位置)。

## 常见问题

- **Windows 上的 WSL 画布保存失败怎么办？** 在 DSH 桌面版打开 `\\wsl.localhost\发行版\…` 或 `\\wsl$\发行版\…` 工作区时，若覆盖已有画布遇到 `GetFileSecurityW EIO (Win32 1)`，插件会在同目录暂存并复核原稿后再替换。无需切换到完全访问模式。若仍失败，请保留编辑窗口，检查 WSL 和目录写权限。反馈时请附上 DSH 版本、`/drawai/api/diagnostics` 中的 `build` 信息及隐去个人路径的错误消息。
- **支持文生图吗？** 目前暂停文生图。可以用 AI 绘制节点、连线与 SVG，已有文生图节点仍可查看和编辑。
- **旧文件怎么办？** 首次打开 `.drawio` 时会在同目录生成 `.drawai`，保留原文件和媒体。[查看兼容性与当前限制](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/native-canvas.md)
- **剪映里还能改什么？** 视频、叠加轨、音频与字幕按时间轴位置保留。程序化场景和转场会预渲染成片段，请保留原工程。
- **Windows 上的 Edge 刚启动就退出怎么办？** 如果截图提示没有生成图片，或视频预览报 `Closed with 0 signal: null`，请先更新到 DrawAI `0.6.0` 或更高版本，完全退出并重启 DSH。新版会在启动浏览器时过滤从宿主继承的 Windows 兼容标记。若仍有问题，请记录浏览器路径和版本，也可将 `DRAWAI_CHROME_PATH` 指向已安装的 Chrome 后重启 DSH。[查看问题记录 #78](https://github.com/fourzkw/dsh-drawai/issues/78)
- **版本号相同，为什么功能不同？** Studio 的「本机设置」和 DSH 的 `/drawai/api/diagnostics` 会显示版本号和 12 位构建编号。更新后请重启对应入口。开发时可在仓库执行 `node tools/build-info.mjs "另一份安装目录"`，比对两边实际使用的核心文件。
- **怎样排查问题？** 先看[完整 FAQ](https://fourzkw.github.io/dsh-drawai/styles/guide/#ch-6)。提交 [Issue](https://github.com/fourzkw/dsh-drawai/issues) 时请附 DSH 版本、插件版本、操作步骤及脱敏后的报错。

## 文档导航

- **创作**　[图文指南](https://github.com/fourzkw/dsh-drawai/blob/develop/showcase/guide/content.md) · [通用提示词](https://github.com/fourzkw/dsh-drawai/blob/develop/showcase/native/prompt-template.md) · [动效制作流程](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-video-playbook.md)
- **工程**　[画布](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/native-canvas.md) · [视频](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-video.md) · [音频](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-audio.md) · [视频节点](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/video-nodes.md)
- **开发**　[画布工具](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/diagram-tools.md) · [系统架构](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-architecture.md) · [体验设计](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/design.md) · [路线图](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-workbench-roadmap.md) · [官网维护](https://github.com/fourzkw/dsh-drawai/blob/develop/showcase/README.md)

<details>
<summary>历史设计与阶段验收记录</summary>

[S0 基线与差距审计](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-s0-baseline-audit.md) · [S2](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-s2-acceptance.md) · [S3](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-s3-acceptance.md) · [S4](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-s4-acceptance.md) · [S5](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/motion-s5-acceptance.md)

</details>

## 开发与贡献

请先读 [AGENTS.md](https://github.com/fourzkw/dsh-drawai/blob/develop/AGENTS.md)。从 `develop` 切分支，每个 issue 单独开发。修改 `src/` 时需重新构建，并在同一个提交中包含 `lib/`。

```powershell
npm ci
npm run build
npm run check
npm test
npm run test:motion-sync   # 视频或音频改动
npm run test:edge          # Windows 上复测 #78，需已安装 Edge、视频运行时和 FFmpeg
npm run showcase:build     # 官网改动
npm run showcase:check
```

[提交 PR](https://github.com/fourzkw/dsh-drawai/pulls) · [构建与发布](https://github.com/fourzkw/dsh-drawai/blob/develop/docs/release.md)

## 开源许可

MIT © 2026 fourzkw。字体、风格素材和按需下载组件的来源与许可见 [LICENSE](https://github.com/fourzkw/dsh-drawai/blob/develop/LICENSE) 和 [第三方声明](https://github.com/fourzkw/dsh-drawai/blob/develop/showcase/THIRD_PARTY_NOTICES.md)。使用外部素材时请另行核对许可。
