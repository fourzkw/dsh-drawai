import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { studioHealth } from './health.js'
import { bundledStudies, openStudy, presentStudy } from './study.js'
import { createLocalEditor } from './local.js'
import { connectAgent } from './agent.js'
import { serveMcp } from './mcp.js'
import { createConnection, listConnections, revokeConnection, codexConfig } from './connections.js'
import { chooseLibrary, inspectLibraries } from '../library-location.js'

const help = [
  'DrawAI 本机命令行',
  '  doctor   离线检查浏览器、FFmpeg、素材和工程库',
  '  examples  查看随附的示例工程和名称',
  '  example [--sample radio|bloom|ridge|citrus|echo]  加入工程库，已存在时保留原件',
  '  projects | create --title 名称 | library | library-use --directory 目录 [--previous-id 旧库ID]',
  '  backups | backup --project ID  查看本机备份目录或创建已保存工程的备份',
  '  backup-check | backup-restore --backup 备份目录名  校验或恢复，保留原 ID，不覆盖现有工程',
  '  inspect --project ID [--clip ID] [--json 参数]',
  '  materials --project ID  查询素材、音频时间点和交付缺项',
  '  preview --project ID --allow-edit --input 试制.json [--frames 0,12,30] [--compare] --out 试制.png',
  '  frame --project ID [--frame 帧号 | --frames 0,12,30] --out 文件.png',
  '  assist | propose | proposals | edit | export  --project ID --input 参数.json [--allow-propose] [--allow-edit] [--allow-export]',
  '  assignments | assignment --connection ID [--input 任务.json]  (claim / renew / release)',
  '  export_status --project ID --allow-export --json 参数  查询原 requestId 的导出结果',
  '  connect --project ID [--clip ID] [--allow-propose] [--allow-edit] [--allow-timing] [--allow-export] [--hours 8]',
  '  --allow-timing 与整片 --allow-edit 一起使用，允许增删改字幕和调整已有声音，不允许导入或删除音频文件',
  '  connections --project ID | revoke --project ID --connection 授权ID',
  '  mcp --connection 授权ID',
  '  mcp --project ID [--clip ID] [--allow-propose] [--allow-edit] [--allow-timing] [--allow-export]',
  '  --input - 从标准输入读取 JSON。命令行由本机用户运行，MCP 客户端只接收已授权的工具。',
].join('\n')

async function inputArgs(v) {
  if (v.input && v.json) throw Error('请选择一种 JSON 输入方式')
  let raw = v.json
  if (v.input === '-') {
    raw = ''
    process.stdin.setEncoding('utf8')
    for await (const part of process.stdin) {
      raw += part
      if (raw.length > 2 * 1024 * 1024) throw Error('输入过大')
    }
  } else if (v.input) raw = readFileSync(v.input, 'utf8')
  const args = raw ? JSON.parse(raw.replace(/^\uFEFF/, '')) : {}
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('参数必须是 JSON 对象')
  if (v.frame != null) args.frame = Number(v.frame)
  if (v.frames != null) {
    if (!/^\d+(,\d+)*$/.test(v.frames)) throw Error('--frames 需要逗号分隔的整数')
    args.frames = v.frames.split(',').map(Number)
  }
  if (v.compare) args.compare = true
  return args
}

export async function runCli(argv) {
  const string = { type: 'string' }, flag = { type: 'boolean' }
  const { values: v, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    help: flag, title: string, project: string, clip: string, json: string, input: string, out: string, frame: string,
    frames: string, compare: flag, sample: string, backup: string,
    'allow-edit': flag, 'allow-propose': flag, 'allow-export': flag, 'allow-timing': flag, directory: string, 'previous-id': string, connection: string,
    hours: string, label: string,
  } })
  const [action] = positionals
  if (!action || v.help || action === 'help') { console.log(help); return }
  if (positionals.length !== 1) throw Error('命令后请使用命名参数')
  if (action === 'doctor') {
    const result = await studioHealth()
    if (!result.browser.ready || !result.ffmpeg.ready || !result.library.ready) process.exitCode = 1
    return result
  }
  if (action === 'examples') return { examples: bundledStudies().map(presentStudy) }
  if (action === 'example') return openStudy({ key: v.sample })
  if (action === 'library') return inspectLibraries()
  if (action === 'library-use') return chooseLibrary(v.directory, { previousId: v['previous-id'] })
  if (['backups', 'backup', 'backup-check', 'backup-restore'].includes(action)) {
    if (v.connection) throw Error('授权连接不能操作备份')
    if (action === 'backup' && !v.project) throw Error('请指定 --project 工程 ID')
    if (action.startsWith('backup-') && !v.backup) throw Error('请指定 --backup 备份目录名')
    const host = createLocalEditor()
    try {
      const { ticket, enabled, reason } = await host.post('project-list')
      if (!enabled) throw Error(reason)
      const args = { ticket, id: v.project, name: v.backup }
      if (action === 'backup') args.version = (await host.post('project-backup-plan', args)).version
      return await host.post('project-' + action, args)
    } finally { host.close() }
  }
  if (action === 'projects' || action === 'create') {
    const local = createLocalEditor({ readOnly: action === 'projects' })
    try {
      const { projects, enabled, reason, ticket } = await local.post('project-list')
      if (!enabled) throw Error(reason)
      if (action === 'projects') return { projects }
      const { id, title } = await local.post('project-create', { title: v.title, ticket })
      return { id, title }
    } finally { local.close() }
  }
  if (!v.project && !v.connection) throw Error('请使用 --project 指定工程或使用 --connection 指定授权')
  if (action === 'revoke' && v.project && v.connection) {
    revokeConnection(v.connection, v.project)
    return { revoked: true }
  }
  if (action === 'connections' && v.project) return { connections: listConnections(v.project) }
  if (v.connection && (v.project || v.clip || v['allow-propose'] || v['allow-edit'] || v['allow-export'] || v['allow-timing'])) throw Error('连接已有权限，不能追加范围')
  const scope = { projectId: v.project, clipId: v.clip, propose: !!v['allow-propose'], edit: !!v['allow-edit'],
    allowExport: !!v['allow-export'], allowTiming: !!v['allow-timing'], connection: v.connection }
  const agent = await connectAgent(scope)
  try {
    if (action === 'mcp') { await serveMcp(agent); return }
    if (action === 'connect' && v.project) {
      const connection = createConnection({ ...scope, hours: Number(v.hours || 8), label: v.label })
      return { connection, config: codexConfig(connection) }
    }
    const result = await agent.call(action, await inputArgs(v))
    if (result.image) {
      if (!v.out) throw Error('需要 --out 指定新的 PNG 文件')
      writeFileSync(v.out, result.image, { flag: 'wx' })
      delete result.image
      result.output = resolve(v.out)
    }
    return result
  } finally { agent.close() }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const result = await runCli(process.argv.slice(2))
    if (result !== undefined) console.log(JSON.stringify(result))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
