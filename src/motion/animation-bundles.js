import { fileURLToPath } from 'node:url'

// Only trusted, shipped runtimes. Neither paths nor module names come from
// project JSON. The project chooses a preset and supplies validated data.
export const animationModules = [
  { file: 'three-player.js', dependency: 'three' },
  { file: 'tsx-player.js', dependency: 'react', worker: true },
  { file: 'gsap-player.js', dependency: 'gsap', worker: true, license: 'README.md' },
  { file: 'pixi-player.js', dependency: 'pixi.js', worker: true },
  { file: 'three-code-player.js', dependency: 'three', worker: true },
  { file: 'd3-player.js', dependency: 'd3', worker: true, vendorVersion: '7.9.0' },
  { file: 'noise-player.js', dependency: 'simplex-noise', worker: true, vendorVersion: '4.0.3' },
  { file: 'lottie-player.js', dependency: 'lottie-web', license: 'LICENSE.md' },
].map((entry) => ({ ...entry, path: fileURLToPath(new URL('../../lib/workbench/' + entry.file, import.meta.url)) }))
