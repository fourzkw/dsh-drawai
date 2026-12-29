import { drawaiT as tr, drawaiUseLocale } from '../i18n.js'
// 剪辑工作台编辑器。时间轴由此处维护，场景预览可在独立播放器中切换版本。

import React from 'react'
import { createRoot } from 'react-dom/client'
import { SamplingDialog } from './workbench-sampling.jsx'
import { FrameRefDialog } from './workbench-frame-ref.jsx'
import { previewScenePack, withScenePack } from './scene-pack.js'
import { cacheSignature } from './cache-window.js'
import { createSeekScheduler } from './playback.js'
import { StageOverlay, usePaneLayout, useResponsivePane, SourceMonitor, SourceMonitorContext } from './workbench-stage.jsx'
import * as OPS from './timeline-ops.js'
import { FPS_PRESETS, RESOLUTION_PRESETS } from './spec.js'
import { BIT_DEPTH_PIXEL_FORMAT, RENDER_DEFAULTS } from './render-settings.js'
import * as COMMANDS from './commands.js'
import { builtinMotionStyles, resolveTimelineStyles } from './style-resolver.js'
import { sharedElementBounds, TRANSITION_TYPES, transitionRowsOf, WIPE_DIRECTIONS } from './transitions.js'
import { useWorkbenchPreview } from './workbench-preview-frame.js'
import { SequenceEditor } from './workbench-sequence.jsx'
import { EasingSelect, CurveEditor } from './workbench-curve.jsx'
import { gradeControls } from './source-adapters.js'
import { initialBudget, ResourceMonitor } from './workbench-resources.jsx'
import { codeParameters } from './code-scene.js'
import { clipMarkerFrames, GraphicInspector, GraphicPicker, GraphicThumbnail } from './workbench-graphics.jsx'
import { animationElements } from './graphics.js'
import { glbSummary } from './glb.js'
import { glbAnimationTime } from './glb-animation.js'
import { sourceFrameAt } from './timeline-time.js'
import { KeyframeRuler } from './workbench-keyframes.jsx'
import { TimelineReview } from './workbench-review.jsx'
import { CandidateDialog } from './workbench-candidates.jsx'
import { CreativeDialog } from './workbench-creative.jsx'
import { TitleLayout } from './workbench-titles.jsx'
import { MoreMenu } from './workbench-more.jsx'
import { CheckDialog } from './workbench-checks.jsx'
import { ElementStagger } from './workbench-stagger.jsx'
import { PathEditor } from './workbench-path.jsx'
import { hasMotionPath, isPosition } from './spatial-path.js'
import { keyframeProperties, pathHeading, putKeyframe, THREE_KEYS } from './keyframes.js'

const BOOT = window.__DRAWAI_WORKBENCH__ || {}
const API = '/drawai/workbench/api'
const HEADER_W = 152
const MIN_DURATION = 2
const UI_STATE_KEY = BOOT.project?.draftScope && !BOOT.project.readOnly ? 'drawai-workbench-draft:' + BOOT.project.draftScope : ''
const UI_STATE_MAX_AGE = 2 * 60 * 60 * 1000
let activeBundleKey = ''
let activeBundleVersion = ''

const clone = (value) => JSON.parse(JSON.stringify(value))
const clamp = (value, low, high) => Math.min(Math.max(value, low), high)
const frameOf = (value) => Math.round(Number(value) || 0)
const clipCount = (count) => count === 1 ? tr('1 段') : tr('{count} 段', { count })
const itemCount = (count) => count === 1 ? tr('1 项') : tr('{count} 项', { count })
const fpsOf = (timeline) => Number(timeline?.fps) || 30
const durationOf = (timeline) => Number(timeline?.durationInFrames) || 1
const PLAYHEAD_UI_INTERVAL = 80

/**
 * 播放头分两路发布：
 * - frame 每个预览帧都通知，只给时间轴红线这类不经过 React 的订阅者；
 * - uiFrame 约 12.5Hz 通知，给时间码和属性面板，避免播放时整棵工作台重渲染。
 */
function createPlayheadStore(initialFrame) {
  let frame = Math.max(0, frameOf(initialFrame))
  let uiFrame = frame
  const frameListeners = new Set()
  const uiListeners = new Set()
  let uiTimer = null
  let lastUiPublish = 0

  const publishUi = () => {
    if (uiTimer) {
      clearTimeout(uiTimer)
      uiTimer = null
    }
    if (uiFrame === frame) return
    uiFrame = frame
    lastUiPublish = Date.now()
    for (const listener of uiListeners) listener()
  }

  const scheduleUi = () => {
    const wait = Math.max(0, PLAYHEAD_UI_INTERVAL - (Date.now() - lastUiPublish))
    if (wait === 0) {
      publishUi()
      return
    }
    if (!uiTimer) uiTimer = setTimeout(publishUi, wait)
  }

  return {
    getFrame: () => frame,
    getUiFrame: () => uiFrame,
    setFrame(next, options = {}) {
      const value = Math.max(0, frameOf(next))
      const changed = value !== frame
      frame = value
      if (changed) {
        for (const listener of frameListeners) listener(frame)
      }
      if (options.immediate === true) publishUi()
      else if (changed) scheduleUi()
    },
    flush: publishUi,
    subscribeFrame(listener) {
      frameListeners.add(listener)
      return () => frameListeners.delete(listener)
    },
    subscribeUi(listener) {
      uiListeners.add(listener)
      return () => uiListeners.delete(listener)
    },
    dispose() {
      if (uiTimer) clearTimeout(uiTimer)
      uiTimer = null
      frameListeners.clear()
      uiListeners.clear()
    },
  }
}

// Memoized timeline rows and source cards also need to refresh on language changes.
const WorkbenchLanguage = React.createContext('zh')
const PlayheadContext = React.createContext(null)

function usePlayheadStore() {
  const store = React.useContext(PlayheadContext)
  if (!store) throw new Error(tr('PlayheadContext 未挂载'))
  return store
}

function useUiPlayhead() {
  const store = usePlayheadStore()
  return React.useSyncExternalStore(store.subscribeUi, store.getUiFrame, store.getUiFrame)
}

let LIVE_COMMAND_JOURNAL = null

/** 给会创建片段或轨道的命令预留稳定 ID，宿主重放时才能得到同一张时间线。 */
function commandWithStableIds(timeline, operation) {
  const prepared = { ...operation }
  if (prepared.op === 'edit_sequence' && prepared.instancePath && !prepared.instanceSourceIds)
    prepared.instanceSourceIds = prepared.instancePath.map(() => OPS.newClipId('instance'))
  if (prepared.op === 'insert_clip' || prepared.op === 'overwrite_clip') {
    const role = prepared.op === 'overwrite_clip' ? (prepared.role || 'main') : prepared.role
    prepared.clipId = prepared.clipId || OPS.newClipId(role === 'main' ? 'clip' : 'overlay')
    if (prepared.op === 'insert_clip' && role === 'main') {
      prepared.splitRightClipId = prepared.splitRightClipId || OPS.newClipId('clip')
    } else if (prepared.op === 'insert_clip') {
      prepared.newTrackId = prepared.newTrackId || OPS.newClipId('overlay')
    }
  } else if (prepared.op === 'split_clip') {
    const track = (timeline.tracks || []).find((item) => item.clips.some((clip) => clip.id === prepared.clipId))
    prepared.rightClipId = prepared.rightClipId || OPS.newClipId(track?.role === 'overlay' ? 'overlay' : 'clip')
  } else if (['trim_clip', 'move_clip', 'update_clip'].includes(prepared.op)) {
    prepared.newTrackId = prepared.newTrackId || OPS.newClipId('overlay')
  }
  if (prepared.op === 'add_audio') prepared.cueId = prepared.cueId || OPS.newClipId('cue')
  if (prepared.op === 'create_scene') prepared.sceneId = prepared.sceneId || OPS.newClipId('scene')
  if (prepared.op === 'add_placeholder') prepared.placeholderId = prepared.placeholderId || OPS.newClipId('placeholder')
  if (prepared.op === 'fill_placeholder') prepared.clipId = prepared.clipId || OPS.newClipId('clip')
  if (prepared.op === 'add_transition') prepared.transitionId = prepared.transitionId || OPS.newClipId('transition')
  if (prepared.op === 'insert_clip' && prepared.role === 'main' && prepared.ripple === undefined) prepared.ripple = 'all'
  if (prepared.op === 'delete_clip' && prepared.ripple === undefined) {
    const track = (timeline.tracks || []).find((item) => item.clips.some((clip) => clip.id === prepared.clipId))
    if (track?.role === 'main') prepared.ripple = 'all'
  }
  if (prepared.op === 'group_clips' && !prepared.groupId) prepared.groupId = OPS.newClipId('group')
  if (prepared.op === 'delete_group' && prepared.ripple === undefined) {
    const hasMain = (timeline.tracks || []).some((track) => track.role === 'main' &&
      track.clips.some((clip) => clip.groupId === prepared.groupId))
    if (hasMain) prepared.ripple = 'all'
  }
  return prepared
}

/** 工作台和 AI 都从这一层执行同一条 L1 命令；成功后才记入待保存变更集。 */
function runCommand(timeline, operation) {
  const journal = LIVE_COMMAND_JOURNAL
  const prepared = journal ? commandWithStableIds(timeline, operation) : operation
  const next = COMMANDS.applyTimelineCommands(timeline, [prepared]).timeline
  if (journal) journal.push(prepared)
  return next
}

function compactCommandJournal(operations) {
  const compacted = []
  for (const operation of operations) {
    const previous = compacted[compacted.length - 1]
    if (previous?.op === 'update_audio' && operation.op === 'update_audio'
      && previous.cueId === operation.cueId) {
      compacted[compacted.length - 1] = { ...previous, patch: { ...previous.patch, ...operation.patch } }
      continue
    }
    if (['set_keyframes', 'set_element_keyframes'].includes(operation.op) && previous?.op === operation.op
      && previous.clipId === operation.clipId && previous.elementId === operation.elementId) {
      compacted[compacted.length - 1] = operation
      continue
    }
    const geometry = ['durationFrames', 'inOffset', 'startFrame', 'speed']
    const mergeable = previous?.op === 'update_clip' && operation.op === 'update_clip'
      && previous.clipId === operation.clipId
      && !geometry.some((key) => previous.patch?.[key] !== undefined || operation.patch?.[key] !== undefined)
    if (!mergeable) {
      compacted.push(operation)
      continue
    }
    const patch = { ...previous.patch, ...operation.patch }
    if (previous.patch.transform || operation.patch.transform) {
      patch.transform = { ...(previous.patch.transform || {}), ...(operation.patch.transform || {}) }
    }
    delete previous.newTrackId
    delete operation.newTrackId
    compacted[compacted.length - 1] = { ...previous, patch }
  }
  return compacted
}

function takeRestoredUiState() {
  if (!UI_STATE_KEY) return null
  try {
    const raw = window.sessionStorage.getItem(UI_STATE_KEY)
    if (!raw) return null
    window.sessionStorage.removeItem(UI_STATE_KEY)
    const state = JSON.parse(raw)
    if (state?.version !== 2 || !state.dirty || !state.at || !state.revision || Date.now() - state.at > UI_STATE_MAX_AGE) return null
    state.timeline = OPS.normalizeTimeline(state.timeline)
    state.base = OPS.normalizeTimeline(state.base)
    return state
  } catch {
    return null
  }
}

// 旧版在自动重载前会暂存草稿。升级后的首次打开仍能恢复这份草稿。
const RESTORED_UI = takeRestoredUiState()

function postToParent(message) {
  try {
    window.parent.postMessage(message, window.location.origin)
    return true
  } catch {
    return false
  }
}

async function request(action, payload = {}, signal) {
  const response = await fetch(API, {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json', 'x-drawai-save': '1' },
    body: JSON.stringify({ token: BOOT.token, clientId: BOOT.clientId, action, bundleKey: activeBundleKey,
      bundleVersion: activeBundleVersion, ...payload }),
  })
  return readResponse(response)
}

async function readResponse(response) {
  let data
  try { data = await response.json() } catch { throw new Error(tr('工作台接口返回不是 JSON（HTTP {status}）', { status: response.status })) }
  if (!response.ok) throw new Error(data?.error || ('HTTP ' + response.status))
  if (data && data.ok === false && !data.conflict) throw new Error(data.error || tr('操作失败'))
  return data
}

async function uploadLocalVideo(file) {
  const query = new URLSearchParams({ name: file.name })
  return readResponse(await fetch(API + '/import-video?' + query, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'x-drawai-workbench-token': BOOT.token },
    body: file,
  }))
}

function mainTrackOf(timeline) {
  return (timeline.tracks || []).find((track) => track.role === 'main') || timeline.tracks[0]
}
function overlayTracksOf(timeline) {
  return (timeline.tracks || []).filter((track) => track.role === 'overlay')
}
function clipInTimeline(timeline, clipId) {
  for (const track of timeline?.tracks || []) {
    const clip = track.clips.find((item) => item.id === clipId)
    if (clip) return { track, clip }
  }
  return null
}
function sourceMapOf(timeline) {
  return new Map((timeline.shots || []).map((shot) => [shot.id, shot]))
}

function sourceEntriesOf(timeline, provided) {
  if (Array.isArray(provided) && provided.length) return provided
  return Array.isArray(timeline?.shots) ? timeline.shots : []
}

function recipeOf(source) {
  if (source?.recipeId) return source.recipeId
  if (source?.kind === 'shotcard' || source?.cardId) return 'shotcard'
  if (source?.kind === 'mgstyle' || source?.mgStyleSlug || source?.styleSlug) return 'mgstyle'
  if (source?.kind === 'video') return 'video'
  if (source?.kind === 'image' || source?.kind === 'vector' || source?.kind === 'static') return 'image'
  return 'scene'
}

function isPlayableSource(source) {
  return OPS.isPlayableSource(source)
}

function sourceTypeLabel(source) {
  if (source?.generator?.engine === 'hyperframes') return source.generator.transparent ? tr('HyperFrames · 透明') : tr('HyperFrames 动画')
  if (source?.generator?.engine) return source.generator.engine + tr(' 动画')
  return { graphic: tr('动态图形'), sequence: tr('子序列'), scene: tr('动画场景'), image: tr('图片'), video: tr('视频'), shotcard: tr('镜头卡'), mgstyle: tr('风格卡') }[recipeOf(source)] || tr('素材')
}

const SOURCE_CATEGORIES = [
  { id: 'all', label: '全部', match: () => true },
  { id: 'media', label: '媒体', match: isPlayableSource },
  { id: 'shotcard', label: '镜头卡', match: (source) => recipeOf(source) === 'shotcard' },
  { id: 'mgstyle', label: '风格卡', match: (source) => recipeOf(source) === 'mgstyle' },
]
const EMPTY_SOURCE_USAGE = Object.freeze({ usedByClips: 0, referencedByClips: 0, referencedBySources: 0, versionCount: 0 })

function sourceLabel(source) {
  if (source?.styleName && source.name === '整片风格') return source.styleName
  return source?.name || source?.label || source?.cardLabel || source?.id || tr('未命名素材')
}

function sourceDurationLabel(source, fps) {
  if (OPS.isStaticSource(source)) return tr('可自由拉长')
  const seconds = Number(source?.seconds)
  if (Number.isFinite(seconds) && seconds > 0) return seconds.toFixed(seconds >= 10 ? 1 : 2) + 's'
  const frames = Number(source?.sourceDurationFrames) || Number(source?.durationFrames)
  if (Number.isFinite(frames) && frames > 0) return (frames / fps).toFixed(2) + 's'
  return tr('静态素材')
}

function sourceVersionOf(source) {
  return String(source?.versionAt || source?.at || '')
}

function latestSourceIdsOf(entries) {
  const latest = new Map()
  for (const source of entries) {
    const key = source.originKey || source.id
    const current = latest.get(key)
    if (!current || sourceVersionOf(source) >= sourceVersionOf(current)) latest.set(key, source)
  }
  return new Set([...latest.values()].map((source) => source.id))
}

/** 素材卡需要的关系索引。时间轴变化时一次扫完，避免每张卡各自重复遍历。 */
function sourceUsageByIdOf(timeline, entries) {
  const usage = new Map()
  const usageOf = (sourceId) => {
    if (!sourceId) return { usedByClips: 0, referencedByClips: 0, referencedBySources: 0, versionCount: 0 }
    let row = usage.get(sourceId)
    if (!row) {
      row = { usedByClips: 0, referencedByClips: 0, referencedBySources: 0, versionCount: 0 }
      usage.set(sourceId, row)
    }
    return row
  }
  const versions = new Map()
  for (const source of timeline.shots || []) {
    const key = source.originKey || source.id
    versions.set(key, (versions.get(key) || 0) + 1)
  }
  for (const track of timeline.tracks || []) {
    for (const clip of track.clips || []) {
      usageOf(clip.shotId).usedByClips += 1
      usageOf(clip.referenceSourceId || clip.reference?.sourceId).referencedByClips += 1
    }
  }
  for (const source of timeline.shots || []) {
    if (source.recipeId === 'sequence') {
      for (const track of source.sequence.tracks) for (const clip of track.clips) {
        usageOf(clip.shotId).referencedBySources += 1
        usageOf(clip.referenceSourceId || clip.reference?.sourceId).referencedBySources += 1
      }
    }
    for (const referenceId of source.referenceIds || []) {
      if (referenceId !== source.id) usageOf(referenceId).referencedBySources += 1
    }
  }
  for (const source of entries) {
    usageOf(source.id).versionCount = versions.get(source.originKey || source.id) || 0
  }
  return usage
}

function sourceReferenceTargetsOf(timeline, sources) {
  return (mainTrackOf(timeline)?.clips || []).map((clip, index) => ({
    id: clip.id,
    label: tr('主轨第 {index} 段', { index: index + 1 }) + ' · ' + sourceLabel(sources.get(clip.shotId)) + ' · ' + clip.startFrame + 'f',
  }))
}

function stableJson(value) {
  if (Array.isArray(value)) return value.map(stableJson)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableJson(value[key])]))
  }
  return value
}

function timelineSignatureWithoutImports(timeline) {
  if (!timeline || typeof timeline !== 'object') return ''
  const rest = { ...timeline }
  rest.authoredSources = (timeline.shots || []).filter((s) => ['sequence', 'graphic'].includes(s.recipeId))
  delete rest.shots
  delete rest.audio
  return JSON.stringify(stableJson(rest))
}

function mergeProjectSources(timeline, diskTimeline) {
  if (!timeline || !Array.isArray(diskTimeline?.shots)) return timeline
  // Authored sources are editable state. Importing a file must preserve
  // unsaved graphics and sequences as well as their undo snapshots.
  const local = (timeline.shots || []).filter((s) => ['sequence', 'graphic'].includes(s.recipeId))
  return { ...timeline, shots: clone([...diskTimeline.shots.filter((s) => !['sequence', 'graphic'].includes(s.recipeId)), ...local]) }
}

function mergeProjectImports(timeline, diskTimeline, includeAudio) {
  if (!timeline || !diskTimeline || typeof diskTimeline !== 'object') return timeline
  const next = mergeProjectSources(timeline, diskTimeline)
  return includeAudio && Array.isArray(diskTimeline.audio) ? { ...next, audio: clone(diskTimeline.audio) } : next
}

function sameValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function projectImportMergePlan(current, base, disk) {
  const importsOnly = timelineSignatureWithoutImports(base) === timelineSignatureWithoutImports(disk)
  const localAudioChanged = !sameValue(current?.audio || [], base?.audio || [])
  const diskAudioChanged = !sameValue(disk?.audio || [], base?.audio || [])
  return {
    importsOnly,
    includeAudio: importsOnly && diskAudioChanged && !localAudioChanged,
    canAdvanceBase: importsOnly && (!diskAudioChanged || !localAudioChanged),
  }
}

function timecode(frame, fps) {
  const total = Math.max(0, frame) / fps
  const seconds = Math.floor(total)
  const frames = Math.round((total - seconds) * fps)
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
  const ss = String(seconds % 60).padStart(2, '0')
  return mm + ':' + ss + ':' + String(frames).padStart(2, '0')
}

function bindingsOf(timeline, bindings) {
  void timeline
  return OPS.cueBindingsOf(bindings)
}

function cueColor(role) {
  if (role === 'voice') return '#3f8cff'
  if (role === 'bgm') return '#9b7bff'
  return '#28b487'
}

const css = `
*{box-sizing:border-box}
html,body,#root{height:100%;margin:0}
:root{color-scheme:dark;--wb-bg:var(--wb-host-bg,#141519);--wb-bg-elev:var(--wb-host-panel,#191a20);--wb-bg-panel:var(--wb-host-panel,#18191f);--wb-bg-control:var(--wb-host-button,#23252c);--wb-bg-control-hover:color-mix(in srgb,var(--wb-bg-control) 82%,var(--wb-text));--wb-bg-input:color-mix(in srgb,var(--wb-bg-panel) 86%,var(--wb-text) 14%);--wb-bg-stage:#0b0c0f;--wb-bg-timeline:color-mix(in srgb,var(--wb-bg) 86%,var(--wb-bg-panel) 14%);--wb-bg-track-head:var(--wb-bg-panel);--wb-bg-lane-a:#191b21;--wb-bg-lane-b:#17191e;--wb-bg-lane-main-a:#1b1d24;--wb-bg-lane-main-b:#181a20;--wb-bg-clip-a:#2b2f3a;--wb-bg-clip-b:#242833;--wb-bg-overlay-a:#1d1a25;--wb-bg-overlay-b:#191720;--wb-bg-audio-a:#20312c;--wb-bg-audio-b:#1d2926;--wb-bg-voice-a:#1d2838;--wb-bg-voice-b:#1a2331;--wb-bg-bgm-a:#271f38;--wb-bg-bgm-b:#211b2f;--wb-bg-caption-a:#3a301c;--wb-bg-caption-b:#2c2618;--wb-text:var(--wb-host-text,#e8e9ee);--wb-text-strong:#fff;--wb-muted:var(--wb-host-muted,#a4a7b2);--wb-dim:#767a86;--wb-faint:#717582;--wb-border:var(--wb-host-border,#2a2c33);--wb-border-strong:#353842;--wb-border-input:color-mix(in srgb,var(--wb-border) 73%,var(--wb-text));--wb-accent:var(--wb-host-accent,#7d6ae0);--wb-accent-soft:#a18cff;--wb-accent-bg:color-mix(in srgb,var(--wb-accent) 84%,#000);--wb-danger:#ffb4bd;--wb-warn:#ffcf7a;--wb-warn-bg:#2a2317;--wb-warn-border:#5b4826;--wb-danger-bg:#2b1a1d;--wb-danger-border:#5d2a31;--wb-toast:#2a2c35;--wb-playhead:#ff5d6c;--wb-shadow:0 10px 30px #0007}
:root[data-drawai-theme=light]{color-scheme:light;--wb-bg:var(--wb-host-bg,#f7f8fa);--wb-bg-elev:var(--wb-host-panel,#fff);--wb-bg-panel:var(--wb-host-panel,#f2f3f5);--wb-bg-control:var(--wb-host-button,#fff);--wb-bg-control-hover:#eef1f5;--wb-bg-input:#fff;--wb-bg-stage:#e9ebef;--wb-bg-timeline:#fafbfc;--wb-bg-track-head:#f2f3f5;--wb-bg-lane-a:#fff;--wb-bg-lane-b:#f7f8fa;--wb-bg-lane-main-a:#f4f6f9;--wb-bg-lane-main-b:#eef1f5;--wb-bg-clip-a:#e8edf5;--wb-bg-clip-b:#dfe6ef;--wb-bg-overlay-a:#f2edf9;--wb-bg-overlay-b:#ebe4f5;--wb-bg-audio-a:#e6f3ee;--wb-bg-audio-b:#dcece5;--wb-bg-voice-a:#e7effb;--wb-bg-voice-b:#dce7f7;--wb-bg-bgm-a:#eee8fb;--wb-bg-bgm-b:#e6def7;--wb-bg-caption-a:#fff4dc;--wb-bg-caption-b:#f8ead0;--wb-text:var(--wb-host-text,#282c35);--wb-text-strong:#111318;--wb-muted:var(--wb-host-muted,#737a86);--wb-dim:#8a919c;--wb-faint:#9aa0aa;--wb-border:var(--wb-host-border,#e1e3e8);--wb-border-strong:#cfd4dc;--wb-border-input:#d5dae2;--wb-accent:var(--wb-host-accent,#2f6fed);--wb-accent-soft:#2f6fed;--wb-accent-bg:#2f6fed;--wb-danger:#b42318;--wb-warn:#8a5a00;--wb-warn-bg:#fff7e6;--wb-warn-border:#f0d49a;--wb-danger-bg:#fff2f0;--wb-danger-border:#f2b8b5;--wb-toast:#fff;--wb-playhead:#e5484d;--wb-shadow:0 10px 30px #1b23330f}
body{background:var(--wb-bg);color:var(--wb-text);font-family:Inter,"Noto Sans SC","Microsoft YaHei",system-ui,sans-serif;overflow:hidden}
.wb-root{height:100%;display:flex;overflow:auto;flex-direction:column;background:var(--wb-bg)}
.wb-root:focus{outline:none}
.wb-root:lang(en) .wb-export span{margin-inline-start:.25em}
.wb-root:lang(en) .wb-tl-toolbar{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin}
.wb-root:lang(en) .wb-tl-toolbar>*{flex-shrink:0}
.wb-root:lang(en) :is(.wb-library,.wb-inspector) .wb-btn{white-space:normal;overflow-wrap:anywhere}
@media(max-width:760px){.wb-root:lang(en) .wb-header .wb-heading{display:none}.wb-root:lang(en) .wb-header{flex-wrap:wrap}}
.wb-header{display:flex;align-items:center;gap:8px;padding:7px 10px;border-bottom:1px solid var(--wb-border);background:var(--wb-bg-elev);flex:0 0 auto;min-height:46px}
.wb-heading{display:flex;align-items:center;gap:7px;min-width:0;max-width:min(46vw,460px);overflow:hidden}
.wb-title{font-weight:650;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wb-page{flex:0 0 auto;border:1px solid var(--wb-border);border-radius:999px;padding:1px 7px;color:var(--wb-muted);font-size:10.5px;white-space:nowrap}
.wb-header .wb-export-spec{font-size:11.5px;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis}
.wb-meta{font-size:11.5px;color:var(--wb-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:28vw}
.wb-spacer{flex:1}
.wb-btn{appearance:none;border:1px solid var(--wb-border-strong);background:var(--wb-bg-control);color:var(--wb-text);border-radius:8px;padding:6px 10px;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.wb-btn:hover{border-color:color-mix(in srgb,var(--wb-border-strong) 72%,var(--wb-text));background:var(--wb-bg-control-hover)}
.wb-btn:disabled{opacity:.42;cursor:default}
.wb-compare-tag{background:var(--wb-accent-bg);color:#fff;border-radius:9px;padding:1px 6px;margin-left:5px}
.wb-btn.primary{background:var(--wb-accent-bg);border-color:var(--wb-accent);color:#fff}
.wb-btn.primary:hover{background:color-mix(in srgb,var(--wb-accent-bg) 82%,#fff)}
.wb-btn.danger{color:var(--wb-danger);border-color:var(--wb-danger-border)}
.wb-btn.back{font-weight:600}
.wb-btn.icon{padding:5px 8px}
.wb-save{font-variant-numeric:tabular-nums}
.wb-save.dirty{color:var(--wb-warn);border-color:var(--wb-warn-border);background:var(--wb-warn-bg)}
.wb-main{flex:1;min-height:0;display:flex;position:relative;overflow:hidden}
.wb-preview-col{flex:1;min-width:0;display:flex;flex-direction:column;padding:10px 12px 8px;gap:8px}
.wb-library{width:292px;flex:0 0 292px;min-height:0;display:flex;flex-direction:column;background:var(--wb-bg-elev);border-right:1px solid var(--wb-border);overflow:hidden}
.wb-library:not(.open){display:none}
.wb-library-head{display:flex;flex-direction:column;gap:8px;padding:12px 12px 10px;border-bottom:1px solid var(--wb-border);background:var(--wb-bg-elev)}
.wb-library-title{display:flex;align-items:center;gap:7px;min-height:22px}
.wb-library-title h3{margin:0;font-size:13px;font-weight:650;color:var(--wb-text)}
.wb-library-title .count{font-size:10.5px;color:var(--wb-faint);font-variant-numeric:tabular-nums}
.wb-library-close{margin-left:auto;display:none}
.wb-library-import .wb-btn{width:100%;justify-content:center}
.wb-library-import{display:grid;grid-template-columns:1fr 1fr;gap:5px}
.wb-library-search{position:relative;display:block}
.wb-library-search::before{content:"⌕";position:absolute;left:9px;top:50%;transform:translateY(-50%);font-size:14px;color:var(--wb-faint);pointer-events:none}
.wb-library-search input{width:100%;height:30px;border:1px solid var(--wb-border-input);border-radius:7px;background:var(--wb-bg-input);color:var(--wb-text);padding:0 9px 0 27px;font:inherit;font-size:11.5px}
.wb-library-filters{display:flex;flex-wrap:wrap;gap:5px}
.wb-library-filter{appearance:none;display:inline-flex;align-items:center;gap:5px;border:1px solid transparent;border-radius:999px;background:transparent;color:var(--wb-muted);padding:3px 7px;font:inherit;font-size:10.5px;cursor:pointer}
.wb-library-filter:hover{background:var(--wb-bg-control-hover);color:var(--wb-text)}
.wb-library-filter[aria-pressed=true]{border-color:color-mix(in srgb,var(--wb-accent) 42%,var(--wb-border));background:color-mix(in srgb,var(--wb-accent) 14%,transparent);color:var(--wb-text-strong)}
.wb-library-filter .count{font-size:9.5px;color:var(--wb-faint);font-variant-numeric:tabular-nums}
.wb-library-filter[aria-pressed=true] .count{color:var(--wb-accent-soft)}
.wb-library-grid{grid-auto-rows:max-content;flex:1;min-height:0;overflow:auto;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:10px;align-content:start;scrollbar-width:thin}
.wb-library-foot{display:flex;align-items:center;gap:6px;padding:8px 12px;border-top:1px solid var(--wb-border);font-size:10.5px;color:var(--wb-faint);background:var(--wb-bg-elev)}
.wb-library-foot strong{font-weight:550;color:var(--wb-muted);font-variant-numeric:tabular-nums}
.wb-library-backdrop{display:none}
.wb-source{min-width:0;border:1px solid var(--wb-border);border-radius:9px;background:var(--wb-bg-panel);overflow:hidden;display:flex;flex-direction:column}
.wb-source.current{border-color:color-mix(in srgb,var(--wb-accent) 55%,var(--wb-border))}
.wb-source-preview{flex:none;display:block;position:relative;aspect-ratio:16/10;background:var(--wb-bg-stage);overflow:hidden;text-decoration:none}
.wb-source-preview img{width:100%;height:100%;object-fit:contain;display:block}
.wb-source-preview .placeholder{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--wb-faint);font-size:11px}
.wb-source-kind,.wb-source-new,.wb-source-duration{position:absolute;z-index:1;border-radius:4px;background:#000000b8;color:#fff;padding:2px 5px;font-size:9px;line-height:1.35;backdrop-filter:blur(4px)}
.wb-source-kind{left:6px;top:6px;max-width:calc(100% - 58px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wb-source-new{right:6px;top:6px;background:color-mix(in srgb,var(--wb-accent-bg) 88%,#000);letter-spacing:.04em}
.wb-source-duration{right:6px;bottom:6px;font-variant-numeric:tabular-nums}
.wb-source-body{padding:7px;min-width:0}
.wb-source-name{font-size:11.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wb-source-meta{font-size:9.5px;color:var(--wb-muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wb-source-tags{display:flex;gap:3px;flex-wrap:wrap;margin-top:4px}
.wb-source-tag{border:1px solid var(--wb-border);border-radius:999px;padding:0 4px;font-size:9px;line-height:1.5;color:var(--wb-muted)}
.wb-source-tag.new{color:var(--wb-accent-soft);border-color:color-mix(in srgb,var(--wb-accent) 45%,var(--wb-border))}
.wb-source-tag.old{color:var(--wb-warn);border-color:var(--wb-warn-border)}
.wb-source-actions{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:6px}
.wb-source-actions .wb-btn{padding:3px 4px;font-size:10px;border-radius:6px;overflow:hidden;text-overflow:ellipsis}
.wb-source-confirm{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-top:6px;padding:6px;border:1px solid var(--wb-danger-border);border-radius:7px;background:var(--wb-danger-bg);font-size:10px;color:var(--wb-text)}
.wb-source-confirm span{flex:1 1 100%}
.wb-source-confirm .wb-btn{padding:3px 5px;font-size:10px;border-radius:6px}
.wb-source-more{overflow-wrap:anywhere;margin-top:6px;border-top:1px solid var(--wb-border);padding-top:5px;font-size:10px;color:var(--wb-muted)}
.wb-source-more summary{cursor:pointer;color:var(--wb-muted)}
.wb-source-more .preview-link{display:inline-block;margin:5px 0;color:var(--wb-accent-soft)}
.wb-source-more pre{max-height:120px;overflow:auto;white-space:pre-wrap;word-break:break-word;background:var(--wb-bg-stage);border:1px solid var(--wb-border);border-radius:6px;padding:6px;font-size:9.5px;color:var(--wb-text);margin:5px 0}
.wb-source-more select{width:100%;height:26px;margin:3px 0 5px;border:1px solid var(--wb-border-input);border-radius:6px;background:var(--wb-bg-input);color:var(--wb-text);font:inherit;font-size:10px}
.wb-source-more .row{display:flex;gap:4px}
.wb-source-more .row .wb-btn{flex:1;padding:3px 5px;font-size:10px}
.wb-source-manage{display:flex;margin-top:7px;padding-top:6px;border-top:1px solid var(--wb-border)}
.wb-source-manage .wb-btn{width:100%;padding:3px 5px;font-size:10px;color:var(--wb-danger);border-color:var(--wb-danger-border);background:var(--wb-danger-bg)}
.wb-source-manage .wb-btn:disabled{color:var(--wb-faint);border-color:var(--wb-border);background:transparent}
.wb-source-empty{grid-column:1/-1;min-height:150px;border:1px dashed var(--wb-border);border-radius:8px;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;padding:16px;text-align:center;color:var(--wb-muted);font-size:11.5px;line-height:1.7}
.wb-stage{flex:1;min-height:120px;background:var(--wb-bg-stage);border:1px solid var(--wb-border);border-radius:10px;display:flex;align-items:center;justify-content:center;overflow:hidden;position:relative}

.wb-stage-tools,.wb-source-monitor{position:absolute;inset:0;z-index:3;touch-action:none;overflow:hidden}
.wb-source-monitor{display:flex;flex-direction:column;background:var(--wb-bg-stage);z-index:5}
.wb-source-monitor video,.wb-source-monitor img{min-height:0;flex:1;width:100%;object-fit:contain}
.wb-monitor-head{display:flex;justify-content:space-between;align-items:center;padding:6px 10px;background:var(--wb-bg-panel);gap:8px}
.wb-monitor-head span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wb-layer-picker{position:absolute;z-index:4;left:8px;top:8px;max-width:calc(100% - 16px);touch-action:auto}
.wb-layer-list{display:grid;margin-top:4px;padding:8px;gap:5px;background:var(--wb-bg-panel);border:1px solid var(--wb-border);border-radius:8px;box-shadow:var(--wb-shadow);width:min(270px,66vw);max-width:100%;max-height:min(38vh,330px);overflow:auto;overscroll-behavior:contain}
.wb-layer-list input{min-width:0;width:100%;background:var(--wb-bg);border:1px solid var(--wb-border);color:inherit;border-radius:5px;padding:7px}
.wb-layer-item{display:grid;text-align:left;min-width:0;gap:3px;padding:6px;background:transparent;color:inherit;border:0;border-radius:5px;cursor:pointer}
.wb-layer-item:hover,.wb-layer-item[aria-pressed=true]{background:var(--wb-accent-bg);color:var(--wb-accent-soft)}
.wb-layer-item :is(span,small){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-layer-item small{color:var(--wb-muted)}
.wb-hit,.wb-selection{position:absolute;cursor:move}
.wb-selection{outline:2px solid var(--wb-accent);outline-offset:-2px}
.wb-grip{position:absolute;transform:translate(-50%,-50%);background:var(--wb-accent);border:2px solid white;color:white;padding:0;width:16px;height:16px;cursor:nwse-resize;border-radius:3px}
.wb-grip.rotate{width:24px;height:24px;border-radius:50%;cursor:grab}
.wb-guide{position:absolute;background:var(--wb-accent);pointer-events:none}
.wb-guide.x{left:50%;width:1px;top:0;bottom:0}
.wb-guide.y{top:50%;height:1px;left:0;right:0}
.wb-resize{flex:none;touch-action:none;cursor:col-resize;width:5px;background:var(--wb-border)}
.wb-resize.tracks{width:100%;height:5px;cursor:row-resize}
.wb-resize:hover,.wb-resize:focus-visible,.wb-btn[aria-pressed=true]{background:var(--wb-accent);color:white}
.wb-root .wb-tl-scroll{height:var(--wb-tracks,auto);max-height:clamp(100px,var(--wb-tracks,32vh),min(58vh,var(--wb-room,58vh)));min-height:min(150px,var(--wb-tracks,150px),var(--wb-room,150px))}
.wb-preview-col{min-height:0}
.wb-preview-col .wb-transport select.wb-btn{max-width:128px}
.wb-root .wb-header .wb-btn,.wb-root .wb-transport .wb-btn,.wb-root .wb-tl-toolbar .wb-btn{margin:0}
@media(max-width:1260px){
  .wb-preview-col .wb-transport{gap:5px}
  .wb-preview-col .wb-transport .wb-btn{padding-inline:6px}
  .wb-preview-col .wb-res-open{max-width:118px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .wb-preview-col .wb-transport .wb-preview-engine{max-width:95px}
}
@media(max-width:1190px){.wb-header .wb-meta,.wb-header .wb-export-spec{display:none}.wb-heading{max-width:22vw}.wb-header{gap:6px}.wb-header>.wb-btn{padding-inline:8px}}
@media(max-width:915px){.wb-header .wb-page{display:none}.wb-heading{max-width:18vw}}
@media(max-width:890px){.wb-header>.wb-btn,.wb-more>summary.wb-btn{padding-inline:6px}}
@media(max-width:980px),(max-height:650px){
  .wb-header,.wb-tl-toolbar{gap:5px}
  .wb-preview-col .wb-transport{gap:5px}
  .wb-preview-col .wb-transport .wb-btn{padding-inline:6px}
}
@media(max-width:760px),(max-height:650px){
  .wb-root .wb-tl-toolbar{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin}
  .wb-tl-toolbar>*{flex-shrink:0}
  .wb-tl-toolbar .wb-spacer{flex:1}
  .wb-preview-col .wb-transport{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin}
  .wb-preview-col .wb-transport>*{flex-shrink:0}
  .wb-preview-col .wb-transport .wb-spacer{flex:1}
}
@media(max-height:660px){.wb-root .wb-tl-scroll{height:min(var(--wb-tracks,26vh),var(--wb-room,58vh));min-height:100px}}
@media(max-width:610px){.wb-header .wb-page,.wb-header .wb-heading{display:none}}

@media(min-width:981px){.wb-main .wb-library{flex-basis:min(32vw,var(--wb-library,min(22.8vw,292px)))}.wb-main .wb-inspector{width:min(32vw,var(--wb-inspector,min(24vw,292px)))}}
@media(max-width:980px){.wb-resize:not(.tracks){display:none}}
.wb-root[data-expanded=true] .wb-preview-col{position:fixed;inset:0;z-index:80;background:var(--wb-bg)}
.wb-stage-frames,.wb-stage-frame{position:absolute;inset:0;width:100%;height:100%;border:0;pointer-events:none}
/* Match the preview document's default scheme so Chromium leaves the
   letterbox transparent and the workbench theme owns the stage color. */
.wb-stage-frame{opacity:0;color-scheme:normal;background:var(--wb-bg-stage)}
.wb-stage-frame.active{opacity:1;z-index:1}
.wb-preview-status{position:absolute;z-index:2;top:8px;left:8px;right:8px;width:fit-content;max-width:calc(100% - 16px);padding:4px 8px;border-radius:6px;background:var(--wb-bg-panel);color:var(--wb-muted);font-size:11px;pointer-events:none}
.wb-preview-status.error{color:var(--wb-danger)}
.wb-stage-empty{color:var(--wb-dim);font-size:13px;text-align:center;padding:24px;line-height:1.8;max-width:560px}
.wb-exposure{padding:0;color:inherit;margin:auto}
.wb-exposure::backdrop{background:#000a}
.wb-picker.wb-frame-ref{width:min(448px,94vw);padding:0;color:inherit;margin:auto}
.wb-frame-ref::backdrop{background:#000a}
.wb-frame-ref .wb-picker-body{padding:14px 16px;min-height:0;font-size:12px;line-height:1.55}
.wb-frame-ref .wb-picker-body p{margin:0 0 12px}
.wb-frame-ref .wb-field textarea{font:12px/1.5 monospace;overflow-wrap:anywhere}
.wb-frame-ref .wb-picker-foot [role=status]{flex:1;min-width:112px;font-size:12px}
.wb-exposure .wb-proof{display:grid;place-items:center;background:#0c1014;min-height:140px;max-height:44vh;overflow:hidden;border-radius:7px}
.wb-exposure .wb-proof img{display:block;max-width:100%;max-height:44vh;object-fit:contain}
.wb-sampling-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px}
.wb-sampling-row label{display:flex;align-items:center;gap:4px}
.wb-sampling-row [aria-pressed=true]{color:#fff;border-color:var(--wb-accent);background:var(--wb-accent-bg)}
.wb-picker-backdrop{position:fixed;inset:0;z-index:40;background:#0009;display:flex;align-items:center;justify-content:center;padding:24px}
.wb-picker{width:min(720px,94vw);max-height:min(720px,88vh);display:flex;flex-direction:column;background:var(--wb-bg-panel);border:1px solid var(--wb-border-strong);border-radius:12px;box-shadow:var(--wb-shadow);overflow:hidden}
.wb-picker-head{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid var(--wb-border)}
.wb-picker-head h3{margin:0;font-size:14px}
.wb-picker-head .wb-mini{color:var(--wb-muted)}
.wb-picker-body{flex:1;min-height:140px;overflow:auto;padding:8px 10px}
.wb-picker-row{display:flex;align-items:center;gap:10px;min-height:38px;padding:6px 8px;border-bottom:1px solid var(--wb-border);cursor:pointer}
.wb-picker-row:hover{background:var(--wb-bg-control-hover)}
.wb-picker-row.selected{background:color-mix(in srgb,var(--wb-accent) 16%,transparent)}
.wb-picker-row.disabled{opacity:.48;cursor:default}
.wb-picker-row input{flex:0 0 auto;accent-color:var(--wb-accent);width:15px;height:15px}
.wb-picker-row .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px}
.wb-picker-row .kind{flex:0 0 auto;border:1px solid var(--wb-border);border-radius:999px;padding:1px 6px;color:var(--wb-muted);font-size:10px}
.wb-picker-row .size{flex:0 0 auto;color:var(--wb-faint);font-size:10.5px;font-variant-numeric:tabular-nums}
.wb-picker-empty{min-height:140px;display:flex;align-items:center;justify-content:center;text-align:center;color:var(--wb-faint);font-size:12px;line-height:1.7;padding:24px}
.wb-picker-error{padding:8px 14px;color:var(--wb-danger);border-top:1px solid var(--wb-danger-border);background:var(--wb-danger-bg);font-size:11.5px}
.wb-picker-foot{display:flex;align-items:center;gap:8px;padding:10px 14px;border-top:1px solid var(--wb-border);background:var(--wb-bg-elev);flex-wrap:wrap}
.wb-res-open{display:inline-flex;gap:6px;align-items:center;padding:5px 3px;cursor:pointer;background:none;border:0;color:var(--wb-muted);font:inherit;font-size:11px}
.wb-res-open svg{color:var(--wb-accent-soft)}
.wb-res-open:hover{color:var(--wb-text-strong)}
.wb-resources{color:var(--wb-text);background:var(--wb-bg-elev);border:1px solid var(--wb-border-strong);border-radius:14px;padding:0;box-shadow:var(--wb-shadow);width:min(440px,94vw);max-height:90vh;overflow:auto;font:inherit;font-size:12px}
.wb-resources::backdrop{background:#080a107a}
.wb-res-content{padding:20px;display:flex;flex-direction:column;gap:10px;font-variant-numeric:tabular-nums}
.wb-res-content header,.wb-res-usage>div,.wb-res-actions{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
.wb-res-content header{margin-bottom:6px}
.wb-res-content header strong{font-size:16px}
.wb-res-content p{font-size:11px;line-height:1.6;color:var(--wb-muted);margin:0}
.wb-res-choice{display:flex;background:var(--wb-bg);border-radius:9px;padding:3px;gap:3px}
.wb-res-choice .wb-btn{flex:1;border-color:transparent;background:none}
.wb-res-choice .wb-btn[aria-pressed=true]{background:var(--wb-accent-bg);color:white}
.wb-res-usage{display:grid;gap:8px;padding-top:16px;margin-top:4px;border-top:1px solid var(--wb-border)}
.wb-res-usage>div{color:var(--wb-muted);font-size:11px}
.wb-res-usage>div:first-child{font-size:12px;color:var(--wb-text)}
.wb-res-meter{border-radius:8px;height:7px;background:var(--wb-bg-input);overflow:hidden}
.wb-res-meter i{display:block;height:100%;background:var(--wb-accent-soft);border-radius:inherit}
.wb-res-figures{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;background:var(--wb-bg);color:var(--wb-muted);font-size:10.5px;padding:12px 8px;border-radius:9px;text-align:center}
.wb-res-figures b{display:block;color:var(--wb-text-strong);font-size:16px;margin-bottom:3px}
.wb-res-actions{margin-top:5px;color:var(--wb-muted);font-size:11px}
.wb-disk .wb-res-figures{display:grid;text-align:center}
.wb-disk .wb-res-figures b{font-size:12px}
.wb-transport{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--wb-muted);flex-wrap:wrap}
.wb-transport .tc{font-variant-numeric:tabular-nums;color:var(--wb-text-strong);letter-spacing:.2px}
.wb-inspector{width:292px;flex-shrink:0;overflow:auto;padding:14px;background:var(--wb-bg-panel);border-left:1px solid var(--wb-border)}
@media (min-width:761px){.wb-inspector:not(.open){display:none}}
.wb-header :is(.library-toggle,.inspector-toggle)[aria-expanded=true]{color:var(--wb-accent-soft);border-color:color-mix(in srgb,var(--wb-accent) 46%,var(--wb-border))}
.wb-inspector-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
.wb-inspector h3{margin:0 0 10px;font-size:12px;letter-spacing:.06em;color:var(--wb-muted);text-transform:uppercase}
.wb-inspector-head h3{margin:0}
.wb-inspector-backdrop{display:none}
.wb-field{display:flex;flex-direction:column;gap:4px;margin-bottom:10px;font-size:12px;color:var(--wb-muted)}
.wb-field input,.wb-field select{height:30px;border:1px solid var(--wb-border-input);border-radius:7px;background:var(--wb-bg-input);color:var(--wb-text);padding:0 8px;font:inherit;font-size:12px;min-width:0}
.wb-field textarea{min-height:64px;resize:vertical;border:1px solid var(--wb-border-input);border-radius:7px;background:var(--wb-bg-input);color:var(--wb-text);padding:7px 8px;font:inherit;font-size:12px;line-height:1.5;min-width:0}
.wb-field input[type=range]{height:22px;padding:0;accent-color:var(--wb-accent)}
.wb-field .row{display:flex;gap:6px}
.wb-field .row>*{flex:1}
.wb-tween{padding:9px 10px;border:1px solid var(--wb-border);border-radius:9px;margin-bottom:12px;font-size:12px}
.wt-find{margin-bottom:10px;min-width:0}
.wt-find summary{display:flex;justify-content:space-between;align-items:center;gap:4px;border:1px solid var(--wb-border-input);padding:7px 8px;border-radius:7px;background:var(--wb-bg-input);font-weight:400}
.wt-find summary::after{content:'＋';font-size:13px}
.wt-find[open] summary::after{content:'−'}
.wt-find summary::-webkit-details-marker{display:none}
.wt-find .wb-field{margin-bottom:7px}
.wt-find-controls{display:flex;gap:4px;flex-wrap:wrap}
.wt-find-controls .wb-btn{flex:auto;font-size:11px;padding:4px 5px}
.wt-find-controls .wb-btn[aria-pressed=true]{background:var(--wb-accent-bg);border-color:var(--wb-accent);color:#fff}
.wt-find-count{display:block;font-variant-numeric:tabular-nums;color:var(--wb-muted);font-size:11px;margin:7px 0}
.wt-results{max-height:144px;overflow:auto;overscroll-behavior:contain;border-bottom:1px solid var(--wb-border)}
.wt-results .wb-btn{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;padding:7px 5px;border:1px solid transparent;border-radius:5px;background:transparent;font-size:11px}
.wt-results .wb-btn:hover,.wt-results .wb-btn[aria-current=true]{background:var(--wb-bg-control-hover);border-color:var(--wb-border-strong)}
.wt-results .wb-btn span{overflow:hidden;text-overflow:ellipsis}
.wt-results .wb-btn small{font-size:10px;color:var(--wb-muted);font-variant-numeric:tabular-nums}
.wh-trigger{width:100%;margin:2px 0 10px;justify-content:center;gap:6px}
.wh-dialog{background:var(--wb-bg-panel);padding:0;border:1px solid var(--wb-border-strong);box-shadow:0 22px 100px #0007;color:var(--wb-text);width:min(820px,calc(100vw - 26px));max-width:none;border-radius:15px;margin:auto;max-height:calc(100dvh - 24px);font-size:13px;overflow:auto}
.wh-dialog::backdrop{background:#060719a8;backdrop-filter:blur(4px)}
.wh-dialog .wh-body{display:grid;grid-template-columns:minmax(0,1fr);gap:13px;padding:19px}
.wh-top,.wh-bottom,.wh-fields,.wh-slider,.wh-top>div,.wh-bottom>div,.wh-fields label{display:flex;gap:9px;align-items:center}
.wh-top,.wh-bottom,.wh-fields{flex-wrap:wrap}
.wh-top,.wh-bottom{justify-content:space-between}
.wh-top strong{font-size:17px;white-space:nowrap}
.wh-top>div:first-child{min-width:0;flex:1}
.wh-top span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--wb-muted)}
.wh-fields{min-height:36px;gap:9px 16px}
.wh-dialog .wh-fields input[type=number],.wh-dialog .wh-fields select{background:var(--wb-bg-input);font-size:13px;border:1px solid var(--wb-border-input);border-radius:6px;color:inherit;padding:6px 8px;margin:0;min-height:32px;width:94px}
.wh-dialog .wh-fields select{width:auto;max-width:100%}
.wh-dialog .wh-fields label{gap:6px;white-space:nowrap}
.wh-dialog .wh-fields input[type=checkbox]{accent-color:var(--wb-accent);height:15px;width:15px;margin:0}
.wh-fields input:disabled{opacity:.45}
.wh-plot{position:relative;background-color:#0b1120;background-image:radial-gradient(#515e784f 1px,transparent 1.15px);background-size:19px 19px;border-radius:10px;overflow:hidden;box-shadow:inset 0 0 0 1px #7385b325}
.wh-svg{display:block;width:100%;height:clamp(205px,55dvh,464px);touch-action:none;user-select:none;outline:none}
.wh-plot:focus-within{box-shadow:inset 0 0 0 1px #8b94c77a}
.wh-marker{position:absolute;top:12px;left:12px;background:#192135d9;color:#c4d5ef;pointer-events:none;border-radius:6px;padding:4px 10px;font-size:12px}
.wh-handle{cursor:grab}.wh-handle:active{cursor:grabbing}.wh-handle:hover>circle:first-child{fill:#c0ccff42}
.wh-dialog .wh-slider input{width:100%;min-width:0;flex:1;margin:0;accent-color:var(--wb-accent)}
.wh-dialog .wb-btn[aria-pressed="true"]{background:var(--wb-accent-bg);color:#fff;border-color:var(--wb-accent)}
.wh-dialog .wb-btn{justify-content:center;white-space:nowrap}
.wh-bottom span,.wh-explain{font-size:12px;color:var(--wb-muted);line-height:1.6}
.wh-explain{min-height:36px;display:flex;align-items:center}
.wh-bottom>div{margin-left:auto}
@media (max-width:540px){.wh-dialog .wh-body{padding:12px;gap:10px}.wh-svg{height:38dvh}.wh-top span{display:none}.wh-top strong{font-size:15px}.wh-fields{gap:8px}.wh-dialog .wh-fields input[type=number]{width:74px}.wh-top{gap:5px}.wh-dialog .wb-btn{font-size:12px;padding:5px 9px}}
@media (max-height:595px){.wh-svg{height:36dvh}.wh-dialog .wh-body{padding:12px;gap:8px}}
.wb-tween summary{cursor:pointer;font-weight:600}
.wb-tween[open] summary{margin-bottom:12px}
.wb-tween fieldset{border:0;padding:0;margin:0;min-width:0}
.wb-tween-pair{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.wb-tween-pair label,.wb-tween-pair input{min-width:0}
.wb-tween-pair .wb-btn{justify-content:center;font-size:12px}
.wb-tween-shapes textarea{display:block;resize:vertical;box-sizing:border-box;width:100%;min-width:0;font:11px/1.5 Consolas,monospace;overflow-wrap:anywhere;padding:7px;border-radius:6px;background:var(--wb-bg);border:1px solid var(--wb-border);color:inherit}
.wb-tween-option{display:flex;gap:5px;align-items:center;accent-color:var(--wb-accent)}
.wb-tween [role=alert]{margin-bottom:8px;line-height:1.5;color:var(--wb-danger)}
.wb-tween .wb-mini{margin-top:8px;display:block;line-height:1.5}
.wb-hint{font-size:11.5px;line-height:1.65;color:var(--wb-dim);margin:0 0 10px}
.wb-pill{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--wb-border);border-radius:999px;padding:2px 8px;font-size:11px;color:var(--wb-muted);margin:0 5px 6px 0}
.wb-pill.lock{color:var(--wb-warn);border-color:var(--wb-warn-border);background:var(--wb-warn-bg)}
.wb-timeline{border-top:1px solid var(--wb-border);background:var(--wb-bg-timeline);flex-shrink:0}
.wb-tl-toolbar{display:flex;align-items:center;gap:6px;padding:7px 10px;border-bottom:1px solid var(--wb-border);flex-wrap:wrap}
.wb-tl-toolbar .wb-btn{padding:5px 9px}
.wb-tl-scroll{overflow:auto;max-height:46vh;min-height:180px}
.wb-tl-content{position:relative;min-width:100%}
.wb-ruler-row{display:flex;height:28px;border-bottom:1px solid var(--wb-border);position:sticky;top:0;background:var(--wb-bg-timeline);z-index:3}
.wb-track-head{width:152px;flex-shrink:0;padding:0 10px;display:flex;align-items:center;gap:7px;font-size:12px;color:var(--wb-muted);border-right:1px solid var(--wb-border);position:sticky;left:0;background:var(--wb-bg-track-head);z-index:2}
.wb-track-head small{color:var(--wb-faint);font-size:10.5px}
.wb-track-lock{width:24px;height:24px;flex-shrink:0;border:1px solid var(--wb-border);border-radius:5px;background:var(--wb-bg-control);color:var(--wb-muted);cursor:pointer;font-size:12px;line-height:1;padding:0}
.wb-track-lock[aria-pressed=true]{color:var(--wb-warn);border-color:var(--wb-warn-border);background:var(--wb-warn-bg)}
.wb-track-row{display:flex;border-bottom:1px solid var(--wb-border);min-height:48px}
.wb-track-row.audio{min-height:38px}
.wb-track-row.caption{min-height:36px}
.wb-track-row.locked .wb-lane{opacity:.68}
.wb-track-row.locked .wb-clip{cursor:not-allowed;border-style:dashed}
.wb-lane{position:relative;flex:1;min-width:0;background:linear-gradient(180deg,var(--wb-bg-lane-a),var(--wb-bg-lane-b))}
.wb-lane.main{background:linear-gradient(180deg,var(--wb-bg-lane-main-a),var(--wb-bg-lane-main-b))}
.wb-lane.overlay{background:linear-gradient(180deg,var(--wb-bg-overlay-a),var(--wb-bg-overlay-b))}
.wb-ruler{position:relative;flex:1;cursor:pointer;user-select:none}
.wb-tick{position:absolute;top:0;bottom:0;border-left:1px solid var(--wb-border);font-size:10px;color:var(--wb-faint);padding-left:4px;white-space:nowrap}
.wb-tick.major{border-color:var(--wb-border-strong);color:var(--wb-muted)}
.wb-clip{position:absolute;top:5px;bottom:5px;border-radius:6px;border:1px solid var(--wb-border-strong);border-left:3px solid var(--wb-accent);background:linear-gradient(180deg,var(--wb-bg-clip-a),var(--wb-bg-clip-b));overflow:hidden;cursor:grab;user-select:none;min-width:10px}
.wb-clip.selected{outline:2px solid var(--wb-accent-soft);outline-offset:0;box-shadow:0 0 0 3px color-mix(in srgb,var(--wb-accent) 22%,transparent)}
.wb-clip.grouped{border-left-color:#39b99a}
.wb-group-tag{position:absolute;top:4px;right:7px;border:1px solid color-mix(in srgb,#39b99a 60%,var(--wb-border));border-radius:999px;padding:0 5px;background:color-mix(in srgb,#39b99a 16%,var(--wb-bg-panel));color:#7ee0c7;font-size:9px;line-height:15px}
.wb-clip.grouped .label{right:38px}
.wb-clip .label{position:absolute;inset:4px 8px auto 8px;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--wb-text)}
.wb-clip .meta{position:absolute;left:8px;bottom:3px;font-size:10px;color:var(--wb-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;right:8px}
.wb-clip .trim{position:absolute;top:0;bottom:0;width:7px;cursor:ew-resize;background:color-mix(in srgb,var(--wb-text) 5%,transparent)}
.wb-clip .trim:hover{background:color-mix(in srgb,var(--wb-accent) 27%,transparent)}
.wb-clip .trim.l{left:0}.wb-clip .trim.r{right:0}
.wb-keyframe-marker{position:absolute;top:3px;width:7px;height:7px;margin-left:-3px;background:#f0c65f;transform:rotate(45deg);border:1px solid #7a5b16;z-index:2;pointer-events:none}
.wb-keyframe-editor .row{align-items:center}
.wb-keyframe-list{display:flex;flex-direction:column;gap:5px;margin-top:7px}
.wb-keyframe-row{display:grid;grid-template-columns:minmax(0,1fr) 72px 74px 26px;align-items:center;gap:4px;font-size:11px}
.wb-keyframe-row>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wb-keyframe-row .value{color:var(--wb-text)}
.wb-keyframe-row input.value{width:100%;min-width:0;text-align:right}
.wb-keyframe-row select{height:25px;padding:0 3px}
.wb-keyframe-row .wb-btn{width:26px;padding:0;justify-content:center;height:25px}
.wb-bezier{border-radius:9px;border:1px solid var(--wb-border);background:var(--wb-bg);padding:7px;display:grid;gap:5px;min-width:0}
.wb-bezier svg{width:100%;height:auto;display:block;touch-action:none;user-select:none}
.wb-bezier svg:focus-visible{outline:1px solid var(--wb-accent-soft)}
.wb-bezier [data-handle]{cursor:grab}
.wb-bezier [data-handle]:active{cursor:grabbing}
.wb-bezier [data-handle]:hover circle:last-child{fill:var(--wb-accent)}
.wb-bezier:has(input:disabled) svg{pointer-events:none;opacity:.65}
.wb-curve-styles,.wb-curve-values{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}
.wb-curve-styles .wb-btn{height:24px;font-size:11px;justify-content:center;padding:0 3px}
.wb-curve-styles [aria-pressed=true]{border-color:var(--wb-accent);color:var(--wb-text);background:color-mix(in srgb,var(--wb-accent) 26%,var(--wb-bg))}
.wb-curve-values{grid-template-columns:repeat(4,minmax(0,1fr))}
.wb-bezier .wb-curve-values label{display:grid;gap:3px;font-size:10px;color:var(--wb-muted);text-align:center;min-width:0;font-variant-numeric:tabular-nums}
.wb-curve-values input[type=number]{width:100%;height:24px;padding:0 2px;font-size:11px;text-align:center;appearance:textfield;min-width:0}
.wb-curve-values input::-webkit-inner-spin-button,.wb-curve-values input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.wb-clip.bound{border-left-color:#e0a94b}
.wb-clip.audio{border-left-color:#28b487;background:linear-gradient(180deg,var(--wb-bg-audio-a),var(--wb-bg-audio-b));cursor:grab}
.wb-clip.audio.voice{border-left-color:#3f8cff;background:linear-gradient(180deg,var(--wb-bg-voice-a),var(--wb-bg-voice-b))}
.wb-clip.audio.bgm{border-left-color:#9b7bff;background:linear-gradient(180deg,var(--wb-bg-bgm-a),var(--wb-bg-bgm-b))}
.wb-clip.caption{border-left-color:#e4b64f;background:linear-gradient(180deg,var(--wb-bg-caption-a),var(--wb-bg-caption-b));cursor:grab}
.wb-scene-band{position:absolute;top:4px;bottom:4px;border:1px dashed color-mix(in srgb,var(--wb-accent) 55%,var(--wb-border));border-radius:5px;background:color-mix(in srgb,var(--wb-accent) 9%,transparent);color:var(--wb-muted);font-size:10.5px;padding:2px 6px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;cursor:pointer}
.wb-scene-band strong{color:var(--wb-text);font-weight:600;margin-right:5px}
.wb-scene-band[aria-pressed=true]{border-style:solid;background:color-mix(in srgb,var(--wb-accent) 22%,var(--wb-panel))}
.wb-placeholder-band{top:5px;bottom:auto;height:24px;line-height:15px;border-color:var(--wb-warn-border);background:var(--wb-warn-bg);color:var(--wb-warn)}
.wb-placeholder-band.filled{border-style:solid;background:var(--wb-bg-control);color:var(--wb-muted)}
.wb-playhead{position:absolute;top:0;bottom:0;width:1px;background:var(--wb-playhead);z-index:6;pointer-events:none;will-change:transform}
.wb-playhead::before{content:"";position:absolute;top:0;left:-5px;border:5px solid transparent;border-top:7px solid var(--wb-playhead)}
.wb-bound{position:absolute;top:0;bottom:0;width:0;border-left:1px dashed #e0a94b;z-index:4;pointer-events:none}
.wb-bound::after{content:"";position:absolute;top:2px;left:-4px;width:7px;height:7px;background:#e0a94b;transform:rotate(45deg)}
.wb-banner{display:flex;align-items:center;gap:10px;padding:8px 14px;background:var(--wb-warn-bg);border-bottom:1px solid var(--wb-warn-border);color:var(--wb-warn);font-size:12px;flex-wrap:wrap}
.wb-banner.error{background:var(--wb-danger-bg);border-color:var(--wb-danger-border);color:var(--wb-danger)}
.wb-banner .wb-btn{padding:4px 9px}
.wb-render{display:flex;flex-direction:column;gap:6px;margin-top:12px;padding-top:12px;border-top:1px solid var(--wb-border)}
.wb-progress{height:6px;border-radius:4px;background:var(--wb-border);overflow:hidden}
.wb-progress>div{height:100%;background:linear-gradient(90deg,var(--wb-accent-bg),var(--wb-accent-soft));transition:width .25s}
.wb-job{border:1px solid var(--wb-border);border-radius:8px;padding:8px;margin-bottom:6px;font-size:11.5px;color:var(--wb-muted);line-height:1.55}
.wb-job strong{color:var(--wb-text);font-weight:600}
.wb-job .stale{color:var(--wb-warn)}
.wb-job .wb-open-film{display:inline-flex;align-items:center;text-decoration:none;margin-top:5px}
.wb-job .wb-output-path{word-break:break-all;font-size:10px;color:var(--wb-dim);margin-top:4px}
.wb-empty{color:var(--wb-muted);font-size:12px;line-height:1.7;padding:8px 2px}
.wb-tips{margin-top:9px}
.wb-tips summary{cursor:pointer;color:var(--wb-accent-soft)}
.wb-tips p{margin:6px 0 0}
.wb-toast{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:var(--wb-toast);border:1px solid var(--wb-border-strong);color:var(--wb-text);padding:8px 14px;border-radius:9px;font-size:12px;z-index:30;box-shadow:var(--wb-shadow);max-width:80vw}
.wb-error{color:var(--wb-danger);font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
.wb-mini{font-size:10.5px;color:var(--wb-dim);line-height:1.5}
@media (max-width:1180px){
  .wb-library{width:264px;flex-basis:264px}
  .wb-inspector{width:270px}
}
@media (max-width:980px){
  .wb-library{position:absolute;left:0;top:0;bottom:0;width:min(330px,88%);flex-basis:auto;z-index:22;border-right:1px solid var(--wb-border);box-shadow:var(--wb-shadow);transform:translateX(-102%);transition:transform .18s ease}
  .wb-library.open{transform:translateX(0)}
  .wb-library:not(.open){display:flex}
  .wb-library-close{display:inline-flex}
  .wb-library-backdrop{display:block;position:absolute;inset:0;background:#0004;z-index:21}
}
@media (max-width:900px){.wb-meta{display:none}.wb-title{max-width:36vw}}
@media (max-width:760px){
  .wb-header{gap:5px;padding:6px 8px}
  .wb-heading{max-width:44vw;min-width:0}
  .wb-btn.optional{display:none}
  .wb-inspector{position:absolute;right:0;top:0;bottom:0;width:min(320px,92%);transform:translateX(102%);transition:transform .18s ease;z-index:24;box-shadow:var(--wb-shadow);border-left:1px solid var(--wb-border)}
  .wb-inspector.open{transform:translateX(0)}
  .wb-inspector-backdrop{display:block;position:absolute;inset:0;background:#0004;z-index:23}
  .wb-preview-col{padding:8px 8px 6px}
  .wb-tl-scroll{max-height:42vh}
}
`

function editCue(timeline, cueId, patch) {
  return runCommand(timeline, { op: 'update_audio', cueId, patch })
}

function editCaption(timeline, subtitleId, patch) {
  return runCommand(timeline, { op: 'update_caption', subtitleId, patch })
}

function clipDisplayName(clip, sources) {
  const source = sources.get(clip.shotId)
  return source?.id || clip.shotId
}

function openingProxyReady(plan, failedSrc, mediaBase) {
  if (!failedSrc || !mediaBase || !plan) return false
  const path = failedSrc.split(/[?#]/, 1)[0]
  const base = mediaBase.replace(/\/$/, '') + '/'
  return plan.shots.some((clip) => clip.recipeId === 'video' && clip.previewVideo &&
    path === base + clip.file.split('/').map(encodeURIComponent).join('/'))
}

function App() {
  const locale = drawaiUseLocale(React)
  const [activePage, setActivePage] = React.useState(BOOT.project?.page)
  const [activeCanvas, setActiveCanvas] = React.useState(BOOT.project?.canvas || '')
  React.useEffect(() => {
    document.documentElement.lang = locale === 'en' ? 'en' : 'zh-CN'
    document.title = activeCanvas ? tr('DrawAI 剪辑工作台 · ') + activeCanvas.split(/[\\/]/).pop() : tr('DrawAI 剪辑工作台')
  }, [locale, activeCanvas])
  const initial = RESTORED_UI?.timeline || BOOT.timeline
  const [timeline, setTimeline] = React.useState(initial)
  const timelineRef = React.useRef(timeline)
  timelineRef.current = timeline
  LIVE_TIMELINE = timeline
  const commandJournalRef = React.useRef([])
  // 旧版恢复的草稿没有命令日志，需整份保存。
  const fullSaveRequiredRef = React.useRef(RESTORED_UI?.dirty === true)
  LIVE_COMMAND_JOURNAL = commandJournalRef.current
  const [past, setPast] = React.useState([])
  const [future, setFuture] = React.useState([])
  const [dirty, setDirty] = React.useState(RESTORED_UI?.dirty === true)
  const dirtyRef = React.useRef(false)
  dirtyRef.current = dirty
  const [revision, setRevision] = React.useState(RESTORED_UI?.revision || BOOT.revision)
  const revisionRef = React.useRef(BOOT.revision)
  revisionRef.current = revision
  /**
   * 最近一次与磁盘同步的时间轴（不含本地未保存轨道修改）。
   * sources 回执先和它比较：只有 shots 变了才推进 baseRevision，
   * 绝不能因为画布导入把另一个窗口的轨道修改一起覆盖掉。
   */
  const baseTimelineRef = React.useRef(RESTORED_UI?.base || BOOT.timeline)
  const [bindings, setBindings] = React.useState(BOOT.bindings || {})
  const [selected, setSelected] = React.useState(RESTORED_UI?.selected || null)
  const [selectedClipIds, setSelectedClipIds] = React.useState(() => {
    const saved = Array.isArray(RESTORED_UI?.selectedClipIds) ? RESTORED_UI.selectedClipIds : []
    if (saved.length) return saved
    return RESTORED_UI?.selected?.kind === 'clip' ? [RESTORED_UI.selected.id] : []
  })
  const playheadStoreRef = React.useRef(null)
  if (!playheadStoreRef.current) {
    playheadStoreRef.current = createPlayheadStore(clamp(frameOf(RESTORED_UI?.playhead), 0, durationOf(initial) - 1))
  }
  const playheadStore = playheadStoreRef.current
  const rootRef = React.useRef(null)
  const layout = usePaneLayout(rootRef)
  const [sourceMonitor, showSource] = React.useState(null)
  const [sequenceView, editSequence] = React.useState(null)
  const [previewUrl, setPreviewUrl] = React.useState('')
  const [editingStage, editStage] = React.useState(false)
  const [expanded, expand] = React.useState(false)
  const [segments, setSegments] = React.useState([])
  const [caching, setCaching] = React.useState(false)
  const cacheRequest = React.useRef(null)
  const [sampling, setSampling] = React.useState(null)
  const [proofFrame, setProofFrame] = React.useState(null)
  const [frameTarget, setFrameTarget] = React.useState(null)
  const [exportEngine, chooseExportEngine] = React.useState(BOOT.nativeOnly ? 'drawai' : 'remotion')
  const [backend, chooseBackend] = React.useState(() => {
    if (BOOT.nativeOnly) return 'media'
    try { return window.localStorage.getItem('drawai.workbench.preview-engine') === 'media' ? 'media' : 'remotion' }
    catch { return 'remotion' }
  })
  const [backendLabel, setBackendLabel] = React.useState(BOOT.nativeOnly ? 'DrawAI' : 'Remotion')
  const [proxyMode, setProxyMode] = React.useState('auto')
  const [resourceProfile, chooseBudget] = React.useState(initialBudget)
  const [draftPose, setDraftPose] = React.useState(null)
  const [codeDraft, setCodeDraft] = React.useState(null)
  const [playing, setPlaying] = React.useState(false)
  const [previewMedia, setPreviewMedia] = React.useState(() => BOOT.previewMedia || { pending: false, warnings: [], videos: [] })
  const [loop, setLoop] = React.useState(RESTORED_UI?.loop !== false)
  const [previewQuality, setPreviewQuality] = React.useState(() => {
    try { return window.localStorage.getItem('drawai.workbench.scene-preview-quality') === 'low' ? 'low' : 'full' }
    catch { return 'full' }
  })
  const choosePreviewQuality = React.useCallback((quality) => {
    const next = quality === 'low' ? 'low' : 'full'
    setPreviewQuality(next)
    try { window.localStorage.setItem('drawai.workbench.scene-preview-quality', next) } catch { /* storage optional */ }
  }, [])
  const [ppf, setPpf] = React.useState(() => Number(RESTORED_UI?.ppf) > 0 ? Number(RESTORED_UI.ppf) : 3)
  const [message, setMessage] = React.useState(RESTORED_UI ? tr('已恢复时间轴草稿') : '')
  const [conflict, setConflict] = React.useState(() => RESTORED_UI && RESTORED_UI.revision !== BOOT.revision
    ? { revision: BOOT.revision, error: tr('已恢复未保存草稿，原工程已有新版本，请比较后保存') } : null)
  const [creativeOpen, setCreativeOpen] = React.useState(false)
  const [checksOpen, setChecksOpen] = React.useState(false)
  const [titleLayout, setTitleLayout] = React.useState(null)
  const [candidatesOpen, showCandidates] = React.useState(false)
  const [candidateCount, setCandidateCount] = React.useState(0)
  const [candidateStamp, setCandidateStamp] = React.useState(BOOT.candidateRevision || '')
  React.useEffect(() => {
    if (!candidateStamp) { setCandidateCount(0); return }
    let active = true
    request('candidates').then(({ candidates }) => {
      if (active) setCandidateCount(candidates.filter((row) => ['pending', 'applying'].includes(row.status)).length)
    }).catch(() => { /* Opening the dialog reports read errors. */ })
    return () => { active = false }
  }, [candidateStamp])
  const [review, setReview] = React.useState(null)
  const writePending = React.useRef(false)
  const [saving, setSaving] = React.useState(false)
  const [previewReady, setPreviewReady] = React.useState(false)
  const [bundleStale, setBundleStale] = React.useState(false)
  const [previewRefresh, setPreviewRefresh] = React.useState({ status: 'idle', error: '' })
  const [jobs, setJobs] = React.useState(BOOT.jobs || [])
  const jobsRevisionRef = React.useRef(BOOT.jobsRevision || '')
  const [renderJob, setRenderJob] = React.useState(() => (BOOT.jobs || []).find((job) => ['queued', 'running'].includes(job.status)) || null)
  const [renderBusy, setRenderBusy] = React.useState(false)
  const [importedSources, setSourceList] = React.useState(() => sourceEntriesOf(initial, BOOT.sources))
  const [styleBusy, setStyleBusy] = React.useState(false)
  const [sourceDeleting, setSourceDeleting] = React.useState('')
  const { open: libraryOpen, setOpen: setLibraryOpen, compact: libraryDrawer, docked: libraryDocked } =
    useResponsivePane(980, RESTORED_UI?.libraryOpen)
  const { open: inspectorOpen, setOpen: setInspectorOpen, compact: inspectorDrawer, docked: inspectorDocked } =
    useResponsivePane(760, RESTORED_UI?.inspectorOpen)
  const [canvasPicker, setCanvasPicker] = React.useState(null)
  const [drag, setDrag] = React.useState(null)
  const [fontFaces, setFontFaces] = React.useState(() => {
    const faces = BOOT.fontFaces || []
    return [...faces, ...(BOOT.graphicFonts || []).filter((face) => !faces.some((item) => item.file === face.file))]
  })
  const [scenePack, setScenePack] = React.useReducer(previewScenePack, BOOT.scenePack)
  const [projectTheme, setProjectTheme] = React.useState(BOOT.projectTheme)
  const notifiedJobsRef = React.useRef(new Set((BOOT.jobs || []).filter((job) => job.status === 'done').map((job) => job.id)))
  const conflictRef = React.useRef(conflict)
  conflictRef.current = conflict
  const previewRefreshLock = React.useRef(false)
  const previewRetryTimer = React.useRef(null)
  const previewSuspended = React.useRef(false)
  const previewCheckBusy = React.useRef(false)
  const remoteSyncBusy = React.useRef(false)
  const remoteSyncRef = React.useRef({ sources: null, reload: null, jobs: null })
  const workbenchMounted = React.useRef(false)
  const readOnly = BOOT.project?.readOnly === true
  const sourceList = React.useMemo(() => [...importedSources.filter((s) => !['sequence', 'graphic'].includes(s.recipeId)),
    ...timeline.shots.filter((s) => ['sequence', 'graphic'].includes(s.recipeId))], [importedSources, timeline.shots])
  const sources = React.useMemo(() => new Map(sourceList.map((source) => [source.id, source])), [sourceList])
  const latestSourceIds = React.useMemo(() => latestSourceIdsOf(sourceList), [sourceList])
  const sourceUsageById = React.useMemo(() => sourceUsageByIdOf(timeline, sourceList), [timeline, sourceList])
  const sourceReferenceTargets = React.useMemo(() => sourceReferenceTargetsOf(timeline, sources), [timeline, sources, locale])
  const resolution = React.useMemo(() => {
    const cueBindings = bindingsOf(timeline, bindings)
    return { cuts: cueBindings.cuts, sfxIds: cueBindings.sfx, musicCueId: cueBindings.musicCueId }
  }, [timeline, bindings])
  const total = durationOf(timeline)
  const fps = fpsOf(timeline)
  const planState = React.useMemo(() => {
    try {
      const proxies = new Map((previewMedia.videos || []).map((row) => [row.id, row]))
      const previewTimeline = proxies.size ? { ...timeline, shots: (timeline.shots || []).map((shot) => {
        const proxy = proxies.get(shot.id)
        return !shot.previewVideo && proxy && proxy.file === shot.file && proxy.sha256 === shot.sha256
          ? { ...shot, previewVideo: proxy.previewVideo } : shot
      }) } : timeline
      return { plan: withScenePack(OPS.workbenchPlanOf(previewTimeline, fontFaces, projectTheme), scenePack), error: '' }
    } catch (error) {
      return { plan: null, error: error?.message || String(error) }
    }
  }, [timeline, fontFaces, projectTheme, previewMedia.videos, scenePack])
  const visiblePlan = React.useMemo(() => {
    let plan = planState.plan
    if (plan && codeDraft) {
      const { id, token, program } = codeDraft
      plan = { ...plan, codeDraft: { id, token }, shots: plan.shots.map((shot) => shot.id !== id ? shot :
        { ...shot, graphic: { ...shot.graphic, program } }) }
    }
    if (!draftPose || !plan) return plan
    return { ...plan, shots: plan.shots.map((shot) => shot.id !== draftPose.id ? shot : {
      ...shot, transform: draftPose.transform, keyframes: draftPose.keyframes,
    }) }
  }, [planState.plan, draftPose, codeDraft])
  const previewSegments = React.useMemo(() => !visiblePlan || draftPose || codeDraft || bundleStale || conflict ? [] :
    segments.filter((s) => s.key === activeBundleKey && s.end <= visiblePlan.durationFrames && s.signature === cacheSignature(visiblePlan, s))
      .map(({ file, start, end }) => ({ file, start, end })),
    [segments, visiblePlan, draftPose, codeDraft, bundleStale, conflict, activeBundleKey])
  React.useEffect(() => () => cacheRequest.current?.abort(), [timeline, bundleStale, conflict, resourceProfile, scenePack])
  const cacheHere = async () => {
    if (cacheRequest.current) { cacheRequest.current.abort(); return }
    if (dirty || codeDraft || !visiblePlan) return
    const task = cacheRequest.current = new AbortController()
    const key = activeBundleKey
    setCaching(true)
    try {
      const { segment } = await request('cache-preview', {
        baseRevision: revisionRef.current, frame: playheadStore.getFrame(), resourceProfile,
      }, task.signal)
      task.signal.throwIfAborted()
      const row = { ...segment, key, signature: cacheSignature(visiblePlan, segment) }
      setSegments((list) => [...list.filter((s) => s.start !== row.start).slice(-63), row])
      setMessage(segment.reused ? tr('已复用分段预览') : tr('分段预览已就绪'))
    } catch (error) { setMessage(task.signal.aborted ? tr('已取消分段缓存') : error.message) }
    finally { cacheRequest.current = null; setCaching(false) }
  }
  const previewInputs = React.useMemo(() => visiblePlan && ({
    backend: visiblePlan.codeDraft ? 'media' : backend, proxyMode, resourceProfile, inputProps: { plan: { ...visiblePlan, previewQuality, previewSegments } }, total, width: timeline.width, height: timeline.height, fps, loop,
  }), [visiblePlan, backend, proxyMode, resourceProfile, previewSegments, total, timeline.width, timeline.height, fps, loop, previewQuality])
  const getPlayhead = React.useCallback(() => playheadStore.getFrame(), [playheadStore])
  const scheduler = React.useMemo(() => createSeekScheduler({
    player: () => playerRef.current,
    display: (frame, immediate) => playheadStore.setFrame(frame, { immediate }),
  }), [playheadStore])
  React.useEffect(() => () => scheduler.dispose(), [scheduler])
  const onPreviewFrame = React.useCallback((frame) => {
    if (scheduler.accepts(frame)) playheadStore.setFrame(clamp(frameOf(frame), 0, total - 1))
  }, [playheadStore, total])
  const onPreviewPlaying = React.useCallback((next) => {
    setPlaying(next)
    if (!next) playheadStore.flush()
  }, [playheadStore])
  const { stageRef, playerRef, loadPreview } = useWorkbenchPreview(previewInputs, {
    getPlayhead,
    mediaBase: String(BOOT.mediaBase || '').replace(/\/$/, ''),
    previewMediaBase: String(BOOT.previewMediaBase || '').replace(/\/$/, ''),
    onFrame: onPreviewFrame,
    onBackend: setBackendLabel,
    onPlaying: onPreviewPlaying,
    onError: (error) => setPreviewRefresh({ status: 'broken', error: tr('预览渲染失败：') + (error.message || error) }),
  })
  React.useEffect(() => {
    if (playing || !previewMedia.pending) return
    let disposed = false, busy = false
    const check = async () => {
      if (busy || document.hidden) return
      busy = true
      try {
        const { previewMedia: next } = await request('preview-media-status')
        // Never change the video URL of the currently playing clip.
        if (!disposed && !playerRef.current?.isPlaying?.() && next) {
          setPreviewMedia((current) => JSON.stringify(current) === JSON.stringify(next) ? current : next)
        }
      } catch { /* keep the already healthy preview and try again while paused */ }
      finally { busy = false }
    }
    void check()
    const timer = setInterval(check, 2000)
    return () => { disposed = true; clearInterval(timer) }
  }, [playing, previewMedia.pending, playerRef])
  const clipGroups = React.useMemo(() => {
    const groups = new Map()
    for (const track of timeline.tracks || []) {
      for (const clip of track.clips) {
        if (!clip.groupId) continue
        const group = groups.get(clip.groupId) || {
          id: clip.groupId,
          clipIds: [],
          trackIds: [],
          startFrame: clip.startFrame,
          endFrame: clip.startFrame + clip.durationFrames,
          hasMain: false,
        }
        group.clipIds.push(clip.id)
        if (!group.trackIds.includes(track.id)) group.trackIds.push(track.id)
        group.startFrame = Math.min(group.startFrame, clip.startFrame)
        group.endFrame = Math.max(group.endFrame, clip.startFrame + clip.durationFrames)
        group.hasMain = group.hasMain || track.role === 'main'
        groups.set(clip.groupId, group)
      }
    }
    return groups
  }, [timeline])
  const selectedClipIdSet = React.useMemo(() => {
    const ids = new Set(selectedClipIds)
    if (selected?.kind === 'clip') {
      const hit = clipInTimeline(timeline, selected.id)
      if (hit?.clip.groupId) {
        const group = clipGroups.get(hit.clip.groupId)
        if (group) for (const id of group.clipIds) ids.add(id)
      }
    }
    return ids
  }, [selectedClipIds, selected, timeline, clipGroups])

  React.useEffect(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.appendChild(style)
    return () => style.remove()
  }, [])

  React.useEffect(() => () => playheadStore.dispose(), [playheadStore])

  React.useEffect(() => {
    if (!fontFaces.length) return
    const mediaBase = String(BOOT.mediaBase || '').replace(/\/$/, '')
    const style = document.createElement('style')
    style.textContent = fontFaces.map((face) => '@font-face{font-family:' + JSON.stringify(face.family) + ';src:url(' + JSON.stringify(mediaBase + '/fonts/' + face.file) + ') format("truetype");font-weight:' + face.weight + ';font-style:' + face.style + ';font-display:block}').join('\n')
    document.head.appendChild(style)
    return () => style.remove()
  }, [fontFaces])

  React.useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 2600)
    return () => clearTimeout(timer)
  }, [message])

  React.useEffect(() => {
    if (renderJob?.status !== 'done' || !renderJob.id || notifiedJobsRef.current.has(renderJob.id)) return
    notifiedJobsRef.current.add(renderJob.id)
    setMessage(renderJob.kind === 'jianying' ? tr('剪映草稿已生成，可在任务卡查看目录')
      : tr('导出完成：') + (renderJob.outputUrl ? tr('可在任务卡打开成片') : tr('成片文件已保留')))
    postToParent({ type: 'drawai-workbench-exported', jobId: renderJob.id, projectId: BOOT.project?.projectId || '' })
  }, [renderJob?.id, renderJob?.status, renderJob?.kind, renderJob?.outputUrl])

  const draftWarning = React.useRef(false)
  const closeConfirmed = React.useRef(false)
  React.useEffect(() => {
    if (!UI_STATE_KEY) return
    if (!dirty) {
      try { window.sessionStorage.removeItem(UI_STATE_KEY) } catch { /* unavailable */ }
      return
    }
    // Keep the base together with the draft. A restored edit may be several
    // versions behind and must go through exactly the same comparison path.
    const persist = () => {
      if (!dirtyRef.current || closeConfirmed.current) return
      try {
        const snapshot = JSON.stringify({ version: 2, dirty: true, at: Date.now(), timeline: timelineRef.current,
          base: baseTimelineRef.current, revision: revisionRef.current, playhead: playheadStore.getFrame(),
          selected, selectedClipIds, loop, ppf, libraryOpen: libraryDocked, inspectorOpen: inspectorDocked })
        if (snapshot.length > 2 * 1024 * 1024) throw new Error('draft too large')
        window.sessionStorage.setItem(UI_STATE_KEY, snapshot)
        draftWarning.current = false
      } catch {
        if (!draftWarning.current) setMessage(tr('此标签页无法缓存完整草稿，关闭前请保存'))
        draftWarning.current = true
      }
    }
    const timer = window.setTimeout(persist, 550)
    window.addEventListener('pagehide', persist)
    return () => { clearTimeout(timer); window.removeEventListener('pagehide', persist) }
  }, [dirty, timeline, revision, playheadStore, selected, selectedClipIds, loop, ppf, libraryDocked, inspectorDocked])

  React.useEffect(() => {
    if (!dirty) return
    const warn = (event) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  React.useEffect(() => {
    postToParent({ type: 'drawai-workbench-dirty', dirty, projectId: BOOT.project?.projectId || '', revision })
  }, [dirty, revision])

  React.useEffect(() => {
    if (!selected && inspectorDrawer) setInspectorOpen(false)
  }, [selected, inspectorDrawer, setInspectorOpen])

  React.useEffect(() => {
    const valid = new Set((timeline.tracks || []).flatMap((track) => track.clips.map((clip) => clip.id)))
    setSelectedClipIds((list) => {
      const next = list.filter((id) => valid.has(id))
      return next.length === list.length ? list : next
    })
    if (selected?.kind === 'clip' && !valid.has(selected.id)) setSelected(null)
    if (selected?.kind === 'caption' && !(timeline.subtitles || []).some((row) => row.id === selected.id)) setSelected(null)
    if (selected?.kind === 'scene' && !(timeline.scenes || []).some((row) => row.id === selected.id)) setSelected(null)
    if (selected?.kind === 'placeholder' && !(timeline.placeholders || []).some((row) => row.id === selected.id)) setSelected(null)
  }, [timeline, selected])

  React.useEffect(() => {
    if (!renderJob?.id) return
    if (['done', 'failed', 'error', 'canceled', 'cancelled', 'interrupted'].includes(renderJob.status)) return
    const timer = setInterval(async () => {
      try {
        const result = await request('job', { jobId: renderJob.id })
        setRenderJob(result.job)
        if (result.job && !['queued', 'running'].includes(result.job.status)) {
          setJobs((list) => [result.job, ...list.filter((item) => item.id !== result.job.id)])
        }
      } catch (error) { setMessage(error.message) }
    }, 900)
    return () => clearInterval(timer)
  }, [renderJob?.id, renderJob?.status])

  const snapshot = React.useCallback(() => {
    // Capture immediately. React may run the updater after the next edit
    // has already switched timelineRef to a different project state.
    const current = clone(timelineRef.current)
    setPast((list) => [...list.slice(-49), current])
    setFuture([])
  }, [])

  const apply = React.useCallback((next) => {
    setTimeline(next)
    timelineRef.current = next
    LIVE_TIMELINE = next
    dirtyRef.current = true
    setDirty(true)
  }, [])

  const run = React.useCallback((operation, history = true) => {
    try {
      const next = operation(timelineRef.current)
      if (history && next) snapshot()
      if (next) apply(next)
    } catch (error) {
      setMessage(error.message || String(error))
    }
  }, [apply, snapshot])

  const restoreHistory = React.useCallback((next) => {
    commandJournalRef.current.length = 0
    fullSaveRequiredRef.current = true
    // Keep the current property editor mounted when only the values changed.
    // Replaced or removed sources must not inherit the old element target.
    const clipOf = (project) => project.tracks.flatMap((t) => t.clips).find((c) => c.id === selected?.id)
    const current = selected?.kind === 'clip' && clipOf(timelineRef.current)
    const retain = current && clipOf(next)?.shotId === current.shotId
    apply(next)
    if (!retain) {
      setSelected(null)
      setSelectedClipIds([])
    }
  }, [apply, selected])

  const undo = React.useCallback(() => {
    if (!past.length) return
    const current = clone(timelineRef.current)
    setPast(past.slice(0, -1))
    setFuture((forward) => [current, ...forward].slice(0, 50))
    restoreHistory(past.at(-1))
  }, [past, restoreHistory])

  const redo = React.useCallback(() => {
    if (!future.length) return
    const current = clone(timelineRef.current)
    setFuture(future.slice(1))
    setPast((back) => [...back.slice(-49), current])
    restoreHistory(future[0])
  }, [future, restoreHistory])

  const seek = React.useCallback((frame, scrubbing = false) => {
    const next = clamp(frameOf(frame), 0, total - 1)
    showSource(null)
    setDraftPose(null)
    if (scrubbing === true) scheduler.move(next)
    else scheduler.settle(next)
  }, [scheduler, total])

  const codePreview = React.useMemo(() => ({
    show(draft) {
      if (draft) {
        playerRef.current?.pause()
        const frame = playheadStore.getFrame()
        if (frame < draft.start || frame >= draft.end) seek(Math.floor((draft.start + draft.end - 1) / 2))
      }
      setCodeDraft(draft)
    },
    status: () => playerRef.current?.resourceStats?.()?.layers?.codeDraft,
  }), [playerRef, playheadStore, seek])

  const togglePlay = React.useCallback((event) => {
    showSource(null)
    setDraftPose(null)
    const player = playerRef.current
    if (!player || !previewInputs) return
    if (player.isPlaying()) player.pause()
    else player.play(event)
  }, [playerRef, previewInputs])

  const clearSelection = React.useCallback(() => {
    setSelected(null)
    setSelectedClipIds([])
  }, [])

  const selectAudio = React.useCallback((cueId) => {
    setSelected({ kind: 'audio', id: cueId })
    setSelectedClipIds([])
  }, [])

  const selectCaption = React.useCallback((subtitleId) => {
    setSelected({ kind: 'caption', id: subtitleId })
    setSelectedClipIds([])
  }, [])

  const selectClip = React.useCallback((clipId, additive = false) => {
    const hit = clipInTimeline(timelineRef.current, clipId)
    if (!hit) return
    const group = hit.clip.groupId ? clipGroups.get(hit.clip.groupId) : null
    const picked = group?.clipIds || [clipId]
    if (!additive) {
      setSelectedClipIds(picked)
      setSelected({ kind: 'clip', id: clipId })
      return
    }
    const ids = new Set(selectedClipIdSet)
    const removing = picked.every((id) => ids.has(id))
    for (const id of picked) {
      if (removing) ids.delete(id)
      else ids.add(id)
    }
    const next = [...ids]
    setSelectedClipIds(next)
    setSelected(next.length ? { kind: 'clip', id: removing ? next[next.length - 1] : clipId } : null)
  }, [clipGroups, selectedClipIdSet])

  const groupSelected = React.useCallback(() => {
    const clipIds = [...selectedClipIdSet]
    if (clipIds.length < 2) {
      setMessage(tr('先按住 Ctrl/⌘ 或 Shift 多选至少 2 个片段，再编组'))
      return
    }
    try {
      snapshot()
      const next = runCommand(timelineRef.current, { op: 'group_clips', clipIds })
      apply(next)
      setMessage(tr('已编组 ') + clipIds.length + tr(' 个片段'))
    } catch (error) { setMessage(error.message || String(error)) }
  }, [apply, selectedClipIdSet, snapshot])

  const ungroupSelected = React.useCallback(() => {
    const hit = selected?.kind === 'clip' ? clipInTimeline(timelineRef.current, selected.id) : null
    if (!hit?.clip.groupId) {
      setMessage(tr('当前选中的片段不在分组里'))
      return
    }
    try {
      snapshot()
      const next = runCommand(timelineRef.current, { op: 'ungroup_clips', groupId: hit.clip.groupId })
      apply(next)
      setMessage(tr('已解除片段分组'))
    } catch (error) { setMessage(error.message || String(error)) }
  }, [apply, selected, snapshot])

  const splitSelected = React.useCallback(() => {
    if (!selected || selected.kind !== 'clip') return
    run((current) => runCommand(current, { op: 'split_clip', clipId: selected.id, frame: playheadStore.getFrame() }))
  }, [playheadStore, run, selected])

  const removeSelected = React.useCallback(() => {
    if (!selected || selected.kind === 'project' || selected.kind === 'placeholder' && readOnly) return
    run((current) => {
      if (selected.kind === 'audio') return runCommand(current, { op: 'delete_audio', cueId: selected.id })
      if (selected.kind === 'caption') return runCommand(current, { op: 'delete_caption', subtitleId: selected.id })
      if (selected.kind === 'placeholder') return runCommand(current, { op: 'delete_placeholder', placeholderId: selected.id })
      const hit = clipInTimeline(current, selected.id)
      if (hit?.clip.groupId) return runCommand(current, { op: 'delete_group', groupId: hit.clip.groupId })
      return runCommand(current, { op: 'delete_clip', clipId: selected.id })
    })
    clearSelection()
  }, [clearSelection, readOnly, run, selected])

  const addCaptionAtPlayhead = React.useCallback(() => {
    try {
      snapshot()
      const id = 'caption-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6)
      const startFrame = Math.min(playheadStore.getFrame(), Math.max(0, total - 1))
      const endFrame = Math.min(total, startFrame + Math.max(1, Math.round(fps * 2.5)))
      const next = runCommand(timelineRef.current, {
        op: 'add_caption', subtitleId: id, text: tr('新字幕'), startFrame, endFrame,
      })
      apply(next)
      setSelected({ kind: 'caption', id })
      setSelectedClipIds([])
      setMessage(tr('已在播放头添加字幕'))
    } catch (error) { setMessage(error.message || String(error)) }
  }, [apply, fps, playheadStore, snapshot, total])

  const save = React.useCallback(async () => {
    if (readOnly || writePending.current || conflictRef.current) return false
    writePending.current = true
    setSaving(true)
    const submitted = timelineRef.current
    const baseRevision = revisionRef.current
    try {
      const operations = compactCommandJournal(commandJournalRef.current)
      const useOperations = !fullSaveRequiredRef.current && operations.length > 0 && operations.length <= 200
      const result = await request('save', useOperations
        ? { operations, baseRevision }
        : { timeline: submitted, baseRevision })
      if (result.conflict) {
        setConflict({ revision: result.revision, error: result.error || tr('工程已被其他编辑修改') })
        return null
      }
      if (baseRevision !== revisionRef.current) {
        setConflict({ revision: result.revision, error: tr('保存期间版本已变化，请比较修改') })
        return null
      }
      const saved = result.timeline || submitted
      setRevision(result.revision)
      revisionRef.current = result.revision
      if (result.bindings) setBindings(result.bindings)
      baseTimelineRef.current = clone(saved)
      setBundleStale(result.bundleStale === true)
      commandJournalRef.current.length = 0
      // Every edit replaces the timeline object. A save may return after a
      // drag, undo or keystroke: acknowledge only the submitted snapshot.
      if (timelineRef.current !== submitted) {
        fullSaveRequiredRef.current = true
        setMessage(tr('已保存先前的修改，最新编辑仍在草稿中'))
        return null
      }
      setTimeline(saved)
      timelineRef.current = saved
      LIVE_TIMELINE = saved
      dirtyRef.current = false
      setDirty(false)
      setConflict(null)
      fullSaveRequiredRef.current = false
      setMessage(useOperations ? (result.applied === 1 ? tr('已保存 1 个变更') : tr('已保存 {count} 个变更', { count: result.applied })) : tr('已保存'))
      return { revision: result.revision }
    } catch (error) {
      setMessage(tr('保存失败：') + error.message)
      return null
    } finally { writePending.current = false; setSaving(false) }
  }, [readOnly])

  const saveCreative = React.useCallback(async (patch, styleSlug) => {
    if (readOnly || writePending.current) throw new Error(tr('当前工程不可写或正在保存'))
    if (conflictRef.current) throw new Error(tr('请先比较时间线修改'))
    const submitted = timelineRef.current
    const baseRevision = revisionRef.current
    writePending.current = true
    setSaving(true)
    try {
      const result = await request('creative', { patch, styleSlug, summary: true, baseRevision,
        ...(dirtyRef.current ? { timeline: submitted } : {}) })
      if (result.conflict || revisionRef.current !== baseRevision) {
        setConflict({ revision: result.revision, error: result.error })
        throw new Error(result.error || tr('工程已变化，请比较修改'))
      }
      const settings = { creative: result.policy }
      if (styleSlug !== undefined) {
        settings.style = result.timeline.style
        settings.theme = result.timeline.theme
        setBundleStale(result.bundleStale === true)
      }
      const saved = result.timeline || { ...submitted, ...settings }
      const newer = timelineRef.current !== submitted
      const updated = newer ? { ...timelineRef.current, ...settings } : saved
      timelineRef.current = updated
      LIVE_TIMELINE = updated
      baseTimelineRef.current = clone(saved)
      revisionRef.current = result.revision
      setRevision(result.revision)
      setTimeline(updated)
      if (result.bindings) setBindings(result.bindings)
      commandJournalRef.current.length = 0
      fullSaveRequiredRef.current = newer
      dirtyRef.current = newer
      setDirty(newer)
      // Undo must never restore a previous set of approvals.
      if (patch.lock?.length || patch.unlock?.length) {
        setPast([]); setFuture([])
      } else {
        setPast((list) => list.map((entry) => ({ ...entry, ...settings })))
        setFuture((list) => list.map((entry) => ({ ...entry, ...settings })))
      }
      setCreativeOpen(false)
      setMessage(tr('创作设置已保存'))
    } finally { writePending.current = false; setSaving(false) }
  }, [readOnly])

  const decideCandidate = React.useCallback(async (decision, id, review) => {
    if (readOnly || writePending.current) throw new Error(tr('工程只读或正在保存'))
    const taking = decision === 'accept'
    if (taking && (dirtyRef.current || conflictRef.current || !review || review.revision !== revisionRef.current)) {
      throw new Error(tr('请先保存草稿或重新比较最新版本'))
    }
    const submitted = timelineRef.current
    writePending.current = true
    setSaving(true)
    try {
      const result = await request('decide-candidate', { id, decision, baseRevision: review?.revision, reviewKey: review?.reviewKey })
      if (result.conflict) throw new Error(result.error || tr('候选已变化，请重新比较'))
      setCandidateCount((v) => Math.max(0, v - 1))
      if (!taking) return
      if (timelineRef.current !== submitted || dirtyRef.current || revisionRef.current !== review.revision) {
        setConflict({ revision: result.revision, error: tr('候选已保存，期间又有编辑，请比较本地草稿') })
        return
      }
      snapshot()
      const saved = result.timeline
      timelineRef.current = saved
      LIVE_TIMELINE = saved
      baseTimelineRef.current = clone(saved)
      revisionRef.current = result.revision
      setTimeline(saved)
      setRevision(result.revision)
      setBindings(result.bindings || {})
      commandJournalRef.current.length = 0
      fullSaveRequiredRef.current = false
      const { startFrame, endFrame } = result.candidate.range
      setSelected({ kind: 'clip', id: result.candidate.clipId })
      setSelectedClipIds([result.candidate.clipId])
      seek(Math.floor((startFrame + endFrame - 1) / 2))
      setMessage(result.warnings?.find((w) => ['candidate_pending', 'history_write_failed'].includes(w.code))?.message ||
        tr('已采用 ') + result.candidate.author + tr(' 的候选 · 可撤销'))
    } finally { writePending.current = false; setSaving(false) }
  }, [readOnly, seek, snapshot])

  const showReview = React.useCallback(async () => {
    if (writePending.current) return
    playerRef.current?.pause()
    try {
      const disk = await request('reload')
      if (writePending.current) return
      setReview({ base: baseTimelineRef.current, draft: timelineRef.current, disk })
    } catch (err) { setMessage(tr('读取最新版本失败：') + err.message) }
  }, [])

  const confirmReview = React.useCallback(async (detail, merged) => {
    if (writePending.current || (readOnly && merged)) throw new Error(tr('正在保存或当前工程只读'))
    if (detail.draft !== timelineRef.current || detail.base !== baseTimelineRef.current) throw new Error(tr('本地编辑有变化，请返回草稿后重新比较'))
    writePending.current = true
    setSaving(true)
    try {
      const result = merged ? await request('save', { baseRevision: detail.disk.revision, timeline: merged }) : await request('reload')
      if (result.conflict || (!merged && detail.disk.revision !== result.revision)) {
        const disk = await request('reload')
        const notice = tr('比较期间工程又有修改，已保留草稿，请按最新版本重新选择')
        setConflict({ revision: disk.revision, error: notice })
        setReview({ ...detail, disk, notice })
        return
      }
      if (detail.draft !== timelineRef.current) {
        setConflict({ revision: result.revision, error: tr('本地编辑又有变化，请重新比较') })
        setReview(null)
        return
      }
      const next = result.timeline
      setTimeline(next)
      timelineRef.current = next
      LIVE_TIMELINE = next
      setRevision(result.revision)
      revisionRef.current = result.revision
      setBindings(result.bindings || {})
      baseTimelineRef.current = clone(next)
      setSourceList(sourceEntriesOf(next, result.sources || detail.disk.sources))
      setPast(merged && result.revision !== detail.disk.revision ? [clone(detail.disk.timeline)] : [])
      setFuture([]); setDirty(false); setConflict(null); setReview(null)
      dirtyRef.current = false
      commandJournalRef.current.length = 0
      fullSaveRequiredRef.current = false
      setBundleStale(result.bundleStale === true)
      playheadStore.setFrame(clamp(playheadStore.getFrame(), 0, Math.max(0, durationOf(next) - 1)), { immediate: true })
      setMessage(merged ? tr('已保存比较结果，撤销会保留其他窗口的修改') : tr('已载入最新版本'))
    } finally { writePending.current = false; setSaving(false) }
  }, [readOnly, playheadStore])

  const autoRefreshRef = React.useRef(null)
  const activatePreview = React.useCallback(async (bundle) => {
    if (Array.isArray(bundle.fontFaces)) setFontFaces((current) =>
      JSON.stringify(bundle.fontFaces) === JSON.stringify(current) ? current : bundle.fontFaces)
    await loadPreview(bundle.bundleUrl)
    if (!workbenchMounted.current) return
    if (activeBundleKey && activeBundleKey !== bundle.bundleKey) setSegments([])
    activeBundleKey = bundle.bundleKey
    activeBundleVersion = bundle.bundleVersion
    setPreviewUrl(bundle.bundleUrl)
    setPreviewReady(true)
  }, [loadPreview])

  const openPreview = React.useCallback(async (retry) => {
    previewRefreshLock.current = true
    try {
      await activatePreview(BOOT)
    } catch (error) {
      const failedSrc = !retry && BOOT.previewMedia?.pending && error.name === 'MediaPlaybackError' ? error.src : ''
      if (workbenchMounted.current) setPreviewRefresh({ status: 'error', error: tr('预览加载失败：') + error.message, failedSrc })
    } finally { previewRefreshLock.current = false }
  }, [activatePreview])

  React.useEffect(() => {
    workbenchMounted.current = true
    if (BOOT.bundleUrl) void openPreview(false)
    return () => {
      workbenchMounted.current = false
      clearTimeout(previewRetryTimer.current)
    }
  }, [openPreview])

  // 原片无法解码时首个 iframe 已移除。只在对应代理可用后重试一次，只读工作台也可恢复。
  React.useEffect(() => {
    if (previewReady || previewRefreshLock.current ||
      !openingProxyReady(planState.plan, previewRefresh.failedSrc, BOOT.previewMediaBase || BOOT.mediaBase)) return
    setPreviewRefresh({ status: 'idle', error: '' })
    void openPreview(true)
  }, [previewReady, previewRefresh.failedSrc, planState.plan, openPreview])

  const autoRefreshPreview = React.useCallback(async () => {
    if (playerRef.current?.isPlaying?.() || readOnly || previewSuspended.current || conflictRef.current || previewRefreshLock.current
      || remoteSyncBusy.current || previewRetryTimer.current) return
    previewRefreshLock.current = true
    setPreviewRefresh({ status: 'refreshing', error: '' })
    try {
      const result = await request('bundle')
      if (!workbenchMounted.current) return
      if (!result.bundleUrl) throw new Error(tr('预览打包没有返回 bundle'))
      if (conflictRef.current || playerRef.current?.isPlaying?.()) {
        setPreviewRefresh({ status: 'idle', error: '' })
        return
      }
      if (result.scenePack) setScenePack(result.scenePack)
      await activatePreview(result)
      if (!workbenchMounted.current) return
      setBundleStale(false)
      setPreviewRefresh({ status: 'idle', error: '' })
    } catch (error) {
      if (!workbenchMounted.current) return
      setPreviewRefresh({ status: 'error', error: tr('自动更新预览失败：') + error.message })
      previewRetryTimer.current = setTimeout(() => {
        previewRetryTimer.current = null
        void autoRefreshRef.current?.()
      }, 15000)
    } finally {
      previewRefreshLock.current = false
    }
  }, [activatePreview, readOnly, playerRef])
  autoRefreshRef.current = autoRefreshPreview

  const checkPreviewFreshness = React.useCallback(async () => {
    if (readOnly || previewSuspended.current || previewCheckBusy.current || previewRefreshLock.current) return
    previewCheckBusy.current = true
    try {
      const result = await request('preview-status', { sceneRevision: scenePack?.revision })
      if (result.scenePack) setScenePack(result.scenePack)
      setProjectTheme((current) => JSON.stringify(result.projectTheme) === JSON.stringify(current) ? current : result.projectTheme)
      if (typeof result.candidateRevision === 'string') setCandidateStamp(result.candidateRevision)
      if (result.jobsRevision && result.jobsRevision !== jobsRevisionRef.current) {
        jobsRevisionRef.current = result.jobsRevision
        void remoteSyncRef.current.jobs?.({ silent: true })
      }
      if (result.revision && result.revision !== revisionRef.current && !remoteSyncBusy.current && !conflictRef.current && !writePending.current) {
        remoteSyncBusy.current = true
        try {
          if (dirtyRef.current) await remoteSyncRef.current.sources?.({ automatic: true })
          else await remoteSyncRef.current.reload?.()
        } finally {
          remoteSyncBusy.current = false
        }
      }
      if (!previewRefreshLock.current) {
        setBundleStale(result.bundleStale === true)
        if (result.bundleStale === true) void autoRefreshRef.current?.()
      }
    } catch { /* 下一次窗口聚焦或轮询再试 */ }
    finally {
      previewCheckBusy.current = false
    }
  }, [readOnly, scenePack])

  React.useEffect(() => {
    if (playing || !bundleStale || readOnly || conflict) return
    void autoRefreshRef.current?.()
  }, [playing, bundleStale, conflict, readOnly])

  React.useEffect(() => {
    const check = () => {
      if (!document.hidden) void checkPreviewFreshness()
    }
    const timer = setInterval(check, 3000)
    const focus = () => void checkPreviewFreshness()
    const visibility = () => { if (!document.hidden) void checkPreviewFreshness() }
    window.addEventListener('focus', focus)
    document.addEventListener('visibilitychange', visibility)
    const initialTimer = setTimeout(focus, 800)
    return () => {
      clearInterval(timer)
      clearTimeout(initialTimer)
      if (previewRetryTimer.current) clearTimeout(previewRetryTimer.current)
      window.removeEventListener('focus', focus)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [checkPreviewFreshness])

  const startRender = React.useCallback(async (format = 'film') => {
    if (renderBusy) return
    setRenderBusy(true)
    try {
      let baseRevision = revisionRef.current
      if (dirty || conflict) {
        const saved = await save()
        if (!saved) return
        baseRevision = saved.revision
      }
      const quality = exportEngine === 'drawai-2x' ? { backend: 'drawai', scale: 2 } : { backend: exportEngine }
      const result = await request('render', { baseRevision, format, ...quality, ...(quality.backend === 'drawai' && sampling) })
      if (result.conflict) {
        setConflict({ revision: result.revision, error: result.error || tr('工程已保存为更新版本') })
        return
      }
      setRenderJob(result.job)
      setJobs((list) => [result.job, ...list.filter((item) => item.id !== result.job.id)])
      setMessage(tr('已提交导出：') + result.job.id + (result.job.backend ? ' · ' + result.job.backend : '') + (result.warnings?.length ? ' · ' + result.warnings[0] : ''))
    } catch (error) {
      setMessage(tr('渲染启动失败：') + error.message)
    } finally { setRenderBusy(false) }
  }, [conflict, dirty, renderBusy, save, exportEngine, sampling])

  const cancelRender = React.useCallback(async () => {
    if (!renderJob?.id) return
    try {
      const result = await request('cancel', { jobId: renderJob.id })
      setRenderJob(result.job)
    } catch (error) { setMessage(error.message) }
  }, [renderJob?.id, renderJob?.status])

  const addSourceAtPlayhead = React.useCallback((source, role, mode = 'insert') => {
    if (!source || !isPlayableSource(source)) {
      setMessage(tr('这张') + sourceTypeLabel(source) + tr('不能直接上轨；镜头卡和风格卡只用于参考'))
      return
    }
    try {
      snapshot()
      const overwrite = mode === 'overwrite'
      const next = runCommand(timelineRef.current, {
        op: overwrite ? 'overwrite_clip' : 'insert_clip',
        shotId: source.id,
        role,
        startFrame: playheadStore.getFrame(),
      })
      apply(next)
      setMessage(tr(overwrite ? '已把「{source}」覆盖到{track}播放头' : '已把「{source}」添加到{track}播放头', {
        source: sourceLabel(source), track: tr(role === 'main' ? '主轨' : '叠加轨'),
      }))
    } catch (error) { setMessage(error.message || String(error)) }
  }, [apply, playheadStore, snapshot])

  // A remote mutation can finish while a user is still editing in another
  // inspector. Never replace that draft with the server's older response.
  const changeProject = React.useCallback(async (action, args) => {
    if (writePending.current || conflictRef.current) throw new Error(tr('请先处理正在保存或冲突的修改'))
    const submitted = timelineRef.current
    writePending.current = true
    setSaving(true)
    try {
      const result = await request(action, args)
      if (submitted !== timelineRef.current || args.baseRevision !== revisionRef.current)
        return { conflict: true, revision: result.revision, error: tr('操作期间还有新编辑，请比较修改') }
      return result
    } finally { writePending.current = false; setSaving(false) }
  }, [])

  const setSourceAsStyle = React.useCallback(async (source) => {
    if (styleBusy || readOnly) return
    setStyleBusy(true)
    try {
      // 风格是工程级保存动作。先把本地轨道草稿落盘，否则服务端按磁盘时间轴
      // 回传结果时会把未保存的轨道、播放头和撤销栈一起冲掉。
      if (dirty || conflict) {
        const saved = await save()
        if (!saved) return
      }
      const result = await changeProject('style', { sourceId: source.id, baseRevision: revisionRef.current })
      if (result.conflict) {
        setConflict({ revision: result.revision, error: result.error || tr('工程已被其他窗口修改') })
        setMessage(result.error || tr('工程已被其他窗口修改，请先重新载入'))
        return
      }
      setTimeline(result.timeline)
      timelineRef.current = result.timeline
      LIVE_TIMELINE = result.timeline
      baseTimelineRef.current = clone(result.timeline)
      setRevision(result.revision)
      revisionRef.current = result.revision
      setBindings(result.bindings || {})
      // 整片风格不是某一段轨道的历史；保留撤销栈，但让它保持工程级不变。
      const { style, theme } = result.timeline
      setPast((list) => list.map((item) => ({ ...item, style, theme })))
      setFuture((list) => list.map((item) => ({ ...item, style, theme })))
      setDirty(false)
      setConflict(null)
      setBundleStale(result.bundleStale === true)
      commandJournalRef.current.length = 0
      fullSaveRequiredRef.current = false
      setMessage(tr('已把「{source}」设为整片风格', { source: sourceLabel(source) }))
    } catch (error) { setMessage(tr('设置整片风格失败：') + error.message) }
    finally { setStyleBusy(false) }
  }, [conflict, dirty, readOnly, save, styleBusy, changeProject])

  /**
   * 画布刚加入素材时只合并来源清单，不重读整条时间轴：
   * tracks、播放头和撤销/重做历史都属于当前工作台，不能被一次导入清空。
   */
  const refreshSources = React.useCallback(async (options = {}) => {
    const automatic = options && options.automatic === true
    try {
      if (writePending.current || conflictRef.current) return false
      const before = revisionRef.current
      const result = await request('sources')
      if (writePending.current || conflictRef.current || revisionRef.current !== before) return false
      if (Array.isArray(result.sources)) setSourceList(result.sources)
      setBundleStale(result.bundleStale === true)
      const diskTimeline = result.timeline
      if (Array.isArray(diskTimeline?.shots)) {
        // 画布导入只允许改 shots/audio。工作台里的 tracks 可能还没保存；
        // 本地音频也有未保存改动时不能拿磁盘音频覆盖它。
        const mergePlan = projectImportMergePlan(timelineRef.current, baseTimelineRef.current, diskTimeline)
        if (!mergePlan.importsOnly || !mergePlan.canAdvanceBase) {
          const conflictError = mergePlan.importsOnly
            ? tr('AI 或另一个窗口也修改了音轨，本地音频草稿仍保留')
            : tr('AI 或另一个窗口修改了时间轴结构，本地草稿仍保留')
          setConflict({ revision: result.revision, error: conflictError })
          setMessage((automatic ? tr('自动同步已暂停：') : tr('素材区已刷新；')) + conflictError)
          return false
        }
        if (typeof result.revision === 'string' && result.revision) {
          baseTimelineRef.current = clone(diskTimeline)
          setRevision(result.revision)
          revisionRef.current = result.revision
        }
        setTimeline((current) => {
          const next = mergeProjectImports(current, diskTimeline, mergePlan.includeAudio)
          timelineRef.current = next
          LIVE_TIMELINE = next
          return next
        })
        // 导入素材/音频不是一次剪辑动作；撤销轨道修改时，它们不能从工程里消失。
        setPast((list) => list.map((item) => mergeProjectImports(item, diskTimeline, mergePlan.includeAudio)))
        setFuture((list) => list.map((item) => mergeProjectImports(item, diskTimeline, mergePlan.includeAudio)))
      } else if (!dirtyRef.current && typeof result.revision === 'string' && result.revision) {
        setRevision(result.revision)
        revisionRef.current = result.revision
      }
      setMessage(automatic
        ? tr('AI 新增的剪辑素材与音轨已同步；时间轴草稿、播放头与历史保持不变')
        : tr('剪辑素材与音轨已更新；时间轴草稿、播放头与历史保持不变'))
      return true
    } catch (error) {
      setMessage(tr('刷新剪辑素材失败：') + error.message)
      return false
    }
  }, [])

  const [importingVideo, setImportingVideo] = React.useState(false)
  const importVideo = React.useCallback(async (file) => {
    if (!file || readOnly || importingVideo) return
    setImportingVideo(true)
    try {
      const result = await uploadLocalVideo(file)
      if (await refreshSources()) setMessage((result.duplicate ? tr('复用已导入视频：') : tr('已导入：')) + result.source.name)
    } catch (error) {
      setMessage(tr('导入视频失败：') + error.message)
    } finally {
      setImportingVideo(false)
    }
  }, [importingVideo, readOnly, refreshSources])

  const openCanvasPicker = React.useCallback(() => {
    if (readOnly) {
      setMessage(tr('当前画布是只读的，不能从画布添加素材'))
      return
    }
    setCanvasPicker({ loading: true, busy: false, error: '', nodes: [], selectedIds: [] })
    if (!postToParent({ type: 'drawai-workbench-pick-canvas' })) {
      setCanvasPicker({ loading: false, busy: false, error: tr('画布窗口没有响应，请重新打开剪辑工作台'), nodes: [], selectedIds: [] })
    }
  }, [readOnly])
  const closeLibrary = React.useCallback(() => setLibraryOpen(false), [setLibraryOpen])

  const importPickedCanvasNodes = React.useCallback(() => {
    const selectedIds = Array.isArray(canvasPicker?.selectedIds) ? canvasPicker.selectedIds.slice(0, 32) : []
    if (!selectedIds.length) {
      setCanvasPicker((current) => current ? { ...current, error: tr('请至少选择一个画布元素') } : current)
      return
    }
    setCanvasPicker((current) => current ? { ...current, busy: true, error: '' } : current)
    if (!postToParent({ type: 'drawai-workbench-import-canvas', nodeIds: selectedIds, atFrame: playheadStore.getFrame() })) {
      setCanvasPicker((current) => current ? { ...current, busy: false, error: tr('无法连接到画布，请重新打开剪辑工作台') } : current)
    }
  }, [canvasPicker?.selectedIds, playheadStore])

  const setSourceAsReference = React.useCallback((source, clipId) => {
    if (!clipId) {
      setMessage(tr('先在主轨放一个画面片段，再选择它作为参考目标'))
      return
    }
    run((current) => runCommand(current, {
      op: 'update_clip',
      clipId,
      patch: {
        referenceSourceId: source.id,
        reference: {
          sourceId: source.id,
          cardId: source.cardId || '',
          styleKey: source.styleKey || '',
          label: sourceLabel(source),
        },
      },
    }))
    setMessage(tr('已把镜头卡设为指定片段的动效参考'))
  }, [run])

  const replaceSelectedSource = React.useCallback((clipId, sourceId) => {
    if (!clipId || !sourceId) return
    run((current) => runCommand(current, { op: 'replace_clip_asset', clipId, shotId: sourceId }))
    setMessage(tr('片段已换到所选素材版本；旧片段仍保留原版本引用'))
  }, [run])

  const removeSourceFromProject = React.useCallback(async (source) => {
    if (!source?.id || readOnly || sourceDeleting) return false
    setSourceDeleting(source.id)
    try {
      // 删除是工程级写盘动作；先把当前轨道草稿保存，避免服务端按旧时间轴检查引用。
      if (dirty || conflict) {
        const saved = await save()
        if (!saved) return false
      }
      const result = await changeProject('remove-source', {
        sourceId: source.id,
        baseRevision: revisionRef.current,
      })
      if (result.conflict) {
        setConflict({ revision: result.revision, error: result.error || tr('工程已被其他窗口修改') })
        setMessage(result.error || tr('工程已被其他窗口修改，请重新载入后再删除'))
        return false
      }
      const next = result.timeline
      setTimeline(next)
      timelineRef.current = next
      LIVE_TIMELINE = next
      baseTimelineRef.current = clone(next)
      setRevision(result.revision)
      revisionRef.current = result.revision
      if (result.bindings) setBindings(result.bindings)
      setSourceList(Array.isArray(result.sources) ? result.sources : sourceList.filter((item) => item.id !== source.id))
      setPast((list) => list.map((item) => OPS.removeSourceLinks(mergeProjectSources(item, next), source.id)))
      setFuture((list) => list.map((item) => OPS.removeSourceLinks(mergeProjectSources(item, next), source.id)))
      setDirty(false)
      setConflict(null)
      setBundleStale(result.bundleStale === true)
      commandJournalRef.current.length = 0
      fullSaveRequiredRef.current = false
      setMessage(tr('已从剪辑素材中删除「') + (result.removed?.name || sourceLabel(source)) + tr('」；画布原件未改动'))
      return true
    } catch (error) {
      setMessage(tr('删除剪辑素材失败：') + error.message)
      return false
    } finally {
      setSourceDeleting('')
    }
  }, [conflict, dirty, readOnly, save, sourceDeleting, sourceList, changeProject])

  const refreshJobs = React.useCallback(async (options = {}) => {
    try {
      const result = await request('jobs')
      setJobs(result.jobs || [])
      if (result.jobsRevision) jobsRevisionRef.current = result.jobsRevision
      if (!options || options.silent !== true) setMessage(tr('已刷新成片历史'))
    } catch (error) { setMessage(tr('刷新成片历史失败：') + error.message) }
  }, [])

  const syncDiskVersion = React.useCallback(async () => {
    try {
      if (dirtyRef.current) {
        return await refreshSources({ automatic: true }) === true
      }
      if (writePending.current || conflictRef.current) return false
      const before = revisionRef.current
      const result = await request('reload')
      if (writePending.current || revisionRef.current !== before || conflictRef.current) return false
      if (dirtyRef.current) return refreshSources({ automatic: true })
      if (!result.timeline || typeof result.timeline !== 'object') throw new Error(tr('磁盘工程没有有效时间轴'))
      const next = result.timeline
      setTimeline(next)
      timelineRef.current = next
      LIVE_TIMELINE = next
      baseTimelineRef.current = clone(next)
      setRevision(result.revision)
      revisionRef.current = result.revision
      setBindings(result.bindings || {})
      if (Array.isArray(result.sources)) setSourceList(result.sources)
      setPast([])
      setFuture([])
      setDirty(false)
      setConflict(null)
      setSelected((current) => {
        if (!current) return null
        if (current.kind === 'clip') {
          return next.tracks.some((track) => track.clips.some((clip) => clip.id === current.id)) ? current : null
        }
        if (current.kind === 'caption') {
          return (next.subtitles || []).some((row) => row.id === current.id) ? current : null
        }
        return (next.audio || []).some((cue) => cue.id === current.id) ? current : null
      })
      playheadStore.setFrame(clamp(playheadStore.getFrame(), 0, Math.max(0, durationOf(next) - 1)), { immediate: true })
      setBundleStale(result.bundleStale === true)
      commandJournalRef.current.length = 0
      fullSaveRequiredRef.current = false
      setMessage(tr('AI 已更新工程，时间轴与素材已同步'))
      return true
    } catch (error) {
      setMessage(tr('同步后台工程失败：') + error.message)
      return false
    }
  }, [playheadStore, refreshSources])
  remoteSyncRef.current = { sources: refreshSources, reload: syncDiskVersion, jobs: refreshJobs }

  const backToCanvas = React.useCallback(() => {
    showSource(null)
    try { playerRef.current?.pause() } catch { /* 预览还没挂载 */ }
    setInspectorOpen(false)
    if (!postToParent({ type: 'drawai-workbench-back' })) window.close()
  }, [])

  const close = React.useCallback(() => {
    if (dirty && !window.confirm(tr('时间轴还有未保存的修改，确定关闭工作台？'))) return
    closeConfirmed.current = true
    try { if (UI_STATE_KEY) window.sessionStorage.removeItem(UI_STATE_KEY) } catch { /* unavailable */ }
    if (!postToParent({ type: 'drawai-workbench-close' })) window.close()
  }, [dirty])

  React.useEffect(() => {
    const onMessage = (event) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return
      const type = event.data?.type
      if (type === 'drawai-workbench-request-close') close()
      else if (type === 'drawai-workbench-reload') void remoteSyncRef.current.reload?.()
      else if (type === 'drawai-workbench-sources') refreshSources()
      else if (type === 'drawai-workbench-canvas-nodes') {
        const nodes = Array.isArray(event.data?.nodes) ? event.data.nodes : []
        const selectedIds = Array.isArray(event.data?.selectedIds) ? event.data.selectedIds.filter((id) => nodes.some((node) => node.id === id && !node.locked)) : []
        const error = typeof event.data?.error === 'string' ? event.data.error : ''
        setCanvasPicker({ loading: false, busy: false, error, nodes, selectedIds })
      } else if (type === 'drawai-workbench-import-result') {
        const message = typeof event.data?.message === 'string' && event.data.message
          ? event.data.message : event.data?.ok === true ? tr('已加入剪辑工程') : tr('加入剪辑失败')
        setMessage(message)
        if (event.data?.ok === true) {
          setCanvasPicker(null)
          void refreshSources()
        } else {
          setCanvasPicker((current) => current ? { ...current, busy: false, error: message } : current)
        }
      }
      else if (type === 'drawai-workbench-context') {
        const page = Number(event.data?.page)
        const canvas = typeof event.data?.canvas === 'string' ? event.data.canvas : ''
        if (Number.isFinite(page) && page > 0) setActivePage(page)
        if (canvas) setActiveCanvas(canvas)
      }
      else if (type === 'drawai-workbench-suspend') {
        previewSuspended.current = true
        showSource(null)
        try { playerRef.current?.pause() } catch { /* 预览还没挂载 */ }
      } else if (type === 'drawai-workbench-resume') {
        previewSuspended.current = false
        void checkPreviewFreshness()
        if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
      } else if (type === 'drawai-workbench-theme') {
        const theme = event.data?.theme
        const tone = theme?.tone === 'light' ? 'light' : 'dark'
        document.documentElement.setAttribute('data-drawai-theme', tone)
        document.documentElement.style.colorScheme = tone
        for (const key of ['bg', 'panel', 'border', 'text', 'muted', 'accent']) {
          const name = '--wb-host-' + key
          if (typeof theme?.[key] === 'string' && theme[key]) document.documentElement.style.setProperty(name, theme[key])
          else document.documentElement.style.removeProperty(name)
        }
      }
    }
    window.addEventListener('message', onMessage)
    // 外壳与运行时同窗：外壳只能用这个同步标记判断运行时已接管关闭确认。
    // 只给 parent 发 ready 的话，外壳永远收不到自己的消息，会抢在确认前关掉 iframe。
    window.__DRAWAI_WORKBENCH_RUNTIME_READY__ = true
    postToParent({ type: 'drawai-workbench-ready', projectId: BOOT.project?.projectId || '' })
    return () => window.removeEventListener('message', onMessage)
  }, [checkPreviewFreshness, close, refreshSources])

  React.useEffect(() => {
    const onKey = (event) => {
      if (event.target?.closest?.('.wb-seq, .wb-resources, .wb-creative, .wb-checks, .wb-more, .wb-review, .wb-candidates, .wb-path')) return
      const tag = event.target?.tagName?.toLowerCase()
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable === true
      if (event.key === 'Escape') {
        if (event.isComposing) return
        if ((libraryDrawer && libraryOpen) || (inspectorDrawer && inspectorOpen)) {
          event.preventDefault()
          const isLibrary = libraryDrawer && libraryOpen
          if (isLibrary) setLibraryOpen(false)
          else setInspectorOpen(false)
          rootRef.current?.querySelector(isLibrary ? '.library-toggle' : '.inspector-toggle')?.focus({ preventScroll: true })
          return
        }
        if (sourceMonitor) { event.preventDefault(); showSource(null); return }
        if (expanded) { event.preventDefault(); expand(false); return }
        if (typing && typeof event.target?.blur === 'function') { event.preventDefault(); event.target.blur(); return }
        event.preventDefault(); backToCanvas(); return
      }
      if (typing) return
      if (sourceMonitor) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault(); if (event.shiftKey) redo(); else undo(); return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(); return }
      if (event.code === 'Space' && !event.target?.closest?.('summary')) { event.preventDefault(); togglePlay(event); return }
      if (event.key === 'ArrowLeft') { event.preventDefault(); seek(playheadStore.getFrame() - (event.shiftKey ? fps : 1)); return }
      if (event.key === 'ArrowRight') { event.preventDefault(); seek(playheadStore.getFrame() + (event.shiftKey ? fps : 1)); return }
      if (event.key === 's' || event.key === 'S') { event.preventDefault(); splitSelected(); return }
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeSelected(); return }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded, sourceMonitor, backToCanvas, fps, playheadStore, redo, removeSelected, save, seek, splitSelected, togglePlay, undo,
    libraryDrawer, libraryOpen, setLibraryOpen, inspectorDrawer, inspectorOpen, setInspectorOpen])

  // 时间轴片段会在 pointerdown 里 preventDefault（拖拽时避免选中文本），
  // 那会连带阻止 iframe 取得键盘焦点。点击剪辑区任意非输入控件时显式聚焦根节点，
  // 否则快捷键会落回 DSH 对话框或画布。
  const focusWorkbench = React.useCallback((event) => {
    const target = event.target
    if (target?.closest?.('.wb-seq,.wb-creative,.wb-checks,.wb-more,.wb-review,.wb-candidates,.wb-path,.wb-frame-ref')) return
    const tag = target?.tagName?.toLowerCase()
    if (target?.closest?.('[role="separator"]') || tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable === true) return
    try { window.focus() } catch { /* sandbox 可能拒绝 */ }
    try { rootRef.current?.focus({ preventScroll: true }) } catch { /* 老浏览器 */ }
  }, [])

  const selectedClip = React.useMemo(() => {
    if (!selected || selected.kind !== 'clip') return null
    for (const track of timeline.tracks) {
      const clip = track.clips.find((item) => item.id === selected.id)
      if (clip) return { track, clip }
    }
    return null
  }, [selected, timeline])
  const selectedCue = React.useMemo(() => selected?.kind === 'audio' ? timeline.audio.find((cue) => cue.id === selected.id) : null, [selected, timeline])
  const selectedCaption = React.useMemo(() => selected?.kind === 'caption' ? (timeline.subtitles || []).find((row) => row.id === selected.id) : null, [selected, timeline])
  const selectedGroupId = selectedClip?.clip.groupId || ''
  const openFrameRef = () => {
    playerRef.current?.pause()
    const requireChoice = selectedClipIdSet.size > 1 || Boolean(selected && !selectedClip && !selectedCaption)
    setFrameTarget({ frame: getPlayhead(), revision, requireChoice,
      clipId: requireChoice ? undefined : selectedClip?.clip.id, cueId: selectedCaption?.id,
      elementId: !requireChoice && selectedClip ? selected.elementId : undefined })
  }
  const selectedScene = selected?.kind === 'scene' ? timeline.scenes?.find((scene) => scene.id === selected.id) : null
  const placeholders = React.useMemo(() => OPS.placeholderRowsOf(timeline), [timeline])
  const selectedPlaceholder = selected?.kind === 'placeholder' ? placeholders.find((row) => row.id === selected.id) : null
  const selectPlaceholder = React.useCallback((row) => {
    setSelected({ kind: 'placeholder', id: row.id })
    setSelectedClipIds([])
    setInspectorOpen(true)
    if (window.innerWidth <= 980) setLibraryOpen(false)
    seek(row.startFrame)
  }, [seek])
  const addPlaceholder = React.useCallback(() => {
    const frame = playheadStore.getFrame()
    const existing = placeholders.find((row) => row.startFrame <= frame && frame < row.endFrame)
    if (existing) { selectPlaceholder(existing); return }
    const id = OPS.newClipId('placeholder')
    const nextStart = placeholders.find((row) => row.startFrame > frame)?.startFrame ?? total
    const endFrame = Math.min(nextStart, frame + fps * 3)
    run((current) => {
      const next = runCommand(current, { op: 'add_placeholder', placeholderId: id, name: tr('待补素材'), startFrame: frame, endFrame })
      selectPlaceholder(next.placeholders.find((row) => row.id === id))
      return next
    })
  }, [fps, placeholders, playheadStore, run, selectPlaceholder, total])
  const selectScene = React.useCallback((scene) => {
    setSelected({ kind: 'scene', id: scene.id })
    setSelectedClipIds([])
    setInspectorOpen(true)
    seek(scene.startFrame)
  }, [seek])
  const styleResolver = React.useMemo(() => resolveTimelineStyles(timeline, projectTheme), [timeline, projectTheme])
  const editNative = React.useCallback((operation) => run((current) => runCommand(current, operation)), [run])
  const addGraphic = React.useCallback((preset, options, name) => {
    if (readOnly || !preset) return
    playerRef.current?.pause()
    showSource(null)
    run((current) => {
      const sourceId = OPS.newClipId('graphic')
      const create = { op: 'create_graphic', sourceId, ...(name && { name }), graphic: { preset, ...options } }
      const insert = commandWithStableIds(current, { op: 'insert_clip', shotId: sourceId,
        role: 'overlay', startFrame: playheadStore.getFrame() })
      const next = COMMANDS.applyTimelineCommands(current, [create, insert]).timeline
      commandJournalRef.current.push(create, insert)
      setSelected({ kind: 'clip', id: insert.clipId })
      setSelectedClipIds([insert.clipId])
      setInspectorOpen(true)
      if (window.innerWidth <= 980) setLibraryOpen(false)
      return next
    })
  }, [readOnly, playheadStore, run])
  const showTitles = () => {
    playerRef.current?.pause()
    const clip = selected?.kind === 'clip' && clipInTimeline(timeline, selected.id)?.clip
    const cue = selected?.kind === 'audio' && timeline.audio?.find((v) => v.id === selected.id)
    const target = clip || cue
    setTitleLayout({ at: playheadStore.getFrame(), revision, target: target && {
      start: clip ? clip.startFrame : cue.from, frames: clip ? clip.durationFrames : cue.durationInFrames,
      label: clip ? tr('所选片段') : tr('所选音频') } })
  }
  function adoptTitles(result) {
    if (readOnly || conflict || saving || dirtyRef.current || result.revision !== revisionRef.current)
      throw Error(tr('工程状态已变化，请先保存或刷新后再试排'))
    const { operations, ranges } = result
    const next = COMMANDS.applyTimelineCommands(timelineRef.current, operations).timeline
    const clipId = operations.find((v) => v.clipId)?.clipId
    snapshot()
    commandJournalRef.current.push(...operations)
    apply(next)
    setTitleLayout(null)
    showSource(null)
    if (clipId) {
      setSelected({ kind: 'clip', id: clipId })
      setSelectedClipIds([clipId])
      setInspectorOpen(true)
    }
    setMessage(tr('已加入 ') + ranges.length + tr(' 段可编辑标题，可整体撤销'))
  }
  const openSequence = React.useCallback((source, clip) => {
    playerRef.current?.pause()
    showSource(null)
    editSequence({ sourceId: source.id, clipId: clip?.id, projectFrame: getPlayhead() })
  }, [getPlayhead, playerRef])
  const monitorSource = React.useCallback((source) => {
    if (source.recipeId === 'sequence') return openSequence(source)
    playerRef.current?.pause()
    showSource(source)
    if (libraryDrawer) closeLibrary()
  }, [closeLibrary, libraryDrawer, openSequence, playerRef])
  const commitSequence = (sourceId, local, operation, record, instancePath) => {
    const prepared = commandWithStableIds(local, operation)
    const next = runCommand(timelineRef.current, { op: 'edit_sequence', sourceId, ...(instancePath && { instancePath }), operations: [prepared] })
    if (record) snapshot()
    apply(next)
    return prepared
  }
  const createSceneFor = React.useCallback((clip, source) => {
    const sceneId = OPS.newClipId('scene')
    run((current) => {
      const next = runCommand(current, { op: 'create_scene', sceneId, name: sourceLabel(source) || clip.id, clipIds: [clip.id] })
      selectScene(next.scenes.find((scene) => scene.id === sceneId))
      return next
    })
  }, [run, selectScene])
  const overlays = React.useMemo(() => overlayTracksOf(timeline), [timeline])
  const main = React.useMemo(() => mainTrackOf(timeline), [timeline])
  const overlayClipCount = React.useMemo(() => overlays.reduce((count, track) => count + track.clips.length, 0), [overlays])
  const showSettings = (panel) => {
    setSelected({ kind: 'project', panel })
    setSelectedClipIds([])
    setInspectorOpen(true)
    if (libraryDrawer) setLibraryOpen(false)
  }
  const exportSpec = exportSpecOf(timeline)
  const someActive = renderJob && ['queued', 'running'].includes(renderJob.status)

  return (
    <WorkbenchLanguage.Provider value={locale}>
    <PlayheadContext.Provider value={playheadStore}>
      <div className="wb-root" style={layout.style} data-expanded={expanded} ref={rootRef} tabIndex={-1} onPointerDownCapture={focusWorkbench} onPointerUpCapture={focusWorkbench}>
      <header className="wb-header">
        <button type="button" className="wb-btn back" onClick={backToCanvas} title={tr('返回画布，保留草稿、播放头和撤销历史')} aria-label={tr('返回画布')}>←<span> {tr('返回画布')}</span></button>
        <div className="wb-heading" title={BOOT.project?.canvas || BOOT.project?.dir || ''}>
          <div className="wb-title">{BOOT.project?.name || tr('剪辑工作台')}</div>
          {activePage ? <span className="wb-page">{tr('第 {page} 页', { page: activePage })}</span> : null}
        </div>
        <div className="wb-meta">
          {timeline.width}×{timeline.height} · {fps}fps · {(total / fps).toFixed(2)}s
          {main.clips.length ? ' · ' + (main.clips.length === 1 ? tr('1 镜') : tr('{count} 镜', { count: main.clips.length })) : ''}
          {timeline.subtitles?.length ? ' · ' + (timeline.subtitles.length === 1 ? tr('1 字幕') : tr('{count} 字幕', { count: timeline.subtitles.length })) : ''}
          {timeline.scenes?.length ? ' · ' + timeline.scenes.length + ' Scene' : ''}
          {overlayClipCount ? tr(' · 叠加 ') + clipCount(overlayClipCount) + ' / ' + (overlays.length === 1 ? tr('1 层') : tr('{count} 层', { count: overlays.length })) : ''}
        </div>
        <button type="button" className="wb-btn wb-creative-toggle" aria-label={tr('创作设置')} disabled={saving}
          title={tr('创作方向、交付要求和锁定内容')} onClick={() => { playerRef.current?.pause(); setCreativeOpen(true) }}>
          {tr('创作')}
        </button>
        <button type="button" className="wb-btn wb-check-toggle" title={tr('检查工程、画面和声音')} disabled={saving}
          onClick={() => { playerRef.current?.pause(); setChecksOpen(true) }}>{tr('检查')}</button>
        <div className="wb-spacer" />
        <button type="button" className="wb-btn library-toggle" aria-expanded={libraryOpen} aria-controls="wb-library"
          title={tr('展开或收起剪辑素材')} onClick={() => {
            const next = !libraryOpen
            setLibraryOpen(next)
            if (next && inspectorDrawer) setInspectorOpen(false)
          }}>{tr('素材')}</button>
        <button type="button" className="wb-btn inspector-toggle" onClick={() => {
          const next = !inspectorOpen
          setInspectorOpen(next)
          if (next && typeof window !== 'undefined' && window.innerWidth <= 980) setLibraryOpen(false)
        }} aria-expanded={inspectorOpen} aria-controls="wb-inspector" title={tr('展开或收起片段属性')}>{tr('属性')}</button>
        <button type="button" className={'wb-btn wb-save' + (dirty ? ' dirty' : '')} onClick={() => conflict ? showReview() : save()} disabled={readOnly || saving || !dirty}
          title={dirty ? tr('保存时间轴修改') : tr('时间轴已保存')} aria-label={dirty ? tr('保存时间轴，当前有未保存修改') : tr('时间轴已保存')}>{saving ? tr('保存中…') : dirty ? tr('未保存') : tr('已保存')}</button>
        <button type="button" className="wb-btn wb-export-spec" onClick={() => showSettings('export')}
          title={tr('导出规格 · {summary}', { summary: exportSpec.summary })} aria-controls="wb-inspector">
          {tr('导出规格 · {summary}', { summary: exportSpec.summary })}
        </button>
        <button className="wb-btn primary wb-export" aria-label={someActive ? tr('导出中') : tr('导出成片')} onClick={() => startRender()}
          disabled={readOnly || renderBusy || someActive}>{someActive ? tr('导出中…') : <>{tr('导出')}<span>{tr('成片')}</span></>}</button>
        <MoreMenu count={candidateCount}>
          <button type="button" className="wb-btn" aria-pressed={selected?.kind === 'project' && selected.panel !== 'export'}
            onClick={() => showSettings('project')}>{tr('工程规格')}</button>
          <button type="button" className="wb-btn" aria-pressed={selected?.panel === 'export'}
            onClick={() => showSettings('export')}>{tr('导出规格')}</button>
          <button type="button" className="wb-btn" aria-haspopup="dialog" onClick={openFrameRef}>{tr('复制帧锚点')}</button>
          <button type="button" className="wb-btn wb-candidate-toggle" title={tr('派发镜头任务和比较 Agent 提交的候选')} aria-label={tr('镜头候选')}
            disabled={saving} onClick={() => { playerRef.current?.pause(); showCandidates(true) }}>
            {tr('镜头候选')}{candidateCount > 0 && <span className="wb-compare-tag">{candidateCount}</span>}
          </button>
          <label>{tr('成片导出引擎')}
            <select className="wb-btn" aria-label={tr('成片导出引擎')} value={exportEngine} onChange={(e) => chooseExportEngine(e.target.value)}
              title={tr('DrawAI 逐帧合成。精细 2× 先按两倍宽高绘制再缩回工程尺寸，更适合细线和小字，导出耗时更长。常用 TSX 场景自动在隔离线程中合成。')}>
              <option value="remotion" disabled={BOOT.nativeOnly}>{BOOT.nativeOnly ? tr('标准渲染（需运行时）') : tr('标准渲染')}</option>
              <option value="auto">{tr('自动（优先 DrawAI）')}</option>
              <option value="drawai">{tr('DrawAI 合成')}</option><option value="drawai-2x">{tr('DrawAI 精细 2×')}</option>
              <option value="ffmpeg">{tr('优先直剪')}</option>
            </select>
          </label>
          <button className="wb-btn" type="button" disabled={readOnly || !!conflict || renderBusy || playing || someActive}
            aria-label={tr('时间采样与精确抽帧')} title={tr('按当前时间采样检查画面。不会改变实时播放预算。')}
            onClick={() => setProofFrame(getPlayhead())}>{sampling && exportEngine.startsWith('drawai')
              ? tr('时间采样 · ') + (sampling.shutter ? sampling.samples : 1) + tr(' 次') : tr('时间采样与精确抽帧')}</button>
          <button className="wb-btn" onClick={() => startRender('jianying-project')} disabled={readOnly || renderBusy || someActive}>{tr('导出剪映草稿')}</button>
        </MoreMenu>
      </header>

      {frameTarget && <FrameRefDialog target={frameTarget} timeline={timeline} revision={revision} projectId={BOOT.project?.projectId}
        pending={dirty || saving || !!draftPose || !!codeDraft} conflict={!!conflict} readOnly={readOnly}
        request={request} close={() => setFrameTarget(null)} />}
      {proofFrame != null && <SamplingDialog frame={proofFrame} revision={revision} request={request}
        sceneRevision={scenePack?.revision} initial={sampling || timeline.render} pending={dirty || !!conflict} save={save}
        close={() => setProofFrame(null)} apply={(settings) => {
          if (settings && !exportEngine.startsWith('drawai')) chooseExportEngine('drawai')
          setSampling(settings)
          setProofFrame(null)
        }} />}
      {candidatesOpen && <CandidateDialog request={request} revision={revision} dirty={dirty || !!conflict} readOnly={readOnly}
        timeline={timeline} selectedClips={selectedClipIdSet}
        preview={{ url: previewUrl, fontFaces, scenePack, theme: projectTheme, backend, proxyMode, resourceProfile,
          mediaBase: BOOT.mediaBase, previewMediaBase: BOOT.previewMediaBase }}
        onCount={setCandidateCount} onDecide={decideCandidate} onClose={() => showCandidates(false)} />}
      {checksOpen && <CheckDialog key={revision} timeline={timeline} revision={revision} dirty={dirty || !!conflict}
        readOnly={readOnly} request={request} seek={seek} onClose={() => setChecksOpen(false)} />}
      {creativeOpen && <CreativeDialog timeline={timeline} selected={selected} dirty={dirty}
        readOnly={readOnly} revision={revision} request={request} onSave={saveCreative} onClose={() => setCreativeOpen(false)} />}
      {titleLayout && <TitleLayout context={titleLayout} fps={fps} total={total} request={request}
        blocked={dirty || readOnly || !!conflict || saving || revision !== titleLayout.revision}
        onApply={adoptTitles} onClose={() => setTitleLayout(null)} />}
      {readOnly ? <div className="wb-banner">{tr('只读模式下可以预览和试编，改动不会保存。')}</div> : null}
      {conflict && <div className="wb-banner wb-draft-conflict">
        <span>{conflict.error || tr('另一窗口已保存新版本，当前草稿已保留')}</span>
        <button className="wb-btn" disabled={saving} onClick={showReview}>{tr('比较修改')}</button>
      </div>}
      {review && <TimelineReview key={review.disk.revision} review={review} readOnly={readOnly}
        onCancel={() => setReview(null)} onConfirm={confirmReview} />}
      {bundleStale && readOnly ? <div className="wb-banner"><span>{tr('素材或场景已变化；当前为只读，重新打开工作台后会更新预览。')}</span></div> : null}
      <div className="wb-main">
        {libraryOpen ? <button type="button" className="wb-library-backdrop" aria-label={tr('收起剪辑素材')} onClick={() => setLibraryOpen(false)} /> : null}
        <SourceMonitorContext.Provider value={monitorSource}>
        <SourceLibrary arrange={readOnly ? null : editNative}
          open={libraryOpen} onClose={closeLibrary}
          sources={sourceList} fps={fps} latest={latestSourceIds} usageById={sourceUsageById}
          referenceTargets={sourceReferenceTargets} timelineStyleSlug={timeline.style?.slug || ''}
          readOnly={readOnly} onAdd={addSourceAtPlayhead} onStyle={setSourceAsStyle} onReference={setSourceAsReference}
          onDelete={removeSourceFromProject} deletingSourceId={sourceDeleting} styleBusy={styleBusy}
          onPickCanvas={openCanvasPicker} onImportVideo={importVideo} importingVideo={importingVideo}
        />
        </SourceMonitorContext.Provider>
        {libraryOpen && layout.handle('library', tr('调整素材库宽度'))}
        <div className="wb-preview-col">
          <div className="wb-transport">
            <button className="wb-btn" aria-pressed={!sourceMonitor} onClick={() => showSource(null)}>{tr('成片')}</button>
            {sourceMonitor && <span>{tr('素材试播')}</span>}
            <select className="wb-btn wb-preview-engine" aria-label={tr('预览引擎')} value={backend} disabled={playing}
              title={tr('混合预览按图层选择 WebGL、DOM 或 Remotion，兼容预览沿用标准渲染合成')}
              onChange={(e) => {
                chooseBackend(e.target.value)
                try { window.localStorage.setItem('drawai.workbench.preview-engine', e.target.value) } catch { /* optional */ }
              }}>
              <option value="remotion" disabled={BOOT.nativeOnly}>{BOOT.nativeOnly ? tr('兼容预览（需运行时）') : tr('兼容预览')}</option>
              <option value="media">{tr('混合预览')}</option>
            </select>
            {backend === 'media' && (previewMedia.videos?.length > 0 || timeline.shots.some((shot) => shot.previewVideo)) &&
              <select className="wb-btn" aria-label={tr('代理跳帧方式')} value={proxyMode} disabled={playing}
                title={tr('暂停或拖动时使用。自动模式先用视频解码，回看时复用缓存。')}
                onChange={(event) => setProxyMode(event.target.value)}>
                <option value="auto">{tr('跳帧 · 自动')}</option>
                <option value="webcodecs">{tr('跳帧 · WebCodecs')}</option>
                <option value="video">{tr('跳帧 · 不缓存')}</option>
              </select>}
            <ResourceMonitor label={backendLabel} playerRef={playerRef} profile={resourceProfile}
              choose={chooseBudget} playing={playing} request={request} readOnly={readOnly} />
            <button className="wb-btn" onClick={cacheHere}
              disabled={!caching && (readOnly || dirty || !!codeDraft || playing || !previewReady || bundleStale || !!conflict || !!sourceMonitor)}
              title={dirty ? tr('保存时间线后可缓存') : tr('后台渲染播放头所在的 3 秒区间，绿色标记表示缓存生效')}>
              {caching ? tr('取消缓存') : tr('缓存本段')}</button>
            {segments.length > 0 && <button className="wb-btn" onClick={() => setSegments([])}>{tr('停用缓存')}</button>}
            <button className="wb-btn" disabled={readOnly || playing || !!sourceMonitor} aria-pressed={editingStage}
              onClick={() => { editStage(!editingStage); setDraftPose(null) }}>{tr('画面编辑')}</button>
            <span className="wb-spacer" />
            <button className="wb-btn" onClick={() => expand(!expanded)}>{expanded ? tr('恢复布局') : tr('放大预览')}</button>
          </div>
          <div className="wb-stage" onClick={previewInputs ? togglePlay : undefined}>
            <div ref={stageRef} className="wb-stage-frames" />
            {sourceMonitor && <SourceMonitor source={sourceMonitor} close={() => showSource(null)} base={BOOT.mediaBase} />}
            {editingStage && !readOnly && !playing && !sourceMonitor && visiblePlan && <StageOverlay
              plan={visiblePlan} store={playheadStore} selected={selectedClip?.clip.id} select={selectClip}
              locked={new Set(timeline.tracks.filter((track) => track.locked).map((track) => track.id))}
              enter={(instancePath, focusClip) => editSequence({ instancePath, focusClip, projectFrame: getPlayhead() })}
              pause={() => playerRef.current?.pause()} preview={setDraftPose} commit={editNative} />}
            {!previewReady ? <div className="wb-stage-empty">
              {BOOT.bundleError || tr('正在加载视频预览…')}
            </div> : null}
            {previewRefresh.status === 'refreshing' ? <span className="wb-preview-status" role="status">{tr('正在更新场景预览…')}</span> : null}
            {planState.error || previewRefresh.error || scenePack?.previewIssue ? <span className="wb-preview-status error" role="status">
              {planState.error ? tr('时间轴数据无效：') + planState.error : previewRefresh.error || scenePack?.previewIssue}
            </span> : null}
          </div>
          {previewMedia.pending || previewMedia.warnings?.length ? <div className="wb-banner" role="status">
            <span title={(previewMedia.warnings || []).join('\n')}>
              {previewMedia.pending ? tr('正在后台准备代理素材，暂停后自动启用。')
                : tr('部分预览代理不可用，将使用原素材。') + (previewMedia.warnings?.[0] || '')}
            </span>
          </div> : null}
          <TransportControls fps={fps} total={total} loop={loop} setLoop={setLoop} seek={seek}
            togglePlay={togglePlay} previewReady={previewReady} previewInputs={previewInputs} playing={playing}
            previewQuality={previewQuality} choosePreviewQuality={choosePreviewQuality} />
        </div>

        {inspectorOpen && layout.handle('inspector', tr('调整属性宽度'))}
        {inspectorOpen ? <button type="button" className="wb-inspector-backdrop" aria-label={tr('收起片段属性')} onClick={() => setInspectorOpen(false)} /> : null}
        <aside id="wb-inspector" className={'wb-inspector' + (inspectorOpen ? ' open' : '')} inert={!inspectorOpen} aria-label={tr('片段属性')}>
          <div className="wb-inspector-head"><h3>{tr('属性')}</h3><button type="button" className="wb-btn icon inspector-close" onClick={() => setInspectorOpen(false)} aria-label={tr('收起片段属性')}>{tr('收起')}</button></div>
          {selected?.panel === 'export' ? (
            <ExportSpecInspector timeline={timeline} spec={exportSpec} readOnly={readOnly} onCommand={editNative} />
          ) : selected?.kind === 'project' ? (
            <ProjectSpecInspector key={[timeline.width, timeline.height, fps, total].join(':')}
              timeline={timeline} readOnly={readOnly} onCommand={editNative} />
          ) : selectedPlaceholder ? (
            <PlaceholderInspector key={JSON.stringify(selectedPlaceholder)} row={selectedPlaceholder} fps={fps}
              sources={sourceList} readOnly={readOnly} locked={main.locked === true} onCommand={editNative} />
          ) : selectedClip ? (
            <ClipInspector
              timeline={timeline} track={selectedClip.track} clip={selectedClip.clip} source={sources.get(selectedClip.clip.shotId)}
              elementSelection={[selected.elementId, elementId => setSelected({ ...selected, elementId })]} onFrameRef={openFrameRef}
              resolution={resolution} onSeek={seek} codePreview={codePreview}
              pathPreview={{ url: previewUrl, fontFaces, theme: projectTheme, backend, proxyMode, resourceProfile,
                mediaBase: BOOT.mediaBase, previewMediaBase: BOOT.previewMediaBase, pause: () => playerRef.current?.pause() }}
              onBegin={snapshot} onApply={apply} onMessage={setMessage}
              onSplit={splitSelected} onRemove={removeSelected}
              sources={sourceList} onReplace={replaceSelectedSource}
              readOnly={readOnly} styleResolver={styleResolver} onCommand={editNative} onCreateScene={createSceneFor} onOpenSequence={openSequence}
            />
          ) : selectedScene ? (
            <div>
              <h4>{selectedScene.name}</h4>
              {selectedScene.purpose ? <p>{selectedScene.purpose}</p> : null}
              <StylePicker label={tr('场景风格')} assignment={selectedScene} inherited={tr('继承整片风格')}
                resolved={styleResolver.scene(selectedScene.id)} disabled={readOnly || timeline.tracks.some((track) =>
                  track.locked && track.clips.some((clip) => clip.sceneId === selectedScene.id))}
                onChange={(styleSlug) => editNative({ op: 'set_scene_style', sceneId: selectedScene.id, styleSlug, replace: true })} />
            </div>
          ) : selectedCue ? (
            <CueInspector
              timeline={timeline} cue={selectedCue} resolution={resolution}
              onBegin={snapshot} onApply={apply} onMessage={setMessage}
            />
          ) : selectedCaption ? (
            <CaptionInspector
              timeline={timeline} caption={selectedCaption} onFrameRef={openFrameRef}
              onBegin={snapshot} onApply={apply} onMessage={setMessage} onRemove={removeSelected}
            />
          ) : (
            <div className="wb-empty">
              {tr('选中时间轴上的片段、字幕或音频，在这里调整属性。')}
              <details className="wb-tips">
                <summary>{tr('剪辑快捷键与操作')}</summary>
                <p>{tr('空格播放或暂停。← → 逐帧移动，按住 Shift 每次跳一秒。')}</p>
                <p>{tr('拖动主轨片段重排，拖两端裁剪。选中片段后按 S 在播放头处分割。')}</p>
                <p>{tr('按住 Ctrl、⌘ 或 Shift 多选，再点「编组」。叠加轨分组可一起移动。')}</p>
                <p>{tr('拖动字幕调时间，选中后改文字和颜色。音频可调音量和时长，卡点音频要先解除绑定才能移动。')}</p>
              </details>
            </div>
          )}

          <div className="wb-render">
            <div className="wb-inspector-head" style={{ marginBottom: 4 }}>
              <h3 style={{ margin: 0 }}>{renderJob || jobs.length ? tr('导出任务') : tr('暂无导出任务')}</h3>
              <button type="button" className="wb-btn icon" onClick={refreshJobs} title={tr('刷新导出任务')}>{tr('刷新')}</button>
            </div>
            {renderJob ? <JobCard job={renderJob} currentRevision={revision} dirty={dirty} onCancel={cancelRender}
              retry={!readOnly && !someActive && !renderBusy && !conflict ? startRender : null} /> : null}
            {jobs.filter((job) => job.id !== renderJob?.id).slice(0, 6).map((job) => (
              <JobCard key={job.id} job={job} currentRevision={revision} dirty={dirty}
                retry={!readOnly && !someActive && !renderBusy && !conflict ? startRender : null} />
            ))}
          </div>
        </aside>
      </div>

      {layout.handle('tracks', tr('调整时间轴高度'))}
      <TimelinePanel onCommand={editNative} onGraphic={addGraphic} onTitles={showTitles} previewSegments={previewSegments}
        timeline={timeline} sources={sources} ppf={ppf} setPpf={setPpf} total={total} fps={fps}
        selected={selected} selectedClipIds={selectedClipIdSet} selectedGroupId={selectedGroupId} clipGroups={clipGroups}
        onSelectClip={selectClip} onSelectAudio={selectAudio} onSelectCaption={selectCaption} onClearSelection={clearSelection}
        onSelectScene={selectScene} placeholders={placeholders} onSelectPlaceholder={selectPlaceholder}
        onAddPlaceholder={addPlaceholder} readOnly={readOnly}
        onAddCaption={addCaptionAtPlayhead}
        onGroup={groupSelected} onUngroup={ungroupSelected} seek={seek} resolution={resolution}
        snapshot={snapshot} apply={apply} run={run} message={setMessage}
        main={main} overlays={overlays} drag={drag} setDrag={setDrag}
        onSplit={splitSelected} onRemove={removeSelected} onUndo={undo} onRedo={redo} canUndo={!!past.length} canRedo={!!future.length}
      />
      {message ? <div className="wb-toast" role="status">{message}</div> : null}
      {sequenceView && <SequenceEditor timeline={timeline} {...sequenceView} close={() => editSequence(null)}
        locate={(frame, clipId) => { editSequence(null); selectClip(clipId); seek(frame) }}
        readOnly={readOnly || !!conflict} commit={commitSequence} makeStore={createPlayheadStore} Inspector={ClipInspector} PlayheadContext={PlayheadContext}
        preview={{ url: previewUrl, fontFaces, scenePack, theme: projectTheme, backend, proxyMode, resourceProfile, mediaBase: BOOT.mediaBase, previewMediaBase: BOOT.previewMediaBase }}
        history={{ snapshot, undo, redo, saving, save, canSave: dirty && !saving && !conflict && !readOnly,
          canUndo: !readOnly && !saving && past.length > 0, canRedo: !readOnly && !saving && future.length > 0 }} />}
      {canvasPicker ? (
        <CanvasNodePicker
          state={canvasPicker}
          readOnly={readOnly}
          onClose={() => setCanvasPicker(null)}
          onToggle={(id) => setCanvasPicker((current) => {
            if (!current) return current
            const selectedIds = current.selectedIds.includes(id)
              ? current.selectedIds.filter((item) => item !== id)
              : current.selectedIds.concat(id).slice(0, 32)
            return { ...current, selectedIds, error: '' }
          })}
          onSelectAll={() => setCanvasPicker((current) => current ? {
            ...current,
            selectedIds: current.nodes.filter((node) => !node.locked).slice(0, 32).map((node) => node.id),
            error: '',
          } : current)}
          onImport={importPickedCanvasNodes}
        />
      ) : null}
      </div>
    </PlayheadContext.Provider>
    </WorkbenchLanguage.Provider>
  )
}

function CanvasNodePicker({ state, readOnly, onClose, onToggle, onSelectAll, onImport }) {
  const selected = new Set(state.selectedIds)
  const nodes = Array.isArray(state.nodes) ? state.nodes : []
  return (
    <div className="wb-picker-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="wb-picker" role="dialog" aria-modal="true" aria-label={tr('从画布添加素材')}>
        <div className="wb-picker-head">
          <h3>{tr('从画布添加')}</h3>
          <span className="wb-mini">{nodes.length} {tr('个元素 · 已选')} {selected.size}</span>
          <span className="wb-spacer" />
          <button type="button" className="wb-btn icon" onClick={onClose} aria-label={tr('关闭画布元素选择')}>{tr('关闭')}</button>
        </div>
        <div className="wb-picker-body">
          {state.loading ? <div className="wb-picker-empty">{tr('正在读取当前页的画布元素…')}</div>
          : !nodes.length ? <div className="wb-picker-empty">{state.error || tr('当前页没有可加入的字形、图片、视频、卡片或音频元素。')}</div>
          : nodes.map((node) => {
            const checked = selected.has(node.id)
            const disabled = readOnly || node.locked || state.busy
            return (
              <label key={node.id} className={'wb-picker-row' + (checked ? ' selected' : '') + (disabled && !checked ? ' disabled' : '')}
                title={node.locked ? tr('这个元素在锁定图层上，先解锁再添加') : node.id}>
                <input type="checkbox" checked={checked} disabled={disabled} onChange={() => onToggle(node.id)} />
                <span className="name">{node.label || node.id}</span>
                {node.audio ? <span className="kind">{tr('音频轨')}</span> : <span className="kind">{node.kind || tr('元素')}</span>}
                {node.width && node.height ? <span className="size">{Math.round(node.width)}×{Math.round(node.height)}</span> : null}
              </label>
            )
          })}
        </div>
        {state.error && nodes.length ? <div className="wb-picker-error" role="alert">{state.error}</div> : null}
        <div className="wb-picker-foot">
          <button type="button" className="wb-btn" disabled={state.loading || state.busy || readOnly || !nodes.length}
            onClick={onSelectAll}>{tr('全选可加入项')}</button>
          <span className="wb-mini">{tr('一次最多 32 个；音频会按工作台播放头加入对应音轨')}</span>
          <span className="wb-spacer" />
          <button type="button" className="wb-btn" disabled={state.busy} onClick={onClose}>{tr('取消')}</button>
          <button type="button" className="wb-btn primary" disabled={state.loading || state.busy || readOnly || !selected.size}
            onClick={onImport}>{state.busy ? tr('加入中…') : tr('加入剪辑工程')}</button>
        </div>
      </section>
    </div>
  )
}

function StylePicker({ label, assignment, inherited, resolved, disabled, onChange }) {
  const slug = assignment.styleSlug || ''
  const custom = !builtinMotionStyles.some((style) => style.slug === slug) && (slug || Object.keys(assignment.style || {}).length)
  const value = custom ? '__custom' : slug
  return (
    <>
      <label className="wb-field">
        <span>{label}</span>
        <select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
          <option value="">{inherited}</option>
          {custom ? <option value="__custom" disabled>{slug || tr('局部参数')}</option> : null}
          {builtinMotionStyles.map((style) => <option key={style.slug} value={style.slug}>{tr(style.name)}</option>)}
        </select>
      </label>
      {resolved?.name && resolved.slug !== slug ? <div className="wb-mini">{tr('当前生效 ·')} {resolved.name}</div> : null}
    </>
  )
}

const TRANSITION_LABELS = { crossfade: '叠化', wipe: '遮罩擦除', color_morph: '颜色插值', shared_element: '共享元素' }
const DIRECTION_LABELS = { left: '从左侧', right: '从右侧', up: '从底部', down: '从顶部' }

const EXPORT_CODECS = { h264: 'H.264', h265: 'H.265', av1: 'AV1' }
const EXPORT_DEPTHS = Object.entries(BIT_DEPTH_PIXEL_FORMAT)

function exportSpecOf(timeline) {
  const { width, height, fps, codec = RENDER_DEFAULTS.codec, pixelFormat = RENDER_DEFAULTS.pixelFormat,
    colorSpace = RENDER_DEFAULTS.colorSpace } = timeline.render || {}
  const w = width ?? timeline.width
  const h = height ?? timeline.height
  const resolution = RESOLUTION_PRESETS.find((item) => item.width === w && item.height === h)
  const depth = EXPORT_DEPTHS.find(([, format]) => format === pixelFormat)?.[0]
  const summary = [resolution?.label || w + '×' + h, (fps ?? timeline.fps) + ' fps',
    depth ? depth + '-bit' : pixelFormat, EXPORT_CODECS[codec] || codec].join(' · ')
  return { width, height, fps, codec, pixelFormat, colorSpace, resolution, depth, summary }
}

function ExportSpecInspector({ timeline, spec, readOnly, onCommand }) {
  const { width, height, fps, codec, pixelFormat, colorSpace, resolution, depth, summary } = spec
  const apply = (render) => onCommand({ op: 'set_render_settings', render })
  const setSize = (id) => {
    const size = RESOLUTION_PRESETS.find((item) => item.id === id)
    apply({ width: size?.width ?? null, height: size?.height ?? null })
  }
  return (
    <div>
      <h4>{tr('导出规格')}</h4>
      <p className="wb-mini">{summary} · {colorSpace}</p>
      <label className="wb-field">{tr('导出分辨率')}
        <select aria-label={tr('导出分辨率')} value={width == null ? '' : resolution?.id || 'custom'} disabled={readOnly}
          onChange={(event) => setSize(event.target.value)}>
          <option value="">{tr('跟随工程（{value}）', { value: timeline.width + '×' + timeline.height })}</option>
          {width != null && !resolution && <option value="custom" disabled>{width}×{height}</option>}
          {RESOLUTION_PRESETS.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.width}×{item.height}</option>)}
        </select>
      </label>
      {width != null && width * timeline.height !== height * timeline.width &&
        <p className="wb-hint">{tr('画面比例不同，导出时保持原比例并留边。')}</p>}
      <label className="wb-field">{tr('导出帧率')}
        <select aria-label={tr('导出帧率')} value={fps ?? ''} disabled={readOnly}
          onChange={(event) => apply({ fps: event.target.value ? Number(event.target.value) : null })}>
          <option value="">{tr('跟随工程（{value}）', { value: timeline.fps + ' fps' })}</option>
          {fps != null && !FPS_PRESETS.includes(fps) && <option value={fps} disabled>{fps} fps</option>}
          {FPS_PRESETS.map((rate) => <option key={rate} value={rate}>{rate} fps</option>)}
        </select>
      </label>
      {fps != null && fps !== timeline.fps &&
        <p className="wb-hint">{tr('按时间抽帧或重复帧，不合成新运动。工程时长和音轨时间不变。')}</p>}
      <label className="wb-field">{tr('导出色深')}
        <select aria-label={tr('导出色深')} value={pixelFormat} disabled={readOnly}
          onChange={(event) => apply({ pixelFormat: event.target.value })}>
          {!depth && <option value={pixelFormat} disabled>{pixelFormat}</option>}
          {EXPORT_DEPTHS.map(([bits, format]) => <option key={format} value={format}>{bits}-bit · {format}</option>)}
        </select>
      </label>
      {pixelFormat === BIT_DEPTH_PIXEL_FORMAT[10] &&
        <p className="wb-hint">{tr('10-bit 指输出编码位深，不会增加源素材的色彩信息。')}</p>}
      <label className="wb-field">{tr('导出编码')}
        <select aria-label={tr('导出编码')} value={codec} disabled={readOnly}
          onChange={(event) => apply({ codec: event.target.value })}>
          {!EXPORT_CODECS[codec] && <option value={codec} disabled>{codec}</option>}
          {Object.entries(EXPORT_CODECS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {codec === 'h264' && pixelFormat === BIT_DEPTH_PIXEL_FORMAT[10] &&
        <p className="wb-hint" role="note">{tr('部分播放器不支持 H.264 High 10，建议使用 H.265 或 AV1。')}</p>}
      {codec === 'av1' && <p className="wb-hint" role="note">{tr('AV1 编码较慢，适合短片或过夜任务。')}</p>}
      <div className="wb-mini">{tr('设置随工程保存，仅用于导出成片，不改动时间轴。')}</div>
    </div>
  )
}

function ProjectSpecInspector({ timeline, readOnly, onCommand }) {
  const values = { width: timeline.width, height: timeline.height, fps: timeline.fps,
    duration: timeline.durationInFrames / timeline.fps }
  const [duration, setDuration] = React.useState(String(values.duration))
  const shorter = Number(duration) > 0 && Math.round(Number(duration) * timeline.fps) < timeline.durationInFrames
  const trim = React.useMemo(() => {
    if (!shorter) return null
    try {
      const { changes } = OPS.trimProjectTail(timeline, Math.round(Number(duration) * timeline.fps))
      return { count: Object.values(changes).reduce((n, rows) => n + rows.length, 0), changes }
    } catch (error) { return { reason:error.message } }
  }, [duration, shorter, timeline])
  const fields = [['width', tr('宽度（像素）')], ['height', tr('高度（像素）')], ['fps', tr('帧率')], ['duration', tr('时长（秒）')]]
  const submit = (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const spec = Object.fromEntries(fields.map(([key]) => [key, Number(form.get(key))])
      .filter(([key, value]) => value !== values[key]))
    if (Object.keys(spec).length) onCommand({ op: 'set_project_spec', spec, ...(shorter && form.get('trimTail') && { trimTail:true }) })
  }
  return (
    <form onSubmit={submit}>
      <h4>{tr('工程规格')}</h4>
      {fields.map(([key, label]) => (
        <label key={key} className="wb-field">{label}
          <input type="number" name={key} defaultValue={values[key]} step={key === 'duration' ? 'any' : 1}
            onChange={key === 'duration' ? (event) => setDuration(event.target.value) : undefined}
            required disabled={readOnly} />
        </label>
      ))}
      {trim?.reason && <p className="wb-hint" role="alert">{trim.reason}</p>}
      {trim?.count > 0 && <div className="wb-field">
        <label><input type="checkbox" aria-label={tr('同步裁短片尾')} name="trimTail" disabled={readOnly} /> {tr('同步裁短片尾')}</label>
        <small>{tr('只裁右侧，起点不动。涉及')} {trim.changes.clips.length} {tr('个片段、')}{trim.changes.audio.length} {tr('条音轨、')}{trim.changes.subtitles.length} {tr('条字幕。')}
          {trim.changes.scenes.length + trim.changes.placeholders.length > 0 && tr('场景与占位一起收尾。')}{tr('可一次撤销。')}</small>
      </div>}
      <button type="submit" className="wb-btn" disabled={readOnly}>{tr('应用规格')}</button>
    </form>
  )
}

const PLACEHOLDER_STATUS = { pending: '待补', partial: '部分填入', filled: '已填入' }

function PlaceholderInspector({ row, fps, sources, readOnly, locked, onCommand }) {
  const fillable = row.remaining.some((range) => range.endFrame - range.startFrame >= OPS.VIDEO_MIN_DURATION)
  const playable = sources.filter(OPS.isPlayableSource)
  const save = (event) => {
    event.preventDefault()
    const patch = Object.fromEntries(new FormData(event.currentTarget))
    patch.startFrame = Number(patch.startFrame)
    patch.endFrame = Number(patch.endFrame)
    onCommand({ op: 'update_placeholder', placeholderId: row.id, patch })
  }
  const fill = (event) => {
    event.preventDefault()
    const shotId = new FormData(event.currentTarget).get('shotId')
    onCommand({ op: 'fill_placeholder', placeholderId: row.id, shotId })
  }
  return (
    <div>
      <h4>{tr('素材占位 ·')} {tr(PLACEHOLDER_STATUS[row.status])}</h4>
      <div className="wb-mini">{timecode(row.startFrame, fps)} – {timecode(row.endFrame, fps)} {tr('· 待补')} {(row.remainingFrames / fps).toFixed(2)} {tr('秒')}</div>
      <form onSubmit={save}>
        <label className="wb-field">{tr('素材名称')}<input name="name" required defaultValue={row.name} disabled={readOnly} /></label>
        <label className="wb-field">{tr('起始帧')}<input type="number" name="startFrame" required min={0} defaultValue={row.startFrame} disabled={readOnly} /></label>
        <label className="wb-field">{tr('结束帧（不含）')}<input type="number" name="endFrame" required min={1} defaultValue={row.endFrame} disabled={readOnly} /></label>
        <label className="wb-field">{tr('对应口播')}<textarea name="script" defaultValue={row.script} disabled={readOnly} /></label>
        <label className="wb-field">{tr('录制内容')}<textarea name="notes" defaultValue={row.notes} disabled={readOnly} /></label>
        <label className="wb-field">{tr('画面比例')}<input name="aspectRatio" placeholder="16:9" defaultValue={row.aspectRatio} disabled={readOnly} /></label>
        <label className="wb-field">{tr('景别或取景')}<input name="framing" placeholder={tr('全屏、局部特写或窗口')} defaultValue={row.framing} disabled={readOnly} /></label>
        <label className="wb-field">{tr('操作标注')}<textarea name="annotations" defaultValue={row.annotations} disabled={readOnly} /></label>
        <button type="submit" className="wb-btn" disabled={readOnly}>{tr('应用占位')}</button>
      </form>
      <form onSubmit={fill} className="wb-render">
        <label className="wb-field">{tr('填入主轨素材')}
          <select name="shotId" required defaultValue="" disabled={readOnly || locked || !fillable}>
            <option value="">{tr('选择已导入素材')}</option>
            {playable.map((source) => <option key={source.id} value={source.id}>{sourceLabel(source)}</option>)}
          </select>
        </label>
        <button type="submit" className="wb-btn" disabled={readOnly || locked || !fillable || !playable.length}>{tr('填入空档')}</button>
      </form>
    </div>
  )
}

function TransitionInspector({ transition, from, to, fromSource, toSource, fps, disabled, onCommand }) {
  const [draft, setDraft] = React.useState(() => ({
    type: transition?.type || 'crossfade',
    durationFrames: transition?.durationFrames ?? Math.min(from.durationFrames * 2 + 1, to.durationFrames * 2, Math.max(2, Math.round(fps / 2))),
    easing: transition?.easing || 'linear',
    direction: transition?.direction || 'left',
    elements: transition?.elements || [{ fromElementId: '', toElementId: '' }],
  }))
  const supportedElements = (source) => (source?.elements || []).filter((element) => sharedElementBounds(source, element.id))
  const sourceElements = supportedElements(fromSource)
  const targetElements = supportedElements(toSource)
  const shared = draft.type === 'shared_element'
  const update = (patch) => setDraft((current) => ({ ...current, ...patch }))
  const setPair = (index, patch) => update({ elements: draft.elements.map((item, at) => at === index ? { ...item, ...patch } : item) })
  const saveTransition = (event) => {
    event.preventDefault()
    const patch = { type: draft.type, durationFrames: Number(draft.durationFrames), easing: draft.easing,
      ...(draft.type === 'wipe' ? { direction: draft.direction } : {}),
      ...(shared ? { elements: draft.elements } : {}) }
    onCommand(transition ? { op: 'update_transition', transitionId: transition.id, patch }
      : { op: 'add_transition', fromClipId: from.id, toClipId: to.id, ...patch })
  }
  const elementSelect = (label, rows, value, onChange) => (
    <label className="wb-field">
      <span>{label}</span>
      <select value={value} required disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        <option value="">{tr('选择元素')}</option>
        {rows.map((item) => <option key={item.id} value={item.id}>{item.label || item.id}</option>)}
      </select>
    </label>
  )
  return (
    <form onSubmit={saveTransition} className="wb-field">
      <strong>{tr('转场至')} {sourceLabel(toSource) || to.id}</strong>
      {transition?.problem ? <div className="wb-mini">{tr('暂停应用 ·')} {transition.problem}</div> : null}
      <label className="wb-field"><span>{tr('类型')}</span>
        <select value={draft.type} disabled={disabled} onChange={(event) => update({ type: event.target.value })}>
          {TRANSITION_TYPES.map((type) => <option key={type} value={type}
            disabled={type === 'shared_element' && !(sourceElements.length && targetElements.length)}>{tr(TRANSITION_LABELS[type])}</option>)}
        </select>
      </label>
      <label className="wb-field"><span>{tr('时长（帧）')}</span>
        <input type="number" min={2} step={1} required value={draft.durationFrames} disabled={disabled}
          onChange={(event) => update({ durationFrames: event.target.value })} />
      </label>
      <label className="wb-field"><span>{tr('缓动')}</span>
        <EasingSelect label={tr('转场缓动')} value={draft.easing} disabled={disabled} change={(easing) => update({ easing })} />
      </label>
      <CurveEditor value={draft.easing} disabled={disabled} change={(easing) => update({ easing })} />
      {draft.type === 'wipe' ? <label className="wb-field"><span>{tr('揭示方向')}</span>
        <select value={draft.direction} disabled={disabled} onChange={(event) => update({ direction: event.target.value })}>
          {WIPE_DIRECTIONS.map((direction) => <option key={direction} value={direction}>{tr(DIRECTION_LABELS[direction])}</option>)}
        </select>
      </label> : null}
      {shared ? draft.elements.map((pair, index) => (
        <div key={index} className="row">
          {elementSelect(tr('起始元素'), sourceElements, pair.fromElementId, (fromElementId) => setPair(index, { fromElementId }))}
          {elementSelect(tr('目标元素'), targetElements, pair.toElementId, (toElementId) => setPair(index, { toElementId }))}
          {draft.elements.length > 1 ? <button type="button" className="wb-btn" disabled={disabled}
            onClick={() => update({ elements: draft.elements.filter((_, at) => index !== at) })}>{tr('移除配对')}</button> : null}
        </div>
      )) : null}
      {shared && draft.elements.length < Math.min(sourceElements.length, targetElements.length) ? (
        <button type="button" className="wb-btn" disabled={disabled}
          onClick={() => update({ elements: [...draft.elements, { fromElementId: '', toElementId: '' }] })}>{tr('添加元素配对')}</button>
      ) : null}
      <div className="row">
        <button type="submit" className="wb-btn" disabled={disabled}>{transition ? tr('更新转场') : tr('添加转场')}</button>
        {transition ? <button type="button" className="wb-btn" disabled={disabled}
          onClick={() => onCommand({ op: 'delete_transition', transitionId: transition.id })}>{tr('移除转场')}</button> : null}
      </div>
    </form>
  )
}

function ClipInspector({ timeline, track, clip, source, resolution, onBegin, onApply, onMessage, onSplit, onRemove, sources = [], onReplace,
  readOnly, styleResolver, onCommand, onCreateScene, onScopedEdit, onOpenSequence, onSeek, pathPreview, codePreview, elementSelection, onFrameRef }) {
  const playhead = useUiPlayhead()
  const maxDuration = OPS.maxClipDurationFor(source, clip.inOffset, clip.speed)
  const sourceLimited = Number.isFinite(maxDuration)
  const isMain = track.role === 'main'
  const locked = track.locked === true
  const overlayTracks = timeline.tracks.filter((item) => item.role === 'overlay')
  const overlayIndex = overlayTracks.findIndex((item) => item.id === track.id)
  const canLayerUp = !isMain && overlayIndex >= 0 && overlayIndex < overlayTracks.length - 1
  const canLayerDown = !isMain && overlayIndex > 0
  const boundStart = isMain && resolution.cuts.has(clip.startFrame)
  const boundEnd = isMain && resolution.cuts.has(clip.startFrame + clip.durationFrames)
  const nextClip = isMain ? track.clips[track.clips.findIndex((item) => item.id === clip.id) + 1] : null
  const outgoing = isMain ? transitionRowsOf(timeline).filter((row) => row.fromClipId === clip.id) : []
  const transitionTargets = outgoing.map((row) => ({ transition: row, to: track.clips.find((item) => item.id === row.toClipId) }))
  if (nextClip?.startFrame === clip.startFrame + clip.durationFrames && !outgoing.some((row) => row.toClipId === nextClip.id)) {
    transitionTargets.push({ transition: null, to: nextClip })
  }
  const transform = OPS.clipTransformOf(clip.transform)
  const [replaceId, setReplaceId] = React.useState('')
  const [pathOpen, setPathOpen] = React.useState(false)
  const [selectedProperty, setKeyframeProperty] = React.useState('opacity')
  const localSelection = React.useState('')
  const [target, setTarget] = elementSelection || localSelection
  const targets = source?.recipeId === 'graphic' || /\.svg$/i.test(source?.file) ? animationElements(source) : []
  const elementId = targets.some((item) => item.id === target) ? target : ''
  const properties = keyframeProperties(!elementId && source?.recipeId === 'graphic' ? source.graphic : null)
  const keyframeProperty = properties.includes(selectedProperty) ? selectedProperty : 'opacity'
  const rows = elementId ? Object.hasOwn(clip.elementKeyframes || {}, elementId) && clip.elementKeyframes[elementId] : clip.keyframes
  const keyframes = Array.isArray(rows) ? rows : []
  const elementAnimations = Object.entries(clip.elementKeyframes || {}).map(([elementId, rows]) => ({
    elementId, count: Array.isArray(rows) ? rows.length : 0,
  }))
  const localFrame = playhead - clip.startFrame
  const versions = sources.filter((item) => item.id !== source?.id && isPlayableSource(item) &&
    (!source?.originKey || item.originKey === source.originKey))
  const begin = () => {
    if (!locked) onBegin()
  }
  const edit = (operation) => {
    if (locked) {
      onMessage(tr('轨道「') + track.name + tr('」已锁定；先点轨道头解锁再修改片段。'))
      return
    }
    if (onScopedEdit) return onScopedEdit(operation)
    try { onApply(runCommand(clone(timeline), operation)) } catch (error) { onMessage(error.message) }
  }
  const updateClip = (patch) => edit({ op: 'update_clip', clipId: clip.id, patch })
  const moveLayer = (direction) => {
    if (locked) {
      onMessage(tr('轨道「') + track.name + tr('」已锁定；先点轨道头解锁再调整层级。'))
      return
    }
    try {
      onBegin()
      if (onScopedEdit) return onScopedEdit({ op: 'move_track_layer', trackId: track.id, direction })
      onApply(runCommand(clone(timeline), { op: 'move_track_layer', trackId: track.id, direction }))
      onMessage(direction > 0 ? tr('叠加轨已上移一层') : tr('叠加轨已下移一层'))
    } catch (error) { onMessage(error.message) }
  }
  const editTransform = (patch) => updateClip({ transform: patch })
  const appearance = clip.appearance || {}
  const crop = appearance.crop || [0, 0, 0, 0]
  const adjust = (patch) => updateClip({ appearance: { ...appearance, ...patch } })
  const parameterKeys = codeParameters(source?.graphic)
  const keySpecs = { ...THREE_KEYS, ...parameterKeys }
  const keyframeLabels = {
    opacity: tr('透明度'), 'transform.x': tr('位置 X'), 'transform.y': tr('位置 Y'),
    'transform.scale': tr('缩放'), 'transform.rotation': tr('旋转'),
    ...Object.fromEntries(Object.entries(keySpecs).map(([id, spec]) => [id, THREE_KEYS[id] ? tr(spec.label) : spec.label])),
  }
  const keyframeFallback = (property) => {
    if (elementId) return property === 'opacity' || property === 'transform.scale' ? 1 : 0
    if (property === 'opacity') return clip.opacity ?? 1
    if (property === 'transform.x') return transform.x
    if (property === 'transform.y') return transform.y
    if (property === 'transform.scale') return transform.scale
    if (property === 'model.progress') {
      const options = { ...source.graphic, ...clip.parameters }
      const duration = glbSummary(options.glb).animations?.[options.glbTake]?.duration
      const seconds = sourceFrameAt(clip, playhead) / timeline.fps
      return duration ? 100 * glbAnimationTime(options, duration, seconds) / duration : 0
    }
    if (parameterKeys[property]) {
      const name = parameterKeys[property].name
      return clip.parameters?.props?.[name] ?? source.graphic.props[name]
    }
    if (THREE_KEYS[property]) {
      const field = property.split('.')[1]
      return clip.parameters?.[field] ?? source.graphic[field] ?? THREE_KEYS[property].initial
    }
    return transform.rotation
  }
  const setKeyframes = (rows) => edit(elementId
    ? { op: 'set_element_keyframes', clipId: clip.id, elementId, keyframes: rows }
    : { op: 'set_keyframes', clipId: clip.id, keyframes: rows })
  const applyElementPreset = (preset) => {
    if (!elementId || !preset || locked || readOnly || localFrame < 0 || clip.durationFrames - localFrame < 3) return
    begin()
    edit({ op: 'apply_animation_preset', clipId: clip.id, elementId, preset, delayFrames: localFrame,
      durationFrames: Math.min(Math.max(2, Math.round(timeline.fps * .65)), clip.durationFrames - localFrame) })
  }
  const recordKeyframe = () => {
    if (localFrame < 0 || localFrame > clip.durationFrames) {
      onMessage(tr('播放头不在这个片段内，不能记录关键帧'))
      return
    }
    begin()
    const axes = hasMotionPath(keyframes) && isPosition({ property: keyframeProperty })
      ? ['transform.x', 'transform.y'] : [keyframeProperty]
    let next = keyframes
    for (const property of axes) {
      const value = OPS.clipKeyframeValue({ keyframes }, property, localFrame, keyframeFallback(property))
      const heading = property === 'transform.rotation' ? pathHeading(keyframes, localFrame) : 0
      next = putKeyframe(next, property, localFrame, value - heading)
    }
    setKeyframes(next)
  }
  const changeKeyframeValue = (row, raw) => {
    const number = Number(raw)
    if (!Number.isFinite(number)) return
    const value = row.property === 'opacity' ? clamp(number, 0, 1)
      : row.property === 'transform.scale' ? Math.max(0.01, number)
        : keySpecs[row.property] ? clamp(number, keySpecs[row.property].min, keySpecs[row.property].max)
        : number
    setKeyframes(keyframes.map((item) => item === row ? { ...item, value } : item))
  }
  const changeKeyframeEasing = (row, easing) => {
    begin()
    const linked = hasMotionPath(keyframes) && isPosition(row)
    setKeyframes(keyframes.map((item) => item === row || (linked && isPosition(item) && item.frame === row.frame)
      ? { ...item, easing, easingRange: undefined, springBasis: undefined } : item))
  }
  const removeKeyframe = (row) => {
    begin()
    const linked = hasMotionPath(keyframes) && isPosition(row)
    setKeyframes(keyframes.filter((item) => item.frame !== row.frame || (item.property !== row.property && !(linked && isPosition(item)))))
  }
  const clearKeyframes = () => {
    begin()
    setKeyframes([])
  }
  return (
    <div>
      <div className="wb-pill">{track.role === 'main' ? tr('主镜头轨') : tr('画面叠加轨 · 第 {level} 层', { level: overlayIndex + 1 })}</div>
      <div className="wb-pill">{sourceLabel(source) || clip.shotId}</div>
      <div className="wb-pill">{sourceTypeLabel(source)}</div>
      {onFrameRef && <button className="wb-btn" type="button" aria-haspopup="dialog" onClick={onFrameRef}>{tr('复制帧锚点')}</button>}
      {onOpenSequence && source?.recipeId === 'sequence' &&
        <button type="button" className="wb-btn primary" onClick={() => onOpenSequence(source, clip)}>{tr('编辑子序列')}</button>}
      {locked ? <div className="wb-pill lock">{tr('🔒 轨道已锁定，编辑命令会拒绝修改')}</div> : null}
      {source?.recipeId === 'graphic' && <GraphicInspector key={clip.id} source={source} clip={clip} sources={timeline.shots}
        disabled={readOnly || locked} begin={begin} update={updateClip} fps={timeline.fps} onSeek={onSeek} playhead={playhead}
        updateSource={onScopedEdit ? null : onCommand} codePreview={codePreview}
        uses={source.graphic.preset === 'code' ? [...timeline.tracks, ...timeline.shots.flatMap((s) => s.sequence?.tracks || [])]
          .reduce((n, track) => n + track.clips.filter((c) => c.shotId === source.id).length, 0) : 0} />}
      {!onScopedEdit && <StylePicker label={tr('片段风格')} assignment={clip} inherited={clip.sceneId ? tr('继承场景风格') : tr('继承整片风格')}
        resolved={styleResolver.clip(clip).resolvedStyle} disabled={readOnly || locked}
        onChange={(styleSlug) => onCommand({ op: 'set_clip_style', clipId: clip.id, styleSlug, replace: true })} />}
      {onCreateScene && !clip.sceneId && !locked && !readOnly ? (
        <button type="button" className="wb-btn" onClick={() => onCreateScene(clip, source)}>{tr('为片段创建场景')}</button>
      ) : null}
      {transitionTargets.map(({ transition, to }) => (
        <TransitionInspector key={transition ? JSON.stringify(transition) : clip.id + ':' + to.id}
          transition={transition} from={clip} to={to} fromSource={source}
          toSource={sources.find((item) => item.id === to.shotId)} fps={timeline.fps}
          disabled={readOnly || locked} onCommand={onCommand} />
      ))}
      {clip.groupId ? <div className="wb-pill">{tr('组 ·')} {clip.groupId.slice(-8)}</div> : null}
      {boundStart || boundEnd ? <div className="wb-pill lock">{tr('🔒 卡点绑定边界')}</div> : null}
      {elementAnimations.length ? <div className="wb-pill" title={elementAnimations.map((row) => row.elementId + ' · ' + row.count + tr(' 关键帧')).join('\n')}>
        {tr('元素动画 ·')} {elementAnimations.length} {tr('个元素')}
      </div> : null}
      <div className="wb-field"><label>{tr('素材版本')}</label><div>{source?.id || clip.shotId}{source?.versionAt ? ' · ' + new Date(source.versionAt).toLocaleString() : ''}</div></div>
      <div className="wb-field"><label>{tr('时间轴起点（帧）')}</label><div>{clip.startFrame}</div></div>
      <div className="wb-field">
        <label>{tr('片段长度（帧）')}{sourceLimited ? tr('，源素材最多 ') + maxDuration : OPS.isStaticSource(source) ? tr('，图片可自由拉长') : tr('，可按剪辑拉长')}</label>
        <input type="number" min={MIN_DURATION} max={sourceLimited ? maxDuration : undefined} value={clip.durationFrames}
          disabled={locked} onFocus={begin}
          onChange={(event) => updateClip({ durationFrames: Math.max(MIN_DURATION, Number(event.target.value)) })} />
      </div>
      <div className="wb-field"><label>{tr('裁入点（源帧）')}</label><div>{clip.inOffset}</div></div>
      <div className="wb-field">
        <label>{tr('透明度')} {Math.round((clip.opacity ?? 1) * 100)}%</label>
        <input type="range" min={0} max={100} value={Math.round((clip.opacity ?? 1) * 100)}
          disabled={locked} onPointerDown={begin}
          onChange={(event) => updateClip({ opacity: Number(event.target.value) / 100 })} />
      </div>
      <div className="wb-field"><label>{tr('位置 X / Y')}</label><div className="row">
        <input type="number" step="1" value={Math.round(transform.x)} disabled={locked} onFocus={begin}
          onChange={(event) => editTransform({ x: Number(event.target.value) })} />
        <input type="number" step="1" value={Math.round(transform.y)} disabled={locked} onFocus={begin}
          onChange={(event) => editTransform({ y: Number(event.target.value) })} />
      </div></div>
      <div className="wb-field"><label>{tr('缩放 / 旋转')}</label><div className="row">
        <input type="number" min="0.01" step="0.01" value={transform.scale} disabled={locked} onFocus={begin}
          onChange={(event) => editTransform({ scale: Math.max(0.01, Number(event.target.value) || 1) })} />
        <input type="number" step="1" value={transform.rotation} disabled={locked} onFocus={begin}
          onChange={(event) => editTransform({ rotation: Number(event.target.value) || 0 })} />
      </div></div>
      <div className="wb-field"><label>{tr('适配')}</label>
        <select value={transform.fit} disabled={locked} onFocus={begin} onChange={(event) => editTransform({ fit: event.target.value })}>
          <option value="contain">{tr('完整显示（contain）')}</option>
          <option value="cover">{tr('填满裁切（cover）')}</option>
          <option value="fill">{tr('拉伸（fill）')}</option>
        </select>
      </div>
      {recipeOf(source) === 'video' && <div className="wb-field"><label>{tr('播放速度')}</label>
        <select value={clip.speed || 1} disabled={locked} onFocus={begin}
          onChange={(event) => updateClip({ speed: Number(event.target.value) })}>
          {[0.5, 1, 1.5, 2, 3, 4].map((speed) => <option value={speed} key={speed}>{speed}×</option>)}
        </select>
      </div>}
      <details className="wb-field">
        <summary>{tr('裁剪、蒙版与混合')}</summary>
        <label>{tr('裁剪百分比 · 上 / 右 / 下 / 左')}</label>
        <div className="row">
          {crop.map((n, i) => <input key={i} type="number" min="0" max={99 - crop[(i + 2) % 4]}
            aria-label={tr('裁剪' + '上右下左'[i])} value={n} onFocus={begin} disabled={locked}
            onChange={(e) => adjust({ crop: crop.map((v, k) => k === i ? Number(e.target.value) : v) })} />)}
        </div>
        <label>{tr('蒙版')}</label>
        <select disabled={locked} value={appearance.mask || 'none'} onFocus={begin} onChange={(e) => adjust({ mask: e.target.value })}>
          <option value="none">{tr('无')}</option><option value="circle">{tr('圆形')}</option><option value="ellipse">{tr('椭圆')}</option><option value="rounded">{tr('圆角')}</option>
        </select>
        <label>{tr('画面效果')}</label>
        <select disabled={locked} value={appearance.effect || 'none'} onFocus={begin} onChange={(e) => adjust({ effect: e.target.value })}>
          <option value="none">{tr('原色')}</option><option value="grayscale">{tr('黑白')}</option><option value="sepia">{tr('怀旧')}</option>
          <option value="blur">{tr('模糊')}</option><option value="contrast">{tr('高对比')}</option><option value="saturate">{tr('鲜艳')}</option>
        </select>
        {!isMain && <><label>{tr('混合模式')}</label>
          <select disabled={locked} value={appearance.blendMode || 'normal'} onFocus={begin} onChange={(e) => adjust({ blendMode: e.target.value })}>
            <option value="normal">{tr('正常')}</option><option value="multiply">{tr('正片叠底')}</option><option value="screen">{tr('滤色')}</option>
            <option value="overlay">{tr('叠加')}</option><option value="lighten">{tr('变亮')}</option><option value="darken">{tr('变暗')}</option><option value="difference">{tr('差值')}</option>
          </select></>}
      </details>
      <details className="wb-field" aria-label={tr('调色')}>
        <summary>{tr('调色')}{appearance.grade ? tr(' · 已调整') : ''}</summary>
        {Object.entries(gradeControls).map(([key, { name, min, max, neutral, unit }]) => {
          const value = appearance.grade?.[key] ?? neutral
          return <label key={key} style={{ display: 'block', marginBlock: 8 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              {tr(name)}<output style={{ fontVariantNumeric: 'tabular-nums' }}>{value}{unit}</output>
            </span>
            <input type="range" aria-label={tr('调色{name}', { name: tr(name) })} min={min} max={max} step={1} disabled={locked}
              value={value} onPointerDown={begin} onKeyDown={begin}
              onChange={(event) => adjust({ grade: { ...appearance.grade, [key]: Number(event.target.value) } })} />
          </label>
        })}
        <button className="wb-btn" type="button" disabled={locked || !appearance.grade}
          onClick={() => { begin(); adjust({ grade: {} }) }}>{tr('重置调色')}</button>
      </details>
      <div className="wb-field wb-keyframe-editor">
        <label>{tr('关键帧 · 片段内第 {frame} 帧', { frame: localFrame })}</label>
        {targets.length > 0 && <select aria-label={tr('关键帧目标')} value={elementId} onChange={(e) => setTarget(e.target.value)}>
          <option value="">{tr('整个片段')}{clip.keyframes?.length ? ' · ◆' + clip.keyframes.length : ''}</option>
          {targets.map((element) => <option key={element.id} value={element.id}>
            {(element.label && element.label !== element.id ? element.label + ' · ' : '') + element.id}
            {clip.elementKeyframes?.[element.id]?.length ? ' · ◆' + clip.elementKeyframes[element.id].length : ''}
          </option>)}
        </select>}
        {targets.length > 1 && <ElementStagger key={clip.id + ':' + clip.shotId} targets={targets} clip={clip}
          frame={localFrame} fps={timeline.fps} disabled={locked || readOnly} submit={(op) => { begin(); edit(op) }} />}
        {elementId && <select aria-label={tr('元素动画预设')} value="" disabled={locked || readOnly || localFrame < 0 || clip.durationFrames - localFrame < 3}
          onChange={(e) => applyElementPreset(e.target.value)}>
          <option value="">{keyframes.length ? tr('用预设替换此元素动画…') : tr('从当前帧添加元素动画…')}</option>
          <option value="fade_in">{tr('淡入')}</option><option value="rise_in">{tr('向上浮现')}</option>
          <option value="slide_in_left">{tr('从左滑入')}</option><option value="slide_in_right">{tr('从右滑入')}</option>
          <option value="pop_in">{tr('弹出')}</option><option value="pulse">{tr('脉冲')}</option><option value="highlight">{tr('强调')}</option>
        </select>}
        <div className="row">
          <select aria-label={tr('关键帧属性')} value={keyframeProperty} onChange={(event) => setKeyframeProperty(event.target.value)} disabled={locked || readOnly}>
            {properties.map((property) => (
              <option key={property} value={property}>{keyframeLabels[property] || property}</option>
            ))}
          </select>
          <button type="button" className="wb-btn" disabled={locked || readOnly || localFrame < 0 || localFrame > clip.durationFrames}
            onClick={recordKeyframe}>{tr('记录')}</button>
        </div>
        {pathPreview && <button type="button" className="wb-btn wb-path-toggle" style={{ marginTop: 7, width: '100%' }}
          disabled={locked || readOnly || clip.durationFrames < 2} onClick={() => { pathPreview.pause(); setPathOpen(true) }}>
          {hasMotionPath(keyframes) ? tr('编辑空间路径') : tr('绘制空间路径')}
        </button>}
        {pathOpen && pathPreview && <PathEditor key={clip.id + ':' + elementId} timeline={timeline} clip={clip} rows={keyframes}
          elementId={elementId} disabled={locked || readOnly} preview={pathPreview} initial={localFrame}
          offset={{ x: keyframeFallback('transform.x'), y: keyframeFallback('transform.y') }}
          submit={(operation) => { begin(); edit(operation) }} close={() => setPathOpen(false)} />}
        {keyframes.length ? (
          <div className="wb-keyframe-list">
            <KeyframeRuler key={JSON.stringify([clip.id, elementId])} rows={keyframes} labels={keyframeLabels}
              duration={clip.durationFrames} frame={localFrame} disabled={locked || readOnly}
              effects={onScopedEdit ? [] : (timeline.audio || []).filter((v) => v.role === 'sfx' &&
                !resolution.sfxIds.has(v.id) && resolution.musicCueId !== v.id && !timeline.subtitles?.some((s) => s.audioCueId === v.id))}
              move={(operation, cueId) => {
                const cmd = { op:'shift_keyframes', clipId:clip.id, ...(elementId ? { elementId } : {}), ...operation }
                if (!cueId) { begin(); edit(cmd); return }
                const commands = COMMANDS.withSoundShift(timeline, cmd, cueId)
                const result = COMMANDS.applyTimelineCommands(timeline, commands)
                begin()
                LIVE_COMMAND_JOURNAL?.push(...commands)
                onApply(result.timeline)
              }}
              seek={(f) => onSeek?.(clip.startFrame + f)} />
            {keyframes.map((row) => (
              <React.Fragment key={row.property + '@' + row.frame}>
                <div className="wb-keyframe-row">
                  <span>{keyframeLabels[row.property] || row.property} @ {row.frame}</span>
                  <input className="value" type="number" min={row.property === 'opacity' ? 0 : row.property === 'transform.scale' ? 0.01 : keySpecs[row.property]?.min}
                    max={row.property === 'opacity' ? 1 : keySpecs[row.property]?.max}
                    step={row.property === 'opacity' || row.property === 'transform.scale' ? 0.01 : keySpecs[row.property]?.step ?? 1}
                    value={row.value} disabled={locked || readOnly} onFocus={begin}
                    onChange={(event) => changeKeyframeValue(row, event.target.value)} aria-label={tr('关键帧值')} />
                  <EasingSelect label={tr('关键帧缓动')} value={row.easing || 'linear'} disabled={locked || readOnly}
                    change={(easing) => changeKeyframeEasing(row, easing)} />
                  <button type="button" className="wb-btn danger" disabled={locked || readOnly}
                    onClick={() => removeKeyframe(row)} aria-label={tr('删除关键帧')}>×</button>
                </div>
                <CurveEditor value={row.easing} range={row.easingRange} disabled={locked || readOnly}
                  change={(easing) => changeKeyframeEasing(row, easing)} />
              </React.Fragment>
            ))}
            <button type="button" className="wb-btn" disabled={locked || readOnly} onClick={clearKeyframes}>
              {elementId ? tr('清除此元素的关键帧') : tr('清除全部关键帧')}</button>
          </div>
        ) : <div className="wb-mini">{tr('还没有关键帧。移动播放头到片段内，选择属性后点“记录”。')}</div>}
        <div className="wb-mini">{elementId && source?.graphic?.model === 'glb' ? tr('沿节点局部轴移动。位移以模型中心平面上的工程像素换算，旋转绕局部 Z 轴。') :
          elementId ? tr('只修改本片段内的选中元素。位置单位为素材像素。') :
          tr('有关键帧的属性由关键帧值控制，基础透明度/变换只作为无关键帧时的值。')}</div>
      </div>
      <div className="wb-field">
        <label>{tr('换成本素材的新版本')}</label>
        <select value={replaceId} onChange={(event) => setReplaceId(event.target.value)} disabled={!versions.length || locked}>
          <option value="">{versions.length ? tr('选择另一版本…') : tr('没有同源的其他版本')}</option>
          {versions.map((item) => <option key={item.id} value={item.id}>
            {sourceLabel(item)} · {item.versionAt ? new Date(item.versionAt).toLocaleString() : item.id}
          </option>)}
        </select>
        <button type="button" className="wb-btn" disabled={!replaceId || locked} onClick={() => onReplace?.(clip.id, replaceId)}
          style={{ marginTop: 5 }}>{tr('替换片段素材')}</button>
      </div>
      <div className="wb-field"><label>{tr('播放头')}</label><div>{playhead}{tr('（片段内')} {playhead - clip.startFrame}）</div></div>
      {!isMain ? (
        <div className="wb-field"><label>{tr('叠加图层顺序')}</label><div className="row">
          <button type="button" className="wb-btn" disabled={!canLayerUp || locked} onClick={() => moveLayer(1)}>{tr('上移一层')}</button>
          <button type="button" className="wb-btn" disabled={!canLayerDown || locked} onClick={() => moveLayer(-1)}>{tr('下移一层')}</button>
        </div></div>
      ) : null}
      <div className="wb-hint">{tr('主轨变长会自动顺延后续片段；叠加片段撞到同轨已有画面时会自动换到空叠加轨，必要时新建一条。同一素材可以多次上轨，每段独立保存时长、裁入点、透明度、变换和关键帧。分组只影响选择、整体删除和纯叠加轨整体平移，不锁定单段裁剪。')}</div>
      <div className="row" style={{ display: 'flex', gap: 6 }}>
        <button className="wb-btn" onClick={onSplit} disabled={locked || playhead <= clip.startFrame || playhead >= clip.startFrame + clip.durationFrames}>{tr('分割')}</button>
        <button className="wb-btn danger" onClick={onRemove} disabled={locked}>{clip.groupId ? tr('删除分组') : tr('删除片段')}</button>
      </div>
    </div>
  )
}

function CueInspector({ timeline, cue, resolution, onBegin, onApply, onMessage }) {
  const fps = fpsOf(timeline)
  const bound = resolution.sfxIds.has(cue.id) || resolution.musicCueId === cue.id
  const edit = (patch) => {
    try { onApply(editCue(clone(timeline), cue.id, patch)) } catch (error) { onMessage(error.message) }
  }
  return (
    <div>
      <div className="wb-pill">{cue.role === 'voice' ? tr('旁白') : cue.role === 'bgm' ? tr('配乐') : tr('音效')}</div>
      <div className="wb-pill" title={cue.file}>{cue.file}</div>
      {bound ? <div className="wb-pill lock">🔒 {resolution.musicCueId === cue.id ? tr('卡点音乐') : tr('卡点音效')}{tr('：位置绑定')}</div> : null}
      <div className="wb-field"><label>{tr('起始帧')}</label><input type="number" min={0} max={durationOf(timeline) - 1} value={cue.from} disabled={bound}
        onFocus={onBegin} onChange={(event) => edit({ from: Number(event.target.value) })} /></div>
      <div className="wb-field"><label>{tr('时长（帧）')}</label><input type="number" min={1} value={cue.durationInFrames} disabled={bound}
        onFocus={onBegin} onChange={(event) => edit({ durationInFrames: Number(event.target.value) })} /></div>
      <div className="wb-field"><label>{tr('裁入（秒）')}</label><input type="number" min={0} step="0.01" value={Number(cue.trimStart) || 0} disabled={bound}
        onFocus={onBegin} onChange={(event) => edit({ trimStart: Math.max(0, Number(event.target.value)) })} /></div>
      <div className="wb-field"><label>{tr('音量')} {Number(cue.gainDb || 0).toFixed(1)} dB</label>
        <input type="range" min={-40} max={12} step={0.5} value={Number(cue.gainDb) || 0} onPointerDown={onBegin}
          onChange={(event) => edit({ gainDb: Number(event.target.value) })} /></div>
      <div className="wb-field"><label>{tr('淡入 / 淡出（帧）')}</label><div className="row">
        <input type="number" min={0} value={cue.fadeIn || 0} onFocus={onBegin} onChange={(event) => edit({ fadeIn: Number(event.target.value) })} />
        <input type="number" min={0} value={cue.fadeOut || 0} onFocus={onBegin} onChange={(event) => edit({ fadeOut: Number(event.target.value) })} />
      </div></div>
      <div className="wb-field"><label><input type="checkbox" checked={cue.duck === true} onChange={(event) => edit({ duck: event.target.checked })} /> {tr('旁白避让（仅配乐）')}</label></div>
      <div className="wb-hint">{tr('旁白避让与淡入淡出沿用原语义。音效的落点若被卡点绑定，先调整绑定再移动；音量始终可调。')}</div>
    </div>
  )
}

function CaptionInspector({ timeline, caption, onBegin, onApply, onMessage, onRemove, onFrameRef }) {
  const style = caption.style || {}
  const [draft, setDraft] = React.useState(caption.text || '')
  React.useEffect(() => { setDraft(caption.text || '') }, [caption.id, caption.text])
  const edit = (patch) => {
    try { onApply(runCommand(clone(timeline), { op: 'update_caption', subtitleId: caption.id, patch })) } catch (error) { onMessage(error.message) }
  }
  const editStyle = (patch) => edit({ style: patch })
  const commitText = () => {
    const value = String(draft || '').trim()
    if (!value) { onMessage(tr('字幕文字不能为空')); setDraft(caption.text || ''); return }
    if (value !== caption.text) edit({ text: value })
  }
  return (
    <div>
      <div className="wb-pill">{tr('字幕')}</div>
      <button className="wb-btn" type="button" aria-haspopup="dialog" onClick={onFrameRef}>{tr('复制帧锚点')}</button>
      {caption.audioCueId ? <div className="wb-pill" title={caption.audioCueId}>🔗 {caption.audioCueId}</div> : null}
      {caption.wordTimingSource ? <div className="wb-pill">{caption.wordTimingSource === 'provider' ? tr('词级时间戳') : tr('按字估算')}</div> : null}
      <div className="wb-field"><label>{tr('文字')}</label><textarea value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={commitText} /></div>
      <div className="wb-field"><label>{tr('起始帧 / 结束帧')}</label><div className="row">
        <input type="number" min={0} max={durationOf(timeline) - 1} value={caption.startFrame} onFocus={onBegin}
          onChange={(event) => edit({ startFrame: Number(event.target.value) })} />
        <input type="number" min={1} max={durationOf(timeline)} value={caption.endFrame} onFocus={onBegin}
          onChange={(event) => edit({ endFrame: Number(event.target.value) })} />
      </div></div>
      <div className="wb-field"><label>{tr('字号 / 底部距离')}</label><div className="row">
        <input type="number" min={12} max={160} value={style.fontSize} onFocus={onBegin}
          onChange={(event) => editStyle({ fontSize: Number(event.target.value) })} />
        <input type="number" min={0} value={style.bottom} onFocus={onBegin}
          onChange={(event) => editStyle({ bottom: Number(event.target.value) })} />
      </div></div>
      <div className="wb-field"><label>{tr('文字 / 高亮颜色')}</label><div className="row">
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(style.color || '') ? style.color : '#ffffff'} onFocus={onBegin}
          onChange={(event) => editStyle({ color: event.target.value })} />
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(style.highlightColor || '') ? style.highlightColor : '#ffd66b'} onFocus={onBegin}
          onChange={(event) => editStyle({ highlightColor: event.target.value })} />
      </div></div>
      <div className="wb-field"><label>{tr('对齐')}</label><select value={style.align} onFocus={onBegin}
        onChange={(event) => editStyle({ align: event.target.value })}>
        <option value="left">{tr('左对齐')}</option><option value="center">{tr('居中')}</option><option value="right">{tr('右对齐')}</option>
      </select></div>
      <div className="wb-field"><label>{tr('最大宽度')}</label><input type="number" min={120} max={4096} value={style.maxWidth} onFocus={onBegin}
        onChange={(event) => editStyle({ maxWidth: Number(event.target.value) })} /></div>
      <div className="wb-hint">{tr('拖动字幕块调整时间，拖两端裁剪。词级高亮由 words 时间戳驱动；没有 provider 时间戳时保留按字估算标记，方便后续人工校正。')}</div>
      <button className="wb-btn danger" onClick={onRemove}>{tr('删除字幕')}</button>
    </div>
  )
}

function JobCard({ job, currentRevision, dirty, onCancel, retry }) {
  const terminal = ['done', 'failed', 'error', 'canceled', 'cancelled', 'interrupted'].includes(job.status)
  const done = job.status === 'done'
  const percent = Math.round((Number(job.progress) || 0) * 100)
  const stale = job.timelineRevision && currentRevision && job.timelineRevision !== currentRevision
  const jianying = job.kind === 'jianying'
  return (
    <div className="wb-job">
      <div><strong>{jianying ? tr('剪映草稿') : job.kind === 'pilot' ? tr('样片') : job.kind === 'still' ? tr('静帧') : tr('整片')}</strong> · {job.status === 'interrupted' ? tr('已中断') : job.status}{job.phase && job.phase !== job.status ? ' · ' + job.phase : ''} {job.id ? <span style={{ opacity: .5 }}>{job.id.slice(-8)}</span> : null}</div>
      {!terminal ? <div className="wb-progress"><div style={{ width: percent + '%' }} /></div> : null}
      {job.message ? <div>{job.message}</div> : null}
      {job.timelineRevision ? <div className={stale ? 'stale' : ''}>{stale ? tr('结果对应旧版本 ') : tr('版本 ')}{job.timelineRevision}{stale ? tr('（已保存版本 {revision}）', { revision: currentRevision }) : ''}</div> : null}
      {dirty && job.timelineRevision && job.timelineRevision === currentRevision ? <div className="stale">{tr('当前草稿在提交后又改过；这个结果对应上次保存的版本。')}</div> : null}
      {job.error ? <div className="wb-error">{job.error}</div> : null}
      {job.historyWarning && <div className="wb-error">{job.historyWarning}</div>}
      {!terminal && job.cancelHere === false ? <div className="wb-mini">{tr('在其他窗口导出中，取消请回到发起窗口。')}</div> : null}
      {job.status === 'interrupted' && job.kind === 'film' && retry && !dirty && !stale && job.timelineRevision === currentRevision
        ? <button className="wb-btn" onClick={() => retry()}>{tr('按当前设置重新导出')}</button> : null}
      {!terminal && job.cancelHere !== false && onCancel ? <button className="wb-btn" onClick={onCancel}>{tr('取消')}</button> : null}
      {done && job.frameReuse && <div className="wb-mini">{tr('重绘')} {job.frameReuse.rendered} {tr('帧 · 复用')} {job.frameReuse.reused} {tr('帧无损画面')}</div>}
      {done && job.evidenceUrl && <a className="wb-btn" target="_blank" rel="noreferrer" href={job.evidenceUrl}>{tr('成片抽帧 ·')} {job.evidence.frames.length}</a>}
      {done && job.evidence && <div className="wb-mini">{tr('成片共')} {job.evidence.info.frames} {tr('帧 ·')} {job.evidence.failures.length} {tr('项偏差 ·')} {job.evidence.pending.length} {tr('项待复核')}</div>}
      {done && job.outputUrl ? <a className="wb-btn primary wb-open-film" href={job.outputUrl} target="_blank" rel="noreferrer">{tr('打开成片')}</a> : null}
      {done && !job.outputUrl && job.output ? <div className="wb-output-path">{jianying ? tr('草稿目录：') : tr('成片文件：')}{job.output}</div> : null}
      {done && jianying ? <div className="wb-mini">{tr('按导出目录中的 README 安装草稿，再从剪映的「本地草稿」打开。')}</div> : null}
      {done && job.kind === 'pilot' ? <div className="wb-mini">{tr('样片作为历史成片保留，不写回画布。')}</div> : null}
      {done && job.kind === 'film' ? <div className="wb-mini">{tr('导出不会增删或改写画布节点。')}</div> : null}
    </div>
  )
}

function TransportControls({ fps, total, loop, setLoop, seek, togglePlay, previewReady, previewInputs, playing, previewQuality, choosePreviewQuality }) {
  const playheadStore = usePlayheadStore()
  const playhead = useUiPlayhead()
  return (
    <div className="wb-transport">
      <button className="wb-btn" onClick={() => seek(0)} title={tr('到开头')}>⏮</button>
      <button className="wb-btn" onClick={() => seek(playheadStore.getFrame() - 1)} title={tr('上一帧 ←')}>◀|</button>
      <button className="wb-btn" onClick={togglePlay} title={tr('播放/暂停 Space')} disabled={!previewReady || !previewInputs}>{playing ? '⏸' : '▶'}</button>
      <button className="wb-btn" onClick={() => seek(playheadStore.getFrame() + 1)} title={tr('下一帧 →')}>|▶</button>
      <span className="tc">{timecode(playhead, fps)}</span>
      <span style={{ opacity: .55 }}>/ {timecode(total - 1, fps)}</span>
      <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}><input type="checkbox" checked={loop} onChange={(event) => setLoop(event.target.checked)} /> {tr('循环')}</label>
      <span className="wb-spacer" />
      <select className="wb-btn" aria-label={tr('动效预览画质')} value={previewQuality} disabled={playing}
        onChange={(event) => choosePreviewQuality(event.target.value)} title={tr('调整加速预览分辨率和支持降画质的场景，不影响正式导出')}>
        <option value="full">{tr('动效预览：标准')}</option>
        <option value="low">{tr('动效预览：低画质')}</option>
      </select>
      <span className="wb-mini">{tr('帧 {frame}', { frame: playhead })}</span>
    </div>
  )
}

const SourceCard = React.memo(function SourceCard({ source, fps, latest, usage, referenceTargets, timelineStyleSlug, readOnly, onAdd, onStyle, onReference, onDelete, deleting, styleBusy }) {
  React.useContext(WorkbenchLanguage)
  const type = recipeOf(source)
  const monitor = React.useContext(SourceMonitorContext)
  const playable = isPlayableSource(source)
  const [referenceTarget, setReferenceTarget] = React.useState('')
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const selectedReference = referenceTarget || referenceTargets[0]?.id || ''
  const usedByClips = usage.usedByClips
  const referencedByClips = usage.referencedByClips
  const referencedBySources = usage.referencedBySources
  const deleteBlocked = usedByClips > 0 || referencedByClips > 0 || referencedBySources > 0
  const deleteTitle = usedByClips
    ? tr('仍在时间轴中使用（') + usedByClips + tr(' 个片段），先删除或替换片段')
    : referencedByClips
      ? tr('仍是 ') + referencedByClips + tr(' 个镜头的动效参考，先更换参考')
      : referencedBySources
        ? tr('仍被 ') + referencedBySources + tr(' 个其它素材引用，先移除引用')
        : tr('从剪辑素材中删除；画布原件不受影响')
  const isCurrentStyle = source.styleSlug && timelineStyleSlug === source.styleSlug
  const style = type === 'mgstyle' && builtinMotionStyles.find((item) => item.slug === source.styleSlug)
  const isLatest = latest.has(source.id)
  const versionCount = usage.versionCount
  const versionTime = source.versionAt ? new Date(source.versionAt) : null
  const versionLabel = versionTime && !Number.isNaN(versionTime.getTime()) ? versionTime.toLocaleString() : source.id
  const preview = source.previewUrl || ''
  const thumbnail = style?.preview ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(style.preview) : preview
  const detailText = type === 'shotcard'
    ? [
        tr('卡片 ID：') + (source.cardId || '—'),
        tr('样式 ID：') + (source.styleKey || '—'),
        source.summary ? tr('用途：') + source.summary : '',
        source.use ? tr('建议：') + source.use : '',
      ].filter(Boolean).join('\n')
    : type === 'mgstyle'
      ? JSON.stringify({
          slug: source.styleSlug || '',
          name: source.styleName || sourceLabel(source),
          palette: source.style?.palette || null,
          fonts: source.style?.fonts || null,
          description: source.style?.description || source.style?.oneLiner || source.style?.summary || tr(style?.oneLiner) || '',
        }, null, 2)
      : ''

  return (
    <article className={'wb-source' + (isCurrentStyle ? ' current' : '')}>
      <a className="wb-source-preview" href={preview || undefined} target="_blank" rel="noreferrer" title={tr('打开素材预览')} onClick={(event) => { if (!preview) event.preventDefault() }}>
        {thumbnail ? <img src={thumbnail} alt={sourceLabel(source) + tr(' 预览')} loading="lazy" decoding="async" draggable={false} /> : null}
        {!thumbnail && (type === 'graphic'
          ? <GraphicThumbnail source={source} fps={fps} />
          : <span className="placeholder">{sourceTypeLabel(source)}</span>)}
        <span className="wb-source-kind">{sourceTypeLabel(source)}</span>
        {isLatest && versionCount > 1 ? <span className="wb-source-new">NEW</span> : null}
        <span className="wb-source-duration">{sourceDurationLabel(source, fps)}</span>
      </a>
      <div className="wb-source-body">
        <div className="wb-source-name" title={sourceLabel(source)}>{sourceLabel(source)}</div>
        <div className="wb-source-meta">{sourceTypeLabel(source)}{source.width && source.height ? ' · ' + source.width + '×' + source.height : ''}</div>
        <div className="wb-source-tags">
          {!playable ? <span className="wb-source-tag">{tr('仅参考')}</span> : null}
          {!isLatest ? <span className="wb-source-tag old">{tr('旧版')}</span> : null}
          {isCurrentStyle ? <span className="wb-source-tag new">{tr('整片风格')}</span> : null}
          {usedByClips ? <span className="wb-source-tag">{tr('时间轴')} {clipCount(usedByClips)}</span> : null}
          {referencedByClips ? <span className="wb-source-tag">{tr('参考')} {clipCount(referencedByClips)}</span> : null}
        </div>

        {playable ? (
          <div className="wb-source-actions">
            <button type="button" className="wb-btn primary" onClick={() => onAdd(source, 'main')}
              title={tr('添加到当前播放头，作为主轨画面')}>{tr('＋ 主轨')}</button>
            <button type="button" className="wb-btn" onClick={() => onAdd(source, 'overlay')}
              title={tr('叠加到当前播放头')}>{tr('＋ 叠加')}</button>
            <button type="button" className="wb-btn" onClick={() => onAdd(source, 'main', 'overwrite')}
              title={tr('覆盖当前播放头之后的主轨内容，不移动后续片段')}>{tr('覆盖')}</button>
            {['video', 'image'].includes(type) && source.file && <button className="wb-btn" type="button" onClick={() => monitor(source)}>{tr('试播')}</button>}
            {type === 'sequence' && <button className="wb-btn" type="button" onClick={() => monitor(source)}>{tr('编辑')}</button>}
          </div>
        ) : null}
        {confirmDelete && !deleteBlocked ? (
          <div className="wb-source-confirm" role="alert">
            <span>{tr('从剪辑素材中删除「')}{sourceLabel(source)}{tr('」？画布原件不会改动。')}</span>
            <button type="button" className="wb-btn danger" disabled={deleting}
              aria-label={tr('确认删除素材 ') + sourceLabel(source)}
              onClick={async () => {
                const removed = await onDelete(source)
                if (!removed) setConfirmDelete(false)
              }}>{deleting ? tr('删除中…') : tr('确认删除')}</button>
            <button type="button" className="wb-btn" disabled={deleting} onClick={() => setConfirmDelete(false)}>{tr('取消')}</button>
          </div>
        ) : null}

        <details className="wb-source-more">
          <summary>{type === 'shotcard' ? tr('镜头参考与配方') : type === 'mgstyle' ? tr('创作风格与应用') : tr('素材详情')}</summary>
          {type === 'shotcard' ? <>
            {preview ? <a className="preview-link" href={preview} target="_blank" rel="noreferrer">{tr('打开镜头卡预览')}</a> : null}
            <pre>{detailText}</pre>
            {referenceTargets.length ? (
              <>
                <select aria-label={tr('镜头参考目标')} value={selectedReference} onChange={(event) => setReferenceTarget(event.target.value)}>
                  {referenceTargets.map((target) => <option key={target.id} value={target.id}>{target.label}</option>)}
                </select>
                <div className="row">
                  <button type="button" className="wb-btn primary" disabled={readOnly || !selectedReference} onClick={() => onReference(source, selectedReference)}>
                    {tr('设为该镜头动效参考')}
                  </button>
                </div>
              </>
            ) : <div>{tr('先在主轨放一个画面片段，再把镜头卡设为它的动效参考。')}</div>}
            {source.recipe ? <><div>{tr('配方')}</div><pre>{String(source.recipe)}</pre></> : null}
            {source.demoSource ? <><div>{tr('示例源码')}</div><pre>{String(source.demoSource)}</pre></> : null}
          </> : type === 'mgstyle' ? <>
            <div className="row">
              <button type="button" className="wb-btn primary" disabled={readOnly || styleBusy || isCurrentStyle} onClick={() => onStyle(source)}>
                {isCurrentStyle ? tr('已是整片风格') : styleBusy ? tr('设置中…') : tr('设为整片风格')}
              </button>
            </div>
            {style?.projectHint && <p>{style.projectHint}</p>}
            {preview ? <a className="preview-link" href={preview} target="_blank" rel="noreferrer">{tr('打开风格卡预览')}</a> : null}
            <pre>{detailText}</pre>
          </> : <>
            <div>{tr('素材 ID：')}{source.id}</div>
            {source.file ? <div>{tr('工程文件')}　{type === 'scene' ? '' : 'assets/'}{source.file}</div> : null}
            {source.generator && <div>{tr('动画源码')}　{source.generator.entry}{source.generator.scene ? ' · ' + source.generator.scene : ''}</div>}
          </>}
          <div>{tr('导入版本：')}{versionLabel}</div>
          <div className="wb-source-manage">
            <button type="button" className="wb-btn" disabled={readOnly || deleteBlocked || deleting}
              title={deleteTitle} aria-label={tr('删除素材 ') + sourceLabel(source)}
              onClick={() => setConfirmDelete(true)}>{deleting ? tr('删除中…') : tr('从工程删除素材')}</button>
          </div>
        </details>
      </div>
    </article>
  )
})

function LibraryPlayhead({ fps }) {
  const playhead = useUiPlayhead()
  return <><span>{tr('播放头')}</span><strong>{timecode(playhead, fps)}</strong></>
}

const SourceLibrary = React.memo(function SourceLibrary({ arrange, open, onClose, sources, fps, latest, usageById, referenceTargets, timelineStyleSlug,
  readOnly, onAdd, onStyle, onReference, onDelete, deletingSourceId, styleBusy, onPickCanvas, onImportVideo, importingVideo }) {
  const locale = React.useContext(WorkbenchLanguage)
  const [query, setQuery] = React.useState('')
  const [category, setCategory] = React.useState('all')
  const videoInput = React.useRef(null)
  const needle = query.normalize('NFKC').trim().toLowerCase()
  const matches = React.useMemo(() => {
    if (!needle) return sources
    const terms = needle.split(/\s+/)
    return sources.filter((source) => {
      const text = [sourceLabel(source), source.id, sourceTypeLabel(source), source.file, source.cardId, source.styleKey, source.styleSlug]
        .filter(Boolean).join('\n').normalize('NFKC').toLowerCase()
      return terms.every((word) => text.includes(word))
    })
  }, [needle, sources, locale])
  const categoryCounts = React.useMemo(() => new Map(SOURCE_CATEGORIES.map((item) => [
    item.id, matches.filter(item.match).length,
  ])), [matches])
  const current = SOURCE_CATEGORIES.find((item) => item.id === category) || SOURCE_CATEGORIES[0]
  const filtered = current.id === 'all' ? matches : matches.filter(current.match)
  const unused = arrange ? filtered.filter((s) => {
    const usage = usageById.get(s.id)
    return latest.has(s.id) && isPlayableSource(s) && !usage?.usedByClips && !usage?.referencedBySources
  }) : []
  return (
    <aside id="wb-library" className={'wb-library' + (open ? ' open' : '')} inert={!open} aria-label={tr('剪辑素材')}>
      {open ? <>
      <div className="wb-library-head">
        <div className="wb-library-title">
          <h3>{tr('剪辑素材')}</h3>
          <span className="count">{filtered.length === sources.length ? itemCount(sources.length) : filtered.length + ' / ' + sources.length}</span>
          <button type="button" className="wb-btn icon wb-library-close" onClick={onClose} aria-label={tr('收起剪辑素材')}>{tr('收起')}</button>
        </div>
        <div className="wb-library-import">
          <button type="button" className="wb-btn primary" disabled={readOnly} onClick={onPickCanvas}
            title={tr('从当前画布页面选择文字、图片、视频、卡片或音频，直接加入这个剪辑工程')}>{tr('＋ 从画布添加')}</button>
          <button type="button" className="wb-btn" disabled={readOnly || importingVideo} onClick={() => videoInput.current?.click()}>
            {importingVideo ? tr('导入中…') : tr('导入本地视频')}
          </button>
          <input type="file" ref={videoInput} hidden accept=".mp4,.webm,.mov,.mkv" onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            void onImportVideo(file)
          }} />
        </div>
        {Boolean(sources.length || query || category !== 'all') && <>
          <label className="wb-library-search">
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr('搜索名称、类型或卡片 ID')} aria-label={tr('筛选剪辑素材')} />
          </label>
          <div className="wb-library-filters" role="group" aria-label={tr('素材分类')}>
            {SOURCE_CATEGORIES.map((item) => {
              const count = categoryCounts.get(item.id) || 0
              return (
                <button key={item.id} type="button" className="wb-library-filter" aria-pressed={category === item.id}
                  onClick={() => setCategory(item.id)}>{tr(item.label)}<span className="count">{count}</span></button>
              )
            })}
          </div>
        </>}
      </div>
      {unused.length > 0 && (unused.length <= 200
        ? <button type="button" className="wb-btn wb-arrange" title={tr('按当前列表顺序，把未使用的最新版素材追加到主轨末尾')}
            onClick={() => arrange({ op: 'arrange_sources', shotIds: unused.map((s) => s.id), idPrefix: OPS.newClipId('arrange') })}>
            {tr('追加')} {unused.length} {tr('项未用素材到主轨')}
          </button>
        : <div className="wb-mini">{tr('未用素材超过 200 项，筛选后可批量追加。')}</div>)}
      <div className="wb-library-grid">
        {filtered.length ? filtered.map((source) => (
          <SourceCard key={source.id} source={source} fps={fps} latest={latest} usage={usageById.get(source.id) || EMPTY_SOURCE_USAGE}
            referenceTargets={referenceTargets} timelineStyleSlug={timelineStyleSlug}
            readOnly={readOnly} onAdd={onAdd} onStyle={onStyle} onReference={onReference} onDelete={onDelete}
            deleting={deletingSourceId === source.id} styleBusy={styleBusy} />
        )) : (
          <div className="wb-source-empty">
            {sources.length ? <>
              {tr('没有匹配的素材')}
              <button type="button" className="wb-btn" onClick={() => { setQuery(''); setCategory('all') }}>{tr('清除筛选')}</button>
            </> : readOnly ? tr('工程里还没有素材。') : tr('从画布添加元素或导入视频，再点「＋ 主轨」开始剪辑。')}
          </div>
        )}
      </div>
      <div className="wb-library-foot"><LibraryPlayhead fps={fps} /><span className="wb-spacer" /><span>{itemCount(filtered.length)}</span></div>
      </> : null}
    </aside>
  )
})

function TimelinePlayhead({ ppf }) {
  const playheadStore = usePlayheadStore()
  const ref = React.useRef(null)
  React.useLayoutEffect(() => {
    const paint = (frame) => {
      if (ref.current) ref.current.style.transform = 'translate3d(' + (HEADER_W + frame * ppf) + 'px,0,0)'
    }
    paint(playheadStore.getFrame())
    return playheadStore.subscribeFrame(paint)
  }, [playheadStore, ppf])
  return <div ref={ref} className="wb-playhead"
    style={{ left: 0, transform: 'translate3d(' + (HEADER_W + playheadStore.getFrame() * ppf) + 'px,0,0)' }} />
}

const TimelinePanel = React.memo(function TimelinePanel(props) {
  const locale = React.useContext(WorkbenchLanguage)
  const { timeline, sources, ppf, setPpf, total, fps, selected, selectedClipIds, selectedGroupId, clipGroups, onSelectClip, onSelectAudio, onSelectCaption, onSelectScene, onClearSelection, onAddCaption, onGroup, onUngroup, seek, resolution, snapshot, apply, message, main, overlays = [], drag, setDrag, onSplit, onRemove, onUndo, onRedo, canUndo, canRedo } = props
  const { readOnly, placeholders, onSelectPlaceholder, onAddPlaceholder } = props
  const scrollerRef = React.useRef(null)
  const contentW = Math.max(600, total * ppf + 140)
  const ticks = React.useMemo(() => {
    const stepSec = [0.25, 0.5, 1, 2, 5, 10, 30, 60].find((step) => step * fps * ppf >= 68) || 60
    const rows = []
    for (let sec = 0; sec <= total / fps + stepSec; sec += stepSec / 2) {
      rows.push({ sec, major: Math.round((sec / stepSec) * 2) % 2 === 0 })
    }
    return rows
  }, [fps, ppf, total])
  const lanes = React.useMemo(() => [
    { role: 'voice', name: tr('旁白') },
    { role: 'bgm', name: tr('配乐') },
    { role: 'sfx', name: tr('音效') },
  ].flatMap(({ role, name }) => {
    const rows = OPS.audioLanesOf(timeline.audio.filter((cue) => cue.role === role))
    return rows.map((cues, index) => ({
      id: role + '-' + index,
      name: rows.length > 1 ? name + ' ' + (index + 1) : name,
      cues,
    }))
  }), [timeline.audio, locale])
  const selectionLocked = React.useMemo(() => timeline.tracks.some((track) => track.locked === true && track.clips.some((clip) =>
    selectedClipIds.has(clip.id) || (selectedGroupId && clip.groupId === selectedGroupId))),
  [selectedClipIds, selectedGroupId, timeline.tracks])
  const onReorderMain = React.useCallback((clipId, frame) => {
    try {
      apply(runCommand(LIVE_TIMELINE, {
        op: 'reorder_main_clip', clipId, toIndex: OPS.mainReorderIndex(LIVE_TIMELINE, frame, clipId),
      }))
    } catch (error) { message(error.message) }
  }, [apply, message])

  const frameAt = (event, element) => {
    const rect = element.getBoundingClientRect()
    return clamp(Math.round((event.clientX - rect.left) / ppf), 0, total - 1)
  }
  const scrub = (event, element) => {
    if (event.button !== 0) return
    event.preventDefault()
    element.setPointerCapture(event.pointerId)
    let target = frameAt(event, element)
    seek(target, true)
    const move = (ev) => {
      if (ev.pointerId === event.pointerId) seek(target = frameAt(ev, element), true)
    }
    const up = (ev) => {
      if (ev.pointerId !== event.pointerId) return
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerup', up)
      element.removeEventListener('lostpointercapture', up)
      seek(ev.type === 'pointerup' ? frameAt(ev, element) : target)
    }
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerup', up)
    element.addEventListener('lostpointercapture', up)
  }
  const fit = () => {
    const scroller = scrollerRef.current
    if (!scroller?.clientWidth) return
    setPpf(clamp((scroller.clientWidth - HEADER_W - 90) / total, 0.02, 9))
    scroller.scrollLeft = 0
  }

  return (
    <section className="wb-timeline">
      <div className="wb-tl-toolbar">
        <button className="wb-btn" onClick={onUndo} disabled={!canUndo} title={tr('撤销 Ctrl+Z')} aria-label={tr('撤销')}>{tr('撤销')}</button>
        <button className="wb-btn" onClick={onRedo} disabled={!canRedo} title={tr('重做 Ctrl+Shift+Z')} aria-label={tr('重做')}>{tr('重做')}</button>
        <span style={{ width: 1, height: 18, background: '#2e313a' }} />
        <button className="wb-btn" onClick={onSplit} disabled={!selected || selected.kind !== 'clip' || selectionLocked}>{tr('分割')}</button>
        <button className="wb-btn danger" onClick={onRemove} disabled={!selected || selected.kind === 'project' || selectionLocked || readOnly && selected.kind === 'placeholder'}>{tr('删除')}</button>
        <button className="wb-btn" disabled={readOnly || !selectedClipIds.size}
          onClick={() => props.onCommand({ op: 'capture_sequence', sourceId: OPS.newClipId('sequence'),
            clipIds: [...selectedClipIds], name: tr('子序列 ') + (timeline.shots.filter((s) => s.recipeId === 'sequence').length + 1) })}
          title={tr('将选中的画面片段存入素材库，可重复上轨')}>{tr('存为子序列')}</button>
        <button className="wb-btn" onClick={onAddCaption}>{tr('加字幕')}</button>
        <button className="wb-btn" onClick={props.onTitles} disabled={readOnly}
          title={tr('按阅读时间排标题，先预览再加入时间线')}>{tr('标题试排')}</button>
        <GraphicPicker disabled={readOnly} onSelect={props.onGraphic} message={message} />
        <button className="wb-btn" onClick={onAddPlaceholder} disabled={readOnly}>{tr('加素材占位')}</button>
        <button className="wb-btn" onClick={onGroup} disabled={selectedClipIds.size < 2 || selectionLocked}>{tr('编组')}</button>
        <button className="wb-btn" onClick={onUngroup} disabled={!selectedGroupId || selectionLocked}>{tr('解组')}</button>
        {selectedClipIds.size > 1 ? <span className="wb-mini">{tr('已选')} {clipCount(selectedClipIds.size)}</span> : null}
        <span style={{ width: 1, height: 18, background: '#2e313a' }} />
        <span className="wb-spacer" />
        <button className="wb-btn" onClick={fit}>{tr('适配')}</button>
        <span className="wb-mini">{tr('缩放')}</span>
        <input type="range" min={0.02} max={9} step={0.01} value={ppf} onChange={(event) => setPpf(Number(event.target.value))} style={{ width: 110, accentColor: '#7d6ae0' }} />
      </div>
      <div className="wb-tl-scroll" ref={scrollerRef}>
        <div className="wb-tl-content" style={{ width: HEADER_W + contentW }}>
          <div className="wb-ruler-row">
            <div className="wb-track-head" style={{ position: 'sticky' }}>{tr('时间')}</div>
            <div className="wb-ruler" style={{ width: contentW }} onPointerDown={(event) => scrub(event, event.currentTarget)}>
              {props.previewSegments.map((s) => <div key={s.file} title={tr('已缓存')}
                style={{ position: 'absolute', bottom: 0, left: s.start * ppf, width: (s.end - s.start) * ppf, height: 3, background: '#2bb487' }} />)}
              {ticks.map(({ sec, major }, index) => (
                <div key={index} className={'wb-tick' + (major ? ' major' : '')} style={{ left: sec * fps * ppf }}>
                  {major ? Math.round(sec) + 's' : ''}
                </div>
              ))}
            </div>
          </div>

          {(timeline.scenes || []).length ? (
            <div className="wb-track-row caption">
              <div className="wb-track-head"><span>{tr('镜头语义')}</span><small>{timeline.scenes.length}</small></div>
              <div className="wb-lane" style={{ width: contentW }}>
                {timeline.scenes.map((scene) => (
                  <button type="button" key={scene.id} className="wb-scene-band" aria-pressed={selected?.kind === 'scene' && selected.id === scene.id}
                    style={{ left: scene.startFrame * ppf, width: Math.max(10, (scene.endFrame - scene.startFrame) * ppf) }}
                    title={[scene.purpose, scene.script, scene.styleSlug].filter(Boolean).join('\n')}
                    onClick={() => onSelectScene(scene)}>
                    <strong>{scene.name || scene.id}</strong>{((scene.endFrame - scene.startFrame) / fps).toFixed(1)}s
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {placeholders.length ? (
            <div className="wb-track-row caption">
              <div className="wb-track-head"><span>{tr('素材占位')}</span><small>{placeholders.length}</small></div>
              <div className="wb-lane" style={{ width: contentW }}>
                {placeholders.map((row) => (
                  <button type="button" key={row.id} className={'wb-scene-band wb-placeholder-band ' + row.status}
                    aria-pressed={selected?.kind === 'placeholder' && selected.id === row.id}
                    style={{ left: row.startFrame * ppf, width: Math.max(10, (row.endFrame - row.startFrame) * ppf) }}
                    title={[row.name, tr(PLACEHOLDER_STATUS[row.status]), row.notes].filter(Boolean).join('\n')}
                    onClick={() => onSelectPlaceholder(row)}>
                    <strong>{row.name}</strong>{tr(PLACEHOLDER_STATUS[row.status])}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {overlays.slice().reverse().map((track) => (
            <TrackRow key={track.id} track={track} sources={sources} ppf={ppf} total={total} fps={fps}
              selectedClipIds={selectedClipIds} clipGroups={clipGroups} onSelectClip={onSelectClip} onClearSelection={onClearSelection}
              resolution={resolution} snapshot={snapshot} apply={apply} message={message} drag={drag} setDrag={setDrag}
              onReorder={null} label={track.name || tr('画面叠加')} />
          ))}
          <TrackRow track={main} sources={sources} ppf={ppf} total={total} fps={fps}
            selectedClipIds={selectedClipIds} clipGroups={clipGroups} onSelectClip={onSelectClip} onClearSelection={onClearSelection}
            resolution={resolution} snapshot={snapshot} apply={apply} message={message} drag={drag} setDrag={setDrag}
            onReorder={onReorderMain} label={tr('主镜头')} />

          <div className="wb-track-row caption">
            <div className="wb-track-head"><span>{tr('字幕')}</span><small>{(timeline.subtitles || []).length}</small></div>
            <div className="wb-lane" style={{ width: contentW }}
              onPointerDown={(event) => { if (event.target === event.currentTarget) onClearSelection() }}>
              {(timeline.subtitles || []).map((caption) => (
                <CaptionBlock key={caption.id} caption={caption} ppf={ppf} total={total} fps={fps}
                  selected={selected?.kind === 'caption' && selected.id === caption.id}
                  onSelectCaption={onSelectCaption} snapshot={snapshot} apply={apply} message={message} />
              ))}
            </div>
          </div>

          {lanes.map((lane) => (
            <div className="wb-track-row audio" key={lane.id}>
              <div className="wb-track-head"><span>{lane.name}</span><small>{lane.cues.length}</small></div>
              <div className="wb-lane" style={{ width: contentW }}>
                {lane.cues.map((cue) => (
                  <AudioBlock key={cue.id} cue={cue} ppf={ppf} total={total} fps={fps} selected={selected?.kind === 'audio' && selected.id === cue.id}
                    bound={resolution.sfxIds.has(cue.id) || resolution.musicCueId === cue.id}
                    onSelectAudio={onSelectAudio} snapshot={snapshot} apply={apply} message={message} />
                ))}
              </div>
            </div>
          ))}

          {[...resolution.cuts.values()].map((cut) => (
            <div key={'bound-' + cut.id} className="wb-bound" style={{ left: HEADER_W + cut.frame * ppf, top: 28 }}
              title={tr('卡点 ') + cut.id + ' · ' + tr('第 {frame} 帧', { frame: cut.frame })} />
          ))}
          <TimelinePlayhead ppf={ppf} />
        </div>
      </div>
    </section>
  )
})

const TrackRow = React.memo(function TrackRow({ track, sources, ppf, total, fps, selectedClipIds, clipGroups, onSelectClip, onClearSelection, resolution, snapshot, apply, message, drag, setDrag, onReorder, label }) {
  React.useContext(WorkbenchLanguage)
  if (!track) return null
  const locked = track.locked === true
  const toggleLock = () => {
    snapshot()
    try {
      apply(runCommand(LIVE_TIMELINE, { op: 'update_track', trackId: track.id, patch: { locked: !locked } }))
      message(locked ? tr('轨道已解锁') : tr('轨道已锁定；片段编辑与联动修改会先检查锁定冲突'))
    } catch (error) { message(error.message) }
  }
  return (
    <div className={'wb-track-row' + (locked ? ' locked' : '')}>
      <div className="wb-track-head">
        <button type="button" className="wb-track-lock" aria-pressed={locked} aria-label={locked ? tr('解锁轨道') : tr('锁定轨道')}
          title={locked ? tr('解锁轨道') : tr('锁定轨道，防止误改')} onClick={toggleLock}>{locked ? '🔒' : '🔓'}</button>
        <span>{label}</span><small>{clipCount(track.clips.length)}</small>
      </div>
      <div className={'wb-lane ' + (track.role === 'main' ? 'main' : 'overlay')} style={{ width: Math.max(600, total * ppf + 140) }}
        onPointerDown={(event) => { if (event.target === event.currentTarget) onClearSelection() }}>
        {track.clips.map((clip) => (
          <VideoBlock key={clip.id} clip={clip} track={track} ppf={ppf} total={total} fps={fps}
            source={sources.get(clip.shotId)}
            selected={selectedClipIds.has(clip.id)}
            group={clip.groupId ? clipGroups.get(clip.groupId) : null}
            boundStart={track.role === 'main' && resolution.cuts.has(clip.startFrame)} boundEnd={track.role === 'main' && resolution.cuts.has(clip.startFrame + clip.durationFrames)}
            onSelectClip={onSelectClip}
            snapshot={snapshot} apply={apply} message={message}
            drag={drag} setDrag={setDrag} onReorder={onReorder} />
        ))}
      </div>
    </div>
  )
})

const VideoBlock = React.memo(function VideoBlock({ clip, track, ppf, total, fps, source, selected, group, boundStart, boundEnd, onSelectClip, snapshot, apply, message, drag, setDrag, onReorder }) {
  React.useContext(WorkbenchLanguage)
  const [trimEdge, setTrimEdge] = React.useState('')
  const playheadStore = usePlayheadStore()
  const locked = track.locked === true
  const keyframeFrames = clipMarkerFrames(clip)
  const offset = drag && drag.clipId === clip.id ? drag.delta : 0
  const start = clip.startFrame + (track.role === 'main' ? offset : 0)
  const onBodyDown = (event) => {
    if (event.button !== 0) return
    event.stopPropagation()
    const additive = event.ctrlKey || event.metaKey || event.shiftKey
    onSelectClip(clip.id, additive)
    if (locked) {
      message(tr('轨道「') + track.name + tr('」已锁定；先点轨道头解锁再移动片段。'))
      return
    }
    if (additive) return
    if (clip.groupId) {
      if (!group || group.hasMain) {
        message(tr('这个分组包含主轨片段，不能整体自由拖动；请调整主轨顺序或先解组。'))
        return
      }
      snapshot()
      const startX = event.clientX
      const minDelta = -group.startFrame
      const maxDelta = total - group.endFrame
      const move = (ev) => {
        const rawDelta = Math.round((ev.clientX - startX) / ppf)
        const memberIds = (LIVE_TIMELINE.tracks || []).flatMap((item) => item.clips
          .filter((row) => row.groupId === group.id).map((row) => row.id))
        const snap = OPS.snapClipStart(clip.startFrame + rawDelta, group.endFrame - group.startFrame,
          OPS.snapTargetsOf(LIVE_TIMELINE, { excludeClipId: clip.id, excludeClipIds: memberIds, playhead: playheadStore.getFrame() }), 4)
        const delta = clamp(snap.frame - clip.startFrame, minDelta, maxDelta)
        try {
          apply(runCommand(LIVE_TIMELINE, {
            op: 'move_group', groupId: group.id, anchorClipId: clip.id, startFrame: clip.startFrame + delta,
          }))
        } catch (error) { message(error.message) }
      }
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
      return
    }
    if (track.role === 'main' && (boundStart || boundEnd)) {
      message(tr('这个片段的首尾有卡点绑定，不能直接拖动重排；先调整绑定。'))
      return
    }
    snapshot()
    const startX = event.clientX
    const origin = clip.startFrame
    let moved = 0
    if (track.role === 'main') {
      const move = (ev) => {
        moved = Math.round((ev.clientX - startX) / ppf)
        setDrag({ clipId: clip.id, delta: moved })
      }
      const up = () => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
        setDrag(null)
        if (!moved) return
        onReorder?.(clip.id, origin + moved + clip.durationFrames / 2)
      }
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
    } else {
      const move = (ev) => {
        const rawFrame = origin + Math.round((ev.clientX - startX) / ppf)
        const frame = clamp(OPS.snapClipStart(rawFrame, clip.durationFrames,
          OPS.snapTargetsOf(LIVE_TIMELINE, { excludeClipId: clip.id, playhead: playheadStore.getFrame() }), 4).frame,
        0, total - clip.durationFrames)
        try { apply(runCommand(LIVE_TIMELINE, { op: 'move_clip', clipId: clip.id, startFrame: frame })) } catch (error) { message(error.message) }
      }
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
    }
  }
  const onTrimDown = (edge) => (event) => {
    if (event.button !== 0) return
    event.stopPropagation(); event.preventDefault()
    if (locked) {
      message(tr('轨道「') + track.name + tr('」已锁定；先点轨道头解锁再裁剪。'))
      return
    }
    if ((edge === 'left' && boundStart) || (edge === 'right' && boundEnd)) {
      message(tr('这个边界由卡点绑定。先在对话里调整绑定（motion_sync），再回来裁剪。'))
      return
    }
    onSelectClip(clip.id, event.ctrlKey || event.metaKey || event.shiftKey); snapshot(); setTrimEdge(edge)
    const startX = event.clientX
    const origin = edge === 'left' ? clip.startFrame : clip.startFrame + clip.durationFrames
    const move = (ev) => {
      const rawFrame = Math.round(origin + (ev.clientX - startX) / ppf)
      const frame = OPS.snapFrameToTargets(rawFrame,
        OPS.snapTargetsOf(LIVE_TIMELINE, { excludeClipId: clip.id, playhead: playheadStore.getFrame() }), 4).frame
      try { apply(runCommand(LIVE_TIMELINE, { op: 'trim_clip', clipId: clip.id, edge, frame })) } catch (error) { message(error.message) }
    }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setTrimEdge('') }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  return (
    <div className={'wb-clip' + (selected ? ' selected' : '') + (clip.groupId ? ' grouped' : '') + (boundStart || boundEnd ? ' bound' : '') + (locked ? ' locked' : '')}
      data-clip-id={clip.id} style={{ left: start * ppf, width: Math.max(10, clip.durationFrames * ppf) }}
      onPointerDown={onBodyDown} title={(source ? sourceLabel(source) + (source.file ? ' · assets/' + source.file : '') : clip.shotId) + (clip.groupId ? tr(' · 分组 ') + clip.groupId : '') + (locked ? tr(' · 轨道已锁定') : '')}>
      <div className="label">{sourceLabel(source || { id: clip.shotId })}{clip.opacity !== undefined && clip.opacity < 1 ? ' · ' + Math.round(clip.opacity * 100) + '%' : ''}{keyframeFrames.length ? ' · ◆' + keyframeFrames.length : ''}</div>
      <div className="meta">{(clip.durationFrames / fps).toFixed(2)}s · in {clip.inOffset} · #{start}</div>
      {keyframeFrames.map((frame) => (
        <span key={frame} className="wb-keyframe-marker" title={tr('关键帧 @ ') + frame}
          style={{ left: (frame / Math.max(1, clip.durationFrames)) * 100 + '%' }} />
      ))}
      {clip.groupId ? <div className="wb-group-tag">{tr('组')}</div> : null}
      <div className="trim l" onPointerDown={onTrimDown('left')} />
      <div className="trim r" onPointerDown={onTrimDown('right')} />
      {boundStart || boundEnd ? <div className="meta" style={{ left: 'auto', right: 8, color: '#e0a94b' }}>🔒</div> : null}
    </div>
  )
})

const AudioBlock = React.memo(function AudioBlock({ cue, ppf, total, fps, selected, bound, onSelectAudio, snapshot, apply, message }) {
  React.useContext(WorkbenchLanguage)
  const [trimEdge, setTrimEdge] = React.useState('')
  const playheadStore = usePlayheadStore()
  const onBodyDown = (event) => {
    if (event.button !== 0) return
    event.stopPropagation(); onSelectAudio(cue.id)
    if (bound) { message(tr('这条音轨被卡点绑定，位置不能直接移动；音量仍可调。')); return }
    snapshot()
    const startX = event.clientX, origin = cue.from
    const move = (ev) => {
      const rawFrame = origin + Math.round((ev.clientX - startX) / ppf)
      const frame = clamp(OPS.snapClipStart(rawFrame, cue.durationInFrames,
        OPS.snapTargetsOf(LIVE_TIMELINE, { excludeCueId: cue.id, playhead: playheadStore.getFrame() }), 4).frame,
      0, total - cue.durationInFrames)
      try { apply(editCue(LIVE_TIMELINE, cue.id, { from: frame })) } catch (error) { message(error.message) }
    }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  const onTrimDown = (edge) => (event) => {
    if (event.button !== 0) return
    event.stopPropagation(); event.preventDefault()
    if (bound) { message(tr('这条音轨被卡点绑定，位置和长度不能直接改；音量仍可调。')); return }
    snapshot(); setTrimEdge(edge)
    const startX = event.clientX
    const originFrom = cue.from, originDuration = cue.durationInFrames, originTrim = Number(cue.trimStart) || 0
    const move = (ev) => {
      const delta = Math.round((ev.clientX - startX) / ppf)
      try {
        if (edge === 'left') {
          const snappedFrom = OPS.snapFrameToTargets(originFrom + delta,
            OPS.snapTargetsOf(LIVE_TIMELINE, { excludeCueId: cue.id, playhead: playheadStore.getFrame() }), 4).frame
          const nextFrom = clamp(snappedFrom, 0, originFrom + originDuration - 1)
          const shift = nextFrom - originFrom
          apply(editCue(LIVE_TIMELINE, cue.id, { from: nextFrom, durationInFrames: originDuration - shift, trimStart: Math.max(0, originTrim + shift / fps) }))
        } else {
          const snappedEnd = OPS.snapFrameToTargets(originFrom + originDuration + delta,
            OPS.snapTargetsOf(LIVE_TIMELINE, { excludeCueId: cue.id, playhead: playheadStore.getFrame() }), 4).frame
          const nextDuration = clamp(snappedEnd - cue.from, 1, total - cue.from)
          apply(editCue(LIVE_TIMELINE, cue.id, { durationInFrames: nextDuration }))
        }
      } catch (error) { message(error.message) }
    }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setTrimEdge('') }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  return (
    <div className={'wb-clip audio ' + (cue.role || 'sfx') + (selected ? ' selected' : '') + (bound ? ' bound' : '')}
      style={{ left: cue.from * ppf, width: Math.max(8, cue.durationInFrames * ppf) }}
      onPointerDown={onBodyDown} title={cue.file}>
      <div className="label">{cue.role === 'voice' ? tr('旁白') : cue.role === 'bgm' ? tr('配乐') : tr('音效')} · {cue.file?.split('/').pop()}</div>
      <div className="meta">{(cue.durationInFrames / fps).toFixed(2)}s · {Number(cue.gainDb || 0).toFixed(0)}dB {bound ? '🔒' : ''}</div>
      <div className="trim l" onPointerDown={onTrimDown('left')} />
      <div className="trim r" onPointerDown={onTrimDown('right')} />
    </div>
  )
})

const CaptionBlock = React.memo(function CaptionBlock({ caption, ppf, total, fps, selected, onSelectCaption, snapshot, apply, message }) {
  React.useContext(WorkbenchLanguage)
  const playheadStore = usePlayheadStore()
  const duration = Math.max(1, caption.endFrame - caption.startFrame)
  const onBodyDown = (event) => {
    if (event.button !== 0) return
    event.stopPropagation()
    onSelectCaption(caption.id)
    snapshot()
    const startX = event.clientX
    const origin = caption.startFrame
    const move = (ev) => {
      const rawFrame = origin + Math.round((ev.clientX - startX) / ppf)
      const snapped = OPS.snapClipStart(rawFrame, duration,
        OPS.snapTargetsOf(LIVE_TIMELINE, { excludeSubtitleId: caption.id, playhead: playheadStore.getFrame() }), 4).frame
      const startFrame = clamp(snapped, 0, total - duration)
      try {
        apply(editCaption(LIVE_TIMELINE, caption.id, { startFrame, endFrame: startFrame + duration }))
      } catch (error) { message(error.message) }
    }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  const onTrimDown = (edge) => (event) => {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    onSelectCaption(caption.id)
    snapshot()
    const startX = event.clientX
    const origin = edge === 'left' ? caption.startFrame : caption.endFrame
    const move = (ev) => {
      const rawFrame = origin + Math.round((ev.clientX - startX) / ppf)
      const snapped = OPS.snapFrameToTargets(rawFrame,
        OPS.snapTargetsOf(LIVE_TIMELINE, { excludeSubtitleId: caption.id, playhead: playheadStore.getFrame() }), 4).frame
      try {
        if (edge === 'left') apply(editCaption(LIVE_TIMELINE, caption.id, { startFrame: clamp(snapped, 0, caption.endFrame - 1) }))
        else apply(editCaption(LIVE_TIMELINE, caption.id, { endFrame: clamp(snapped, caption.startFrame + 1, total) }))
      } catch (error) { message(error.message) }
    }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  return (
    <div className={'wb-clip caption' + (selected ? ' selected' : '')}
      style={{ left: caption.startFrame * ppf, width: Math.max(10, duration * ppf) }}
      onPointerDown={onBodyDown}
      title={(caption.text || tr('空字幕')) + (caption.audioCueId ? tr('\n旁白：') + caption.audioCueId : '')}>
      <div className="label">{caption.text || tr('空字幕')}</div>
      <div className="meta">{(duration / fps).toFixed(2)}s · #{caption.startFrame}–{caption.endFrame}{caption.audioCueId ? ' · 🔗' : ''}</div>
      <div className="trim l" onPointerDown={onTrimDown('left')} />
      <div className="trim r" onPointerDown={onTrimDown('right')} />
    </div>
  )
})

// 事件处理器里读最新 timeline：避免闭包拿到指针按下那一刻的旧 state。
let LIVE_TIMELINE = null

export function registerWorkbenchRoot() {
  const root = createRoot(document.getElementById('root'))
  root.render(<App />)
}
