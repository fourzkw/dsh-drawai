// Exercise the Windows-only branch on all CI platforms. No UNC network access.
// Host handles carry UNC paths. All native writes go to a unique local directory.
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { writeCanvasText } from '../lib/wsl-canvas.js'

const base = await fs.mkdtemp(join(tmpdir(), 'drawai-47-'))
const root = '\\\\wsl.localhost\\Ubuntu\\home\\me\\work'
const name = '多页画布.drawai'
const file = join(base, name)
const initial = '{"pages":["one","二"]}\n'
const update = '{"pages":["改动","二"]}\n'
const acl = 'GetFileSecurityW EIO (Win32 1)'
const fault = (code, message, fields) => Object.assign(new Error(message), { code, ...fields })

async function fixture(options = {}) {
  await fs.writeFile(file, initial)
  const workspaceRoot = options.root || root
  const destination = options.path || win32.join(workspaceRoot, name)
  const mode = options.mode || 'workspace-write'
  const target = { displayPath: destination, key: destination }
  const policy = { workspaceRoot, mode }
  const cause = fault('EIO', acl + ': ' + destination, {
    win32Code: 1, errno: 1, syscall: 'GetFileSecurityW', path: destination,
  })
  const error = fault('FS_IO_ERROR', 'cannot write "' + destination + '": ' + cause.message, { cause })
  const data = { writes: 0, stages: 0, allowed: true, resolved: destination, error }
  const host = Object.freeze({
    processPath: handle => handle.key,
    contains: (dir, handle) => !options.outside && handle.key.startsWith(dir.key + '\\'),
    resolve: async path => ({ key: path === workspaceRoot ? workspaceRoot : data.resolved }),
    readText: async handle => {
      assert.equal(handle.key, destination)
      return fs.readFile(file, 'utf8')
    },
    async writeText(handle, value, expected, signal, scope) {
      data.writes++
      assert.equal(handle, target)
      assert.equal(value, update)
      assert.equal(scope, data.request.policy)
      if (data.error) throw data.error
    },
  })
  function temp(path) {
    assert.equal(win32.dirname(path), win32.dirname(destination))
    assert.match(win32.basename(path), /^\.drawai-[a-f0-9-]+\.tmp$/)
    return join(base, win32.basename(path))
  }
  const io = {
    realpath: async path => options.realpath || path,
    lstat: () => options.link ? { isFile: () => false } : fs.lstat(file),
    access: (_, mode) => fs.access(file, mode),
    async open(path, flags, mode) {
      data.stages++
      assert.equal(flags, 'wx')
      const handle = await fs.open(temp(path), flags, mode)
      if (options.stage) await options.stage(data)
      if (options.failSync) handle.sync = async () => { throw new Error('disk full') }
      return handle
    },
    async rename(path, dest) {
      assert.equal(dest, destination)
      if (options.failRename) throw new Error('rename failed')
      await fs.rename(temp(path), file)
    },
    unlink: path => fs.unlink(temp(path)),
  }
  data.request = { fs: host, policy, target, original: initial, text: update, locale: options.locale,
    authorize: () => data.allowed }
  data.save = () => writeCanvasText(data.request, { platform: options.platform || 'win32', io })
  return data
}
async function intact(content = initial) {
  assert.equal(await fs.readFile(file, 'utf8'), content)
  assert.deepEqual(await fs.readdir(base), [name])
}
try {
  for (const [dir, mode] of [
    [root, 'workspace-write'], [root.replace('.localhost', '$'), 'danger-full-access'],
    ['\\\\?\\UNC\\' + root.slice(2), 'workspace-write'],
  ]) {
    const d = await fixture({ root: dir, mode })
    if (mode === 'danger-full-access') d.error = new Error('cannot write "' + d.request.target.key + '": ' + acl)
    await d.save()
    assert.equal(d.writes, 1)
    assert.equal(d.stages, 1)
    await intact(update)
  }
  console.log('PASS WSL localhost and $ shares, wrapped and text-only ACL errors, Unicode and multi-page content')

  const normal = await fixture()
  normal.error = null
  await normal.save()
  assert.equal(normal.writes, 1)
  assert.equal(normal.stages, 0)
  const readOnly = await fixture({ mode: 'read-only' })
  await assert.rejects(readOnly.save(), /只读/)
  assert.equal(readOnly.writes, 0)

  for (const opts of [
    { platform: 'linux' }, { root: 'C:\\Work' }, { root: '\\\\server\\share' },
    { root: '\\\\wsl.localhost.example\\Ubuntu' }, { root: '\\\\wsl$other\\Ubuntu' },
    { path: root + '2\\x.drawai' }, { path: root + '\\..\\x.drawai' },
    { path: root.replace('work', 'WORK') + '\\x.drawai' }, { path: root + '\\x.txt' },
    { path: root + '\\a:stream.drawai' }, { outside: true }, { link: true },
    { realpath: root + '2\\x.drawai' }, { mode: 'unknown' },
  ]) {
    const d = await fixture(opts)
    await assert.rejects(d.save(), error => error === d.error)
    assert.equal(d.stages, 0)
    await intact()
  }
  for (const error of [
    fault('FS_SANDBOX_DENIED', acl), fault('FS_PERMISSION_DENIED', acl), fault('EIO', 'ordinary EIO'),
    fault('EIO', 'GetFileSecurityW EIO (Win32 5)'), fault('EACCES', acl),
    fault('FS_IO_ERROR', acl, { cause: fault('EPERM', acl) }),
    fault('FS_IO_ERROR', 'FS_SANDBOX_DENIED: ' + acl),
    fault('EIO', acl, { syscall: 'ReplaceFileW' }), fault('EIO', acl, { path: 'D:\\elsewhere' }),
    fault('FS_IO_ERROR', 'ENOTSUP: link'), fault('ABORT_ERR', acl),
  ]) {
    const d = await fixture()
    d.error = error
    await assert.rejects(d.save(), result => result === error)
    assert.equal(d.stages, 0)
  }
  for (const patch of [{ original: undefined }, { policy: undefined }, { authorize: () => false }]) {
    const d = await fixture()
    Object.assign(d.request, patch)
    await assert.rejects(d.save(), result => result === d.error)
    assert.equal(d.stages, 0)
  }
  console.log('PASS no fallback on create, denied/unknown policy, ordinary I/O, other filesystems or escaped targets')

  const stale = await fixture()
  await fs.writeFile(file, 'already changed')
  await assert.rejects(stale.save(), { code: 'DRAWAI_STALE_CANVAS', current: 'already changed' })
  assert.equal(stale.stages, 0)
  await intact('already changed')
  const conflicting = await fixture({ stage: () => fs.writeFile(file, 'other writer') })
  await assert.rejects(conflicting.save(), { code: 'DRAWAI_STALE_CANVAS', current: 'other writer' })
  await intact('other writer')
  for (const stage of [
    d => { d.allowed = false }, d => { d.resolved = root + '\\another.drawai' },
    d => { d.request.policy.mode = 'read-only' }, d => { d.request.policy.workspaceRoot = 'C:\\New' },
  ]) {
    const d = await fixture({ stage })
    await assert.rejects(d.save(), result => result === d.error)
    await intact()
  }
  const sync = await fixture({ failSync: true, locale: 'en' })
  await assert.rejects(sync.save(), /Could not save this WSL canvas.*disk full/)
  await intact()
  const publish = await fixture({ failRename: true })
  await assert.rejects(publish.save(), /WSL 画布保存失败.*rename failed/)
  await intact()
  console.log('PASS conflict, revocation, path change, flush and rename failures preserve the current file and clean up')
} finally {
  await fs.rm(base, { recursive: true, force: true })
}
