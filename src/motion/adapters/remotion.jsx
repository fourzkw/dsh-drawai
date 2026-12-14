import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Player } from '@remotion/player'
import { MotionPicture } from '../motion-picture.jsx'

// One isolated React tree for the layer that actually needs a Remotion
// context. Never include the project's other tracks, subtitles or mixer.
// A nested movie may contain audio, so let the player run while it follows
// transport time. Paused, scrubbed and held frames must be exact.
export function registerRemotionSurface(registry, scenes) {
  function Picture({ plan, assets }) {
    return <MotionPicture plan={plan} assets={assets} scenes={scenes} />
  }

  registry.register('remotion', {
    output: 'dom',
    create(_initial, { signal, fail }) {
      const surface = document.createElement('div')
      surface.style.cssText = 'width:100%;height:100%;position:absolute;inset:0'
      const root = createRoot(surface)
      const ref = React.createRef()
      let mountedPlan = null
      function suspend() { ref.current?.pause() }
      function onError(error) { queueMicrotask(() => { if (!signal.aborted) fail(error) }) }
      return {
        renderFrame(row, time) {
          const { plan, frame, playing, exact, assets } = time
          const target = row.transition ? frame : row.state.projectFrame
          const live = playing && target === frame
          if (mountedPlan !== plan) {
            const subset = {
              ...plan, shots: row.clips, audio: [], subtitles: [], previewSegments: [],
              transitions: row.transition ? [row.transition] : [],
            }
            mountedPlan = plan
            flushSync(() => root.render(
              <Player ref={ref} component={Picture} inputProps={{ plan: subset, assets }}
                durationInFrames={plan.durationFrames} compositionWidth={plan.width} compositionHeight={plan.height}
                fps={plan.fps} initialFrame={target} controls={false} clickToPlay={false}
                acknowledgeRemotionLicense style={{ width: '100%', height: '100%' }}
                errorFallback={({ error }) => { onError(error); return null }} />,
            ))
          }
          const player = ref.current
          if (!player) return null
          if (!live && player.isPlaying()) player.pause()
          const delta = Math.abs(player.getCurrentFrame() - target)
          if (delta > (live && !exact ? 1 : 0)) flushSync(() => player.seekTo(target))
          if (live && !player.isPlaying() && target < plan.durationFrames - 1) player.play()
          return surface
        },
        suspend,
        dispose() { suspend(); root.unmount(); surface.remove() },
      }
    },
  })
}

export function createCaptionSurface(SubtitleText) {
  let root, last = []
  return {
    paint(parent, active) {
      if (active.length === last.length && active.every(({ row, local }, index) =>
        row === last[index].row && (!row.words?.length || local === last[index].local))) return
      last = active
      if (!root) root = createRoot(parent)
      flushSync(() => root.render(active.map(({ row, local }) =>
        <SubtitleText key={row.id || row.startFrame + ':' + row.text} row={row} frame={local} />)))
    },
    dispose() { root?.unmount() },
  }
}
