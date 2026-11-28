// 统一时间线提交边界：锁、revision、结构校验、原子写和副作用顺序。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

  console.log('Motion commit checks passed: ' + passed)
} finally {
  rmSync(root, { recursive: true, force: true })
}
