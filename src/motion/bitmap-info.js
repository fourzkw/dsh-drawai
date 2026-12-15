// Bound the decoded dimensions before allocating any GPU surfaces. Never
// dereference a URI, even in an unused image in a different scene.
export function imageSize(bytes, mime, fail) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  if (mime === 'image/png' && bytes.length >= 45 && data.getUint32(0) === 0x89504e47 &&
    data.getUint32(4) === 0x0d0a1a0a && data.getUint32(8) === 13 && data.getUint32(12) === 0x49484452) {
    let pixels = false
    for (let i = 33; i + 12 <= bytes.length;) {
      const size = data.getUint32(i), type = data.getUint32(i + 4)
      i += 12 + size
      if (i > bytes.length || type === 0x49484452 || type === 0x6163544c) break
      if (type === 0x49444154 && size) pixels = true
      if (type === 0x49454e44 && !size && pixels) return [data.getUint32(16), data.getUint32(20)]
    }
  }
  if (mime === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216) {
    let size
    for (let i = 2; i + 4 <= bytes.length;) {
      if (bytes[i++] !== 255) break
      while (bytes[i] === 255) i++
      const marker = bytes[i++]
      if (marker === 218 && size) return size
      if (marker === 217 || i + 2 > bytes.length) break
      const length = data.getUint16(i)
      if (length < 2 || i + length > bytes.length) break
      if ([192, 193, 194].includes(marker)) {
        if (size || length < 11 || bytes[i + 2] !== 8) break
        size = [data.getUint16(i + 5), data.getUint16(i + 3)]
      }
      i += length
    }
  }
  fail('贴图需要有效的静态 PNG 或 JPEG')
}
