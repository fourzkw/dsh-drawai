/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
/* Browser-safe, shared identity and search for the mg-styles library (整片风格，不是单镜卡). */
export function resolveMgStyle(catalog, slug) {
  const style = catalog.styles.find((item) => item.slug === slug)
  if (!style) {
    throw new Error('未知 mg 风格：' + slug + '（可用：' + catalog.styles.map((item) => item.slug).join(' / ') + '）')
  }
  return {
    slug: style.slug,
    ...(style.origin && { origin: style.origin }),
    name: style.name,
    en: style.en,
    oneLiner: style.oneLiner,
    signature: style.signature || [],
    palette: style.palette,
    colors: style.colors || [],
    fonts: style.fonts || null,
    rhythm: style.rhythm || null,
    prompt: style.prompt,
    demos: style.demos,
    brief: style.brief,
    engine: style.engine || null,
    engines: style.engines || [],
    engineNote: style.engineNote || '',
    engineFiles: style.engineFiles || [],
    motion: style.motion || null,
    commit: catalog.commit,
    label: style.name + ' · ' + style.slug,
  }
}

// Keep the original entries. Both the host and the picker need the complete
// recipe, including its preview, preferred engine and project notes.
const foldStyleName = (value) => String(value || '').normalize('NFKC').toLowerCase()
const compactStyleName = (value) => foldStyleName(value).replace(/[\s./·_–—-]+/g, '')

export function searchMgStyles(catalog, query = '') {
  const words = [...new Set(foldStyleName(query).split(/[\s,、;/|]+/).filter(compactStyleName))]
  if (!words.length) return catalog.styles.slice().sort((a, b) => Number(!!b.projectTemplate) - Number(!!a.projectTemplate))
  const key = compactStyleName(words.join(''))
  const ranked = []
  for (const style of catalog.styles) {
    const names = [style.slug, style.name, style.en, style.subtitle, style.sampleTitle, ...(style.tags || [])].map(foldStyleName)
    const compact = names.map(compactStyleName)
    const details = foldStyleName([style.heading, style.oneLiner, ...(style.signature || []),
      ...(style.engines || []), style.projectTemplate ? '系列' : '视觉风格'].join(' '))
    let score = 0
    for (const word of words) {
      const term = compactStyleName(word)
      if (names.includes(word)) score += 4
      else if (term && compact.some((name) => name.includes(term))) score += 2
      else if (details.includes(word)) score += 1
      else { score = 0; break }
    }
    if (key && compact.slice(0, 3).includes(key)) score += 100
    if (score) ranked.push({ style, score })
  }
  return ranked.sort((a, b) => b.score - a.score).map((row) => row.style)
}

export function isMgStyleNode(node) { return node?.data?.drawaiMgStyle === '1' }

export function mgStyleData(catalog, slug) {
  const selection = resolveMgStyle(catalog, slug)
  return { drawaiMgStyle: '1', mgStyleSlug: selection.slug, mgStyleCommit: selection.commit }
}

/** 一条片子只允许一种整片风格；重复引用同一个风格不算错，去重即可。 */
export function mgStyleSelection(catalog, input) {
  const picks = input.refs.filter((ref) => ref.role === 'mgstyle').map((ref) => {
    const node = ref.nodes.find((item) => item.id === ref.id)
    if (!isMgStyleNode(node)) throw new Error('风格参考必须来自 mg 风格节点')
    if (node.data.mgStyleCommit !== catalog.commit) throw new Error('mg 风格库版本已变化，请重新选择风格')
    return { ...resolveMgStyle(catalog, node.data.mgStyleSlug), nodeId: ref.id }
  })
  const unique = picks.filter((item, index, all) => all.findIndex((other) => other.slug === item.slug) === index)
  if (unique.length > 1) throw new Error('一条片子只能选一种整片风格，当前有：' + unique.map((item) => item.slug).join(' / '))
  return unique[0] || null
}
