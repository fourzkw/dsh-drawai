// 统一时间线命令层：批量事务、操作语义与结构化校验。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  TIMELINE_COMMANDS,
  applyTimelineCommands,
  commandTimelineData,
  summarizeTimeline,
  validateProjectTimeline,
} from '../src/motion/commands.js'
import { normalizeTimeline, mainClipsOf, overlayTracksOf } from '../src/motion/timeline.js'
import { timelineRevision } from '../src/motion/timeline.js'

let passed = 0
function check(name, fn) {
  try {
    fn()
    passed += 1
    console.log('PASS ' + name)
  } catch (error) {
    console.error('FAIL ' + name)
    throw error
  }
}

function fixture() {
  return normalizeTimeline({
    version: 2,
    width: 1280,
    height: 720,
    fps: 30,
    durationInFrames: 210,
    shots: [
      { id: 'scene-a', recipeId: 'scene', file: 'scene-0.tsx', sourceDurationFrames: 90 },
      { id: 'scene-b', recipeId: 'scene', file: 'scene-1.tsx', sourceDurationFrames: 120 },
      { id: 'video', recipeId: 'video', kind: 'video', file: 'clip.mp4', sourceDurationFrames: 60 },
      { id: 'still', recipeId: 'image', kind: 'image', file: 'still.svg', sourceDurationFrames: 1 },
      { id: 'unused', recipeId: 'image', kind: 'image', file: 'unused.png', sourceDurationFrames: 1 },
    ],
    tracks: [
      {
        id: 'main',
        name: '主镜头',
        kind: 'video',
        role: 'main',
        clips: [
          { id: 'a', shotId: 'scene-a', startFrame: 0, durationFrames: 90, inOffset: 0, opacity: 1 },
          { id: 'b', shotId: 'scene-b', startFrame: 90, durationFrames: 120, inOffset: 0, opacity: 1 },
        ],
      },
      { id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay', clips: [] },
    ],
    audio: [
      { id: 'bgm', file: 'music.mp3', role: 'bgm', from: 0, durationInFrames: 210, gainDb: -10 },
    ],
  })
}

function clip(timeline, id) {
  return timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === id)
}

check('命令目录稳定且覆盖人类基础剪辑操作', () => {
  assert.deepEqual(TIMELINE_COMMANDS, [
    'insert_clip', 'split_clip', 'trim_clip', 'move_clip', 'move_group', 'reorder_main_clip',
    'update_clip', 'replace_clip_asset', 'group_clips', 'ungroup_clips', 'delete_clip', 'delete_group',
    'delete_asset', 'move_track_layer', 'update_track',
  ])
})

check('批量执行按顺序生效，主轨插入会带波纹', () => {
  const source = fixture()
  const result = applyTimelineCommands(source, [
    { op: 'insert_clip', shotId: 'video', role: 'main', startFrame: 30, durationFrames: 15, inOffset: 5 },
    { op: 'split_clip', clipId: 'b', frame: 150 },
  ])
  const main = mainClipsOf(result.timeline)
  assert.equal(main.length, 5)
  assert.deepEqual(main.map((item) => [item.shotId, item.startFrame, item.durationFrames, item.inOffset]), [
    ['scene-a', 0, 30, 0],
    ['video', 30, 15, 5],
    ['scene-a', 45, 60, 30],
    ['scene-b', 105, 45, 0],
    ['scene-b', 150, 75, 45],
  ])
  assert.equal(result.applied.length, 2)
  assert.equal(result.applied[1].clipId, 'b')
  assert.deepEqual(result.warnings, [])
})

check('主轨插入和删除可显式联动后续叠加与音频', () => {
  const source = applyTimelineCommands(fixture(), [
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 120, durationFrames: 20, clipId: 'ripple-overlay' },
  ]).timeline
  const inserted = applyTimelineCommands(source, [
    { op: 'insert_clip', shotId: 'video', role: 'main', startFrame: 30, durationFrames: 15,
      clipId: 'ripple-main', splitRightClipId: 'ripple-main-right', ripple: 'all' },
  ]).timeline
  assert.equal(clip(inserted, 'ripple-overlay').startFrame, 135, '编辑点之后的叠加要一起后移')
  assert.equal(inserted.audio.find((cue) => cue.id === 'bgm').from, 0, '跨越编辑点的背景音乐保持锚定')

  const removed = applyTimelineCommands(inserted, [
    { op: 'delete_clip', clipId: 'ripple-main', ripple: 'all' },
  ]).timeline
  assert.equal(clip(removed, 'ripple-overlay').startFrame, 120, 'ripple 删除要把后续叠加收回')
  assert.throws(() => applyTimelineCommands(fixture(), [
    { op: 'insert_clip', shotId: 'still', role: 'main', ripple: 'bad' },
  ]), /ripple 只能是/)
})

check('轨道锁定阻止直接编辑，解锁后恢复且状态可读', () => {
  const locked = applyTimelineCommands(fixture(), [
    { op: 'update_track', trackId: 'main', patch: { locked: true } },
  ]).timeline
  assert.equal(locked.tracks[0].locked, true)
  assert.equal(summarizeTimeline(locked).tracks[0].locked, true)
  for (const operation of [
    { op: 'insert_clip', shotId: 'still', role: 'main', startFrame: 30, durationFrames: 10 },
    { op: 'split_clip', clipId: 'a', frame: 30 },
    { op: 'trim_clip', clipId: 'a', edge: 'right', frame: 60 },
    { op: 'reorder_main_clip', clipId: 'b', toIndex: 0 },
    { op: 'update_clip', clipId: 'a', patch: { opacity: 0.5 } },
    { op: 'replace_clip_asset', clipId: 'a', shotId: 'video' },
    { op: 'delete_clip', clipId: 'a' },
  ]) {
    assert.throws(() => applyTimelineCommands(locked, [operation]), /已锁定/, operation.op + ' 必须尊重轨道锁定')
  }

  const unlocked = applyTimelineCommands(locked, [
    { op: 'update_track', trackId: 'main', patch: { locked: false } },
    { op: 'split_clip', clipId: 'a', frame: 30 },
  ]).timeline
  assert.equal(unlocked.tracks[0].locked, false)
  assert.equal(mainClipsOf(unlocked).length, 3)
})

check('ripple 不会绕过锁定叠加轨，锁定轨道也不接收自动落点', () => {
  const withOverlay = applyTimelineCommands(fixture(), [
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 120, durationFrames: 20, clipId: 'locked-overlay' },
    { op: 'update_track', trackId: 'overlay-1', patch: { locked: true } },
  ]).timeline
  assert.throws(() => applyTimelineCommands(withOverlay, [
    { op: 'insert_clip', shotId: 'video', role: 'main', startFrame: 30, durationFrames: 15, ripple: 'all' },
  ]), /主轨插入联动.*锁定|已锁定.*主轨插入联动/)
  assert.throws(() => applyTimelineCommands(withOverlay, [
    { op: 'delete_clip', clipId: 'a', ripple: 'all' },
  ]), /主轨删除联动.*锁定|已锁定.*主轨删除联动/)

  const noRipple = applyTimelineCommands(withOverlay, [
    { op: 'insert_clip', shotId: 'video', role: 'main', startFrame: 30, durationFrames: 15, ripple: 'none' },
  ]).timeline
  assert.equal(clip(noRipple, 'locked-overlay').startFrame, 120, '不联动的插入不应触碰锁定轨')

  const autoPlaced = applyTimelineCommands(withOverlay, [
    { op: 'insert_clip', shotId: 'video', role: 'overlay', startFrame: 0, durationFrames: 20, clipId: 'auto-unlocked' },
  ]).timeline
  assert.equal(overlayTracksOf(autoPlaced).length, 2, '锁定轨不被自动落点修改，应新建轨道')
  assert.equal(clip(autoPlaced, 'locked-overlay').startFrame, 120)
})

check('锁定片段不能编组、解组、整体移动或分组删除', () => {
  const grouped = applyTimelineCommands(fixture(), [
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 20, durationFrames: 20, clipId: 'lock-group-a' },
    { op: 'insert_clip', shotId: 'video', role: 'overlay', startFrame: 20, durationFrames: 20, clipId: 'lock-group-b' },
    { op: 'group_clips', clipIds: ['lock-group-a', 'lock-group-b'], groupId: 'lock-group' },
  ]).timeline
  const trackA = grouped.tracks.find((track) => track.clips.some((item) => item.id === 'lock-group-a'))
  const locked = applyTimelineCommands(grouped, [
    { op: 'update_track', trackId: trackA.id, patch: { locked: true } },
  ]).timeline
  for (const operation of [
    { op: 'ungroup_clips', groupId: 'lock-group' },
    { op: 'move_group', groupId: 'lock-group', anchorClipId: 'lock-group-a', startFrame: 30 },
    { op: 'delete_group', groupId: 'lock-group' },
  ]) {
    assert.throws(() => applyTimelineCommands(locked, [operation]), /已锁定/, operation.op + ' 必须尊重锁定成员')
  }
})

check('片段可编组、解组、整体平移和分组删除', () => {
  const withOverlays = applyTimelineCommands(fixture(), [
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 20, durationFrames: 20, clipId: 'group-a' },
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 120, durationFrames: 20, clipId: 'group-block' },
    { op: 'insert_clip', shotId: 'video', role: 'overlay', startFrame: 120, durationFrames: 20, clipId: 'group-b', newTrackId: 'overlay-2' },
  ]).timeline
  const grouped = applyTimelineCommands(withOverlays, [
    { op: 'group_clips', clipIds: ['group-a', 'group-b'], groupId: 'group-test' },
  ]).timeline
  assert.equal(clip(grouped, 'group-a').groupId, 'group-test')
  assert.equal(clip(grouped, 'group-b').groupId, 'group-test')
  assert.deepEqual(summarizeTimeline(grouped).groups, [{
    id: 'group-test', clipIds: ['group-a', 'group-b'], trackIds: ['overlay-1', 'overlay-2'],
    startFrame: 20, endFrame: 140, hasMain: false,
  }])
  const moved = applyTimelineCommands(grouped, [
    { op: 'move_group', groupId: 'group-test', anchorClipId: 'group-a', startFrame: 30 },
  ]).timeline
  assert.deepEqual([clip(moved, 'group-a').startFrame, clip(moved, 'group-b').startFrame], [30, 130])
  const ungrouped = applyTimelineCommands(moved, [
    { op: 'ungroup_clips', groupId: 'group-test' },
  ]).timeline
  assert.equal([...ungrouped.tracks.flatMap((track) => track.clips)].some((item) => item.groupId), false)
  const deleted = applyTimelineCommands(ungrouped, [
    { op: 'group_clips', clipIds: ['b', 'group-a'], groupId: 'group-delete' },
    { op: 'delete_group', groupId: 'group-delete', ripple: 'all' },
  ]).timeline
  assert.ok(!clip(deleted, 'b') && !clip(deleted, 'group-a'))
  assert.equal(deleted.durationInFrames, 90)
  assert.throws(() => applyTimelineCommands(withOverlays, [
    { op: 'group_clips', clipIds: ['group-a'], groupId: 'too-small' },
  ]), /至少需要 2 个片段/)
  assert.throws(() => applyTimelineCommands(withOverlays, [
    { op: 'move_group', groupId: 'missing', anchorClipId: 'group-a', startFrame: 0 },
  ]), /找不到片段分组/)
})

check('叠加片段可插入、修改变换与透明度、替换源并移动', () => {
  const source = fixture()
  const result = applyTimelineCommands(source, [
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 20, durationFrames: 45, opacity: 0.8 },
  ])
  const overlay = overlayTracksOf(result.timeline)[0].clips[0]
  const changed = applyTimelineCommands(result.timeline, [
    { op: 'update_clip', clipId: overlay.id, patch: { opacity: 0.4, transform: { x: 20, y: -10, scale: 1.2, rotation: 8, fit: 'cover' } } },
    { op: 'replace_clip_asset', clipId: overlay.id, shotId: 'video' },
    { op: 'move_clip', clipId: overlay.id, startFrame: 60 },
  ])
  const moved = clip(changed.timeline, overlay.id)
  assert.equal(moved.startFrame, 60)
  assert.equal(moved.shotId, 'video')
  assert.equal(moved.durationFrames, 45)
  assert.equal(moved.opacity, 0.4)
  assert.deepEqual(moved.transform, { x: 20, y: -10, scale: 1.2, rotation: 8, fit: 'cover' })
})

check('update_clip 的 transform 是局部合并，不重置未提供的字段', () => {
  const source = fixture()
  const inserted = applyTimelineCommands(source, [
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 20, durationFrames: 45 },
  ]).timeline
  const overlay = overlayTracksOf(inserted)[0].clips[0]
  const result = applyTimelineCommands(inserted, [
    { op: 'update_clip', clipId: overlay.id, patch: { transform: { x: 20, scale: 1.4, fit: 'cover' } } },
    { op: 'update_clip', clipId: overlay.id, patch: { transform: { y: -12 } } },
  ])
  assert.deepEqual(clip(result.timeline, overlay.id).transform, {
    x: 20, y: -12, scale: 1.4, rotation: 0, fit: 'cover',
  })
})

check('插入、分割和碰撞换轨可使用调用方提供的稳定 ID', () => {
  const source = fixture()
  const result = applyTimelineCommands(source, [
    { op: 'insert_clip', shotId: 'still', role: 'main', startFrame: 30, durationFrames: 15,
      clipId: 'stable-main', splitRightClipId: 'stable-main-right' },
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 0, durationFrames: 20, clipId: 'stable-overlay-1' },
    { op: 'insert_clip', shotId: 'video', role: 'overlay', startFrame: 0, durationFrames: 20,
      clipId: 'stable-overlay-2', newTrackId: 'overlay-stable' },
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 5, durationFrames: 10,
      clipId: 'stable-overlay-3', newTrackId: 'overlay-collision' },
    { op: 'move_clip', clipId: 'stable-overlay-3', startFrame: 0, newTrackId: 'overlay-moved' },
    { op: 'insert_clip', shotId: 'video', role: 'overlay', startFrame: 40, durationFrames: 10,
      clipId: 'stable-overlay-4' },
    { op: 'move_clip', clipId: 'stable-overlay-4', startFrame: 0, newTrackId: 'overlay-moved' },
    { op: 'split_clip', clipId: 'b', frame: 150, rightClipId: 'stable-b-right' },
  ]).timeline
  const ids = result.tracks.flatMap((track) => track.clips.map((item) => item.id))
  for (const id of ['stable-main', 'stable-main-right', 'stable-overlay-1', 'stable-overlay-2',
    'stable-overlay-3', 'stable-overlay-4', 'stable-b-right']) assert.ok(ids.includes(id), '缺少稳定片段 ID ' + id)
  assert.deepEqual(overlayTracksOf(result).map((track) => track.id),
    ['overlay-1', 'overlay-stable', 'overlay-collision', 'overlay-moved'])
  assert.equal(clip(result, 'stable-overlay-3').startFrame, 0)
  const movedTrack = result.tracks.find((track) => track.clips.some((item) => item.id === 'stable-overlay-4'))
  assert.equal(movedTrack.id, 'overlay-moved', '碰撞换轨要采用调用方预留的轨道 ID')
})

check('操作别名不改变语义', () => {
  const source = fixture()
  const inserted = applyTimelineCommands(source, [
    { op: 'add_clip', shotId: 'still', role: 'overlay', startFrame: 10, durationFrames: 20 },
  ]).timeline
  const overlayId = overlayTracksOf(inserted)[0].clips[0].id
  const result = applyTimelineCommands(inserted, [
    { op: 'replace_clip_source', clipId: overlayId, shotId: 'video' },
  ]).timeline
  assert.equal(result.tracks[1].clips[0].shotId, 'video')
})

check('失败批次不修改原时间线，不留下半成品', () => {
  const source = fixture()
  const before = JSON.stringify(source)
  assert.throws(() => applyTimelineCommands(source, [
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 0, durationFrames: 12 },
    { op: 'split_clip', clipId: 'missing', frame: 4 },
  ]), /找不到片段/)
  assert.equal(JSON.stringify(source), before)
})

check('未知命令、空命令、非法字段与非法操作数都会明确报错', () => {
  const source = fixture()
  assert.throws(() => applyTimelineCommands(source, []), /非空数组/)
  assert.throws(() => applyTimelineCommands(source, [{ op: 'teleport_clip' }]), /不支持 op/)
  assert.throws(() => applyTimelineCommands(source, [{ op: 'update_clip', clipId: 'a', patch: { speed: 2 } }]), /不支持字段/)
  assert.throws(() => applyTimelineCommands(source, [{ op: 'update_clip', clipId: 'a', patch: {} }]), /不能为空/)
  assert.throws(() => applyTimelineCommands(source, [{ op: 'delete_clip', clipId: 'missing' }]), /找不到片段/)
  assert.throws(() => applyTimelineCommands(source, [{ op: 'trim_clip', clipId: 'a', edge: 'middle', frame: 10 }]), /left 或 right/)
  assert.throws(() => applyTimelineCommands(source, [{ op: 'move_track_layer', trackId: 'overlay-1', direction: 2 }]), /1 或 -1/)
  assert.throws(() => applyTimelineCommands(source, [{ op: 'update_track', trackId: 'missing', patch: { locked: true } }]), /找不到轨道/)
  assert.throws(() => applyTimelineCommands(source, [{ op: 'update_track', trackId: 'main', patch: { locked: 'yes' } }]), /布尔值/)
  assert.throws(() => applyTimelineCommands(source, [{ op: 'update_track', trackId: 'main', patch: { name: 'x' } }]), /不支持字段/)
  assert.throws(() => applyTimelineCommands(source, Array.from({ length: 201 }, () => ({ op: 'delete_clip', clipId: 'missing' }))), /最多执行 200/)
})

check('主轨只能重排，叠加轨才能自由移动', () => {
  const source = fixture()
  assert.throws(() => applyTimelineCommands(source, [{ op: 'move_clip', clipId: 'a', startFrame: 30 }]), /主镜头轨请用重排/)
  const reordered = applyTimelineCommands(source, [{ op: 'reorder_main_clip', clipId: 'b', toIndex: 0 }]).timeline
  assert.deepEqual(mainClipsOf(reordered).map((item) => [item.id, item.startFrame, item.durationFrames]), [
    ['b', 0, 120], ['a', 120, 90],
  ])
})

check('删除未引用素材成功，删除在用素材失败', () => {
  const source = fixture()
  const removed = applyTimelineCommands(source, [{ op: 'delete_asset', sourceId: 'unused' }]).timeline
  assert.ok(!removed.shots.some((item) => item.id === 'unused'))
  assert.throws(() => applyTimelineCommands(source, [{ op: 'delete_asset', sourceId: 'scene-a' }]), /时间轴/)
})

check('叠加轨层级操作只交换轨道顺序', () => {
  let timeline = fixture()
  timeline = applyTimelineCommands(timeline, [
    { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 0, durationFrames: 20 },
    { op: 'insert_clip', shotId: 'video', role: 'overlay', startFrame: 0, durationFrames: 20 },
  ]).timeline
  const before = overlayTracksOf(timeline).map((track) => track.id)
  const moved = applyTimelineCommands(timeline, [{ op: 'move_track_layer', trackId: before[0], direction: 1 }]).timeline
  assert.deepEqual(overlayTracksOf(moved).map((track) => track.id), [before[1], before[0]])
})

check('结构校验能定位视频超长、断引用与字幕问题', () => {
  const broken = fixture()
  broken.shots.push({ id: 'video-2', recipeId: 'video', kind: 'video', file: 'short.mp4', sourceDurationFrames: 30 })
  broken.tracks.push({
    id: 'overlay-2', name: '画面叠加 2', kind: 'video', role: 'overlay',
    clips: [{ id: 'long-video', shotId: 'video-2', startFrame: 190, durationFrames: 60, inOffset: 0 }],
  })
  broken.durationInFrames = 270
  broken.subtitles = [
    { startFrame: 0, endFrame: 30, text: '第一句' },
    { startFrame: 20, endFrame: 50, text: '第二句' },
  ]
  broken.audio[0].from = 200
  const result = validateProjectTimeline(broken)
  assert.ok(result.errors.some((item) => item.code === 'video_clip_too_long'))
  assert.ok(result.warnings.some((item) => item.code === 'subtitle_overlap'))
  assert.ok(result.warnings.some((item) => item.code === 'audio_out_of_range'))
  const missing = structuredClone(broken)
  missing.tracks[0].clips[1].shotId = 'missing'
  assert.equal(validateProjectTimeline(missing).errors[0].code, 'invalid_timeline')
})

check('轻量视图只返回 AI 编辑需要的标识与时间，不含场景源码', () => {
  const summary = summarizeTimeline(fixture())
  assert.equal(summary.trackCount, 2)
  assert.equal(summary.clipCount, 2)
  assert.equal(summary.sourceCount, 5)
  assert.equal(summary.durationSeconds, 7)
  assert.equal(summary.tracks[0].clips[0].id, 'a')
  assert.equal(summary.tracks[0].clips[0].endFrame, 90)
  assert.equal(JSON.stringify(summary).includes('export default'), false)
})

check('写盘数据去掉 revision 等派生字段', () => {
  const data = commandTimelineData({ ...fixture(), revision: 'stale' })
  assert.equal(data.revision, undefined)
  assert.equal(typeof timelineRevision(data), 'string')
})

check('工作台 UI 通过同一命令层修改时间线，不直接调用底层片段操作', () => {
  const runtime = readFileSync('src/motion/workbench-runtime.jsx', 'utf8')
  assert.match(runtime, /import \* as COMMANDS from '\.\/commands\.gen\.js'/)
  assert.match(runtime, /COMMANDS\.applyTimelineCommands/)
  assert.match(runtime, /op: 'update_track'/)
  assert.match(runtime, /wb-track-lock/)
  assert.match(runtime, /selectionLocked/)
  assert.match(runtime, /track\.locked === true/)
  for (const name of [
    'addClipAtPlayhead', 'splitClipAt', 'trimClipAt', 'moveClipAt', 'reorderMainClip',
    'updateClipAt', 'replaceClipSource', 'removeClip', 'moveOverlayTrackLayer',
  ]) {
    assert.equal(runtime.includes('OPS.' + name), false, name + ' 不应绕过 commands.js')
  }
})

console.log('Motion command checks passed: ' + passed)
