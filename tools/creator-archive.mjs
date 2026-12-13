import { readFileSync } from 'node:fs'

// 原稿开头可能含维护者说明、原工程路径、会话标识及针对旧工程的修改要求。
// 只取独立标题之后的正文；没有前言的创作记录直接使用正文。
export function nativePromptBody(markdown) {
  const text = String(markdown || '').replace(/\r\n?/g, '\n').trim()
  const match = /^##\s*提示词全文\s*$/m.exec(text)
  return match ? text.slice(match.index + match[0].length).trim() : text
}

export function creatorArchive() {
  const { films } = JSON.parse(readFileSync('showcase/media/manifest.json', 'utf8'))
  return Object.fromEntries(films.map(({ slug, title, w, h, fps, duration }) => {
    if (!/^\d{2}-[a-z0-9-]+$/.test(slug)) throw new Error('无效的样片编号')
    const text = nativePromptBody(readFileSync('showcase/native/prompts/' + slug + '.md', 'utf8'))
    if (!text || /维护说明|仅供维护者|session-[0-9a-f]{8}-|[a-z]:[\\/]|\/Users\/|\/home\//i.test(text)) {
      throw new Error('请核查样片创作记录及本机信息：' + slug)
    }
    return [slug, { title, w, h, fps, duration, text }]
  }))
}
