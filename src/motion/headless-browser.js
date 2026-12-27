import { Worker } from 'node:worker_threads'
import { transferableAbortSignal } from 'node:util'

// 无头浏览器的启动参数。
//
// Remotion 用 chromeMode 决定无头模式（node_modules/@remotion/renderer/dist/open-browser.js:126-130）：
//   headless-shell（默认）→ --headless=old
//   chrome-for-testing    → --headless=new
// DrawAI 传的是本机 Edge / Chrome 的完整浏览器（不是 Remotion 自带的 headless-shell），
// 而 --headless=old 在部分 Windows 机器上会创建真实窗口对象：标题是 bundle 页面的
// 「Remotion Bundle」，渲染完/中止后还会残留在 Alt+Tab 切换器里，越攒越多。
// 所以只要用本机浏览器就显式走 --headless=new。
//
// 没有本机浏览器时不传 chromeMode：让 Remotion 下载 chrome-headless-shell——它本身就没有窗口，
// 而且比 Chrome for Testing 小得多（内网/无外网环境也更省）。
export const LOCAL_BROWSER_CHROME_MODE = 'chrome-for-testing'

// Windows 兼容层可能让 Edge 启动后把工作交给另一个进程。原进程立即退出，
// 截图还没写完，Remotion 也等不到握手（#78）。只改子进程的环境副本。
const isCompatLayer = (key) => key.toUpperCase() === '__COMPAT_LAYER'

export function browserLaunchEnv(base = process.env, platform = process.platform) {
  const env = { ...base }
  if (platform === 'win32') {
    for (const key of Object.keys(env)) if (isCompatLayer(key)) delete env[key]
  }
  return env
}

export function needsBrowserIsolation() {
  return process.platform === 'win32' && Object.keys(process.env).some(isCompatLayer)
}

// Remotion 的 openBrowser 固定使用 process.env。渲染已有独立进程，网页采集
// 则在宿主内运行。仅在兼容层存在时把采集放入独享环境的线程，避免并发改写宿主。
export async function runPageWorker(task, args, { signal, onProgress, ...options }) {
  // 仍由宿主共享运行时安装和进度回调，不向线程传递函数。
  const { ensureVideoRuntime } = await import('./video-runtime.js')
  const runtime = await ensureVideoRuntime({ signal, onProgress })
  signal?.throwIfAborted()
  const abort = signal && transferableAbortSignal(signal)
  const worker = new Worker(new URL('./page-worker.js', import.meta.url), {
    env: { ...browserLaunchEnv(), DRAWAI_VIDEO_RUNTIME_DIR: runtime }, execArgv: [],
    workerData: { task, args, options: { ...options, signal: abort } },
    transferList: abort ? [abort] : [],
  })
  return new Promise((resolve, reject) => {
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', (code) => reject(new Error('网页采集线程未返回结果，退出码 ' + code)))
  })
}

/** openBrowser 的参数：有本机浏览器时补上 chromeMode，其余键原样透传。 */
export function headlessBrowserOptions(browserExecutable, extra = {}) {
  return {
    ...extra,
    browserExecutable,
    ...(browserExecutable ? { chromeMode: LOCAL_BROWSER_CHROME_MODE } : {}),
  }
}
