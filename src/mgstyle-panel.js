/* Included in the client factory. 创作风格库。 */
function MgStyleLibrary(props) {
  const ref = React.useRef(null)
  const [query, setQuery] = React.useState('')
  const [selected, setSelected] = React.useState(props.initialSelection?.slug)
  React.useEffect(() => { const dialog = ref.current; if (!dialog.open) dialog.showModal(); return () => dialog.close() }, [])
  const styles = motionCore.mgCatalog.styles
  const words = String(query).trim().toLowerCase().split(/[\s,，、]+/).filter(Boolean)
  const results = words.length
    ? styles.filter((item) => { const hay = [item.slug, item.name, item.en, item.oneLiner, ...(item.tags || [])].join(' ').toLowerCase(); return words.every((word) => hay.includes(word)) })
    : styles
  const active = results.find((style) => style.slug === selected) || results[0]
  const button = (label, onClick, disabled) => React.createElement('button', { type: 'button', className: 'drawai-btn', onClick, disabled, style: { padding: '9px 14px', borderRadius: 8, border: '1px solid #8885', background: 'transparent', color: 'inherit', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? .5 : 1 } }, label)
  const swatch = (hex, label) => React.createElement('span', { key: label + hex, title: label + ' ' + hex, style: { display: 'inline-block', width: 22, height: 22, borderRadius: 5, background: hex, border: '1px solid #8884' } })
  return React.createElement('dialog', { ref, className: 'drawai-mgstyles', 'aria-label': '创作风格库', onCancel: props.onClose,
    onPointerDown: (event) => event.stopPropagation(), onKeyDown: (event) => event.stopPropagation(),
    style: { width: 'min(1100px,92vw)', maxWidth: '92vw', height: 'min(780px,88vh)', maxHeight: '88vh', padding: 0, border: '1px solid #8885', borderRadius: 18,
      background: props.mode === 'dark' ? '#202124' : '#fafafa', color: props.mode === 'dark' ? '#eee' : '#25272b', boxShadow: '0 24px 100px #0006', fontFamily: 'inherit' } },
    React.createElement('div', { style: { display: 'flex', flexDirection: 'column', height: '100%' } },
      React.createElement('header', { style: { padding: '20px 24px', borderBottom: '1px solid #8883', display: 'flex', justifyContent: 'space-between', gap: 16 } },
        React.createElement('div', null, React.createElement('strong', { style: { fontSize: 20 } }, props.replaceId ? '更换创作风格' : '创作风格库'),
          React.createElement('div', { style: { fontSize: 12, opacity: .7, marginTop: 6 } }, styles.length + ' 种内置风格，涵盖视觉设计、动态表现和故事叙述。')),
        button('关闭', props.onClose)),
      React.createElement('div', { style: { display: 'flex', padding: '16px 24px', gap: 12 } },
        React.createElement('input', { autoFocus: true, 'aria-label': '搜索风格', placeholder: '搜索假如系列、像素、包豪斯等风格', value: query,
          onChange: (event) => setQuery(event.target.value), style: { flex: 1, minWidth: 0, padding: 10, border: '1px solid #8885', borderRadius: 8, background: 'transparent', color: 'inherit' } })),
      React.createElement('div', { style: { padding: '0 24px 10px', fontSize: 12, opacity: .7 }, role: 'status' }, (words.length ? '找到 ' + results.length + ' 种风格。' : '') + '添加到画布后，选择「加入剪辑素材」，再在工作台设为整片风格。'),
      React.createElement('div', { style: { display: 'flex', flex: 1, minHeight: 0, borderTop: '1px solid #8883' } },
        React.createElement('div', { style: { flex: 1, minWidth: 0, overflow: 'auto', padding: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,230px),1fr))', alignContent: 'start', gap: 12 } },
          results.length ? results.map((item) => React.createElement('article', { key: item.slug,
            style: { padding: 14, borderRadius: 12, border: '1px solid ' + (active && active.slug === item.slug ? '#c9a227' : '#8884'), background: active && active.slug === item.slug ? '#c9a22718' : 'transparent' } },
            React.createElement('button', { type: 'button', 'aria-pressed': active === item, onClick: () => setSelected(item.slug), style: { display: 'block', width: '100%', border: 0, background: 'transparent', color: 'inherit', padding: 0, textAlign: 'left', cursor: 'pointer' } },
              React.createElement('small', { style: { opacity: .6 } }, item.en),
              React.createElement('strong', { style: { display: 'block', margin: '8px 0', overflowWrap: 'anywhere', fontSize: 14 } }, item.name),
              React.createElement('div', { style: { fontSize: 12, lineHeight: 1.6, maxHeight: 54, overflow: 'hidden', opacity: .75 } }, item.oneLiner)),
            React.createElement('div', { style: { display: 'flex', gap: 4, marginTop: 10 } }, ['page', 'text', 'accent', 'surface'].map((role) => item.palette?.[role] ? swatch(item.palette[role], role) : null)))) : React.createElement('p', null, '没有匹配的风格，换个词试试。')),
        active ? React.createElement('aside', { key: active.slug, style: { width: '36%', minWidth: 240, maxWidth: 380, overflow: 'auto', padding: 20, borderLeft: '1px solid #8883' } },
          active.preview
            ? React.createElement('img', { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(active.preview), alt: active.name + ' 画面示例', style: { display: 'block', width: '100%', borderRadius: 12 } })
            : React.createElement('div', { style: { height: 120, borderRadius: 12, background: active.palette?.page || '#eee', border: '1px solid #8884', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 } },
              ['text', 'accent', 'field', 'surface'].map((role) => active.palette?.[role] ? swatch(active.palette[role], role) : null)),
          React.createElement('h3', { style: { fontSize: 16, marginBottom: 4 } }, active.name),
          React.createElement('p', { style: { fontSize: 12, opacity: .7, marginTop: 0 } }, active.slug + (active.rhythm?.aspect ? ' · ' + active.rhythm.aspect : '') + (active.rhythm?.fps ? ' · ' + active.rhythm.fps + 'fps' : '')),
          React.createElement('p', { style: { fontSize: 12, lineHeight: 1.8 } }, active.oneLiner),
          active.projectHint ? React.createElement('p', { style: { fontSize: 12, lineHeight: 1.6, margin: 0 } }, active.projectHint) : null,
          React.createElement('h4', { style: { fontSize: 12, marginBottom: 6, opacity: .7 } }, '创作要点'),
          active.signature && active.signature.length
            ? React.createElement('ul', { style: { paddingLeft: 18, margin: 0, fontSize: 12, lineHeight: 1.8 } }, active.signature.slice(0, 6).map((line, index) => React.createElement('li', { key: index }, line)))
            : React.createElement('p', { style: { fontSize: 12, opacity: .7 } }, '详见工程中的 STYLE.md。'),
          active.fonts ? React.createElement('p', { style: { fontSize: 12, opacity: .7, marginTop: 10 } }, '字体：' + (active.fonts.display || active.fonts.text || '')) : null,
          React.createElement('p', { style: { fontSize: 12, opacity: .75, lineHeight: 1.6, marginTop: 12 } }, '设为整片风格后，创作指南会写入 STYLE.md。')) : null),
      React.createElement('footer', { style: { padding: '16px 24px', borderTop: '1px solid #8883', display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'space-between' } },
        React.createElement('span', { style: { fontSize: 12 } }, props.replaceId ? '更换风格卡后需重新导入。场景中手动指定的颜色会保留。' : active ? '已选「' + active.name + '」' : '请先选择风格'),
        button(props.replaceId ? '换成这个风格' : '添加到画布', () => { props.onAdd(active); props.onClose() }, !active))))
}
