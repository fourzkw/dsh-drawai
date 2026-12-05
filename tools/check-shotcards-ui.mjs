import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { openBrowser } from '@remotion/renderer'
import { composeClientBody } from './build.mjs'
const entry = `import ReactRuntime from 'react';import {createRoot} from 'react-dom/client';
const module={exports:{}};const require=()=>ReactRuntime;
${composeClientBody()}
client={get:()=>undefined,interval:()=>()=>{},timeout:(fn,ms)=>{const id=setTimeout(fn,ms);return ()=>clearTimeout(id)}};
window.saved={version:2,revision:'initial',meta:{},layers:[{id:'1',name:'图层',visible:true,locked:false}],nodes:[{id:'chart',x:120,y:120,w:400,h:225,label:'产品流程',style:'',data:{}}],edges:[]};
let first=true;window.workbenchRequests=[];window.fetch=async(_url,options)=>{const req=JSON.parse(options.body);if(req.doc)window.saved=JSON.parse(JSON.stringify(req.doc));if(req.action==='workbench-session'){window.workbenchRequests.push(req);return {ok:true,json:async()=>({ok:true,url:'/drawai/fake-workbench?token=test',projectId:'doc-test'})}}return {ok:true,json:async()=>({ok:true,exists:true,doc:window.saved,revision:'test',pageIndex:0,pageCount:1,pageNames:['画布'],jobs:[],focus:null,...(req.action==='read'&&first?(first=false,{highlight:[]}):{})})}};
document.head.appendChild(Object.assign(document.createElement('style'),{textContent:CSS+'body{margin:0;background:#f6f5f9;font:14px system-ui}'}));
createRoot(document.getElementById('app')).render(React.createElement(CanvasView,{sessionId:'test',path:'demo.drawai',active:true}));`
const result=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'js'},bundle:true,write:false,platform:'browser',format:'iife',logOverride:{'duplicate-object-key':'silent'}})
const server=createServer((_req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.end('<div id="app" style="position:absolute;inset:0"></div><script>'+result.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script>')})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try {
  browser=await openBrowser('chrome',{browserExecutable:process.env.DRAWAI_CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',logLevel:'error'})
  const page=await browser.newPage({context:()=>null,logLevel:'error',indent:false,pageIndex:0,onBrowserLog:null,onLog:()=>{}})
  await page.setViewport({width:1440,height:1000,deviceScaleFactor:1})
  await page.goto({url:'http://127.0.0.1:'+server.address().port,timeout:30000})
  async function until(check){for(let i=0;i<120;i++){if(await page.evaluate(check))return;await new Promise(r=>setTimeout(r,50))}throw Error('Browser condition timed out: '+check+'; '+await page.evaluate(()=>document.querySelector('dialog')?.textContent.slice(-600)))}
  await until(()=>!!document.querySelector('[aria-label="镜头卡库：搜索样式并添加到画布"]'))
  await page.evaluate(()=>document.querySelector('[aria-label="镜头卡库：搜索样式并添加到画布"]').click())
  await until(()=>!!document.querySelector('dialog[open]'))
  assert.equal(await page.evaluate(()=>document.querySelectorAll('dialog article').length),150)
  await page.evaluate(()=>document.querySelector('[aria-label="搜索镜头卡"]').focus())
  await page._client().send('Input.insertText', {text:'wall-reveal-moves'})
  await until(()=>document.querySelectorAll('dialog article').length===3)
  assert.equal(await page.evaluate(()=>document.querySelectorAll('dialog input[type="checkbox"]').length),0)
  assert.equal(await page.evaluate(()=>document.querySelectorAll('dialog article button[aria-pressed="true"]').length),1)
  await page.evaluate(()=>[...document.querySelectorAll('dialog article button')].find(b=>b.textContent.includes('wireframe-draw-on')).click())
  assert.equal(await page.evaluate(()=>document.querySelector('dialog article button[aria-pressed="true"]').textContent.includes('wireframe-draw-on')),true)
  assert.equal(await page.evaluate(()=>document.querySelector('dialog h3').textContent.includes('wireframe-draw-on')),true)
  assert.equal(await page.evaluate(()=>document.querySelector('dialog').textContent.includes('视频节点')),false,
    '镜头卡库不能再要求或提示连接视频节点')
  await until(()=>[...document.querySelectorAll('dialog button')].some(b=>b.textContent==='添加到画布'&&!b.disabled))
  mkdirSync('artifacts',{recursive:true})
  const shot=await page._client().send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});writeFileSync('artifacts/shotcard-library.png',Buffer.from(shot.value.data,'base64'))
  await page.evaluate(()=>[...document.querySelectorAll('dialog button')].find(b=>b.textContent==='添加到画布').click())
  await until(()=>window.saved.nodes.filter(n=>n.data?.drawaiShotCard==='1').length===1)
  const saved=await page.evaluate(()=>window.saved)
  assert.equal(saved.edges.length,0,'保存到画布不应自动建立参考连线')
  assert.deepEqual(saved.nodes.filter(n=>n.data?.drawaiShotCard).map(n=>n.data.shotStyleKey),['wireframe-draw-on'])
  const canvasShot=await page._client().send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});writeFileSync('artifacts/shotcard-canvas.png',Buffer.from(canvasShot.value.data,'base64'))
  await page.evaluate(()=>document.querySelector('[data-node-id="'+window.saved.nodes.find(n=>n.data?.drawaiShotCard).id+'"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true})))
  await until(()=>!!document.querySelector('dialog[open]'))
  assert.equal(await page.evaluate(()=>document.querySelector('dialog h3').textContent.includes('wireframe-draw-on')),true)
  assert.equal(await page.evaluate(()=>document.querySelector('dialog article button[aria-pressed="true"]').textContent.includes('wireframe-draw-on')),true)
  await page.evaluate(()=>[...document.querySelectorAll('dialog article button')].find(b=>b.textContent.includes('bento-light-up')).click())
  await page.evaluate(()=>[...document.querySelectorAll('dialog button')].find(b=>b.textContent==='替换样式').click())
  await until(()=>window.saved.nodes.find(n=>n.data?.drawaiShotCard==='1')?.data.shotStyleKey==='bento-light-up')
  assert.equal(await page.evaluate(()=>window.saved.nodes.filter(n=>n.data?.drawaiShotCard==='1').length),1)
  await page.evaluate(()=>document.querySelector('.drawai-workbench-entry').click())
  await until(()=>window.workbenchRequests.length===1)
  const workbenchRequest=await page.evaluate(()=>window.workbenchRequests[0])
  assert.equal(workbenchRequest.path,'demo.drawai')
  assert.equal(workbenchRequest.page,0)
  assert.equal(Object.prototype.hasOwnProperty.call(workbenchRequest,'nodeId'),false,
    '顶栏打开工作台不能提交视频节点 ID')
  await until(()=>!!document.querySelector('[data-drawai-workbench-frame]'))
  console.log('Shot-card browser: canvas-only insertion, preview selection, replacement and document-scoped workbench entry passed without video-node coupling.')
} finally {await browser?.close({silent:true});await new Promise(resolve=>server.close(resolve))}
