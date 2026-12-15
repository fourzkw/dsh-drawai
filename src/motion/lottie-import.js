// A dotLottie file is a ZIP container. Read only the selected animation
// and its embedded images in memory. No paths are extracted or requested.
// https://dotlottie.io/spec/1.0/ and https://dotlottie.io/spec/2.0/
import { MAX_LOTTIE_BYTES, validateLottie } from './lottie.js'

export const MAX_DOTLOTTIE_BYTES = 2 * 1024 * 1024
const decode = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes)
const fail = (detail) => { throw new Error('dotLottie ' + detail) }
function crc32(bytes) {
  let crc = 0xffffffff
  for (const v of bytes) {
    crc ^= v
    for (let j = 0; j < 8; j++) crc = crc >>> 1 ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

async function inflate(bytes, size) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader(), result = new Uint8Array(size)
  let offset = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (value.length + offset > size) fail('展开数据超出目录长度')
      result.set(value, offset)
      offset += value.length
    }
  } finally { await reader.cancel() }
  if (offset !== size) fail('展开数据不完整')
  return result
}

function archive(bytes, decompress) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 22 || bytes.byteLength > MAX_DOTLOTTIE_BYTES)
    fail('文件无效或超过 2 MiB')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = (i) => view.getUint32(i, true), u16 = (i) => view.getUint16(i, true)
  let footer = bytes.length - 22
  while (footer >= 0 && bytes.length - footer <= 65557 &&
    (u32(footer) !== 0x06054b50 || footer + 22 + u16(footer + 20) !== bytes.length)) footer--
  if (footer < 0 || bytes.length - footer > 65557 || u32(footer + 4) !== 0) fail('ZIP 目录无效')
  const count = u16(footer + 10), start = u32(footer + 16)
  if (count !== u16(footer + 8) || !count || count > 128 || start + u32(footer + 12) !== footer) fail('目录无效或超过 128 项')
  const entries = new Map()
  let pos = start, total = 0
  for (let i = 0; i < count; i++) {
    if (pos + 46 > footer || u32(pos) !== 0x02014b50) fail('ZIP 目录损坏')
    const nameLength = u16(pos + 28), extra = u16(pos + 30), comment = u16(pos + 32)
    const method = u16(pos + 10), flags = u16(pos + 8)
    const size = u32(pos + 24), length = u32(pos + 20), crc = u32(pos + 16), head = u32(pos + 42)
    const name = decode(bytes.subarray(pos + 46, pos + 46 + nameLength))
    pos += 46 + nameLength + extra + comment
    if (pos > footer || entries.has(name) || !name || name.length > 320 || /[\\:%?#\x00-\x1f]/.test(name) ||
        name.replace(/\/$/, '').split('/').some((part) => !part || part === '..' || part === '.')) fail('文件路径无效或重复')
    total += size
    if (flags & 1 || ![0, 8].includes(method) || size > MAX_DOTLOTTIE_BYTES || total > 4 * 1024 * 1024)
      fail('不支持加密或压缩方法，或展开数据超出 4 MiB')
    if (head + 30 > start || u32(head) !== 0x04034b50 || u16(head + 6) !== flags || u16(head + 8) !== method ||
        u16(head + 26) !== nameLength || decode(bytes.subarray(head + 30, head + 30 + nameLength)) !== name)
      fail('ZIP 文件头与目录不一致')
    const offset = head + 30 + nameLength + u16(head + 28)
    if (offset + length > start || !method && size !== length) fail('文件偏移无效')
    entries.set(name, { size, method, crc, offset, length })
  }
  if (pos !== footer) fail('目录长度无效')
  return async (name, max = MAX_LOTTIE_BYTES) => {
    const entry = entries.get(name)
    if (!entry || !entry.size || entry.size > max) fail('缺少所选文件或文件过大 ' + name)
    const raw = bytes.subarray(entry.offset, entry.offset + entry.length)
    const data = entry.method ? await decompress(raw, entry.size) : raw
    if (data.length !== entry.size || crc32(data) !== entry.crc) fail('文件校验失败 ' + name)
    return data
  }
}

export async function readDotLottie(bytes, { animationId, decompress = inflate } = {}) {
  const read = archive(bytes, decompress)
  const manifest = JSON.parse(decode(await read('manifest.json', 65536)))
  const major = String(manifest?.version || '1').split('.')[0]
  if (!['1', '2'].includes(major)) fail('只支持 v1 与 v2 目录')
  const v2 = major === '2'
  const list = manifest.animations
  if (!Array.isArray(list) || !list.length || list.length > 64) fail('需要 1–64 个动画条目')
  const ids = list.map((item) => item?.id)
  if (new Set(ids).size !== ids.length || ids.some((id) => typeof id !== 'string' ||
      !id || id.length > 128 || /[\\/:?#%]|\.\./.test(id))) fail('动画 ID 无效或重复')
  if (manifest.initial?.stateMachine && !animationId) fail('请用 animationId 选定动画，不执行状态机')
  const selected = animationId || manifest.initial?.animation || manifest.activeAnimationId || ids[0]
  if (!ids.includes(selected)) fail('找不到动画，可选 ' + ids.join('、').slice(0, 500))
  const animation = JSON.parse(decode(await read((v2 ? 'a/' : 'animations/') + selected + '.json')))
  const directory = v2 ? 'i/' : 'images/'
  let embedded = 0
  for (const asset of animation.assets || []) {
    if (!asset?.p || asset.e === 1 && String(asset.p).startsWith('data:')) continue
    if (typeof asset.p !== 'string' || typeof (asset.u ?? '') !== 'string') fail('图片路径应为字符串')
    let name = (asset.u || '') + asset.p
    if (name.startsWith('../' + directory)) name = name.slice(3)
    if (name.startsWith(directory)) name = name.slice(directory.length)
    if (/[\\/:%#?]/.test(name) || !/\.(?:png|jpeg|jpg)$/i.test(name)) fail('仅支持压缩包中的 PNG 或 JPEG')
    const raw = await read(directory + name)
    embedded += raw.length
    if (embedded > MAX_LOTTIE_BYTES) fail('内嵌图片合计过大')
    let binary = ''
    for (let i = 0; i < raw.length; i += 16384) binary += String.fromCharCode(...raw.subarray(i, i + 16384))
    asset.e = 1
    asset.u = ''
    asset.p = 'data:image/' + (/\.png$/i.test(name) ? 'png' : 'jpeg') + ';base64,' + btoa(binary)
  }
  return { animation: validateLottie(animation), selected, ids,
    omitted: ['stateMachines', 'themes'].filter((key) => manifest[key]?.length) }
}
