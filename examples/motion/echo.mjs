// A family of projected Bézier loops around a changing acoustic field.
// Geometry is generated offline. The saved scene contains editable paths,
// literal endpoints, a static SVG wordmark and no external resources.
const TAU = Math.PI * 2
const round = (n) => +n.toFixed(1)
const hex = (s) => [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16))
const palette = ['78f5f5', '88acff', 'ab75ff', 'ef84d3', 'ff9b92', 'ffe5a5', 'ff81ba', 'a588ff', '78f5f5'].map(hex)
const total = 54
const lookup = (t) => {
  const x = ((1 + t % 1) % 1) * (palette.length - 1), index = Math.floor(x)
  return '#' + palette[index].map((v, i) =>
    Math.round(v + (palette[index + 1][i] - v) * (x - index)).toString(16).padStart(2, '0')).join('')
}

function contour(t, state) {
  const a = t * TAU
  const phase = [0, .6, 1.3, 1.9][state]
  const ring = [78, 167, 143, 172][state]
  const power = [.04, .72, 1, .55][state]
  const torsion = Math.cos(a * 3 - phase * 2)
  const radius = ring + 32 * torsion * power
  const spread = [56, 105, 114, 101][state] + power * 20 * Math.sin(2 * a + phase * 2)
  function point(b) {
    const r = spread * (1 + Math.cos(b * 2 + a * 3) * power * .07)
    const rz = Math.cos(b) * r
    const z = Math.sin(b) * r + Math.cos(a * 3 + phase) * power * 43
    const theta = a + phase * .25 + Math.sin(b) * (.12 + .12 * power) + Math.sin(2 * a) * power * .1
    const dx = (radius + rz) * Math.cos(theta)
    const dy = (radius + rz) * Math.sin(theta)
    const turn = [-.45, -.34, .38, -.55][state]
    const tilt = [.32, .78, 1.34, .94][state]
    const y = dy * Math.cos(tilt) + z * Math.sin(tilt)
    const k = (1 + (z * Math.cos(tilt) - dy * Math.sin(tilt)) * .0004) * (state === 3 ? .934 : 1)
    return [873 + (dx * Math.cos(turn) - y * Math.sin(turn)) * k * 1.11,
      350 + (dx * Math.sin(turn) + y * Math.cos(turn)) * k * 1.08]
  }
  const step = TAU / 6
  const edge = (p, weight) => point(p).map((v, i) =>
    round(v + (point(p + .001)[i] - point(p - .001)[i]) * 500 * weight)).join(' ')
  let d = 'M' + edge(0, 0) + 'C'
  const tangent = Math.tan(step / 4) * 4 / 3
  for (let k = 0; k < 6; k++) {
    const b = k * step
    d += (k ? ' ' : '') + edge(b, tangent) + ' ' + edge(b + step, -tangent) + ' ' + edge(b + step, 0)
  }
  return d + 'Z'
}

export function echoScene() {
  const strokes = [], tracks = []
  for (let i = 0; i < total; i++) {
    const t = i / total, id = 'tone-' + i
    const label = '声纹 ' + String(i + 1).padStart(2, '0')
    strokes.push(`<path id="${id}" data-label="${label}" d="${contour(t, 0)}" stroke="${lookup(t)}"/>`)
    const delay = round((Math.cos(TAU * t) + 1) * .22)
    for (const [state, start, duration] of [[1, 0, 1.6], [2, 1.6, 1.65], [3, 3.25, 1.8]]) {
      tracks.push(`.to('#${id}',{attr:{d:'${contour(t, state)}',stroke:'${lookup(t - state * .19)}'},duration:${duration}},${+(start + delay).toFixed(2)})`)
    }
  }
  const ticks = Array.from({ length: 61 }, (_, i) => 'M' + (85 + i * 18.5) + ' 630v' + (i % 5 ? 5 : 13)).join('')
  const stars = Array.from({ length: 63 }, (_, i) => {
    const x = round(83 + (i * 163.7 + Math.sin(i * 19.3) * 33 + 1110) % 1110)
    const y = round(111 + (i * 84.2 + Math.sin(i * 35.5) * 20) % 477)
    return x < 515 ? '' : `<circle cx="${x}" cy="${y}" r="${i % 5 ? .82 : 1.65}" opacity="${i % 4 ? .45 : .8}"/>`
  }).join('')
  return `<section data-composition-id="echo" data-width="1280" data-height="720" data-duration="6" style="width:1280px;height:720px;background:#080a16;color:#fff">
  <style>
    .aurora{display:block;background:radial-gradient(ellipse at 69% 49%,#24173a 0%,#111126 37%,#080a16 72%)}
    .tag{font-family:"Noto Sans SC",sans-serif;letter-spacing:3px;font-weight:500}
    .traces{isolation:isolate}
    .traces path{mix-blend-mode:screen}
  </style>
  <svg class="aurora" viewBox="0 0 1280 720" width="1280" height="720">
    <defs><radialGradient id="haze"><stop id="glow" offset="0" stop-color="#cb67e2" stop-opacity=".4"/><stop offset="1" stop-color="#513aa4" stop-opacity="0"/></radialGradient></defs>
    <circle id="light" cx="872" cy="346" r="147" fill="url(#haze)"/>
    <g fill="#c2cffc">${stars}</g>
    <g class="traces" fill="none" stroke-width="1.85" stroke-opacity=".9">${strokes.join('')}</g>
    <g class="tag" font-size="15" fill="#bebcd3">
      <g stroke="#b79bfd" stroke-linecap="round" stroke-width="4"><path d="M87 76v9m9-17v25m9-30v35m9-23v11m9-17v23"/></g>
      <text x="145" y="87" data-editable="series" data-label="系列名称">SONIC FORMS</text>
      <text x="1195" y="87" text-anchor="end">VOL. 01</text>
    </g>
    <g class="word" fill="none" stroke="#f6f4ff" stroke-width="18">
      <path d="M160 266H94V383H160M97 323H154"/>
      <path d="M251 296C251 258 188 248 188 302V347C188 401 251 391 251 354"/>
      <path d="M287 257V392M351 257V392M286 323H350"/>
      <rect x="388" y="264" width="69" height="121" rx="34.5"/>
    </g>
    <g class="copy" font-family="Noto Sans SC" fill="#f6f4ff">
      <text x="82" y="472" font-size="48" letter-spacing="12" font-weight="500" data-editable="title" data-label="片名">回声</text>
      <path d="M232 452H269" stroke="#9f94c9" stroke-width="2"/>
      <text x="294" y="459" font-size="19" letter-spacing="3" fill="#c2b9df" data-editable="subtitle" data-label="副题">声音的形状</text>
    </g>
    <path d="${ticks}" stroke="#9291ae" stroke-width="1.5"/>
    <line id="scan" x1="85" x2="85" y1="616" y2="647" stroke-width="3" stroke="#fb9d95"/>
  </svg></section>
  <script type="text/plain">
  const tl=gsap.timeline({paused:true,defaults:{ease:'sine.inOut'}})
  tl${tracks.join('\n')}
    .to('#light',{attr:{r:360},duration:1.55},0)
    .to('#glow',{attr:{'stop-color':'#5889ff'},duration:3.1},1.2)
    .to('#scan',{attr:{x1:1195,x2:1195},duration:6,ease:'none'},0)
    .fromTo('.word',{y:34,opacity:0},{y:0,opacity:1,ease:'power3.out',duration:1.15},.18)
    .fromTo('.copy',{y:22,opacity:0},{y:0,opacity:1,ease:'power2.out',duration:1.12},.62)
    .fromTo('.traces',{opacity:.31},{opacity:1,duration:1.18},0)
  </script>`
}
