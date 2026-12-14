import { execFileSync } from 'node:child_process'
import { dirname, join, resolve, relative, sep } from 'node:path'
import { readdirSync, writeFileSync } from 'node:fs'

// Emit literal filenames at build time. Uninstall never follows a junction,
// removes a tree, reads paths from a mutable manifest, or enumerates projects.
export function buildInstaller({ nsis, stage, build, dest, ico, buildId, revision, entries }) {
  const output = join(dest, 'DrawAI-Setup-x64-' + revision + '.exe')
  const quote = (name) => {
    if (/[\r\n":*?<>|]/.test(name) || name.split('/').some((s) => !s || s === '.' || s === '..')) throw Error(name)
    return '"$INSTDIR\\' + name.replace(/\$/g, () => '$$').replaceAll('/', '\\') + '"'
  }
  const files = entries.map((item) => item.path).concat('DrawAI.manifest.json')
  const folders = new Set()
  for (const file of files) {
    const parts = file.split('/')
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'))
  }
  // Some package managers retain empty scope folders after --omit=dev.
  // The installer also creates these folders. Preserve unrelated files by
  // removing each directory only if empty, deepest first.
  for (const entry of readdirSync(stage, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) folders.add(relative(stage, join(entry.parentPath || entry.path, entry.name)).split(sep).join('/'))
  }
  const ordered = [...folders].sort((a, b) => a.split('/').length - b.split('/').length)
  const removal = join(build, 'owned-files.nsh')
  writeFileSync(removal, '\uFEFF' + [
    'Push "$INSTDIR"', 'Call un.CheckDirectory',
    ...ordered.flatMap((directory) => ['Push ' + quote(directory), 'Call un.CheckDirectory']),
    'Call un.CheckRunning',
    ...files.map((file) => 'Delete ' + quote(file)),
    ...ordered.reverse().map((dir) => 'RMDir ' + quote(dir)),
  ].join('\r\n'))
  execFileSync(nsis, ['/V2', '/INPUTCHARSET', 'UTF8', '/DSTAGE=' + stage, '/DRESULT=' + output,
    '/DRAWICON=' + ico, '/DREMOVAL=' + removal, '/DIDENTITY=' + buildId,
    resolve('tools/windows/studio.nsi')], { windowsHide: true, stdio: 'inherit', env: { ...process.env, TEMP: build, TMP: build, NSISDIR: dirname(nsis) } })
  return output
}
