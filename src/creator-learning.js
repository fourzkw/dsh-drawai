// 课程分三级。样片只提供一份按成片重新整理的复刻提示词，详情页与跟做面板共用。
const creatorLevels = { quick: '快速体验', prompt: '标准创作', pro: '专业制作' }

function creatorShotRange(shots, i, end) {
  return shots[i][0] + '–' + (shots[i + 1]?.[0] ?? end) + drawaiT(' 秒')
}

function creatorFilmExercise({ id, title, style, seconds }) {
  const { w, h, fps } = creatorArchive[id]
  const { idea, shots, visual, motion, sound, check } = creatorFilmNotes[id]
  const filmTitle = drawaiT(title)
  const aspect = w > h ? drawaiT('16:9 横屏') : drawaiT('9:16 竖屏')
  const breakdown = shots.map(([, label, body], i) => creatorShotRange(shots, i, seconds) + ' · ' + drawaiT(label) + '\n' + drawaiT(body)).join('\n\n')
  const prompt = [
    drawaiT('请用 DrawAI 在当前练习画布的剪辑工程里复刻《{title}》这支{style}动画。按原片 {w}×{h}、{aspect}、{fps} fps 制作，全长 {seconds} 秒（{frames} 帧）。无旁白。片名和分镜名只用于定位，画面文字以分镜中的原文为准。',
      { title: filmTitle, style: drawaiT(style), w, h, aspect, fps, seconds, frames: seconds * fps }),
    drawaiT('先检查视频运行时和 FFmpeg，用 mg_style 的 read 读取 {id}，按该风格的引擎要求制作。将以下分镜和文字作为复刻依据。若有原片可看，对照构图和动作重建，不能把样片或截图直接铺上主轨。保留已有作品和素材，遇到无关工程先停下说明。', { id }),
    drawaiT('创作意图\n') + drawaiT(idea),
    drawaiT('画面与材质\n') + drawaiT(visual),
    drawaiT('分镜与时间\n') + breakdown,
    drawaiT('运动与衔接\n') + drawaiT(motion),
    drawaiT('声音设计\n') + drawaiT(sound) + drawaiT('音乐与音效分轨，按画面动作对齐，避免削波。'),
    drawaiT('复核与交付\n') + drawaiT(check) + drawaiT('先看关键帧和各段交界处的连续预览，修正闪帧、遮挡和错字。保留可编辑的时间线、动画源文件和独立文字层。渲染整片到新的 MP4，完成后打开预览。核对实际输出的时长、帧率、画面和声音，列出工程与成片路径、与样片的差异及未能查看或试听的部分。'),
  ].join('\n\n')
  return { id, title: filmTitle, steps: [{
    title: drawaiT('复刻《{title}》', { title: filmTitle }), workbench: true,
    text: drawaiT('将完整提示词发到当前 DSH 会话。首次制作可能需要准备视频环境，完成后可对照原片分镜检查。'),
    prompt, check: drawaiT(check),
  }] }
}

function creatorOptions(record) {
  return {
    level: Object.hasOwn(creatorLevels, record?.level) ? record.level : 'prompt',
    folder: typeof record?.folder === 'string' ? record.folder : '',
  }
}

function creatorText(step, options) {
  if (!step.quick) return step.prompt
  const text = drawaiT(step[options.level] || step.prompt)
  const folder = options.folder.trim()
  return folder ? text.replace(drawaiT(creatorEditSource), () => drawaiT('本次只用当前工作区「{folder}」里的实拍视频。', { folder })) : text
}

function CreatorCopy({ text, label = drawaiT('复制提示词') }) {
  const [status, setStatus] = React.useState(null)
  const current = status?.text === text ? status : null
  React.useEffect(() => {
    if (status) return client.timeout(() => setStatus(null), 2400)
  }, [status])
  const copy = () => writeClipboardText(text).then(
    () => setStatus({ text, ok: true }), () => setStatus({ text, ok: false }))
  return React.createElement('button', { type: 'button', className: 'dc-copy', onClick: copy, 'aria-live': 'polite' },
    creatorIcon(current?.ok ? 'check' : 'copy', 14), current ? (current.ok ? drawaiT('已复制') : drawaiT('请选中文字复制')) : label)
}

function CreatorPrompt({ step, options, change, compact = false, allowFolder = false }) {
  const h = React.createElement
  const text = creatorText(step, options)
  const [open, setOpen] = React.useState(false)
  const fold = compact && text.length > 120
  return h('section', { className: 'dc-prompt' },
    allowFolder && h('label', { className: 'dc-folder' }, drawaiT('素材目录（可选）'),
      h('input', { type: 'text', value: options.folder, placeholder: drawaiT(creatorDefaultFolder), maxLength: 240,
        onChange: (e) => change({ ...options, folder: e.target.value }) }),
      h('small', null, drawaiT('留空时优先用本轮附件，其次用工作区的探店素材/。填写相对路径后只取该目录，不会上传文件。'))),
    step.quick && h('div', { className: 'dc-levels', role: 'group', 'aria-label': drawaiT('提示词版本') },
      Object.entries(creatorLevels).map(([level, name]) => h('button', { type: 'button', key: level,
        'aria-pressed': options.level === level, onClick: () => { setOpen(false); change({ ...options, level }) } }, drawaiT(name)))),
    h('div', { className: 'dc-script' },
      h('div', { className: 'dc-script-bar' },
        h('span', null, drawaiT('发给 AI'), ' · ', text.length, drawaiT(' 字')), h(CreatorCopy, { text })),
      h('div', { className: 'dc-verbatim', 'data-folded': fold && !open }, text),
      fold && h('button', { className: 'dc-expand', type: 'button', 'aria-expanded': open, onClick: () => setOpen(!open) },
        open ? drawaiT('收起全文') : drawaiT('展开全文'))),
    step.why && h('details', { className: 'dc-reason', open: !compact },
      h('summary', null, drawaiT('为什么这样写？')), h('p', null, drawaiT(step.why))),
    h('div', { className: 'dc-verify' }, creatorIcon('check', 15), h('div', null, h('b', null, drawaiT('看结果　')), drawaiT(step.check))))
}

// 「改稿练习」中的两句话保持同一修改目标，便于比较需求范围与验收方式。
const creatorFeedback = [
  ['edit', '中间那个镜头来晚了。', '把第一个剪点提前半秒，第二个剪点和总时长都别动。第二段从原片向前多取半秒，保留音画同步。余量不够先告诉我能调多少。给我看切换前后各一秒。',
    '只挪第一处切换，后面的动作就能留在原来的时刻。先看实际余量，避免靠变速补时间。'],
  ['motion', '店名看不清。', '只调整片尾的「山野咖啡」，让它最晚在第 5 秒完整出现，最后 1 秒位置稳定、清晰可读。保留前 4 秒、主体动作、背景和 6 秒总长。已经清楚就保留原版，给我看片尾 2 秒。',
    '给出文字完全出现的时间和停留时长，避免 AI 只把字号放大。'],
  ['coffee', '优惠再突出一点。', '只强调选中的「全场八折」，保持原来的对齐方式，尝试加粗或放大约 20%。挤到其他内容就少放大。店名、日期和插画不动，选区不对先停下。',
    '指出修改对象、幅度和保留项，用户自己排过的版面就有了明确的保护范围。'],
]

function CreatorFeedback() {
  const h = React.createElement
  const [index, setIndex] = React.useState(0)
  const [, before, after, reason] = creatorFeedback[index].map((text) => drawaiT(text))
  return h('section', { className: 'dc-feedback' },
    h('div', { className: 'dc-feedback-head' }, h('h2', null, drawaiT('怎样让 AI 只改一处')),
      h('div', { className: 'dc-levels', role: 'group', 'aria-label': drawaiT('改稿任务') },
        creatorFeedback.map(([id], i) => h('button', { type: 'button', key: id, 'aria-pressed': index === i,
          onClick: () => setIndex(i) }, drawaiT(creatorLessons.find((lesson) => lesson.id === id).category))))),
    h('div', { className: 'dc-compare' },
      h('div', null, h('small', null, drawaiT('第一反应')), h('strong', null, '“' + before + '”')),
      creatorIcon('arrow', 21),
      h('div', null, h('small', null, drawaiT('具体改法')), h('p', null, after))),
    h('div', { className: 'dc-feedback-foot' }, h('p', null, reason), h(CreatorCopy, { text: after, label: drawaiT('复制改稿要求') })))
}
