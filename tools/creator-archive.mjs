import { readFileSync } from 'node:fs'

// 原稿开头可能含维护者说明、原工程路径、会话标识及针对旧工程的修改要求。
// 只取独立标题之后的正文；没有前言的创作记录直接使用正文。
export function nativePromptBody(markdown) {
  const text = String(markdown || '').replace(/\r\n?/g, '\n').trim()
  const match = /^##\s*提示词全文\s*$/m.exec(text)
  return match ? text.slice(match.index + match[0].length).trim() : text
}

// 学习中心只打包成片规格。旧版创作记录由风格放映室独立展示。
export function creatorArchive() {
  const { films } = JSON.parse(readFileSync('showcase/media/manifest.json', 'utf8'))
  return Object.fromEntries(films.map(({ slug, title, w, h, fps }) => {
    if (!/^\d{2}-[a-z0-9-]+$/.test(slug)) throw new Error('无效的样片编号')
    return [slug, { title, w, h, fps }]
  }))
}
