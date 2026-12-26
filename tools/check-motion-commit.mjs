// 统一时间线提交边界：锁、revision、结构校验、原子写和副作用顺序。
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { normalizeTimeline, timelineRevision } from '../src/motion/timeline.js'
import { readTimeline, writeTimeline } from '../src/motion/project.js'
import { commitTimeline } from '../src/motion/timeline-commit.js'

const root = mkdtempSync(join(tmpdir(), 'drawai-motion-commit-'))
const timelineFile = join(root, 'timeline.json')

function fixture() {
  return normalizeTimeline({
    version: 2,
    width: 1280,
    height: 720,
    fps: 30,
    durationInFrames: 120,
    shots: [
      { id: 'scene-a', recipeId: 'scene', file: 'scene-0.tsx', sourceDurationFrames: 120 },
      { id: 'still', recipeId: 'image', kind: 'image', file: 'still.svg', sourceDurationFrames: 1 },
    ],
    tracks: [
      {
        id: 'main', name: '主镜头', kind: 'video', role: 'main',
        clips: [{ id: 'main-a', shotId: 'scene-a', startFrame: 0, durationFrames: 120, inOffset: 0, opacity: 1 }],
      },
      { id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay', clips: [] },
    ],
    audio: [],
  })
}

function seed() {
  const timeline = writeTimeline(root, fixture())
  return { timeline, revision: timelineRevision(timeline), bytes: readFileSync(timelineFile) }
}

function ids(timeline) {
  return timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id))
}

function sourceFiles(dir) {
  const rows = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) rows.push(...sourceFiles(file))
    else if (/\.(?:js|jsx|mjs)$/.test(entry.name)) rows.push(file)
  }
  return rows
}

let passed = 0
async function check(name, fn) {
  try {
    await fn()
    passed += 1
    console.log('PASS ' + name)
  } catch (error) {
    console.error('FAIL ' + name)
    throw error
  }
}

try {
  await check('revision 冲突返回统一结果且不写盘', async () => {
    const { revision, bytes } = seed()
    const result = await commitTimeline(root, {
      baseRevision: 'stale-revision',
      operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.4 } }],
    })
    assert.equal(result.conflict, true)
    assert.equal(result.previousRevision, revision)
    assert.equal(result.revision, revision)
    assert.ok(readFileSync(timelineFile).equals(bytes))
  })

  await check('requireBase 缺失时拒绝，已给 base 时正常执行', async () => {
    const { revision, bytes } = seed()
    await assert.rejects(commitTimeline(root, {
      requireBase: true,
      mutate: (current) => current,
    }), (error) => error.code === 'base_revision_required')
    assert.ok(readFileSync(timelineFile).equals(bytes))

    const result = await commitTimeline(root, {
      baseRevision: revision,
      requireBase: true,
      operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.7 } }],
    })
    assert.equal(result.conflict, false)
    assert.notEqual(result.revision, revision)
    assert.equal(readTimeline(root).tracks[0].clips[0].opacity, 0.7)
  })

  await check('dryRun 只校验并返回结果，不写盘也不推进 revision', async () => {
    const { revision, bytes } = seed()
    const result = await commitTimeline(root, {
      baseRevision: revision,
      dryRun: true,
      operations: [{ op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 10, durationFrames: 20 }],
    })
    assert.equal(result.conflict, false)
    assert.equal(result.dryRun, true)
    assert.equal(result.applied.length, 1)
    assert.notEqual(result.revision, revision)
    assert.ok(readFileSync(timelineFile).equals(bytes))
    assert.equal(timelineRevision(readTimeline(root)), revision)
  })

  await check('命令批次中途失败时整批不写', async () => {
    const { bytes } = seed()
    await assert.rejects(commitTimeline(root, {
      operations: [
        { op: 'insert_clip', shotId: 'still', role: 'overlay', startFrame: 0, durationFrames: 12 },
        { op: 'split_clip', clipId: 'missing', frame: 4 },
      ],
    }), /找不到片段/)
    assert.ok(readFileSync(timelineFile).equals(bytes))
  })

  await check('非法整份时间线被结构校验拒绝，失败后不执行副作用', async () => {
    const { revision, bytes } = seed()
    const broken = structuredClone(fixture())
    broken.tracks[0].clips[0].shotId = 'missing-source'
    let afterCommit = 0
    await assert.rejects(commitTimeline(root, {
      baseRevision: revision,
      timeline: broken,
      afterCommit() { afterCommit += 1 },
    }), (error) => error.code === 'invalid_timeline')
    assert.equal(afterCommit, 0)
    assert.ok(readFileSync(timelineFile).equals(bytes))
  })

  await check('试运行与写入共用音轨默认值和版本，拒绝丢失素材的请求', async () => {
    const { revision, bytes } = seed()
    const timeline = fixture()
    timeline.audio = [{ id: 'tone', file: 'tone.wav', from: 110, durationInFrames: 40, role: 'bgm' }]
    const options = { baseRevision: revision, timeline }
    const draft = await commitTimeline(root, { ...options, dryRun: true })
    assert.equal(draft.timeline.audio[0].durationInFrames, 10)
    assert.equal(draft.timeline.audio[0].duck, true)
    assert.ok(readFileSync(timelineFile).equals(bytes))
    const saved = await commitTimeline(root, { ...options, reviewedRevision: draft.revision })
    assert.equal(draft.revision, saved.revision)
    assert.equal(saved.revision, timelineRevision(readTimeline(root)))
    assert.equal(timeline.audio[0].durationInFrames, 40)
    const before = readFileSync(timelineFile)
    timeline.audio[0].file = ''
    await assert.rejects(commitTimeline(root, { timeline }), { code: 'invalid_timeline' })
    assert.deepEqual(readFileSync(timelineFile), before)
  })

  await check('afterCommit 只在成功写盘后执行，并拿到新 revision', async () => {
    const { revision } = seed()
    let context = null
    const result = await commitTimeline(root, {
      baseRevision: revision,
      mutate: (current) => {
        current.tracks[0].clips[0].opacity = 0.55
        return current
      },
      afterCommit(saved, committed) {
        context = committed
        assert.equal(timelineRevision(saved), committed.revision)
      },
    })
    assert.equal(result.conflict, false)
    assert.equal(context.revision, result.revision)
    assert.equal(context.previousRevision, revision)
    assert.equal(readTimeline(root).tracks[0].clips[0].opacity, 0.55)
  })

  await check('无 baseRevision 的并发提交按文档锁串行，不丢第二次修改', async () => {
    seed()
    const results = await Promise.all([
      commitTimeline(root, { operations: [{ op: 'insert_clip', shotId: 'still', role: 'overlay',
        startFrame: 10, durationFrames: 10, clipId: 'concurrent-a' }] }),
      commitTimeline(root, { operations: [{ op: 'insert_clip', shotId: 'still', role: 'overlay',
        startFrame: 40, durationFrames: 10, clipId: 'concurrent-b' }] }),
    ])
    assert.equal(results.every((result) => result.conflict === false), true)
    const finalIds = ids(readTimeline(root))
    assert.ok(finalIds.includes('concurrent-a'))
    assert.ok(finalIds.includes('concurrent-b'))
  })

  await check('相同 baseRevision 的并发提交只有一个成功，另一个不覆盖', async () => {
    const { revision } = seed()
    const results = await Promise.all([
      commitTimeline(root, { baseRevision: revision,
        operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.2 } }] }),
      commitTimeline(root, { baseRevision: revision,
        operations: [{ op: 'update_clip', clipId: 'main-a', patch: { opacity: 0.8 } }] }),
    ])
    assert.equal(results.filter((result) => result.conflict === false).length, 1)
    assert.equal(results.filter((result) => result.conflict === true).length, 1)
  })

  await check('createIfMissing 只初始化一次，已有工程不会被覆盖', async () => {
    const dir = join(root, 'create-once')
    mkdirSync(dir)
    const first = await commitTimeline(dir, { createIfMissing: true, timeline: fixture() })
    assert.equal(first.created, true)
    const bytes = readFileSync(join(dir, 'timeline.json'))
    const changed = fixture()
    changed.width = 320
    const second = await commitTimeline(dir, { createIfMissing: true, timeline: changed })
    assert.equal(second.created, false)
    assert.equal(second.timeline.width, 1280)
    assert.ok(readFileSync(join(dir, 'timeline.json')).equals(bytes))
  })

  await check('保存后重开保留素材、片段、分组与音轨', async () => {
    const dir = join(root, 'roundtrip')
    mkdirSync(join(dir, 'assets'), { recursive: true })
    writeFileSync(join(dir, 'scene-a.tsx'), 'export default function Scene(){return null}\n')
    writeFileSync(join(dir, 'assets', 'still.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n')
    writeFileSync(join(dir, 'assets', 'tone.wav'), 'RIFF-test-audio')
    const timeline = normalizeTimeline({
      version: 2,
      width: 1280,
      height: 720,
      fps: 30,
      durationInFrames: 120,
      shots: [
        { id: 'scene-a', recipeId: 'scene', name: '程序化场景', file: 'scene-a.tsx',
          sourceDurationFrames: 120, startFrame: 0, durationFrames: 60 },
        { id: 'still', recipeId: 'image', kind: 'image', name: '静态图片',
          file: 'assets/still.svg', sourceDurationFrames: 1 },
      ],
      tracks: [
        {
          id: 'main', name: '主镜头', kind: 'video', role: 'main',
          clips: [{ id: 'main-a', shotId: 'scene-a', startFrame: 0, durationFrames: 60, inOffset: 10,
            opacity: 0.8, groupId: 'group-roundtrip' }],
        },
        {
          id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay',
          clips: [{ id: 'overlay-a', shotId: 'still', startFrame: 20, durationFrames: 20, inOffset: 0,
            opacity: 1, groupId: 'group-roundtrip' }],
        },
      ],
      audio: [{
        id: 'tone', file: 'assets/tone.wav', role: 'bgm', from: 0, durationInFrames: 120,
        gainDb: -10, fadeIn: 0, fadeOut: 0, trimStart: 0, loop: false, duck: true,
      }],
    })
    const committed = await commitTimeline(dir, { createIfMissing: true, timeline })
    assert.equal(committed.created, true)
    const reopened = readTimeline(dir)
    const sources = new Map(reopened.shots.map((source) => [source.id, source]))
    assert.equal(sources.get('scene-a').name, '程序化场景')
    assert.equal(sources.get('still').file, 'assets/still.svg')
    assert.equal(reopened.tracks[0].clips[0].inOffset, 10)
    assert.equal(reopened.tracks[0].clips[0].groupId, 'group-roundtrip')
    assert.equal(reopened.tracks[1].clips[0].groupId, 'group-roundtrip')
    assert.deepEqual(reopened.audio.map((cue) => [cue.id, cue.file, cue.role, cue.from, cue.durationInFrames]),
      [['tone', 'assets/tone.wav', 'bgm', 0, 120]])
    assert.equal(reopened.audio[0].duck, true)
    assert.equal(timelineRevision(reopened), committed.revision)
    assert.equal(readFileSync(join(dir, 'assets', 'still.svg'), 'utf8'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n')
  })

  await check('产品源码只有统一提交器可以写时间线', async () => {
    const src = join(process.cwd(), 'src')
    const allowed = new Set([
      join(src, 'motion', 'timeline-commit.js'),
      join(src, 'motion', 'timeline-store.js'),
    ])
    const direct = sourceFiles(src)
      .filter((file) => !allowed.has(file))
      .filter((file) => /\bwrite(?:Prepared)?Timeline\s*\(/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(process.cwd(), file))
    assert.deepEqual(direct, [], '这些文件绕过了 commitTimeline：' + direct.join('、'))
  })

  console.log('Motion commit checks passed: ' + passed)
} finally {
  rmSync(root, { recursive: true, force: true })
}
