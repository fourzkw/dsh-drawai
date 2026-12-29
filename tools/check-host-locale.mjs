// Resolve the exported resources just as the DSH plugin manager does, then
// exercise the actual SDK and the SDK-free Studio registration path.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { apply } from '../src/index.js'
import { createDrawAiHost } from '../src/drawai-host.js'
import { hostLocale } from '../src/host-locale.js'
import { BIT_DEPTH_PIXEL_FORMAT } from '../src/motion/render-settings.js'

const require = createRequire(import.meta.url)
const pkg = require('dsh-drawai/package.json')
assert.ok(pkg.files.includes('locale'))
const han = /\p{Script=Han}/u
for (const language of ['zh', 'en']) {
  const file = require.resolve('dsh-drawai/locale/' + language + '.json')
  const { meta } = JSON.parse(readFileSync(file, 'utf8'))
  for (const key of ['title', 'description']) {
    assert.ok(meta[key].trim())
    assert.equal(han.test(meta[key]), language === 'zh', language + ' metadata ' + key)
  }
}
assert.equal(hostLocale({}, {}), 'zh')
assert.equal(hostLocale({}, { DRAWAI_LOCALE: 'en-GB' }), 'en')
assert.equal(hostLocale({ locale: 'zh-CN' }, { DRAWAI_LOCALE: 'en' }), 'zh')
assert.equal(hostLocale({ locale: 'EN_us' }, {}), 'en')
assert.equal(hostLocale({ locale: 'unknown' }, {}), 'zh')

function register(entry, locale) {
  const tools = new Map(), skills = new Map(), disposers = []
  const registry = (items) => ({ register(item) {
    assert.ok(!items.has(item.name), item.name)
    items.set(item.name, item)
    return () => {}
  } })
  const skillService = registry(skills)
  entry({
    tools: registry(tools), webServer: { register: () => () => {} },
    fs: {}, sessions: {}, sandboxPolicy: {},
    get: key => key === 'skills' ? skillService : undefined,
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }, { locale })
  for (const dispose of disposers.reverse()) dispose()
  return { tools, skills }
}

// A parameter can itself be called "description". Remove annotation strings
// only, never parameter definitions, enums, defaults or required fields.
function contract(tool) {
  return JSON.parse(JSON.stringify(tool, (key, value) =>
    key === 'description' && typeof value === 'string' ? undefined : value))
}

for (const entry of [apply, createDrawAiHost]) {
  const zh = register(entry, 'zh')
  const en = register(entry, 'en-US')
  assert.equal(zh.tools.size, 21)
  assert.deepEqual([...en.tools.keys()], [...zh.tools.keys()])
  for (const [name, tool] of en.tools) {
    const original = zh.tools.get(name)
    assert.match(original.description, han, name)
    assert.match(tool.description, /[a-z]/i, name)
    assert.doesNotMatch(JSON.stringify(tool), han, name)
    assert.deepEqual(contract(tool), contract(original), name)
    assert.equal(typeof tool.execute, 'function')
  }
  assert.equal(en.skills.size, 3)
  for (const [name, skill] of en.skills) {
    assert.doesNotMatch(skill.description + skill.whenToUse, han, name)
    assert.equal(skill.content, zh.skills.get(name).content)
  }
  const editor = en.tools.get('motion_edit')
  const fields = entry === apply ? editor.parameters.properties : editor.parameters
  assert.match(fields.description.description, /history/)
  assert.match(fields.query.properties.file.description, /source/)
  assert.match(fields.operations.description, /set_render_settings/)
  assert.match(fields.frameRef.description, /objects? or JSON string/)
  assert.deepEqual(fields.frameRef.oneOf.map(option => option.type), ['object', 'string'])
  assert.equal(fields.frameRef.oneOf[0].additionalProperties, false)
  assert.deepEqual(Object.keys(fields.keyframe.properties), ['property', 'value', 'easing'])
  assert.match(fields.keyframe.description, /elementId/)
  for (const host of [zh, en]) {
    const help = await host.tools.get('motion_edit').execute({ action: 'help', select: 'frameRef' }, {})
    const topic = JSON.parse(help.details).frameRef
    assert.match(topic, /dryRun:true/)
    assert.match(topic, /baseRevision/)
    assert.equal(han.test(topic), host === zh)
  }
  for (const name of ['motion_project', 'motion_render']) {
    const { parameters } = en.tools.get(name)
    const { render } = entry === apply ? parameters.properties : parameters
    assert.equal(render.additionalProperties, false)
    assert.match(render.description, /10-bit/)
    assert.match(render.description, name === 'motion_project' ? /set_render_settings/ : /take priority/)
    assert.deepEqual(render.properties.codec.enum, ['h264', 'h265', 'av1'])
    assert.deepEqual(render.properties.pixelFormat.enum, Object.values(BIT_DEPTH_PIXEL_FORMAT))
    assert.deepEqual(render.properties.colorSpace.enum, ['bt709'])
    for (const key of ['width', 'height', 'fps']) {
      assert.deepEqual(render.properties[key].oneOf.map(option => option.type), ['integer', 'null'])
    }
  }
  assert.match(en.tools.get('diagram_apply').description, /viewBox/)
  const note = '文件 / 原始素材'
  const blocks = en.tools.get('motion_task').output.render({ action: 'status' }, { summary: note, details: '{}' })
  assert.ok(blocks[0].text.includes(note))
}
console.log('Host locales passed for DSH and Studio, 21 tool schemas, 3 skill listings and both plugin metadata files.')
