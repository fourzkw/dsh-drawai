// 坐标以头部中心为原点，人物默认面向右。动作参数在 0 至 1 之间插值。
function whatIf(c) {
  const ink = '#182636', skin = '#FDB681', light = '#FFE8A9', hair = '#272739'
  function path(d, fill) {
    c.fillStyle = fill
    c.fill(new Path2D(d))
  }
  function oval(x, y, w, h, color) {
    c.beginPath()
    c.ellipse(x, y, w, h, 0, 0, Math.PI * 2)
    c.fillStyle = color
    c.fill()
  }
  function line(x, y, x2, y2, color, weight) {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x2, y2)
    c.strokeStyle = color
    c.lineWidth = weight
    c.lineCap = 'round'
    c.stroke()
  }
  // 从肩膀开始旋转两段定长手臂。收手时腕向跟随前臂，手指放松。
  function wave(raise, swing, sleeve, cuff) {
    const upper = 1.42 - .85 * raise, lower = 1.36 - 2.62 * raise
    const ex = 10 + 165 * Math.cos(upper), ey = 203 + 165 * Math.sin(upper)
    const x = ex + 175 * Math.cos(lower), y = ey + 175 * Math.sin(lower)
    line(10, 203, ex, ey, sleeve, 83)
    line(ex, ey, x + 21 * Math.cos(lower + Math.PI), y + 21 * Math.sin(lower + Math.PI), sleeve, 72)
    c.save()
    c.translate(x, y)
    c.rotate(lower + Math.PI / 2 + raise * (.22 * swing - .22))
    for (const rim of [3, 0]) {
      const tint = rim ? light : '#ED9869'
      oval(0, -14, 30 + rim, 38 + rim, tint)
      for (let i = 0; i < 4; i++) {
        const dx = (i - 1.5) * 13
        line(dx, -30, dx * (1 + raise * .23), -47 - raise * [38, 49, 43, 28][i], tint, 12 + 2 * rim)
      }
      line(-18, -12, -31 - 15 * raise, -39 - 7 * raise, tint, 17 + 2 * rim)
    }
    line(-27, 15, 27, 15, cuff, 24)
    c.restore()
  }
  function person(x, y, { size = 1, face = 1, bun = false, scarf = false, color = '#287565',
    shadow = '#194957', tilt = 0, smile = false, blink = false, raise = 0, swing = 0, wind = 0 } = {}) {
    c.save()
    c.translate(x, y)
    c.scale(size * face, size)
    if (scarf) {
      c.save()
      c.translate(-54, 139)
      c.rotate(wind * .08)
      path('M0 4 C-107 -16 -161 43 -251 0 L-334 -15 L-311 16 L-344 41 Q-272 87 -207 78 Q-106 52 -18 65Z', '#D45539')
      path('M-19 59 Q-91 26 -217 63 Q-280 65 -344 41 Q-278 88 -204 79 Q-90 52 -19 70Z', '#A93B36')
      c.restore()
    }
    path('M-57 131 L-48 26 L35 60 L51 161Z', '#DD845D')
    path('M-154 520 L-112 232 Q-109 156 -54 132 L57 145 Q111 148 117 229 L142 520Z', color)
    path('M-151 519 L-112 221 Q-107 173 -66 166 L-29 520Z', shadow)
    if (scarf) {
      path('M-95 137 Q-129 167 -90 188 Q-3 207 101 176 Q126 145 86 124Z', '#A23934')
      path('M-96 101 Q-52 124 90 110 Q126 111 115 154 Q-85 191 -114 142Z', '#F56942')
      for (const py of [234, 303, 372]) oval(85, py, 8, 8, light)
    } else {
      path('M-166 216 Q-205 115 -119 93 Q-64 87 68 148 L102 190 Q-52 146 -166 216Z', shadow)
      path('M-85 113 Q-78 79 92 127 Q124 132 113 176Z', '#429684')
      for (const px of [71, 93]) line(px, 155, px + 5, 236, '#FFF4DC', 7)
    }
    c.save()
    c.rotate(tilt)
    path('M-104 -31 Q-105 -119 2 -121 Q97 -122 101 -27 L125 5 L103 9 L100 50 Q99 85 60 85 L-28 72 Q-111 41 -104 -31Z', skin)
    if (bun) {
      oval(-106, -24, 59, 64, hair)
      line(-91, -74, -114, 0, '#CD4937', 13)
      path('M-53 64 Q-146 -12 -82 -104 C-43 -156 91 -153 121 -52 L53 -77 Q33 -20 -53 64Z', hair)
      path('M-95 -76 Q-60 -154 38 -134 Q-52 -148 -95 -76Z', light)
      oval(47, 26, 18, 9, '#F68B6A')
    } else {
      path('M-71 73 Q-124 32 -105 -64 L-142 -97 L-95 -90 Q-8 -190 89 -123 Q136 -97 117 -44 L26 -69 L46 -44 L-4 -57 L-29 13 L-26 61Z', hair)
      path('M-95 -90 Q-8 -190 89 -123 Q-8 -199 -95 -90Z', light)
    }
    oval(-26, 10, 20, 22, skin)
    if (bun) oval(-25, 31, 9, 9, '#FFDB73')
    line(56, -33, 77, smile ? -37 : -44, hair, 6)
    oval(72, -7, 6, blink ? 1.6 : 12, ink)
    if (smile) path('M65 45 Q78 55 94 41 Q84 71 65 45Z', '#994442')
    else oval(83, 48, 7, 9, '#A64939')
    c.restore()
    wave(raise, swing, color, shadow)
    c.restore()
  }
  function tag(x, y, value, size = 1) {
    c.save()
    c.translate(x, y)
    c.scale(size, size)
    c.font = '900 88px "Noto Sans SC", sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    const w = Math.max(160, c.measureText(String(value)).width + 66)
    c.beginPath()
    c.roundRect(-w / 2, -60, w, 120, 23)
    c.fillStyle = ink
    c.fill()
    path('M-23 56 L0 82 L23 56Z', ink)
    c.fillStyle = '#FFD36D'
    c.fillText(String(value), 0, 4)
    c.restore()
  }
  return { person, tag, path, line, oval }
}
