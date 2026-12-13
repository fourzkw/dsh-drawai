# DrawAI 官网、风格放映室与使用指南

产品首页有[中文](https://fourzkw.github.io/dsh-drawai/)和[英文](https://fourzkw.github.io/dsh-drawai/en/)两版。`home/template.html` 共用页面结构，`home/copy.json` 的每项按中文、英文排列。`home/home.js` 负责海报交互、下载、产品演示、样片预览和复制。首次访问只在用户主动预览时加载视频。

海报在浏览器内演示三步修改，不调用在线模型。下载会新建文档 ID，把六个可编辑节点和内嵌插画放进同一份 `.drawai`。24 秒无声演示在本地测试宿主中运行实际插件界面，使用 `diagram_read` 和 `diagram_apply` 回读并修改海报。录屏配有英文字幕。界面截图复用 `guide/media/`。

## 风格放映室

独立静态站，展示 DrawAI 的 15 种视频风格、样片、参考提示词与移植说明。它不嵌入插件，风格目录从 `src/motion/mgstyles/` 读取，构建后发布到 GitHub Pages。

站内还有一份图文使用指南（`guide/`）：按「安装 → 画布绘图 → 动画视频 → 剪辑工作台 → 技巧 → 常见问题」六章组织，正文在 `showcase/guide/content.md`，构建时和站点共用同一套模板与样式。

页面编号按展示顺序编为 01–15；URL 深链仍使用风格库原始 slug（如 `#05-cel-boil`），所以页面编号和提示词文件名里的编号可能不同。

首屏之后是「开始使用」（`#start`）：先让 DrawAI 检查并按需准备视频运行时和 FFmpeg，再选通用制作模板或风格样片。动效字体、素材包和风格参考帧不由 `motion_setup` 安装，按相关功能的需要获取。

「通用制作模板」（`#template`）可以展开、复制全文或仅复制【本次内容】。在风格详情点「用此风格创作」，会填入风格、画幅、帧率和时长，生成适用于当前剪辑工作台的提示词。样片原提示词保留为制作档案，可能包含旧版视频节点和回填步骤。

**当前有十五支本地样片和十五段本地提示词**：`01-flat-vector`（11 秒，声音修订版）、`02-line-art`（12.05 秒，一笔画）、`03-isometric`（12.05 秒，无闪修订版）、`05-cel-boil`（10 秒，Canvas2D 重制版）、`06-collage`（12 秒）、`08-morph`（10.1 秒，DrawAI Riso 版）、`22-hud`（10 秒）、`20-pixel`（12.1 秒）、`07-liquid`（10.05 秒）、`09-bauhaus`（10.1 秒）、`10-synthwave`（10.1 秒）、`23-ink-wash`（12.1 秒）、`12-aurora-glass`（10.6 秒）、`18-hanazi`（10.1 秒，竖屏）、`19-paperclip`（12.05 秒）。样片按作品实际长度播放，不强制 10 秒。

`08-morph` 使用 `exports/成片/一形万象_DrawAI_riso_10s.mp4` 原片；提示词根据对应画布保存的创作描述、分镜表与风格设置整理。视频音轨的素材来源和许可尚未确认。

`05-cel-boil` 使用 `cat-yarn-boil-reel.drawai.media/clip-2` 的 Canvas2D 重制版，而非旧版 SVG 样片；提示词来自本片制作会话，参考帧和工作区路径按当前用法调整。自动质检为 0 项失败、1 项右侧安全区警告，仍需人工视觉复核。

种子花园、等轴与拼贴样片的来源与取舍：

- `01-flat-vector` 使用 `seed-garden.drawai.media/clip-3`（与新版主节点 `clip-1` 相同），不是旧声音版 `clip-2`。原始创作提示词从 DSH 会话中按 `type=user/message`、`seq=9` 取出；后续声音修订单独成段。用户说的“高频率”后来明确指音效**出现次数**太频繁，不是音频频谱的高频；最终修订把 31 条玻璃/钟琴 cue 降到 5 条，保留 11 秒画面。
- `03-isometric` 使用 `coast-cafe-isometric-remake.drawai.media/clip-3`（无闪修订版），不是旧版 `clip-2`。提示词按实际顺序分为原始创作与无闪修订两次；原片在 135–136、285–286 等镜头边界的整屏暗跳已修订，旧版媒体与备份仍保留在工程中，未被覆盖。
- `06-collage` 使用 `collage-weekend-walk.drawai.media/clip-2`，是完整 12 秒成片，不是 pilot。制作时上游私有抠图与纸张素材缺失，`mg_style frames` 无法生成参考帧，只能按施工包与源码以原创 Canvas2D 素材完成；自动化视觉 QA 的 `energy-ppt` 为 fail（12 fps 阶梯与静止贴纸带来的结构性低动能），属于已知不足，不是无动作。

`02-line-art` 使用 `sea-letter-goldline-12s.drawai.media/clip-1` 的 12 秒主片，不是同工程先做的 5 秒「贝壳到小鱼」预览。提示词来自该片制作会话。已知不足：贝壳在单线约束下画成螺线（海螺）而非扇贝；结尾光环略带提灯感；鱼尾与鱼身、水母线尾有少量交叉。自动质检 0 项失败、10 项通过、8 项警告（第 5 镜整体动能量偏低、3 段时间内容偏空、4 边安全区过窄）；只查看了约 12 个关键帧，没有逐帧回放。

上述四支样片都**没有经过人工试听**；声音结论仅来自电平、峰值、频谱、同步与容器检查，不能当作听感通过。

水墨样片保留已知不足：制作时参考帧接口不可用，改按施工包与源码推进；自动化质检 `energy-ppt` 未通过（多个镜头整体动能量偏低），声音未人工试听。它的提示词已合并首次主题、12 秒时间线与后续制作约束，要求先看关键帧、避免规则数字椭圆叶形、伞状辐射叶脉和透明矩形叠块，并在同一审美细节调整两轮仍不理想时保留可审阅版本。

- 线上地址：<https://fourzkw.github.io/dsh-drawai/styles/>
- 使用指南：<https://fourzkw.github.io/dsh-drawai/styles/guide/>
- 页面入口：`showcase/template.html`
- 使用指南入口：`showcase/guide/template.html` + `showcase/guide/content.md`
- 生成结果：`showcase/index.html`、`showcase/guide/index.html`（都不进 git）

## 本地

```powershell
npm ci
npm run showcase:build   # 组装 .tmp/drawai-pages/
npm run showcase:check   # 校验首页、放映室、指南与跨页链接
npm run showcase:dev     # 构建后预览 http://127.0.0.1:4173/
```

## 使用指南

指南是和站点一起构建的独立页面，复用 `site/style.css` 与 `site/app.js`：

- `guide/content.md`：正文，`## N.` 分章、`### N.M` 分节，构建时自动生成锚点、目录和右侧导航；提示词块用 `<pre class="code prompt" id="g-pN">`，复制按钮由 `app.js` 统一处理。
- `guide/template.html`：页面外壳，只负责 topbar、hero、目录位和正文位。
- `guide/media/`：正文引用的截图与示意图；样片直接引用 `showcase/media/`。
- 改内容后跑 `node tools/guide-build.mjs`，再跑 `node tools/check-guide.mjs` 验证章节、锚点、提示词块、FAQ 和本地引用。

## 数据从哪来

| 内容 | 来源 |
| --- | --- |
| 风格清单、色板、字体、节奏 | `src/motion/mgstyles/catalog.json`；`22-hud`、`20-pixel`、`01-flat-vector`、`02-line-art`、`03-isometric`、`06-collage` 的本地参数用 `showcase/native/styles.json` 覆盖 |
| 提示词 | `showcase/native/prompts/<slug>.md`（`01-flat-vector`、`02-line-art`、`03-isometric`、`05-cel-boil`、`06-collage`、`07-liquid`、`08-morph`、`09-bauhaus`、`10-synthwave`、`12-aurora-glass`、`18-hanazi`、`19-paperclip`、`20-pixel`、`22-hud`、`23-ink-wash`） |
| 通用制作模板 | `showcase/native/prompt-template.md`；`## 提示词全文` 之后才是复制给 DrawAI 的正文，前面的说明只在仓库里看 |
| 开始使用的环境提示词 | `showcase/native/start-prompt.txt`；原样渲染成页面上的复制条，一个字不改 |
| 移植说明 | `src/motion/mgstyles/briefs/<slug>.md` |
| 样片与封面 | `showcase/media/`（`manifest.json` + 十五支 DrawAI 样片与同尺寸封面） |

`04-3d-render` 不在插件支持范围内，不展示；其余未附本地提示词的风格只展示移植说明。素材许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 构建与部署

- `tools/showcase-build.mjs`：把 catalog、brief、本地提示词和通用制作模板渲染成静态 HTML；不依赖浏览器运行时。只有 `showcase/native/prompts/` 里有文件的风格才显示提示词 tab，其余不显示提示词 tab。模板正文取 `## 提示词全文` 之后的部分，填空项和每节「用此风格创作」的数据（风格名、画幅帧率、时长）也在这里生成。「开始使用」节同样由这里渲染：环境提示词读 `showcase/native/start-prompt.txt`，七项填空复用模板的槽位。
- `tools/check-showcase.mjs`：15 个 section、深链、本地引用；按实际提示词数量计算 tab（当前 30 个）与提示词展示块（当前 15 个），并校验通用制作模板：`#template`、正文、7 个填空项、复制入口、`promptCount` 个「用此风格创作」按钮，以及指向它的入口链接。它也校验「开始使用」：`#start` 存在、复制条与 `start-prompt.txt` 首尾一致、三个步骤编号齐全、并能链到模板与风格索引。它要求当前列出的 15 段提示词和 15 支样片都存在，但不把数量或未展示的风格写成永久限制。
- `tools/guide-build.mjs`：把 `showcase/guide/content.md` 渲染成 `showcase/guide/index.html`，自动生成章节锚点、目录、提示词复制块和 hero 统计；风格数取自 `src/motion/mgstyles/catalog.json`，站点地址可用 `SHOWCASE_URL` 覆盖。
- `tools/check-guide.mjs`：校验 6 章 38 节、目录锚点、提示词块、FAQ 数量、四张配图与样片引用、关键命令与入口文案，并检查生成物里没有残留占位符。
- `tools/showcase-site.mjs` 组装两个语言版本的首页和六支精选预览，保留 `/styles/` 与 `/styles/guide/` 的原链接。修改源文件后重跑 `npm run showcase:build`，再刷新本地页面。
- `.github/workflows/pages.yml` 在 `develop` 收到相关推送或手动触发时，构建并检查站点，将 `.tmp/drawai-pages/` 发布到 Pages 根目录。仓库 Pages 的发布来源为 GitHub Actions。

新增风格时只改 `src/motion/mgstyles/catalog.json` 和对应的 brief；需要提示词时把本地中文提示词放到 `showcase/native/prompts/<slug>.md`，并在 `showcase/native/styles.json` 里写本地色板/字体/节奏（可选）。以后有 DrawAI 样片时，把完整源片转成 H.264 MP4 放到 `showcase/media/`，按视频同尺寸生成 JPEG 封面，并在 `manifest.json` 里写实际宽高、容器时长、来源与 sha256；媒体文件随站点一起提交。

## 许可

站点生成脚本和 DrawAI 代码遵循仓库的 MIT 许可。页面使用的风格目录与移植说明参考了 MIT 许可的第三方资料；提示词和样片为本地创作。样片中的音乐与音效来源、作者和许可逐项见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。`06-collage` 的参考帧限制与低动能 QA 见上文。站点不分发任何第三方参考片、提示词或字体文件。
