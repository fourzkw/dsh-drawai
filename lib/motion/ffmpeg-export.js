import { mkdirSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { runFfmpeg } from './ffmpeg.js'
import { assertExportEncoder } from './export/encoder-check.js'
import { outputFrameCount, videoOutput } from './export/video-output.js'

// Deliberately narrow contract. Unsupported edits stay on the full compositor.
export function supportsDirectExport(plan, settings) {
  if (plan.transitions?.length || plan.subtitles?.length || plan.audio?.length ||
      settings.scale !== 1 || settings.pixelFormat !== 'yuv420p' || settings.codec !== 'h264' || settings.colorSpace !== 'bt709' ||
      plan.width % 2 || plan.height % 2 || !plan.shots.length || plan.shots.length > 24) return false
  let cursor = 0
  for (const clip of plan.shots) {
    const p = clip.transform
    if (clip.startFrame !== cursor || clip.trackRole !== 'main' || clip.opacity !== 1 ||
        clip.speed || clip.appearance || clip.generator?.transparent || clip.keyframes?.length || clip.elementKeyframes || p.x || p.y || p.scale !== 1 || p.rotation ||
        ['scene', 'clip'].includes(clip.styleScope) || clip.recipeId !== 'video' ||
        !/\.(mp4|mov|mkv|webm)$/i.test(clip.file)) return false
    cursor += clip.durationFrames
  }
  return cursor === plan.durationFrames
}

export function renderDirect(dir, plan, settings, output, options) {
  const controller = new AbortController()
  const signal = controller.signal
  const cancel = () => controller.abort(new Error('已取消渲染'))
  if (options.signal?.aborted) cancel()
  else options.signal?.addEventListener('abort', cancel, { once: true })
  const cwd = dirname(output)
  const uid = randomUUID()
  const tmp = join(cwd, uid + '.mp4')
  const log = join(cwd, uid + '.log')
  const run = (args, extra) => runFfmpeg(args, { cwd, signal, log, timeoutMs: settings.timeoutMs, ...extra })
  const promise = (async () => {
    mkdirSync(cwd, { recursive: true })
    await assertExportEncoder(settings, { cwd, signal })
    const { fps, width, height } = plan
    const root = realpathSync(join(dir, 'assets'))
    const filters = [], inputs = [], streams = [], probes = new Map()
    const box = width + ':' + height
    for (const [i, clip] of plan.shots.entries()) {
      signal.throwIfAborted()
      const file = realpathSync(join(root, clip.file))
      const rel = relative(root, file)
      if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw new Error('导出素材必须位于工程内')
      if (!probes.has(file)) {
        const info = await run(['-i', file], { allowFail: true })
        if (!/Stream #.*Video:/.test(info)) throw new Error('无法读取视频 ' + clip.file)
        probes.set(file, /Stream #.*Audio:/.test(info))
      }
      const seconds = clip.durationFrames / fps
      inputs.push('-threads', '2', '-ss', String(clip.inOffset / fps), '-t', String(seconds + 1 / fps), '-i', file)
      const fit = clip.transform.fit === 'contain' ? ':force_original_aspect_ratio=decrease:force_divisible_by=2,pad=' + box + ':(ow-iw)/2:(oh-ih)/2'
        : clip.transform.fit === 'cover' ? ':force_original_aspect_ratio=increase,crop=' + box : ''
      filters.push('[' + i + ':v:0]setpts=PTS-STARTPTS,fps=' + fps + ',scale=' + box + ':out_color_matrix=bt709' + fit +
        ',setsar=1,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=' + clip.durationFrames + '[v' + i + ']')
      const audio = probes.get(file) ? '[' + i + ':a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,apad'
        : 'anullsrc=r=48000:cl=stereo'
      filters.push(audio + ',atrim=end_sample=' + Math.round(seconds * 48000) + '[a' + i + ']')
      streams.push('[v' + i + '][a' + i + ']')
    }
    const video = videoOutput(plan, settings, plan.durationFrames)
    filters.push(streams.join('') + 'concat=n=' + streams.length + ':v=1:a=1[edit][outa]', '[edit]' + video.filter + '[outv]')
    options.onProgress?.({ phase: 'encoding', progress: 0.2, message: 'FFmpeg 视频直剪' })
    await run([...inputs, '-filter_complex', filters.join(';'), '-map', '[outv]', '-map', '[outa]',
      ...video.args,
      '-c:a', 'aac', '-b:a', settings.audioBitrate, '-ar', String(settings.sampleRate), '-movflags', '+faststart', tmp])
    signal.throwIfAborted()
    renameSync(tmp, output)
    return { backend: 'ffmpeg', frames: outputFrameCount(plan, settings, plan.durationFrames), render: settings }
  })().finally(() => {
    options.signal?.removeEventListener('abort', cancel)
    rmSync(tmp, { force: true })
    rmSync(log, { force: true })
  })
  return { output, cancel, render: settings, promise, backend: 'ffmpeg' }
}
