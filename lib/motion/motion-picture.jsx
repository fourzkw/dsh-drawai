import React from 'react'
import { AbsoluteFill, Sequence, Freeze, Img, OffthreadVideo, staticFile, useCurrentFrame, useRemotionEnvironment, useVideoConfig, delayRender, continueRender, cancelRender } from 'remotion'
import { graphicTag, mountGraphic } from './adapters/graphic.js'
import { frameImage, graphicEngine, mediaFile } from './source-adapters.js'
import { createImageReader } from './adapters/image-sequence.js'
import { buildRenderGraph, pictureAt } from './render-graph.js'
import { layerStyles, mixedPalette } from './compositor/layer-style.js'
import { pictureFrame } from './compositor/composition-planner.js'
import { AnimatedElementImage, SharedElementPicture } from './structured-svg.jsx'

function GraphicPicture({ clip, frame, localFrame, previewQuality }) {
  const canvas = React.useRef(null)
  const player = React.useRef(null)
  const engine = graphicEngine(clip.graphic)
  const Surface = graphicTag(engine)
  const { width, height, fps } = useVideoConfig()
  const { isRendering } = useRemotionEnvironment()
  React.useLayoutEffect(() => {
    const instance = player.current = mountGraphic(canvas.current, engine, staticFile)
    return () => instance.dispose()
  }, [engine])
  React.useLayoutEffect(() => {
    const instance = player.current
    const handle = isRendering ? delayRender('等待动态图形') : null
    let active = true
    const release = () => { if (handle != null) continueRender(handle) }
    instance.paintStill(() => active, clip, frame, { width, height, fps, previewQuality }, localFrame).then((painted) => {
      if (!active || !painted) return
      instance.present()
      active = false
      release()
    }).catch((error) => {
      if (!active) return
      if (isRendering) cancelRender(error)
      else console.error(error)
    })
    return () => {
      if (active) release()
      active = false
    }
  }, [width, height, fps, frame, localFrame, clip, previewQuality, isRendering])
  return <Surface ref={canvas} style={{ display: 'block', position: 'relative', width: '100%', height: '100%' }} />
}

function ImageSequence({ file, frame, style }) {
  const { fps } = useVideoConfig()
  const { isRendering } = useRemotionEnvironment()
  const canvas = React.useRef(null)
  const reader = React.useRef(null)
  const [error, setError] = React.useState(null)
  React.useLayoutEffect(() => {
    const current = reader.current = createImageReader(canvas.current, staticFile(file), file)
    return () => current.dispose()
  }, [file])
  React.useLayoutEffect(() => {
    const current = reader.current
    const lookup = current.request(frame, fps)
    if (!lookup) { current.present(); return }
    const handle = isRendering ? delayRender('等待动图解码') : null
    let active = true
    const finish = () => {
      if (active && handle != null) continueRender(handle)
      active = false
    }
    lookup.then(() => {
      if (active) current.present()
      finish()
    }).catch((reason) => {
      if (!active) return
      if (isRendering) cancelRender(reason)
      else setError(reason)
      finish()
    })
    return finish
  }, [file, frame, fps, isRendering])
  if (error) throw error
  return <canvas ref={canvas} style={style} />
}

function MediaClip({ clip, localFrame, fit, held, prewarm, hiddenElements }) {
  const [failedWarmup, setFailedWarmup] = React.useState(null)
  const style = { width: '100%', height: '100%', objectFit: fit, display: 'block' }
  if (clip.recipeId === 'video') {
    const file = mediaFile(clip)
    // A speculative load failure must not take down the playing clip. Retry
    // normally at the cut, with the player's usual error reporting.
    if (prewarm && failedWarmup === file) return null
    return <OffthreadVideo src={staticFile(file)} playbackRate={clip.speed || 1} startFrom={Math.max(0, Number(clip.inOffset) || 0)} muted={held}
      transparent={clip.generator?.transparent === true}
      onError={prewarm ? () => setFailedWarmup(file) : undefined}
      pauseWhenBuffering={clip.preview === true ? false : undefined} style={style} />
  }
  if (hiddenElements.length || Object.keys(clip.elementKeyframes || {}).length) {
    return <AnimatedElementImage key={clip.file} clip={clip} localFrame={localFrame} fit={fit} hiddenElements={hiddenElements} />
  }
  if (frameImage(clip)) {
    return <ImageSequence key={clip.file} file={clip.file} frame={localFrame + (clip.inOffset || 0)} style={style} />
  }
  const file = mediaFile(clip)
  return <Img src={staticFile(file)} style={style} />
}

function ClipPicture({ clip, state, frame, assets, scenes, render, effect, palette, prewarmFrame, hiddenElements = [] }) {
  const duration = Math.max(1, Number(clip.durationFrames) || 1)
  const prewarm = prewarmFrame !== null
  const inOffset = Math.max(0, Number(clip.inOffset) || 0)
  const held = prewarm || state.projectFrame !== frame
  const { transform } = state
  const css = layerStyles(clip, state, effect, palette)
  const { style } = css
  const nested = clip.recipeId === 'sequence'
  const scene = clip.recipeId === 'scene'
  const sourceId = clip.sourceId || clip.id
  const Component = scenes[sourceId]
  if (scene && !Component) throw new Error('场景组件缺失：' + sourceId)
  if (!scene && !nested && !['image', 'video', 'graphic'].includes(clip.recipeId)) throw new Error('无法合成片段：' + clip.id)
  // Scene components keep source time and duration even when the clip is trimmed.
  const sourceDuration = Math.max(Number(clip.sceneDurationFrames) || 0, Number(clip.sourceDurationFrames) || duration, inOffset + duration)
  const allowed = scene ? Object.fromEntries((clip.referenceIds || []).map((id) => [id, assets[id] || []])) : {}
  const shot = { ...clip, id: sourceId, clipId: clip.id, durationFrames: sourceDuration,
    sourceDurationFrames: Number(clip.sourceDurationFrames) || sourceDuration, clipDurationFrames: duration,
    inOffset, anchors: clip.anchors || {}, resolvedStyle: style }
  return (
    <AbsoluteFill data-drawai-prewarm={prewarm ? '' : undefined}
      style={prewarm ? { opacity: 0, pointerEvents: 'none' } : css.outer}>
      <Freeze active={held} frame={state.projectFrame}>
        <Sequence from={clip.startFrame - (scene ? inOffset : 0)} durationInFrames={scene ? sourceDuration : duration}>
          <AbsoluteFill style={css.opacity}>
            <AbsoluteFill style={css.transform}>
              <AbsoluteFill style={css.crop}>
              {nested ? <Sequence from={-inOffset} durationInFrames={clip.sourceDurationFrames}>
                <MotionPicture plan={{ ...clip.childPlan, render, previewQuality: render.preview?.quality }} assets={assets} scenes={scenes} />
              </Sequence> : scene
                ? <Component parameters={clip.parameters || {}} shot={shot} anchors={shot.anchors} assets={allowed} render={render} style={style} />
                : clip.recipeId === 'graphic'
                ? <GraphicPicture clip={clip} frame={state.sourceFrame} localFrame={state.frame} previewQuality={render.preview?.quality} />
                : <MediaClip clip={clip} localFrame={state.frame} fit={transform.fit} held={held} prewarm={prewarm} hiddenElements={hiddenElements} />}
              </AbsoluteFill>
            </AbsoluteFill>
          </AbsoluteFill>
        </Sequence>
      </Freeze>
    </AbsoluteFill>
  )
}

const LOW_SCENE_PREVIEW = Object.freeze({ quality: 'low', resolutionScale: 0.5, maxMultisamples: 0, waitForGpu: false })

export function sceneRenderOptions(render, previewQuality, isPreview) {
  const base = render || {}
  return isPreview && previewQuality === 'low' ? { ...base, preview: LOW_SCENE_PREVIEW } : base
}

export function MotionPicture({ plan, assets, scenes }) {
  const frame = useCurrentFrame()
  const { isPlayer, isRendering } = useRemotionEnvironment()
  const render = React.useMemo(() => sceneRenderOptions(plan.render, plan.previewQuality, isPlayer && !isRendering),
    [plan.render, plan.previewQuality, isPlayer, isRendering])
  const graph = React.useMemo(() => buildRenderGraph(plan, isPlayer && !isRendering), [plan, isPlayer, isRendering])
  const { segment, layers, transition, from, to, blending, shared, progress } = pictureFrame(graph, frame, isPlayer && !isRendering)
  if (segment) return <Sequence key={segment.file} from={segment.start} durationInFrames={segment.end - segment.start}>
    <OffthreadVideo src={staticFile(segment.file)} style={{ width: '100%', height: '100%' }} />
  </Sequence>
  const palette = blending && transition.type === 'color_morph' ? mixedPalette(from, to, progress) : undefined
  const draw = ({ clip, state, effect, part, hiddenElements, prewarmFrame }) => (
    <ClipPicture key={clip.id} clip={clip} state={state} frame={frame} assets={assets} scenes={scenes}
      render={render} prewarmFrame={prewarmFrame} effect={effect} palette={part ? palette : undefined} hiddenElements={hiddenElements} />
  )
  return (
    <>
      <AbsoluteFill style={{ isolation: 'isolate' }}>
        {layers.filter(({ clip }) => clip.trackRole !== 'overlay').map(draw)}
        {shared ? <SharedElementPicture key={JSON.stringify([transition.id, from.file, to.file])}
          transition={transition} from={from} to={to} fromState={pictureAt(from, frame)} toState={pictureAt(to, frame)}
          width={plan.width} height={plan.height} progress={progress} /> : null}
      </AbsoluteFill>
      {layers.filter(({ clip }) => clip.trackRole === 'overlay').map(draw)}
    </>
  )
}
