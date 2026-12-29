import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FFMPEG_REQUIRED_FEATURES } from '../src/ffmpeg-manager.js'
import { createExportEncoderCheck } from '../src/motion/export/encoder-check.js'
import { BIT_DEPTH_PIXEL_FORMAT } from '../src/motion/render-settings.js'

// 缺少可选编码器的机器也应能执行回归测试、默认导出和音频操作。
for (const name of ['libx265', 'libaom-av1']) assert.ok(!FFMPEG_REQUIRED_FEATURES.encoders.includes(name))
const cwd = mkdtempSync(join(tmpdir(), 'drawai-test-encoder-'))
try {
  const binary = join(cwd, 'ffmpeg')
  writeFileSync(binary, '8bit')
  const calls = []
  let supports10Bit = false
  let supportsAv1 = false
  const check = createExportEncoderCheck(async () => binary, async (args, options) => {
    const value = flag => args[args.indexOf(flag) + 1]
    const encoder = value('-c:v')
    const format = value('-pix_fmt')
    calls.push({ encoder, format, log: options.log })
    assert.equal(options.binary, binary)
    assert.equal(options.cwd, cwd)
    assert.equal(value('-frames:v'), '1')
    assert.ok(value('-i').endsWith(',format=' + format.slice(1)))
    assert.deepEqual(args.slice(-3), ['-f', 'null', '-'])
    writeFileSync(options.log, 'isolated')
    if (!supports10Bit && format === '+' + BIT_DEPTH_PIXEL_FORMAT[10])
      throw new Error('Unsupported pixel format')
    if (!supportsAv1 && encoder === 'libaom-av1') throw new Error('Unknown encoder')
    if (options.signal) await new Promise((_, reject) =>
      options.signal.addEventListener('abort', () => reject(new Error('interrupted')), { once: true }))
  })

  await check({}, { cwd })
  await check({}, { cwd })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].encoder, 'libx264')
  assert.equal(calls[0].format, '+yuv420p')
  const hevc = { codec: 'h265', pixelFormat: BIT_DEPTH_PIXEL_FORMAT[10] }
  await assert.rejects(check(hevc, { cwd }), /libx265.*10le.*DRAWAI_FFMPEG_PATH.*Unsupported pixel format/)
  assert.equal(calls.length, 2, '不能静默切换编码器或位深')
  supports10Bit = true
  await check(hevc, { cwd })
  assert.equal(calls.length, 3, '失败后允许重试')
  writeFileSync(binary, 'new build')
  await check(hevc, { cwd })
  assert.equal(calls.length, 4, '同一路径更换 FFmpeg 后应重新检查')
  const controller = new AbortController()
  const av1 = { codec: 'av1' }
  await assert.rejects(check(av1, { cwd }), /libaom-av1.*Unknown encoder/)
  supportsAv1 = true
  const pending = check(av1, { cwd, signal: controller.signal })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls.at(-1).encoder, 'libaom-av1')
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await check(av1, { cwd })
  assert.equal(calls.length, 7, '取消不会缓存结果')
  await assert.rejects(check(av1, { cwd, signal: controller.signal }), { name: 'AbortError' })
  await check({ ...av1, pixelFormat: BIT_DEPTH_PIXEL_FORMAT[10] }, { cwd })
  assert.equal(calls.length, 8, '同一个编码器切换位深需要重新检查')
  await assert.rejects(check({ codec: 'constructor' }, { cwd }), /编码器/)
  await assert.rejects(check({ pixelFormat: 'yuv420p,scale=8:8' }, { cwd }), /像素格式/)
  assert.equal(calls.length, 8)
  assert.equal(new Set(calls.map(c => c.log)).size, calls.length)
  for (const { log } of calls) assert.ok(!existsSync(log))
  console.log('motion export encoder checks OK')
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 })
}
