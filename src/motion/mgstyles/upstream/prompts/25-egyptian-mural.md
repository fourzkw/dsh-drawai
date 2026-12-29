# 古埃及墓室壁画 / Egyptian Tomb Mural

**风格配方卡** · 整片风格（MG Style）增量投稿 · 10s / 1920×1080 / 24fps 规格可调。

> 这份提示词定义的是 **「古埃及墓室壁画 / Egyptian Tomb Mural」这一种风格**，不绑定任何具体故事。
> `demos/25-egyptian-mural/` 里的《称心审判》只是用该风格制作的一支示例片（demo），不是风格库内容；`25-egyptian-mural` 是上游工具链沿用的示例目录编号，不是官方风格序号。

## 怎么用

1. 新建一个空文件夹，在里面打开一个能写代码、能执行命令的 AI 助手（例如 Claude Code）。本机需要能跑网页渲染（Node + Chrome）和 ffmpeg。
2. 把下面「提示词」整段复制进去发送。
3. 想换成自己的内容：只改 `Creative seed (optional)` 里的主题、人物、场景、文案和配色；不要删 `Style grammar` 与 `Signature features`，它们才是这种风格被一眼认出来的依据。
4. 想再提高：成片出来后，另开一个 AI 用 [rubric.md](../rubric.md) 评审，把评审意见贴回给制作的 AI 再改一轮。

## 提示词

```text
You are the director, motion designer, engineer and sound designer of ONE 10-second motion-design film.
The goal is the most classic, yet most stunning form of this style — award-shortlist / high-end commercial quality. A clean,
template-looking result is a fail. Benchmarks: Buck, ManvsMachine, Ordinary Folk, Giant Ant, Territory Studio, Apple keynote
motion, Pentagram motion identities, top Behance/Motionographer features, top 抖音/B站 designer accounts.

# Style
古埃及墓室壁画 / Egyptian Tomb Mural — New Kingdom Theban tomb-wall and Book-of-the-Dead papyrus painting as a living mural:
flat mineral pigments on warm ochre plaster, fine red-brown linework, composite frontal/profile anatomy, glyph registers that hold the
composition, and continuous horizontal storytelling across a whole wall. Reference level: wall paintings of Nebamun, Menna, Nakht and
Seti I, and the Papyrus of Hunefer (c. 1300 BCE) — NOT a childlike cartoon imitation, NOT modern "Egyptian-themed" clip art, NOT a
tilted-camera theme-park graphic.

# Output (fixed)
- 1920×1080, 24 fps, exactly 10.000 s (240 frames), H.264 MP4 with stereo AAC audio (48 kHz), mastered to −14 LUFS integrated,
  true peak ≤ −1 dBTP. Final file: video.mp4.

# Suggested technical route
Deterministic SVG rig + DOM/JS animation: generate every figure, animal, glyph, shrine, ornament and texture as pure SVG paths and inline
text (flat fills, no gradients/glows/shadows on figures; texture only as static alpha/noise overlays); one page exposes
window.renderAt(t), captured frame-by-frame with a headless browser and encoded with ffmpeg. Sound is procedural (numpy-only) and reads
the same cues.json. (You may choose a better route if it clearly raises quality; say why.)

# Creative seed (optional — replace freely; NOT part of the style definition)
默认示例只演示语法：新王国《亡灵书》的“称心审判”/ Weighing of the Heart。可换成任何题材（神庙节庆、尼罗河宴飨、王室婚礼等），只要保留下面的 Style grammar。
默认示例（10s / 120 BPM / 24fps / cues.json 共表）：
- 0.00–1.75  像书吏写经一样逐格显形：赭黄灰泥墙满幅，地面线展开，圣书字纵栏逐格亮，顶部 16 位评审神列席，带翼日轮按
  held poses（0.5 / 0.625 / 0.75 / 0.875 / 1.0s）展开；主角（白衣亡者）牵着引导神（胡狼头阿努比斯）从左侧 -58px 走入（0.72–1.50s，2 个步态周期）。
- 1.75–2.50  心脏 2.00s 离体，4 个 0.125s held poses 沿二次贝塞尔弧线飞向天平左盘；scale 1.10→1.24→1.34→1.26，rot 0→−22→−8→12°；
  点状红赭尾迹 + 金线光环跟随；主角抬手改为放平并前倾；引导神迎前半步。
- 2.50–4.00  天平横梁以 −6.4°·exp(−dt/0.58)·sin(2π·1.15·dt) 阻尼回摆，双盘随梁同步升降；4.00s 心与玛阿特羽齐平，纯矢量放射细线、
  圆环 r18→60、星点散开；阿米特在 2.50 / 4.00s 各张颌扑咬一次，均落空。
- 4.00–7.50  平衡后主角重新抬手；4.42–5.78s 主角与引导神再次牵手向右走（+56/+60px，各 2 个完整周期），摄影机 cx 706→772 跟拍；
  书记官托特从 1.125s 起每 0.25s 盖 1 枚墨印（共 20 枚，新印 scale 1.34→1.10→1）；隼首荷鲁斯 5.42–6.15s 小步 +12px 后抬臂过冲
  0→−11°→回稳 −5°；护神伊西斯向奥西里斯小步 −14px 并躬身；6.40s 摄影机摇到神龛。
- 7.50–10.00 摄影机拉回全景。片尾不用牌匾：动画带落为画在最下方的一栏通栏题记（x30 y800 w1540 h100，平涂 #cfa96f + 上下赤陶细线 +
  圣书字式色块条 + 两侧竖色柱）；两枚平涂圆章（r30.5，左荷鲁斯之眼、右玛阿特羽，纸色素底 #e9d7b0、赤陶/金赭细环）落位；kicker、碑铭宋体题名四字
  （Noto Serif SC 700）、Cormorant Garamond 拉丁副题错峰落定；9.625s 眼睛 scaleY [1,.12,.12,1] 眨一次；最后 0.375s 静止。
可在默认故事之外选择其他题材，但要保留读墙—象形动作—器物物理—题记收束的节拍结构。
- Sound example: small New Kingdom chamber ensemble heard through a wall — oud-like plucks in D Hijaz, breathy ney-like flute, frame drum
  doum/tek, soft riq, bronze bells, low D/A drone; lock accents and title character thumps to cues.json; blink tick at 9.625s.

# Style grammar
1. **Wall is the canvas.** One continuous full-bleed plaster wall, no modern border/frame/UI, no perspective depth or drop shadows. The
   picture is ordered in registers: a top frieze/assessor row, dense glyph columns, a ground line all figures stand on, and a bottom
   inscription band for closure. Negative space is active wall; characters and shrines are composed on the same baseline.
2. **Flat mineral pigment, one stroke per form.** All fills are single mineral colours; no gradients, radial glows, 3D shading, cool white
   highlights or soft shadows. The only "light" is pure vector line art: thin gold rays, rings, star points. Material feel comes only
   from static plaster/linen grain overlays (feTurbulence + soft-light), never from per-frame noise or blur.
3. **Fine red-brown contour.** Use #6B3A2A at 0.8–3.2px on a 1600-wide world instead of fat uniform black marker outlines; eye line double
   width, interior folds thinner; small colour accents from faience blue/green and ochre only.
4. **Composite view.** Head, legs and feet in strict profile; shoulders and chest frontal; frontal almond eye with long kohl tail on a
   profile face; slender elongated proportions; flat elongated hands/feet; this is the make-or-break authenticity rule.
5. **Glyphs are texture and architecture.** Hand-drawn plausible hieroglyph signs (reed, wedjat, ankh, scarab, water zigzag, sun, birds,
   seated god, basket, loaf, arm, legs, owl, djed, feather…) in vertical columns, 8–15 signs each, 20–28px high, with thin red/blue rules and
   occasional cartouche ovals. Signs are decorative self-drawn paths, not typeset text; do not use emoji or modern icon sets.
6. **Zeal of movement on a 3-frame grid.** At 24 fps, assembly, glyph reveal, wing held poses, heart flight, stamp strikes and inscription
   beats land on `frame % 3 == 0` (0.125 s) with easeOutCubic; no linear slides. Scene changes are carried by actors, objects and camera —
   **zero wipes, flashes, black frames, masks or cross-dissolves**.
7. **Continuous camera.** 14 eased `[t,cx,cy,z]` keys in `cues.camera.keys` (easeInOutCubic between keys) push in, truck left, track right
   with walkers, push to a shrine and pull back to the wide wall; scale range ≈1.0–1.095. Pre-extend the plaster/grain stage by ≥160px
   around the world so no edge ever shows. Camera transform applies to both world and FX layers.
8. **Hand-in-hand gait rig.** Root actor pivots at the feet; walking = horizontal dx + vertical bob·|sin phase| + whole-body lean·sin(πu)
   + two leg groups counter-rotating at the hips + foot groups counter-rotating by footKeep so soles stay roughly flat. Shared phase and
   window for two linked walkers; forearms locked during hand-holding; start/end on legs-together phase with integer cycles (reference:
   hip 15°/9.5°, bob 2.4–2.6px, footKeep .78/.75, 2 cycles in 0.78 s and 1.36 s). Small supporting steps use scaled-down hip/bob values.
9. **Object-physics signatures that are reusable.** Held-pose quadratic-Bézier heart/weight flight with dotted trail; damped-sine balance
   beam driving both pans via cos/sin around a pivot; radial hairline ring + star points on balance; stamps growing 1.34→1.10→1 on a board;
   jaw snaps on threes with body lunge; winged sun held-pose unfold + gentle sinusoidal breathing; blink via scaleY [1,.12,.12,1].
10. **Inscription register closure (NO modern plaque).** End on a full-width flat painted title band belonging to the wall: ochre ground
    #cfa96f, top/bottom terracotta hairlines (#8e3f2d), rows of small 20px Egyptian block colour chips (#254f63/#a34830/#cf9e4a/#e6d2a6/#496b58),
    vertical side stripes, two flat round medallions (r30.5 #e9d7b0 with #7f3929 rim and #c99a4b inner ring), terracotta diamond dividers
    at x608/992, kicker, main title and Latin subtitle. No rounded rectangle badge, no navy glossy plate, no drop shadow, no metallic bevel,
    no outline-stroke title, no spring bounce. Band unfolds from centre scale(0.86,1)→1 over 12 frames; medallions settle 5 frames;
    characters land one per 0.125 s (scale 1.10→1, rot −1.4°→0, 5 frames).
11. **Typography.** Main title: Noto Serif SC 700 (SIL OFL 1.1, bundled) in mineral blue #1F4658 on the inscription band (flat lapidary serif for the Chinese translated title; not Egyptian script, no brush-calligraphy styling, no stroke, fallback Noto Serif SC); notes/kicker: Noto Serif SC 500/600, 15px kicker in #4a2b1c; Latin: Cormorant
    Garamond 600, 13px, letter-spacing 8.5→3.2 settling to 3.2; Chinese display/caption weights 500–700. Preload via document.fonts.load()
    before exposing renderAt. Do not use system default fonts.
12. **Colour & texture.** Base wall plaster #D9C290; terracotta #B55B38; gold ochre #D5A146; Egyptian blue #27546F; frit green #2E7064;
    hematite red #8F3E2D; white linen #EFE3C8; lampblack #221A13; sacred green #3C7A55. Add a static fine plaster/linen grain layer
    (CSS opacity ≈.16, soft-light, blur ≤.35px, background fixed, expands with stage) — tactile but must not muddy thin lines. No cracks,
    chips, borders or vignette unless the chosen reference asks for damage.

# Signature features (judge against these)
矿物色平涂无渐变 · 红褐细线精描 · 共线侧身/正面律 · 圣书字纵栏与神祇列席 · 整幅墙面调度 · 静态灰泥/亚麻颗粒 · 一镜到底连续摄影机 ·
零遮罩转场 · 牵手同频步态 · 整身+关节 rig · 象形字/盖印 3 帧一拍 · 墙体平涂题记带 + 碑铭宋体题名 + 圣眼眨动收尾。

# How to work
1. Treatment. One clear idea: a hook in the first 0.5s (never open on >0.3s of empty wall), escalation, one unmistakable hero moment at
   ~60–75% of runtime, a composed end frame held ~0.375–0.5s with living micro-motion. Map every signature feature to a moment. Keep one
   cues.json (beats/hits) shared by picture and sound.
2. Key frames before motion. Build the look; render stills at 6–10 key times (including one with a walker mid-stride and the title hold)
   and actually look at them. Each still should be poster-worthy: composition, hierarchy, negative space, proper CJK punctuation, ~5% safe margins.
3. Motion. Preview low-res, step through fastest moves frame by frame: spacing, easing, arcs, anticipation and follow-through, no dead spans.
4. Sound. Write genre-correct music and sound design locked to cues; check hits land on audio onsets; master to spec.
5. Final. Render full resolution; check exactly 10.00s, resolution, fps, audio loudness/peak, no black frames, no tofu/fallback fonts, no
   clipped elements, no shimmer on thin lines. Fix and repeat.
6. Write an honest self-critique: strongest, weakest, what you would change with more time.

# Rules
- Deterministic rendering: every frame is a pure function of time t; seeded randomness only; closed-form physics; no real-time clocks or
  state-triggered CSS transitions. Page must support `?t=<seconds>` freeze and `renderAt(t)`.
- Assets: only CC0/public domain/OFL/Apache/free-for-commercial-use. Record sources & licences in CREDITS.md. No real brand marks; invented names.
- On-screen text must be correct natural Chinese with proper CJK punctuation; no typos.
- Historical authenticity: composite view, canonical crowns/collars/kilt, apotropaic registers; if using deity iconography, keep the
  iconographic attributes correct (Anubis jackal head, Thoth ibis + crescent, Horus falcon + solar disk, Osiris green skin + atef crown +
  crook & flail, Isis horns + sun disk, Ammit crocodile/lion/hippo) and place them in a plausible New Kingdom wall composition.
- Full-bleed ochre plaster wall, NO outer page border, NO modern frame or UI chrome. No wipes/flash/masks. No modern badge/neon/gradient.

# Craft checklist (what a jury looks for)
- Style authenticity in one second; flat pigments, thin red-brown line, composite view, sign columns and whole-wall composition all correct.
- Motion craft: purposeful easing, held poses on threes, overlap, anticipation, arcs, consistent physics, no linear defaults.
- Rhythm: hits locked to music; contrast busy/calm; no monotony; holds breathe.
- Design: strong register grid, balanced silhouette, typographic hierarchy, disciplined palette, static tactile grain.
- Technical polish: no jitter/popping/aliasing/banding/fallback fonts; clean vector edges at 1080p.
- Sound: genre-correct, musical, synced, mastered.

# Before you deliver, score yourself honestly
1–10 on style fidelity, concept wow, motion craft, design & typography, finish & texture, sound & sync, technical (6 = template-level,
8 = high-end agency, 9 = award shortlist). Aim for 9; fix what scores lowest first.

# Deliver
video.mp4, plus a short report: concept in two sentences; beat sheet with timecodes; how each signature feature is realised; tech route;
check numbers (duration, resolution, fps, loudness, true peak); honest top-3 weaknesses.
```
