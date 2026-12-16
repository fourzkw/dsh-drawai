// Use precompiled operations under the no-eval worker policy.
import 'pixi.js/unsafe-eval'
import 'pixi.js/filters'
import 'pixi.js/particle-container'
import 'pixi.js/text'
import * as PIXI from 'pixi.js'
Object.assign(globalThis.__drawaiRuntime ||= {}, { PIXI })
