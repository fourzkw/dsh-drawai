// Bundled as worker source only. No CSSPlugin or browser-global ticker.
import { gsap } from 'gsap/gsap-core'
import { MotionPathPlugin } from 'gsap/MotionPathPlugin'
import { CustomEase } from 'gsap/CustomEase'
import { RoughEase, ExpoScaleEase, SlowMo } from 'gsap/EasePack'
gsap.registerPlugin({ ...MotionPathPlugin, headless: true })
for (const ease of [CustomEase, RoughEase, ExpoScaleEase, SlowMo]) ease.register(gsap)
gsap.ticker.remove(gsap.updateRoot)
gsap.ticker.sleep()
Object.assign(globalThis.__drawaiRuntime ||= {}, { gsap, MotionPathPlugin, CustomEase, RoughEase, ExpoScaleEase, SlowMo })
