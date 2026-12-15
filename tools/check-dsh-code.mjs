import assert from 'node:assert/strict'
import { agentFixture } from './check-agent-bridge.mjs'

const f = await agentFixture()
try {
  const run = async (name, options) => {
    const response = await f.host.tool('dsh', name, { path: f.path, ...options })
    return JSON.parse(response.details)
  }
  const preview = (opts) => run('motion_preview', { frames: [15, 90], ...opts })
  const edit = (opts) => run('motion_edit', opts)
  const sourceId = 'panel'
  const source = 'ctx.fillStyle = props.ink\nctx.fillRect(0,0,width*(0.25+progress*.5),height*.4)'
  const create = { op: 'create_code_scene', sourceId, clipId: 'live-code', source, runtime: 'canvas',
    startFrame: 0, durationFrames: 30, controls: [{ name: 'ink', type: 'color', default: '#f19409' }] }
  const pilot = await preview({ baseRevision: f.revision, operations: [create], compare: true })
  assert.notEqual(pilot.frames[0].sha256, pilot.frames[0].beforeSha256)
  assert.equal(pilot.frames[1].sha256, pilot.frames[1].beforeSha256)
  assert.equal((await f.read()).revision, f.revision)
  const applied = await edit({ action: 'apply', baseRevision: f.revision, operations: [create] })
  const current = await preview({ review: true })
  assert.equal(pilot.frames[0].sha256, current.frames[0].sha256)
  const lines = await edit({ action: 'query', select: 'code', ids: [sourceId] })
  assert.equal(lines.items.map((item) => item.text).join('\n'), source)
  assert.equal(lines.graphic.controls[0].name, 'ink')
  const bad = { op: 'update_code_scene', sourceId, source: 'throw new Error("diagnostic")' }
  await assert.rejects(preview({ baseRevision: applied.revision, operations: [bad], frames: [15] }), /diagnostic/)
  assert.equal((await f.read()).revision, applied.revision)
  const fixed = await edit({ action: 'apply', baseRevision: applied.revision,
    operations: [{ ...bad, source: source.replace('.4)', '.76)') }] })
  const changed = await preview({ review: true })
  assert.notEqual(changed.frames[0].sha256, current.frames[0].sha256)
  assert.equal(changed.frames[1].sha256, current.frames[1].sha256)
  const undo = await edit({ action: 'undo', baseRevision: fixed.revision })
  assert.equal(undo.revision, applied.revision)
  const redo = await edit({ action: 'redo', baseRevision: undo.revision })
  assert.equal(redo.revision, fixed.revision)
  console.log('PASS DSH code draft, compare, scoped diagnostics, source read, edit, undo and redo', {
    firstFrame: current.frames[0].sha256, revised: changed.frames[0].sha256, unrelated: changed.frames[1].sha256,
  })
} finally { await f.close() }
