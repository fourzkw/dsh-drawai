import React from 'react'
import { registerRoot, Composition, AbsoluteFill, Sequence, Audio, staticFile, delayRender, continueRender, cancelRender, useCurrentFrame } from 'remotion'
import { MotionPicture } from './motion-picture.jsx'
import { createGainEvaluator } from './audio-plan.js'
import { indexCaptions } from './compositor/composition-planner.js'
import { captionView } from './compositor/captions.js'
const defaults = { plan: { width: 1280, height: 720, fps: 30, durationFrames: 90, shots: [], audio: [] }, assets: {} }

export function SubtitleText({ row, frame }) {
  const { boxStyle, innerStyle, words } = captionView(row, frame)
  return (
    <div style={boxStyle}>
      <div style={innerStyle}>
        {words.length ? words.map(({ text, color }, index) =>
          <span key={index} style={color ? { color } : undefined}>{text}</span>) : row.text}
      </div>
    </div>
  )
}

function SubtitleTrack({ subtitles }) {
  const frame = useCurrentFrame()
  const captionsAt = React.useMemo(() => indexCaptions(subtitles), [subtitles])
  return captionsAt(frame).map(({ row, local }) =>
    <SubtitleText key={row.id || row.startFrame + ':' + row.text} row={row} frame={local} />)
}

/**
 * Remotion 的画面与声音合成器。正式渲染（registerMotionRoot）和兼容预览（Remotion Player）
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
  const gainAt = React.useMemo(() => createGainEvaluator(audio), [audio])
  return (
    <AbsoluteFill>
      {plan.bundledFonts && <style>{(plan.fontFaces || []).map(face => `@font-face{font-family:${JSON.stringify(face.family)};src:url(${JSON.stringify(staticFile('fonts/' + face.file))}) format("truetype");font-weight:${face.weight};font-style:${face.style};font-display:block}`).join('\n')}</style>}
      <MotionPicture plan={plan} assets={assets} scenes={scenes} />
      <SubtitleTrack subtitles={plan.subtitles} />
      {audio.map((cue) => {
        return (
          <Sequence key={cue.id} from={cue.from} durationInFrames={cue.durationInFrames}>
            <Audio
              src={staticFile(cue.file)}
              startFrom={Math.max(0, Math.round((Number(cue.trimStart) || 0) * fps))}
              loop={cue.loop === true}
              volume={(frame) => gainAt(cue, frame)}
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
