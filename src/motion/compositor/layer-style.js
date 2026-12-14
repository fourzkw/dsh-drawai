import { presentation } from '../source-adapters.js'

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
