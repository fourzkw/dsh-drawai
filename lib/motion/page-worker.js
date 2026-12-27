import { parentPort, workerData } from 'node:worker_threads'
import { captureMotionPage } from '../motion-capture.js'
import { scanPages } from './collect.js'

const { task, args, options } = workerData
const run = { capture: captureMotionPage, scan: scanPages }[task]
parentPort.postMessage(await run(...args, options))
