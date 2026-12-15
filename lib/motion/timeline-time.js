// 片段时间映射的唯一纯函数：startFrame/durationFrames 属于工程时间，
// inOffset/sourceDurationFrames 属于来源时间。浏览器预览与宿主命令共用这套语义。

const integer = (value, fallback = 0) => {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number) : fallback
}

/** 片段占用的工程区间；endFrame 为开区间。 */
export function clipRangeOf(clip) {
  const startFrame = Math.max(0, integer(clip?.startFrame, 0))
  const durationFrames = Math.max(1, integer(clip?.durationFrames, 1))
  return { startFrame, endFrame: startFrame + durationFrames, durationFrames }
}

/** 非静态来源在片段内实际播放的源区间；endFrame 为开区间。 */
export function clipSourceRangeOf(clip) {
  const startFrame = Math.max(0, Number(clip?.inOffset) || 0)
  const durationFrames = Math.max(1, integer(clip?.durationFrames, 1)) * (clip?.speed || 1)
  return { startFrame, endFrame: startFrame + durationFrames, durationFrames }
}

/**
 * 工程帧 → 来源帧。
 * 静态图片在播放期间始终显示同一张画面，因此固定映射到来源第 0 帧。
 */
export function sourceFrameAt(clip, projectFrame, options = {}) {
  if (options.staticSource === true) return 0
  const at = options.subframe && Number.isFinite(projectFrame) ? projectFrame : integer(projectFrame, 0)
  return (Number(clip?.inOffset) || 0) + (at - integer(clip?.startFrame, 0)) * (clip?.speed || 1)
}

/** 来源帧 → 工程帧；用于定位源素材上的同一时刻。 */
export function projectFrameAt(clip, sourceFrame, options = {}) {
  if (options.staticSource === true) return Math.max(0, integer(clip?.startFrame, 0))
  return integer(clip?.startFrame, 0) + Math.ceil(((Number(sourceFrame) || 0) - (Number(clip?.inOffset) || 0)) / (clip?.speed || 1))
}

export function containsProjectFrame(clip, projectFrame) {
  const range = clipRangeOf(clip)
  const frame = integer(projectFrame, 0)
  return frame >= range.startFrame && frame < range.endFrame
}
