import assert from 'node:assert/strict'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { currentPreviewNames, previewVideoDirectory } from '../src/motion/preview-media.js'
import { cleanPreviewStorage, inspectPreviewStorage } from '../src/motion/preview-storage.js'

const tmp = resolve('.tmp')
mkdirSync(tmp, { recursive: true })
const root = mkdtempSync(join(tmp, 'preview-storage-'))
const dir = join(root, 'workspace')
const videos = previewVideoDirectory(dir)
const images = join(dirname(videos), 'images')
const write = (folder, name, text, age = 2) => {
  const path = join(folder, name)
  writeFileSync(path, text)
  const date = new Date(Date.now() - 86400000 * age)
  utimesSync(path, date, date)
  return path
}
const range = (char) => 'range-' + char.repeat(64) + '.mp4'
const source = { recipeId: 'video', file: 'large.mp4', name: '样例', width: 3840, height: 2160, sha256: 'A'.repeat(64) }
const timeline = { shots: [source] }
try {
  mkdirSync(dir)
  assert.equal(inspectPreviewStorage(dir, timeline).count, 0)
  assert.ok(!existsSync(join(dir, '.out')), '检查空工程不能建目录')
  mkdirSync(videos, { recursive: true })
  mkdirSync(images)
  mkdirSync(join(dir, 'assets'))
  const original = write(join(dir, 'assets'), source.file, 'original')
  const sceneArt = write(join(dir, 'assets'), 'scene.png', Buffer.alloc(140000))
  const current = [...currentPreviewNames(dir, timeline)]
  assert.equal(current.length, 2, '还没用到的素材和仅由场景引用的图片也要受保护')
  const protectedPaths = current.map((name) => write(name.startsWith('v-') ? videos : images, name, 'valid'))
  const playing = write(videos, range('b'), 'live')
  const fresh = write(videos, range('c'), 'warm', 0.5)
  const output = write(videos, 'film.mp4', 'film')
  const external = write(root, range('f'), 'final')
  const linked = join(videos, range('f'))
  linkSync(external, linked)
  const partial = write(videos, '.' + range('1'), 'temp')
  const old = [write(videos, range('d'), 'abc'), write(images, 'i-' + '2'.repeat(20) + '.jpg', 'img'),
    write(videos, 'v-旧素材-' + '5'.repeat(14) + '-709-g15.mp4', 'old')]
  const options = { live: ['__preview/videos/' + range('b')] }
  const { approval, selectedCount, selectedBytes, protectedBytes, count } = inspectPreviewStorage(dir, timeline, options)
  assert.equal(count, 7)
  assert.equal(selectedCount, 3)
  assert.equal(selectedBytes, 9)
  assert.equal(protectedBytes, 18)
  assert.equal(inspectPreviewStorage(dir, timeline, { ...options, targetMiB: 256 }).selectedCount, 0)
  assert.throws(() => inspectPreviewStorage(dir, timeline, { targetMiB: -1 }), /无效/)
  assert.throws(() => cleanPreviewStorage(dir, timeline, options), /确认/)
  assert.throws(() => cleanPreviewStorage(dir, timeline, { approval, live: [range('d')] }), /清单/)
  assert.throws(() => cleanPreviewStorage(dir, timeline, { ...options, approval, targetMiB: 4096 }), /清单/)
  write(videos, range('d'), 'replaced')
  assert.throws(() => cleanPreviewStorage(dir, timeline, { ...options, approval }), /清单/)
  assert.ok(old.every(existsSync))
  const changed = inspectPreviewStorage(dir, timeline, options)
  assert.deepEqual(cleanPreviewStorage(dir, timeline, { ...options, approval: changed.approval }),
    { count: 3, bytes: changed.selectedBytes, skipped: 0 })
  assert.ok(old.every((path) => !existsSync(path)))
  assert.ok([...protectedPaths, original, sceneArt, playing, fresh, output, external, linked, partial].every(existsSync))
  assert.equal(inspectPreviewStorage(dir, timeline, options).selectedBytes, 0)
  assert.throws(() => cleanPreviewStorage(dir, timeline, { ...options, approval: changed.approval }), /清单/)
  const redirect = join(root, 'redirect')
  mkdirSync(redirect)
  symlinkSync(join(dir, '.out'), join(redirect, '.out'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => inspectPreviewStorage(redirect, timeline), /目录/)
  assert.throws(() => cleanPreviewStorage(redirect, timeline, { approval }), /目录/)
  assert.equal(readFileSync(original, 'utf8'), 'original')
  console.log('PASS preview storage protects current assets, open sessions, recent files, outputs and links, then rechecks the approved inventory')
} finally {
  if (dirname(root) === tmp) rmSync(root, { recursive: true, force: true })
}
