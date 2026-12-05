# dsh-drawai

[![npm version](https://img.shields.io/npm/v/dsh-drawai)](https://www.npmjs.com/package/dsh-drawai) [![npm downloads](https://img.shields.io/npm/dt/dsh-drawai)](https://www.npmjs.com/package/dsh-drawai) [![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

> **在线风格展示：<https://fourzkw.github.io/dsh-drawai/styles/>**  
> 查看 15 种内置风格的样片、制作说明和可复制提示词。

**在 DeepSeek Harness 里，用可编辑画布整理素材，用剪辑工作台制作动画和剪辑视频。你和 AI 可以接着编辑同一份工程。**

DrawAI 在右侧栏提供画布，也向对话中的模型提供读图、改图和视频工程工具。你可以自己拖动、连线、改字，也可以让模型继续编辑同一份文件。

![DrawAI 画布与对话界面](docs/picture/整体界面图.png)

## 能做什么

- **绘图与排版**：用形状、文字、表格、图层和连线制作流程图、架构图、分镜表；支持多页、对齐、查找、撤销和 SVG / PNG 导出。
- **对话改图**：描述需求，让模型读取画布、增加或调整节点和连线；选中的对象也可作为当前操作的上下文。
- **图片复刻与视频素材**：导入图片，生成可编辑的 SVG 复刻；导入视频后播放、抽帧或导出，也可作为剪辑素材进入当前工程。
- **画布与剪辑工作台**：画布负责绘图、素材整理和特殊卡片；每份 `.drawai` 文档共享一个剪辑工程。可从工作台素材区直接添加当前页元素，或从选区「加入剪辑素材」，再排主轨/叠加轨、预览并导出成片。
- **剪辑与导出**：本地视频可直接入库，待补的录屏或口播区间可先设素材占位。时间轴支持独立字幕、关键帧、局部风格和切点转场；可导出 MP4 或剪映多轨草稿。
- **声音**：导入音频，或从 Freesound 搜索音效；在视频时间轴上安排音乐、旁白、淡入淡出与节拍。

文生图目前暂未开放；已有文生图节点中的图片和数据仍可显示与编辑。

## 安装

先安装并启动 DeepSeek Harness。选择实际使用的 profile 安装插件：

```powershell
# DeepSeek Harness 桌面版
dsh plugin --profile desktop add dsh-drawai@latest

# 使用 dsh web 时，安装到 web profile
dsh plugin --profile web add dsh-drawai@latest
```

桌面版和 Web 分别管理插件，只需运行需要的命令。安装完成后**完全重启对应的宿主**，然后在右侧栏找到「DrawAI 画布」。

更新到最新版：

```powershell
# 桌面版；Web 版将 desktop 改为 web
dsh plugin --profile desktop update dsh-drawai@latest
```

也可从 GitHub 安装仓库当前版本：`dsh plugin --profile web add github:fourzkw/dsh-drawai`。GitHub 版本可能包含尚未发布到 npm 的变更。

> 本文说明 0.5.0 的工作流。`@latest` 安装 npm 当前发布的版本；版本变化见 [发布说明](docs/release.md)。

## 第一次使用

1. 打开右侧栏「DrawAI 画布」，选择 **文件 → 新建画布…**，输入名称并创建。也可以通过 **文件 → 打开…** 选择工作区中的 `.drawai` 或 `.drawio`。
2. 从画布右侧元素条选择形状，在画布上放置；双击节点编辑文字。拖动节点、连接关系，或使用图层和对齐工具整理版面。
3. 在对话里提出需求，例如：

   > 在当前画布画一个用户登录流程：输入账号密码，验证成功进入首页，失败时提示重试。

4. 模型完成后，可以继续手动调整，或选中节点后说「把这些步骤改成蓝色」；需要时通过画布的编辑菜单撤销 AI 改动。

画布文件保存在当前工作区。新建默认使用 `.drawai`；界面打开旧 `.drawio` 时会迁移到 `.drawai`，并保留原文件。格式、媒体目录和迁移限制见[原生画布与兼容说明](docs/native-canvas.md)。

## 常用工作流

### 画图和改图

画布支持形状、独立文字、表格、SVG 和位图节点，以及直线、折线、曲线、自环和悬空连线。可用多选、图层、顺序、对齐和页面切换整理内容；双击文字或表格编辑。

模型通过 `diagram_read` 读取结构、样式、选区与文件版本，通过 `diagram_apply` 增删或修改节点和边。对于并发编辑，`expectRevision` 可在文件版本不匹配时阻止写入。要成品图时用 `diagram_export` 在宿主侧直接导成 SVG / PNG —— 不需要打开画布，QQ、CLI 这类没有侧栏的通道也能用。

例如可以继续对话：

> 在失败分支增加「找回密码」，并把验证和结果放在同一图层。

需要查看结构化操作、批量编辑和 `traceImage` 参数时，见[画布 AI 工具参考](docs/diagram-tools.md)。

### 图片复刻与视频素材

- **图片**：将 PNG、JPEG、GIF 或 WebP 拖入画布或从剪贴板粘贴；选中图片节点，用工具栏「绘制」设置参数并生成 SVG 复刻。原图保留。
- **视频**：导入后直接播放、预览、抽帧或导出。选中节点点「加入剪辑素材」，即登记到当前画布对应的剪辑工程；节点不提供编辑或绘制视频入口。

图片复刻结果取决于原图、颜色数、细节参数及字符预算，不保证与原素材完全一致。视频格式、播放和导出条件见[视频节点说明](docs/video-nodes.md)。

### 制作动效视频

**效果展示：科幻 HUD 动效**（10 秒，1920 × 1080）

[![科幻 HUD 动效视频封面，点击播放](docs/media/motion-showcase.jpg)](docs/media/motion-showcase.mp4)

[▶ 播放完整视频](docs/media/motion-showcase.mp4)

1. 点画布顶栏「剪辑工作台」进入当前文档唯一的剪辑工程；空白画布也能进入。
2. 在工作台素材区点「＋ 从画布添加」多选当前页元素；也可以回到画布选中图表、图片、视频或成组元素，点「加入剪辑素材」。图片和视频优先使用原文件，静态元素按选区边界导出透明快照；音频节点会直接进入对应音轨。
3. 在工作台素材区点「主轨」或「叠加轨」添加到播放头；同一素材可多次使用，每段独立保存裁入点、时长和变换。主轨片段改长会自动顺延后段，叠加冲突会自动分轨或换轨。按住 Ctrl/⌘ 或 Shift 可多选片段并编组；点任一成员选整组，纯叠加轨分组可整体平移，含主轨分组可整组删除但不能自由平移。未上轨、未被镜头参考占用的素材可从素材卡删除，画布原件不受影响。
4. 镜头卡可作为单镜动效参考；风格卡可设为整片默认风格，也可以在场景或片段的属性面板选局部风格，为相邻主轨片段加切点转场。
5. 在工作台预览并导出 MP4。要在剪映继续编辑，可选「导出剪映草稿」，保留画面分轨、独立音频和可编辑字幕；程序化场景与转场会预渲染，详见[导出与兼容说明](docs/motion-video.md#质量闭环与剪映导出)。导出不会回填或改写画布节点。

AI 通过 `motion_project` 建工程或导入素材后，默认会自动打开对应画布并进入剪辑工作台；`motion_edit` 可读取时间线并批量执行插入、分割、裁剪、移动、编组、解组、替换和删除，整批操作要么全部写入、要么全部不写。工作台 UI 与 AI 共用同一套底层时间线命令，避免两套剪辑语义；工作台保存普通片段编辑时也提交这批命令及 `baseRevision`，由宿主在工程锁内重放并原子写盘。已打开的工作台会轮询工程版本，自动同步 AI 写入的时间轴或新素材。多页画布会先切到 AI 指定的页面再打开工作台。

工程按画布文档的持久 ID 定位，翻页、改名、同工作区移动或重新打开都会回到同一工程。完整流程见[画布与剪辑工作台](docs/motion-video.md)。

### 本地视频、录屏与素材占位

在素材区点「导入本地视频」可导入 MP4、WebM、MOV 或 MKV。需要真实界面素材时，可让 AI 使用内置的 `drawai-screen-capture` 技能录制 Windows 界面，再把 MP4 导入同一工程。尚未拍摄的素材可以先在时间轴「加素材占位」，记录区间和采集要求，之后选中时间轴上的占位，在属性面板选择素材并点「填入空档」。详见[剪辑工作台指南](docs/motion-video.md#素材占位)。

### 配音与音效

画布音频节点负责保存和试听素材；从工作台「从画布添加」可把音频按播放头加入对应音轨，不需要连视频，时间轴再决定音量、淡入淡出等设置。`motion_voice` 可处理旁白，`motion_audio` 可分析节拍，`motion_audio_verify` 可回测成片音轨。

Freesound 搜索结果带许可信息，使用前请自行确认是否符合用途及署名要求。详细操作见[声音制作说明](docs/motion-audio.md)。

## 首次下载与配置

基础画布可以先使用。首次使用视频功能时，可让 AI 运行 `motion_setup` 的 `status` 检查环境，再用 `prepare` 安装缺失的视频运行时和 FFmpeg。预览、渲染和导出工具在环境未就绪时会提示先准备，不会在该次调用内静默安装。

| 组件 | 何时使用 | 默认位置与配置 |
|---|---|---|
| **视频运行环境** | 首次渲染或网页素材采集 | `~/.dsh/drawai-video-runtime/`；可用 `DRAWAI_VIDEO_RUNTIME_DIR` 指定目录、`DRAWAI_RUNTIME_REGISTRY` 指定 npm 镜像 |
| **动效字体和素材库** | 建立视频工程或使用插件素材库时 | `~/.dsh/drawai-assets/v1/`；首次下载约 145 MB；可用 `DRAWAI_ASSETS_DIR` 指定目录、`DRAWAI_ASSETS_URL` 指定下载地址 |
| **整片风格参考帧** | 第一次读某种风格的参考帧，或手动 `mg_style {action:"install"}` | `~/.dsh/drawai-style-reference-frames/collection-<日期>/`；首次下载约 40 MB，可选；可用 `DRAWAI_STYLE_FRAMES_DIR` 换父目录、`DRAWAI_STYLE_FRAMES_URL` 换下载地址，或用 `DRAWAI_STYLE_REFERENCE_DIR` 指向自己准备的集合；离线时用 `mg_style {action:"install", file:"<本地 .tar.gz 或解压后的集合目录>"}` 直接装，不联网 |
| **FFmpeg** | 音频导入、素材探测、视频导出、帧检和混音等 | `~/.dsh/drawai-ffmpeg/<平台>-<架构>/`；也可用 `DRAWAI_FFMPEG_PATH` 指定已有程序，或用 `DRAWAI_FFMPEG_DIR` 设置缓存目录 |
| **浏览器** | 动效预览与渲染、部分网页采集 | 使用可用的 Chrome / Edge；也可通过 `DRAWAI_CHROME_PATH` 指定。部分渲染路径可能下载 Chromium |

FFmpeg 按显式路径、系统 PATH、缓存及自动下载的顺序查找，并检查所需功能。首次下载可能因网络环境长时间没有进度；当前下载器不会自动使用 `HTTP_PROXY` / `HTTPS_PROXY`。可通过 `DRAWAI_FFMPEG_MIRROR` 配置可直连的镜像，或安装完整 FFmpeg 后设置 `DRAWAI_FFMPEG_PATH`。下载失败时检查网络和宿主日志后重试。

在画布菜单的「偏好…」中可以设置网格、默认形状和配色。各组件来源和许可见 [LICENSE](LICENSE)。

## 常见问题

**安装后没有看到画布？** 确认插件装到了正在使用的 `desktop` 或 `web` profile，并已完全重启对应宿主。

**打开面板后是空的？** 先通过「文件 → 新建画布…」创建文件，或打开现有画布；空面板不会自动创建文件。

**旧 `.drawio` 会怎样处理？** 界面打开时会尝试迁移到同目录的 `.drawai`，原文件保留；若原文件在迁移后被外部修改，会提示冲突。详见[迁移说明](docs/native-canvas.md)。

**视频或音频第一次使用较慢？** 可能正在准备运行环境、字体素材或 FFmpeg。它们分别缓存；失败时查看界面提示和宿主日志，并确认下载地址可访问。

## 已知限制

- 文生图当前未开放；界面语言目前为简体中文。
- 多页可切换和编辑，但尚不支持在界面中新建页。
- `.drawio.svg`、`.png`、`.html` 这类内嵌载体不支持；部分 drawio 特有样式和单元会保留但不渲染。外链或相对路径图片不会直接显示。
- 画布导出支持 SVG 与 PNG，不提供 PDF 导出。部分大图、大画布场景的性能取决于文件规模和宿主环境。
- 音频节点需要加入视频工程时间轴才会进入成片；旁白能力依赖本机可用的合成服务或系统语音。

## 文档

| 文档 | 内容 |
|---|---|
| [原生画布与兼容说明](docs/native-canvas.md) | `.drawai`、媒体目录与 `.drawio` 迁移 |
| [画布 AI 工具参考](docs/diagram-tools.md) | `diagram_read`、`diagram_apply`、`diagram_export` 和图片矢量化 |
| [视频节点说明](docs/video-nodes.md) | 视频导入、播放、抽帧、加入剪辑素材和导出 |
| [画布与剪辑工作台](docs/motion-video.md) | 一画布一工程、素材导入、时间轴、预览与导出 |
| [动效视频制作流程与规范](docs/motion-video-playbook.md) | 从立项、分镜到样片和交付 |
| [剪辑工作台发展规划与优化方案](docs/motion-workbench-roadmap.md) | 产品边界、目标架构、分阶段路线与验收标准 |
| [剪辑工程架构与代码地图](docs/motion-architecture.md) | 模块职责、关键不变量、技术债与整理顺序 |
| [剪辑工程 S0 基线与差距审计](docs/motion-s0-baseline-audit.md) | S0 代码基线、S1 提交边界、验收证据与遗留项 |
| [剪辑工程 S3 验收记录](docs/motion-s3-acceptance.md) | AI 查询、批量事务、撤销/重做与观察接口 |
| [剪辑工程 S4 验收记录](docs/motion-s4-acceptance.md) | 镜头语义、独立字幕、元素级动画与人工作业面 |
| [剪辑工程 S5 验收记录](docs/motion-s5-acceptance.md) | 工程质量审计、问题定位、关键帧观察、局部修复与轮次限制 |
| [声音制作说明](docs/motion-audio.md) | 音轨、音效、旁白和节拍 |
| [设计与安装细节](docs/design.md) | 宿主集成、本地开发与实现设计 |
| [发布说明](docs/release.md) | 版本记录与素材包发布 |

## 开发

源码位于 `src/`，`lib/` 是构建产物。Node.js 版本要求见 [package.json](package.json)。

```sh
npm run build   # 构建宿主与客户端
npm run check   # 安装前烟测及源码/产物同步检查
npm test        # 回归测试
npm run watch   # 开发时监听并重建
```

测试需要能解析 `@deepseek-ai/dsh-tools`；本地开发安装和宿主重启方式见[设计文档](docs/design.md#安装)。

## License

插件采用 [MIT License](LICENSE)。第三方字体、素材及按需下载组件的许可和来源见同一文件；使用外部音效等素材时，请另行核对其许可。
