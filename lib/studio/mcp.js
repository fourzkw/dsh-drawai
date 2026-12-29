// Local MCP stdio. Newline-delimited JSON-RPC, no HTTP listener and no
// general filesystem, process, package-install or arbitrary-script tools.
import { createInterface } from 'node:readline'

const string = { type: 'string', minLength: 1 }
const integer = { type: 'integer', minimum: 0 }
const frames = { type: 'array', minItems: 1, maxItems: 9, uniqueItems: true, items: integer,
  description: '至多 9 个工程绝对帧号。按给定顺序拼图，省略时自动选帧。不与 frame 同时使用。' }
const compare = { type: 'boolean', description: '与原稿同帧对照，最多 4 组。每行左 A 为原稿，右 B 为试制或候选。' }
const revision = { ...string, description: '最新一次 drawai_inspect 返回的 revision' }
const requestId = { ...string, description: '每次提交的唯一值。重试原请求时复用该值', pattern: '^[A-Za-z0-9_-]{1,96}$' }
const freeScene = '可自行编写 HTML 画面、内联 SVG 和 CSS 动画。示例 {"op":"create_web_scene","sourceId":"art","clipId":"intro","startFrame":0,"role":"overlay","html":"<section data-width=1280 data-height=720 data-duration=3><h1 data-editable=title>片名</h1></section>"}。以秒计，需单一外层元素。支持 data-layer、data-editable、@keyframes、SVG 路径与同画面渐变和裁剪。可将 GSAP 的 set/fromTo/to、stagger、addLabel、repeatDelay 和 strokeDashoffset 转为可编辑动画，不执行脚本或外链。主轨插入可顺延后续画面。'
const operations = { type: 'array', minItems: 1, maxItems: 200,
  items: { type: 'object', properties: { op: string }, required: ['op'], additionalProperties: true } }
const frameRef = {
  description: '从工作台复制的帧锚点。Paste the frame reference from the workbench. Omit clipId, frame and frames.',
  anyOf: [string, { type: 'object', additionalProperties: false,
    properties: { projectId: string, clipId: string, globalFrame: integer, localFrame: integer,
      revision: string, elementId: string, cueId: string },
    required: ['projectId', 'clipId', 'globalFrame', 'localFrame', 'revision'] }],
}
const keyframe = { type: 'object', additionalProperties: false, required: ['property', 'value'],
  properties: { property: string, value: { type: 'number' }, easing: string },
  description: '定位单个关键帧，例如 {"property":"opacity","value":0.8}。Use with frameRef to set one clip or element keyframe.' }
const frameEdit = ' 使用 baseRevision 与 operations，或传入 frameRef 与 keyframe 定点编辑。Use either baseRevision + operations or frameRef + keyframe.'
function definition(name, description, properties, required = [], readOnly = true) {
  const edits = !!properties.operations
  return { name: 'drawai_' + name, description: description + (edits ? frameEdit : ''),
    inputSchema: { type: 'object', properties: edits ? { ...properties, frameRef, keyframe } : properties, required,
      additionalProperties: false },
    annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, openWorldHint: false } }
}

export function agentTools(scope) {
  const timing = scope.timing && scope.edit && !scope.clipId
    ? '本连接可用 add_caption、update_caption、delete_caption 和 update_audio。新增字幕要给 subtitleId、text、startFrame 和 endFrame（不含），均用工程帧。已有声音只接受 cueId 和 patch，可调 from、durationInFrames、gainDb、fadeIn、fadeOut、loop、duck 和以秒计的 trimStart。无法更换文件。拼图仅验证画面，声音参数见 audioReview。'
    : ''
  const tools = [
    definition('inspect', '读取授权工程的版本、镜头、创作要求与轨道锁。传 clipId 查看局部关键帧、图层和三维元素 ID。', { frameRef, clipId: string, offset: integer,
      capabilities: { type: 'object', properties: { vision: { type: 'boolean' }, code: { type: 'boolean' },
        tools: { type: 'boolean' }, pilot: { type: 'string', enum: ['passed', 'failed'] },
        failedPilots: integer, budget: { type: 'string', enum: ['compact', 'normal'] } }, additionalProperties: false } }),
    definition('frame', '查看授权范围内的实际合成。frame 返回一个原尺寸 PNG，frames 或留空返回多帧拼图、时间和画面变化提示。帧号从 0 起算。', { frameRef, frame: integer, frames, baseRevision: revision,
      ...(scope.propose && { compare, candidateId: { ...string, description: '可选。取候选的合成帧，帧号须在该片段内' } }) }),
  ]
  if (!scope.clipId) tools.push(
    definition('materials', '按页查看已登记画面素材、音频时间点、交付要求和缺项。用返回的 id 指定 assetId 或 cueId。' +
      (timing ? '本连接可读取字幕内容和声音参数。caption 的 id 用作 subtitleId。' : ''), { offset: integer }),
    definition('assist', '按段落试排素材和标题。可按 cueId 对齐声音，返回可编辑 operations、建议取帧点、阅读提示和交付缺项，不保存。', {
      totalFrames: { ...integer, minimum: 2, description: '指定这组镜头的总帧数。固定镜头和音频对齐优先，其余按阅读量分配。未覆盖区间见 schedule.gaps。' },
      autoPlace: { type: 'boolean', description: '抽检最多 9 帧实际底图，将未指定位置的信息条优先放在避开字幕、细节较少的角落。' },
      startFrame: integer, sections: { type: 'array', minItems: 1, maxItems: 24, items: { type: 'object',
        properties: { title: string, startFrame: integer, durationFrames: integer, subtitle: { type: 'string' },
          assetId: string, cueId: string, allowOverlay: { type: 'boolean' }, pushIn: { type: 'boolean' },
          placement: { type: 'string', enum: ['top-left', 'top-right', 'bottom-left', 'bottom-right'] },
          color: string, accent: string, background: string,
          typography: { type: 'object', description: '可选文字动效。例如 {"unit":"glyph","motion":"rise","order":"center","staggerFrames":2,"durationFrames":12}。unit 可用 glyph、word、line、all。', additionalProperties: true } },
        anyOf: [{ required: ['title'] }, { required: ['assetId'] }], additionalProperties: false } },
    }, ['sections']))
  if (scope.edit && !scope.clipId) tools.push(definition('preview',
    '在内存中试制整组编辑，返回合成拼图、交付缺项和草稿版本。frame 取单帧，frames 自选多帧，compare=true 对照原稿。画面变化提示仅供复核。' + timing + freeScene,
    { baseRevision: revision, operations, frame: integer, frames, compare }))
  if (scope.propose) tools.push(
    definition('assignments', '查看授权范围内的镜头任务和审核结果。领取前核对任务的 clipId、brief 和 status。', {}),
    definition('assignment', '对指定任务执行 claim 领取（30 分钟）、renew 续期或 release 归还。每次操作使用新 requestId，原样重试可取回结果。续期或归还需传领取时返回的 claimId。', {
      taskAction: { type: 'string', enum: ['claim', 'renew', 'release'] }, assignmentId: string, claimId: string, requestId,
    }, ['taskAction', 'assignmentId', 'requestId'], false),
    definition('propose', '提交同一片段的候选，不更改原稿。可用 set_motion_path，或 shift_keyframes、set_keyframes、set_element_keyframes、apply_animation_preset、transform_clip 和 update_clip 的外观、变换、透明度或参数。示例 {"op":"update_clip","clipId":"intro","patch":{"opacity":0.82}}。返回 candidate.id，可用 drawai_frame 对比，交由用户采用。', {
      baseRevision: revision, requestId, description: { type: 'string' }, operations,
      assignmentId: { ...string, description: '交付领取的任务时与 claimId 一起传入' }, claimId: string,
    }, ['requestId'], false),
    definition('proposals', '查看授权范围内的候选与处理状态。只有用户可在工作台采用或拒绝。', {}))
  if (scope.edit) tools.push(definition('edit',
    '仅编辑授权对象。先检查版本，建议先 dryRun。示例 {"op":"shift_keyframes","clipId":"radio-1","elementId":"node-138","points":[{"property":"transform.rotation","frame":57}],"deltaFrames":12}。局部帧从 0 起。另支持 update_clip 的 patch、set_keyframes、set_element_keyframes 和 set_motion_path。路径示例 {"op":"set_motion_path","clipId":"intro","orient":true,"points":[{"frame":0,"x":-120,"y":0,"out":[-40,-100],"easing":"easeInOut"},{"frame":35,"x":120,"y":0,"in":[40,-100]}]}。禁止强制覆盖。' + timing + (scope.clipId ? '' : freeScene), {
      baseRevision: revision, requestId, description: { type: 'string' }, operations, dryRun: { type: 'boolean' },
    }, ['requestId'], false))
  if (scope.export) tools.push(
    definition('export', '按保存版本导出 MP4。wait=false 立即返回任务，需保持连接，断开后停止。相同请求号重试不会重复导出。',
      { baseRevision: revision, requestId, wait: { type: 'boolean' } }, ['baseRevision', 'requestId'], false),
    definition('export_status', '查询本授权下指定请求的进度或成片。只能使用发起导出时的 requestId。', { requestId }, ['requestId']),
    definition('export_cancel', '取消本连接发起的导出。已完成的成片不受影响。', { requestId }, ['requestId'], false))
  return tools
}

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const record = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
function argumentsValid(spec, args) {
  const { properties, required } = spec.inputSchema
  if (!record(args) || !required.every((key) => Object.hasOwn(args, key))) return false
  if (properties.keyframe) {
    if (args.frameRef !== undefined) {
      if (args.operations !== undefined || !record(args.keyframe)) return false
    } else if (args.keyframe !== undefined || !args.operations || !args.baseRevision) return false
  }
  return Object.entries(args).every(([key, value]) => {
    if (!Object.hasOwn(properties, key)) return false
    if (key === 'frameRef') return record(value) || typeof value === 'string'
    const type = properties[key].type
    if (type === 'object') return record(value)
    if (type === 'array') return Array.isArray(value) && value.length >= (properties[key].minItems ?? 0) &&
      value.length <= properties[key].maxItems && value.every(properties[key].items.type === 'integer'
        ? (n) => Number.isSafeInteger(n) && n >= 0 : record)
    if (type === 'integer') return Number.isSafeInteger(value) && value >= 0
    return typeof value === type
  })
}
function content(data) {
  const { image, ...body } = data
  const content = [{ type: 'text', text: JSON.stringify(body) }]
  if (image) content.push({ type: 'image', mimeType: 'image/png', data: image.toString('base64') })
  return { content }
}

export async function serveMcp(agent, input = process.stdin, output = process.stdout) {
  const reader = createInterface({ input, crlfDelay: Infinity, terminal: false })
  const inFlight = new Map()
  const list = agentTools(agent.grant)
  const send = (message) => {
    if (!output.destroyed && !output.writableEnded) output.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  }
  const error = (id, code, message) => send({ id, error: { code, message } })
  let ready = false, initialized = false
  async function dispatch(message) {
    if (!record(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return error(null, -32600, 'Invalid Request')
    const { method, params = {}, id } = message
    if (id === undefined) {
      if (method === 'notifications/initialized' && initialized) ready = true
      if (method === 'notifications/cancelled') inFlight.get(params?.requestId)?.abort(new Error('请求已取消'))
      return
    }
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) return error(null, -32600, 'Invalid ID')
    if (inFlight.has(id)) return error(id, -32600, 'Duplicate request')
    const reply = (result) => send({ id, result })
    if (method === 'ping') return reply({})
    if (method === 'initialize') {
      if (initialized || !record(params) || typeof params.protocolVersion !== 'string') return error(id, -32602, 'Invalid initialize')
      initialized = true
      return reply({ protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities: { tools: {} }, serverInfo: { name: 'drawai', version: '1.0.0' },
        instructions: '请先使用 drawai_inspect。只编辑用户要求的范围。冲突时重新检查，保留其他人的改动。' })
    }
    if (!ready) return error(id, -32002, 'Not initialized')
    if (method === 'tools/list') return reply({ tools: list })
    if (method !== 'tools/call') return error(id, -32601, 'Method not found')
    const tool = list.find((v) => v.name === params?.name)
    const args = params?.arguments ?? {}
    if (!tool || !argumentsValid(tool, args)) return error(id, -32602, '未知工具或参数，检查授权和输入格式')
    if (inFlight.size >= 6) return error(id, -32000, '操作过多，请稍后重试')
    const controller = new AbortController()
    inFlight.set(id, controller)
    try {
      const result = await agent.call(tool.name.slice('drawai_'.length), args, controller.signal, true)
      if (!controller.signal.aborted) reply(content(result))
    } catch (e) {
      if (!controller.signal.aborted) reply({ isError: true, content: [{ type: 'text', text: String(e.message).slice(0, 1024) }] })
    } finally { inFlight.delete(id) }
  }
  const running = new Set()
  try {
    for await (const line of reader) {
      if (!line.trim()) continue
      if (Buffer.byteLength(line, 'utf8') > 2 * 1024 * 1024) { error(null, -32600, 'Request too large'); continue }
      let message
      try { message = JSON.parse(line) } catch { error(null, -32700, 'Parse error'); continue }
      const pending = dispatch(message).catch(() => error(message?.id || null, -32603, 'Internal error'))
      running.add(pending)
      pending.finally(() => running.delete(pending))
    }
  } finally {
    for (const controller of inFlight.values()) controller.abort(new Error('Agent 已断开'))
    await Promise.allSettled([...running])
    await agent.stopBackground?.()
    reader.close()
  }
}
