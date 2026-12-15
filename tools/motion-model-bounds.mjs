// CPU check for unintentional cropping in the sample. Apply the same
// source-time and local-time channels as the viewport and project the
// actual vertices, including nested node transforms, through Three.js.
import { Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { buildImportedModel } from '../src/motion/adapters/glb-model.js'
import { clipKeyframeValue } from '../src/motion/keyframes.js'
import { graphicOptions } from '../src/motion/graphics.js'
import { sourceFrameAt } from '../src/motion/timeline-time.js'

export function measureGlbShot(timeline, clipId, center = [timeline.width / 2, timeline.height / 2]) {
  const { width, height, fps } = timeline
  const clip = timeline.tracks.flatMap((t) => t.clips).find((v) => v.id === clipId)
  const source = timeline.shots.find((s) => s.id === clip.shotId)
  const graphic = graphicOptions(source.graphic, clip.parameters)
  const model = buildImportedModel(graphic.glb)
  const camera = new PerspectiveCamera(35, width / height, .1, 40)
  camera.position.z = 5.95 / Math.min(camera.aspect, 1)
  camera.updateMatrixWorld(true)
  const lens = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const full = new Matrix4(), v = new Vector3(), result = []
  const item = { ...clip, graphic }
  try {
    for (let frame = 0; frame < clip.durationFrames; frame++) {
      const get = (field) => clipKeyframeValue(clip, field, frame, graphic[field.split('.')[1]])
      const original = sourceFrameAt(clip, clip.startFrame + frame)
      const radians = Math.PI / 180
      model.object.rotation.set(get('model.tilt') * radians,
        get('model.yaw') * radians + original / source.sourceDurationFrames * Math.PI * 2 * graphic.turns,
        get('model.roll') * radians)
      model.animate(item, frame, 2 * camera.position.z * Math.tan(camera.fov * radians / 2) / height, original / fps)
      model.object.updateMatrixWorld(true)
      const zoom = get('camera.zoom')
      const x = get('camera.centerX') / 50, y = get('camera.centerY') / 50
      let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity, radius2 = 0
      model.object.traverseVisible((node) => {
        if (!node.isMesh) return
        const p = node.geometry.attributes.position
        full.multiplyMatrices(lens, node.matrixWorld)
        for (let i = 0; i < p.count; i++) {
          v.fromBufferAttribute(p, i).applyMatrix4(full)
          const dx = (1 + (v.x - x) * zoom) * width / 2 - center[0]
          const dy = (1 + (-v.y - y) * zoom) * height / 2 - center[1]
          radius2 = Math.max(radius2, dx * dx + dy * dy)
          l = Math.min(l, v.x); r = Math.max(r, v.x)
          t = Math.min(t, -v.y); b = Math.max(b, -v.y)
        }
      })
      const left = (1 + (l - x) * zoom) * width / 2, right = (1 + (r - x) * zoom) * width / 2
      const top = (1 + (t - y) * zoom) * height / 2, bottom = (1 + (b - y) * zoom) * height / 2
      result.push({ frame, left, right, top, bottom, radius: Math.sqrt(radius2), centerX: (l + r) * 25, centerY: (t + b) * 25,
        unitWidth: (r - l) * width / 2, unitHeight: (b - t) * height / 2 })
    }
  } finally { model.dispose() }
  return result
}
