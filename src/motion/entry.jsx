import React from 'react'
import { registerRoot, Composition, AbsoluteFill, Sequence, Audio, Img, OffthreadVideo, staticFile, delayRender, continueRender, cancelRender, useCurrentFrame } from 'remotion'
import { clipKeyframeValue, keyframeValueAt } from './keyframes.js'
const defaults = { plan: { width: 1280, height: 720, fps: 30, durationFrames: 90, shots: [], audio: [] }, assets: {} }
const svgCache = new Map()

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

/**
 * 片段可见窗口。外层 Sequence 按**源时长**铺开，所以 useVideoConfig().durationInFrames
 * 仍是整个场景的长度——右裁之后，场景自己的收尾动画不会提前；裁剪只在这里隐藏画面。
 * useCurrentFrame() 是源局部帧：时间轴起点对应 inOffset。
 */
function ClipGate({ clip, sourceLocal = false, children }) {
  const frame = useCurrentFrame()
  const inOffset = Math.max(0, Number(clip.inOffset) || 0)
  const duration = Math.max(1, Number(clip.durationFrames) || 1)
  if (sourceLocal ? (frame < inOffset || frame >= inOffset + duration) : frame >= duration) return null
  const localFrame = sourceLocal ? frame - inOffset : frame
  return children(localFrame)
}

function mediaTransformOf(clip, localFrame = 0) {
  const transform = clip && typeof clip.transform === 'object' ? clip.transform : {}
  const number = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback
  return {
    x: clipKeyframeValue(clip, 'transform.x', localFrame, number(transform.x, 0)),
    y: clipKeyframeValue(clip, 'transform.y', localFrame, number(transform.y, 0)),
    scale: Math.max(0.01, clipKeyframeValue(clip, 'transform.scale', localFrame, number(transform.scale, 1))),
    rotation: clipKeyframeValue(clip, 'transform.rotation', localFrame, number(transform.rotation, 0)),
    fit: ['contain', 'cover', 'fill'].includes(transform.fit) ? transform.fit : 'contain',
  }
}

function clipOpacityAt(clip, localFrame) {
  return Math.max(0, Math.min(1, clipKeyframeValue(clip, 'opacity', localFrame, clip.opacity === undefined ? 1 : Number(clip.opacity))))
}

function xmlAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

function safeSvgMarkup(markup) {
  return String(markup || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
}

function svgWithElementAnimations(markup, elementKeyframes, localFrame, fit) {
  const animation = elementKeyframes && typeof elementKeyframes === 'object' ? elementKeyframes : {}
  let svg = safeSvgMarkup(markup)
  const fitMode = fit === 'cover' ? 'xMidYMid slice' : fit === 'fill' ? 'none' : 'xMidYMid meet'
  svg = svg.replace(/<svg\b([^>]*)>/i, (_open, attrs) => {
    const cleaned = String(attrs).replace(/\s(width|height|preserveAspectRatio)="[^"]*"/gi, '')
    return '<svg' + cleaned + ' width="100%" height="100%" preserveAspectRatio="' + fitMode + '">'
  })
  for (const [elementId, rows] of Object.entries(animation)) {
    if (!Array.isArray(rows) || !rows.length) continue
    const id = String(elementId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp('<g\\b([^>]*\\bdata-node-id="' + id + '"[^>]*)>', 'i')
    svg = svg.replace(pattern, (_tag, attrs) => {
      const opacity = Math.max(0, Math.min(1, keyframeValueAt(rows, 'opacity', localFrame, 1)))
      const x = keyframeValueAt(rows, 'transform.x', localFrame, 0)
      const y = keyframeValueAt(rows, 'transform.y', localFrame, 0)
      const scale = Math.max(0.01, keyframeValueAt(rows, 'transform.scale', localFrame, 1))
      const rotation = keyframeValueAt(rows, 'transform.rotation', localFrame, 0)
      const style = 'opacity:' + opacity + ';transform:translate(' + x + 'px,' + y + 'px) scale(' + scale + ') rotate(' + rotation + 'deg);transform-box:fill-box;transform-origin:center;'
      const cleaned = String(attrs).replace(/\sstyle="[^"]*"/gi, '')
      return '<g' + cleaned + ' style="' + xmlAttr(style) + '">'
    })
  }
  return svg
}

function AnimatedElementImage({ clip, localFrame, transform }) {
  const [markup, setMarkup] = React.useState(() => svgCache.get(clip.file) || '')
  const [wait] = React.useState(() => svgCache.has(clip.file) ? null : delayRender('加载结构化 SVG 素材'))
  React.useEffect(() => {
    if (markup || wait === null) return
    let live = true
    fetch(staticFile(clip.file))
      .then((response) => {
        if (!response.ok) throw new Error('读取 SVG 失败：' + response.status)
        return response.text()
      })
      .then((value) => {
        svgCache.set(clip.file, value)
        if (live) setMarkup(value)
        continueRender(wait)
      })
      .catch((error) => cancelRender(error))
    return () => { live = false }
  }, [clip.file, markup, wait])
  if (!markup) return null
  const animated = svgWithElementAnimations(markup, clip.elementKeyframes, localFrame, transform.fit)
  return <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    dangerouslySetInnerHTML={{ __html: animated }} />
}

function MediaClip({ clip, localFrame }) {
  const transform = mediaTransformOf(clip, localFrame)
  const style = { width: '100%', height: '100%', objectFit: transform.fit, display: 'block' }
  return (
    <AbsoluteFill style={{ opacity: clipOpacityAt(clip, localFrame) }}>
      <AbsoluteFill style={{ transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale}) rotate(${transform.rotation}deg)`, transformOrigin: 'center' }}>
        {clip.recipeId === 'video'
          ? <OffthreadVideo src={staticFile(clip.file)} startFrom={Math.max(0, Number(clip.inOffset) || 0)} style={style} />
          : clip.elementKeyframes && Object.keys(clip.elementKeyframes).length
            ? <AnimatedElementImage key={clip.file} clip={clip} localFrame={localFrame} transform={transform} />
            : <Img src={staticFile(clip.file)} style={style} />}
      </AbsoluteFill>
    </AbsoluteFill>
  )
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
    <AbsoluteFill style={boxStyle}>
      <div style={innerStyle}>
        {words.length
          ? words.map((word, index) => {
            const active = frame >= Number(word.offsetFrames || 0) && frame < Number(word.offsetFrames || 0) + Math.max(1, Number(word.durationFrames) || 1)
            return <span key={index} style={active ? { color: style.highlightColor || '#ffd66b' } : undefined}>{word.text}</span>
          })
          : row.text}
      </div>
    </AbsoluteFill>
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
      {plan.shots.map((clip) => {
        const sourceId = clip.sourceId || clip.id
        const Component = scenes[sourceId]
        if (clip.recipeId === 'image' || clip.recipeId === 'video') {
          return (
            <Sequence key={clip.id} from={clip.startFrame} durationInFrames={Math.max(1, Number(clip.durationFrames) || 1)}>
              <ClipGate clip={clip}>
                {(localFrame) => <MediaClip clip={clip} localFrame={localFrame} />}
              </ClipGate>
            </Sequence>
          )
        }
        if (clip.recipeId !== 'scene' || !Component) throw new Error('场景组件缺失：' + sourceId)
        const allowed = Object.fromEntries((clip.referenceIds || []).map((id) => [id, assets[id] || []]))
        const duration = Math.max(1, Number(clip.durationFrames) || 1)
        const inOffset = Math.max(0, Number(clip.inOffset) || 0)
        const sceneDuration = Math.max(Number(clip.sceneDurationFrames) || 0, Number(clip.sourceDurationFrames) || duration, inOffset + duration)
        // 场景看到的 shot.durationFrames 是**源时间语义**（右裁仍保留原收尾、拉长按新长度），
        // 片段在时间轴上的长度另给 clipDurationFrames。
        const shot = { ...clip, id: sourceId, clipId: clip.id, durationFrames: sceneDuration,
          sourceDurationFrames: Number(clip.sourceDurationFrames) || sceneDuration,
          clipDurationFrames: duration, inOffset, anchors: clip.anchors || {} }
        return (
          <Sequence key={clip.id} from={clip.startFrame - inOffset} durationInFrames={sceneDuration}>
            <ClipGate clip={clip} sourceLocal>
              {(localFrame) => {
                const clipTransform = mediaTransformOf(clip, localFrame)
                return (
                  <AbsoluteFill style={{ opacity: clipOpacityAt(clip, localFrame) }}>
                    <AbsoluteFill style={{
                      transform: `translate(${clipTransform.x}px, ${clipTransform.y}px) scale(${clipTransform.scale}) rotate(${clipTransform.rotation}deg)`,
                      transformOrigin: 'center',
                    }}>
                      <Component shot={shot} anchors={clip.anchors || {}} assets={allowed} render={plan.render || {}} />
                    </AbsoluteFill>
                  </AbsoluteFill>
                )
              }}
            </ClipGate>
          </Sequence>
        )
      })}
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
