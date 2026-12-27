// 预览：把"某几帧长什么样"变成一张能直接看见的拼图。
//
// 这是整个改造里最重要的一条：以前 image_view 只返回路径，模型看不见图，
// 于是要花一整轮工具调用来"取图"，34 次就是 34 个回合。现在预览工具
// 直接返回 {type:'image', attachment}，同一轮就能判断画面对不对。

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { ensureFfmpeg } from '../ffmpeg-manager.js'
import { renderProject, outputPath } from './render.js'
import { readTimeline } from './project.js'

const exec = promisify(execFile)

export function previewDir(dir) {
  return join(dir, '.out', 'preview')
}

// 把已经渲染好的 PNG 拼成一张图。用 ffmpeg 的 tile，避免引入新依赖。
export async function contactSheet(images, options = {}) {
  if (!images.length) throw new Error('没有可拼的帧')
  // 拼图要等 FFmpeg（首次可能触发下载），所以这里必须把调用方的取消信号带下去；
  // 否则工具层收不到取消，DSH 只能一直等这次 await 结算（issue #57）。
  const signal = options.signal
  signal?.throwIfAborted()
  // Avoid padding a single preview or an eight-frame review with what
  // looks like a black frame. Keep explicit layouts for existing callers.
  const count = images.length
  const preferred = count <= 3 ? count : count === 4 || count === 8 ? 2 : 3
  const cols = Math.max(1, Math.min(4, Math.round(Number(options.cols) || preferred)))
  const rows = Math.ceil(images.length / cols)
  const key = createHash('sha1').update(JSON.stringify([images, cols, options.width])).digest('hex').slice(0, 10)
  const work = join(dirname(images[0]), '.sheet-' + key)
  mkdirSync(work, { recursive: true })
  try {
    const binary = await ensureFfmpeg({ signal })
    // 每帧先各自归一成 rgba 再拼：同一批帧里只要有一张带 alpha（rgba）另一张不带（rgb24），
    // image2 序列就按第一张的像素格式解码，后面的帧被静默吃掉——拼图里只剩一格，
    // 看着像"只渲了一帧"，其实是格式不一致。逐帧转一遍最稳（每帧几十毫秒）。
    for (const [index, file] of images.entries()) {
      signal?.throwIfAborted()
      await exec(binary, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file,
        '-vf', 'format=rgba', '-frames:v', '1', join(work, 'norm-' + (index + 1) + '.png')],
        { windowsHide: true, timeout: 60000, signal })
    }
    const output = join(work, 'sheet.png')
    // width:0 = 不缩放。1:1 看锯齿/色带时必须关掉缩放，否则锯齿先被重采样抹平了。
    const width = options.width === undefined ? 640 : Number(options.width)
    const filter = (width > 0 ? 'scale=' + width + ':-2:flags=lanczos,' : '')
      + 'tile=' + cols + 'x' + rows + ':padding=8:margin=8:color=0x101010'
    signal?.throwIfAborted()
    await exec(binary, ['-hide_banner', '-loglevel', 'error', '-y', '-i', join(work, 'norm-%d.png'),
      '-frames:v', '1', '-vf', filter, output],
      { windowsHide: true, timeout: 60000, signal })
    if (!existsSync(output)) throw new Error('拼图失败')
    return output
  } finally {
    for (const file of readdirSync(work)) if (file !== 'sheet.png') rmSync(join(work, file), { force: true })
  }
}

async function cropFile(file, crop, options = {}) {
  const out = file.replace(/\.png$/i, '-crop.png')
  const binary = await ensureFfmpeg({ signal: options.signal })
  await exec(binary, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file,
    '-vf', 'crop=' + crop.w + ':' + crop.h + ':' + crop.x + ':' + crop.y, out],
  { windowsHide: true, timeout: 60000, signal: options.signal })
  return existsSync(out) ? out : file
}

// 裁切参数归一化：给的中心点/宽高可能越界，先按工程尺寸夹住。
// 只给中心点（cx/cy）也行，默认取画面 1/3 大小 —— 局部的默认值就该够看细节。
export function normalizeCrop(crop, timeline) {
  if (!crop || typeof crop !== 'object') return null
  const width = Number(timeline?.width) || 1920
  const height = Number(timeline?.height) || 1080
  const clamp = (value, low, high) => Math.min(Math.max(Math.round(Number(value) || 0), low), high)
  const w = clamp(crop.w || width / 3, 16, width)
  const h = clamp(crop.h || height / 3, 16, height)
  const x = clamp(crop.x !== undefined ? crop.x : (Number(crop.cx) || width / 2) - w / 2, 0, width - w)
  const y = clamp(crop.y !== undefined ? crop.y : (Number(crop.cy) || height / 2) - h / 2, 0, height - h)
  return { x, y, w, h }
}

// 渲染 + 拼图 + 转附件，一次做完。
// 返回的 attachment 由调用方的 render() 拼成 {type:'image', attachment} 内容块。
export async function previewProject(dir, options = {}) {
  const frames = options.frames
  if (!Array.isArray(frames) || !frames.length) throw new Error('frames 必填，例如 [0, 60, 120]')
  const signal = options.signal
  const job = renderProject(dir, { operation: 'still', isolatedScenes: options.isolatedScenes === true, render: options.render, timeline: options.timeline, backend: options.backend, frames, onProgress: options.onProgress, signal })
  const result = await job.promise
  signal?.throwIfAborted()
  let rendered = (result.frames || []).map((item) => item.filename ? join(dir, '.out', 'qa', item.filename) : null).filter(Boolean)
  if (!rendered.length) throw new Error('没有渲染出可预览的帧')
  const hashes = []
  if (options.observe || options.verify) {
    for (const [i, file] of rendered.entries()) {
      signal?.throwIfAborted()
      const png = readFileSync(file)
      const digest = createHash('sha256').update(png).digest('hex')
      if (result.frames[i]?.sha256 && digest !== result.frames[i].sha256) throw new Error('预览帧已被替换，请重新试制')
      if (options.observe) {
        hashes.push(digest)
        options.observe(Number(frames[i]), png)
      }
    }
  }
  const crop = normalizeCrop(options.crop, options.timeline || readTimeline(dir))
  if (crop) rendered = await Promise.all(rendered.map((file) => cropFile(file, crop, { signal })))
  const sheet = await contactSheet(rendered, { cols: options.cols, width: crop ? 0 : 640, signal })
  const bytes = await import('node:fs').then((fs) => fs.readFileSync(sheet))
  options.onSheet?.(bytes)
  const attachments = options.attachments
  const attachment = attachments?.saveImage
    ? await attachments.saveImage({ data: bytes, mediaType: 'image/png', name: 'preview-' + Date.now() + '.png' })
    : undefined
  return {
    backend: job.backend, warning: job.warning, exposure: result.exposure,
    frames: rendered.map((file, index) => ({ frame: Number(frames[index]), file, bytes: statSync(file).size,
      ...(!crop && result.frames[index]?.sha256 && { sha256: result.frames[index].sha256, compositor: result.frames[index].compositor }) })),
    ...(options.observe && { originals: hashes }),
    sheet,
    crop,
    attachment,
    output: outputPath(dir, 'preview.png'),
  }
}
