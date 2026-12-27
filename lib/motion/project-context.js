// Per-project notes and Canvas snippets. Snippets are text, never imported or
// executed by the host. A shot embeds its chosen revision in its own source.
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mgStyleCatalog } from './style-catalog.js'
import { writeStyleBlock } from './creative-notes.js'

const component = /^components\/[\p{L}\p{N}_-]{1,64}\.js$/u
const maxBytes = 128 * 1024
const template = (path) => readFileSync(new URL('./mgstyles/' + path, import.meta.url), 'utf8')
const localStyle = (slug) => mgStyleCatalog.styles.find((s) => s.slug === slug && s.origin?.source === 'DrawAI')

function directory(folder, create = false) {
  const info = lstatSync(folder, { throwIfNoEntry: false })
  if (!info && create) mkdirSync(folder)
  else if (info && !info.isDirectory()) throw new Error('工程组件目录不支持链接或普通文件')
  return !!info
}

function inspectFile(dir, file, writing = false) {
  if (typeof file !== 'string' || !(file === 'PROJECT.md' || file === 'STYLE.md' || component.test(file)))
    throw new Error('仅支持 STYLE.md、PROJECT.md 和 components/名称.js')
  if (file === 'STYLE.md' && writing) throw new Error('STYLE.md 为只读指南')
  if (!directory(dir)) throw new Error('工程目录不存在')
  if (component.test(file)) directory(join(dir, 'components'))
  const path = join(dir, file)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('工程记录或组件不支持链接或目录')
  return { path, stat }
}

export function projectContext(dir, { file, content, baseDigest } = {}) {
  if (file === undefined && content === undefined) {
    const folder = join(dir, 'components')
    const names = directory(folder) ? readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile()).map((entry) => 'components/' + entry.name).filter((name) => component.test(name)) : []
    return { notes: projectContext(dir, { file: 'PROJECT.md' }), components: names.sort(),
      guide: inspectFile(dir, 'STYLE.md').stat ? 'STYLE.md' : null }
  }
  const { path, stat } = inspectFile(dir, file, content !== undefined)
  if (stat?.size > maxBytes) throw new Error('工程记录或组件超过 128 KiB')
  const text = stat ? readFileSync(path, 'utf8') : ''
  const digest = stat ? createHash('sha256').update(text).digest('hex') : 'missing'
  if (content === undefined) return { file, content: text, digest }
  if (baseDigest !== digest) throw new Error('文件版本冲突，请重新读取 ' + file)
  if (typeof content !== 'string' || content.includes('\0') || Buffer.byteLength(content) > maxBytes)
    throw new Error('请提供不超过 128 KiB 的文本')
  if (!stat) {
    if (component.test(file)) directory(join(dir, 'components'), true)
    writeFileSync(path, content, { flag: 'wx' })
  } else if (text !== content) {
    const temp = join(dir, '.context-' + randomUUID() + '.tmp')
    try {
      writeFileSync(temp, content, { flag: 'wx' })
      renameSync(temp, path)
    } finally { rmSync(temp, { force: true }) }
  }
  return projectContext(dir, { file })
}

// Resolve templates from the shipped catalogue only, never from a project or a
// supplied style object. Existing episode notes and edited components win.
export function prepareStyleGuide(dir, slug) {
  const { stat } = inspectFile(dir, 'STYLE.md')
  if (stat?.size > 4 * 1024 * 1024) throw new Error('请检查 STYLE.md 文件大小')
  const style = localStyle(slug)
  if (!style) return
  const files = Object.entries(style.components || {}).map(([name, path]) => ['components/' + name, path])
  if (style.projectTemplate) files.push(['PROJECT.md', style.projectTemplate])
  for (const [file] of files) inspectFile(dir, file, true)
  return { guide: template(style.brief), files }
}

export function writeProjectGuide(dir, style, fallback) {
  const local = prepareStyleGuide(dir, style.slug)
  writeStyleBlock(dir, 'style', local?.guide || fallback())
  for (const [file, source] of local?.files || []) {
    if (!inspectFile(dir, file).stat) projectContext(dir, { file, baseDigest: 'missing', content: template(source) })
  }
}
