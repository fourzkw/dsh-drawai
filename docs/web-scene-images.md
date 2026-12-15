# HTML 动画中的原件和图案

在 DSH 中调用 motion_project.import_image 后保留返回的 sourceId。HTML 内用 data-source-id 指定它，data-slot 取一个便于定位的简短名称。也兼容把完整的系统生成 ID 放入 src，该写法不会把文件名或地址交给浏览器。自定义 ID 请用 data-source-id。

```html
<section data-width="1920" data-height="1080" data-duration="4">
  <img data-slot="paper" data-source-id="已登记的纸边来源ID" style="position:absolute;bottom:0;width:100%">
  <h1 data-editable="title">把声音带回家</h1>
</section>
```

- create_web_scene 和 create_code_scene 支持 newTrackId 与 durationFrames。HTML 用外层秒数决定素材原长，片段帧数控制裁切或末帧延展。若只建母版，使用 create_graphic 的 graphic 字段传入 `{preset:"html",html:"…"}`，再以 sourceId 作为 insert_clip.shotId 插入实例。
- 工作台中可按名称换图。用命令更新实例时传 `update_clip.patch.parameters.assets = {paper:"另一图片来源ID"}`。图片组单独替换，空对象恢复默认绑定。撤销、锁定、按区间取缓存、素材规范使用当前实例值。不同贴图最多八个槽位，可重复使用。登记文件仅限工程内 PNG、JPEG 或 WebP，不接受任意 URL、脚本或外部 SVG。
- SVG 中可在 defs 内声明最多 16 个 pattern。采用 userSpaceOnUse、宽高 1–2048，每个仅包含简单几何图形。填充可引用本图的唯一 ID。禁止递归纹理、外部引用与动态脚本。
