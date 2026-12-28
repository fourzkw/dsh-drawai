/* Included in the client factory. The covers and short samples already ship
 * with the creator centre. A local series can supply its own SVG instead. */

function MgStyleLibrary({ mode, initialSelection, replaceId, onAdd, onClose }) {
  const h = React.createElement
  const ref = React.useRef(null)
  const [query, setQuery] = React.useState('')
  const [selected, setSelected] = React.useState(initialSelection?.slug)
  const [detail, setDetail] = React.useState(!!initialSelection?.slug)
  React.useEffect(() => {
    const dialog = ref.current
    if (!dialog.open) dialog.showModal()
    return () => dialog.close()
  }, [])
  const results = motionCore.searchMgStyles(motionCore.mgCatalog, query)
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
            'aria-label': (style.sampleTitle || style.name) + ' 样片', poster: cover, src: url + '.mp4' })
        : h('img', { src: cover, alt: preview ? style.name + ' 示例' : '', loading: preview ? 'eager' : 'lazy',
            onError: (e) => { e.currentTarget.style.visibility = 'hidden' } }),
      !preview && style.projectTemplate && h('span', { className: 'mg-tag' }, '系列'))
  }
  const card = (item) => h('button', {
    key: item.slug, type: 'button', className: 'mg-card', 'data-slug': item.slug,
    'aria-pressed': item === active, onClick: () => select(item),
  }, media(item), h('strong', null, item.name), h('small', null, item.subtitle || item.en))
  return h('dialog', { ref, className: 'drawai-mgstyles', 'data-theme': mode, 'aria-label': '创作风格库',
    onCancel: cancel, onPointerDown: (e) => e.stopPropagation(), onKeyDown: (e) => e.stopPropagation() },
    h('div', { className: 'mg-wrap ' + (detail && active ? 'mg-detail' : 'mg-list') },
      h('header', null,
        h('h2', null, replaceId ? '更换创作风格' : '创作风格库'),
        h('small', { role: 'status' }, (query.trim() ? '找到 ' : '共 ') + results.length + ' 种'),
        h('input', { type: 'search', autoFocus: true, 'aria-label': '搜索风格', placeholder: '搜索光影人物志、假如系列、像素等风格',
          value: query, onChange: (event) => search(event.target.value) }),
        h('button', { type: 'button', className: 'mg-close', 'aria-label': '关闭风格库', onClick: onClose }, '×')),
      active ? h('div', { className: 'mg-body' },
        h('div', { className: 'mg-grid' }, results.map(card)),
        h('aside', { key: active.slug, 'aria-label': '风格详情' },
          h('button', { type: 'button', className: 'mg-back', onClick: back }, '‹ 返回风格列表'),
          media(active, true),
          active.sampleTitle && h('small', null, '样片《' + active.sampleTitle + '》'),
          h('h3', null, active.name),
          h('small', null, [active.subtitle || (active.projectTemplate ? '系列' : '视觉风格'), active.rhythm?.aspect,
            active.rhythm?.fps && active.rhythm.fps + ' fps'].filter(Boolean).join(' · ')),
          h('p', null, active.oneLiner),
          h('div', { className: 'mg-strip', 'aria-label': '参考配色' }, Object.entries(active.palette || {}).map(([key, color]) =>
            h('i', { key, title: key + ' ' + color, style: { backgroundColor: color } }))),
          !!active.signature?.length && h('h4', null, '创作要点'),
          h('ul', null, active.signature?.slice(0, 6).map((line, index) => h('li', { key: index }, line))),
          active.projectHint && h('p', { className: 'mg-extra' }, active.projectHint),
          active.fonts && h('p', { className: 'mg-extra' }, '参考字体 ' + (active.fonts.display || active.fonts.text || ''))))
        : h('div', { className: 'mg-empty' }, '没有匹配的风格',
          h('button', { type: 'button', onClick: () => search('') }, '显示全部')),
      active && h('footer', null,
        h('small', null, replaceId ? '更换后需重新导入，手动设置的颜色会保留。' : '也可以在工作台「创作」中直接选择整片风格。'),
        h('button', { type: 'button', className: 'mg-add', onClick: () => { onAdd(active); onClose() } },
          replaceId ? '换成这个风格' : '添加到画布'))))
}
