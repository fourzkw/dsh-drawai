/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// Tool definitions are shared by all sessions on a host. Select one language
// when registering them, before the DSH SDK compiles the parameter schemas.
// Browser language changes must never rewrite a live agent's tool contract.
export function hostLocale(config, env = process.env) {
  const tag = String(config?.locale || env.DRAWAI_LOCALE || '').trim()
  return /^en(?:[-_]|$)/i.test(tag) ? 'en' : 'zh'
}

const canvasPath = 'Workspace path to the canvas. Defaults to the focused canvas.'
const revision = 'Use the last revision you read. If omitted, check against the revision at the start of this call.'
const sampling = {
  samples: 'Samples per frame, from 1 to 16. Defaults to 1.',
  shutter: 'Shutter fraction from 0 to 1. Defaults to 0.5.',
  sampleCaptions: 'Include captions in temporal sampling. Off by default.',
}

// Keys are tool names and parameter paths, not translated argument values.
// The Chinese tool definitions remain the single source for types and enums.
const english = {
  diagram_read: {
    description: 'Read .drawai or .drawio nodes, edges, layers, selection and revision. Pass revision as expectRevision to diagram_apply. Fields such as shape derive from the drawio style. Never write back a style with omitted image data. Read raw SVG in svg. Containers and children use absolute positions, so include the child IDs when moving a group. Layer order sets stacking order. Hidden layers remain readable.',
    parameters: {
      path: canvasPath,
      page: 'Zero-based page index. Defaults to the current page. In the result, pageIndex is the index and page gives the dimensions.',
      layer: 'Filter by layer ID or name. The result still lists all layers.',
      ids: 'Read only the specified nodes or edges.',
      checkLayout: 'Estimate visible text overflow and overlaps within the selected filters.',
      render: 'Request a screenshot of the open canvas without writing a file. Retry if look.status is pending. Stop on not-open or timeout.',
    },
    output: { projectId: 'Persistent canvas document ID. Each document has one video editing project.' },
  },
  diagram_apply: {
    description: 'Edit a canvas in order. First read the targets with diagram_read and pass path and expectRevision. Unlock layers only with permission. Use addNode with an optional batch alias (as). For custom shapes use shape "svg" and svg markup with a viewBox. For addEdge, use from/to nodes or free fromPoint/toPoint endpoints. Put only intermediate bends in points. Reconnect with setEdge. Returns created, changed and removed. See drawai-canvas for layers, duplication, ordering, highlighting and traceImage.',
    parameters: {
      path: 'Workspace path of the target canvas.',
      page: 'Edit this page only. Zero-based, defaults to the current page.',
      ops: 'An array such as [{"op":"addNode","label":"Start","x":30,"y":60}]. setStyle, setLabel, move and remove take id or ids.',
      layout: 'Use none for explicit coordinates. Other options are dagre-tb (default), dagre-lr and grid.',
      dryRun: 'Preview shape, layer and edge edits and return layoutCheck. Excludes media, exports and highlighting.',
      checkLayout: 'Flag text overflow and overlaps. Always checked for dryRun.',
      expectRevision: 'Pass the last revision read to guard against overwrites. On conflict, read again and recompute the edits.',
    },
  },
  diagram_export: {
    description: 'Export SVG or PNG without opening the canvas. The host approximates text wrapping and media cards. Check warnings and use diagram_read with render to inspect the actual view.',
    parameters: {
      path: canvasPath,
      page: 'Zero-based page index. Defaults to the current page.',
      format: 'Vector svg (default) or raster png.',
      scale: 'PNG scale factor. Defaults to 2.',
      out: 'Workspace output path relative to the canvas directory. Defaults to the canvas name with the new extension.',
      theme: 'light uses dark text on white (default), dark uses light text on a transparent background.',
      background: 'A #rrggbb color or transparent.',
      padding: 'Margin around the content in pixels. Defaults to 24.',
    },
  },
  shotcraft_search: {
    description: 'Find shot cards and motion styles by keyword or category. Returns demos and canvas node parameters. Add a shotcard with diagram_apply and import it as a reference for one shot.',
    parameters: {
      cardId: 'Card name. Lists all its styles.',
      styleKey: 'Pair with cardId to read the recipe and demo source.',
      limit: 'Results per page, from 1 to 30. Defaults to 12.',
    },
  },
  mg_style: {
    description: 'Find a style for the whole film with list or search. Use read for visual and narrative guidance, source for examples, frames for local references and install to install reference frames.',
    parameters: {
      slug: 'Style ID, such as 25-biography or 24-what-if.',
      query: 'Name, use case or visual feature in English or Chinese.',
      limit: 'Defaults to all styles for list and 8 for search.',
      files: 'Relative demo paths. Omit to list the files.',
      times: 'Times in seconds. Returns the nearest frames without duplicates. See timeBasis for the time origin.',
      count: 'Maximum number of images. Defaults to 8.',
      file: 'For install, verify and install a local .tar.gz or unpacked directory. Omit to download.',
    },
  },
  audio_asset: {
    description: 'Manage audio nodes on the canvas. Use search to find Freesound clips, get with an ID such as fs:12345, or import a workspace mp3/wav/m4a/aac/ogg/flac/webm (up to 32 MB and 10 minutes). Use inspect for provenance and analysis, configure for settings and motion_audio add with audioNodeId to place it on a track. Listen before assessing sound quality.',
    parameters: {
      targetId: 'Required only for legacy video node jobs.',
      settings: 'Set audioRole (sfx/bgm/voice), audioGainDb, audioLoop (string 0 or 1), audioTrimStart, audioTrimEnd (0 means to the end), audioAt, audioFadeIn and audioFadeOut. Times are in seconds.',
    },
  },
  motion_task: {
    description: 'Manage legacy video node jobs with list, status, focus, cancel or remove. For new edits use motion_project, motion_preview and motion_render.',
    parameters: {
      path: canvasPath,
      taskId: 'Video job ID.',
      nodeId: 'Without taskId, use the most recent job for this node.',
      includeSource: 'Include scene source code.',
    },
  },
  motion_project: {
    description: 'Each canvas shares one video project. Use create to create or update it, open for the overview and files, show for the editor, inspect for details, creative for creative settings and context for episode notes. Use analyze_reference for assets, feedback and evidence for frame reviews, import for a selection and import_* for files. The returned sourceId can serve as shotId. Edit the timeline with motion_edit. See its project and media help topics.',
    parameters: {
      content: 'In context, omit file to list files or set file to read one. To write PROJECT.md or components/name.js, supply content, baseRevision and baseDigest. STYLE.md is read-only.',
      baseDigest: 'Digest of the target file. Use missing to create a new file.',
      path: canvasPath,
      baseRevision: 'Revision used for this write. Read again after a conflict.',
      reveal: 'Show the editor after writing (default). Set false to stay in the background. The show action always opens it.',
      nodeIds: 'Node IDs on the current page. Static selections are flattened. For one image or video, prefer the original asset.',
      animationId: 'Animation ID within the package. Defaults to the initial or first animation.',
      file: 'Workspace path to a PNG/JPEG, MP4/WebM/MOV/MKV, self-contained Lottie, GLB or HTML file. For register_scene use scene-*.tsx in the project root. See motion_edit help on media for restrictions.',
      name: 'Asset display name.',
      referenceIds: 'Image source IDs the scene can use through assets[id].',
      evidenceId: 'Use proof.evidenceId from motion_preview for replay or feedback.',
      results: 'For feedback pass baseRevision and up to 4 entries {dimension,frame,status,detail,observed}. Only set observed to true after viewing the attachment. Use unrated when no image is available.',
      analysis: 'For analyze_reference, pass {frames?,area?,startFrame?,endFrame?}. Up to 9 source frames. Use normalized area coordinates.',
      sourceId: 'Registered ID for reference analysis. Identify a scene update by ID or file.',
      durationFrames: 'Scene duration on the timeline in frames. Initially defaults to 5 seconds.',
      spec: 'Update only the supplied fields in {width,height,fps,duration}. Dimensions in pixels and duration in seconds.',
      render: 'For create, save export defaults independently of the project spec. Set width and height together or fps separately. Use null to follow the project. 10-bit refers to output encoding. Later, use set_render_settings in motion_edit.',
      prompt: 'Objective or instructions for BRIEF.md.',
      theme: 'Color theme for theme.ts. See the project topic in motion_edit help for names.',
      themeTokens: 'Custom #RRGGBB palette {page,text,muted,accent,surface,field,border}. Overrides theme.',
      creative: 'For create or creative, supply direction, avoid, mode, fidelity, clips or brief as needed. Set requirements, required rules and lock only when explicitly requested. Unlock in the editor. See motion_edit help on project.',
      capabilities: 'Current capabilities and trial observations. Not persisted.',
      clipId: 'Read preferences and suggestions for this clip.',
      style: 'Whole-film style slug from mg_style, such as 25-biography or 24-what-if.',
    },
  },
  motion_edit: {
    description: 'Read IDs and revision with get or page through results with query. Use a frameRef copied from the editor to inspect a frame or edit one keyframe. Use apply for an ordered batch, dryRun to preview, undo/redo to revert or restore edits, history for transactions and validate for checks. Use assist for layout, assignment to claim work and propose for one shot candidate. Use help for parameters and examples without a project.',
    parameters: {
      assignmentId: 'Job ID from assignments, used to claim and submit work.',
      taskAction: 'Claim, renew or return an assignment. Claims last 30 minutes.',
      claimId: 'Claim issued to this connection.',
      path: canvasPath,
      assist: 'Try editable commands for {title,subtitle,assetId,cueId} or {totalFrames,sections} without changing the original. See the assist help topic.',
      requestId: 'Unique ID for assignment or propose. Reuse on retries. Limit to 96 letters, digits, hyphens or underscores.',
      baseRevision: 'Pass the latest revision for apply, undo, redo or propose. Optional with frameRef. If supplied, it must match the copied revision.',
      frameRef: 'Frame reference copied from the editor, as an object or JSON string. Query clips by default, or select keyframes, elements, subtitles, audio, assets or tracks. With apply, supply keyframe. Omit operations, ids and range. Copy again if stale.',
      keyframe: 'Use with apply and frameRef to set one keyframe, e.g. {property:"opacity",value:0.8}. Targets the selected element if elementId is present, otherwise the clip.',
      'query.file': 'Read lines of source, module.name or pass.name.',
      query: 'Page by select, ids and timeline frame range [startFrame,endFrame). The limit defaults to 50, up to 200. Continue with nextCursor.',
      select: 'Query type or help topic. Topics include overview, project, assist, timeline, frameRef, code, graphics, animation, media, sequence and editing.',
      range: 'Shorthand for query.range {startFrame,endFrame}.',
      ids: 'Shorthand for query.ids.',
      operations: 'Up to 200 edits such as [{"op":"update_clip","clipId":"c1","patch":{"opacity":0.8}}]. Keyframes are clip-relative. Code scenes are test-rendered before saving. Use {"op":"set_render_settings","patch":{"fps":60}} to change export defaults.',
      codeRepairs: 'Up to two {sourceId,file,source} entries for the corresponding trial render errors only.',
      dryRun: 'Check edits and return a summary without saving.',
      description: 'Transaction note to store in history.',
      transactionId: 'By default, undo or redo the most recent transaction for the current revision.',
      includeTimeline: 'Include the entire timeline with get.',
    },
  },
  motion_spec: {
    description: 'Optional storyboard, style and narration notes on the canvas. Use scaffold to generate diagram_apply operations. Use read or validate to check text blocks. The timeline determines the edit.',
    parameters: {
      path: canvasPath,
      nodeId: 'Optional text block anchor.',
      storyboard: 'A Markdown table or an array of {intent,onScreen,copy,card,durationFrames}.',
      style: 'Text or {palette,fonts,materials}.',
      narration: 'One sentence per line in sections headed ## shot-N.',
      spec: '{width,height,fps,duration}. Defaults to 1280×720, 30 fps and 5 seconds.',
    },
  },
  motion_setup: {
    description: 'Use status to check Remotion and FFmpeg without making changes. Use prepare to download missing components (about 260 MB and 110 MB on first use). Installation can be canceled and does not edit the project.',
  },
  motion_preview: {
    description: 'Preview a contact sheet without changing the timeline. Supply baseRevision and operations to try edits and compare them with the original. Regular previews support 1:1 crops. See motion_edit help on project for saving evidence.',
    parameters: {
      backend: 'auto prefers DrawAI and falls back to Remotion. When omitted, use the installed standard engine if available, otherwise auto.',
      ...sampling,
      sampling: 'auto covers multiple tracks and transitions, main samples the first six main-track clips and timeline covers the whole film.',
      frames: 'Up to 9 absolute timeline frame numbers. Omit to use sampling.',
      clipId: 'Restrict review to a root clip. Selected frames must cover it.',
      trial: 'Optional trial round {id,limit?,maxMs?}. Reuse id for the round. Defaults to 3 attempts within 180000 ms.',
      capabilities: 'Capability observations. Keep modelVersion consistent with the creative query if known.',
      review: 'Label frame numbers and flag empty areas and still frames.',
      baseRevision: 'For a trial, use the revision returned by motion_edit get.',
      operations: 'Same as motion_edit apply. The draft is not saved.',
      compare: 'Compare the original and draft side by side. Requires operations. Up to 4 pairs.',
      cols: 'Columns in the contact sheet, from 1 to 4. Automatic by default.',
      crop: 'Full-resolution region {x,y,w,h} or {cx,cy,w,h} in pixels.',
    },
  },
  motion_render: {
    description: 'Use start to render MP4 and return a jobId. Set range for a sample or omit it for a full render and delivery checks. Each render is saved separately in the project. Use status for progress, list for history and cancel to stop.',
    parameters: {
      backend: 'auto tries DrawAI, direct FFmpeg editing, then Remotion. An unsupported explicit choice prompts a fallback.',
      frames: 'Render only these frames.',
      review: 'Include a saved contact sheet with status.',
      ...sampling,
      reuseFrames: 'Reuse identical lossless frames by default. Set false to recompute.',
      scale: 'Set 2 for double-resolution rendering followed by downsampling. Extracted frames are unaffected.',
      render: 'Override defaults for this start only. Set width and height together or fps separately. Use null to follow the project. 10-bit refers to output encoding. Top-level scale, samples, shutter and sampleCaptions take priority.',
      range: 'Sample frame range [from,to], inclusive.',
    },
  },
  motion_qa: {
    description: 'Run checks without editing the timeline. Use audit for the project, assets and existing frame reviews, inspect for video and audio analysis and report to read the last result. Locate issues by ID and frame range. Black frames, pauses and possible text overlaps are advisory.',
    parameters: {
      file: 'Defaults to the current full render. Other files are comparisons and do not replace the report. Use an absolute workspace path or a project-relative path.',
      freezeSeconds: 'Threshold for still-frame warnings in seconds. Defaults to 1.2.',
    },
  },
  motion_export: {
    description: 'Use run to export a multitrack Jianying draft or a materials package. Track draft progress with motion_render status. The package splits the film into silent shots, audio and captions. Use list for past exports.',
    parameters: {
      format: 'Defaults to materials.',
      name: 'Export name.',
      draft: 'Include an experimental draft with the materials package.',
      subtitles: 'Array of {startFrame,endFrame,text}. Defaults to timeline captions.',
      file: 'Reference MP4. Defaults to the current full render.',
    },
  },
  motion_assets: {
    description: 'Manage assets in the current project. Use list for imports, library to search built-in assets and use to import a selection. Use capture for local material, fetch for images, page for screenshots, collect or gather for site assets, crop for cropping and palette for colors.',
    parameters: {
      action: 'Choose the operation. To add audio to a track, use motion_audio add.',
      path: canvasPath,
      file: 'Image path relative to the canvas directory, within the workspace.',
      sourceNodeId: 'Bitmap node ID. Supply this or file, not both.',
      name: 'Output filename without extension.',
      caption: 'Asset description to store in the manifest.',
      assetId: 'For use, provide the asset ID from library.',
      query: 'For library, search by filename or category.',
      category: 'Category such as paper, piano, audio, image or style-reference.',
      h: 'Crop coordinates and dimensions are in pixels.',
      html: 'For page, capture HTML source directly.',
      url: 'For gather provide a homepage, for collect a page and for fetch a direct image link. Use HTTP(S). The page action also accepts file URLs.',
      urls: 'For gather, specify up to 6 pages.',
      brand: 'For gather, supply a brand name or domain for additional logo sources.',
      pages: 'Pages to gather. Defaults to 4, up to 6.',
      limit: 'Download count. Defaults to 12 for gather and 8 for collect.',
      minWidth: 'Minimum candidate image width in pixels. Defaults to 240.',
      dryRun: 'For gather or collect, list candidates only.',
      width: 'Viewport width for page. Defaults to 1440.',
      height: 'Viewport height for page. Defaults to 900.',
      scale: 'Pixel ratio for page. Defaults to 2.',
      wait: 'Wait time for page in milliseconds. Defaults to 1200.',
    },
  },
  motion_sfx: {
    description: 'Use search to find sound effects on Freesound, get to download MP3 previews into assets/sfx and measure peaks, or list to view local effects. Place them on tracks with motion_audio add.',
    parameters: {
      query: 'English phrase such as paper whoosh.',
      minDuration: 'Minimum duration in seconds for search. Defaults to 0.',
      maxDuration: 'Maximum duration in seconds for search.',
      limit: 'Maximum number of search results. Defaults to 8.',
      ids: 'Sound effect IDs such as ["fs:12345"].',
    },
  },
  motion_audio: {
    description: 'Use list for audio tracks, add to insert a cue and remove with cueId to delete one. Use analyze to measure beats, accents and peak delay. Use apply to save beats.json and optionally snap cuts or a cue to beats. Empty bpm means no steady beat was detected.',
    parameters: {
      file: 'Absolute path, path relative to the canvas or a filename under project assets.',
      audioNodeId: 'Canvas audio node ID. Supply this or file, not both.',
      at: 'Start time in seconds. Defaults to 0.',
      duration: 'Playback duration in seconds. Defaults to the entire asset.',
      role: 'Track role for add. Defaults to sfx.',
      gainDb: 'Gain in dB. Defaults to -10 for bgm.',
      fadeIn: 'Fade-in duration in seconds for add.',
      fadeOut: 'Fade-out duration in seconds for add.',
      loop: 'Loop the added audio.',
      duck: 'Lower the volume during narration. Enabled by default for bgm.',
      cueId: 'For apply, specify which audio cue to snap.',
      snap: 'Allow apply to adjust the timeline. Enabled by default.',
      tolerance: 'Snapping tolerance in frames. Defaults to 4.',
      baseRevision: revision,
    },
  },
  motion_sync: {
    description: 'Use bind to replace music bindings for cuts, actions and sound effects, list to inspect them or clear to unbind while keeping the schedule. Choose non-looping music with musicCueId. Set id, type, shotId and either zero-based beat or at in source seconds. An action name maps to a scene-local frame in anchors.<name>. To verify actions provide visual.metric and roi. For sfx, peakSeconds is the source peak time.',
    parameters: {
      outputOffsetSeconds: 'Measured output audio delay in seconds. Defaults to 0.',
      toleranceFrames: 'Allowed drift in frames. Defaults to 2, up to 3.',
      baseRevision: revision,
    },
  },
  motion_audio_verify: {
    description: 'Check music, sound effects and actions in the final render against motion_sync anchors. Excess drift is marked fail and insufficient evidence is marked unverified. Read .out/qa/sync/report.json for details.',
  },
  motion_voice: {
    description: 'Organize narration and captions under ## shot-N headings, one sentence per line. Use list for voices, plan to estimate timing, say to synthesize with edge-tts (SAPI fallback) and schedule by actual duration, or align to use an existing recording. Unchanged sentences reuse cached audio.',
    parameters: {
      script: 'Text beginning with # or a file path. Defaults to voice.script.md in the project.',
      voice: 'Defaults to zh-CN-XiaoxiaoNeural.',
      rate: 'Speech rate. Defaults to +0%. Use +8% for faster speech.',
      pitch: 'Pitch offset. Defaults to +0Hz.',
      cps: 'Estimated characters per second. Defaults to 4.8 for Chinese.',
      fit: 'grow only extends (default), exact tightens timing and none preserves duration.',
      gainDb: 'Narration gain in dB. Defaults to 0.',
      force: 'Ignore the cache and synthesize again.',
      baseRevision: revision,
    },
  },
}

function describeFields(fields, translations, prefix = '') {
  return Object.fromEntries(Object.entries(fields).map(([name, schema]) => {
    const path = prefix + name
    const description = translations[path]
    const field = { ...schema }
    if (typeof description === 'string') field.description = description
    if (schema.properties) field.properties = describeFields(schema.properties, translations, path + '.')
    return [name, field]
  }))
}

export function localizeTool(definition, locale) {
  const copy = locale === 'en' && english[definition.name]
  if (!copy) return definition
  const localized = { ...definition, description: copy.description }
  if (copy.parameters) localized.parameters = describeFields(definition.parameters, copy.parameters)
  if (copy.output) {
    const { output } = definition
    const properties = describeFields(output.schema.properties, copy.output)
    localized.output = { ...output, schema: { ...output.schema, properties } }
  }
  return localized
}
