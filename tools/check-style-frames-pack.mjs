import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { createTarGz, sha256 } from './lib/ustar.mjs'

// 参考帧素材包：lock 与 Release 地址的对应关系、安装位置必须是集合子目录、
// 指定目录或用户自己放的集合都不许被覆盖。全程离线（这三条路径都在下载前就返回）。
const testParent = resolve('.tmp')
mkdirSync(testParent, { recursive: true })
const root = mkdtempSync(join(testParent, 'drawai-frames-pack-'))
const saved = {
  frames: process.env.DRAWAI_STYLE_FRAMES_DIR,
  refs: process.env.DRAWAI_STYLE_REFERENCE_DIR,
  url: process.env.DRAWAI_STYLE_FRAMES_URL,
  demo: process.env.DRAWAI_DEMO_ASSETS_DIR,
}
const framesRoot = join(root, 'frames')
process.env.DRAWAI_STYLE_FRAMES_DIR = framesRoot
delete process.env.DRAWAI_STYLE_REFERENCE_DIR

try {
  const lockPath = resolve('lib/motion/style-frames-lock.js')
  assert.ok(existsSync(lockPath), '构建产物缺少 lib/motion/style-frames-lock.js，先跑 node tools/build.mjs')
  const load = (file) => import(pathToFileURL(resolve('lib/motion', file)).href)
  const { STYLE_FRAMES_LOCK } = await load('style-frames-lock.js')
  const pack = await load('asset-pack.js')

  // lock 描述的就是一个可定位的 Release 资源。
  assert.match(STYLE_FRAMES_LOCK.version, /^[a-z0-9][a-z0-9_-]*$/i)
  assert.equal(STYLE_FRAMES_LOCK.collection, 'collection-' + STYLE_FRAMES_LOCK.version)
  assert.equal(STYLE_FRAMES_LOCK.file, 'drawai-style-frames-' + STYLE_FRAMES_LOCK.version + '.tar.gz')
  assert.ok(Number.isInteger(STYLE_FRAMES_LOCK.bytes) && STYLE_FRAMES_LOCK.bytes > 1048576, 'lock 里要有包体大小')
  assert.match(STYLE_FRAMES_LOCK.sha256, /^[0-9a-f]{64}$/)
  assert.ok(STYLE_FRAMES_LOCK.files > 100, 'lock 里要有文件数')
  assert.equal(pack.STYLE_FRAMES_TAG, 'style-frames-' + STYLE_FRAMES_LOCK.version)
  assert.equal(pack.STYLE_FRAMES_URL,
    'https://github.com/fourzkw/dsh-drawai/releases/download/' + pack.STYLE_FRAMES_TAG + '/' + STYLE_FRAMES_LOCK.file)

  // 装进集合子目录，而不是父目录：installPack 会先 rmSync 再改名，装到父目录会
  // 连用户自己放的其他 collection-* 一起删掉。
  const dir = pack.styleFramesDir()
  assert.equal(basename(dir), STYLE_FRAMES_LOCK.collection)
  assert.equal(resolve(dirname(dir)), resolve(framesRoot))
  assert.equal(pack.styleFramesParent(), framesRoot)

  let state = pack.styleFramesState()
  assert.equal(state.ready, false, '空目录下不该报告参考帧就绪')
  assert.equal(state.dir, dir)
  assert.equal(state.url, pack.STYLE_FRAMES_URL)
  assert.equal(state.page, pack.STYLE_FRAMES_PAGE)
  const summary = pack.styleFramesSummary()
  assert.equal(summary.ready, false)
  assert.equal(summary.collection, STYLE_FRAMES_LOCK.collection)

  // 用户自己准备了一份 collection-*：直接用，不下载、不覆盖。
  const manual = join(framesRoot, 'collection-20250101')
  mkdirSync(manual, { recursive: true })
  writeFileSync(join(manual, 'index.json'), '{"styles":[]}\n')
  state = pack.styleFramesState()
  assert.equal(state.ready, true)
  assert.equal(resolve(state.root).toLowerCase(), resolve(manual).toLowerCase())
  assert.equal(state.source, 'local')
  const existing = await pack.ensureStyleFrames()
  assert.equal(existing.downloaded, false)
  assert.equal(resolve(existing.root).toLowerCase(), resolve(manual).toLowerCase())

  // 指定了目录就只认那个目录：缺失时报错，不偷偷往默认位置下载。
  process.env.DRAWAI_STYLE_REFERENCE_DIR = join(root, 'mine')
  state = pack.styleFramesState()
  assert.equal(state.ready, false)
  assert.equal(state.envOverride, true)
  await assert.rejects(pack.ensureStyleFrames(), /DRAWAI_STYLE_REFERENCE_DIR/)
  await assert.rejects(pack.requireStyleFrames(), /DRAWAI_STYLE_REFERENCE_DIR/)
  delete process.env.DRAWAI_STYLE_REFERENCE_DIR

  // 目标位置有同名目录、但不是素材包装出来的：拒绝覆盖（会删掉用户自己整理的那份）。
  rmSync(manual, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'README.md'), '我自己的参考帧\n')
  state = pack.styleFramesState()
  assert.equal(state.ready, false, '没有 index.json 的同名目录不该算就绪')
  await assert.rejects(pack.ensureStyleFrames(), /不是素材包安装/)
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /我自己的参考帧/, '拒绝安装时不能动已有文件')

  // 本地安装：给 file 就完全不联网，大小 / sha256 / manifest 逐文件校验与下载路径一致。
  // 覆盖率依赖 dist 里的真实包；没有包时只验证「找不到文件 / 格式不对」这两条提前返回。
  rmSync(dir, { recursive: true, force: true })
  const archive = resolve('dist', STYLE_FRAMES_LOCK.file)
  if (existsSync(archive)) {
    const installed = await pack.installStyleFramesFromFile(archive)
    assert.equal(installed.source, 'file')
    assert.equal(installed.downloaded, false)
    assert.equal(installed.files, STYLE_FRAMES_LOCK.files)
    state = pack.styleFramesState()
    assert.equal(state.ready, true, '装了本地包之后应当就绪')
    assert.equal(state.source, 'file', '本地安装要能和自动下载区分开')
    assert.equal(state.collection, STYLE_FRAMES_LOCK.collection)
    assert.ok(existsSync(join(pack.styleFramesDir(), 'manifest.json')), '装好的集合要留下 manifest，方便再校验')

    // 同一个集合以目录形态再装一次：目标是自己装的，允许覆盖。
    const fromDir = await pack.installStyleFramesFromFile(pack.styleFramesDir())
    assert.equal(fromDir.files, STYLE_FRAMES_LOCK.files)
    assert.equal(fromDir.source, 'file')

    // 大小 / 哈希对不上就拒收，且不能把已装好的那份弄坏。
    const bad = join(root, 'bad.tar.gz')
    const bytes = readFileSync(archive)
    const corrupted = Buffer.from(bytes)
    corrupted[corrupted.length - 1] ^= 0xff
    writeFileSync(bad, corrupted)
    await assert.rejects(pack.installStyleFramesFromFile(bad), /sha256|大小不对/)
    assert.equal(pack.styleFramesState().ready, true, '拒收坏包时不能动已装好的集合')
  } else {
    assert.ok(true, 'dist 里还没有 ' + STYLE_FRAMES_LOCK.file + '，跳过本地包安装的端到端校验')
  }

  // 提前返回的两条：路径不存在、扩展名不对。都不联网、不动目标目录。
  await assert.rejects(pack.installStyleFramesFromFile(join(root, 'nope.tar.gz')), /找不到这个素材包/)
  const zip = join(root, 'pack.zip')
  writeFileSync(zip, 'x')
  await assert.rejects(pack.installStyleFramesFromFile(zip), /只认 \.tar\.gz/)
  const emptyDir = join(root, 'extracted')
  mkdirSync(emptyDir, { recursive: true })
  writeFileSync(join(emptyDir, 'index.json'), '{"styles":[]}\n')
  await assert.rejects(pack.installStyleFramesFromFile(emptyDir), /没有 manifest\.json/)

  // dist 里如果已经打好了包，它必须和 lock 一致（否则就是发了包却忘了重新打包）。
  if (existsSync(archive)) {
    assert.equal(statSync(archive).size, STYLE_FRAMES_LOCK.bytes, 'dist 里的参考帧包与 lock 大小不一致，重新打包')
    const digest = createHash('sha256').update(readFileSync(archive)).digest('hex')
    assert.equal(digest, STYLE_FRAMES_LOCK.sha256, 'dist 里的参考帧包与 lock 的 sha256 不一致，重新打包')
    console.log('参考帧素材包：lock、Release 地址、安装位置与拒绝覆盖通过（dist 包体 sha256 一致）')
  } else {
    console.log('参考帧素材包：lock、Release 地址、安装位置与拒绝覆盖通过（dist 里还没有 ' + STYLE_FRAMES_LOCK.file + '，跳过包体校验）')
  }

  // 用小包稳定覆盖流式安装，清单前后都有文件，并包含跨解压块的长路径文件和空文件。
  const entries = [
    { path: `${'a'.repeat(80)}/${'frame'.repeat(8)}.png`, buf: Buffer.alloc(256 * 1024 + 13, 0x7f) },
    { path: 'index.json', buf: Buffer.from('{"styles":[]}\n') },
    { path: 'z-empty', buf: Buffer.alloc(0) },
    // 两级目录前缀：ustar 的 prefix 字段必须按原顺序拼，反着拼读回来就是另一个路径。
    { path: `${'b'.repeat(70)}/${'c'.repeat(60)}/${'d'.repeat(40)}.png`, buf: Buffer.from('两级 prefix') },
  ]
  const manifest = {
    path: 'manifest.json',
    buf: Buffer.from(JSON.stringify({ files: entries.map(({ path, buf }) => ({ path, sha256: sha256(buf) })) })),
  }
  const fixture = resolve(root, 'fixture.tar.gz')
  const originalLock = { bytes: STYLE_FRAMES_LOCK.bytes, sha256: STYLE_FRAMES_LOCK.sha256 }
  const installFixture = (gz) => {
    Object.assign(STYLE_FRAMES_LOCK, { bytes: gz.length, sha256: sha256(gz) })
    writeFileSync(fixture, gz)
    return pack.installStyleFramesFromFile(fixture)
  }
  try {
    const { gz } = createTarGz([...entries, manifest])
    const installed = await installFixture(gz)
    assert.equal(installed.files, entries.length)
    for (const { path, buf } of [...entries, manifest]) {
      assert.deepEqual(readFileSync(join(dir, path)), buf)
    }
    const ready = join(dir, '.ready.json')
    const before = readFileSync(ready, 'utf8')
    const badGzip = Buffer.from(gz)
    badGzip[badGzip.length - 8] ^= 1
    const failures = [
      [createTarGz([...entries.slice(1), manifest]).gz, /素材包缺少文件/],
      [createTarGz([{ ...entries[0], buf: Buffer.from('wrong') }, ...entries.slice(1), manifest]).gz, /素材包内容损坏/],
      [gzipSync(gunzipSync(gz).subarray(0, 1024)), /tar 数据被截断/],
      [badGzip, (error) => error.cause?.code === 'Z_DATA_ERROR'],
    ]
    for (const [bad, expected] of failures) {
      await assert.rejects(installFixture(bad), expected)
      assert.equal(readFileSync(ready, 'utf8'), before, '安装失败时保留之前的成品')
      assert.ok(readdirSync(framesRoot).every((name) => !name.startsWith(basename(dir) + '.tmp-')), '安装失败后清理临时目录')
    }
    console.log('流式解包：长路径、大文件、空文件、清单核对、截断和 gzip 校验通过')
  } finally {
    Object.assign(STYLE_FRAMES_LOCK, originalLock)
  }

  // ── 回归：装完必须是一份**能用**的集合（index.json 必须在里面）──────────────
  //
  // manifest 没列 index.json 时，旧实现只复制清单里的文件，装完报成功却用不了
  // （styleReferenceRoot 只认带 index.json 的集合）。
  const mkPack = (name) => {
    const entries = [
      { path: name, buf: Buffer.from(name) },
      { path: 'index.json', buf: Buffer.from('{"styles":[]}\n') },
    ]
    const manifest = {
      path: 'manifest.json',
      buf: Buffer.from(JSON.stringify({ files: entries.map(({ path, buf }) => ({ path, sha256: sha256(buf) })) })),
    }
    return createTarGz([...entries, manifest]).gz
  }
  const sourceDir = join(root, 'collection-src')
  mkdirSync(sourceDir, { recursive: true })
  writeFileSync(join(sourceDir, 'index.json'), '{"styles":[]}\n')
  writeFileSync(join(sourceDir, 'frame.png'), 'frame')
  writeFileSync(join(sourceDir, 'manifest.json'), JSON.stringify({
    files: [{ path: 'frame.png', sha256: sha256(Buffer.from('frame')) }],
  }))
  const fromLooseDir = await pack.installStyleFramesFromFile(sourceDir)
  assert.equal(fromLooseDir.files, 1)
  assert.ok(existsSync(join(dir, 'index.json')), 'manifest 没列 index.json 也必须装进去')
  assert.equal(pack.styleFramesState().ready, true, '装完的集合必须真的能用')

  const withoutIndex = createTarGz([
    { path: 'frame.png', buf: Buffer.from('frame') },
    { path: 'manifest.json', buf: Buffer.from(JSON.stringify({ files: [{ path: 'frame.png', sha256: sha256(Buffer.from('frame')) }] })) },
  ]).gz
  const noIndexFile = join(root, 'no-index.tar.gz')
  writeFileSync(noIndexFile, withoutIndex)
  Object.assign(STYLE_FRAMES_LOCK, { bytes: withoutIndex.length, sha256: sha256(withoutIndex) })
  try {
    await assert.rejects(pack.installStyleFramesFromFile(noIndexFile), /index\.json/)
    assert.equal(pack.styleFramesState().ready, true, '拒收缺 index.json 的包时不能动已装好的集合')
  } finally {
    Object.assign(STYLE_FRAMES_LOCK, originalLock)
  }

  // ── 回归：换目录失败（被占用 / 无权限）不能把新旧两份一起丢掉 ──────────────
  //
  // 旧实现先 rmSync 再 rename，最后一次 rename 报 EPERM 就什么都不剩。
  const stage = dir + '.staging'
  const goodGz = mkPack('kept.png')
  const goodFile = join(root, 'good.tar.gz')
  const installGood = () => {
    Object.assign(STYLE_FRAMES_LOCK, { bytes: goodGz.length, sha256: sha256(goodGz) })
    writeFileSync(goodFile, goodGz)
    return pack.installStyleFramesFromFile(goodFile)
  }
  const readyBefore = readFileSync(join(dir, '.ready.json'), 'utf8')
  const realRename = fs.renameSync
  fs.renameSync = (from, to) => {
    if (String(from) === stage && String(to) === dir) {
      const error = new Error('EPERM: operation not permitted, rename')
      error.code = 'EPERM'
      throw error
    }
    return realRename(from, to)
  }
  syncBuiltinESMExports()
  try {
    await assert.rejects(installGood(), /安装失败|EPERM/)
  } finally {
    fs.renameSync = realRename
    syncBuiltinESMExports()
  }
  assert.equal(readFileSync(join(dir, '.ready.json'), 'utf8'), readyBefore, '换目录失败时旧缓存必须原样还在')
  assert.ok(existsSync(join(dir, 'index.json')), '旧缓存的内容不能被清掉')
  assert.ok(existsSync(join(stage, '.ready.json')), '只差换目录的失败要留下已校验的 staging')
  assert.ok(
    readdirSync(framesRoot).every((name) => !name.startsWith(basename(dir) + '.previous-')),
    '旧缓存必须放回原位，不能留在备份名上',
  )

  // 重试：staging 已经逐文件校验过，直接换上，不再解包。
  let opened = 0
  const realOpen = fsp.open
  fsp.open = (...args) => { opened += 1; return realOpen(...args) }
  syncBuiltinESMExports()
  try {
    const retried = await installGood()
    assert.equal(retried.files, 2)
    assert.equal(opened, 0, 'staging 已校验过，重试不该重新解包')
    assert.ok(existsSync(join(dir, 'kept.png')), '重试装上的是新包')
    assert.ok(!existsSync(stage), '装成功后 staging 要清掉')
  } finally {
    fsp.open = realOpen
    syncBuiltinESMExports()
  }

  // 新缓存已经换上去之后，旧缓存删不掉（被占用）不能把一次成功的安装报成失败。
  const realRm = fs.rmSync
  fs.rmSync = (target, options) => {
    if (String(target).includes('.previous-')) {
      const error = new Error('EPERM: operation not permitted, rm')
      error.code = 'EPERM'
      throw error
    }
    return realRm(target, options)
  }
  syncBuiltinESMExports()
  try {
    const kept = await installGood()
    assert.equal(kept.files, 2, '旧缓存删不掉时安装仍然算成功')
    assert.ok(existsSync(join(dir, 'kept.png')), '新缓存已经在位')
  } finally {
    fs.rmSync = realRm
    syncBuiltinESMExports()
  }

  // 同一个目录的两个安装必须串行：固定名字的 staging 同时被两个解包写，必然互相踩。
  const second = join(root, 'good-2.tar.gz')
  writeFileSync(second, goodGz)
  const parallel = await Promise.all([installGood(), pack.installStyleFramesFromFile(second)])
  assert.equal(parallel.length, 2)
  assert.ok(parallel.every((item) => item.files === 2), '两个并发安装都要成功')
  assert.ok(existsSync(join(dir, 'kept.png')) && existsSync(join(dir, 'index.json')), '并发安装后目录内容完整')
  assert.ok(
    readdirSync(framesRoot).every((name) => !/\.(staging|lock|previous-)/.test(name) && !name.endsWith('.download.tar.gz')),
    '装完不能留下 staging / 锁 / 备份 / 下载包',
  )

  // ── 回归：下载写盘失败要报出来，而不是把进程带崩 ───────────────────────────
  //
  // 旧实现手写 drain/end，写盘报错没人接：一次 ENOSPC 就把整个进程掀掉。
  const demoDir = join(root, 'demo-cache')
  process.env.DRAWAI_DEMO_ASSETS_DIR = demoDir
  const { DEMO_ASSETS_LOCK } = await load('demo-assets-lock.js')
  const originalDemo = { bytes: DEMO_ASSETS_LOCK.bytes, sha256: DEMO_ASSETS_LOCK.sha256 }
  const demoGz = mkPack('demo.txt')
  Object.assign(DEMO_ASSETS_LOCK, { bytes: demoGz.length, sha256: sha256(demoGz) })
  const realFetch = globalThis.fetch
  const realWriteStream = fs.createWriteStream
  globalThis.fetch = async () => new Response(demoGz, {
    status: 200, headers: { 'content-length': String(demoGz.length) },
  })
  fs.createWriteStream = () => {
    const stream = new PassThrough()
    process.nextTick(() => {
      const error = new Error('ENOSPC: no space left on device')
      error.code = 'ENOSPC'
      stream.emit('error', error)
    })
    return stream
  }
  syncBuiltinESMExports()
  try {
    await assert.rejects(pack.ensureDemoAssets({ force: true }), (error) => {
      assert.equal(error.code, 'io', '写盘失败要报成本地 I/O 错误，而不是"连不上 GitHub"')
      assert.match(error.message, /写入本地文件失败/)
      return true
    })
    assert.ok(!existsSync(demoDir + '.download.tar.gz'), '没下完的包不留着')
  } finally {
    fs.createWriteStream = realWriteStream
    syncBuiltinESMExports()
  }

  // 换目录被占用：拒收，但已经核对过的包与 staging 都留着；重试不再联网。
  fs.renameSync = (from, to) => {
    if (String(to) === demoDir) {
      const error = new Error('EPERM: operation not permitted, rename')
      error.code = 'EPERM'
      throw error
    }
    return realRename(from, to)
  }
  syncBuiltinESMExports()
  try {
    await assert.rejects(pack.ensureDemoAssets({ force: true }), /安装失败|EPERM/)
    assert.ok(existsSync(demoDir + '.download.tar.gz'), '已经核对过的下载包要留着，重试不必再下 200MB')
    assert.ok(existsSync(demoDir + '.staging'), '只差换目录的失败要留下 staging')
  } finally {
    fs.renameSync = realRename
    syncBuiltinESMExports()
  }
  globalThis.fetch = async () => { throw new Error('网络已断开') }
  try {
    const reused = await pack.ensureDemoAssets({ force: true })
    assert.equal(resolve(reused.root), resolve(demoDir))
    assert.equal(reused.downloaded, false, '复用已核对的包时没有重新下载')
    assert.ok(existsSync(join(demoDir, '.ready.json')), '重试装上了')
    assert.ok(!existsSync(demoDir + '.download.tar.gz'), '装成功后下载包要清掉')
  } finally {
    globalThis.fetch = realFetch
    Object.assign(DEMO_ASSETS_LOCK, originalDemo)
  }
  console.log('安装健壮性：index.json 必装、换目录失败保留旧缓存、staging 与已核对包复用、写盘失败报错通过')
} finally {
  for (const [name, value] of [
    ['DRAWAI_STYLE_FRAMES_DIR', saved.frames],
    ['DRAWAI_STYLE_REFERENCE_DIR', saved.refs],
    ['DRAWAI_STYLE_FRAMES_URL', saved.url],
    ['DRAWAI_DEMO_ASSETS_DIR', saved.demo],
  ]) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  const cleanup = relative(testParent, resolve(root))
  if (!cleanup || isAbsolute(cleanup) || cleanup.startsWith('..')) throw new Error('测试清理路径超出临时目录：' + root)
  rmSync(root, { recursive: true, force: true })
}
