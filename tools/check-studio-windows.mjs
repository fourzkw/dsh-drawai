import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { cp, rm } from 'node:fs/promises'
import { join, dirname, resolve, relative, sep } from 'node:path'
import { readdirSync, mkdtempSync, readFileSync, existsSync, cpSync, mkdirSync, rmSync, writeFileSync, lstatSync, copyFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { exerciseSample } from './check-studio-example.mjs'
import { radioId, studies } from '../lib/studio/study.js'

const exec = promisify(execFile)
export const temporaryWindows = () => mkdtempSync(join(tmpdir(), 'drawai-win-'))
export function isolatedEnv(root) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(NODE|DSH_|DRAWAI_|ELECTRON_|CODEX_|OPENAI_|NPM_|PATH$)|KEY|TOKEN|CREDENTIAL|SECRET|PASSW/i.test(key)) delete env[key]
  }
  const temp = join(root, 'Temp')
  mkdirSync(temp, { recursive: true })
  return { ...env, DRAWAI_HOME: join(root, '工程库及用户数据'), DSH_HOME: join(root, 'no-dsh'),
    DRAWAI_RUNTIME_REGISTRY: 'http://127.0.0.1:1/', DRAWAI_FFMPEG_MIRROR: 'http://127.0.0.1:1/',
    DRAWAI_ASSETS_URL: 'http://127.0.0.1:1/', TMP: temp, TEMP: temp, PATH: join(process.env.SystemRoot, 'System32') }
}
export async function runIsolated(command, args, env, options) {
  return (await exec(command, args, { cwd: env.TEMP, env, timeout: 150000, maxBuffer: 4e6,
    windowsHide: true, encoding: 'utf8', ...options })).stdout.trim()
}
export function windowsKit(path, env) {
  const app = join(path, 'app')
  const runtime = join(app, 'runtime', 'node.exe')
  const file = (name) => join(app, 'lib', 'studio', name)
  const cli = async (...args) => {
    const raw = await runIsolated(runtime, [file('cli.js'), ...args], env, { timeout: 540000 })
    return JSON.parse(raw)
  }
  async function check() {
    const manifest = JSON.parse(readFileSync(join(path, 'DrawAI.manifest.json'), 'utf8'))
    for (const item of manifest.files) {
      const target = resolve(path, item.path)
      assert.ok(target.startsWith(resolve(path) + sep))
      assert.equal(lstatSync(target).size, item.bytes, target)
      assert.equal(createHash('sha256').update(readFileSync(target)).digest('hex'), item.sha256, target)
    }
    assert.ok(!existsSync(join(app, 'node_modules', '@deepseek-ai', 'dsh-tools')))
    assert.ok(!existsSync(join(app, 'node_modules', 'remotion')))
    assert.ok(!existsSync(join(app, 'lib', 'index.js')))
    const result = await cli('doctor')
    assert.ok(result.browser.ready && result.browser.verified && result.browser.frameCount === 2 && result.library.ready && result.assets.ready && result.sample)
    assert.equal(result.compatibility.ready, false)
    assert.equal(result.assets.source, 'bundled')
    assert.equal(result.ffmpeg.source, 'bundled')
    assert.equal(result.ffmpeg.path, join(app, 'runtime', 'ffmpeg.exe'))
    await runIsolated(join(path, 'DrawAI.exe'), ['--check'], env)
    assert.equal(JSON.parse(await runIsolated(process.env.ComSpec, ['/d', '/c', 'drawai.cmd', 'doctor'], env,
      { cwd: path })).capabilities.nativeExport, true)
    console.log('PASS 清单', manifest.files.length, '个文件，实际 EXE、CMD、随附 Node / FFmpeg / 素材，未安装 DSH 或兼容引擎')
  }
  async function openSample({ review = false, assign } = {}) {
    const server = spawn(runtime, [file('launch.js'), '--no-open', '--native'], {
      cwd: env.TEMP, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const done = once(server, 'exit')
    let error = ''
    server.stderr.on('data', (b) => { error = (error + b).slice(-450) })
    try {
      const url = await new Promise((resolve, reject) => {
        let data = ''
        const timer = setTimeout(() => reject(Error('未收到本机工作台入口 ' + error)), 18000)
        server.stdout.on('data', (b) => {
          data += b
          const found = data.match(/http:\/\/127\.0\.0\.1:\d+\/#[\w-]{43}/)
          if (found) { clearTimeout(timer); resolve(found[0]) }
        })
        server.once('error', reject)
        server.once('exit', () => { clearTimeout(timer); reject(Error('本机服务提前退出 ' + error)) })
      })
      await exerciseSample(url, { capture: process.argv.includes('--capture'), review, assign })
    } finally {
      if (server.exitCode == null) server.kill()
      await done
    }
  }
  const scope = ['--project', radioId]
  async function edit() {
    const old = await cli('inspect', ...scope, '--clip', 'radio-1')
    assert.equal(old.durationInFrames, 288)
    assert.equal(old.clips.length, 1)
    const knob = old.clips[0].elements.find((el) => el.label === '调频旋钮')
    const result = await cli('edit', ...scope, '--allow-edit', '--clip', 'radio-1', '--json', JSON.stringify({
      baseRevision: old.revision, requestId: 'kit-radio-edit',
      operations: [{ op: 'shift_keyframes', clipId: 'radio-1', elementId: knob.id, deltaFrames: 12,
        points: [{ frame: 57, property: 'transform.rotation' }] }],
    }))
    assert.notEqual(result.revision, old.revision)
    assert.equal((await cli('example')).created, false)
    const current = await cli('inspect', ...scope, '--clip', 'radio-1')
    assert.equal(current.revision, result.revision)
    assert.ok(current.clips[0].elementKeyframes[knob.id].some((v) => v.frame === 69))
    const image = join(env.TEMP, 'edited.png')
    await cli('frame', ...scope, '--frame', '131', '--out', image)
    assert.equal(readFileSync(image).toString('ascii', 1, 4), 'PNG')
    console.log('PASS 旋钮末帧 57 → 69、再次打开原件并输出原生取帧')
    return result.revision
  }
  async function render(revision) {
    const request = { baseRevision: revision, requestId: 'kit-' + revision.slice(0, 14) }
    const result = await cli('export', ...scope, '--allow-export', '--json', JSON.stringify(request))
    assert.equal(result.status, 'done')
    assert.equal(result.backend, 'drawai')
    assert.ok(!result.mixError)
    const data = await runIsolated(join(app, 'runtime', 'ffmpeg.exe'), ['-v', 'error', '-i', result.output,
      '-map', '0:v:0', '-map', '0:a:0', '-progress', 'pipe:1', '-f', 'null', '-'], env)
    assert.match(data, /frame=\s*288\b/)
    assert.match(data, /progress=end/)
    assert.ok(!existsSync(env.DSH_HOME))
    console.log('PASS 离线原生导出《拾音》、实际解码 288 帧及音频流')
    return result.output
  }
  return { check, cli, openSample, edit, render }
}

async function run() {
  const info = JSON.parse(readFileSync(resolve(process.argv[2], 'result.json'), 'utf8'))
  const zip = process.argv.includes('--zip')
  if (zip || process.argv.includes('--directory')) delete info.setup
  if (zip) assert.ok(info.zip && existsSync(info.zip), '未找到已打包的 ZIP')
  const home = temporaryWindows()
  const env = isolatedEnv(home)
  const kit = join(home, zip ? 'DrawAI' : 'DrawAI 便携测试')
  const portable = windowsKit(kit, env)
  // Run a local copy from the same user profile as the isolated destination.
  const installer = join(home, 'DrawAI-Installer.exe')
  if (info.setup) copyFileSync(info.setup, installer)
  const install = async () => {
    if (info.setup) {
      await runIsolated(installer, ['/S', '/PORTABLE'], { ...env, DRAWAI_PORTABLE_DIR: kit }, { timeout: 240000 })
      assert.ok(existsSync(join(kit, 'Uninstall.exe')))
    } else if (zip) {
      await runIsolated('tar.exe', ['-xf', info.zip, '-C', home], env, { timeout: 240000 })
      assert.ok(existsSync(join(kit, '使用说明.txt')))
      console.log('PASS 解压实际便携版 ZIP')
    } else cpSync(info.stage, kit, { recursive: true, force: false, errorOnExist: true, filter: () => true })
    assert.ok(!existsSync(join(home, 'node_modules')))
  }
  const uninstall = async () => {
    assert.equal(dirname(kit), home)
    if (!info.setup) { rmSync(kit, { recursive: true, force: true, maxRetries: 4 }); return }
    const extra = join(kit, '用户另存.txt')
    writeFileSync(extra, '保留', { flag: 'wx' })
    await runIsolated(join(kit, 'Uninstall.exe'), ['/S'], env)
    // NSIS starts a second copy in TEMP and the first process can exit
    // before it has even begun processing the file list.
    const waiting = () => existsSync(join(kit, 'Uninstall.exe'))
    for (let i = 0; i < 1200 && waiting(); i++) await new Promise((r) => setTimeout(r, 100))
    assert.ok(!existsSync(join(kit, 'Uninstall.exe')), '卸载程序没有完成')
    assert.equal(readFileSync(extra, 'utf8'), '保留')
    assert.ok(!existsSync(join(kit, 'DrawAI.exe')) && !existsSync(join(kit, 'app')), '仍有程序文件 ' +
      readdirSync(kit, { recursive: true }).slice(0, 16).join('、'))
    rmSync(extra)
    assert.deepEqual(readdirSync(kit), [])
    rmSync(kit, { recursive: true })
    await new Promise((r) => setTimeout(r, 1500))
    console.log('PASS 静默便携安装、清单卸载，目录内非发行文件完整保留')
  }
  try {
    await install()
    await portable.check()
    await portable.openSample()
    const revision = await portable.edit()
    if (process.argv.includes('--render')) await portable.render(revision)
    const gallery = process.argv.includes('--gallery')
    if (gallery) {
      assert.deepEqual((await portable.cli('examples')).examples, studies)
      for (const { id, key, seconds } of studies.filter((s) => s.key !== 'radio')) {
        const result = await portable.cli('example', '--sample', key)
        assert.deepEqual(result, { id, created: true })
        const image = join(env.TEMP, key + '.png')
        await portable.cli('frame', '--project', id, '--frame', String(seconds * 16), '--out', image)
        const bytes = readFileSync(image)
        assert.equal(bytes.toString('ascii', 1, 4), 'PNG')
        assert.ok(bytes.length > 25000)
      }
      console.log('PASS 离线加载五个示例，分别用随包运行时和字体输出画面')
      const backup = await portable.cli('backup', '--project', radioId)
      const clone = windowsKit(kit, { ...env, DRAWAI_HOME: join(home, '离线恢复用户') })
      const { directory } = await clone.cli('backups')
      await cp(backup.path, join(directory, backup.name), { recursive: true, errorOnExist: true, force: false })
      const checked = await clone.cli('backup-check', '--backup', backup.name)
      assert.equal(checked.digest, backup.digest)
      const recovered = await clone.cli('backup-restore', '--backup', backup.name)
      assert.equal(recovered.id, radioId)
      assert.equal((await clone.cli('inspect', '--project', radioId)).revision, revision)
      console.log('PASS 安装版跨中文目录备份恢复，保持原工程 ID 与调频关键帧编辑')
    }
    const projects = (await portable.cli('projects')).projects
    assert.equal(projects.length, gallery ? studies.length : 1)
    await uninstall()
    assert.ok(existsSync(join(env.DRAWAI_HOME, 'library.json')))
    await install()
    if (gallery) assert.equal((await portable.cli('projects')).projects.length, studies.length)
    assert.equal((await portable.cli('inspect', '--project', radioId)).revision, revision)
    await uninstall()
    console.log('PASS 移除后重新安装，原工程 ID、编辑版本保持一致')
  } catch (error) {
    if (process.argv.includes('--keep')) console.log('测试环境保留在', home)
    throw error
  } finally {
    assert.ok(relative(tmpdir(), home).startsWith('drawai-win-'))
    if (!process.argv.includes('--keep')) await rm(home, { recursive: true, force: true, maxRetries: 12, retryDelay: 350 })
      .catch((e) => console.warn('测试目录稍后再清理', home, e.code))
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await run()
