import { validateWebScene, webSceneTime } from '../web-scene.js'
import { elementTransform } from '../keyframes.js'
import { webTweenPose } from '../web-tweens.js'
import { vectorChannels, vectorNamespace } from '../web-vector.js'

// Use individual CSS transforms to keep the template's transform animation
// running. Only take ownership of properties with a clip-local channel.
function paintLayer({ el, id, saved }, clip, localFrame) {
  const rows = Object.hasOwn(clip.elementKeyframes || {}, id) ? clip.elementKeyframes[id] : null
  if (!rows && !saved.size) return
  const pose = elementTransform(clip, id, localFrame)
  const styles = el.style
  const apply = (name, value, active) => {
    if (active) {
      if (!saved.has(name)) saved.set(name, [styles.getPropertyValue(name), styles.getPropertyPriority(name)])
      styles.setProperty(name, value, 'important')
    } else if (saved.has(name)) {
      const [old, priority] = saved.get(name)
      if (old) styles.setProperty(name, old, priority)
      else styles.removeProperty(name)
      saved.delete(name)
    }
  }
  const has = (key) => rows?.some((row) => row.property === key)
  el.toggleAttribute('data-drawai-motion', !!rows?.some((row) => row.property.startsWith('transform.')))
  apply('translate', pose.x + 'px ' + pose.y + 'px', has('transform.x') || has('transform.y'))
  apply('rotate', pose.rotation + 'deg', has('transform.rotation'))
  apply('scale', String(pose.scale), has('transform.scale'))
  apply('opacity', String(pose.opacity), has('opacity'))
}

function paintTweens({ el, id, tracks }, clip, time) {
  const pose = webTweenPose(tracks, time)
  const { x = 0, y = 0, xPercent = 0, yPercent = 0, rotation = 0, rotationX = 0,
    rotationY = 0, skewX = 0, skewY = 0, scaleX = 1, scaleY = 1, opacity } = pose
  if (opacity !== undefined && !clip.elementKeyframes?.[id]?.some((k) => k.property === 'opacity'))
    el.style.opacity = String(opacity)
  for (const field of vectorChannels) {
    if (pose[field] !== undefined) el.style[field] = String(field === 'strokeWidth' ? Math.max(0, pose[field]) : pose[field])
  }
  const keys = Object.keys(pose)
  for (const field of keys) if (field.startsWith('attr.')) el.setAttribute(field.slice(5), String(pose[field]))
  if (keys.some((field) => field !== 'opacity' && !field.startsWith('attr.') && !vectorChannels.includes(field))) {
    // Percent translation uses the target's own dimensions, not the stage.
    // Keep the 3-D rotations ahead of skew and scale even when seeking back.
    el.style.transform = (xPercent || yPercent ? 'translate(' + xPercent + '%,' + yPercent + '%) ' : '') +
      'translate(' + x + 'px,' + y + 'px) rotate(' + rotation + 'deg) ' +
      (rotationY ? 'rotateY(' + rotationY + 'deg) ' : '') +
      (rotationX ? 'rotateX(' + rotationX + 'deg) ' : '') +
      (skewX || skewY ? 'skew(' + skewX + 'deg,' + skewY + 'deg) ' : '') +
      'scale(' + scaleX + ',' + scaleY + ')'
  }
}

// CSS animations need layout to exist. Set their local times in the same
// synchronous presentation step that attached the ordered compositor layers.
export function createWebPlayer(element, urlOf) {
  const host = document.createElement('div')
  host.style.cssText = 'all:initial;display:block;position:absolute;overflow:hidden;contain:strict;isolation:isolate;transform-origin:0 0;pointer-events:none;font-family:"Noto Sans SC",sans-serif'
  const shadow = host.attachShadow({ mode: 'closed' })
  element.appendChild(host)
  let scene, width, height, time = 0, timed, origins, editable, layers, root, animations, disposed = false
  function layout() {
    if (!scene || disposed) return
    const w = element.clientWidth || width, h = element.clientHeight || height
    const k = Math.min(w / scene.width, h / scene.height)
    host.style.transform = 'translate(' + (w - scene.width * k) / 2 + 'px,' + (h - scene.height * k) / 2 + 'px) scale(' + k + ')'
  }
  const resize = new ResizeObserver(layout)
  resize.observe(element)

  let images = [], pending, imageError, mountedAssets, generation = 0
  function release() {
    ++generation
    for (const img of images) img.removeAttribute(img.namespaceURI === vectorNamespace ? 'href' : 'src')
    pending = imageError = mountedAssets = scene = undefined
    images = []
  }
  function mount(next, files) {
    release()
    const token = generation
    const parsed = validateWebScene(next)
    scene = parsed
    mountedAssets = files
    host.style.width = scene.width + 'px'
    host.style.height = scene.height + 'px'
    animations = []
    timed = []
    editable = []
    layers = []
    origins = new WeakMap()
    function build(row, origin, insideSvg = false) {
      if (typeof row === 'string') return document.createTextNode(row)
      const svg = insideSvg || row.tag === 'svg'
      const el = svg ? document.createElementNS(vectorNamespace, row.tag) : document.createElement(row.tag)
      for (const [attr, value] of Object.entries(row.attrs)) el.setAttribute(attr, value)
      if (row.tag === 'img' || row.tag === 'image') {
        const slot = row.attrs['data-slot']
        if (!urlOf || !files || !Object.hasOwn(files, slot)) throw Error('HTML 图片未登记 ' + slot)
        // No HTML attribute can name a URL. Only the compiled plan maps
        // these slots to validated project files via the host resolver.
        const url = urlOf(files[slot])
        if (svg) el.setAttribute('href', url)
        else el.src = url
        images.push(el)
      }
      const start = origin + Number(row.attrs['data-start'] || 0)
      const duration = Number(row.attrs['data-duration'] || 0)
      origins.set(el, start)
      if (start || duration) timed.push({ el, start, end: duration ? start + duration : Infinity })
      const field = row.attrs['data-editable']
      const id = row.attrs['data-layer'] || field
      if (id) layers.push({ id, el, saved: new Map(), tracks: scene.motion?.filter((track) => track.layer === id) })
      if (field) editable.push({ el, field })
      else for (const child of row.children) el.appendChild(build(child, start, svg))
      return el
    }
    const styles = document.createElement('style')
    styles.textContent = '*{box-sizing:border-box} :host > :last-child{position:relative;width:100%;height:100%}\n' +
      ':where(:is(span,b,i,em,strong,small,code,sub,sup,mark)[data-drawai-motion]){display:inline-block}\n' +
      scene.css + '\n* , *::before, *::after{animation-play-state:paused!important;transition:none!important}' +
      '[data-drawai-off],[data-drawai-off] *{visibility:hidden!important}'
    try {
      root = build(scene.root, 0)
      shadow.replaceChildren(styles, root)
      if (!images.length) return
      const decoded = images.map((el) => el.decode().catch(() => {
        if (generation === token) throw Error('HTML 图片解码失败 ' + el.getAttribute('data-slot'))
      }))
      pending = Promise.all(decoded).then(() => {
        if (generation === token) pending = undefined
      }, (err) => {
        if (generation === token) { imageError = err; pending = undefined }
      })
    } catch (err) { release(); throw err }
  }
  return {
    get pending() { return pending },
    cancel() { if (pending) release() },
    paint(clip, frame, plan, localFrame = frame) {
      const graphic = clip.graphic
      if (scene !== graphic.scene || mountedAssets !== clip.codeAssets) mount(graphic.scene, clip.codeAssets)
      if (imageError) throw imageError
      if (pending) return false
      width = plan.width
      height = plan.height
      host.style.color = graphic.color
      host.style.background = graphic.background
      host.style.setProperty('--accent', graphic.accent)
      host.style.setProperty('--ink', graphic.color)
      for (const { el, field } of editable) {
        const value = field === 'title' || field === 'subtitle' ? graphic[field] : graphic.texts?.[field]
        if (el.textContent !== value) el.textContent = value ?? ''
      }
      time = webSceneTime(graphic, frame, plan.fps)
      for (const layer of layers) {
        paintLayer(layer, clip, localFrame)
        if (layer.tracks?.length) paintTweens(layer, clip, time)
      }
      for (const { el, start, end } of timed) el.toggleAttribute('data-drawai-off', time < start || time >= end)
    },
    present() {
      if (!scene || pending || imageError) return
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
      release()
      resize.disconnect()
      for (const { animation } of animations || []) animation.cancel()
      host.remove()
    },
  }
}
