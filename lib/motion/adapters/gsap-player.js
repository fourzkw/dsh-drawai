// Bundled as worker source only. No CSSPlugin or browser-global ticker.
import { gsap } from 'gsap/gsap-core'
import { MotionPathPlugin } from 'gsap/MotionPathPlugin'
gsap.registerPlugin({ ...MotionPathPlugin, headless: true })
gsap.ticker.remove(gsap.updateRoot)
gsap.ticker.sleep()
globalThis.__drawaiRuntime = { gsap }
