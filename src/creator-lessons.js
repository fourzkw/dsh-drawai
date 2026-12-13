function CreatorLessonCoach({ lesson, step, onStep, onClose, onHome, onWorkbench, options, change }) {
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
      current?.prompt && h(CreatorPrompt, { step: current, compact: true, options, change,
        allowFolder: lesson.id === 'edit' && index === 0 }),
      current?.workbench && onWorkbench && h('button', { type: 'button', className: 'lesson-open',
        onClick: () => { setMini(true); onWorkbench() } }, '打开工作台看预览')),
    !mini && h('div', { className: 'lesson-actions' },
      index > 0 ? h('button', { type: 'button', onClick: () => onStep(index - 1) }, '上一步')
        : h('button', { type: 'button', onClick: onHome }, '创作中心'),
      h('button', { type: 'button', className: 'lesson-next', onClick: done ? onHome : () => onStep(index + 1) },
        done ? '回到创作中心' : index === total - 1 ? '完成练习' : '下一步')))
}
