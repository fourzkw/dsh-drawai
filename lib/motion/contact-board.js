export function board(Resvg, tile, samples, fps, after, before) {
  const { width, height, columns, w, h } = tile
  const content = []
  function cell(index, row, image, variant) {
    const remainder = before ? 0 : samples.length % columns
    const margin = remainder && index >= samples.length - remainder ? (columns - remainder) * (width + 12) / 2 : 0
    const x = 12 + Math.round(margin) + (index % columns) * (width + 12)
    const y = 12 + Math.floor(index / columns) * (height + 38)
    const seconds = (row.frame / fps).toFixed(3)
    const label = (variant ? variant + '    ' : '') + '#' + String(row.frame).padStart(3, '0') + '     ' + seconds + 's'
    content.push(`<g transform="translate(${x} ${y})"><rect width="3" height="15" fill="${variant === 'A' ? '#faaf66' : '#50dfc4'}"/>
      <text x="10" y="12" font-size="14" font-weight="bold" fill="#e2e7ef">${label}</text>
      <rect y="24" width="${width}" height="${height}" fill="#252d3c"/>`)
    if (image) content.push(`<image y="24" width="${width}" height="${height}" href="data:image/png;base64,${image.png.toString('base64')}"/>`)
    else content.push(`<text x="${width / 2}" y="${height / 2 + 26}" fill="#96a2b6" font-size="14" text-anchor="middle">NO FRAME</text>`)
    content.push('</g>')
  }
  samples.forEach((row, i) => {
    if (before) cell(i * 2, row, before.get(row.frame), 'A')
    cell(before ? i * 2 + 1 : i, row, after.get(row.frame), before ? 'B' : '')
  })
  return new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="Consolas,DejaVu Sans Mono,monospace">
    <rect width="100%" height="100%" fill="#111722"/>${content.join('')}</svg>`).render().asPng()
}
