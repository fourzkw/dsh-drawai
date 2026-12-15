// Build a real canvas with its own handoff notes and a native timeline.
// Only ship assets referenced by these self-contained original studies.
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { createStudy } from './motion-study.mjs'
import { studies } from '../src/studio/study.js'
import { writeTimeline } from '../src/motion/project.js'
import { renderProject } from '../src/motion/render.js'

const examples = {
  bloom: {
    frame: 115, colors: ['#ecc483', '#153b40'],
    hint: '选择机芯片段，在属性面板切换「模型内置动作」。给动作进度打关键帧，可以控制花瓣展开的时刻。',
    cards: [
      [0, '含苞', 'BUD', '侧光勾勒金属轮廓'],
      [1.5, '启转', 'TURN', '表针与外层花瓣错开'],
      [2.6, '初绽', 'BLOOM', '相机逐渐转向正面'],
      [4.5, '花时', 'FLORA', '机芯露出，刻度归正'],
    ],
  },
  citrus: {
    frame: 78, colors: ['#ffcf68', '#183f36'],
    hint: '选择饮料罐编辑主光、材质或镜头关键帧。在底层画面改标题和气泡动画，试试它们与声音的关系。',
    cards: [
      [0, '开罐', 'POP', '亮色和罐身一起切入'],
      [1, '回旋', 'SPIN', '转动包装，露出标签'],
      [2, '起泡', 'FIZZ', '气泡与文字错峰上浮'],
      [4, '定格', 'ZEST', '最后一拍留给品名'],
    ],
  },
  echo: {
    frame: 39, colors: ['#c4a7ff', '#17152d'],
    hint: '选择第一段画面，展开「编辑动画段」，找到声纹并点「调整形状」。拖动手柄，预览轮廓的变化。',
    cards: [
      [0, '起音', 'ATTACK', '第一圈声纹亮起'],
      [1.6, '共振', 'RING', '色彩沿着弧线游走'],
      [3.25, '回声', 'ECHO', '高低音彼此交叠'],
      [5.5, '尾音', 'RELEASE', '留下最后一圈泛音'],
    ],
  },
  ridge: {
    frame: 94, colors: ['#c3ded0', '#263b46'],
    hint: '在属性面板编辑画面文字和可调的动画段。已切分的片段保留各自的素材位置，拖动播放头查看接缝。',
    cards: [
      [0, '暮色', 'DUSK', '先看天空与留白'],
      [1.3, '山影', 'RIDGE', '远山和近景分层'],
      [2.5, '游移', 'DRIFT', '慢动作跨过剪辑点'],
      [4.5, '余韵', 'FADE', '保留泛音与停顿'],
    ],
  },
}

export async function stageStudy(key, timeline, original) {
  const sample = studies.find((s) => s.key === key)
  const spec = examples[key]
  if (!sample || !spec || timeline.durationInFrames !== sample.seconds * timeline.fps ||
      timeline.fps !== 24 || timeline.width !== 1280 || timeline.height !== 720) throw Error('示例与实际工程参数不匹配 ' + key)
  const chapters = spec.cards.map(([time, title, latin, line]) =>
    [title, latin, line, spec.colors[0], time, spec.colors[1]])
  const { workspace, dir, assets } = await createStudy(chapters, {
    sampleId: sample.id, hint: spec.hint, prefix: key + '-workspace-', seconds: sample.seconds,
  })
  for (const cue of timeline.audio) {
    if (!/^[a-z0-9_-]+\.wav$/i.test(cue.file)) throw Error('未登记的示例音频')
    copyFileSync(join(original, 'assets', cue.file), join(assets, cue.file))
  }
  writeTimeline(dir, timeline)
  const result = await renderProject(dir, { backend: 'drawai', operation: 'still', frames: [spec.frame] }).promise
  copyFileSync(join(dir, '.out', 'qa', result.frames[0].filename), join(workspace, 'poster.png'))
  console.log('Study', JSON.stringify({ workspace, dir }))
}
