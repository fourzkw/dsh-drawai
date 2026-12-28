import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, posix } from 'node:path'
import { parse } from '@babel/parser'
import { transform } from 'sucrase'
import { SCENE_PACK_BYTES } from './scene-pack.js'

// Parse and lower only. No npm resolution, plugins, dynamic evaluation,
// bundler config or project code ever runs in the host process.
const builtins = new Set(['react', 'react/jsx-runtime', 'remotion'])
const digest = (s) => createHash('sha256').update(s).digest('hex')
const maxSource = 256 * 1024
const memo = new Map()
let memoBytes = 0
const scene = /^scene-[\p{L}\p{N}_-]+\.tsx$/u
const component = /^(?:theme(?:\.ts)?|(?:components|scene-kit)\/(?:[\p{L}\p{N}_-]+\/)*[\p{L}\p{N}_-]+(?:\.[jt]sx?)?)$/u

export function hasProjectScenes(timeline) {
  return timeline.shots?.some((s) => s.recipeId === 'scene' || scene.test(s.file)) === true
}

function localPath(root, file) {
  if (!scene.test(file) && !component.test(file)) throw new Error('场景文件必须在工程的场景、components 或 scene-kit 目录内')
  let path = root
  for (const part of file.split('/')) {
    path = join(path, part)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) return
    if (stat.isSymbolicLink()) throw new Error('场景文件不能经过符号链接 ' + file)
  }
  if (realpathSync(path) !== path) throw new Error('场景文件路径不一致 ' + file)
  const info = lstatSync(path)
  if (!info.isFile()) return
  if (info.size > maxSource || info.nlink > 1) throw new Error('场景文件超过 256 KiB 或为硬链接 ' + file)
  return path
}

// 一个场景包中同名依赖只从磁盘读取一次。下一轮仍重新核对内容、文件链接和导入优先级。
function projectReader(dir) {
  let root
  const files = new Map()
  return (file) => {
    if (!files.has(file)) {
      root ||= realpathSync(dir)
      const path = localPath(root, file)
      const bytes = path && readFileSync(path)
      files.set(file, bytes && { bytes, size: bytes.length, hash: digest(bytes) })
    }
    return files.get(file)
  }
}

function lookup(read, from, request) {
  if (builtins.has(request)) return request
  if (!/^\.\.?\//.test(request)) throw new Error('隔离场景未提供依赖 ' + request + '，请使用 react、remotion 或工程组件')
  const name = posix.normalize(posix.join(posix.dirname(from), request))
  if (!component.test(name) && !scene.test(name)) throw new Error('不允许的场景依赖 ' + request)
  for (const suffix of name === 'theme' ? ['.ts'] : /\.[jt]sx?$/.test(name) ? [''] : ['.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts', '/index.jsx', '/index.js']) {
    if (read(name + suffix)) return name + suffix
  }
  throw new Error('找不到工程组件 ' + request)
}

function lower(file, { bytes, hash }) {
  const key = file + ':' + hash
  if (memo.has(key)) return memo.get(key)
  const text = bytes.toString('utf8')
  const { program } = parse(text, { sourceType: 'module', plugins: ['typescript', 'jsx'] })
  const imports = program.body.filter((v) => v.source?.type === 'StringLiteral' &&
    v.importKind !== 'type' && v.exportKind !== 'type').map((v) => v.source.value)
  const { code } = transform(text, { transforms: ['jsx', 'typescript', 'imports'],
    jsxRuntime: 'automatic', production: true, filePath: file, disableESTransforms: true })
  // 旧渲染器还允许运行时加载组件，无法静态确定时保留原来的全目录锁。
  const dynamic = /\b(?:require|import)\s*\(/.test(text)
  // 多幕工程的短脚本可共用缓存，同时按代码大小限制长脚本占用。
  const result = { imports, code, dynamic, size: bytes.length + 2 * code.length }
  memo.set(key, result)
  memoBytes += result.size
  while (memo.size > 256 || memoBytes > SCENE_PACK_BYTES) {
    const [oldest, item] = memo.entries().next().value
    memoBytes -= item.size
    memo.delete(oldest)
  }
  return result
}

function compile(read, entry, dependencies) {
  if (!scene.test(entry)) throw new Error('必须使用工程内已登记的 scene-*.tsx')
  const modules = new Map()
  let size = 0
  function visit(file) {
    if (modules.has(file) || builtins.has(file)) return
    if (modules.size >= 48) throw new Error('场景依赖超过 48 个文件')
    const source = read(file)
    if (!source) throw new Error('缺少场景文件 ' + file)
    if (dependencies && file !== entry) dependencies.push([file, source.hash])
    size += source.size
    if (size > 768 * 1024) throw new Error('场景依赖合计超过 768 KiB')
    const links = Object.create(null)
    if (source.error) throw source.error
    if (!source.compiled) {
      try { source.compiled = lower(file, source) }
      catch (error) {
        source.error = new SyntaxError(file + ' · ' + error.message)
        throw source.error
      } finally { source.bytes = null }
    }
    const result = source.compiled
    if (dependencies && result.dynamic) throw new Error('场景使用动态依赖')
    modules.set(file, { links, code: result.code })
    for (const name of result.imports) {
      const target = lookup(read, file, name)
      links[name] = target
      visit(target)
    }
  }
  visit(entry)
  if (dependencies) return
  const entries = []
  for (const [name, { links, code }] of modules) {
    entries.push(JSON.stringify(name) + ':[' + JSON.stringify(links) + ',function(require,exports){\n"use strict";\n' + code + '\n}]')
  }
  const body = '({\n' + entries.join(',\n') + '\n})'
  return { entry, body, revision: digest('drawai-react-1\n' + body) }
}

// 用与隔离渲染相同的解析规则记录实际引用的源文件，保留字节级变更检测。
export function sceneDependencies(dir, entry) {
  const dependencies = []
  compile(projectReader(dir), entry, dependencies)
  return dependencies.sort(([a], [b]) => a.localeCompare(b))
}

// A broken module remains a local, lazy diagnostic. Off-screen components
// cannot block a different shot or cause a fallback to unisolated code.
export function compileScenePack(dir, sources) {
  const modules = Object.create(null)
  const read = projectReader(dir)
  let total = 0
  for (const row of sources) {
    if (row.recipeId !== 'scene' && !scene.test(row.file)) continue
    const file = row.file
    if (Object.hasOwn(modules, file)) continue
    try {
      if (total >= SCENE_PACK_BYTES) throw new Error('同时载入的场景代码超过 8 MiB')
      const module = compile(read, file)
      total += Buffer.byteLength(module.body)
      modules[file] = module
    } catch (reason) {
      const error = String(reason.message).slice(0, 520)
      modules[file] = { entry: file, error, revision: digest(error), ...(reason instanceof SyntaxError && { syntax: true }) }
    }
  }
  const revision = digest(JSON.stringify(Object.entries(modules).map(([key, m]) => [key, m.revision])))
  return { revision, modules }
}
