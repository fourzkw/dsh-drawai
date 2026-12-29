import { drawaiT as tr } from '../i18n.js'
import React from 'react'

const css = `
.wb-more{position:relative}
.wb-more summary{display:flex;align-items:center;gap:5px;user-select:none;list-style:none}
.wb-more summary::-webkit-details-marker{display:none}
.wb-more summary::after{content:"";width:5px;height:5px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:-3px 2px 0}
.wb-more[open] summary::after{transform:rotate(225deg);margin-top:3px}
.wb-more[open] summary{border-color:var(--wb-accent)}
.wb-more:not([open]) .wb-more-panel{display:none}
.wb-more-panel{position:absolute;right:0;top:calc(100% + 7px);z-index:50;display:grid;gap:4px;padding:7px;width:min(240px,calc(100vw - 20px));max-height:calc(100dvh - 54px);overflow:auto;color:var(--wb-text);background:var(--wb-bg-elev);border:1px solid var(--wb-border-strong);border-radius:12px;box-shadow:var(--wb-shadow)}
.wb-more-panel .wb-btn{font-size:13px}
.wb-more-panel button.wb-btn{background:transparent;border-color:transparent;text-align:left;padding:8px}
.wb-more-panel button.wb-btn:hover:not(:disabled){background:var(--wb-bg-control-hover)}
.wb-more-panel label{display:grid;gap:6px;padding:9px 8px 5px;border-top:1px solid var(--wb-border);font-size:12px;color:var(--wb-muted)}
.wb-header .wb-more select.wb-btn{width:100%;max-width:none;appearance:auto}
.wb-more-panel .wb-compare-tag{float:right}
@media(max-width:560px){
  .wb-header>.wb-btn.back span,.wb-header .wb-export span{display:none}
  .wb-header>.wb-btn.back{font-size:16px;padding-block:3px;min-width:26px}
  .wb-header>.wb-spacer{display:none}
  .wb-header{justify-content:space-between}
  .wb-more summary::after{display:none}
  .wb-more summary .wb-compare-tag{margin:0;width:7px;height:7px;padding:0;color:transparent;overflow:hidden}
}
@media(max-width:380px){
  .wb-root .wb-header{gap:3px;padding-inline:5px}
  .wb-header>.wb-btn,.wb-more>summary.wb-btn{padding-inline:4px}
}
`

export function MoreMenu({ count, children }) {
  const menu = React.useRef(null)
  React.useEffect(() => {
    const el = menu.current
    const closeOutside = (event) => {
      if (el.open && !el.contains(event.target)) el.open = false
    }
    document.addEventListener('pointerdown', closeOutside, true)
    document.addEventListener('focusin', closeOutside)
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true)
      document.removeEventListener('focusin', closeOutside)
    }
  }, [])
  return <details ref={menu} className="wb-more" onKeyDown={(e) => {
    if (e.key !== 'Escape' || !e.currentTarget.open) return
    e.preventDefault()
    e.currentTarget.open = false
    e.currentTarget.querySelector('summary').focus()
  }}>
    <summary className="wb-btn" title={tr('工程规格、帧锚点、镜头候选和导出设置')}>
      {tr('更多')}{count > 0 && <span className="wb-compare-tag" aria-label={count + tr(' 个镜头候选')}>{count}</span>}
    </summary>
    <style>{css}</style>
    <div className="wb-more-panel" onClick={(e) => {
      if (e.target.closest('button')) menu.current.open = false
    }}>{children}</div>
  </details>
}
