# 古埃及墓室壁画 / Egyptian Tomb Mural — 施工 brief

> 整片风格：古埃及墓室壁画（Egyptian Tomb Mural）。10s · 1920×1080 · 24fps · 120BPM · 240 帧 · 顶层不切镜。
> 参考实现：`demos/25-egyptian-mural/`（样片《称心审判》不算风格定义）；slug 是样片目录编号。

## 1. 一眼认出

- **一整面墙就是全片**：1600×900 世界轴，赭黄灰泥 `#D9C290` 铺满四边；只留人物脚下一条 2px 地面线（`#ground`）。
- **硬边平涂 + 红褐细线**：轮廓 `#6B3A2A` 1.1–3.2px；**无渐变、无投影、无景深模糊**。唯一例外是静态材质层（亚麻/灰泥颗粒，见第 2 节）；它们是介质不是光影。
- **复合视角**：头/腿/脚侧视、肩胸正视、杏仁眼正面；顶部神祇列席、圣书字纵栏、带翼日轮与花柱神龛围出秩序；人物与道具共用一条水平地面线，整面墙不追求透视景深。
- **动效签名 = 象形字落位 + 连续推拉跟拍 + 象形关节表演**：`applyEnter()` 3 帧步进显形；`cameraAt()` 14 key 缓动取景；`gaitAt()` 与 `paintLegs()` 让角色双腿反相摆动、脚掌回正；**零切镜**：无 wipe、闪白、闪黑、遮罩或叠化。

| 段落 | 时间 | 主运动语法 |
|---|---|---|
| 读墙 | 0–1.50s | 圣书字逐格亮；翼日轮展开；神祇依序淡入上浮；主角牵手由左侧走入共用步频（0.72–1.50s） |
| 称量 | 1.50–4.00s | 心脏 held-pose 离体并落盘；天平阻尼倾斜回摆；巨兽张口扑咬落空 |
| 平衡 | 4.00–6.00s | 横梁回正、金线环与火花散开；主角重新抬手；牵手向右走，摄影机跟拍；书记官持续落笔记事 |
| 裁决 | 6.00–7.50s | 书记官落笔、隼首神抬臂引见；护神向神龛移步；带翼日轮脉动；摄影机摇向神龛 |
| 落款 | 7.50–10.00s | 通栏平涂题记带展开；碑铭宋体题名逐字落位；英文副题收拢字距；圣眼题章眨一次；最后 0.375s 静止 |

## 2. 色板

| 角色 | 色值 | 用途 |
|---|---|---|
| 灰泥底 page | `#D9C290` | 墙面；叠 `#linen-tooth` 颗粒与 `feTurbulence` |
| 赭红 terracotta | `#B55B38` | 人物皮肤、陶器；轮廓 `#6B3A2A` |
| 金赭 ochre | `#D5A146` | 金饰、天平、神龛、翼骨 |
| 埃及蓝 lapis | `#27546F` | 圣书字、翼羽、神龛；题记主字 `#1F4658` |
| 孔雀绿 teal | `#2E7064` | 胸甲、翼羽辅色、圣书字 |
| 赤陶红 red | `#8F3E2D` | 心脏、天平梁、兽口、书板；题记分栏线 `#8e3f2d` |
| 亚麻白 linen | `#EFE3C8` | 长袍、纸草、神龛柱面；题记章底 `#e9d7b0` |
| 烟墨 ink | `#221A13` | 胡狼头、假发、眼线、深羽 |
| 题记带 plaster | `#cfa96f` | 片尾通栏平涂底，和墙面同色系，不做金属板 |

- **禁**：渐变（仅同色兼容壳）、radial/阴影/3D 光照、冷白高光、纯黑、高饱和现代色（#00f/#f0f/#0ff）；`opacity` 只用于整组显形，不做柔焦。

## 3. 字体与字排

- **当前优先使用插件内置字体**：题名 **Noto Serif SC**（OFL 1.1，700；古埃及没有毛笔楷书，中文片名只做平涂宋体排印，不套书法字体）；说明文字 **Noto Serif SC**（OFL 1.1，500/600）；拉丁副题 **Cormorant Garamond**（OFL 1.1，600）。字体均由上游素材包内置；`catalog.d` 的 `fonts` 只写内置名，`document.fonts.load('700 60px "Noto Serif SC"')` 后才暴露 `renderAt`。
- **题记带**（`cues.title`）是壁画最下方一栏，不是牌匾：`<rect x=30 y=800 w=1540 h=100 fill="#cfa96f">`；上下细赤陶线 `#8e3f2d`（y811.5 / y888，1.25px）+ 底 `#254f63` 细线（y897）；顶/底两排 20px 圣书字式小色块（`#254f63 #a34830 #cf9e4a #e6d2a6 #496b58`）；两侧竖色柱 `#254f63/#a34830`；无圆角、无外发光、无阴影、无描边字。
- 两枚**平涂圆章**：左 `(250,852)`、右 `(1350,852)`，外圆 r30.5 填 `#e9d7b0` 描 `#7f3929` 1.8，内细环 r25.5 描 `#c99a4b`；左为荷鲁斯之眼、右为玛阿特羽，均用 `art.js` 的 `medalEye/medalFeather` 缩放入圆章。
- 拉丁副题 x1148 y858（13px/600/字距3.2/`#4d2d1d`）；kicker x438 y858（15px/500/字距2.2/`#4a2b1c`，内容为风格故事的关键词，示例片写「古埃及墓室壁画 · 新王国《亡灵书》」）。
- 题名四字 x=`670,757,844,931` y=870（**60px/700/`#1F4658`**，`Noto Serif SC`，无描边、无书法笔触）；赤陶菱形分隔在 (608,852)/(992,852)。四字等距 87px、逐字错开 0.125s，拉丁字距 8.5→3.2。
- 圣书字/纸草小字是**手绘 SVG path** 而非文本；每格 3 帧齐步淡入，不逐笔手写。

## 4. 动效语法

| 名称 | 实现 | 参数 |
|---|---|---|
| 落位显形 | `applyEnter()`；`setupFX()` | 每项 8 步×3 帧；`scale .972→1`、`opacity 0→1`、`translate(≤12px,10–26px)→0`；`cues.enter` 定起点，无弹簧 |
| 连续摄影机 | `cameraAt()`；`sampleKeys()` | 14 keys `[t,x,y,z]`，段间 easeInOutCubic；景别 1.0→1.034→1.095→1.06→1.065→1.072→1.05→1.0；4.42–5.78s 跟拍 x706→772，6.40s 到神龛 x1010，7.55s 回 (800,450,1)；背景与颗粒层预留 160px 外扩 |
| 牵手行走 | `gaitAt()`；`paintLegs()`；`cues.walk` | 0.72–1.50s dx −58→0，4.42–5.78s dx 0→+56，各 2 周期；`e=smoothstep(u)`、`phase=2π·cycles·e`、`dy=bob·|sin phase|`、`rot=leanDeg·sin(πu)`；腿 rotate(∓hip·sin phase)，脚反相 `-near·footKeep`；hip 15°/9.5°，bob 2.4–2.6/1.9–2.1，footKeep .78/.75；牵手前臂固定 −12°。小步：Horus +12px / Isis −14px |
| 心脏离体 | `bezier()`；`renderAt()` | 2.00–2.50s；4 个 0.125s held poses，u=0/.25/.5/.75 沿二次贝塞尔 P0(103,518) Q(245,268) P1(440,513)；scale 1.1→1.24→1.34→1.26，rot 0→-22°→-8°→12°；拖尾 10 粒；到盘切静态心 |
| 天平 | `scaleAngle()`；`panOffsets()` | 2.50–4.00s：`-6.4°·exp(-dt/.58)·sin(2π·1.15·dt)`（dt=t-2.50），末 .25s 收零；4.00s 后水平；盘偏移由 pivot(582,343)、arm=142 的 cos/sin 算出 |
| 光环/火花 | `setupFX()` glints；`renderAt()` | 4.00s 起 12 帧 balLines 放射 + 金环 r18→60；landLines 9 帧；verdict 18 帧双环 r60→114 + 刻线；星点正弦包络 |
| 咬空 | `biteAngle()`；`ammitLunge()` | 2.50–3.00s 与 4.00–4.25s 各咬一次：下颌 +8°/+6°，easeOutCubic 开合；整身前探 13px/17px、dy -2 再回；尾摆 ±4.5°+12° |
| 记史/示意 | `thothArmAngle()`；`horusArmAngle()` | 1.125s 起每 .25s 盖 1 枚墨印共 20 枚（新印 scale 1.34→1.10→1），持笔臂 ±3.2°，6.0–6.25s 抬笔 −5.5°；隼首神 6.0–6.1667s 抬臂 0→−11°，6.5s 回稳 −5° |
| 翼日轮 | `wingScale()` | 0.5–1.0s 五档 held poses + 3 帧 easeOutCubic 展开，全程 `1+.009·sin(2πt/1.75)`，5.75/6.75s pulse 1.7% |

**片尾题记四拍**：7.500s 题记带（12 帧 easeOutCubic，opacity 0→1，从中心 `scale(0.86,1)→1` 展开，不抬升回弹）；7.875s kicker（6 帧，y4→0）；7.750/7.875s 两枚圆章（5 帧，scale .90→1，rot -5°→0）；8.000s 起四字 x=670/757/844/931 每 .125s 一字（5 帧，scale 1.10→1，rot -1.4°→0，绕 y842 落位）；8.500s 拉丁（6 帧，字距 8.5→3.2，y3→0）；9.625s 荷鲁斯之眼 `scaleY [1,.12,.12,1]` 眨一次；9.750s 后静止。

## 5. Remotion 落地配方

零 npm 依赖：`index.html + art.js + film.js + cues.json`，Chrome CDP 每帧 `window.renderAt(t)` 截图，FFmpeg 合成。移植 Remotion 时每帧只更新已有 DOM 的 transform/opacity，不整棵重挂内联 SVG。

```tsx
import { useCurrentFrame, useVideoConfig, AbsoluteFill } from 'remotion';
import cues from './cues.json';
export const EgyptianMural = () => {
  const t = useCurrentFrame() / useVideoConfig().fps;
  // art.js 初始化一次并缓存节点；每帧只调 renderAt(t)。
  // const k = cameraAt(t, cues.camera), g = gaitAt(t, cues.walk.hunefer);
  // world.style.transform = `translate(800 450) scale(${k[2]}) translate(${-k[0]} ${-k[1]})`;
  // actor.style.transform = `translate(${g.dx} ${g.dy}) rotate(${g.rot} 102 798)`;
  return <AbsoluteFill style={{ background: '#D9C290' }}><div id="world" /><div id="fx" /></AbsoluteFill>;
};
```

复现：`python demos/25-egyptian-mural/audio.py` → 本地 HTTP → `node tools/egyptian_mural/render_demo.mjs --base http://127.0.0.1:PORT`。题名字体为上游内置 Noto Serif SC（700），不新增字体。

## 6. 镜头结构模板

- **整片一条不切的长镜头**，不要拆 5 个 `<Sequence>` 叠 wipe；只调 `cues.camera.keys`：`0s(800,450,1.0) → 1.35s(790,452,1.022) → 1.625s(776,454,1.034) → 2.25s(505,476,1.095) → 3.3s(545,470,1.08) → 3.625s(590,462,1.068) → 4.15s(706,466,1.06) → 4.42s(706,464,1.062) → 5.78s(772,464,1.065) → 6.40s(1010,468,1.062) → 6.95s(1006,465,1.072) → 7.125s(950,460,1.05) → 7.55s(800,450,1.0) → 10s(800,450,1.0)`。
- 人物 base 不随镜头改变，靠摇镜“走过”墙面；跟拍段相机与人物同向（x 706→772，dx 0→56），两人共用相位与时间窗。
- 声音（`audio.py`，D Hijaz，120BPM）：maqsum 全程；7.5s 低鼓、8.0–8.375s 四声 qanun 对应四字、8.5s gong、9.625s 轻 wood click 对应眨眼。24fps，离散事件落 `frame%3==0`（0.125s）；换气点 1.5/4/6/7.5s；最后 .375s 静止。

## 7. 坑

- **不要 wipe/彩带/闪白/黑场/叠化**：零转场遮罩，别让 Remotion `<TransitionSeries>` 偷偷加转场。
- **不要滑行**：`gaitAt()` 必须同时改全身 dx 与 leg/foot；两人牵手时不另设步频，共用 `phase/bob`。牵手的两条前臂在走路段固定在 -12°，不能被 `armAngle` 的循环摆动带跑。
- **`renderAt(t)` 必须是 t 的纯函数**：不依赖调用顺序、随机数、CSS transition；`opacity=0` 部件先由 `initStage` 设初值。
- **题记带不是现代牌匾**：不要圆角、金属渐变、投影、外发光、描边字或弹簧回弹；圆章平涂、题名碑铭宋体矿物蓝、分隔用赤陶菱形。wedjat 眼只做 scaleY。
- **字体**：`fonts` 每个名字须内置（`check-mgstyle-fonts.mjs`）；只用上游内置 Noto Serif SC 与 Cormorant Garamond，不新增字体文件。中文片名用平涂碑铭宋体，不要用毛笔楷书冒充古埃及书体。本风格须 `motion.transitions=cut`（不含 `wipe`）。
- **SVG ~0.8MB、6000+ 元素**：每帧别重写 `innerHTML`；用节点缓存。圣书字是装饰性自绘符号，不是译文。
- **环境**：Node≥22、Chrome/Chromium、FFmpeg；动画源只有 `build_art.py→art.js`。

## 8. 版权与素材

- 风格参考（只作母题研究，未拷贝照片像素）：《胡内弗纸草》称心审判、KV17 塞提一世墓、内巴蒙墓《沼泽捕鸟》、门纳墓宴飨图。
- 代码/矢量/音频原创，MIT；音频程序化合成无采样。Noto Serif SC、Cormorant Garamond 均为 SIL OFL 1.1，且由上游素材包内置。
- 归属：风格名「古埃及墓室壁画 / Egyptian Tomb Mural」；slug `25-egyptian-mural` 仅是本贡献沿用的示例目录编号，不是官方风格序号；样片《称心审判》见 `demos/25-egyptian-mural/CREDITS.md`。
