import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { inspectLibraries, chooseLibrary, libraryLocation } from '../lib/library-location.js'
import { dataHome, resourceDirectory } from '../lib/drawai-paths.js'
import { ffmpegCacheDirectory } from '../lib/ffmpeg-manager.js'
import { videoRuntimeDirectory, videoRuntimeCacheKey } from '../lib/motion/video-runtime.js'
import { projectHost } from './project-test-host.mjs'

mkdirSync('.tmp', { recursive: true })
const root = mkdtempSync(resolve('.tmp', 'library-location-'))
const profile = join(root, 'user')
const legacyHome = join(root, 'legacy')
const legacy = join(legacyHome, 'drawai-projects')
const child = promisify(execFile)
const file = (dir, name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
for (const name of ['DRAWAI_PROJECT_LIBRARY', 'DRAWAI_VIDEO_RUNTIME_DIR', 'DRAWAI_FFMPEG_DIR']) delete process.env[name]
process.env.DRAWAI_HOME = profile
process.env.DSH_HOME = legacyHome
const previous = '1'.repeat(64)
function populate(dir) {
  mkdirSync(join(dir, 'catalog'), { recursive: true })
  writeFileSync(join(dir, 'catalog', previous + '.json'), '{}')
}
try {
  assert.equal(dataHome(), profile)
  assert.equal(ffmpegCacheDirectory(), join(profile, 'resources', 'ffmpeg'))
  assert.equal(videoRuntimeDirectory(), join(profile, 'resources', 'video-runtime', videoRuntimeCacheKey()))
  mkdirSync(join(legacyHome, 'drawai-assets', 'v1'), { recursive: true })
  assert.equal(resourceDirectory('assets', ['v1']), join(legacyHome, 'drawai-assets', 'v1'))
  assert.equal(resourceDirectory('assets', ['v2']), join(profile, 'resources', 'assets', 'v2'))
  process.env.DRAWAI_FFMPEG_DIR = join(root, 'my-ffmpeg')
  process.env.DRAWAI_VIDEO_RUNTIME_DIR = join(root, 'my-runtime')
  assert.equal(videoRuntimeDirectory(), process.env.DRAWAI_VIDEO_RUNTIME_DIR)
  assert.equal(ffmpegCacheDirectory(), process.env.DRAWAI_FFMPEG_DIR)
  assert.equal(inspectLibraries().directory, join(profile, 'library'))
  assert.equal(existsSync(profile), false)
  populate(legacy)
  assert.equal(inspectLibraries().directory, legacy)
  const concurrent = async () => child(process.execPath, ['--input-type=module', '-e',
    "import { libraryLocation } from './lib/library-location.js'; const a = libraryLocation(); await a.bind(); a.verify(); console.log(a.directory)"],
  { windowsHide: true })
  for (const result of await Promise.all([concurrent(), concurrent(), concurrent()])) assert.equal(result.stdout.trim(), legacy)
  const pointer = file(profile, 'library.json')
  assert.equal(pointer.id, file(legacy, '.drawai-library.json').id)
  assert.equal(existsSync(join(profile, 'library')), false)
  delete process.env.DSH_HOME
  const bound = libraryLocation()
  assert.equal(bound.directory, legacy)
  bound.verify()
  console.log('PASS 资源按版本定位与覆盖，旧自定义 DSH 工程库三进程首次接入，无 DSH 仍找回同一库')

  const detached = join(root, 'unmounted')
  renameSync(legacy, detached)
  assert.throws(bound.verify, /离线/)
  assert.throws(libraryLocation().verify, /离线/)
  await assert.rejects(libraryLocation().bind(), /离线/)
  assert.ok(!existsSync(legacy), '不得在掉线目录重建空库')
  populate(legacy)
  assert.throws(bound.verify, /离线/)
  assert.notEqual(inspectLibraries().reason, '')
  const another = join(root, 'new')
  await assert.rejects(chooseLibrary(another), /离线/)
  await chooseLibrary(another, { previousId: pointer.id })
  assert.throws(bound.verify, /切换/)
  const other = libraryLocation()
  other.verify()
  assert.equal(other.directory, another)
  writeFileSync(join(profile, 'library.json'), '{')
  assert.throws(other.verify, /损坏/)
  assert.throws(libraryLocation().verify, /损坏/)
  console.log('PASS 离线、同路径换盘、位置损坏及未确认切换均保护原件')

  const userData = join(root, 'conflicts')
  const options = { userData, legacy: [legacyHome] }
  populate(join(userData, 'library'))
  assert.match(inspectLibraries(options).reason, /旧库.*1 项/)
  await assert.rejects(libraryLocation(options).bind(), /不同/)
  assert.ok(!existsSync(join(userData, 'library.json')))
  await chooseLibrary(legacy, { userData })
  const chosen = libraryLocation(options)
  chosen.verify()
  assert.equal(chosen.directory, legacy)
  assert.ok(inspectLibraries({ ...options, directory: join(userData, 'library') }).reason)
  assert.throws(libraryLocation({ userData, directory: 'relative' }).verify, /绝对路径/)
  await assert.rejects(chooseLibrary(userData, { userData }), /独立/)
  console.log('PASS 多个非空库展示来源和计数，显式选择唯一位置，不自动合并')

  const base = join(root, 'consumers')
  const testHome = join(base, 'profile')
  const host = projectHost(base)
  try {
    host.connect('active')
    const post = async (action, args) => (await host.post('active', action, args)).payload
    const { ticket } = await post('project-list')
    assert.ok(!existsSync(testHome))
    const { path } = await post('project-create', { ticket, title: '不应误写' })
    const canvas = await post('read', { path })
    const bytes = readFileSync(path)
    const previousId = file(testHome, 'library.json').id
    await chooseLibrary(join(base, 'elsewhere'), { userData: testHome, previousId })
    assert.equal((await post('read', { path })).ok, false)
    assert.equal((await post(undefined, { path, doc: canvas.doc, revision: canvas.revision })).ok, false)
    assert.deepEqual(readFileSync(path), bytes)
    assert.equal(host.sessions.get('active').roots.size, 0)
    console.log('PASS 切换后旧会话授权失效，旧目录不再写入')
  } finally { host.dispose() }
} finally { rmSync(root, { recursive: true, force: true, maxRetries: 6 }) }
