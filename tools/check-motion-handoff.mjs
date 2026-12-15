// Linked edits have to replay as one reversible change without touching sources.
import assert from 'node:assert/strict'
import { normalizeTimeline, trimProjectTail, keyframeValueAt } from '../src/motion/timeline-ops.js'
import { applyTimelineCommands, withSoundShift } from '../src/motion/commands.js'

const keys = [
  { frame: 6, value: 0, property: 'opacity', easing: 'easeInOut' },
  { frame: 53, value: 1, property: 'opacity' },
]
const clip = { id:'hero', shotId:'product', durationFrames:60, startFrame:0, keyframes:keys }
const initial = normalizeTimeline({
  width:960,height:540,fps:30,durationInFrames:60,
  shots:[{ id:'product', name:'Product', file:'shot.tsx', recipeId:'scene', sourceDurationFrames:60 }],
  tracks:[{id:'main',kind:'video',role:'main',clips:[clip]},
    {id:'top',kind:'video',role:'overlay',clips:[{...clip,id:'title',startFrame:12,durationFrames:48,keyframes:[]}]}],
  audio:[
    {id:'click',role:'sfx',file:'click.wav',from:6,durationInFrames:6,fadeOut:2},
    {id:'score',role:'bgm',file:'score.wav',from:0,durationInFrames:60,fadeIn:2,fadeOut:51,trimStart:2},
  ],
  subtitles:[{id:'caption',text:'AIR 01',startFrame:20,endFrame:58,
    words:[{text:'AIR',offsetFrames:1,durationFrames:15},{text:'01',offsetFrames:16,durationFrames:16}]}],
  scenes:[{id:'second',startFrame:10,endFrame:60}],
  placeholders:[{id:'slot',name:'credit',startFrame:12,endFrame:60}],
})
const snapshot = structuredClone(initial)
const shift={op:'shift_keyframes',clipId:'hero',points:[{frame:6,property:'opacity'}],deltaFrames:6}
const linked = (cmd={}, t=initial, id='click') => withSoundShift(t,{...shift,...cmd},id)
const apply = (t,...commands) => applyTimelineCommands(t,commands).timeline
const aliases = {op:'set_keyframes',clipId:'hero',keyframes:[
  {frame:4,property:'transform.translateX',value:11},{frame:6,property:'transform.translateY',value:13},
]}
const translated=apply(initial,aliases)
assert.deepEqual(translated.tracks[0].clips[0].keyframes.map(v=>v.property),['transform.x','transform.y'])
assert.equal(aliases.keyframes[0].property,'transform.translateX')
assert.equal(apply(translated,{...shift,points:[{frame:6,property:'transform.translateY'}]}).tracks[0].clips[0].keyframes[1].frame,12)
assert.throws(()=>apply(initial,{...aliases,keyframes:[...aliases.keyframes,{frame:4,property:'transform.x',value:-4}]}),/重复/)
assert.throws(()=>apply(initial,{...aliases,keyframes:[{frame:4,property:'transform.translateX',value:'4%'}]}),/数字/)
const modified=apply(initial,...linked())
assert.equal(modified.tracks[0].clips[0].keyframes[0].frame,12)
assert.deepEqual(modified.tracks[0].clips[0].keyframes[1],initial.tracks[0].clips[0].keyframes[1])
assert.equal(modified.audio.find(v=>v.id==='click').from,12)
assert.equal(modified.audio.find(v=>v.id==='click').durationInFrames,6)
assert.deepEqual(modified.audio.find(v=>v.id==='score'),initial.audio[1])
for (const deltaFrames of [-7,49]) assert.throws(()=>linked({deltaFrames}),/截断/)
assert.throws(()=>linked({copy:true}),/平移/)
for(const cue of ['score','missing']) assert.throws(()=>linked({},initial,cue),/音效/)
assert.throws(()=>linked({},{...initial,sync:{anchors:[{frame:6,sfx:[{cueId:'click'}]}]}}),/绑定/)
assert.throws(()=>linked({},{...initial,subtitles:[{audioCueId:'click'}]}),/字幕/)
assert.throws(()=>apply(initial,...linked({deltaFrames:47})))
const trim={op:'set_project_spec',spec:{duration:1},trimTail:true}
const shorter=apply(initial,trim)
const {timeline,changes}=trimProjectTail(initial,30)
assert.deepEqual(shorter,timeline)
assert.deepEqual(changes,{clips:['hero','title'],audio:['score'],subtitles:['caption'],scenes:['second'],placeholders:['slot']})
assert.equal(shorter.durationInFrames,30)
assert.deepEqual(shorter.tracks.map(t=>t.clips[0].durationFrames),[30,18])
for(let frame=0;frame<30;frame++){
  const at = t => keyframeValueAt(t.tracks[0].clips[0].keyframes,'opacity',frame)
  assert.ok(Math.abs(at(initial)-at(shorter))<.00001,frame+': '+at(initial)+' vs '+at(shorter))
}
// Legacy shot timing mirrors the main clip. The underlying source duration is unchanged.
assert.deepEqual(shorter.shots,[{ ...initial.shots[0], durationFrames:30 }])
assert.deepEqual(shorter.audio[0],initial.audio[0])
assert.deepEqual(shorter.audio[1],{...initial.audio[1],durationInFrames:30,fadeOut:30})
assert.deepEqual(shorter.subtitles[0].words,[{text:'AIR',offsetFrames:1,durationFrames:9}])
for(const k of ['subtitles','scenes','placeholders']) assert.equal(shorter[k][0].endFrame,30)
assert.throws(()=>apply(initial,{...trim,trimTail:false}))
assert.throws(()=>apply(initial,{...trim,spec:{duration:1,fps:60}}),/仅设置/)
assert.throws(()=>apply(initial,{...trim,trimTail:'yes'}),/布尔/)
const locked=structuredClone(initial)
locked.tracks[1].locked=true
assert.throws(()=>apply(locked,trim),/锁/)
for(const end of [-1,0,12,13,60,61]) assert.throws(()=>trimProjectTail(initial,end))
assert.throws(()=>apply({...initial,sync:{resolved:[{frame:30}]}},trim),/卡点/)
assert.throws(()=>trimProjectTail({...initial,audio:[{...initial.audio[0],durationInFrames:30}],
  sync:{anchors:[{frame:6,sfx:[{cueId:'click'}]}]}},30),/绑定/)
assert.deepEqual(initial,snapshot)
console.log('PASS linked keyframe/sound + five tail types, easing fidelity, locks, anchors, collisions and atomic rejection')
if(!process.argv.includes('--unit')) await import('./creative-works/handoff.mjs')
