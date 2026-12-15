// Generate the catalog from trusted local scripts, never a user's library.
// The same content is installed for offline DSH and the standalone app.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { canvasProjectDir } from '../../lib/motion/canvas-project.js'
import { checkedPath, inspectTransfer } from '../../lib/project-transfer.js'
import { studies } from '../../lib/studio/study.js'

const producers = {
  radio: 'demo-motion-radio', bloom: 'check-motion-bloom', ridge: 'check-motion-vectors', citrus: 'check-motion-textures',
  echo: 'check-motion-echo',
}

function produce(key) {
  const output = execFileSync(process.execPath, ['tools/' + producers[key] + '.mjs', '--studio'], {
    windowsHide: true, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024,
  })
  const { workspace } = JSON.parse(output.match(/^Study (.*)$/m)?.[1] || '{}')
  if (!workspace) throw Error('生成示例工程失败 ' + key)
  return workspace
}

function copy(src, dst) {
  if (!lstatSync(src).isFile() || existsSync(dst)) throw Error('示例文件无法写入 ' + dst)
  mkdirSync(dirname(dst), { recursive: true })
  copyFileSync(src, dst)
}

export function packageStudies(app, prepared = {}) {
  for (const { key, id, name } of studies) {
    const root = prepared[key] || produce(key)
    const canvas = join(root, 'Motion.drawai')
    const motion = canvasProjectDir(root, id)
    const inventory = inspectTransfer({ root, id, canvas, motion })
    assert.deepEqual(inventory.summary.missing, [])
    assert.ok(inventory.summary.timelineRevision)
    const example = join(app, 'examples', key)
    const dir = canvasProjectDir(example, id)
    copy(canvas, join(example, 'Motion.drawai'))
    copy(checkedPath(root, join(root, 'poster.png')), join(example, 'poster.png'))
    copy(checkedPath(root, join(motion, 'canvas-project.json')), join(dir, 'canvas-project.json'))
    for (const { from } of inventory.files) {
      const rel = relative(motion, from).split(sep).join('/')
      // Headless poster generation materializes runtime fonts. Each shared
      // font must already be present in app/lib before omitting these copies.
      const shared = /^assets\/fonts\/(DRAWAI-NOTICES\.txt|Noto(Sans|Serif)SC-VF\.ttf)$/.exec(rel)
      if (shared) {
        if (shared[2] && !readFileSync(from).equals(readFileSync(join(app, 'lib', 'motion', 'fonts', shared[1]))))
          throw Error('示例字体与安装包不一致 ' + rel)
        continue
      }
      if (!/^(timeline\.json|assets\/[a-z0-9_-]+\.(wav|svg))$/i.test(rel))
        throw Error('示例含有未登记的文件 ' + rel)
      copy(from, join(dir, rel))
    }
    const result = inspectTransfer({ root: example, id, canvas: join(example, 'Motion.drawai'), motion: dir })
    assert.deepEqual(result.summary.missing, [])
    assert.equal(result.summary.timelineRevision, inventory.summary.timelineRevision)
    console.log('已盘点《' + name + '》', result.summary.files, '个工程文件，共', result.summary.bytes, '字节')
  }
}
