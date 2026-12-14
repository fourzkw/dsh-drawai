// Parameterized 3D surfaces share a UV grid. Interpolate in world space
// before camera rotation and projection so scrubbing is deterministic.
const tau = 2 * Math.PI
const clamp = (x) => Math.max(0, Math.min(1, x))
function smooth(t) {
  const z = clamp(t)
  return z * z * z * (z * (z * 6 - 15) + 10)
}

export function weights(form, progress) {
  if (form === 'sphere') return [1, 0, 0]
  if (form === 'wave') return [0, 1, 0]
  if (form === 'torus') return [0, 0, 1]
  const a = smooth((progress - .18) / .115)
  const b = smooth((progress - .43) / .115)
  const c = smooth((progress - .68) / .115)
  return [1 - a + c, a - b, b - c]
}

const rows = 40, columns = 96
const latitudes = Array.from({ length: rows }, (_, row) => {
  const v = (row + .5) / rows
  const latitude = (v - .5) * Math.PI
  return { v, radial: Math.cos(latitude), y: Math.sin(latitude) }
})

export function particleSurface({ ctx, graphic, w, h, phase, text, enter }) {
  const { color, accent, title, subtitle, form } = graphic
  const p = (phase / tau) % 1
  const [sphere, wave, torus] = weights(form, p)
  const tilt = -.47 + .18 * Math.sin(phase * 2)
  const roll = -.32 + .16 * Math.cos(phase)
  const ax = Math.sin(tilt), bx = Math.cos(tilt), az = Math.sin(roll), bz = Math.cos(roll)
  // The wave spans a wider projection than the closed surfaces. Blend the
  // camera distance with the geometry to keep its edges inside square frames.
  const size = Math.min(w, h) * (title || subtitle ? .248 : .348) * (1 - .2 * wave)
  const depths = Array.from({ length: 12 }, () => new Path2D())
  ctx.save()
  if (title || subtitle) ctx.translate(0, -92)
  const gradient = ctx.createLinearGradient(-size, size * .88, size, -size * .8)
  gradient.addColorStop(0, accent)
  gradient.addColorStop(.39, accent)
  gradient.addColorStop(1, color)
  ctx.strokeStyle = ctx.fillStyle = gradient
  ctx.lineJoin = 'round'
  const turn = phase + .1 * Math.sin(phase * 3)
  const a = (1 - enter) * .7
  for (let j = 0; j < rows; j++) {
    const { v, radial, y: sy } = latitudes[j]
    const twist = .28 * Math.sin(v * tau * 1.5 - phase * 2) + a * 2
    ctx.beginPath()
    for (let i = 0; i < columns; i++) {
      const u = i / columns
      const theta = u * tau + turn
      const angle = theta + twist
      const ripple = 1 + .048 * Math.sin(theta * 5 + phase * 2 + v * 12) * radial +
        .048 * Math.cos(v * tau * 3 - phase * 2)
      const strip = v * tau + 3 * theta + .45 * Math.cos(phase * 2)
      const ring = .79 + .315 * Math.cos(strip) + .09 * Math.cos(3 * theta + phase)
      const wx = (u - .5) * 2.53
      const wy = .36 * Math.sin(wx * 2.65 - phase * 3 + v * 4.6) + .17 * Math.sin(wx * 3.8 + phase * 2 - v * 3.4)
      const r = ripple * radial * sphere
      let x = r * Math.cos(angle) + wave * wx + torus * ring * Math.cos(theta)
      let y = sphere * ripple * sy + wave * wy + torus * ring * Math.sin(theta)
      const z = r * Math.sin(angle) + wave * (v - .5) * 1.93 +
        torus * (.315 * Math.sin(strip) + .38 * Math.sin(3 * theta - phase))
      // The first beat gathers loose particles onto the rotating surface.
      x += a * Math.sin(i * 76 + j * 7)
      y += a * Math.cos(i * 59 - j * 33)
      const depth = y * ax + z * bx
      const pitch = y * bx - z * ax
      const lens = size * 4.8 / (4.8 - depth)
      const px = (x * bz - pitch * az) * lens
      const py = (x * az + pitch * bz) * lens
      if (!i) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
      const light = clamp(.53 + depth * .445 + .09 * Math.sin(v * 18 + theta * 3 + phase))
      const radius = (1.08 + 2.22 * light * light) * (i % 8 === 0 && j % 5 === 0 ? 1.62 : 1)
      const path = depths[Math.round(light * (depths.length - 1))]
      path.moveTo(px + radius, py)
      path.arc(px, py, radius, 0, tau)
    }
    if (wave < .001) ctx.closePath()
    ctx.lineWidth = j % 5 ? .8 : 1.45
    ctx.globalAlpha = enter ** 5 * (j % 5 ? .18 : .44)
    ctx.stroke()
  }
  for (let i = 0; i < depths.length; i++) {
    const depth = i / (depths.length - 1)
    ctx.globalAlpha = (.2 + .8 * enter) * (.17 + .83 * depth * depth)
    ctx.fill(depths[i])
  }
  ctx.restore()
  text(title, 0, 330, 90, w * .8, { alpha: enter })
  text(subtitle, 0, 432, 36, w * .76, { fill: accent, weight: 400, alpha: enter })
}
