// Build the project-independent editor and browser media player once per
// plugin release. Neither entry may import a project, Remotion or Node APIs.
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export async function workbenchAssets() {
  const folder = resolve('src/motion')
  const license = readFileSync('node_modules/react/LICENSE', 'utf8').replace(/\r\n/g, '\n').trim()
  const entries = {
    editor: "import {registerWorkbenchRoot} from './workbench-runtime.jsx';registerWorkbenchRoot()",
    media: "import './workbench-native.js'",
  }
  const files = {}
  for (const [name, contents] of Object.entries(entries)) {
    const result = await build({
      stdin: { contents, resolveDir: folder, sourcefile: name + '.js' },
      plugins: [{
        name: 'drawai-catalog',
        setup(api) {
          api.onLoad({ filter: /[/\\]style-catalog\.js$/ }, () => ({
            contents: "export {default as mgStyleCatalog} from './mgstyles/catalog.json'",
            resolveDir: folder, loader: 'js',
          }))
        },
      }],
      bundle: true, format: 'iife', platform: 'browser', target: 'chrome110',
      define: { 'process.env.NODE_ENV': '"production"' },
      write: false, metafile: true, minify: true, legalComments: 'inline', charset: 'utf8',
    })
    const runtime = Object.keys(result.metafile.inputs).filter((file) =>
      /[/\\]node_modules[/\\](?:@remotion|remotion)[/\\]/.test('/' + file) || (name === 'media' && file.includes('node_modules/')))
    if (runtime.length) throw new Error('工作台静态构建意外依赖视频运行时 ' + runtime.join(', '))
    const header = '// DrawAI generated workbench ' + name + '\n' +
      (name === 'editor' ? '/*! React, React DOM, Scheduler\n' + license + '\n*/\n' : '')
    files['lib/workbench/' + name + '.js'] = header + result.outputFiles[0].text
  }
  return files
}
