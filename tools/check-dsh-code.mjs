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
  assert.equal(applied.codePreview.status, 'passed', JSON.stringify(applied.codePreview))
  assert.deepEqual(applied.codePreview.frames.map((v) => v.frame), [0, 14, 29])
  const current = await preview({ review: true })
  assert.equal(pilot.frames[0].sha256, current.frames[0].sha256)
  const lines = await edit({ action: 'query', select: 'code', ids: [sourceId] })
  assert.equal(lines.items.map((item) => item.text).join('\n'), source)
  assert.equal(lines.graphic.controls[0].name, 'ink')
  const bad = { op: 'update_code_scene', sourceId, source: 'throw new Error("diagnostic")' }
  await assert.rejects(preview({ baseRevision: applied.revision, operations: [bad], frames: [15] }), /diagnostic/)
  const rejected = await edit({ action: 'apply', baseRevision: applied.revision, operations: [bad] })
  assert.equal(rejected.success, false)
  assert.equal(rejected.retry.baseRevision, applied.revision)
  assert.equal(rejected.codePreview.issue.sourceId, sourceId, JSON.stringify(rejected))
  assert.equal(rejected.codePreview.issue.line, 1, JSON.stringify(rejected))
  assert.equal((await f.read()).revision, applied.revision)
  const fixed = await edit({ action: 'apply', baseRevision: applied.revision,
    operations: [{ ...bad, source: 'require("./paint")(api)', modules: { paint: '\nthrow Error("bad brush")' } }],
    codeRepairs: [{ sourceId, file: 'module.paint', source: 'module.exports=({ctx,props,width,height,progress})=>{\n' +
      source.replace('.4)', '.76)') + '\n}' }] })
  assert.equal(fixed.success, true, JSON.stringify(fixed))
  assert.equal(fixed.codePreview.attempts[0].file, 'module.paint')
  assert.equal(fixed.codePreview.attempts[0].line, 2)
  const brush = await edit({ action: 'query', query: { select: 'code', ids: [sourceId], file: 'module.paint' } })
  assert.match(brush.items[2].text, /\.76/)
  const changed = await preview({ review: true })
  assert.notEqual(changed.frames[0].sha256, current.frames[0].sha256)
  assert.equal(changed.frames[1].sha256, current.frames[1].sha256)
  const undo = await edit({ action: 'undo', baseRevision: fixed.revision })
  assert.equal(undo.revision, applied.revision)
  const redo = await edit({ action: 'redo', baseRevision: undo.revision })
  assert.equal(redo.revision, fixed.revision)
  const fenced = await edit({ action: 'apply', baseRevision: redo.revision,
    operations: [{ ...bad, source: '\x60\x60\x60js\n' + source + '\n\x60\x60\x60' }] })
  assert.equal(fenced.codePreview.status, 'passed', JSON.stringify(fenced))
  assert.equal(fenced.codePreview.attempts[0].kind, 'unwrap')
  assert.equal((await edit({ action: 'query', select: 'code', ids: [sourceId] })).items.map((v) => v.text).join('\n'), source)
  const color = 'void main(){outColor=texture(input_card,uv).bgra;}'
  const graded = await edit({ action: 'apply', baseRevision: fenced.revision, operations: [{
    op: 'create_code_scene', runtime: 'shader', sourceId: 'grade', clipId: 'lens', durationFrames: 30,
    inputs: { card: { type: 'layer', clipId: 'live-code' } },
    passes: [{ name: 'swap', source: 'void main(){\noutColor=texture(pass_swap,uv);}' }],
    source: 'void main(){outColor=texture(pass_swap,uv);}',
  }], codeRepairs: [{ sourceId: 'grade', file: 'pass.swap', source: color }] })
  assert.equal(graded.success, true, JSON.stringify(graded))
  assert.equal(graded.codePreview.attempts[0].file, 'pass.swap')
  assert.equal(graded.codePreview.attempts[0].line, 2)
  const pass = await edit({ action: 'query', query: { select: 'code', ids: ['grade'], file: 'pass.swap' } })
  assert.equal(pass.items[0].text, color)
  console.log('PASS DSH code draft, compare, scoped diagnostics, source read, edit, undo and redo', {
    firstFrame: current.frames[0].sha256, revised: changed.frames[0].sha256, unrelated: changed.frames[1].sha256,
  })
} finally { await f.close() }
