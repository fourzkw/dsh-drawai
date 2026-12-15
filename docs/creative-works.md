# 三支可编辑实片

下列脚本在临时工程库调用本仓库构建的 DSH 工具处理器。它们不改动用户工程，不访问模型服务，也不要求网络图片。三支片用来验证不同设计和编辑方式，均不写入模型的默认风格。

请在仓库根目录构建，确保本地 Chrome、FFmpeg 和 DrawAI 基础字体可用。输出参数使用空目录。执行一支即可获得原稿、改稿、两份工程备份、声音、素材和核对记录。

```powershell
node tools/build.mjs
node tools/creative-works/make.mjs paper .tmp/films/paper
node tools/creative-works/make.mjs editorial .tmp/films/editorial
node tools/creative-works/make.mjs product .tmp/films/product
node tools/creative-works/verify.mjs .tmp/films/paper .tmp/films/editorial .tmp/films/product
```

末尾追加 `--look` 只出无损分镜供检查。完整运行时先导出原片，再通过工作台的一次保存同步修改标题与受保护的文案要求。模型无权改写用户确认的原要求。文件均写到指定目录，备份名包含时间和随机 ID，具体数值以 `production.json` 为准。

| 工程 | 表现意图和原件 | 检查方式 |
| --- | --- | --- |
| paper · 空气里的纸城 | 12 秒、1080p、30 fps。仓库自制 AIR 01 模型增加内嵌印刷贴图，纸城、唱片、透明撕边、纤维层、旋钮和标题分开。用三帧一跳的纸层配连续机位 | 先出 120–209 帧。第 165 帧核对调谐旋钮、指针和解码后的音效峰值。检查末 45 帧是否可读。换“把声音带回家”为“把时光带回家” |
| editorial · Folia | 6 秒、720p、30 fps。程序绘制透明银杏标本。GSAP 时间线分栏展开、放大叶脉、翻页，停在双栏版式 | 核对标本哈希、色彩覆盖、裁切与左右留白。Ginkgo 换为 Biloba |
| product · Listen | 6 秒、720p、30 fps。与纸城共用同一 GLB，变换相机、灯光、粗糙度和对焦。全片按两倍宽高绘制后缩小 | 看旋钮边缘焦点、印刷标识及退镜时的反射，检查节点角度和对焦距离。Listen. 换为 Replay. |

## 如何复查

- `sources/` 保留生成材料和音轨，`brief.json` 与 `brief-revised.json` 保留指导、硬要求和排期检查。
- `original.mp4`、`revised.mp4` 对应两个版本。`*.creative.json` 记录解码规格、实帧、哈希与逐条检查，`*-frames.png` 为额外抽检。`pending` 的观察项须看画面或听声音，不自动计为通过。
- `project/` 和 `project-revised/` 中的 `.drawai-backup` 是完整备份目录。将目录放到工作台工程中心显示的备份目录后，通过备份功能校验、恢复。恢复保留原工程 ID。同一工程库内对同一 ID 只能选择一个版本，禁止覆盖已有工程。
- `verify.mjs` 用独立的空工程库分别恢复两版，核对素材和 MP4 哈希，按工程重新渲染动作帧与尾帧，绘制 `restored.png`。动作帧要求无损哈希一致，尾帧要求不同，左右声道 PCM 要求相同。H.264 前后帧预测和码率分配可能造成微小画素差异，所以单列编码后的 RGB 平均绝对误差。
- 调谐声在这支样片中有意做成最响的瞬态。取最大样点只适用于已知的测试信号。其它作品应对照音轨和动作事件，不能据此推断任意音乐与画面已经同步。

所有图形和声音来自脚本。程序化纸纹与银杏是绘制素材。Canvas 字体使用本机可用的字体，跨机外观可能不同。报告可以验证排期、取色和实际输出，审美偏好、文字可读性及全部遮挡关系仍需观看。

## 追加接手练习 · 换镜

`npm run test:motion-handoff` 使用临时工程库打开真实编辑器，逐个通过界面控件操作、撤销、重做，最后保存并检查原始素材与改动。要保存完整作品和核验记录，用以下命令。

```powershell
node tools/creative-works/handoff.mjs --out .tmp/films/handoff
node tools/creative-works/verify.mjs .tmp/films/handoff
```

1. 在第二镜的“场景图片 hero”换用另一张已登记的产品图。两张图由同一款 GLB 的不同机位渲染。
2. 将“动效标题”从 Listen. 改为 Replay.，保持图片替换。
3. 第一镜选“调频旋钮”的旋转关键帧 90，在“同时移动音效”里选 switch.wav，偏移 6 帧，点“平移”。原关键帧与音效整体可一次撤销。对子序列、卡点绑定或关联字幕的音效不提供这一快捷方式。复制帧不复制音效。
4. 把目标改回整个片段，第 29 帧的对焦距离从 5.05 改到 6.15。
5. 在“工程规格”将时长从 8 改为 7.5 秒，勾选“同步裁短片尾”。核对影响数量再应用。只裁右侧，保留素材、起点和已有曲线。遇到锁定、整段删除、无效转场或绑定冲突会拒绝。模型可用 `{ "op":"set_project_spec", "spec":{"duration":7.5}, "trimTail":true }` 显式执行。

`production.json` 记录控件自动化时间，不代表真人找到控件所需的时间。两版的配乐峰值与旋钮事件不重合。核验脚本在相同搜索区间内用原始音效波形匹配两版解码声音，检查事件相差 6 帧，再分别恢复工程核对焦点、旋钮和片尾画面。两个版本的主音轨长度和音效位置按上述操作变化。

## 多引擎同屏 · 相位

在 1280 × 720、24 fps、6 秒的同一画面中合成 H.264 流动色域、GLSL 干涉环、PixiJS 粒子、GSAP 轨迹、Three.js 三叶结、可改色的 Lottie 图标、TSX 帧码、HTML 双行标题和原生字幕。第 88 帧可以同时看到全部画面来源。振幅条是按时间设计的装饰动画，不表示音频的实时测量值。

```powershell
node tools/creative-works/make.mjs orbit .tmp/films/orbit
node tools/creative-works/verify.mjs .tmp/films/orbit
```

第 39 帧开始显示独立标题层。把首行 Phase 换成 Light，保留第二行 Shift，验证变更之前的无损帧和双声道声音相同。两次导出的 `frameReuse` 可在 `production.json` 查看。恢复后的首个检查点取第 27 帧，第二个取第 143 帧。编码过程中整个 GOP 的码率分配可能变化，因此分开记录原始帧和解码后的差值。
