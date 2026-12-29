# DrawAI 官网、风格放映室与使用指南

产品首页有[中文](https://fourzkw.github.io/dsh-drawai/)和[英文](https://fourzkw.github.io/dsh-drawai/en/)两版。`home/template.html` 共用页面结构，`home/copy.json` 的每项按中文、英文排列。`home/home.js` 负责海报交互、演示、样片预览和复制。首页和指南共用 `tools/showcase-poster.mjs` 和 `site/project.js` 生成、下载练习工程。首次访问只在用户主动预览时加载视频。

海报在浏览器内演示三步修改，不调用在线模型。下载会新建文档 ID，把六个可编辑节点和内嵌插画放进同一份 `.drawai`。24 秒无声演示在本地测试宿主中运行实际插件界面，使用 `diagram_read` 和 `diagram_apply` 回读并修改海报。录屏配有英文字幕。界面截图复用 `guide/media/`。

## 风格放映室

独立静态站，展示 DrawAI 的 16 种视频风格、样片、参考提示词与移植说明。它不嵌入插件，风格目录从 `src/motion/mgstyles/` 读取，构建后发布到 GitHub Pages。

首屏精选三支短片，可手动切换。下方作品墙（`#index`）支持分类、搜索和本机收藏。按 `/` 搜索片名、风格、标签或画幅，按回车进入首个结果。收藏保存在当前浏览器的 `drawai.gallery.bookmarks`，存储受限时只在当前页有效。鼠标悬停时按需加载静音预览，启用减少动态效果或节省流量时跳过预览。

卡片按目录顺序编号 01–16。样片详情仍使用原始 slug（如 `#05-cel-boil`），`:prompt` 定位并展开原提示词，`:brief` 定位制作说明。详情前后切换遵循筛选范围，返回片库保留筛选条件。点色块可复制色值。

「准备视频环境」（`#start`）提供环境提示词，可检查视频运行时和 FFmpeg，下载大小和位置见指南 3.3。动效字体、素材包和风格参考帧由相关功能按需获取。

「用此风格创作」带入样片风格和参考规格，保留手填的主题、规格与交付选择。也可直接进入 `#template`，只写主题或选择「假如系列」。默认先在工作台预览，可选导出 MP4 或剪映草稿。字段仅在当前页面内使用。样片原提示词作为制作档案保留，可能包含旧版视频节点和回填步骤。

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

指南保留六章、38 节和 13 条常见问题。三个上手练习分别指向 `#ch-1-3`、`#ch-3-4` 和 `#ch-4-3`。安装命令按桌面版、Web 版分别复制。点标题旁的 # 复制小节链接，点截图放大，按 Esc 关闭。

- `guide/content.md` 是正文。使用 `## N.` 分章、`### N.M` 分节，构建时生成章节锚点与目录。保留既有编号以维持外部链接。提示词块使用 `<pre class="code prompt" id="g-pN">` 和指向该 ID 的复制按钮。
- `guide/template.html` 提供练习入口和正文布局。`site/guide.js` 按正文和折叠答案建立搜索索引，目录随滚动更新，窄屏改用顶部目录。搜索可用 `/` 快捷键，按回车跳转首个结果。
- `guide/media/` 存放教程截图和示意图。提供图片原始宽高，避免延迟载入改变章节位置。样片直接引用 `showcase/media/`。
- 两页共用 `tools/showcase-ui.mjs` 生成的导航、页脚与图标，`site/style.css` 和 `site/app.js` 负责通用控件，两页各自的样式和脚本使用 `library`、`guide` 前缀。

## 数据从哪来

| 内容 | 来源 |
| --- | --- |
| 风格清单、色板、字体、节奏 | `src/motion/mgstyles/catalog.json`；`22-hud`、`20-pixel`、`01-flat-vector`、`02-line-art`、`03-isometric`、`06-collage` 的本地参数用 `showcase/native/styles.json` 覆盖 |
| 提示词 | `showcase/native/prompts/<slug>.md`（`01-flat-vector`、`02-line-art`、`03-isometric`、`05-cel-boil`、`06-collage`、`07-liquid`、`08-morph`、`09-bauhaus`、`10-synthwave`、`12-aurora-glass`、`18-hanazi`、`19-paperclip`、`20-pixel`、`22-hud`、`23-ink-wash`）；`25-egyptian-mural` 的提示词在 `src/motion/mgstyles/upstream/prompts/`，尚未配官网样片 |
| 通用制作模板 | `showcase/native/prompt-template.md`；`## 提示词全文` 之后才是复制给 DrawAI 的正文，前面的说明只在仓库里看 |
| 开始使用的环境提示词 | `showcase/native/start-prompt.txt`；原样渲染成页面上的复制条，一个字不改 |
| 移植说明 | `src/motion/mgstyles/briefs/<slug>.md` |
| 样片与封面 | `showcase/media/`（`manifest.json` + 十五支 DrawAI 样片与同尺寸封面） |

`04-3d-render` 不在插件支持范围内，不展示；其余未附本地提示词的风格只展示移植说明。素材许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 构建与部署

- `tools/showcase-build.mjs` 从风格目录、制作说明、本地提示词和通用模板生成放映室静态 HTML。展示短标题、分类与精选片单在该脚本的 `program`、`features` 中配置。
- `tools/guide-build.mjs` 从正文生成章节、目录、可分享的 FAQ 锚点和截图放大入口。站点地址可用 `SHOWCASE_URL` 覆盖。
- `tools/showcase-site.mjs` 组装两种语言的首页、放映室和指南，所有样片的轻量预览从 `src/creator-previews/` 复制到 `previews/`。保留 `/styles/` 与 `/styles/guide/` 的原链接。
- `npm run showcase:check` 校验风格数据、样片与原提示词、制作模板、章节目录、复制目标、练习工程、预览和跨页链接。每次改动后先执行 `npm run showcase:build` 再检查。
- `.github/workflows/pages.yml` 在 `develop` 收到相关推送或手动触发时，构建并检查站点，将 `.tmp/drawai-pages/` 发布到 Pages 根目录。仓库 Pages 的发布来源为 GitHub Actions。

新增风格时更新 `src/motion/mgstyles/catalog.json`、对应的 brief、放映室的分类以及指南 5.3 的样片链接。需要提示词时把本地中文提示词放到 `showcase/native/prompts/<slug>.md`，并在 `showcase/native/styles.json` 里写本地色板/字体/节奏（可选）。以后有 DrawAI 样片时，把完整源片转成 H.264 MP4 放到 `showcase/media/`，按视频同尺寸生成 JPEG 封面，并在 `manifest.json` 里写实际宽高、容器时长、来源与 sha256；在 `src/creator-previews/` 提供对应的同名预览。改动 `src/` 后按仓库约定重建并一同提交 `lib/`。

## 许可

站点生成脚本和 DrawAI 代码遵循仓库的 MIT 许可。页面使用的风格目录与移植说明参考了 MIT 许可的第三方资料；提示词和样片为本地创作。样片中的音乐与音效来源、作者和许可逐项见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。`06-collage` 的参考帧限制与低动能 QA 见上文。站点不分发任何第三方参考片、提示词或字体文件。
