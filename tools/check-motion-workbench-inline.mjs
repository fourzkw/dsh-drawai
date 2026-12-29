// 画布内剪辑视图的回归：会话身份、双挂载、返回/暂停、主题同步、窄栏属性面板与快捷键边界。
import assert from 'node:assert/strict'
import { drawaiRegisterMessages, drawaiSetLanguage, drawaiT } from '../src/i18n.js'
import { mediaFile } from '../src/motion/source-adapters.js'
import { canvasMotionItem, motionSelectionRoots } from '../src/motion-core.js'
import { readFileSync } from 'node:fs'

const client = readFileSync('src/client.js', 'utf8')
const panel = readFileSync('src/motion-panel.js', 'utf8')
const runtime = readFileSync('src/motion/workbench-runtime.jsx', 'utf8')
const previewFrame = readFileSync('src/motion/workbench-preview-frame.js', 'utf8')
const picture = readFileSync('src/motion/motion-picture.jsx', 'utf8')
const host = ['src/drawai-host.js', 'src/host-workbench.js', 'src/host-motion-tools.js'].map(file => readFileSync(file, 'utf8')).join('\n')

function functionSource(source, name) {
  const start = source.indexOf('function ' + name + '(')
  assert.ok(start >= 0, '找不到函数 ' + name)
  let depth = 0
  let began = false
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === '{') { depth += 1; began = true }
    else if (source[index] === '}') {
      depth -= 1
      if (began && depth === 0) return source.slice(start, index + 1)
    }
  }
  throw new Error('函数没有闭合：' + name)
}

// A project label may be identical to a UI message. Only the fallback is UI copy.
{
  const messages = JSON.parse(readFileSync('src/i18n/workbench.json', 'utf8'))
  const variables = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
  for (const [source, english] of Object.entries(messages)) {
    assert.ok(english.trim(), source)
    assert.deepEqual(variables(english), variables(source), source)
  }
  drawaiRegisterMessages(messages)
  const sourceLabel = new Function('tr', functionSource(runtime, 'sourceLabel') + '\nreturn sourceLabel')(drawaiT)
  drawaiSetLanguage('en')
  assert.equal(sourceLabel({}), 'Untitled asset')
  assert.equal(sourceLabel({ name: '已保存' }), '已保存')
  assert.equal(sourceLabel({ label: '视频' }), '视频')
  assert.equal(drawaiT('第 {page} 页', { page: 2 }), 'Page 2')
  drawaiSetLanguage('zh')
  assert.equal(sourceLabel({}), '未命名素材')
  assert.equal(drawaiT('第 {page} 页', { page: 2 }), '第 2 页')
  drawaiSetLanguage('auto')
}

const mergePlanOf = new Function(
  functionSource(runtime, 'stableJson') + '\n' +
  functionSource(runtime, 'timelineSignatureWithoutImports') + '\n' +
  functionSource(runtime, 'sameValue') + '\n' +
  functionSource(runtime, 'projectImportMergePlan') + '\n' +
  'return projectImportMergePlan',
)()
const mergeBase = { tracks: [{ clips: [] }], shots: [], audio: [{ id: 'base' }] }
const mergeCurrent = { tracks: [{ clips: [{ id: 'local' }] }], shots: [], audio: [{ id: 'base' }] }
assert.deepEqual(
  mergePlanOf(mergeCurrent, mergeBase, { tracks: mergeBase.tracks, shots: [{ id: 'new' }], audio: mergeBase.audio }),
  { importsOnly: true, includeAudio: false, canAdvanceBase: true },
  '只有素材导入时保留本地轨道，音频未变化时不要用旧磁盘值覆盖本地草稿',
)
assert.deepEqual(
  mergePlanOf(mergeCurrent, mergeBase, { tracks: mergeBase.tracks, shots: [], audio: [{ id: 'disk-audio' }] }),
  { importsOnly: true, includeAudio: true, canAdvanceBase: true },
  '画布导入新音频且本地音轨未改时可自动合并',
)
assert.deepEqual(
  mergePlanOf({ ...mergeCurrent, audio: [{ id: 'local-audio' }] }, mergeBase,
    { tracks: mergeBase.tracks, shots: [], audio: [{ id: 'disk-audio' }] }),
  { importsOnly: true, includeAudio: false, canAdvanceBase: false },
  '画布音频与本地未保存音频同时变化时保留本地草稿并暂停推进基线',
)
assert.deepEqual(
  mergePlanOf({ ...mergeCurrent, audio: [{ id: 'local-audio' }] }, mergeBase,
    { tracks: mergeBase.tracks, shots: [], audio: mergeBase.audio }),
  { importsOnly: true, includeAudio: false, canAdvanceBase: true },
  '磁盘音频没变时可以推进素材基线，但仍不能覆盖本地音频草稿',
)
assert.equal(
  mergePlanOf(mergeCurrent, mergeBase, { tracks: [{ clips: [{ id: 'other' }] }], shots: [], audio: mergeBase.audio }).importsOnly,
  false,
  '轨道被另一个窗口修改时不能当作单纯素材导入',
)

const usageByIdOf = new Function(
  functionSource(runtime, 'sourceUsageByIdOf') + '\nreturn sourceUsageByIdOf',
)()
const usage = usageByIdOf({
  shots: [
    { id: 'source-a-v1', originKey: 'source-a', referenceIds: ['source-b'] },
    { id: 'source-a-v2', originKey: 'source-a' },
    { id: 'source-b' },
  ],
  tracks: [{ clips: [
    { id: 'clip-a1', shotId: 'source-a-v1' },
    { id: 'clip-a2', shotId: 'source-a-v1', referenceSourceId: 'source-b' },
  ] }],
}, [
  { id: 'source-a-v1', originKey: 'source-a' },
  { id: 'source-a-v2', originKey: 'source-a' },
  { id: 'source-b' },
])
assert.equal(usage.get('source-a-v1').usedByClips, 2, '素材使用次数要一次索引完成')
assert.equal(usage.get('source-b').referencedByClips, 1, '片段动效参考要计入删除保护')
assert.equal(usage.get('source-b').referencedBySources, 1, '素材间参考要计入删除保护')
assert.equal(usage.get('source-a-v1').versionCount, 2, '同源版本数要按 originKey 聚合')

const compactJournal = new Function(
  functionSource(runtime, 'compactCommandJournal') + '\nreturn compactCommandJournal',
)()
const compactedAudio = compactJournal([
  { op: 'update_audio', cueId: 'music', patch: { gainDb: -4 } },
  { op: 'update_audio', cueId: 'music', patch: { fadeIn: 8 } },
  { op: 'update_audio', cueId: 'hit', patch: { gainDb: -2 } },
])
assert.deepEqual(compactedAudio, [
  { op: 'update_audio', cueId: 'music', patch: { gainDb: -4, fadeIn: 8 } },
  { op: 'update_audio', cueId: 'hit', patch: { gainDb: -2 } },
], '连续拖动同一条音轨要压缩成一个变更')
assert.deepEqual(compactJournal([
  { op: 'set_keyframes', clipId: 'clip-a', keyframes: [{ frame: 0, property: 'opacity', value: 1 }] },
  { op: 'set_keyframes', clipId: 'clip-a', keyframes: [{ frame: 0, property: 'opacity', value: 0 }] },
]), [
  { op: 'set_keyframes', clipId: 'clip-a', keyframes: [{ frame: 0, property: 'opacity', value: 0 }] },
], '连续编辑同一片段的关键帧只保留最终状态')

const stableOperation = new Function('OPS',
  functionSource(runtime, 'commandWithStableIds') + '\nreturn commandWithStableIds')({
  newClipId: (prefix) => prefix + '-stable',
})
const overwriteOperation = stableOperation({ tracks: [] }, {
  op: 'overwrite_clip', shotId: 'x', startFrame: 0,
})
assert.equal(overwriteOperation.role, undefined)
assert.equal(overwriteOperation.clipId, 'clip-stable', '默认主轨覆盖必须生成 clip 前缀的稳定 ID')
assert.equal(stableOperation({ tracks: [] }, {
  op: 'add_audio', file: 'hit.wav', from: 0,
}).cueId, 'cue-stable', '新增音轨必须预分配稳定 ID')

const sessionKey = new Function(functionSource(client, 'motionWorkbenchSessionKey') + '\nreturn motionWorkbenchSessionKey')()
const documentA = sessionKey('s', 'a.drawai', 'doc-a')
const documentB = sessionKey('s', 'b.drawai', 'doc-b')
assert.equal(documentA, 's\ndoc:doc-a')
assert.equal(sessionKey('s', 'renamed-a.drawai', 'doc-a'), documentA, '改名或同工作区移动后仍复用同一个剪辑 iframe')
assert.equal(sessionKey('s', 'folder/moved-a.drawai', 'doc-a'), documentA, '路径变化不能改变文档级剪辑身份')
assert.notEqual(documentA, documentB, '两份画布必须使用不同工程')
assert.notEqual(documentA, sessionKey('s2', 'a.drawai', 'doc-a'), '换 DSH 会话必须换会话')
assert.equal(sessionKey('s', 'fallback.drawai', ''), 's\npath:fallback.drawai', '只有文档 ID 尚未读到时才用路径兜底')

const themeVars = {}
const themeStyle = { getPropertyValue(name) { return themeVars[name] || '' } }
globalThis.window = {
  location: { origin: 'http://drawai.test' },
  getComputedStyle: () => themeStyle,
  matchMedia: () => ({ matches: false }),
}
globalThis.document = { documentElement: {}, body: {} }
const helpers = new Function('React', 'motionCore', panel + '\nreturn { workbenchUrlWithTheme, hostWorkbenchTheme, workbenchToneOfHost }')(
  { useState() {}, useEffect() {}, useRef() {}, useCallback() {}, createElement() {} }, {},
)
assert.equal(helpers.workbenchUrlWithTheme('/drawai/workbench?token=abc', 'light'), '/drawai/workbench?token=abc&theme=light')
assert.equal(helpers.workbenchUrlWithTheme('/drawai/workbench', 'dark'), '/drawai/workbench?theme=dark')
Object.assign(themeVars, {
  '--dsw-alias-bg-base': '#ffffff',
  '--dsw-alias-bg-overlay': '#fbfcfd',
  '--dsw-alias-border-l2': '#d8dde5',
  '--dsw-alias-label-primary': '#20242b',
  '--dsw-alias-label-secondary': '#6b7280',
  '--dsw-alias-brand-primary': '#2f6fed',
})
const light = helpers.hostWorkbenchTheme()
assert.equal(light.tone, 'light')
assert.equal(light.panel, '#fbfcfd')
assert.equal(light.accent, '#2f6fed')
Object.assign(themeVars, {
  '--dsw-alias-bg-base': 'rgb(20, 21, 25)',
  '--dsw-alias-bg-overlay': '#202126',
  '--dsw-alias-border-l2': '#353842',
  '--dsw-alias-label-primary': '#eceef2',
  '--dsw-alias-label-secondary': '#a4a8b0',
  '--dsw-alias-brand-primary': '#8b7cff',
})
const dark = helpers.hostWorkbenchTheme()
assert.equal(dark.tone, 'dark', '宿主底色为深色时加载页/剪辑页要切深色')
assert.equal(dark.border, '#353842')

// 同一 CanvasView 里画布与剪辑 iframe 始终挂载，返回只是隐藏。
assert.match(client, /const \[motionWorkbenchVisible, setMotionWorkbenchVisible\] = React\.useState\(false\)/)
assert.match(client, /if \(motionWorkbench && motionWorkbench\.key === key\) \{[\s\S]{0,160}setMotionWorkbenchVisible\(true\)/, '同一文档再次进入要复用现有 iframe，不再申请新会话')
assert.match(client, /motionWorkbench \? React\.createElement\(MotionWorkbenchInline/)
assert.match(client, /frameRef: motionWorkbenchFrameRef, visible: motionWorkbenchVisible/)
assert.match(client, /onDirtyChange: \(dirty\) => \{ motionWorkbenchDirtyRef\.current = dirty === true \}/)
assert.match(panel, /'data-visible': visible \? 'true' : 'false'/)
assert.match(panel, /display: visible \? 'flex' : 'none'/)
assert.match(panel, /data-drawai-workbench-frame/)
assert.match(panel, /drawai-workbench-back/)
assert.match(panel, /drawai-workbench-theme/)
assert.match(panel, /drawai-workbench-suspend/)
assert.match(panel, /drawai-workbench-resume/)
assert.match(client, /\.drawai-workbench-inline\{position:absolute;inset:0;/, '剪辑页必须铺满 DrawAI 标签内容区')
const railStart = client.indexOf("className: 'drawai-rail-wrap'")
const railEnd = client.indexOf('\n  }', railStart)
assert.ok(railStart >= 0 && railEnd > railStart)
const railReturn = client.slice(railStart, railEnd)
assert.doesNotMatch(railReturn, /MotionWorkbenchInline/, '剪辑页不能挂在 48px 宽的右侧元素条容器里')
assert.match(client, /const motionWorkbenchLayer = motionWorkbench \? React\.createElement\(MotionWorkbenchInline/)
assert.match(client, /className: 'drawai-root',[\s\S]{0,2200}motionWorkbenchLayer,/, '剪辑页要挂在 .drawai-root 下，才能覆盖整个标签内容区')
assert.match(client, /function renderSelectionToolbar\(\) \{[\s\S]{0,180}motionWorkbenchVisible/, '剪辑页打开时必须卸载画布浮动工具条，否则 Popover 顶层会盖住 iframe')
const backSource = functionSource(client, 'backToCanvasFromWorkbench')
assert.match(backSource, /setMotionWorkbenchVisible\(false\)/)
assert.doesNotMatch(backSource, /setMotionWorkbench\(null\)/, '返回画布不能卸载剪辑 iframe')
const openSource = functionSource(client, 'openMotionWorkbench')
for (const source of [openSource, backSource]) {
  assert.doesNotMatch(source, /setPageIndex|setViewOverride|setSelectedIds/,
    '进出剪辑工作台不能重设画布页码、视口或选区')
}
assert.doesNotMatch(openSource, /nodeId|node\.id/, '画布顶栏入口不能依赖当前选中的视频节点')
assert.match(openSource, /mediaAction\('workbench-session', \{ page: pageIndex \}/,
  '工作台会话只能提交画布页码，工程由宿主按文档持久 ID 定位')

// 预览由素材/场景版本自动更新，不再把“刷新预览”当作用户步骤。
{
  // 模拟只读工作台，不触发打包轮询。首个播放器因原片解码失败而被移除。
  const opening = runtime.slice(runtime.indexOf('const openPreview ='), runtime.indexOf('const autoRefreshPreview ='))
  const actions = []
  const source = '/preview/token/trimmed/%E7%89%87%201.mov#t=1,3'
  const boot = { bundleUrl: '/bundle.js', previewMediaBase: '/preview/token/', previewMedia: { pending: true } }
  const mounted = { current: false }, lock = { current: false }
  let refresh = { status: 'idle' }
  const simulate = new Function('tr', 'React', 'BOOT', 'activatePreview', 'workbenchMounted', 'previewRefreshLock',
    'setPreviewRefresh', 'previewRefresh', 'previewReady', 'planState',
    functionSource(runtime, 'openingProxyReady') + '\n' + opening)
  async function render(shots, ready = false) {
    let index = 0
    simulate(drawaiT, {
      useCallback: (fn) => fn,
      useEffect: (fn) => { if (index++ || !mounted.current) fn() },
    }, boot, async (bundle) => {
      actions.push(bundle.bundleUrl)
      throw Object.assign(new Error('decode'), { name: 'MediaPlaybackError', src: source })
    }, mounted, lock, (state) => { refresh = state }, refresh, ready, { plan: { shots } })
    await Promise.resolve()
  }
  const clip = { recipeId: 'video', file: 'trimmed/片 1.mov' }
  const proxy = { ...clip, previewVideo: '__preview/videos/clip.mp4' }
  await render([clip])
  await render([clip, { ...proxy, file: 'other.mov' }])
  await render([proxy], true)
  assert.equal(actions.length, 1, '其他素材的代理和健康播放器都不应触发重试')
  await render([proxy])
  await render([proxy])
  assert.deepEqual(actions, ['/bundle.js', '/bundle.js'], '对应代理就绪后只重试一次，即使再次失败')
  assert.equal(refresh.status, 'error')
}
assert.doesNotMatch(runtime, /刷新预览|重新打包预览/, '工作台不能保留手动刷新预览入口')
assert.match(runtime, /request\('preview-status', \{ sceneRevision: scenePack\?\.revision \}\)/,
  '工作台要携带当前代码版本轮询，改码后不需要手动刷新')
assert.match(runtime, /if \(result\.scenePack\) setScenePack\(result\.scenePack\)/,
  '工作台要在收到新代码版本时更新预览')
assert.match(runtime, /await activatePreview\(result\)/, '打包完只切换播放器')
assert.doesNotMatch(runtime, /location\.reload\(/, '预览更新期间编辑器必须一直挂载')
assert.match(runtime, /React\.useSyncExternalStore\(store\.subscribeUi, store\.getUiFrame/, '播放头 UI 必须订阅独立 store')
assert.match(runtime, /subscribeFrame\(paint\)/, '时间轴红线要直接订阅逐帧位置，不触发 React 重渲染')
assert.doesNotMatch(runtime, /setPlayhead\(/, '播放头不能再通过 App state 每帧重渲染整棵工作台')
assert.match(runtime, /loading="lazy" decoding="async"/, '素材卡预览图要延迟解码，不能一次加载整库')
assert.match(host, /action === 'preview-status'/, '宿主必须提供轻量的预览版本检查')
assert.match(host, /bundleStale: workbenchPreviewStale\(session, timeline, body\.bundleKey\)/, '素材同步要检查当前播放器的版本')
assert.match(runtime, /previewMediaBase:/, '工作台预览要显式使用代理资源根路径')
assert.match(previewFrame, /latest\.current\.previewMediaBase \|\| latest\.current\.mediaBase/,
  '预览 iframe 要优先指向降载后的媒体路由')
assert.match(host, /\/drawai\/workbench\/preview-media/, '宿主必须注册预览代理媒体路由')
const asset = { recipeId: 'video', file: 'raw.mp4', previewVideo: 'proxy.mp4' }
assert.equal(mediaFile({ ...asset, preview: true }), 'proxy.mp4')
assert.equal(mediaFile(asset), 'raw.mp4')
assert.match(picture, /mediaFile\(clip\)/, '预览视频和图片都通过统一的代理选择入口')
assert.match(picture, /pauseWhenBuffering=\{clip\.preview === true \? false : undefined\}/,
  '只在工作台预览关闭缓冲暂停，正式渲染保持 Remotion 默认值')
assert.match(runtime, /removeSourceFromProject/, '素材区要提供删除动作')
assert.match(runtime, /changeProject\('remove-source',[\s\S]{0,140}baseRevision: revisionRef\.current/, '删除素材应当带当前版本')
assert.match(runtime, /const changeProject =[\s\S]{0,600}await request\(action, args\)[\s\S]{0,150}args\.baseRevision !== revisionRef\.current/,
  '共用写入入口必须调用工程 API 并识别迟到的结果')
assert.match(runtime, /删除素材/, '素材卡要显示删除入口')
assert.match(runtime, /OPS\.removeSourceLinks\(mergeProjectSources\(item, next\), source\.id\)/,
  '删除素材后要同步清掉撤销/重做快照里的断引用')
assert.match(runtime, /journal\.push\(prepared\)/, '工作台只能在命令成功后写入待保存变更集')
assert.match(runtime, /const useOperations = !fullSaveRequiredRef\.current && operations\.length > 0 && operations\.length <= 200/,
  '普通片段编辑保存要优先提交变更集，并保留整份保存回退条件')
assert.doesNotMatch(runtime, /save\(true\)|request\('save',[\s\S]{0,110}force/, '不得强制绕过版本检查')
assert.match(runtime, /request\('save', useOperations[\s\S]{0,100}operations, baseRevision/,
  '工作台保存要把命令与 baseRevision 一起提交给宿主')
assert.doesNotMatch(runtime, /timelineRef\.current\?\.audio[\s\S]{0,160}fullSaveRequiredRef\.current = true/,
  '音频改动已有 L1 命令，不能无条件回退整份保存')
assert.match(host, /action === 'remove-source'/, '宿主必须处理删除素材')
assert.match(host, /removed = removeSource\(current, sourceId\)/, '宿主删除前要检查素材引用')
assert.match(host, /commitTimeline\(session\.dir,[\s\S]{0,220}mutate\(current\)[\s\S]{0,120}removeSource\(current, sourceId\)/,
  '删除素材必须经过统一提交边界')
assert.match(client, /motionCore\.canvasMotionItem\(/, '画布与工作台共用选区分类')
assert.match(host, /canvasMotionItem\(loaded\.doc/, '工具和画布共用同一套素材分类')
{
  const nodes = Array.from({ length: 65 }, (_, i) => ({ id: 'n' + i, parent: i ? 'n' + (i - 1) : undefined })).reverse()
  const audio = { id: 'sound', data: { drawaiAudio: '1', audioClip: 'clip', audioRole: 'voice', audioAt: '2' } }
  const doc = { nodes: [...nodes, audio], edges: [{ id: 'edge', from: 'n0', to: 'n2' }, { id: 'outside', from: 'n2', to: 'sound' }] }
  assert.deepEqual(motionSelectionRoots(doc, ['sound', 'n64', 'n0']).map((n) => n.id), ['n0', 'sound'])
  const view = (nodes, edges) => ({ snapshot: edges.map((e) => e.id).join(',') })
  const group = canvasMotionItem(doc, { nodeIds: ['n0'], separate: true }, view)
  assert.equal(group.nodeIds.length, 65, '逆序深层分组保留全部后代')
  assert.equal(group.sourceNodeId, 'n0')
  assert.equal(group.nodeIds[0], 'n0', '来源保留根节点，与文档排列无关')
  assert.equal(group.snapshot, 'edge', '只带入内部连线')
  assert.equal(group.originKey, 'node:n0')
  const chosen = canvasMotionItem(doc, { nodeIds: ['n0'], edgeIds: ['outside'] }, view)
  assert.equal(chosen.snapshot, 'edge,outside', '显式勾选外部连线也可以导入')
  const cue = canvasMotionItem(doc, { nodeIds: ['sound'] })
  assert.equal(cue.type, 'audio')
  assert.equal(cue.mediaClip, 'clip')
  assert.equal(cue.settings.role, 'voice')
  assert.equal(cue.settings.at, 2)
  nodes.at(-1).parent = 'n1'
  assert.throws(() => motionSelectionRoots(doc, ['n64']), /循环/)
  assert.throws(() => canvasMotionItem(doc, { nodeIds: ['missing'] }, view), /删除/)
}
assert.match(runtime, /drawai-workbench-pick-canvas/, '工作台素材区要能请求当前画布元素')
assert.match(client, /drawai-workbench-canvas-nodes/, '画布要返回当前页元素清单')
assert.match(panel, /drawai-workbench-import-canvas/, 'iframe 外壳要转发工作台导入请求')
assert.match(runtime, /＋ 从画布添加/, '素材区必须有画布元素入口')
assert.match(runtime, /className="wb-library-grid"/, '素材区要使用可滚动的素材网格')
assert.match(runtime, /className="wb-library-filters"/, '素材区要有剪映式分类导航')
assert.match(runtime, /aria-label=\{tr\('素材分类'\)\}/, '素材分类要可被辅助技术识别')
assert.match(runtime, /aria-pressed=\{category === item\.id\}/, '分类按钮要反映当前选中状态')
assert.match(runtime, /className="wb-source-duration"/, '素材缩略图要显示时长角标')
assert.match(runtime, /className="wb-source-new">NEW/, '最新素材版本要有清晰标记')
assert.doesNotMatch(runtime, /wb-library-strip/, '素材区不能退回底部横向卡片条')
const mainStart = runtime.indexOf('<div className="wb-main">')
const libraryStart = runtime.indexOf('<SourceLibrary', mainStart)
const previewStart = runtime.indexOf('<div className="wb-preview-col">', mainStart)
assert.ok(libraryStart > mainStart && libraryStart < previewStart, '素材库要位于主工作区左侧、预览之前')
assert.match(runtime, /CanvasNodePicker/, '画布元素选择要支持多选')
assert.match(runtime, /atFrame: playheadStore\.getFrame\(\)/, '从工作台添加音频要落在当前播放头')
assert.match(runtime, /overlayTracksOf/, '时间轴必须渲染全部叠加轨')
assert.match(runtime, /overlays\.slice\(\)\.reverse\(\)\.map/, '叠加轨按上层在前显示')
assert.match(runtime, /const \[selectedClipIds, setSelectedClipIds\] = React\.useState/,
  '时间轴必须支持多选片段')
assert.match(runtime, /const additive = event\.ctrlKey \|\| event\.metaKey \|\| event\.shiftKey/,
  'Ctrl/⌘/Shift 点击应追加或取消片段选择')
assert.match(runtime, /const additive = event\.ctrlKey \|\| event\.metaKey \|\| event\.shiftKey[\s\S]{0,260}if \(additive\) return/,
  '修饰键多选不能同时启动片段或分组拖动')
assert.match(runtime, /clipGroups\.get\(hit\.clip\.groupId\)/,
  '点击已分组片段要选中整组')
assert.match(runtime, /op: 'group_clips'/, '工作台编组必须走统一命令层')
assert.match(runtime, /op: 'ungroup_clips'/, '工作台解组必须走统一命令层')
assert.match(runtime, /op: 'move_group'/, '纯叠加轨分组整体拖动必须走统一命令层')
assert.match(runtime, /op: 'delete_group'/, '删除分组必须走统一命令层')
assert.match(runtime, />\{tr\('编组'\)\}<\/button>/, '时间轴工具栏要有编组入口')
assert.match(runtime, />\{tr\('解组'\)\}<\/button>/, '时间轴工具栏要有解组入口')
assert.match(runtime, /删除分组/, '分组片段属性要明确删除的是整组')
assert.match(runtime, /group\.hasMain/, '主轨分组不能伪装成可自由平移的叠加分组')
assert.match(runtime, /planState\.error \? tr\('时间轴数据无效：'\)/, '无效时间轴不能把整个工作台 React 树打崩')
assert.match(runtime, /maxClipDurationFor\(source, clip\.inOffset, clip\.speed\)/, '属性面板要按源偏移和倍速使用统一时长上限')
assert.match(runtime, /上移一层[\s\S]{0,200}下移一层/, '叠加片段属性要有整轨层级操作')
assert.match(runtime, /op: overwrite \? 'overwrite_clip'/, '素材卡覆盖必须走统一命令层')
assert.match(runtime, /op: 'set_keyframes'/, '关键帧编辑必须走统一命令层')
assert.match(runtime, /op: 'update_audio'/, '音轨编辑必须走统一命令层')
assert.match(runtime, /op: 'delete_audio'/, '音轨删除必须走统一命令层')
assert.match(runtime, /snapClipStart/, '片段和音频拖动要复用同一套首尾吸附')
assert.match(runtime, /className="wb-field wb-keyframe-editor"/, '属性面板要有关键帧编辑区')
assert.match(runtime, /aria-label=\{tr\('关键帧值'\)\}/, '关键帧值必须可以直接修改')
assert.match(runtime, /清除全部关键帧/, '关键帧编辑区要能一键清除')
assert.match(runtime, /◆/, '时间轴片段要显示关键帧标记')
assert.match(host, /item\.settings = audioNodeSettings\(node\.data\)/, '音频导入参数必须由宿主重新读取，不信任客户端')
assert.match(host, /items,[\s\S]{0,80}atFrame: importAtFrame/, '工作台播放头帧要传给导入事务')

// 视频节点回到普通媒体职责：播放/预览/导入可以保留，编辑和绘制视频入口不再挂在这里。
const videoBranchStart = client.indexOf("if (nodes.length === 1 && edges.length === 0 && isVideoNodeData(nodes[0].data))")
const videoBranchEnd = client.indexOf("const styleOf = (cell)", videoBranchStart)
assert.ok(videoBranchStart >= 0 && videoBranchEnd > videoBranchStart, '应能定位视频节点工具栏')
const videoBranch = client.slice(videoBranchStart, videoBranchEnd)
assert.doesNotMatch(videoBranch, /label: '编辑'|label: '绘制视频'|绘制复刻/, '视频节点不能保留编辑或绘制视频入口')
assert.match(videoBranch, /VideoNodeToolbar/, '空视频节点仍保留上传、信息和删除')
assert.match(videoBranch, /renderExport/, '普通视频导出能力保留')

// 镜头卡/风格卡只落到画布；新工程素材必须从选区或工作台进入，不能借视频节点连线。
const shotPanel = readFileSync('src/shotcard-panel.js', 'utf8')
const stylePanel = readFileSync('src/mgstyle-panel.js', 'utf8')
const addShotSource = functionSource(client, 'addShotCards')
const addStyleSource = functionSource(client, 'addMgStyle')
for (const source of [shotPanel, stylePanel, addShotSource, addStyleSource]) {
  assert.doesNotMatch(source, /targetId|视频节点|并连接/, '镜头卡/风格卡流程不能要求选择或连接视频节点')
}

// 切页不换工程、不卸载工作台；关闭内部画布标签仍走未保存保护。
const switchSource = functionSource(client, 'switchPage')
assert.doesNotMatch(switchSource, /motionWorkbench|confirmCloseMotionWorkbench/, '翻页时不能关闭或重开剪辑工作台')
assert.match(client, /const guard = closeGuardsRef\.current\.get\(key\)[\s\S]{0,420}typeof verdict\.then === 'function'/, '内部标签关闭要等异步确认')
assert.match(client, /onCloseGuard/)
assert.doesNotMatch(client, /window\.confirm\(/, 'DSH 插件 iframe 会忽略 window.confirm，未保存确认必须用画布内对话框')
assert.match(client, /function askMotionWorkbenchDiscard\(/, '未保存确认要返回 Promise')
assert.match(client, /className: 'drawai-motion-discard'/)
assert.match(client, /放弃修改并关闭/)
assert.match(client, /继续编辑/)

// DSH 外层标签关闭也必须按 tab.id / tab.contentId 找到当前画布的守卫。
const tabGuard = new Function(
  functionSource(client, 'motionWorkbenchHostGuardKey') + '\n' +
  functionSource(client, 'motionWorkbenchCloseGuardForTab') + '\n' +
  functionSource(client, 'pathFromAddress') + '\n' +
  'return { key: motionWorkbenchHostGuardKey, find: motionWorkbenchCloseGuardForTab }',
)()
const guards = new Map()
const dirtyGuard = () => false
guards.set(tabGuard.key('s1', 'tab:outer-tab'), new Set([dirtyGuard]))
const byTabId = tabGuard.find('s1', { id: 'outer-tab', contentId: 'sidebar://diagram' }, guards)
assert.equal(typeof byTabId, 'function', '页类型外层 tab 的 contentId 解析不出路径，必须仍能按 tab.id 找回守卫')
assert.equal(byTabId(), false, '外层关闭时未保存守卫必须拒绝关闭')
assert.equal(tabGuard.find('s2', { id: 'outer-tab', contentId: 'sidebar://diagram' }, guards), null, '守卫必须按会话隔离')

const pathGuards = new Map()
pathGuards.set(tabGuard.key('s1', 'path:D:/Work/A.drawai'), new Set([dirtyGuard]))
const byPath = tabGuard.find('s1', { contentId: 'dsh-resource://file/session/s1/D:/Work/A.drawai' }, pathGuards)
assert.equal(byPath(), false, '资源页仍要能按 contentId 找回守卫')
assert.equal(
  tabGuard.find('s1', { navigation: { address: 'dsh-resource://file/D:\\Work\\a.drawai' } }, pathGuards)(),
  false,
  '地址大小写/反斜杠差异不能绕过守卫',
)
assert.equal(tabGuard.find('s1', { contentId: 'D:/Work/B.drawai' }, pathGuards), null, '守卫必须按画布隔离')

const cleanGuard = () => true
const bothGuards = new Map()
bothGuards.set(tabGuard.key('s1', 'tab:outer-tab'), new Set([cleanGuard, dirtyGuard]))
assert.equal(tabGuard.find('s1', { id: 'outer-tab' }, bothGuards)(), false, '同一外层标签内的任一画布未保存都必须阻止关闭')

assert.match(client, /return registerMotionWorkbenchHostGuard\(sessionId, hostTabId, target, guardMotionWorkbenchHostClose\)/)
assert.match(client, /sidebarRight\.closeIn\(sessionId, hostTabId\)/, '外层标签确认放弃后要显式关闭宿主标签')
assert.match(client, /ctx\.sidebarRight\.registerCloseHandler\(KIND, \(sessionId, tab\) => \{[\s\S]{0,260}guard\(\) === false[\s\S]{0,160}throw new Error/)

// 工作台自己的单条主工具栏、属性抽屉、主题和快捷键边界。
assert.match(runtime, /aria-label=\{tr\('返回画布'\)\}/)
assert.match(runtime, /tr\('第 \{page\} 页', \{ page: activePage \}\)/)
assert.match(runtime, /drawai-workbench-dirty/)
assert.match(runtime, /drawai-workbench-exported/)
assert.doesNotMatch(runtime, /drawai-workbench-applied/)
assert.match(client, /motionWorkbenchOpeningRef\.current === key/, '连续点击同一入口只能有一个建会话请求')
assert.match(client, /function motionWorkbenchSessionKey\(sessionId, path, projectId\)/, '画布工程身份必须绑定持久文档 ID')
assert.match(client, /className: 'drawai-btn drawai-workbench-entry'[\s\S]{0,260}\}, drawaiT\('剪辑工作台'\)\)/, '画布顶栏必须保留统一工作台入口')
assert.doesNotMatch(host, /loaded\.doc\.nodes\.find\(isMotionNode\)/, 'motion_spec 不能隐式拿第一个视频节点当规格锚点')
assert.match(runtime, /data-drawai-theme=light/)
assert.match(runtime, /\.wb-inspector\{position:absolute/)
assert.match(runtime, /\.wb-inspector\.open/)
assert.doesNotMatch(runtime, /if \(narrow\) setInspectorOpen\(true\)/, '窄栏选中片段不能自动展开属性抽屉，必须由用户按需打开')
assert.match(runtime, /max-height:46vh/)
const escapeAt = runtime.indexOf("if (event.key === 'Escape')")
const typingAt = runtime.indexOf('if (typing) return')
assert.ok(escapeAt >= 0 && typingAt > escapeAt, 'Esc 在剪辑区返回画布，但输入框内先失焦，不触发全局删除/撤销')
assert.match(runtime, /backToCanvas\(\); return/)
const windowKeyHandler = runtime.slice(runtime.indexOf('const onKey = (event) =>'), runtime.indexOf('window.addEventListener(\'keydown\', onKey)'))
assert.match(windowKeyHandler, /if \(typing\) return[\s\S]*ctrlKey[\s\S]*event\.code === 'Space'[\s\S]*Delete/)
assert.match(runtime, /onPointerDownCapture=\{focusWorkbench\}/, '时间轴 pointerdown 会 preventDefault，必须显式把键盘焦点收回剪辑区')
assert.match(runtime, /onPointerUpCapture=\{focusWorkbench\}/, '拖拽结束后也要把焦点收回剪辑区')
assert.match(runtime, /window\.focus\(\)/, '只 focus 元素不够，必须聚焦 iframe 的 browsing context')
assert.match(runtime, /tag === 'input' \|\| tag === 'textarea' \|\| tag === 'select'/, '聚焦剪辑区时不能抢输入框焦点')

// 宿主外壳：初始主题来自 URL，后续主题切换显式转发；加载页也能返回画布。
assert.match(host, /params\.get\("theme"\)/)
assert.match(host, /drawai-workbench-theme/)
assert.match(host, /drawai-workbench-back/)
assert.match(host, /page: session\.page \+ 1, canvas: session\.path/)

console.log('Motion inline workbench: keyed persistence, background export, dirty guards, theme and keyboard scoping passed.')
