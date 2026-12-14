import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join, resolve } from 'node:path'
import { publishResource } from '../src/drawai-paths.js'

fs.mkdirSync('.tmp', { recursive: true })
const dir = fs.mkdtempSync(resolve('.tmp', 'drawai-resource-'))
const staged = join(dir, '校验通过的暂存目录')
const target = join(dir, '可用资源')
const name = join('中文 目录', '音效与字体 🎵.dat')
const marker = '.ready.json'
const read = (root, file) => fs.readFileSync(join(root, file), 'utf8')
const rename = fs.renameSync, copy = fs.cpSync
try {
  for (const [folder, version] of [[target, 'old'], [staged, 'next']]) {
    fs.mkdirSync(join(folder, '中文 目录'), { recursive: true })
    fs.writeFileSync(join(folder, marker), version)
    fs.writeFileSync(join(folder, name), version)
  }
  await assert.rejects(publishResource(staged, target, () => { throw Error('其他文件') }), /其他文件/)
  assert.equal(read(target, name), 'old')
  let failure = true, checked = 0
  fs.renameSync = (from, to) => {
    if (from === staged && to === target) throw Object.assign(Error('use copy'), { code: 'EXDEV' })
    return rename(from, to)
  }
  fs.cpSync = (from, to, options) => {
    copy(from, to, options)
    assert.equal(read(to, name), 'next')
    assert.ok(!fs.existsSync(join(to, marker)), '复制完成前不能发布 ready 标记')
    checked++
    if (failure) throw Object.assign(Error('磁盘已满'), { code: 'ENOSPC' })
  }
  syncBuiltinESMExports()
  const verify = (root) => assert.equal(read(root, marker), 'old')
  await assert.rejects(publishResource(staged, target, verify), { code: 'ENOSPC' })
  assert.equal(read(target, name), 'old')
  assert.equal(read(target, marker), 'old')
  assert.equal(read(staged, name), 'next')
  assert.equal(read(staged, marker), 'next')
  failure = false
  await publishResource(staged, target, verify)
  assert.equal(checked, 2)
  assert.equal(read(target, name), 'next')
  assert.equal(read(target, marker), 'next')
  assert.deepEqual(fs.readdirSync(dir), ['可用资源'])
  console.log('PASS 资源复制保留中文路径，最后发布校验标识，模拟磁盘满后恢复旧版本并复用暂存')
} finally {
  fs.renameSync = rename
  fs.cpSync = copy
  syncBuiltinESMExports()
  fs.rmSync(dir, { recursive: true, force: true })
}
