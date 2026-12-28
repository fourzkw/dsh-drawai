import assert from 'node:assert/strict'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { projectHost } from './project-test-host.mjs'

mkdirSync('.tmp', { recursive: true })
const root = mkdtempSync(resolve('.tmp', 'what-if-'))
process.env.DRAWAI_HOME = join(root, 'profile')
const host = projectHost(root)
const session = host.connect('dsh')
const slug = '24-what-if'
const biography = '25-biography'
const call = async (name, args) => JSON.parse((await host.tool('dsh', name, args)).details)
const style = (action, args) => call('mg_style', { action, slug, ...args })
async function post(action, args) {
  const { payload } = await host.post('dsh', action, args)
  assert.ok(payload.ok, payload.error)
  return payload
}
async function episode(title) {
  const { ticket } = await post('project-list')
  const { path } = await post('project-create', { ticket, title })
  const project = (action, args) => call('motion_project', { path, reveal: false, action, ...args })
  const context = (file, args) => project('context', file ? { file, ...args } : {})
  return { path, project, context }
}

async function seriesDemo(slug) {
  const info = await style('read', { slug })
  assert.equal(info.frames.ready, true)
  const preview = (await style('frames', { slug })).files[0]
  if (slug === biography) {
    assert.match(preview.path, /\.jpg$/i)
    assert.equal(readFileSync(preview.path).subarray(0, 3).toString('hex'), 'ffd8ff')
  } else {
    assert.match(readFileSync(preview.path, 'utf8'), /<svg/)
  }
  const files = (await style('source', { slug })).files.map((item) => item.path)
  const { documents } = await style('source', { slug, files })
  const source = documents.map((doc) => doc.source).join('\n')
  await assert.rejects(style('source', { slug, files: ['local/' + slug + '/PROJECT.md'] }), /不属于/)
  return { info, documents, source }
}

async function applyDemo(path, baseRevision, source, durationFrames) {
  const result = await call('motion_edit', { path, baseRevision, action: 'apply',
    operations: [{ op: 'create_code_scene', sourceId: 'demo', clipId: 'demo-a',
      runtime: 'canvas', durationFrames, source }] })
  assert.equal(result.codePreview.status, 'passed', JSON.stringify(result.codePreview))
  assert.ok(new Set(result.codePreview.frames.map((frame) => frame.sha256)).size > 1, '样片的首、中、尾帧不应完全相同')
}

try {
  const catalog = await style('list')
  assert.equal(catalog.styles.length, catalog.total)
  assert.ok(catalog.total >= 17)
  assert.equal((await style('search', { query: '假如' })).styles[0].slug, slug)
  assert.equal(catalog.styles.filter((s) => s.kind === 'visual').length, 15)
  assert.equal(catalog.styles.find((s) => s.slug === slug).kind, 'series')
  const profile = catalog.styles.find((s) => s.slug === biography)
  assert.equal(profile.kind, 'series')
  for (const query of ['光影人物志', '光影扁平插画人物志', '人物志', '人物传记', '一生山河', '毛泽东', 'biography']) {
    assert.deepEqual((await style('search', { query })).styles[0], profile, query)
  }
  for (const query of ['WHAT IF', 'Ｗｈａｔ　Ｉｆ', 'what_if', '假如，人物', '假如、剧情', '24-what-if']) {
    const match = (await style('search', { query })).styles[0]
    assert.equal(match.slug, slug, query)
    assert.deepEqual(match, catalog.styles.find((s) => s.slug === slug))
  }
  for (const entry of catalog.styles) {
    const match = (await style('search', { query: entry.slug })).styles[0]
    assert.deepEqual(match, entry, '搜索应该保留完整的配方和引擎信息 ' + entry.slug)
  }
  assert.equal((await style('search', { query: '包豪斯 / 几何' })).styles[0].slug, '09-bauhaus')
  assert.equal((await style('search', { query: '没有这个风格' })).total, 0)
  assert.equal((await style('search', { query: 'what if' })).total, 1)
  assert.equal((await style('search', { query: '假如、没有这个风格' })).total, 0)
  assert.match((await style('read', { slug: '09-bauhaus' })).preservation, /guide.*strict/)
  const { info, documents, source } = await seriesDemo(slug)
  assert.match(info.brief, /观众/)
  assert.match(info.prompt, /假如系列/)
  assert.match(source, /whatIf\(ctx\)/)

  const bio = await seriesDemo(biography)
  assert.match(bio.info.brief, /一生山河/)
  assert.match(bio.info.prompt, /出处/)
  assert.match(bio.info.preservation, /出处/)
  assert.equal(bio.info.name, '光影人物志')
  assert.equal(bio.info.subtitle, '扁平插画 · 人物传记')
  assert.equal(bio.info.sampleTitle, '一生山河｜毛泽东·十三章')
  assert.match(bio.documents[0].source, /function biography\(/)
  const study = bio.documents.find((doc) => doc.path.endsWith('/scene.js')).source
  assert.match(study, /毛泽东/)
  assert.match(study, /一生山河/)
  const film = await episode('人物传记练习')
  await film.project('create', { style: biography, spec: { width: 640, height: 360, fps: 30, duration: 8 } })
  const { plan } = await film.project('creative', { capabilities: { failedPilots: 2 } })
  assert.deepEqual(plan.reference.mg_style, { action: 'read', slug: biography })
  assert.equal(plan.reference.motion_project.action, 'context')
  assert.match(plan.tasks.find((task) => task.dimension === 'elements').guidance, /PROJECT\.md/)
  const record = await film.context()
  assert.match(record.notes.content, /事实与出处/)
  assert.ok((await film.context(record.guide)).content.includes(bio.info.brief.trim()))
  assert.deepEqual(record.components, ['components/biography.js'])
  assert.equal((await film.context(record.components[0])).content, bio.documents[0].source)
  await applyDemo(film.path, record.revision, study, 240)
  assert.equal((await film.project('open')).timeline.style.slug, biography)

  const { project, context, path } = await episode('假如能看见次数')
  const initial = await project('create', { style: slug })
  assert.equal(initial.timeline.style.slug, slug)
  const { notes, components, guide, revision } = await context()
  assert.equal(guide, 'STYLE.md')
  assert.ok((await context(guide)).content.includes(info.brief.trim()))
  assert.deepEqual(components, ['components/what-if.js'])
  assert.match(notes.content, /主角已知/)
  assert.equal((await context(components[0])).content, documents[0].source)
  const content = '本期设定：主角暂时不知道数字代表什么。'
  const write = { baseRevision: revision, baseDigest: notes.digest, content }
  await assert.rejects(context('PROJECT.md', { ...write, baseRevision: 'stale' }), /revision conflict/)
  await assert.rejects(context('STYLE.md', write), /只读/)
  await assert.rejects(context('components/../timeline.js'), /仅支持/)
  await assert.rejects(context('timeline.json'), /仅支持/)
  await context('PROJECT.md', write)
  await assert.rejects(context('PROJECT.md', write), /版本冲突/)
  const component = await context(components[0])
  const edited = component.content + '\n// 本期配色'
  await context(component.file, { ...write, content: edited, baseDigest: component.digest })
  linkSync(join(initial.dir, 'PROJECT.md'), join(initial.dir, 'components', 'linked.js'))
  await assert.rejects(context('components/linked.js'), /链接/)
  rmSync(join(initial.dir, 'components', 'linked.js'))

  for (const name of [slug, '09-bauhaus', biography, slug]) {
    await project('create', { style: name, baseRevision: (await context()).revision })
    assert.equal((await project('open')).timeline.style.slug, name)
    assert.equal((await context()).notes.content, content)
    assert.equal((await context(component.file)).content, edited)
  }
  assert.deepEqual((await context()).components, ['components/biography.js', 'components/what-if.js'])
  const other = await episode('假如时间可以暂停')
  await other.project('create', { style: '09-bauhaus' })
  assert.equal((await other.context()).notes.digest, 'missing')
  assert.deepEqual((await other.context()).components, [])
  await host.tool('dsh', 'diagram_apply', { path: other.path, layout: 'none',
    ops: [{ op: 'addNode', shape: 'mgstyle', slug, x: 0, y: 0 }] })
  const card = (await host.tool('dsh', 'diagram_read', { path: other.path })).nodes.find((item) => item.shape === 'mgstyle')
  const imported = await other.project('import', { nodeIds: [card.id], baseRevision: (await other.context()).revision })
  assert.equal((await other.context()).notes.digest, 'missing', '导入风格卡尚未应用，不应初始化记录')
  const { url } = await post('workbench-session', { path: other.path })
  const token = new URL(url, 'http://localhost').searchParams.get('token')
  const { payload } = await host.workbench(token, 'style', {
    sourceId: imported.sources[0].id, baseRevision: (await other.context()).revision })
  assert.ok(payload.ok, payload.error)
  assert.equal(payload.timeline.style.slug, slug)
  assert.equal((await other.context()).notes.content, notes.content)
  assert.equal((await other.context(component.file)).content, component.content)
  await applyDemo(path, (await context()).revision, source, 180)
  const reopened = await project('open')
  assert.ok(reopened.timeline.tracks.some((track) => track.clips.some((clip) => clip.id === 'demo-a')))
  session.mode = 'read-only'
  await assert.rejects(context('components/人物.js', { ...write, baseDigest: 'missing' }), /不允许|未获工程访问权/)
  session.mode = 'workspace-write'
  console.log('假如系列和人物传记的离线参考、工程隔离、记录与组件保护、风格切换和 Canvas 示例通过')
} finally {
  host.dispose()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
}
