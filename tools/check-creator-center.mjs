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
  useRef: (current) => ({ current }),
  useEffect() {},
}
const document = { createElement: () => ({ setAttribute() {}, parentNode: null }), head: { appendChild() {} } }
const loadClient = new Function('exports', 'require', 'document', 'localStorage', composeClientBody() + `
  return { apply, creatorLessons, creatorExamples, creatorExercise, creatorHistory, creatorRemember,
    revealCreatorCanvas, receiveCreatorOpen, canvasSessions, CreatorCoach, creatorMedia,
    creatorArchive, creatorFilmNotes, creatorLevels, creatorOptions, creatorText, creatorDefaultFolder,
    CreatorTimeline, CreatorPrompt, CreatorCopy, CreatorFilmViewer, CreatorWelcome, useCreatorWelcome,
    creatorAnnouncementSeen, creatorPluginVersion, getLearningEntry: () => creatorOpenLearning }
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

const { creatorLessons, creatorExamples, creatorExercise, creatorHistory, creatorRemember,
  creatorArchive, creatorFilmNotes, creatorOptions, creatorText, creatorDefaultFolder } = client
const levels = ['quick', 'prompt', 'pro']
assert.deepEqual(Object.keys(client.creatorLevels), levels)
assert.deepEqual(creatorLessons.map((lesson) => lesson.id), ['coffee', 'motion', 'edit'])
assert.deepEqual(creatorLessons.map((lesson) => lesson.steps.length), [4, 4, 5])
const films = JSON.parse(readFileSync('showcase/media/manifest.json', 'utf8')).films
const slugs = films.map((film) => film.slug).sort()
assert.equal(slugs.length, 15)
assert.deepEqual(creatorExamples.map((item) => item.id).sort(), slugs)
assert.deepEqual(Object.keys(creatorArchive).sort(), slugs)
assert.deepEqual(Object.keys(creatorFilmNotes).sort(), slugs)

function requireText(text, name) {
  assert.ok(typeof text === 'string' && text.trim(), name)
}

function elements(node, type) {
  if (!node?.children) return []
  return [...(node.type === type ? [node] : []), ...node.children.flat().flatMap((child) => elements(child, type))]
}

// 公告从学习中心和右侧画布共用。检查实际链接与课程回调，不访问外站。
{
  assert.equal(client.creatorPluginVersion, JSON.parse(readFileSync('package.json', 'utf8')).version)
  assert.equal(typeof client.getLearningEntry(), 'function')
  let closed = 0
  const visits = []
  const dismiss = () => { closed++ }
  const dialog = client.CreatorWelcome({ dismiss, onLearn: (request) => visits.push(request) })
  assert.equal(dialog.type, 'dialog')
  const links = elements(dialog, 'a')
  assert.deepEqual(links.map((a) => a.props.href.split('#')[0]), [
    'https://github.com/fourzkw/dsh-drawai', 'https://github.com/fourzkw/four-seasons-train', 'https://github.com/fourzkw/lingpet',
  ])
  assert.ok(links.every(({ props }) => props.target === '_blank' && props.rel === 'noopener noreferrer' && !props.onClick))
  assert.deepEqual(elements(dialog, 'img'), [], '不得自动加载外部宣传图')
  const buttons = elements(dialog, 'button')
  for (const button of buttons.filter((node) => node.props.className?.includes('dw-card'))) button.props.onClick()
  assert.deepEqual(visits.map((request) => request.lesson), creatorLessons)
  buttons.find((b) => b.children.includes('看 ' + creatorExamples.length + ' 支样片')).props.onClick()
  buttons.find((b) => b.children.includes('进入学习中心')).props.onClick()
  assert.deepEqual(visits.slice(-2), [{ examples: true }, {}])
  assert.equal(closed, 5, '跳转前须关闭欢迎公告')
  const legacy = client.CreatorWelcome({ dismiss, canvas: true })
  assert.equal(elements(legacy, 'button').length, 2, '无全局面板时只保留关闭和知道了')
  assert.equal(elements(legacy, 'a').at(-1).props.href, 'https://fourzkw.github.io/dsh-drawai/styles/guide/')
  assert.equal(client.creatorAnnouncementSeen(), false)
  const welcome = client.useCreatorWelcome({ current: null }, true)
  welcome.dismiss()
  assert.equal(loadClient({}, () => React, document, localStorage).creatorAnnouncementSeen(), true, '重载后记住本条公告')
  const denied = () => { throw new Error('storage unavailable') }
  const offline = loadClient({}, () => React, document, { getItem: denied, setItem: denied })
  assert.equal(offline.creatorAnnouncementSeen(), false)
  offline.useCreatorWelcome({ current: null }, true).dismiss()
  assert.equal(offline.creatorAnnouncementSeen(), true, '本地存储不可用时本页内也不反复弹出')
}

// 每一步均可单独切换分级，检查可复制的文本与该级显示内容使用同一份数据。
for (const item of [...creatorLessons, ...creatorExamples]) {
  const exercise = creatorExercise(item.id)
  assert.equal(exercise.id, item.id)
  assert.ok(exercise.steps.length >= 2, item.id)
  for (const [i, step] of exercise.steps.entries()) {
    const key = item.id + ' 第 ' + (i + 1) + ' 步'
    for (const field of ['title', 'text', 'why', 'check', ...levels]) requireText(step[field], key + ' 缺少 ' + field)
    assert.equal(new Set(levels.map((level) => step[level].trim())).size, levels.length, key + ' 应提供三种不同写法')
    for (const level of levels) {
      const options = creatorOptions({ level })
      assert.equal(creatorText(step, options), step[level], key + ' ' + level)
      const prompt = client.CreatorPrompt({ step, options })
      assert.equal(elements(prompt, client.CreatorCopy)[0].props.text, step[level], key + ' 复制版本错误')
    }
  }
}

// 三种创意简报共用交付目标。后续改稿也要适用于没有线稿、笔尖或固定动作时刻的作品。
{
  const [draft, revise, hold, deliver] = creatorExercise('motion').steps
  for (const level of levels) {
    const initial = creatorText(draft, creatorOptions({ level }))
    for (const term of ['山野咖啡', '6 秒', '横屏', '无声', '可编辑', '预览']) assert.ok(initial.includes(term), level + ' 缺少 ' + term)
    assert.doesNotMatch(initial, /第\s*\d+\s*(至\s*\d+\s*)?帧|镜头固定/)
    assert.match(revise[level], /背景/)
    assert.match(hold[level], /最后\s*[一1]\s*秒|第\s*5\s*秒/)
    assert.match(deliver[level], /MP4/)
    for (const step of [revise, hold, deliver]) assert.doesNotMatch(step[level], /笔尖|接笔|山坡最后一笔/)
  }
  assert.match(draft.prompt, /清晨|晨光/)
  assert.match(draft.pro, /倒影|映在/)
}

// 实拍剪辑课应让 AI 根据用户素材逐步制作和修改，不能退回逐键操作说明。
const edit = creatorExercise('edit')
for (const step of edit.steps) {
  const directions = [step.title, step.text, step.why, step.check, ...levels.map((level) => step[level])].join('\n')
  assert.doesNotMatch(directions, /点击|单击|双击|点一下|点「|按下按钮|拖动播放头|拖到主轨|＋ 主轨/, step.title)
}
const folder = '素材集/$&/周末 实拍/'
for (const level of levels) {
  const first = edit.steps[0]
  assert.ok(first[level].includes(creatorDefaultFolder), level + ' 应告诉 AI 到哪里找素材')
  assert.equal(creatorText(first, { level, folder: '  ' }), first[level])
  const options = { level, folder: '  ' + folder + '  ' }
  const prompts = edit.steps.map((step) => creatorText(step, options))
  for (const [i, text] of prompts.entries()) {
    assert.equal(text, edit.steps[i][level].split(creatorDefaultFolder).join(folder), '目录名中的 $& 等字符必须按字面保留')
  }
  const box = client.CreatorPrompt({ step: first, options, allowFolder: true })
  assert.equal(elements(box, client.CreatorCopy)[0].props.text, prompts[0])
  const [select, cut, caption, revise, exportFilm] = prompts
  assert.match(select, /画面/)
  assert.match(select, /暂停/)
  assert.match(cut, /主轨/)
  assert.match(cut, /预览|样片/)
  assert.match(caption, /字幕/)
  assert.match(caption, /原声/)
  assert.match(revise, /提前.*(半秒|0\.5 秒)|缩短约 0\.5 秒/)
  assert.match(revise, /余量/)
  assert.match(exportFilm, /MP4/)
  assert.match(exportFilm, /检查/)
}

// 单独比对存档原文，不能用构建时的同一提取函数生成预期值。
for (const { slug, title, w, h, fps, duration } of films) {
  const archive = creatorArchive[slug]
  const raw = readFileSync('showcase/native/prompts/' + slug + '.md', 'utf8').replace(/\r\n?/g, '\n')
  const text = raw.split(/^##[ \t]*提示词全文[ \t]*$/m).at(-1).trim()
  assert.deepEqual(archive, { title, w, h, fps, duration, text }, slug + ' 创作记录或成片规格与档案不一致')
  assert.doesNotMatch(archive.text, /维护说明|仅供维护者|【历史记录|session-[\da-f]{8}-|[a-z]:[\\/]|\/(?:Users|home)\//i, slug)

  const item = creatorExamples.find((sample) => sample.id === slug)
  const [draft, revision] = creatorExercise(slug).steps
  requireText(item.remix, slug + ' 缺少换题练习')
  const notes = creatorFilmNotes[slug]
  for (const field of ['idea', 'visual', 'motion', 'sound', 'revision', 'why']) requireText(notes[field], slug + ' 缺少 ' + field)
  for (const level of levels) {
    assert.ok(draft[level].includes(item.title), slug + ' 主练习要与样片同题')
    assert.ok(revision[level].includes(notes.revision), slug + ' 改稿应针对当前样片')
    for (const step of [draft, revision]) {
      assert.ok(!step[level].includes(item.remix), slug + ' 不应把换题练习混入主练习')
      assert.ok(!step[level].includes(archive.text), slug + ' 不应直接执行原工程存档')
    }
  }
  assert.ok(draft.pro.includes(w + '×' + h) && draft.pro.includes(fps + ' fps'), slug + ' 专业版应使用成片规格')

  // 模拟点击真实分镜控件，核对片段和播放器的定位单位都是秒。
  const { shots } = notes
  assert.ok(shots.length >= 2 && shots[0][0] === 0, slug)
  const player = { current: { src: client.creatorMedia(item, 'mp4'), currentTime: null, scrollIntoView() {}, play: async () => {} } }
  const buttons = elements(client.CreatorTimeline({ item, player }), 'button')
  assert.equal(buttons.length, shots.length)
  for (const [i, [start, label, description]] of shots.entries()) {
    requireText(label, slug + ' 分镜名')
    requireText(description, slug + ' 分镜描述')
    assert.ok(Number.isFinite(start) && start < duration && (!i || start > shots[i - 1][0]), slug + ' 分镜时间无效 ' + start)
    assert.ok(draft.pro.includes(label), slug + ' 专业版缺少分镜 ' + label)
    const range = elements(buttons[i], 'span')[0].children.find((child) => typeof child === 'string')
    const [from, to] = range.match(/\d+(?:\.\d+)?/g).map(Number)
    assert.equal(from, start)
    assert.ok(to > from && to <= duration, slug + ' 显示时段超出样片 ' + range)
    if (shots[i + 1]) assert.equal(to, shots[i + 1][0], slug + ' 相邻分镜时间应衔接')
    buttons[i].props.onClick()
    assert.equal(player.current.currentTime, start, slug + ' 分镜跳转位置错误')
  }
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
assert.deepEqual(coach.props.options, { level: 'prompt', folder: '' })
coach.props.onStep(2)
creatorRemember('a', record.path)
creatorRemember('b', record.path, 'motion', 1)
assert.deepEqual(creatorHistory('b'), [{ ...record, lessonId: 'motion', step: 1 }])
const restored = loadClient({}, () => React, document, localStorage)
assert.deepEqual(restored.creatorHistory('a'), [{ ...record, step: 2, level: 'prompt' }])
assert.deepEqual(creatorHistory(''), [])

// 已有进度优先于打开标签时的旧快照。升级前只存了步骤号的记录仍要能继续。
const resume = (sessionId, initial) => restored.CreatorCoach({ sessionId, path: initial.path, coach: initial }).props
const previous = resume('b', { ...record, lessonId: 'motion' })
assert.equal(previous.step, 1)
assert.deepEqual(previous.options, { level: 'prompt', folder: '' })
assert.deepEqual(creatorOptions({ level: 'toString', folder: null }), previous.options)
previous.change({ level: 'quick', folder: '不应存入动画课程/' })
assert.deepEqual(creatorHistory('b'), [{ ...record, lessonId: 'motion', step: 1, level: 'quick' }])

const editRecord = { lessonId: 'edit', path: '短片.drawai', step: 0 }
const editOptions = { level: 'pro', folder: '街角咖啡/实拍 $&/' }
const editor = resume('c', editRecord)
editor.change(editOptions)
const updated = resume('c', editRecord)
assert.deepEqual(updated.options, editOptions)
updated.onStep(1)
creatorRemember('c', editRecord.path)
assert.deepEqual(creatorHistory('c'), [{ ...editRecord, ...editOptions, step: 1 }])
assert.equal(resume('c', editRecord).step, 1)
assert.deepEqual(resume('c', editRecord).options, editOptions)

for (const dispose of cleanup.reverse()) dispose()
assert.equal(slots.size, 0)
assert.equal(client.getLearningEntry(), null, '卸载插件后不保留旧的导航回调')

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
// 桌面宿主会移除 Content-Length。用实际样片处理器模拟转发，确认可定位的 Blob 随详情页关闭而回收。
{
  const { fetch, location } = globalThis
  const requests = []
  let dispose, cached, resolveReady
  const ready = new Promise((resolve) => { resolveReady = resolve })
  const desktopReact = {
    ...React,
    useState: (value) => [value, resolveReady],
    useEffect: (effect) => { dispose = effect() },
  }
  try {
    globalThis.location = { protocol: 'dsh-app:' }
    globalThis.fetch = async (url, { headers }) => {
      requests.push([url, headers.Range])
      const result = await request(url, 'GET', headers.Range)
      result.headers.delete('content-length')
      return new Response(result.body, result)
    }
    const desktop = loadClient({}, () => desktopReact, document, localStorage)
    desktop.CreatorFilmViewer({ item: creatorExamples[0] })
    cached = await ready
    const bytes = readFileSync('src/creator-previews/' + creatorExamples[0].id + '.mp4')
    assert.deepEqual(requests, [[sampleUrl, 'bytes=0-0'], [sampleUrl, 'bytes=0-' + (bytes.length - 1)]])
    assert.match(cached, /^blob:/)
    assert.deepEqual(Buffer.from(await (await fetch(cached)).arrayBuffer()), bytes)
  } finally {
    dispose?.()
    globalThis.fetch = fetch
    if (location === undefined) delete globalThis.location
    else globalThis.location = location
  }
  await assert.rejects(fetch(cached))
}
assert.equal((await request(sampleUrl, 'POST')).status, 405)
assert.equal((await request(sampleUrl, 'GET', 'bytes=7-2')).status, 416)
for (const path of ['../index.js', '03-isometric.js', 'sub/03-isometric.mp4', '99-missing.jpg']) {
  assert.equal((await request(route.path + '/' + path, 'GET')).status, 404, path)
}
console.log('check-creator-center: OK (welcome notice, navigation, graded exercises, film archives, shot timing, session progress, packaged media and ranges)')
