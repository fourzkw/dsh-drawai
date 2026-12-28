// 《一生山河｜毛泽东·十三章》镜头练习。把原片的晚年开场与青年姓名卡并置。
// 16:9、30 fps、240 帧。用片段内时间定位，两个镜头可分别抽取和复用。
function biographyStudy(c, chapter, progress) {
  const {
      sin,
      cos,
      max,
      min
    } = Math,
    pi = Math.PI,
    tau = pi * 2
  const u = Math.min(1, Math.max(0, progress)),
    f = u * (chapter === 'opening' ? 75 : 119),
    t = f / 30
  c.save()
  c.lineCap = 'round'
  c.lineJoin = 'round'
  let seed = 8409
  const randomUnit = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296
  const clamp = x => min(max(0, x), 1),
    ease = x => clamp(x) ** 2 * (3 - 2 * clamp(x)),
    step = (a, b) => ease((f - a) / (b - a))
  function place(x, y, k = 1, rot = 0, ky = k) {
    c.save()
    c.translate(x, y)
    c.rotate(rot)
    c.scale(k, ky)
  }
  function restore() {
    c.restore()
  }
  function vertical(a, b, ...cs) {
    let z = c.createLinearGradient(0, a, 0, b)
    cs.forEach((q, i) => z.addColorStop(i / (cs.length - 1), q))
    return z
  }
  function horizontal(a, b, ...cs) {
    let z = c.createLinearGradient(a, 0, b, 0)
    cs.forEach((q, i) => z.addColorStop(i / (cs.length - 1), q))
    return z
  }
  function fillRect(col, x, y, w, h) {
    c.fillStyle = col
    c.fillRect(x, y, w, h)
  }
  function ellipse(col, x, y, w, h = w, a = 0) {
    c.fillStyle = col
    c.beginPath()
    c.ellipse(x, y, w, h, a, 0, tau)
    c.fill()
  }
  function halo(x, y, w, h, col) {
    place(x, y, w, 0, h)
    let z = c.createRadialGradient(0, 0, 0, 0, 0, 1)
    z.addColorStop(0, col)
    z.addColorStop(1, col.slice(0, 7) + '00')
    fillRect(z, -1, -1, 2, 2)
    restore()
  }
  function shape(d, b, s = null, w = 2) {
    const p = new Path2D(d)
    if (b) {
      c.fillStyle = b
      c.fill(p)
    }
    if (s) {
      c.strokeStyle = s
      c.lineWidth = w
      c.stroke(p)
    }
  }
  function stroke(s, w, ...p) {
    c.beginPath()
    c.strokeStyle = s
    c.lineWidth = w
    for (let v of p) {
      if (v.length === 2) c.lineTo(...v)
  else if (v.length === 4) c.quadraticCurveTo(...v)
  else c.bezierCurveTo(...v)
    }
    c.stroke()
  }
  function lettering(str, x, y, sz, col, sp = 0, font = 'Noto Serif SC', stroke = 0, align = 'center') {
    c.save()
    c.fillStyle = col
    c.font = sz + 'px "' + font + '",serif'
    c.textBaseline = 'middle'
    c.textAlign = 'center'
    let a = Array.from(str),
      w = a.map(i => c.measureText(i).width)
    let aw = w.reduce((a, b) => a + b, 0) + sp * (a.length - 1)
    x -= align === 'center' ? aw / 2 : align === 'right' ? aw : 0
    for (let j = 0; j < a.length; j++) {
      if (stroke) {
        c.strokeStyle = col
        c.lineWidth = stroke
        c.strokeText(a[j], x + w[j] / 2, y)
      }
      c.fillText(a[j], x + w[j] / 2, y)
      x += w[j] + sp
    }
    restore()
  }
  function atmosphere(n, speed, light) {
    seed = 1810
    for (let j = 0; j < n; j++) {
      let x = randomUnit() * 2290,
        y = randomUnit() * 1140,
        k = randomUnit(),
        dx = randomUnit() * speed,
        phase = k * 7 + t * .75
      x = (x + dx * t) % 2220 - 150
      c.globalAlpha = (.06 + .29 * (sin(phase * 2) * .5 + .5)) * k
      ellipse(light, x, y - k * t * 23 + 4 * sin(phase), .5 + k * 2.7)
    }
    c.globalAlpha = 1
  }
  function veil() {
    let z = c.createRadialGradient(960, 536, 372, 960, 536, 1150)
    z.addColorStop(0, '#01091300')
    z.addColorStop(.68, '#03061224')
    z.addColorStop(1, '#0205118e')
    fillRect(z, 0, 0, 1920, 1080)
  }
  function ridge(y, amp, ph, col, trees = 0) {
    let roof = x => y + amp * (.47 * sin(x * .005 + ph) + .19 * sin(x * .0124 + 2 * ph) + .08 * sin(x * .025 - ph) + .043 * sin(x * .051) + .021 * sin(x * .09 + ph))
    c.beginPath()
    for (let x = -560; x <= 2620; x += 9) c.lineTo(x, roof(x) + randomUnit() * 5)
    c.lineTo(2620, 1300)
    c.lineTo(-560, 1300)
    c.fillStyle = col
    c.fill()
    if (trees) for (let x = -480; x < 2460; x += 7 + randomUnit() * 14) {
      let h = trees * (.12 + randomUnit() ** 2)
      let y0 = roof(x) + 4
      ellipse(col, x, y0, h * .53, h, .12 * randomUnit())
    }
  }
  function pine(x, y, h, clr, edge) {
    place(x, y, h / 200)
    shape('M-4 10 L0 -202 L4 10Z', clr)
    for (let j = 0; j < 11; j++) {
      let a = 5 + j * 4.25,
        b = -193 + j * 14.5
      for (let side of [-1, 1]) {
        let s = side * (a * (.7 + .6 * randomUnit()))
        place(0, b + randomUnit() * 11)
        shape('M0 -8 Q' + s * .6 + ' 11 ' + s + ' 8 L' + s * .7 + ' 13 L' + s * .94 + ' 16 L' + s * .58 + ' 19 L' + s * .7 + ' 21 L0 19Z', clr)
        if (edge && side > 0) stroke(edge, 1, [1, -6], [s * .68, 10], [s, 9])
        restore()
      }
    }
    restore()
  }
  function mist(x, y, k, col) {
    for (let j = 0; j < 7; j++) halo(x + sin(j * 8) * k * .79, y + sin(j * 2.8) * 17, k * .54 + 13 * j, 13 + j * 4, col)
  }


  // 晚年。先扬起目光，再展开笑意，右侧留给问题。
  function opening() {
    const smile = step(21, 55),
      raiseHead = step(2, 38),
      easeBack = step(44, 73)
    const breeze = .69 * u + .31 * ease(u),
      inhale = sin(t * 2.4 - .2)
    fillRect(vertical(0, 918, '#07182c', '#213851', '#53768e', '#b3b4a6', '#e1b88e'), 0, 0, 1920, 1080)
    halo(605 + u * 90, 401, 657, 580, '#f8dbaf8a')
    halo(567 + u * 60, 401, 287, 281, '#fae8d68a')
    for (let j = 0; j < 13; j++) {
      let m = randomUnit(),
        x = randomUnit() * 2256 - 106 - 162 * breeze,
        y = randomUnit() * 258 + 447
      halo(x, y, 170 + randomUnit() * 305, 9 + randomUnit() * 35, '#fff0cf20')
    }
    for (let j = 0; j < 4; j++) {
      let y = 669 + j * 59,
        dis = [45, 74, 115, 189][j]
      place(0 - dis * breeze, 0)
      ridge(y, [117, 81, 86, 71][j], 1.4 + j * 2.23, [vertical(657, 746, '#606a76', '#969498'), vertical(685, 785, '#465766', '#818690'), vertical(735, 842, '#293e53', '#62717d'), vertical(786, 898, '#162c40', '#586779')][j], j * 3.6)
      restore()
      if (j < 3) {
        mist(1132 + j * 213 - dis * breeze, y + 33, 724, '#f5dcb81f')
        mist(430 - dis * breeze, y + 21, 553, '#dce9ef2a')
      }
    }
    fillRect(vertical(871, 1083, '#8c9396', '#445871', '#1c344b'), 0, 862, 1920, 220)
    halo(804, 890, 510, 140, '#ffcd8b67')
    for (let j = 0; j < 258; j++) {
      let x = randomUnit() * 2072 - 74,
        y = 866 + randomUnit() * 226,
        l = randomUnit() * 85 + 3
      ellipse(j % 2 ? '#f4e7d644' : '#1c364b6a', x + 17 * sin(t * 3 + j) - breeze * 102, y, l, .5 + randomUnit() * 1.5, 0)
    }
    place(-228 * breeze, 0)
    shape('M-20 906 Q380 833 821 964 Q976 995 1320 1125 H-66Z', '#0b2337')
    shape('M2222 818 Q2065 813 1792 918 L1513 939 L1610 948 L1433 973 Q1741 966 1849 951 L2280 912Z', '#172b3d')
    for (let j = 0; j < 35; j++) {
      let x = 1846 + randomUnit() * 518
      pine(x, 913 - (x - 1846) * .19, 53 + randomUnit() * 151, '#172b3d')
    }
    restore()
    // 深景大窗与月色
    place(-173 * breeze, 0)
    for (let x of [-52, 99, 580, 880, 2071]) {
      fillRect(horizontal(x - 46, x + 49, '#0f192200', '#141d2bbb', '#0e1928d9', '#101d2c44', '#17273600'), x - 46, -30, 95, 1160)
      fillRect('#101e2b99', x - 18, -30, 35, 1140)
    }
    fillRect(vertical(128, 176, '#09162400', '#0d1825aa', '#152130aa', '#1d304300'), 0, 128, 2327, 48)
    fillRect(vertical(1008, 1060, '#0a142100', '#0c1725cf', '#0d1c2cdb'), 0, 1008, 2318, 100)
    restore()
    fillRect(horizontal(609, 1587, '#050f2000', '#08192d56', '#0a172b6b'), 0, 0, 1920, 1080)
    fillRect(vertical(167, 846, '#0d1f3421', '#0e203c57', '#0f192500'), 0, 0, 1920, 948)
    for (let i = 0; i < 7; i++) {
      let x = 1728 - i * 39 - 259 * u,
        y = 706 - i * 8 + 14 * sin(i * 1.32) - 62 * u
      let a = sin(i * 2 + t * 7) * 7
      stroke('#172b43b5', 2.6, [x - 15, y - a], [x - 7, y - 3 - a, x, y + 2], [x + 4, y - a - 6, x + 14, y - a - 2])
    }
    function twig(x, y, s, ph) {
      place(x, y, s, .05 * sin(t * 1.9 + ph))
      shape('M0 -18 Q-101 115 -347 189 Q-156 106 0 -18Z', '#081522')
      for (let j = 0; j < 16; j++) {
        let m = j / 16,
          xx = -310 * m,
          yy = 180 * m ** .7
        place(xx, yy, .45 + .65 * randomUnit(), .43 + sin(j * 1.8) + .22 * sin(t * 4 + j * .6))
        shape('M0 0 C-23 28 -53 20 -81 102 Q-24 88 0 0Z', '#0d2031df')
        shape('M0 0 Q33 10 55 78 Q13 56 0 0', '#132634e0')
        restore()
      }
      restore()
    }
    for (let j = 0; j < 7; j++) twig(2147 - j * 92 - 210 * breeze, -149 - j * 11, 1.14 + randomUnit() * .6, j * 2)
    twig(2207 - 255 * breeze, 21, 1.28, 1)
    for (let j = 0; j < 43; j++) {
      let x = randomUnit() * 2230 - 95,
        y = randomUnit() * 969 - 137
      let r = 11 + 52 * randomUnit()
      c.globalAlpha = .045 + .035 * sin(2 * t + j)
      ellipse(j % 3 ? '#9bc7dd' : '#ffe0b1', x - 288 * breeze, y + 9 * cos(t * 2 + j), r)
      c.globalAlpha = 1
    }
    halo(510, 106, 680, 622, '#ffc67f43')
    halo(647, 343, 446, 660, '#ffe3b818')
    // 衣褶和转肩
    const lean = 22 * raiseHead - 15 * easeBack + 3 * inhale
    place(55 + lean, -86 - 13 * raiseHead + 9 * easeBack - 5 * inhale, 1.84)
    c.translate(-1330, 0)
    place(1503, 557, 1, -.03 * raiseHead + .012 * easeBack + .007 * inhale)
    c.translate(-1503, -557)
    shape('M1159 843 Q1171 728 1288 577 L1389 473 L1419 412 L1595 473 L1653 561 Q1657 585 1672 598 L1742 680 Q1767 722 1774 758 L1821 884 L1090 907Z', horizontal(1185, 1740, '#3d5873', '#7792ad', '#60799b', '#455976'), '#d9d8cd', 1.3)
    shape('M1289 577 L1390 473 L1445 529 L1436 616 L1533 889 H1199Z', vertical(476, 784, '#7190ad', '#385470'))
    shape('M1370 536 Q1434 555 1466 618 L1516 735 L1514 805 L1462 650 L1417 585 L1370 558Z', '#2b4361')
    shape('M1390 479 L1609 585 L1717 899 L1674 862 L1598 634 L1491 553Z', '#263d57')
    shape('M1395 464 L1534 489 L1593 540 L1610 600 L1598 666 Q1594 672 1584 665 L1484 548Z', '#203650')
    shape('M1630 530 Q1662 574 1665 635 L1619 588 L1591 568Z', '#1f3047')
    shape('M1624 532 L1652 566 Q1666 593 1664 627 L1622 586 L1598 558Z', '#526885')
    shape('M1480 750 L1595 748 Q1610 747 1612 756 L1653 892 L1502 897Z', '#263b52')
    shape('M1483 754 L1597 749 Q1602 750 1607 757 L1625 801 Q1629 816 1615 816 L1522 819 Q1500 817 1499 808Z', '#627d9a')
    shape('M1684 690 L1763 681 L1785 732 L1710 742Z', '#3a5472')
    place(1631, 637, 1, -.35, 1.1)
    ellipse('#1e344f', 0, 0, 15)
    ellipse('#617893', 1, -2, 11)
    ellipse('#142a42', 4, -3, 3)
    restore()
    restore()
    // 颈后轮廓延伸至衣领下部
    shape('M1431 350 L1531 308 L1659 433 Q1679 493 1610 548 L1598 565 L1405 453Z', '#e19a64')
    shape('M1435 372 L1537 344 L1655 472 L1605 545 L1420 447Z', '#b86b45')
    shape('M1423 356 L1499 368 L1594 493 L1605 545 L1417 437Z', '#f4b27a')
    shape('M1389 473 L1419 413 L1534 483 L1615 547 L1598 625 Q1595 644 1582 632 L1480 546Z', vertical(414, 644, '#8299b4', '#526984'), '#b3bdc5', 1)
    stroke('#425878', 1.7, [1389, 473], [1488, 545], [1584, 635])
    // 头颈绕枕骨转动。笑意先上眼角，随后带动嘴与脸颊。
    const opening = step(3, 17),
      blink = 1 - step(32, 34) + step(34, 37),
      aEye = (.56 + .44 * opening) * (1 - .83 * smile) * blink
    place(1496 + 10 * raiseHead, 392 - 9 * raiseHead + 3 * easeBack, 1, .133 - .206 * raiseHead + .057 * easeBack + .012 * sin(t * 4))
    c.translate(-1496, -392)
    let jaw = 9 * (smile - 1)
    shape('M1386 276 Q1395 164 1482 141 C1573 112 1647 160 1684 214 C1702 237 1713 263 1726 286 L1730 299 L1724 330 Q1744 349 1743 359 Q1743 369 1724 374 L1721 400 L1709 412 L1696 430 L' + (1693 + 6 * smile) + ' ' + (437 + 7 * smile) + ' L1691 ' + (456 + jaw) + ' Q1696 ' + (492 + jaw) + ' 1653 ' + (501 + jaw) + ' L1636 ' + (505 + jaw) + ' Q1554 471 1501 436 L1431 392Z', horizontal(1398, 1742, '#eea268', '#f6ae76', '#ffbf83', '#f4ae6e'))
    shape('M1468 337 L1498 367 L1580 475 L1515 446 L1460 401Z', '#f2a670')
    shape('M1507 374 Q1577 476 1658 497 L1639 ' + (504 + jaw) + ' L1531 454Z', '#ffbe81')
    shape('M1407 266 L1425 401 Q1474 391 1490 370 L1528 407 L1546 395 L1500 307Z', '#914c35')
    shape('M1488 328 C1490 342 1507 391 1546 392 L1526 402 L1490 374Z', '#733f34')
    // 发际线与鬓角
    shape('M1425 411 Q1409 391 1400 381 L1398 362 L1378 333 Q1371 322 1379 300 Q1352 269 1368 239 Q1367 209 1393 193 C1407 165 1442 154 1461 142 Q1479 126 1516 129 C1543 116 1570 120 1580 137 Q1602 142 1606 164 Q1574 145 1547 152 Q1583 184 1598 224 Q1601 256 1570 284 L1561 310 L1545 301 L1544 316 Q1539 288 1510 288 Q1477 293 1487 350 L1480 366 Q1466 388 1430 402Z', '#201f27')
    shape('M1381 301 Q1362 273 1369 234 L1386 206 L1409 194 Q1383 208 1381 242 L1395 223 Q1374 272 1381 301Z', '#f7dbb9')
    shape('M1385 207 Q1408 157 1490 146 L1456 155 Q1493 126 1537 138 Q1492 137 1470 152 Q1530 133 1579 159 L1589 170 Q1557 149 1515 151 Q1461 169 1398 195Z', '#f8d9b7')
    shape('M1523 129 Q1558 109 1584 140 L1599 160 Q1559 127 1523 129Z', '#e5bea2')
    shape('M1466 230 Q1496 185 1547 180 L1518 168 L1550 172 Q1533 151 1484 161 Q1534 133 1580 164 L1608 188 L1573 179 L1597 204 L1553 191 L1581 206 Q1500 198 1466 230Z', '#f9dbb7')
    shape('M1398 295 Q1404 252 1441 229 L1417 244 Q1459 195 1514 202 Q1413 232 1398 295Z', '#4e4750')
    shape('M1436 266 Q1494 208 1554 229 Q1529 228 1496 248 L1539 239 L1514 262 Q1554 251 1599 214 L1574 259 L1571 309 L1540 293 L1546 311 Q1532 288 1518 284 Q1496 286 1481 309 L1495 284 L1534 261 L1496 270 L1515 254 Q1473 264 1463 284 L1487 255Z', '#998e90')
    shape('M1494 267 L1535 239 L1490 250 Q1536 204 1576 204 L1530 218 L1568 215 L1524 235 L1560 230Z', '#c1b2ac')
    shape('M1529 255 L1563 225 L1543 229 L1580 206 L1561 209 L1596 189 L1602 212 L1594 246 L1562 280 L1577 247 L1538 269 L1561 243Z', '#f4d5b6')
    shape('M1556 302 L1545 284 L1543 302 L1529 289 L1501 283 Q1537 276 1565 267 L1552 288Z', '#706568')
    shape('M1409 360 Q1457 363 1487 332 L1456 364 L1487 357 L1457 372 L1469 376 L1430 383 L1443 377 L1415 374 L1433 368Z', '#857776')
    shape('M1423 401 Q1444 389 1489 359 L1456 396 L1443 402Z', '#c4a28c')
    // 耳廓
    shape('M1545 311 C1525 276 1495 286 1486 317 C1479 343 1496 379 1516 387 Q1532 398 1547 389 L1551 364Z', '#f5ad72')
    shape('M1493 343 C1486 316 1502 289 1521 300 Q1534 307 1535 326 Q1524 304 1517 311 L1534 331 L1516 341 Q1536 343 1540 363 Q1527 355 1515 356 C1497 355 1538 330 1504 311 Q1494 313 1493 343Z', '#9f5434')
    stroke('#ffe0a7', 2, [1489, 326], [1491, 305, 1509, 298])
    // 抬眉与眼神
    const brow = -5 * opening + 5 * smile
    place(0, brow)
    shape('M1658 281 Q1684 264 1703 275 L1696 288 L1684 282Z', '#473036')
    shape('M1658 281 L1673 274 L1684 273 L1669 281Z', '#ab694f')
    shape('M1710 287 Q1713 275 1722 271 L1727 281Z', '#503236')
    restore()
    place(1678, 306 - 4 * smile, 1, -.02 - .04 * smile)
    shape('M-39 -4 L-13 -1 L17 -10 Q4 0 -23 10 L-16 5Z', '#aa6042')
    shape('M-13 15 Q22 13 18 -8 Q22 38 -13 15Z', '#b86341')
    place(0, 0, 1, 0, .01 + .99 * aEye)
    c.globalAlpha = ease((aEye - .2) / .25)
    shape('M-20 5 Q-2 -13 15 -8 Q20 3 14 8 Q-6 13 -20 5Z', '#f9e1c0')
    place(6 + 2 * opening, 1 + 3 * (1 - opening))
    ellipse('#322125', 0, 0, 8, 9)
    ellipse('#100e18', 0, 0, 4.6)
    ellipse('#fff5dc', 2, -4, 2)
    restore()
    restore()
    shape('M-28 5 Q-3 ' + (-12 - 4 * aEye) + ' 15 -9 L17 -3 Q1 ' + (-7 - 3 * aEye) + ' -21 5Z', '#291d23')
    c.globalAlpha = .8 * ease(aEye * 1.5)
    stroke('#5e3126', 1.3, [-20, 7], [0, 9 + 3 * aEye, 12, 6 * aEye])
    restore()
    place(1719, 304 - 3 * smile)
    place(0, 0, 1, 0, .01 + .99 * aEye)
    c.globalAlpha = ease((aEye - .2) / .25)
    shape('M-9 -1 Q0 -10 10 -5 L7 6 Q1 6 -7 4Z', '#fff2d5')
    ellipse('#492727', 4, -1, 4.6, 6)
    restore()
    shape('M-10 -1 Q-4 -10 11 -7 L12 -2 Q1 -4 -8 2Z', '#432326')
    shape('M-8 5 L8 11 L4 22Z', '#bb6844')
    restore()
    shape('M1694 281 L1698 308 Q1702 327 1710 335 Q1693 323 1694 281Z', '#b06141')
    shape('M1709 285 L1711 316 L1725 336 L1710 324Z', '#ffc284')
    shape('M1693 345 Q1687 371 1703 372 L1718 378 L1737 369 Q1743 365 1740 361 Q1725 366 1717 363 L1696 370Z', '#bc6841')
    shape('M1693 351 Q1688 373 1701 373 L1720 376 Q1729 371 1718 367 L1706 369 L1700 372 Q1690 371 1693 351Z', '#502925')
    shape('M1696 353 Q1696 369 1713 364 L1734 360 L1716 359Z', '#ffce8a')
    shape('M1715 376 L1722 379 L1719 398Z', '#984728')
    shape('M1693 345 Q1682 377 1646 ' + (407 - 13 * smile) + ' L1625 ' + (453 + 12 * smile) + ' L1656 ' + (415 - 4 * smile) + ' L1685 380Z', '#aa5d3c')
    shape('M1681 373 Q1662 394 1655 ' + (412 - 8 * smile) + ' L1646 414 L1670 384Z', '#ce7547')
    // 口角由轻抿到微笑，牙齿只在笑意展开后显露
    place(1686, 409 + 3 * (1 - smile), 1, .035 - .045 * smile)
    place(0, 0, 1, 0, .08 + .92 * smile)
    shape('M-32 0 Q-9 -5 23 0 L10 27 Q-16 30 -32 0Z', '#442222')
    c.globalAlpha = step(29, 41)
    shape('M-31 0 Q-16 -4 26 -2 L22 7 L12 7 L5 4 L0 7 L-7 6 L-12 4 L-14 3 L-21 5Z', '#fff0d2')
    shape('M-25 12 Q-8 4 12 27 Q-10 32 -25 12Z', '#914531')
    restore()
    shape('M-35 2 Q-8 -12 26 -10 L35 -6 L31 -2 Q2 -6 -35 2Z', '#a85137')
    shape('M-32 1 Q-16 ' + (9 + 23 * smile) + ' 10 ' + (3 + 22 * smile) + ' Q24 ' + (12 + 33 * smile) + ' -2 ' + (10 + 24 * smile) + ' Q-24 ' + (9 + 20 * smile) + ' -32 1Z', '#de794a')
    shape('M-31 ' + (4 - 5 * smile) + ' Q-20 -4 8 -2 L-23 2Z', '#63281d')
    shape('M-16 ' + (22 + 19 * smile) + ' Q-7 ' + (27 + 18 * smile) + ' 9 ' + (25 + 19 * smile) + ' L0 ' + (32 + 20 * smile) + ' Q-22 ' + (34 + 18 * smile) + ' -16 ' + (22 + 19 * smile) + 'Z', '#b86542')
    restore()
    ellipse('#383136', 1681, 468 + jaw, 2.45)
    shape('M1642 ' + (489 + jaw) + ' Q1661 ' + (496 + jaw) + ' 1689 ' + (486 + jaw) + ' Q1666 ' + (504 + jaw) + ' 1648 ' + (502 + jaw) + 'Z', '#a55837')
    stroke('#ffdcac', 1.7, [1608, 160], [1678, 184, 1702, 260])
    halo(1411, 181, 161, 170, '#ffb77424')
    restore()
    restore()
    // 右侧题字
    fillRect(vertical(816, 1092, '#07152400', '#0713249d'), 0, 816, 1920, 276)
    halo(1360, 455, 605, 479, '#09132869')
    atmosphere(101, 119, '#ffe1b0')
    veil()
    for (let j = 0; j < 6; j++) {
      let x = 1883 + 122 * j - 422 * breeze,
        y = 174 + 131 * j + 137 * sin(1.4 * t + j * 2)
      place(x, y, .39 + .27 * randomUnit(), -1.6 + 1.3 * t + 2 * j)
      shape('M0 0 C-24 -1 -32 6 -68 4 Q-47 23 0 0Z', j % 2 ? '#d99b54c1' : '#e8bb6ec6')
      restore()
    }
    function line(s, x, y, k, col, sp, q, st) {
      if (q < .001) return
      place(x + 19 * (1 - q), y + 44 * (1 - q))
      c.globalAlpha = q
      c.shadowBlur = 11
      c.shadowColor = '#071326cf'
      c.shadowOffsetY = 5
      lettering(s, 0, 0, k, col, sp, 'Noto Serif SC', st)
      restore()
    }
    let a0 = step(0, 19),
      a1 = step(0, 14),
      a2 = step(17, 34)
    line('一生山河', 1318, 283, 43, '#f4cd86', 15, 1, 1)
    for (let side of [-1, 1]) {
      let xx = 1318 + side * 148
      stroke('#e2b370', 2, [xx, 283], [xx + side * (42 + 96 * a0), 283])
    }
    line('走过万水千山，', 1322, 442, 94, '#fff3da', 3.8, .66 + .34 * a1, 2.1)
    line('他怎样写故乡？', 1331, 588, 103, '#ffda92', 4.8, a2, 2.1)
  }

  // 青年。头颈、眉眼和身体分别运动，左侧按节奏落下姓名与生卒年。
  function nameCard() {
    function young(rot, lookX, lookY, brow, blink, breath, bank) {
      place(233, 659, 1, bank)
      c.translate(-233, -659)
      const hair = '#211f25',
        edge = '#ffd8a7'
      place(0, breath)
      shape('M-261 807 Q-46 655 119 575 L135 500 C143 474 320 484 342 508 L348 586 Q487 662 533 744 L611 1160 L-324 1160Z', horizontal(-8, 495, '#ffecd3', '#ffe9cf', '#dfd7cd'), edge, 1.9)
      shape('M-143 862 L98 615 L14 777 L-18 959 L-150 1130Z M-58 960 L192 649 L63 882 L-47 1130Z M73 960 L239 801 L145 1080Z M268 918 L446 704 L541 802 L461 756Z', '#bfb0aa')
      shape('M244 799 L249 656 L184 648 L183 637 L313 637 L277 653Z', '#ad9d97')
      shape('M119 575 L134 501 Q165 480 317 493 L342 510 L348 586 Q287 664 221 643 Q166 637 119 588Z', '#fff1da')
      shape('M119 586 Q155 619 213 625 L163 537 Q205 548 225 571 Q241 604 243 634 Q171 636 119 586Z M263 633 Q326 625 348 597 Q331 628 263 633Z', '#c3b1a9')
      shape('M139 512 C116 472 326 470 335 508 C340 536 274 540 262 580 L256 636 C253 556 223 555 139 512Z', '#614536')
      shape('M144 397 L152 513 Q233 547 244 569 L256 632 Q258 563 320 531 L329 345Z', horizontal(135, 310, '#f5a668', '#ffbd7d', '#ea9761'))
      shape('M147 466 L161 495 L202 536 L238 556 L255 589 L263 567 L228 525 L303 469 L328 409 L303 360Z', '#96553b')
      shape('M186 630 L254 639 L321 634 L319 651 L272 655 Q254 682 239 654 L187 651 Q181 647 186 630Z', '#b69f8e')
      shape('M189 621 L249 634 L321 629 L320 645 L256 648 L187 642 Q182 632 189 621Z', '#fff0cf')
      ellipse('#ddc9b3', 257, 642, 18.5, 19)
      ellipse('#fff0d8', 258, 638, 16.9)
      shape('M334 817 Q390 750 445 718 Q481 736 561 947 L565 1141 L239 1153Z', vertical(756, 1112, '#efdfcc', '#b7afb0'))
      place(241 + 6 * sin(rot), 426 + breath * .32, 1, rot)
      c.translate(-241, -426)
      shape('M99 343 C60 153 236 83 338 164 Q425 233 380 347 L350 416 L323 451 L316 394 L153 439Z', horizontal(129, 339, '#29242a', '#211e23', '#151a25'), '#e2bd86', 1.7)
      shape('M91 341 Q97 280 106 255 C125 170 216 160 284 196 L346 212 L353 364 L325 407 Q315 443 281 454 Q206 489 145 478 C113 474 98 418 91 385 Q88 368 91 341Z', horizontal(90, 348, '#ffc889', '#ffb978', '#f5a86a'))
      shape('M327 380 L306 432 Q267 476 149 478 Q222 490 292 451 Q319 432 327 380Z', '#d8885588')
      shape('M104 261 Q129 187 181 184 Q254 173 291 211 Q300 218 297 252 Q298 267 314 290 Q326 309 322 357 L331 359 L356 336 L376 343 C400 261 368 170 298 151 C231 119 117 153 104 261Z', hair)
      shape('M96 251 Q129 132 243 135 Q158 143 121 211Z', '#514148')
      shape('M325 376 Q337 324 364 327 Q398 330 375 385 Q362 417 324 407Z', '#f4ae72')
      shape('M328 354 Q357 309 379 342 Q370 332 351 339Z', '#ffd79a')
      shape('M334 387 Q344 374 339 359 Q359 319 374 351 L375 370 Q368 339 346 355 Q368 375 359 384 Q344 390 334 387Z', '#905431')
      shape('M346 356 Q364 342 371 358 L365 357 L357 366Z', '#d5864f')
      shape('M105 278 Q137 271 155 298 L149 319 L134 320 L146 310 L151 293Z M183 274 L199 296 L239 273 L264 275 L240 263Z', '#b7764d')
      function eye(x, y, s, fl) {
        place(x, y, s)
        let lid = 1 - blink
        let upper = -2 - 12 * lid + 7 * lookY
        let lower = 2 + 6 * lid + 4 * lookY
        let path = 'M-30 4 Q-23 ' + (upper - 7) + ' -5 ' + upper + ' Q16 ' + upper + ' 37 4 Q3 ' + lower + ' -30 4Z'
        shape('M-26 9 Q-7 14 13 12 Q1 22 -26 9Z', '#da925b')
        if (lid > .03) {
          c.save()
          c.clip(new Path2D(path))
          shape(path, '#ffdfb4')
          ellipse('#261f22', -7 + lookX * 6, -5 + lookY * 10, 10.4)
          ellipse('#ffdb98', -10 + lookX * 6, -9 + lookY * 10, 1.8)
          restore()
        }
        shape('M-31 5 Q-26 ' + (upper - 7) + ' -6 ' + (upper - 2) + ' Q15 ' + (upper - 2) + ' 38 4 L28 2 Q10 ' + (upper + 1) + ' -5 ' + (upper + 2) + ' Q-21 ' + (upper + 2) + ' -26 5Z', hair)
        if (fl) stroke(hair, 2.4, [-29, 4], [-20, upper, -3, upper])
        restore()
      }
      eye(127, 304, .72, true)
      eye(231, 301, 1, false)
      place(0, brow)
      shape('M105 277 L114 269 L137 269 Q152 270 155 274 L160 285 L140 279Z M182 270 L223 264 L236 264 L248 273 L227 273 L192 280 L184 276Z', hair)
      restore()
      shape('M152 274 Q172 287 144 347 L140 359 L144 337 Q157 301 158 293Z M141 352 Q156 348 164 350 L194 360 Q201 362 196 343 Q207 366 192 369 L169 364 L148 371 Q136 370 141 352Z', '#a25c38')
      shape('M155 349 Q163 343 186 354 L194 361 L174 355 L155 352Z', '#ffbb79')
      shape('M144 359 Q147 352 155 364 L159 367 L147 367Z M166 362 Q166 346 189 366 L177 363Z', hair)
      shape('M135 403 Q146 381 161 388 Q170 382 203 400 L177 415 Q148 424 135 403Z', '#aa5231')
      shape('M140 405 L161 399 L199 403 Q171 424 146 414Z', '#ec8862')
      shape('M134 407 Q135 399 141 401 Q151 396 161 399 Q171 394 202 399 L209 405 L199 404 Q173 398 163 403 L154 401 Q142 403 134 408Z', hair)
      shape('M148 422 L155 417 L174 417 L183 422 Q162 434 148 422Z', '#894b31')
      ellipse(hair, 172, 440, 3.25)
      shape('M93 329 Q87 395 119 459 L129 469 Q93 438 90 372Z', '#ffdfa5')
      restore()
      restore()
      restore()
    }
    const d = step(9, 53),
      wave = sin(t * 2.1)
    fillRect(vertical(0, 930, '#0a1826', '#224958', '#b39171', '#42676a'), 0, 0, 1920, 1080)
    halo(1620, 403, 946, 680, '#e4bc7e66')
    halo(1190, 516, 467, 422, '#ffd99788')
    ellipse('#f7da9f', 1184, 615 - 96 * d, 114)
    for (let i = 0; i < 3; i++) {
      place(-74 * i * u, 0)
      ridge(540 + 88 * i, 213 - 33 * i, .6 + i * 2.44, ['#446271', '#2a4558', '#182d42'][i], i * 6)
      restore()
      mist(1076 - 128 * u * i, 594 + i * 66, 802, '#cee4cf26')
    }
    fillRect(vertical(740, 1080, '#8f9484', '#2d5861', '#0b2338'), 0, 738, 1920, 342)
    for (let i = 0; i < 156; i++) {
      let x = randomUnit() * 2200 - 123,
        y = 738 + randomUnit() ** 1.8 * 405
      ellipse(i % 3 ? '#0c263342' : '#ede9b94a', x + 28 * sin(t * 2 + i), y, 8 + randomUnit() ** 2 * 124, (y - 660) * .006, 0)
    }
    for (let i = 0; i < 66; i++) {
      let y = 739 + randomUnit() ** 2 * 345
      ellipse('#ffcf85a3', 1181 + (y - 640) * sin(i + t * 1.77) * .61, y, 11 + randomUnit() * 55, .8 + randomUnit() * 2)
    }
    place(-312 * u, 0)
    pine(460, 1057, 241, '#0c2334')
    pine(215, 1092, 419, '#0c2334')
    pine(627, 1061, 198, '#0c2334')
    shape('M-20 945 Q412 882 721 983 Q991 1035 1366 1087 L-20 1120Z', '#0c2334')
    restore()
    fillRect(horizontal(43, 1311, '#071626dc', '#061628bf', '#0b1d2f97', '#06162700'), 0, 0, 1920, 1080)
    for (let i = 0; i < 6; i++) {
      let xx = 1040 - 1120 * u + 105 * i,
        yy = 280 - 182 * u + 19 * i - 107 * sin(u * 2.32 + i * .42),
        k = .6 + randomUnit() * .51
      place(xx, yy, k, -.12)
      let b = sin(t * 7 + i * 1.15) * 17
      shape('M-36 ' + b + ' Q-19 ' + (b - 9) + ' -3 0 Q17 ' + (b * .98 - 11) + ' 36 ' + b * .9 + ' Q19 ' + (b * .9 - 8) + ' -3 5 Q-20 ' + (b - 5) + ' -36 ' + b, '#e6d3a6')
      restore()
    }
    halo(1480, 520, 819, 702, '#ffc48245')
    place(1045 + 28 * d, -131 - 24 * d, 1.62)
    young(-.24 + .284 * d - .01 * wave, -.1 - .71 * step(23, 32) + .21 * step(76, 90), .92 - 1.24 * step(10, 29), 4 - 5 * d, step(17, 20) - step(20, 23) + step(80, 82) - step(82, 86), 4.5 * sin(3 * t), .038 * (1 - d))
    restore()
    for (let j = 0; j < 26; j++) {
      let x = randomUnit() * 2300 - 231 + u * 388,
        y = 925 + randomUnit() * 219 - u * 190
      halo(x, y, 34, 34, '#fee09838')
      ellipse('#ffe9af68', x, y, randomUnit() * 3 + 2)
    }
    function br(x, y, q, a) {
      place(x, y, q, a)
      let v = sin(t * 3.5 + x) * 19
      stroke('#091a23', 4, [0, 0], [v + 22, -156], [v + 6, -281])
      for (let j = 0; j < 7; j++) {
        place(10 + v * .48, -j * 28, j % 2 ? 1 : -1, .14 * sin(j + t * 5), 1)
        shape('M0 0 Q-64 -46 -98 -32 Q-46 -33 0 13Z', '#0c1e29')
        restore()
      }
      place(v + 6, -267, .96, .17 * sin(t * 3 + x))
      shape('M-4 12 Q-24 -50 -7 -102 Q12 -62 5 -4Z', '#102a36')
      restore()
      restore()
    }
    for (let i = 0; i < 12; i++) br(i * 98 - 273 * u, 1231 + 19 * cos(i), .61 + .5 * randomUnit(), -.46 + .12 * sin(t * 2.3 + i))
    fillRect(vertical(911, 1097, '#08152300', '#0c1b2d9c'), 0, 900, 1920, 200)
    veil()
    atmosphere(147, 158, '#ffe6b4')
    c.save()
    c.shadowColor = '#030c15df'
    c.shadowBlur = 19
    c.shadowOffsetY = 7
    let bar = step(1, 21)
    stroke('#e4bc77', 2, [510 - 200 * bar, 280], [510 - 135 * bar, 280])
    stroke('#e4bc77', 2, [510 + 135 * bar, 280], [510 + 200 * bar, 280])
    lettering('一生山河', 510, 281, 46, '#eeca88', 13, 'Noto Serif SC', .7)
    for (let j = 0; j < 3; j++) {
      let b = 1 - (1 - clamp((f - j * 4) / 23)) ** 3
      c.globalAlpha = b
      lettering('毛泽东'[j], 510 + (j - 1) * (205 + 39 * (1 - b)), 471 + 72 * (1 - b), 177, '#fff2d7', 0, 'Noto Serif SC', 4)
    }
    c.globalAlpha = step(15, 31)
    lettering('1893 — 1976', 510, 666, 51, '#ebcd94', 7, 'Noto Serif SC', .7)
    restore()
  }
  if (chapter === 'opening') opening()
  else nameCard()
  c.restore()
}
ctx.save()
ctx.scale(width / 1920, height / 1080)
const seconds = localFrame / fps
if (seconds < 4) biographyStudy(ctx, 'opening', seconds / 4)
else biographyStudy(ctx, 'nameCard', (seconds - 4) / 4)
ctx.restore()
