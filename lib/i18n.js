/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// Pure lookups for UI copy only. Never pass project data, editable text or file names
// through the message table. Each browser bundle installs its own vocabulary.
const drawaiMessages = new Map()
export function drawaiRegisterMessages(messages) {
  for (const [source, english] of Object.entries(messages)) drawaiMessages.set(source, english)
}

const drawaiLanguageKey = 'drawai.language'
const drawaiLanguageEvent = 'drawai:language'
const drawaiLanguageListeners = new Set()
const drawaiWindow = typeof window === 'object' ? window : null
let drawaiHostLanguage = ''
let drawaiPreferred = 'auto'
try { drawaiPreferred = drawaiValidLanguage(drawaiWindow?.localStorage?.getItem(drawaiLanguageKey)) } catch { /* sandbox */ }

function drawaiValidLanguage(value) {
  return value === 'zh' || value === 'en' ? value : 'auto'
}

export function drawaiLanguagePreference() { return drawaiPreferred }

export function drawaiLocale() {
  if (drawaiPreferred !== 'auto') return drawaiPreferred
  const lang = drawaiHostLanguage || drawaiWindow?.navigator?.language || ''
  return /^en(?:[-_]|$)/i.test(lang) ? 'en' : 'zh'
}

export function drawaiT(source, values) {
  const text = drawaiLocale() === 'en' ? (drawaiMessages.get(source) ?? source) : source
  if (!values || typeof text !== 'string') return text
  return text.replace(/\{(\w+)\}/g, (token, name) => Object.hasOwn(values, name) ? String(values[name]) : token)
}

function drawaiNotifyLanguage() {
  for (const notify of drawaiLanguageListeners) notify()
}

export function drawaiSetHostLanguage(language) {
  drawaiHostLanguage = typeof language === 'string' && /^(zh|en)(?:[-_]|$)/i.test(language) ? language : ''
  drawaiNotifyLanguage()
}

function drawaiAcceptLanguage(value) {
  drawaiPreferred = drawaiValidLanguage(value)
  drawaiNotifyLanguage()
}

export function drawaiSetLanguage(value) {
  const preference = drawaiValidLanguage(value)
  try { drawaiWindow?.localStorage?.setItem(drawaiLanguageKey, preference) } catch { /* keep the in-memory choice */ }
  drawaiAcceptLanguage(preference)
  if (drawaiWindow?.CustomEvent) {
    drawaiWindow.dispatchEvent(new drawaiWindow.CustomEvent(drawaiLanguageEvent, { detail: preference }))
  }
}

function drawaiOnLanguageChange(event) {
  if (event.type === 'storage') {
    if (!event.key || event.key === drawaiLanguageKey) drawaiAcceptLanguage(event.newValue)
  } else if (event.type === 'message') {
    if (event.source === drawaiWindow.parent && drawaiWindow.parent !== drawaiWindow &&
      event.origin === drawaiWindow.location.origin && event.data?.type === drawaiLanguageEvent) {
      drawaiHostLanguage = event.data.locale === 'en' ? 'en' : 'zh'
      drawaiAcceptLanguage(event.data.preference)
    }
  } else if (event.type === drawaiLanguageEvent) {
    if (event.detail !== drawaiPreferred) drawaiAcceptLanguage(event.detail)
  } else drawaiNotifyLanguage()
}

// Treat the selected option and the effective locale as one snapshot. Selecting
// English while Auto is already English still has to update the picker.
function drawaiLanguageSnapshot() { return drawaiPreferred + ':' + drawaiLocale() }
const drawaiLanguageEvents = ['storage', 'languagechange', 'message', drawaiLanguageEvent]
function drawaiSubscribeLanguage(listener) {
  if (!drawaiLanguageListeners.size) {
    for (const type of drawaiLanguageEvents) drawaiWindow?.addEventListener?.(type, drawaiOnLanguageChange)
  }
  drawaiLanguageListeners.add(listener)
  return () => {
    drawaiLanguageListeners.delete(listener)
    if (!drawaiLanguageListeners.size) {
      for (const type of drawaiLanguageEvents) drawaiWindow?.removeEventListener?.(type, drawaiOnLanguageChange)
    }
  }
}

export function drawaiUseLocale(React) {
  if (React.useSyncExternalStore) {
    React.useSyncExternalStore(drawaiSubscribeLanguage, drawaiLanguageSnapshot, drawaiLanguageSnapshot)
  } else if (React.useState && React.useEffect) {
    const [, update] = React.useState(drawaiLanguageSnapshot)
    React.useEffect(() => drawaiSubscribeLanguage(() => update(drawaiLanguageSnapshot())), [])
  }
  return drawaiLocale()
}
