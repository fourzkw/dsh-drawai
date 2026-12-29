/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
import { motionEditHelp } from './motion/edit-help.js'
import { frameRefOperation, frameRefQuery, parseFrameRef, validateFrameRef } from './motion/frame-ref.js'
import { parseFragment as parseHtmlFragment } from 'parse5'
import { readFile, stat } from 'node:fs/promises'
import { existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  isAbsolute, resolve as resolvePath, join as joinPath, dirname as dirnamePath,
  basename as basenamePath, extname as extnamePath,
} from 'node:path'
import { buildExportSvg } from './svg-export.js'
import { canvasMotionItem } from './motion-core.js'
import { frozenAudioFile } from './audio-media.js'
import { ensureFfmpeg, ffmpegCacheDirectory, ffmpegState } from './ffmpeg-manager.js'
import { ensureVideoRuntime, videoRuntimeState, videoRuntimeDirectory } from './motion/video-runtime.js'
import { mgStyleCatalog } from './motion-library.js'
import { resolveMgStyle } from './mgstyle-core.js'
import { prepareStyleGuide, projectContext } from './motion/project-context.js'
import { assistWithPlacement } from './motion/assist-placement.js'
import { listCandidates, proposeCandidate } from './motion/candidates.js'
import { assignmentActor, listAssignments, workAssignment } from './motion/agent-assignments.js'
import { briefFields } from './motion/creative-brief.js'
import { assertCreativeDelivery, creativeOverview, creativeSummary, decisionHash, reviseCreative } from './motion/creative-guard.js'
import { assertTimelineStyleQuality } from './motion/style-engine.js'
import { readSpec, readWorkbenchSpec } from './motion/spec.js'
import { readTimeline, listFiles, registerProject, registerSceneSource, withTimelineStyle, writeTimelineStyleFiles } from './motion/project.js'
import { createExportFrames } from './motion/export/frame-store.js'
import { renderProject, outputInfo, resolveExportBackend } from './motion/render.js'
import { applyRenderSettingsPatch, BIT_DEPTH_PIXEL_FORMAT, describeRenderSettings, validateRenderSettingsPatch, VIDEO_ENCODERS } from './motion/render-settings.js'
import { attachEvidence, previewWithEvidence, reviewWithEvidence } from './motion/creative-preview.js'
import { addFeedback, getProof, confirmProofAttachment } from './motion/creative-evidence.js'
import { checkCodeBatch } from './motion/code-review.js'
import { inspectComposition, previewSamples } from './motion/review.js'
import { filmEvidenceImage } from './motion/creative-film.js'
import { RenderJobs, jobOutputPath } from './motion/jobs.js'
import { captureAsset, cropAsset, fetchAsset, listAssets, colorsOf, probeAudio } from './motion/assets.js'
import { listMediaLibrary, importMediaLibrary } from './motion/media-catalog.js'
import { assetsSummary, requireAssets, requireStyleFrames, styleFramesSummary } from './motion/asset-pack.js'
import { parseProjectJson } from './motion/json.js'
import { MAX_LOTTIE_BYTES, lottieSummary } from './motion/lottie.js'
import { readDotLottie, MAX_DOTLOTTIE_BYTES } from './motion/lottie-import.js'
import { inflateRawSync as inflateLottieEntry } from 'node:zlib'
import { importGlb, glbSummary, MAX_GLB_BYTES } from './motion/glb.js'
import { expandSceneEdits } from './motion/web-authoring.js'
import { compileWebScene, MAX_HTML_BYTES } from './motion/web-scene.js'
import { normalizeTimeline, timelineRevision } from './motion/timeline.js'
import { commandTimelineData, summarizeTimeline, updateProjectSpec, validateProjectTimeline } from './motion/commands.js'
import { diffTimelines, normalizeQueryRange, queryTimeline } from './motion/operation-loop.js'
import { appendTransaction, markTransactionUndone, transactionById, transactionHistoryView, undoRedoCandidates } from './motion/transaction-history.js'
import { withCanvasProjectLock } from './motion/canvas-project.js'
import { analyzeReference } from './motion/reference-analysis.js'
import { importCanvasSources, importLocalImage, importLocalVideo } from './motion/canvas-import.js'
import { commitTimeline } from './motion/timeline-commit.js'
import { analyzeBeats, snapFrame } from './motion/beats.js'
import { resolveSync, verifySync, assetPath, filmHash } from './motion/sync.js'
import { addCue, cuePinnedAt, describeTrack, readTrack, removeCue } from './motion/audio.js'
import { readCanvasSpec, validateCanvasSpec, scaffoldOps } from './motion/canvas-spec.js'
import { capturePage } from './motion/capture.js'
import { collectPageAssets, gatherAssets } from './motion/collect.js'
import { getSfx, listSfx, searchSfx, readManifest as readAudioManifest } from './motion/sfx.js'
import { cueLevel, describeLevel, resolveGainDb, suggestedGainOf } from './motion/audiolevel.js'
import { describeMix } from './motion/audiomix.js'
import { runFrameQa, readQaReport } from './motion/qa.js'
import { auditTimelineQuality, readQualityReport, recordQualityAudit, reportForRevision } from './motion/quality.js'
import { exportPackage, listExports } from './motion/export.js'
import { jianyingNeedsRender, startJianyingExport } from './motion/jianying-export.js'
import { listThemes, resolveTheme, writeTheme, readTheme } from './motion/theme.js'
import {
  VOICE_CHOICES, VOICE_DEFAULTS, alignNarration, checkNarration, describeNarration, edgeAvailable,
  parseScript, planNarration, readScript, sayNarration, totalSpeechSeconds,
} from './motion/voice.js'
import { clipDirFor, findSourceFile, readManifest } from './media.js'
import { messageOf } from './host-http.js'

// json 参数在工具 schema 里编译成 `{}`（没有类型约束），有的模型/宿主会把它当成字符串送进来，
// 比如 frames 收到的是 "[0, 120]"。这里统一还原一次：看起来像 JSON 且解析成功就用解析结果，
// 否则原样返回。不这么做的话，Array.isArray(字符串) 恒为假，参数会被静默忽略、退回默认值。
function jsonValue(value) {
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!text || !'[{"]-0123456789ntf'.includes(text[0])) return value
  try { return JSON.parse(text) } catch { return value }
}

function jsonObject(value) {
  const parsed = jsonValue(value)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}

export function jsonArray(value) {
  const parsed = jsonValue(value)
  return Array.isArray(parsed) ? parsed : []
}

// A copied point always targets the current project's saved revision. Never
// look up another project from the pasted ID or combine it with a second edit.
function motionFrame(args, context) {
  if (args.frameRef === undefined) return null
  const conflicts = ['operations', 'codeRepairs', 'ids', 'range']
  if (args.action === 'apply') conflicts.push('select', 'query', 'limit', 'cursor')
  for (const key of conflicts) {
    if (args[key] !== undefined) throw Error('frameRef 不能和 ' + key + ' 一起使用')
  }
  const input = typeof args.frameRef === 'string' ? parseFrameRef(args.frameRef) : args.frameRef
  const point = validateFrameRef(input, context)
  if (args.baseRevision !== undefined && args.baseRevision !== point.ref.revision)
    throw Error('revision conflict，baseRevision 与 frameRef.revision 不一致')
  return point
}

function motionQuery(args, point) {
  const input = jsonValue(args.query)
  const isObject = input && typeof input === 'object' && !Array.isArray(input)
  if (input?.frameRef !== undefined) throw Error('请在顶层传入 frameRef')
  if (point && input !== undefined) {
    if (!isObject || Object.keys(input).some(key => !['select', 'limit', 'cursor'].includes(key)))
      throw Error('frameRef 查询只允许 query.select、limit 和 cursor')
    if (args.select !== undefined && input.select !== undefined && args.select !== input.select)
      throw Error('frameRef 查询的 select 与 query.select 不一致')
  }
  const query = isObject ? { ...input } : {}
  if (args.select !== undefined) query.select = args.select
  if (args.range !== undefined) query.range = jsonValue(args.range)
  if (args.ids !== undefined) query.ids = jsonArray(args.ids)
  if (args.limit !== undefined) query.limit = args.limit
  if (args.cursor !== undefined) query.cursor = args.cursor
  return point ? { ...query, ...frameRefQuery(point, query.select) } : query
}

function renderParameter(description) {
  const followProject = { oneOf: [{ type: 'integer' }, { type: 'null' }] }
  return {
    type: 'object', additionalProperties: false, description,
    properties: {
      width: followProject, height: followProject, fps: followProject,
      codec: { type: 'string', enum: Object.keys(VIDEO_ENCODERS) },
      pixelFormat: { type: 'string', enum: Object.values(BIT_DEPTH_PIXEL_FORMAT) },
      colorSpace: { type: 'string', enum: ['bt709'] },
      crf: { type: 'integer' }, preset: { type: 'string' },
      scale: { type: 'integer', enum: [1, 2] }, samples: { type: 'integer' },
      shutter: { type: 'number' }, sampleCaptions: { type: 'boolean' },
      audioBitrate: { type: 'string' }, sampleRate: { type: 'integer', enum: [44100, 48000] },
      concurrency: { type: 'integer' }, timeoutMs: { type: 'integer' },
    },
  }
}

// One render queue and one frame exporter serve both the workbench and motion tools.
export function createMotionRuntime({ agentAccess, workspacePath }) {
  const motionJobs = new RenderJobs()
  const exactFrames = createExportFrames()

  /**
   * 动效素材包（字体 + 素材库，约 145MB）不在 npm 包里：第一次用到时下载一次，
   * 之后从 `DrawAI 用户目录下的 resources/assets/` 直接读。下载失败就把「怎么自己解决」抛给用户，
   * 而不是让渲染在缺字体的地方以更难看的方式炸掉。
   */
  async function ensureMotionAssets(reason) {
    if (assetsSummary().ready) return
    let lastPct = -1
    try {
      await requireAssets({
        onProgress: (got, total) => {
          const pct = total ? Math.floor((got / total) * 100) : -1
          if (pct !== lastPct) {
            lastPct = pct
            console.error('[drawai] 正在下载动效素材包 ' + (pct >= 0 ? pct + '%' : (got / 1048576).toFixed(1) + 'MB'))
          }
        },
      })
      console.error('[drawai] 动效素材包就绪')
    } catch (err) {
      throw new Error('（' + reason + '）' + (err?.message || err))
    }
  }

  // 视频工具的环境前置检查（issue #57）：只检查、不安装。
  // 以前第一次 motion_preview 会在拼图时**静默下载** 110MB FFmpeg（motion_render 更早还要装 259MB 运行时），
  // 而下载发生在一次工具调用的 await 里：没有进度、宿主不能中止、慢网络下能卡几十分钟。
  // 现在安装归 motion_setup 显式执行，其它工具在环境没就绪时立刻给出可操作提示。
  function exportSettings({ render, scale, samples, shutter, sampleCaptions }, stored) {
    // Keep overrides sparse. Explicit controls take priority over the nested patch.
    const settings = render === undefined ? {} : validateRenderSettingsPatch(jsonValue(render), stored)
    if (scale !== undefined) {
      if (scale !== 1 && scale !== 2) throw new Error('成片采样倍率 scale 只能为 1 或 2')
      settings.scale = scale
    }
    if (samples !== undefined) {
      if (!Number.isSafeInteger(samples) || samples < 1 || samples > 16) throw new Error('samples 必须是 1–16 的整数')
      settings.samples = samples
    }
    if (shutter !== undefined) {
      if (!Number.isFinite(shutter) || shutter < 0 || shutter > 1) throw new Error('shutter 必须为 0–1')
      settings.shutter = shutter
    }
    if (sampleCaptions !== undefined) {
      if (typeof sampleCaptions !== 'boolean') throw new Error('sampleCaptions 必须是布尔值')
      settings.sampleCaptions = sampleCaptions
    }
    return Object.keys(settings).length ? settings : undefined
  }

  async function prepareExportBackend(timeline, options, exec) {
    const choice = !options.backend && ((options.render?.samples ?? timeline.render?.samples) > 1 || !videoRuntimeState().ready || (!agentAccess &&
      timeline.shots?.some((s) => s.graphic?.preset === 'code' || s.recipeId === 'scene'))) ? { ...options, backend: 'auto' } : options
    const decision = resolveExportBackend(timeline, { ...choice, isolatedScenes: !agentAccess })
    const compatibility = decision.backend === 'remotion'
    await assertMotionEnvironment(exec, compatibility ? {} : { need: ['ffmpeg'] })
    if (compatibility || decision.needsFonts) await ensureMotionAssets(options.operation === 'still' ? '预览视频' : '渲染视频')
    return decision
  }

  async function assertMotionEnvironment(exec, options = {}) {
    const need = options.need || ['runtime', 'ffmpeg']
    const problems = []
    if (need.includes('runtime')) {
      const runtime = videoRuntimeState()
      if (!runtime.ready) problems.push('视频运行时未安装（' + runtime.directory + '）')
    }
    if (need.includes('ffmpeg')) {
      try {
        await ensureFfmpeg({ allowDownload: false, signal: exec?.signal })
      } catch (error) {
        exec?.signal?.throwIfAborted()
        const detail = String(error?.message || '').split('\n')[0].slice(0, 160)
        problems.push('FFmpeg 不可用' + (detail ? '（' + detail + '）' : ''))
      }
    }
    if (problems.length === 0) return
    throw new Error('视频环境未就绪：' + problems.join('；')
      + '。请先调用 motion_setup（action: "prepare"）准备环境（首次约需下载 260MB 视频运行时与 110MB FFmpeg，可随时取消），完成后再重试当前操作。')
  }

  async function startJianyingJob(dir, projectId, timeline, options = {}) {
    assertCreativeDelivery(dir, timeline)
    const layers = jianyingNeedsRender(timeline)
    await assertMotionEnvironment(options.exec, { need: layers ? ['runtime', 'ffmpeg'] : ['ffmpeg'] })
    if (layers) {
      await ensureMotionAssets('导出剪映工程')
      assertTimelineStyleQuality(dir, timeline)
    }
    const running = motionJobs.list(dir).find((job) => ['queued', 'running'].includes(job.status))
    if (running) throw new Error('这个工程已有导出任务在跑：' + running.id)
    const job = await motionJobs.create({ kind: 'jianying', dir, nodeId: projectId })
    try {
      const handle = startJianyingExport(dir, { timeline, name: options.name, render: options.render,
        onProgress: (message) => motionJobs.progress(job, message.phase, message.progress, message.message) })
      motionJobs.update(job, { timelineRevision: timelineRevision(timeline), source: options.source })
      return motionJobs.attach(job, handle)
    } catch (error) {
      motionJobs.update(job, { status: 'failed', phase: 'failed', endedAt: new Date().toISOString(), error: messageOf(error) })
      throw error
    }
  }

  return {
    motionJobs, exactFrames, workspacePath, ensureMotionAssets, assertMotionEnvironment,
    exportSettings, prepareExportBackend, startJianyingJob,
  }
}

/**
 * 风格参考帧（约 40MB / 149 文件）也是不在包里的可选素材：第一次读帧时下载一次，
 * 之后从 `DrawAI 用户目录下的 resources/style-reference-frames/` 直接读。已经有本地集合（含用户自己
 * 放的、或用 DRAWAI_STYLE_REFERENCE_DIR 指定的）时完全不联网。
 */
export async function ensureMotionStyleFrames(reason) {
  if (styleFramesSummary().ready) return
  let lastPct = -1
  try {
    await requireStyleFrames({
      onProgress: (got, total) => {
        const pct = total ? Math.floor((got / total) * 100) : -1
        if (pct !== lastPct) {
          lastPct = pct
          console.error('[drawai] 正在下载风格参考帧素材包 ' + (pct >= 0 ? pct + '%' : (got / 1048576).toFixed(1) + 'MB'))
        }
      },
    })
    console.error('[drawai] 风格参考帧素材包就绪')
  } catch (err) {
    throw new Error('（' + reason + '）' + (err?.message || err))
  }
}

export function registerMotionTools({
  register, getAttachments, motionScope, policyFor, library, workspaceRootOf, agentAccess, locale,
  canvasProjectFor, queueMotionUiCommand,
  runtime: { motionJobs, exactFrames, workspacePath, ensureMotionAssets, assertMotionEnvironment,
    exportSettings, prepareExportBackend, startJianyingJob },
}) {
  const projectOutput = (dir, timeline) => {
    const { film, previous, stale } = motionJobs.filmFor(dir, timelineRevision(timeline))
    const job = film || previous
    if (!job) return null
    const info = outputInfo(job.output)
    return info && { ...info, timelineRevision: job.timelineRevision, stale }
  }

  // Only a render of this cut can supply evidence for the current timeline.
  // An explicitly chosen file may still be measured or used for comparison.
  const filmSource = (scope, dir, revision, file) => {
    const requested = file && workspacePath(scope, isAbsolute(file) ? file : joinPath(dir, file))
    const { film, previous } = motionJobs.filmFor(dir, revision, requested)
    if (film) return { file: workspacePath(scope, film.output), current: true, revision }
    if (requested) return { file: requested, current: false, revision: previous?.timelineRevision }
    throw new Error('当前版本还没有可用的整片。检查工程可用 motion_qa audit，需要成片时再用 motion_render start 导出。')
  }
  const verifyReview = (scope, dir, revision) => {
    if (policyFor(scope.sessionId)?.mode === 'read-only' || timelineRevision(readTimeline(dir)) !== revision)
      throw new Error('检查期间工程或权限已变化，请重新检查')
  }

  register({
    name: 'motion_project',
    description: '一份画布文档共用一个剪辑工程。create 创建或更新，open 读概览与文件，show 打开工作台，inspect 详查工程。creative 查询或更新创作设置，context 读写本期记录。analyze_reference 分析素材，feedback 和 evidence 用于实帧反馈。import 导入选区，import_* 导入文件，返回的 sourceId 可作 shotId。时间线用 motion_edit，详细参数见其 help 的 project 和 media 主题。',
    parameters: {
      action: { type: 'string', enum: ['create', 'open', 'inspect', 'context', 'creative', 'analyze_reference', 'feedback', 'evidence', 'show', 'theme', 'import', 'register_scene', 'import_image', 'import_video', 'import_lottie', 'import_html', 'import_glb'], required: true },
      content: { type: 'string', description: 'context 省略 file 列目录，指定 file 读文件。写 PROJECT.md 或 components/名称.js 时传 content、baseRevision、baseDigest。STYLE.md 只读。' },
      baseDigest: { type: 'string', description: '目标文件的 digest，新建用 missing。' },
      path: { type: 'string', description: '画布路径，省略时使用当前画布' },
      page: { type: 'number' },
      baseRevision: { type: 'string', description: '写入所依据的 revision，冲突后重读。' },
      reveal: { type: 'boolean', description: '写入后默认显示工作台，false 静默，show 始终打开。' },
      nodeIds: { type: 'array', items: { type: 'string' }, description: '当前页节点 ID。静态选区合成一份，单张图片或视频优先原件。' },
      animationId: { type: 'string', description: '包内动画 ID，默认初始动画或首项。' },
      file: { type: 'string', description: '工作区内原件路径。支持 PNG/JPEG、MP4/WebM/MOV/MKV、自包含 Lottie、GLB 和 HTML。register_scene 用工程根目录的 scene-*.tsx。格式限制见 motion_edit help 的 media。' },
      name: { type: 'string', description: '素材显示名称' },
      referenceIds: { type: 'array', items: { type: 'string' }, description: '场景可引用的图片来源 ID，通过 assets[id] 使用。' },
      evidenceId: { type: 'string', description: '重放或反馈用 motion_preview 返回的 proof.evidenceId。' },
      results: { type: 'array', items: { type: 'object', additionalProperties: true },
        description: 'feedback 带 baseRevision 和至多 4 条 {dimension,frame,status,detail,observed}。实际看过附件才传 observed:true，无画面时标 unrated。' },
      analysis: { type: 'object', additionalProperties: true, description: 'analyze_reference 参数 {frames?,area?,startFrame?,endFrame?}。来源帧最多 9 个，区域归一化。' },
      sourceId: { type: 'string', description: '分析参考用登记 ID。更新场景时可按 ID 或文件定位。' },
      durationFrames: { type: 'number', description: '场景上轨帧数，首次默认 5 秒。' },
      spec: {
        type: 'object',
        additionalProperties: true,
        properties: { width: { type: 'number' }, height: { type: 'number' }, fps: { type: 'number' }, duration: { type: 'number' } },
        description: '{width,height,fps,duration}，尺寸用像素，时长用秒，只更新所传字段。',
      },
      render: renderParameter('create 保存导出默认值，不改工程规格。width 和 height 成对设置，fps 可单设，传 null 恢复跟随工程。10 位指输出编码位深。后续用 motion_edit 的 set_render_settings 修改。'),
      prompt: { type: 'string', description: '写入 BRIEF.md 的目标或说明。' },
      theme: { type: 'string', description: '配色主题名，会生成 theme.ts。可选名称见 motion_edit help 的 project。' },
      themeTokens: {
        type: 'object',
        additionalProperties: true,
        properties: {
          page: { type: 'string' }, text: { type: 'string' }, muted: { type: 'string' }, accent: { type: 'string' },
          surface: { type: 'string' }, field: { type: 'string' }, border: { type: 'string' },
        },
        description: '自定义 #RRGGBB 色板 {page,text,muted,accent,surface,field,border}，优先于 theme。',
      },
      creative: { type: 'object', additionalProperties: true,
        description: 'create 或 creative 按需传 direction、avoid、mode、fidelity、clips 或 brief。仅为用户明确要求设置 requirements、required 规则和 lock。解锁用工作台。详见 motion_edit help 的 project。' },
      capabilities: { type: 'object', additionalProperties: true,
        description: '本次创作能力与试制观察，不持久化。' },
      clipId: { type: 'string', description: '读取片段偏好和建议。' },
      style: { type: 'string', description: 'mg_style 列出的整片风格 slug，如光影人物志 25-biography、假如系列 24-what-if。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      summary: { type: 'string', required: true },
      details: { type: 'string', required: true },
      image: { type: 'object', additionalProperties: false, properties: {
        attachmentId: { type: 'string', required: true }, mediaType: { type: 'string' }, bytes: { type: 'number' },
        width: { type: 'number' }, height: { type: 'number' }, name: { type: 'string' } } } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }, ...(value.image ? [{ type: 'image', attachment: value.image }] : [])] },
    async execute(args, exec) {
      const { scope, loaded } = await motionScope(args, exec)
      const readOnly = () => policyFor(scope.sessionId)?.mode === 'read-only'
      if (!loaded.exists) throw new Error('画布还没保存；先保存为 .drawai 文档')
      if (args.action === 'context') {
        const writing = args.content !== undefined
        if (agentAccess || (writing && readOnly())) throw new Error('当前会话不允许此工程记录操作')
        const { dir, lockKey } = library.location(scope.sessionId, loaded, workspaceRootOf(scope.sessionId), writing)
        return withCanvasProjectLock(lockKey || dir, () => {
          exec.signal?.throwIfAborted()
          const revision = timelineRevision(readTimeline(dir))
          if ((writing || args.baseRevision) && args.baseRevision !== revision) throw new Error('revision conflict，请重新读取工程')
          const data = projectContext(dir, args)
          return { summary: writing ? '已保存 ' + args.file : '工程创作记录与组件',
            details: JSON.stringify({ projectId: loaded.projectId, revision, ...data }) }
        })
      }
      if (args.action === 'feedback' || args.action === 'evidence') {
        if (agentAccess || readOnly()) throw new Error('请在可写 DSH 会话中复核试制记录')
        const { dir, lockKey } = library.location(scope.sessionId, loaded, workspaceRootOf(scope.sessionId), true)
        if (args.action === 'feedback') {
          return withCanvasProjectLock(lockKey || dir, () => {
            exec.signal?.throwIfAborted()
            if (readOnly()) throw new Error('当前会话已变更为只读')
            const timeline = readTimeline(dir)
            const proof = addFeedback(dir, timeline, { evidenceId: args.evidenceId, baseRevision: args.baseRevision, results: jsonArray(args.results) })
            const { suggestion, plan } = creativeOverview(dir, timeline, jsonObject(args.capabilities), proof.clipId)
            return { summary: proof.replay ? '已记录相同反馈，未重复计入' : '已核对 ' + proof.results.length + ' 项试制结果',
              details: JSON.stringify({ projectId: loaded.projectId, revision: timelineRevision(timeline), proof, suggestion, plan }) }
          })
        }
        const timeline = readTimeline(dir)
        const { image, ...proof } = getProof(dir, timeline, args.evidenceId)
        const { attachment, attachmentWarning } = await attachEvidence(getAttachments(), image, 'drawai-proof-' + args.evidenceId.slice(0, 12) + '.png')
        lockKey?.verify?.()
        if (attachment && !proof.attached) await withCanvasProjectLock(lockKey || dir, () => {
          confirmProofAttachment(dir, proof.evidenceId, proof.sheet.sha256)
          proof.attached = true
        })
        return { summary: proof.current ? '当前试制画面' : '历史画面，工程或输入已变化',
          details: JSON.stringify({ projectId: loaded.projectId, revision: timelineRevision(timeline), proof,
            returned: !!attachment, attachmentWarning }), ...(attachment && { image: attachment }) }
      }
      if (args.action === 'analyze_reference') {
        if (agentAccess || readOnly()) throw new Error('请使用 DSH 的可写会话进行参考分析')
        const { dir, lockKey } = library.location(scope.sessionId, loaded, workspaceRootOf(scope.sessionId), true)
        const timeline = readTimeline(dir)
        const revision = timelineRevision(timeline)
        if (args.baseRevision && args.baseRevision !== revision) throw new Error('revision conflict，请重新读取工程')
        const verify = () => {
          exec.signal?.throwIfAborted()
          lockKey?.verify?.()
          if (readOnly() || timelineRevision(readTimeline(dir)) !== revision) throw new Error('分析期间权限或工程已变化')
        }
        const { image, ...report } = await analyzeReference(dir, timeline, args.sourceId,
          args.analysis === undefined ? {} : jsonValue(args.analysis), { verify, writeCache: true, signal: exec.signal })
        const { attachment, attachmentWarning } = await attachEvidence(getAttachments(), image,
          'drawai-reference-' + report.analysisId.slice(0, 12) + '.png')
        verify()
        const attached = !!attachment?.attachmentId
        return { summary: image ? '参考画面 · ' + report.summary.frames.length + ' 帧' + (attached ? '' : ' · 无图像附件') :
          '参考结构 · 静态盘点 ' + report.summary.items.length + ' 个来源',
          details: JSON.stringify({ projectId: loaded.projectId, revision, ...report, attached, attachmentWarning }),
          ...(attached && { image: { attachmentId: String(attachment.attachmentId), mediaType: 'image/png',
            bytes: image.length, width: report.summary.sheet.width, height: report.summary.sheet.height } }) }
      }
      if (args.action === 'creative') {
        const { dir, lockKey } = library.location(scope.sessionId, loaded, workspaceRootOf(scope.sessionId), args.creative !== undefined)
        let timeline
        if (args.creative !== undefined) {
          if (readOnly()) throw new Error('当前会话为只读')
          const committed = await commitTimeline(dir, {
            lockKey, baseRevision: args.baseRevision, requireBase: true, creativeChange: true,
            mutate(current) {
              if (args.clipId && !current.tracks.some((t) => t.clips.some((c) => c.id === args.clipId))) throw new Error('镜头不存在')
              return reviseCreative(dir, current, jsonValue(args.creative))
            },
          })
          if (committed.conflict) throw new Error('revision conflict，请先重新读取创作设置')
          timeline = committed.timeline
        } else timeline = readTimeline(dir)
        const info = creativeOverview(dir, timeline, jsonObject(args.capabilities), args.clipId)
        return { summary: '创作建议 · ' + info.suggestion.label + ' · ' + info.issues.length + ' 项交付要求待核对',
          details: JSON.stringify({ projectId: loaded.projectId, revision: timelineRevision(timeline), ...info, ruleFields: briefFields }) }
      }
      if (args.action === 'inspect') {
        // canvasProjectFor creates a timeline and directories. A structural
        // inspection must leave even an uninitialized workspace untouched.
        const { dir } = library.location(scope.sessionId, loaded, workspaceRootOf(scope.sessionId))
        const timeline = readTimeline(dir)
        const report = inspectComposition(timeline, videoRuntimeState().ready, { isolatedScenes: !agentAccess })
        return { summary: '自动模式 · 预览 ' + (report.preview.backend || '无画面') + ' · 成片 ' +
          (report.film.backend || '无画面') + ' · ' + report.samples.length + ' 个候选帧',
          details: JSON.stringify({ projectId: loaded.projectId, revision: timelineRevision(timeline), ...report,
            creative: creativeOverview(dir, timeline, jsonObject(args.capabilities), args.clipId) }) }
      }
      const project = await canvasProjectFor(scope.sessionId, loaded)
      const dir = project.dir
      const specArg = jsonObject(args.spec)
      const styleArg = String(jsonValue(args.style) || '').trim()
      const themeTokensArg = jsonValue(args.themeTokens)
      const revealCommand = (reason) => args.reveal === false ? null
        : queueMotionUiCommand(scope, project, loaded.pageIndex, reason, { openWorkbench: true })
      const revealed = (command) => command
        ? { id: command.id, path: command.path, page: command.page, openWorkbench: command.openWorkbench !== false }
        : null

      if (args.action === 'theme') {
        if (readOnly()) throw new Error('当前会话为只读')
        const resolved = resolveTheme(themeTokensArg || args.theme)
        if (!resolved) throw new Error('请给 theme（主题名）或 themeTokens（一套色）。可选主题：' + listThemes().map((item) => item.name).join('、'))
        const written = await withCanvasProjectLock(project.lockKey, async () => {
          const current = readTimeline(dir)
          if (typeof args.baseRevision === 'string' && args.baseRevision && args.baseRevision !== timelineRevision(current)) {
            throw new Error('revision conflict：工程已被修改，请重新 motion_project {action:"open"} 后再换主题')
          }
          if (current.creative?.locks?.some((v) => v.kind === 'clip')) throw new Error('已有锁定的画面段，请先在工作台核对整片主题')
          return writeTheme(dir, resolved)
        })
        const command = revealCommand('motion_project:theme')
        return { summary: '已换主题：' + written.name + (command ? '；已请求打开画布与剪辑工作台' : ''),
          details: JSON.stringify({ dir, projectId: project.projectId, theme: written, themes: listThemes(), uiCommand: revealed(command) }) }
      }

      if (args.action === 'open') {
        const timeline = readTimeline(dir)
        return { summary: '剪辑工程 ' + dir, details: JSON.stringify({ dir, projectId: project.projectId, timeline, files: listFiles(dir),
          creative: creativeSummary(timeline, jsonObject(args.capabilities)), revision: timelineRevision(timeline),
          theme: readTheme(dir), output: projectOutput(dir, timeline) }) }
      }

      if (args.action === 'show') {
        const timeline = readTimeline(dir)
        const command = queueMotionUiCommand(scope, project, loaded.pageIndex, 'motion_project:show', { openWorkbench: true })
        return { summary: '已请求打开画布与剪辑工作台：' + (scope.path || dir),
          details: JSON.stringify({ dir, projectId: project.projectId, page: loaded.pageIndex + 1,
            timeline, files: listFiles(dir), theme: readTheme(dir), output: projectOutput(dir, timeline),
            uiCommand: revealed(command) }) }
      }

      if (args.action === 'register_scene') {
        if (readOnly()) throw new Error('当前会话为只读')
        workspacePath(scope, dir)
        const committed = await registerSceneSource(dir, {
          file: args.file, name: args.name, sourceId: args.sourceId, durationFrames: args.durationFrames, referenceIds: args.referenceIds,
          lockKey: project.lockKey, baseRevision: args.baseRevision,
        })
        if (committed.conflict) throw new Error('revision conflict：重新读取工程后再登记场景')
        const command = revealCommand('motion_project:register_scene')
        return { summary: '场景素材已登记：' + committed.source.name,
          details: JSON.stringify({ dir, projectId: project.projectId, revision: committed.revision,
            sourceId: committed.source.id, source: committed.source, uiCommand: revealed(command) }) }
      }

      if (['import_lottie', 'import_html', 'import_glb'].includes(args.action)) {
        if (readOnly()) throw new Error('当前会话为只读')
        const html = args.action === 'import_html'
        const glb = args.action === 'import_glb'
        const label = glb ? 'GLB' : html ? 'HTML' : 'Lottie'
        const packed = !glb && !html && /\.lottie$/i.test(args.file)
        const extension = glb ? /\.glb$/i : html ? /\.html?$/i : /\.(?:json|lottie)$/i
        if (typeof args.file !== 'string' || !extension.test(args.file))
          throw new Error(args.action + ' 需要工作区内的 ' + (glb ? 'GLB' : html ? 'HTML' : 'JSON 或 .lottie') + ' 文件')
        workspacePath(scope, dir)
        const file = workspacePath(scope, resolvePath(project.root, args.file))
        const info = await stat(file)
        if (!info.isFile() || info.size > (glb ? MAX_GLB_BYTES : html ? MAX_HTML_BYTES : packed ? MAX_DOTLOTTIE_BYTES : MAX_LOTTIE_BYTES))
          throw new Error(glb ? 'GLB 模型不能超过 1 MiB' : html ? 'HTML 动画不能超过 192 KiB' : packed ? 'dotLottie 不能超过 2 MiB' : 'Lottie JSON 不能超过 512 KiB')
        const bytes = await readFile(file)
        const pack = packed ? await readDotLottie(bytes, {
          animationId: args.animationId, decompress: (data, length) => inflateLottieEntry(data, { maxOutputLength: length }),
        }) : null
        const sourceText = glb || packed ? '' : bytes.toString('utf8').replace(/^\uFEFF/, '')
        const graphic = glb ? importGlb(bytes) : html ? compileWebScene(parseHtmlFragment(sourceText)) : { preset: 'lottie', animation: pack?.animation || parseProjectJson(sourceText) }
        const name = String(args.name || basenamePath(file, extnamePath(file))).trim().slice(0, 100)
        const committed = await commitTimeline(dir, {
          lockKey: project.lockKey, baseRevision: args.baseRevision,
          operations: [{ op: 'create_graphic', name, graphic }],
        })
        if (committed.conflict) throw new Error('revision conflict，请重新读取工程后再导入 ' + label)
        const sourceId = committed.applied[0].sourceId
        const source = committed.timeline.shots.find((shot) => shot.id === sourceId)
        const command = revealCommand('motion_project:' + args.action)
        return { summary: '已导入 ' + label + (glb ? ' 模型「' : ' 动画「') + source.name + '」',
          details: JSON.stringify({ dir, projectId: project.projectId, revision: committed.revision,
            sourceId, name: source.name, sourceDurationFrames: source.sourceDurationFrames, fps: graphic.animation?.fr,
            width: graphic.scene?.width ?? graphic.animation?.w, height: graphic.scene?.height ?? graphic.animation?.h,
            ...(glb && { geometry: glbSummary(graphic.glb) }),
            ...(graphic.animation && { editable: lottieSummary(graphic.animation) }),
            ...(pack && { selected: pack.selected, animationIds: pack.ids, omitted: pack.omitted }),
            uiCommand: revealed(command) }) }
      }

      if (args.action === 'import_image' || args.action === 'import_video') {
        const image = args.action === 'import_image'
        if (image && agentAccess) throw new Error('请在 DSH 工作区登记图片')
        if (readOnly()) throw new Error('当前会话为只读')
        if (typeof args.file !== 'string' || !args.file.trim()) throw new Error(args.action + ' 需要工作区内的文件路径')
        workspacePath(scope, dir)
        const file = workspacePath(scope, resolvePath(project.root, args.file))
        const imported = await (image ? importLocalImage : importLocalVideo)({ projectDir: dir, file, name: args.name,
          lockKey: project.lockKey, baseRevision: args.baseRevision })
        const source = imported.sources[0]
        const command = revealCommand('motion_project:' + args.action)
        const label = image ? '图片' : '视频'
        return { summary: (imported.duplicates.length ? '复用已导入' + label + '：' : label + '已导入：') + source.name,
          details: JSON.stringify({ dir, projectId: project.projectId, revision: timelineRevision(imported.timeline),
            sourceId: source.id, source, uiCommand: revealed(command) }) }
      }

      if (args.action === 'import') {
        if (readOnly()) throw new Error('当前会话为只读')
        const ids = [...new Set((Array.isArray(args.nodeIds) ? args.nodeIds : []).map(String).filter(Boolean))]
        if (!ids.length) throw new Error('import 需要 nodeIds（当前画布页要加入剪辑工程的节点）')
        const item = canvasMotionItem(loaded.doc, { nodeIds: ids }, (nodes, edges) => {
          const built = buildExportSvg({ ...loaded.doc, nodes, edges }, { background: 'transparent', padding: 0 })
          if (!built || built.stats.nodes === 0) throw new Error('选区范围内没有可导出的内容')
          return { width: built.width, height: built.height, snapshot: built.svg }
        })
        const included = new Set(item.nodeIds)
        item.elements = loaded.doc.nodes.filter((node) => included.has(node.id)).slice(0, 200).map((node) => ({
          id: String(node.id),
          type: node.data?.mediaKind || (node.style?.includes('text') ? 'text' : node.style?.includes('image') ? 'image' : 'shape'),
          label: String(node.label || '').split('\n')[0].slice(0, 120),
          bounds: {
            x: Number(node.x) || 0,
            y: Number(node.y) || 0,
            width: Math.max(1, Number(node.w) || 1),
            height: Math.max(1, Number(node.h) || 1),
          },
        }))
        const imported = await importCanvasSources({ projectDir: dir, drawioAbs: loaded.absolute, items: [item],
          lockKey: project.lockKey, baseRevision: typeof args.baseRevision === 'string' ? args.baseRevision : undefined })
        const command = revealCommand('motion_project:import')
        return { summary: '已加入剪辑素材：' + (item.type === 'audio' ? item.label : imported.sources.map((s) => s.name || s.label || s.id).join('、')) +
            (command ? '；已请求打开画布与剪辑工作台' : ''),
          details: JSON.stringify({ dir, projectId: project.projectId, sources: imported.sources,
            ...(imported.cues.length && { cues: imported.cues }), revision: timelineRevision(imported.timeline),
            uiCommand: revealed(command),
            next: item.type === 'audio' ? '已按画布节点设置加入音轨。' : '在剪辑工作台素材区把素材添加到播放头（主轨或叠加轨），预览后导出。' }) }
      }

      if (readOnly()) throw new Error('当前会话为只读')
      let timeline = readTimeline(dir)
      const observedRevision = timelineRevision(timeline)
      const style = styleArg ? resolveMgStyle(mgStyleCatalog, styleArg) : null
      const resolvedTheme = themeTokensArg || args.theme ? resolveTheme(themeTokensArg || args.theme) : null
      if ((themeTokensArg || args.theme) && !resolvedTheme) throw new Error('配色主题无效')
      const prompt = args.prompt === undefined ? null : '# 剪辑工程\n\n' + String(args.prompt || '').slice(0, 12000) + '\n'
      const committed = await commitTimeline(dir, {
        lockKey: project.lockKey,
        baseRevision: typeof args.baseRevision === 'string' && args.baseRevision ? args.baseRevision : observedRevision,
        creativeChange: args.creative !== undefined,
        mutate(current) {
          let next = current
          if (Object.keys(specArg).length) next = updateProjectSpec(next, specArg)
          if (args.render !== undefined) next = applyRenderSettingsPatch(next, jsonValue(args.render))
          if (style) {
            prepareStyleGuide(dir, style.slug)
            next = withTimelineStyle(next, style)
          }
          if (resolvedTheme) next = { ...next, theme: resolvedTheme }
          if (args.creative !== undefined) next = reviseCreative(dir, next, jsonValue(args.creative))
          return next
        },
        afterCommit() {
          if (style) writeTimelineStyleFiles(dir, style)
          if (resolvedTheme) writeTheme(dir, resolvedTheme)
          if (prompt !== null) writeFileSync(joinPath(dir, 'BRIEF.md'), prompt, 'utf8')
        },
      })
      if (committed.conflict) {
        throw new Error('revision conflict：baseRevision 是 ' + args.baseRevision + '，当前是 ' + committed.previousRevision
          + '。重新 motion_project {action:"open"} 后再改，不能覆盖别人的修改。')
      }
      timeline = committed.timeline
      registerProject(dir)
      const command = revealCommand('motion_project:create')
      return { summary: '剪辑工程已就绪：' + basenamePath(dir) + '（' + timeline.tracks.reduce((sum, track) => sum + track.clips.length, 0) + ' 个片段 / ' + (timeline.durationInFrames / timeline.fps).toFixed(2) + ' 秒）' +
          (command ? '；已请求打开画布与剪辑工作台' : ''),
        details: JSON.stringify({ dir, projectId: project.projectId, timeline, files: listFiles(dir), theme: readTheme(dir),
          style: timeline.style || null, revision: timelineRevision(timeline),
          creative: creativeSummary(timeline, jsonObject(args.capabilities)), uiCommand: revealed(command), output: projectOutput(dir, timeline) }) }
    },
  })

  // 统一时间线命令层：AI 不模拟鼠标，也不直接改 timeline.json。
  // 一个工具承载读取、批量操作和结构校验，避免把十几个原子命令各暴露成一个工具。
  register({
    name: 'motion_edit',
    description: 'get 取对象 ID 和 revision，query 分页查询。apply 按顺序整批编辑，dryRun 可预演。用工作台复制的 frameRef 查询或修改一个关键帧。undo/redo 撤销或重做，history 查记录，validate 验证。assist 提供排版辅助，assignment 领取任务，propose 提交单镜头候选。help 按主题查参数和例子，无需工程。',
    parameters: {
      action: { type: 'string', enum: ['help', 'get', 'query', 'assist', 'assignments', 'assignment', 'propose', 'proposals', 'apply', 'validate', 'history', 'undo', 'redo'], required: true },
      assignmentId: { type: 'string', description: '领取和交稿用 assignments 返回的任务 ID。' },
      taskAction: { type: 'string', enum: ['claim', 'renew', 'release'], description: 'assignment 领取、续期或归还，领取有效期 30 分钟' },
      claimId: { type: 'string', description: '本连接领取的任务凭据。' },
      path: { type: 'string', description: '画布路径，省略时使用当前画布' },
      page: { type: 'number' },
      assist: { type: 'object', additionalProperties: true,
        description: '按 {title,subtitle,assetId,cueId} 或 {totalFrames,sections} 生成可编辑命令并试排，不改原稿。详见 help 的 assist。' },
      requestId: { type: 'string', description: 'assignment、propose 用唯一 ID，重试复用。限 96 个字母、数字、短横线或下划线。' },
      baseRevision: { type: 'string', description: 'apply、undo、redo、propose 传最新 revision。使用 frameRef 时可省略，传入须与锚点一致。' },
      frameRef: {
        oneOf: [
          { type: 'object', additionalProperties: false, properties: {
            projectId: { type: 'string', required: true }, revision: { type: 'string', required: true },
            clipId: { type: 'string', required: true }, elementId: { type: 'string' }, cueId: { type: 'string' },
            globalFrame: { type: 'integer', required: true }, localFrame: { type: 'integer', required: true },
          } },
          { type: 'string' },
        ],
        description: '工作台复制的帧锚点对象或 JSON 字符串。query 默认查 clips，可选 keyframes、elements、subtitles、audio、assets、tracks。apply 配合 keyframe。不可混用 operations、ids 或 range。过期后重新复制。',
      },
      keyframe: {
        type: 'object', additionalProperties: false, properties: {
          property: { type: 'string', required: true }, value: { type: 'number', required: true }, easing: { type: 'string' },
        },
        description: '仅用于 apply + frameRef，如 {property:"opacity",value:0.8}。锚点含 elementId 时修改该元素，否则修改片段。',
      },
      query: {
        type: 'object',
        additionalProperties: true,
        properties: {
          select: { type: 'string', enum: ['project', 'tracks', 'clips', 'instances', 'assets', 'code', 'audio', 'subtitles', 'groups', 'scenes', 'placeholders', 'transitions', 'elements', 'keyframes', 'all', 'render', 'qa', 'quality', 'history'] },
          range: {
            type: 'object',
            additionalProperties: false,
            properties: { startFrame: { type: 'number' }, endFrame: { type: 'number' } },
          },
          file: { type: 'string', description: '按行读取 source、module.名称 或 pass.名称' },
          ids: { type: 'array', items: { type: 'string' } },
          limit: { type: 'number' },
          cursor: { type: 'string' },
        },
        description: '按 select、ids 和整片帧范围 [startFrame,endFrame) 分页。limit 默认 50，上限 200，续查用 nextCursor。',
      },
      select: { type: 'string', description: '查询类型或帮助主题。help 可选 overview、project、assist、timeline、frameRef、code、graphics、animation、media、sequence、editing。' },
      range: { type: 'object', additionalProperties: true, description: 'query.range 的顶层简写 {startFrame,endFrame}' },
      ids: { type: 'array', items: { type: 'string' }, description: 'query.ids 的顶层简写' },
      limit: { type: 'number' },
      cursor: { type: 'string' },
      operations: {
        oneOf: [{ type: 'array', items: { type: 'json' } }, { type: 'string' }],
        description: '最多 200 项，如 [{op:"update_clip",clipId:"c1",patch:{opacity:0.8}}]。关键帧相对片段，代码场景写入前自动试绘。用 {op:"set_render_settings",patch:{fps:60}} 修改导出默认值。',
      },
      codeRepairs: { type: 'array', items: { type: 'json' },
        description: '至多两项 {sourceId,file,source}，仅用于对应的试绘错误。' },
      dryRun: { type: 'boolean', description: '预检操作并返回摘要，不写入。' },
      description: { type: 'string', description: '写入历史的事务说明。' },
      transactionId: { type: 'string', description: '默认撤销或重做当前版本最近一笔。' },
      includeTimeline: { type: 'boolean', description: 'get 同时返回完整时间线。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: { summary: { type: 'string', required: true },
      details: { type: 'string', required: true },
      image: { type: 'object', additionalProperties: false, properties: {
        attachmentId: { type: 'string', required: true }, mediaType: { type: 'string' }, bytes: { type: 'number' },
        width: { type: 'number' }, height: { type: 'number' } } } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }, ...(value.image ? [{ type: 'image', attachment: value.image }] : [])] },
    async execute(args, exec) {
      const action = String(args.action || '')
      if (args.frameRef !== undefined && !['query', 'apply'].includes(action)) throw Error('frameRef 仅用于 query 或 apply')
      if (args.keyframe !== undefined && (args.frameRef === undefined || action !== 'apply')) throw Error('keyframe 需要 apply 和 frameRef')
      if (action === 'help') return motionEditHelp(args.select, locale)
      const { scope, dir, projectId, project } = await motionProjectOf(args, exec)
      const timeline = readTimeline(dir)
      const revision = timelineRevision(timeline)
      const point = motionFrame(args, { timeline, projectId, currentRevision: revision })
      if (action === 'assignments' || action === 'assignment') {
        const actor = assignmentActor(scope.sessionId, agentAccess)
        const candidates = () => listCandidates(dir)
        const verify = () => {
          if (policyFor(scope.sessionId)?.mode === 'read-only') throw Error('只读会话不能领取镜头任务')
          agentAccess?.verify()
          exec.signal?.throwIfAborted?.()
        }
        verify()
        if (action === 'assignments') {
          const tasks = listAssignments(dir, { actor, candidates: candidates() })
          return { summary: '可见镜头任务 ' + tasks.length + ' 项', details: JSON.stringify({ projectId, revision, tasks }) }
        }
        const result = await workAssignment(dir, { actor, candidates, lockKey: project.lockKey, verify,
          action: args.taskAction, id: args.assignmentId, claimId: args.claimId, requestId: args.requestId })
        return { summary: '镜头任务 · ' + result.task.clipId + ' · ' + result.task.status, details: JSON.stringify({ projectId, ...result }) }
      }
      if (action === 'proposals') {
        const candidates = listCandidates(dir)
        return { summary: '候选记录 ' + candidates.length + ' 份', details: JSON.stringify({ revision, projectId, candidates }) }
      }
      if (action === 'propose') {
        const verify = () => {
          if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读，不能提交候选')
          agentAccess?.verify()
          exec.signal?.throwIfAborted?.()
        }
        verify()
        if (typeof args.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(args.requestId)) throw Error('提交候选需要唯一 requestId')
        const author = agentAccess?.author || 'DSH'
        const result = await proposeCandidate(dir, { lockKey: project.lockKey, baseRevision: args.baseRevision,
          author, verify, requestKey: decisionHash([agentAccess?.principal || scope.sessionId, args.requestId]),
          assignment: args.assignmentId !== undefined || args.claimId !== undefined
            ? { actor: assignmentActor(scope.sessionId, agentAccess), assignmentId: args.assignmentId, claimId: args.claimId }
            : undefined,
          operations: jsonArray(args.operations), description: args.description })
        return { summary: '候选已记录 · ' + result.candidate.clipId + ' · 原片保持不变', details: JSON.stringify({ projectId, revision, ...result }) }
      }
      if (action === 'assist') {
        const input = jsonValue(args.assist)
        if (input?.autoPlace && !agentAccess && policyFor(scope.sessionId)?.mode === 'read-only')
          throw new Error('当前会话为只读，省略 autoPlace 可仅根据排期和字幕试排')
        const result = await assistWithPlacement(dir, timeline, input, { signal: exec.signal, verify() {
          agentAccess?.verify()
          if (timelineRevision(readTimeline(dir)) !== revision) throw new Error('试排期间工程已变化，请重新读取')
        } })
        return { summary: '辅助编排 ' + result.ranges.length + ' 段 · 尚未写入',
          details: JSON.stringify({ revision, projectId, ...result }) }
      }
      if (action === 'get') {
        const view = summarizeTimeline(timeline)
        const details = { dir, projectId, revision, ...view, creative: creativeSummary(timeline) }
        if (args.includeTimeline === true) details.timeline = commandTimelineData(timeline)
        return {
          summary: '时间线 ' + view.trackCount + ' 轨 / ' + view.clipCount + ' 片段 / ' + view.durationSeconds.toFixed(2) + ' 秒 · revision ' + revision,
          details: JSON.stringify(details),
        }
      }
      if (action === 'query') {
        const query = motionQuery(args, point)
        const select = String(query.select || 'project')
        if (['render', 'qa', 'quality', 'history'].includes(select)) {
          const limit = Math.max(1, Math.min(200, Math.round(Number(query.limit) || 20)))
          const ids = new Set((Array.isArray(query.ids) ? query.ids : []).map(String).filter(Boolean))
          let rows
          if (select === 'render') {
            rows = motionJobs.list(dir).filter((job) => !ids.size || ids.has(job.id)).map((job) => ({
              id: job.id, kind: job.kind, status: job.status, phase: job.phase, progress: job.progress,
              createdAt: job.createdAt, endedAt: job.endedAt, error: job.error || null,
              output: job.output || null, timelineRevision: job.timelineRevision || job.revision || null,
              frames: job.frames || null,
            }))
          } else if (select === 'qa' || select === 'quality') {
            const report = select === 'qa' ? readQaReport(dir) : readQualityReport(dir)
            rows = report ? [reportForRevision(report, revision)] : []
          } else {
            rows = transactionHistoryView(dir, { limit })
          }
          const offset = Number(/^offset:(\d+)$/.exec(String(query.cursor || ''))?.[1] || 0)
          if (!Number.isInteger(offset) || offset < 0) throw new Error('query.cursor 无效')
          const page = rows.slice(offset, offset + limit)
          if (offset > rows.length) throw new Error('query.cursor 超出结果范围')
          const details = {
            dir, projectId, revision, select, range: query.range ? normalizeQueryRange(query.range) : null,
            items: page, total: rows.length, offset, limit,
            nextCursor: offset + page.length < rows.length ? 'offset:' + (offset + page.length) : null,
          }
          return {
            summary: '查询 ' + select + '：' + page.length + ' 项 / 共 ' + rows.length + ' 项 · revision ' + revision,
            details: JSON.stringify(details),
          }
        }
        const result = queryTimeline(timeline, query, readTheme(dir))
        const details = { dir, projectId, revision, ...(point && { frameRef: point.ref }), ...result }
        return {
          summary: '查询 ' + result.select + '：' + result.total + ' 项'
            + (result.nextCursor ? '（还有下一页）' : '') + ' · revision ' + revision,
          details: JSON.stringify(details),
        }
      }
      if (action === 'history') {
        const limit = Math.max(1, Math.min(100, Math.round(Number(args.limit) || 20)))
        const transactions = transactionHistoryView(dir, { limit })
        const candidates = undoRedoCandidates(dir, revision)
        return {
          summary: '事务历史 ' + transactions.length + ' 笔 · revision ' + revision,
          details: JSON.stringify({
            dir, projectId, revision, transactions,
            undoable: candidates.undo ? candidates.undo.id : null,
            redoable: candidates.redo ? candidates.redo.id : null,
          }),
        }
      }
      if (action === 'validate') {
        const report = validateProjectTimeline(timeline)
        const structured = {
          success: report.errors.length === 0,
          revision,
          errors: report.errors.map((item, index) => ({ index, severity: 'error', ...item })),
          warnings: report.warnings.map((item, index) => ({ index, severity: 'warning', ...item })),
        }
        return {
          summary: report.errors.length
            ? '工程校验失败：' + report.errors.length + ' 个错误 / ' + report.warnings.length + ' 个提醒'
            : '工程校验通过' + (report.warnings.length ? '（' + report.warnings.length + ' 个提醒）' : ''),
          details: JSON.stringify({ dir, projectId, ...structured }),
        }
      }
      if (action === 'undo' || action === 'redo') {
        if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读，不能撤销或重做时间线')
        if (typeof args.baseRevision !== 'string' || !args.baseRevision) {
          throw new Error(action + ' 需要 baseRevision：先调用 motion_edit {action:"get"}')
        }
        let outcome = null
        await withCanvasProjectLock(project.lockKey, async () => {
          const current = readTimeline(dir)
          const currentRevision = timelineRevision(current)
          if (currentRevision !== args.baseRevision) {
            throw new Error('revision conflict：baseRevision 是 ' + args.baseRevision + '，当前是 ' + currentRevision
              + '。重新 motion_edit {action:"get"} 后再' + (action === 'undo' ? '撤销' : '重做'))
          }
          const candidates = undoRedoCandidates(dir, currentRevision)
          let entry = candidates[action] || null
          const requested = typeof args.transactionId === 'string' ? args.transactionId.trim() : ''
          if (requested) {
            entry = transactionById(dir, requested)
            if (!entry) throw new Error('找不到事务：' + requested)
            if (action === 'undo' && (entry.undoneAt || entry.revision !== currentRevision)) {
              throw new Error('事务 ' + requested + ' 不是当前 revision 可撤销的事务')
            }
            if (action === 'redo' && (!entry.undoneAt || entry.baseRevision !== currentRevision)) {
              throw new Error('事务 ' + requested + ' 不是当前 revision 可重做的事务')
            }
          }
          if (!entry) throw new Error('当前 revision 没有可' + (action === 'undo' ? '撤销' : '重做') + '的事务')
          const target = action === 'undo' ? entry.before : entry.after
          const committed = await commitTimeline(dir, {
            assumeLock: true, lockKey: project.lockKey,
            baseRevision: currentRevision,
            timeline: target,
          })
          if (committed.conflict) throw new Error('revision conflict：事务目标已过期，请重新读取工程')
          markTransactionUndone(dir, entry.id, committed.revision, { redo: action === 'redo' })
          const affected = diffTimelines(current, committed.timeline)
          outcome = {
            dir, projectId, success: true, transactionId: entry.id, action,
            previousRevision: currentRevision, revision: committed.revision,
            affected, timeline: summarizeTimeline(committed.timeline),
          }
        })
        return {
          summary: (action === 'undo' ? '已撤销' : '已重做') + '事务 ' + outcome.transactionId + ' · revision ' + outcome.revision,
          details: JSON.stringify(outcome),
        }
      }
      if (action !== 'apply') throw new Error('motion_edit.action 只能是 get / query / assist / propose / proposals / apply / validate / history / undo / redo')
      if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读，不能修改时间线')
      const baseRevision = point ? point.ref.revision : args.baseRevision
      const operations = point ? [frameRefOperation(point, args.keyframe)] : [...expandSceneEdits(jsonArray(args.operations), timeline.fps)]
      if (!operations.length) throw new Error('apply 需要非空 operations')
      if (typeof baseRevision !== 'string' || !baseRevision) throw new Error('apply 需要 baseRevision：先调用 motion_edit {action:"get"}')
      if (operations.length > 200) throw new Error('一次最多执行 200 个时间线操作')

      const verifyDraft = () => {
        agentAccess?.verify()
        project.lockKey?.verify?.()
        exec.signal?.throwIfAborted?.()
        if (policyFor(scope.sessionId)?.mode === 'read-only') throw Error('当前会话为只读')
        if (timelineRevision(readTimeline(dir)) !== baseRevision) throw Error('revision conflict，试绘期间工程已变化')
      }
      const checked = args.dryRun === true ? null : await checkCodeBatch(dir, operations, {
        timeline, verify: verifyDraft, signal: exec.signal, isolatedScenes: !agentAccess,
        repairs: jsonArray(args.codeRepairs),
        draft: () => commitTimeline(dir, { lockKey: project.lockKey, operations, baseRevision, dryRun: true }),
      })
      if (checked?.report.status === 'failed') {
        return {
          summary: '代码试绘失败，整批未写入。' + checked.report.issue.message,
          details: JSON.stringify({ success: false, projectId, revision, codePreview: checked.report,
            retry: { action: 'apply', baseRevision: revision, hint: '根据 issue 修正后重交整组 operations，原稿与撤销历史未变。' } }),
        }
      }
      let transaction = null
      let affected = null
      let historyWarning = null
      const committed = await commitTimeline(dir, {
        lockKey: project.lockKey,
        baseRevision,
        operations,
        dryRun: args.dryRun === true,
        reviewedRevision: checked?.revision,
        beforeWrite() {
          agentAccess?.verify()
          if (policyFor(scope.sessionId)?.mode === 'read-only') throw Error('当前会话为只读，不能修改时间线')
          exec.signal?.throwIfAborted?.()
        },
        afterCommit(saved, context) {
          if (context.revision === context.previousRevision) return
          affected = diffTimelines(context.current, saved)
          try {
            transaction = appendTransaction(dir, {
              kind: 'edit',
              description: typeof args.description === 'string' ? args.description.trim().slice(0, 500) : '',
              baseRevision: context.previousRevision,
              revision: context.revision,
              operations,
              applied: context.applied,
              affected,
              before: context.current,
              after: saved,
            })
          } catch (error) {
            historyWarning = {
              code: 'history_write_failed',
              message: '时间线已保存，但事务历史写入失败；本次修改暂时不能跨会话撤销：' + (error?.message || String(error)),
            }
            context.warnings.push(historyWarning)
          }
        },
      })
      if (committed.conflict) {
        throw new Error('revision conflict：baseRevision 是 ' + baseRevision + '，当前是 ' + committed.previousRevision
          + '。重新 motion_edit {action:"get"} 后再改，不能覆盖别人的修改。')
      }
      if (!affected) affected = diffTimelines(timeline, committed.timeline)
      const baseDetails = {
        success: true, dir, projectId, previousRevision: committed.previousRevision, revision: committed.revision,
        ...(point && { frameRef: { ...point.ref, revision: args.dryRun === true ? revision : committed.revision } }),
        applied: committed.applied, warnings: committed.warnings, dryRun: args.dryRun === true,
        transactionId: args.dryRun === true ? null : transaction?.id || null,
        affected, historyWarning, timeline: summarizeTimeline(committed.timeline),
      }
      if (args.dryRun === true) {
        return {
          summary: '试运行通过：' + committed.applied.length + ' 个操作，未写盘 · revision ' + committed.revision,
          details: JSON.stringify(baseDetails),
        }
      }
      const { attachment, attachmentWarning } = await attachEvidence(getAttachments(), checked?.image, 'drawai-code.png')
      if (checked) baseDetails.codePreview = { ...checked.report, attachmentWarning }
      return {
        ...(attachment && { image: attachment }),
        summary: (checked?.revision ? '代码试绘通过 · ' : '') + '已应用 ' + committed.applied.length + ' 个时间线操作 · revision ' + committed.revision
          + (committed.warnings.length ? '（' + committed.warnings.length + ' 个提醒）' : ''),
        details: JSON.stringify({ ...baseDetails, revisionChanged: committed.revision !== committed.previousRevision }),
      }
    },
  })

  // 画布规格三块：【分镜表】/【风格】/【旁白】。
  //
  // 以前这三块只活在对话里（或 storyboard.md 里），于是"分镜表"在画布上就变成
  // **一镜一个文本节点**——八镜八条，谁也不觉得那是一张表，motion_project 也读不到。
  // 这里给一个工具：建（scaffold）、读（read）、验（validate）。
  register({
    name: 'motion_spec',
    description: '可选的画布分镜表、风格与旁白文字。scaffold 生成 diagram_apply 操作，read 或 validate 核对文字块。剪辑以时间线为准。',
    parameters: {
      action: { type: 'string', enum: ['scaffold', 'read', 'validate'], required: true },
      path: { type: 'string', description: '默认当前画布。' },
      nodeId: { type: 'string', description: '文字块锚点，可省略。' },
      page: { type: 'number' },
      storyboard: {
        oneOf: [{ type: 'array', items: { type: 'json' } }, { type: 'string' }],
        description: '[{intent,onScreen,copy,card,durationFrames}] 或 Markdown 表。',
      },
      style: {
        oneOf: [{ type: 'string' }, { type: 'object', additionalProperties: true }],
        description: '文本或 {palette,fonts,materials}。',
      },
      narration: { type: 'string', description: '按 ## shot-N 分节，一句一行。' },
      spec: {
        type: 'object',
        additionalProperties: true,
        properties: { width: { type: 'number' }, height: { type: 'number' }, fps: { type: 'number' }, duration: { type: 'number' } },
        description: '{width,height,fps,duration}，默认 1280×720、30fps、5 秒。',
      },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: { summary: { type: 'string', required: true }, details: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }] },
    async execute(args, exec) {
      const { scope, loaded } = await motionScope(args, exec)
      const node = args.nodeId ? loaded.doc.nodes.find((item) => item.id === args.nodeId) : null
      if (args.nodeId && !node) throw new Error('找不到规格块锚点节点 ' + args.nodeId)
      const defaults = readSpec({
        width: 1280, height: 720, fps: 30, duration: 5,
        ...(node?.data?.motion || {}),
      })
      const patch = readWorkbenchSpec(jsonObject(args.spec), defaults)
      const fps = patch.fps ?? defaults.fps
      const spec = { ...defaults, ...patch, fps, totalFrames: patch.durationInFrames ?? Math.round(defaults.duration * fps) }
      if (args.action === 'scaffold') {
        if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
        const built = scaffoldOps(loaded.doc, { videoNode: node, storyboard: jsonValue(args.storyboard), style: jsonValue(args.style),
          narration: args.narration, fps: spec.fps, totalFrames: spec.totalFrames })
        if (built.ops.length === 0) {
          return { summary: '规格块已经齐了（' + built.already.join('、') + '），不必再建',
            details: JSON.stringify({ already: built.already, next: '直接 read / validate；要改就用 diagram_apply 的 setLabel' }) }
        }
        return { summary: '已生成 ' + built.ops.length + ' 个规格节点的 ops（' + built.created.join('、') + '）',
          details: JSON.stringify({ ops: built.ops, created: built.created,
            next: '把 ops 原样传给 diagram_apply（layout:"none"），然后 motion_spec{action:"validate"} 验一遍；分镜表只有这一张，每镜写成表里的一行。' }) }
      }
      if (args.action === 'validate') {
        const result = validateCanvasSpec(loaded.doc, { spec })
        return { summary: result.errors.length === 0
            ? '规格没问题' + (result.warnings.length ? '（' + result.warnings.length + ' 条提醒）' : '')
            : '规格有 ' + result.errors.length + ' 个问题要先修',
          details: JSON.stringify({ errors: result.errors, warnings: result.warnings,
            nodes: result.read.nodes, rows: result.read.storyboard.length,
            next: result.errors.length ? '先 motion_spec{action:"scaffold"} 补一张【分镜表】/修掉重复节点，再用 diagram_apply setLabel 改表内容' : '' }) }
      }
      const read = readCanvasSpec(loaded.doc, { fps: spec.fps })
      return { summary: '画布规格：分镜 ' + read.storyboard.length + ' 行'
          + (read.nodes.style ? ' · 风格 ' + Object.keys(read.style.tokens).length + ' 个色' : '')
          + (read.nodes.narration ? ' · 旁白 ' + read.narration.sections.length + ' 节' : '')
          + (read.problems.length ? ' · ' + read.problems.length + ' 个问题' : ''),
        details: JSON.stringify({ storyboard: read.storyboard, style: read.style, narration: read.narration,
          nodes: read.nodes, problems: read.problems }) }
    },
  })

  // 显式准备视频环境：把"装 260MB 运行时 + 110MB FFmpeg"从 preview 的 await 里挪到一次用户看得见的调用。
  register({
    name: 'motion_setup',
    description: 'status 只读检查 Remotion 和 FFmpeg。prepare 联网安装缺失组件（首次约 260 MB 和 110 MB），可取消，不改工程。',
    parameters: { action: { type: 'string', enum: ['status', 'prepare'], required: true } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { summary: { type: 'string', required: true }, details: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }] },
    async execute(args, exec) {
      const action = args.action === 'prepare' ? 'prepare' : 'status'
      const runtime = videoRuntimeState()
      if (action === 'status') {
        let ffmpegError = null
        try {
          await ensureFfmpeg({ allowDownload: false, signal: exec.signal })
        } catch (error) {
          exec.signal?.throwIfAborted()
          ffmpegError = String(error?.message || '').split('\n')[0].slice(0, 200)
        }
        const state = ffmpegState()
        const ffmpeg = state.status === 'ready'
          ? { ready: true, path: state.path, source: state.source, version: state.version }
          : { ready: false, error: ffmpegError || state.error || '未找到可用的 FFmpeg' }
        const ready = runtime.ready && ffmpeg.ready
        return { summary: ready ? '视频环境已就绪' : '视频环境未就绪',
          details: JSON.stringify({
            ready,
            runtime: { ready: runtime.ready, directory: runtime.directory },
            ffmpeg,
            cache: { runtime: videoRuntimeDirectory(), ffmpeg: ffmpegCacheDirectory() },
            next: ready ? undefined : '调用 motion_setup {action:"prepare"} 准备缺失组件；本机已有 FFmpeg 时优先用 DRAWAI_FFMPEG_PATH 指定（需 5.1+），离线安装运行时可用 DRAWAI_RUNTIME_REGISTRY 设置镜像',
          }) }
      }
      const started = Date.now()
      const steps = []
      // 进度只留最近 50 条，同时写 stderr：宿主拿不到工具内进度，日志至少能用于事后排查。
      const onProgress = (event) => {
        const message = typeof event?.message === 'string' ? event.message : ''
        if (!message || steps[steps.length - 1] === message) return
        steps.push(message)
        if (steps.length > 50) steps.splice(0, steps.length - 50)
        console.error('[drawai] ' + message)
      }
      const directory = await ensureVideoRuntime({ signal: exec.signal, onProgress })
      const binary = await ensureFfmpeg({ signal: exec.signal, onProgress })
      const state = ffmpegState()
      const seconds = Math.round((Date.now() - started) / 1000)
      return { summary: '视频环境已就绪（用时 ' + seconds + ' 秒）',
        details: JSON.stringify({ runtime: { ready: true, directory },
          ffmpeg: { ready: true, path: binary, source: state.source, version: state.version }, steps }) }
    },
  })

  register({
    name: 'motion_preview',
    description: '预览帧拼图，不改时间线。试制传 baseRevision、operations，可与原稿对照。普通预览支持 1:1 裁切。需保存证据时查 motion_edit help 的 project。',
    parameters: {
      path: { type: 'string' }, page: { type: 'number' },
      backend: { type: 'string', enum: ['auto', 'remotion', 'drawai'], description: 'auto 优先 DrawAI，不支持时用 Remotion。省略时沿用已安装的标准引擎，否则选 auto。' },
      samples: { type: 'number', description: '每帧采样 1–16 次，默认 1。' },
      shutter: { type: 'number', description: '快门比例 0–1，默认 0.5。' },
      sampleCaptions: { type: 'boolean', description: '字幕参与多次采样，默认关闭。' },
      sampling: { type: 'string', enum: ['auto', 'main', 'timeline'], description: 'auto 兼顾多轨和转场，main 取主轨前 6 段，timeline 覆盖整片。' },
      frames: { type: 'array', items: { type: 'number' }, description: '整片绝对帧号，最多 9 个。留空按 sampling 选取。' },
      clipId: { type: 'string', description: '限定复核的根片段，所选帧须覆盖它。' },
      trial: { type: 'object', additionalProperties: true, description: '可选的试制轮次 {id,limit?,maxMs?}。同轮复用 id，默认 3 次共 180000 毫秒。' },
      capabilities: { type: 'object', additionalProperties: true, description: '能力观察。已知 modelVersion 时与 creative 查询保持一致。' },
      review: { type: 'boolean', description: '标注帧号并提示留白和静帧。' },
      baseRevision: { type: 'string', description: '试制用 motion_edit get 的 revision。' },
      operations: { type: 'array', items: { type: 'object', additionalProperties: true },
        description: '同 motion_edit apply，草稿不保存。' },
      compare: { type: 'boolean', description: '原稿和草稿并排，需 operations，最多 4 组。' },
      cols: { type: 'number', description: '拼图列数 1–4，默认自动。' },
      crop: {
        type: 'object',
        additionalProperties: false,
        properties: {
          x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' },
          cx: { type: 'number' }, cy: { type: 'number' },
        },
        description: '原尺寸局部 {x,y,w,h} 或 {cx,cy,w,h}，单位像素。',
      },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      summary: { type: 'string', required: true },
      details: { type: 'string', required: true },
      image: { type: 'object', additionalProperties: false, properties: {
        attachmentId: { type: 'string', required: true }, mediaType: { type: 'string' }, bytes: { type: 'number' },
        width: { type: 'number' }, height: { type: 'number' }, name: { type: 'string' } } } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }, ...(value.image ? [{ type: 'image', attachment: value.image }] : [])] },
    async execute(args, exec) {
      const { scope, dir, project, projectId } = await motionProjectOf(args, exec)
      if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
      const timeline = readTimeline(dir)
      const render = exportSettings(args, timeline.render)
      const proofOptions = { lockKey: project.lockKey, clipId: args.clipId, capabilities: jsonObject(args.capabilities),
        trial: args.trial === undefined ? undefined : jsonValue(args.trial), attachments: getAttachments() }
      if (args.review || args.trial || args.operations !== undefined || args.compare) {
        if (args.crop || args.cols || args.backend === 'remotion' || args.sampling && args.sampling !== 'auto')
          throw new Error('试制拼图由原生引擎自动排版。要检查局部或指定后端，请使用普通预览')
        const revision = timelineRevision(timeline)
        const verify = () => {
          agentAccess?.verify()
          project.lockKey?.verify?.()
          exec.signal?.throwIfAborted()
          if (policyFor(scope.sessionId)?.mode === 'read-only' || timelineRevision(readTimeline(dir)) !== revision)
            throw new Error('试制期间工程已变化，请重新检查版本')
        }
        if (args.baseRevision !== undefined && args.baseRevision !== revision) throw new Error('revision conflict，工程版本已变化')
        let draft, pilotOperations
        if (args.operations !== undefined) {
          if (!args.baseRevision) throw new Error('试制需要 baseRevision，请先用 motion_edit get 获取版本')
          pilotOperations = jsonArray(args.operations)
          const operations = expandSceneEdits(pilotOperations, timeline.fps)
          if (!operations.length || operations.length > 200) throw new Error('需要 1 至 200 个试制操作')
          draft = await commitTimeline(dir, { lockKey: project.lockKey, operations, baseRevision: revision, dryRun: true })
          if (draft.conflict) throw new Error('revision conflict，工程版本已变化')
        }
        const video = draft?.timeline || timeline
        const { report, attachment, attachmentWarning } = await reviewWithEvidence(dir, timeline, { ...proofOptions,
          video, draftRevision: draft?.revision, isolatedScenes: !agentAccess, render, signal: exec.signal, verify, operations: pilotOperations,
          frames: args.frames === undefined ? undefined : jsonArray(args.frames), compare: args.compare, previous: draft && timeline })
        verify()
        const payload = {
          summary: (draft ? '已试制，未写入' : '已抽检原稿') + ' · ' + report.frames.length +
            (args.compare ? ' 组前后对照' : ' 帧') + (attachment?.attachmentId ? '' : ' · 当前环境只返回画面数据'),
          details: JSON.stringify({ projectId, revision, ...report, attachmentWarning,
            ...(draft && { draftRevision: draft.revision, applied: draft.applied.length, warnings: draft.warnings }) }),
        }
        if (attachment?.attachmentId) payload.image = attachment
        return payload
      }
      const requestedFrames = jsonArray(args.frames)
      const requested = requestedFrames.length ? requestedFrames.map(Number).filter((n) => Number.isFinite(n)).slice(0, 9) : []
      const samples = requested.length ? undefined : previewSamples(timeline, args.sampling)
      const frames = requested.length ? requested : samples.map((sample) => sample.frame)
      const { backend, warning } = await prepareExportBackend(timeline, { operation: 'still', backend: args.backend, frames, render }, exec)
      const revision = timelineRevision(timeline)
      if (args.baseRevision && args.baseRevision !== revision) throw new Error('revision conflict，工程版本已变化')
      const preview = await previewWithEvidence(dir, timeline, { ...proofOptions, isolatedScenes: !agentAccess, render, backend,
        frames, cols: args.cols, crop: jsonValue(args.crop), signal: exec.signal, verify() {
          project.lockKey?.verify?.()
          exec.signal?.throwIfAborted()
          if (policyFor(scope.sessionId)?.mode === 'read-only' || timelineRevision(readTimeline(dir)) !== revision)
            throw new Error('预览期间工程或权限已变化，请重新预览')
        } })
      const payload = { summary: '已渲染 ' + frames.length + ' 帧并拼图' + (preview.crop ? '（1:1 局部 ' + preview.crop.w + '×' + preview.crop.h + '）' : '') +
        ' · ' + backend + (warning ? ' · ' + warning : ''), details: JSON.stringify({ projectId, revision, backend, warning, exposure: preview.exposure,
          samples, frames: preview.frames, sheet: preview.sheet, crop: preview.crop, proof: preview.proof,
          review: preview.review, issues: preview.issues, attachmentWarning: preview.attachmentWarning }) }
      const ref = preview.attachment
      if (ref && typeof ref.attachmentId === 'string') {
        const image = { attachmentId: String(ref.attachmentId) }
        if (typeof ref.mediaType === 'string') image.mediaType = ref.mediaType
        if (Number.isFinite(Number(ref.bytes))) image.bytes = Number(ref.bytes)
        if (Number.isFinite(Number(ref.width))) image.width = Number(ref.width)
        if (Number.isFinite(Number(ref.height))) image.height = Number(ref.height)
        if (typeof ref.name === 'string') image.name = ref.name
        payload.image = image
      }
      return payload
    },
  })

  register({
    name: 'motion_render',
    description: 'start 渲染 MP4 并返回 jobId。传 range 出样片，省略出整片并核对指定交付项。每次独立保存到工程。status 查进度，list 列历史，cancel 取消。',
    parameters: {
      action: { type: 'string', enum: ['start', 'status', 'list', 'cancel'], required: true },
      path: { type: 'string' }, page: { type: 'number' }, jobId: { type: 'string' },
      backend: { type: 'string', enum: ['auto', 'remotion', 'drawai', 'ffmpeg'], description: 'auto 依次尝试 DrawAI、FFmpeg 直剪、Remotion。指定引擎不支持时提示回退。' },
      frames: { type: 'array', items: { type: 'number' }, description: '只渲染这些帧' },
      review: { type: 'boolean', description: 'status 可附上已存的抽帧拼图。' },
      samples: { type: 'number', description: '每帧采样 1–16 次，默认 1。' },
      shutter: { type: 'number', description: '快门比例 0–1，默认 0.5。' },
      sampleCaptions: { type: 'boolean', description: '字幕参与多次采样，默认关闭。' },
      reuseFrames: { type:'boolean', description:'默认复用相同无损帧，false 强制重算。' },
      scale: { type: 'number', enum: [1, 2], description: '2 按双倍宽高绘制再缩回，抽帧不变。' },
      render: renderParameter('start 仅覆盖本次导出。width 和 height 成对设置，fps 可单设，传 null 跟随工程。10 位指输出编码位深。顶层 scale、samples、shutter、sampleCaptions 优先。'),
      range: { type: 'array', items: { type: 'number' }, description: '样片起止帧 [from,to]，含两端。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      summary: { type: 'string', required: true },
      details: { type: 'string', required: true },
      image: { type: 'object', additionalProperties: false, properties: {
        attachmentId: { type: 'string', required: true }, mediaType: { type: 'string' }, bytes: { type: 'number' },
        width: { type: 'number' }, height: { type: 'number' }, name: { type: 'string' } } } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }, ...(value.image ? [{ type: 'image', attachment: value.image }] : [])] },
    async execute(args, exec) {
      const { scope, dir, projectId } = await motionProjectOf(args, exec)
      const action = String(args.action || '')
      if (!['start', 'status', 'list', 'cancel'].includes(action)) {
        throw new Error('motion_render 不支持动作：' + action + '（只支持 start / status / list / cancel；没有 apply 或回填）')
      }
      if (action === 'list') {
        return { summary: '最近渲染任务', details: JSON.stringify(motionJobs.list(dir).slice(0, 10)) }
      }
      if (action === 'status') {
        const job = motionJobs.list(dir).find((item) => item.id === args.jobId)
        if (!job) throw new Error('找不到当前工程的任务 ' + args.jobId)
        if (args.review && job.status === 'done' && job.evidence?.sheet) {
          if (agentAccess || policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('请在可写 DSH 会话调取成片拼图')
          const bytes = filmEvidenceImage(dir, job)
          const { attachment, attachmentWarning } = await attachEvidence(getAttachments(), bytes, job.id + '-decoded.png')
          return { summary: '成片解码复核 · ' + job.evidence.frames.length + ' 个取样点',
            details: JSON.stringify({ ...job, attachmentWarning, returned: !!attachment }),
            ...(attachment && { image: attachment }) }
        }
        const mix = job.mix ? describeMix(job.mix) : (job.mixError ? '响度归一失败：' + job.mixError : '')
        const next = job.kind === 'jianying' && job.status === 'done'
          ? '剪映草稿已生成。按导出目录中的 README 安装到剪映设置里的草稿位置。轨道与导出提示见 drawai-export.json。'
          : job.kind === 'pilot' && job.status === 'done'
          ? '样片已作为历史成片保留在工程 .out 里；回到剪辑工作台可预览或打开，不会写回画布。'
          : job.kind === 'film' && job.status === 'done'
            ? '整片已写入工程；回到剪辑工作台可在任务卡打开成片。画布节点不会被增删或改写。'
            : undefined
        return { summary: '渲染任务：' + job.status + (job.message ? ' · ' + job.message : '') + (mix ? ' · ' + mix : '') + (job.browser?.version ? ' · 浏览器 ' + job.browser.version : ''), details: JSON.stringify({ ...job, ...(next ? { next } : {}) }) }
      }
      if (action === 'cancel') {
        if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
        const job = motionJobs.get(args.jobId)
        if (!job || job.dir !== dir) throw new Error('找不到当前工程的任务 ' + args.jobId)
        if (!motionJobs.cancel(args.jobId)) throw new Error('任务已经结束')
        return { summary: '已请求取消', details: JSON.stringify({ jobId: args.jobId }) }
      }
      if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
      const renderFrames = jsonArray(args.frames)
      const renderRange = jsonArray(args.range)
      const operation = renderFrames.length ? 'still' : 'full'
      const ranged = renderRange.length === 2
      const kind = operation === 'still' ? 'still' : ranged ? 'pilot' : 'film'
      const outputName = kind === 'still' ? 'still.mp4' : kind === 'pilot' ? 'pilot.mp4' : 'film.mp4'
      const timeline = readTimeline(dir)
      if (kind === 'film') assertCreativeDelivery(dir, timeline)
      const render = exportSettings(args, timeline.render)
      const { backend, warning } = await prepareExportBackend(timeline, { operation, backend: args.backend, render, frames: renderFrames, frameRange: ranged ? renderRange : undefined }, exec)
      const styleGate = kind === 'film' ? assertTimelineStyleQuality(dir, timeline) : null
      const engineGate = styleGate?.engine
      const qualityGate = styleGate?.quality
      const gateWarnings = [...(warning ? [warning] : []), ...(styleGate?.warnings || [])]
      const job = await motionJobs.create({ kind, dir, nodeId: projectId })
      const output = jobOutputPath(dir, job.id, outputName)
      let handle
      try {
        mkdirSync(dirnamePath(output), { recursive: true })
        motionJobs.update(job, { timelineRevision: timelineRevision(timeline), output, outputOwned: true })
        handle = renderProject(dir, { operation, isolatedScenes: !agentAccess, timeline, backend, render,
          frameStore: agentAccess || args.reuseFrames === false ? undefined : exactFrames, frames: renderFrames.length ? renderFrames : undefined, frameRange: ranged ? renderRange : undefined,
          output,
          onProgress: (message) => motionJobs.progress(job, message.phase, message.progress, message.message) })
      } catch (error) {
        motionJobs.update(job, { status: 'failed', phase: 'failed', endedAt: new Date().toISOString(), error: messageOf(error) })
        throw error
      }
      motionJobs.attach(job, handle)
      const renderLine = handle.render ? describeRenderSettings(handle.render) : ''
      return { summary: '已开始渲染' + (kind === 'pilot' ? '样片' : '') + '（' + job.id + '）' + (renderLine ? ' · ' + renderLine : '')
          + gateWarnings.map((warning) => ' ⚠ ' + warning).join('') + '，用 motion_render status 查进度',
        details: JSON.stringify({ jobId: job.id, kind, output, backend, warning,
          ...(handle.render ? { render: handle.render } : {}),
          ...(engineGate ? { engine: { required: engineGate.required, detected: engineGate.detected, missing: engineGate.missing, deviation: engineGate.deviation, warning: engineGate.warning } } : {}),
          ...(qualityGate ? { quality: { fonts: qualityGate.fonts, warnings: qualityGate.warnings } } : {}),
          ...(styleGate?.scopes.length ? { styleScopes: styleGate.scopes } : {}),
          next: kind === 'pilot'
            ? '用 jobId 查 status；样片只保留在工程历史，不会写回画布。'
            : '用 jobId 查 status；完成后在剪辑工作台打开成片，画布不会被改写。' }) }
    },
  })

  // 质量闭环：工程校验 + 帧检 + 可定位问题 + 持久修复轮次。
  register({
    name: 'motion_qa',
    description: '按需检查，不修改时间线。audit 核对工程、素材与已有帧检，inspect 分析整片的画面和声音，report 读上次结果。按问题 ID 和帧范围定位。黑场、停顿和可能的文字重叠仅供参考。',
    parameters: {
      action: { type: 'string', enum: ['audit', 'inspect', 'report'], required: true },
      path: { type: 'string' }, page: { type: 'number' },
      file: { type: 'string', description: '默认当前版本整片。指定其他文件只作对照，不覆盖报告。使用工作区绝对路径或工程相对路径。' },
      freezeSeconds: { type: 'number', description: '静止提示阈值，默认 1.2 秒。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: { summary: { type: 'string', required: true }, details: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }] },
    async execute(args, exec) {
      const { scope, dir } = await motionProjectOf(args, exec)
      const timeline = readTimeline(dir)
      const revision = timelineRevision(timeline)
      const summarize = (report) => {
        const { error, warning } = report.summary
        const issues = report.issues.filter((item) => item.severity !== 'info')
        return issues.length ? error + ' 项错误，' + warning + ' 条提示。' + issues.slice(0, 3).map((item) => item.message).join(' ') : '未发现问题。'
      }
      if (args.action === 'report') {
        const quality = readQualityReport(dir)
        const saved = reportForRevision(quality || readQaReport(dir), revision)
        if (!saved) throw new Error('还没有检查报告。可用 motion_qa audit 检查工程。')
        const prefix = saved.stale ? '历史报告，与当前版本不一致。' : ''
        return {
          summary: prefix + (quality ? summarize(saved) : '帧检 ' + saved.verdict),
          details: JSON.stringify(saved),
        }
      }
      if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
      if (args.action === 'audit') {
        const audit = auditTimelineQuality(timeline, { projectDir: dir, revision, frameReport: readQaReport(dir) })
        const quality = recordQualityAudit(dir, audit)
        return { summary: summarize(quality), details: JSON.stringify(quality) }
      }
      if (args.action !== 'inspect') throw new Error('motion_qa.action 只能是 audit / inspect / report')
      const source = filmSource(scope, dir, revision, args.file)
      await assertMotionEnvironment(exec, { need: ['ffmpeg'] })
      const report = await runFrameQa({
        dir, file: source.file, timeline, persist: source.current, signal: exec.signal,
        options: { freezeSeconds: args.freezeSeconds, timelineRevision: source.revision },
        verify: () => verifyReview(scope, dir, revision),
      })
      const audit = auditTimelineQuality(timeline, { projectDir: dir, revision, frameReport: report })
      const quality = source.current ? recordQualityAudit(dir, audit) : audit
      return {
        summary: '已检查 ' + report.frames + ' 帧。' + (source.current ? summarize(quality)
          : '仅作对照，未覆盖工程报告。该文件有 ' + report.summary.fail + ' 项错误，' + report.summary.warn + ' 条提示。'),
        details: JSON.stringify({ ...report, quality, persisted: source.current }),
      }
    },
  })

  // 剪映导出：从时间线生成工程，或按镜头拆已有成片。
  register({
    name: 'motion_export',
    description: 'run 导出剪映多轨工程或素材包。剪映工程用 motion_render status 跟进。素材包按成片拆出无声镜头、音频和字幕。list 查历史。',
    parameters: {
      action: { type: 'string', enum: ['run', 'list'], required: true },
      path: { type: 'string' }, page: { type: 'number' },
      format: { type: 'string', enum: ['materials', 'jianying-project'], description: '默认 materials。' },
      name: { type: 'string', description: '导出名称' },
      draft: { type: 'boolean', description: '素材包附实验性草稿。' },
      subtitles: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: true,
          properties: { startFrame: { type: 'number' }, endFrame: { type: 'number' }, text: { type: 'string' } },
        },
        description: '[{startFrame,endFrame,text}]，默认用时间线字幕。',
      },
      file: { type: 'string', description: '对照 MP4，默认当前版本的整片。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: { summary: { type: 'string', required: true }, details: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }] },
    async execute(args, exec) {
      const { scope, dir, projectId } = await motionProjectOf(args, exec)
      if (args.action === 'list') {
        return { summary: '导出过的剪映草稿与素材包', details: JSON.stringify(listExports(dir)) }
      }
      if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
      if (args.format === 'jianying-project') {
        const timeline = readTimeline(dir)
        const subtitles = jsonValue(args.subtitles)
        const job = await startJianyingJob(dir, projectId,
          Array.isArray(subtitles) ? normalizeTimeline({ ...timeline, subtitles }) : timeline,
          { exec, name: args.name, source: 'motion_export' })
        return { summary: '已提交剪映工程导出（' + job.id + '），用 motion_render status 查进度',
          details: JSON.stringify({ jobId: job.id, status: job.status, timelineRevision: job.timelineRevision }) }
      }
      await assertMotionEnvironment(exec, { need: ['ffmpeg'] })
      const timeline = readTimeline(dir)
      const source = filmSource(scope, dir, timelineRevision(timeline), args.file)
      const result = await exportPackage({ dir, timeline, name: args.name || 'jianying', draft: Boolean(args.draft),
        subtitles: jsonValue(args.subtitles), film: source.file })
      return { summary: '已导出 ' + result.shots.length + ' 镜 / ' + result.stems.length + ' 条音轨到 ' + result.folder
        + (result.subtitles ? '（含字幕 ' + result.subtitles + ' 条）' : '')
        + (result.missing.length ? '，缺 ' + result.missing.length + ' 个音频文件' : ''),
        details: JSON.stringify(result) }
    },
  })

  const motionProjectOf = async (args, exec) => {
    const { scope, loaded } = await motionScope(args, exec)
    if (!loaded.exists) throw new Error('画布还没保存；先保存为 .drawai 文档')
    const project = await canvasProjectFor(scope.sessionId, loaded)
    return { scope, loaded, dir: project.dir, projectId: project.projectId, project }
  }
  const motionSourceFile = (args, scope, doc) => {
    if (typeof args.file === 'string' && args.file)
      return workspacePath(scope, isAbsolute(args.file) ? args.file : joinPath(library.owns(scope.drawioAbs) ? workspaceRootOf(scope.sessionId) : dirnamePath(scope.drawioAbs), args.file))
    const node = doc.nodes.find((item) => item.id === args.sourceNodeId)
    if (!node) throw new Error('请给 file（工作区里的图片路径）或 sourceNodeId（画布上的素材节点）')
    if (!node.data?.drawaiMedia || node.data.mediaKind !== 'raster') throw new Error('这个节点不是位图素材')
    const clipDir = clipDirFor(scope.drawioAbs, node.data.mediaClip)
    const found = findSourceFile(clipDir, readManifest(clipDir))
    if (!found) throw new Error('这个素材节点没有源文件，请重新导入')
    return workspacePath(scope, found.abs)
  }

  //   motion_assets   真素材进工程（原字节 + 尺寸 + 色板），场景用 staticFile 取
  register({
    name: 'motion_assets',
    description: '管理当前工程的素材。list 看已导入，library 搜内置资源，use 导入选中项。capture 收本地素材，fetch 取图片，page 截网页，collect 和 gather 收集站点素材。crop 裁切，palette 读色板。',
    parameters: {
      action: { type: 'string', enum: ['list', 'library', 'use', 'capture', 'gather', 'collect', 'fetch', 'crop', 'palette', 'page'], required: true, description: '按用途选择。音频上轨用 motion_audio add。' },
      path: { type: 'string', description: '默认当前画布。' },
      page: { type: 'number' },
      file: { type: 'string', description: '图片相对画布目录，限工作区。' },
      sourceNodeId: { type: 'string', description: '位图节点 ID，与 file 二选一。' },
      name: { type: 'string', description: '落地文件名（不含扩展名）' },
      caption: { type: 'string', description: '素材说明，存入清单。' },
      assetId: { type: 'string', description: 'use 传 library 的素材 ID。' },
      query: { type: 'string', description: 'library 按文件名或类别搜索。' },
      category: { type: 'string', description: '类别，如 paper、piano、audio、image、style-reference。' },
      x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number', description: '裁切坐标与宽高用像素。' },
      html: { type: 'string', description: 'page 可直接截 HTML 源码。' },
      url: { type: 'string', description: 'gather 传首页，collect 传页面，fetch 传图片直链。使用 HTTP(S)，page 还支持 file:。' },
      urls: { type: 'array', items: { type: 'string' }, description: 'gather 指定最多 6 页。' },
      brand: { type: 'string', description: 'gather 传品牌名或域名，补充标志来源。' },
      pages: { type: 'number', description: 'gather 默认 4 页，最多 6 页。' },
      limit: { type: 'number', description: '下载数，gather 默认 12，collect 默认 8。' },
      minWidth: { type: 'number', description: '候选图片的最小宽度，默认 240' },
      dryRun: { type: 'boolean', description: 'gather/collect 只列候选。' },
      width: { type: 'number', description: 'page：视口宽，默认 1440' },
      height: { type: 'number', description: 'page：视口高，默认 900' },
      scale: { type: 'number', description: 'page 像素比，默认 2。' },
      wait: { type: 'number', description: 'page 等待毫秒数，默认 1200。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: { summary: { type: 'string', required: true }, details: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }] },
    async execute(args, exec) {
      const { scope, loaded, dir } = await motionProjectOf(args, exec)
      if (args.action === 'list')
        return { summary: '工程素材 ' + listAssets(dir).length + ' 个', details: JSON.stringify(listAssets(dir).map(({ path: _path, ...rest }) => rest)) }
      if (args.action === 'library') {
        const category = String(args.category || '').trim().toLowerCase()
        const query = String(args.query || '').trim().toLowerCase()
        const referenceOnly = category === 'style-reference' || category === '风格参考帧'
          || ((!category || category === 'image') && (query.includes('参考帧') || query.startsWith('style-reference/') || mgStyleCatalog.styles.some((style) => {
            const slug = String(style.slug || '').toLowerCase()
            const name = String(style.name || '').toLowerCase()
            const english = String(style.en || '').toLowerCase()
            return query && (query === slug || query === name || query === english
              || (query.length >= 2 && /[\u4e00-\u9fff]/.test(query) && name.includes(query))
              || (query.length >= 3 && english.split(/[\s/·-]+/).includes(query)))
          })))
        if (!referenceOnly) await ensureMotionAssets('查插件素材库')
        const items = listMediaLibrary({ query: args.query, category: args.category })
        const warnings = items.libraryWarnings || []
        const notice = warnings.length ? '；' + warnings.join('；')
          : referenceOnly && !items.length ? '；没有匹配的本地参考帧；可先 mg_style {action:"install"} 下载官方参考帧素材包，或用 DRAWAI_STYLE_REFERENCE_DIR 指向自己的集合' : ''
        return { summary: '插件素材库 ' + items.length + ' 个' + notice, details: JSON.stringify(items) }
      }
      if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
      if (args.action === 'use') {
        if (!String(args.assetId || '').startsWith('style-reference/')) await ensureMotionAssets('导入插件素材')
        const entry = await importMediaLibrary(dir, args.assetId)
        return { summary: '已导入插件素材 ' + entry.file + (entry.integrity?.warnings?.length ? '（素材校验有提示，详见返回信息）' : ''), details: JSON.stringify({ ...entry,
          use: entry.kind === 'audio' ? 'motion_audio ' + JSON.stringify({ action: 'add', file: entry.file, role: 'sfx', at: 0 }) : '在剪辑工作台把素材添加到播放头' }) }
      }
      if (args.action === 'page') {
        if (typeof args.url === 'string' && /^file:/i.test(args.url)) workspacePath(scope, fileURLToPath(args.url))
        const entry = await capturePage(dir, { html: args.html, url: args.url, name: args.name, caption: args.caption,
          width: args.width, height: args.height, scale: args.scale, wait: args.wait })
        return { summary: '已截屏 ' + entry.file + '（' + entry.width + '×' + entry.height + '）',
          details: JSON.stringify({ ...entry, use: 'staticFile("' + entry.file + '")', next: '场景里 <Img src={staticFile("' + entry.file + '")} />；截歪了就调 width/height/scale 再截一次' }) }
      }
      if (args.action === 'gather') {
        const gathered = await gatherAssets(dir, { url: args.url, urls: args.urls, brand: args.brand, pages: args.pages,
          limit: args.limit, minWidth: args.minWidth, width: args.width, dryRun: args.dryRun })
        const count = gathered.dryRun ? (gathered.candidates || []).length : (gathered.downloaded || []).length
        return { summary: (gathered.dryRun ? '扫到 ' : '已收集 ') + count + (gathered.dryRun ? ' 个候选' : ' 张素材')
            + ' · ' + (gathered.pages || []).length + ' 页 · 配色 ' + (gathered.colors || []).length + ' 个 · 字体 ' + (gathered.fonts || []).length + ' 个',
          details: JSON.stringify(gathered) }
      }
      if (args.action === 'collect') {
        if (!args.url) throw new Error('collect 需要 url')
        const collected = await collectPageAssets(dir, args.url, { limit: args.limit, minWidth: args.minWidth, width: args.width, dryRun: args.dryRun })
        return { summary: (collected.dryRun ? '扫描到 ' : '已收集 ') + (collected.downloaded || collected.candidates || []).length
            + (collected.dryRun ? ' 个候选' : ' 张素材') + (collected.screenshot ? ' + 视口截图' : '') + '：' + String(collected.title || args.url).slice(0, 60),
          details: JSON.stringify(collected) }
      }
      if (args.action === 'fetch') {
        if (!args.url) throw new Error('fetch 需要 url')
        const entry = await fetchAsset(dir, args.url, { name: args.name, caption: args.caption })
        return { summary: '已下载素材 ' + entry.file + (entry.kind === 'vector' ? '（矢量）' : ''),
          details: JSON.stringify({ ...entry, use: 'staticFile("' + entry.file + '")',
            next: entry.kind === 'vector'
              ? '矢量素材放进 <Img src={staticFile("' + entry.file + '")} /> 即可，放大不糊；比例、配色、留白按品牌规范来，别改'
              : '场景里 <Img src={staticFile("' + entry.file + '")} />；改完 motion_preview 看图' }) }
      }
      const source = motionSourceFile(args, scope, loaded.doc)
      if (args.action === 'palette') {
        const colors = await colorsOf(source)
        return { summary: '色板：' + (colors.average || '未知'), details: JSON.stringify({ file: source, ...colors }) }
      }
      if (args.action === 'crop') {
        const entry = await cropAsset(dir, source, { name: args.name, caption: args.caption, x: args.x, y: args.y, w: args.w, h: args.h })
        return { summary: '已裁切素材 ' + entry.file, details: JSON.stringify({ ...entry, use: 'staticFile("' + entry.file + '")' }) }
      }
      const entry = await captureAsset(dir, source, { name: args.name, caption: args.caption })
      return { summary: '已捕获素材 ' + entry.file + '（' + entry.width + '×' + entry.height + '）',
        details: JSON.stringify({ ...entry, use: 'staticFile("' + entry.file + '")', next: '场景里 import { staticFile } from "remotion"，再用 staticFile 引用；改完 motion_preview 看图' }) }
    },
  })

  //   motion_sfx      音效采购：Freesound 搜索/下载与素材索引
  register({
    name: 'motion_sfx',
    description: 'search 搜 Freesound 音效。get 下载 MP3 预览到工程 assets/sfx 并测峰值。list 查看本地音效。上轨用 motion_audio add。',
    parameters: {
      action: { type: 'string', enum: ['search', 'get', 'list'], required: true },
      path: { type: 'string' },
      page: { type: 'number' },
      query: { type: 'string', description: '英文短语，如 paper whoosh。' },
      minDuration: { type: 'number', description: 'search：最短秒数，默认 0' },
      maxDuration: { type: 'number', description: 'search：最长秒数' },
      limit: { type: 'number', description: 'search：最多返回几条，默认 8' },
      ids: { type: 'array', items: { type: 'string' }, description: '音效 ID 数组，如 ["fs:12345"]。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: { summary: { type: 'string', required: true }, details: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }] },
    async execute(args, exec) {
      const { scope, dir } = await motionProjectOf(args, exec)
      if (args.action === 'list') {
        const items = listSfx(dir)
        return { summary: '工程里已有 ' + items.length + ' 条音效', details: JSON.stringify(items) }
      }
      if (args.action === 'search') {
        const found = await searchSfx({ query: args.query, minDuration: args.minDuration, maxDuration: args.maxDuration, limit: args.limit })
        return { summary: '找到 ' + found.results.length + ' 条',
          details: JSON.stringify({ ...found, next: '挑一条再 motion_sfx {action:"get", ids:["fs:xxxx"]}；想先听可以按 pageUrl 打开' }) }
      }
      if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
      const result = await getSfx(dir, jsonArray(args.ids))
      const ok = result.results.filter((item) => item.ok)
      const bad = result.results.filter((item) => !item.ok)
      return { summary: '下载 ' + ok.length + ' 条' + (bad.length ? '，失败 ' + bad.length + ' 条' : ''),
        details: JSON.stringify({
          ok: ok.map((item) => ({ id: item.asset.id, file: item.asset.file, title: item.asset.title, license: item.asset.license,
            seconds: item.asset.analysis.seconds, peakDb: item.asset.analysis.peakDb, rmsDb: item.asset.analysis.rmsDb,
            suggestedGainDb: item.asset.analysis.suggestedGainDb,
            use: 'motion_audio {action:"add", file:"' + item.asset.file + '", role:"sfx", gainDb:' + item.asset.analysis.suggestedGainDb + '}' })),
          failed: bad,
        }) }
    },
  })

  //   motion_audio    音频轴：加/删/列音轨，量节拍，把切镜和目标音钉到拍子上
  register({
    name: 'motion_audio',
    description: 'list 查音轨，add 添加，remove 按 cueId 移除。analyze 测节拍、重音和峰值延迟。apply 保存 beats.json，可将切点或指定音轨吸到拍点。bpm 为空时没有稳定节拍。',
    parameters: {
      action: { type: 'string', enum: ['list', 'add', 'remove', 'analyze', 'apply'], required: true },
      path: { type: 'string' },
      page: { type: 'number' },
      file: { type: 'string', description: '绝对路径、相对画布的路径或工程 assets 下文件名。' },
      audioNodeId: { type: 'string', description: '画布音频节点，与 file 二选一。' },
      at: { type: 'number', description: '起点秒数，默认 0。' },
      duration: { type: 'number', description: '播放秒数，默认素材全长。' },
      role: { type: 'string', enum: ['bgm', 'voice', 'sfx'], description: 'add：音轨角色，默认 sfx' },
      gainDb: { type: 'number', description: '增益 dB，bgm 默认 -10。' },
      fadeIn: { type: 'number', description: 'add：淡入秒数' },
      fadeOut: { type: 'number', description: 'add：淡出秒数' },
      loop: { type: 'boolean', description: 'add：循环' },
      duck: { type: 'boolean', description: '遇旁白自动压低，bgm 默认开启。' },
      cueId: { type: 'string', description: 'apply 指定要吸附的音轨。' },
      snap: { type: 'boolean', description: 'apply 是否调整时间线，默认是。' },
      tolerance: { type: 'number', description: '吸附容差（帧），默认 4' },
      baseRevision: { type: 'string', description: '填已读 revision。省略时按调用开始时的版本检查。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: { summary: { type: 'string', required: true }, details: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }] },
    async execute(args, exec) {
      const { scope, loaded, dir, project } = await motionProjectOf(args, exec)
      const timeline = readTimeline(dir)
      const fps = timeline.fps
      const observedRevision = timelineRevision(timeline)

      if (timeline.sync && args.action === 'apply') throw new Error('该工程已统一绑定，请通过 motion_sync bind 更新，避免旧吸附流程覆盖锚点')
      if (args.action === 'list') {
        const cues = readTrack(timeline)
        return { summary: cues.length ? '音频轨 ' + cues.length + ' 条' : '时间轴上还没有音频', details: describeTrack(cues, fps) }
      }

      if (args.action === 'add') {
        if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
        let name = ''
        if (typeof args.file === 'string' && args.file) {
          const candidate = isAbsolute(args.file) ? args.file : joinPath(library.owns(scope.drawioAbs) ? workspaceRootOf(scope.sessionId) : dirnamePath(scope.drawioAbs), args.file)
          if (existsSync(candidate)) {
            const entry = await captureAsset(dir, workspacePath(scope, candidate), { caption: args.file })
            name = entry.file
          } else name = args.file.replace(/\\/g, '/')
        } else {
          const audioNode = loaded.doc.nodes.find((item) => item.id === args.audioNodeId)
          if (!audioNode?.data?.audioClip) throw new Error('请给 file（音频文件），或 audioNodeId 指向一个已用 audio_asset 导入的音频节点')
          const entry = await captureAsset(dir, frozenAudioFile(scope.drawioAbs, audioNode.data.audioClip).file, { caption: 'audio node ' + audioNode.id })
          name = entry.file
        }
        const assetFile = workspacePath(scope, assetPath(dir, name))
        if (!existsSync(assetFile)) throw new Error('工程 assets/ 里没有这个音频：' + name)
        const probe = await probeAudio(assetFile)
        const seconds = Number(args.duration) || probe.seconds
        const at = Math.max(0, Number(args.at) || 0)
        const fromFrame = Math.round(at * fps)
        const role = args.role || 'sfx'
        // 增益的口径：显式给的最优先；没给就吃 motion_sfx get 量出来的建议值；再没有才用角色默认。
        const gain = resolveGainDb({ explicitGain: args.gainDb, manifestGain: suggestedGainOf(readAudioManifest(dir), name), role, peakDb: probe.samplePeakDb })
        const level = cueLevel({ peakDb: probe.samplePeakDb, gainDb: gain.gainDb })
        const span = Math.round(seconds * fps)
        const cueInput = {
          file: name, role, from: fromFrame,
          durationInFrames: span, gainDb: gain.gainDb,
          fadeIn: Math.round((Number(args.fadeIn) || 0) * fps), fadeOut: Math.round((Number(args.fadeOut) || 0) * fps),
          loop: args.loop, duck: args.duck,
        }
        const committed = await commitTimeline(dir, {
          lockKey: project.lockKey,
          baseRevision: typeof args.baseRevision === 'string' && args.baseRevision ? args.baseRevision : observedRevision,
          mutate(current) { return addCue(current, cueInput) },
        })
        if (committed.conflict) {
          throw new Error('revision conflict：工程已被修改，音轨没有加入；重新 motion_audio {action:"list"} 后再试')
        }
        const cues = readTrack(committed.timeline)
        const cue = cues.find((item) => item.file === name && item.role === (args.role || 'sfx') && item.from === fromFrame) || cues[cues.length - 1]
        const copies = cues.filter((item) => item.file === name).length
        const overlaps = cues.filter((item) => item.id !== cue.id && item.from < fromFrame + span && item.from + item.durationInFrames > fromFrame).length
        return { summary: '已加音轨 ' + name + ' @ ' + at.toFixed(2) + 's（' + seconds.toFixed(2) + 's），' + cue.gainDb + 'dB'
          + (copies > 1 ? '，这个文件在轴上有 ' + copies + ' 条' : ''),
          details: describeLevel({ cue, gain, level, overlaps }) + '\n' + JSON.stringify({ cue, track: cues, fps }) }
      }

      if (args.action === 'remove') {
        if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
        const committed = await commitTimeline(dir, {
          lockKey: project.lockKey,
          baseRevision: typeof args.baseRevision === 'string' && args.baseRevision ? args.baseRevision : observedRevision,
          mutate(current) { return removeCue(current, args.cueId) },
        })
        if (committed.conflict) {
          throw new Error('revision conflict：工程已被修改，音轨没有删除；重新 motion_audio {action:"list"} 后再试')
        }
        return { summary: '已删除音轨 ' + args.cueId, details: describeTrack(readTrack(committed.timeline), fps) }
      }

      let file
      if (typeof args.file === 'string' && args.file) file = workspacePath(scope, isAbsolute(args.file) ? args.file : joinPath(library.owns(scope.drawioAbs) ? workspaceRootOf(scope.sessionId) : dirnamePath(scope.drawioAbs), args.file))
      else {
        const audioNode = loaded.doc.nodes.find((item) => item.id === args.audioNodeId)
        if (!audioNode?.data?.audioClip) throw new Error('请给 file（音频文件路径），或 audioNodeId 指向一个已用 audio_asset 导入的音频节点')
        file = frozenAudioFile(scope.drawioAbs, audioNode.data.audioClip).file
      }
      const beats = await analyzeBeats(file)
      const beatFrames = beats.beats.map((beat) => Math.round(beat.at * fps))
      const peakLagFrames = Math.round((beats.peakLag || 0) * fps)
      if (args.action === 'analyze')
        return { summary: beats.grid
            ? '约 ' + beats.bpm + ' BPM，网格残差 ' + beats.grid.residualMs + 'ms，' + beats.beats.length + ' 个重音'
            : (beats.bpm ? '约 ' + beats.bpm + ' BPM 但没拟合出稳定网格（' + (beats.note || '重音不在等距网格上') + '）' : '没量到稳定节拍'),
          details: JSON.stringify({ file, ...beats, fps, beatFrames, peakLagFrames }) }
      if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
      let moved = []
      let pinned = []
      let savedTimeline = timeline
      if (args.cueId || (args.snap !== false && beats.beats.length)) {
        const committed = await commitTimeline(dir, {
          lockKey: project.lockKey,
          baseRevision: typeof args.baseRevision === 'string' && args.baseRevision ? args.baseRevision : observedRevision,
          mutate(current) {
            if (current.sync) throw new Error('该工程已统一绑定，请通过 motion_sync bind 更新，避免旧吸附流程覆盖锚点')
            const next = structuredClone(current)
            if (args.cueId) {
              const cue = readTrack(next).find((item) => item.id === args.cueId)
              if (!cue) throw new Error('没有这条音轨：' + args.cueId)
              const target = snapFrame(cue.from, beats.beats.map((beat) => ({ at: beat.at, strength: beat.strength })), fps, Number(args.tolerance) || 4)
              const pinnedFrom = cuePinnedAt(target, peakLagFrames)
              if (pinnedFrom !== cue.from) pinned.push({ cue: cue.id, from: cue.from, to: pinnedFrom, target, peakLagFrames })
              next.audio = readTrack(next).map((item) => item.id === cue.id ? { ...item, from: pinnedFrom } : item)
            }
            if (args.snap !== false && beats.beats.length) {
              const tolerance = Number(args.tolerance) || 4
              const clips = next.tracks[0].clips
              let previous = 0
              for (let index = 1; index < clips.length; index++) {
                const clip = clips[index]
                const limit = next.durationInFrames - (clips.length - index) * 6
                const target = Math.max(previous + 6, Math.min(limit, snapFrame(clip.startFrame, beats.beats, fps, tolerance)))
                if (target !== clip.startFrame) moved.push({ clip: clip.id, shot: clip.shotId, from: clip.startFrame, to: target })
                previous = target
                clip.startFrame = target
              }
              for (let index = 0; index < clips.length; index++) {
                const end = index + 1 < clips.length ? clips[index + 1].startFrame : next.durationInFrames
                clips[index].durationFrames = Math.max(1, end - clips[index].startFrame)
              }
            }
            return next
          },
        })
        if (committed.conflict) {
          throw new Error('revision conflict：工程已被修改，拍点没有写入；重新 motion_audio {action:"list"} 后再试')
        }
        savedTimeline = committed.timeline
      }
      writeFileSync(joinPath(dir, 'beats.json'), JSON.stringify({ ...beats, fps, beatFrames, peakLagFrames }, null, 2))
      return { summary: '已写入 beats.json' + (moved.length ? '，' + moved.length + ' 个切点吸到拍子上' : '') + (pinned.length ? '，音轨钉到第 ' + pinned[0].target + ' 帧' : ''),
        details: JSON.stringify({ bpm: beats.bpm, grid: beats.grid, confidence: beats.confidence, beats: beats.beats.length, moved, pinned, timeline: moved.length || pinned.length ? savedTimeline : undefined }) }
    },
  })

  register({
    name: 'motion_sync',
    description: 'bind 替换切镜、动作和音效的音乐绑定，list 查看，clear 解绑并保留排期。musicCueId 选非循环音乐。锚点填 id、type、shotId 和 beat（从 0 起）或 at（源秒）。动作名 name 对应场景局部帧 anchors.<name>，核对动作需 visual.metric 和 roi。sfx 的 peakSeconds 为素材源峰值秒。',
    parameters: {
      action: {type:'string',enum:['bind','list','clear'],required:true},
      path:{type:'string'},page:{type:'number'},
      musicCueId:{type:'string'},
      anchors:{
        type:'array',
        items:{
          type:'object',
          additionalProperties:true,
          properties:{
            id:{type:'string'},
            type:{type:'string',enum:['cut','action']},
            shotId:{type:'string'},
            beat:{type:'number'},
            at:{type:'number'},
            name:{type:'string'},
            visual:{
              type:'object',
              additionalProperties:true,
              properties:{
                metric:{type:'string',enum:['change','brightness']},
                roi:{type:'object',additionalProperties:false,properties:{x:{type:'number'},y:{type:'number'},w:{type:'number'},h:{type:'number'}}},
              },
            },
            sfx:{type:'array',items:{type:'object',additionalProperties:true,properties:{cueId:{type:'string'},peakSeconds:{type:'number'}}}},
          },
        },
      },
      outputOffsetSeconds:{type:'number',description:'实测输出音轨延迟秒数，默认 0。'},
      toleranceFrames:{type:'number',description:'误差容差默认 2 帧，最大 3 帧。'},
      baseRevision:{type:'string',description:'填已读 revision。省略时按调用开始时的版本检查。'},
    },
    output: {schema:{type:'object',additionalProperties:false,properties:{summary:{type:'string',required:true},details:{type:'string',required:true}}},
      render:(_args,value)=>[{type:'text',text:value.summary+'\n'+value.details}]},
    async execute(args, exec) {
      const {scope,dir,project}=await motionProjectOf(args,exec)
      let timeline=readTimeline(dir)
      if(args.action==='list') return {summary:'音乐同步绑定',details:JSON.stringify(timeline.sync||null)}
      if(policyFor(scope.sessionId)?.mode==='read-only')throw new Error('当前会话为只读')
      const observedRevision=timelineRevision(timeline)
      let analysis=null
      if(args.action!=='clear') {
        const cue=timeline.audio.find(item=>item.id===args.musicCueId)
        if(!cue)throw new Error('musicCueId 不存在；先 motion_audio add/list')
        analysis=await analyzeBeats(assetPath(dir,cue.file))
        const tolerance=args.toleranceFrames??2
        if(!Number.isFinite(tolerance)||tolerance<0||tolerance>3)throw new Error('toleranceFrames 必须在0–3内')
      }
      const committed=await commitTimeline(dir,{
        lockKey:project.lockKey,
        baseRevision:typeof args.baseRevision==='string'&&args.baseRevision?args.baseRevision:observedRevision,
        mutate(current){
          if(args.action==='clear') {
            delete current.sync
            for(const shot of current.shots)delete shot.anchors
            return current
          }
          const cue=current.audio.find(item=>item.id===args.musicCueId)
          if(!cue)throw new Error('musicCueId 不存在；先 motion_audio add/list')
          const tolerance=args.toleranceFrames??2
          current.sync={version:1,musicCueId:cue.id,analysis,analysisSourceHash:filmHash(assetPath(dir,cue.file)),anchors:jsonArray(args.anchors),outputOffsetSeconds:args.outputOffsetSeconds??0,toleranceFrames:tolerance}
          return resolveSync(current)
        },
      })
      if(committed.conflict)throw new Error('revision conflict：工程已被修改，音乐绑定没有写入；重新 motion_sync {action:"list"} 后再试')
      return {summary:args.action==='clear'?'已解除音乐绑定':'已绑定音乐、画面与音效；场景用 anchors.<name> 驱动动作关键帧',details:JSON.stringify(committed.timeline.sync||{})}
    },
  })

  //   motion_audio verify    渲后回测：成片里的声音到底偏了多少帧
  register({
    name: 'motion_audio_verify',
    description: '按 motion_sync 锚点对照成片里的音乐、音效与动作。超差标 fail，证据不足标 unverified。报告在 .out/qa/sync/report.json。',
    parameters: {
      path: { type: 'string' },
      page: { type: 'number' },

    },
    output: { schema: { type: 'object', additionalProperties: false, properties: { summary: { type: 'string', required: true }, details: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }] },
    async execute(args, exec) {
      const { scope, dir } = await motionProjectOf(args, exec)
      if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('当前会话为只读')
      const timeline = readTimeline(dir)
      const revision = timelineRevision(timeline)
      const source = filmSource(scope, dir, revision)
      const report = await verifySync(dir, source.file, timeline, {
        signal: exec.signal, verify: () => verifyReview(scope, dir, revision),
      })
      return { summary: '成片音画对照：' + report.status + '（' + report.rows.length + ' 个锚点）',
        details: JSON.stringify(report) }
    },
  })

  //   motion_voice           旁白：脚本 → 估时长 → 重排镜头 → 合成 → 字幕
  //
  //     为什么时长由旁白说了算：旁白是"内容的长度"，画面是"内容的形状"。
  //     先按字速估、合成后用真实时长再重排一次，镜头跟着句子走 —— 反过来做
  //     （先定死镜头再塞旁白）只能靠变速或砍句，两个都难看。
  register({
    name: 'motion_voice',
    description: '旁白和字幕按 ## shot-N 分节，一句一行。list 查音色，plan 估时排期，say 通过 edge-tts 合成（可回退 SAPI）并按实长排期，align 用已有录音重排。改句后复用其余缓存。',
    parameters: {
      path: { type: 'string' },
      page: { type: 'number' },
      action: { type: 'string', required: true, description: 'list | plan | say | align' },
      script: { type: 'string', description: '以 # 开头的正文或路径，默认工程 voice.script.md。' },
      voice: { type: 'string', description: '默认 zh-CN-XiaoxiaoNeural。' },
      rate: { type: 'string', description: '语速，默认 +0%（+8% 更紧凑）' },
      pitch: { type: 'string', description: '音高，默认 +0Hz' },
      cps: { type: 'number', description: '估算用的字/秒，中文默认 4.8' },
      fit: { type: 'string', description: 'grow 只延长（默认），exact 收紧，none 不改时长。' },
      gainDb: { type: 'number', description: '旁白增益，默认 0 dB。' },
      force: { type: 'boolean', description: '忽略缓存重新合成' },
      baseRevision: { type: 'string', description: '填已读 revision。省略时按调用开始时的版本检查。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: { summary: { type: 'string', required: true }, details: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.summary + '\n' + value.details }] },
    async execute(args, exec) {
      const { scope, dir, project } = await motionProjectOf(args, exec)
      const action = String(args.action || 'list')
      const timeline = readTimeline(dir)
      const fps = Number(timeline.fps) || 30
      const observedRevision = timelineRevision(timeline)

      if (action === 'list') {
        const cues = (Array.isArray(timeline.audio) ? timeline.audio : []).filter((cue) => cue && cue.role === 'voice')
        const rows = cues.map((cue) => '- ' + (cue.from / fps).toFixed(2) + 's · ' + (cue.durationInFrames / fps).toFixed(2) + 's · ' + cue.file)
        const subtitles = Array.isArray(timeline.subtitles) ? timeline.subtitles.length : 0
        const hasEdge = await edgeAvailable()
        return {
          summary: '旁白：' + cues.length + ' 条音轨 / ' + subtitles + ' 条字幕 · 合成器 ' + (hasEdge ? 'edge-tts 可用' : 'edge 不可用（会退回 SAPI）'),
          details: [
            rows.length ? rows.join('\n') : '（还没有旁白：先写 ' + joinPath(dir, 'voice.script.md') + '，再 motion_voice action=plan）',
            '',
            '音色（' + VOICE_DEFAULTS.voice + ' 是默认）：',
            ...VOICE_CHOICES.map((item) => '- ' + item.name + ' · ' + item.gender + ' · ' + item.tags + ' — ' + item.note),
            '',
            '脚本格式：## shot-1 一节，一句一行；> 开头的行当备注。',
          ].join('\n'),
        }
      }

      if (policyFor(scope.sessionId)?.mode === 'read-only') throw new Error('这条画布是只读的，改不了旁白')

      if (typeof args.script === 'string' && args.script.trim() && !args.script.trim().startsWith('#'))
        workspacePath(scope, isAbsolute(args.script) ? args.script : joinPath(dir, args.script.trim()))
      const { markdown, source } = readScript(dir, args.script)
      const script = parseScript(markdown)
      if (!script.length) throw new Error('脚本里没解析出句子：需要 ## shot-1 这样的分节 + 一句一行')
      const options = { voice: args.voice || VOICE_DEFAULTS.voice, rate: args.rate || VOICE_DEFAULTS.rate, pitch: args.pitch || VOICE_DEFAULTS.pitch, cps: Number(args.cps) || VOICE_DEFAULTS.cps, fit: args.fit || 'grow', gainDb: Number.isFinite(Number(args.gainDb)) ? Number(args.gainDb) : VOICE_DEFAULTS.gainDb, force: args.force === true }

      let planned
      if (action === 'plan') planned = planNarration(timeline, script, options)
      else if (action === 'say') planned = await sayNarration(dir, timeline, script, options)
      else if (action === 'align') planned = await alignNarration(dir, timeline, script, options)
      else throw new Error('action 只能是 list / plan / say / align')

      const next = planned.timeline
      const committed = await commitTimeline(dir, {
        lockKey: project.lockKey,
        baseRevision: typeof args.baseRevision === 'string' && args.baseRevision ? args.baseRevision : observedRevision,
        timeline: next,
      })
      if (committed.conflict) {
        throw new Error('revision conflict：工程已被修改，旁白排期没有写入；重新 motion_voice {action:"list"} 后再试')
      }
      const saved = committed.timeline
      const checks = checkNarration(saved, planned.lines)
      const before = timeline.durationInFrames / fps
      const after = saved.durationInFrames / fps
      const grew = saved.shots.filter((shot, index) => shot.durationFrames !== timeline.shots[index].durationFrames).length
      const speech = totalSpeechSeconds(planned.lines, fps)
      return {
        summary: '旁白 ' + planned.lines.length + ' 句 / ' + speech.toFixed(1) + 's · 片长 ' + before.toFixed(1) + 's → ' + after.toFixed(1) + 's'
          + (grew ? '（' + grew + ' 镜被重排）' : '（时长没变）') + ' · 检查 ' + checks.verdict,
        details: [
          '脚本：' + source + ' · 音色 ' + options.voice + ' · 语速 ' + options.rate + ' · 模式 ' + options.fit,
          action === 'say' ? '已合成 ' + planned.lines.filter((line) => line.measured).length + ' 句（命中的走缓存，不重复调网）' : '',
          '',
          describeNarration(planned.lines, saved.shots, fps),
          '',
          '检查：',
          ...checks.checks.map((check) => '- [' + check.level + '] ' + check.message),
        ].filter(Boolean).join('\n'),
      }
    },
  })
}
