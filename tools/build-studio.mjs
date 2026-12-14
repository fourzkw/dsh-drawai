import { build } from 'esbuild'
import { readFileSync, readdirSync } from 'node:fs'

export async function studioAssets() {
  const out = {}
  // All executable helpers go through this path in both the plugin and the
  // desktop kit. Keep authoring-only React, JSX and build tooling out of it.
  for (const file of readdirSync('src/studio').sort()) {
    if (/\.(?:js|css|svg)$/.test(file)) out['lib/studio/' + file] = readFileSync('src/studio/' + file, 'utf8')
  }
  const license = readFileSync('node_modules/react/LICENSE', 'utf8').replace(/\r\n/g, '\n').trim()
  const bundle = await build({
    entryPoints: ['src/studio/app.jsx'], bundle: true, write: false, platform: 'browser', format: 'iife',
    target: 'chrome110', minify: true, charset: 'utf8', legalComments: 'inline',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  out['lib/studio/app.js'] = '/*! React / React DOM\n' + license + '\n*/\n' + bundle.outputFiles[0].text
  return out
}
