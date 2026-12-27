import { readFileSync } from 'node:fs'

// Keep the vendor manifest, reference-frame pack and existing card IDs intact.
// Both browser builds use this same merged catalogue, without bundling the guides or code.
export function readStyleCatalog() {
  const read = (path) => readFileSync(new URL('./mgstyles/' + path, import.meta.url), 'utf8')
  const catalog = JSON.parse(read('catalog.json'))
  for (const entry of JSON.parse(read('local/catalog.json'))) {
    if (catalog.styles.some((style) => style.slug === entry.slug)) throw new Error('重复的风格 ' + entry.slug)
    catalog.styles.push({ ...entry, origin: { source: 'DrawAI' },
      preview: entry.previewFile ? read(entry.previewFile) : undefined })
  }
  return catalog
}

export const mgStyleCatalog = readStyleCatalog()
