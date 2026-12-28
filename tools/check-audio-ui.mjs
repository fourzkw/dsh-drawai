import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { audioNodeData, bindMotionReference, motionNodeData } from '../src/motion-core.js'
import { ffmpegBinary } from '../src/video-export.js'
import { withCanvas } from './canvas-browser.mjs'

// 真实可解码的试听文件，上传和搜索在本地模拟。
const encoded = spawnSync(ffmpegBinary(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
  '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'],
  { windowsHide: true })
assert.equal(encoded.status, 0, encoded.stderr?.toString())

// 旧工程已有的引用应保留。新音频可单独加入剪辑时间轴。
const doc = { nodes: [
  { id: 'old', x: 160, y: 150, w: 240, h: 100, label: '原有音频', style: '', data: audioNodeData() },
  { id: 'movie', x: 650, y: 150, w: 400, h: 225, label: '声音测试', style: '', data: motionNodeData() },
], edges: [] }
bindMotionReference(doc, 'old', 'movie', 'audio', 'ref')

await withCanvas(doc, async ({ click, evaluate, insert, shot, waitFor }) => {
  await evaluate(({ base64, data }) => {
    const original = window.fetch
    window.actions = []
    window.fetch = async (url, options) => {
      const req = JSON.parse(options.body)
      if (!req.action?.startsWith('audio-') && req.action !== 'workbench-import') return original(url, options)
      window.actions.push(req)
      const clip = req.action === 'audio-get' ? 'download' : 'upload'
      const manifest = { name: '提示音.m4a', duration: 1 }
      const asset = { clip, manifest, data: { ...data, audioClip: clip, audioName: manifest.name, audioDuration: '1', audioSha256: 'hash' } }
      const result = {
        'audio-upload-start': { token: 'test-token' }, 'audio-upload-finish': asset, 'audio-get': asset,
        'audio-read': { base64, mime: 'audio/mp4', manifest },
        'audio-search': { results: [{ id: 'fs:123', title: 'Soft Whoosh', license_label: 'Creative Commons 0' }] },
        'workbench-import': { sources: [], cues: req.items },
      }[req.action]
      return { ok: true, json: async () => ({ ok: true, ...result }) }
    }
    document.addEventListener('click', (e) => {
      if (e.target.type === 'file') e.preventDefault()
    }, true)
    window.audioFile = new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], '提示音.m4a', { type: 'audio/mp4' })
  }, { base64: encoded.stdout.toString('base64'), data: audioNodeData() })

  await click('button[aria-label="音频：添加音效、音乐或旁白节点"]')
  await click({ x: 510, y: 640 })
  await waitFor(() => window.saved.nodes.filter(n => n.data?.drawaiAudio === '1').length === 2)
  const id = await evaluate(() => window.saved.nodes.find(n => n.data?.drawaiAudio === '1' && n.id !== 'old').id)
  const add = 'button[aria-label="加入剪辑时间轴"]'
  await waitFor(selector => document.querySelector(selector)?.disabled, add)
  await click('summary[aria-label="音频设置"]')
  const press = label => waitFor(text => {
    const button = [...document.querySelectorAll('.drawai-audio-panel button')]
      .find(b => b.textContent === text && !b.disabled)
    if (!button) return false
    button.scrollIntoView({ block: 'nearest' })
    button.click()
    return true
  }, label)
  await press('上传音频')
  await evaluate(() => {
    const transfer = new DataTransfer()
    transfer.items.add(window.audioFile)
    const input = document.querySelector('input[type=file][accept*=".m4a"]')
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await waitFor(() => document.querySelector('audio[aria-label="音频试听"]')?.duration > 0)
  await evaluate(async () => {
    const audio = document.querySelector('audio[aria-label="音频试听"]')
    audio.muted = true
    await audio.play()
  })
  await waitFor(() => document.querySelector('audio[aria-label="音频试听"]').currentTime > 0)
  await evaluate(() => document.querySelector('audio[aria-label="音频试听"]').pause())
  await waitFor(id => window.saved.nodes.some(n => n.id === id && n.data?.audioClip === 'upload'), id)
  const uploaded = await evaluate(() => window.actions.filter(a => a.action.startsWith('audio-upload-')).map(a => a.action))
  assert.deepEqual(uploaded.slice(0, 3), ['audio-upload-start', 'audio-upload-chunk', 'audio-upload-finish'])

  await evaluate(() => {
    const input = document.querySelector('[aria-label="音效搜索词"]')
    input.closest('details').open = true
    input.focus()
  })
  await insert('soft whoosh')
  await press('搜索')
  await press('下载到此节点')
  assert.equal(await evaluate(() => window.actions.find(a => a.action === 'audio-search')?.query), 'soft whoosh')
  await waitFor(() => window.actions.some(a => a.action === 'audio-get' && a.id === 'fs:123'))
  await waitFor(id => window.saved.nodes.some(n => n.id === id && n.data?.audioClip === 'download'), id)
  await evaluate(() => {
    const input = document.querySelector('[aria-label="音频用途"]')
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(input, 'bgm')
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await waitFor(id => window.saved.nodes.some(n => n.id === id && n.data?.audioRole === 'bgm'), id)
  await shot('audio-canvas')
  await click('summary[aria-label="音频设置"]')
  await click(add)
  await waitFor(() => window.actions.some(a => a.action === 'workbench-import'))
  const { saved, imports } = await evaluate(() => ({
    saved: window.saved, imports: window.actions.filter(a => a.action === 'workbench-import'),
  }))
  assert.equal(imports.length, 1)
  const { items, page, projectId, revision } = imports[0]
  assert.deepEqual([page, projectId, revision], [1, 'audio-canvas', 'test'])
  assert.equal(items.length, 1)
  const [item] = items
  assert.deepEqual([item.type, item.sourceNodeId, item.mediaClip], ['audio', id, 'download'])
  assert.deepEqual(item.nodeIds, [id])
  assert.deepEqual([item.settings.role, item.settings.gainDb, item.settings.fadeIn, item.settings.fadeOut], ['bgm', -14, 0.3, 0.5])
  assert.deepEqual(saved.edges.map(e => [e.from, e.to, e.data?.motionReference?.role]), [['old', 'movie', 'audio']])
}, { width: 1440, height: 1100, host: { pageIndex: 1, pageCount: 2, pageNames: ['首页', '声音'], projectId: 'audio-canvas' } })
console.log('PASS 画布新增音频、分块上传、真实试听、模拟搜索与替换、用途设置、保留旧连线并按当前页加入剪辑')
