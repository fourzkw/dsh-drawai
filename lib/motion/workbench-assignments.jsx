import { drawaiT as tr } from '../i18n.js'
import React from 'react'

const styles = `
.wb-candidates .wa-view{grid-template-columns:minmax(290px,35%) minmax(0,1fr);height:min(635px,calc(100vh - 128px));overflow:hidden}
.wb-candidates .wa-view[hidden]{display:none}
.wa-view *{box-sizing:border-box}
.wa-compose,.wa-list{min-width:0;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable;padding:20px;display:flex;flex-direction:column;gap:14px}
.wa-compose{border-right:1px solid var(--wb-border);background:var(--wb-bg)}
.wa-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.wa-row strong{font-size:14px}
.wa-compose label{font-size:12px;line-height:1.5;display:grid;gap:6px;min-width:0}
.wa-view select,.wa-view textarea{font:inherit;font-size:13px;border:1px solid var(--wb-border-strong);background:var(--wb-bg-control);color:var(--wb-text);border-radius:8px;padding:8px;width:100%;min-width:0;max-width:100%;text-overflow:ellipsis}
.wa-view textarea{resize:vertical;line-height:1.66;min-height:88px}
.wa-view :focus-visible{outline:2px solid var(--wb-accent);outline-offset:2px}
.wa-view .wa-drafts{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.wa-view .wa-drafts .wb-btn{min-width:30px;padding:5px 7px}
.wa-view .wb-btn[aria-pressed=true],.wb-candidates header .wb-btn[aria-pressed=true]{color:var(--wb-accent);background:color-mix(in srgb,var(--wb-accent) 10%,var(--wb-bg-panel));border-color:var(--wb-accent)}
.wa-cards{display:grid;gap:10px;min-width:0}
.wa-view .wa-task{display:grid;gap:10px;border:1px solid var(--wb-border);border-radius:12px;padding:14px;overflow-wrap:anywhere;line-height:1.55;min-width:0}
.wa-view .wa-task[data-status=review]{border-color:color-mix(in srgb,var(--wb-accent) 54%,var(--wb-border))}

.wa-view .wa-state{padding:3px 8px;border-radius:6px;font-weight:550;font-size:12px;color:var(--wb-muted);background:var(--wb-bg)}
.wa-task[data-status=review] .wa-state,.wa-task[data-status=accepted] .wa-state{color:#127752;background:#c6f7e3}
.wa-task[data-status=claimed] .wa-state,.wa-task[data-status=open] .wa-state{color:var(--wb-accent);background:color-mix(in srgb,var(--wb-accent) 10%,var(--wb-bg-panel))}
.wa-view .wa-empty{border-block:1px solid var(--wb-border);padding:36px 12px;display:grid;gap:8px;line-height:1.6;justify-items:center;text-align:center}
.wa-view .wa-empty small{max-width:35em}
.wa-view .wa-nudge{border-left:2px solid var(--wb-accent);padding:6px 10px}
.wa-view .wa-hint{margin-left:auto;font-size:12px;color:var(--wb-muted)}
.wa-view .wa-error{font-size:13px}
.wa-view .wa-task .wa-brief{flex:1;overflow-wrap:anywhere;white-space:pre-wrap;font-size:14px}
.wa-view .wa-field{min-width:0;display:grid;gap:8px}
.wa-view .wa-send{width:100%;padding:9px 12px}
.wa-view .wa-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.wa-view .wa-actions small{flex:auto}

@media(max-width:830px){
.wb-candidates .wa-view{display:block;height:auto;max-height:calc(100vh - 130px);overflow-y:auto}
.wa-compose,.wa-list{overflow:visible;gap:12px;padding:14px;scrollbar-gutter:auto}
.wa-compose{border-right:none;border-bottom:1px solid var(--wb-border)}
.wa-view .wa-hint{margin-left:0}
}
`

const statuses = { open: '待领取', claimed: '制作中', review: '待审核', accepted: '已采用', rejected: '已拒绝', cancelled: '已取消' }
const active = (row) => ['open', 'claimed', 'review'].includes(row.status)
const stamp = (n) => new Date(n).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const fresh = (id = '') => ({ clipId: id, route: '', brief: '' })
const relevant = (route, item) => !route.clipId || item.clipId === route.clipId
const description = (v, routes) => v.label + (v.expires ? ' · ' + (v.clipId || tr('整片')) + ' · ' + stamp(v.expires) + tr(' 到期') +
  (routes.some((r) => r.id !== v.id && r.label === v.label && r.clipId === v.clipId) ? ' · ' + v.id.slice(0, 5) : '') : '')
const itemReady = (v, clips, routes) => !!v.brief.trim() && clips.some((c) => c.id === v.clipId) &&
  routes.some((r) => r.id === v.route && relevant(r, v))
const taskInstruction = (row) => {
  const dsh = row.route === 'dsh'
  return tr('请在当前 DrawAI 工程查看任务 ') + row.id + tr('，确认片段为 ') + row.clipId + tr('，按任务中的要求制作单镜头候选。') +
    (dsh ? tr('使用 motion_edit 的 assignments 查看，assignment 领取，propose 交稿。') :
      tr('使用 drawai_assignments 查看，drawai_assignment 领取，drawai_propose 交稿。DSH 可用 motion_edit 的同名动作。')) +
    tr('领取时传 taskAction=claim、assignmentId 和新 requestId。交稿时带 assignmentId、领取返回的 claimId、最新 baseRevision 和新 requestId。请保留原片，交给我审核。')
}

function TaskCard({ task, busy, blocked, routes, editing, cancelling, begin, cancel, compare, copy, copied }) {
  const [show, toggle] = React.useState(false)
  const missing = !blocked && !routes.some((r) => r.id === task.route && relevant(r, task))
  const open = task.status === 'open'
  const review = task.status === 'review'
  return <div className="wa-task" data-id={task.id} data-status={task.status}>
    <div className="wa-row">
      <span className="wa-state">{tr(statuses[task.status])}</span>
      <strong>{task.clipId}</strong>
      <small>{tr('第 {start}–{end} 帧', { start: task.range.startFrame, end: task.range.endFrame - 1 })}{task.attempt > 1 ? ' · ' + tr('第 {round} 轮', { round: task.attempt }) : ''}</small>
      <time className="wa-hint">{stamp(task.updatedAt)}</time>
    </div>
    <div className="wa-brief">{task.brief.length > 190 && !show ? task.brief.slice(0, 190) + '…' : task.brief}
      {task.brief.length > 190 && <button className="wb-btn" onClick={() => toggle(!show)}>{show ? tr('收起') : tr('全文')}</button>}
    </div>
    <div className="wa-actions">
      <small>{task.author || task.routeLabel}{task.expiresAt ? ' · ' + stamp(task.expiresAt) + tr(' 到期') : ''}
        {missing && active(task) && !review && tr(' · 连接失效，请重派')}</small>
      {review && <button className="wb-btn primary" disabled={busy} onClick={() => compare(task.candidateId)}>{tr('比较候选')}</button>}
      {open && !blocked && !missing && <button className="wb-btn" disabled={busy} onClick={() => copy(task)}>{copied ? tr('已复制') : tr('复制指令')}</button>}
      {!blocked && !review && !cancelling && <>
        {active(task) && <button className="wb-btn" disabled={busy || editing} onClick={() => cancel(task)}>{tr('取消任务')}</button>}
        <button className="wb-btn" disabled={busy || editing} onClick={() => begin(task)}>{tr('重派')}</button>
      </>}
    </div>
    {cancelling && <div className="wa-row">
      <small>{tr('取消后，当前领取的凭据将失效。')}</small>
      <button className="wb-btn" disabled={busy} onClick={() => cancel(null)}>{tr('返回')}</button>
      <button className="wb-btn" disabled={busy || blocked} onClick={() => cancel(task, true)}>{tr('确认取消')}</button>
    </div>}
  </div>
}

export function AssignmentPanel({ open, timeline, selected, revision, dirty, readOnly, request, busy, setBusy, compare, refresh, onChanged }) {
  const clips = React.useMemo(() => {
    const items = new Map(timeline.shots.map((s) => [s.id, s.name]))
    return timeline.tracks.filter((t) => !t.locked).flatMap((track) => track.clips.map((clip) => ({
      id: clip.id, name: items.get(clip.shotId) || track.name || clip.shotId, frame: clip.startFrame,
    }))).sort((a, b) => a.frame - b.frame)
  }, [timeline])
  const initial = () => {
    const group = clips.filter((v) => selected.has(v.id))
    return group.length && group.length <= 24 ? group.map((v) => fresh(v.id)) : [fresh(group.length ? '' : clips[0]?.id)]
  }
  const [drafts, setDrafts] = React.useState(initial)
  const [index, setIndex] = React.useState(0)
  const [reopen, setReopen] = React.useState(null)
  const [cancelling, confirm] = React.useState(null)
  const [data, setData] = React.useState(null)
  const [filter, setFilter] = React.useState('active')
  const [notice, notify] = React.useState('')
  const [copied, setCopied] = React.useState('')
  const [instruction, setInstruction] = React.useState('')
  const [error, fail] = React.useState('')
  const [offline, setOffline] = React.useState('')
  const [version, reload] = React.useReducer((v) => v + 1, 0)
  const left = React.useRef(null)
  const right = React.useRef(null)
  const receipt = React.useRef(null)
  const inflight = React.useRef(false)
  const tasks = data?.tasks || [], routes = data?.routes || []
  const activeCount = tasks.filter(active).length
  const row = reopen || drafts[index]
  const canUse = (item) => itemReady(item, clips, routes)
  const incomplete = drafts.flatMap((v, i) => canUse(v) ? [] : [i + 1])
  const stale = data && revision !== data.revision
  const blocked = readOnly || !!dirty || !!stale || !!offline || !data
  const changed = reopen || drafts.some((d) => d.brief.trim())
  const unavailable = reopen && tasks.find((t) => t.id === reopen.id)?.tag !== reopen.tag
  const disabled = busy || blocked || unavailable || (reopen ? !canUse(reopen) : incomplete.length > 0)
  const message = readOnly ? tr('只读工作区可查看进度和比较候选。') :
    dirty ? tr('请先保存或处理本地草稿再派发。') : stale ? tr('工程已变化，请重新载入工作台。') :
      unavailable ? tr('此任务已变化，请退出重派再核对最新状态。') :
        !clips.length ? tr('请先添加镜头或解锁轨道。') : ''
  React.useEffect(() => { onChanged(!!changed) }, [!!changed])
  React.useEffect(() => {
    if (!open || busy) return
    let live = true, timer
    const read = async () => {
      try {
        const snapshot = await request('agent-assignments')
        if (live) { setData(snapshot); setOffline('') }
      } catch (e) { if (live) setOffline(e.message) }
      finally { if (live) timer = setTimeout(read, 4500) }
    }
    read()
    return () => { live = false; clearTimeout(timer) }
  }, [open, busy, version, revision, refresh])
  function update(patch) {
    const next = { ...row, ...patch }
    if (patch.clipId && !routes.some((r) => r.id === row.route && relevant(r, next))) next.route = ''
    if (reopen) setReopen(next)
    else setDrafts(drafts.map((v, i) => i === index ? next : v))
    notify(''); fail('')
  }
  const changeFilter = (to) => { setFilter(to); confirm(null); setInstruction(''); setCopied('') }
  function add() {
    const next = clips.find((c) => !drafts.some((v) => v.clipId === c.id))
    setDrafts([...drafts, fresh(next?.id || row.clipId)])
    setIndex(drafts.length)
    left.current?.querySelector('select')?.focus()
  }
  function remove() {
    setDrafts(drafts.filter((_, i) => i !== index))
    setIndex(Math.max(0, index - 1))
  }
  function start(task) {
    confirm(null); notify(''); fail('')
    setReopen({ ...task, route: routes.find((v) => v.id === task.route)?.id || '' })
    left.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  async function send(cancel) {
    if (inflight.current || blocked || (!cancel && disabled)) return
    inflight.current = true
    setBusy(true); fail(''); notify(''); setCopied(''); setInstruction('')
    const verb = cancel ? 'cancel' : reopen ? 'reopen' : 'create'
    const existing = cancel || reopen
    try {
      const args = { verb, baseRevision: revision }
      if (existing) {
        Object.assign(args, { id: existing.id, tag: existing.tag })
        if (reopen && !cancel) Object.assign(args, { brief: reopen.brief.trim(), route: reopen.route })
      } else {
        const items = drafts.map((v) => ({ ...v, brief: v.brief.trim() }))
        const key = JSON.stringify([revision, items])
        if (receipt.current?.key !== key) {
          const requestId = [...crypto.getRandomValues(new Uint32Array(4))].map((v) => v.toString(16).padStart(8, '0')).join('')
          receipt.current = { key, requestId }
        }
        Object.assign(args, { items, requestId: receipt.current.requestId })
      }
      const result = await request('agent-assignments', args)
      if (!existing) { setDrafts([fresh(row.clipId)]); setIndex(0); receipt.current = null }
      if (!cancel) setReopen(null)
      changeFilter(cancel ? 'history' : 'active')
      notify(cancel ? tr('任务已取消') : tr('已派发 ') + result.tasks.length + tr(' 项，等待 Agent 领取。'))
      if (right.current) right.current.scrollTop = 0
    } catch (e) { fail(e.message) }
    finally {
      confirm(null); inflight.current = false; setBusy(false); reload()
    }
  }
  const copy = async (item) => {
    const text = taskInstruction(item)
    setCopied(''); setInstruction('')
    try { await navigator.clipboard.writeText(text); setCopied(item.id) }
    catch { setInstruction(text) }
  }
  const list = tasks.filter((v) => filter === 'history' ? !active(v) : filter === 'review' ? v.status === 'review' : active(v))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  return <main className="wa-view" hidden={!open}>
    <style>{styles}</style>
    <div className="wa-compose" ref={left}>
      <div className="wa-row"><strong>{readOnly ? tr('镜头协作') : reopen ? tr('重新派发') : tr('派发镜头')}</strong>
        {!readOnly && <small className="wa-hint">{reopen ? tr('第 {round} 轮', { round: reopen.attempt + 1 }) : tr('每批最多 24 项')}</small>}
      </div>
      {!readOnly && !reopen && clips.length > 0 && <div className="wa-drafts">
        {drafts.map((v, i) => <button key={i} className="wb-btn" aria-label={tr('任务草稿 ') + (i + 1)}
          aria-pressed={index === i} title={v.clipId + ' · ' + v.brief.slice(0, 40)}
          disabled={busy} onClick={() => setIndex(i)}>{i + 1}{canUse(v) && ' ✓'}</button>)}
        <button className="wb-btn" onClick={add} disabled={busy || drafts.length >= 24}>{tr('＋ 添加')}</button>
        {drafts.length > 1 && <button className="wb-btn" disabled={busy} onClick={remove}>{tr('移除此项')}</button>}
      </div>}
      {!readOnly && clips.length > 0 && <>
        <label>{tr('目标镜头')}
          <select aria-label={tr('目标镜头')} value={row.clipId} disabled={busy || !!reopen} onChange={(e) => update({ clipId: e.target.value })}>
            {!clips.some((v) => v.id === row.clipId) && <option value={row.clipId}>{row.clipId ? tr('镜头已移除或锁定') : tr('选择镜头')}</option>}
            {clips.map((v) => <option key={v.id} value={v.id}>{v.id} · {v.name} {tr('· 帧')} {v.frame}</option>)}
          </select>
        </label>
        <label>{tr('交给谁')}
          <select aria-label={tr('接收任务的 Agent')} value={row.route} disabled={busy} onChange={(e) => update({ route: e.target.value })}>
            <option value="">{tr('选择会话或已授权的连接')}</option>
            {row.route && !routes.some((r) => r.id === row.route) && <option value={row.route}>{tr('原连接已失效')}</option>}
            {routes.filter((r) => relevant(r, row)).map((r) => <option key={r.id} value={r.id}>{description(r, routes)}</option>)}
          </select>
        </label>
        <label><div className="wa-row">{tr('镜头要求')}<small className="wa-hint">{row.brief.length} / 1200</small></div>
          <textarea aria-label={tr('镜头要求')} placeholder={tr('描述想要的变化，以及需要保留的内容')} maxLength={1200} rows={4}
            value={row.brief} disabled={busy} onChange={(e) => update({ brief: e.target.value })} />
        </label>
        {reopen && <small className="wa-nudge">{tr('按当前保存的镜头重新派发。上一次的领取凭据会失效。')}</small>}
        {!reopen && !blocked && drafts.length > 1 && incomplete.length > 0 &&
          <small>{tr('请补充第')} {incomplete.join('、')} {tr('项的接收方或镜头要求。')}</small>}
        <button className="wb-btn primary wa-send" disabled={disabled} onClick={() => send()}>
          {busy ? tr('正在同步…') : reopen ? tr('确认重派') : tr('派发 ') + drafts.length + tr(' 项任务')}</button>
      </>}
      {reopen && <button className="wb-btn" disabled={busy} onClick={() => setReopen(null)}>{tr('退出重派')}</button>}
      {!!(message || offline || error) && <div className="wa-error" role={readOnly && !offline && !error ? 'status' : 'alert'}>
        {error || offline || message}</div>}
      {!readOnly && <small>{tr('在工程中心连接 Agent 后可指定接收方。派发不会自动启动模型。复制任务指令交给相应的客户端，领取有效 30 分钟，可续期。')}</small>}
    </div>
    <div className="wa-list" ref={right}>
      <div className="wa-row" aria-label={tr('查看任务')}>
        {[['active', tr('进行中'), activeCount], ['review', tr('待审核'), tasks.filter((v) => v.status === 'review').length],
          ['history', tr('已结束'), tasks.length - activeCount]].map(([key, label, n]) =>
          <button className="wb-btn" key={key} aria-pressed={filter === key} onClick={() => changeFilter(key)}>{label} {n}</button>)}
        <small className="wa-hint">{offline ? tr('同步暂停') : !data ? tr('正在读取…') : tr('自动刷新')}</small>
      </div>
      {notice && <small className="wa-nudge" role="status">{notice}</small>}
      {instruction && <label className="wa-field">{tr('浏览器未允许自动复制，可选中以下指令发送给客户端。')}
        <textarea aria-label={tr('任务指令')} readOnly value={instruction} onFocus={(e) => e.target.select()} /></label>}
      {!list.length && data && <div className="wa-empty">
        <strong>{filter === 'history' ? tr('暂无已结束的任务') : filter === 'review' ? tr('暂无待审核的任务') : tr('暂无进行中的任务')}</strong>
        <small>{filter === 'history' ? tr('这里保留最近 50 项已结束的任务。') :
          tr('可给不同镜头分别派发，也可让多个 Agent 为同一镜头各提一版。候选通过你的审核才会写入原片。')}</small>
      </div>}
      <div className="wa-cards">{list.map((task) => <TaskCard key={task.id} task={task} busy={busy}
        blocked={blocked} routes={routes} editing={!!reopen} cancelling={cancelling?.id === task.id}
        begin={start} cancel={(item, accept) => accept ? send(cancelling) : confirm(item)}
        compare={compare} copy={copy} copied={copied === task.id} />)}
      </div>
    </div>
  </main>
}
