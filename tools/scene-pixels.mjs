import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { ffmpegPathSync } from '../lib/ffmpeg-manager.js'

// Independent Chromium instances can differ by one level on antialiased
// type. Keep hashes as evidence but compare decoded pixels, dimensions and
// both the magnitude and spatial extent of any difference.
export function compareScenePixels(before, after) {
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
  const [a, b] = [before, after].map((bytes) => {
    assert.equal(bytes.toString('ascii', 1, 4), 'PNG')
    return { hash: hash(bytes), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  })
  assert.equal(a.width, b.width)
  assert.equal(a.height, b.height)
  const pixels = a.width * a.height
  const digests = { before: a.hash, after: b.hash }
  if (a.hash === b.hash) return { ...digests, max: 0, changed: 0, mae: 0 }
  const decode = (input) => execFileSync(ffmpegPathSync(), ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { input, windowsHide: true, maxBuffer: pixels * 4 + 4096 })
  const first = decode(before), second = decode(after)
  assert.equal(first.length, pixels * 4)
  assert.equal(second.length, first.length)
  let max = 0, changed = 0, total = 0
  for (let i = 0; i < first.length; i += 4) {
    let delta = 0
    for (let c = 0; c < 4; c++) {
      const d = Math.abs(first[i + c] - second[i + c])
      total += d
      delta = Math.max(delta, d)
    }
    if (delta) changed++
    max = Math.max(max, delta)
  }
  const result = { ...digests, max, changed, mae: total / first.length }
  assert.ok(max <= 1 && changed <= Math.ceil(pixels / 100000), JSON.stringify(result))
  return result
}
