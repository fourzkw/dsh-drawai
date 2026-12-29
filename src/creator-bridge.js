// 全局创作中心与会话内画布的桥。导航是一次性的，学习记录按会话隔离。
const creatorPanelId = 'drawai'
const creatorMemory = new Map()
let creatorLearningRequest = null
let creatorOpenLearning = null

function creatorRead(key, fallback) {
  if (creatorMemory.has(key)) return creatorMemory.get(key)
  try {
    const value = JSON.parse(localStorage.getItem('drawai.center.v1.' + key))
    if (Array.isArray(value)) return value
  } catch { /* 禁用本地存储时仍支持当前页面内的学习记录。 */ }
  return fallback
}

function creatorWrite(key, entries) {
  try { localStorage.setItem('drawai.center.v1.' + key, JSON.stringify(entries)) }
  catch { creatorMemory.set(key, entries) }
}

function creatorHistory(sessionId) {
  return sessionId ? creatorRead('recent.' + sessionId, []).filter((entry) =>
    typeof entry?.path === 'string' && /\.drawai$/i.test(entry.path)).map((entry) => {
    // 旧样片第 2 步是改稿。升级后回到同一工程的复刻提示词，已完成的记录仍为完成。
    if (!entry.level || !creatorExamples.some((film) => film.id === entry.lessonId)) return entry
    const { level, ...record } = entry
    return { ...record, step: entry.step >= 2 ? 1 : 0 }
  }) : []
}

function creatorRemember(sessionId, path, lessonId, step, options, projectId) {
  if (!sessionId || !path || !/\.drawai$/i.test(path)) return
  const recent = creatorHistory(sessionId)
  const previous = recent.find((item) => item.path === path)
  const record = { ...previous, path }
  if (projectId) record.projectId = projectId
  if (lessonId) Object.assign(record, { lessonId, step })
  if (options && creatorLessons.some((item) => item.id === lessonId)) {
    record.level = options.level
    if (lessonId === 'edit') record.folder = options.folder
  }
  creatorWrite('recent.' + sessionId, [record, ...recent.filter((item) => item.path !== path)].slice(0, 24))
}

function creatorSession(state) {
  return Object.values(state?.byId || {}).find((s) => s?.retainedBy?.mainView > 0)?.id || ''
}

function creatorExercise(id) {
  const lesson = creatorLessons.find((item) => item.id === id)
  if (lesson) return lesson
  const sample = creatorExamples.find((item) => item.id === id)
  if (sample) return creatorFilmExercise(sample)
}

function CreatorCoach({ sessionId, path, coach, onClose, onWorkbench }) {
  drawaiUseLocale(React)
  const [saved] = React.useState(() => creatorHistory(sessionId).find((item) => item.path === path) || coach)
  const [step, setStep] = React.useState(saved.step)
  const [options, setOptions] = React.useState(() => creatorOptions(saved))
  const lesson = creatorExercise(coach.lessonId)
  if (!lesson || coach.path !== path) return null
  return React.createElement(CreatorLessonCoach, {
    lesson, step, onClose, onWorkbench, options,
    change: (next) => { setOptions(next); creatorRemember(sessionId, path, lesson.id, step, next) },
    onStep: (index) => { setStep(index); creatorRemember(sessionId, path, lesson.id, index, options) },
    onHome: () => client.get('layout')?.selectPanel(creatorPanelId),
  })
}

// 右栏若已挂载则直接投递，否则由画布页首次挂载时接走。绝不把任务交给别的会话。
function receiveCreatorOpen(workspace, open) {
  workspace.creatorReceiver = open
  if (workspace.creatorPending) {
    const pending = workspace.creatorPending
    workspace.creatorPending = null
    open(pending.path, pending.coach, pending.project)
  }
  return () => { if (workspace.creatorReceiver === open) workspace.creatorReceiver = null }
}

function revealCreatorCanvas(ctx, sessionId, record, onFailure) {
  const layout = ctx.get('layout')
  const sidebar = ctx.sidebarRight
  if (!layout?.selectPanel || !sidebar?.openTab) throw new Error(drawaiT('当前宿主未提供画布导航，请在右侧栏打开 DrawAI 画布。'))
  // DSH 的全局面板和会话互斥，不能在 selectPanel(null) 前向 sidebarRight 写入。
  layout.selectPanel(null)
  let attempts = 0
  function reveal() {
    const mounted = sidebarSessionId(sidebar)
    if (!mounted && ++attempts < 80) { ctx.timeout(reveal, 50); return }
    if (mounted && mounted !== sessionId) return
    if (!mounted) { onFailure(drawaiT('会话仍未就绪，请在「我的创作」中重新打开练习。')); return }
    try {
      sidebar.openTab(KIND, { revealIfOpened: true })
      const workspace = canvasSessions.workspace(sessionId)
      const coach = record.lessonId ? { ...record, key: Date.now() } : null
      if (workspace.creatorReceiver) workspace.creatorReceiver(record.path, coach, record.project)
      else workspace.creatorPending = { path: record.path, coach, project: record.project }
    } catch (error) {
      if (/no session surface is mounted/.test(error.message) && ++attempts < 80) ctx.timeout(reveal, 50)
      else onFailure(error.message)
    }
  }
  ctx.timeout(reveal, 0)
}

function registerCreatorCenter(ctx) {
  // 两个槽都可用时才显示入口。缺少全局面板的老宿主仍能用右侧画布。
  ctx.effect(() => ctx.slots.inject('main', () => {
    const removePage = ctx.slots.register({ name: 'main', key: creatorPanelId }, CreatorCenter)
    const removeIcon = ctx.slots.inject('sidebar.panellist', () => {
      const unregister = ctx.slots.register({
        name: 'sidebar.panellist', id: creatorPanelId, order: 50, label: 'DrawAI',
      }, CreatorMark)
      const layout = ctx.get?.('layout')
      if (layout?.selectPanel) creatorOpenLearning = (request) => {
        creatorLearningRequest = request
        layout.selectPanel(creatorPanelId)
      }
      return () => { creatorOpenLearning = null; creatorLearningRequest = null; unregister?.() }
    })
    return () => { removeIcon?.(); removePage?.() }
  }))
}
