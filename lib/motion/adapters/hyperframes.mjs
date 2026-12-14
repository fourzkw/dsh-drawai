// Local, explicit generation only. No executable is read from a project.
// A render sees a snapshot under .out; the editor reads only the result.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parse } from 'parse5'

function projectFile(root, file) {
  const path = realpathSync(resolve(root, file))
  const name = relative(root, path)
  if (isAbsolute(name) || !name || name === '..' || name.startsWith('..' + sep) || !statSync(path).isFile())
    throw new Error('生成源码和依赖必须位于工程内')
  return { path, name: name.replaceAll('\\', '/') }
}

function localReferences(markup) {
  const paths = []
  const stack = [parse(markup)]
  while (stack.length) {
    const node = stack.pop()
    if (node.content) stack.push(node.content)
    for (const child of node.childNodes || []) stack.push(child)
    for (const { name, value } of node.attrs || []) {
      if (!['src', 'poster', 'data-composition-src'].includes(name) && !(name === 'href' && node.tagName === 'link')) continue
      const ref = value.trim().split(/[?#]/, 1)[0]
      if (!ref || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(ref)) continue
      paths.push(decodeURIComponent(ref))
    }
  }
  return paths.sort()
}

// HTML can refer to nested compositions. CSS url(), dynamic JS imports and
// runtime-selected assets are supplied explicitly with --dependency.
export function sourceFiles(root, options) {
  const paths = [options.input, ...(options.dependency || [])]
  const files = new Map()
  const html = options.engine === 'hyperframes'
  if (html && !/\.html?$/i.test(options.input)) throw new Error('HyperFrames 需要 .html 入口')
  for (const file of paths) {
    const { path, name } = projectFile(root, file)
    if (files.has(name)) continue
    const data = readFileSync(path)
    files.set(name, { path, name, hash: createHash('sha256').update(data).digest('hex') })
    if (!html || !/\.html?$/i.test(name)) continue
    for (const ref of localReferences(data.toString('utf8'))) {
      paths.push(ref.startsWith('/') ? resolve(root, './' + ref) : resolve(dirname(path), ref))
    }
  }
  return [...files.values()]
}

function commandLine(executable, args) {
  const cli = executable || process.env.DRAWAI_HYPERFRAMES_CLI || 'hyperframes'
  if (/\.[cm]?js$/i.test(cli)) return [process.execPath, [realpathSync(cli), ...args]]
  if (process.platform === 'win32') {
    // npm.cmd shims cannot be spawned with shell:false. Prefer the installed
    // JS entry rather than building a shell command from project filenames.
    const dirs = cli === 'hyperframes' ? (process.env.PATH || '').split(';') : [dirname(resolve(cli))]
    if (cli === 'hyperframes' || /hyperframes\.cmd$/i.test(cli)) {
      for (const dir of dirs.filter(Boolean)) {
        const entry = [join(dir, 'node_modules', 'hyperframes'), join(dir, '..', 'hyperframes')]
          .map((folder) => join(folder, 'bin', 'hyperframes.mjs')).find((path) => existsSync(path))
        if (entry) return [process.execPath, [realpathSync(entry), ...args]]
      }
    }
  }
  return [cli, args]
}

export async function renderHyperframes({ files, dir, fps, transparent, executable, signal, execute }) {
  const source = join(dir, 'source')
  for (const file of files) {
    signal?.throwIfAborted()
    const target = join(source, file.name)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(file.path, target)
    if (createHash('sha256').update(readFileSync(target)).digest('hex') !== file.hash)
      throw new Error('准备 HyperFrames 场景时文件已更改，请重试')
  }
  const input = join(source, files[0].name)
  const format = transparent ? 'webm' : 'mp4'
  const output = join(dir, 'drawai-result.' + format)
  // Chrome versions disagree on drawElementImage's canvas attributes.
  // 0.9.7's screenshot capture is deterministic for both opaque and alpha.
  const args = ['render', '.', '--composition', basename(input), '--format', format,
    '--output', output, '--fps', String(fps), '--workers', '1', '--experimental-fast-capture=false']
  const [command, argv] = commandLine(executable, args)
  try {
    await execute(command, argv, dirname(input), signal, {
      ...process.env, HYPERFRAMES_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1',
    })
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('找不到 HyperFrames，请用 --executable 指定 hyperframes/bin/hyperframes.mjs')
    throw error
  }
  if (!existsSync(output) || !statSync(output).size)
    throw new Error('HyperFrames 没有生成有效的 ' + format + ' 文件')
  return output
}
