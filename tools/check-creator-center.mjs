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
  useMemo: (create) => create(),
}
const document = { createElement: () => ({ setAttribute() {}, parentNode: null }), head: { appendChild() {} } }
const loadClient = new Function('exports', 'require', 'document', 'localStorage', composeClientBody() + `
  return { apply, creatorLessons, creatorExamples, creatorExercise, creatorHistory, creatorRemember,
    revealCreatorCanvas, receiveCreatorOpen, canvasSessions, CreatorCoach, creatorMedia,
    creatorArchive, creatorFilmNotes, creatorLevels, creatorOptions, creatorText, creatorDefaultFolder, creatorEditSource, creatorFeedback,
    CreatorPage, DrawaiLanguagePicker, CanvasReview, projectErrorMessage,
    CreatorDetail, CreatorLessonCoach, CreatorTimeline, CreatorPrompt, CreatorCopy, CreatorFilmViewer, CreatorWelcome, useCreatorWelcome,
    creatorAnnouncementSeen, creatorPluginVersion, getLearningEntry: () => creatorOpenLearning }
`)
const client = loadClient({}, () => React, document, localStorage)
const slots = new Map(), cleanup = [], timers = [], actions = []
let mounted = ''
const ctx = {
  inject(names, activate) { assert.deepEqual(names, ['timer']); activate(this) },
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
assert.equal(slugs.length, 16)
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
for (const item of creatorLessons) {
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
      assert.equal(elements(prompt, 'button').filter((button) => 'aria-pressed' in button.props).length, 3)
      assert.equal(elements(prompt, client.CreatorCopy)[0].props.text, step[level], key + ' 复制版本错误')
    }
  }
}

// 海报先让 AI 排版，再由学员改字。交接步骤不能把新优惠提前告诉 AI。
{
  const [draft, handoff, accent, deliver] = creatorExercise('coffee').steps
  for (const level of levels) {
    for (const term of ['山野咖啡', '周六开业', '第二杯半价', '3:4', '可编辑']) assert.ok(draft[level].includes(term))
    assert.doesNotMatch(draft[level], /#[0-9A-Fa-f]{6}|竖向中轴|^.*起笔/)
    assert.doesNotMatch(handoff[level], /全场八折/)
    assert.match(handoff[level], /只读/)
    assert.match(accent[level], /选中|选区/)
    assert.match(accent[level], /全场八折/)
    assert.match(deliver[level], /全场八折/)
    assert.match(deliver[level], /PNG/)
  }
  assert.match(draft.pro, /小径/)
  const feedback = Object.fromEntries(client.creatorFeedback.map(([id, , text]) => [id, text]))
  assert.match(feedback.edit, /第一个剪点提前半秒/)
  assert.doesNotMatch(feedback.edit, /第一滴咖啡/)
  assert.doesNotMatch(feedback.motion, /山峰|咖啡杯|定格/)
  assert.doesNotMatch(feedback.coffee, /深橘|居中对齐/)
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
    if (i === 0) {
      assert.ok(first[level].includes(client.creatorEditSource))
      assert.match(first[level], /附件/)
      assert.ok(text.includes('本次只用当前工作区「' + folder + '」里的实拍视频。'), '应按字面保留 $& 等字符')
      assert.ok(!text.includes(creatorDefaultFolder) && !text.includes('附件'), '已指定目录时不得混入附件或默认目录')
    } else assert.equal(text, edit.steps[i][level], '后续步骤沿用确认的选镜单')
  }
  const box = client.CreatorPrompt({ step: first, options, allowFolder: true })
  assert.equal(elements(box, client.CreatorCopy)[0].props.text, prompts[0])
  const [select, cut, caption, revise, exportFilm] = prompts
  assert.match(select, /画面/)
  assert.match(select, /暂停/)
  assert.match(select, /半秒|0\.5 秒/)
  assert.match(cut, /主轨/)
  assert.match(cut, /预览|样片/)
  assert.match(caption, /字幕/)
  assert.match(caption, /原声/)
  assert.match(revise, /提前.*(半秒|0\.5 秒)|缩短约 0\.5 秒/)
  assert.match(revise, /余量/)
  assert.match(exportFilm, /MP4/)
  assert.match(exportFilm, /检查/)
}

// 同一个样片在详情、跟做浮层及旧版进度中只对应一份可执行的复刻稿。
const signature = {
  '01-flat-vector': 'GROW DAY', '02-line-art': '把温柔，寄给远方', '03-isometric': 'COAST CAFÉ',
  '05-cel-boil': '给快乐，留一点线索', '06-collage': 'WEEKEND WALK', '07-liquid': 'IDEA BLOOM',
  '08-morph': '一个形，一整片', '09-bauhaus': 'PLAY THE DAY', '10-synthwave': 'NEON GROOVE',
  '12-aurora-glass': 'NIGHT NOTE', '18-hanazi': '把开心收进口袋', '19-paperclip': '水，一直在旅行',
  '20-pixel': '把光带回家', '22-hud': 'TARGET LOCKED', '23-ink-wash': '雨过荷香',
  '25-egyptian-mural': '称心审判',
}
for (const { slug, title, w, h, fps, duration } of films) {
  assert.deepEqual(creatorArchive[slug], { title, w, h, fps }, slug + ' 只应打包原片规格')
  const item = creatorExamples.find((sample) => sample.id === slug)
  const lesson = creatorExercise(slug)
  assert.equal(lesson.steps.length, 1)
  const [draft] = lesson.steps
  const notes = creatorFilmNotes[slug]
  assert.ok(!item.remix && !draft.quick && !draft.pro)
  // 容器可能有少量音频尾帧，片尾时间按视频轨算，不能直接四舍五入到整秒。
  assert.ok(item.seconds <= duration && duration - item.seconds < 0.11)
  assert.ok(Number.isInteger(item.seconds * fps))
  for (const field of ['idea', 'visual', 'motion', 'sound', 'check']) {
    requireText(notes[field], slug + ' 缺少 ' + field)
    assert.ok(draft.prompt.includes(notes[field]), slug + ' 缺少 ' + field)
  }
  for (const part of [item.title, item.style, slug, signature[slug], w + '×' + h, fps + ' fps', item.seconds + ' 秒',
    item.seconds * fps + ' 帧', '预览', '可编辑', 'MP4']) assert.ok(draft.prompt.includes(part), slug + ' 缺少 ' + part)
  assert.doesNotMatch(draft.prompt, /维护说明|仅供维护者|session-[\da-f]{8}-|[a-z]:[\\/]|\/Users\/|\/home\/|回填|视频节点|新建独立画布/i)
  for (const level of levels) {
    const options = creatorOptions({ level })
    assert.equal(creatorText(draft, options), draft.prompt)
    const detail = client.CreatorDetail({ item, record: { level }, sessionId: 'films' })
    const coach = client.CreatorLessonCoach({ lesson, step: 0, options })
    const tabs = elements(detail, 'div').find((node) => node.props?.className === 'dc-switch')
    assert.deepEqual(elements(tabs, 'button').map((button) => button.children[0]), ['复刻提示词', '分镜拆解'])
    for (const view of [detail, coach]) {
      const scripts = elements(view, client.CreatorPrompt)
      assert.equal(scripts.length, 1)
      assert.equal(elements(view, client.CreatorCopy).length, 0)
      const prompt = client.CreatorPrompt(scripts[0].props)
      assert.equal(elements(prompt, 'button').some((button) => 'aria-pressed' in button.props), false)
      assert.deepEqual(elements(prompt, client.CreatorCopy).map((button) => button.props.text), [draft.prompt])
      assert.equal(elements(prompt, 'div').find((node) => node.props?.className === 'dc-verbatim').children[0], draft.prompt)
    }
  }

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
    assert.ok(draft.prompt.includes(label) && draft.prompt.includes(description), slug + ' 复刻词缺少分镜 ' + label)
    const range = elements(buttons[i], 'span')[0].children.find((child) => typeof child === 'string')
    const [from, to] = range.match(/\d+(?:\.\d+)?/g).map(Number)
    assert.equal(from, start)
    assert.ok(to > from && to <= duration, slug + ' 显示时段超出样片 ' + range)
    assert.equal(to, shots[i + 1]?.[0] ?? item.seconds, slug + ' 相邻分镜时间应衔接至末帧')
    assert.ok(draft.prompt.includes(range + ' · ' + label), slug + ' 复刻词和播放器时间不符')
    buttons[i].props.onClick()
    assert.equal(player.current.currentTime, start, slug + ' 分镜跳转位置错误')
  }
}

// 通过创作中心实际的语言控件切换，课程数据、用户文件名与样片原文都应保持原样。
{
  const home = () => client.CreatorPage({ sessionId: 'i18n' })
  const select = () => elements(client.DrawaiLanguagePicker(elements(home(), client.DrawaiLanguagePicker)[0].props), 'select')[0]
  const pick = (value) => select().props.onChange({ target: { value } })
  const nav = () => elements(elements(home(), 'nav')[0], 'button').map((button) => button.children[0])
  const initial = select().props.value
  const folder = '用户/$&/{folder}/实拍/'
  try {
    pick('en')
    assert.equal(home().props.lang, 'en')
    assert.equal(select().props.value, 'en')
    assert.deepEqual(nav(), ['Explore', 'Learn', 'Gallery', 'My projects'])
    assert.equal(client.CreatorWelcome({}).props['aria-label'], 'Welcome to DrawAI')
    for (const { id, steps } of creatorLessons) {
      for (const step of steps) for (const level of levels) {
        const options = creatorOptions({ level, folder })
        const prompt = creatorText(step, options)
        assert.notEqual(prompt, step[level])
        assert.doesNotMatch(prompt.replace(folder, ''), /[\u4e00-\u9fff]/)
        if (id === 'edit' && step[level].includes(client.creatorEditSource)) assert.ok(prompt.includes(folder))
        const view = client.CreatorPrompt({ step, options })
        assert.equal(elements(view, client.CreatorCopy)[0].props.text, prompt)
      }
    }
    for (const item of creatorExamples) {
      const exercise = creatorExercise(item.id)
      const prompt = exercise.steps[0].prompt
      assert.ok(prompt.includes(signature[item.id]), item.id + ' 保留样片里的原文')
      assert.ok(prompt.includes(item.id) && prompt.includes(exercise.title))
      assert.doesNotMatch(prompt.replace(/“[^”]*”/g, ''), /[\u4e00-\u9fff]|\{\w+\}/)
      const detail = client.CreatorDetail({ item, sessionId: 'i18n' })
      const tabs = elements(detail, 'div').find((node) => node.props?.className === 'dc-switch')
      assert.deepEqual(elements(tabs, 'button').map((button) => button.children[0]), ['Recreation prompt', 'Shot breakdown'])
    }
    const base = { nodes: [], edges: [] }
    const draft = { ...base, nodes: [{ id: 'a', label: '拾音' }] }
    const latest = { ...base, nodes: [{ id: 'a', label: '水墨写意' }] }
    const review = client.CanvasReview({ review: { base, draft, latest } })
    assert.equal(elements(review, 'section')[0].props['aria-label'], 'Compare canvas changes')
    const labels = elements(review, 'button').map((button) => button.children[0])
    assert.ok(labels.some((s) => s.includes('拾音')) && labels.some((s) => s.includes('水墨写意')))
    assert.equal(client.projectErrorMessage('请先找回缺失的素材，画布.drawai'), 'Locate the missing assets first. 画布.drawai')
    pick('zh')
    assert.deepEqual(nav(), ['探索发现', '学习中心', '作品案例', '我的创作'])
    assert.equal(creatorText(creatorLessons[0].steps[0], creatorOptions()), creatorLessons[0].steps[0].prompt)
  } finally { pick(initial) }
}

// 原来停在样片改稿的进度可回到复刻稿，旧版和新版已完成记录都不重开。
{
  const lessonId = creatorExamples[0].id
  const path = '样片.drawai'
  localStorage.setItem('drawai.center.v1.recent.migrate', JSON.stringify([
    { path, lessonId, level: 'quick', step: 1 }, { path: '完成.drawai', lessonId, level: 'pro', step: 2 },
  ]))
  assert.deepEqual(creatorHistory('migrate'), [{ path, lessonId, step: 0 }, { path: '完成.drawai', lessonId, step: 1 }])
  creatorRemember('migrate', path, lessonId, 1, creatorOptions())
  assert.deepEqual(creatorHistory('migrate')[0], { path, lessonId, step: 1 })
}


// Existing workspaces can show the same catalog. A lesson must reacquire
// permission by ID instead of reading an absolute path from another session.
{
  const { projectHost } = await import('./project-test-host.mjs')
  const { mkdtempSync, rmSync, readdirSync, mkdirSync } = await import('node:fs')
  const { resolve } = await import('node:path')
  mkdirSync('.tmp', { recursive: true })
  const base = mkdtempSync(resolve('.tmp', 'creator-library-'))
  const fixture = projectHost(base)
  const one = fixture.connect('first'), two = fixture.connect('second')
  const fetch = async (url, { body }) => {
    assert.equal(url, '/drawai/api/save')
    const { sessionId, action, ...fields } = JSON.parse(body)
    const result = await fixture.post(sessionId, action, fields)
    return { ok: result.status === 200, json: async () => result.payload }
  }
  try {
    const run = new Function('exports', 'require', 'document', 'localStorage', 'fetch',
      composeClientBody() + '\nreturn openCreatorRecord')({}, () => React, document, localStorage, fetch)
    const started = await run('first', { id: 'motion', title: '拾音' })
    assert.equal(started.project.title, '练习-拾音')
    creatorRemember('first', started.path, 'motion', 2, undefined, started.projectId)
    const progress = creatorHistory('first')[0]
    assert.equal(progress.projectId, started.projectId)
    const reopened = await run('second', null, { ...progress, path: 'ignored.drawai' })
    assert.equal(reopened.project.id, started.project.id)
    assert.equal(reopened.path, started.path)
    assert.deepEqual(readdirSync(one.header.cwd), [])
    assert.deepEqual(readdirSync(two.header.cwd), [])
    assert.equal((await run('second', { id: 'motion', title: '拾音' })).project.title, '练习-拾音 2')
    console.log('PASS 真实客户端创作中心与插件工程库往返，跨工作区练习无副本')
  } finally { fixture.dispose(); rmSync(base, { recursive: true, force: true, maxRetries: 6 }) }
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
console.log('check-creator-center: OK (welcome notice, navigation, graded exercises, film recreations, shot timing, session progress, packaged media and ranges)')
