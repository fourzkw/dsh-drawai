# 单路由五策略小样

工具仅用于开发验收，不随 DSH 插件运行，不会在 npm test、构建、预览时访问模型。实际试验使用同一个配置的路由，对比旧插件、自由、辅助、稳定和自动。每组从同一份《拾音》工程、参考图和带摘要的输入资产开始。独立临时工程库中注册真实 DSH 工具，路由只看到为试验准备的简报、图片、操作文档、工具回执与本轮对话。没有挂载个人项目库，也没有启动 DSH 客户端或改变用户会话。

先按 [样片说明](./creative-works.md) 生成 paper 的成片及备份。在仓库根目录执行以下 PowerShell 命令。需要本机存在基线提交与已构建的当前版本，两个目录应使用不同的空路径。离线探测不会使用凭据。

```powershell
$paper = 'D:\results\paper'
$evaluation = 'D:\results\evaluation'
$baseline = '.tmp\strategy-base-df6aae0'
New-Item -ItemType Directory -Force -Path $baseline
git archive --format=tar --output="$baseline\archive.tar" df6aae0 -- package.json lib
tar -xf "$baseline\archive.tar" -C $baseline
node tools/strategy-pilot/run.mjs $paper $evaluation df6aae0 --probe
```

仅在明确允许使用已配置的 DeepSeek Routing Group 与相应费用时运行下面的 `--live` 命令。它需要配置中已有该模型和本机回环地址，拒绝重定向。最多五组各四次模型请求，每次输出上限 12,288 token，关闭思考模式，请求温度 0.3。每组最多三份草稿，每份最多 32 项操作、30,000 个 JSON 字符。第四次只允许选择已试制草稿。中断后可以追加尚未执行的组名，已有结果目录不会覆盖。

```powershell
node tools/strategy-pilot/run.mjs $paper $evaluation df6aae0 --live base assisted stable auto free
node tools/strategy-pilot/replay.mjs $paper $evaluation "$evaluation\replay"
node tools/strategy-pilot/audit.mjs $evaluation
node tools/strategy-pilot/report.mjs $evaluation
```

- `run` 只执行列出的场景、剪辑、关键帧以及指定音效位移。提交复用模型选定的完整操作及基础版本。没有模型选择时的最后可运行草稿仅供诊断。所有组先渲染 120–209 帧，结构检查通过才继续全片。真实图片作为消息附件发出，路由是否保持多模态以及底层权重版本无法据此确认。费用字段为零也不能推断实际账单。
- `replay` 不调用模型。重放每一次保存的原始操作，原始成功与事后兼容结果分开记载。第 1 版脚本对 create_graphic 的 HTML 预设过滤过严，自第 2 版起交给插件自身校验。旧版基线始终运行相同历史插件。
- `audit` 在一次性副本中抽查 13 个成片帧。对无损渲染隐藏产品、固定旋钮、清空标题，以及同时移除产品与标题。RGB 任一通道差值大于 16 的像素才计入。重叠只提示复核，无法区分刻意叠排和遮挡。动作检查保持采样序列相同。另执行一次已授权的文案和要求同步变更，重新导出并比较真实解码音轨与可见差异。未改动模型原稿。
- `report` 验证输入、草稿、成片和证据摘要，生成 `summary.json`、独立匿名目录 `blind` 和目录外的分组表。人工评审各自只看匿名目录，模板留空不代替评审。不得用小样对模型排名，也不得把工程排期、附件发送成功或容器中有音轨当作审美或音画同步通过。

首轮只做一条简报各一次。项目素材来自本仓库生成器，首轮旧引擎版本为 df6aae0，新引擎为 295c276。五组均在第一次提交失败，自由及辅助组第三稿有真实成片。旧版和稳定组各一份 HTML 原始操作被脚本拦截，绕过该项过滤重放时两个引擎也分别拒绝了输入。保留原始失败计数，单列后续修订。未在默认模式中根据这五次结果修改任何模型排名或用户偏好。

## 分开评阅、复测和恢复

当首轮共有两支成片时，`report.mjs` 另在 `blind/index.html` 生成离线对照页。将整个 blind 目录分别交给两位评阅人，不带目录外的分组表。选择不同编号会交换左右顺序。支持同时播放、分边听音、按帧跳转和导出 CSV。页面不上传或保存分数。浏览器播放存在时钟误差，精确判断请核对各自的实帧图及解码记录。自动化检查只验证控件，不能计作盲评分数。

复测用新的空目录，并在命令最后明确填组名。只复测失败的组时单列结果，不能和首轮组别拼成同一次排名。网络调用与离线重放分开保存。若某次模型已经选择可播放的稿件但后续导出中断，以下示例可验证相同原件并在新目录重新执行当次指令。没有模型请求，原错误保留。若原作没达到结构门槛，只生成动作片段。

```powershell
node tools/strategy-pilot/retry-selected.mjs $paper $followup "$evaluation-retry" auto
node tools/strategy-pilot/audit.mjs "$evaluation-retry" auto
```

硬要求失败与技术问题可能同时存在。先看 `measured.checks` 和 `measured.hardStructure`，再看重试结果和可见画面。试制范围内的位置 `0` 对应全片第 120 帧。正式成片的标题与原件重叠量来自逐层隐藏测试，需结合画面判断。

## 用可见结果定位问题

以下命令只适用于本轮保留的《拾音》稳定复测第三稿。脚本读取已保存的模型操作与同一份图像、声音、GLB 原件，使用临时工程库。它不连接模型，不改写模型评分。

```powershell
$followup = 'D:\results\followup'
$comparison = 'D:\results\contrast'
node tools/strategy-pilot/check-layers.mjs $paper $followup $comparison stable
node tools/strategy-pilot/verify-comparison.mjs $paper $followup $comparison
node tools/strategy-pilot/editorial-pass.mjs $paper $comparison 'D:\results\director'
```

- `check-layers` 检查第 0、45、89 帧的机身显露，第 165 帧的旋钮，以及第 315、359 帧的标题重叠与亮度对比。对照组先在第 239 帧之后把机身向右移 440 像素，再扩展左侧底色、把深色主字换成浅色并去掉重阴影。文字区域、门槛、操作和拼图均保留在 `diagnosis.json` 及同目录下。
- `verify-comparison` 在独立工程中对比单帧和按原顺序抽帧。只把摘要匹配原始记录的 PNG 当作原样本，已有样本也必须匹配。两种取帧方式都保留，`repeat.json` 单独列出相对原帧、相互比较和标题区域的像素误差。标题区域出现差异、其它区域通道差值超过 1 或没有原样本时会报错。浏览器与硬件变化可能影响结果。
- `editorial-pass` 在最后一个候选上补齐机身从纸后入画的过程，重放 8 项检查，再将同一组操作应用到新工程，导出备份、90 帧样片和 360 帧整片。末尾附加 `--look` 可只核对分镜。所有校验均使用本简报的锚点，不预设其它作品的布局或风格。

本机稳定复测实测第 315 帧标题与机身的重叠占比由 39.94% 降到 0。标题区域明暗对比达到三倍的像素占比依次为 57.64%、66.85%、94.03%。离线修订片在第 0、45、89 帧的机身可见面积分别为 0%、6.72%、13.33%。调谐声峰值在第 165.155 帧。原稿与修订片分别保留，不能把离线修改记成一次模型成功。
