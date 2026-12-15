// Input is the opaque composed stage. Blending already happened per
// subframe, including semi-transparent DOM, WebGL and subtitle layers.
// The accumulator's storage is O(pixels), independent of the sample count.
import { workerData, parentPort } from 'node:worker_threads'
import { deflateSync } from 'node:zlib'
import { decodePng } from '../../raster.js'

const { width, height, count } = workerData
const linear = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255
  return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
})
const display = Uint8Array.from({ length: 65536 }, (_, i) => {
  const v = i / 65535
  return Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055))
})
const lookup = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0)
  return i >>> 0
})
function chunk(tag, data) {
  const out = Buffer.allocUnsafe(data.length + 12)
  out.writeUInt32BE(data.length, 0)
  out.write(tag, 4, 4, 'ascii')
  data.copy(out, 8)
  let crc = 0xffffffff
  for (let i = 4; i < out.length-4; i++) crc = lookup[(crc ^ out[i]) & 255] ^ (crc >>> 8)
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, out.length - 4)
  return out
}
const header = Buffer.alloc(13)
header.writeUInt32BE(width, 0)
header.writeUInt32BE(height, 4)
header[8] = 8
header[9] = 2
const head = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('sRGB', Buffer.alloc(1))])
const tail = chunk('IEND', Buffer.alloc(0))
const sums = new Float32Array(width * height * 3)
let order = 0
function add(bytes, index) {
  if (index !== order) throw new Error('时间采样顺序无效')
  const image = decodePng(Buffer.from(bytes))
  if (image.width !== width || image.height !== height) throw new Error('采样帧尺寸不一致')
  const { data } = image
  for (let i = 0, j = 0; i < data.length; i += 4) {
    if (data[i+3] !== 255) throw new Error('画面尚未完成背景合成')
    sums[j++] += linear[data[i]]
    sums[j++] += linear[data[i+1]]
    sums[j++] += linear[data[i+2]]
  }
  if (++order !== count) return null
  order = 0
  const output = Buffer.allocUnsafe((width * 3 + 1) * height)
  const factor = 65535 / count
  for (let y = 0, at = 0, pos = 0; y < height; y++) {
    output[pos++] = 0
    for (let x = 0; x < width * 3; x++) output[pos++] = display[Math.round(sums[at++] * factor)]
  }
  sums.fill(0)
  return Uint8Array.from(Buffer.concat([head, chunk('IDAT', deflateSync(output, { level: 2 })), tail])).buffer
}
parentPort.on('message', ({ bytes, index }) => {
  try {
    const png = add(bytes, index)
    parentPort.postMessage({ png }, png ? [png] : [])
  } catch (reason) { parentPort.postMessage({ error: reason.message }) }
})
