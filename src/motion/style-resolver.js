import { mgStyleCatalog } from './style-catalog.js'

export const builtinMotionStyles = mgStyleCatalog.styles
const bySlug = new Map(builtinMotionStyles.map((style) => [style.slug, style]))
const MAP_FIELDS = ['palette', 'fonts', 'rhythm']
const RECIPE_FIELDS = ['engine', 'engines', 'engineNote', 'engineFiles', 'motion', 'signature']
const PALETTE_ROLES = {
  page: ['page', 'background', 'paper', 'bg'],
  surface: ['surface', 'card'],
  field: ['field', 'panel'],
  text: ['text', 'foreground', 'ink', 'fg'],
  muted: ['muted', 'secondary', 'dust'],
  accent: ['accent', 'highlight', 'stamp'],
  border: ['border', 'rule', 'line'],
}
const COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const record = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {}

function paletteOf(style) {
  const palette = record(style.palette)
  const colors = Object.fromEntries(Object.entries(palette)
    .filter(([, value]) => typeof value === 'string' && COLOR.test(value.trim()))
    .map(([key, value]) => [key, value.trim()]))
  for (const [role, aliases] of Object.entries(PALETTE_ROLES)) {
    const color = [...aliases.map((key) => palette[key]), ...aliases.map((key) => style[key])]
      .find((value) => typeof value === 'string' && COLOR.test(value.trim()))
    for (const alias of aliases) delete colors[alias]
    if (color) colors[role] = color.trim()
  }
  return colors
}

function mergeStyles(base, override) {
  const result = { ...base, ...override }
  for (const key of MAP_FIELDS) {
    if (base[key] || override[key]) result[key] = { ...record(base[key]), ...record(override[key]) }
  }
  return result
}

function withStyleLayer(base, slug, raw) {
  const patch = record(raw)
  if (!slug && !Object.keys(patch).length) return base
  const builtin = bySlug.get(slug)
  const inherited = { ...base }
  if (slug && slug !== base?.slug) {
    for (const key of RECIPE_FIELDS) delete inherited[key]
    for (const key of ['name', 'slug', 'commit']) delete inherited[key]
  }
  const recipe = builtin ? {
    name: builtin.name, commit: mgStyleCatalog.commit, palette: paletteOf(builtin),
    fonts: builtin.fonts, rhythm: builtin.rhythm,
    ...Object.fromEntries(RECIPE_FIELDS.map((key) => [key, builtin[key]])),
  } : {}
  const local = { ...patch, palette: paletteOf(patch) }
  if (patch.engine !== undefined && patch.engines === undefined) local.engines = patch.engine ? [patch.engine] : []
  return { ...mergeStyles(mergeStyles(inherited, recipe), local), ...(slug ? { slug } : {}) }
}

export function resolveTimelineStyles(timeline, legacyTheme) {
  const theme = Object.hasOwn(timeline, 'theme') ? timeline.theme : legacyTheme
  const projectStyle = { ...timeline.style }
  const preset = bySlug.get(projectStyle.slug)
  if (preset) {
    if (!projectStyle.engine) delete projectStyle.engine
    if (!projectStyle.engines?.length) projectStyle.engines = preset.engines
    if (!projectStyle.engineFiles?.length) delete projectStyle.engineFiles
    if (!projectStyle.engineNote) delete projectStyle.engineNote
  }
  const project = withStyleLayer(withStyleLayer(null, projectStyle.slug, projectStyle), '',
    theme?.tokens || theme?.fonts ? { palette: theme.tokens, fonts: theme.fonts } : null)
  const scenes = new Map((timeline.scenes || []).map((scene) => [scene.id, {
    style: withStyleLayer(project, scene.styleSlug, scene.style),
    scope: scene.styleSlug || Object.keys(record(scene.style)).length ? 'scene' : 'project',
  }]))
  return {
    project,
    scene: (id) => scenes.get(id)?.style ?? project,
    clip(clip) {
      const scene = scenes.get(clip.sceneId)
      const parent = scene?.style ?? project
      if (clip.styleSlug || Object.keys(record(clip.style)).length) {
        return { resolvedStyle: withStyleLayer(parent, clip.styleSlug, clip.style), styleScope: 'clip' }
      }
      return { resolvedStyle: parent, styleScope: scene?.scope || 'project' }
    },
  }
}

/** A named style owns its engine, signature and motion recipe. Token patches can inherit those fields. */
export function styleSelectionPatch(current, style, { styleSlug, replace } = {}) {
  const changed = styleSlug !== undefined && (styleSlug || '') !== (current?.styleSlug || '')
  const base = changed || replace ? {} : record(current?.style)
  const patch = record(style)
  // Normalize aliases within each patch so a later background can override an earlier page.
  const palette = paletteOf(patch)
  if (Object.hasOwn(patch, 'palette') || Object.keys(palette).length) {
    return mergeStyles({ ...base, palette: paletteOf(base) }, { ...patch, palette })
  }
  return mergeStyles(base, patch)
}

export function styleFontFamilies(styles) {
  return new Set(styles.flatMap((style) => Object.values(record(style?.fonts)))
    .filter((value) => typeof value === 'string')
    .flatMap((value) => value.split(',').map((family) => family.trim().replace(/^['"]|['"]$/g, '').toLowerCase()).filter(Boolean)))
}

export function timelineStyleFontFamilies(timeline) {
  const styles = resolveTimelineStyles(timeline)
  return styleFontFamilies([styles.project, ...timeline.tracks.flatMap((track) => track.clips.map((clip) => styles.clip(clip).resolvedStyle))])
}
