import { presentation } from '../source-adapters.js'

// The style resolver normalizes project, scene and clip swatches to hex.
// Expand shorthand once per endpoint, including CSS four-digit alpha.
function swatch(value) {
  if (typeof value !== 'string' || !/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return null
  const full = value.length <= 5 ? value.slice(1).replace(/./g, '$&$&') : value.slice(1)
  const [r, g, b, a = 255] = full.match(/../g).map((v) => parseInt(v, 16))
  return [r, g, b, a]
}

export function mixedPalette(from, to, progress) {
  const left = from.resolvedStyle?.palette || {}, right = to.resolvedStyle?.palette || {}
  const entries = []
  for (const key of Object.keys(left)) {
    const a = swatch(left[key]), b = swatch(right[key])
    if (!a || !b) continue
    const values = a.map((start, i) => {
      const v = start + (b[i] - start) * progress
      return i === 3 ? Math.round(v * 1000 / 255) / 1000 : Math.round(v)
    })
    entries.push([key, 'rgba(' + values.join(', ') + ')'])
  }
  return Object.fromEntries(entries)
}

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

// CSS order matters: crop before mask/filter, transform the result, then
// apply opacity and the transition in project coordinates.
export function layerStyles(clip, state, effect, palette) {
  const { transform } = state
  const appearance = presentation(clip)
  const style = palette ? { ...clip.resolvedStyle, palette: { ...clip.resolvedStyle?.palette, ...palette } } : clip.resolvedStyle
  const background = clip.trackRole !== 'overlay' &&
    (clip.recipeId === 'scene' || !!palette || clip.styleScope === 'scene' || clip.styleScope === 'clip')
  return {
    style,
    outer: { mixBlendMode: appearance.blendMode, ...effect },
    opacity: { opacity: state.opacity },
    transform: {
      ...styleCss(style, background),
      transform: 'translate(' + transform.x + 'px, ' + transform.y + 'px) scale(' + transform.scale + ') rotate(' + transform.rotation + 'deg)',
      transformOrigin: 'center', filter: appearance.filter, clipPath: appearance.clipPath,
    },
    crop: { clipPath: appearance.inset },
  }
}
