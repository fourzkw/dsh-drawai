// 只解析模块。不会链接依赖，也不会执行文件里的顶层代码。
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'

const failed = []
for (const file of workerData) {
  try {
    new vm.SourceTextModule(readFileSync(file, 'utf8'), { identifier: file })
  } catch {
    failed.push(file)
  }
}
parentPort.postMessage(failed)
