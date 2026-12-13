// 课程详情和画布跟做共用这份内容。练习从空白画布开始，提示词由用户确认后发到 DSH。
const creatorLessons = [
  {
    id: 'coffee', title: '山野咖啡开业海报', category: 'AI 绘图', duration: '5 分钟',
    summary: '和 AI 一起排版，亲手改优惠，再导出一张开业海报。',
    steps: [
      {
        title: '先排一张海报',
        text: '复制下面的提示词，粘贴到当前 DSH 会话并发送。画好后，点一下优惠文字，看看能否单独选中。',
        prompt: '请用 DrawAI 在当前练习画布上画一张竖版开业海报。暖白底，深棕色线条勾出一座山和一只咖啡杯。上方写「山野咖啡」，下方分两行写「周六开业」「第二杯半价」。三行字各用一个可编辑文字节点，给优惠留出足够空间。',
      },
      {
        title: '店主换了优惠',
        text: '双击「第二杯半价」，改成「全场八折」。点空白处结束编辑，等画布保存后再选中「全场八折」。',
      },
      {
        title: '让优惠一眼可见',
        text: '保持选中，把这条提示词发到 DSH 会话。缩小画布，看看改过的文字还够不够醒目。',
        prompt: '请在当前 DrawAI 画布里，只把选中的「全场八折」改成深橘色粗体，放大约 20%，保持居中。保留我修改过的文字，其他内容和位置不变。',
      },
      {
        title: '检查海报并导出',
        text: '用「视图 → 适应内容」检查海报四周有无裁切。点「导出」，范围选「当前页 · 全部可见图层」，格式选「PNG 图片」，再点「导出」。',
      },
    ],
  },
  {
    id: 'motion', title: '让咖啡标志动起来', category: 'MG 动画', duration: '8 分钟',
    summary: '把山峰、杯子和热气变成一段 6 秒的品牌片头。',
    steps: [
      {
        title: '准备动画环境',
        text: '把提示词发到当前 DSH 会话。首次使用可能要下载数百 MB 文件，等 AI 确认环境就绪再继续。',
        prompt: '请用 DrawAI 的 motion_setup 检查视频运行时和 FFmpeg。如有缺失，请准备好它们并再次检查。暂时不用制作动画。',
      },
      {
        title: '用一条线画出咖啡杯',
        text: '把提示词发到 DSH 会话。这节课会从头做一个标志，不需要准备图片。先等 AI 做好预览。',
        prompt: '请用当前 DrawAI 练习画布的剪辑工程制作一段 6 秒、16:9 的可编辑线条动画。暖白背景上，前 2 秒用深棕线条画出山峰，接着顺势勾出一只咖啡杯。第 4 秒起热气轻轻升起，杯下淡入「山野咖啡」。请生成预览，先不导出成片。',
      },
      {
        title: '给店名留一秒',
        text: '打开剪辑工作台播放一遍。再把下方提示词发到 DSH 会话，对比修改前后读完店名时的感受。',
        prompt: '请微调这段 DrawAI 动画。让「山野咖啡」在第 5 秒结束前完全显现，最后 1 秒定格。其余动作、配色和总时长不变。更新预览。',
        workbench: true,
      },
      {
        title: '检查首尾帧',
        text: '把播放头移到片尾，确认店名完整、画面没有突然变黑。若工作台显示「未保存」，先点它保存，再点「导出成片」。',
        workbench: true,
      },
    ],
  },
  {
    id: 'edit', title: '剪一支探店短片', category: '视频剪辑', duration: '10 分钟',
    summary: '从一段本地视频中挑出精彩片段，加一句探店字幕。',
    steps: [
      {
        title: '挑一段自己的视频',
        text: '准备一段 5 至 10 秒的本地 MP4，例如倒咖啡的过程。把下方提示词发到当前 DSH 会话，首次下载可能需要几分钟。',
        prompt: '请用 DrawAI 的 motion_setup 检查视频运行时和 FFmpeg，补齐缺失项并确认就绪。我将自己在工作台导入视频。',
      },
      {
        title: '把视频放上主轨',
        text: '打开剪辑工作台，在「素材」里点「导入本地视频」。选好文件后，把播放头移到开头，点这条素材的「＋ 主轨」。',
        workbench: true,
      },
      {
        title: '从动作开始剪',
        text: '播放视频，找到第一滴咖啡落下的瞬间。向右拖动主轨片段的左边缘，剪掉等待的部分。再拖右边缘，让镜头在动作结束时停住。',
        workbench: true,
      },
      {
        title: '加一句开场字幕',
        text: '把播放头移到开头，点「加字幕」。选中字幕，在「属性 → 文字」里输入「今天的第一杯」，点文字框外确认。拖动字幕右边缘让它停留约 2 秒。',
        workbench: true,
      },
      {
        title: '看一遍再出片',
        text: '收起跟做提示，完整播放一遍。确认字幕没有挡住主体，片尾没有多余空白。点「未保存」保存修改，再点「导出成片」。',
        workbench: true,
      },
    ],
  },
]

function CreatorLessonPrompt({ prompt }) {
  const [label, setLabel] = React.useState('复制提示词')
  const copy = () => writeClipboardText(prompt).then(
    () => setLabel('已复制，粘贴到 DSH 会话'),
    () => setLabel('请选中上方文字手动复制'),
  )
  return React.createElement('div', { className: 'lesson-prompt' },
    React.createElement('div', null, prompt),
    React.createElement('button', { type: 'button', onClick: copy, 'aria-live': 'polite' }, label))
}

function CreatorLessonCoach({ lesson, step, onStep, onClose, onHome, onWorkbench }) {
  const h = React.createElement
  const [mini, setMini] = React.useState(false)
  const total = lesson.steps.length
  const index = Math.max(0, Math.min(total, Math.trunc(step) || 0))
  const current = lesson.steps[index]
  const done = index === total
  const toggle = mini ? '展开跟做提示' : '收起跟做提示'
  const icon = (path) => h('svg', { width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': true },
    h('path', { d: path, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }))

  return h('aside', { className: 'drawai-lesson' + (mini ? ' is-mini' : ''), 'aria-label': '课程跟做', 'data-drawai-text': true },
    h('div', { className: 'lesson-top' },
      h('button', { type: 'button', className: 'lesson-title', 'aria-expanded': !mini, title: toggle,
        'aria-label': toggle + ' · ' + lesson.title, onClick: () => setMini(!mini) },
        icon(mini ? 'M3 10L8 5L13 10' : 'M3 6L8 11L13 6'),
        h('strong', null, lesson.title), h('span', null, done ? '已完成' : (index + 1) + ' / ' + total)),
      h('button', { type: 'button', className: 'lesson-close', title: '关闭跟做提示', 'aria-label': '关闭跟做提示',
        onClick: onClose }, icon('M4 4L12 12M4 12L12 4'))),
    !mini && h('div', { className: 'lesson-track', 'aria-hidden': true },
      h('div', { style: { width: (done ? 100 : 100 * (index + 1) / total) + '%' } })),
    !mini && h('div', { key: lesson.id + index, className: 'lesson-body', tabIndex: 0 },
      h('h3', { 'aria-live': 'polite' }, done ? '本课练习完成' : current.title),
      h('p', null, done ? '你可以留在这里继续调整作品，也可以回到创作中心挑选下一课。' : current.text),
      current?.prompt && h(CreatorLessonPrompt, { prompt: current.prompt }),
      current?.workbench && onWorkbench && h('button', { type: 'button', className: 'lesson-open',
        onClick: () => onWorkbench() }, '打开剪辑工作台')),
    !mini && h('div', { className: 'lesson-actions' },
      index > 0 ? h('button', { type: 'button', onClick: () => onStep(index - 1) }, '上一步')
        : h('button', { type: 'button', onClick: onHome }, '创作中心'),
      h('button', { type: 'button', className: 'lesson-next', onClick: done ? onHome : () => onStep(index + 1) },
        done ? '回到创作中心' : index === total - 1 ? '完成练习' : '下一步')))
}
