// Assemble the Windows desktop application from a locked dependency set.
// Use a new staging directory on every invocation; never update an install in place.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Resvg } from '@resvg/resvg-js'
import { canvasProjectDir } from '../lib/motion/canvas-project.js'
import { inspectTransfer } from '../lib/project-transfer.js'
import { radioId } from '../lib/studio/study.js'
import { probeFfmpeg } from '../lib/ffmpeg-manager.js'

const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
const { values } = parseArgs({ options: {
  'node-license': { type: 'string' }, ffmpeg: { type: 'string' }, 'ffmpeg-notes': { type: 'string' },
  'dsh-offline': { type: 'boolean' }, 'no-zip': { type: 'boolean' }, nsis: { type: 'string' }, sample: { type: 'string' },
} })
if (process.platform !== 'win32' || process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) < 20)
  throw Error('请在 Windows x64 上使用 Node.js 20 或更新版本打包')
const sha = (data) => createHash('sha256').update(data).digest('hex')
const read = (path) => readFileSync(path, 'utf8')
const run = (cmd, args, options) => execFileSync(cmd, args, { windowsHide: true, encoding: 'utf8',
  maxBuffer: 24 * 1024 * 1024, ...options })
const version = JSON.parse(read('package.json'))
const revision = run('git', ['rev-parse', '--short=12', 'HEAD']).trim()
const csc = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const license = resolve(values['node-license'] || join(dirname(process.execPath), 'LICENSE'))
assert.match(read(license), /Node\.js is licensed/i, '请用 --node-license 提供相同版本 Node.js 的 LICENSE')
const ffmpeg = resolve(values.ffmpeg || process.env.DRAWAI_FFMPEG_PATH || run('where.exe', ['ffmpeg.exe']).trim().split(/\r?\n/)[0])
const notes = resolve(values['ffmpeg-notes'] || join(dirname(ffmpeg), '..'))
assert.ok(existsSync(join(notes, 'LICENSE')) && existsSync(join(notes, 'README.txt')), '请提供 FFmpeg 的 LICENSE 和 README.txt 所在目录')
const ff = await probeFfmpeg(ffmpeg)
assert.ok(ff.ok, 'FFmpeg 无法运行')
const folder = resolve('dist')
mkdirSync(folder, { recursive: true })
const dest = mkdtempSync(join(folder, 'desktop-' + revision + '-'))
const stage = join(dest, 'DrawAI')
const app = join(stage, 'app')
const build = join(dest, 'build')
const bin = join(app, 'runtime')
const licenses = join(app, 'licenses')
const put = (file, data) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, data, { flag: 'wx' })
}
const copy = (src, dst) => {
  if (!lstatSync(src).isFile() || existsSync(dst)) throw Error('不安全的发布文件 ' + src)
  mkdirSync(dirname(dst), { recursive: true })
  copyFileSync(src, dst)
}
const normalize = (name) => name.split(sep).join('/')
const safe = (folder, name) => {
  if (!name || isAbsolute(name) || /(^|[\\/])\.\.?([\\/]|$)|[:\r\n"*?]/.test(name)) throw Error('打包文件名无效')
  return join(folder, name)
}
const node = process.execPath
console.log('Windows 工作目录', dest)
copy(node, join(bin, 'node.exe'))
copy(license, join(bin, 'NODE-LICENSE.txt'))
copy(ffmpeg, join(bin, 'ffmpeg.exe'))
copy(join(notes, 'LICENSE'), join(bin, 'FFMPEG-LICENSE.txt'))
copy(join(notes, 'README.txt'), join(bin, 'FFMPEG-README.txt'))
copy('LICENSE', join(app, 'LICENSE'))
for (const mod of ['three', 'react', 'react-dom', 'lottie-web', 'mediabunny']) {
  const base = resolve('node_modules', mod)
  const name = readdirSync(base).find((v) => /^licen[cs]e(?:\.[a-z]+)?$/i.test(v))
  if (name) copy(join(base, name), join(licenses, mod + '.txt'))
}
put(join(licenses, 'sources.txt'), [
  'DrawAI Studio · local preview ' + revision, 'https://github.com/fourzkw/dsh-drawai',
  'Node.js ' + process.version + ' · https://nodejs.org/dist/' + process.version + '/',
  'FFmpeg ' + ff.version + ' · runtime/FFMPEG-README.txt',
  'Media · lib/motion/media-library/NOTICE.md',
  'Additional licenses are included in the corresponding package folders and prebuilt bundles.',
].join('\r\n'))

// Do not copy a working checkout, npm cache, DSH profile, personal config,
// service credentials, development peers or any project outside the example.
const files = run('git', ['ls-files', '-z', 'lib/']).split('\0').filter(Boolean)
assert.ok(files.includes('lib/studio/launch.js') && files.includes('lib/studio/cli.js'))
for (const name of files) {
  if (name === 'lib/index.js' || /^lib\/motion\/(media-library|fonts)\//.test(name)) continue
  copy(name, safe(app, name))
}
for (const [name, extras] of [['fonts', ['font-faces.json']], ['media-library', ['NOTICE.md', 'upstream-files.json']]]) {
  const directory = 'lib/motion/' + name
  const map = JSON.parse(read(directory + '/checksums.sha256.json'))
  assert.equal(map.version, 1)
  assert.ok(Object.keys(map.files).length > 0)
  for (const extra of ['checksums.sha256.json', ...extras]) copy(join(directory, extra), join(app, directory, extra))
  for (const [file, expected] of Object.entries(map.files)) {
    const src = safe(directory, file)
    const bytes = readFileSync(src)
    assert.equal(bytes.length, expected.bytes, src)
    assert.equal(sha(bytes), expected.sha256, src)
    put(join(app, src), bytes)
  }
  console.log('已校验', name, Object.keys(map.files).length)
}

for (const file of ['package.json', 'package-lock.json']) copy(file, join(build, file))
run(node, [resolve('node_modules/npm/bin/npm-cli.js'), 'ci', '--prefer-offline', '--omit=dev', '--ignore-scripts',
  '--no-audit', '--no-fund', '--legacy-peer-deps'], { cwd: build, stdio: 'inherit' })
const deps = join(build, 'node_modules')
assert.ok(!existsSync(join(deps, '@deepseek-ai', 'dsh-tools')) && !existsSync(join(deps, 'remotion')))
cpSync(deps, join(app, 'node_modules'), { recursive: true,
  filter: (path) => !/^(?:\.bin|\.package-lock\.json)$/.test(relative(deps, path).split(sep).at(-1)) })
put(join(app, 'package.json'), JSON.stringify({ name: 'drawai-studio', private: true, version: version.version,
  type: 'module', revision, dependencies: version.dependencies }, null, 2))
let sample = values.sample && resolve(values.sample)
if (!sample) {
  const result = run(node, ['tools/demo-motion-radio.mjs', '--studio'], { timeout: 180000 })
  sample = JSON.parse(result.match(/^Study (.*)$/m)?.[1] || '{}').workspace
}
const canvas = join(sample, 'Motion.drawai')
const motion = canvasProjectDir(sample, radioId)
const inventory = inspectTransfer({ root: sample, id: radioId, canvas, motion })
assert.deepEqual(inventory.summary.missing, [])
assert.ok(inventory.summary.timelineRevision)
const example = join(app, 'examples', 'radio')
copy(canvas, join(example, 'Motion.drawai'))
copy(join(sample, 'poster.png'), join(example, 'poster.png'))
copy(join(motion, 'canvas-project.json'), join(canvasProjectDir(example, radioId), 'canvas-project.json'))
for (const { from } of inventory.files) {
  const rel = normalize(relative(motion, from))
  if (!/^(canvas-project\.json|timeline\.json|assets\/[a-z0-9_-]+\.(wav|svg)|assets\/fonts\/(DRAWAI-NOTICES\.txt|Noto(Sans|Serif)SC-VF\.ttf))$/i.test(rel))
    throw Error('示例含有未登记的文件 ' + rel)
  copy(from, safe(example, relative(sample, from)))
}
console.log('已盘点《拾音》', inventory.summary.files, '个文件')

function icon() {
  const buffers = [16, 24, 32, 48, 64, 128, 256].map((size) => ({
    size, buffer: new Resvg(read('src/studio/icon.svg'), { fitTo: { mode: 'width', value: size } }).render().asPng(),
  }))
  const head = Buffer.alloc(6 + buffers.length * 16)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(buffers.length, 4)
  let current = head.length
  buffers.forEach(({ size, buffer }, i) => {
    const at = 6 + i * 16
    head[at] = head[at + 1] = size % 256
    head.writeUInt16LE(1, at + 4)
    head.writeUInt16LE(32, at + 6)
    head.writeUInt32LE(buffer.length, at + 8)
    head.writeUInt32LE(current, at + 12)
    current += buffer.length
  })
  return Buffer.concat([head, ...buffers.map((v) => v.buffer)])
}
const ico = join(build, 'DrawAI.ico')
put(ico, icon())
run(csc, ['/nologo', '/target:winexe', '/codepage:65001', '/platform:x64', '/optimize+',
  '/win32icon:' + ico, '/out:' + join(stage, 'DrawAI.exe'), '/reference:System.Windows.Forms.dll',
  resolve('tools/windows/DrawAI.cs')], { stdio: 'inherit' })
put(join(stage, 'drawai.cmd'), read('tools/windows/drawai.cmd').replace(/\r?\n/g, '\r\n'))
put(join(stage, '使用说明.txt'), '\uFEFF' + read('tools/windows/README.txt').replace(/\r?\n/g, '\r\n'))

const entries = []
function scan(dir) {
  for (const leaf of readdirSync(dir).sort()) {
    const file = join(dir, leaf)
    const stat = lstatSync(file)
    if (stat.isDirectory()) scan(file)
    else if (stat.isFile()) entries.push({ path: normalize(relative(stage, file)), bytes: stat.size, sha256: sha(readFileSync(file)) })
    else throw Error('发布包中存在链接或特殊文件')
  }
}
scan(stage)
const digest = sha(JSON.stringify(entries))
const buildId = revision + '-' + digest.slice(0, 8)
put(join(stage, 'DrawAI.manifest.json'), JSON.stringify({ name: 'DrawAI Studio', revision, buildId, files: entries }, null, 2))
console.log('文件清单', entries.length, '最长相对路径', Math.max(...entries.map((v) => v.path.length)))
const output = { dest, stage, buildId, revision }
if (values['dsh-offline']) {
  const { buildDshKit } = await import('./windows/dsh-package.mjs')
  output.dsh = buildDshKit(output)
}
if (!values['no-zip']) {
  output.zip = join(dest, 'DrawAI-Windows-x64-' + revision + '.zip')
  run('tar.exe', ['-a', '-c', '-f', output.zip, '-C', dest, 'DrawAI'], { stdio: 'inherit' })
}
if (values.nsis) {
  const { buildInstaller } = await import('./windows/installer.mjs')
  output.setup = buildInstaller({ nsis: resolve(values.nsis), stage, build, dest, ico, buildId, revision, entries })
}
for (const file of [output.zip, output.setup].filter(Boolean)) {
  put(file + '.sha256', sha(readFileSync(file)) + '  ' + relative(dest, file) + '\r\n')
}
put(join(dest, 'result.json'), JSON.stringify(output, null, 2))
console.log('DrawAI Windows', JSON.stringify(output))
