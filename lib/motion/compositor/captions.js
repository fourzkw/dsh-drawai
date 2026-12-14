// One layout and word-timing function for the workbench, DrawAI export
// and the compatibility renderer. Keep CSS units explicit for both React
// and CSSStyleDeclaration. Subtitle text never becomes HTML.
export function captionView(row, frame) {
  const style = row.style || {}
  const align = ['left', 'center', 'right'].includes(style.align) ? style.align : 'center'
  const boxStyle = {
    position: 'absolute', left: '6%', right: '6%', bottom: Math.max(0, Number(style.bottom) || 72) + 'px',
    display: 'flex', justifyContent: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center',
    pointerEvents: 'none',
  }
  const innerStyle = {
    maxWidth: Math.max(120, Number(style.maxWidth) || 1120) + 'px',
    color: style.color || '#fff', background: style.backgroundColor || 'rgba(0,0,0,0.62)',
    borderRadius: '8px', padding: '10px 18px', fontFamily: '"Noto Sans SC", "Microsoft YaHei", sans-serif',
    fontSize: Math.max(12, Number(style.fontSize) || 42) + 'px',
    fontWeight: Math.max(100, Number(style.fontWeight) || 600),
    lineHeight: 1.35, textAlign: align, whiteSpace: 'pre-wrap',
  }
  const words = (Array.isArray(row.words) ? row.words : []).map((word) => {
    const start = Number(word.offsetFrames || 0)
    const active = frame >= start && frame < start + Math.max(1, Number(word.durationFrames) || 1)
    return { text: word.text, color: active ? style.highlightColor || '#ffd66b' : '' }
  })
  return { boxStyle, innerStyle, words }
}

export function createCaptionSurface() {
  let mounted = []
  function mount(row, view) {
    const box = document.createElement('div'), inner = document.createElement('div')
    Object.assign(box.style, view.boxStyle)
    Object.assign(inner.style, view.innerStyle)
    box.appendChild(inner)
    if (!view.words.length) inner.textContent = row.text
    const spans = view.words.map(({ text }) => {
      const span = document.createElement('span')
      span.textContent = text
      inner.appendChild(span)
      return span
    })
    return { row, box, spans }
  }
  return {
    paint(parent, active) {
      if (active.length !== mounted.length || active.some(({ row }, i) => row !== mounted[i].row)) {
        mounted = active.map(({ row, local }) => mount(row, captionView(row, local)))
        parent.replaceChildren(...mounted.map((item) => item.box))
      }
      mounted.forEach(({ row, spans }, i) => {
        if (!spans.length) return
        const { words } = captionView(row, active[i].local)
        spans.forEach((span, j) => { span.style.color = words[j].color })
      })
    },
    dispose() { mounted = [] },
  }
}
