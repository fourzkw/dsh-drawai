import { evaluateFrame, pictureAt } from '../render-graph.js'
import { indexIntervals } from '../core/interval-index.js'
import { frameImage, graphicEngine, mediaFile, pictureDensity, structuredDrawing } from '../source-adapters.js'
import { mixedPalette } from './layer-style.js'

// Both the Remotion component and the hybrid compositor use this slice.
// A cached segment contains the picture and clip sound, not independent
// audio or subtitles. Preview-only sources must never reach final output.
export function pictureFrame(graph, frame, preview, playingPreview = false, rejected) {
  const segment = preview && graph.cachedAt(frame).find((entry) => !rejected?.has(entry.file))
  if (segment) {
    const clip = {
      id: 'cache:' + segment.file, recipeId: 'video', trackRole: 'main', file: segment.file,
      durationFrames: segment.end - segment.start, startFrame: segment.start, transform: { fit: 'fill' },
    }
    return { segment, layers: [{ clip, state: pictureAt(clip, frame), prewarmFrame: null }] }
  }
  return evaluateFrame(graph, frame, preview && playingPreview)
}

export function indexCaptions(subtitles) {
  const startOf = (row) => Math.max(0, Number(row.startFrame) || 0)
  const rows = indexIntervals(subtitles, startOf, (row, start) => Math.max(start + 1, Number(row.endFrame) || 0))
  return (frame) => rows(frame).map((row) => ({ row, local: frame - startOf(row) }))
}

function isStructured(row) {
  return row.clip.recipeId === 'scene' ||
    row.hiddenElements?.length || Object.keys(row.clip.elementKeyframes || {}).length > 0
}

// Palette transitions can be evaluated before mounting either side. A TSX
// component also reads its style through React props, so keep that pair in
// a single compatibility composition and leave all other layers alone.
export function frameRequests(picture) {
  const { layers, transition, blending, from, to } = picture
  const drawing = blending && transition.type === 'shared_element' && structuredDrawing(from) && structuredDrawing(to)
  const color = blending && transition.type === 'color_morph'
  const pair = (blending && !drawing && transition.type === 'shared_element') ||
    (color && [from, to].some((clip) => clip.recipeId === 'scene' && !clip.sceneModule))
  const palette = color && !pair ? mixedPalette(from, to, picture.progress) : null
  const requests = []
  let paired = false
  for (const layer of layers) {
    const row = palette && layer.part ? { ...layer, palette } : layer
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
      const engine = clip.recipeId === 'graphic' ? graphicEngine(clip.graphic) : clip.recipeId
      requests.push({ ...row, id, role, engine, resource: clip.sourceId || clip.id })
    } else if (clip.recipeId === 'scene' && clip.sceneModule) {
      requests.push({ ...row, id, role, engine: 'tsx', resource: clip.sceneModule.revision })
    } else if (isStructured(row)) {
      requests.push({ ...row, id, role, engine: 'remotion', resource: clip.sourceId || clip.file, clips: [clip] })
    } else if (frameImage(clip)) {
      requests.push({ ...row, id, role, engine: 'image-sequence', resource: clip.file })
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
  const { effect, blendMode } = clip.appearance || {}
  return output !== 'dom' && !row.palette && effect !== 'blur' && (!blendMode || blendMode === 'normal') &&
    !['scene', 'clip'].includes(clip.styleScope) && (row.engine === 'image-sequence' || !/\.(gif|svg|avif|webp)$/i.test(row.resource))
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
    if (textureCompatible(surface) && (!surface.row.effect || surface.row.wipe || (canDissolve && dissolve.includes(surface)))) {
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

// Count RGBA source textures and the target surface once per WebGL
// context. This is an admission estimate, not a driver VRAM measurement.
// A dissolve is moved as a group so its two inputs always blend together.
export function budgetSurfaces(groups, plan, limits = {}) {
  let bytes = 0, count = 0, limited = 0
  const output = []
  const scale = pictureDensity(plan)
  const width = Math.max(1, Math.round(plan.width * scale))
  const height = Math.max(1, Math.round(plan.height * scale))
  for (const group of groups) {
    if (group.kind !== 'gpu') { output.push(group); continue }
    let size = width * height * 4
    const unique = new Set(group.layers.map((layer) => layer.element))
    for (const el of unique) {
      const w = el.videoWidth || el.naturalWidth || el.width || 0
      const h = el.videoHeight || el.naturalHeight || el.height || 0
      size += w * h * 4
    }
    if (count >= limits.groups || bytes + size > limits.gpuBytes) {
      limited++
      for (const layer of group.layers) output.push({ kind: 'dom', role: group.role, layers: [layer] })
    } else {
      bytes += size
      output.push({ ...group, slot: count++ })
    }
  }
  return { groups: output, bytes, count, limited }
}
