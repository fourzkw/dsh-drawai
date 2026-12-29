// Exercise the shipped DSH save route and tool on an ordinary local workspace.
// Even a matching Windows error must not activate WSL recovery on this path.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { apply } from '../lib/index.js'
import { contentHash } from '../lib/mxfile.js'
import { projectHost } from './project-test-host.mjs'

mkdirSync('.tmp', { recursive: true })
const base = mkdtempSync(resolve('.tmp', 'wsl-host-'))
const calls = []
let failure
const host = projectHost(base, {
  entry(ctx, config) {
    const fs = Object.freeze({ ...ctx.fs,
      async writeText(target, text, expected, signal, policy) {
        calls.push({ path: ctx.fs.processPath(target), mode: policy?.mode })
        if (failure) throw failure
        return ctx.fs.writeText(target, text, expected, signal, policy)
      },
    })
    return apply({ ...ctx, fs }, config)
  },
})
try {
  const session = host.connect('s')
  const path = 'diagram.drawai'
  const file = join(session.header.cwd, path)
  const read = () => readFileSync(file, 'utf8')
  const create = name => host.post('s', 'create', { name })
  const created = await create(path)
  assert.ok(created.payload.ok, created.payload.error)
  assert.equal(created.payload.revision, contentHash(read()))
  const { doc, revision } = (await host.post('s', 'read', { path })).payload
  doc.nodes.push({ id: 'n', label: '保存', x: 10, y: 20, w: 120, h: 40, style: '' })
  const save = fields => host.post('s', undefined, { path, doc, revision, ...fields })
  const saved = await save()
  assert.ok(saved.payload.ok, saved.payload.error)
  const original = read()
  const current = saved.payload.revision
  assert.equal(current, contentHash(original))
  assert.notEqual(current, revision)
  assert.deepEqual(calls, Array(2).fill({ path: file, mode: 'workspace-write' }))
  console.log('PASS local create and save each use the host writer once with the session policy')

  doc.nodes[0].label = '未保存'
  const stale = await save()
  assert.equal(stale.status, 409)
  assert.equal(stale.payload.currentRevision, current)
  assert.equal((await create(path)).payload.exists, true)
  assert.equal((await save({ createOnly: true })).status, 409)
  assert.equal((await save({ path: '../escape.drawai' })).status, 403)
  session.mode = 'read-only'
  assert.equal((await save({ revision: current })).payload.ok, false)
  assert.equal((await create('blocked.drawai')).payload.ok, false)
  assert.equal(calls.length, 2)
  assert.equal(read(), original)
  assert.ok(!existsSync(join(base, 'escape.drawai')))
  assert.ok(!existsSync(join(session.header.cwd, 'blocked.drawai')))
  console.log('PASS stale revisions, existing destinations, escapes and read-only sessions block writes')

  const acl = 'GetFileSecurityW EIO (Win32 1)'
  for (const mode of ['workspace-write', 'danger-full-access']) {
    session.mode = mode
    for (const [code, message] of [
      ['FS_SANDBOX_DENIED', 'FS_SANDBOX_DENIED'],
      ['EIO', 'EIO while writing'],
      ['FS_IO_ERROR', 'cannot write "' + file + '": ' + acl],
    ]) {
      failure = Object.assign(new Error(message), { code })
      const before = calls.length
      const result = await save({ revision: current })
      assert.equal(result.payload.ok, false)
      assert.ok(result.payload.error.includes(message), result.payload.error)
      assert.equal((await create('blocked.drawai')).payload.ok, false)
      await assert.rejects(host.tool('s', 'diagram_apply', { path, ops: [{ op: 'addNode', label: 'AI' }] }),
        error => error.message.includes(message))
      assert.deepEqual(calls.slice(before).map(call => call.mode), [mode, mode, mode])
      assert.equal(read(), original)
      assert.ok(!existsSync(join(session.header.cwd, 'blocked.drawai')))
    }
  }
  console.log('PASS host denials, ordinary I/O and non-WSL ACL errors never write through to local files')
} finally {
  host.dispose()
  rmSync(base, { recursive: true, force: true, maxRetries: 8 })
}
