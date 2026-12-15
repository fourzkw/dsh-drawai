import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { creativeModes, fidelityModes, resolvedFidelity } from './creative-policy.js'

const digest = (s) => createHash('sha256').update(s.replace(/\r\n/g, '\n')).digest('hex')
const plain = (value) => String(value || '').replace(/[\r\n]+/g, ' ').replace(/</g, '&lt;')
  .replaceAll('偏离：', '偏离﹕').replaceAll('`', 'ˋ')

function intent(timeline) {
  const policy = timeline.creative
  if (!policy || (policy.version === 1 && !policy.direction && !policy.avoid && !policy.clips.length &&
    !Object.keys(policy.requirements).length && !policy.locks.length && policy.mode === 'auto')) return ''
  const block = ['## 创作要求 · ' + creativeModes[policy.mode] + ' · ' + fidelityModes[resolvedFidelity(timeline)], '',
    '此段随工程设置更新。请在段外记录批注。优先遵守用户明确要求，推断仅作为建议。', '']
  if (policy.direction) block.push('- 希望呈现 ' + plain(policy.direction))
  if (policy.avoid) block.push('- 希望避开 ' + plain(policy.avoid))
  for (const row of policy.clips) block.push('- 镜头 ' + plain(row.clipId) + ' · ' + creativeModes[row.mode || policy.mode] + ' · ' +
    fidelityModes[row.fidelity || resolvedFidelity(timeline)] + ' ' + plain(row.direction))
  for (const ref of policy.brief?.references || []) block.push('- 参考 ' + plain(ref.sourceId) + ' · ' + ref.hash.slice(0, 12) +
    ' · ' + plain(ref.use || '仅供观察') + (ref.ignore ? ' · 忽略 ' + plain(ref.ignore) : ''))
  for (const r of policy.brief?.rules || []) {
    const { id, level, clipId, description, origin, hash, allowedHashes, ...constraint } = r
    const label = { user: '用户', inferred: '推断', reference: '参考' }[origin]
    block.push('- ' + plain(id) + ' · ' + (level === 'required' ? '必须' : '建议') + ' · ' + label + ' · ' +
      plain(clipId || '整片') + ' · ' + plain(description) + ' `' + plain(JSON.stringify(constraint)) + '`' +
      (hash ? ' · ' + hash.slice(0, 12) : ''))
  }
  if (Object.keys(policy.requirements).length) block.push('- 交付 `' + plain(JSON.stringify(policy.requirements)) + '`')
  for (const v of policy.locks) block.push('- 保持锁定 ' + v.kind + ' · ' + plain(v.id))
  return block.join('\n')
}

// Only replace blocks we wrote and that still have their original checksum.
// Preserve pre-existing prose and handwritten edits even inside an old block.
export function writeStyleBlock(dir, name, body) {
  const file = join(dir, 'STYLE.md')
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.size > 4 * 1024 * 1024)) throw new Error('请检查 STYLE.md 文件类型和大小')
  const old = stat ? readFileSync(file, 'utf8') : ''
  const marker = 'drawai-' + name
  const pattern = new RegExp('<!-- ' + marker + ' ([a-f0-9]{64}) -->\\r?\\n([\\s\\S]*?)\\r?\\n<!-- /' + marker + ' -->[\\r\\n]*', 'g')
  const notes = old.replace(pattern, (_, hash, text) => digest(text) === hash ? '' : text + '\n\n')
  const next = (body ? '<!-- ' + marker + ' ' + digest(body) + ' -->\n' + body + '\n<!-- /' + marker + ' -->\n\n' : '') + notes
  if (old === next) return
  const tmp = join(dir, '.style-' + randomUUID() + '.tmp')
  try {
    writeFileSync(tmp, next, { encoding: 'utf8', flag: 'wx' })
    renameSync(tmp, file)
  } finally { rmSync(tmp, { force: true }) }
}

export function syncCreativeNotes(dir, timeline) {
  writeStyleBlock(dir, 'intent', intent(timeline))
}
