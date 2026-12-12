// 页级增量渲染回归：时间轴完整性、预览分派、严格帧哈希、音画同步、
// 逐段缓存键去全局化（冷缓存 / 热缓存 / 实际落盘只改一段）。

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  SEGMENT_CACHE_DIR,
  SEGMENT_KEY_VERSION,
  segmentCacheKey,
  segmentCachePath,
  planSegments,
  sceneSourceFingerprint,
  assetFingerprint,
  styleFingerprint,
  audioMixFingerprint,
  stableStringify,
  normalizeRange,
  outputProfile,
  concatPreconditions,
  assertConcatCompatible,
  segmentCoverage,
  framemd5Hashes,
  compareFramemd5,
  parseFfmpegDuration,
  verifyAudioSync,
  compareExportSync,
} from '../src/motion/segment-cache.js'
import { segmentsFromComposition, selectRenderMode, renderIncremental } from '../src/motion/incremental-render.js'

let passed = 0
const check = (name, fn) => { fn(); passed++; console.log('PASS ' + name) }

const profile = { width: 1280, height: 720, fps: 30, codec: 'h264' }
const audio = {
  audio: [{ id: 'voice-1', file: 'narration.wav', role: 'voice', from: 0, durationInFrames: 210, gainDb: 0 }],
  audioMix: { normalize: true, lufs: -14, truePeak: -1, lra: 11 },
}
const SCENE_A = 'a'.repeat(64)
const SCENE_B = 'b'.repeat(64)
const SCENE_C = 'c'.repeat(64)
const ASSET_A = '1'.repeat(64)
const ASSET_B = '2'.repeat(64)

const makeSegments = () => [
  { clipId: 'clip-1', localRange: [0, 90], globalRange: [0, 90], frameRange: [0, 89],
    sceneSource: SCENE_A, assets: ASSET_A, style: { styleSlug: '01-flat-vector' } },
  { clipId: 'clip-2', localRange: [0, 60], globalRange: [90, 150], frameRange: [90, 149],
    sceneSource: SCENE_B, assets: ASSET_A, style: { styleSlug: '02-line-art' } },
  { clipId: 'clip-3', localRange: [0, 60], globalRange: [150, 210], frameRange: [150, 209],
    sceneSource: SCENE_C, assets: ASSET_B, style: { styleSlug: '01-flat-vector' } },
]
const keyOf = (segment, extra = {}) => segmentCacheKey({
  clipId: segment.clipId, localRange: segment.localRange,
  sceneSource: segment.sceneSource, assets: segment.assets,
  style: segment.style, audioMix: audio, profile, ...extra,
})
const filesOf = (plan) => new Set(plan.segments.map((row) => row.file))
const writeCacheFiles = (plan) => {
  for (const row of plan.segments) {
    mkdirSync(dirname(row.file), { recursive: true })
    writeFileSync(row.file, 'fake mp4', 'utf8')
  }
}

check('稳定序列化：对象键顺序不影响结果，数组顺序保留', () => {
  assert.equal(stableStringify({ a: 1, b: { y: 2, x: 3 } }), stableStringify({ b: { x: 3, y: 2 }, a: 1 }))
  assert.notEqual(stableStringify([1, 2]), stableStringify([2, 1]))
})

check('帧范围：数组与对象写法等价，非法范围直接拒绝', () => {
  assert.deepEqual(normalizeRange([12, 48]), normalizeRange({ startFrame: 12, endFrame: 48 }))
  assert.throws(() => normalizeRange([30, 30]), /帧范围无效/)
  assert.throws(() => normalizeRange([NaN, 40]), /帧范围无效/)
})

check('缓存键稳定：同输入两次一致，版本参与哈希', () => {
  const segments = makeSegments()
  assert.equal(keyOf(segments[0]), keyOf(segments[0]))
  assert.notEqual(keyOf(segments[0], { version: SEGMENT_KEY_VERSION + 1 }), keyOf(segments[0]))
  assert.match(keyOf(segments[0]), /^[0-9a-f]{64}$/)
})

check('缓存键不含全局 bundleKey：无关源码变化不再让所有段失效', () => {
  const segments = makeSegments()
  const baseline = keyOf(segments[0])
  assert.equal(keyOf(segments[0], { bundleKey: 'x'.repeat(64) }), baseline)
  assert.equal(keyOf(segments[0], { bundleKey: 'y'.repeat(64) }), baseline)
})

check('缓存键真实依赖：场景源 / 素材 / 样式 / 局部帧 / 混音 / profile 各自独立生效', () => {
  const segments = makeSegments()
  const baseline = keyOf(segments[0])
  assert.notEqual(baseline, keyOf({ ...segments[0], sceneSource: 'd'.repeat(64) }))
  assert.notEqual(baseline, keyOf({ ...segments[0], assets: 'e'.repeat(64) }))
  assert.notEqual(baseline, keyOf({ ...segments[0], clipId: 'clip-9' }))
  assert.notEqual(baseline, keyOf({ ...segments[0], localRange: [0, 91] }))
  assert.notEqual(baseline, keyOf({ ...segments[0], style: { styleSlug: '09-bauhaus' } }))
  assert.notEqual(baseline, keyOf(segments[0], { audioMix: { ...audio, audioMix: { lufs: -12 } } }))
  assert.notEqual(baseline, keyOf(segments[0], { profile: { ...profile, fps: 25 } }))
  assert.equal(sceneSourceFingerprint({ sourceId: 's1', sceneSource: 'x' }),
    sceneSourceFingerprint({ sourceId: 's1', sceneSource: 'x' }))
  assert.notEqual(assetFingerprint('f'.repeat(64)), assetFingerprint('0'.repeat(64)))
})

check('样式/主题指纹：主题 token 变化会产生新指纹', () => {
  const before = styleFingerprint({ theme: 'vintage-kraft', resolvedStyle: { fill: '#fff' } })
  const after = styleFingerprint({ theme: 'vintage-kraft', resolvedStyle: { fill: '#000' } })
  assert.notEqual(before, after)
  assert.equal(before, styleFingerprint({ resolvedStyle: { fill: '#fff' }, theme: 'vintage-kraft' }))
})

check('段覆盖：空档 / 首尾留白 / 只有叠加轨都必须判定为不完整', () => {
  assert.equal(segmentCoverage(makeSegments(), 210).ok, true)
  assert.equal(segmentCoverage([{ globalRange: [10, 90] }], 90).ok, false)
  assert.equal(segmentCoverage([{ globalRange: [0, 80] }], 90).ok, false)
  assert.equal(segmentCoverage([], 90).ok, false)
  assert.throws(() => planSegments({ segments: makeSegments(), durationFrames: 211, profile, audioMix: audio }), /覆盖不完整/)
})

check('冷缓存：初次计划全 miss，产物落在 .out/segments/', () => {
  const plan = planSegments({ projectDir: '/proj', segments: makeSegments(), audioMix: audio, profile, durationFrames: 210 })
  assert.equal(plan.misses.length, 3)
  assert.equal(plan.hits.length, 0)
  for (const row of plan.segments) {
    assert.equal(row.file, join('/proj', SEGMENT_CACHE_DIR, row.key + '.mp4'))
    assert.equal(row.hit, false)
  }
})

check('热缓存：真实落盘后全 hit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'segment-cache-hot-'))
  try {
    const cold = planSegments({ projectDir: dir, segments: makeSegments(), audioMix: audio, profile, durationFrames: 210 })
    writeCacheFiles(cold)
    const hot = planSegments({ projectDir: dir, segments: makeSegments(), audioMix: audio, profile, durationFrames: 210 })
    assert.equal(hot.hits.length, 3)
    assert.equal(hot.misses.length, 0)
    assert.deepEqual(hot.keys, cold.keys)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

check('实际落盘只改一段：恰 1 miss，其余两段仍命中', () => {
  const dir = mkdtempSync(join(tmpdir(), 'segment-cache-one-'))
  try {
    const cold = planSegments({ projectDir: dir, segments: makeSegments(), audioMix: audio, profile, durationFrames: 210 })
    writeCacheFiles(cold)
    const changed = makeSegments().map((segment) => segment.clipId === 'clip-2'
      ? { ...segment, sceneSource: '9'.repeat(64) }
      : segment)
    const after = planSegments({ projectDir: dir, segments: changed, audioMix: audio, profile, durationFrames: 210 })
    assert.equal(after.misses.length, 1)
    assert.equal(after.misses[0].clipId, 'clip-2')
    assert.deepEqual(after.hits.map((row) => row.clipId), ['clip-1', 'clip-3'])
    assert.ok(existsSync(cold.segments[0].file))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

check('音频指纹变化使所有片段失效（整片统一归一，不能逐段归一）', () => {
  const before = planSegments({ projectDir: '/proj', segments: makeSegments(), audioMix: audio, profile, durationFrames: 210 })
  const cached = filesOf(before)
  const after = planSegments({
    projectDir: '/proj', segments: makeSegments(), profile, durationFrames: 210,
    audioMix: { ...audio, audioMix: { lufs: -12 } },
    exists: (file) => cached.has(file),
  })
  assert.equal(after.misses.length, 3)
  assert.equal(after.hits.length, 0)
  assert.equal(new Set(after.keys).size, 3)
})

check('拼接前置条件：同 codec/尺寸/帧率放行，任一不同拒绝', () => {
  assert.equal(assertConcatCompatible([profile, profile, profile]), 'h264|1280x720|30')
  assert.equal(concatPreconditions([profile, { ...profile, width: 1920 }]).compatible, false)
  assert.equal(concatPreconditions([profile, { ...profile, codec: 'hevc' }]).compatible, false)
  assert.equal(concatPreconditions([profile, { ...profile, fps: 25 }]).compatible, false)
  assert.throws(() => assertConcatCompatible([profile, { ...profile, fps: 25 }]), /拼接前置条件不满足/)
  assert.deepEqual(outputProfile(profile), { codec: 'h264', width: 1280, height: 720, fps: 30 })
})

const goodComposition = () => ({
  width: 1280, height: 720, fps: 30, durationFrames: 210,
  transitions: [],
  audio: [{ id: 'a1', from: 0, durationInFrames: 210 }],
  shots: [
    { id: 'c1', clipId: 'clip-1', trackRole: 'main', sourceId: 's1', sceneSource: 'export default 1', startFrame: 0, durationFrames: 90, inOffset: 10 },
    { id: 'c2', clipId: 'clip-2', trackRole: 'overlay', sourceId: 's2', sceneSource: 'export default 2', startFrame: 30, durationFrames: 60, inOffset: 0 },
    { id: 'c3', clipId: 'clip-3', trackRole: 'main', sourceId: 's3', sceneSource: 'export default 3', startFrame: 90, durationFrames: 60, inOffset: 0 },
    { id: 'c4', clipId: 'clip-4', trackRole: 'main', sourceId: 's4', sceneSource: 'export default 4', startFrame: 150, durationFrames: 60, inOffset: 0 },
  ],
})

check('segmentsFromComposition：连续主轨覆盖 [0,durationFrames)，叠加轨计入依赖', () => {
  const plan = segmentsFromComposition(goodComposition())
  assert.equal(plan.fallback, false)
  assert.deepEqual(plan.segments.map((row) => row.clipId), ['clip-1', 'clip-3', 'clip-4'])
  const coverage = segmentCoverage(plan.segments, plan.totalFrames)
  assert.equal(coverage.ok, true)
  assert.equal(coverage.covered, 210)
  assert.deepEqual(plan.segments[0].frameRange, [0, 89])
  assert.deepEqual(plan.segments[0].localRange, [10, 100])
  // 叠加轨 clip-2 与 clip-1 时间窗相交：改它的源码应改变 clip-1 的键。
  const changed = goodComposition()
  changed.shots[1].sceneSource = 'export default 2 /* changed */'
  const changedPlan = segmentsFromComposition(changed)
  assert.notEqual(changedPlan.segments[0].sceneSource, plan.segments[0].sceneSource)
})

check('时间轴完整性 fixture：空档 / 首尾留白 / 只有叠加轨 / 重叠 / 越界全部 fallback', () => {
  const cases = []
  const leading = goodComposition(); leading.shots[0].startFrame = 10; leading.shots[0].durationFrames = 80; cases.push(['首尾留白', leading])
  const gap = goodComposition(); gap.shots[3].startFrame = 160; gap.shots[3].durationFrames = 50; cases.push(['主轨空档', gap])
  const trailing = goodComposition(); trailing.durationFrames = 220; cases.push(['结尾留白', trailing])
  const overlayOnly = goodComposition()
  overlayOnly.shots[1].startFrame = 60
  overlayOnly.shots[1].clipId = 'overlay-only'
  overlayOnly.shots[2].startFrame = 120; overlayOnly.shots[2].durationFrames = 60
  overlayOnly.shots[3].startFrame = 180; overlayOnly.shots[3].durationFrames = 30
  overlayOnly.durationFrames = 210
  // 60..120 只有叠加轨：主轨 clip-1 结束于 90，clip-3 从 120 开始 → 主轨空档。
  cases.push(['仅叠加轨时段', overlayOnly])
  const overlayWhole = goodComposition(); overlayWhole.shots = overlayWhole.shots.filter((s) => s.trackRole === 'overlay'); cases.push(['纯叠加轨工程', overlayWhole])
  const overlap = goodComposition(); overlap.shots[2].startFrame = 80; cases.push(['主轨重叠', overlap])
  const overrun = goodComposition(); overrun.shots[3].durationFrames = 90; cases.push(['片段越界', overrun])
  for (const [name, composition] of cases) {
    const plan = segmentsFromComposition(composition)
    assert.equal(plan.fallback, true, name + ' 应 fallback')
    assert.equal(plan.segments.length, 0, name + ' 不应产出片段')
    assert.ok(plan.reason, name + ' 应给出原因')
  }
})

check('不支持工程整片回退：stub 证明直接走 renderProject 且不带 frameRange', () => {
  const dir = mkdtempSync(join(tmpdir(), 'segment-fallback-'))
  try {
    const calls = []
    const stub = (projectDir, opts) => {
      calls.push({ projectDir, opts })
      return { promise: Promise.resolve({}), output: opts.output }
    }
    const composition = goodComposition()
    composition.shots[3].startFrame = 160 // 主轨空档
    const handle = renderIncremental(dir, {
      timeline: { audioMix: {} }, composition, output: join(dir, 'film.mp4'),
      renderProject: stub, onProgress() {},
    })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].projectDir, dir)
    assert.equal(calls[0].opts.operation, 'full')
    assert.equal(calls[0].opts.frameRange, undefined)
    assert.equal(calls[0].opts.frames, undefined)
    assert.equal(handle.output, join(dir, 'film.mp4'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

check('有转场的工程一律回退整片渲染', () => {
  const composition = goodComposition()
  composition.transitions = [{ id: 't1' }]
  assert.equal(segmentsFromComposition(composition).fallback, true)
  assert.equal(segmentsFromComposition(composition, { allowTransitions: true }).fallback, true)
})

check('素材内容变化改变对应段缓存键', () => {
  const composition = goodComposition()
  const shot = composition.shots[0]
  shot.assetFile = 'assets/intro.png'
  shot.recipeId = 'asset'
  const tmp = mkdtempSync(join(tmpdir(), 'segment-asset-'))
  try {
    const dir = join(tmp, 'project')
    const assets = join(dir, 'assets')
    mkdirSync(assets, { recursive: true })
    writeFileSync(join(assets, 'intro.png'), 'png-v1')
    const before = segmentsFromComposition(composition, { dir }).segments[0]
    writeFileSync(join(assets, 'intro.png'), 'png-v2')
    const after = segmentsFromComposition(composition, { dir }).segments[0]
    assert.notEqual(before.assets, after.assets)
    assert.notEqual(keyOf(before), keyOf(after))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

check('预览与非增量路径：selectRenderMode 只放行增量整片', () => {
  assert.equal(selectRenderMode({ incremental: true, kind: 'film' }), 'incremental')
  assert.equal(selectRenderMode({ incremental: false, kind: 'film' }), 'full')
  assert.equal(selectRenderMode({ incremental: true, kind: 'pilot' }), 'full')
  assert.equal(selectRenderMode({ incremental: true, kind: 'still', frames: [1] }), 'full')
  assert.equal(selectRenderMode({ incremental: true, kind: 'film', frames: [1] }), 'full')
  assert.equal(selectRenderMode({ incremental: true, kind: 'film', range: [0, 9] }), 'full')
})

check('src/index.js 增量只在 motion_render 分支，预览/代理代码零改动', () => {
  const source = readFileSync(join(process.cwd(), 'src/index.js'), 'utf8')
  const start = source.indexOf("name: 'motion_render'")
  const end = source.indexOf("name: 'motion_qa'", start)
  assert.ok(start > 0 && end > start, '定位 motion_render 工具块失败')
  const outside = source.slice(0, start) + source.slice(end)
  const lines = outside.split('\n').filter((line) => /renderIncremental|selectRenderMode/.test(line))
  assert.equal(lines.length, 1, '增量符号只允许出现在 import 行')
  assert.match(lines[0], /import \{ renderIncremental, selectRenderMode \}/)
  const branch = source.slice(start, end)
  assert.match(branch, /selectRenderMode\(/)
  assert.match(branch, /\? renderIncremental\(dir, renderOptions\)\s*\n\s*: renderProject\(dir, renderOptions\)/)
})

check('framemd5 严格解析：真实 ffmpeg 六列格式、大小写 hex、可选 size', () => {
  const line = (h, withSize = true) => (withSize
    ? '#tb 0\n#stream#, dts, pts, duration, size, hash\n0,          0,          0,        1,  100,  ' + h + ',\n'
    : '0, 0, 0, 1, ' + h + ',\n')
  const a = line('A'.repeat(32))
  const b = line('b'.repeat(32), false)
  assert.deepEqual(framemd5Hashes(a + b), ['a'.repeat(32), 'b'.repeat(32)])
  assert.equal(compareFramemd5([a, b], a + b).ok, true)
})

check('framemd5 拒绝空结果、坏行、字段不足、非数字时间戳与非法哈希', () => {
  assert.throws(() => framemd5Hashes(''), /为空/)
  assert.throws(() => framemd5Hashes('#tb 0\n#stream#, dts, pts, duration, hash\n'), /为空/)
  assert.throws(() => framemd5Hashes('0, 0, 0, 1, xyz,\n'), /哈希非法/)
  assert.throws(() => framemd5Hashes('0, 0, 1\n'), /字段不足/)
  assert.throws(() => framemd5Hashes('0, N/A, 0, 1, ' + 'a'.repeat(32) + ',\n'), /时间戳/)
  assert.throws(() => compareFramemd5([''], '0, 0, 0, 1, ' + 'a'.repeat(32) + ',\n'), /为空/)
})

check('framemd5 硬门：帧数不一致 / 顺序不一致都拒绝', () => {
  const line = (h) => '0, 0, 0, 1, 100, ' + h + ',\n'
  const a = line('a'.repeat(32))
  const b = line('b'.repeat(32))
  const c = line('c'.repeat(32))
  assert.equal(compareFramemd5([a, b], a).ok, false)
  assert.equal(compareFramemd5([a, b], a + b + c).ok, false)
  assert.equal(compareFramemd5([a, b], b + a).ok, false)
  assert.equal(compareFramemd5([a, b], a + b).ok, true)
})

check('音画同步：真实 fixture（30fps / 90 帧 / 48kHz / 144000 采样）', () => {
  // 3.000s 视频 vs 144000/48000=3.000s 音频；来自 1280x720@30 的 3 秒成片探测值。
  const fixture = { videoFrames: 90, fps: 30, audioDurationSec: 3, audioSamples: 144000, sampleRate: 48000, hasAudio: true }
  assert.equal(verifyAudioSync(fixture).ok, true)
  assert.equal(verifyAudioSync({ ...fixture, audioDurationSec: 2.5 }).ok, false)
  assert.equal(verifyAudioSync({ ...fixture, audioDurationSec: undefined, audioSamples: 120000 }).ok, false)
  assert.throws(() => verifyAudioSync({ ...fixture, audioDurationSec: undefined, audioSamples: undefined }), /缺少有效/)
  assert.equal(parseFfmpegDuration('Duration: 00:00:03.00, start: 0.000000'), 3)
})

check('完整导出 vs 增量导出对照：帧数 / 音频时长 / 总时长一致才通过', () => {
  const full = { videoFrames: 90, fps: 30, audioDurationSec: 3, audioSamples: 144000, sampleRate: 48000, hasAudio: true }
  const incremental = { ...full }
  assert.equal(compareExportSync(full, incremental).ok, true)
  assert.equal(compareExportSync(full, { ...incremental, videoFrames: 89 }).ok, false)
  assert.equal(compareExportSync(full, { ...incremental, audioDurationSec: 2.4 }).ok, false)
  assert.throws(() => compareExportSync({}, incremental), /视频总帧数/)
})

console.log('ALL PASS ' + passed)
