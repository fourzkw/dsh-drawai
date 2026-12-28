import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { withCanvas } from './canvas-browser.mjs'
import { projectHost } from './project-test-host.mjs'

mkdirSync('.tmp', { recursive: true })
const root = mkdtempSync(resolve('.tmp', 'style-picker-'))
const host = projectHost(root)
host.connect('canvas')
const media = '/drawai/creator-previews'
const requests = []
function serve(req, res) {
  if (!req.url.startsWith(media + '/')) return false
  requests.push(req.url)
  return host.routes.get(media).handler(req, res)
}

try {
  await withCanvas({}, async ({ evaluate, viewport, tick, key, insert, click, shot, waitFor }) => {
    const dialog = '.drawai-mgstyles'
    const slug = '24-what-if'
    const choice = (value) => dialog + ' [data-slug="' + value + '"]'
    const search = async (value) => {
      await click(dialog + ' input')
      await key('a', 2)
      await insert(value)
    }
    const visible = (selector) => evaluate((s) => !!document.querySelector(s)?.offsetWidth, selector)
    const active = () => evaluate(() => document.querySelector('.mg-card[aria-pressed=true]')?.dataset.slug)
    await click('button[aria-label="创作风格库"]')
    await waitFor(() => document.querySelector('.drawai-mgstyles')?.open)
    await waitFor(() => document.querySelector('.mg-grid img[src$=".jpg"]')?.naturalWidth > 0)
    const catalog = JSON.parse((await host.tool('canvas', 'mg_style', { action: 'list' })).details)
    assert.equal(await evaluate(() => document.querySelectorAll('.mg-card').length), catalog.total)
    assert.equal(await active(), slug)
    assert.equal(requests.filter((path) => path.endsWith('.mp4')).length, 0)
    await shot('mgstyle-desktop')
    for (const query of ['WHAT IF', '假如，剧情', '水墨、国风', '包豪斯 / 几何', '09-bauhaus', '假如系列', '人物志']) {
      await search(query)
      const hostMatches = await host.tool('canvas', 'mg_style', { action: 'search', query, limit: 30 })
      const slugs = JSON.parse(hostMatches.details).styles.map((item) => item.slug)
      assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.mg-card')].map((card) => card.dataset.slug)), slugs)
    }
    assert.equal(await active(), '25-biography')
    await waitFor(() => document.querySelector('.drawai-mgstyles aside img')?.naturalWidth > 0)
    await shot('mgstyle-biography')
    await search('查询不存在的画风')
    assert.ok(!await visible('.mg-add'))
    await click('.mg-empty button')
    await search('包豪斯')
    await click(choice('09-bauhaus'))
    assert.ok(await visible('.drawai-mgstyles video'))
    await evaluate(async () => {
      const video = document.querySelector('.drawai-mgstyles video')
      video.muted = true
      await video.play()
    })
    await waitFor(() => document.querySelector('.drawai-mgstyles video').currentTime > .08)
    await evaluate(() => document.querySelector('.drawai-mgstyles video').pause())
    await shot('mgstyle-visual')
    assert.ok(requests.includes(media + '/09-bauhaus.mp4'))
    console.log('PASS 工具和画布搜索顺序一致，选择前不加载样片，在本地可播放')
    await search('无此风格')
    await click('.mg-empty button')
    await click(choice(slug))
    for (const width of [1440, 1024, 800, 681, 680, 560, 390, 320]) {
      await viewport(width, width <= 390 ? 730 : 760)
      await tick()
      if (await visible('.mg-back')) await click('.mg-back')
      const sizes = await evaluate(() => {
        const grid = document.querySelector('.mg-grid')
        const card = document.querySelector('.mg-card')
        const outer = document.querySelector('.drawai-mgstyles')
        const clipped = [...document.querySelectorAll('.mg-card')].some((item) =>
          item.querySelector('small').getBoundingClientRect().bottom > item.getBoundingClientRect().bottom + 1)
        return { clipped, card: card.clientWidth, grid: grid.scrollWidth - grid.clientWidth, outer: outer.scrollWidth - outer.clientWidth }
      })
      assert.ok(!sizes.clipped && sizes.card >= 120 && sizes.grid <= 1 && sizes.outer <= 1, width + 'px ' + JSON.stringify(sizes))
      if (width === 390) await shot('mgstyle-mobile')
    }
    await viewport(390, 730)
    await tick()
    await search('假如')
    await click(choice(slug))
    assert.ok(await visible('.mg-back') && !await visible('.mg-grid'))
    await waitFor(() => document.querySelector('.drawai-mgstyles aside img')?.naturalWidth > 0)
    await shot('mgstyle-series')
    await key('Escape')
    await waitFor(() => document.activeElement?.classList.contains('mg-card'))
    assert.ok(await visible('.mg-grid'))
    await click(choice(slug))
    await click('.mg-add')
    await waitFor(() => window.saved.nodes.some((node) => node.data?.mgStyleSlug === '24-what-if'))
    assert.equal(await evaluate(() => window.saved.nodes.length), 1)
    assert.ok(!await visible(dialog))
    await viewport(1100, 760)
    await tick()
    await click('.drawai-canvas g[data-node-id]', 2)
    await waitFor(() => document.querySelector('.drawai-mgstyles')?.open)
    assert.equal(await active(), slug)
    await search('水墨')
    await click(choice('23-ink-wash'))
    await click('.mg-add')
    await waitFor(() => window.saved.nodes[0]?.data?.mgStyleSlug === '23-ink-wash')
    assert.equal(await evaluate(() => window.saved.nodes.length), 1)
    await key('z', 2)
    await waitFor(() => window.saved.nodes[0]?.data?.mgStyleSlug === '24-what-if')
    console.log('PASS 8 种宽度、窄屏返回、添加与更换风格卡、撤销')
  }, { serve })
} finally {
  host.dispose()
  rmSync(root, { recursive: true, force: true })
}
