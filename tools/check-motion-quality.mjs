// S5 质量闭环回归：确定性校验、帧检归并、稳定定位、局部修复和修复轮次上限。

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { apply } from '../lib/index.js'
import { buildCanvas } from '../src/canvas-format.js'
import { canvasProjectDir } from '../src/motion/canvas-project.js'
import { applyTimelineCommands } from '../src/motion/commands.js'
import { diffTimelines, queryTimeline } from '../src/motion/operation-loop.js'
import {
  auditTimelineQuality,
  qualityMarkdownPath,
  qualityReportPath,
  readQualityReport,
  recordQualityAudit,
} from '../src/motion/quality.js'

let passed = 0
const check = (name, fn) => { fn(); passed++; console.log('PASS ' + name) }
const root = mkdtempSync(join(tmpdir(), 'drawai-motion-quality-'))
const diagnosticDir = join(root, 'diagnostic-project')
const repairDir = join(root, 'repair-project')
const loopDir = join(root, 'loop-project')
for (const dir of [diagnosticDir, repairDir, loopDir]) {
  mkdirSync(join(dir, 'assets'), { recursive: true })
  writeFileSync(join(dir, 'scene-a.tsx'), 'export default () => null\n', 'utf8')
  writeFileSync(join(dir, 'assets', 'chart.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><g id="bar-a"/></svg>\n', 'utf8')
}

function diagnosticTimeline() {
  return {
    version: 2,
    width: 1280,
    height: 720,
    fps: 30,
    durationInFrames: 300,
    shots: [
      { id: 'scene-a', name: '开场', recipeId: 'scene', file: 'scene-a.tsx', sourceDurationFrames: 180 },
      {
        id: 'chart', name: '图表', recipeId: 'image', kind: 'image', file: 'chart.svg', sourceDurationFrames: 1,
        elements: [
          { id: 'bar-a', type: 'group', label: 'A 柱' },
          { id: 'bar-b', type: 'group', label: 'B 柱' },
        ],
      },
      { id: 'missing', name: '缺失图片', recipeId: 'image', kind: 'image', file: 'missing.png', sourceDurationFrames: 1 },
    ],
    tracks: [
      {
        id: 'main', name: '主镜头', kind: 'video', role: 'main', locked: false,
        clips: [
          {
            id: 'clip-a', shotId: 'scene-a', startFrame: 0, durationFrames: 180, inOffset: 0, opacity: 1,
            sceneId: 'scene-a',
            keyframes: [
              { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
              { frame: 30, property: 'opacity', value: 1, easing: 'easeOut' },
            ],
          },
          {
            id: 'clip-b', shotId: 'chart', startFrame: 180, durationFrames: 120, inOffset: 0, opacity: 1,
            sceneId: 'missing-scene',
            elementKeyframes: {
              'bar-a': [
                { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
                { frame: 20, property: 'opacity', value: 1, easing: 'easeOut' },
              ],
              ghost: [{ frame: 10, property: 'opacity', value: 1, easing: 'linear' }],
            },
          },
        ],
      },
      { id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay', locked: false, clips: [] },
    ],
    audio: [{ id: 'voice-a', file: 'voice.wav', role: 'voice', from: 0, durationInFrames: 180, gainDb: 0 }],
    subtitles: [
      { id: 'cap-1', startFrame: 10, endFrame: 50, text: '第一句', shot: 'scene-a', sceneId: 'scene-a', audioCueId: 'voice-a' },
      { id: 'cap-2', startFrame: 40, endFrame: 70, text: '', shot: 'scene-a' },
      { id: 'cap-3', startFrame: 80, endFrame: 100, text: '第三句', shot: 'scene-a' },
      {
        id: 'cap-4', startFrame: 250, endFrame: 400, text: '越界引用',
        shot: 'missing-shot', sceneId: 'missing-scene', audioCueId: 'missing-voice',
      },
    ],
    scenes: [
      { id: 'scene-a', name: '开场', startFrame: 0, endFrame: 180, clipIds: ['clip-a'] },
      { id: 'scene-empty', name: '空镜头', startFrame: 200, endFrame: 240, clipIds: [] },
    ],
  }
}

function repairTimeline() {
  const timeline = diagnosticTimeline()
  timeline.shots = timeline.shots.filter((shot) => shot.id !== 'missing')
  const clip = timeline.tracks[0].clips.find((item) => item.id === 'clip-b')
  delete clip.elementKeyframes.ghost
  return timeline
}

const frameReport = {
  generatedAt: '2026-11-28T00:00:00.000Z',
  verdict: 'warn',
  timelineRevision: 'rev-1',
  checks: [
    { level: 'fail', id: 'black', message: '纯黑段 1.5s–2.0s（0.5s）', detail: 'scene-a' },
    { level: 'warn', id: 'energy', message: '第 1 镜 scene-a 整镜动能量偏低', detail: 'scene-a' },
    { level: 'warn', id: 'margin-left', message: 'left 侧安全区有内容 1 段，最长起于 4.0s', detail: [{ from: 4, to: 4.5 }] },
    { level: 'warn', id: 'audio-peak', message: '真峰值 -0.05 dBFS，已贴顶' },
    { level: 'fail', id: 'font', message: '场景声明了 1 个没注册的字体', detail: ['scene-a.tsx'] },
    { level: 'pass', id: 'frames', message: '帧数一致' },
  ],
}

const diagnostic = diagnosticTimeline()
const report = auditTimelineQuality(diagnostic, {
  projectDir: diagnosticDir,
  revision: 'rev-1',
  frameReport,
  frameFile: join(diagnosticDir, 'film.mp4'),
})
const issues = new Map(report.issues.map((issue) => [issue.code, issue]))

check('确定性错误定位到片段、Scene、字幕和素材', () => {
  assert.equal(report.verdict, 'fail')
  assert.equal(issues.get('missing_clip_scene').clipId, 'clip-b')
  assert.equal(issues.get('missing_clip_element').elementId, 'ghost')
  assert.equal(issues.get('missing_clip_element').clipId, 'clip-b')
  assert.equal(issues.get('empty_subtitle').objectId, 'cap-2')
  assert.equal(issues.get('subtitle_overlap').objectId, 'cap-2')
  assert.equal(issues.get('invalid_subtitle').objectId, 'cap-4')
  assert.equal(issues.get('subtitle_missing_audio_cue').objectId, 'cap-4')
  assert.equal(issues.get('subtitle_missing_scene').objectId, 'cap-4')
  assert.equal(issues.get('subtitle_missing_shot').objectId, 'cap-4')
  assert.equal(issues.get('scene_without_clips').objectId, 'scene-empty')
  assert.equal(issues.get('source_asset_missing').objectId, 'missing')
  assert.equal(issues.get('audio_asset_missing').objectId, 'voice-a')
})

check('素材文件问题带期望路径和片段范围', () => {
  const missing = issues.get('source_asset_missing')
  assert.equal(missing.clipId, undefined)
  assert.match(missing.evidence.file, /missing\.png$/)
  const audio = issues.get('audio_asset_missing')
  assert.deepEqual(audio.range, { startFrame: 0, endFrame: 180 })
  assert.equal(audio.detector, 'audio')
})

check('帧检问题归并到 clip/scene，并保留范围、证据与置信度', () => {
  const black = issues.get('render_black')
  assert.equal(black.severity, 'warning')
  assert.equal(black.evidence.level, 'fail', '保留历史检查的原始记录')
  assert.equal(issues.get('render_font').severity, 'warning')
  assert.equal(black.clipId, 'clip-a')
  assert.equal(black.sceneId, 'scene-a')
  assert.deepEqual(black.range, { startFrame: 45, endFrame: 60 })
  assert.equal(black.confidence, 0.9)
  const energy = issues.get('render_energy')
  assert.equal(energy.clipId, 'clip-a')
  assert.deepEqual(energy.range, { startFrame: 0, endFrame: 180 })
  const margin = issues.get('render_margin_left')
  assert.equal(margin.clipId, 'clip-a')
  assert.match(margin.recommendation, /安全区/)
  assert.deepEqual(margin.range, { startFrame: 120, endFrame: 135 })
  const peak = issues.get('render_audio_peak')
  assert.equal(peak.detector, 'audio')
  assert.equal(peak.confidence, 0.95)
  assert.equal(issues.has('render_frames'), false, 'pass 帧检不应进入问题清单')
})

check('同一输入重复审计的 issueId 稳定且可去重', () => {
  const again = auditTimelineQuality(diagnostic, {
    projectDir: diagnosticDir,
    revision: 'rev-1',
    frameReport,
    frameFile: join(diagnosticDir, 'film.mp4'),
  })
  assert.deepEqual(again.issues.map((issue) => issue.issueId), report.issues.map((issue) => issue.issueId))
  assert.equal(new Set(report.issues.map((issue) => issue.issueId)).size, report.issues.length)
})

check('旧 revision 的帧检只报 stale，不继续当作有效证据', () => {
  const stale = auditTimelineQuality(diagnostic, {
    projectDir: diagnosticDir,
    revision: 'rev-2',
    frameReport,
  })
  assert.equal(stale.issues.some((issue) => issue.code === 'render_black'), false)
  assert.equal(stale.issues.find((issue) => issue.code === 'render_stale').severity, 'warning')
  assert.equal(stale.analysis.heuristic.frameStale, true)
})

check('无法确认版本的帧检不会计入新工程', () => {
  const legacy = auditTimelineQuality(diagnostic, {
    projectDir: diagnosticDir,
    revision: 'rev-1',
    frameReport: { ...frameReport, timelineRevision: '' },
  })
  assert.equal(legacy.analysis.frameQa, false)
  assert.equal(legacy.issues.some((issue) => issue.code === 'render_black'), false)
  assert.ok(legacy.issues.some((issue) => issue.code === 'render_stale'))
})

check('keyframes 查询同时返回片段级和元素级全局帧', () => {
  const all = queryTimeline(diagnostic, { select: 'keyframes', limit: 50 })
  assert.equal(all.total, 5)
  const element = all.items.find((row) => row.elementId === 'bar-a')
  assert.equal(element.scope, 'element')
  assert.equal(element.clipId, 'clip-b')
  assert.equal(element.globalFrame, 180)
  assert.equal(element.localFrame, 0)
  assert.equal(element.property, 'opacity')
  assert.equal(element.easing, 'linear')
  const range = queryTimeline(diagnostic, {
    select: 'keyframes', range: { startFrame: 185, endFrame: 195 },
  })
  assert.equal(range.total, 1)
  assert.equal(range.items[0].elementId, 'ghost')
  assert.equal(range.items[0].globalFrame, 190)
  assert.equal(queryTimeline(diagnostic, { select: 'keyframes', ids: ['bar-a'] }).total, 2)
  assert.equal(queryTimeline(diagnostic, { select: 'keyframes', ids: ['clip-b'] }).total, 3)
})

check('差异回执包含关键帧变化，而不是只看数量', () => {
  const changed = structuredClone(diagnostic)
  changed.tracks[0].clips[0].keyframes[0].value = 0.25
  const diff = diffTimelines(diagnostic, changed)
  assert.deepEqual(diff.clips.map((row) => row.id), ['clip-a'])
  assert.equal(diff.clips[0].before.keyframes[0].value, 0)
  assert.equal(diff.clips[0].after.keyframes[0].value, 0.25)
})

check('修复只动目标对象，未涉及的片段/字幕/音频保持原样', () => {
  writeFileSync(join(repairDir, 'assets', 'voice.wav'), 'not-a-real-wave-but-present\n', 'utf8')
  const before = repairTimeline()
  const initial = auditTimelineQuality(before, { projectDir: repairDir, revision: 'repair-0' })
  assert.equal(initial.verdict, 'fail')
  const result = applyTimelineCommands(before, [
    { op: 'update_caption', subtitleId: 'cap-2', patch: { text: '补充字幕', startFrame: 52, endFrame: 70 } },
    {
      op: 'update_caption', subtitleId: 'cap-4',
      patch: { startFrame: 260, endFrame: 300, shotId: '', sceneId: '', audioCueId: '' },
    },
    { op: 'update_clip', clipId: 'clip-b', patch: { sceneId: '' } },
    { op: 'delete_scene', sceneId: 'scene-empty' },
  ])
  const after = auditTimelineQuality(result.timeline, { projectDir: repairDir, revision: 'repair-1' })
  assert.equal(after.verdict, 'pass')
  assert.deepEqual(after.issues.map((issue) => issue.code), ['render_not_inspected'])
  const diff = diffTimelines(before, result.timeline)
  assert.deepEqual(diff.clips.map((row) => row.id), ['clip-b'])
  assert.deepEqual(diff.subtitles.map((row) => row.id).sort(), ['cap-2', 'cap-4'])
  assert.deepEqual(diff.scenes.map((row) => row.id), ['scene-empty'])
  assert.equal(diff.assets.length, 0)
  assert.equal(diff.audio.length, 0)
})

check('锁定轨道拒绝修复命令，原时间线不变', () => {
  const locked = {
    version: 2, width: 640, height: 360, fps: 30, durationInFrames: 60,
    shots: [{ id: 'scene-a', recipeId: 'scene', file: 'scene-a.tsx', sourceDurationFrames: 60 }],
    tracks: [{
      id: 'main', name: '主镜头', kind: 'video', role: 'main', locked: true,
      clips: [{ id: 'clip-a', shotId: 'scene-a', startFrame: 0, durationFrames: 60, inOffset: 0, opacity: 1 }],
    }],
    audio: [], subtitles: [], scenes: [],
  }
  const before = JSON.stringify(locked)
  assert.throws(() => applyTimelineCommands(locked, [{
    op: 'set_keyframes', clipId: 'clip-a',
    keyframes: [{ frame: 0, property: 'opacity', value: 0, easing: 'linear' }],
  }]), /锁定/)
  assert.equal(JSON.stringify(locked), before)
})

check('修复轮次按 revision 计数，同 revision 不重复，第三轮耗尽', () => {
  const fail = auditTimelineQuality(diagnostic, { projectDir: diagnosticDir, revision: 'r1' })
  const first = recordQualityAudit(loopDir, fail)
  assert.equal(first.repair.attempts, 1)
  assert.equal(first.repair.status, 'active')
  const repeated = recordQualityAudit(loopDir, { ...fail, revision: 'r1' })
  assert.equal(repeated.repair.attempts, 1)
  const second = recordQualityAudit(loopDir, { ...fail, revision: 'r2' })
  assert.equal(second.repair.attempts, 2)
  const third = recordQualityAudit(loopDir, { ...fail, revision: 'r3' })
  assert.equal(third.repair.attempts, 3)
  assert.equal(third.repair.status, 'exhausted')
  assert.equal(third.repair.exhausted, true)
  assert.equal(third.repair.attemptsRemaining, 0)
  assert.ok(existsSync(qualityReportPath(loopDir)))
  assert.ok(existsSync(qualityMarkdownPath(loopDir)))
  const markdown = readFileSync(qualityMarkdownPath(loopDir), 'utf8')
  assert.match(markdown, /工程质量报告/)
  assert.match(markdown, /exhausted/)
  assert.equal(readQualityReport(loopDir).repair.status, 'exhausted')
  const warning = recordQualityAudit(loopDir, { ...fail, revision: 'r4', verdict: 'warn' })
  assert.equal(warning.repair.status, 'passed')
  assert.equal(warning.repair.exhausted, false)
  assert.equal(recordQualityAudit(loopDir, { ...fail, revision: 'r5' }).repair.attempts, 1)
})

// 宿主工具接线：audit/report、quality/keyframes 查询走真实注册定义。
const assetRoot = join(root, 'runtime-assets')
mkdirSync(join(assetRoot, 'fonts'), { recursive: true })
mkdirSync(join(assetRoot, 'media-library'), { recursive: true })
process.env.DRAWAI_ASSETS_DIR = assetRoot
const canvasPath = join(root, 'quality.drawai')
const canvasText = buildCanvas({
  meta: {}, nodes: [], edges: [], layers: [{ id: '1' }],
}, { format: 'drawai', name: '质量闭环' }).text
writeFileSync(canvasPath, canvasText, 'utf8')
const documentId = JSON.parse(canvasText).id
const routes = []
const tools = []
const session = { header: { cwd: root }, requestHeader: () => ({ config: {} }) }
const ctx = {
  tools: { register(tool) { tools.push(tool); return () => {} } },
  webServer: { register(route) { routes.push(route); return () => {} } },
  fs: {
    resolve: async (path, options) => typeof path === 'object' ? path : { path: resolve(options?.cwd || root, path) },
    processPath: (target) => typeof target === 'string' ? target : target.path,
    contains: (base, target) => {
      const rel = relative(base.path, target.path)
      return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../')
    },
    stat: async (target) => existsSync(target.path) ? { size: readFileSync(target.path).length } : undefined,
    readText: async (target) => readFileSync(target.path, 'utf8'),
    writeText: async (target, text) => writeFileSync(target.path, text),
  },
  sessions: { get: (id) => id === 's' ? session : undefined },
  sandboxPolicy: { resolve: () => ({ mode: 'workspace-write', workspaceRoot: root }) },
  effect(fn) { return fn() },
  get() { return undefined },
}
apply(ctx)
const projectTool = tools.find((tool) => tool.name === 'motion_project')
const qaTool = tools.find((tool) => tool.name === 'motion_qa')
const editTool = tools.find((tool) => tool.name === 'motion_edit')
assert.ok(projectTool && qaTool && editTool)
const exec = { agent: { id: 's' } }
const detailsOf = (result) => JSON.parse(result.details)

const opened = await projectTool.execute({ action: 'open', path: 'quality.drawai' }, exec)
assert.ok(opened)
const projectDir = canvasProjectDir(root, documentId)
mkdirSync(join(projectDir, 'assets'), { recursive: true })
writeFileSync(join(projectDir, 'scene-a.tsx'), 'export default () => null\n', 'utf8')
writeFileSync(join(projectDir, 'assets', 'chart.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><g id="bar-a"/></svg>\n', 'utf8')
writeFileSync(join(projectDir, 'timeline.json'), JSON.stringify(diagnosticTimeline(), null, 2) + '\n', 'utf8')

const auditResult = detailsOf(await qaTool.execute({ action: 'audit', path: 'quality.drawai' }, exec))
check('motion_qa audit 通过宿主工具写报告并返回定位问题', () => {
  assert.equal(auditResult.verdict, 'fail')
  assert.ok(auditResult.issues.some((issue) => issue.clipId === 'clip-b'))
  assert.ok(auditResult.repair.attempts >= 1)
  assert.ok(existsSync(qualityReportPath(projectDir)))
  assert.ok(existsSync(qualityMarkdownPath(projectDir)))
})

const qualityResult = detailsOf(await editTool.execute({
  action: 'query', path: 'quality.drawai', query: { select: 'quality' },
}, exec))
const keyframeResult = detailsOf(await editTool.execute({
  action: 'query', path: 'quality.drawai', query: { select: 'keyframes', limit: 50 },
}, exec))
check('motion_edit query 可读 quality 与 keyframes', () => {
  assert.equal(qualityResult.total, 1)
  assert.equal(qualityResult.items[0].verdict, 'fail')
  assert.equal(keyframeResult.total, 5)
  assert.ok(keyframeResult.items.some((row) => row.elementId === 'bar-a' && row.globalFrame === 180))
})

const reportResult = detailsOf(await qaTool.execute({ action: 'report', path: 'quality.drawai' }, exec))
check('motion_qa report 优先返回质量报告', () => {
  assert.equal(reportResult.verdict, 'fail')
  assert.ok(reportResult.issues.every((issue) => /^qi-/.test(issue.issueId)))
})

console.log('\n' + passed + ' checks passed')
rmSync(root, { recursive: true, force: true })
