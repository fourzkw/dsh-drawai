// Write a local Jianying draft from material references and frame-based tracks.
import { randomUUID } from 'node:crypto'
import { basename, dirname } from 'node:path'
import { keyframesForRange } from './keyframes.js'

const uuid = () => randomUUID().toUpperCase()
const micros = (seconds) => Math.round(seconds * 1_000_000)
const materialTypes = 'ai_translates audio_balances audio_effects audio_fades audio_track_indexes audios beats canvases chromas color_curves digital_humans drafts effects flowers green_screens handwrites hsl images log_color_wheels loudnesses manual_deformations masks material_animations material_colors multi_language_refs placeholders plugin_effects primary_color_wheels realtime_denoises shapes smart_crops smart_relights sound_channel_mappings speeds stickers tail_leaders text_templates texts time_marks transitions video_effects video_trackings videos vocal_beautifys vocal_separations'.split(' ')

function makeTransform(transform = {}, opacity = 1, media, canvas) {
  const { width, height } = canvas
  const { x = 0, y = 0, scale = 1, rotation = 0, fit = 'contain' } = transform
  const fitted = fit === 'cover' ? Math.max(width / media.width, height / media.height) : Math.min(width / media.width, height / media.height)
  const contained = Math.min(width / media.width, height / media.height)
  return {
    alpha: opacity,
    flip: { horizontal: false, vertical: false },
    rotation,
    scale: {
      x: scale * (fit === 'fill' ? width / media.width : fitted) / contained,
      y: scale * (fit === 'fill' ? height / media.height : fitted) / contained,
    },
    transform: { x: x * 2 / width, y: -y * 2 / height },
  }
}

function videoKeyframes(clip, timeline, visual) {
  if (!clip.keyframes?.length) return []
  const scale = clip.transform?.scale ?? 1
  const properties = {
    opacity: ['KFTypeAlpha', 1],
    'transform.x': ['KFTypePositionX', 2 / timeline.width],
    'transform.y': ['KFTypePositionY', -2 / timeline.height],
    'transform.scale': ['KFTypeScaleX', visual.scale.x / scale],
    'transform.rotation': ['KFTypeRotation', 1],
  }
  const groups = new Map()
  for (const key of keyframesForRange(clip.keyframes, 0, clip.durationFrames)) {
    const [type, factor] = properties[key.property] || []
    if (!type) continue
    if (!groups.has(type)) groups.set(type, [])
    groups.get(type).push({ id: uuid(), time_offset: micros(key.frame / timeline.fps), values: [key.value * factor],
      curveType: 'Line', left_control: { x: 0, y: 0 }, right_control: { x: 0, y: 0 } })
  }
  const scaleKeys = groups.get('KFTypeScaleX')
  if (scaleKeys) groups.set('KFTypeScaleY', scaleKeys.map((key) => ({
    ...key, id: uuid(), values: [key.values[0] * visual.scale.y / visual.scale.x],
  })))
  return [...groups].map(([property_type, keyframe_list]) => ({ id: uuid(), material_id: '', property_type, keyframe_list }))
}

function textMaterial(clip, id, canvas) {
  const { style } = clip
  const hex = /^#[0-9a-f]{6}$/i.test(style.color) ? style.color : '#ffffff'
  const color = hex.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255)
  // Jianying scales text with the canvas. Use a 720p reference for smaller
  // projects so default DrawAI captions stay readable without filling them.
  const size = Math.min(12, style.fontSize * 150 / Math.max(720, canvas.height))
  return {
    id, type: 'subtitle', name: clip.text, alignment: ['left', 'center', 'right'].indexOf(style.align),
    text_color: hex, text_alpha: 1, font_size: size,
    line_feed: 1, line_max_width: Math.min(0.86, style.maxWidth / canvas.width), force_apply_line_max_width: true, check_flag: 7,
    content: JSON.stringify({ text: clip.text, styles: [{ range: [0, clip.text.length], size, bold: style.fontWeight >= 600,
      fill: { content: { render_type: 'solid', solid: { alpha: 1, color } } } }] }),
  }
}

export function makeJianyingDraft({ timeline, tracks, folder, name }) {
  const fps = timeline.fps
  const duration = micros(timeline.durationInFrames / fps)
  const draftId = uuid()
  const timestamp = Date.now() * 1000
  const platform = { app_id: 3704, app_source: 'lv', os: 'windows' }
  const materials = Object.fromEntries(materialTypes.map((type) => [type, []]))
  const mediaIds = new Map()
  const rows = tracks.map((track, index) => {
    const renderIndex = { video: 0, audio: 0, text: 14000 }[track.kind] + index
    const segments = track.clips.map((clip) => {
      const from = micros(clip.startFrame / fps)
      const length = micros((clip.startFrame + clip.durationFrames) / fps) - from
      const sourceStart = micros(clip.sourceSeconds || 0)
      const text = track.kind === 'text'
      let materialId = text ? uuid() : mediaIds.get(clip.media.path)
      if (text) {
        materials.texts.push(textMaterial(clip, materialId, timeline))
      } else if (!materialId) {
        const media = clip.media
        materialId = uuid()
        mediaIds.set(media.path, materialId)
        if (track.kind === 'audio') {
          materials.audios.push({ id: materialId, type: 'extract_music', material_id: materialId, local_material_id: materialId,
            path: media.path, name: basename(media.path), duration: micros(media.seconds) })
        } else {
          materials.videos.push({ id: materialId, type: media.photo ? 'photo' : 'video', material_name: basename(media.path),
            path: media.path, width: media.width, height: media.height, duration: micros(media.seconds), has_audio: media.hasAudio,
            crop: { upper_left_x: 0, upper_left_y: 0, upper_right_x: 1, upper_right_y: 0,
              lower_left_x: 0, lower_left_y: 1, lower_right_x: 1, lower_right_y: 1 }, crop_ratio: 'free', crop_scale: 1 })
        }
      }
      const extras = []
      if (!text) {
        const speed = uuid()
        materials.speeds.push({ id: speed, type: 'speed', mode: 0, speed: clip.speed || 1, curve_speed: null })
        extras.push(speed)
      }
      if (clip.fadeIn || clip.fadeOut) {
        const fade = uuid()
        materials.audio_fades.push({ id: fade, type: 'audio_fade', fade_type: 0,
          fade_in_duration: micros(clip.fadeIn / fps), fade_out_duration: micros(clip.fadeOut / fps) })
        extras.push(fade)
      }
      const visual = track.kind === 'video'
        ? makeTransform(clip.transform, clip.opacity, clip.media, timeline)
        : text ? makeTransform({ y: timeline.height * (0.38 - Math.min(0.35, clip.style.bottom / Math.max(720, timeline.height))) },
          1, timeline, timeline) : null
      return {
        id: uuid(), material_id: materialId, target_timerange: { start: from, duration: length },
        source_timerange: text ? null : { start: sourceStart, duration: Math.round(length * (clip.speed || 1)) },
        render_timerange: { start: 0, duration: 0 }, extra_material_refs: extras, volume: clip.volume ?? 1,
        speed: clip.speed || 1, clip: visual, render_index: renderIndex, track_render_index: 0, track_attribute: 0,
        common_keyframes: track.kind === 'video' ? videoKeyframes(clip, timeline, visual) : [],
        keyframe_refs: [], visible: true,
        uniform_scale: { on: clip.transform?.fit !== 'fill', value: 1 },
      }
    })
    return { id: uuid(), name: track.name, type: track.kind, flag: 0, attribute: 0, is_default_name: false, segments }
  })
  // Jianying also uses the draft metadata to populate the local media bin.
  const created = Math.floor(timestamp / 1_000_000)
  const imported = [...materials.videos, ...materials.audios].map((media) => ({
    id: media.id, type: 0, metetype: media.type === 'extract_music' ? 'music' : media.type,
    file_Path: media.path, extra_info: basename(media.path), duration: media.duration,
    width: media.width ?? 0, height: media.height ?? 0, item_source: 1,
    create_time: created, import_time: created, import_time_ms: timestamp,
    ai_group_type: '', md5: '', roughcut_time_range: { start: -1, duration: -1 },
    sub_time_range: { start: -1, duration: -1 },
  }))
  return {
    content: {
      id: draftId, name, version: 360000, new_version: '110.0.0', fps, duration,
      create_time: timestamp, update_time: timestamp, platform, last_modified_platform: platform,
      canvas_config: { width: timeline.width, height: timeline.height, ratio: 'original' },
      config: { maintrack_adsorb: false, material_save_mode: 0 }, source: 'default',
      keyframes: { videos: [], audios: [], texts: [] }, keyframe_graph_list: [],
      render_index_track_mode_on: false, materials, tracks: rows,
    },
    meta: {
      draft_id: draftId, draft_name: name, draft_fold_path: folder, draft_root_path: dirname(folder),
      draft_cover: '', draft_is_invisible: false, draft_type: '',
      draft_materials: [0, 1, 2, 3, 6, 7, 8].map((type) => ({ type, value: type === 0 ? imported : [] })),
      draft_materials_copied_info: [],
      tm_draft_create: timestamp, tm_draft_modified: timestamp, tm_draft_removed: 0, tm_duration: duration,
    },
  }
}
