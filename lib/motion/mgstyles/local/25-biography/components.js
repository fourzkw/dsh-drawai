// 以 1920 × 1080 设计，时间 t 用秒。只依赖当前帧，支持跳帧和乱序试绘。
function biography(c) {
  const { sin, cos, PI } = Math
  function path(d, fill, line, weight = 2) {
    const p = new Path2D(d)
    if (fill) {
      c.fillStyle = fill
      c.fill(p)
    }
    if (line) {
      c.lineWidth = weight
      c.strokeStyle = line
      c.stroke(p)
    }
  }
  function oval(x, y, w, h, color) {
    c.beginPath()
    c.ellipse(x, y, w, h, 0, 0, PI * 2)
    c.fillStyle = color
    c.fill()
  }
  function rect(x, y, w, h, color) {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  function gradient(top, bottom, ...colors) {
    const g = c.createLinearGradient(0, top, 0, bottom)
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
    return g
  }

  // 头部原点在双眼的高度。视线先行，头颈绕颈根转动，领巾独立受风。
  function portrait(x, y, { grown = false, scale = 1, tilt = 0, gaze = 0, blink = 0,
    wind = 0, scarf = '#B33D32', coat = '#374E65' } = {}) {
    c.save()
    c.translate(x, y)
    c.scale(scale, scale)
    const ink = '#251D29', skin = '#F5B47A'
    const hair = grown ? '#3C3440' : '#221E2A'
    const shine = grown ? '#8B8180' : '#484050'
    // 衣领与肩膀先确定颈部位置
    path('M-57 192 L115 87 L145 303 L23 419 L-76 297Z', '#DF8D59')
    path('M-57 187 L116 101 L37 271 L-63 249Z', '#984C3D')
    path('M-59 251 L-128 284 Q-152 357-259 397 Q-368 442-395 559 L-436 828 H540 L458 568 Q441 461 344 397 L167 272 L70 349 L-69 325Z', coat)
    path('M-130 312 L-66 825 H-429 L-398 561 Q-384 466-275 407Z', '#F7C98E36')
    path('M-263 412 Q-338 486-327 576 L-248 803 H-386 Q-406 510-350 469Z M242 423 Q365 496 419 805 H278Z', '#1B2B40')
    path('M-117 279 L-232 381 L-178 390 L-207 433 L-32 638Z', '#8191A0')
    path('M152 277 L298 388 L223 393 L264 433 L-62 694Z', '#263A53')
    path('M155 263 L273 368 L192 380 L233 419 L-62 663Z', '#627488')
    path('M-131 285 Q-191 363-270 401 Q-378 459-392 538', null, '#FFE1A0', 6)
    // 绛色领巾是两次出场的共同特征
    c.save()
    c.translate(109, 293)
    c.rotate(wind * .067)
    path('M-12-16 Q88-42 188 18 T416 32 L375 65 L439 90 Q322 137 181 67 Q91 22-5 46Z', scarf)
    path('M10 7 Q95-33 183 19 T394 46 Q300 81 183 36 T10 7', '#E96C43')
    c.restore()
    path('M-65 215 L-123 275 Q-152 368-61 444 Q5 432 159 270 L138 192 Q39 272-68 295Z', scarf)
    path('M-80 323 Q47 273 138 207 Q118 260-80 347Z M-69 232 L-111 269 L-90 296Z', '#FA9458')
    path('M-55 412 Q12 338 120 292 Q42 369-55 443 L-93 425 L-125 348Z', '#782637')
    path('M-102 345 L-47 332 L-19 378 L-65 425 L-122 394Z', '#D74D36')
    path('M-101 346 L-47 332 L-76 353 L-118 376Z', '#FFB268')
    path('M-108 399 L-52 422 L-74 560 L-104 516 L-139 528Z', scarf)

    c.translate(48, 188)
    c.rotate(tilt)
    c.translate(-48, -188)
    if (grown) {
      oval(211, -91, 97, 109, hair)
      path('M152-169 Q220-221 275-169 Q231-193 203-168 Q299-187 308-94 Q255-168 178-131Z', shine)
      path('M231-2 Q284-38 302-100 Q312-28 242 9Z', ink)
    } else {
      c.save()
      c.translate(166, 39)
      c.rotate(wind * -.09)
      path('M-27-40 Q47-65 74-3 Q93 82 51 140 Q31 185 78 285 Q-26 228 8 91 Q37 31-27-40Z', hair)
      path('M16-36 Q81-29 66 40 L43 91 Q61 4 16-36Z', shine)
      path('M-10-17 L51-39 L69-10 L6 18Z', scarf)
      c.restore()
    }
    path('M-202-30 Q-266-163-139-239 C-27-313 192-253 201-99 Q244 27 123 141 L14 187Z', hair)
    path('M-182-115 Q-154-194-21-186 Q112-176 138-68 L126 92 L95 151 Q58 188-54 227 Q-116 245-142 179 L-169 114 L-181 94 L-209 79 Q-222 71-206 51 L-185 14 L-199-26Z',
      gradient(-184, 236, '#FCD197', skin, '#F1A063'))
    path('M-180-113 Q-124-185-10-174 Q-130-150-191-56 L-199-26Z M-180 14 L-212 70 L-204 76 L-175 79 L-189 69Z', '#FFE4AC')
    path('M45-98 L133-40 L122 102 L92 149 L-39 222 L26 154 L-6 100 L56 49Z', '#D88458')
    path('M-7-142 Q94-159 104-69 L86 31 L118 7 L162 4 Q170-170 32-197Z', hair)
    path('M-207-26 C-246-142-179-239-36-254 Q136-267 184-119 Q73-225-17-152 Q-120-92-187-109Z', hair)
    path('M-219-86 Q-158-255-8-223 Q-95-215-131-162 Q-37-235 80-196 Q-6-202-56-154 Q-148-108-186-125 Q-123-134-96-166 Q-180-114-203-124Z', shine)
    path('M-218-65 Q-229-199-100-250 Q-6-290 108-215 Q-2-262-79-223 Q-156-200-201-132 L-147-185 Q-197-120-218-65Z', '#FFDC99')
    path('M-24-150 Q55-208 116-167 Q78-181 50-158 Q122-160 149-44 L129-10 Q81-111-24-150Z', shine)
    if (grown) path('M-44-154 Q57-181 97-58 L99-2 Q84-102 4-130 L54-98Z M-181-147 Q-69-204-40-204 L-93-201Z', '#DCC4A4')
    oval(113, 49, 43, 60, '#EEA268')
    path('M87 35 Q97-10 129 7 Q160 31 121 82 Q95 93 103 61 Q132 49 122 31 Q113 19 87 35Z', '#944839')
    path('M88 44 Q104 15 123 29 Q107 23 103 50 L90 66Z', '#FFD495')
    if (grown) oval(106, 102, 10, 10, '#FFE1A0')

    // 两只眼的透视和眨眼幅度不同。眼白、虹膜与睫线共用局部坐标。
    for (const [px, py, k] of [[-162, -6, .52], [-62, -4, 1]]) {
      c.save()
      c.translate(px, py)
      c.scale(k, 1)
      path('M-44-35 Q-2-66 53-40 L22-39 Q-12-45-38-24Z', hair)
      path('M-32 11 L26 3 L4 20Z', '#CD7350')
      if (blink < .93) {
        c.scale(1, 1 - blink)
        path('M-36 3 Q-10-22 34-2 Q-1 13-36 3Z', '#FFEBCD')
        oval(-10 + 7 * gaze, -2, 11, 11, ink)
        oval(-14 + 7 * gaze, -6, 3, 3, '#FFF4DD')
      }
      path(blink < .93 ? 'M-41 7 Q-14-27 36-5 L48-11 L36-1 Q-9-14-41 7Z' : 'M-39 4 Q-6 12 43-2 Q14 15-39 9Z', ink)
      c.restore()
    }
    path('M-130-22 L-159 62 Q-139 57-120 69 Q-142 35-130-22Z', '#D38052')
    path('M-203 76 Q-177 70-153 80 L-145 88 L-167 83 Q-195 87-203 76Z', '#A14F38')
    path('M-187 82 Q-177 73-164 82Z', ink)
    path('M-168 123 Q-154 111-141 119 Q-123 111-88 116 L-137 132 L-162 131Z', '#A33E34')
    path('M-162 130 L-104 122 Q-132 157-162 130Z', '#DC6B4C')
    path('M-167 128 Q-133 129-89 116', null, '#702F32', 4)
    path('M-144 157 Q-123 153-112 156 Q-128 166-144 157Z', '#BF6541')
    if (grown) {
      path('M-140 85 L-115 90 L-96 107 M-21 7 L0 2 M-23 12 L-4 14', null, '#C67450', 3)
      path('M-197-23 L-126-20 Q-118-12-110-20 L-14-24 L96 7 M-194-21 Q-186 46-152 37 Q-129 36-126-20 M-110-20 Q-108 49-57 38 Q-13 36-14-24', null, '#563F36', 5)
      path('M-105 2 L-94 24 M-91 2 L-85 15', null, '#FFF2C080', 4)
    }
    c.restore()
  }
  // 同一套桥形先在蓝图上逐步揭示，再完整落到江面上。
  function bridge(blueprint) {
    const steel = blueprint ? '#FFDF9E' : '#302B39'
    const edge = blueprint ? '#FFF1D6' : '#EFC47F'
    for (let x = -180; x < 1920; x += 560) {
      c.save()
      c.translate(x, 642)
      path('M-31 0 H31 L43 139 H-43Z', blueprint ? null : '#4B3D43', steel, 5)
      rect(-51, 134, 102, 10, steel)
      rect(-47, 7, 94, 16, steel)
      path('M0 12 C117-186 443-186 560 12 M0 24 C121-168 439-168 560 24', null, steel, 7)
      path('M0 8 C117-190 443-190 560 8', null, edge, 3)
      for (let j = 1; j < 14; j++) {
        const s = j / 14
        const dx = 351 * s + 627 * s * s - 418 * s * s * s
        rect(dx, 14 - 594 * s * (1 - s), 4, 594 * s * (1 - s), steel)
      }
      c.restore()
    }
    rect(0, 645, 1920, 21, steel)
    rect(0, 635, 1920, 5, steel)
    rect(0, 640, 1920, 4, edge)
  }

  function plan(progress) {
    rect(0, 0, 1920, 1080, gradient(0, 1080, '#172536', '#34536A', '#132033'))
    for (let x = 0; x < 1920; x += 48) rect(x, 0, 1, 1080, '#BDEAFF22')
    for (let y = 0; y < 1080; y += 48) rect(0, y, 1920, 1, '#BDEAFF22')
    for (let x = 380; x < 1920; x += 560) {
      rect(x, 254, 2, 578, '#A5DBE98A')
      path('M' + x + ' 326l-14 27h28Z', '#C4E1E5')
      oval(x, 328, 4, 4, '#FFF1D6')
    }
    rect(0, 333, 1920, 2, '#C4E1E5')
    path('M0 783 Q180 774 310 782 T615 782 T967 778 T1400 778 T1920 775', null, '#B0D7E5', 3)
    const pen = 1920 * Math.min(1, Math.max(0, progress))
    c.save()
    c.beginPath()
    c.rect(0, 0, pen, 1080)
    c.clip()
    bridge(true)
    c.restore()
    if (pen < 1920) {
      rect(pen - 1, 255, 2, 580, '#EFC47F')
      oval(pen, 645, 17, 17, '#FFC46766')
      oval(pen, 645, 7, 7, '#FFF1D6')
    }
  }

  function river(t, built = false) {
    rect(0, 0, 1920, 1080, built
      ? gradient(0, 760, '#342A40', '#BA6E59', '#F8B277', '#FFE5B2')
      : gradient(0, 760, '#243649', '#526577', '#A9BBB5', '#FFE5B2'))
    const sun = built ? 987 : 811
    const glow = c.createRadialGradient(sun, 342, 65, sun, 342, 455)
    glow.addColorStop(0, '#FFE7A5D9')
    glow.addColorStop(1, '#FFCB7300')
    rect(0, 0, 1920, 850, glow)
    oval(sun, 342, 96, 96, '#FFF2C4')
    path('M0 354 L238 302 L363 325 L520 294 L647 338 L749 306 L587 327 L526 313 L398 352Z M764 366L915 344L1037 368L1216 340L1433 350L1061 388Z', '#FFE6B64D')
    const shades = built ? ['#B87160', '#8A5255', '#633F4A', '#362F40'] : ['#91A29F', '#68818B', '#455D6C', '#293E50']
    for (let k = 0; k < shades.length; k++) {
      let d = 'M-10 752'
      for (let x = -10; x <= 1940; x += 15) {
        const y = 415 + k * 89 + 56 * sin(x / 143 + k * 4) + 18 * sin(x / 42 + k) + 6 * sin(x / 6) - Math.max(0, 590 - x) * .36
        d += 'L' + x + ' ' + Math.round(y)
      }
      path(d + 'V752Z', shades[k])
      rect(0, 310 + k * 95, 1920, 430, gradient(310 + k * 95, 740, '#FFE3AC00', '#FFC38175'))
    }
    rect(0, 711, 1920, 369, gradient(711, 1080, built ? '#EAA272' : '#C6C7AE', '#526577', '#172536'))
    for (let j = 0; j < 91; j++) {
      const w = 8 + (j * 23) % 110
      const x = j % 3 ? (j * 349) % 1920 : sun + 99 * sin(j) - w / 2
      rect(x + 22 * sin(t * 1.8 + j), 716 + (j * 79) % 324, w, 2 + j % 3, j % 3 ? '#FFF1D63D' : '#FFF4B9AB')
    }
    if (built) bridge(false)
    // 渡船和倒影
    c.save()
    c.translate(348 + t * 57, 823 + 4 * sin(t * 3))
    path('M-147-25 Q-128 0 87-15 L153-31 L116 7 Q-94 20-126 3Z', '#201C2A')
    path('M-64-16 V-68 H42 L68-16Z', '#523A39')
    path('M-88-56 Q-62-62-52-77 L32-79 Q60-60 75-60 L62-55Z', '#292939')
    rect(-42, -54, 26, 30, '#FFD47D')
    rect(-9, -54, 29, 30, '#E99D59')
    path('M-100-14 L-78-100 L-75-100 L-95-14Z M80-13 L95-52 L97-53 L84-13Z', '#422F38')
    path('M-78-95 Q-99-87-129-99 L-107-86 L-114-78 L-80-82Z', '#B33D32')
    path('M-122-13 Q-36-2 121-20', null, '#EFC47F', 2)
    path('M-117 23 L112 18 L47 25 L71 33 L-62 27 L-91 30Z', '#18243677')
    c.restore()
    for (let j = 0; j < 5; j++) {
      const x = 625 + 68 * j + t * 33, y = 194 + 32 * sin(j) - t * 8
      const lift = 14 * sin(t * 4 + j) - 8
      path('M' + (x - 23) + ' ' + (y + lift) + ' Q' + (x - 9) + ' ' + (y - 9) + ' ' + x + ' ' + y +
        ' Q' + (x + 12) + ' ' + (y - 9) + ' ' + (x + 23) + ' ' + (y + lift), null, '#342835', 4)
    }
    path('M0 809 Q157 887 327 939 L273 944 Q373 991 699 1080 H0Z', '#172536')
    for (let j = 0; j < 24; j++) {
      const x = (j * 41) % 328, y = 867 + x * .37
      const sway = 12 * sin(t * 2 + j / 4)
      path('M' + x + ' ' + y + 'q-8-90 ' + (-39 + sway) + ' ' + (-119 - 48 * cos(j)) + 'q37 29 62 138Z', '#172536')
    }
    const edge = c.createRadialGradient(940, 522, 424, 940, 522, 1130)
    edge.addColorStop(0, '#11182B00')
    edge.addColorStop(1, '#11182B99')
    rect(0, 0, 1920, 1080, edge)
  }

  function text(value, x, y, font, color, maxWidth) {
    c.font = font
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillStyle = color
    c.fillText(value, x, y, maxWidth)
  }
  function caption(value) {
    c.save()
    rect(0, 770, 1920, 310, gradient(770, 1080, '#0C142400', '#091221E6'))
    c.shadowBlur = 10
    c.shadowColor = '#091221'
    text(value, 960, 968, '600 51px "Noto Sans SC",sans-serif', '#FFF1D6', 1680)
    c.restore()
  }
  function title(name, label, reveal = 1) {
    c.save()
    c.globalAlpha *= Math.max(0, Math.min(1, reveal))
    c.translate(0, 16 * (1 - reveal))
    const shade = c.createRadialGradient(430, 286, 40, 430, 286, 596)
    shade.addColorStop(0, '#181728B8')
    shade.addColorStop(1, '#18172800')
    rect(0, 0, 1080, 920, shade)
    c.shadowColor = '#23172B'
    c.shadowBlur = 12
    c.shadowOffsetY = 4
    const gold = '#FFDB94'
    for (const x of [157, 561]) rect(x, 208, 150, 2, gold)
    path('M310 209l9-9 9 9-9 9Z M540 209l9-9 9 9-9 9Z', gold)
    text(label, 434, 205, '650 46px "Noto Serif SC",serif', gold, 193)
    text(name, 434, 354, '800 150px "Noto Serif SC",serif', '#FFF1D6', 701)
    c.restore()
  }
  return { portrait, river, plan, title, caption }
}
