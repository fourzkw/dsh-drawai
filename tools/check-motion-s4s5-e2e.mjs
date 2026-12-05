import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { apply } from '../lib/index.js'
import { buildCanvas } from '../src/canvas-format.js'
import { motionNodeData } from '../src/motion-core.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'
import { writeTimeline } from '../lib/motion/timeline-store.js'
import { videoRuntimeState } from '../src/motion/video-runtime.js'

const CHROME = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
].find((file) => file && existsSync(file))
const runtime = videoRuntimeState()
if (!runtime.ready || !CHROME) {
  console.log('SKIP motion S4/S5 E2E: ' + JSON.stringify({
    runtimeReady: runtime.ready,
    runtime: runtime.directory || '',
    chrome: CHROME || '',
  }))
  process.exit(0)
}

const SCENES = [
  {
    title: '时间轴是唯一事实',
    lead: '素材、镜头和声音都围绕同一份工程时间排期。',
    tags: ['整数帧', '唯一排期', '可预览'],
    voice: '剪辑不是堆素材，时间轴才是唯一的播放事实。',
    accent: '#3158d4',
  },
  {
    title: '切片先算源时间',
    lead: '工程帧与源帧分开映射，裁剪和波纹删除才不会漂移。',
    tags: ['源帧', '工程帧', '可重映射'],
    voice: '每个片段都使用整数帧，源时间与工程时间分开计算。',
    accent: '#c24b35',
  },
  {
    title: '关键帧共享求值',
    lead: '工作台预览和最终导出读取同一套关键帧函数。',
    tags: ['片段级', '元素级', '同源求值'],
    voice: '关键帧在预览和导出中共享同一套求值逻辑。',
    accent: '#147c68',
  },
  {
    title: '镜头语义回到画面',
    lead: 'Scene 保存目的、讲稿与风格，排期仍由片段决定。',
    tags: ['Scene', '来源引用', '片段绑定'],
    voice: '镜头语义负责解释为什么这样剪，真正排期仍然写回时间轴。',
    accent: '#8c4fb3',
  },
  {
    title: '字幕与旁白同源',
    lead: '旁白音频、字幕和镜头使用稳定 ID 互相关联。',
    tags: ['词时间戳', '稳定 ID', '可重对齐'],
    voice: '旁白、字幕和镜头靠稳定编号互相关联。',
    accent: '#a66a12',
  },
  {
    title: '事务守住每次修改',
    lead: '一次批量编辑整批提交，失败不留下半份结果。',
    tags: ['revision', '原子提交', '跨会话撤销'],
    voice: '所有修改必须经过原子事务，并校验工程版本。',
    accent: '#236b8e',
  },
  {
    title: '质量检查统一入口',
    lead: '工程错误和成片异常进入同一份可读问题清单。',
    tags: ['确定性', '启发式', '证据归并'],
    voice: '质量审计把工程错误和画面异常归入同一份清单。',
    accent: '#7b5ba7',
  },
  {
    title: '问题必须可定位',
    lead: '每条问题都带对象、帧范围、证据和修复建议。',
    tags: ['issueId', 'clipId', '帧范围'],
    voice: '每个问题都带对象、帧范围、证据和修复建议。',
    accent: '#a23f52',
  },
  {
    title: '修复只修改目标',
    lead: '局部操作继续受锁定、版本和差异回执约束。',
    tags: ['局部修复', '影响面', '复验'],
    voice: '局部修复只触碰目标，并通过差异回执核对影响面。',
    accent: '#44713c',
  },
  {
    title: '闭环之后再看下一步',
    lead: '完整成片通过检查，才把阶段状态改成完成。',
    tags: ['60 秒', '真实导出', '最终复验'],
    voice: '完整六十秒成片通过检查后，才进入下一阶段。',
    accent: '#2d3b59',
  },
]

const SHARED_SCENE_SOURCE = `import React from 'react'
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'

const colors = {
  paper: '#f6f1e8',
  surface: '#fffdf8',
  ink: '#162033',
  muted: '#647084',
  border: '#d9d2c4',
}

const tokens = (value) => Array.isArray(value) ? value : String(value || '').split(/[、，,/ ]+/).filter(Boolean)

export default function KnowledgeScene({ slot, title, lead, tags, accent, variant }) {
  const frame = useCurrentFrame()
  const { durationInFrames } = useVideoConfig()
  const enter = spring({ frame, fps: 30, config: { damping: 18, stiffness: 110 } })
  const drift = Math.sin(frame / 17) * 5
  const pulse = 1 + Math.sin(frame / 12 + variant) * 0.035
  const progress = interpolate(frame, [0, durationInFrames - 1], [0, 1])
  return (
    <AbsoluteFill style={{ background: colors.paper, color: colors.ink, fontFamily: '"Noto Sans SC", sans-serif' }}>
      <div style={{
        position: 'absolute', left: 62, right: 62, top: 36, bottom: 36, borderRadius: 42,
        backgroundColor: '#f3eee4',
        backgroundImage: 'repeating-linear-gradient(135deg, rgba(22,32,51,0.10) 0 4px, rgba(22,32,51,0) 4px 18px),'
          + 'repeating-linear-gradient(45deg, rgba(49,88,212,0.07) 0 3px, rgba(49,88,212,0) 3px 21px)',
        backgroundPosition: \`\${(frame * 5.2) % 24}px \${(frame * 3.1) % 24}px\`,
        boxShadow: 'inset 0 0 0 1px rgba(22,32,51,0.05)',
      }} />
      <div style={{ position: 'absolute', left: 78, top: 58, fontSize: 20, fontWeight: 700, letterSpacing: 3, color: accent }}>
        DRAWAI / MOTION LAB
      </div>
      <div style={{ position: 'absolute', right: 78, top: 56, fontSize: 18, fontWeight: 700, letterSpacing: 2, color: colors.muted }}>
        {slot} / 10
      </div>
      <div style={{ position: 'absolute', left: 78, top: 140, width: 620, transform: \`translateY(\${(1 - enter) * 34}px)\`, opacity: enter }}>
        <div style={{ fontSize: 118, lineHeight: 1, fontWeight: 800, letterSpacing: -7, color: accent }}>{slot}</div>
        <div style={{ marginTop: 22, fontSize: 60, lineHeight: 1.16, fontWeight: 800, letterSpacing: -2.4 }}>{title}</div>
        <div style={{ marginTop: 25, width: 560, fontSize: 25, lineHeight: 1.65, color: colors.muted }}>{lead}</div>
      </div>
      <div style={{ position: 'absolute', left: 744, top: 142 + drift, width: 454, height: 426, borderRadius: 30, background: colors.surface, border: \`1px solid \${colors.border}\`, boxShadow: '0 28px 70px rgba(61, 51, 37, 0.12)', transform: \`scale(\${pulse})\`, overflow: 'hidden' }}>
        <div style={{ position: 'absolute', left: 36, bottom: 24, fontSize: 14, fontWeight: 700, letterSpacing: 3, color: colors.muted, opacity: 0.5 }}>STRUCTURED KNOWLEDGE</div>
      </div>
      <div style={{ position: 'absolute', left: 78, right: 78, top: 500, display: 'flex', gap: 14 }}>
        {tokens(tags).map((tag, index) => (
          <div key={tag} style={{ padding: '12px 18px', borderRadius: 999, border: \`1px solid \${colors.border}\`, background: index === 0 ? accent : colors.surface, color: index === 0 ? '#fffdf8' : colors.ink, fontSize: 18, fontWeight: 650, opacity: interpolate(frame, [18 + index * 8, 36 + index * 8], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }}>
            {tag}
          </div>
        ))}
      </div>
      <div style={{ position: 'absolute', left: 78, right: 78, bottom: 31, height: 4, borderRadius: 2, background: '#ddd6c8' }}>
        <div style={{ width: \`\${progress * 100}%\`, height: '100%', borderRadius: 2, background: accent }} />
      </div>
    </AbsoluteFill>
  )
}
`

const CHART_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <g data-node-id="chart-panel">
    <rect x="744" y="142" width="454" height="426" rx="30" fill="none" stroke="#ffffff" stroke-opacity="0" />
  </g>
  <g data-node-id="chart-title">
    <text x="1170" y="196" text-anchor="end" font-family="Noto Sans SC, sans-serif" font-size="22" font-weight="700" fill="#647084">10 SCENES · 60s</text>
  </g>
  <g data-node-id="bar-a">
    <rect x="1048" y="310" width="56" height="176" rx="14" fill="#3158d4"/>
  </g>
  <g data-node-id="bar-b">
    <rect x="1120" y="254" width="56" height="232" rx="14" fill="#162033"/>
  </g>
  <g data-node-id="chart-line">
    <path d="M 796 480 C 858 430, 892 452, 942 408 S 1026 350, 1168 286" fill="none" stroke="#c24b35" stroke-width="8" stroke-linecap="round"/>
    <circle cx="1168" cy="286" r="12" fill="#c24b35"/>
  </g>
  <g data-node-id="edge-marker">
    <rect x="8" y="214" width="6" height="278" rx="3" fill="#22304a"/>
  </g>
</svg>
`

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function powershellQuote(value) {
  return String(value).replace(/'/g, "''")
}

function generateVoice(file, text) {
  const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Speech; "
    + "$s=New-Object System.Speech.Synthesis.SpeechSynthesizer; "
    + "$s.SelectVoice('Microsoft Huihui Desktop'); $s.Rate=0; $s.Volume=100; "
    + "$s.SetOutputToWaveFile('" + powershellQuote(file) + "'); "
    + "$s.Speak('" + powershellQuote(text) + "'); $s.Dispose()"
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    windowsHide: true, encoding: 'utf8',
  })
  assert.equal(run.status, 0, run.stderr || run.stdout || 'TTS failed')
  assert.ok(existsSync(file) && readFileSync(file).length > 1024, 'TTS output is missing or empty: ' + file)
}

function wordsOf(text, durationFrames) {
  const pieces = text.match(/[\u4e00-\u9fff]{1,4}|[A-Za-z0-9.]+/g) || [text]
  const step = Math.max(1, Math.floor(durationFrames / Math.max(1, pieces.length)))
  return pieces.map((piece, index) => ({
    text: piece,
    offsetFrames: Math.min(durationFrames - 1, index * step),
    durationFrames: Math.max(1, Math.min(step, durationFrames - index * step)),
  }))
}

function sceneSource(index, content) {
  return "import React from 'react'\n"
    + "import KnowledgeScene from './components/KnowledgeScene'\n\n"
    + 'const content = ' + JSON.stringify({
      slot: String(index + 1).padStart(2, '0'),
      title: content.title,
      lead: content.lead,
      tags: content.tags,
      accent: content.accent,
      variant: index,
    }, null, 2) + "\n\n"
    + 'export default function Scene() {\n'
    + '  return <KnowledgeScene {...content} />\n'
    + '}\n'
}

function seedTimeline(projectDir) {
  const shots = SCENES.map((scene, index) => ({
    id: 'shot-' + (index + 1),
    name: scene.title,
    recipeId: 'scene',
    file: 'scene-' + index + '.tsx',
    sourceDurationFrames: 180,
  }))
  shots.push({
    id: 'chart',
    name: '知识图表',
    recipeId: 'image',
    kind: 'image',
    file: 'chart.svg',
    sourceDurationFrames: 1,
    elements: [
      { id: 'chart-panel', type: 'group', label: '图表底板' },
      { id: 'chart-title', type: 'text', label: '图表标题' },
      { id: 'bar-a', type: 'shape', label: '柱 A' },
      { id: 'bar-b', type: 'shape', label: '柱 B' },
      { id: 'chart-line', type: 'shape', label: '趋势线' },
      { id: 'edge-marker', type: 'shape', label: '边缘标记' },
    ],
  })
  return {
    version: 2,
    width: 1280,
    height: 720,
    fps: 30,
    durationInFrames: 1800,
    shots,
    tracks: [
      {
        id: 'main',
        name: '主镜头',
        kind: 'video',
        role: 'main',
        clips: SCENES.map((scene, index) => ({
          id: 'clip-' + (index + 1),
          shotId: 'shot-' + (index + 1),
          startFrame: index * 180,
          durationFrames: 180,
          inOffset: 0,
          opacity: 1,
        })),
      },
      {
        id: 'overlay-1',
        name: '图表叠加',
        kind: 'video',
        role: 'overlay',
        clips: [{
          id: 'chart-clip',
          shotId: 'chart',
          startFrame: 0,
          durationFrames: 1800,
          inOffset: 0,
          opacity: 1,
          transform: { x: 0, y: 0, scale: 1, rotation: 0, fit: 'contain' },
        }],
      },
    ],
    audio: [],
    subtitles: [],
    scenes: [],
    render: {
      crf: 16,
      preset: 'medium',
      concurrency: 4,
      scale: 1,
      samples: 1,
      colorSpace: 'bt709',
      pixelFormat: 'yuv420p',
      audioBitrate: '192k',
    },
  }
}

function operationsFor() {
  const operations = []
  SCENES.forEach((scene, index) => {
    operations.push({
      op: 'create_scene',
      sceneId: 'scene-' + (index + 1),
      name: scene.title,
      purpose: scene.lead,
      script: scene.voice,
      clipIds: ['clip-' + (index + 1)],
      styleSlug: index % 2 ? 'editorial' : 'knowledge',
      style: { accent: scene.accent, density: 'medium' },
    })
    operations.push({
      op: 'add_audio',
      cueId: 'voice-' + (index + 1),
      file: 'voice-' + String(index + 1).padStart(2, '0') + '.wav',
      role: 'voice',
      from: index * 180 + 12,
      durationInFrames: 150,
      gainDb: 0,
      fadeIn: 4,
      fadeOut: 8,
    })
  })
  SCENES.forEach((scene, index) => {
    const startFrame = index * 180 + 18
    const endFrame = startFrame + 132
    operations.push({
      op: 'add_caption',
      subtitleId: 'caption-' + (index + 1),
      text: scene.voice,
      startFrame,
      endFrame,
      shotId: 'shot-' + (index + 1),
      sceneId: 'scene-' + (index + 1),
      audioCueId: 'voice-' + (index + 1),
      words: wordsOf(scene.voice, endFrame - startFrame),
      wordTimingSource: 'estimated',
      style: {
        fontSize: 36,
        bottom: 58,
        maxWidth: 1020,
        backgroundColor: 'rgba(22,32,51,0.88)',
        color: '#fffdf8',
        highlightColor: scene.accent,
      },
    })
  })
  operations.push(
    {
      op: 'set_element_keyframes',
      clipId: 'chart-clip',
      elementId: 'chart-title',
      keyframes: [
        { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
        { frame: 28, property: 'opacity', value: 1, easing: 'easeOut' },
        { frame: 0, property: 'transform.x', value: -24, easing: 'easeOut' },
        { frame: 34, property: 'transform.x', value: 0, easing: 'easeOut' },
      ],
    },
    {
      op: 'set_element_keyframes',
      clipId: 'chart-clip',
      elementId: 'bar-a',
      keyframes: [
        { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
        { frame: 18, property: 'opacity', value: 1, easing: 'easeOut' },
        { frame: 0, property: 'transform.scale', value: 0.2, easing: 'easeOut' },
        { frame: 54, property: 'transform.scale', value: 1, easing: 'easeOut' },
      ],
    },
    {
      op: 'set_element_keyframes',
      clipId: 'chart-clip',
      elementId: 'bar-b',
      keyframes: [
        { frame: 8, property: 'opacity', value: 0, easing: 'linear' },
        { frame: 32, property: 'opacity', value: 1, easing: 'easeOut' },
        { frame: 8, property: 'transform.scale', value: 0.2, easing: 'easeOut' },
        { frame: 72, property: 'transform.scale', value: 1, easing: 'easeOut' },
      ],
    },
    {
      op: 'set_element_keyframes',
      clipId: 'chart-clip',
      elementId: 'chart-line',
      keyframes: [
        { frame: 0, property: 'opacity', value: 0, easing: 'linear' },
        { frame: 90, property: 'opacity', value: 1, easing: 'easeInOut' },
      ],
    },
    {
      op: 'set_element_keyframes',
      clipId: 'chart-clip',
      elementId: 'edge-marker',
      keyframes: [
        { frame: 0, property: 'opacity', value: 1, easing: 'linear' },
        { frame: 1799, property: 'opacity', value: 1, easing: 'linear' },
        { frame: 0, property: 'transform.x', value: 0, easing: 'linear' },
        { frame: 1799, property: 'transform.x', value: 0, easing: 'linear' },
      ],
    },
  )
  return operations
}

function fixOperations() {
  return [{
    op: 'set_element_keyframes',
    clipId: 'chart-clip',
    elementId: 'edge-marker',
    keyframes: [
      { frame: 0, property: 'opacity', value: 1, easing: 'linear' },
      { frame: 1799, property: 'opacity', value: 1, easing: 'linear' },
      { frame: 0, property: 'transform.x', value: 160, easing: 'linear' },
      { frame: 1799, property: 'transform.x', value: 160, easing: 'linear' },
    ],
  }]
}

const root = resolve('artifacts', 'motion-s4s5-e2e-' + stamp())
mkdirSync(root, { recursive: true })
const canvasName = 'delivery.drawai'
const canvasPath = join(root, canvasName)
const canvas = buildCanvas({
  meta: {},
  nodes: [{
    id: 'movie',
    label: 'S4/S5 60 秒验收',
    x: 0,
    y: 0,
    w: 320,
    h: 180,
    style: '',
    data: { ...motionNodeData(), motion: { ...motionNodeData().motion, mode: 'scene', duration: 60, fps: 30, width: 1280, height: 720 } },
  }],
  edges: [],
  layers: [{ id: '1' }],
}, { format: 'drawai', name: 'S4/S5 60 秒验收' }).text
writeFileSync(canvasPath, canvas, 'utf8')

const tools = []
const routes = []
const disposers = []
const session = { header: { cwd: root }, requestHeader: () => ({ config: {} }) }
apply({
  tools: { register(tool) { tools.push(tool); return () => {} } },
  webServer: { register(route) { routes.push(route); return () => {} } },
  fs: {
    resolve: async (target, options) => typeof target === 'object' ? target : { path: resolve(options?.cwd || root, target) },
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
  effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') disposers.push(cleanup); return cleanup },
  get() { return undefined },
})

const call = async (name, args = {}) => {
  const tool = tools.find((item) => item.name === name)
  assert.ok(tool, 'missing tool: ' + name)
  return tool.execute({ path: canvasName, ...args }, { agent: { id: 's' } })
}
const details = (result) => JSON.parse(result.details)
const wait = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds))

async function waitForRender(jobId, timeoutMs = 25 * 60 * 1000) {
  const startedAt = Date.now()
  let last = ''
  while (Date.now() - startedAt < timeoutMs) {
    const job = details(await call('motion_render', { action: 'status', jobId }))
    const line = job.status + ' ' + Math.round((Number(job.progress) || 0) * 100) + '%'
    if (line !== last) {
      process.stdout.write('[render] ' + line + (job.phase ? ' ' + job.phase : '') + '\n')
      last = line
    }
    if (job.status === 'done') return job
    if (job.status === 'failed' || job.status === 'canceled') {
      const reason = typeof job.error === 'string' ? job.error : JSON.stringify(job.error || job.status)
      throw new Error(reason)
    }
    await wait(1500)
  }
  throw new Error('render timeout: ' + jobId)
}

async function contactSheet(film, output) {
  await runFfmpeg([
    '-i', film,
    '-vf', 'fps=1/6,scale=384:-2,tile=5x2',
    '-frames:v', '1',
    output,
  ], { cwd: root, log: join(root, 'contact.log'), timeoutMs: 180000 })
}

function filmFacts(file) {
  const bytes = readFileSync(file)
  return {
    path: file,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

async function cropYAverage(file, time, crop, log) {
  const output = await runFfmpeg([
    '-ss', String(time),
    '-i', file,
    '-frames:v', '1',
    '-vf', 'crop=' + crop.width + ':' + crop.height + ':' + crop.x + ':' + crop.y + ',format=gray,signalstats,metadata=print',
    '-f', 'null', '-',
  ], { cwd: root, log: join(root, log) })
  const values = [...output.matchAll(/lavfi\.signalstats\.YAVG=([\d.]+)/g)]
  assert.ok(values.length, 'cannot measure ' + log)
  return Number(values[values.length - 1][1])
}

try {
  const project = details(await call('motion_project', {
    action: 'create',
    reveal: false,
    spec: { width: 1280, height: 720, fps: 30, duration: 60 },
    prompt: 'S4/S5 真实 60 秒知识讲解成片验收：10 个镜头、字幕、旁白、元素动画、质量修复与复验。',
    themeTokens: {
      page: '#f6f1e8',
      text: '#162033',
      muted: '#647084',
      accent: '#3158d4',
      surface: '#fffdf8',
      field: '#ebe4d6',
      border: '#d9d2c4',
    },
  }))
  const projectDir = project.dir
  mkdirSync(join(projectDir, 'components'), { recursive: true })
  mkdirSync(join(projectDir, 'assets'), { recursive: true })
  writeFileSync(join(projectDir, 'components', 'KnowledgeScene.tsx'), SHARED_SCENE_SOURCE, 'utf8')
  SCENES.forEach((scene, index) => {
    writeFileSync(join(projectDir, 'scene-' + index + '.tsx'), sceneSource(index, scene), 'utf8')
    generateVoice(join(projectDir, 'assets', 'voice-' + String(index + 1).padStart(2, '0') + '.wav'), scene.voice)
  })
  writeFileSync(join(projectDir, 'assets', 'chart.svg'), CHART_SVG, 'utf8')
  writeTimeline(projectDir, seedTimeline(projectDir))

  const seeded = details(await call('motion_edit', { action: 'get' }))
  assert.equal(seeded.clipCount, 11)
  assert.equal(seeded.durationSeconds, 60)
  const applied = details(await call('motion_edit', {
    action: 'apply',
    baseRevision: seeded.revision,
    description: 'S4/S5 60 秒验收：建立 Scene、字幕、旁白与元素动画',
    operations: operationsFor(),
  }))
  assert.equal(applied.success, true)

  const validated = details(await call('motion_edit', { action: 'validate' }))
  assert.equal(validated.success, true, JSON.stringify(validated.errors))
  assert.equal(validated.warnings.length, 0, JSON.stringify(validated.warnings))
  const initialAudit = details(await call('motion_qa', { action: 'audit' }))
  assert.equal(initialAudit.verdict, 'pass', JSON.stringify(initialAudit.issues))

  const stillJob = details(await call('motion_render', { action: 'start', frames: [92, 452, 812, 1172, 1532] }))
  await waitForRender(stillJob.jobId, 8 * 60 * 1000)
  for (const frame of [92, 452, 812, 1172, 1532]) {
    const file = join(projectDir, '.out', 'qa', 'agent-frame-' + frame + '.png')
    assert.ok(existsSync(file), 'missing preview frame ' + file)
  }

  const firstStart = details(await call('motion_render', { action: 'start' }))
  const firstJob = await waitForRender(firstStart.jobId)
  assert.ok(existsSync(firstJob.output), 'first film missing')
  const firstInspect = details(await call('motion_qa', { action: 'inspect' }))
  const firstQuality = firstInspect.quality
  const firstMargin = firstQuality.issues.find((issue) => issue.code === 'render_margin_left')
  assert.ok(firstMargin, 'expected the seeded left safe-area issue')
  assert.ok(firstMargin.range.endFrame - firstMargin.range.startFrame >= 1799, 'seeded issue must cover the full timeline')
  assert.ok(firstInspect.frames >= 1799, 'first film frame count is short: ' + firstInspect.frames)
  writeFileSync(join(root, 'first-quality.json'), JSON.stringify(firstInspect, null, 2) + '\n', 'utf8')
  copyFileSync(firstJob.output, join(root, 'first-film.mp4'))
  await contactSheet(firstJob.output, join(root, 'first-contact.png'))

  const beforeFix = details(await call('motion_edit', { action: 'get' }))
  const fixed = details(await call('motion_edit', {
    action: 'apply',
    baseRevision: beforeFix.revision,
    description: 'S5 局部修复：把边缘标记移出左侧安全区',
    operations: fixOperations(),
  }))
  assert.equal(fixed.success, true)
  assert.deepEqual(fixed.affected.clips.map((row) => row.id), ['chart-clip'])
  assert.equal(fixed.affected.audio.length, 0)
  assert.equal(fixed.affected.subtitles.length, 0)
  assert.equal(fixed.affected.scenes.length, 0)

  const secondStart = details(await call('motion_render', { action: 'start' }))
  const secondJob = await waitForRender(secondStart.jobId)
  assert.ok(existsSync(secondJob.output), 'final film missing')
  const finalInspect = details(await call('motion_qa', { action: 'inspect' }))
  const finalQuality = finalInspect.quality
  assert.ok(!finalQuality.issues.some((issue) => issue.code.startsWith('render_margin_')), 'safe-area issue remains')
  assert.equal(finalQuality.summary.error, 0, JSON.stringify(finalQuality.issues))
  assert.ok(finalInspect.frames >= 1799, 'final film frame count is short: ' + finalInspect.frames)
  assert.equal(finalInspect.audio.hasAudio, true)
  assert.equal(finalInspect.audio.checked, true)
  writeFileSync(join(root, 'final-quality.json'), JSON.stringify(finalInspect, null, 2) + '\n', 'utf8')
  copyFileSync(secondJob.output, join(root, 'final-film.mp4'))
  await contactSheet(secondJob.output, join(root, 'final-contact.png'))

  const history = details(await call('motion_edit', { action: 'history', limit: 10 }))
  assert.ok(history.transactions.length >= 2)
  assert.ok(history.transactions.some((row) => row.id === fixed.transactionId))

  const finalFacts = filmFacts(secondJob.output)
  const probe = await runFfmpeg(['-i', secondJob.output], { cwd: root, log: join(root, 'probe.log'), allowFail: true })
  const durationMatches = /Duration:\s*(\d+):(\d+):(\d+\.\d+)/.exec(probe)
  assert.ok(durationMatches, 'cannot read final duration')
  const durationSeconds = Number(durationMatches[1]) * 3600 + Number(durationMatches[2]) * 60 + Number(durationMatches[3])
  assert.ok(Math.abs(durationSeconds - 60) < 0.2, 'final duration is not 60s: ' + durationSeconds)
  const audioProbe = await runFfmpeg([
    '-i', secondJob.output, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-',
  ], { cwd: root, log: join(root, 'audio-probe.log') })
  const meanVolume = /mean_volume:\s*([\d.-]+) dB/.exec(audioProbe)
  assert.ok(meanVolume && Number(meanVolume[1]) > -50, 'final audio is silent')

  const captionTime = 452 / 30
  const captionBottomY = await cropYAverage(secondJob.output, captionTime,
    { x: 280, y: 585, width: 720, height: 82 }, 'caption-bottom-luma.log')
  const captionMiddleY = await cropYAverage(secondJob.output, captionTime,
    { x: 40, y: 300, width: 760, height: 120 }, 'caption-middle-luma.log')
  assert.ok(captionBottomY < 160, 'subtitle is not rendered at the configured bottom: ' + captionBottomY)
  assert.ok(captionMiddleY > captionBottomY + 50, 'subtitle covers the middle of the frame: ' + captionMiddleY + ' vs ' + captionBottomY)

  const result = {
    generatedAt: new Date().toISOString(),
    canvas: canvasPath,
    projectDir,
    specs: { width: 1280, height: 720, fps: 30, frames: 1800, seconds: 60, sceneCount: 10 },
    initialRevision: applied.revision,
    first: {
      jobId: firstJob.id,
      film: firstJob.output,
      frameCount: firstInspect.frames,
      frameVerdict: firstInspect.verdict,
      qualityVerdict: firstQuality.verdict,
      qualityIssues: firstQuality.issues.map((issue) => ({ code: issue.code, severity: issue.severity, message: issue.message })),
      marginIssue: firstMargin,
    },
    repair: {
      transactionId: fixed.transactionId,
      previousRevision: fixed.previousRevision,
      revision: fixed.revision,
      affected: fixed.affected,
    },
    final: {
      jobId: secondJob.id,
      film: secondJob.output,
      frameCount: finalInspect.frames,
      frameVerdict: finalInspect.verdict,
      qualityVerdict: finalQuality.verdict,
      qualityIssues: finalQuality.issues.map((issue) => ({ code: issue.code, severity: issue.severity, message: issue.message })),
      qualityChecks: finalInspect.checks,
      audio: finalInspect.audio,
      loudnessMeanVolumeDb: Number(meanVolume[1]),
      durationSeconds,
      captionLayout: { bottomY: captionBottomY, middleY: captionMiddleY },
      ...finalFacts,
    },
    history: history.transactions.map((row) => ({ id: row.id, description: row.description, revision: row.revision })),
  }
  writeFileSync(join(root, 'acceptance.json'), JSON.stringify(result, null, 2) + '\n', 'utf8')
  writeFileSync(join(root, 'README.md'),
    '# S4/S5 60 秒真实成片验收\n\n'
    + '- 工程：`' + projectDir + '`\n'
    + '- 首版：' + firstInspect.frames + ' 帧，质量 `' + firstQuality.verdict + '`，注入的安全区问题：`' + firstMargin.code + '`\n'
    + '- 修复事务：`' + fixed.transactionId + '`，只影响 `chart-clip`\n'
    + '- 复验：' + finalInspect.frames + ' 帧 / ' + durationSeconds.toFixed(3) + ' 秒，质量 `' + finalQuality.verdict + '`\n'
    + '- 最终成片：`' + secondJob.output + '`\n'
    + '- 最终 SHA-256：`' + finalFacts.sha256 + '`\n', 'utf8')

  console.log('Motion S4/S5 E2E passed: ' + JSON.stringify({
    artifact: root,
    frameCount: finalInspect.frames,
    durationSeconds,
    firstVerdict: firstQuality.verdict,
    finalVerdict: finalQuality.verdict,
    transactionId: fixed.transactionId,
    output: secondJob.output,
  }))
} catch (error) {
  writeFileSync(join(root, 'failure.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    error: error?.stack || error?.message || String(error),
  }, null, 2) + '\n', 'utf8')
  throw error
} finally {
  await Promise.allSettled(disposers.map((dispose) => Promise.resolve().then(dispose)))
}
