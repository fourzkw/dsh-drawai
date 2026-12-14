import { existsSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { parse } from '@babel/parser'
import traverse from '@babel/traverse'
import { motionRuntimeFiles } from '../lib/motion-project.js'
import { stageFiles } from '../lib/motion/export/stage-server.js'

// Both players use closed lists of shipped files. Check the actual module
// edges, including lazy graphics players, before ever launching a browser.
export function missingPlayerFiles() {
  const errors = []
  const imports = new Map()
  for (const [mode, modules] of [['独立', stageFiles], ['兼容', motionRuntimeFiles]]) {
    const files = new Map(modules)
    for (const [name, file] of files) {
      if (!existsSync(file)) { errors.push(mode + '缺少 ' + name); continue }
      // Three and Lottie are already self-contained builds, verified separately.
      if (name.endsWith('-player.js')) continue
      if (!imports.has(file)) {
        const ast = parse(readFileSync(file, 'utf8'), { sourceType: 'module', plugins: ['jsx'] })
        const refs = []
        const extract = ({ node }) => { if (node.source) refs.push(node.source.value) }
        traverse.default(ast, {
          ImportDeclaration: extract,
          ExportNamedDeclaration: extract,
          ExportAllDeclaration: extract,
          CallExpression({ node }) {
            if (node.callee.type === 'Import' && node.arguments[0]?.type === 'StringLiteral')
              refs.push(node.arguments[0].value)
          },
        })
        imports.set(file, refs)
      }
      for (const specifier of imports.get(file)) {
        if (!specifier.startsWith('.')) continue
        const target = posix.join(posix.dirname(name), specifier)
        if (!files.has(target)) errors.push(mode + ' ' + name + ' → ' + target)
      }
    }
  }
  return errors
}
