# 编辑复用镜头

从时间线选中子序列，点「编辑子序列」，默认仅改当前引用。也可以进入画面编辑，点「图层」按名称、类型或片段 ID 搜索当前帧。点子层会直接进入对应的嵌套位置。按 Alt 点击重叠区域会循环选取，Ctrl 或 Shift 点击可在主合成多选。

从素材库打开时默认改母版，可以看到引用数，也可以选择一个具体位置。母版被锁定轨道使用时，只能修改未锁定的独立位置。子合成播放头显示局部帧，点击「主合成 … 帧」会回到对应位置。直接返回保留原播放头。独立音轨与字幕留在主合成。

## 通过 DSH 定位

1. 使用 `motion_edit` 的 `action:"query", select:"instances"` 查询。`ids` 可筛选子序列来源或引用片段。每条结果提供从主合成开始的 `instancePath`、引用的 `sourceId`、主合成与局部可见范围、锁定状态。结束帧为开区间，裁切外的位置标记为 `visible:false`。
2. 在 `motion_preview` 用 `baseRevision`、`operations`、`compare:true` 对照原稿。保留原版镜头和当前镜头各一帧，方便核对变更范围。
3. 使用 `motion_edit.apply` 提交同一组命令，读取回执中的实际来源 ID。若需稳定复现试制来源 ID，可传与 `instancePath` 等长的 `instanceSourceIds`，使用未占用的 ID。省略 `instancePath` 时修改整个母版。

```json
{
  "op": "edit_sequence",
  "sourceId": "product-detail",
  "instancePath": ["ending", "product-closeup"],
  "operations": [
    {"op":"update_clip","clipId":"logo","patch":{"opacity":0.85}}
  ]
}
```

工程仅从第一个有多处引用的祖先开始创建所需的独立子序列，保留原媒体、原有裁切和相邻关键帧。后续修改同一位置复用已经独立的层级。错误路径、引用已变化或发生循环时整批拒绝。可以通过 `npm run test:motion-instances` 复核浏览器工作台和 DSH 草稿、保存与撤销。
