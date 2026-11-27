import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { openBrowser } from '@remotion/renderer'
import { composeClientBody } from './build.mjs'

// 视频节点已回到普通媒体职责：验证真实组件与 CSS，不再出现旧的编辑/绘制视频面板。
const entry = `import ReactRuntime from 'react'; import {createRoot} from 'react-dom/client';
const module = {exports:{}}; const require = () => ReactRuntime;
${composeClientBody()}
document.head.appendChild(Object.assign(document.createElement('style'), {textContent: CSS + 'body{margin:0;background:#f3f4f8;font:14px system-ui}.drawai-selection-toolbar::backdrop{background:transparent}'}));
const node={id:'video-1',label:'空视频节点',w:320,h:180,data:motionCore.motionNodeData()};
function App(){const canvasRef=React.useRef(null);const [shown,setShown]=React.useState(true);const [uploaded,setUploaded]=React.useState(false);window.hideCard=()=>setShown(false);window.wasUploaded=()=>uploaded;
return React.createElement('div',{className:'drawai-root',style:{position:'absolute',left:440,top:30,width:600,height:720,overflow:'hidden',background:'#171715',border:'1px solid #33312f'}},
React.createElement('div',{ref:canvasRef,style:{position:'absolute',inset:0,overflow:'hidden',backgroundImage:'linear-gradient(#ffffff06 1px,transparent 1px),linear-gradient(90deg,#ffffff06 1px,transparent 1px)',backgroundSize:'40px 40px'}},
React.createElement('div',{style:{position:'absolute',left:-40,top:100,width:520,height:293,background:'#282523',border:'2px solid #3786ff',borderRadius:26,color:'#a8a29e',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:20}},videoWorkbenchIcon('video'),'空视频节点'),
shown?React.createElement(NodeToolCard,{canvasRef,'aria-label':'视频节点工具卡片',className:'drawai-selection-toolbar drawai-video-action-toolbar',style:{left:'-40px',top:'20px',width:'360px'}},
React.createElement(VideoNodeToolbar,{node,onDelete:()=>setShown(false),onUpload:()=>setUploaded(true)})):null));}
createRoot(document.getElementById('app')).render(React.createElement(App));`

const result = await build({
  stdin: { contents: entry, resolveDir: process.cwd(), loader: 'js' },
  bundle: true, write: false, platform: 'browser', format: 'iife',
  logOverride: { 'duplicate-object-key': 'silent' },
})
const server = createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end('<div id="app"></div><script>' + result.outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script>')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let browser
try {
  browser = await openBrowser('chrome', {
    browserExecutable: process.env.DRAWAI_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    logLevel: 'error',
  })
  const page = await browser.newPage({ context: () => null, logLevel: 'error', indent: false, pageIndex: 0, onBrowserLog: null, onLog: () => {} })
  await page.setViewport({ width: 1200, height: 800, deviceScaleFactor: 1 })
  await page.goto({ url: 'http://127.0.0.1:' + server.address().port, timeout: 30000 })
  for (let index = 0; index < 100; index += 1) {
    if (await page.evaluate(() => !!document.querySelector('[aria-label="视频节点工具卡片"]:popover-open'))) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  const card = await page.evaluate(() => {
    const panel = document.querySelector('[aria-label="视频节点工具卡片"]')
    const canvas = panel.parentElement
    const box = panel.getBoundingClientRect(), parent = canvas.getBoundingClientRect()
    return {
      open: panel.matches(':popover-open'),
      left: box.left,
      canvasLeft: parent.left,
      width: box.width,
      hittable: panel.contains(document.elementFromPoint(box.left + 24, box.top + 24)),
      text: panel.textContent,
      buttons: [...panel.querySelectorAll('button')].map((button) => button.textContent),
    }
  })
  assert.equal(card.open, true)
  assert.equal(card.width, 360)
  assert.ok(card.left < card.canvasLeft, 'toolbar card remains interactive outside the overflow:hidden canvas')
  assert.equal(card.hittable, true)
  assert.ok(card.buttons.includes('上传视频'))
  assert.ok(card.buttons.includes('信息'))
  assert.ok(card.buttons.includes('删除'))
  assert.ok(!card.buttons.includes('编辑'))
  assert.ok(!card.buttons.includes('绘制视频'))

  mkdirSync('artifacts', { recursive: true })
  const shot = await page._client().send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  writeFileSync('artifacts/video-node-toolbar.png', Buffer.from(shot.value.data, 'base64'))

  await page.evaluate(() => [...document.querySelectorAll('[aria-label="视频节点工具卡片"] button')].find((button) => button.textContent === '上传视频').click())
  assert.equal(await page.evaluate(() => window.wasUploaded()), true)
  await page.evaluate(() => window.hideCard())
  for (let index = 0; index < 100 && await page.evaluate(() => !!document.querySelector('[aria-label="视频节点工具卡片"]')); index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.equal(await page.evaluate(() => !!document.querySelector('[aria-label="视频节点工具卡片"]')), false, 'deselection removes the top-layer card')
  console.log('Node workbench browser: media-only toolbar, upload, info, delete and deselection passed.')
} finally {
  await browser?.close({ silent: true })
  await new Promise((resolve) => server.close(resolve))
}
