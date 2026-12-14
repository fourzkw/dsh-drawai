import { fileURLToPath } from 'node:url'

// Only trusted, shipped runtimes. Neither paths nor module names come from
// project JSON. The project chooses a preset and supplies validated data.
export const animationModules = [
  { file: 'three-player.js', dependency: 'three' },
].map((entry) => ({ ...entry, path: fileURLToPath(new URL('../../lib/workbench/' + entry.file, import.meta.url)) }))
