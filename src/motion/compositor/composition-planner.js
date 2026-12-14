import { evaluateFrame, pictureAt } from '../render-graph.js'
import { mediaFile, structuredDrawing } from '../source-adapters.js'

// Both the Remotion component and the hybrid compositor use this slice.
// A cached segment contains the picture and clip sound, not independent
// audio or subtitles. Preview-only sources must never reach final output.
export function pictureFrame(graph, frame, preview) {
  const segment = preview && graph.plan.previewSegments?.find((s) => s.start <= frame && frame < s.end)
  if (segment) {
    const clip = {
      id: 'cache:' + segment.file, recipeId: 'video', trackRole: 'main', file: segment.file,
      durationFrames: segment.end - segment.start, startFrame: segment.start, transform: { fit: 'fill' },
    }
    return { segment, layers: [{ clip, state: pictureAt(clip, frame), prewarmFrame: null }] }
  }
  return evaluateFrame(graph, frame)
}

export function activeCaptions(subtitles, frame) {
  const active = []
  for (const row of subtitles || []) {
    const start = Math.max(0, Number(row.startFrame) || 0)
    const end = Math.max(start + 1, Number(row.endFrame) || 0)
    if (frame >= start && frame < end) active.push({ row, local: frame - start })
  }
  return active
}

function isStructured(row) {
  return row.clip.recipeId === 'scene' ||
    row.hiddenElements?.length || Object.keys(row.clip.elementKeyframes || {}).length > 0
}

// A shared SVG element or a morph of two style palettes needs both sides
// in the same composition. Isolate those two layers, leave overlays alone.
export function frameRequests(picture) {
  const { layers, transition, blending, from, to } = picture
  const drawing = blending && transition.type === 'shared_element' && structuredDrawing(from) && structuredDrawing(to)
  const pair = blending && !drawing && ['shared_element', 'color_morph'].includes(transition.type)
  const requests = []
  let paired = false
  for (const row of layers) {
    const { clip } = row
    if (pair && row.part) {
      if (paired) continue
      paired = true
      requests.push({
        id: 'transition:' + transition.id, engine: 'remotion', resource: JSON.stringify([from.file, to.file]),
        clips: [from, to], transition, clip, state: row.state, role: 'main',
      })
      continue
    }
    const id = 'clip:' + clip.id
    const role = clip.trackRole === 'overlay' ? 'overlay' : 'main'
    if (structuredDrawing(clip)) {
      requests.push({ ...row, id, role, engine: 'svg', resource: clip.file })
    } else if (clip.recipeId === 'sequence' || clip.recipeId === 'graphic') {
      requests.push({ ...row, id, role, engine: clip.recipeId, resource: clip.sourceId || clip.id })
    } else if (isStructured(row)) {
      requests.push({ ...row, id, role, engine: 'remotion', resource: clip.sourceId || clip.file, clips: [clip] })
    } else {
      requests.push({ ...row, id, role, engine: clip.recipeId, resource: mediaFile(clip) })
    }
  }
  if (drawing) {
    // The two original layers hide the paired groups. Their shared box
    // travels above both backgrounds and below every overlay track.
    const overlay = requests.findIndex((row) => row.role === 'overlay')
    requests.splice(overlay < 0 ? requests.length : overlay, 0, {
      id: 'transition:' + transition.id, engine: 'shared-svg', role: 'main',
      resource: JSON.stringify([from.file, to.file]), clips: [from, to],
      transition, progress: picture.progress, clip: from,
    })
  }
  return requests
}

function textureCompatible({ row, output }) {
  const { clip } = row
  return output !== 'dom' && !clip.appearance &&
    !['scene', 'clip'].includes(clip.styleScope) && !/\.(gif|svg|avif|webp)$/i.test(row.resource)
}

// Group only contiguous textures. Crossing a DOM node or the main track's
// isolation boundary changes blending. Excess GPU groups use DOM surfaces
// without dropping a layer or opening more WebGL contexts.
export function groupSurfaces(surfaces, maxGpuGroups) {
  const groups = []
  const dissolve = surfaces.filter(({ row }) => row.effect?.mixBlendMode === 'plus-lighter')
  const canDissolve = dissolve.length === 2 && dissolve.every(textureCompatible)
  let count = 0
  for (const surface of surfaces) {
    const { role } = surface.row
    const last = groups.at(-1)
    if (textureCompatible(surface) && (!surface.row.effect || (canDissolve && dissolve.includes(surface)))) {
      if (last?.kind === 'gpu' && last.role === role) {
        last.layers.push(surface)
        continue
      }
      if (count < maxGpuGroups) {
        groups.push({ kind: 'gpu', role, slot: count++, layers: [surface] })
        continue
      }
    }
    groups.push({ kind: 'dom', role, layers: [surface] })
  }
  return groups
}
