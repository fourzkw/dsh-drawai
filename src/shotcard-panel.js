/* Included in the client factory. A native dialog lives in the browser top layer. */
function ShotCardLibrary(props) {
  const ref = React.useRef(null)
  const locale = drawaiUseLocale(React)
  const catalog = motionCore.shotCatalog
  const keyOf = (item) => item.cardId + ':' + item.styleKey
  // Keep display names and translated search terms out of canvas and project data.
  const originals = React.useMemo(() => new Map(motionCore.searchShotCards(catalog).map((item) => [keyOf(item), item])), [catalog])
  const searchIndex = React.useMemo(() => locale === 'en' ? {
    ...catalog,
    cards: catalog.cards.map((card) => ({
      ...card,
      summary: [card.summary, catalog.categories[card.category]?.en, drawaiT(card.use)].join(' '),
      styles: card.styles.map((style) => ({
        ...style,
        label: style.label + ' ' + drawaiT(card.id + ' · ' + style.label),
        description: style.description + ' ' + drawaiT(style.description),
      })),
    })),
  } : catalog, [catalog, locale])
  const [query, setQuery] = React.useState('')
  const [category, setCategory] = React.useState('')
  const [active, setActive] = React.useState(() => props.initialSelection ? originals.get(keyOf(props.initialSelection)) : null)
  const [error, setError] = React.useState('')
  const results = motionCore.searchShotCards(searchIndex, query, category).map((item) => originals.get(keyOf(item)))
  const current = results.includes(active) ? active : results[0]
  React.useEffect(() => { const dialog = ref.current; if (!dialog.open) dialog.showModal(); return () => dialog.close() }, [])
  const button = (label, onClick, disabled) => React.createElement('button', { type: 'button', className: 'drawai-btn', onClick, disabled, style: { padding: '9px 14px', borderRadius: 8, border: '1px solid #8885', background: 'transparent', color: 'inherit', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? .5 : 1 } }, label)
  return React.createElement('dialog', { ref, className: 'drawai-shot-library', 'aria-label': drawaiT('镜头卡库'), onCancel: props.onClose,
    onPointerDown: (event) => event.stopPropagation(), onKeyDown: (event) => event.stopPropagation(),
    style: { width: 'min(1040px,92vw)', maxWidth: '92vw', height: 'min(760px,88vh)', maxHeight: '88vh', padding: 0, border: '1px solid #8885', borderRadius: 18,
      background: props.mode === 'dark' ? '#202124' : '#fafafa', color: props.mode === 'dark' ? '#eee' : '#25272b', boxShadow: '0 24px 100px #0006', fontFamily: 'inherit' } },
    React.createElement('div', { style: { display: 'flex', flexDirection: 'column', height: '100%' } },
      React.createElement('header', { style: { padding: '20px 24px', borderBottom: '1px solid #8883', display: 'flex', justifyContent: 'space-between', gap: 16 } },
        React.createElement('div', null, React.createElement('strong', { style: { fontSize: 20 } }, drawaiT(props.replaceId ? '替换镜头样式' : '镜头卡库')),
          React.createElement('div', { style: { fontSize: 12, opacity: .65, marginTop: 6 } }, drawaiT('{cards} 张镜头卡 · {styles} 个样式 · 选择运动方式，将你的素材放进镜头', { cards: catalog.cards.length, styles: originals.size }))),
        button(drawaiT('关闭'), props.onClose)),
      React.createElement('div', { style: { display: 'flex', padding: '16px 24px', gap: 12 } },
        React.createElement('input', { autoFocus: true, 'aria-label': drawaiT('搜索镜头卡'), placeholder: drawaiT('搜索卡名、样式、用途，例如：卡片、转场、甩镜'), value: query,
          onChange: (event) => setQuery(event.target.value), style: { flex: 1, minWidth: 0, padding: 10, border: '1px solid #8885', borderRadius: 8, background: 'transparent', color: 'inherit' } }),
        React.createElement('select', { 'aria-label': drawaiT('镜头分类'), value: category, onChange: (event) => setCategory(event.target.value), style: { padding: 8 } },
          React.createElement('option', { value: '' }, drawaiT('全部分类')), Object.entries(catalog.categories).map(([id, labels]) => React.createElement('option', { key: id, value: id }, labels[locale])))),
      React.createElement('div', { style: { padding: '0 24px 10px', fontSize: 12, opacity: .65 }, role: 'status' }, drawaiT('{count} 个样式 · 添加到画布整理参考，再用选区「加入剪辑素材」导入工程', { count: results.length })),
      React.createElement('div', { style: { display: 'flex', flex: 1, minHeight: 0, borderTop: '1px solid #8883' } },
        React.createElement('div', { style: { flex: 1, minWidth: 0, overflow: 'auto', padding: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))', alignContent: 'start', gap: 12 } },
          results.length ? results.map((item) => {
            const checked = current && keyOf(current) === keyOf(item)
            return React.createElement('article', { key: keyOf(item), style: { padding: 14, borderRadius: 12, border: '1px solid ' + (checked ? '#8675ed' : '#8884'), background: checked ? '#8675ed18' : 'transparent' } },
              React.createElement('button', { type: 'button', 'aria-pressed': !!checked, onClick: () => { setActive(item); setError('') }, style: { display: 'block', width: '100%', border: 0, background: 'transparent', color: 'inherit', padding: 0, textAlign: 'left', cursor: 'pointer' } },
                React.createElement('small', { style: { opacity: .6 } }, catalog.categories[item.category]?.[locale]),
                React.createElement('strong', { style: { display: 'block', margin: '8px 0', overflowWrap: 'anywhere', fontSize: 13 } }, drawaiT(item.label)),
                React.createElement('div', { style: { fontSize: 12, lineHeight: 1.6, maxHeight: 58, overflow: 'hidden', opacity: .75 } }, drawaiT(item.summary))))
          }) : React.createElement('p', null, drawaiT('没有找到匹配的镜头，试试其他关键词。'))),
        current ? React.createElement('aside', { style: { width: '35%', minWidth: 220, maxWidth: 360, overflow: 'auto', padding: 20, borderLeft: '1px solid #8883' } },
          React.createElement('video', { key: current.previewUrl, src: current.previewUrl, controls: true, muted: true, loop: true, playsInline: true, preload: 'metadata',
            'aria-label': drawaiT('镜头样片预览'), onError: () => setError(true), style: { width: '100%', aspectRatio: '16/9', background: '#111', borderRadius: 10 } }),
          React.createElement('h3', { style: { overflowWrap: 'anywhere', fontSize: 15 } }, drawaiT(current.label)),
          React.createElement('p', { style: { fontSize: 12, lineHeight: 1.8 } }, drawaiT(current.summary)),
          React.createElement('p', { style: { fontSize: 12, opacity: .7 } }, drawaiT(current.use)),
          React.createElement('p', { style: { fontSize: 12 } }, drawaiT(current.duration)),
          React.createElement('a', { href: current.previewUrl, target: '_blank', rel: 'noreferrer', style: { color: '#8e7ded', fontSize: 12 } }, drawaiT('打开原始样片'))) : null),
      React.createElement('footer', { style: { padding: '16px 24px', borderTop: '1px solid #8883', display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'space-between' } },
        React.createElement('span', { style: { fontSize: 12 }, role: error ? 'alert' : 'status' },
          error === true ? drawaiT('样片暂时无法加载；可稍后重试或打开原始样片。') :
            error || drawaiT(current ? '镜头卡只作为某个主轨片段的动效参考，不决定时间轴顺序和时长。' : '请选择镜头样式。')),
        button(drawaiT(props.replaceId ? '替换样式' : '添加到画布'), () => {
          try { props.onAdd([current]); props.onClose() } catch (failure) { setError(failure.message) }
        }, !current))))
}
