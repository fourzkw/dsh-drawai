import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ensureFfmpeg } from '../../ffmpeg-manager.js'
import { runFfmpeg } from '../ffmpeg.js'
import { BIT_DEPTH_PIXEL_FORMAT, RENDER_DEFAULTS, VIDEO_ENCODERS } from '../render-settings.js'

// 只在成片编码前检查所选组合。不要把 HEVC、AV1 或 10bit 变成所有 FFmpeg 操作的前提。
export function createExportEncoderCheck(resolveBinary = ensureFfmpeg, run = runFfmpeg) {
  const checked = new Map()
  return async function assertExportEncoder(settings, { cwd, signal, onProgress } = {}) {
    signal?.throwIfAborted()
    const { codec = RENDER_DEFAULTS.codec, pixelFormat = RENDER_DEFAULTS.pixelFormat } = settings
    if (!Object.hasOwn(VIDEO_ENCODERS, codec)) throw new Error('不支持的成片编码器：' + codec)
    if (![...Object.values(BIT_DEPTH_PIXEL_FORMAT), 'yuv422p', 'yuv444p'].includes(pixelFormat))
      throw new Error('不支持的成片像素格式：' + pixelFormat)
    const encoder = VIDEO_ENCODERS[codec]
    const binary = await resolveBinary({ signal, onProgress })
    signal?.throwIfAborted()
    const { size, mtimeMs, ctimeMs } = statSync(binary)
    const fingerprint = [binary, size, mtimeMs, ctimeMs].join('|')
    const key = encoder + '/' + pixelFormat
    if (checked.get(key) === fingerprint) return binary

    // 只有实际编码才会发现部分 8bit 构建的限制。+ 禁止 FFmpeg 自动降位深。
    // 并发任务各用自己的日志和取消信号，只缓存已完成的成功结果。
    const dir = mkdtempSync(resolve(cwd || tmpdir(), '.drawai-encoder-'))
    try {
      await run([
        '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=30:d=0.1,format=' + pixelFormat,
        '-frames:v', '1', '-threads', '1', '-c:v', encoder, '-pix_fmt', '+' + pixelFormat, '-f', 'null', '-',
      ], { binary, cwd, signal, log: join(dir, 'probe.log'), timeoutMs: 30_000 })
      signal?.throwIfAborted()
      checked.set(key, fingerprint)
      return binary
    } catch (error) {
      signal?.throwIfAborted()
      if (error.name === 'AbortError') throw error
      throw new Error('FFmpeg 无法使用 ' + encoder + ' 编码 ' + pixelFormat +
        '。请更换编码器或位深，或用 DRAWAI_FFMPEG_PATH 指定支持该组合的 FFmpeg。' + error.message, { cause: error })
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}

export const assertExportEncoder = createExportEncoderCheck()
