import assert from 'node:assert/strict'
import { motionNodeData } from '../src/motion-core.js'
import { mkdtempSync, existsSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { drawaiT } from '../src/i18n.js'
import { composeClientBody } from './build.mjs'
import { svgMarkupFromStyle } from '../src/style-kernel.js'
import * as plugin from '../lib/index.js'

let videoElement, inputElement, revoked = 0, decodeError = false
class FakeVideo extends EventTarget {
  videoWidth = 1920; videoHeight = 1080; duration = 5
  load() { if (this.src) this.dispatchEvent(new Event(decodeError ? 'error' : 'loadeddata')) }
  pause() {}
  removeAttribute() { this.src = '' }
}
class FakeFileReader {
  readAsDataURL(blob) { blob.arrayBuffer().then((bytes) => { if (!this.aborted) { this.result = 'data:application/octet-stream;base64,' + Buffer.from(bytes).toString('base64'); this.onload() } }) }
  abort() { this.aborted = true; this.onabort?.() }
}
const document = { body: { appendChild() {} }, createElement(type) {
  if (type === 'video') return (videoElement = new FakeVideo())
  if (type === 'input') return (inputElement = { style: {}, click() {}, remove() {} })
  return { getContext() { return { drawImage() {} } }, toDataURL() { return 'data:image/png;base64,AA==' } }
} }
const React = { Component: class {} }
const mod = { exports: {} }
new Function('module', 'exports', 'require', 'document', 'URL', 'FileReader', composeClientBody())(
  mod, mod.exports, () => React, document, { createObjectURL() { return 'blob:test' }, revokeObjectURL() { revoked++ } }, FakeFileReader)
const { mediaFilesFromDataTransfer, hasMediaFileDrag, videoFileExtension, readVideoFile, uploadVideoFile, applyImportedVideoToDoc } = mod.exports.__routeInternals
const mp4 = { name: 'clip.MP4', type: '', size: 10 }, webm = { name: 'clip', type: 'video/webm', size: 10 }, image = { type: 'image/png' }
assert.equal(videoFileExtension(mp4), 'mp4')
assert.equal(videoFileExtension(webm), 'webm')
assert.equal(videoFileExtension({ name: 'x.txt', type: 'text/plain' }), null)
assert.deepEqual(mediaFilesFromDataTransfer({ files: [mp4, image, mp4] }), [mp4, image])
assert.deepEqual(mediaFilesFromDataTransfer({ items: [{ kind: 'file', getAsFile() { return webm } }] }), [webm])
assert.ok(hasMediaFileDrag({ types: ['Files'], items: [{ kind: 'file', getAsFile() { return null } }] }), 'protected drag data must still allow drop')
assert.equal(hasMediaFileDrag({ types: ['text/plain'] }), false)
const metadata = await readVideoFile(mp4, new AbortController().signal)
assert.equal(metadata.w, 1920)
assert.match(metadata.poster, /<image/)
assert.equal(revoked, 1)
decodeError = true
await assert.rejects(readVideoFile(mp4, new AbortController().signal), /解码失败/)
assert.equal(revoked, 2, 'decode failure releases URL')
decodeError = false
assert.equal((await readVideoFile({ ...mp4, size: 54 * 1024 * 1024 }, new AbortController().signal)).w, 1920, 'large video passes metadata validation')

const clientSource = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
const pendingVideoRef = { current: null }, videoImportsRef = { current: new Set() }, placement = [], imported = []
let note
const env = { drawaiT, hasPath: true, activeLayerLocked: () => false, videoImportsRef, pendingVideoRef, document,
  videoFileExtension,
  insertVideoFiles(files, x, y, targetId) { imported.push({ files, x, y, targetId }) },
  setSaveNote(value) { note = value }, setPlaceEdgeKind() {}, setSelectedIds() {}, setPlaceTool(value) { placement.push(value) }, setMenu() {} }
const pickerSource = clientSource.slice(clientSource.indexOf('  function openVideoFilePicker('), clientSource.indexOf('  async function insertVideoFiles'))
const picker = new Function(...Object.keys(env), pickerSource + '\nreturn openVideoFilePicker')(...Object.values(env))
picker()
assert.equal(placement.length, 0, 'opening picker creates no placement or node')
inputElement.oncancel()
assert.equal(pendingVideoRef.current, null)
picker(); inputElement.files = [mp4]; inputElement.onchange()
assert.equal(pendingVideoRef.current, mp4)
assert.equal(placement.at(-1), 'video', 'only file selection arms placement')
assert.match(note, /点击画布/)
const canvas = { nodes: [], edges: [] }
const createEnv = { ...env, docRef: { current: canvas },
  openVideoFilePicker: picker, insertVideoFiles(files, x, y) { imported.push({ files, x, y }) },
  nextNodeId: () => 'empty-video', menuStyle: '', shapeFamilyOf: mod.exports.__routeInternals.shapeFamilyOf,
  freshNode: (id, shape, style, x, y) => ({ id, x: x - 160, y: y - 90, w: 320, h: 180, data: motionNodeData() }),
  activeLayerId: null, placementSection: () => null, ensureDrawOrder() {},
  applyLocal(mutate) { mutate(canvas) } }
const createSource = clientSource.slice(clientSource.indexOf('  function placementPlan('), clientSource.indexOf('  /**\n   * 在空白处新建一条'))
const { placementPlan, createNodeAt } = new Function(...Object.keys(createEnv),
  createSource + '\nreturn { placementPlan, createNodeAt }')(...Object.values(createEnv))
const preview = placementPlan('video', { x: 100, y: 200 })
assert.equal(canvas.nodes.length, 0, 'hover does not insert a video node')
assert.equal(imported.length, 0, 'preview cannot start an upload')
assert.equal(pendingVideoRef.current, mp4)
createNodeAt(preview)
assert.deepEqual(imported, [{ files: [mp4], x: 100, y: 200 }])
assert.equal(canvas.nodes.length, 0, 'file placement never adds an extra empty node')
assert.equal(pendingVideoRef.current, null)
const empty = placementPlan('video', { x: 0, y: 0 })
createNodeAt(empty)
assert.equal(imported.length, 1, 'empty video creation does not import a file')
assert.deepEqual(canvas.nodes[0], { ...empty.node, id: 'empty-video' })
assert.equal(canvas.nodes[0].data.drawaiMotion, '1')
assert.equal(canvas.nodes[0].data.mediaClip, undefined, 'empty video has no pretend media file')
picker(); const staleInput = inputElement
for (const control of videoImportsRef.current) control.abort()
staleInput.files = [mp4]; staleInput.onchange()
assert.equal(pendingVideoRef.current, null, 'switching canvas invalidates the pending picker')
const placedCount = placement.length
picker('selected-video'); inputElement.files = [mp4]; inputElement.onchange()
assert.equal(imported.at(-1).targetId, 'selected-video', 'upload toolbar fills the selected node without arming placement')
assert.equal(placement.length, placedCount)
assert.equal(pendingVideoRef.current, null)
const selectedDoc = { nodes: [{ id: 'selected-video', x: 30, y: 50, w: 400, h: 220, style: '', data: motionNodeData() }], edges: [], layers: [{ id: '1' }] }
selectedDoc.nodes[0].data.motion.requestId = 'in-flight'
const replacement = { clip: 'uploaded', w: 1920, h: 1080, duration: 3, poster: '<svg xmlns="http://www.w3.org/2000/svg"/>' }
assert.equal(applyImportedVideoToDoc(selectedDoc, replacement, { x: 0, y: 0 }, '1', 'selected-video'), 'selected-video')
assert.equal(selectedDoc.nodes.length, 1)
assert.deepEqual([selectedDoc.nodes[0].x, selectedDoc.nodes[0].y, selectedDoc.nodes[0].w, selectedDoc.nodes[0].h], [30, 50, 400, 220])
assert.equal(selectedDoc.nodes[0].data.mediaClip, 'uploaded')
assert.equal(selectedDoc.nodes[0].data.motion.requestId, 'import:uploaded', 'late drawing results cannot overwrite uploaded content')
selectedDoc.nodes[0].style = 'locked=1;'
assert.throws(() => applyImportedVideoToDoc(selectedDoc, replacement, {}, '1', 'selected-video'), /锁定/)
assert.throws(() => applyImportedVideoToDoc(selectedDoc, replacement, {}, '1', 'deleted-node'), /删除/)

const received = []
const transferEnv = { drawaiT, mediaFilesFromDataTransfer, hasMediaFileDrag, toUserSpace: () => ({ x: 75, y: 95 }), viewportCenterUser: () => ({ x: 0, y: 0 }),
  insertMediaFiles(files, x, y) { received.push({ files, x, y }) } }
const dropStart = clientSource.indexOf('        onDrop: (event) => {')
const dropCode = clientSource.slice(dropStart + '        onDrop: '.length, clientSource.indexOf('\n        },', dropStart) + 10)
const drop = new Function(...Object.keys(transferEnv), 'return (' + dropCode + ')')(...Object.values(transferEnv))
let prevented = 0
drop({ dataTransfer: { files: [mp4, image] }, preventDefault() { prevented++ } })
assert.equal(prevented, 1)
assert.deepEqual(received[0], { files: [mp4, image], x: 75, y: 95 })
const pasteEnv = { ...transferEnv, active: true, editing: null, rootRef: { current: {} }, document: { activeElement: {} },
  canvasOwnsKeyboard: () => true, isTextEntry: () => false, clipboard: null }
const pasteSource = clientSource.slice(clientSource.indexOf('    function onPaste(event)'), clientSource.indexOf("    window.addEventListener('paste'"))
const paste = new Function(...Object.keys(pasteEnv), pasteSource + '\nreturn onPaste')(...Object.values(pasteEnv))
paste({ clipboardData: { files: [webm] }, preventDefault() { prevented++ } })
assert.deepEqual(received[1], { files: [webm], x: 0, y: 0 })

mkdirSync('artifacts', { recursive: true })
const root = mkdtempSync(resolve('artifacts/video-import-'))
let route
plugin.apply({ tools: { register() { return () => {} } }, webServer: { register(r) { route = r; return () => {} } },
  fs: { async resolve(p, options) { return { path: resolve(options?.cwd || root, p) } }, processPath(t) { return t.path },
    contains(a, b) { const rel = relative(a.path, b.path); return !rel.startsWith('..') && !isAbsolute(rel) } },
  sessions: { get(id) { return ['s', 'other'].includes(id) ? { header: { cwd: root } } : undefined } },
  sandboxPolicy: { resolve() { return { mode: 'workspace-write', workspaceRoot: root } } }, effect(fn) { return fn() } })
async function request(action, extra = {}) {
  const body = { sessionId: 's', path: 'demo.drawio', action, ...extra }, listeners = {}
  const req = { method: 'POST', headers: { 'x-drawai-save': '1' }, on(e, fn) { listeners[e] = fn; return this } }
  let status, payload
  const res = { writeHead(code) { status = code }, end(text) { payload = JSON.parse(text) } }
  queueMicrotask(() => { listeners.data?.(Buffer.from(JSON.stringify(body))); listeners.end?.() })
  await route.handler(req, res)
  return { status, payload }
}
try {
  const bytes = Buffer.alloc(54 * 1024 * 1024 + 17, 123), blob = new Blob([bytes], { type: 'video/mp4' })
  Object.defineProperty(blob, 'name', { value: 'sample.mp4' })
  const offsets = [], chunks = [], progress = []
  const api = async (action, args) => {
    const { payload } = await request(action, args)
    if (!payload.ok) throw new Error(payload.error)
    if (action === 'media-upload-chunk') { offsets.push(args.offset); chunks.push(Buffer.from(args.base64, 'base64').length) }
    return payload
  }
  const result = await uploadVideoFile(blob, metadata, api, new AbortController().signal, (done) => progress.push(done))
  assert.equal(offsets.length, 55)
  assert.equal(offsets.at(-1), 54 * 1024 * 1024)
  assert.equal(chunks.at(-1), 17)
  assert.ok(chunks.slice(0, -1).every(n => n === 1024 * 1024))
  assert.equal(progress.at(-1), bytes.length)
  const dir = join(root, 'demo.media', result.clip)
  assert.deepEqual(readFileSync(join(dir, 'source.mp4')), bytes, 'chunk upload preserves exact source bytes')
  const ticket = (await request('media-source-url', { clip: result.clip })).payload
  assert.equal(ticket.ok, true)
  const server = createServer((req, res) => route.handler(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const url = 'http://127.0.0.1:' + server.address().port + ticket.url
    let response = await fetch(url, { headers: { Range: 'bytes=52428800-52428831' } })
    assert.equal(response.status, 206)
    assert.equal(response.headers.get('content-range'), `bytes 52428800-52428831/${bytes.length}`)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(52428800, 52428832))
    response = await fetch(url, { headers: { Range: 'bytes=-17' } })
    assert.equal(response.status, 206)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(-17))
    response = await fetch(url, { headers: { Range: 'bytes=999999999-' } })
    assert.equal(response.status, 416)
    assert.equal((await fetch(url.replace(/video=.*/, 'video=invalid'))).status, 403)
    assert.equal((await fetch(url, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)
  } finally { await new Promise((resolveClose) => server.close(resolveClose)) }
  assert.equal(existsSync(join(dir, 'source.upload')), false)
  const doc = { nodes: [], edges: [], layers: [{ id: 'L1' }], meta: {} }
  const id = applyImportedVideoToDoc(doc, result, { x: 100, y: 200 }, 'L1')
  assert.equal(doc.nodes[0].id, id)
  assert.equal(doc.nodes[0].data.mediaKind, 'raster')
  assert.equal(doc.nodes[0].data.mediaW, '1920')
  assert.equal(svgMarkupFromStyle(doc.nodes[0].style), metadata.poster)
  assert.equal(doc.nodes[0].layer, 'L1')
  assert.ok(Math.abs(doc.nodes[0].w / doc.nodes[0].h - 16 / 9) < 0.02)
  doc.layers[0].locked = true
  assert.throws(() => applyImportedVideoToDoc(doc, result, { x: 0, y: 0 }, 'L1'), /锁定/)
  assert.throws(() => applyImportedVideoToDoc(doc, result, { x: 0, y: 0 }, 'deleted'), /删除/)
  const auth = { clip: result.clip, token: result.token }
  assert.equal((await request('media-upload-discard', { ...auth, sessionId: 'other' })).payload.ok, false)
  await api('media-upload-release', auth)
  assert.equal((await request('media-upload-discard', auth)).payload.ok, false)
  assert.ok(existsSync(dir), 'completed source cannot be deleted by stale upload token')
  const insertSource = clientSource.slice(clientSource.indexOf('  async function insertVideoFiles('), clientSource.indexOf('  function insertMediaFiles('))
  async function insertWorkflow(lockDuringUpload) {
    const current = { nodes: [], edges: [], layers: [{ id: 'L1' }], meta: {} }, docRef = { current }
    const undo = [], requests = []
    let selected, message, createdClip
    const environment = { drawaiT, hasPath: true, docRef, activeLayerId: 'L1', activeLayerLocked: () => false,
      videoImportsRef: { current: new Set() }, readVideoFile, uploadVideoFile, applyImportedVideoToDoc, GRID: 10,
      setSaveNote(value) { message = value }, setSelectedIds(value) { selected = value }, setMenu() {},
      applyLocal(mutate) { undo.push(structuredClone(docRef.current)); const next = structuredClone(docRef.current); mutate(next); docRef.current = next },
      mediaAction(action, args) {
        const call = api(action, args).then((payload) => {
          if (action === 'media-upload-start') createdClip = payload.clip
          if (action === 'media-upload-finish' && lockDuringUpload) current.layers[0].locked = true
          return payload
        })
        requests.push(call)
        return call
      },
    }
    const insert = new Function(...Object.keys(environment), insertSource + '\nreturn insertVideoFiles')(...Object.values(environment))
    await insert([blob], 123, 456)
    await Promise.all(requests)
    if (lockDuringUpload) {
      assert.equal(docRef.current.nodes.length, 0)
      assert.equal(undo.length, 0, 'a locked layer must not add an empty undo entry')
      assert.ok(!existsSync(join(root, 'demo.media', createdClip)))
      assert.match(message, /锁定/)
    } else {
      assert.equal(docRef.current.nodes.length, 1)
      assert.equal(undo.length, 1)
      assert.equal(selected[0], docRef.current.nodes[0].id)
      assert.equal(docRef.current.nodes[0].data.mediaClip, createdClip)
      assert.match(message, /已导入 1 个视频/)
    }
  }
  await insertWorkflow(false)
  await insertWorkflow(true)
  assert.equal((await request('media-upload-start', { extension: 'exe', size: 1, w: 1, h: 1 })).payload.ok, false)
  assert.equal((await request('media-upload-start', { extension: 'mp4', size: 1, w: 1, h: 1, path: '../escape.drawio' })).status, 403)
  let partial
  const cancel = new AbortController()
  await assert.rejects(uploadVideoFile(blob, metadata, async (action, args) => {
    const payload = await api(action, args)
    if (action === 'media-upload-start') partial = payload.clip
    if (action === 'media-upload-chunk') cancel.abort()
    return payload
  }, cancel.signal, () => {}), /取消/)
  assert.ok(!existsSync(join(root, 'demo.media', partial)), 'cancellation removes partial source')
  const failed = new AbortController()
  await assert.rejects(uploadVideoFile(blob, metadata, async (action, args) => {
    if (action === 'media-upload-chunk' && args.offset > 0) throw new Error('network failure')
    const payload = await api(action, args)
    if (action === 'media-upload-start') partial = payload.clip
    return payload
  }, failed.signal, () => {}), /network failure/)
  assert.ok(!existsSync(join(root, 'demo.media', partial)), 'upload failure removes partial source')
  console.log('check-video-import: OK (picker before placement, drag/paste, decoding, chunk roundtrip, cancellation, cleanup, poster and native video node)')
} finally { rmSync(root, { recursive: true, force: true }) }
