// This script ships inside each export and runs on the editor's computer.
import { randomUUID } from 'node:crypto'
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

function installDraft(source, draftLocation) {
  if (!isAbsolute(draftLocation) || !statSync(draftLocation, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('请输入剪映设置中已存在的草稿位置（绝对路径）')
  }
  const root = realpathSync(draftLocation)
  const fromSource = relative(source, root)
  if (!fromSource || fromSource !== '..' && !fromSource.startsWith('..' + sep) && !isAbsolute(fromSource)) {
    throw new Error('请选择导出包外的剪映草稿位置')
  }
  const read = (file) => JSON.parse(readFileSync(join(source, file), 'utf8'))
  const content = read('draft_content.json')
  const meta = read('draft_meta_info.json')
  if (read('drawai-export.json').format !== 'jianying-project' || !content.id || content.id !== meta.draft_id) {
    throw new Error('导出目录缺少有效的 DrawAI 草稿')
  }
  const resources = join(source, 'Resources')
  if (!lstatSync(resources).isDirectory()) throw new Error('导出目录缺少有效的 Resources 文件夹')

  const draftId = randomUUID().toUpperCase()
  const label = basename(source).slice(0, 70).replace(/[ .]+$/, '') || 'DrawAI'
  const name = label + '-' + draftId.slice(0, 8).toLowerCase()
  const output = join(root, name)
  const media = [...content.materials.videos, ...content.materials.audios]
  const targets = new Map()
  for (const material of media) {
    const file = win32.basename(material.path)
    if (!/^media-\d+\.[a-z0-9]+$/i.test(file) || !lstatSync(join(resources, file), { throwIfNoEntry: false })?.isFile()) {
      throw new Error('导出目录缺少素材 ' + file)
    }
    material.path = join(output, 'Resources', file).replaceAll('\\', '/')
    targets.set(file, material.path)
  }
  for (const { value } of meta.draft_materials) {
    for (const material of value) {
      const destination = targets.get(win32.basename(material.file_Path))
      if (!destination) throw new Error('导出目录的素材库登记无法对应到已导出素材')
      material.file_Path = destination
    }
  }

  const now = Date.now() * 1000
  Object.assign(content, { id: draftId, name, create_time: now, update_time: now })
  Object.assign(meta, {
    draft_id: draftId, draft_name: name, draft_fold_path: output.replaceAll('\\', '/'),
    draft_root_path: root.replaceAll('\\', '/'), tm_draft_create: now, tm_draft_modified: now,
  })

  // Keep the draft out of the editor's scan until every file is ready.
  const stage = realpathSync(mkdtempSync(join(root, '.drawai-install-')))
  const draft = join(stage, 'draft')
  const draftResources = join(draft, 'Resources')
  try {
    mkdirSync(draftResources, { recursive: true })
    for (const file of targets.keys()) copyFileSync(join(resources, file), join(draftResources, file))
    for (const file of ['draft_settings', 'drawai-export.json']) copyFileSync(join(source, file), join(draft, file))
    writeFileSync(join(draft, 'draft_content.json'), JSON.stringify(content), 'utf8')
    writeFileSync(join(draft, 'draft_meta_info.json'), JSON.stringify(meta), 'utf8')
    if (dirname(stage) !== root || realpathSync(draft) !== draft || dirname(output) !== root || existsSync(output)) {
      throw new Error('无法发布草稿，请重新运行安装命令')
    }
    renameSync(draft, output)
    return output
  } finally {
    if (existsSync(stage) && dirname(stage) === root && realpathSync(stage) === stage) {
      rmSync(stage, { recursive: true, force: true })
    }
  }
}

try {
  if (process.argv.length !== 3) throw new Error('请传入剪映设置中显示的草稿位置')
  const source = realpathSync(dirname(fileURLToPath(import.meta.url)))
  console.log(installDraft(source, process.argv[2]))
} catch (error) {
  console.error('安装剪映草稿失败。' + error.message)
  process.exitCode = 1
}
