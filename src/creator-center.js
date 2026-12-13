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
      h('div', { className: 'dc-eyebrow' }, '精选作品', h('i'), sample.style, ' · ', sample.duration),
      h('h1', null, sample.title), h('p', null, sample.summary),
      h('div', { className: 'dc-actions' },
        h('button', { className: 'dc-play', onClick: () => show(sample) }, creatorIcon('play', 15, true), '观看作品'),
        h('button', { className: 'dc-try', disabled: busy, onClick: () => start(sample) }, '跟着制作', creatorIcon('arrow')))),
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
        h('small', null, creatorIcon('play', 11, true), item.duration)),
      h('span', { className: 'dc-caption' }, h('strong', null, item.title), h('span', null, item.style))),
    h('button', { className: 'dc-favorite', 'aria-label': (favorite ? '取消收藏' : '收藏') + item.title,
      'aria-pressed': favorite, onClick: () => toggle(item.id) }, creatorIcon('star', 17, favorite)))
}

function CreatorDetail({ item, close, start, resume, record, busy, warning, sessionId }) {
  const h = React.createElement
  const ref = React.useRef(null)
  const [copy, setCopy] = React.useState('复制提示词')
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const lesson = !!item.steps
  return h('dialog', { ref, className: 'dc-detail', 'aria-label': item.title,
    onCancel: (event) => { event.preventDefault(); close() },
    onClick: (event) => { if (event.target === ref.current && !busy) close() } },
    h('div', { className: 'dc-detail-inner' },
      h('button', { className: 'dc-close', 'aria-label': '关闭详情', onClick: close }, creatorIcon('close', 20)),
      !lesson && !failed && h('video', { autoPlay: true, controls: true, playsInline: true, poster: creatorMedia(item, 'jpg'),
        onError: () => setFailed(true), src: creatorMedia(item, 'mp4') }),
      !lesson && failed && h('p', { role: 'alert' }, '暂时无法播放这支样片，仍可复制下方提示词。'),
      h('div', { className: 'dc-detail-text' },
        h('div', { className: 'dc-muted' }, item.category || item.style, ' · ', item.duration),
        h('h2', null, item.title), h('p', null, item.summary),
        lesson ? h('ol', null, item.steps.map((step, i) =>
          h('li', { key: step.title }, h('b', null, i + 1, '　', step.title), h('p', null, step.text),
            step.prompt && h('blockquote', null, step.prompt)))) :
          h('div', null, h('b', null, '用这个风格做新作品'), h('blockquote', null, item.prompt))),
      h('div', { className: 'dc-detail-footer' },
        h('p', { className: 'dc-muted' }, sessionId ? '新练习会在当前会话工作区创建独立画布，提示词由你确认后发送。' : '在左侧工作区打开一个会话后，就可以创建练习画布。'),
        warning && h('p', { role: 'alert' }, warning),
        h('div', { className: 'dc-actions' },
          record && h('button', { className: 'dc-primary', disabled: busy, onClick: () => resume(record) }, '继续上次练习'),
          h('button', { className: record ? 'dc-border' : 'dc-primary', disabled: busy, onClick: () => start(item) },
            record ? '另建练习' : lesson ? '开始实战' : '跟着制作', creatorIcon('arrow')),
          !lesson && h('button', { className: 'dc-border', onClick: () => writeClipboardText(item.prompt).then(
            () => setCopy('已复制'), () => setCopy('请选中文字复制')) }, creatorIcon('copy'), copy)))))
}

function CreatorCenter(props) {
  const sessionId = typeof props.useSessions === 'function' ? props.useSessions(creatorSession) : sidebarSessionId(client.sidebarRight)
  return React.createElement(CreatorPage, { key: sessionId || 'none', sessionId })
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
  const page = React.useRef(null)
  const alive = React.useRef(true)
  React.useEffect(() => {
    creatorNotice = ''
    alive.current = true
    return () => { alive.current = false }
  }, [])
  function navigate(to) {
    setTab(to); setQuery(''); setWarning(''); page.current.scrollTop = 0
  }
  function show(item) { if (!busy) { setWarning(''); setDetail(item) } }
  function toggle(id) {
    const next = favorites.includes(id) ? favorites.filter((key) => key !== id) : [...favorites, id]
    creatorWrite('favorites', next); setFavorites(next)
  }
  function report(message) {
    if (alive.current) { setWarning(message); setBusy(false) }
    else creatorNotice = message
  }
  async function launch(item, record) {
    if (busy) return
    if (!sessionId) {
      report('请先从左侧工作区打开一个会话，再回到 DrawAI 开始练习。')
      return
    }
    setBusy(true); setWarning('')
    try {
      if (!record) {
        const name = (item ? '练习-' + item.title : '未命名画布') + '-' + Date.now().toString(36) + '.drawai'
        const result = await postCanvasAction('create', { sessionId, name })
        record = { path: result.path, lessonId: item?.id, step: 0 }
        creatorRemember(sessionId, record.path, record.lessonId, 0)
      } else {
        const result = await postCanvasAction('read', { sessionId, path: record.path, statOnly: true })
        if (!result.exists) { report('没有找到这份画布，它可能已改名或移走。可以从课程详情另建练习。'); return }
      }
      if (!alive.current) return
      setRecent(creatorHistory(sessionId))
      revealCreatorCanvas(client, sessionId, record, report)
    } catch (error) {
      report((record ? '未能打开画布，请检查文件是否仍在当前工作区。' : '创建失败，请确认当前会话已关联工作区。') + ' ' + error.message)
    }
  }
  const resume = (record) => launch(null, record)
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
  const matches = creatorExamples.filter((item) => (item.title + item.style + item.summary).toLowerCase().includes(query.trim().toLowerCase()))
  const saved = creatorExamples.filter((item) => favorites.includes(item.id))
  return h('div', { className: 'drawai-center', ref: page },
    h('div', { className: 'dc-page' },
      h('header', null,
        h('div', { className: 'dc-logo' }, h('span', null, h(CreatorMark, { size: 21 })), 'DrawAI'),
        h('nav', { 'aria-label': '创作中心' }, creatorNav.map((label, index) => h('button', { key: label,
          'aria-current': tab === index ? 'page' : undefined, onClick: () => navigate(index) }, label))),
        h('button', { className: 'dc-primary dc-new', disabled: busy, onClick: () => launch(null) }, creatorIcon('plus'), '新建画布')),
      warning && !detail && h('div', { className: 'dc-warning', role: 'alert' }, warning),
      tab === 0 && h(React.Fragment, null,
        h(CreatorHero, { show, start: launch, busy, obscured: !!detail }), section('快速入门', 1), courses,
        section('灵感广场', 2), gallery(creatorExamples.slice(3, 9))),
      tab === 1 && h(React.Fragment, null,
        section('学习中心'), h('p', { className: 'dc-intro' }, '为一家咖啡店设计开业海报、制作片头、剪辑短片。三节课都可以单独开始。'),
        courses, section('课程大纲'),
        creatorLessons.map((lesson) => h('button', { key: lesson.id, className: 'dc-row', onClick: () => show(lesson) },
          h('div', null, h('strong', null, lesson.title), h('span', null, lesson.steps.map((step) => step.title).join('　/　'))), creatorIcon('next')))),
      tab === 2 && h(React.Fragment, null,
        h('div', { className: 'dc-heading' }, h('h2', null, '作品案例'),
          h('label', null, creatorIcon('search'), h('input', { type: 'search', value: query,
            placeholder: '搜索作品或风格', 'aria-label': '搜索作品或风格', onChange: (e) => setQuery(e.target.value) }))),
        matches.length ? gallery(matches) : h('p', { className: 'dc-empty' }, '没有找到匹配的作品，试试「水墨」或「像素」。')),
      tab === 3 && h(React.Fragment, null,
        section('最近打开'), recent.length ? recent.map((record) => {
          const lesson = creatorExercise(record.lessonId)
          return h('button', { key: record.path, className: 'dc-row', title: record.path, disabled: busy, onClick: () => resume(record) },
            creatorIcon('file', 21), h('div', null, h('strong', null, tabLabelOf(record.path)),
              h('span', null, lesson ? record.step >= lesson.steps.length ? '已完成练习' :
                '继续练习 · ' + (record.step + 1) + ' / ' + lesson.steps.length + '　' + lesson.steps[record.step]?.title : '当前会话')),
            creatorIcon('next'))
        }) : h('p', { className: 'dc-empty' }, sessionId ? '当前会话还没有打开过画布。' : '从左侧工作区打开会话后，在这里继续练习。'),
        section('收藏的作品', 2), saved.length ? gallery(saved) : h('p', { className: 'dc-empty' }, '在作品封面点亮星标，就能在这里找到它。')),
      detail && h(CreatorDetail, { key: detail.id, item: detail, sessionId, busy, warning, start: launch, resume,
        record: recent.find((item) => item.lessonId === detail.id), close: () => show(null) })))
}
