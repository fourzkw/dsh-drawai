import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { rasterizeSvgToPng } from '../svg-export.js'
import { AUDIO_ROLES, dbToGain, readTrack, voiceWindows } from './audio.js'
import { exportRoot } from './export.js'
import { runFfmpeg } from './ffmpeg.js'
import { makeJianyingDraft } from './jianying-draft.js'
import { buildComposition } from './project.js'
import { renderProject } from './render.js'
import { audioLanesOf, clipEnd, normalizeTimeline, recipeOfSource, timelineRevision } from './timeline.js'
import { transitionRowsOf } from './transitions.js'

const ROLE_NAMES = { voice: '配音', bgm: '背景音乐', sfx: '音效' }
const NATIVE_IMAGES = new Set(['.png', '.jpg', '.jpeg'])
const INSTALLER = 'install-jianying-draft.mjs'

function containsPath(parent, child) {
  const path = relative(parent, child)
  return !!path && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

function projectAsset(dir, file) {
  const assets = realpathSync(join(dir, 'assets'))
  const path = join(assets, file)
  if (!containsPath(assets, path) || !existsSync(path)) throw new Error('找不到导出素材：' + file)
  const resolved = realpathSync(path)
  if (!containsPath(assets, resolved) || !statSync(resolved).isFile()) throw new Error('导出素材须位于工程 assets 内：' + file)
  return resolved
}

function bakePicture(clip, source) {
  return !!clip.appearance || ['scene', 'sequence', 'graphic'].includes(recipeOfSource(source)) || Object.keys(clip.elementKeyframes || {}).length > 0
}

export function jianyingNeedsRender(timeline) {
  const sources = new Map(timeline.shots.map((source) => [source.id, source]))
  return timeline.tracks.some((track) => track.clips.some((clip) => bakePicture(clip, sources.get(clip.shotId))))
    || transitionRowsOf(timeline).some((transition) => !transition.problem)
}

// Older timelines can contain overlapping clips on a single overlay track.
// Keep later clips above every overlapping clip from the same source track.
function pictureLanes(clips) {
  const lanes = []
  const ends = []
  for (const clip of [...clips].sort((a, b) => a.startFrame - b.startFrame)) {
    const index = ends.findLastIndex((end) => end > clip.startFrame) + 1
    if (!lanes[index]) lanes[index] = []
    lanes[index].push(clip)
    ends[index] = clipEnd(clip)
  }
  return lanes
}

function exportName(value) {
  const name = String(value || '剪映工程').trim()
  if (!name || name.length > 70 || !/^[\p{L}\p{N} _.-]+$/u.test(name) || name.endsWith('.')
    || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) {
    throw new Error('草稿名称须为 1–70 个文字、数字、空格、下划线或连字符，且须是可用的目录名')
  }
  return name
}

function writeJson(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

/**
 * 把临时目录发布成最终导出目录。Windows 上刚写完大量素材的目录可能被 Defender / 索引器
 * 短暂持有，rename 会报 EPERM / EBUSY / EACCES：这里退避重试几次，别让一次瞬时占用
 * 把整片素材重做一遍。导出名带随机后缀，重试不会覆盖已有导出；其余错误（目标已存在等）
 * 重试也没用，直接抛。等待期间保持可取消。
 */
async function publishStage(stage, output, signal) {
  let lastError = null
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      renameSync(stage, output)
      return
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error
      lastError = error
      signal?.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)))
    }
  }
  throw lastError
}

/** A cancelable export, with the same handle shape as renderProject. */
export function startJianyingExport(dir, options) {
  const name = exportName(options.name)
  const output = resolve(exportRoot(dir), name + '-' + randomUUID().slice(0, 8))
  const controller = new AbortController()
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
  return {
    output,
    cancel: () => controller.abort(new Error('已取消剪映工程导出')),
    promise: exportJianyingProject(dir, { ...options, name, output, signal }),
  }
}

async function exportJianyingProject(dir, { timeline: sourceTimeline, name, output, signal,
  render = renderProject, onProgress }) {
  const timeline = normalizeTimeline(sourceTimeline)
  const { width, height, fps } = timeline
  if (!timeline.tracks.some((track) => track.clips.length)) throw new Error('剪辑时间线没有画面片段可导出')
  signal.throwIfAborted()

  const sources = new Map(timeline.shots.map((source) => [source.id, source]))
  const composition = jianyingNeedsRender(timeline) ? buildComposition(dir, timeline) : null
  const shots = new Map(composition?.shots.map((shot) => [shot.id, shot]))
  const cues = readTrack(timeline)
  const voices = voiceWindows(cues)
  const transitionRows = transitionRowsOf(timeline)
  const transitions = transitionRows.filter((row) => !row.problem)
  const root = dirname(output)
  mkdirSync(root, { recursive: true })
  if (!containsPath(realpathSync(dir), realpathSync(root))) throw new Error('导出目录须位于当前工程内')
  const workRoot = realpathSync(dirname(root))
  const stage = realpathSync(mkdtempSync(join(workRoot, 'jianying-stage-')))
  const resources = join(stage, 'Resources')
  const scratch = join(stage, 'temp')
  const tracks = []
  const warnings = transitionRows.filter((row) => row.problem).map(({ id, problem }) => ({ id, message: problem }))
  const copied = new Map()
  const processedTotal = timeline.tracks.reduce((count, track) => count + track.clips.length, 0) + cues.length + transitions.length
  let done = 0
  let mediaCount = 0
  const warn = (id, message) => warnings.push({ id, message })
  const tick = (message) => onProgress?.({ phase: 'exporting', progress: ++done / Math.max(1, processedTotal) * 0.98, message })
  const allocate = (ext) => {
    const file = 'media-' + (++mediaCount) + ext
    return { local: join(resources, file), path: join(output, 'Resources', file) }
  }
  const ff = (args, options = {}) => runFfmpeg(args, { cwd: stage, log: join(scratch, 'ffmpeg.log'), signal, ...options })
  const probe = async (file) => {
    const text = await ff(['-i', file, '-t', '0', '-f', 'null', '-'], { allowFail: true })
    const size = /Stream #.*Video:.*?\b([1-9]\d{0,4})x([1-9]\d{0,4})\b/.exec(text)
    const duration = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(text)
    return { width: Number(size?.[1]), height: Number(size?.[2]),
      seconds: duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : 0,
      hasAudio: /^\s*Stream #.*Audio:/m.test(text) }
  }
  const copyAsset = async (source, kind) => {
    const file = projectAsset(dir, source.file)
    const key = kind + ':' + file
    if (copied.has(key)) return copied.get(key)
    const ext = extname(file).toLowerCase()
    const photo = kind === 'image'
    const asset = allocate(photo && !NATIVE_IMAGES.has(ext) ? '.png' : ext)
    if (photo && ext === '.svg') {
      const { png } = await rasterizeSvgToPng(readFileSync(file, 'utf8'), {})
      writeFileSync(asset.local, png)
    } else if (photo && !NATIVE_IMAGES.has(ext)) {
      await ff(['-i', file, '-frames:v', '1', '-update', '1', asset.local])
    } else {
      copyFileSync(file, asset.local)
    }
    const info = await probe(asset.local)
    if (kind !== 'audio' && !(info.width && info.height)) throw new Error('读不出画面素材尺寸：' + source.file)
    if (kind === 'audio' && !(info.seconds > 0 && info.hasAudio)) throw new Error('读不出音频素材时长：' + source.file)
    const media = { ...asset, ...info, photo, seconds: photo ? 10800 : info.seconds || source.sourceDurationFrames / fps }
    copied.set(key, media)
    return media
  }
  const renderPicture = async (clips, { startFrame, durationFrames }, transparent, boundary) => {
    const asset = allocate(transparent ? '.mov' : '.mp4')
    const keepAudio = !boundary && clips.some((clip) => ['video', 'sequence'].includes(clip.recipeId))
    const handle = render(dir, {
      layerAudio: keepAudio, operation: 'layer', timeline, sessionBundle: join(scratch, 'bundle'), output: asset.local, signal,
      composition: { ...composition, shots: clips, transitions: boundary === null ? transitions : boundary ? [boundary] : [], subtitles: [], audio: [] },
      bundleComposition: composition, frameRange: [startFrame, startFrame + durationFrames - 1], transparent,
    })
    await handle.promise
    if (!existsSync(asset.local) || !statSync(asset.local).size) throw new Error('独立画面渲染未产出素材')
    return { ...asset, width, height, seconds: durationFrames / fps, hasAudio: keepAudio && (await probe(asset.local)).hasAudio }
  }

  try {
    mkdirSync(resources)
    mkdirSync(scratch)
    const bakeTogether = timeline.tracks.some((track) => track.clips.some((clip) => clip.appearance?.blendMode))
    if (bakeTogether) {
      const range = { startFrame: 0, durationFrames: timeline.durationInFrames }
      const media = await renderPicture(composition.shots, range, false, null)
      tracks.push({ kind: 'video', name: '混合画面', clips: [{ ...range, media }] })
      warn('blend', '跨轨混合模式已合成为一条画面，字幕与独立音轨保留')
    }
    for (const track of bakeTogether ? [] : timeline.tracks) {
      for (const lane of pictureLanes(track.clips)) {
        const clips = []
        for (const clip of lane) {
          signal.throwIfAborted()
          const source = sources.get(clip.shotId)
          if (bakePicture(clip, source)) {
            const media = await renderPicture([shots.get(clip.id)], clip, track.role === 'overlay')
            clips.push({ startFrame: clip.startFrame, durationFrames: clip.durationFrames, media })
            warn(clip.id, '场景或元素级动画已渲染为独立片段')
          } else {
            const media = await copyAsset(source, recipeOfSource(source))
            clips.push({ ...clip, media, sourceSeconds: clip.inOffset / fps })
            if (clip.keyframes?.some((key) => key.easing !== 'linear')) warn(clip.id, '关键帧的缓动在剪映中按线性插值')
          }
          tick('准备画面片段')
        }
        tracks.push({ kind: 'video', name: track.name, clips })
      }
      if (track.role === 'main' && transitions.length) {
        const clips = []
        for (const transition of transitions) {
          const pair = [shots.get(transition.fromClipId), shots.get(transition.toClipId)]
          const media = await renderPicture(pair, transition, false, transition)
          clips.push({ ...transition, media })
          warn(transition.id, '转场已渲染为切点处的独立片段')
          tick('准备转场片段')
        }
        for (const lane of pictureLanes(clips)) tracks.push({ kind: 'video', name: '转场', clips: lane })
      }
    }

    for (const role of AUDIO_ROLES) {
      const lanes = audioLanesOf(cues.filter((cue) => cue.role === role)).filter((lane) => lane.length)
      for (const [index, lane] of lanes.entries()) {
        const clips = []
        for (const cue of lane) {
          signal.throwIfAborted()
          let media = await copyAsset(cue, 'audio')
          let sourceSeconds = Math.round(cue.trimStart * fps) / fps
          const seconds = cue.durationInFrames / fps
          if (cue.loop || sourceSeconds + seconds > media.seconds) {
            if (!cue.loop && sourceSeconds >= media.seconds) throw new Error('音频裁入点超出素材时长：' + cue.file)
            const asset = allocate('.wav')
            await ff([...(cue.loop ? ['-stream_loop', '-1'] : []), '-ss', String(sourceSeconds), '-i', media.local,
              '-t', String(seconds), '-vn', '-af', 'apad', '-c:a', 'pcm_s16le', asset.local])
            media = { ...asset, seconds }
            sourceSeconds = 0
            warn(cue.id, cue.loop ? '循环已展开为连续音频' : '素材末尾已补静音')
          }
          if (cue.duck && voices.some((window) => window.from < cue.from + cue.durationInFrames && window.to > cue.from)) {
            warn(cue.id, '旁白避让需在剪映中重新设置')
          }
          clips.push({ startFrame: cue.from, durationFrames: cue.durationInFrames, sourceSeconds, media,
            volume: dbToGain(cue.gainDb), fadeIn: Math.min(cue.fadeIn, cue.durationInFrames),
            fadeOut: Math.min(cue.fadeOut, cue.durationInFrames) })
          tick('准备独立音轨')
        }
        tracks.push({ kind: 'audio', name: ROLE_NAMES[role] + (index ? ' ' + (index + 1) : ''), clips })
      }
    }
    const captions = timeline.subtitles.map((row) => ({ ...row, durationFrames: row.endFrame - row.startFrame }))
    for (const lane of pictureLanes(captions)) tracks.push({ kind: 'text', name: '字幕', clips: lane })
    if (captions.length) warn('subtitles', '字幕保留文字和时间，背景和逐字高亮可在剪映中重新设置')

    const { content, meta } = makeJianyingDraft({ timeline, tracks, folder: output, name })
    const report = { revision: timelineRevision(timeline), format: 'jianying-project',
      tracks: tracks.map(({ kind, name, clips }) => ({ kind, name, clips: clips.length })), warnings }
    writeJson(join(stage, 'draft_content.json'), content)
    writeJson(join(stage, 'draft_meta_info.json'), meta)
    const timestamp = Math.floor(Date.now() / 1000)
    writeFileSync(join(stage, 'draft_settings'), '[General]\r\n'
      + 'draft_create_time=' + timestamp + '\r\n'
      + 'draft_last_edit_time=' + timestamp + '\r\n'
      + 'real_edit_seconds=0\r\n', 'utf8')
    writeJson(join(stage, 'drawai-export.json'), report)
    copyFileSync(new URL('./' + INSTALLER, import.meta.url), join(stage, INSTALLER))
    writeFileSync(join(stage, 'README.md'), [
      '# 剪映工程草稿', '', '在剪映专业版设置中找到「草稿位置」，在本目录运行以下命令。',
      '', '```powershell', 'node ./' + INSTALLER + ' "剪映草稿位置的绝对路径"', '```', '',
      '安装工具会创建独立草稿，并将素材引用指向新草稿自己的 Resources。回到剪映首页的「本地草稿」打开。',
      '换电脑时，把完整导出目录复制到目标电脑再安装。各轨道、预渲染内容和差异见 drawai-export.json。', '',
    ].join('\n'), 'utf8')
    signal.throwIfAborted()
    if (!containsPath(stage, realpathSync(scratch))) throw new Error('导出临时目录已移动')
    rmSync(scratch, { recursive: true, force: true })
    if (!containsPath(workRoot, realpathSync(stage))) throw new Error('导出临时目录已移动')
    await publishStage(stage, output, signal)
    return { export: report, frames: timeline.durationInFrames }
  } finally {
    if (existsSync(stage) && containsPath(workRoot, realpathSync(stage))) rmSync(stage, { recursive: true, force: true })
  }
}
