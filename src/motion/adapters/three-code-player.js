import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'
import { lensPass } from './three-focus.js'
Object.assign(globalThis.__drawaiRuntime ||= {}, { THREE, RoundedBoxGeometry, MeshSurfaceSampler, ImprovedNoise, lensPass })
