import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { jianyingNeedsRender, startJianyingExport } from '../src/motion/jianying-export.js'
import { normalizeTimeline } from '../src/motion/timeline.js'

const temp = realpathSync(tmpdir())
const root = realpathSync(mkdtempSync(join(temp, 'drawai-jianying-')))
const assets = join(root, 'assets')
const doRender = process.argv.includes('--render')
const readJSON = (file) => JSON.parse(readFileSync(file, 'utf8'))
const ff = (args) => runFfmpeg(args, { cwd: root })

try {
  mkdirSync(assets)
  await ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=8',
    '-f', 'lavfi', '-i', 'sine=frequency=270:duration=8', '-c:v', 'libx264', '-c:a', 'aac', join(assets, '主画面 a.mp4')])
  await ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', join(assets, '音轨 a.wav')])
  writeFileSync(join(assets, '叠加 a.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="48"><rect x="8" y="8" width="50" height="30" fill="#fa0"/></svg>')
  const timeline = normalizeTimeline({
    width: 320, height: 180, fps: 24, durationInFrames: 192,
    shots: [
      { id: 'footage', recipeId: 'video', file: '主画面 a.mp4', sourceDurationFrames: 192 },
      { id: 'overlay', recipeId: 'image', file: '叠加 a.svg', durationFrames: 80 },
      ...(doRender ? [{ id: 'scene', recipeId: 'scene', file: 'source-scene.jsx', sourceDurationFrames: 48 }] : []),
    ],
    tracks: [
      { id: 'main', kind: 'video', role: 'main', clips: [
        { id: 'first', shotId: 'footage', startFrame: 0, durationFrames: 88, inOffset: 2 },
        { id: 'second', shotId: 'footage', startFrame: 100, durationFrames: doRender ? 44 : 92, inOffset: 32 },
        ...(doRender ? [{ id: 'third', shotId: 'footage', startFrame: 144, durationFrames: 48, inOffset: 72 }] : []),
      ] },
      { id: 'overlay-1', role: 'overlay', kind: 'video', clips: [
        { id: 'badge', shotId: 'overlay', startFrame: 60, durationFrames: 48, opacity: .75, transform: { x: 20 },
          keyframes: [{ property: 'opacity', frame: 0, value: .75 }, { property: 'opacity', frame: 12, value: 1 }] },
      ] },
      ...(doRender ? [{ id: 'overlay-2', kind: 'video', role: 'overlay', clips: [
        { id: 'scene-clip', shotId: 'scene', startFrame: 25, inOffset: 5, durationFrames: 12 },
      ] }] : []),
    ],
    ...(doRender ? { transitions: [{ id: 'crossfade', type: 'crossfade', fromClipId: 'second', toClipId: 'third', durationFrames: 8 }] } : {}),
    audio: [
      { id: 'music', role: 'bgm', file: '音轨 a.wav', from: 0, durationInFrames: 192, gainDb: -10, loop: true, duck: true },
      { id: 'voice', role: 'voice', file: '音轨 a.wav', from: 24, durationInFrames: 48, trimStart: .25, fadeIn: 6 },
      { id: 'sfx-a', role: 'sfx', file: '音轨 a.wav', from: 42, durationInFrames: 20 },
      { id: 'sfx-b', role: 'sfx', file: '音轨 a.wav', from: 57, durationInFrames: 24 },
    ],
    subtitles: [{ id: 'caption', startFrame: 24, endFrame: 62, text: '剪映分轨测试：这条字幕保留文字、时间和自动换行。' }],
  })
  if (doRender) {
    writeFileSync(join(root, 'source-scene.jsx'), [
      "import React from 'react'",
      "import { useCurrentFrame } from 'remotion'",
      'export default function Scene() {',
      '  const frame = useCurrentFrame()',
      '  return <div style={{ position: "absolute", left: 25 + frame, top: 20, width: 60, height: 40, background: "red" }} />',
      '}', '',
    ].join('\n'))
  }
  assert.equal(jianyingNeedsRender(timeline), doRender)
  const handle = startJianyingExport(root, { timeline, name: '分轨样片' })
  const result = await handle.promise
  const { output } = handle
  assert.ok(existsSync(output), '新草稿目录应该发布')
  const draft = readJSON(join(output, 'draft_content.json'))
  const meta = readJSON(join(output, 'draft_meta_info.json'))
  assert.equal(meta.draft_id, draft.id)
  assert.equal(meta.draft_fold_path, output)
  assert.ok(existsSync(join(output, 'draft_settings')))
  assert.equal(draft.duration, 8_000_000)
  assert.deepEqual(draft.tracks.map((track) => track.type),
    ['video', 'video', ...(doRender ? ['video', 'video'] : []), 'audio', 'audio', 'audio', 'audio', 'text'])
  assert.deepEqual(draft.tracks[0].segments.map((clip) => clip.target_timerange), [
    { start: 0, duration: 3_666_667 },
    { start: 4_166_667, duration: doRender ? 1_833_333 : 3_833_333 },
    ...(doRender ? [{ start: 6_000_000, duration: 2_000_000 }] : []),
  ])
  assert.equal(draft.tracks[0].segments[0].source_timerange.start, 83_333)
  assert.equal(draft.tracks[0].segments[1].source_timerange.start, 1_333_333)
  assert.equal(draft.tracks[0].segments[0].material_id, draft.tracks[0].segments[1].material_id)
  const badge = draft.tracks.find((track) => track.name === '画面叠加').segments[0]
  assert.equal(badge.target_timerange.start, 2_500_000)
  assert.equal(badge.clip.alpha, .75)
  assert.equal(badge.clip.transform.x, .125)
  assert.equal(badge.common_keyframes[0].keyframe_list[1].time_offset, 500_000)
  const voice = draft.tracks.find((track) => track.name === '配音').segments[0]
  assert.equal(voice.source_timerange.start, 250_000)
  assert.equal(draft.materials.audio_fades.find((fade) => voice.extra_material_refs.includes(fade.id)).fade_in_duration, 250_000)
  assert.deepEqual(draft.tracks.filter((track) => track.name.startsWith('音效')).map((track) => track.segments.length), [1, 1])
  const caption = draft.materials.texts[0]
  assert.equal(JSON.parse(caption.content).text, timeline.subtitles[0].text)
  assert.equal(caption.type, 'subtitle')
  assert.equal(caption.force_apply_line_max_width, true)
  assert.equal(caption.font_size, 8.75)
  assert.equal(draft.tracks.at(-1).segments[0].target_timerange.start, 1_000_000)
  const ids = new Set(Object.values(draft.materials).flat().map((material) => material.id))
  for (const track of draft.tracks) {
    for (const clip of track.segments) {
      assert.ok(ids.has(clip.material_id))
      for (const extra of clip.extra_material_refs) assert.ok(ids.has(extra))
    }
  }
  for (const material of [...draft.materials.videos, ...draft.materials.audios]) assert.ok(existsSync(material.path), material.path)
  assert.ok(draft.materials.videos.find((media) => media.type === 'video').has_audio, '原片声音仍附着在源视频')
  assert.match(draft.materials.videos.find((media) => media.type === 'photo').path, /\.png$/)
  assert.equal(result.export.tracks.length, draft.tracks.length)
  assert.ok(result.export.warnings.some((warning) => /循环/.test(warning.message)))
  assert.ok(result.export.warnings.some((warning) => /旁白避让/.test(warning.message)))
  assert.ok(!existsSync(join(output, 'film.mp4')), '无需先渲染整片')

  if (doRender) {
    const transition = draft.tracks.find((track) => track.name === '转场').segments[0]
    assert.deepEqual(transition.target_timerange, { start: 5_833_333, duration: 333_334 })
    const transitionMedia = draft.materials.videos.find((media) => media.id === transition.material_id)
    assert.match(await ff(['-i', transitionMedia.path, '-t', '0', '-f', 'null', '-']), /Duration: 00:00:00\.33/)
    const scene = draft.materials.videos.find((media) => /\.mov$/.test(media.path))
    const metadata = await ff(['-i', scene.path, '-t', '0', '-f', 'null', '-'], { allowFail: true })
    assert.match(metadata, /prores.*yuva444p/)
    assert.equal(draft.tracks.find((track) => track.name === '画面叠加 2').segments[0].target_timerange.duration, 500_000)
    const alphaFile = join(root, 'overlay-alpha.raw')
    await ff(['-i', scene.path, '-vf', 'alphaextract,format=gray', '-frames:v', '1', '-f', 'rawvideo', alphaFile])
    const alpha = readFileSync(alphaFile)
    assert.equal(alpha[0], 0, '动效叠加保留透明背景')
    assert.ok(alpha[30 * timeline.width + 45] > 250, '动效前景仍不透明')
  }

  const moved = join(root, '已搬迁的导出')
  const installRoot = join(root, '剪映草稿目录')
  mkdirSync(installRoot)
  const sourceResources = join(output, 'Resources')
  const movedResources = join(moved, 'Resources')
  mkdirSync(movedResources, { recursive: true })
  for (const file of readdirSync(output, { withFileTypes: true }).filter((entry) => entry.isFile())) {
    copyFileSync(join(output, file.name), join(moved, file.name))
  }
  for (const file of readdirSync(sourceResources)) copyFileSync(join(sourceResources, file), join(movedResources, file))
  renameSync(sourceResources, sourceResources + '.moved')
  try {
    const install = (...args) => spawnSync(process.execPath, [join(moved, 'install-jianying-draft.mjs'), ...args], { encoding: 'utf8' })
    const installed = install(installRoot)
    assert.equal(installed.status, 0, installed.stderr || installed.error)
    const installedFolder = installed.stdout.trim()
    const installedContent = readJSON(join(installedFolder, 'draft_content.json'))
    const installedMeta = readJSON(join(installedFolder, 'draft_meta_info.json'))
    assert.notEqual(installedContent.id, draft.id)
    assert.equal(installedMeta.draft_id, installedContent.id)
    assert.equal(installedMeta.draft_fold_path, installedFolder.replaceAll('\\', '/'))
    assert.deepEqual(installedContent.tracks, draft.tracks)
    const installedMedia = [...installedContent.materials.videos, ...installedContent.materials.audios]
    const library = installedMeta.draft_materials.find((group) => group.type === 0).value
    assert.deepEqual(library.map((item) => [item.id, item.file_Path]), installedMedia.map((item) => [item.id, item.path]))
    assert.ok(library.some((item) => item.metetype === 'music'))
    for (const material of installedMedia) {
      const rel = relative(join(installedFolder, 'Resources'), material.path)
      assert.match(rel, /^media-\d+\.[a-z0-9]+$/)
      assert.deepEqual(readFileSync(material.path), readFileSync(join(moved, 'Resources', rel)))
    }
    const repeated = install(installRoot)
    assert.equal(repeated.status, 0, repeated.stderr)
    assert.notEqual(repeated.stdout.trim(), installedFolder)
    const broken = readJSON(join(moved, 'draft_content.json'))
    broken.materials.videos[0].path = 'media-999.mp4'
    writeFileSync(join(moved, 'draft_content.json'), JSON.stringify(broken))
    const beforeFailure = readdirSync(installRoot)
    const failure = install(installRoot)
    assert.equal(failure.status, 1)
    assert.match(failure.stderr, /media-999\.mp4/)
    assert.deepEqual(readdirSync(installRoot), beforeFailure)
  } finally {
    renameSync(sourceResources + '.moved', sourceResources)
  }

  const canceled = startJianyingExport(root, { timeline })
  canceled.cancel()
  await assert.rejects(canceled.promise, /已取消/)
  assert.ok(!existsSync(canceled.output))
  assert.ok(!readdirSync(join(root, '.out')).some((entry) => entry.startsWith('jianying-stage-')))
  assert.throws(() => startJianyingExport(root, { timeline, name: '../外部目录' }), /目录名/)

  // 发布导出目录时的一次瞬时占用（Windows 上 EPERM）不该让整份素材重做；一直换不进去也不能留下半个导出。
  {
    const realRename = fs.renameSync
    const patchRename = (handler) => { fs.renameSync = handler; syncBuiltinESMExports() }
    const eperm = () => {
      const error = new Error('EPERM: operation not permitted, rename')
      error.code = 'EPERM'
      return error
    }

    const flaky = startJianyingExport(root, { timeline, name: '瞬时占用' })
    let transient = 0
    patchRename((from, to) => {
      if (to === flaky.output && transient < 2) {
        transient += 1
        throw eperm()
      }
      return realRename(from, to)
    })
    try {
      await flaky.promise
    } finally {
      patchRename(realRename)
    }
    assert.equal(transient, 2, '发布导出目录应当重试')
    assert.ok(existsSync(flaky.output), '重试后导出目录应该发布')
    assert.ok(readJSON(join(flaky.output, 'draft_content.json')).tracks.length > 0)

    const blocked = startJianyingExport(root, { timeline, name: '一直占用' })
    patchRename((from, to) => { if (to === blocked.output) throw eperm(); return realRename(from, to) })
    try {
      await assert.rejects(blocked.promise, /EPERM/)
    } finally {
      patchRename(realRename)
    }
    assert.ok(!existsSync(blocked.output), '发布失败不能留下半个导出目录')
    assert.ok(!readdirSync(join(root, '.out')).some((entry) => entry.startsWith('jianying-stage-')), '发布失败要清掉临时目录')
  }

  console.log('Jianying export checks passed: sources, gaps, overlays, audio lanes, fades, captions, cancellation'
    + ', publish retry' + (doRender ? ', transparent scene rendering' : ''))
  if (process.env.DRAWAI_KEEP_JIANYING_TEST) console.log(output)
} finally {
  const child = relative(temp, root)
  if (!process.env.DRAWAI_KEEP_JIANYING_TEST && !isAbsolute(child) && !child.includes(sep) && child.startsWith('drawai-jianying-')) {
    rmSync(root, { recursive: true, force: true })
  }
}
