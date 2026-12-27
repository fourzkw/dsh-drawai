import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { studioHealth } from '../lib/studio/health.js'
import { inspectBuild } from './build-info.mjs'
import { installedBrowsers } from '../lib/motion/capture.js'
import { startBrowser } from '../lib/motion/browser-start.js'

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
  assert.deepEqual(state.build, inspectBuild().build)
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
  assert.deepEqual(JSON.parse(output.stdout).build, state.build, '命令行与设置页同一版本')
  const paths = ['test-chrome.exe', 'test-edge.exe']
  const attempts = []
  const chosen = await startBrowser(async ({ executable, index, failed, hasNext }) => {
    attempts.push(executable)
    assert.equal(hasNext, !index)
    if (!index) throw new Error('握手退出')
    assert.deepEqual(failed, [{ name: paths[0], reason: '握手退出' }])
    return executable
  }, { paths })
  assert.equal(chosen, paths[1])
  assert.deepEqual(attempts, paths)
  for (const reason of ['已登录后关闭', '已取消', '磁盘已满']) {
    const ctrl = new AbortController()
    let launched = 0
    await assert.rejects(startBrowser(({ accept }) => {
      launched++
      if (reason === '已取消') ctrl.abort(Error(reason))
      if (reason === '已登录后关闭') accept()
      if (reason === '磁盘已满') throw Object.assign(Error(reason), { code: 'ENOSPC' })
      throw Error(reason)
    }, { paths, signal: ctrl.signal }), new RegExp(reason))
    assert.equal(launched, 1)
  }
  process.env.DRAWAI_CHROME_PATH = process.execPath
  assert.deepEqual(installedBrowsers(), [process.execPath])
  await assert.rejects(startBrowser(() => { throw Error('提前退出') }),
    (err) => err.code === 'BROWSER_START' && err.attempts.length === 1 && /DRAWAI_CHROME_PATH/.test(err.message))
  const noTemp = await command(process.execPath, [cli, 'doctor'], { cwd: target, windowsHide: true,
    env: { ...process.env, TMP: missing, TEMP: missing, TMPDIR: missing } })
    .then(() => assert.fail('不存在的临时目录必须报错'), (err) => JSON.parse(err.stdout))
  assert.equal(noTemp.browser.code, 'ENOENT')
  assert.match(noTemp.browser.reason, /TEMP/)
  assert.doesNotMatch(noTemp.browser.reason, /DRAWAI_CHROME_PATH/)
  assert.ok(!existsSync(missing))
  console.log('PASS 连接前换浏览器、显式选择、撤销与授权后不重放，临时目录异常单独报告')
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
