// Build the project-independent editor and browser media player once per
// plugin release. Neither entry may import a project, Remotion or Node APIs.
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { animationModules } from '../src/motion/animation-bundles.js'
import { readStyleCatalog } from '../src/motion/style-catalog.js'

export async function workbenchAssets() {
  const folder = resolve('src/motion')
  const license = readFileSync('node_modules/react/LICENSE', 'utf8').replace(/\r\n/g, '\n').trim()
  const entries = {
    editor: "import '../i18n/workbench.js';import {registerWorkbenchRoot} from './workbench-runtime.jsx';registerWorkbenchRoot()",
    media: "import './workbench-native.js'",
    codecs: "import './adapters/proxy-reader.js'",
  }
  const mediaVersion = JSON.parse(readFileSync('node_modules/mediabunny/package.json', 'utf8')).version
  const mediaLicense = readFileSync('node_modules/mediabunny/LICENSE', 'utf8').replace(/\r\n/g, '\n').trim()
  const files = {}
  // Small projects only load the media player. Keep heavier animation
  // engines in separately cacheable, local modules for all three outputs.
  for (const { file, dependency, worker, vendorVersion, license: licenseName = 'LICENSE' } of animationModules) {
    const root = resolve(vendorVersion ? 'src/motion/mgstyles/vendor/modules' : 'node_modules', dependency)
    const version = vendorVersion || JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version
    const raw = readFileSync(resolve(root, licenseName), 'utf8').replace(/\r\n/g, '\n').trim()
    const notice = dependency === 'gsap' ? raw.slice(raw.lastIndexOf('### License')) : raw
    const built = await build({
      entryPoints: [resolve(folder, 'adapters', file)], bundle: true, write: false,
      platform: 'browser', format: worker ? 'iife' : 'esm', target: 'chrome110', minify: true,
      supported: { 'template-literal': false }, legalComments: 'inline', charset: 'utf8',
      define: { 'process.env.NODE_ENV': '"production"' },
    })
    const body = built.outputFiles[0].text
    // Return inert text for private worker runtimes. The main thread never
    // evaluates the library or the project-authored program.
    files['lib/workbench/' + file] = '/*! ' + dependency + ' ' + version + '\n' + notice + '\n*/\n' +
      (worker ? 'export const source=' + JSON.stringify(body) + '\n' : body)
  }
  for (const [name, contents] of Object.entries(entries)) {
    const result = await build({
      stdin: { contents, resolveDir: folder, sourcefile: name + '.js' },
      plugins: [{
        name: 'drawai-catalog',
        setup(api) {
          api.onResolve({ filter: /-player\.js$/ }, ({ path }) =>
            animationModules.some((entry) => './' + entry.file === path) ? { path, external: true } : null)
          api.onLoad({ filter: /[/\\]style-catalog\.js$/ }, () => ({
            contents: 'export const mgStyleCatalog = ' + JSON.stringify(readStyleCatalog()),
            resolveDir: folder, loader: 'js',
          }))
        },
      }],
      bundle: true, format: 'iife', platform: 'browser', target: 'chrome110',
      // Preserve whitespace in the decoder's GLSL strings as escapes.
      supported: name === 'codecs' ? { 'template-literal': false } : undefined,
      define: { 'process.env.NODE_ENV': '"production"' },
      write: false, metafile: true, minify: true, legalComments: 'inline', charset: 'utf8',
    })
    const runtime = Object.keys(result.metafile.inputs).filter((file) =>
      /[/\\]node_modules[/\\](?:@remotion|remotion)[/\\]/.test('/' + file) || (name === 'media' && file.includes('node_modules/')))
    if (runtime.length) throw new Error('工作台静态构建意外依赖视频运行时 ' + runtime.join(', '))
    const header = '// DrawAI generated workbench ' + name + '\n' +
      (name === 'editor' ? '/*! React, React DOM, Scheduler\n' + license + '\n*/\n' : '') +
      (name === 'codecs' ? '/*! Mediabunny ' + mediaVersion + ' (Vanilagy), MPL-2.0\n' +
        'Source: https://registry.npmjs.org/mediabunny/-/mediabunny-' + mediaVersion + '.tgz\n' + mediaLicense + '\n*/\n' : '')
    files['lib/workbench/' + name + '.js'] = header + result.outputFiles[0].text
  }
  return files
}
