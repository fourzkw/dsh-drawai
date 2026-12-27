# DSH 创作规范和复核

在剪辑工作台打开「创作」，可直接选择整片风格、填写方向或添加工程参考。视觉风格提供画面参考，系列还提供故事和节奏参考。选「不指定风格」可解除整片风格，保留已有场景、手写备注和本期组件。设置只提交改动的字段。

展开「更多设置」可选择创作方式和参考遵循，两者都可按镜头覆盖。首个版本化规范会将工程的 `creative.version` 更新到 2。未指定严格模式时，风格、引擎和字体差异只作提示。已选择 strict 的工程继续严格检查。版本不兼容的写入会被拒绝。

| 设置 | 可选值 | 自动处理 |
| --- | --- | --- |
| 创作方式 `mode` | auto、free、assisted、stable | 自动时参考当前任务的能力和样片证据。所有方式均能组合代码、三维及可编辑图层 |
| 参考遵循 `fidelity` | open、style、match、replica | 有登记参考或风格时默认 style，其他情况用 open。选 replica 时先找原版、授权原件和替换槽 |
| 适用位置 | 整片或 `clips:[{clipId,mode?,fidelity?,direction?}]` | 未选项继承整片，明确选择由工作台调整 |

新锁定的 React 镜头只跟踪场景和实际导入的组件。无法解析依赖时沿用原检查范围，已有锁定保持原有指纹。

## 按参考制作

1. 调用 `motion_project` 的 `creative` 读取 revision、policy、plan、review、ruleFields。保留用户原话和排除项。参考只能用于观察，单独确认可以使用的原件。
2. 先在素材库登记图片、视频、GLB 或可编辑子序列。按需要写入下面的设置。`references` 按来源 ID 增量登记，`rules` 按 id 增量更新。文字、替换范围和阈值按实际需求填写。
3. 阅读 `plan.tasks` 和 `plan.pilot`。可选的 mg_style 和 Shotcraft 查询只提供局部思路。用 `motion_preview` 试制指定帧，再用 `motion_render` 的 range 复核运动和声音。所有帧号均从零开始，区间不含末端。
4. 改动后复查 `review.results`。状态为 pass、fail 或 pending。先处理明确冲突与原件错误。修正局部后重新采样，保留已通过镜头。未查验的观感请保留待复核。交付前在实际画幅与速度下检查遮挡、字形、音画和可读性。

```json
{
  "action": "creative",
  "baseRevision": "<当前版本>",
  "creative": {
    "mode": "free",
    "fidelity": "match",
    "direction": "纸层逐格揭开，保留产品原件和旋钮节拍",
    "brief": {
      "references": [{ "sourceId": "ref", "frames": [0, 32, 64], "use": "纸张层次", "ignore": "旧文案" }],
      "rules": [
        { "id": "air", "check": "asset", "sourceId": "radio", "minFrames": 60, "origin": "user", "level": "required", "description": "原件至少展示 60 帧" },
        { "id": "turn", "check": "pose", "clipId": "tune", "elementId": "knob", "frame": 64, "property": "transform.rotation", "value": -96, "tolerance": 1, "origin": "user", "level": "required", "description": "旋钮到达目标" },
        { "id": "paper", "check": "color", "color": "#f3e7cd", "frame": 32, "min": 0.25, "area": [0, 0, 0.4, 1], "origin": "reference", "description": "左侧留出纸面本色" },
        { "id": "edge", "check": "review", "frame": 32, "dimension": "elements", "description": "撕裂边缘有细小纤维和前后投影" }
      ]
    }
  }
}
```

## 在工作台检查

打开顶部「检查」即可看时间线问题。草稿只查结构，已保存版本还会核对文件、文字布局、锁定项和交付要求。点击带秒数的提示可跳到对应位置。这个操作不保存草稿、不修改时间线，也不占用自动修复轮次。

有当前版本的整片时，按「检查成片」可以核对黑场、停顿和声音响度。结果只在这次检查展示。关闭可取消，之前的正式报告不受影响。需要留报告时，可用 `motion_qa inspect`。想从观众视角看剧情、节奏和台词时，可复制审片要求到对话里，复制动作不会发送素材。

## 可检查的项目

`origin` 取 user、reference 或 inferred，默认 inferred。`level` 默认 guide。只有用户明确提出且可测的要求可用 required。规则保留可选的来源说明 `reason`，部分整片规则用 `except` 排除指定根片段。工具可以修订或移除推断的建议。已指定的依据、用户要求和锁定仍需在工作台中调整。每个工程至多 64 条规则、8 个参考、16 个取色检查。

| check | 核对对象 | 范围与限制 |
| --- | --- | --- |
| color | 选帧的 RGB 覆盖率 | area 为归一化左上角及宽高。min、max 在 0 至 1 之间。tolerance 为每个 8 位通道的容差，默认 16。缺少对应取帧时为待测 |
| font | 风格声明的 family 与可选的已登记 file | 指定文件时绑定工程内字节。另查实际画面是否回退字体 |
| element | preset 或 elementId 的同时排期数量 | 可指定 frame、min 和 max。用 max=0 表示禁用。未知代码的内部形状需取帧复核 |
| text | 可编辑文字或字幕的准确内容 | minFrames 为合并重叠区间后的总排期，标题实际入场另查 |
| asset | 来源 ID 和摘要、minWidth、minHeight、minFrames | 默认必须独立上轨，usage=dependency 可计入代码引用。并列引用不重复累计，实际绘制与遮挡另查 |
| pose | clipId 的曲线或 elementId 的局部姿态 | 帧号按整片换算为本片段时间。自动模型播放的内部运动要取帧复核 |
| timing、cue | 片段边界或指定 cueId 的起音位置 | 采用帧单位的 tolerance，实际声音峰值可另用 motion_sync 核对 |
| template | 指定实例与子序列母版 | 对比母版字节依赖、图层、参数与动作。仅放行 slots 中的文案和图片 |
| review | 待看的视觉、元素、素材或动态 | dimension 为 visual、elements、assets 或 motion。不可设为 required |

模板规则同时给出母版 `sourceId` 和实例 `clipId`。例如 `slots:[{clipId:"headline",field:"title",maxLength:12},{clipId:"cover",field:"shotId",allowed:["photo-b"]}]`。标题槽支持标题与信息条的 title、subtitle。图片槽只接受已登记的图片。通过 `edit_sequence` 的 `instancePath` 单独调整，第一次编辑时原版保留在素材库，后续继续改实例。更多用法见 [子场景编辑](editing-sequences.md)。

工程设置为准。保存时同步 `STYLE.md` 的摘要。手写批注放在生成区外，生成区中有手改时也会保留原文。`npm run test:motion-brief` 和 `npm run test:motion-creative:ui` 分别检查 DSH 工具与工作台。

## 从原件分析参考

先用 `motion_project` 的 `import_image`（PNG、JPEG，最多 16 MiB、32 兆像素）或 `import_video` 登记工作区内文件，也可选素材库已有来源。`analyze_reference` 只接收登记的 `sourceId`。需要可写 DSH 会话，沿用原工作区与工程授权。不会执行参考中的脚本，也不会自动改写工程。

```json
{
  "action": "analyze_reference",
  "sourceId": "<素材 ID>",
  "analysis": { "startFrame": 0, "endFrame": 90, "frames": [0, 45, 89], "area": [0, 0, 1, 1] }
}
```

- 图片省略时间参数。取样颜色、透明度、边缘密度可量化。主体位置与负空间从透明度或与边缘色的差异估计。实拍、渐变、遮挡或多个主体可能让估计失准。
- 视频帧号按来源标称帧率换算，默认取前 20 秒。单次最多 60 秒，至多分析 360 个时间点并返回 9 帧。先放用户指定的锚点，再取出入点、明显切点两侧、峰值与段中。步长大于 1 时看返回的实际帧号。闪光、变帧率和叠化需要单独核实。
- 自定义代码、三维和子序列返回静态清单，包含可用节点、控件、片段键和建议替换位置。未知代码的内部布局与运动保留为待看。建议替换位置需要结合用户要求确认。
- 附件可用时返回选帧拼图。`attached` 仅表示附件服务接收了图像。`binding` 分别用 unbound、pinned、changed 表示未绑定、与已记录原件一致和内容变化。
- 结果缓存在工程的 `.out/creative/references`。最多 16 份、24 MiB，按内容、参考选择、时间范围、画幅和版本区分。`npm run test:motion-reference` 覆盖切点、位置、附件、缓存和失效。

## 在连续调用中保留证据

日常读取工程只返回创作设置和建议。需要检查参考、规则和历史时，调用 `motion_project` 的 `creative` 或 `inspect`。

普通 `motion_preview` 直接返回画面，默认不建立试制记录。传入 `review:true`、指定复核镜头、在工程内主动开启记录，或预览命中用户指定的强制取样帧时，才会进行相应复核。启用记录时可从 `proof` 获取拼图和反馈。试制不会改动时间线。

```json
{
  "review": true,
  "clipId": "tune",
  "trial": { "id": "tune-light", "limit": 3, "maxMs": 180000 },
  "frames": [42, 61, 64, 78],
  "capabilities": { "code": true, "vision": true }
}
```

- 同一轮使用固定 trial.id。第二、三次可传相同 baseRevision 及不同 operations 试制候选，compare=true 最多四组。重复请求复用已有拼图与结论。最多一次初稿、两次修正，时间上限按累计渲染时长检查。普通预览无需传 trial。调用费用由 DSH 所用服务控制。
- 每次查询 `motion_project creative` 传相同 clipId。确知后端版本时可一并传相同的 `capabilities.modelVersion`。路由名称不能确定版本时保持未知。检查 `suggestion.byDimension` 和 `plan.tasks`，按失败维度修正。手动模式、工程锁与参考遵循保留。
- `proof.attached` 只说明 DSH 附件服务收到了图片。模型确实能看到画面时，使用下面的 `motion_project` 调用给出复核结果。`detail` 只写所见，不写会话、密钥或无关信息。未看图用 unrated，缺资源或工具问题用 blocked。客观检查与审美意见分列。
- `action:"evidence"` 和 evidenceId 可以重新取出已留存的画面。工作台「创作 → 更多设置 → 视觉规范」可看历史版本并写入单帧反馈。不支持对已过期的画面记新结论。检查和反馈均无须为正常预览打开工作台。

```json
{
  "action": "feedback",
  "baseRevision": "<当前版本>",
  "evidenceId": "<proof.evidenceId>",
  "results": [
    { "dimension": "elements", "frame": 64, "status": "fail", "observed": true, "detail": "旋钮遮住了橙色刻度，需将刻度上移" }
  ]
}
```

重复像素不累计失败。同一镜头同一维度出现一次未通过，自动模式先给局部建议。两份不同的失败画面会提高该维度的指导程度。复测通过后结束该次连续失败。变更参考、要求或受影响画面后，过期结论不能作为当前依据。保留的候选从不自动替换原稿。

拼图与复核摘要仅保存在工程 `.out/creative/evidence`，最多 32 份，拼图合计至多 48 MiB。只记录作业标识、摘要、操作数、实际帧、耗时、检查值与主动提交的复核意见。「试制记录」默认按需记录。可改为每次预览和导出都记录，或选「不保留」停止新增与读取，历史文件仍保留。受保留上限约束，久远试制可能需要重新生成。用 `npm run test:motion-evidence` 验证。

## 成片解码复核

普通 MP4 导出默认不生成复核拼图。仅选择风格、调整参考程度或写下建议，都不会触发额外解码。主动打开记录或指定强制画面检查时，工作台和 `motion_render` 会核对画幅、帧数和帧率，并从成片首尾、关键姿态和切点前后选取最多九帧。指定的取色帧即使未进入拼图，也会按原尺寸核对。色度子采样和有损编码可能改变颜色，请按用途设定容差。

整片导出始终核对用户指定的交付条件。只要求音轨时，会检查成片是否含有声音流，无须制作拼图。人声、音乐等具体角色由工程中的音轨信息核对。黑场、静止、可能的文字重叠会在主动检查时提示，允许有意保留。

- 整片强制检查失败时，作业返回失败，保留已有输出。区间样片允许保留偏差。成片检查不覆盖剪映工程、未采样的姿态或听感。
- 任务状态用 `motion_render {action:"status",jobId,review:true}` 取回拼图，或从工作台打开「成片抽帧」。输出旁保存 `.creative.png` 和 `.creative.json`，包含成片与解码帧 SHA-256、时间范围和逐项结果。查看前复核成片和拼图摘要。
- 关闭试制记录时，完整成片的强制取色仍会核对，复核拼图与报告不写盘。`npm run test:motion-film-evidence` 用切点两侧颜色、取消、篡改与错误原件验证。

## 按实帧测量遮挡

对已有片段设置 `visibility` 或 `overlap`。以下阈值只适用于示例。使用实际镜头、锚点和用户意图决定是否要求，允许文字与产品有意叠排。

```json
{
  "rules": [
    {"id":"entrance","description":"开场先从纸后露出","check":"visibility","frame":0,"clipId":"radio","max":0.02},
    {"id":"dial","description":"保留旋钮的可见部分","check":"visibility","frame":165,"clipId":"radio","elementId":"node-138","min":0.001},
    {"id":"spacing","description":"检查标题层压到产品的范围","check":"overlap","frame":315,"clipId":"title","againstClipId":"radio","max":0.01}
  ]
}
```

- `motion_preview` 明确指定相应帧。只有包含锚点的预览才生成测量值。整片会额外检查配置的分层锚点，样片仅检查范围内的锚点。没有规则时无额外渲染。每个工程最多八项分层检查，单帧最多 16 Mpx。
- 在临时副本中移除目标片段或元素。RGB 任一通道变化大于 threshold 的像素才计入，visibility 和 overlap 默认 16。visibility 以 area 区域为分母，默认全画幅。overlap 再移除底层 againstClipId 或指定的 againstElementId，以前景可见像素数为分母。前景没有显现会判失败。两个元素在同一片段时必须明确不同的 elementId 和 againstElementId。
- coverage 是 0 至 1 的比例，bounds 是左上含、右下不含的画面像素矩形。分层测量基于工程无损帧，同步保留成片解码证据。颜色相近、叠化、阴影、透明、混合和非确定性代码均会影响数值。读字和审美仍要看原图。仅在用户明确提出量化目标后用 required，未能测量时整片不能放行。试制记录关闭后同样检查硬要求。
- 同一份 evidence 可以在相同维度上逐帧给出不同判断。一次最多四条，DSH 不得覆盖已经提交的同帧同维度视觉判断。一份拼图中的多个失败帧只累计一次策略调整。测试命令为 `npm run test:motion-layers` 和 `npm run test:motion-evidence`。

### 明暗对比

例如 `{"id":"headline","description":"检查标题与底色","check":"contrast","frame":315,"clipId":"title","area":[0.055,0.36,0.38,0.13],"ratio":3,"min":0.75,"threshold":2}`。从画面左上角按比例设置区域，依次为 x、y、宽、高。范围需覆盖文字实际位置。只在有具体要求时增加这条规则。

对照隐藏前后的合成像素，使用线性化 sRGB 的[相对亮度](https://www.w3.org/TR/WCAG22/#dfn-relative-luminance)，用较亮和较暗亮度各加 0.05 后相除。`ratio` 为 1 至 21，默认 3。像素变化门槛默认 2。`qualifying` 为符合目标的像素数，`coverage` 为其占发生变化的像素的比例，默认至少 80%。没有变化像素时检查失败。建议拆开标题和背景，另外检查可见面积。与背景完全同色的局部笔画、阴影和抗锯齿会影响结果。此指标用于定位风险，不能证明文字内容、可读性或无障碍合规。
