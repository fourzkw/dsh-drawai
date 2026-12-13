import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { apply as applyHost } from '../lib/index.js'
import { composeClientBody } from './build.mjs'

// 用实际内联脚本和 DSH 的槽位生命周期跑导航，定时器由测试推进。
const storage = new Map()
const localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
const React = {
  Component: class {},
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
}
const document = { createElement: () => ({ setAttribute() {}, parentNode: null }), head: { appendChild() {} } }
const loadClient = new Function('exports', 'require', 'document', 'localStorage', composeClientBody() + `
  return { apply, creatorLessons, creatorExamples, creatorExercise, creatorHistory, creatorRemember,
    revealCreatorCanvas, receiveCreatorOpen, canvasSessions, CreatorCoach, creatorMedia }
`)
const client = loadClient({}, () => React, document, localStorage)
const slots = new Map(), cleanup = [], timers = [], actions = []
let mounted = ''
const ctx = {
  effect(fn) { const dispose = fn(); if (dispose) cleanup.push(dispose) },
  interval() {},
  timeout(fn) { timers.push(fn) },
  get(name) { if (name === 'layout') return { selectPanel: (id) => actions.push(['panel', id]) } },
  sidebarRightTabs: { register() {} },
  sidebarRight: { mounted: { getSnapshot: () => mounted }, openTab: (kind) => actions.push(['tab', kind]) },
  slots: {
    inject: (_, register) => register(),
    register(entry, component) {
      slots.set(entry.name, { ...entry, component })
      return () => slots.delete(entry.name)
    },
  },
}
client.apply(ctx)
const panel = slots.get('main')
const entry = slots.get('sidebar.panellist')
assert.equal(entry.id, 'drawai')
assert.equal(entry.label, 'DrawAI')
assert.equal(panel.key, entry.id)
assert.ok(slots.has('sidebar.right.pane.tab'), '创作中心必须与原画布共存')
const byId = { b: { id: 'b', retainedBy: { mainView: 0 } }, a: { id: 'a', retainedBy: { mainView: 1 } } }
assert.equal(panel.component({ useSessions: (select) => select({ byId }) }).props.sessionId, 'a')

const { creatorLessons, creatorExamples, creatorExercise, creatorHistory, creatorRemember } = client
assert.deepEqual(creatorLessons.map((lesson) => lesson.id), ['coffee', 'motion', 'edit'])
const films = JSON.parse(readFileSync('showcase/media/manifest.json', 'utf8')).films
assert.deepEqual(creatorExamples.map((item) => item.id).sort(), films.map((film) => film.slug).sort())
for (const item of [...creatorLessons, ...creatorExamples]) {
  const exercise = creatorExercise(item.id)
  assert.ok(exercise.steps.length >= 2 && exercise.steps.every((step) => step.title && step.text), item.id)
  assert.ok(exercise.steps.some((step) => step.prompt), item.id)
  if (!item.steps) assert.equal(exercise.steps[0].prompt, item.prompt)
}

// 先发起练习，后挂载右栏。中间挂载其他会话，不得代领或丢失原练习。
const record = { path: '开业.drawai', lessonId: 'coffee', step: 0 }
const workspace = client.canvasSessions.workspace('a')
const receive = (fn) => client.receiveCreatorOpen(workspace, fn)
const reveal = () => client.revealCreatorCanvas(ctx, 'a', record, assert.fail)
const opened = []
const collect = (path, coach) => opened.push({ path, coach })
reveal()
timers.shift()()
assert.deepEqual(actions, [['panel', null]], '必须等待会话就绪再打开画布')
mounted = 'a'
timers.shift()()
assert.deepEqual(actions[1], ['tab', 'diagram'])
client.receiveCreatorOpen(client.canvasSessions.workspace('b'), assert.fail)
receive(collect)()
assert.equal(opened[0].path, record.path)
assert.equal(opened[0].coach.lessonId, 'coffee')
const unsubscribe = receive(collect)
assert.equal(opened.length, 1, '挂载第二次不得重复打开旧练习')
reveal()
timers.shift()()
assert.equal(opened.length, 2, '画布已挂载时也能接收请求')
reveal()
mounted = 'b'
timers.shift()()
assert.equal(opened.length, 2, '切换到其他会话后不应继续投递')
assert.equal(actions.filter(([type]) => type === 'tab').length, 2)
unsubscribe()

// 从跟做浮层写入进度。普通打开同一文件、重载客户端都应保留记录。
const coach = client.CreatorCoach({ sessionId: 'a', ...opened[0] })
coach.props.onStep(2)
creatorRemember('a', record.path)
creatorRemember('b', record.path, 'motion', 1)
assert.deepEqual(creatorHistory('b'), [{ ...record, lessonId: 'motion', step: 1 }])
assert.deepEqual(loadClient({}, () => React, document, localStorage).creatorHistory('a'), [{ ...record, step: 2 }])
assert.deepEqual(creatorHistory(''), [])
for (const dispose of cleanup.reverse()) dispose()
assert.equal(slots.size, 0)

// 直接调用随包发布的处理器，不启动 HTTP 服务，也不要求存在活动会话。
const routes = []
applyHost({
  tools: { register: () => () => {} }, fs: {}, sessions: {}, sandboxPolicy: {},
  effect: (fn) => fn(), webServer: { register(route) { routes.push(route); return () => {} } },
})
const route = routes.find((r) => r.kind === 'prefix' && r.path === '/drawai/creator-previews')
assert.ok(route)
async function request(url, method, range) {
  const res = new PassThrough()
  const chunks = []
  res.on('data', (chunk) => chunks.push(chunk))
  res.writeHead = (status, headers) => { res.status = status; res.headers = new Headers(headers) }
  await route.handler({ url, method, headers: { range } }, res)
  return { status: res.status, headers: res.headers, body: Buffer.concat(chunks) }
}
for (const item of creatorExamples) {
  for (const [ext, mime] of [['jpg', 'image/jpeg'], ['mp4', 'video/mp4']]) {
    const url = client.creatorMedia(item, ext)
    const name = item.id + '.' + ext
    assert.equal(url, route.path + '/' + name)
    const source = readFileSync((ext === 'jpg' ? 'showcase/media/' : 'src/creator-previews/') + name)
    assert.ok(source.equals(readFileSync('lib/creator-previews/' + name)), '请重新构建 ' + name)
    const head = await request(url, 'HEAD')
    assert.equal(head.status, 200, url)
    assert.equal(head.headers.get('content-type'), mime)
    assert.equal(Number(head.headers.get('content-length')), source.length)
    assert.equal(head.body.length, 0)
    const part = await request(url, 'GET', 'bytes=4-31')
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('content-range'), 'bytes 4-31/' + source.length)
    assert.deepEqual(part.body, source.subarray(4, 32))
  }
}
const sampleUrl = client.creatorMedia(creatorExamples[0], 'mp4')
assert.equal((await request(sampleUrl, 'POST')).status, 405)
assert.equal((await request(sampleUrl, 'GET', 'bytes=7-2')).status, 416)
for (const path of ['../index.js', '03-isometric.js', 'sub/03-isometric.mp4', '99-missing.jpg']) {
  assert.equal((await request(route.path + '/' + path, 'GET')).status, 404, path)
}
console.log('check-creator-center: OK (navigation, lesson delivery, session progress, packaged media and ranges)')
