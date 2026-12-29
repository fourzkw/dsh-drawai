// 详情左侧保留课程顺序或样片播放器，右侧可来回查阅同一段内容。
function CreatorCourseMenu({ item, index, select }) {
  const h = React.createElement
  return h(React.Fragment, null,
    h('div', { className: 'dc-cover dc-' + item.id },
      h('small', null, drawaiT(item.category) + '　·　' + drawaiT(item.duration)),
      h('h2', null, drawaiT(item.title)), h(CreatorArt, { id: item.id })),
    h('p', { className: 'dc-description' }, drawaiT(item.summary)),
    h('div', { className: 'dc-outline', role: 'group', 'aria-label': drawaiT('课程大纲') },
      item.steps.map((step, i) => h('button', { key: i, type: 'button',
        'aria-current': i === index ? 'step' : undefined, onClick: () => select(i) },
        h('span', null, String(i + 1).padStart(2, '0')), drawaiT(step.title), creatorIcon('next', 14)))),
    item.id === 'edit' && h('p', { className: 'dc-material' },
      h('b', null, drawaiT('课前准备')), drawaiT('准备能选出三个镜头的探店实拍，建议共 15 秒以上。将视频随提示词发到 DSH，或放在工作区的素材目录中。')))
}

function CreatorFilmViewer({ item, player }) {
  const h = React.createElement
  const [failed, setFailed] = React.useState(false)
  const film = creatorArchive[item.id]
  const url = creatorMedia(item, 'mp4')
  const desktop = globalThis.location?.protocol === 'dsh-app:'
  const [src, setSrc] = React.useState(desktop ? undefined : url)
  // 桌面宿主可能把有长度的本地视频转成不可定位的流。复用画布播放器的有界缓存。
  React.useEffect(() => {
    if (!desktop) return
    const load = new AbortController()
    let cached
    videoPlayer.desktopRasterUrl(url, load.signal).then((source) => {
      if (load.signal.aborted) {
        if (source.startsWith('blob:')) URL.revokeObjectURL(source)
        return
      }
      cached = source
      setSrc(source)
    }).catch(() => { if (!load.signal.aborted) setSrc(url) })
    return () => {
      load.abort()
      if (cached?.startsWith('blob:')) URL.revokeObjectURL(cached)
    }
  }, [desktop, url])
  return h(React.Fragment, null,
    failed ? h('p', { role: 'alert' }, drawaiT('未能载入样片。更新插件后请完全退出并重启 DSH，再打开本页。')) :
      h('video', { ref: player, autoPlay: true, controls: true, playsInline: true,
        'aria-label': drawaiT('{title}样片', { title: drawaiT(item.title) }), poster: creatorMedia(item, 'jpg'),
        'data-portrait': film.h > film.w, onError: () => setFailed(true), src }),
    h('small', { className: 'dc-spec' }, drawaiT(item.style) + '　·　' + item.seconds + drawaiT(' 秒　·　') + film.w + '×' + film.h + '　·　' + film.fps + ' fps'),
    h('h2', null, drawaiT(item.title)),
    h('p', { className: 'dc-description' }, drawaiT(creatorFilmNotes[item.id].idea)))
}

function CreatorTimeline({ item, player }) {
  const h = React.createElement
  const notes = creatorFilmNotes[item.id]
  const [current, setCurrent] = React.useState(null)
  const [error, setError] = React.useState('')
  React.useEffect(() => {
    const video = player.current
    if (!video) return
    const sync = () => setCurrent(notes.shots.findLastIndex(([start]) => video.currentTime >= start))
    sync()
    video.addEventListener('timeupdate', sync)
    return () => video.removeEventListener('timeupdate', sync)
  }, [player, notes])
  function seek(i, start) {
    const video = player.current
    if (!video) { setError(drawaiT('样片暂时无法播放，仍可阅读下方分镜。')); return }
    if (!video.src) { setError(drawaiT('样片正在载入，请稍后再试。')); return }
    setError('')
    setCurrent(i)
    video.currentTime = start
    video.scrollIntoView({ block: 'nearest' })
    video.play().catch(() => setError(drawaiT('请在样片播放器中点播放。')))
  }
  return h('div', { className: 'dc-breakdown' },
    h('p', null, drawaiT('点击任一时间段，从这里播放样片。')),
    error && h('p', { role: 'alert' }, error),
    notes.shots.map(([start, title, text], i) => h('button', {
      type: 'button', key: start, 'aria-pressed': current === i, onClick: () => seek(i, start) },
      h('span', null, creatorIcon('play', 12, true), creatorShotRange(notes.shots, i, item.seconds)),
      h('b', null, drawaiT(title)), h('p', null, drawaiT(text)))),
    h('h3', null, drawaiT('画面与构图')), h('p', null, drawaiT(notes.visual)),
    h('h3', null, drawaiT('看动作')), h('p', null, drawaiT(notes.motion)),
    h('h3', null, drawaiT('声音设计')), h('p', null, drawaiT(notes.sound)))
}

function CreatorDetail({ item, close, start, resume, record, busy, warning, sessionId }) {
  const h = React.createElement
  const dialog = React.useRef(null)
  const player = React.useRef(null)
  const content = React.useRef(null)
  const course = !!item.steps
  const lesson = course ? item : creatorFilmExercise(item)
  const [options, change] = React.useState(() => creatorOptions(record))
  const [index, setIndex] = React.useState(0)
  const step = lesson.steps[course ? index : 0]
  const menu = [drawaiT('复刻提示词'), drawaiT('分镜拆解')]
  React.useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  function select(next) {
    setIndex(next)
    content.current.scrollTop = 0
  }
  return h('dialog', { ref: dialog, className: 'dc-detail' + (course ? ' dc-course-detail' : ''), 'aria-label': drawaiT(item.title),
    onCancel: (event) => { event.preventDefault(); close() },
    onClick: (event) => { if (event.target === dialog.current) close() } },
    h('div', { className: 'dc-detail-inner' },
      h('div', { className: 'dc-detail-head' },
        h('strong', null, h(CreatorMark, { size: 18 }), course ? drawaiT('学习中心') : drawaiT('作品案例')),
        h('button', { type: 'button', className: 'dc-close', 'aria-label': drawaiT('关闭详情'), disabled: busy, onClick: close }, creatorIcon('close', 19))),
      h('div', { className: 'dc-detail-body' },
        h('div', { className: 'dc-context' }, course
          ? h(CreatorCourseMenu, { item, index, select })
          : h(CreatorFilmViewer, { item, player })),
        h('div', { className: 'dc-study' },
          !course && h('div', { className: 'dc-switch', role: 'group', 'aria-label': drawaiT('作品学习内容') },
            menu.map((name, i) => h('button', { type: 'button', key: name, 'aria-pressed': index === i, onClick: () => select(i) }, name))),
          h('div', { className: 'dc-reading', ref: content, tabIndex: 0 },
            course || index === 0 ? h('div', { key: index },
              course && h('small', null, drawaiT('第 {index} 步 / 共 {count} 步', { index: index + 1, count: lesson.steps.length })),
              h('h3', null, drawaiT(step.title)),
              h('p', null, drawaiT(step.text)),
              h(CreatorPrompt, { step, options, change, allowFolder: item.id === 'edit' && index === 0 }))
              : h(CreatorTimeline, { item, player })))),

      h('div', { className: 'dc-detail-footer' },
        h('div', { className: 'dc-note' }, warning
          ? h('span', { role: 'alert' }, warning)
          : !sessionId ? drawaiT('请先在左侧工作区打开会话，再来创建练习。')
            : record ? drawaiT('继续练习会回到上次的画布和步骤。') : drawaiT('从第一步开始，使用独立画布。复制提示词后，在会话里确认并发送。')),
        h('div', { className: 'dc-actions' },
          record && h('button', { type: 'button', className: 'dc-primary', disabled: busy, onClick: () => resume(record, options) }, drawaiT('继续上次练习')),
          h('button', { type: 'button', className: record ? 'dc-border' : 'dc-primary', disabled: busy,
            onClick: () => start(item, null, options) },
            record ? drawaiT('另建练习') : course ? drawaiT('开始实战') : drawaiT('复刻样片'), creatorIcon('arrow'))))))
}
