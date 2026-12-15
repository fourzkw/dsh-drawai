// Round trip a real managed project's canvas, embedded 3D object, audio,
// material, editable keyframes and creative notes into an empty user library.
import assert from 'node:assert/strict'
import { cp } from 'node:fs/promises'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { agentFixture } from './check-agent-bridge.mjs'
import { createLocalEditor } from '../lib/studio/local.js'
import { readTimeline, writeTimeline } from '../lib/motion/timeline-store.js'
import { applyTimelineCommands } from '../lib/motion/commands.js'
import { timelineRevision } from '../lib/motion/timeline.js'
import { saveBackup, backupPlan } from '../lib/project-backup.js'
import { writePcm } from './motion-study.mjs'

const f = await agentFixture()
const { root, host, post, path, id, command } = f
const home = process.env.DRAWAI_HOME
const folder = dirname(path)
const motion = join(folder, 'motion')
const target = join(root, '新设备')
const notes = '试试雨后暖色侧光。'
let receiver
try {
  const { ticket } = await post('project-list')
  const ui = (action, args) => post('project-' + action, { ticket, id, ...args })
  const prepare = () => ui('backup-plan')
  const record = (version) => ui('backup', { version })
  host.connect('viewer', '访客', 'read-only')
  const read = (await host.post('viewer', 'project-list')).payload
  await assert.rejects(command('backups', '--connection', f.grant.id))
  for (const operation of ['backups', 'backup-plan', 'backup', 'backup-check', 'backup-restore']) {
    const name = 'project-' + operation
    const blocked = (await host.post('viewer', name, { ticket: read.ticket, id })).payload
    assert.ok(!blocked.ok && /只读/.test(blocked.error))
    assert.equal((await host.post('dsh', name, { ticket: 'bad', id })).payload.ok, false)
  }
  await assert.rejects(ui('backup-check', { name: '../library' }), /校验/)
  const old = await prepare()
  await ui('rename', { title: '拾音 · 雨后' })
  await assert.rejects(record(old.version), /变化/)
  const second = await prepare()
  const props = JSON.parse(readFileSync(path, 'utf8'))
  const media = join(folder, 'Canvas.drawai.media', 'clip-a')
  mkdirSync(media, { recursive: true })
  writeFileSync(join(media, 'manifest.json'), JSON.stringify({ source: 'source.bin' }))
  props.pages[0].doc.nodes.push({ id: 'featured', label: '测试', x: 10, y: 20, w: 180, h: 100, layer: '1',
    style: 'rounded=1;', data: { mediaClip: 'clip-a', drawaiTaskId: 'discard-id' } })
  writeFileSync(path, JSON.stringify(props))
  await assert.rejects(record(second.version), /变化/)
  const missing = await prepare()
  assert.ok(missing.missing.includes('media/clip-a/source.bin'))
  await assert.rejects(record(missing.version), /缺失/)
  writeFileSync(join(media, 'source.bin'), Buffer.alloc(512 * 1024, 42))
  writePcm(join(motion, 'assets'), 'sound.wav', 2, (s) => Math.cos(880 * Math.PI * s) * .25)
  const audio = { op: 'add_audio', cueId: 'bed', file: 'sound.wav', role: 'bgm', from: 0, durationInFrames: 40 }
  const edited = applyTimelineCommands(readTimeline(motion), [audio]).timeline
  writeTimeline(motion, edited)
  const revision = timelineRevision(readTimeline(motion))
  writeFileSync(join(folder, 'creative', 'notes.txt'), notes)
  for (const name of ['motion/candidates.json', 'motion/.agent-assignments.json', 'motion/.out/result.mp4', 'motion/assets/secrets.json',
    'motion/session.json', 'motion/.env', 'requests/agent.json', 'history/private.json', 'exports/private.mp4']) {
    const file = join(folder, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'private')
  }
  const plan = await prepare()
  const made = await record(plan.version)
  assert.equal(made.title, '拾音 · 雨后')
  assert.equal(made.id, id)
  assert.equal(made.files, plan.files)
  assert.ok(!readFileSync(join(made.path, 'Canvas.drawai'), 'utf8').includes('discard-id'))
  const allowed = readdirSync(made.path, { recursive: true }).join('\n')
  assert.ok(!/private|\.env|candidates|agent|session|history|requests|exports|\.out|secrets|\.tmp/i.test(allowed), allowed)
  assert.equal((await command('backups')).backups[0].registered, true)
  const checked = await command('backup-check', '--backup', made.name)
  assert.ok(checked.verified && checked.digest === made.digest)
  assert.equal(checked.timelineRevision, revision)
  await assert.rejects(ui('backup-restore', { name: made.name }), /全局工程库/)
  const another = await command('backup', '--project', id)
  assert.notEqual(another.name, made.name)
  assert.equal(another.digest, made.digest)
  console.log('PASS 两个入口备份一致，拒绝过期盘点、缺失素材、重复 ID、非本机授权和无效票据')
  const source = { root: folder, canvas: path, id, title: made.title, motion, managed: true,
    manifest: JSON.parse(readFileSync(join(folder, 'project.json'))) }
  const directory = join(home, 'backups')
  const version = backupPlan(source, directory).version
  const controller = new AbortController()
  let count = 0
  await assert.rejects(saveBackup({ directory, project: source, version, signal: controller.signal,
    verify: () => { if (++count === 3) controller.abort() } }), /abort/i)
  count = 0
  await assert.rejects(saveBackup({ directory, project: source, version, verify: () => {
    if (++count === 3) writeFileSync(join(folder, 'creative', '修改.txt'), '写入中')
  } }), /变化/)
  assert.deepEqual(readdirSync(directory).sort(), [made.name, another.name].sort())
  console.log('PASS 中断和复制中更改不会发布半份备份，已完成的备份保持可读')
  process.env.DRAWAI_HOME = target
  const destination = join(target, 'backups', made.name)
  const sound = join(destination, 'motion', 'assets', 'sound.wav')
  await cp(made.path, destination, { recursive: true })
  assert.ok(existsSync(sound))
  receiver = createLocalEditor()
  const catalog = await receiver.post('project-list')
  assert.equal(catalog.projects.length, 0)
  const restore = () => receiver.post('project-backup-restore', { ticket: catalog.ticket, name: made.name })
  const damaged = readFileSync(sound)
  damaged[221] ^= 255
  writeFileSync(sound, damaged)
  await assert.rejects(restore(), /校验/)
  const projects = join(target, 'library', 'projects')
  assert.deepEqual(readdirSync(projects), [])
  await assert.rejects(command('backup-check', '--backup', made.name))
  copyFileSync(join(made.path, 'motion', 'assets', 'sound.wav'), sound)
  const header = join(destination, 'backup.json')
  writeFileSync(header, readFileSync(header, 'utf8').replace('雨后', '改名'))
  assert.ok((await command('backups')).backups[0].damaged)
  await assert.rejects(restore(), /校验/)
  copyFileSync(join(made.path, 'backup.json'), header)
  assert.equal((await command('backup-check', '--backup', made.name)).digest, made.digest)
  console.log('PASS 备份头或声音文件等长损坏均可识别，校验失败无残留工程')
  const race = await Promise.allSettled([restore(), command('backup-restore', '--backup', made.name)])
  assert.equal(race.filter((v) => v.status === 'fulfilled').length, 1, JSON.stringify(race.map((v) => v.reason?.message)))
  const saved = await receiver.open(id)
  const restored = dirname(saved.path)
  assert.equal(saved.title, made.title)
  assert.deepEqual(readFileSync(join(restored, 'Canvas.drawai.media', 'clip-a', 'source.bin')), readFileSync(join(media, 'source.bin')))
  assert.deepEqual(readFileSync(join(restored, 'motion', 'assets', 'sound.wav')), readFileSync(join(motion, 'assets', 'sound.wav')))
  assert.equal(readFileSync(join(restored, 'creative', 'notes.txt'), 'utf8'), notes)
  assert.equal((await command('inspect', '--project', id)).revision, revision)
  assert.equal((await command('connections', '--project', id)).connections.length, 0)
  assert.equal(readdirSync(projects).length, 1)
  assert.ok(existsSync(join(destination, 'backup.json')))
  assert.equal((await receiver.post('project-list')).projects.length, 1)
  if (process.argv.includes('--frame')) {
    const image = join(target, 'review.png')
    await command('frame', '--project', id, '--frame', '58', '--out', image)
    assert.equal(readFileSync(image).toString('ascii', 1, 4), 'PNG')
  }
  console.log('PASS 换用户恢复，双进程只能发布一份，画布、媒体、声音、创作笔记、时间线版本与工程 ID 保留，授权不随行')
} finally {
  process.env.DRAWAI_HOME = home
  receiver?.close()
  await f.close()
}
