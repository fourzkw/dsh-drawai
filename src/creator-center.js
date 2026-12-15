// 创作中心只在 DSH main 面板可见时渲染。所有预览均从同源读取。
function CreatorMark({ size = 18 }) {
  const h = React.createElement
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.8, strokeLinejoin: 'round', strokeLinecap: 'round', 'aria-hidden': true },
    h('path', { d: 'M3 21 6 9l6-3 6 6-3 6zM3 21l6.5-6.5M13 5l6 6' }),
    h('circle', { cx: 11, cy: 13, r: 2 }),
    h('path', { d: 'M19 1v6m-3-3h6' }))
}

function creatorIcon(icon, size = 16, fill = false) {
  const paths = {
    arrow: 'M4 12h16m-6-6 6 6-6 6', close: 'M6 6l12 12M18 6 6 18',
    prev: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', check: 'm4 13 5 5L20 6',
    star: 'M12 3l2.9 5.9 6.6 1-4.8 4.6 1.2 6.5L12 18l-5.9 3 1.2-6.5-4.8-4.6 6.6-1Z',
    play: 'M7 4v16l12-8z', pause: 'M7 5h3v14H7zM14 5h3v14h-3z',
    time: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
    file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4',
    copy: 'M9 9h11v12H9zM5 15H3V3h11v2', plus: 'M5 12h14M12 5v14',
    external: 'M6 18 18 6M7 6h11v11',
    announce: 'M4 8h4l11-5v17L8 15H4a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2ZM8 8v7m-4 0 2 6h4l-2-6m14-5v3',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  }
  return React.createElement('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: fill ? 'currentColor' : 'none',
    stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    React.createElement('path', { d: paths[icon] }))
}

// 三幅课程小画共用一个咖啡杯造型。直接画成矢量，在窄侧栏和高清屏均能保持清晰。
function CreatorArt({ id }) {
  const h = React.createElement
  const path = (d, fill, attr) => h('path', { d, fill, ...attr })
  const line = (d, stroke, strokeWidth = 2) => path(d, 'none', { stroke, strokeWidth, strokeLinecap: 'round' })
  const cup = (color) => h('g', { transform: 'translate(76 61)' },
    line('M38 1C80-4 61 35 32 32', color, 8),
    path('M-45-4H45L39 25Q32 46 0 46Q-32 46-39 25Z', color),
    h('ellipse', { cx: 0, cy: -4, rx: 45, ry: 9, fill: '#fff1d8' }),
    h('ellipse', { cx: 0, cy: -2, rx: 38, ry: 6, fill: '#603728' }),
    line('M-12-19q6-6 0-12t0-12M4-17q7-7 0-14t0-14', color, 3))
  const picture = id === 'coffee' ? h('g', { transform: 'rotate(-9 80 78)' },
    path('M24 16H136V158H24Z', '#ca653c'),
    path('M16 9H128V151H16Z', '#fff3d9'),
    h('circle', { cx: 86, cy: 52, r: 21, fill: '#fd975a' }),
    path('M16 96 56 44 95 96 111 70 128 93V113H16Z', '#436e57'),
    path('M16 102 40 85 63 113H16Z', '#83aa87'),
    line('M34 125H108M49 134H93', '#613e27', 4),
    path('M103 8l12-5 9 24-12 4Z', '#f7b965')) :
    id === 'motion' ? h('g', null,
      h('ellipse', { cx: 80, cy: 77, rx: 77, ry: 34, transform: 'rotate(-30 80 77)', fill: 'none', stroke: '#8f7ad9', strokeDasharray: '6 4', strokeWidth: 2 }),
      h('g', { transform: 'translate(1 11) rotate(8 76 60)' }, cup('#6748bf')),
      path('M133 12l5 13 13 5-13 5-5 13-4-13-12-5 12-5ZM28 97l4 9 9 4-9 3-4 10-3-10-9-3 9-4Z', '#fff')) :
      h('g', { transform: 'rotate(6 80 78)' },
        h('rect', { x: 5, y: 23, width: 150, height: 111, rx: 12, fill: '#225b50' }),
        path('M13 33H147V106H13Z', '#76bca2'),
        h('g', { transform: 'translate(24 27) scale(.7)' }, cup('#f9efd4')),
        line('M18 120H53M61 120H111M119 120H142', '#ecd673', 6),
        line('M80 107V130', '#fff', 2),
        path('M78 57v23l19-11.5Z', '#265c4e'))
  return h('svg', { className: 'dc-art', viewBox: '0 0 160 160', 'aria-hidden': true }, picture)
}

const creatorMedia = (item, ext) => '/drawai/creator-previews/' + item.id + '.' + ext
const creatorNav = ['探索发现', '学习中心', '作品案例', '我的创作']
let creatorNotice = ''

function CreatorHero({ show, start, busy, obscured }) {
  const h = React.createElement
  const [index, setIndex] = React.useState(0)
  const [paused, setPaused] = React.useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [hover, setHover] = React.useState(false)
  const sample = creatorExamples[index]
  const advance = (n) => setIndex((index + n + 3) % 3)
  React.useEffect(() => {
    if (paused || hover || obscured) return
    return client.timeout(() => advance(1), 8000)
  }, [index, paused, hover, obscured])
  const control = (name, icon, action) => h('button', { type: 'button', title: name, 'aria-label': name, onClick: action }, creatorIcon(icon, 15))
  return h('section', { className: 'dc-hero dc-hero-' + index, 'aria-label': '精选作品',
    onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
    onFocus: (event) => { if (event.target.matches(':focus-visible')) setPaused(true) } },
    h('img', { key: sample.id, className: 'dc-hero-cover', alt: '', src: creatorMedia(sample, 'jpg') }),
    hover && !paused && !obscured && h('video', { key: 'video-' + sample.id, className: 'dc-hero-cover',
      muted: true, loop: true, playsInline: true, autoPlay: true, 'aria-hidden': true,
      src: creatorMedia(sample, 'mp4'), poster: creatorMedia(sample, 'jpg') }),
    h('div', { className: 'dc-hero-text' },
      h('div', { className: 'dc-eyebrow' }, '精选作品', h('i'), sample.style, ' · ', sample.seconds + ' 秒'),
      h('h1', null, sample.title), h('p', null, sample.summary),
      h('div', { className: 'dc-actions' },
        h('button', { className: 'dc-play', onClick: () => show(sample) }, creatorIcon('play', 15, true), '观看作品'),
        h('button', { className: 'dc-try', disabled: busy, onClick: () => start(sample) }, '复刻样片', creatorIcon('arrow')))),
    h('div', { className: 'dc-hero-controls' },
      control(paused ? '开启轮播' : '暂停轮播', paused ? 'play' : 'pause', () => setPaused(!paused)),
      control('上一部', 'prev', () => advance(-1)),
      h('span', null, '0' + (index + 1), ' / 03'), control('下一部', 'next', () => advance(1))))
}

function CreatorSample({ item, show, favorite, toggle }) {
  const h = React.createElement
  const [playing, setPlaying] = React.useState(false)
  return h('article', { className: 'dc-sample' },
    h('button', { className: 'dc-sample-open', onClick: () => { setPlaying(false); show(item) },
      onPointerEnter: (event) => {
        if (event.pointerType === 'mouse' && !matchMedia('(prefers-reduced-motion: reduce)').matches) setPlaying(true)
      },
      onPointerLeave: () => setPlaying(false) },
      h('span', { className: 'dc-thumb' },
        h('img', { loading: 'lazy', src: creatorMedia(item, 'jpg'), alt: '' }),
        playing && h('video', { src: creatorMedia(item, 'mp4'), muted: true, autoPlay: true, playsInline: true, loop: true, onError: () => setPlaying(false) }),
        h('small', null, creatorIcon('play', 11, true), item.seconds + ' 秒')),
      h('span', { className: 'dc-caption' }, h('strong', null, item.title), h('span', null, item.style))),
    h('button', { className: 'dc-favorite', 'aria-label': (favorite ? '取消收藏' : '收藏') + item.title,
      'aria-pressed': favorite, onClick: () => toggle(item.id) }, creatorIcon('star', 17, favorite)))
}

function CreatorCenter(props) {
  const sessionId = typeof props.useSessions === 'function' ? props.useSessions(creatorSession) : sidebarSessionId(client.sidebarRight)
  return React.createElement(CreatorPage, { key: sessionId || 'none', sessionId })
}

// Single-use UI tickets never enter browser history. An old lesson record
// reopens its global identity through this session before touching the file.
async function openCreatorRecord(sessionId, item, record, sampleId) {
  if (record && !record.projectId) {
    const result = await postCanvasAction('read', { sessionId, path: record.path, statOnly: true })
    if (!result.exists) throw new Error('没有找到这份工作区画布，请检查文件是否已改名或移走。')
    return record
  }
  const library = await projectRequest(sessionId, 'list')
  if (library.enabled) {
    if (sampleId) {
      const project = await projectRequest(sessionId, 'example', { ticket: library.ticket, id: sampleId })
      return { path: project.path, projectId: project.id, project, step: 0 }
    }
    const base = item ? '练习-' + item.title : '未命名工程'
    let title = base
    for (let i = 2; library.projects.some((v) => v.title === title); i++) title = base + ' ' + i
    const project = record ? await projectRequest(sessionId, 'open', { ticket: library.ticket, id: record.projectId }) :
      await projectRequest(sessionId, 'create', { ticket: library.ticket, title })
    return { ...(record || { lessonId: item?.id, step: 0 }), path: project.path, projectId: project.id, project }
  }
  if (sampleId || record || !library.workspaceOnly) throw new Error(library.reason || '工程库不可用')
  const name = (item ? '练习-' + item.title : '未命名画布') + '-' + Date.now().toString(36) + '.drawai'
  const result = await postCanvasAction('create', { sessionId, name })
  return { path: result.path, lessonId: item?.id, step: 0 }
}

function CreatorPage({ sessionId }) {
  const h = React.createElement
  const [tab, setTab] = React.useState(0)
  const [detail, setDetail] = React.useState(null)
  const [favorites, setFavorites] = React.useState(() => creatorRead('favorites', []))
  const [query, setQuery] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [warning, setWarning] = React.useState(creatorNotice)
  const [recent, setRecent] = React.useState(() => creatorHistory(sessionId))
  const [library, setLibrary] = React.useState(null)
  const [filter, setFilter] = React.useState('')
  React.useEffect(() => {
    if (!sessionId) return
    let mounted = true
    function reload() {
      projectRequest(sessionId, 'list').then((result) => {
        if (mounted) setLibrary(result)
      }).catch((e) => { if (mounted) setLibrary({ enabled: false, reason: e.message }) })
    }
    reload()
    window.addEventListener('focus', reload)
    return () => { mounted = false; window.removeEventListener('focus', reload) }
  }, [sessionId, tab])
  const previous = recent.filter((v) => !v.projectId)
  const matchesProject = (v) => v.title.toLowerCase().includes(filter.toLowerCase().trim())
  const projects = (library?.projects || []).filter(matchesProject)
  const samples = (library?.samples || []).filter(matchesProject)
  const page = React.useRef(null)
  const welcome = useCreatorWelcome(page, !detail && !busy)
  const alive = React.useRef(true)
  React.useEffect(() => {
    creatorNotice = ''
    alive.current = true
    if (creatorLearningRequest) {
      learn(creatorLearningRequest)
      creatorLearningRequest = null
    }
    return () => { alive.current = false }
  }, [])
  function navigate(to) {
    setTab(to); setQuery(''); setWarning(''); page.current.scrollTop = 0
  }
  function show(item) { if (!busy) { setWarning(''); setDetail(item) } }
  function learn({ lesson, examples }) { navigate(examples ? 2 : 1); show(lesson || null) }
  function toggle(id) {
    const next = favorites.includes(id) ? favorites.filter((key) => key !== id) : [...favorites, id]
    creatorWrite('favorites', next); setFavorites(next)
  }
  function report(message) {
    if (alive.current) { setWarning(message); setBusy(false) }
    else creatorNotice = message
  }
  async function launch(item, record, options) {
    if (busy) return
    if (!sessionId) {
      report('请先从左侧工作区打开一个会话，再回到 DrawAI 开始练习。')
      return
    }
    setBusy(true); setWarning('')
    try {
      record = await openCreatorRecord(sessionId, item, record, options?.sampleId)
      if (!alive.current) return
      if (record.lessonId && options) {
        record = { ...record, ...options }
      }
      creatorRemember(sessionId, record.path, record.lessonId, record.step, options, record.projectId)
      setRecent(creatorHistory(sessionId))
      revealCreatorCanvas(client, sessionId, record, report)
    } catch (error) {
      report((record ? '未能打开画布。' : '创建失败。') + error.message)
    }
  }
  const resume = (record, options) => launch(null, record, options)
  const section = (title, target) => h('div', { className: 'dc-heading' }, h('h2', null, title),
    target !== undefined && h('button', { onClick: () => navigate(target) }, '查看全部', creatorIcon('arrow')))
  const gallery = (items) => h('div', { className: 'dc-grid' }, items.map((item) =>
    h(CreatorSample, { key: item.id, item, favorite: favorites.includes(item.id), toggle, show })))
  const courses = h('div', { className: 'dc-grid dc-lessons' }, creatorLessons.map((lesson) => {
    const record = recent.find((item) => item.lessonId === lesson.id)
    return h('button', { key: lesson.id, className: 'dc-course dc-' + lesson.id, onClick: () => show(lesson) },
      h('div', null, h('small', null, lesson.category),
        h('strong', null, lesson.title),
        h('span', null, creatorIcon('time', 13), lesson.duration, ' · ', record
          ? record.step >= lesson.steps.length ? '已完成' : '第 ' + (record.step + 1) + ' 步'
          : lesson.steps.length + ' 步')),
      h(CreatorArt, { id: lesson.id }))
  }))
  const matches = creatorExamples.filter((item) => (item.title + creatorArchive[item.id].title + item.style + item.summary).toLowerCase().includes(query.trim().toLowerCase()))
  const saved = creatorExamples.filter((item) => favorites.includes(item.id))
  return h('div', { className: 'drawai-center', ref: page },
    h('div', { className: 'dc-page' },
      h('header', null,
        h('div', { className: 'dc-logo' }, h('span', null, h(CreatorMark, { size: 21 })), 'DrawAI'),
        h('nav', { 'aria-label': '创作中心' }, creatorNav.map((label, index) => h('button', { key: label,
          'aria-current': tab === index ? 'page' : undefined, onClick: () => navigate(index) }, label))),
        h('div', { className: 'dc-tools' },
          h('button', { type: 'button', className: 'dc-announcements', title: '欢迎与公告', 'aria-label': '欢迎与公告',
            disabled: busy, onClick: welcome.show }, creatorIcon('announce', 17), h('span', null, '公告')),
          h('button', { className: 'dc-primary dc-new', disabled: busy || !!library?.readOnly || !!library?.choices, onClick: () => launch(null) },
            creatorIcon('plus'), library?.workspaceOnly ? '新建工作区画布' : '新建画布'))),
      library?.choices && !detail && h(LibraryPicker, { sessionId, catalog: library,
        onChange(data) { setLibrary(data); setWarning('') } }),
      warning && !detail && h('div', { className: 'dc-warning', role: 'alert' }, warning),
      tab === 0 && h(React.Fragment, null,
        h(CreatorHero, { show, start: launch, busy, obscured: !!detail || welcome.visible }), section('快速入门', 1), courses,
        section('灵感广场', 2), gallery(creatorExamples.slice(3, 9))),
      tab === 1 && h(React.Fragment, null,
        section('学习中心'), h('p', { className: 'dc-intro' }, '从一张海报到一支探店短片，练习给 AI 讲需求、看初稿和提修改。任选一课开始。'),
        courses, h(CreatorFeedback), section('跟着样片学分镜', 2), gallery(creatorExamples.slice(0, 3))),
      tab === 2 && h(React.Fragment, null,
        h('div', { className: 'dc-heading' }, h('h2', null, '作品案例'),
          h('label', null, creatorIcon('search'), h('input', { type: 'search', value: query,
            placeholder: '搜索作品或风格', 'aria-label': '搜索作品或风格', onChange: (e) => setQuery(e.target.value) }))),
        matches.length ? gallery(matches) : h('p', { className: 'dc-empty' }, '没有找到匹配的作品，试试「水墨」或「像素」。')),
      tab === 3 && h(React.Fragment, null,
        !library?.choices && library?.reason && h('p', { className: 'dc-warning' }, library.reason),
        library?.enabled && h(React.Fragment, null,
          h('div', { className: 'dc-heading' }, h('h2', null, '全局工程 · ' + projects.length),
            h('label', { className: 'dc-search' }, creatorIcon('search', 16),
              h('input', { value: filter, type: 'search', placeholder: '搜索工程名称', 'aria-label': '搜索全局工程',
                onChange: (e) => setFilter(e.target.value) }))),
          projects.map((project) => {
            const record = recent.find((v) => v.projectId === project.id)
            return h('button', { key: project.id, className: 'dc-row', disabled: busy || project.offline,
              'aria-label': '打开全局工程 ' + project.title, onClick: () => resume(record || { projectId: project.id }) },
              creatorIcon('file', 21), h('div', null, h('strong', null, project.title),
                h('span', null, project.offline ? '工程离线' : (project.lastOpened || '').slice(0, 10) +
                  (record?.lessonId ? ' · 继续练习' : ''))), creatorIcon('next'))
          }),
          !projects.length && !samples.length && h('p', { className: 'dc-empty' }, filter ? '没有匹配的工程。' : '在这里新建画布后，所有本机工作区都可以直接打开。'),
          samples.length > 0 && section('可编辑的示例'),
          samples.map((s) =>
            h('button', { key: s.id, className: 'dc-row', disabled: busy,
              'aria-label': '打开示例《' + s.name + '》', onClick: () => launch(null, null, { sampleId: s.id }) },
              creatorIcon('play', 21), h('div', null, h('strong', null, '示例工程 · ' + s.name),
                h('span', null, s.seconds + ' 秒 · ' + s.detail + ' 首次打开加入工程库。')), creatorIcon('next')))),
        (!library?.enabled || previous.length > 0) && section('工作区文件'),
        previous.length ? previous.map((record) => {
          const lesson = creatorExercise(record.lessonId)
          return h('button', { key: record.path, className: 'dc-row', title: record.path, disabled: busy, onClick: () => resume(record) },
            creatorIcon('file', 21), h('div', null, h('strong', null, tabLabelOf(record.path)),
              h('span', null, lesson ? record.step >= lesson.steps.length ? '已完成练习' :
                '继续练习 · ' + (record.step + 1) + ' / ' + lesson.steps.length + '　' + lesson.steps[record.step]?.title : '当前会话')),
            creatorIcon('next'))
        }) : !library?.enabled && h('p', { className: 'dc-empty' }, sessionId ? '当前会话还没有打开过画布。' : '从左侧工作区打开会话后，在这里继续练习。'),
        section('收藏的作品', 2), saved.length ? gallery(saved) : h('p', { className: 'dc-empty' }, '在作品封面点亮星标，就能在这里找到它。')),
      welcome.visible && h(CreatorWelcome, { dismiss: welcome.dismiss, onLearn: learn }),
      detail && h(CreatorDetail, { key: detail.id, item: detail, sessionId, busy, warning, start: launch, resume,
        record: recent.find((item) => item.lessonId === detail.id), close: () => show(null) })))
}
