// Browser-only task presentation. Execution and persistence belong to the host.
function BackgroundTaskPanel(props) {
  const [collapsed, setCollapsed] = React.useState(false)
  const [filter, setFilter] = React.useState('active')
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const jobs = props.jobs.concat(props.exports.map((job) => ({ ...job, id: job.token, export: true, label: job.clip + ' · ' + job.format.toUpperCase() })),
    (props.motions || []).map((job) => ({ ...job, motion: true, label: drawaiT('绘制视频 · ') + job.nodeId })))
  const attention = (job) => ['failed', 'error', 'interrupted', 'retained'].includes(job.status) || job.delivery === 'conflict'
  const ended = (job) => ['succeeded', 'done', 'cancelled', 'failed', 'error', 'retained', ...(job.motion ? ['interrupted'] : [])].includes(job.status)
  const live = jobs.filter((job) => !ended(job)).length, needs = jobs.filter(attention).length
  const visible = jobs.filter((job) => filter === 'all' || (filter === 'active' ? !ended(job) || attention(job) : filter === 'attention' ? attention(job) : ended(job) && !attention(job)))
  const labels = { preparing: drawaiT('准备 FFmpeg'), queued: drawaiT('等待中'), running: drawaiT('绘制中'), paused: drawaiT('已暂停'), cancelling: drawaiT('正在取消'), interrupted: drawaiT('等待恢复'), failed: drawaiT('绘制失败'), cancelled: drawaiT('已取消'), succeeded: drawaiT('已完成'), rendering: drawaiT('渲染中'), encoding: drawaiT('编码中'), done: drawaiT('已保存文件'), error: drawaiT('导出失败') }
  const phases = { preparing: drawaiT('检查素材'), probing: drawaiT('探测视频'), decoding: drawaiT('解码抽帧'), tracing: drawaiT('绘制色块') }
  const invoke = async (job, action, value) => {
    setBusy(job.id || 'queue'); setError('')
    try { await (job.motion ? props.onMotionCommand(job, action) : props.onCommand(job, action, value)) }
    catch (err) { setError(String(err.message || err)) }
    finally { setBusy('') }
  }
  const button = (text, action, disabled = false) => React.createElement('button', { key: text, type: 'button', className: 'drawai-trace-pin', disabled: !!busy || disabled, onClick: action }, text)
  if (props.hidden) return null
  return React.createElement('section', { className: 'drawai-video-task-card drawai-background-tasks', role: 'region', 'aria-label': drawaiT('后台任务队列'),
    style: { width: 'min(380px, calc(100% - 24px))', maxHeight: '60%', overflow: 'auto', left: 12, right: 'auto' },
    onPointerDown: (event) => event.stopPropagation(), onDoubleClick: (event) => event.stopPropagation(), onKeyDown: (event) => event.stopPropagation(),
  }, React.createElement('div', { className: 'drawai-trace-card-heading' },
    React.createElement('strong', null, drawaiT('后台任务 · ') + live + drawaiT(' 项进行中') + (needs ? ' · ' + needs + drawaiT(' 项需处理') : '')),
    React.createElement('div', { className: 'drawai-trace-card-actions' },
      button(collapsed ? drawaiT('展开') : drawaiT('收起'), () => setCollapsed(!collapsed)),
      React.createElement('button', { type: 'button', className: 'drawai-trace-pin', 'aria-label': drawaiT('隐藏任务列表'), onClick: props.onHide }, drawaiT('隐藏')))),
  collapsed ? null : React.createElement('div', null,
    React.createElement('div', { className: 'drawai-trace-card-actions', style: { flexWrap: 'wrap' }, role: 'group', 'aria-label': drawaiT('筛选任务') },
      [['active', drawaiT('进行中')], ['attention', drawaiT('需处理')], ['complete', drawaiT('已结束')], ['all', drawaiT('全部')]].map(([key, label]) =>
        React.createElement('button', { key, type: 'button', className: 'drawai-trace-pin', 'aria-pressed': filter === key, style: { fontWeight: filter === key ? 700 : 400 }, onClick: () => setFilter(key) }, label)),
      props.jobs.length ? button(props.jobs.some((job) => job.queuePaused) ? drawaiT('继续绘制队列') : drawaiT('暂停后续绘制'), () => invoke({}, 'pause-queue', !props.jobs.some((job) => job.queuePaused))) : null),
    React.createElement('small', null, drawaiT('切换页面或关闭网页后继续；视频创作中断后可继续生成。')),
    error || props.error ? React.createElement('div', { role: 'alert', className: 'drawai-err', style: { userSelect: 'text' } }, error || props.error) : null,
    !visible.length ? React.createElement('p', { className: 'drawai-note' }, jobs.length ? drawaiT('此分类暂无任务，可切换到“全部”查看记录。') : drawaiT('暂无后台任务')) : null,
    visible.map((job) => {
      if (job.motion) {
          const states = { 'agent-thinking':drawaiT('正在规划'), 'agent-tool':drawaiT('正在操作工程'), 'awaiting-session': drawaiT('准备任务'), queued: drawaiT('排队中'), planning: drawaiT('规划镜头'), brief: drawaiT('设计风格与分镜'), storyboard: drawaiT('分镜已确定'), coding: drawaiT('编写场景动画'), reviewing: drawaiT('检查关键帧'), repairing: drawaiT('修复场景动画'), bundling: drawaiT('准备渲染'), rendering: drawaiT('渲染中'), done: drawaiT('已完成'), retained: drawaiT('成片已保留'), error: drawaiT('绘制失败'), cancelled: drawaiT('已取消'), interrupted: drawaiT('任务已中断') }
        return React.createElement('article', { key: job.id, className: 'drawai-video-task-detail' },
          React.createElement('strong', null, job.label),
            React.createElement('div', { role: 'status' }, job.status==='film-review'?drawaiT('检查整片运动与声音'):states[job.status] || job.status),
          React.createElement('small', null, drawaiT('第 {page} 页', { page: job.page + 1 }) + (job.stageDetail?.shotId ? ' · ' + job.stageDetail.shotId : '') + (job.stageDetail?.componentId ? ' · ' + job.stageDetail.componentId : '')),
          !ended(job) ? React.createElement('progress', { 'aria-label': job.label + drawaiT('进度'), max: 100,
            value: job.status === 'rendering' ? Math.round((job.progress || 0) * 100) : undefined }) : null,
          job.error ? React.createElement('details', { style: { marginTop: 6, minWidth: 0 } },
            React.createElement('summary', { role: 'alert', style: { overflowWrap: 'anywhere', cursor: 'pointer' } }, String(job.error).split(/\r?\n/)[0].slice(0, 160) + (String(job.error).split(/\r?\n/)[0].length > 160 ? '…' : '') + drawaiT('（展开详情）')),
            React.createElement('pre', { style: { maxHeight: 160, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', font: 'inherit' } }, job.error)) : null,
          React.createElement('div', { className: 'drawai-trace-card-actions', style: { flexWrap: 'wrap' } },
            button(drawaiT('定位节点'), () => invoke(job, 'locate')),
            !ended(job) ? button(drawaiT('取消'), () => invoke(job, 'cancel')) : null,
            ['error', 'cancelled', 'interrupted'].includes(job.status) ? button(drawaiT('继续生成'), () => invoke(job, 'resume')) : null,
            ended(job) ? button(drawaiT('移除记录'), () => invoke(job, 'remove')) : null,
            job.error ? button(drawaiT('复制错误'), () => writeClipboardText(job.error).catch(() => {})) : null))
      }
      const running = job.export ? ['preparing', 'queued', 'rendering', 'encoding'].includes(job.status) : job.status === 'running'
      const done = job.export ? job.status === 'rendering' ? job.received : job.encoded : job.done
      const total = job.export ? job.count : job.total
      const percent = total ? Math.min(100, Math.round((done || 0) / total * 100)) : 0
      const state = job.delivery === 'conflict' ? drawaiT('产物已保存 · 等待加入画布') : job.delivery === 'undone' ? drawaiT('生成节点已撤销') : job.delivery === 'applied' && job.status === 'succeeded' ? drawaiT('已写入画布') : labels[job.status] || job.status
      const here = !job.export && job.scope.path === props.path && job.scope.page === props.page
      const queued = props.jobs.filter((item) => item.status === 'queued')
      return React.createElement('article', { key: job.id, className: 'drawai-video-task-detail', style: { borderTop: '1px solid #8883', paddingTop: 10, marginTop: 8, userSelect: 'text' } },
        React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8 } },
          React.createElement('strong', { style: { overflowWrap: 'anywhere' } }, job.label), React.createElement('small', { role: 'status' }, state)),
        job.message ? React.createElement('small', { role: 'status', style: { display: 'block', overflowWrap: 'anywhere' } }, job.message) : null,
        !job.export ? React.createElement('small', null, ({ image: drawaiT('图片绘制'), video: drawaiT('视频绘制'), extract: drawaiT('视频抽帧') }[job.kind]) + ' · ' + String(job.scope.path).split(/[\\/]/).pop() + ' · ' + (job.scope.pageName || drawaiT('第 {page} 页', { page: job.scope.page + 1 })) + (job.kind !== 'extract' ? ' · ' + job.options.colors + drawaiT(' 色') : '')) : null,
        running ? React.createElement('div', null,
          React.createElement('progress', { value: percent, max: 100, style: { width: '100%' }, 'aria-label': job.label + drawaiT('进度') }),
          React.createElement('small', null, (phases[job.phase] || labels[job.status]) + (total > 1 ? ' · ' + (done || 0) + '/' + total + drawaiT(' 帧 · ') + percent + '%' : '') + (job.startedAt ? ' · ' + Math.floor((Date.now() - job.startedAt) / 1000) + drawaiT(' 秒') : ''))) : null,
        job.pauseRequested ? React.createElement('small', null, drawaiT('正在等待完整帧保存后暂停…')) : null,
        job.reducedFrames ? React.createElement('small', null, job.reducedFrames + drawaiT(' 帧因 SVG 字符预算进行了细节简化')) : null,
        job.path ? React.createElement('small', { style: { overflowWrap: 'anywhere' } }, drawaiT('文件：') + job.path) : null,
        job.error ? React.createElement('div', { className: 'drawai-err', style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, job.error) : null,
        React.createElement('div', { className: 'drawai-trace-card-actions', style: { flexWrap: 'wrap' } },
          job.export ? [job.status === 'done' ? button(drawaiT('下载文件'), () => invoke(job, 'download')) : null,
            ['error', 'interrupted'].includes(job.status) ? button(drawaiT('重新导出'), () => invoke(job, 'retry-export')) : null,
            button(ended(job) || job.status === 'interrupted' ? drawaiT('移除记录') : drawaiT('取消导出'), () => invoke(job, 'discard'))] : [
            job.status === 'queued' ? button(drawaiT('上移'), () => invoke(job, 'move', -1), queued[0]?.id === job.id) : null,
            job.status === 'queued' ? button(drawaiT('下移'), () => invoke(job, 'move', 1), queued.at(-1)?.id === job.id) : null,
            job.status === 'queued' || job.status === 'running' && job.kind === 'video' ? button(drawaiT('暂停'), () => invoke(job, 'pause'), job.pauseRequested) : null,
            ['paused', 'interrupted'].includes(job.status) ? button(drawaiT('继续'), () => invoke(job, 'resume')) : null,
            ['failed', 'cancelled'].includes(job.status) ? button(drawaiT('重试'), () => invoke(job, 'retry')) : null,
            ['failed', 'cancelled', 'interrupted', 'paused'].includes(job.status) ? button(drawaiT('重新开始'), () => invoke(job, 'restart')) : null,
            ['queued', 'running', 'paused', 'interrupted'].includes(job.status) ? button(drawaiT('取消'), () => invoke(job, 'cancel')) : null,
            job.delivery === 'conflict' || job.delivery === 'undone' ? button(drawaiT('加入原画布'), () => invoke(job, 'apply')) : null,
            job.delivery === 'applied' && job.kind !== 'extract' ? button(drawaiT('撤销生成'), () => invoke(job, 'undo')) : null,
            job.nodeId && here ? button(job.kind === 'image' ? drawaiT('查看 / 回放绘制') : drawaiT('定位结果'), () => invoke(job, 'locate')) : null,
            !here ? button(drawaiT('打开原页面'), () => props.onOpen(job)) : null,
            ended(job) ? button(drawaiT('移除记录'), () => invoke(job, 'remove')) : null,
          ],
          job.error ? button(drawaiT('复制错误'), () => writeClipboardText(job.error).catch(() => {})) : null))
    })))
}
