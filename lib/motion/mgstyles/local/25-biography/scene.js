// 《架桥人 · 林岚》为虚构人物示例。紧接 components.js，16:9、30 fps、240 帧。
const { portrait, river, plan, title, caption } = biography(ctx)
const t = localFrame / fps
function ease(a, b) {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)))
  return u * u * (3 - 2 * u)
}
ctx.save()
ctx.scale(width / 1920, height / 1080)
if (t >= 2.6 && t < 4.8) {
  plan(.08 + .92 * ease(2.6, 4.45))
  caption('后来，她在图纸上连起了两岸。')
} else {
  const grown = t >= 4.8
  const blinkAt = grown ? 6.4 : 1.62
  river(t, grown)
  portrait(1440, 414, {
    grown, scale: grown ? 1.28 : 1.13, coat: grown ? '#495D72' : '#476865',
    gaze: .7 - 1.5 * ease(.32, .52) + .55 * ease(5.1, 5.33),
    tilt: -.14 + .21 * ease(.45, 1.12) - .08 * ease(5.4, 6.2),
    blink: ease(blinkAt, blinkAt + .09) - ease(blinkAt + .09, blinkAt + .2),
    wind: Math.sin(t * 3.1) + .35 * Math.sin(t * 5.3)
  })
  if (grown) title('林 岚', '架桥人', ease(4.88, 5.3))
  else caption('林岚小时候，过江要等渡船。')
}
ctx.restore()
