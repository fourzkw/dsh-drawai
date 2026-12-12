import React from 'react'
import { AbsoluteFill, Sequence, Freeze, Img, OffthreadVideo, staticFile, useCurrentFrame, useRemotionEnvironment, interpolateColors } from 'remotion'
import { clipKeyframeValue, easeProgress } from './keyframes.js'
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
    const file = clip.preview === true && clip.previewVideo ? clip.previewVideo : clip.file
    // A speculative load failure must not take down the playing clip. Retry
    // normally at the cut, with the player's usual error reporting.
    if (prewarm && failedWarmup === file) return null
    return <OffthreadVideo src={staticFile(file)} startFrom={Math.max(0, Number(clip.inOffset) || 0)} muted={held}
      onError={prewarm ? () => setFailedWarmup(file) : undefined}
      pauseWhenBuffering={clip.preview === true ? false : undefined} style={style} />
  }
  if (hiddenElements.length || Object.keys(clip.elementKeyframes || {}).length) {
    return <AnimatedElementImage key={clip.file} clip={clip} localFrame={localFrame} fit={fit} hiddenElements={hiddenElements} />
  }
  const file = clip.preview === true && clip.previewFile ? clip.previewFile : clip.file
  return <Img src={staticFile(file)} style={style} />
}

function pictureAt(clip, frame) {
  const duration = Math.max(1, Number(clip.durationFrames) || 1)
  const local = Math.max(0, Math.min(duration - 1, frame - clip.startFrame))
  const raw = clip.transform || {}
  const number = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback
  const transform = {
    x: clipKeyframeValue(clip, 'transform.x', local, number(raw.x, 0)),
    y: clipKeyframeValue(clip, 'transform.y', local, number(raw.y, 0)),
    scale: Math.max(0.01, clipKeyframeValue(clip, 'transform.scale', local, number(raw.scale, 1))),
    rotation: clipKeyframeValue(clip, 'transform.rotation', local, number(raw.rotation, 0)),
    fit: ['contain', 'cover', 'fill'].includes(raw.fit) ? raw.fit : 'contain',
  }
  return {
    frame: local, projectFrame: clip.startFrame + local, transform,
    opacity: Math.max(0, Math.min(1, clipKeyframeValue(clip, 'opacity', local, number(clip.opacity, 1)))),
  }
}

function ClipPicture({ clip, frame, assets, scenes, render, effect, palette, prewarmFrame, hiddenElements = [] }) {
  const duration = Math.max(1, Number(clip.durationFrames) || 1)
  const prewarm = prewarmFrame !== null
  const state = pictureAt(clip, prewarmFrame ?? frame)
  const inOffset = Math.max(0, Number(clip.inOffset) || 0)
  const held = prewarm || state.projectFrame !== frame
  const { transform } = state
  const style = palette ? { ...clip.resolvedStyle, palette: { ...clip.resolvedStyle?.palette, ...palette } } : clip.resolvedStyle
  const scene = clip.recipeId === 'scene'
  const sourceId = clip.sourceId || clip.id
  const Component = scenes[sourceId]
  if (scene && !Component) throw new Error('场景组件缺失：' + sourceId)
  if (!scene && !['image', 'video'].includes(clip.recipeId)) throw new Error('无法合成片段：' + clip.id)
  // Scene components keep source time and duration even when the clip is trimmed.
  const sourceDuration = Math.max(Number(clip.sceneDurationFrames) || 0, Number(clip.sourceDurationFrames) || duration, inOffset + duration)
  const allowed = scene ? Object.fromEntries((clip.referenceIds || []).map((id) => [id, assets[id] || []])) : {}
  const shot = { ...clip, id: sourceId, clipId: clip.id, durationFrames: sourceDuration,
    sourceDurationFrames: Number(clip.sourceDurationFrames) || sourceDuration, clipDurationFrames: duration,
    inOffset, anchors: clip.anchors || {}, resolvedStyle: style }
  return (
    <AbsoluteFill data-drawai-prewarm={prewarm ? '' : undefined}
      style={prewarm ? { opacity: 0, pointerEvents: 'none' } : effect}>
      <Freeze active={held} frame={state.projectFrame}>
        <Sequence from={clip.startFrame - (scene ? inOffset : 0)} durationInFrames={scene ? sourceDuration : duration}>
          <AbsoluteFill style={{ opacity: state.opacity }}>
            <AbsoluteFill style={{
              ...styleCss(style, clip.trackRole !== 'overlay' && (scene || !!palette || clip.styleScope === 'scene' || clip.styleScope === 'clip')),
              transform: 'translate(' + transform.x + 'px, ' + transform.y + 'px) scale(' + transform.scale + ') rotate(' + transform.rotation + 'deg)',
              transformOrigin: 'center',
            }}>
              {scene
                ? <Component shot={shot} anchors={shot.anchors} assets={allowed} render={render} style={style} />
                : <MediaClip clip={clip} localFrame={state.frame} fit={transform.fit} held={held} prewarm={prewarm} hiddenElements={hiddenElements} />}
            </AbsoluteFill>
          </AbsoluteFill>
        </Sequence>
      </Freeze>
    </AbsoluteFill>
  )
}

function transitionEffect(transition, incoming, progress) {
  if (transition.type !== 'wipe') return { opacity: incoming ? progress : 1 - progress, mixBlendMode: 'plus-lighter' }
  const visible = progress * 100 + '%'
  const remaining = (1 - progress) * 100 + '%'
  const slices = {
    left: [0, incoming ? remaining : 0, 0, incoming ? 0 : visible],
    right: [0, incoming ? 0 : visible, 0, incoming ? remaining : 0],
    up: [incoming ? remaining : 0, 0, incoming ? 0 : visible, 0],
    down: [incoming ? 0 : visible, 0, incoming ? remaining : 0, 0],
  }
  return { clipPath: 'inset(' + slices[transition.direction].join(' ') + ')' }
}

function mixedPalette(from, to, progress) {
  const left = from.resolvedStyle?.palette || {}
  const right = to.resolvedStyle?.palette || {}
  return Object.fromEntries(Object.keys(left).filter((key) => Object.hasOwn(right, key))
    .map((key) => [key, interpolateColors(progress, [0, 1], [left[key], right[key]])]))
}

// Only the next workbench video gets an extra decoder. A transition can expose
// the incoming clip before its cut; at progress 0 it must still be hidden.
function previewVideoSchedule(plan) {
  const incoming = new Map((plan.transitions || []).map((row) =>
    [row.toClipId, row.easing === 'step' ? row.endFrame - 1 : row.startFrame + 1]))
  return plan.shots.filter((clip) => clip.preview === true && clip.recipeId === 'video')
    .map((clip) => ({ clip, first: incoming.get(clip.id) ?? clip.startFrame }))
    .sort((a, b) => a.first - b.first || Number(a.clip.trackRole === 'overlay') - Number(b.clip.trackRole === 'overlay'))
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
  const schedule = React.useMemo(() => isPlayer && !isRendering ? previewVideoSchedule(plan) : [], [isPlayer, isRendering, plan])
  const next = schedule.find(({ first }) => first > frame)
  const prewarm = next && next.first - frame <= plan.fps ? next : null
  const transition = plan.transitions?.find((row) => frame >= row.startFrame && frame < row.endFrame)
  const from = transition && plan.shots.find((clip) => clip.id === transition.fromClipId)
  const to = transition && plan.shots.find((clip) => clip.id === transition.toClipId)
  const progress = from && to ? easeProgress((frame - transition.startFrame) / (transition.durationFrames - 1), transition.easing) : null
  const blending = progress > 0 && progress < 1
  const shared = blending && transition.type === 'shared_element'
  const palette = blending && transition.type === 'color_morph' ? mixedPalette(from, to, progress) : undefined
  const draw = (clip) => {
    const incoming = clip === to
    const part = progress !== null && (incoming || clip === from)
    const prewarmFrame = prewarm?.clip === clip ? prewarm.first : null
    if (prewarmFrame === null) {
      if (part && (incoming ? progress === 0 : progress === 1)) return null
      if (!part && (frame < clip.startFrame || frame >= clip.startFrame + Math.max(1, Number(clip.durationFrames) || 1))) return null
    }
    // Reuse the same keyed video and Freeze it muted at the trimmed first frame.
    return <ClipPicture key={clip.id} clip={clip} frame={frame} assets={assets} scenes={scenes} render={render} prewarmFrame={prewarmFrame}
      effect={part ? transitionEffect(transition, incoming, progress) : undefined} palette={part ? palette : undefined}
      hiddenElements={part && shared ? transition.elements.map((pair) => incoming ? pair.toElementId : pair.fromElementId) : undefined} />
  }
  return (
    <>
      <AbsoluteFill style={{ isolation: 'isolate' }}>
        {plan.shots.filter((clip) => clip.trackRole !== 'overlay').map(draw)}
        {shared ? <SharedElementPicture key={JSON.stringify([transition.id, from.file, to.file])}
          transition={transition} from={from} to={to} fromState={pictureAt(from, frame)} toState={pictureAt(to, frame)}
          width={plan.width} height={plan.height} progress={progress} /> : null}
      </AbsoluteFill>
      {plan.shots.filter((clip) => clip.trackRole === 'overlay').map(draw)}
    </>
  )
}
