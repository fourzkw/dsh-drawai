// 全局创作中心与会话内画布的桥。导航是一次性的，学习记录按会话隔离。
const creatorPanelId = 'drawai'
const creatorMemory = new Map()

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
    typeof entry?.path === 'string' && /\.drawai$/i.test(entry.path)) : []
}

function creatorRemember(sessionId, path, lessonId, step) {
  if (!sessionId || !path || !/\.drawai$/i.test(path)) return
  const recent = creatorHistory(sessionId)
  const previous = recent.find((item) => item.path === path)
  const record = { ...previous, path }
  if (lessonId) Object.assign(record, { lessonId, step })
  creatorWrite('recent.' + sessionId, [record, ...recent.filter((item) => item.path !== path)].slice(0, 24))
}

function creatorSession(state) {
  return Object.values(state?.byId || {}).find((s) => s?.retainedBy?.mainView > 0)?.id || ''
}

function creatorExercise(id) {
  const lesson = creatorLessons.find((item) => item.id === id)
  if (lesson) return lesson
  const sample = creatorExamples.find((item) => item.id === id)
  if (sample) return { id: sample.id, title: sample.title, steps: [
    { title: '用这种风格做一支新片', text: '复制提示词，按自己的想法改写主题，发送到当前 DSH 会话。首次制作视频需准备运行时。', prompt: sample.prompt },
    { title: '预览并微调', text: '等 AI 做好预览后，打开剪辑工作台。播放一遍，选一个想调整的镜头，把修改意见告诉 AI。', workbench: true },
  ] }
}

function CreatorCoach({ sessionId, path, coach, onClose, onWorkbench }) {
  const [step, setStep] = React.useState(() =>
    creatorHistory(sessionId).find((item) => item.path === path)?.step ?? coach.step)
  const lesson = creatorExercise(coach.lessonId)
  if (!lesson || coach.path !== path) return null
  return React.createElement(CreatorLessonCoach, {
    lesson, step, onClose, onWorkbench,
    onStep: (index) => { setStep(index); creatorRemember(sessionId, path, lesson.id, index) },
    onHome: () => client.get('layout')?.selectPanel(creatorPanelId),
  })
}

// 右栏若已挂载则直接投递，否则由画布页首次挂载时接走。绝不把任务交给别的会话。
function receiveCreatorOpen(workspace, open) {
  workspace.creatorReceiver = open
  if (workspace.creatorPending) {
    const pending = workspace.creatorPending
    workspace.creatorPending = null
    open(pending.path, pending.coach)
  }
  return () => { if (workspace.creatorReceiver === open) workspace.creatorReceiver = null }
}

function revealCreatorCanvas(ctx, sessionId, record, onFailure) {
  const layout = ctx.get('layout')
  const sidebar = ctx.sidebarRight
  if (!layout?.selectPanel || !sidebar?.openTab) throw new Error('当前宿主未提供画布导航，请在右侧栏打开 DrawAI 画布。')
  // DSH 的全局面板和会话互斥，不能在 selectPanel(null) 前向 sidebarRight 写入。
  layout.selectPanel(null)
  let attempts = 0
  function reveal() {
    const mounted = sidebarSessionId(sidebar)
    if (!mounted && ++attempts < 80) { ctx.timeout(reveal, 50); return }
    if (mounted && mounted !== sessionId) return
    if (!mounted) { onFailure('会话仍未就绪，请在「我的创作」中重新打开练习。'); return }
    try {
      sidebar.openTab(KIND, { revealIfOpened: true })
      const workspace = canvasSessions.workspace(sessionId)
      const coach = record.lessonId ? { ...record, key: Date.now() } : null
      if (workspace.creatorReceiver) workspace.creatorReceiver(record.path, coach)
      else workspace.creatorPending = { path: record.path, coach }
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
    const removeIcon = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist', id: creatorPanelId, order: 50, label: 'DrawAI',
    }, CreatorMark))
    return () => { removeIcon?.(); removePage?.() }
  }))
}
