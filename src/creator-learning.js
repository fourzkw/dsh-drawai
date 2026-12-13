// 样片档案只供阅读。新的分级练习依据成片重新写，绝不把原工程的历史指令送到跟做面板。
const creatorLevels = { quick: '快速体验', prompt: '标准创作', pro: '专业制作' }
const creatorDefaultFolder = '探店素材/'
const creatorSources = {
  '01-flat-vector': { revision: '首版提示音过密。后续把 31 条提示音减到 5 条，移除贯穿整片的玻璃长音，改用轻拨弦铺底。画面、文字和约 11 秒的时长都保留。' },
  '02-line-art': { label: '原始提示词', note: '先试做贝壳变成小鱼的短预览，再完成约 12 秒的主片。单线贝壳最后更像海螺，鱼尾和水母的线条还有少量交叉。' },
  '03-isometric': { revision: '原版在约 4.5 秒和 9.5 秒处短暂变暗。复查切点前后的相邻帧后，另做了一版来消除闪动。这里展示修订版，保留了原音轨和约 12 秒的时长。' },
  '05-cel-boil': { label: '原稿整理版', note: '以创作会话为基础，更新了参考帧的读取方式，并替换了本机路径。' },
  '06-collage': { label: '创作记录 · 路径已整理', note: '制作时缺少部分抠图与纸张素材，改用原创 Canvas2D 素材。贴纸停顿较多，自动检查曾报告动能偏低。' },
  '08-morph': { label: '工程整理版', note: '根据画布中留存的创作描述、分镜表和风格设置整理，未保留完整对话原文。' },
}

function creatorShotRange(shots, i, end) {
  return shots[i][0] + '–' + (shots[i + 1]?.[0] ?? end) + ' 秒'
}

function creatorFilmExercise(item) {
  const { id, title, style, duration } = item
  const film = creatorArchive[id]
  const notes = creatorFilmNotes[id]
  const { idea, shots, visual, motion, sound, revision, why } = notes
  const seconds = Math.round(film.duration)
  const aspect = film.w > film.h ? '16:9 横屏' : '9:16 竖屏'
  const brief = '用 DrawAI 在当前练习画布的剪辑工程制作 ' + duration + '的' + style + '动画《' + title + '》，' + aspect + '。'
  const breakdown = shots.map(([start, label, body], i) => creatorShotRange(shots, i, seconds) + ' · ' + label + '\n' + body).join('\n\n')
  const beats = shots.map(([start, label]) => start + ' 秒起' + label).join('，') + '。'
  const output = '保留可编辑的工程，完成后打开预览。'
  const scope = '先读取当前练习工程，只改这一版。'
  return { id, title, steps: [
    {
      title: '按样片的节奏做初稿',
      text: '先看样片的开头和结尾。将下方提示词发到当前会话，让 AI 实际制作同题动画。首次使用视频功能需准备运行时。',
      quick: brief + item.summary + '依次完成「' + shots.map(([, label]) => label).join(' → ') + '」。' + output,
      prompt: [brief + '请先检查运行环境，直接制作可编辑初稿。', '创作思路\n' + idea,
        '画面与时间安排\n' + visual + '\n' + beats, '声音与交付\n' + sound + '先出样片，检查首尾帧、标题和转场。' + output].join('\n\n'),
      pro: [brief + '按 ' + film.w + '×' + film.h + '、' + film.fps + ' fps 制作。先确认视频运行时和 FFmpeg 就绪。读取内置风格 ' + id + ' 的设计说明，直接在时间线上完成制作，保留已有素材。',
        '创作目标\n' + idea, '画面与构图\n' + visual, '分镜与时间安排\n' + breakdown,
        '动作衔接\n' + motion, '声音设计\n' + sound + '让声音跟随画面中的关键动作，单独保留可调音轨。',
        '检查与交付\n先预览开场、动作衔接和收尾，检查主体遮挡、文字裁切和闪帧。发现问题只修对应镜头，再看一遍相同时间点。说明实际检查过的画面和声音，未能试听时明确标注。' + output].join('\n\n'),
      why: '把「' + shots[0][1] + '」和「' + shots.at(-1)[1] + '」落实到时间点，AI 才知道哪些动作需要先发生。' + motion,
      check: '对照「' + shots[1][1] + '」前后两帧，观察主体的位置、速度和视线是否连贯。片尾也要留出看清画面的时间。',
    },
    {
      title: '只改一个细节', workbench: true,
      text: '先看初稿，再把这条修改意见发给 AI。若你的版本不同，可以把动作名称和时间换成实际内容。',
      quick: revision + '更新预览。',
      prompt: scope + revision + '先保留修改前的预览，再给我同一时间段的新版，说明改动前后的差别。',
      pro: [scope + '保留原版，读取时间线并定位与下面要求对应的镜头。若找不到对应动作，先告诉我可选的片段，暂不改动。',
        '改稿要求\n' + revision, '判断标准\n' + why,
        '复核\n只调整受影响的片段。查看修改段的开头、动作峰值与衔接处，对比前后相同时间点，检查相邻画面和声音没有错位。保留可编辑工程，打开新版预览，并说明调整了哪几秒。'].join('\n\n'),
      why, check: '对照同一段的两个版本。能看出指定的变化吗？检查没有要求变化的区域和总时长是否保持一致。',
    },
  ] }
}

function creatorOptions(record) {
  return {
    level: Object.hasOwn(creatorLevels, record?.level) ? record.level : 'prompt',
    folder: typeof record?.folder === 'string' ? record.folder : '',
  }
}

function creatorText(step, options) {
  const text = step[options.level] || step.prompt
  const folder = options.folder.trim() || creatorDefaultFolder
  return text.replaceAll(creatorDefaultFolder, () => folder)
}

function CreatorCopy({ text, label = '复制提示词' }) {
  const [status, setStatus] = React.useState(null)
  const current = status?.text === text ? status : null
  React.useEffect(() => {
    if (status) return client.timeout(() => setStatus(null), 2400)
  }, [status])
  const copy = () => writeClipboardText(text).then(
    () => setStatus({ text, ok: true }), () => setStatus({ text, ok: false }))
  return React.createElement('button', { type: 'button', className: 'dc-copy', onClick: copy, 'aria-live': 'polite' },
    creatorIcon(current?.ok ? 'check' : 'copy', 14), current ? (current.ok ? '已复制' : '请选中文字复制') : label)
}

function CreatorPrompt({ step, options, change, compact = false, allowFolder = false }) {
  const h = React.createElement
  const text = creatorText(step, options)
  const [open, setOpen] = React.useState(false)
  const fold = compact && text.length > 120
  return h('section', { className: 'dc-prompt' },
    allowFolder && h('label', { className: 'dc-folder' }, '工作区内的素材位置',
      h('input', { type: 'text', value: options.folder, placeholder: creatorDefaultFolder, maxLength: 240,
        onChange: (e) => change({ ...options, folder: e.target.value }) }),
      h('small', null, '填相对路径即可。这里仅替换提示词里的文件夹名，不会上传文件。')),
    h('div', { className: 'dc-levels', role: 'group', 'aria-label': '提示词版本' },
      Object.entries(creatorLevels).map(([level, name]) => h('button', { type: 'button', key: level,
        'aria-pressed': options.level === level, onClick: () => { setOpen(false); change({ ...options, level }) } }, name))),
    h('div', { className: 'dc-script' },
      h('div', { className: 'dc-script-bar' },
        h('span', null, '发给 AI', ' · ', text.length, ' 字'), h(CreatorCopy, { text })),
      h('div', { className: 'dc-verbatim', 'data-folded': fold && !open }, text),
      fold && h('button', { className: 'dc-expand', type: 'button', 'aria-expanded': open, onClick: () => setOpen(!open) },
        open ? '收起全文' : '展开全文')),
    h('details', { className: 'dc-reason', open: !compact },
      h('summary', null, '为什么这样写？'), h('p', null, step.why)),
    h('div', { className: 'dc-verify' }, creatorIcon('check', 15), h('div', null, h('b', null, '看结果　'), step.check)))
}

// 「改稿练习」中的两句话保持同一修改目标，便于比较需求范围与验收方式。
const creatorFeedback = [
  ['edit', '开头有点拖。', '只剪掉开头等待的部分，让第一滴咖啡落下前约 0.3 秒成为起点。把同步的原声和字幕一起前移，后面的镜头顺序不动。先给我看前 3 秒。',
    '把「拖」换成看得见的动作。提前留一点时间，观众才看得清咖啡从哪里流下来。'],
  ['motion', '店名看不清。', '店名在第 5 秒前完全出现，最后 1 秒定格。总长仍为 6 秒，山峰和咖啡杯的出现顺序不变。给我看片尾 2 秒。',
    '给出文字完全出现的时间和停留时长，避免 AI 只把字号放大。'],
  ['coffee', '优惠再突出一点。', '只改选中的「全场八折」。字号放大约 20%，用深橘色粗体，仍与标题居中对齐。店名、日期和插画都不要移动。',
    '指出修改对象、幅度和保留项，用户自己排过的版面就有了明确的保护范围。'],
]

function CreatorFeedback() {
  const h = React.createElement
  const [index, setIndex] = React.useState(0)
  const [, before, after, reason] = creatorFeedback[index]
  return h('section', { className: 'dc-feedback' },
    h('div', { className: 'dc-feedback-head' }, h('h2', null, '怎样让 AI 只改一处'),
      h('div', { className: 'dc-levels', role: 'group', 'aria-label': '改稿任务' },
        creatorFeedback.map(([id], i) => h('button', { type: 'button', key: id, 'aria-pressed': index === i,
          onClick: () => setIndex(i) }, creatorLessons.find((lesson) => lesson.id === id).category)))),
    h('div', { className: 'dc-compare' },
      h('div', null, h('small', null, '第一反应'), h('strong', null, '“' + before + '”')),
      creatorIcon('arrow', 21),
      h('div', null, h('small', null, '具体改法'), h('p', null, after))),
    h('div', { className: 'dc-feedback-foot' }, h('p', null, reason), h(CreatorCopy, { text: after, label: '复制改稿要求' })))
}
