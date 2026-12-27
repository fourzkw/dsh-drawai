// 示例：将 components.js 文本放在本段之前。16:9，30 fps，6 秒。
const { person, tag, path, line, oval } = whatIf(ctx)
const f = frame * 30 / fps
function ease(a, b) {
  const t = Math.min(1, Math.max(0, (f - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
function rect(x, y, w, h, fill) {
  ctx.fillStyle = fill
  ctx.fillRect(x, y, w, h)
}
ctx.save()
ctx.scale(width / 1920, height / 1080)
rect(0, 0, 1920, 1080, '#193347')
ctx.save()
ctx.beginPath()
ctx.roundRect(96, 42, 1750, 909, 124)
ctx.fillStyle = '#628296'
ctx.fill()
ctx.beginPath()
ctx.roundRect(120, 64, 1702, 862, 104)
ctx.clip()
const drift = 410 * ease(72, 235)
const sun = 872 + drift * .06
const sky = ctx.createRadialGradient(sun, 560, 20, sun, 560, 910)
sky.addColorStop(0, '#FFF4CD')
sky.addColorStop(.27, '#FFBA86')
sky.addColorStop(.66, '#B2989D')
sky.addColorStop(1, '#658AB0')
rect(0, 0, 1920, 1080, sky)
oval(sun, 560, 66, 66, '#FFFCE6')
ctx.save()
ctx.globalAlpha = .43
for (let i = -1; i < 19; i++) {
  const x = 113 * i + drift * .22, h = 128 + 81 * Math.sin(4 * i)
  rect(x, 764 - h, 105, h, '#646889')
  for (let j = 0; j < 4; j++) rect(x + 8 + j * 23, 779 - h, 10, 16, '#FFD9A0')
}
ctx.restore()
rect(0, 760, 1920, 188, '#9B8490')
rect(0, 808, 1920, 20, '#FFCA7C')
for (let i = -1; i < 4; i++) {
  const x = 792 * i + 608 + drift * .43
  rect(x, 149, 63, 611, '#786F82')
  rect(x - 4, 143, 10, 617, '#FFD099')
  rect(x - 16, 633, 96, 127, '#594F69')
}
path('M0 108 L1920 65 V176 L0 222Z', '#47536E')
for (let i = -1; i < 6; i++) {
  const x = i * 384 + drift * .53
  line(x, 189 - x * .024, x + 194, 184 - x * .024, '#FFE7B1', 12)
}
for (let i = 0; i < 67; i++) {
  const x = (i * 547 + drift * .71 + 26 * Math.sin(f / 37 + i)) % 1920
  const y = (i * 283 + f * (1 + i % 4 * .4)) % 960
  oval(x, y, 2 + i % 5, 2 + i % 5, '#FFF5DCBF')
}
const momX = 1302 + drift
person(momX, 407, { face: -1, size: 1.11, bun: true, scarf: true, smile: true,
  color: '#BA4F45', shadow: '#89394A', tilt: -.06 + .055 * Math.sin(f / 13),
  raise: ease(0, 20), swing: Math.sin(f / 5), wind: Math.sin(f / 8), blink: (f + 51) % 91 < 3 })
path('M485 942 L893 64 H1012 L604 942Z M627 942 L1035 64 H1061 L653 942Z', '#FFF8EB29')
const pop = ease(51, 61) - ease(61, 75)
tag(momX, 155, f < 54 ? 2 : 1, 1 + .12 * pop)
ctx.restore()
line(268, 935, 1672, 935, '#FFE8BD', 6)
rect(0, 639, 206, 441, '#284B61')
path('M0 624 H156 Q193 624 193 678 V872 H0Z', '#F6D8AE')
person(418, 436, { size: 1.48, raise: ease(8, 29) - ease(104, 157),
  swing: Math.sin(f / 6), tilt: -.08 * ease(53, 81) + .24 * ease(110, 176),
  smile: f < 63, blink: f >= 62 && f < 66 })
ctx.restore()
