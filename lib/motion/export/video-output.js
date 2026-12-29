import { resolveCodecOptions, VIDEO_ENCODERS } from '../render-settings.js'

// Source frames, cuts, QA samples and audio stay on the project clock. Only the
// final video stream is resampled. A short range must still yield one picture.
export function outputFrameCount(plan, settings, frames) {
  return Math.max(1, Math.round(frames * (settings.fps || plan.fps) / plan.fps))
}

export function videoOutput(plan, settings, frames, { png = false } = {}) {
  const width = settings.width || plan.width, height = settings.height || plan.height
  const fps = settings.fps || plan.fps
  const { codec, crf, preset } = resolveCodecOptions(settings)
  if (!Object.hasOwn(VIDEO_ENCODERS, codec)) throw new Error('不支持的输出编码 ' + codec)
  if (settings.colorSpace !== 'bt709') throw new Error('colorSpace 只能是 bt709')
  if (width % 2 || height % 2) throw new Error('导出宽高必须为偶数')
  const filters = []
  if (fps !== plan.fps) {
    // Pad at EOF before rounding, including when a one-frame range is shorter
    // than half a target frame. Trim the cloned tail to the exact output count.
    filters.push('tpad=stop_mode=clone:stop_duration=1', 'fps=' + fps + ':round=near',
      'trim=end_frame=' + outputFrameCount(plan, settings, frames))
  }
  const fit = width * plan.height !== height * plan.width
  const scale = 'scale=w=' + width + ':h=' + height + ':flags=lanczos+accurate_rnd+full_chroma_int'
    + (fit ? ':force_original_aspect_ratio=decrease:force_divisible_by=2' : '')
    + (png ? ':in_range=full:out_range=tv:out_color_matrix=bt709' : '')
  filters.push(scale, 'format=' + settings.pixelFormat)
  if (fit) filters.push('pad=' + width + ':' + height + ':(ow-iw)/2:(oh-ih)/2:black')
  filters.push('setsar=1', 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709')
  const args = ['-c:v', VIDEO_ENCODERS[codec], '-crf', String(crf), '-pix_fmt', settings.pixelFormat]
  // At 8K a single 10-bit 4:2:0 picture takes ~95 MiB. Automatic thread
  // counts and long lookahead queues can exhaust memory before frame one.
  const large = width * height > 4096 * 2160
  if (large) args.push('-threads:v', '2')
  if (codec === 'h264') {
    args.push('-preset', preset)
    if (large) args.push('-x264-params', 'rc-lookahead=6:sync-lookahead=0')
  }
  if (codec === 'h265') args.push('-x265-params', large ? 'log-level=error:pools=4:frame-threads=2:rc-lookahead=8' : 'log-level=error', '-tag:v', 'hvc1')
  if (codec === 'av1') args.push('-b:v', '0', '-cpu-used', '6', '-row-mt', '1')
  if (large && codec === 'av1') args.push('-lag-in-frames', '4')
  args.push('-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-r', String(fps))
  return { filter: filters.join(','), args }
}

export function videoMetadata(stderr) {
  const video = stderr.split('\n').find((v) => /Stream #0:\d+.*Video:/.test(v)) || ''
  const size = /\b([1-9]\d{1,4})x([1-9]\d{1,4})\b/.exec(video)
  const rate = /([\d.]+) fps\b/.exec(video)
  return { width: Number(size?.[1]), height: Number(size?.[2]), fps: Number(rate?.[1]),
    frames: Number([...stderr.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1]),
    audio: /Stream #0:\d+.*Audio:/.test(stderr) }
}
