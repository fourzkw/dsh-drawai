import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { studioHealth } from '../lib/studio/health.js'

const command = promisify(execFile)
mkdirSync('.tmp', { recursive: true })
const target = mkdtempSync(resolve('.tmp', 'health-'))
try {
  const data = join(target, 'private')
  delete process.env.DSH_HOME
  delete process.env.DRAWAI_PROJECT_LIBRARY
  process.env.DRAWAI_HOME = data
  const missing = join(target, 'missing')
  const preferred = process.env.DRAWAI_CHROME_PATH
  process.env.DRAWAI_CHROME_PATH = missing
  process.env.DRAWAI_FFMPEG_PATH = missing
  const state = await studioHealth()
  assert.equal(state.capabilities.nativeExport, false)
  assert.equal(state.browser.ready, false)
  assert.match(state.browser.reason, /DRAWAI_CHROME_PATH/)
  assert.equal(state.library.pinned, false)
  assert.ok(state.ffmpeg.reason.includes(missing))
  assert.ok(!existsSync(data), '诊断不能创建或迁移用户资源')
  const cli = resolve('lib/studio/cli.js')
  const output = await command(process.execPath, [cli, 'doctor'], { cwd: target, windowsHide: true })
    .then(() => assert.fail('无效的显式路径必须使检查失败'), (err) => err)
  assert.equal(output.code, 1)
  assert.equal(JSON.parse(output.stdout).ffmpeg.ready, false)
  delete process.env.DRAWAI_FFMPEG_PATH
  if (preferred) process.env.DRAWAI_CHROME_PATH = preferred
  else delete process.env.DRAWAI_CHROME_PATH
  const idle = await studioHealth({ allowProbe: false })
  assert.equal(idle.library.ready, true)
  assert.equal(idle.browser.verified, false)
  if (process.argv.includes('--live')) {
    const result = await studioHealth()
    assert.equal(result.browser.verified, true, result.browser.reason)
    assert.equal(result.browser.frameCount, 2)
    console.log('PASS 原生合成进程独立取帧', result.browser.version, result.browser.elapsedMs, 'ms')
  }
  assert.equal(idle.compatibility.ready, false)
  assert.ok(!existsSync(data))
  console.log('PASS 未配置机器和失效路径的离线诊断，不下载、不建立工程库')
} finally { rmSync(target, { recursive: true, force: true }) }
