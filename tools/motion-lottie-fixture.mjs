// An original vector example. The nonzero in-point and the source rate
// intentionally differ from the editor's 24 fps project.
export function movingBadge() {
  const prop = (k) => ({ a: 0, k })
  const move = (a, b, from = 12, to = 72) => ({ a: 1, k: [
    { t: from, s: a, e: b, o: { x: .33, y: .33 }, i: { x: .67, y: .67 } }, { t: to, s: b },
  ] })
  const ks = { o: prop(100), r: move([0], [240]), p: move([52, 135, 0], [428, 135, 0]),
    a: prop([0, 0, 0]), s: prop([100, 100, 100]) }
  const group = (shape, fill) => ({ ty: 'gr', it: [
    shape,
    { ty: 'fl', c: prop(fill), o: prop(100), r: 1 },
    { ty: 'tr', p: prop([0, 0]), a: prop([0, 0]), s: prop([100, 100]), r: prop(0), o: prop(100), sk: prop(0), sa: prop(0) },
  ] })
  return {
    v: '5.12.1', w: 480, h: 270, fr: 30, ip: 12, op: 72, assets: [],
    layers: [{ ddd: 0, ind: 1, ty: 4, nm: 'Badge', sr: 1, ks, ip: 12, op: 72, st: 0, bm: 0,
      shapes: [
        group({ ty: 'el', p: prop([0, -16]), s: prop([16, 16]), d: 1 }, [1, .97, .84, 1]),
        group({ ty: 'rc', p: prop([0, 0]), s: prop([55, 75]), r: prop(20), d: 1 }, [.02, .82, .66, 1]),
      ],
    }],
  }
}
