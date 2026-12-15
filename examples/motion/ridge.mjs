// Original vector study. The generator runs here, outside the player. Its
// output is a self-contained, editable HTML scene with no runtime imports.
function mountains(y, phase, density, rise) {
  const points = []
  for (let i = -6; i <= 136; i++) {
    const x = i * 10
    const height = Math.sin(i * .064 + phase) * .54 + Math.sin(i * .158 - phase) * .22 +
      Math.sin(i * .38 + 2 * phase) * .095 + Math.cos(i * 1.9 + phase) * .021
    points.push([x, Math.round(y + height * density - rise * (x / 1280 - .5))])
  }
  const path = 'M' + points.map((p) => p.join(' ')).join('L')
  return { path, shape: path + 'L1360 765H-60Z', points }
}

function forest(points, near) {
  let seed = near ? 720 : 260
  function rand() {
    seed = seed * 16807 % 2147483647
    return seed / 2147483647
  }
  return points.slice(1).map(([x, y], i) => {
    const p = points[i]
    const base = (y + p[1]) / 2 + 5
    return Array.from({ length: 2 }, (_, j) => {
      const u = x - 9 + j * 5 + Math.round(rand() * 3)
      const h = Math.round((8 + rand() ** 2 * 36) * (near ? 1.3 : .68))
      const crown = Math.round(h * .42)
      const branch = Math.round(h * .29)
      // Two tiers of boughs on the taller conifers break up the skyline.
      return h > 21 ? `M${u} ${base - h}l3 ${crown} -2 -1 4 ${branch} -3 -1 5 ${h - crown - branch + 2}h-14l5 -${h - crown - branch + 2} -3 1 4 -${branch} -2 1z` :
        `M${u - 5} ${base}l5 -${h} 5 ${h}z`
    }).join('')
  }).join('')
}

export function ridgeScene() {
  const bands = [[295, .52, 91, -54], [336, -2, 117, 75], [397, -1.1, 125, -68],
    [436, 2.1, 146, 146], [487, -.3, 169, -82], [550, -.92, 202, 98], [669, 3.4, 182, 170]]
  const fills = ['#dda07e', '#c07c69', '#915e60', '#5a505e', '#283c4a', '#122d38', '#071f2a']
  const layers = bands.map(([y, phase, h, slope], i) => {
    const { path, shape, points } = mountains(y, phase, h, slope)
    const color = fills[i]
    const trees = i < 5 ? '' : `<path fill="${color}" d="${forest(points, i === 6)}"/>`
    const trace = i !== 3 ? '' : `<path id="ridge" data-label="金色山脊" d="${path}" fill="none"
      stroke="url(#trace)" stroke-width="2.6" pathLength="100" stroke-dasharray="100 100" stroke-linecap="round"/>`
    return `<g id="peak-${i}" data-label="第 ${i + 1} 层山影">
      <path fill="${color}" d="${shape}"/>${trees}${trace}
    </g>`
  }).join('\n')
  const rays = Array.from({ length: 18 }, (_, i) => `<rect x="750" y="${223 + i * 5}" width="215" height="${(i * .13 + .4).toFixed(2)}"/>`).join('')
  const birds = [[0, 24, .66], [53, 44, .82], [83, 0, 1], [140, 17, .6], [170, -13, .43]]
    .map(([x, y, k], i) => `<g transform="translate(${x} ${y}) scale(${k})"><path d="M-5 0Q0 -3 6 -1L9 -1L2 2H-5Z"/><path class="wing" id="wing-${i}"
     d="M-16 -4Q-4 -6 0 1Q6 -8 18 -7Q6 -6 0 5Q-5 -3 -16 -4Z"/></g>`).join('')
  return `<style>
  #vista{width:1280px;height:720px;background:#0d2c3e;overflow:hidden}
  #vista .wing{transform-origin:0 0}
  #vista .label{font-family:"Noto Sans SC",sans-serif;font-weight:500;letter-spacing:5px}
  </style>
  <section data-width="1280" data-height="720" data-duration="6" id="vista">
  <svg viewBox="0 0 1280 720" width="1280" height="720" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#617e8d"/><stop offset=".25" stop-color="#f0a978"/>
        <stop offset=".52" stop-color="#ffdc97"/><stop offset="1" stop-color="#731d35"/>
      </linearGradient>
      <radialGradient id="haze"><stop offset="0" stop-color="#fffaca" stop-opacity=".88"/>
        <stop offset="1" stop-color="#ffb177" stop-opacity="0"/></radialGradient>
      <linearGradient id="trace" x1="0" y1="0" x2="1" y2="0">
        <stop offset=".29" stop-color="#ffdd98" stop-opacity="0"/>
        <stop offset=".35" stop-color="#ffdd98"/>
      </linearGradient>
      <linearGradient id="ink" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#102134" stop-opacity="0"/>
        <stop offset="1" stop-color="#031e2a" stop-opacity=".9"/>
      </linearGradient>
      <clipPath id="disk"><circle cx="864" cy="224" r="86"/></clipPath>
    </defs>
    <rect width="1280" height="720" fill="url(#sky)"/>
    <g class="sun" data-label="日轮">
      <ellipse cx="864" cy="224" rx="411" ry="336" fill="url(#haze)"/>
      <circle cx="864" cy="224" r="86" fill="#fff6c7"/>
      <g fill="#f4b578" clip-path="url(#disk)">${rays}</g>
    </g>
    <g class="mist" fill="#ffe8af" fill-opacity=".32">
      <path d="M0 202Q361 227 620 201Q796 180 980 198Q681 190 531 221Q243 233 0 202Z"/>
      <path d="M520 253Q914 198 1410 229Q941 209 620 262Z"/>
    </g>
    ${layers}
    <g class="flock" fill="#182c36">${birds}</g>
    <rect y="320" width="1280" height="400" fill="url(#ink)"/>
    <g fill="#fff4d7">
      <text x="84" y="546" font-family="Noto Serif SC" font-size="136" font-weight="600"
        letter-spacing="18" data-editable="title" data-label="中文片名">暮山</text>
      <text x="96" y="610" class="label" font-size="19" data-editable="subtitle" data-label="副标题">AFTERGLOW</text>
      <g class="rule">
        <line x1="96" y1="652" x2="1184" y2="652" stroke="#fff4d7" stroke-opacity=".54"/>
        <text class="label" x="1186" y="611" text-anchor="end" font-size="15" data-editable="series">远山手记  /  其一</text>
      </g>
    </g>
  </svg>
  </section>
  <script type="text/plain">
    const tl=gsap.timeline({paused:true,defaults:{ease:'sine.inOut',force3D:false}})
    tl.fromTo('.sun',{y:-56},{y:52,duration:6},0)
      .fromTo('.mist',{x:-108},{x:36,duration:6,ease:'none'},0)
      .fromTo('.flock',{x:188,y:215},{x:1045,y:118,duration:6,ease:'none'},0)
      ${Array.from({ length: 5 }, (_, i) => `.fromTo('#wing-${i}',{scaleY:1},{scaleY:-.64,duration:${.34 + i * .025},repeat:18,yoyo:true},${i * .12})`).join('\n      ')}
      .fromTo('#ridge',{strokeDashoffset:100},{strokeDashoffset:0,duration:2.68,ease:'power2.inOut'},.12)
      .to('#ridge',{strokeDashoffset:-100,duration:2.8},'>')
      .fromTo('text',{y:28,opacity:0},{y:0,opacity:1,duration:1.42,stagger:.24,ease:'power2.out'},.5)
      .fromTo('.rule',{opacity:0},{opacity:1,duration:1.3},.72)
    ${bands.map((_, i) => `tl.fromTo('#peak-${i}',{x:${i * 5},y:${i * 3}},{x:${-i * 8},y:${-i * 2},duration:6},0)`).join('\n')}
  </script>`
}
