// 导出规格（分辨率/帧率/色深/编码）契约自检：不启动浏览器，只验证命令层与渲染参数解析。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LIMITS, RESOLUTION_PRESETS, FPS_PRESETS } from '../src/motion/spec.js'
import {
  RENDER_DEFAULTS,
  resolveRenderSettings,
  validateRenderSettingsPatch,
  applyRenderSettingsPatch,
  resolveCodecOptions,
  remotionColorSpace,
  describeRenderSettings,
} from '../src/motion/render-settings.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { normalizeTimeline, serializeTimeline } from '../src/motion/timeline-ops.js'
import { drawaiExportIssue } from '../src/motion/export/drawai.js'

let passed = 0
const check = (name, fn) => {
  try { fn(); passed += 1; console.log('PASS ' + name) }
  catch (error) { console.error('FAIL ' + name + ' — ' + (error && error.message || error)); process.exitCode = 1 }
}

check('规格上限支持 1080p / 4K / 8K 与 30 / 60 / 120 fps', () => {
  assert.deepEqual(LIMITS.width, [256, 7680])
  assert.deepEqual(LIMITS.height, [256, 4320])
  assert.deepEqual(LIMITS.fps, [12, 120])
  assert.deepEqual(RESOLUTION_PRESETS.map((item) => [item.label, item.width, item.height]), [
    ['1080p', 1920, 1080], ['4K', 3840, 2160], ['8K', 7680, 4320],
  ])
  assert.deepEqual(FPS_PRESETS, [30, 60, 120])
})

function fixture(extra = {}) {
  return normalizeTimeline({
    version: 2, width: 1920, height: 1080, fps: 30, durationInFrames: 30,
    shots: [{ id: 's1', recipeId: 'video', file: 'a.mp4', sourceDurationFrames: 30 }],
    tracks: [{ id: 'main', role: 'main', kind: 'video', clips: [{ id: 'c1', shotId: 's1', startFrame: 0, durationFrames: 30 }] }],
    ...extra,
  })
}

check('set_project_spec 接受 4K@60 与 8K@120，拒绝越界值', () => {
  const base = fixture()
  const fourK = applyTimelineCommands(base, [{ op: 'set_project_spec', spec: { width: 3840, height: 2160, fps: 60 } }]).timeline
  assert.equal(fourK.width, 3840); assert.equal(fourK.height, 2160); assert.equal(fourK.fps, 60)
  const eightK = applyTimelineCommands(fourK, [{ op: 'set_project_spec', spec: { width: 7680, height: 4320, fps: 120 } }]).timeline
  assert.equal(eightK.width, 7680); assert.equal(eightK.height, 4320); assert.equal(eightK.fps, 120)
  assert.throws(() => applyTimelineCommands(base, [{ op: 'set_project_spec', spec: { width: 7681 } }]), /width 必须是 256–7680 范围内的整数/)
  assert.throws(() => applyTimelineCommands(base, [{ op: 'set_project_spec', spec: { fps: 121 } }]), /fps 必须是 12–120 范围内的整数/)
})

check('set_render_settings 写入 timeline.render 并在序列化后保留', () => {
  const next = applyTimelineCommands(fixture(), [
    { op: 'set_project_spec', spec: { width: 3840, height: 2160, fps: 60 } },
    { op: 'set_render_settings', render: { codec: 'h265', pixelFormat: 'yuv420p10le' } },
  ]).timeline
  assert.equal(next.render.codec, 'h265')
  assert.equal(next.render.pixelFormat, 'yuv420p10le')
  const saved = serializeTimeline(next)
  assert.equal(saved.render.codec, 'h265')
  assert.equal(saved.render.pixelFormat, 'yuv420p10le')
  // 再改一次只覆盖给出的字段，不清掉已有字段
  const again = applyTimelineCommands(next, [{ op: 'set_render_settings', render: { codec: 'av1' } }]).timeline
  assert.equal(again.render.codec, 'av1')
  assert.equal(again.render.pixelFormat, 'yuv420p10le')
  // 切编码且未显式给 crf 时，清掉旧编码器的 crf 让默认值按新编码器取
  assert.equal(again.render.crf, undefined)
})

check('validateRenderSettingsPatch 严格校验编码/像素格式/范围', () => {
  assert.deepEqual(validateRenderSettingsPatch({ codec: 'av1', pixelFormat: 'yuv420p10le' }), { codec: 'av1', pixelFormat: 'yuv420p10le' })
  assert.throws(() => validateRenderSettingsPatch({ codec: 'h266' }), /codec 只能是/)
  assert.throws(() => validateRenderSettingsPatch({ pixelFormat: 'yuv420p12le' }), /pixelFormat 只能是/)
  assert.throws(() => validateRenderSettingsPatch({ unknown: 1 }), /不支持的渲染设置字段/)
  assert.throws(() => validateRenderSettingsPatch({ crf: 99 }), /crf/)
  assert.throws(() => applyRenderSettingsPatch(fixture(), {}), /至少要有改动一项/)
})

check('resolveRenderSettings 按编码器给默认 CRF，并保留所选 pixelFormat', () => {
  const h264 = resolveRenderSettings({ width: 1920, height: 1080, render: { codec: 'h264' } })
  assert.equal(h264.crf, 14); assert.equal(h264.pixelFormat, 'yuv420p')
  const h265 = resolveRenderSettings({ width: 3840, height: 2160, render: { codec: 'h265', pixelFormat: 'yuv420p10le' } })
  assert.equal(h265.codec, 'h265'); assert.equal(h265.crf, 18); assert.equal(h265.pixelFormat, 'yuv420p10le')
  const av1 = resolveRenderSettings({ width: 7680, height: 4320, render: { codec: 'av1', pixelFormat: 'yuv420p10le' } })
  assert.equal(av1.codec, 'av1'); assert.equal(av1.crf, 24); assert.equal(av1.pixelFormat, 'yuv420p10le')
  const explicit = resolveRenderSettings({ width: 1920, height: 1080, render: { codec: 'h265', crf: 20 } })
  assert.equal(explicit.crf, 20)
  assert.match(describeRenderSettings(h265), /10bit/)
})

check('x264Preset 只给 h264；colorSpace 映射到 Remotion 合法值', () => {
  assert.equal(resolveCodecOptions({ codec: 'h264', crf: 14, preset: 'slow' }).preset, 'slow')
  assert.equal(resolveCodecOptions({ codec: 'h265', crf: 18, preset: 'slow' }).preset, undefined)
  assert.equal(resolveCodecOptions({ codec: 'av1', crf: 24, preset: 'slow' }).preset, undefined)
  assert.equal(remotionColorSpace('bt709'), 'bt709')
  assert.equal(remotionColorSpace('bt2020-10'), 'bt2020-ncl')
  assert.equal(remotionColorSpace('bt2020-12'), 'bt2020-ncl')
})

check('DrawAI 直编后端接受 h264/h265/av1 与 8/10bit 规格', () => {
  const plan = { width: 3840, height: 2160, shots: [{ id: 's1', recipeId: 'graphic', graphic: { preset: 'solid' } }], durationFrames: 30 }
  const base = { ...RENDER_DEFAULTS, crf: 18, preset: 'slow' }
  assert.equal(drawaiExportIssue(plan, { ...base, codec: 'h264', pixelFormat: 'yuv420p' }, 'full'), null)
  assert.equal(drawaiExportIssue(plan, { ...base, codec: 'h265', pixelFormat: 'yuv420p10le' }, 'full'), null)
  assert.equal(drawaiExportIssue(plan, { ...base, codec: 'av1', pixelFormat: 'yuv420p10le' }, 'full'), null)
  assert.match(drawaiExportIssue(plan, { ...base, codec: 'vp8', pixelFormat: 'yuv420p' }, 'full'), /支持范围/)
})

check('工作台 UI 暴露四组导出规格控件并走同一命令层', () => {
  const runtime = readFileSync('src/motion/workbench-runtime.jsx', 'utf8')
  for (const label of ['导出分辨率', '导出帧率', '导出色深', '导出编码']) assert.ok(runtime.includes(label), '缺少控件 ' + label)
  assert.match(runtime, /op: 'set_render_settings'/)
  assert.match(runtime, /op: 'set_project_spec'/)
  for (const text of ['1080p', '4K', '8K', '30', '60', '120', '8bit', '10bit', 'H.264', 'H.265', 'AV1']) {
    assert.ok(runtime.includes(text), '缺少选项文案 ' + text)
  }
})

console.log('Motion export preset checks passed: ' + passed)
