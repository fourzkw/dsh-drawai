// Render the real Remotion Player tree without starting a browser or writing a bundle.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { compileFunction } from 'node:vm'
import { buildSync } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseFragment } from 'parse5'

// Use the same Remotion module instance as the bundled component for React contexts.
const require = createRequire(import.meta.url)
const { Player } = require('@remotion/player')
const { Internals, useRemotionEnvironment } = require('remotion')
const { outputFiles } = buildSync({
  entryPoints: ['src/motion/motion-picture.jsx'], bundle: true, write: false,
  platform: 'node', format: 'cjs', packages: 'external',
})
const mod = { exports: {} }
compileFunction(outputFiles[0].text, ['module', 'require'])(mod, require)
const { MotionPicture, sceneRenderOptions } = mod.exports
{
  const fullRender = { samples: 8, shutter: 0.4 }
  assert.equal(sceneRenderOptions(fullRender, 'low', false), fullRender, '正式导出不应用工作台的低画质')
  assert.equal(sceneRenderOptions(fullRender, 'full', true), fullRender, '标准预览保持原有场景参数')
  assert.deepEqual(sceneRenderOptions(fullRender, 'low', true), {
    ...fullRender, preview: { quality: 'low', resolutionScale: 0.5, maxMultisamples: 0, waitForGpu: false },
  })
  assert.equal(Object.hasOwn(fullRender, 'preview'), false)
}

function Picture({ plan, rendering }) {
  const env = useRemotionEnvironment()
  const movie = React.createElement(MotionPicture, { plan, assets: {}, scenes: {} })
  return rendering ? React.createElement(Internals.RemotionEnvironmentContext.Provider,
    { value: { ...env, isPlayer: false, isRendering: true } }, movie) : movie
}

function videos(frame, shots, { transitions = [], fps = 30, rendering = false } = {}) {
  const html = renderToStaticMarkup(React.createElement(Player, {
    component: Picture, inputProps: { plan: { shots, fps, transitions }, rendering }, initialFrame: frame, fps,
    compositionWidth: 1920, compositionHeight: 1080, durationInFrames: 180, numberOfSharedAudioTags: 0,
    acknowledgeRemotionLicense: true, controls: false,
  }))
  const rows = []
  function visit(node, warm = false) {
    const attrs = Object.fromEntries((node.attrs || []).map(({ name, value }) => [name, value]))
    if ('data-drawai-prewarm' in attrs) {
      assert.match(attrs.style, /opacity:0/)
      assert.match(attrs.style, /pointer-events:none/)
      warm = true
    }
    if (node.tagName === 'video') {
      const muted = 'muted' in attrs
      if (warm) assert.ok(muted, 'a prewarmed video must never play audio')
      rows.push({ src: attrs.src, muted, warm })
    }
    for (const child of node.childNodes || []) visit(child, warm)
  }
  visit(parseFragment(html))
  assert.ok(rows.filter((row) => row.warm).length <= 1)
  return rows
}

const video = (id, startFrame) => ({
  id, file: id + '.mp4', startFrame, durationFrames: 60, recipeId: 'video', preview: true, trackRole: 'main',
})
const a = video('a', 0)
const b = { ...video('b', 60), inOffset: 18, previewVideo: '__preview/videos/b.mp4' }
const c = video('c', 120)
const shots = [a, b, c]
const active = { src: '/__preview/videos/b.mp4#t=0.6,2.6', warm: false, muted: false }
const warm = { ...active, warm: true, muted: true }
assert.equal(videos(29, shots).length, 1)
assert.deepEqual(videos(30, shots)[1], warm)
assert.deepEqual(videos(59, shots)[1], warm)
assert.deepEqual(videos(60, shots), [active])
assert.equal(videos(89, shots).length, 1)
assert.equal(videos(90, shots)[1].warm, true)
assert.equal(videos(35, [b], { fps: 24 }).length, 0)
assert.equal(videos(36, [b], { fps: 24 })[0].warm, true)

// A nearer scene must never run early. At a tie, prefer the main video over an overlay.
const scene = { ...video('webgl', 55), recipeId: 'scene' }
const overlay = { ...video('overlay', 60), trackRole: 'overlay' }
assert.deepEqual(videos(50, [scene, overlay, c, b]), [warm])
assert.deepEqual(videos(50, [{ ...b, preview: false }]), [])
assert.deepEqual(videos(50, [b], { rendering: true }), [])

const fade = { id: 'fade', type: 'crossfade', fromClipId: 'a', toClipId: 'b',
  startFrame: 54, endFrame: 66, durationFrames: 12, easing: 'linear' }
const crossfade = { transitions: [fade] }
assert.deepEqual(videos(25, shots, crossfade)[1], warm)
assert.deepEqual(videos(54, shots, crossfade)[1], warm)
assert.deepEqual(videos(55, shots, crossfade)[1], { ...active, muted: true })
assert.deepEqual(videos(60, shots, crossfade)[1], active)
const step = { transitions: [{ ...fade, easing: 'step' }] }
assert.deepEqual(videos(64, shots, step)[1], warm)
assert.deepEqual(videos(65, shots, step), [active])
console.log('motion video prewarm: OK')
