import { readFileSync } from 'node:fs'

export const mgStyleCatalog = JSON.parse(readFileSync(new URL('./mgstyles/catalog.json', import.meta.url), 'utf8'))
