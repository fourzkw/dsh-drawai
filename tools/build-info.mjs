// 各入口共用的程序和风格内容。排除启动适配器、可选下载包和机器本地的缓存。
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const excluded = new Set(['index.js', 'build.json', 'imagegen.mjs', 'comfyui-workflow.mjs',
  'comfyui-default-workflow.mjs', 'motion/fonts', 'motion/media-library'])
const digest = (value) => createHash('sha256').update(value).digest('hex')

export function inspectBuild(root = '.') {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const files = new Map()
  function visit(prefix) {
    for (const entry of readdirSync(join(root, 'lib', prefix), { withFileTypes: true })) {
      const name = prefix + entry.name
      if (entry.name.startsWith('.') || excluded.has(name) || ['node_modules', '__pycache__'].includes(entry.name)) continue
      if (entry.isDirectory()) { visit(name + '/'); continue }
      // 安装包将第三方声明统一收录在 LICENSE，保留实际使用的风格指南等 Markdown。
      if (entry.name === 'NOTICE.md' || entry.name === 'ATTRIBUTION.md') continue
      if (!entry.isFile() || !/\.(?:[cm]?js|jsx|tsx?|json|py|css|html|md|svg|jpg|mp4)$/i.test(name)) continue
      const bytes = readFileSync(join(root, 'lib', name))
      const value = /\.(?:jpg|mp4)$/i.test(name) ? bytes : bytes.toString('utf8').replace(/\r\n/g, '\n')
      files.set(name, digest(value))
    }
  }
  visit('')
  const ordered = [...files.keys()].sort().map((name) => [name, files.get(name)])
  return { build: { version, id: digest(JSON.stringify([version, ordered])).slice(0, 12) }, files }
}

// 只读比对开发目录和另一份安装。检查实际文件，旧版没有 build.json 也可定位差异。
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = inspectBuild(fileURLToPath(new URL('..', import.meta.url)))
  if (!process.argv[2]) console.log(local.build)
  else {
    const installed = inspectBuild(process.argv[2])
    const names = new Set([...local.files.keys(), ...installed.files.keys()])
    const changed = [...names].filter((name) => local.files.get(name) !== installed.files.get(name)).sort()
    const same = local.build.id === installed.build.id
    console.log(JSON.stringify({ same, local: local.build, installed: installed.build,
      changed: changed.length, examples: changed.slice(0, 12) }, null, 2))
    if (!same) process.exitCode = 1
  }
}
