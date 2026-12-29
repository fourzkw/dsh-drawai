// 公告和插件版本分开。仅在需要重新告知用户时更新这一项。
const creatorAnnouncement = 'welcome-1'
const creatorProjectUrl = 'https://github.com/fourzkw/dsh-drawai'
const creatorRecommendations = [
  { id: 'train', name: '四季列车', description: 'DSH 四季动态壁纸插件', href: 'https://github.com/fourzkw/four-seasons-train#deepseek-harness' },
  { id: 'pet', name: '灵伴 LingPet', description: '跟随 AI 工作状态的 Windows 桌宠', href: 'https://github.com/fourzkw/lingpet' },
]

function creatorAnnouncementSeen() {
  return creatorRead('announcements', []).includes(creatorAnnouncement)
}

function useCreatorWelcome(container, eligible) {
  const [visible, setVisible] = React.useState(false)
  React.useEffect(() => {
    const node = container.current
    if (!node || !eligible || visible || creatorAnnouncementSeen()) return
    // 右栏可能在后台预挂载。等用户实际看到入口，也避免叠在宿主或课程的弹窗之上。
    const offer = () => {
      if (!node.isConnected || !node.getClientRects().length || document.hidden || creatorAnnouncementSeen()) return
      if (document.querySelector('dialog[open], [aria-modal="true"]:not([aria-hidden="true"])')) return
      setVisible(true)
    }
    const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) offer()
    }) : null
    if (observer) observer.observe(node)
    else offer()
    document.addEventListener('visibilitychange', offer)
    return () => { observer?.disconnect(); document.removeEventListener('visibilitychange', offer) }
  }, [container, eligible, visible])
  function dismiss() {
    if (!creatorAnnouncementSeen()) creatorWrite('announcements', [creatorAnnouncement])
    setVisible(false)
  }
  return { visible, show: () => setVisible(true), dismiss }
}

// 本地矢量插画，首次打开不依赖后端的样片路由，也不向外站加载图片。
function CreatorWelcomeArt() {
  const h = React.createElement
  const path = (d, fill, props) => h('path', { d, fill, ...props })
  const line = (d, stroke, strokeWidth, props) => path(d, 'none', { stroke, strokeWidth, strokeLinecap: 'round', ...props })
  const box = (x, y, width, height, rx, fill) => h('rect', { x, y, width, height, rx, fill })
  const dot = (cx, cy, r, fill) => h('circle', { cx, cy, r, fill })
  const sparkle = (x, y, s, fill) => path('M0-13Q1-1 12 0Q1 1 0 13Q-1 1-12 0Q-1-1 0-13Z', fill,
    { transform: 'translate(' + x + ' ' + y + ') scale(' + s + ')' })
  return h('svg', { className: 'dw-art', viewBox: '0 0 300 180', fill: 'none', 'aria-hidden': true },
    line('M9 127C-7 42 280-15 267 62C256 118 85 188 52 143', '#a69adb', 1.5, { strokeDasharray: '4 6' }),
    sparkle(51, 39, .8, '#8870df'), sparkle(232, 134, 1, '#fff'), sparkle(280, 89, .62, '#a187f8'),
    h('g', { transform: 'translate(106 32) rotate(12 68 50)' },
      box(1, 4, 131, 99, 12, '#9b8bd8'), box(0, 0, 131, 99, 12, '#fffefb'),
      box(7, 7, 117, 78, 6, '#ffcf9b'), dot(89, 34, 17, '#fa7f54'),
      path('M7 71 34 38 75 73 91 55 124 79Q124 85 118 85H13Q7 85 7 79Z', '#7652c6'),
      path('M7 79 39 62 71 71 101 51 124 68V79Q124 85 118 85H13Q7 85 7 79Z', '#483384')),
    h('g', { transform: 'translate(54 63) rotate(-11 64 44)' },
      box(0, 4, 127, 87, 11, '#4332a3'), box(0, 0, 127, 87, 11, '#7760ec'),
      box(8, 8, 111, 55, 6, '#312969'),
      line('M11 75H114', '#aea0fb', 4), line('M11 75H68', '#fffefa', 4), dot(68, 75, 4, '#fff'),
      path('M57 24Q54 22 54 26V46Q54 49 57 47L74 37Q77 35 74 33Z', '#fff')),
    h('g', { transform: 'translate(95 43) rotate(-12)' },
      path('M0-30 9-11 30-8 15 8 18 29 0 19-20 29-16 7-30-9-9-11Z', '#ed8f3a', { stroke: '#ed8f3a', strokeWidth: 7, strokeLinejoin: 'round' }),
      path('M0-34 9-15 30-12 15 4 18 25 0 15-20 25-16 3-30-13-9-15Z', '#ffda62', { stroke: '#ffda62', strokeWidth: 7, strokeLinejoin: 'round' }),
      line('M-6-14 0-27', '#fff5b2', 4)),
    line('M18 152C109 101 128 195 263 99', '#fbfafc', 5),
    line('M18 152C109 101 128 195 263 99', '#583bd5', 2.5),
    dot(18, 152, 4, '#6344d9'), dot(263, 99, 4, '#6344d9'),
    h('g', { transform: 'translate(188 138) rotate(-10)' },
      path('M0 0 6 36 15 26 24 42 32 37 22 22 36 20Z', '#262049', { stroke: '#fff', strokeWidth: 3, strokeLinejoin: 'round' })))
}

function CreatorProjectIcon({ id }) {
  const h = React.createElement
  return h('svg', { viewBox: '0 0 44 44', width: 44, height: 44, 'aria-hidden': true },
    h('rect', { width: 44, height: 44, rx: 12, fill: id === 'train' ? '#d3eee7' : '#ffe4cf' }),
    id === 'train' ? h('g', null,
      h('path', { d: 'M11 36l7-10h8l7 10M13 33h18', fill: 'none', stroke: '#317165', strokeWidth: 2.4, strokeLinecap: 'round' }),
      h('rect', { x: 11, y: 8, width: 22, height: 23, rx: 6, fill: '#23655f' }),
      h('path', { d: 'M14 14h7v7h-7zm9 0h7v7h-7z', fill: '#f5ffff' }),
      h('path', { d: 'M19 11h6M16 26h1m10 0h1', stroke: '#ffdb74', strokeWidth: 2.8, strokeLinecap: 'round' })) :
      h('g', null,
        h('path', { d: 'M10 21 9 10q1-3 10 4h6q9-7 10-4l-1 11q6 14-12 14T10 21', fill: '#fffaf3', stroke: '#8c4f37', strokeWidth: 2.1, strokeLinejoin: 'round' }),
        h('path', { d: 'M16 22v2m12-2v2m-9 3q3 4 6 0', stroke: '#8c4f37', strokeWidth: 2.4, strokeLinecap: 'round', fill: 'none' })))
}

function CreatorWelcome({ dismiss, onLearn, canvas }) {
  drawaiUseLocale(React)
  const h = React.createElement
  const dialog = React.useRef(null)
  React.useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  const external = { target: '_blank', rel: 'noopener noreferrer' }
  const learn = (request = {}) => { dismiss(); onLearn(request) }
  return h('dialog', { ref: dialog, className: 'drawai-welcome', lang: drawaiLocale(), 'aria-label': drawaiT('欢迎使用 DrawAI'),
    onCancel: (e) => { e.preventDefault(); dismiss() },
    onClick: (e) => { if (e.target === dialog.current) dismiss() } },
    h('div', { className: 'dw-sheet' },
      // 原生 dialog 将焦点交给首个按钮，避免用户按回车时意外跳往外站。
      h('button', { type: 'button', className: 'dw-close', onClick: dismiss, 'aria-label': drawaiT('关闭欢迎公告') }, creatorIcon('close', 17)),
      h('div', { className: 'dw-scroll' },
        h('div', { className: 'dw-hero' },
          h(CreatorWelcomeArt),
          h('div', { className: 'dw-title' }, h('h2', null, drawaiT('欢迎使用 DrawAI')), h('span', null, 'v' + creatorPluginVersion)),
          h('p', null, drawaiT('从一句话开始，和 AI 一起画图、做动画、剪短片。')),
          h('a', { ...external, className: 'dw-star', href: creatorProjectUrl },
            creatorIcon('star', 17, true), drawaiT('在 GitHub 上点个 Star'), creatorIcon('external', 14))),
        h('div', { className: 'dw-body' },
          onLearn ? h(React.Fragment, null,
            h('div', { className: 'dw-start' },
              h('h3', null, drawaiT('选一件作品跟着做')),
              h('button', { type: 'button', onClick: () => learn({ examples: true }) },
                drawaiT('看 {count} 支样片', { count: creatorExamples.length }), creatorIcon('arrow', 15))),
            h('p', null, drawaiT('先打开工作区会话，选好课程后点「开始实战」，再把每一步的提示词发给 AI。')),
            h('div', { className: 'dw-lessons' }, creatorLessons.map((item) => h('button', {
              key: item.id, type: 'button', className: 'dw-card dw-' + item.id, onClick: () => learn({ lesson: item }) },
              h(CreatorArt, { id: item.id }), h('small', null, drawaiT(item.category) + ' · ' + drawaiT(item.duration)),
              h('strong', null, drawaiT(item.title)), creatorIcon('arrow', 17)))))
            : h(React.Fragment, null, h('h3', null, drawaiT('画出你的第一张图')),
              h('p', null, drawaiT('在「文件」中选择「新建画布」，然后在 DSH 会话里发送下面这句话。')),
              h('p', { className: 'dw-example' }, drawaiT(creatorLessons.find((item) => item.id === 'coffee').steps[0].quick))),
          h('h3', null, drawaiT('作者的其他作品')),
          h('div', { className: 'dw-projects' }, creatorRecommendations.map((item) => h('a', {
            key: item.id, ...external, href: item.href },
            h(CreatorProjectIcon, { id: item.id }),
            h('span', null, h('strong', null, drawaiT(item.name)), h('small', null, drawaiT(item.description))),
            creatorIcon('external', 16)))))),
      h('div', { className: 'dw-foot' },
        h('small', null, canvas ? drawaiT('仅首次自动弹出，可在「文件 → 欢迎与公告」重看') : drawaiT('仅首次自动弹出，可在顶部「公告」重看')),
        h('button', { type: 'button', className: 'dw-later', onClick: dismiss }, drawaiT('知道了')),
        onLearn ? h('button', { type: 'button', className: 'dw-primary', onClick: () => learn() }, drawaiT('进入学习中心'), creatorIcon('arrow'))
          : h('a', { ...external, className: 'dw-primary', href: 'https://fourzkw.github.io/dsh-drawai/styles/guide/' }, drawaiT('图文指南'), creatorIcon('external')))))
}
