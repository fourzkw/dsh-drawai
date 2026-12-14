import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, copyFileSync, readFileSync, mkdirSync, writeFileSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'

// Build a local-only DSH package with its own static assets, FFmpeg and
// production dependencies. No desktop launcher, copy of Node, DSH SDK,
// session, credentials or project library is included.
export function buildDshKit({ stage, dest, revision }) {
  const dir = mkdtempSync(join(dest, 'dsh-win-'))
  const app = join(stage, 'app')
  const pkg = JSON.parse(readFileSync('package.json'))
  const standalone = JSON.parse(readFileSync(join(app, 'package.json')))
  if (standalone.revision !== revision || standalone.version !== pkg.version)
    throw Error('插件与桌面程序的构建版本不同')
  for (const folder of ['lib', 'licenses', 'node_modules', 'examples']) {
    cpSync(join(app, folder), join(dir, folder), { recursive: true, errorOnExist: true, force: false, filter: () => true })
  }
  mkdirSync(join(dir, 'runtime'))
  for (const name of ['ffmpeg.exe', 'FFMPEG-LICENSE.txt', 'FFMPEG-README.txt']) {
    copyFileSync(join(app, 'runtime', name), join(dir, 'runtime', name))
  }
  for (const name of ['lib/index.js', 'cordis.patch.yml', 'LICENSE']) copyFileSync(name, join(dir, name))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    ...pkg, private: true, version: pkg.version + '-local.win' + revision, os: ['win32'], cpu: ['x64'],
    files: ['lib', 'runtime', 'licenses', 'examples', 'cordis.patch.yml'], scripts: undefined, devDependencies: undefined,
    bundledDependencies: Object.keys(pkg.dependencies),
  }, null, 2))
  const npm = resolve('node_modules/npm/bin/npm-cli.js')
  const filename = execFileSync(process.execPath,
    [npm, 'pack', '--ignore-scripts', '--offline', '--silent', '--pack-destination', dest], {
      cwd: dir, encoding: 'utf8', windowsHide: true,
    }).trim()
  if (!/^dsh-drawai-[.\w-]+\.tgz$/.test(filename)) throw Error('打包结果无效 ' + filename)
  const file = join(dest, filename)
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex')
  writeFileSync(file + '.sha256', digest + '  ' + filename + '\r\n')
  return file
}
