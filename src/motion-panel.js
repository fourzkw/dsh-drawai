/* Included in the existing client factory; React and motionCore belong to that factory. */
function videoWorkbenchIcon(name) {
  const paths = { plus: 'M12 5v14M5 12h14', arrow: 'M12 19V5M6 11l6-6 6 6', settings: 'M4 7h6m4 0h6M4 17h10m4 0h2M10 4v6m4 4v6',
    video: 'M15 9l6-3v12l-6-3M5 5h8a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2z',
    info: 'M12 11v6M12 7v.1', delete: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5',
    edit: 'M4 17v3h3L20 7l-3-3L4 17zM14 7l3 3', text: 'M5 5h14M12 5v15M8 20h8', image: 'M4 4h16v16H4zM4 17l5-5 4 4 3-3 4 4M8 8h.1' }
  return React.createElement('svg', { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    name === 'info' ? React.createElement('circle', { cx: 12, cy: 12, r: 9 }) : null,
    React.createElement('path', { d: paths[name] || paths.video }))
}

function VideoNodeToolbar(props) {
  const [info, setInfo] = React.useState(false)
  const button = (icon, text, onClick, extra) => React.createElement('button', { type: 'button', className: 'drawai-toolbar-button',
    title: text, 'aria-label': text, onClick, ...extra }, videoWorkbenchIcon(icon), React.createElement('span', null, text))
  return React.createElement('div', { className: 'drawai-video-actions', role: 'toolbar', 'aria-label': drawaiT('视频节点操作') },
    button('video', drawaiT('上传视频'), props.onUpload),
    button('info', drawaiT('信息'), () => setInfo(!info), { 'aria-expanded': info }), button('delete', drawaiT('删除'), props.onDelete),
    info ? React.createElement('div', { className: 'drawai-video-info', role: 'status' },
      React.createElement('strong', null, props.node.label || drawaiT('视频')),
      React.createElement('div', null, props.node.data.mediaClip ? drawaiT('已添加视频内容') : drawaiT('空视频节点')),
      React.createElement('div', null, Math.round(props.node.w) + ' × ' + Math.round(props.node.h)),
      React.createElement('small', null, props.node.id)) : null)
}

function requestWorkbenchClose(frame, onClose) {
  if (!frame?.contentWindow) { onClose?.(); return false }
  try { frame.contentWindow.postMessage({ type: 'drawai-workbench-request-close' }, window.location.origin); return true }
  catch { onClose?.(); return false }
}

function workbenchToneOfHost() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'dark'
  let style = null
  try { style = window.getComputedStyle(document.documentElement) } catch { style = null }
  const read = (name) => {
    if (!style || typeof style.getPropertyValue !== 'function') return ''
    const value = String(style.getPropertyValue(name) || '').trim()
    return value.startsWith('var(') ? '' : value
  }
  const raw = read('--dsw-alias-bg-base') || read('--dsw-alias-bg-layer-1') || read('--dsw-alias-bg-overlay')
  let rgb = null
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw)
  if (hex) {
    const value = hex[1].length === 3 ? hex[1].split('').map((part) => part + part).join('') : hex[1]
    rgb = [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)]
  } else {
    const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(raw)
    if (match) rgb = [Number(match[1]), Number(match[2]), Number(match[3])]
  }
  if (rgb !== null) return (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 < 142 ? 'dark' : 'light'
  try { if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark' } catch { /* 老环境 */ }
  return 'light'
}

function hostWorkbenchTheme() {
  const tone = workbenchToneOfHost()
  const fallback = tone === 'dark'
    ? { bg: '#141519', panel: '#191a20', border: '#2a2c33', text: '#e8e9ee', muted: '#a4a7b2', accent: '#7d6ae0' }
    : { bg: '#f7f8fa', panel: '#ffffff', border: '#e1e3e8', text: '#282c35', muted: '#737a86', accent: '#2f6fed' }
  let style = null
  try { style = typeof window === 'undefined' ? null : window.getComputedStyle(document.documentElement) } catch { style = null }
  const read = (name, fallbackValue) => {
    if (!style || typeof style.getPropertyValue !== 'function') return fallbackValue
    const value = String(style.getPropertyValue(name) || '').trim()
    return value.length > 0 && !value.startsWith('var(') ? value : fallbackValue
  }
  return {
    tone,
    bg: read('--dsw-alias-bg-base', fallback.bg),
    panel: read('--dsw-alias-bg-overlay', read('--dsw-alias-bg-layer-1', fallback.panel)),
    border: read('--dsw-alias-border-l2', read('--dsw-alias-border-l1', fallback.border)),
    text: read('--dsw-alias-label-primary', fallback.text),
    muted: read('--dsw-alias-label-secondary', fallback.muted),
    accent: read('--dsw-alias-brand-primary', read('--drawai-accent', fallback.accent)),
  }
}

function sameWorkbenchTheme(a, b) {
  if (!a || !b) return false
  return a.tone === b.tone && a.bg === b.bg && a.panel === b.panel && a.border === b.border
    && a.text === b.text && a.muted === b.muted && a.accent === b.accent
}

function useHostWorkbenchTheme() {
  const [theme, setTheme] = React.useState(hostWorkbenchTheme)
  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined
    let frameRequested = false
    const refresh = () => {
      frameRequested = false
      const next = hostWorkbenchTheme()
      setTheme((current) => (sameWorkbenchTheme(current, next) ? current : next))
    }
    const schedule = () => {
      if (frameRequested) return
      frameRequested = true
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(refresh)
      else setTimeout(refresh, 16)
    }
    let observer = null
    if (typeof MutationObserver === 'function') {
      observer = new MutationObserver(schedule)
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-mode'] })
      if (document.body) observer.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class', 'data-theme', 'data-color-mode'] })
    }
    let media = null
    try {
      media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
      media?.addEventListener?.('change', schedule)
    } catch { media = null }
    const timer = setInterval(refresh, 1500)
    return () => {
      if (observer) observer.disconnect()
      try { media?.removeEventListener?.('change', schedule) } catch { /* 老环境 */ }
      clearInterval(timer)
    }
  }, [])
  return theme
}

function workbenchUrlWithTheme(url, tone) {
  const raw = String(url || '')
  if (!raw) return raw
  const separator = raw.includes('?') ? '&' : '?'
  return raw + separator + 'theme=' + (tone === 'light' ? 'light' : 'dark')
}

function MotionWorkbenchInline(props) {
  const locale = drawaiUseLocale(React)
  const preference = drawaiLanguagePreference()
  const localFrameRef = React.useRef(null)
  const frameRef = props.frameRef || localFrameRef
  const theme = useHostWorkbenchTheme()
  const visible = props.visible !== false
  const post = React.useCallback((message) => {
    const frame = frameRef.current
    if (!frame || !frame.contentWindow) return false
    try { frame.contentWindow.postMessage(message, window.location.origin); return true }
    catch { return false }
  }, [frameRef])
  const sendLanguage = React.useCallback(() => post({ type: 'drawai:language', locale, preference }), [post, locale, preference])
  React.useEffect(() => { sendLanguage() }, [sendLanguage])
  React.useEffect(() => {
    const frame = frameRef.current
    if (frame) frame.__drawaiTheme = theme
  }, [frameRef, theme])
  React.useEffect(() => { post({ type: 'drawai-workbench-theme', theme }) }, [post, theme])
  React.useEffect(() => {
    post({ type: visible ? 'drawai-workbench-resume' : 'drawai-workbench-suspend' })
  }, [post, visible])
  React.useEffect(() => {
    const onMessage = (event) => {
      if (event.origin !== window.location.origin) return
      const frame = frameRef.current
      if (frame && event.source && event.source !== frame.contentWindow) return
      const data = event.data || {}
      if (data.type === 'drawai-workbench-back') props.onBack?.()
      else if (data.type === 'drawai-workbench-close') props.onClose?.()
      else if (data.type === 'drawai-workbench-dirty') props.onDirtyChange?.(data.dirty === true)
      else if (data.type === 'drawai-workbench-pick-canvas') props.onPickCanvas?.()
      else if (data.type === 'drawai-workbench-import-canvas') {
        Promise.resolve()
          .then(() => props.onImportCanvas?.(Array.isArray(data.nodeIds) ? data.nodeIds : [], data.atFrame))
          .then((result) => post({ type: 'drawai-workbench-import-result', ok: result?.ok === true,
            message: result?.message || (result?.ok ? drawaiT('已加入剪辑工程') : drawaiT('加入剪辑工程失败')) }))
          .catch((error) => post({ type: 'drawai-workbench-import-result', ok: false, message: error?.message || String(error) }))
      }
      else if (data.type === 'drawai-workbench-ready') {
        post({ type: 'drawai-workbench-theme', theme })
        sendLanguage()
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [frameRef, props.onBack, props.onClose, props.onDirtyChange, props.onImportCanvas, props.onPickCanvas, post, theme, sendLanguage])
  return React.createElement('div', { className: 'drawai-workbench-inline', 'data-visible': visible ? 'true' : 'false',
    style: { display: visible ? 'flex' : 'none' }, 'aria-hidden': visible ? undefined : 'true' },
  React.createElement('iframe', { ref: frameRef, src: props.url, title: drawaiT('DrawAI 剪辑工作台'), allow: 'autoplay; fullscreen',
    'data-drawai-workbench-frame': '1', onLoad: () => { post({ type: 'drawai-workbench-theme', theme }); sendLanguage() },
    style: { width: '100%', height: '100%', border: 0, display: 'block', background: theme.bg } }))
}

function MotionWorkbenchDialog(props) {
  const ref = React.useRef(null)
  const frameRef = React.useRef(null)
  const requestClose = React.useCallback(() => requestWorkbenchClose(frameRef.current, props.onClose), [props.onClose])
  React.useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    const onClose = () => props.onClose?.()
    dialog.addEventListener('close', onClose)
    return () => { dialog.removeEventListener('close', onClose); if (dialog.open) dialog.close() }
  }, [])
  React.useEffect(() => {
    const onMessage = (event) => {
      if (event.origin !== window.location.origin) return
      const data = event.data || {}
      if (data.type === 'drawai-workbench-close') props.onClose?.()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])
  return React.createElement('dialog', { ref, className: 'drawai-workbench-dialog', 'aria-label': drawaiT('剪辑工作台'),
    onCancel: (event) => { event.preventDefault(); requestClose() },
    onPointerDown: (event) => event.stopPropagation(), onKeyDown: (event) => event.stopPropagation(),
    style: { width: '96vw', maxWidth: '96vw', height: '92vh', maxHeight: '92vh', padding: 0, border: '1px solid #333640',
      borderRadius: 14, background: '#141519', color: '#e8e9ee', overflow: 'hidden', boxShadow: '0 30px 120px #0008' } },
    React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: '1px solid #2a2c33', background: '#191a20' } },
      React.createElement('strong', { style: { fontSize: 13 } }, drawaiT('剪辑工作台')),
      React.createElement('span', { style: { fontSize: 12, opacity: .6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, props.label || ''),
      React.createElement('span', { style: { flex: 1 } }),
      React.createElement('button', { type: 'button', className: 'drawai-btn', onClick: requestClose }, drawaiT('关闭'))),
    React.createElement('iframe', { ref: frameRef, src: props.url, title: drawaiT('DrawAI 剪辑工作台'), allow: 'autoplay; fullscreen', style: { width: '100%', height: 'calc(100% - 41px)', border: 0, display: 'block', background: '#141519' } }))
}

function MotionFilmReview({job,onLoad,onSave,onRevise}){
  const [url,setUrl]=React.useState(''),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false),[progress,setProgress]=React.useState({motion:0,sound:0}),[note,setNote]=React.useState(''),[confirmed,setConfirmed]=React.useState(false)
  const heard=React.useRef([]),previous=React.useRef(null),film=job.qa.film
  React.useEffect(()=>()=>{if(url?.startsWith('blob:'))URL.revokeObjectURL(url)},[url])
  const coverage=ranges=>{
    const sorted=ranges.slice().sort((a,b)=>a[0]-b[0]);let end=0,total=0
    for(const [from,to]of sorted){total+=Math.max(0,to-Math.max(end,from));end=Math.max(end,to)}return total
  }
  const update=event=>{
    const v=event.currentTarget,now=performance.now(),last=previous.current,delta=last?v.currentTime-last.time:0
    if(last&&(!v.paused||v.ended)&&!v.muted&&v.volume>0&&delta>0&&delta<=Math.min(1.5,(now-last.wall)/1000*v.playbackRate+.15))heard.current.push([last.time,v.currentTime])
    previous.current={time:v.currentTime,wall:now}
    const played=Array.from({length:v.played.length},(_,i)=>[v.played.start(i),v.played.end(i)])
    setProgress({motion:coverage(played),sound:coverage(heard.current)})
  }
  const load=async()=>{
    setBusy(true);setError('')
    try{const result=await onLoad(job.clip);if(!result?.url)throw Error(drawaiT('无法读取成片地址'));setUrl(result.url);heard.current=[];previous.current=null;setProgress({motion:0,sound:0});setConfirmed(false)}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const save=async status=>{
    setBusy(true);setError('')
    try{await onSave(job.id,{status,sha256:film.sha256,motionSeconds:progress.motion,soundSeconds:progress.sound,note})}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const ready=progress.motion>=film.duration*.98&&(!film.audio.hasAudio||progress.sound>=film.duration*.98)
  return React.createElement('details',{className:'drawai-film-review'},
    React.createElement('summary',null,film.manual.status==='passed'?drawaiT('全片回放验收已确认'):film.manual.status==='changes-requested'?drawaiT('全片验收要求修改'):drawaiT('全片运动与声音验收')),
    React.createElement('p',null,drawaiT('全片解码：')+film.decode+drawaiT(' · 时序画面：')+film.motion.status+drawaiT('（6帧/秒有序抽检）')),
    film.audio.hasAudio?React.createElement('p',null,drawaiT('音轨：')+(film.audio.integratedLufs??'—')+drawaiT(' LUFS · 真峰值 ')+(film.audio.truePeakDb??'—')+drawaiT(' dBFS。听感需完整有声回放确认。')):React.createElement('p',null,drawaiT('成片无音轨。')),
    (film.warnings||[]).map((w,i)=>React.createElement('p',{key:i},(w.from===undefined?'':w.from.toFixed(2)+drawaiT('秒：'))+w.note)),
    (film.motion.sequences||[]).filter(s=>s.status!=='passed').map((s,i)=>React.createElement('p',{key:'issue'+i},s.from.toFixed(1)+'–'+s.to.toFixed(1)+drawaiT('秒：')+(s.reason||JSON.stringify(s.issues)))),
    onLoad?React.createElement('button',{type:'button',className:'drawai-btn',disabled:busy,onClick:load},url?drawaiT('重新加载成片'):drawaiT('加载完整成片回放')):null,
    url?React.createElement('video',{src:url,controls:true,playsInline:true,preload:'metadata','aria-label':drawaiT('全片验收回放'),style:{width:'100%',maxHeight:360},
      onTimeUpdate:update,onEnded:update,onPlay:e=>{previous.current={time:e.currentTarget.currentTime,wall:performance.now()}},onSeeking:()=>{previous.current=null},onVolumeChange:()=>{previous.current=null}}):null,
    url?React.createElement('p',{role:'status'},drawaiT('已回放 ')+progress.motion.toFixed(1)+'/'+film.duration.toFixed(1)+drawaiT(' 秒')+(film.audio.hasAudio?drawaiT(' · 已有声试听 ')+progress.sound.toFixed(1)+drawaiT(' 秒'):'')):null,
    React.createElement('textarea',{'aria-label':drawaiT('成片验收意见'),placeholder:drawaiT('记录跳变、转场、节奏或声音问题及发生时间'),value:note,onChange:e=>setNote(e.target.value),style:{width:'100%',minHeight:60}}),
    React.createElement('label',null,React.createElement('input',{type:'checkbox',checked:confirmed,onChange:e=>setConfirmed(e.target.checked)}),drawaiT('我已检查整片运动、转场、信息可读性')+(film.audio.hasAudio?drawaiT('及声音听感'):'')),
    onSave?React.createElement('div',null,
      React.createElement('button',{type:'button',className:'drawai-btn',disabled:busy||!ready||!confirmed,onClick:()=>save('passed')},drawaiT('确认全片验收通过')),
      React.createElement('button',{type:'button',className:'drawai-btn',disabled:busy||!note.trim(),onClick:()=>save('changes-requested')},drawaiT('记录需修改问题'))):null,
    film.manual.note?React.createElement('p',null,drawaiT('验收记录：')+film.manual.note):null,
    film.manual.status==='changes-requested'&&onRevise?React.createElement('button',{type:'button',className:'drawai-btn',disabled:busy,onClick:onRevise},drawaiT('按验收意见修改视频')):null,
    error?React.createElement('p',{role:'alert'},error):null)
}

function MotionPanel(props) {
  const motion = props.node.data.motion || {}
  const [error, setError] = React.useState('')
  const [starting, setStarting] = React.useState(false)
  const [editor, setEditor] = React.useState('')
  const [sceneEditors, setSceneEditors] = React.useState({})
  const refs = motionCore.motionReferenceEdges(props.doc, props.node.id)
  const jobs = props.jobs.filter((job) => job.nodeId === props.node.id && job.page === props.page)
  const running = jobs.find((job) => !['done', 'error', 'cancelled', 'interrupted', 'retained'].includes(job.status))
  const labels = { 'agent-thinking':drawaiT('正在规划'), 'agent-tool':drawaiT('正在操作工程'), 'sound-design':drawaiT('编排声音'), mixing:drawaiT('混音中'), 'awaiting-session': drawaiT('准备任务'), queued: drawaiT('排队中'), planning: drawaiT('规划镜头'), brief: drawaiT('设计风格与分镜'), storyboard: drawaiT('分镜已确定'), coding: drawaiT('编写场景动画'), reviewing: drawaiT('检查镜头关键帧'), repairing: drawaiT('修复场景动画'), bundling: drawaiT('准备渲染'), rendering: drawaiT('渲染中'), done: drawaiT('已生成'), retained: drawaiT('成片已保留'), error: drawaiT('生成失败'), cancelled: drawaiT('已取消'), interrupted: drawaiT('任务已中断') }
  const roleLabels = { material: drawaiT('成片素材'), copy: drawaiT('文案'), instruction: drawaiT('附加要求'), style: drawaiT('配色参考'), layout: drawaiT('布局参考'), shotcard: drawaiT('镜头参考'), audio:drawaiT('声音参考') }
  let stale = false
  if (motion.inputKey) { try { stale = motionCore.motionInputKey(motionCore.motionInput(props.doc, props.node.id)) !== motion.inputKey } catch { stale = true } }
  const run = async (composition) => {
    if (starting || running) return
    setStarting(true); setError('')
    try { await props.onGenerate(composition); setEditor(''); setSceneEditors({}) }
    catch (failure) { setError(String(failure.message || failure)) }
    finally { setStarting(false) }
  }
  const change = (key, value) => { setError(''); try { props.onChange({ [key]: value }) } catch (failure) { setError(failure.message) } }
  const candidates = props.doc.nodes.filter((node) => node.id !== props.node.id && !refs.some((edge) => edge.from === node.id))
  return React.createElement('div', { className: 'drawai-motion-panel drawai-video-composer', 'data-tone': props.mode || 'light', 'aria-label': drawaiT('视频设置'),
    onPointerDown: (event) => event.stopPropagation(), onDoubleClick: (event) => event.stopPropagation(), onKeyDown: (event) => event.stopPropagation() },
    React.createElement('div', { className: 'drawai-video-reference-heading' }, drawaiT('参考内容'), props.onShotLibrary ? React.createElement('button', { type: 'button', className: 'drawai-btn', onClick: props.onShotLibrary }, drawaiT('添加镜头卡')) : null),
    React.createElement('div', { className: 'drawai-video-references' },
      refs.map((edge) => {
        const node = props.doc.nodes.find((item) => item.id === edge.from)
        const preview = node && props.previewOf?.(node)
        const role = roleLabels[motionCore.motionReferenceRole(props.doc, edge)] || drawaiT('参考')
        return React.createElement('div', { key: edge.id, className: 'drawai-video-reference', title: (node?.label || edge.from) + ' · ' + role },
          preview ? React.createElement('img', { src: preview, alt: node?.label || drawaiT('参考素材') }) : videoWorkbenchIcon(role === drawaiT('文案') ? 'text' : 'image'),
          React.createElement('span', null, node?.label || edge.from), React.createElement('small', null, role))
      }),
      React.createElement('details', { className: 'drawai-video-ref-picker' },
        React.createElement('summary', { 'aria-label': drawaiT('添加参考内容'), title: drawaiT('连接画布参考内容') }, videoWorkbenchIcon('plus')),
        React.createElement('div', { className: 'drawai-video-ref-menu' },
          React.createElement('strong', null, drawaiT('从画布添加参考')),
          candidates.length ? candidates.map((node) => React.createElement('button', { key: node.id, type: 'button', className: 'drawai-choice-button',
            onClick: async (event) => { const details = event.currentTarget.closest('details'); try { await props.onReference?.(node.id); details.open = false } catch (failure) { setError(failure.message) } }
          }, node.label || node.id)) : React.createElement('p', null, drawaiT('先在画布添加文字、图片或视频，再用箭头连接到此节点。'))))),
    React.createElement('div', { className: 'drawai-video-reference-note', role: 'status', 'aria-label': drawaiT('画布参考节点') },
      refs.length ? drawaiT('已连接 ') + refs.length + drawaiT(' 个参考节点') : drawaiT('连接画布中的内容，可用作视频参考。')),
    stale ? React.createElement('div', { role: 'status', className: 'drawai-export-info' }, drawaiT('描述或参考已变化，当前播放的是上一版视频。')) : null,
    React.createElement('textarea', { className: 'drawai-video-prompt', 'aria-label': drawaiT('视频描述'), placeholder: drawaiT('描述视频内容与风格'),
      value: motion.prompt || '', onChange: (event) => change('prompt', event.target.value) }),
    React.createElement('div', { className: 'drawai-video-composer-footer' },
      React.createElement('details', { className: 'drawai-video-settings' },
        React.createElement('summary', { 'aria-label': drawaiT('视频参数') }, videoWorkbenchIcon('settings'),
          motion.height + 'p · ' + (motion.width === motion.height ? '1:1' : motion.width > motion.height ? '16:9' : '9:16') + ' · ' + (motion.duration || 12) + 's'),
        React.createElement('div', { className: 'drawai-video-settings-menu' },
          React.createElement('label', null, drawaiT('时长（秒）'), React.createElement('input', { type: 'number', min: 2, max: 60, step: 'any', 'aria-label': drawaiT('视频时长'), value: motion.duration || 12,
            onChange: (event) => change('duration', Number(event.target.value)) })),
          React.createElement('label', null, drawaiT('画面比例'), React.createElement('select', { 'aria-label': drawaiT('视频比例'), value: motion.width === motion.height ? 'square' : motion.width > motion.height ? 'wide' : 'tall',
            onChange: (event) => props.onChange(event.target.value === 'square' ? { width: 720, height: 720 } : event.target.value === 'tall' ? { width: 720, height: 1280 } : { width: 1280, height: 720 }) },
            [['wide', drawaiT('横屏')], ['tall', drawaiT('竖屏')], ['square', drawaiT('方形')]].map(([value, label]) => React.createElement('option', { key: value, value }, label)))),
          React.createElement('label', null, drawaiT('帧率'), React.createElement('select', { 'aria-label': drawaiT('视频帧率'), value: motion.fps || 30, onChange: (event) => change('fps', Number(event.target.value)) },
            [12, 24, 25, 30].map((fps) => React.createElement('option', { key: fps, value: fps }, fps + ' fps')))))),
      React.createElement('div', { className: 'drawai-export-info', role: 'status', style: { flex: 1, minWidth: 0 } },
        running ? labels[running.status] + (running.stageDetail?.tool ? ' · ' + running.stageDetail.tool : '') : drawaiT('在对话中描述想制作的视频'))),
    React.createElement('details',{className:'drawai-video-project'},
      React.createElement('summary',null,drawaiT('声音')),
      React.createElement('p',{className:'drawai-export-info'},drawaiT('音频节点保存/试听；在剪辑工作台从画布添加，或用 motion_audio 上时间轴，不需要连线。')),
      React.createElement('button',{type:'button',className:'drawai-btn',onClick:()=>{try{props.onAddAudio?.()}catch(e){setError(e.message)}}},drawaiT('添加音频节点'))),
    error ? React.createElement('div', { role: 'alert', className: 'drawai-imagegen-status err' }, error) : null,
    React.createElement('div', { className: 'drawai-motion-task-heading' }, drawaiT('任务情况'),
      props.onShowTasks ? React.createElement('button', { type: 'button', className: 'drawai-trace-pin', onClick: props.onShowTasks }, drawaiT('全部任务')) : null),
    !jobs.length ? React.createElement('div', { className: 'drawai-export-info' }, drawaiT('旧版视频节点任务只保留记录；新制作请用画布顶栏「剪辑工作台」和选区「加入剪辑素材」')) : null,
    jobs.slice(0, 4).map((job) => React.createElement('div', { key: job.id, className: 'drawai-imagegen-status' },
      React.createElement('div', { role: 'status' }, (job.status==='film-review'?drawaiT('检查整片运动与声音'):labels[job.status]) + (job.stageDetail?.shotId ? ' · ' + job.stageDetail.shotId : '')
        + (job.stageDetail?.tool ? ' · ' + job.stageDetail.tool : '')
        + (job.stageDetail?.componentId ? ' · ' + job.stageDetail.componentId : '') + (job.stageDetail?.attempt > 1 ? drawaiT(' · 第 {attempt} 次尝试', { attempt: job.stageDetail.attempt }) : '')
        + (job.status === 'rendering' ? ' ' + Math.round(job.progress * 100) + '%' : '')),
      job === running ? React.createElement('progress', { 'aria-label': drawaiT('绘制视频进度'), max: 100,
        value: job.status === 'rendering' ? Math.round((job.progress || 0) * 100) : undefined, style: { width: '100%' } }) : null,
      job.qa ? React.createElement('details', { className: 'drawai-export-info' },
        React.createElement('summary', null, job.qa.review?.fidelity === 'reference-samples-passed' ? drawaiT('所有指定样式的样片对照抽检通过') : job.qa.review?.status === 'passed' ? drawaiT('逐镜关键帧视觉抽检通过') : drawaiT('已渲染；效果验收未完成')),
        React.createElement('p', null, job.qa.review?.reason || drawaiT('抽帧验收不等于全片逐帧或运动曲线一致性验证。')),
        (job.qa.warnings || []).map((text, index) => React.createElement('p', { key: index }, text)),
        React.createElement('pre', { style: { maxHeight: 200, overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: 11 } }, JSON.stringify(job.qa.review || { status: 'unavailable' }, null, 2))) : null,

      job.error ? React.createElement('details', { style: { marginTop: 6, minWidth: 0 } },
        React.createElement('summary', { role: 'alert', style: { overflowWrap: 'anywhere', cursor: 'pointer' } }, String(job.error).split(/\r?\n/)[0].slice(0, 160) + (String(job.error).split(/\r?\n/)[0].length > 160 ? '…' : '') + drawaiT('（展开详情）')),
        React.createElement('pre', { style: { maxHeight: 160, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', font: 'inherit' } }, job.error)) : null,
      job.notificationError ? React.createElement('div', { role: 'alert' }, job.notificationError) : null,
      job === running ? React.createElement('button', { type: 'button', className: 'drawai-btn', onClick: () => props.onTask('cancel', job.id).catch((e) => setError(e.message)) }, drawaiT('取消')) : null,
      ['done', 'error', 'cancelled', 'interrupted', 'retained'].includes(job.status) ? React.createElement('button', { type: 'button', className: 'drawai-btn',
        onClick: () => props.onTask('remove', job.id).catch((e) => setError(e.message)) }, drawaiT('移除记录')) : null,
      job.clip ? React.createElement('button', { type: 'button', className: 'drawai-btn', onClick: () => props.onExport(job.clip).catch((e) => setError(e.message)) }, drawaiT('导出此版本')) : null,
      job.qa?.film?React.createElement(MotionFilmReview,{key:job.id+job.qa.film.sha256,job,onLoad:props.onLoadFilm,onSave:props.onReviewFilm,onRevise:undefined}):null,
      job.qa?.audio ? React.createElement('div',{role:'status'},drawaiT('声音：')+(job.qa.audio.status==='mixed'?drawaiT('已混音，需试听'):drawaiT('静音'))+(Number.isFinite(job.qa.audio.samplePeakDb)?drawaiT(' · 采样峰值 ')+job.qa.audio.samplePeakDb+' dB':'')) : null,
      (job.qa?.audio?.warnings||[]).map((warning,index)=>React.createElement('p',{key:'audio-warning-'+index,role:'status'},warning)),
      job.qa?.audio?.variants?.picture ? React.createElement('button',{className:'drawai-btn',onClick:()=>props.onExport(job.clip,'picture').catch(e=>setError(e.message))},drawaiT('导出无声画面')) : null,
      job.qa?.audio?.variants?.noBgm ? React.createElement('button',{className:'drawai-btn',onClick:()=>props.onExport(job.clip,'noBgm').catch(e=>setError(e.message))},drawaiT('导出无背景音乐版')) : null,
      job.clip ? React.createElement('button', { type: 'button', className: 'drawai-btn', onClick: () => props.onUseVersion(job.id).catch((e) => setError(e.message)) }, drawaiT('使用此版本')) : null)),
    motion.composition ? React.createElement('details', { className: 'drawai-video-project' },
      React.createElement('summary', null, drawaiT('工程与版本')),
    motion.composition ? React.createElement('details', { style: { marginTop: 8 } },
      React.createElement('summary', null, drawaiT('编辑分镜（') + motion.composition.shots.length + drawaiT(' 镜）')),
      React.createElement('textarea', { className: 'drawai-imagegen-prompt', style: { minHeight: 160, fontFamily: 'monospace' },
        'aria-label': drawaiT('分镜工程'), value: editor || JSON.stringify(motion.composition, null, 2), onChange: (event) => setEditor(event.target.value) }),
      React.createElement('button', { type: 'button', className: 'drawai-btn', disabled: !!running || starting, onClick: () => {
        try { run(JSON.parse(editor || JSON.stringify(motion.composition))) } catch { setError(drawaiT('分镜 JSON 格式无效')) }
      } }, drawaiT('按此分镜重新渲染')),
      props.onExportProject ? React.createElement('button', { type: 'button', className: 'drawai-btn', onClick: props.onExportProject }, drawaiT('导出分镜与场景源码')) : null) : null,
    motion.composition?.production ? React.createElement('details', { style: { marginTop: 8 } },
      React.createElement('summary', null, drawaiT('制作方案与验证范围')),
      React.createElement('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 11 } }, JSON.stringify(motion.composition.production, null, 2))) : null,
    motion.composition?.shots.filter((shot) => shot.recipeId === 'scene').map((shot) => React.createElement('details', { key: shot.id, style: { marginTop: 8 } },
      React.createElement('summary', null, drawaiT('场景源码 · ') + shot.id + (shot.cardId ? ' · ' + shot.cardId : drawaiT(' · 自由创作'))),
      React.createElement('textarea', { 'aria-label': drawaiT('场景源码 ') + shot.id, value: sceneEditors[shot.id] ?? shot.sceneSource,
        style: { width: '100%', boxSizing: 'border-box', minHeight: 240, fontFamily: 'monospace', fontSize: 11 },
        onChange: (event) => setSceneEditors({ ...sceneEditors, [shot.id]: event.target.value }) }),
      (shot.sceneComponents || []).map((component) => React.createElement('details', { key: component.id },
        React.createElement('summary', null, component.id + ' · ' + component.description),
        React.createElement('textarea', { 'aria-label': drawaiT('组件源码 ') + shot.id + ' ' + component.id,
          value: sceneEditors[shot.id + ':' + component.id] ?? component.source,
          style: { width: '100%', boxSizing: 'border-box', minHeight: 240, fontFamily: 'monospace', fontSize: 11 },
          onChange: (event) => setSceneEditors({ ...sceneEditors, [shot.id + ':' + component.id]: event.target.value }) }))),
      React.createElement('button', { type: 'button', className: 'drawai-btn', disabled: !!running || starting, onClick: () => run({ ...motion.composition,
        shots: motion.composition.shots.map((item) => ({ ...item, ...(sceneEditors[item.id] !== undefined ? { sceneSource: sceneEditors[item.id] } : {}),
          ...(item.sceneComponents ? { sceneComponents: item.sceneComponents.map((component) => ({ ...component,
            source: sceneEditors[item.id + ':' + component.id] ?? component.source })) } : {}) })) }) }, drawaiT('渲染修改后的场景')))) || null) : null,
  )
}
