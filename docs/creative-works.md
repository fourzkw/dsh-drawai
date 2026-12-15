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
