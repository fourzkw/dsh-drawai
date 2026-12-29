import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import { mgStyleKit } from '../lib/motion-library.js'
import { createProject, buildComposition, writeTimelineStyleFiles } from '../lib/motion/project.js'
import { reviseCreative, assertCreativeDelivery } from '../lib/motion/creative-guard.js'
import { commitTimeline } from '../lib/motion/timeline-commit.js'
import { readTimeline } from '../lib/motion/timeline-store.js'
import { fontFaces } from '../lib/motion/fonts.js'

const catalog = JSON.parse(readFileSync('lib/motion/mgstyles/catalog.json', 'utf8'))
const available = new Set(fontFaces().map(face => face.family))
assert.equal(catalog.styles.length, 16)
for (const style of catalog.styles) {
  const fragment = JSON.parse(readFileSync(`src/motion/mgstyles/catalog.d/${style.slug}.json`, 'utf8'))
  assert.deepEqual(style.fonts, fragment.fonts, style.slug + ' 风格索引与源配置不一致')
  for (const role of ['display', 'text', 'mono']) {
    const names = [...style.fonts[role].matchAll(/"([^"]+)"/g)].map(match => match[1])
    assert.ok(names.length, style.slug + ' 缺字体 ' + role)
    for (const name of names) assert.ok(available.has(name), `${style.slug} 的 ${name} 未内置`)
  }
  const brief = readFileSync(`lib/motion/mgstyles/${style.brief}`, 'utf8')
  assert.ok(brief.includes('当前优先使用插件内置字体'), style.slug + ' 施工说明未更新')
}

for (const [slug, expected] of [
  ['05-cel-boil', ['Caveat', 'LXGW Marker Gothic', 'Long Cang']],
  ['20-pixel', ['Press Start 2P', 'Fusion Pixel 12']],
  ['24-what-if', ['Noto Sans SC', 'JetBrains Mono']],
  ['25-biography', ['Noto Serif SC', 'Noto Sans SC', 'JetBrains Mono']],
]) {
  const tempRoot = tmpdir(), dir = mkdtempSync(join(tempRoot, 'drawai-style-font-'))
  try {
    const style = mgStyleKit({ slug })
    await createProject(dir, { style, spec: { width: 256, height: 256, fps: 12, duration: 2 }, segments: 1 })
    const theme = readFileSync(join(dir, 'theme.ts'), 'utf8')
    const plan = buildComposition(dir)
    for (const name of expected) {
      assert.ok(theme.includes(name), `${slug} 主题缺少 ${name}`)
      const face = plan.fontFaces.find(item => item.family === name)
      assert.ok(face && existsSync(join(dir, 'assets/fonts', face.file)), `${slug} 工程未复制 ${name}`)
      const checked = reviseCreative(dir, readTimeline(dir), { brief: { rules: [{ id: 'font', description: name,
        origin: 'user', level: 'required', check: 'font', family: name, file: face.file }] } })
      assertCreativeDelivery(dir, checked)
      checked.creative.brief.rules[0].hash = 'changed'
      assert.throws(() => assertCreativeDelivery(dir, checked), /交付/)
    }
    const guide = readFileSync(join(dir, 'STYLE.md'), 'utf8')
    if (style.origin?.source === 'DrawAI') {
      assert.ok(guide.includes(style.brief.trim()))
    } else {
      assert.match(guide, /创意参考/)
      assert.ok(guide.includes('参考字体 ' + Object.values(style.fonts).join('、')))
      // 详细移植说明属于严格模式，默认创意参考只给出推荐字体。
      await commitTimeline(dir, { creativeChange: true,
        mutate: current => reviseCreative(dir, current, { reference: 'strict' }) })
      writeTimelineStyleFiles(dir, style)
      assert.ok(readFileSync(join(dir, 'STYLE.md'), 'utf8').includes('当前优先使用插件内置字体'))
    }
  } finally {
    const rel = relative(tempRoot, dir)
    if (rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) rmSync(dir, { recursive: true, force: true })
  }
}
console.log('16 种视觉风格的推荐字体与内置字体一致，手绘、像素、古埃及、假如系列和光影人物志的主题、说明与字体文件均通过')
