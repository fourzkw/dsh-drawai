// Real editor bundle, temporary global project, two independent workspace sessions.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { projectHost } from './project-test-host.mjs'
import { openMotionPreview } from './motion-preview-test.mjs'

export async function motionProjectBrowser(title = '拾音') {
  mkdirSync('.tmp', { recursive: true })
  const base = mkdtempSync(resolve('.tmp', 'motion-project-browser-'))
  const host = projectHost(base)
  const previews = new Set()
  const sessions = new Map()
  const capture = process.argv.includes('--capture')
  async function close() {
    try { await Promise.all([...previews].map((p) => p.close())) }
    finally {
      host.dispose()
      await rm(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 })
    }
  }
  async function ok(request) {
    const { payload } = await request
    assert.ok(payload?.ok, payload?.error || 'empty response')
    return payload
  }
  let project
  async function session(id, mode = 'workspace-write') {
    if (sessions.has(id)) return sessions.get(id)
    host.connect(id, id, mode)
    const { ticket } = await ok(host.post(id, 'project-list'))
    if (!project) project = await ok(host.post(id, 'project-create', { ticket, title }))
    else await ok(host.post(id, 'project-open', { ticket, id: project.id }))
    const info = await ok(host.post(id, 'workbench-session', { path: project.path }))
    const token = new URL(info.url, 'http://localhost').searchParams.get('token')
    const request = (action, fields) => host.workbench(token, action, fields)
    const call = (action, fields) => ok(request(action, fields))
    const edit = async (args) => JSON.parse((await host.tool(id, 'motion_edit', { path: project.path, ...args })).details)
    async function open(intercept) {
      const { timeline, revision } = await call('reload')
      const preview = await openMotionPreview(info.dir, timeline, { editor: {
        boot: { revision, token, nativeOnly: true, project: { name: title, projectId: project.id, draftScope: id + '-' + project.id, readOnly: mode === 'read-only' } },
        request: async (body) => {
          const send = async () => {
            const reply = (await request(body.action, body)).payload
            // This fixture serves a fixed local preview script, outside the DSH bundle route.
            return reply.bundleStale ? { ...reply, bundleStale: false } : reply
          }
          return intercept ? intercept(body, send) : send()
        },
      } })
      previews.add(preview)
      const { page } = preview
      const screenshot = async (name) => {
        if (!capture) return
        const result = await page._client().send('Page.captureScreenshot', { format: 'png' })
        writeFileSync(resolve('.tmp', name + '.png'), Buffer.from(result.value.data, 'base64'))
      }
      await page.evaluate(async () => {
        window.one = (selector) => document.querySelector(selector)
        window.button = (text, root = '.wb-root') =>
          Array.from(document.querySelectorAll(root + ' button')).find((el) => el.textContent.trim() === text)
        window.until = async (predicate, name) => {
          const start = performance.now()
          while (!predicate() && !window.errors.length && performance.now() - start < 9500) {
            await new Promise((r) => requestAnimationFrame(r))
          }
          if (!predicate() || window.errors.length) throw Error(name + ' ' + JSON.stringify(window.errors) + ' ' + document.body.innerText.slice(-520))
        }
        window.change = (element, value) => {
          const select = element.tagName === 'SELECT'
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value)
          element.dispatchEvent(new Event(select ? 'change' : 'input', { bubbles: true }))
        }
        window.selectClip = (index = 0) => {
          const clip = document.querySelectorAll('.wb-clip:not(.audio):not(.caption)')[index]
          if (!clip) throw Error('missing clip ' + index)
          clip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, ctrlKey: true, button: 0 }))
        }
        await until(() => one('.wb-creative-toggle') && one('.wb-stage iframe.active'), '工作台加载')
      })
      return { page, screenshot, stop: async () => { await preview.close(); previews.delete(preview) } }
    }
    const result = { request, call, edit, open, token, dir: info.dir }
    sessions.set(id, result)
    return result
  }
  try {
    const a = await session('a')
    const b = await session('b')
    return { base, host, project, a, b, session, close }
  } catch (e) { await close(); throw e }
}
