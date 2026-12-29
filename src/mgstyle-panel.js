/* Included in the client factory. The covers and short samples already ship
 * with the creator centre. A local series can supply its own SVG instead. */

function MgStyleLibrary({ mode, initialSelection, replaceId, onAdd, onClose }) {
  const h = React.createElement
  const locale = drawaiUseLocale(React)
  const kind = (style) => drawaiT(style.projectTemplate ? '系列' : '视觉风格')
  const ref = React.useRef(null)
  const [query, setQuery] = React.useState('')
  const [selected, setSelected] = React.useState(initialSelection?.slug)
  const [detail, setDetail] = React.useState(!!initialSelection?.slug)
  React.useEffect(() => {
    const dialog = ref.current
    if (!dialog.open) dialog.showModal()
    return () => dialog.close()
  }, [])
  // Expand the search index only. onAdd must still receive the original style.
  const catalog = motionCore.mgCatalog
  const searchIndex = React.useMemo(() => locale === 'en' ? {
    styles: catalog.styles.map((style) => ({
      ...style, original: style,
      heading: [style.heading, kind(style), drawaiT(style.oneLiner), drawaiT(style.subtitle),
        drawaiT(style.sampleTitle), drawaiT(style.projectHint), ...(style.signature || []).map((line) => drawaiT(line))].join(' '),
    })),
  } : catalog, [catalog, locale])
  const results = motionCore.searchMgStyles(searchIndex, query).map((style) => style.original || style)
  const active = results.find((style) => style.slug === selected) || results[0]
  const back = () => {
    ref.current.querySelector('video')?.pause()
    setDetail(false)
    requestAnimationFrame(() => ref.current?.querySelector('[aria-pressed=true]')?.focus())
  }
  const select = (item) => {
    setSelected(item.slug)
    setDetail(true)
    requestAnimationFrame(() => ref.current?.querySelector('.mg-back')?.focus())
  }
  const search = (value) => {
    setQuery(value)
    setDetail(false)
    ref.current.querySelector('.mg-grid')?.scrollTo(0, 0)
  }
  const cancel = (event) => {
    if (detail && ref.current.querySelector('.mg-back')?.offsetWidth) {
      event.preventDefault()
      back()
    } else onClose()
  }
  const media = (style, preview = false) => {
    const url = '/drawai/creator-previews/' + style.slug
    const cover = style.preview ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(style.preview) : url + '.jpg'
    const colors = Object.values(style.palette || {}).slice(0, 4)
    const background = colors.length > 1 ? 'linear-gradient(120deg,' + colors.join(',') + ')' : style.palette?.page
    return h('span', { className: 'mg-media', style: { background } },
      preview && !style.preview
        ? h('video', { controls: true, muted: true, playsInline: true, preload: 'none',
            'aria-label': drawaiT('{name} 样片', { name: drawaiT(style.sampleTitle || style.name) }), poster: cover, src: url + '.mp4' })
        : h('img', { src: cover, alt: preview ? drawaiT('{name} 示例', { name: drawaiT(style.name) }) : '', loading: preview ? 'eager' : 'lazy',
            onError: (e) => { e.currentTarget.style.visibility = 'hidden' } }),
      !preview && style.projectTemplate && h('span', { className: 'mg-tag' }, drawaiT('系列')))
  }
  const card = (item) => h('button', {
    key: item.slug, type: 'button', className: 'mg-card', 'data-slug': item.slug,
    'aria-pressed': item === active, onClick: () => select(item),
  }, media(item), h('strong', null, drawaiT(item.name)),
    h('small', null, drawaiT(item.subtitle) || (locale === 'en' ? kind(item) : item.en)))
  return h('dialog', { ref, className: 'drawai-mgstyles', 'data-theme': mode, 'aria-label': drawaiT('创作风格库'),
    onCancel: cancel, onPointerDown: (e) => e.stopPropagation(), onKeyDown: (e) => e.stopPropagation() },
    h('div', { className: 'mg-wrap ' + (detail && active ? 'mg-detail' : 'mg-list') },
      h('header', null,
        h('h2', null, drawaiT(replaceId ? '更换创作风格' : '创作风格库')),
        h('small', { role: 'status' }, drawaiT(query.trim() ? '找到 {count} 种' : '共 {count} 种', { count: results.length })),
        h('input', { type: 'search', autoFocus: true, 'aria-label': drawaiT('搜索风格'), placeholder: drawaiT('搜索光影人物志、假如系列、像素等风格'),
          value: query, onChange: (event) => search(event.target.value) }),
        h('button', { type: 'button', className: 'mg-close', 'aria-label': drawaiT('关闭风格库'), onClick: onClose }, '×')),
      active ? h('div', { className: 'mg-body' },
        h('div', { className: 'mg-grid' }, results.map(card)),
        h('aside', { key: active.slug, 'aria-label': drawaiT('风格详情') },
          h('button', { type: 'button', className: 'mg-back', onClick: back }, drawaiT('‹ 返回风格列表')),
          media(active, true),
          active.sampleTitle && h('small', null, drawaiT('样片《{title}》', { title: drawaiT(active.sampleTitle) })),
          h('h3', null, drawaiT(active.name)),
          h('small', null, [drawaiT(active.subtitle) || kind(active), active.rhythm?.aspect,
            active.rhythm?.fps && active.rhythm.fps + ' fps'].filter(Boolean).join(' · ')),
          h('p', null, drawaiT(active.oneLiner)),
          h('div', { className: 'mg-strip', 'aria-label': drawaiT('参考配色') }, Object.entries(active.palette || {}).map(([key, color]) =>
            h('i', { key, title: key + ' ' + color, style: { backgroundColor: color } }))),
          !!active.signature?.length && h('h4', null, drawaiT('创作要点')),
          h('ul', null, active.signature?.slice(0, 6).map((line, index) => h('li', { key: index }, drawaiT(line)))),
          active.projectHint && h('p', { className: 'mg-extra' }, drawaiT(active.projectHint)),
          active.fonts && h('p', { className: 'mg-extra' }, drawaiT('参考字体 {fonts}', { fonts: active.fonts.display || active.fonts.text || '' }))))
        : h('div', { className: 'mg-empty' }, drawaiT('没有匹配的风格'),
          h('button', { type: 'button', onClick: () => search('') }, drawaiT('显示全部'))),
      active && h('footer', null,
        h('small', null, drawaiT(replaceId ? '更换后需重新导入，手动设置的颜色会保留。' : '也可以在工作台「创作」中直接选择整片风格。')),
        h('button', { type: 'button', className: 'mg-add', onClick: () => { onAdd(active); onClose() } },
          drawaiT(replaceId ? '换成这个风格' : '添加到画布')))))
}
