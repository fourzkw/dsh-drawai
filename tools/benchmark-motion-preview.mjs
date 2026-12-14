// 本地合成测试图。预热后按正反顺序测量所有可见视频解码到目标 ±1 帧的时间。
// 指标不包含 UI、GPU 提交或显示器延迟。两种后端都使用工作台打包入口。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { headlessBrowserOptions } from '../src/motion/headless-browser.js'
import { videoRuntimeRequire, videoRuntimeState } from '../src/motion/video-runtime.js'
import { ensureWorkbenchBundle } from '../src/motion/workbench.js'
import { workbenchPlanOf, normalizeTimeline } from '../src/motion/timeline-ops.js'
import { ensureVideoPreview, previewVideoDirectory } from '../src/motion/preview-media.js'
import { runFfmpeg } from '../src/motion/ffmpeg.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(root, '.tmp')
mkdirSync(output, {recursive: true})
const revisions = () => execFileSync('git', ['rev-parse', '--short', 'HEAD'], {cwd:root, encoding:'utf8', windowsHide:true}).trim()
const executable = [process.env.DRAWAI_CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(f => f && existsSync(f))
if (!executable || !videoRuntimeState().ready) throw Error('请先准备好项目视频运行时和本机 Chrome 或 Edge')
const runtime = videoRuntimeRequire()
const { openBrowser } = runtime('@remotion/renderer')
const fps = 30, total = 240
const dimensions = {width:1920,height:1080}
const offsets = [0,15,30,45]
const frames = [183,54,118,228,39,163,82,209,97,5,138,222,69,152,27,195,132,58,173,103,232,16,148,85]
const variants = [['player','source'],['media','source'],['media','proxy'],['player','proxy']]
const warmups = [109,41,204,12]
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function makeTimeline(source, count) {
  const shots = offsets.slice(0,count).map((_,i) => ({...source,id:'s'+i,file:'src-'+i+'.mp4'}))
  const tracks = shots.map((s,i) => ({
    id:i ? 'overlay-'+i : 'main', role:i ? 'overlay' : 'main', kind:'video',
    clips:[{id:'c'+i,shotId:s.id,startFrame:0,durationFrames:total,inOffset:offsets[i],opacity:i ? 0.4 : 1}],
  }))
  return normalizeTimeline({...dimensions,fps,durationInFrames:total,shots,tracks})
}

// 不读取项目外的文件。每一轨使用各自的 URL、独立的 video 和不同的源时间。
function handler(files, media) {
  return (req,res) => {
    const path = new URL(req.url,'http://127.0.0.1/').pathname
    if (path === '/') {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
      return res.end('<!doctype html><html><head><style>html,body,#root{width:960px;height:540px;margin:0;position:relative}</style></head><body><div id="root"></div></body></html>')
    }
    if (files.has(path)) {
      res.writeHead(200,{'Content-Type':'text/javascript'})
      return res.end(files.get(path))
    }
    if (!media.has(path)) {
      res.writeHead(path === '/favicon.ico' ? 204 : 404)
      return res.end()
    }
    const bytes = media.get(path)
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')
    const start = range ? +range[1] : 0
    const end = range?.[2] ? Math.min(+range[2],bytes.length-1) : bytes.length-1
    if (start > end) {
      res.writeHead(416)
      return res.end()
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type':'video/mp4', 'Content-Length':end-start+1, 'Accept-Ranges':'bytes',
      ...(range ? {'Content-Range':'bytes '+start+'-'+end+'/'+bytes.length} : {}),
      'Cache-Control':'private, max-age=3600',
    })
    res.end(bytes.subarray(start,end+1))
  }
}

// 独立测试页内拦截 video 创建，以便测量不挂载到 DOM 的 WebGL 解码器。
async function measure({mode,inputs,targets,warmups}) {
  // This baseline measures callbacks from the original HTMLVideoElement.
  // The WebCodecs workload in check-motion-proxies measures painted frames.
  inputs.proxyMode = 'video'
  const root = document.getElementById('root')
  const wait = ms => new Promise(r => setTimeout(r,ms))
  const clips = inputs.inputProps.plan.shots
  let player, backend
  const detached = []
  if (mode === 'media') {
    const create = document.createElement.bind(document)
    document.createElement = (...args) => {
      const el = create(...args)
      if (el.tagName === 'VIDEO') detached.push(el)
      return el
    }
  }
  function mount() {
    window.remotion_staticBase = '/media'
    return new Promise((resolve,reject) => {
      window.__DRAWAI_WORKBENCH_PREVIEW__ = {
        connect(r) { player = r; r.render({...inputs,backend:mode},0) },
        backend(name) { backend = name },
        frame() {}, playing() {}, error:reject, ready:resolve,
      }
      const script = document.createElement('script')
      script.src = '/bundle.js'
      script.onerror = () => reject(new Error('预览包加载失败'))
      document.body.appendChild(script)
    })
  }
  await Promise.race([mount(),wait(10000).then(() => {throw Error('首帧超时')})])
  await wait(250)
  if (backend !== (mode === 'media' ? 'WebGL 2' : 'Remotion')) throw Error('预览回退 ' + backend)
  const videos = mode === 'media' ? detached.filter(v => !!v.src) : [...root.querySelectorAll('video')]
  if (videos.length !== clips.length || videos.some((v,i) =>
    !v.requestVideoFrameCallback || !v.src.includes(clips[i].previewVideo || clips[i].file))) throw Error('视频映射错误或缺少逐帧回调')
  const size = videos.map(v => [v.videoWidth,v.videoHeight])
  async function jump(target) {
    const desired = clips.map(c => c.inOffset+target)
    const start = performance.now()
    const promises = videos.map((v,i) => new Promise(resolve => {
      let callback,delta = null
      const finish = ok => {
        clearTimeout(timer)
        v.cancelVideoFrameCallback(callback)
        resolve({ok,ms:performance.now()-start,delta})
      }
      const onFrame = (_,meta) => {
        delta = Math.round(meta.mediaTime*inputs.fps)-desired[i]
        if (Math.abs(delta) <= 1) finish(true)
        else callback = v.requestVideoFrameCallback(onFrame)
      }
      const timer = setTimeout(() => finish(false),2000)
      callback = v.requestVideoFrameCallback(onFrame)
    }))
    player.seekTo(target)
    const layers = await Promise.all(promises)
    return {target,ms:Math.max(...layers.map(row=>row.ms)),ok:layers.every(row=>row.ok),layers}
  }
  const rows = []
  for (const frame of [...warmups,...targets]) {
    rows.push(await jump(frame))
    if (rows.filter(r => !r.ok).length > 3) throw Error('目标帧超时 '+JSON.stringify(rows.at(-1)))
    await wait(8)
  }
  return {ua:navigator.userAgent,size,rows:rows.slice(warmups.length)}
}

function stats(rows) {
  const sorted = rows.map(r=>r.ms).sort((a,b)=>a-b)
  const percentile = p => Math.round(sorted[Math.ceil(sorted.length*p)-1]*10)/10
  return {n:rows.length,misses:rows.filter(r=>!r.ok).length,
    allExact:rows.filter(r=>r.ok && r.layers.every(layer=>layer.delta===0)).length,
    p50ms:percentile(0.5),p95ms:percentile(0.95)}
}

const base = join(root,'.tmp')
const dir = mkdtempSync(join(base,'drawai-jump-bench-'))
let browser,server
try {
  const original = join(dir,'assets','test.mp4')
  mkdirSync(dirname(original))
  const args = ['-loglevel','error','-f','lavfi','-i','testsrc2=size=1920x1080:rate=30:duration=10',
    '-c:v','libx264','-threads','3','-preset','veryfast','-crf','21','-pix_fmt','yuv420p','-movflags','+faststart']
  await runFfmpeg([...args,original],{cwd:dir})
  const source = {...dimensions,id:'video-1',recipeId:'video',kind:'video',file:'test.mp4',startFrame:0,
    durationFrames:300,sourceDurationFrames:300,bytes:statSync(original).size}
  const proxy = await ensureVideoPreview(dir,source)
  const fullBytes = readFileSync(original)
  const proxyBytes = readFileSync(join(previewVideoDirectory(dir),basename(proxy)))
  const media = new Map()
  for (const i of offsets.keys()) {
    media.set('/media/src-'+i+'.mp4',fullBytes)
    media.set('/media/__preview/videos/proxy-'+i+'.mp4',proxyBytes)
  }
  const timeline = makeTimeline(source,4)
  const built = await ensureWorkbenchBundle({dir,timeline})
  const files = new Map(readdirSync(built.dir).filter(f=>f.endsWith('.js')).map(f=>['/'+f,readFileSync(join(built.dir,f))]))
  server = createServer(handler(files,media))
  await new Promise(r => server.listen(0,'127.0.0.1',r))
  const url = 'http://127.0.0.1:'+server.address().port+'/'
  browser = await openBrowser('chrome',headlessBrowserOptions(executable,{logLevel:'error'}))
  const page = await browser.newPage({context:()=>null,logLevel:'error',indent:false,pageIndex:0,onBrowserLog:null,onLog:()=>{}})
  await page.setViewport({width:960,height:540,deviceScaleFactor:1})
  const report = {revision:revisions(),node:process.version,remotion:runtime('remotion/package.json').version,
    fps,total,offsets,frames,warmups,args,bytes:{source:fullBytes.length,proxy:proxyBytes.length},blocks:[],summary:{}}
  console.log('Bytes:',report.bytes)
  const samples = {}
  for (const count of [1,4]) {
    for (const reverse of [false,true]) {
      for (const [mode,variant] of (reverse ? variants.slice().reverse() : variants)) {
        const plan = workbenchPlanOf(makeTimeline(source,count))
        if (variant !== 'source') plan.shots.forEach((c,i) => {c.previewVideo='__preview/videos/'+variant+'-'+i+'.mp4'})
        const inputs = {inputProps:{plan},total,...dimensions,fps,loop:false}
        const targets = reverse ? frames.slice().reverse() : frames
        await page.goto({url,timeout:15000})
        const block = await page.evaluate(measure,{mode,inputs,targets,warmups})
        const key = [count,mode,variant].join(' ')
        if (block.size.some(([w,h])=> variant!=='source' ? w!==960 || h!==540 : w!==1920 || h!==1080)) throw Error('实际视频尺寸与设置不符')
        report.blocks.push({key,reverse,...block})
        samples[key] = [...(samples[key] || []),...block.rows]
        console.log(key,reverse?'B':'A',stats(block.rows))
      }
    }
  }
  for (const [key,rows] of Object.entries(samples)) report.summary[key] = stats(rows)
  console.table(report.summary)
  const path = join(output,'seek-'+Date.now()+'.json')
  writeFileSync(path,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log(path)
} finally {
  if (browser) await browser.close({silent:true}).catch(()=>{})
  if (server) { server.closeAllConnections(); server.close() }
  await sleep(500)
  if (dirname(dir)===base && basename(dir).startsWith('drawai-jump-bench-')) rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:300})
}
