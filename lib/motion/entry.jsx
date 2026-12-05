import React from 'react'
import { registerRoot, Composition, AbsoluteFill, Sequence, Audio, staticFile, delayRender, continueRender, cancelRender, useCurrentFrame } from 'remotion'
import { MotionPicture } from './motion-picture.jsx'
const defaults = { plan: { width: 1280, height: 720, fps: 30, durationFrames: 90, shots: [], audio: [] }, assets: {} }

// 音频条目的增益曲线：dB → 线性，再叠淡入淡出。
// volume 回调收到的是"本条 Audio 自己的局部帧"（从 0 开始）。
function gainOf(cue, local) {
  let gain = Math.pow(10, (Number(cue.gainDb) || 0) / 20)
  if (cue.fadeIn > 0) gain *= Math.min(1, local / cue.fadeIn)
  if (cue.fadeOut > 0) gain *= Math.min(1, (cue.durationInFrames - local) / cue.fadeOut)
  return Math.max(0, Math.min(4, gain))
}

// 旁白避让：进入旁白区间压到 -12dB，两端各留 6 帧斜坡。
function duckFactor(local, windows, depthDb, ramp) {
  const depth = Math.pow(10, depthDb / 20)
  let factor = 1
  for (const window of windows) {
    if (local >= window.from && local <= window.to) factor = Math.min(factor, depth)
    else if (local >= window.from - ramp && local < window.from) {
      factor = Math.min(factor, 1 - (1 - depth) * ((local - (window.from - ramp)) / ramp))
    } else if (local > window.to && local <= window.to + ramp) {
      factor = Math.min(factor, depth + (1 - depth) * ((local - window.to) / ramp))
    }
  }
  return factor
}

function SubtitleText({ row }) {
  const frame = useCurrentFrame()
  const style = row.style || {}
  const words = Array.isArray(row.words) ? row.words : []
  const textStyle = {
    fontSize: Math.max(12, Number(style.fontSize) || 42),
    color: style.color || '#fff',
    fontWeight: Math.max(100, Number(style.fontWeight) || 600),
    lineHeight: 1.35,
    textAlign: ['left', 'center', 'right'].includes(style.align) ? style.align : 'center',
    whiteSpace: 'pre-wrap',
  }
  const boxStyle = {
    position: 'absolute', left: '6%', right: '6%', bottom: Math.max(0, Number(style.bottom) || 72) + 'px',
    display: 'flex', justifyContent: style.align === 'left' ? 'flex-start' : style.align === 'right' ? 'flex-end' : 'center',
    pointerEvents: 'none',
  }
  const innerStyle = {
    maxWidth: Math.max(120, Number(style.maxWidth) || 1120) + 'px',
    color: textStyle.color, background: style.backgroundColor || 'rgba(0,0,0,0.62)',
    borderRadius: 8, padding: '10px 18px', fontFamily: '"Noto Sans SC", "Microsoft YaHei", sans-serif',
    fontSize: textStyle.fontSize + 'px', fontWeight: textStyle.fontWeight, lineHeight: textStyle.lineHeight,
    textAlign: textStyle.textAlign, whiteSpace: textStyle.whiteSpace,
  }
  return (
    <div style={boxStyle}>
      <div style={innerStyle}>
        {words.length
          ? words.map((word, index) => {
            const active = frame >= Number(word.offsetFrames || 0) && frame < Number(word.offsetFrames || 0) + Math.max(1, Number(word.durationFrames) || 1)
            return <span key={index} style={active ? { color: style.highlightColor || '#ffd66b' } : undefined}>{word.text}</span>
          })
          : row.text}
      </div>
    </div>
  )
}

function SubtitleTrack({ subtitles }) {
  return (Array.isArray(subtitles) ? subtitles : []).map((row) => (
    <Sequence key={row.id || row.startFrame + ':' + row.text} from={Math.max(0, Number(row.startFrame) || 0)}
      durationInFrames={Math.max(1, (Number(row.endFrame) || Number(row.startFrame) + 1) - (Number(row.startFrame) || 0))}>
      <SubtitleText row={row} />
    </Sequence>
  ))
}

/**
 * 画面 + 声音的唯一合成器。正式渲染（registerMotionRoot）和浏览器预览（Remotion Player）
 * 都用这个组件，保证轨道顺序、透明度、裁剪与声音语义一致。
 *
 * plan.shots 是片段实例，不是场景来源：
 *   { id, sourceId, startFrame, durationFrames, sourceDurationFrames, inOffset, opacity, anchors, referenceIds }
 */
export function MotionMovie({ plan, assets = {}, scenes }) {
  const [fontWait] = React.useState(() => plan.bundledFonts ? delayRender('加载内置中文字体') : null)
  React.useEffect(() => {
    if (fontWait === null) return
    Promise.all([document.fonts.load('400 16px "Noto Sans SC"'), document.fonts.load('400 16px "Noto Serif SC"')])
      .then(() => document.fonts.ready).then(() => continueRender(fontWait)).catch(error => cancelRender(error))
  }, [fontWait])
  const fps = plan.fps || 30
  const audio = Array.isArray(plan.audio) ? plan.audio : []
  const voices = audio.filter((cue) => cue.role === 'voice')
    .map((cue) => ({ from: Math.max(0, cue.from - 4), to: cue.from + cue.durationInFrames + 8 }))
  return (
    <AbsoluteFill>
      {plan.bundledFonts && <style>{(plan.fontFaces || []).map(face => `@font-face{font-family:${JSON.stringify(face.family)};src:url(${JSON.stringify(staticFile('fonts/' + face.file))}) format("truetype");font-weight:${face.weight};font-style:${face.style};font-display:block}`).join('\n')}</style>}
      <MotionPicture plan={plan} assets={assets} scenes={scenes} />
      <SubtitleTrack subtitles={plan.subtitles} />
      {audio.map((cue) => {
        const local = cue.duck ? voices.map((window) => ({ from: window.from - cue.from, to: window.to - cue.from })) : []
        return (
          <Sequence key={cue.id} from={cue.from} durationInFrames={cue.durationInFrames}>
            <Audio
              src={staticFile(cue.file)}
              startFrom={Math.max(0, Math.round((Number(cue.trimStart) || 0) * fps))}
              loop={cue.loop === true}
              volume={(frame) => gainOf(cue, frame) * (cue.duck ? duckFactor(frame, local, -12, 6) : 1)}
            />
          </Sequence>
        )
      })}
    </AbsoluteFill>
  )
}

export function registerMotionRoot(scenes) {
  function Movie({ plan, assets }) {
    return <MotionMovie plan={plan} assets={assets} scenes={scenes} />
  }
  function Root() {
    return <Composition id="DrawAiMotion" component={Movie} width={1280} height={720} fps={30} durationInFrames={90} defaultProps={defaults}
      calculateMetadata={({ props }) => ({ width: props.plan.width, height: props.plan.height, fps: props.plan.fps, durationInFrames: props.plan.durationFrames })} />
  }
  registerRoot(Root)
}
