import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertParses, dedentBody, indentBody } from './build.mjs'

const root = mkdtempSync(join(tmpdir(), 'drawai-build-'))
try {
  const script = (name, content) => {
    const file = join(root, name + '.mjs')
    writeFileSync(file, content)
    return file
  }
  const valid = script('合法 模块', 'import "./missing.js"\nthrow Error("只解析")\n// `')
  await assertParses([valid])
  const broken = script('broken', 'export const one = 1\nexport const two = ;')
  const duplicate = script('duplicate', 'import { x } from "./missing.js"\nconst x = 2')
  const truncated = script('truncated', 'export const text = `说明')
  await assert.rejects(assertParses([broken, valid, duplicate, truncated]), (error) => {
    assert.match(error.message, /broken\.mjs:2/)
    assert.match(error.message, /duplicate\.mjs:2/)
    assert.match(error.message, /truncated\.mjs/)
    assert.doesNotMatch(error.message, /合法 模块/)
    return true
  })
  const body = 'const tick = "`"\nconst value = `开头\n    缩进\n\n结尾 ${1 + 2}\n下一行`\nreturn value'
  const nested = indentBody(body)
  assert.equal(new Function(nested)(), new Function(body)(), '嵌入 factory 后模板内容不变')
  assert.equal(dedentBody(nested), body, '提取后保留原始空白')

  // 在临时目录中让构建期间再发生一次保存。第一次异步失败后仍需串行处理第二次。
  mkdirSync(join(root, 'src'))
  copyFileSync(new URL('./watch.mjs', import.meta.url), join(root, 'watch.mjs'))
  script('build', `import {writeFileSync} from 'node:fs'
    let busy = false, count = 0
    export async function buildAll() {
      if (busy) process.exit(2)
      if (++count === 2) process.exit(0)
      busy = true
      writeFileSync('src/updated.js', 'export const value = 1')
      await new Promise(resolve => setTimeout(resolve, 450))
      busy = false
      throw Error('第一次模拟失败')
    }`)
  const result = spawnSync(process.execPath, ['watch.mjs'], { cwd: root, timeout: 10000, encoding: 'utf8', windowsHide: true })
  assert.equal(result.status, 0, result.error?.message || result.stderr)
  assert.match(result.stderr, /第一次模拟失败/)
  console.log('PASS 构建不执行模块，定位多文件错误，保留模板空白，监听模式失败后继续串行构建')
} finally {
  rmSync(root, { recursive: true, force: true })
}
