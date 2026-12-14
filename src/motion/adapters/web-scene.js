import { validateWebScene, webSceneTime } from '../web-scene.js'

// CSS animations need layout to exist. Set their local times in the same
// synchronous presentation step that attached the ordered compositor layers.
export function createWebPlayer(element) {
  const host = document.createElement('div')
  host.style.cssText = 'all:initial;display:block;position:absolute;overflow:hidden;contain:strict;isolation:isolate;transform-origin:0 0;pointer-events:none;font-family:"Noto Sans SC",sans-serif'
  const shadow = host.attachShadow({ mode: 'closed' })
  element.appendChild(host)
  let scene, width, height, time = 0, timed, origins, editable, root, animations, disposed = false
  function layout() {
    if (!scene || disposed) return
    const w = element.clientWidth || width, h = element.clientHeight || height
    const k = Math.min(w / scene.width, h / scene.height)
    host.style.transform = 'translate(' + (w - scene.width * k) / 2 + 'px,' + (h - scene.height * k) / 2 + 'px) scale(' + k + ')'
  }
  const resize = new ResizeObserver(layout)
  resize.observe(element)

  function mount(next) {
    scene = validateWebScene(next)
    host.style.width = scene.width + 'px'
    host.style.height = scene.height + 'px'
    animations = []
    timed = []
    editable = []
    origins = new WeakMap()
    function build(row, origin) {
      if (typeof row === 'string') return document.createTextNode(row)
      const el = document.createElement(row.tag)
      for (const [attr, value] of Object.entries(row.attrs)) el.setAttribute(attr, value)
      const start = origin + Number(row.attrs['data-start'] || 0)
      const duration = Number(row.attrs['data-duration'] || 0)
      origins.set(el, start)
      if (start || duration) timed.push({ el, start, end: duration ? start + duration : Infinity })
      const field = row.attrs['data-editable']
      if (field) editable.push({ el, field })
      else for (const child of row.children) el.appendChild(build(child, start))
      return el
    }
    const styles = document.createElement('style')
    styles.textContent = '*{box-sizing:border-box} :host > :last-child{position:relative;width:100%;height:100%}\n' +
      scene.css + '\n* , *::before, *::after{animation-play-state:paused!important;transition:none!important}' +
      '[data-drawai-off],[data-drawai-off] *{visibility:hidden!important}'
    root = build(scene.root, 0)
    shadow.replaceChildren(styles, root)
  }
  return {
    paint(clip, frame, plan) {
      const graphic = clip.graphic
      if (scene !== graphic.scene) mount(graphic.scene)
      width = plan.width
      height = plan.height
      host.style.color = graphic.color
      host.style.background = graphic.background
      host.style.setProperty('--accent', graphic.accent)
      host.style.setProperty('--ink', graphic.color)
      for (const { el, field } of editable) if (el.textContent !== graphic[field]) el.textContent = graphic[field]
      time = webSceneTime(graphic, frame, plan.fps)
      for (const { el, start, end } of timed) el.toggleAttribute('data-drawai-off', time < start || time >= end)
    },
    present() {
      layout()
      // Reparenting (e.g. switching to the DOM fallback) can cancel CSS
      // animations. Refresh their handles after reattachment.
      if (!animations.length || animations.some((item) => item.animation.playState === 'idle')) {
        animations = root.getAnimations({ subtree: true }).map((animation) => {
          animation.pause()
          return { animation, start: origins.get(animation.effect.target) || 0 }
        })
      }
      for (const { animation, start } of animations) animation.currentTime = (time - start) * 1000
    },
    dispose() {
      disposed = true
      resize.disconnect()
      for (const { animation } of animations || []) animation.cancel()
      host.remove()
    },
  }
}
