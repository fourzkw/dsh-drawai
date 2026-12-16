/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
import { allPlanClips } from './motion/sequences.js'
import { animationModules } from './motion/animation-bundles.js'
import { existsSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs'
import { join, dirname, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { videoRuntimeRequire } from './motion/video-runtime.js'
import { validateMotionSources, sceneComponentPath } from './motion-source.js'
import { shotcraftModuleMap } from './motion-library.js'
import { enforceMotionCards } from './motion-library.js'
import { enforceMgStyle } from './motion-library.js'
import { validateMotionPlan } from './motion-core.js'
import { parseProjectJson } from './motion/json.js'

// Agent projects are edited on disk. Read their sources before validating or
// building; never restore a stale inline source over an agent's changes.
export function readMotionProject(directory, input) {
  const root=realpathSync(directory)
  const read=(name)=>{
    const file=realpathSync(join(root,name)),rel=relative(root,file)
    if(isAbsolute(rel)||rel==='..'||/^\.\.[\\/]/.test(rel))throw new Error('工程文件超出任务目录')
    return readFileSync(file,'utf8')
  }
  const raw=parseProjectJson(read('composition.json'))
  if(!Array.isArray(raw.shots))throw new Error('工程缺少 shots 分镜')
  raw.shots=raw.shots.map((shot,index)=>({...shot,sceneSource:read('scene-'+index+'.tsx'),
    ...(shot.sceneComponents?{sceneComponents:shot.sceneComponents.map(c=>({...c,source:read(sceneComponentPath('shot-'+(index+1),c.id))}))}:{})}))
  return enforceMgStyle(enforceMotionCards(validateMotionSources(validateMotionPlan(raw,input)),input),input)
}

// 入口与运行时 JSX 的源文件在插件里，但它们**必须被复制到工程目录**再引用：
// Remotion 的 webpack 只给 .tsx?/.ts 挂 esbuild-loader，配 .jsx? 的那条规则显式
// exclude /node_modules/ —— 插件装在 profile 的 node_modules 下时，入口 JSX 会被当成
// 普通文本解析，报 "Unexpected token (<AbsoluteFill>)"（issue #21、#22）。
export const motionRuntimeFiles = [
  ['entry.gen.jsx', 'entry.jsx'],
  ['reference-media.gen.jsx', 'reference-media.jsx'],
  ...[
    'keyframes.js', 'timeline-time.js', 'transitions.js', 'motion-picture.jsx', 'render-graph.js',
    'media-engine.js', 'source-adapters.js', 'audio-plan.js', 'audio-engine.js', 'structured-svg.jsx',
    'core/audio-buffer-pool.js', 'core/preview-resources.js',
    'core/transport-clock.js', 'core/playback-scheduler.js', 'core/playback-metrics.js', 'core/proxy-pool.js', 'core/interval-index.js',
    'core/engine-registry.js', 'adapters/browser-media.js', 'adapters/sequence.js', 'adapters/remotion.jsx',
    'adapters/image-sequence.js',
    'code-scene.js', 'adapters/code-scene.js', 'adapters/code-worker.js',
    'adapters/shader-worker.js', 'compositor/scene-inputs.js',
    'adapters/graphic.js', 'adapters/particles.js', 'graphics.js', 'bitmap-info.js', 'lottie.js', 'glb.js', 'glb-animation.js', 'adapters/web-scene.js', 'web-scene.js',
    'web-tweens.js', 'web-vector.js', 'vector-attributes.js', 'timeline-notation.js', 'type-layout.js',
    'adapters/structured-svg.js', 'compositor/svg-model.js',
    'compositor/composition-planner.js', 'compositor/layer-style.js', 'compositor/gpu-compositor.js',
    'compositor/hybrid-compositor.js', 'compositor/captions.js',
  ].map((name) => [name, name]),
].map(([generated, source]) => [generated, fileURLToPath(new URL('./motion/' + source, import.meta.url))])
  .concat(animationModules.map(({ file, path }) => ['adapters/' + file, path]))
const GENERATED_HEADER = '// 由 dsh-drawai 生成，请勿手改；插件更新后会按源文件重新生成。\n'

// 只在内容变化时写盘：保持 mtime 稳定，bundle 缓存才不会每次重建。
function writeGenerated(file, source) {
  const desired = GENERATED_HEADER + source
  if (existsSync(file) && readFileSync(file, 'utf8') === desired) return
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, desired)
}

export function prepareMotionRuntimeSources(directory) {
  for (const [generated, source] of motionRuntimeFiles) {
    writeGenerated(join(directory, generated), readFileSync(source, 'utf8'))
  }
}

export function prepareMotionProject(composition, directory, options = {}) {
  validateMotionSources(composition)
  mkdirSync(directory, { recursive: true })
  const imports = [], entries = new Map(), byFile = new Map()
  Array.from(allPlanClips(composition)).forEach((shot, index) => {
    if (shot.recipeId !== 'scene') return
    // 场景文件由**来源**决定，不按片段序号重新生成：同一场景分割/重复后仍指向同一个
    // scene-<n>.tsx，重排也不会因为下标变化导错文件。旧调用方没给 file 时才退回旧命名。
    const name = String(shot.sceneFile || shot.file || ('scene-' + index + '.tsx')).replace(/\\/g, '/')
    let local = byFile.get(name)
    if (!local) {
      local = 'Scene' + byFile.size
      byFile.set(name, local)
      imports.push(`import ${local} from './${name}';`)
    }
    if (!options.preserveSources && typeof shot.sceneSource === 'string') writeFileSync(join(directory, name), shot.sceneSource)
    for (const component of shot.sceneComponents || []) {
      const file = join(directory, sceneComponentPath(shot.id, component.id))
      mkdirSync(dirname(file), { recursive: true })
      if(!options.preserveSources)writeFileSync(file, component.source)
    }
    // 组件表按**场景来源**登记：分割/重复的片段共享同一个组件，渲染入口用 sourceId 查。
    entries.set(shot.sourceId || shot.id, local)
  })
  prepareMotionRuntimeSources(directory)
  const entryPoint = join(directory, 'index.jsx')
  const entrySource = `import {registerMotionRoot} from './entry.gen.jsx';\n${imports.join('\n')}\nregisterMotionRoot({${[...entries].map(([id, local]) => JSON.stringify(id) + ':' + local).join(',')}});\n`
  // 入口本身就是生成的：内容变了（换插件路径、增删镜头）就重写，不看 preserveSources。
  if(!existsSync(entryPoint) || readFileSync(entryPoint, 'utf8') !== entrySource)writeFileSync(entryPoint, entrySource)
  if(!options.preserveSources)writeFileSync(join(directory, 'composition.json'), JSON.stringify(composition, null, 2))
  if (composition.production && !options.preserveSources) {
    writeFileSync(join(directory, 'design.json'), JSON.stringify(composition.production, null, 2))
    writeFileSync(join(directory, 'storyboard.json'), JSON.stringify(composition.shots.map(({ sceneSource: _source, sceneComponents, ...shot }) => ({ ...shot,
      ...(sceneComponents ? { components: sceneComponents.map(({ source: _code, ...component }) => component) } : {}) })), null, 2))
  }
  return { entryPoint, webpackOverride: motionWebpackOverride(directory, options.runtimeDirectory) }
}

export function motionWebpackOverride(directory, runtimeDirectory) {
  const alias = Object.fromEntries(Object.entries(shotcraftModuleMap()).map(([name, url]) => [name + '$', fileURLToPath(url)]))
  // Demos use paths relative to the upstream repository. Generated components
  // live elsewhere: resolve known library paths without rewriting their source.
  const library = shotcraftModuleMap()
  const libraryImports = { apply(compiler) {
    compiler.hooks.normalModuleFactory.tap('DrawAiShotcraftImports', (factory) => {
      factory.hooks.beforeResolve.tap('DrawAiShotcraftImports', (request) => {
        if (!request?.request?.startsWith('.')) return
        const local = relative(resolve(directory), resolve(request.context))
        if (isAbsolute(local) || local === '..' || /^\.\.[\\/]/.test(local)) return
        const stem = resolve(request.context, request.request)
        if (['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts', '/index.js'].some((ext) => existsSync(stem + ext))) return
        const path = request.request.replaceAll('\\', '/').replace(/^(?:\.\.?\/)+/, '').replace(/\.(tsx?|jsx?)$/, '')
        const name = path.startsWith('demos/') ? '@shotcraft/' + path
          : path.startsWith('_fixtures/') ? '@shotcraft/demos/' + path
          : path.startsWith('assets/lib/') ? '@shotcraft/lib/' + path.slice('assets/lib/'.length)
          : path.startsWith('lib/') ? '@shotcraft/' + path : ''
        if (Object.hasOwn(library, name)) request.request = fileURLToPath(library[name])
      })
    })
  } }
  alias['@drawai/motion$'] = join(directory, 'reference-media.gen.jsx')
  // Resolve the runtime lazily: creating a project only writes its files, and
  // the video runtime may not be initialized yet (it is installed on first use).
  const runtimeModules = () => {
    const require = videoRuntimeRequire(runtimeDirectory)
    return [...new Set(['react', 'remotion', '@remotion/motion-blur'].map((name) => dirname(require.resolve(name + '/package.json')).replace(/[\\/]@remotion[\\/][^\\/]+$/, '').replace(/[\\/](?:react|remotion)$/, '')))]
  }
  return (config) => {
    const modules = runtimeModules()
    return { ...config, plugins: [...(config.plugins || []), libraryImports], resolve: { ...config.resolve,
      alias: { ...config.resolve?.alias, ...alias }, modules: [...modules, ...(config.resolve?.modules || ['node_modules'])] } }
  }
}
