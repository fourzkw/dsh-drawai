// 元素重叠检测回归：确定性几何判定、误报抑制、与质量审计的接入。

import assert from 'node:assert/strict'
import { detectElementOverlaps, intersectionArea, OVERLAP_MIN_FRAMES } from '../src/motion/overlap.js'
import { auditTimelineQuality, renderQualityMarkdown } from '../src/motion/quality.js'

let passed = 0
const check = (name, fn) => { fn(); passed++; console.log('PASS ' + name) }

const bounds = (x, y, width, height) => ({ x, y, width, height })
const text = (id, box, extra = {}) => ({ id, type: 'text', label: id, bounds: box, ...extra })
const shape = (id, box, extra = {}) => ({ id, type: 'shape', label: id, bounds: box, ...extra })

function timelineWith(elements, elementKeyframes = {}) {
  return {
    version: 2,
    width: 1280,
    height: 720,
    fps: 30,
    durationInFrames: 120,
    shots: [{
      id: 'chart', name: '图表', recipeId: 'image', kind: 'image', file: 'chart.svg',
      sourceDurationFrames: 120, elements,
    }],
    tracks: [{
      id: 'main', name: '主镜头', kind: 'video', role: 'main', locked: false,
      clips: [{
        id: 'clip-a', shotId: 'chart', startFrame: 30, durationFrames: 120,
        inOffset: 0, opacity: 1, elementKeyframes,
      }],
    }, { id: 'overlay-1', name: '画面叠加', kind: 'video', role: 'overlay', locked: false, clips: [] }],
    scenes: [],
    audio: [],
    subtitles: [],
  }
}

check('矩形交集面积：轴对齐重叠', () => {
  const a = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 0, y: 40 }]
  const b = [{ x: 60, y: 0 }, { x: 160, y: 0 }, { x: 160, y: 40 }, { x: 60, y: 40 }]
  assert.equal(intersectionArea(a, b), 1600)
})

check('矩形交集面积：旋转 90° 仍可算', () => {
  const a = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]
  const rotated = [{ x: 50, y: 0 }, { x: 100, y: 50 }, { x: 50, y: 100 }, { x: 0, y: 50 }]
  assert.equal(Math.round(intersectionArea(a, rotated)), 5000)
})

check('文字压文字：报 element_overlap_text / error，range 是全局帧', () => {
  const issues = detectElementOverlaps(timelineWith([
    text('title', bounds(0, 0, 100, 40)),
    text('label', bounds(60, 0, 100, 40)),
  ]))
  assert.equal(issues.length, 1)
  assert.equal(issues[0].code, 'element_overlap_text')
  assert.equal(issues[0].severity, 'error')
  assert.equal(issues[0].clipId, 'clip-a')
  assert.deepEqual(issues[0].elementIds, ['label', 'title'])
  assert.equal(issues[0].range.startFrame, 30)
  assert.equal(issues[0].range.endFrame, 150)
  assert.match(issues[0].message, /1\.00s–5\.00s/)
  assert.equal(issues[0].evidence.overlapRatio, 0.4)
})

check('不重叠的文字：不报', () => {
  const issues = detectElementOverlaps(timelineWith([
    text('title', bounds(0, 0, 100, 40)),
    text('label', bounds(200, 0, 100, 40)),
  ]))
  assert.equal(issues.length, 0)
})

check('非文字之间的叠放：不报（装饰层是正常设计）', () => {
  const issues = detectElementOverlaps(timelineWith([
    shape('card', bounds(0, 0, 100, 40)),
    shape('icon', bounds(20, 0, 100, 40)),
  ]))
  assert.equal(issues.length, 0)
})

check('文字被图形盖住过半：报 warning', () => {
  const issues = detectElementOverlaps(timelineWith([
    text('title', bounds(0, 0, 100, 40)),
    shape('panel', bounds(20, 0, 100, 40)),
  ]))
  assert.equal(issues.length, 1)
  assert.equal(issues[0].code, 'element_overlap')
  assert.equal(issues[0].severity, 'warning')
})

check('文字压图形但不深：不报', () => {
  const issues = detectElementOverlaps(timelineWith([
    text('title', bounds(0, 0, 100, 40)),
    shape('panel', bounds(80, 0, 100, 40)),
  ]))
  assert.equal(issues.length, 0)
})

check('显式 allowOverlap：不报', () => {
  const issues = detectElementOverlaps(timelineWith([
    text('title', bounds(0, 0, 100, 40)),
    text('label', bounds(60, 0, 100, 40), { allowOverlap: true }),
  ]))
  assert.equal(issues.length, 0)
})

check('缺 bounds 的元素：忽略而不是误报', () => {
  const issues = detectElementOverlaps(timelineWith([
    text('title', bounds(0, 0, 100, 40)),
    text('ghost', { x: NaN, y: 0, width: 100, height: 40 }),
  ]))
  assert.equal(issues.length, 0)
})

check('关键帧把元素即时移开：单帧擦边不报', () => {
  const issues = detectElementOverlaps(timelineWith([
    text('title', bounds(0, 0, 100, 40)),
    text('label', bounds(60, 0, 100, 40)),
  ], {
    label: [
      { frame: 0, property: 'transform.x', value: 0, easing: 'linear' },
      { frame: 1, property: 'transform.x', value: 300, easing: 'step' },
    ],
  }))
  assert.equal(issues.length, 0)
})

check('接入 auditTimelineQuality：没有帧检报告也能抓出字压字', () => {
  const report = auditTimelineQuality(timelineWith([
    text('title', bounds(0, 0, 100, 40)),
    text('label', bounds(60, 0, 100, 40)),
  ]))
  assert.equal(report.analysis.deterministic.elementLayout, true)
  const issue = report.issues.find((item) => item.code === 'element_overlap_text')
  assert.ok(issue)
  assert.equal(issue.severity, 'error')
  assert.equal(issue.detector, 'layout')
  assert.ok(issue.issueId && issue.issueId.startsWith('qi-'))
})

check('OVERLAP_MIN_FRAMES 保持保守阈值', () => {
  assert.equal(OVERLAP_MIN_FRAMES, 2)
})

check('两段不相连的采样命中单独报告', () => {
  const issues = detectElementOverlaps(timelineWith([
    text('title', bounds(0, 0, 100, 40)),
    text('label', bounds(60, 0, 100, 40)),
  ], { label: [0, 12, 30, 42].map((frame, i) => ({
    frame, property: 'transform.x', value: i % 2 ? 300 : 0, easing: 'step',
  })) }))
  assert.deepEqual(issues.map(({ range }) => range), [
    { startFrame: 30, endFrame: 37 },
    { startFrame: 60, endFrame: 67 },
  ])
})

check('没有可用边界的片段和跨轨叠放明确标为未验证', () => {
  const report = auditTimelineQuality(timelineWith([
    text('title', bounds(0, 0, 100, 40)), text('unknown'),
  ]))
  const checks = report.analysis.deterministic
  assert.equal(checks.elementLayout, false)
  assert.equal(checks.elementLayoutCoverage.crossTrack, 'unverified')
  assert.equal(checks.elementLayoutCoverage.clips[0].status, 'unverified')
  assert.match(renderQualityMarkdown(report), /1 段未验证；跨轨叠放未验证/)
})

check('有可检查元素但存在缺失边界时只报告部分覆盖', () => {
  const report = auditTimelineQuality(timelineWith([
    text('title', bounds(0, 0, 100, 40)), text('label', bounds(200, 0, 100, 40)), text('unknown'),
  ]))
  assert.equal(report.analysis.deterministic.elementLayoutCoverage.clips[0].status, 'partial')
})

console.log('ALL PASS ' + passed)
