import React from 'react'
import { AbsoluteFill, Sequence, Freeze, Img, OffthreadVideo, staticFile, useCurrentFrame, useRemotionEnvironment, interpolateColors } from 'remotion'
import { presentation, mediaFile } from './source-adapters.js'
import { buildRenderGraph, evaluateFrame, pictureAt } from './render-graph.js'
import { AnimatedElementImage, SharedElementPicture } from './structured-svg.jsx'

function styleCss(style, background) {
  const css = {}
  for (const [key, value] of Object.entries(style?.palette || {})) {
    if (/^[a-z][a-z0-9-]*$/i.test(key)) css['--drawai-style-' + key] = value
  }
  for (const key of ['display', 'text', 'mono']) {
    if (typeof style?.fonts?.[key] === 'string') css['--drawai-style-font-' + key] = style.fonts[key]
  }
  if (style?.palette?.text) css.color = style.palette.text
  if (style?.fonts?.text) css.fontFamily = style.fonts.text
  if (background && style?.palette?.page) css.backgroundColor = style.palette.page
  return css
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
      onError={prewarm ? () => setFailedWarmup(file) : undefined}
      pauseWhenBuffering={clip.preview === true ? false : undefined} style={style} />
  }
  if (hiddenElements.length || Object.keys(clip.elementKeyframes || {}).length) {
    return <AnimatedElementImage key={clip.file} clip={clip} localFrame={localFrame} fit={fit} hiddenElements={hiddenElements} />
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
  const appearance = presentation(clip)
  const style = palette ? { ...clip.resolvedStyle, palette: { ...clip.resolvedStyle?.palette, ...palette } } : clip.resolvedStyle
  const nested = clip.recipeId === 'sequence'
  const scene = clip.recipeId === 'scene'
  const sourceId = clip.sourceId || clip.id
  const Component = scenes[sourceId]
  if (scene && !Component) throw new Error('场景组件缺失：' + sourceId)
  if (!scene && !nested && !['image', 'video'].includes(clip.recipeId)) throw new Error('无法合成片段：' + clip.id)
  // Scene components keep source time and duration even when the clip is trimmed.
  const sourceDuration = Math.max(Number(clip.sceneDurationFrames) || 0, Number(clip.sourceDurationFrames) || duration, inOffset + duration)
  const allowed = scene ? Object.fromEntries((clip.referenceIds || []).map((id) => [id, assets[id] || []])) : {}
  const shot = { ...clip, id: sourceId, clipId: clip.id, durationFrames: sourceDuration,
    sourceDurationFrames: Number(clip.sourceDurationFrames) || sourceDuration, clipDurationFrames: duration,
    inOffset, anchors: clip.anchors || {}, resolvedStyle: style }
  return (
    <AbsoluteFill data-drawai-prewarm={prewarm ? '' : undefined}
      style={prewarm ? { opacity: 0, pointerEvents: 'none' } : { mixBlendMode: appearance.blendMode, ...effect }}>
      <Freeze active={held} frame={state.projectFrame}>
        <Sequence from={clip.startFrame - (scene ? inOffset : 0)} durationInFrames={scene ? sourceDuration : duration}>
          <AbsoluteFill style={{ opacity: state.opacity }}>
            <AbsoluteFill style={{
              ...styleCss(style, clip.trackRole !== 'overlay' && (scene || !!palette || clip.styleScope === 'scene' || clip.styleScope === 'clip')),
              transform: 'translate(' + transform.x + 'px, ' + transform.y + 'px) scale(' + transform.scale + ') rotate(' + transform.rotation + 'deg)',
              transformOrigin: 'center', filter: appearance.filter, clipPath: appearance.clipPath,
            }}>
              <AbsoluteFill style={{ clipPath: appearance.inset }}>
              {nested ? <Sequence from={-inOffset} durationInFrames={clip.sourceDurationFrames}>
                <MotionPicture plan={{ ...clip.childPlan, render, previewQuality: render.preview?.quality }} assets={assets} scenes={scenes} />
              </Sequence> : scene
                ? <Component parameters={clip.parameters || {}} shot={shot} anchors={shot.anchors} assets={allowed} render={render} style={style} />
                : <MediaClip clip={clip} localFrame={state.frame} fit={transform.fit} held={held} prewarm={prewarm} hiddenElements={hiddenElements} />}
              </AbsoluteFill>
            </AbsoluteFill>
          </AbsoluteFill>
        </Sequence>
      </Freeze>
    </AbsoluteFill>
  )
}

function mixedPalette(from, to, progress) {
  const left = from.resolvedStyle?.palette || {}
  const right = to.resolvedStyle?.palette || {}
  return Object.fromEntries(Object.keys(left).filter((key) => Object.hasOwn(right, key))
    .map((key) => [key, interpolateColors(progress, [0, 1], [left[key], right[key]])]))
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
  const segment = isPlayer && !isRendering && plan.previewSegments?.find((s) => s.start <= frame && frame < s.end)
  if (segment) return <Sequence key={segment.file} from={segment.start} durationInFrames={segment.end - segment.start}>
    <OffthreadVideo src={staticFile(segment.file)} style={{ width: '100%', height: '100%' }} />
  </Sequence>
  const { layers, transition, from, to, blending, shared, progress } = evaluateFrame(graph, frame)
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
