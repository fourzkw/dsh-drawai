import { drawaiT } from '../src/i18n.js'
import { flushCanvasSave } from '../src/canvas-save.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { composeClientBody } from './build.mjs'

// Execute the real canvas saving functions with deferred transport, so a slow
// large-image request overlaps the next edit exactly as it does in the browser.
const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
const code = source.slice(source.indexOf('  async function saveNow()'), source.indexOf('  function snap(value)'))
const openCode = source.slice(source.indexOf('  async function openMotionWorkbench()'), source.indexOf('  async function motionTaskCommand('))
const heightCode = source.slice(source.indexOf('  function autoHeightIfNeeded()'), source.indexOf('  React.useEffect(autoHeightIfNeeded'))
const requests = [], notes = [], errors = [], acknowledgments = []
const refs = { docRef: { current: { nodes: [{ id: 'first' }] } }, dirtyRef: { current: true },
  revisionRef: { current: 'r0' }, saveInFlightRef: { current: null } }
const environment = { drawaiT, ...refs, flushCanvasSave, savedCanvasRef: { current: null }, client: {}, hasPath: true, sessionId: 's', target: 'test.drawio', pageIndex: 0,
  SAVE_ENDPOINT: '/save', SAVE_HEADER: 'x-drawai-save', videoTraceRun: { pendingSave: { taskId: 'task' } },
  setSaveNote: (note) => notes.push(note), drawingQueue: { resultError: (...args) => errors.push(args) },
  canvasSessions: { acknowledge: (_, doc) => acknowledgments.push(doc) },
  fetch: (_, options) => new Promise((resolve, reject) => requests.push({ body: JSON.parse(options.body),
    finish: (payload) => resolve({ json: async () => payload }), reject })) }
const saveNow = () => flushCanvasSave(refs, { sessionId: 's', path: 'test.drawio', page: 0 }, {
  write: payload => new Promise((resolve, reject) => requests.push({ body: structuredClone(payload), finish: resolve, reject })),
  setSaveNote: environment.setSaveNote,
  onSaved: (_, doc) => environment.canvasSessions.acknowledge(environment.videoTraceRun, doc),
  onError: message => environment.drawingQueue.resultError('task', message),
})
const first = saveNow()
refs.docRef.current = { nodes: [{ id: 'second' }] }; refs.dirtyRef.current = true
const second = saveNow()
assert.equal(requests.length, 1, 'only one save is in flight')
requests[0].finish({ ok: true, revision: 'r1' })
await first
await new Promise((resolve) => setImmediate(resolve))
assert.equal(requests.length, 2)
assert.equal(requests[1].body.revision, 'r1', 'later edits use the acknowledged revision')
assert.equal(requests[1].body.doc.nodes[0].id, 'second')
requests[1].finish({ ok: true, revision: 'r2' }); await second
assert.equal(acknowledgments.length, 2, 'saving acknowledges results without any confirmation click')
refs.dirtyRef.current = true
const failed = saveNow(); requests[2].reject(new Error('offline')); await failed
assert.equal(refs.dirtyRef.current, true)
assert.match(errors.at(-1)[1], /offline/)
const retry = saveNow(); requests[3].finish({ ok: true, revision: 'r3' }); await retry
assert.equal(refs.dirtyRef.current, false)
assert.equal(refs.saveInFlightRef.current, null)

const clientModule = { exports: {} }
const createHeightPass = new Function('module', 'exports', 'require', composeClientBody() + `
return function (docRef, applyLocal) {
  const hasPath = true
${heightCode}
  return autoHeightIfNeeded
}`)
const heightPass = createHeightPass(clientModule, clientModule.exports, () => ({ Component: class {} }))
const canvas = 'test.drawai'
const doc = { nodes: [{ id: 'label', label: '一\n二\n三', style: 'fontSize=22;', w: 200, h: 100 }], edges: [] }
const workbenchRequests = []
let heightEdits = 0
const autoHeightIfNeeded = heightPass(refs.docRef, (edit) => {
  const next = structuredClone(refs.docRef.current)
  edit(next)
  refs.docRef.current = next
  refs.dirtyRef.current = true
  heightEdits += 1
})
const openEnvironment = {
  ...environment, target: canvas, autoHeightIfNeeded,
  motionWorkbench: null, motionWorkbenchOpeningRef: { current: '' }, projectIdRef: { current: 'doc-a' },
  motionWorkbenchKey: () => 'doc-a',
  mediaAction: async (action, options) => {
    workbenchRequests.push({ action, options, revision: refs.revisionRef.current })
    return { url: '/drawai/workbench?token=workbench', projectId: 'doc-a' }
  },
  hostWorkbenchTheme: () => ({ tone: 'light' }), workbenchUrlWithTheme: (url) => url,
  motionWorkbenchDirtyRef: { current: false },
  setProjectId() {}, setMotionWorkbench() {}, setMotionWorkbenchVisible() {}, focusMotionWorkbench() {},
  tabLabelOf: (path) => path,
}
const openMotionWorkbench = new Function(...Object.keys(openEnvironment), code + openCode + '\nreturn openMotionWorkbench')(
  ...Object.values(openEnvironment),
)
refs.docRef.current = doc
const opening = openMotionWorkbench()
assert.equal(requests[4].body.doc.nodes[0].h, 110, 'workbench waits for the fitted canvas to be written')
assert.equal(workbenchRequests.length, 0)
autoHeightIfNeeded()
assert.equal(heightEdits, 1, 'the fitted canvas stays stable when the effect runs during saving')
requests[4].finish({ ok: true, revision: 'r4' })
assert.equal(await opening, true)
assert.deepEqual(workbenchRequests, [{ action: 'workbench-session', options: { page: 0 }, revision: 'r4' }])
assert.equal(refs.dirtyRef.current, false)
assert.equal(requests.length, 5)

refs.dirtyRef.current = true
const conflict = openMotionWorkbench()
requests[5].finish({ ok: false, error: 'revision conflict' })
assert.equal(await conflict, false)
assert.match(notes.at(-1), /保存冲突.*本地编辑已保留/)
assert.equal(workbenchRequests.length, 1, 'failed saves do not start a workbench session')
assert.equal(refs.dirtyRef.current, true)
assert.equal(openEnvironment.motionWorkbenchOpeningRef.current, '', 'a failed save allows the user to retry')

// Exercise the editor's actual page switch with a clean dirty flag and a pending request.
const pageCode = source.slice(source.indexOf('  async function switchPage('), source.indexOf('  function dissolveSection('))
const pages = {}, selected = []
const navigation = { ...environment, setPageIndex: page => selected.push(page), setNonce() {}, cancelScheduledSave() {},
  canvasSessions: { ...environment.canvasSessions, workspace: () => ({ pages }) } }
const pageEditor = new Function(...Object.keys(navigation), code + pageCode + '\nreturn { saveNow, switchPage }')(...Object.values(navigation))
const writing = pageEditor.saveNow()
assert.equal(refs.dirtyRef.current, false)
const switching = pageEditor.switchPage(1)
assert.deepEqual(selected, [], 'wait for a pending save before changing pages')
requests[6].finish({ ok: false, error: 'revision conflict' })
await Promise.all([writing, switching])
assert.deepEqual(selected, [], 'conflict leaves the current page and draft in place')
assert.equal(refs.dirtyRef.current, true)
assert.equal(requests.length, 7, 'waiting for a failed save does not implicitly retry it')
const nextPage = pageEditor.switchPage(1)
assert.equal(requests[7].body.path, 'test.drawio')
assert.equal(requests[7].body.page, 0)
assert.equal(requests[7].body.revision, 'r4')
requests[7].finish({ ok: true, revision: 'r5' })
await nextPage
assert.deepEqual(selected, [1])
assert.equal(pages['test.drawio'], 1)
assert.equal(refs.revisionRef.current, 'r5')
assert.equal(acknowledgments.at(-1), refs.docRef.current)

console.log('check-auto-save: OK (serialized saves, automatic acknowledgment and retry, stable text fitting and workbench save errors)')
