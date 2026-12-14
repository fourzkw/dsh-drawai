// Run only as an explicit local command. No executable, scripts or arguments
// are ever taken from an opened timeline or a workbench HTTP request.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, existsSync, mkdtempSync, readdirSync, realpathSync, promises as fs } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { captureAsset, makeVideoThumbnail } from './assets.js'
import { commitTimeline } from './timeline-commit.js'
import { readTimeline } from './timeline-store.js'
import { timelineRevision } from './timeline.js'
import { runFfmpeg } from './ffmpeg.js'
import { renderHyperframes, sourceFiles } from './adapters/hyperframes.mjs'

function execute(command, args, cwd, signal, env) {
  return new Promise((resolve, reject) => {
    const task = spawn(command, args, { cwd, shell: false, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'], signal, env })
    task.on('error', reject)
    task.on('close', (code) => code === 0 ? resolve() : reject(new Error(command + ' 渲染退出码 ' + code)))
  })
}

function findResult(folder) {
  const outputs = readdirSync(folder, { recursive: true }).filter((name) => basename(name) === 'drawai-result.mp4')
  if (outputs.length !== 1) throw new Error('没有唯一的动画输出文件')
  return join(folder, outputs[0])
}

const renderers = {
  hyperframes: renderHyperframes,
  async manim({ input, scene, dir, fps, width, height, executable, signal }) {
    if (!/^[A-Za-z_]\w*$/.test(scene) || extname(input) !== '.py') throw new Error('Manim 需要 .py 和 --scene 类名')
    await execute(executable || 'manim', ['render', '--format=mp4', '--media_dir', dir,
      '-r', width + ',' + height, '--fps', String(fps), '-o', 'drawai-result', input, scene], dirname(input), signal)
    return findResult(dir)
  },
  async blender({ input, dir, fps, width, height, executable, signal, bpy }) {
    if (extname(input).toLowerCase() !== '.blend') throw new Error('Blender 需要 .blend 文件')
    const script = fileURLToPath(new URL('./render-blender.py', import.meta.url))
    const args = [input, dir, String(width), String(height), String(fps)]
    await execute(executable || (bpy ? 'python' : 'blender'), bpy ? [script, ...args]
      : ['--background', '--disable-autoexec', '--python-exit-code', '1', '--python', script, '--', ...args], dir, signal)
    const output = join(dir, 'drawai-result.mp4')
    await runFfmpeg(['-framerate', String(fps), '-start_number', '0', '-i', join(dir, 'frame-%06d.png'),
      '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '15', '-movflags', '+faststart', output], { cwd: dir, signal })
    return output
  },
  async python({ input, dir, fps, width, height, executable, signal }) {
    if (extname(input) !== '.py') throw new Error('Python 动画需要 .py 文件')
    const output = join(dir, 'drawai-result.mp4')
    await execute(executable || 'python', [input, '--output', output, '--width', String(width),
      '--height', String(height), '--fps', String(fps)], dirname(input), signal)
    return output
  },
}

export async function generateSource(project, options) {
  const root = realpathSync(project)
  const timeline = readTimeline(root)
  const { fps, width, height } = timeline
  const { engine, scene = '', signal } = options
  if (!Object.hasOwn(renderers, engine)) throw new Error('引擎应为 hyperframes、blender、manim 或 python')
  if (options.transparent && engine !== 'hyperframes') throw new Error('--transparent 仅用于 HyperFrames')
  signal?.throwIfAborted()
  const files = sourceFiles(root, options)
  const generator = { engine, scene, entry: files[0].name, dependencies: files.slice(1).map((row) => row.name),
    ...(options.transparent ? { transparent: true } : {}) }
  const hash = createHash('sha256').update(JSON.stringify([generator, width, height, fps, files.map((f) => f.hash)])).digest('hex')
  const id = options.id || 'generated-' + hash.slice(0, 16)
  const existing = timeline.shots.find((s) => s.id === id)
  if (existing && !existing.generator) throw new Error('该 ID 已被普通素材占用')
  if (!options.force && existing?.generator?.hash === hash && existsSync(join(root, 'assets', existing.file)))
    return { id, file: existing.file, reused: true }
  const base = join(root, '.out', 'generated')
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, engine + '-'))
  try {
    const output = await renderers[engine]({ ...options, input: files[0].path, files, execute, dir, width, height, fps })
    signal?.throwIfAborted()
    if (engine === 'hyperframes') {
      const current = sourceFiles(root, options)
      if (current.length !== files.length || files.some((file, i) => file.name !== current[i].name || file.hash !== current[i].hash))
        throw new Error('HyperFrames 场景在渲染过程中已更改，请重试')
    }
    const result = await commitTimeline(root, {
      baseRevision: timelineRevision(timeline),
      async mutate(current) {
        const item = await captureAsset(root, output, { name: engine + '-' + hash.slice(0, 12) + extname(output), source: generator.entry })
        const previewFile = await makeVideoThumbnail(root, output, engine + '-' + hash.slice(0, 12))
        const shot = { ...item, id, name: options.name || existing?.name || scene || basename(generator.entry),
          recipeId: 'video', sourceDurationFrames: Math.max(1, Math.round(item.seconds * fps)), previewFile,
          generator: { ...generator, hash } }
        current.shots = existing ? current.shots.map((s) => s.id === id ? shot : s) : [...current.shots, shot]
        return current
      },
    })
    if (result.conflict) throw new Error('渲染期间工程有改动，请按新版本重试')
    return { id, file: result.timeline.shots.find((s) => s.id === id).file, revision: result.revision, reused: false }
  } finally {
    // Windows may briefly keep a renderer's working directory locked.
    // Cleanup must not mask the real error or undo an acknowledged commit.
    try { await fs.rm(dir, { recursive: true, force: true, maxRetries: 7, retryDelay: 150 }) }
    catch (error) { console.warn('DrawAI 暂未清理离线渲染临时目录', dir, error.code || error.message) }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const str = { type: 'string' }
  const { values } = parseArgs({ options: { project: str, engine: str, input: str, scene: str, id: str, executable: str,
    name: str, bpy: { type: 'boolean' }, force: { type: 'boolean' }, transparent: { type: 'boolean' },
    dependency: { type: 'string', multiple: true } } })
  if (!values.project || !values.input) throw new Error('需要 --project 工程目录 --engine hyperframes|blender|manim|python --input 工程内相对路径')
  const abort = new AbortController()
  process.once('SIGINT', () => abort.abort())
  console.log(JSON.stringify(await generateSource(values.project, { ...values, signal: abort.signal })))
}
