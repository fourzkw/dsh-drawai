# DrawAI Studio 与 DSH 双入口预览

Windows x64 本地预览 · 源码位于 `develop` · 独立安装包与离线插件单独构建

同一位用户可以在 DSH 新建一份工程，在独立工作台剪辑，给 Codex 其中一个镜头的提案权限，再从 DSH 导出。任一入口都可以单独使用。程序文件各自安装，工程库和用户数据共用。

## 五份可编辑工程

Windows 独立版和离线插件随附五份可编辑工程，首次打开才加入本机工程库。工程列表的封面展示原片。重复打开保留编辑和改名，不会重置或创建第二份。未安装示例的轻量插件仍能打开同一份已导入工程。

| 工程 | 时长 | 可以试试 |
| --- | --- | --- |
| 拾音 · 便携收音机 | 12 秒 | 让调频旋钮、主光和声音同时停下 |
| 花时 · 机械花钟 | 6 秒 | 选择机芯片段，切换内置动作，在“动作进度”上打关键帧 |
| 暮山 · 层叠山景 | 6 秒 | 改动切分后的文字、路径和山景，检查接缝 |
| 一口柚 · 气泡水 | 5 秒 | 调整带包装贴图的罐身角度和相机 |
| 回声 · 声音的形状 | 6 秒 | 展开“编辑动画段”，选择声纹，点“调整形状”编辑锚点 |

命令行执行 `drawai.cmd examples` 查看目录，`drawai.cmd example --sample bloom` 打开《花时》。可选名称还有 `radio`、`ridge`、`citrus`、`echo`。构建后用 `npm run test:studio:gallery` 验证生成、预览和跨入口复用，在 Windows 成品或离线插件测试命令上加 `--gallery` 可验证安装后取帧和工程保留。

## 选择入口

| 已有环境 | 选择 | 第一次打开 |
| --- | --- | --- |
| 只想手动编辑，或配合 Codex | 安装包 EXE 或便携 ZIP，二选一 | 开始菜单打开 DrawAI Studio，或完整解压后双击 DrawAI.exe。工程库点“添加并打开《拾音》” |
| 已使用 DSH | 本轮构建的 Windows 离线插件 TGZ | 打开本机会话，在 DrawAI → 我的创作选择“示例工程 · 拾音”。右侧画布仍可新建和打开工程 |
| 两边都用 | 上述各一份 | 先从任一端添加示例，另一端直接搜索“拾音”。两个入口都使用同一 ID，重新打开不会复原示例 |

这是未签名的本地预览。优先使用默认用户程序目录和已安装的 Chrome。本机将程序放在 C 盘的隔离用户目录时通过验证，从 D 盘构建目录直接运行随包 Node 时，Chrome 在握手前退出，返回 2147483651。改 TEMP 未解决。从系统 Node 打开同一个 D 盘工程可取帧。这个现象尚未定位，不能据此判断其他机器上的盘符兼容性。

选中“剪辑工作台”，在第 3 至 6 秒选中三维收音机。展开“灯光与表面”调整光照，或在关键帧目标中选“调频旋钮”。要重现本次测试，把第二镜旋钮的局部旋转关键帧从 57 拖到 69，晚 12 帧即半秒结束。在整片第 131 帧检查效果。保存后选择 DrawAI 合成，导出 12 秒的 MP4。

### DSH 离线插件

先启动过一次相应版本的 DSH，完全退出要变更的宿主。将 TGZ 放到打算长期保留的目录，以下命令在该目录里运行。每个命令只作用于指定配置。下列示例要求目录里只有一份本次离线包。

~~~powershell
$packages = @(Get-ChildItem -File -Filter 'dsh-drawai-*-local.win*.tgz')
if ($packages.Count -ne 1) { throw '请选择仅有一个 DrawAI 本地预览包的目录' }
$plugin = $packages[0].FullName
dsh plugin --profile web add --offline --ignore-scripts --config.auto-install-peers=false $plugin
~~~

上面的命令在本机真实 DSH 的隔离 Web 配置和空缓存中验证。桌面版对应的配置名是 `desktop`。如果只在桌面使用，应将上面命令中的 `web` 换成 `desktop`。没有在真实用户的桌面配置中安装或卸载。已有稳定版时，建议先用单独的测试配置，插件管理器会改动所选配置的依赖。

完全重启相应宿主。移除测试插件可运行 `dsh plugin --profile web remove dsh-drawai`，桌面配置同样按需改名。卸载独立版使用 Windows 已安装应用或该版本目录中的 Uninstall.exe。便携版没有写入卸载项。关闭窗口前保存草稿，等待导出完成，避免中断当前任务。

### 本机检查与目录

- 独立版自带可执行启动器、Node、FFmpeg、字体、媒体和原生合成代码。离线插件使用 DSH 自己的宿主运行时。离线包各自保留完整运行文件以支持互相卸载。标准 npm 轻量包的媒体和编码器准备流程不同。
- “本机设置”会实际启动合成浏览器并比较两张 PNG。在程序目录运行 `.\drawai.cmd doctor`，或在已构建的源码目录运行 `npm run agent -- doctor`，可查看浏览器路径、版本和检测结果。可用 `DRAWAI_CHROME_PATH` 指定本机浏览器。只读模式跳过主动探测。React / TSX 自定义场景仍可能需要联网准备兼容环境。
- 如果 Edge 在截图或预览时提前退出，请核对 [#78](https://github.com/fourzkw/dsh-drawai/issues/78) 的现象。开发版会在启动浏览器时过滤继承的 `__COMPAT_LAYER`，无需修改系统环境。请保留检测结果和报错，反馈时隐去用户目录、令牌与临时地址。
- 一个多页画布对应一个工程。工作区用于会话、导入权限和交付位置。更换工作区无需关联或制作副本。第一次遇到多个未选定的旧库会列出来源、路径和数量。选择只记录主目录，其他库留在原处。目录损坏、切盘和显式路径不一致时先核对配置。详见[工程库和恢复](global-projects.md)。
- Windows 新用户默认在 `%LOCALAPPDATA%\DrawAI` 保存用户数据，工程库位置记录在 `library.json`。覆盖用户目录的 `DRAWAI_HOME` 与覆盖工程库的 `DRAWAI_PROJECT_LIBRARY` 含义不同。两个入口应使用一致的显式配置。常规卸载保留工程、历史、缓存与连接授权。不要把工程库放在程序安装目录内。
- 工作台在回环地址启动，每次打开使用单独会话。临时启动地址与连接配置都只应留在本机。窗口关闭后当前实例的服务退出。需要长期保存的修改请明确保存到工程。

## 分镜协作

工作台打开“更多 → 镜头候选 → 镜头任务”。先在时间轴选中一个或多个片段，或在任务页直接选择镜头。为每一项填写要求、选择接收方，最多一次派发 24 项。可以给同一镜头派发多个不同要求。只有未锁定的轨道可选。接收方可选 DSH、特定有提案权限的连接或所有有提案权限的 Agent。限定片段的连接只看到自己片段的任务。

点“复制指令”后把指令交给目标客户端。它不含连接凭据。DrawAI 本身不会启动外部模型，也不会为任务额外授权。在任务页可以看进度，交稿后点“比较候选”复核。重派会按当前镜头重新建立任务，并使之前的领取凭据失效。已交稿的任务先处理候选再决定是否重派。工作区里的同一个全局工程共用进度，界面草稿在派发前只属于当前窗口。

| 操作 | MCP 工具 | DSH 的 motion_edit 动作和 CLI 子命令 |
| --- | --- | --- |
| 查任务与审核结果 | `drawai_assignments` | `assignments` |
| 领取、续期、归还 | `drawai_assignment` | `assignment` |
| 交单镜头候选 | `drawai_propose` | `propose` |

领取传入 `taskAction: "claim"`、`assignmentId` 和新 `requestId`。领取后 30 分钟内有效。`renew`、`release` 或交稿需要同时带 `assignmentId` 和返回的 `claimId`。每次操作用新请求号，网络重试复用原请求。交稿还需最新 `baseRevision` 和单镜头 `operations`。同时间段画面、素材、声音或创作要求发生变化时请先核对并重派。领取互斥只针对这一项任务，不会锁住整个工程。已有直接编辑权限的连接仍能独立编辑，共同试稿建议只授权提案。

同一镜头有多份待审方案时，点“候选对比”，从“左侧对照”选另一版即可同步播放。切换对照保留当前帧，默认左侧显示原片。采用 A 或 B 只会写入选中的一版，另一版保持待审。原片改变后，同一镜头的旧提案需要重新核对，其他镜头可以继续比较。两份画面均静音。预览未就绪或两个版本不一致时不能采用。

进度保存在本地工程，最多 64 项活动任务与最近 50 项结束记录。任务说明和领取凭据不会跟随工程包导出。可用 `npm.cmd run test:agent:assignments`、`npm.cmd run test:agent:assignments:ui` 和 `npm.cmd run test:motion-candidates:pair` 复查并发与界面。

## 让其他 Agent 接手一个镜头

1. 打开工程。Studio 顶部点击“连接 Agent”，DSH 在当前工程的“文件 → 打开…”里进入“连接 Agent”。
2. 选择片段和时限。第一次试用建议选《拾音》的 `radio-1`、1 小时、“只提交候选”。局部连接可查看该片段相关数据和对应时段的合成帧，合成帧可能包含同时出现的其他图层。整片导出需单独授权。
3. 点击“生成连接配置”。按 [Codex 的 MCP 配置说明](https://developers.openai.com/codex/mcp/) 将生成的条目加入自己的 `config.toml` 并重新加载。其他支持 [MCP 标准输入输出传输](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 的客户端可复用命令、参数与环境。复制时请保留路径和转义，勿公开连接 ID。卸载签发入口或改变程序目录后，从保留的入口重新取配置。
4. 可以让 Agent 执行下列任务。先读取当前版本和旋钮元素 ID。仅把第二镜中调频旋钮第 57 帧的旋转点延后 12 帧。提交候选，比较第 131 帧的两份画面。不要直接改动原稿。
5. 工作台点“更多 → 镜头候选”，逐帧或循环比较，再选择采用或拒绝。采用前重新核对原工程。可保留不相干的片尾编辑，同一区间或依赖变动会要求重新检查。采用可以撤销。连接列表可随时撤回授权。

可选的 [DrawAI Studio 技能](../skills/drawai-studio/SKILL.md) 说明了局部帧号、整片帧号、候选审核、试制和按版本交付。若要在 Codex 中启用，将 `drawai-studio` 目录放到本人的 `CODEX_HOME/skills` 下，保留目录内的 `SKILL.md` 和 `agents/openai.yaml`。重载后可用 `$drawai-studio` 指定这项技能。技能只提供操作说明，工程授权仍由上面的连接决定。运行 `npm.cmd run test:agent:codex` 会在临时用户目录里检查技能发现并实际调用授权工具。

本机测试通过真正的 [Codex app-server](https://developers.openai.com/codex/app-server/) 调用 MCP，使用独立的临时客户端配置，没有发送付费模型请求。MCP 的授权限制针对 DrawAI 工具，不会收回宿主或操作系统另行授予的文件访问权限。

### 创作和交付

“创作设置”可以按整片和镜头指定。自动选择参考调用方提供的看图、代码、工具能力及试制反馈，不根据模型名称评级。自由创作支持自定构图、材料、节奏和局部程序化场景。组件辅助提供可编辑图形、文字、运镜和三维参数。稳定制作可按时间点试排素材与标题。新工程默认将风格作为参考，缺少新设置的旧工程保留原有风格检查。

| 目的 | 操作与边界 |
| --- | --- |
| 检查 | `drawai_inspect` 读取版本与授权镜头，`drawai_frame` 使用从 0 开始的整片绝对帧号 |
| 稳定试排 | 整片连接可用 `drawai_materials`、`drawai_assist` 读取可用素材与声音时间点、生成可编辑草稿。草稿不会自动写回 |
| 自由试制 | 整片编辑授权可用 `drawai_preview` 核对真实合成帧后再提交。支持 `create_web_scene` 的可转换 HTML、CSS 和 GSAP 声明，不运行任意网页脚本 |
| 比较 | `drawai_propose` 每次提交一个片段，`drawai_proposals` 查看候选，带 `candidateId` 取候选帧。只提案的连接没有直接编辑工具 |
| 保存与导出 | 修改使用最新 `baseRevision` 和唯一 `requestId`。重复同一请求复用结果。整片导出在持续的 MCP 连接下可用 `wait: false` 取得任务，再以相同连接和请求 ID 查询或取消。断开会停止任务，单次 CLI 请等待导出完成 |

手动锁、交付要求与创意方向分开处理。结构检查能发现部分画外、透明、音频与引用问题，不能完全判断遮挡和实际观感。强弱模型的审美比较仍需相同简报、预算和盲评。

### 用帧锚点指定位置

在工作台打开「更多 → 复制帧锚点」，把 [`frameRef`](motion-editing-engine.md#帧锚点) 粘贴到已授权的对话中。MCP 和 CLI 接受同一份对象或 JSON 字符串。锚点仅在当前授权工程和镜头范围内有效。

- 用 `drawai_inspect` 查看目标片段，或用 `drawai_frame` 查看该帧合成图。仅当连接有字幕与声音权限，检查结果才会带出关联字幕的文本。
- 修改时传 `frameRef` 和 `keyframe`，例如 `{"property":"opacity","value":0.8}`。省略 `operations`、`clipId`、`frame`、`frames` 和 `baseRevision`。整片编辑连接可以先用 `drawai_preview` 对照原稿。
- 有提案权限时用 `drawai_propose` 交给用户审核。有编辑权限时可用 `drawai_edit` 搭配 `dryRun: true` 试运行。两种工具都需要 `requestId`。每次新请求使用新 ID，重试原请求时沿用同一 ID。正式保存后可使用返回的新锚点。

### 单独授权字幕与声音

在“连接 Agent”中选“整条时间线”和“可直接修改”，另行勾选“允许增删改字幕、调整已有声音”。默认关闭。切换到提案、只读、局部镜头或签发后重置勾选。已有连接的权限不会随升级扩大。命令行签发时可用 `drawai.cmd connect --project ID --allow-edit --allow-timing --hours 1`。MP4 导出仍需单独启用。

在 `drawai_inspect` 核实 `grant.timing` 和 `allowedOperations`，从 `drawai_materials` 取 `caption` 与 `cue` 的实际 ID。以下操作可组成一次提交。例中的声音 ID、文本和帧号需与目标工程相符。

~~~json
[
  {"op":"add_caption","subtitleId":"night","text":"调至晚间频道","startFrame":42,"endFrame":61},
  {"op":"update_audio","cueId":"song","patch":{"gainDb":-7,"fadeIn":7,"fadeOut":9}}
]
~~~

字幕的结束帧不计入显示区间。`update_caption` 使用 `subtitleId` 和 `patch`，`delete_caption` 使用 `subtitleId`。已有声音的 `from`、`durationInFrames`、`fadeIn`、`fadeOut` 使用帧数，`trimStart` 使用秒，`gainDb` 使用分贝，也支持 `loop` 和 `duck`。不能新增、替换或删除音频文件，也不能改变角色。整片试制会抽检字幕调整相关时刻。声音前后参数见 `audioReview`，仍要试听实际声音。这些操作不进入单镜头候选。

### 让形状本身参与动画

整片授权使用 `create_web_scene` 时可通过 `attr` 调整 SVG 几何。下例让直线出现波峰和波谷，再回到原位。可以用 `drawai_preview` 配合 `frames` 查看。用户仍能改动指定片段的数值、颜色、路径、时长或缓动。

~~~html
<svg data-width="640" data-height="360" data-duration="3" viewBox="0 0 640 360">
  <path id="wake" d="M 60 180 C 160 180 210 180 320 180 S 470 180 580 180"
    fill="none" stroke="#88ccff" stroke-width="10" stroke-linecap="round"/>
</svg>
<script type="text/plain">
  const tl = gsap.timeline({paused:true})
  tl.to('#wake', {attr:{d:'M 60 180 C 160 62 210 75 320 180 S 470 256 580 180',
    stroke:'#ffa960'}, duration:1.5, ease:'sine.inOut', repeat:1, yoyo:true}, 0)
</script>
~~~

- 在属性面板展开“编辑动画段”。有多段时，点“查找动画段”可按名称、原图层 ID、属性或缓动搜索。试试在《回声》中搜“声纹 10 路径”，切换“片段内”“当前帧”“已修改”。当前帧以播放头为准，列表显示素材秒数。筛选时保留表单，点击或按回车选中结果。用开头、中间和结尾按钮跳到工程内的可见位置。
- 选中有路径或点列的段，点“调整形状”。选择起点或终点，拖动方形锚点或圆形手柄，方向键微调，Shift 加速。中间滑杆显示两端间的形状比例。面板内可撤销局部调整，应用后整个片段修改可一次撤销。
- `attr` 的初值可来自元素自身的显式属性，或用 `fromTo`、`set` 指定。坐标和尺寸用无单位数字，颜色用 `#RGB` 或 `#RRGGBB`。支持路径、点列、几何尺寸、渐变位置和色标等，不接收事件和外部引用。
- `d` 的两端使用相同的命令、大小写和参数数量，支持 M、L、C、S、Q、T、H、V、Z 及相对形式。弧线 A 可用于静态图像，形变前请转成三次曲线。多边形两端点数相同。单个形状最多 512 个坐标，所有属性动画合计最多 8192 个数值。
- 剪辑命令可改 `parameters.tweens`，例如 `{"0":{"to":{"attr.stroke":"#dd9965"}}}`。其中 `0` 是展开后动画段的序号，只修改已有属性。`attr.x` 改变 SVG 位置，`x` 是图层变换。
- [《回声》的生成代码](../examples/motion/echo.mjs)在制作时计算声纹。播放只需保存的 SVG 图形和动画段。`npm run test:motion-geometry` 验证边界，配置本机 `DRAWAI_GSAP_PATH` 后加 `-- --reference` 对照实际 GSAP。`npm run test:motion-echo -- --film --remotion` 检查接缝、倒序定位和兼容导出并生成六秒 MP4。

### 指定一组镜头的总时长

手工制作时在工作台时间线工具栏选择“标题试排”。先保存正在编辑的内容，再输入 1 至 9 行，每行一段，可用竖线分隔主副标题。选择整片、从播放头到片尾、所选画面段、所选音频，或填入起点帧和总帧数。

~~~text
离岸｜DEPARTURE
等一场日落｜DUSK
归港｜RETURN
~~~

点“预览试排”查看实际帧区间，点击列表中的任意标题或使用方向键逐段查看中间帧。已有画面的时段加入可编辑的信息条，空白处生成标题镜头。预览时不改工程。修改输入会清除旧预览，点“加入时间线”时再校验工程版本，整组可以一次撤销。此入口需要原生引擎可抽帧的工程，不调用付费模型。

整片连接可将下例传给 `drawai_assist`，DSH 可将同一对象放进 `motion_edit` 的 `assist` 字段，动作选 `assist`。在 30 fps 下，这段排期为四秒。

~~~json
{"totalFrames":120,"sections":[
  {"title":"月台","subtitle":"夜行列车"},
  {"title":"听见铁轨的回声","subtitle":"A train beyond the river"},
  {"title":"下一站，江南","durationFrames":28}
]}
~~~

`startFrame` 指定整组起点。固定片段长度和 `cueId` 对齐优先，未指定时长的片段按文字阅读量分配整数帧。视频与子序列用到素材末尾即止。若无法覆盖全段，`schedule.gaps` 标明未新增镜头的范围。排期不足会提示缺少的帧数。短镜头会优先直接显示文字，明确指定的文字动效仍保留。可修改返回的命令再试制。省略 `totalFrames` 时沿用原有的逐段规则。

### 减少信息条遮挡

底图上的文字默认避开当前区间的字幕。给整组 `assist` 加 `autoPlace: true` 可用原生引擎抽取最多九帧底图，对照左上、右上、左下和右下的明暗变化及边缘细节。查看 `placementReview` 可知哪些片段实际取过帧、每个角落的观测值和未测量数量。无法取帧时保留字幕避让并返回提示。测量不识别人脸、商标或主体语义，仍需预览核对。

可以在单段指定 `placement` 为 `top-left`、`top-right`、`bottom-left` 或 `bottom-right`。自动选择优先遵守手动位置。工作台选中信息条后也可在属性栏直接换位，只影响当前片段。

### 在写入之前看多帧草稿

1. 用 `drawai_inspect` 或 DSH 的 `motion_edit get` 读版本。准备同一批 `operations`，可采用自创 HTML 和内联 SVG，也可从辅助编排开始。
2. 传 `baseRevision` 和 `operations` 给 `drawai_preview` 或 DSH 的 `motion_preview`。传 `frames: [16,46,64,95]` 和 `compare: true` 可按原稿 A、草稿 B 对照。原稿没有对应时刻时左侧标记 NO FRAME。试制要求 DrawAI 原生路径，仅在内存中使用临时时间线。
3. 省略帧号可自动取景。普通拼图最多九帧，对照最多四组。只想查某处细节时，在 MCP 里传单个 `frame` 取原尺寸画面。只检查已保存工程时用 `drawai_frame` 或 DSH 的 `motion_preview` 加 `review: true`。有提案权限时，`drawai_frame` 也可带 `candidateId` 和 `compare: true` 对比候选。
4. 核对改动范围。缩略图的 `meanRgbDelta` 与 `changedPercent` 描述平均色差与明显变化面积。普通拼图按请求顺序同上一格比较，对照图在同一时刻比较。单色、相近画面均为复核提示。声音、未取样的时刻和审美需另查。变更版本或连接失效后请重新读取。

命令行示例。下方文件中的操作和版本来自同一工程，输出 PNG 需要使用新文件名。

~~~powershell
drawai frame --project ID --frames 16,46,64,95 --out stills.png
drawai preview --project ID --allow-edit --input draft.json --frames 16,46,64,95 --compare --out changes.png
~~~

## 从源码复核

本地开发使用 Node 22.19.0 和已安装的 Chrome 或 Edge。在仓库根目录运行 `npm ci` 和 `npm run build`，然后用 `npm run studio` 打开窗口。以下命令用于专项验证。安装 Edge、视频运行时和 FFmpeg 后，可以单独运行 `npm run test:edge` 复测 Windows 兼容层问题。

~~~powershell
node tools/build.mjs
node tools/check-package.mjs
npm.cmd run test:motion-sync
npm.cmd test
npm.cmd run test:projects:choice
npm.cmd run test:studio
npm.cmd run test:agent:codex
npm.cmd run test:agent:scenes
npm.cmd run test:agent:timing
npm.cmd run test:motion-candidates:ui
npm.cmd run test:motion-hybrid
npm.cmd run test:motion-titles
npm.cmd run test:motion-find
npm.cmd run test:motion-handles
npm.cmd run test:studio:gallery
npm.cmd run bench:motion-uhd
~~~

长时测试另跑 `npm.cmd run bench:motion-uhd:long`。先用 FFmpeg 生成 50 条 12 秒的 3840 × 2160 测试片，再用两路错开素材的轨道分别连播原片和 960 × 540 代理各 10 分钟。预览输出 1920 × 1080、24 帧每秒。每一段读回三次画面，核验两路素材的编号和时间标记，同时检查三维叠加、每秒音频脉冲、切点和资源释放。两份 `.tmp/source-playback-*.json` 还会记录每五段的页面堆和 DOM 计数。只在播放器释放后请求一次垃圾回收。堆数据不含完整显存和浏览器进程开销，浏览器不支持时会记录原因。测试时间还需计入素材生成和转码。

独立版源码入口为 `node lib/studio/launch.js --native`。不打开窗口时加 `--no-open`，命令行入口为 `node lib/studio/cli.js help`。浏览器、兼容渲染和打包测试有各自的环境依赖。未打包的检出目录默认不含示例，`node tools/demo-motion-radio.mjs --studio` 可以先生成。

在 Windows x64 准备对应版本的 Node 许可文件、FFmpeg 及相邻发行说明、.NET Framework 的 C# 编译器、tar 和 NSIS 编译器。以下两个变量对应本机工具路径，打包会读取当前提交 ID。先确认构建文件已提交。

~~~powershell
node tools/pack-studio-windows.mjs --node-license $nodeLicense --nsis $makensis --dsh-offline
~~~

按命令输出的 `dest` 设置 `$kit`。验收工具使用临时目录。推荐顺序执行，避免多个大包同时展开耗尽系统临时空间。

~~~powershell
$release = Get-Content -LiteralPath (Join-Path $kit 'result.json') -Raw | ConvertFrom-Json
node tools/check-studio-windows.mjs $kit --render --gallery
node tools/check-studio-windows.mjs $kit --zip --render --gallery
$dsh = (Get-Command dsh.cmd).Source
$codex = (Get-Command codex.exe).Source
node tools/check-studio-dsh.mjs --cli $dsh --desktop $kit --plugin $release.dsh --offline --manager --codex $codex --render --gallery
node tools/check-studio-dsh.mjs --cli $dsh --desktop $kit --plugin $release.dsh --offline --manager --desktop-first --render --gallery
~~~

安装包自动化测试使用隔离的便携安装参数，覆盖程序文件校验、重装、保留非程序文件、预览和导出。开始菜单、真实用户注册表、重启后行为和全新系统仍需复核。正式分发前还需核验第三方再分发许可、签名、升级与回退。结果与剩余项见[本轮验收记录](studio-validation.md)。
