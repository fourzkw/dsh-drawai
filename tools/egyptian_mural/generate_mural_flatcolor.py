#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
《奥西里斯的供桌》— 新王国底比斯墓室壁画风格纯矢量插画（v2，重制版）

设计依据（先研读实物再原创，不复制任何单件文物）：
  * 大英博物馆 EA3793《内巴蒙捕禽图》(c. 1350 BCE)：
      细而富有变化的赭红轮廓线、修长自然的人体、密集的沼泽动植物与背景圣书字。
  * 都灵埃及博物馆 / 埃及博物馆《塞提一世在奥西里斯前》(KV17, 19 王朝)：
      金赭底、绿肤奥西里斯、修长站姿、亚麻褶裙、多层项圈与满壁铭文。
  * 都灵埃及博物馆档案照片《梅纳墓宴飨图》(TT69, 18 王朝)：
      层叠的供品台、成排器皿与食物、主次分明的壁面布局。
设色遵循古埃及壁画以平涂矿物颜料为主的原则：每种颜料一个色块，
只用赭红细线刻画结构与重复纹样，不设明暗渐变、高光与投影；
墙面不做裂纹、剥片或缺角，只保留均匀细密的灰泥/矿物颜料颗粒感。
所有图形由 Python 标准库写成 SVG 路径，无位图、无外部依赖、无脚本。
"""
import math
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
W, H = 1600, 1060
PLAIN_TOP = False  # --plain-top：去掉星空天花、赫克尔顶饰带、四周边框、底部块饰边与底部河池纹带（素墙满幅版，1600×900）

# --------------------------------------------------------------------------
# 调色板：石灰泥灰泥、矿物颜料（土黄、赭红、埃及蓝、孔雀石绿、石膏白、炭黑）
# --------------------------------------------------------------------------
INK      = "#2b1f16"   # 炭褐（不是纯黑）
INK_SOFT = "#4a3324"
SEPIA    = "#5d3524"   # 赭红棕勾线
SEPIA_L  = "#8a5a3c"
SKIN     = "#b3613b"
SKIN_L   = "#d28a5f"
SKIN_D   = "#8a472d"
SKIN_LN  = "#682f1f"
SKIN_G   = "#557f68"   # 奥西里斯绿肤
SKIN_GL  = "#82a58d"
SKIN_GD  = "#345a4b"
SKIN_GLN = "#243f35"
LINEN    = "#efe4c9"
LINEN_L  = "#f6eed9"
LINEN_S  = "#d8c49d"
LINEN_SS = "#bfa77c"
GOLD     = "#c99c4b"
GOLD_L   = "#e0bb6c"
GOLD_D   = "#9a6f36"
LAPIS    = "#2c5278"
LAPIS_L  = "#4f7d9e"
LAPIS_D  = "#1d3a58"
TEAL     = "#3c7977"
TEAL_L   = "#6d9d96"
TEAL_D   = "#285556"
GREEN    = "#537650"
GREEN_L  = "#7b966d"
GREEN_D  = "#355139"
RED      = "#a0462f"
RED_L    = "#bd6547"
RED_D    = "#7c3022"
VIOLET   = "#5d4568"
WHITE    = "#f3ead4"
PLASTER  = "#d7b073"
PLASTER_D= "#c39255"
PLASTER_L= "#e5c993"
DARKWOOD = "#4b2f20"
DARKWOOD_L="#6a4630"
NILE_BG  = "#1c4552"
NILE_BG_D= "#12343f"
SKY      = "#1e4058"
SKY_D    = "#173347"


def n(x):
    """紧凑数字输出。"""
    if isinstance(x, (int,)):
        return str(x)
    s = f"{x:.2f}".rstrip("0").rstrip(".")
    return s if s not in ("-0", "") else "0"


def lerp(a, b, t):
    return a + (b - a) * t


def quad_pt(p0, p1, p2, t):
    u = 1 - t
    return (u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
            u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1])


def cubic_pt(p0, p1, p2, p3, t):
    u = 1 - t
    return (u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0],
            u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1])


# --------------------------------------------------------------------------
# SVG 基本元素
# --------------------------------------------------------------------------
def path(d, fill="none", stroke=None, sw=0, extra=""):
    s = f'<path d="{d}" fill="{fill}"'
    if stroke:
        s += f' stroke="{stroke}" stroke-width="{n(sw)}" stroke-linejoin="round" stroke-linecap="round"'
    if extra:
        s += " " + extra
    return s + "/>"


def line(x1, y1, x2, y2, color, w=1.0, extra=""):
    s = f'<line x1="{n(x1)}" y1="{n(y1)}" x2="{n(x2)}" y2="{n(y2)}" stroke="{color}" stroke-width="{n(w)}" stroke-linecap="round"'
    if extra:
        s += " " + extra
    return s + "/>"


def pline(pts, color, w=1.0, extra=""):
    d = "M " + " L ".join(f"{n(x)},{n(y)}" for x, y in pts)
    return path(d, "none", color, w, extra)


def rect(x, y, w, h, fill="none", rx=0, stroke=None, sw=0, extra=""):
    s = f'<rect x="{n(x)}" y="{n(y)}" width="{n(w)}" height="{n(h)}" fill="{fill}"'
    if rx:
        s += f' rx="{n(rx)}" ry="{n(rx)}"'
    if stroke:
        s += f' stroke="{stroke}" stroke-width="{n(sw)}" stroke-linejoin="round"'
    if extra:
        s += " " + extra
    return s + "/>"


def circle(cx, cy, r, fill="none", stroke=None, sw=0, extra=""):
    s = f'<circle cx="{n(cx)}" cy="{n(cy)}" r="{n(r)}" fill="{fill}"'
    if stroke:
        s += f' stroke="{stroke}" stroke-width="{n(sw)}"'
    if extra:
        s += " " + extra
    return s + "/>"


def ellipse(cx, cy, rx, ry, fill="none", stroke=None, sw=0, extra=""):
    s = f'<ellipse cx="{n(cx)}" cy="{n(cy)}" rx="{n(rx)}" ry="{n(ry)}" fill="{fill}"'
    if stroke:
        s += f' stroke="{stroke}" stroke-width="{n(sw)}"'
    if extra:
        s += " " + extra
    return s + "/>"


def group(items, transform="", extra=""):
    if isinstance(items, str):
        inner = items
    else:
        inner = "".join(items)
    s = "<g"
    if transform:
        s += f' transform="{transform}"'
    if extra:
        s += " " + extra
    return s + ">" + inner + "</g>"


def poly(pts, close=True):
    d = "M " + " L ".join(f"{n(x)},{n(y)}" for x, y in pts)
    return d + (" Z" if close else "")


def star_pts(cx, cy, r_out, r_in, npts=5, rot=-90):
    pts = []
    for i in range(npts * 2):
        a = math.radians(rot + i * 180 / npts)
        r = r_out if i % 2 == 0 else r_in
        pts.append((cx + math.cos(a) * r, cy + math.sin(a) * r))
    return pts


def stroke_double(d, col, w, out=INK, ow=1.1):
    """带深色细描边的彩色描边（用于真象形文字的彩色笔画）。"""
    return (path(d, "none", out, w + 2 * ow) +
            path(d, "none", col, w))


# ==========================================================================
# 一、底墙、饰带与尼罗河水池背景
# ==========================================================================
def build_background():
    out = []
    # 墙体外围底色（略暗的赭黄）
    out.append(rect(0, 0, W, H, "url(#wallBase)"))
    # 主画面区域灰泥底
    if PLAIN_TOP:
        # 素墙满幅版：整张画布都是赭黄灰泥墙，不设底部水带
        mx, mw, top_y, main_bottom = 0, W, 0, H
    else:
        out.append(rect(42, 34, 1516, 992, "url(#plasterGrad)"))
        mx, mw, top_y, main_bottom = 48, 1504, 126, 806
    main = [rect(mx, top_y, mw, main_bottom - top_y, "url(#registerGrad)")]
    # 大块柔和的灰泥色斑
    rnd = random.Random(7)
    for _ in range(46):
        cx = rnd.uniform(mx + 2, mx + mw - 2); cy = rnd.uniform(top_y + 2, main_bottom - 2)
        rx = rnd.uniform(50, 230); ry = rnd.uniform(25, 110)
        col = rnd.choice(["#e7c78f", "#c79655", "#d1a463", "#efd7ab", "#bb8a4c"])
        main.append(ellipse(cx, cy, rx, ry, col, None, 0, f'opacity="{rnd.uniform(0.035, 0.10):.3f}"'))
    # 极淡的壁画辅助网格（打格起稿痕迹）
    for gx in range(20 if PLAIN_TOP else 70, 1600 if PLAIN_TOP else 1560, 128):
        main.append(line(gx, top_y, gx + rnd.uniform(-2, 2), main_bottom, "#7d5735", 0.9, 'opacity="0.10"'))
    for gy in range(28 if PLAIN_TOP else 170, main_bottom, 108):
        main.append(line(mx, gy, mx + mw, gy + rnd.uniform(-2, 2), "#7d5735", 0.9, 'opacity="0.10"'))
    out.append(group(main, extra='clip-path="url(#clipMain)"'))

    if not PLAIN_TOP:
        # ---------- 星空天花带 ----------
        out.append(rect(48, 44, 1504, 42, "url(#skyGrad)"))
        for x in (48, 1550):
            out.append(line(x, 44, x, 86, GOLD_D, 2.0))
        for y, col, wd in ((44, GOLD, 2.6), (86, GOLD, 2.2), (49, RED, 1.2), (81, RED, 1.0)):
            out.append(line(48, y, 1552, y, col, wd))
        # 两排错位小金星与红点
        for row, yy in enumerate((58, 73)):
            xs = [86 + i * 45 + (22 if row else 0) for i in range(33)]
            for i, xx in enumerate(xs):
                if xx > 1535:
                    continue
                if (i + row) % 4 == 3:
                    out.append(circle(xx, yy, 2.1, RED_L, None, 0, 'opacity="0.85"'))
                else:
                    out.append(path(poly(star_pts(xx, yy, 6.6 if i % 3 else 7.4, 2.7, 5, -90 + (row * 9)), True),
                                    GOLD_L if (i + row) % 2 else "#d2a44e", None, 0, 'opacity="0.92"'))
                    if i % 5 == 1:
                        out.append(circle(xx + 20, yy + 1, 1.3, RED_L, None, 0, 'opacity="0.8"'))

        # ---------- 赫克尔芦苇顶饰带（khekeru frieze） ----------
        out.append(rect(48, 89, 1504, 35, "#cda566"))
        out.append(line(48, 89, 1552, 89, GOLD_D, 2.0))
        out.append(line(48, 124, 1552, 124, GOLD, 2.2))
        out.append(line(48, 121, 1552, 121, RED, 1.1))
        cols = [RED, TEAL, LAPIS_L, GOLD_D, GREEN]
        x = 68
        i = 0
        while x < 1540:
            c1 = cols[i % len(cols)]
            c2 = cols[(i + 2) % len(cols)]
            g = []
            # 绑扎的茎脚
            g.append(path("M -5,15 L -4,7 L 4,7 L 5,15 Z", GOLD, SEPIA, 1.2))
            g.append(line(-4, 11, 4, 11, RED, 1.3))
            g.append(line(0, 11, 0, 15, SEPIA, 1.0))
            # 外翻的芦苇瓣
            g.append(path("M -3,7 C -11,4 -13,-3 -9,-4 C -5,-3 -3,2 -1,6 Z", c1, SEPIA, 1.2))
            g.append(path("M 3,7 C 11,4 13,-3 9,-4 C 5,-3 3,2 1,6 Z", c2, SEPIA, 1.2))
            g.append(path("M -2,7 C -5,-2 -5,-9 0,-11 C 5,-9 5,-2 2,7 Z", c1, SEPIA, 1.2))
            g.append(path("M 0,-10 C -1,-6 -1,-2 0,2 C 2,-2 2,-6 0,-10 Z", c2, None, 0, 'opacity="0.8"'))
            g.append(circle(-10, -4, 2.0, GOLD_L, SEPIA, 0.8))
            g.append(circle(10, -4, 2.0, GOLD_L, SEPIA, 0.8))
            g.append(circle(0, -11.5, 2.1, GOLD_L, SEPIA, 0.8))
            out.append(group(g, f"translate({n(x)} 110)"))
            x += 33.5
            i += 1

    if not PLAIN_TOP:
        # ---------- 尼罗河纹带底色 ----------
        out.append(rect(48, 818, 1504, 168, "url(#nileGrad)"))
        nile_bg = []
        # 水波：多层细密折线，模仿《内巴蒙捕禽图》水纹
        for row, yy in enumerate(range(832, 980, 17)):
            for layer in range(2):
                pts = []
                amp = 3.4 if layer == 0 else 2.0
                for k in range(0, 61):
                    xx = 50 + k * 25.2
                    pts.append((xx, yy + layer * 5 + amp * math.sin(k * 1.25 + row * 0.7 + layer * 0.9)))
                nile_bg.append(pline(pts, "#7fb3b6" if layer == 0 else "#e6d8ae",
                                     1.3 if layer == 0 else 0.9, f'opacity="{0.34 if layer == 0 else 0.22}"'))
        out.append(group(nile_bg, extra='clip-path="url(#clipNile)"'))
    return "".join(out)


# ==========================================================================
# 二、真象形文字符号库（圣书体加纳德清单中的常见单音/表意符号）
# ==========================================================================
E = 1.25  # 字符勾线宽


def sign_paths(name, tone=None):
    """返回局部坐标 (-10..10) 内的象形文字符号列表。tone 可覆盖主色。"""
    p = []
    col = tone
    if name == "sun":
        c = col or RED_L
        p.append(circle(0, 0, 4.8, c, INK, E))
        p.append(circle(0, 0, 1.7, GOLD_L, INK, 0.9))
        p.append(path("M -8,-5.5 Q -5,-8.4 -1.6,-8.6", "none", GOLD_L, 1.3, 'opacity="0.8"'))
    elif name == "ankh":
        c = col or LAPIS_L
        p.append(stroke_double("M 0,-1.6 C -4.0,-1.8 -5.2,-5.6 -3.4,-7.8 C -1.9,-9.6 1.9,-9.6 3.4,-7.8 C 5.2,-5.6 4.0,-1.8 0,-1.6 Z", c, 2.0, INK, 0.9))
        p.append(stroke_double("M 0,-1.6 L 0,9", c, 2.3, INK, 0.9))
        p.append(stroke_double("M -5.0,2.2 L 5.0,2.2", c, 2.2, INK, 0.9))
    elif name == "djed":
        c = col or GREEN_L
        p.append(path("M -1.8,-9.5 L 1.8,-9.5 L 2.0,3.0 L 4.4,9.4 L -4.4,9.4 L -2.0,3.0 Z", c, INK, E))
        for yy in (-8.0, -5.2, -2.4, 0.4):
            p.append(rect(-4.6, yy, 9.2, 1.9, c, 0.9, INK, 1.0))
        p.append(line(0, -7.2, 0, 2.6, GOLD_L, 1.0, 'opacity="0.7"'))
    elif name == "was":
        c = col or GOLD
        p.append(stroke_double("M 0,-8 L 0,5.6", c, 1.9, INK, 0.85))
        p.append(stroke_double("M 0,5.6 L -4.2,9.4 M 0,5.6 L 4.2,9.4", c, 1.8, INK, 0.85))
        p.append(path("M -1.6,-8.6 L -4.8,-7.6 L -5.2,-4.6 L -1.6,-4.0 L 1.6,-6.2 Z", c, INK, 1.1))
        p.append(path("M -4.6,-7.2 L -2.2,-6.4 M -4.8,-5.6 L -2.2,-5.4", "none", INK, 0.8))
    elif name == "eye":
        p.append(path("M -8.2,-5.2 C -3.6,-8.6 3.2,-8.4 8.4,-5.6", "none", INK, 2.0))
        p.append(path("M -7.0,0 C -3.2,-3.7 3.2,-3.7 7.0,0 C 3.2,3.2 -3.2,3.2 -7.0,0 Z", WHITE, INK, 1.2))
        p.append(circle(0.2, -0.1, 2.1, col or LAPIS, INK, 0.9))
        p.append(circle(0.2, -0.1, 0.9, INK))
        p.append(path("M -9.6,0.4 L -11.2,0.6 M 7.0,0 L 10.4,0.6", "none", INK, 1.5))
        p.append(stroke_double("M 1.2,2.6 L 3.2,3.2 L 2.6,8.6", col or LAPIS, 1.5, INK, 0.8))
        p.append(path("M 5.0,2.0 C 9.2,3.2 8.4,8.2 4.2,7.2 C 2.4,6.6 2.8,4.6 4.6,4.6", "none", INK, 1.5))
    elif name == "reed":
        c = col or GREEN
        p.append(path("M 0,-9 C 4.6,-4.8 4.8,2.4 0,9 C -4.8,2.4 -4.6,-4.8 0,-9 Z", c, INK, E))
        p.append(path("M 0,-6.6 Q 1.2,0.6 0,6.7", "none", GOLD_L, 1.0, 'opacity="0.65"'))
    elif name == "water":
        c = col or "#2f6689"
        for yy in (-3.6, 0.2, 4.0):
            p.append(path(f"M -8.4,{yy} q 2.1,-2.6 4.2,0 t 4.2,0 t 4.2,0 t 4.2,0", "none", c, 1.9))
    elif name == "mouth":
        p.append(path("M -8.2,-0.4 C -4.6,-6.6 4.6,-6.6 8.2,-0.4 Z", col or "#b35a3e", INK, 1.2))
        p.append(path("M -6.4,-0.6 Q 0,-2.8 6.4,-0.6", "none", INK, 0.9))
    elif name == "loaf":
        p.append(path("M -6.8,4.6 A 6.8 6.8 0 0 1 6.8,4.6 Z", col or GOLD_L, INK, E))
        p.append(path("M -3.6,2.4 Q 0,0.2 3.6,2.4", "none", SEPIA_L, 1.0))
    elif name == "basket":
        c = col or GOLD
        p.append(path("M -8.2,-1.8 L 8.2,-1.8 C 7.8,5.8 4.2,9 0,9 C -4.2,9 -7.8,5.8 -8.2,-1.8 Z", c, INK, E))
        p.append(path("M -7.4,1.6 Q 0,3.8 7.4,1.6 M -5.6,5.2 Q 0,7.2 5.6,5.2", "none", SEPIA, 0.9))
        p.append(ellipse(0, -1.8, 8.2, 1.7, GOLD_L, INK, 1.0))
    elif name == "house":
        p.append(path("M -8.2,8.6 L -8.2,-8.6 L 8.2,-8.6 L 8.2,8.6 L 2.4,8.6 L 2.4,3.2 L -2.4,3.2 L -2.4,8.6 Z", col or TEAL, INK, E))
        p.append(path("M -5.6,-5.8 L -5.6,5.6 M 5.6,-5.8 L 5.6,5.6", "none", GOLD_L, 1.0, 'opacity="0.6"'))
    elif name == "arm":
        c = col or RED_L
        p.append(path("M -8.4,8.8 L -6.8,-3.4 Q -6.2,-8.6 -1.2,-8.8 Q 4.0,-8.6 4.4,-3.8 L 3.4,0.2 L 8.8,1.2 L 8.8,4.8 L 1.6,4.8 L 0.2,8.8 Z", c, INK, E))
        p.append(path("M 5.0,2.4 L 5.4,4.4 M -2.2,-4.4 Q -1.6,-1.8 0,-0.4", "none", INK, 0.8))
    elif name == "legs":
        c = col or RED_L
        p.append(path("M -4.6,-9 L 0.6,-9 L 1.8,-0.8 L 5.2,6.6 L 9,7.4 L 9,9.4 L 1.2,9.4 L -2.6,2.0 Z", c, INK, 1.0))
        p.append(path("M -8.6,1.2 L -4.6,1.2 L -1.2,7.6 L 2.6,8.2 L 2.6,9.6 L -3.4,9.6 Z", c, INK, 1.0))
    elif name == "cobra":
        c = col or GOLD
        p.append(stroke_double("M -2.6,9 C -7.4,5.2 -7.6,-1.2 -3.4,-4.8 C 0.4,-8.0 4.4,-7.2 5.2,-3.6", c, 2.2, INK, 0.9))
        p.append(path("M -1.6,-7.4 Q -5.8,-3.6 -2.2,0.2 Q 2.2,-2.6 2.0,-8.0 Z", c, INK, 1.1))
        p.append(ellipse(6.2, -4.2, 3.6, 2.2, c, INK, 1.1, 'transform="rotate(-18 6.2 -4.2)"'))
        p.append(circle(7.2, -4.8, 0.75, RED_D))
        p.append(path("M 9.2,-4.8 L 11,-5.6", "none", INK, 0.9))
    elif name == "feather":
        c = col or LAPIS_L
        p.append(path("M -2.6,9 C -4.8,1.6 -3.2,-6.8 1.6,-9.4 C 4.8,-5.2 4.8,1.8 2.6,9 Z", c, INK, E))
        p.append(stroke_double("M -0.4,9.4 Q -0.2,0.2 1.2,-8.6", GOLD_L, 1.0, INK, 0.6))
        for yy in (-4.6, -1.8, 1.0, 3.8):
            p.append(path(f"M 0.4,{yy} L -2.4,{yy + 1.4} M 0.8,{yy} L 3.2,{yy + 1.2}", "none", INK, 0.7, 'opacity="0.7"'))
    elif name == "lotus":
        c = col or LAPIS_L
        p.append(stroke_double("M 0,1.4 L 0.4,9.4", GREEN, 1.5, INK, 0.7))
        p.append(path("M 0,-8.8 C 3.4,-4.4 3.4,-0.6 0,1.8 C -3.4,-0.6 -3.4,-4.4 0,-8.8 Z", c, INK, 1.1))
        p.append(path("M 0,1.6 C -6.2,-0.6 -8.2,-4.8 -6.6,-7.4 C -3.2,-5.0 -0.8,-1.8 0,1.6 Z", TEAL_L if tone is None else c, INK, 1.0))
        p.append(path("M 0,1.6 C 6.2,-0.6 8.2,-4.8 6.6,-7.4 C 3.2,-5.0 0.8,-1.8 0,1.6 Z", c, INK, 1.0))
        p.append(path("M -3.6,3.4 Q 0,6 3.8,3.2 L 2.6,0.4 Q 0,1.6 -2.4,0.6 Z", GREEN, INK, 1.0))
    elif name == "owl":
        c = col or GOLD
        p.append(path("M -4.4,-0.4 C -8.2,2.4 -6.2,7.2 -2.2,8.6 L 4.2,8.6 C 6.2,4.6 5.0,-0.4 2.6,-2.6 Z", c, INK, E))
        p.append(path("M -6.4,-6.0 C -7.0,-10.4 -4.6,-10.4 -3.2,-9.4 L -2.8,-6.8 C 0.2,-7.6 3.2,-6.6 4.2,-4.6 C 2.2,-2.4 -4.4,-2.6 -6.4,-6.0 Z", c, INK, E))
        p.append(circle(-2.6, -5.6, 1.15, WHITE, INK, 0.7))
        p.append(circle(-2.6, -5.6, 0.5, INK))
        p.append(circle(1.2, -5.4, 1.15, WHITE, INK, 0.7))
        p.append(circle(1.2, -5.4, 0.5, INK))
        p.append(path("M -3.2,-3.6 L 0.6,-3.0 L -1.2,-1.8 Z", GOLD_D, INK, 0.7))
        p.append(path("M -2.4,-9.0 L -4.2,-11 L -1.6,-9.4 M 1.4,-8.0 L 2.6,-10.4 L 3.4,-7.6", "none", INK, 1.0))
        p.append(path("M 1.6,0 C 4.2,2.6 3.6,6.0 0.8,7.2 M 1.8,2.8 Q 3.4,4.2 2.6,6.0", "none", INK, 1.0))
        p.append(path("M -2.6,8.6 L -3.0,10.4 M 2.0,8.6 L 2.4,10.4", "none", INK, 1.0))
    elif name == "falcon":
        c = col or GOLD
        p.append(path("M -5.2,-4.6 C -4.0,-8.8 1.2,-9.2 3.4,-5.8 L 8.0,-4.4 L 3.8,-2.6 C 3.4,0.2 0.2,2.0 -3.2,1.8 L -6.6,0.8 Z", c, INK, E))
        p.append(circle(1.2, -5.4, 1.0, WHITE, INK, 0.7))
        p.append(circle(1.2, -5.4, 0.45, INK))
        p.append(path("M 3.4,-5.2 L 6.8,-4.6 L 3.6,-3.4", GOLD_D, INK, 0.7))
        p.append(path("M -4.8,1.2 C 1.2,-0.6 4.4,1.6 4.2,4.8 C 1.8,8.0 -3.8,7.6 -6.4,4.6 Z", LAPIS if tone is None else tone, INK, E))
        p.append(path("M -6.4,4.6 L -9.2,7.0 M -5.4,5.4 L -7.6,8.4 M -3.6,6.2 L -5.0,9.2", "none", INK, 1.0))
        p.append(path("M 0.4,7.6 L 1.0,10.0 L 3.4,10.0 M 2.6,7.4 L 3.4,10.0", "none", INK, 1.0))
        p.append(path("M 0.2,2.4 Q 2.2,4.0 1.2,6.2", "none", INK, 0.8))
    elif name == "bee":
        c = col or GOLD
        p.append(path("M -7.2,1.2 C -6.4,-3.8 1.4,-5.2 5.2,-1.2 C 6.6,3.0 -0.4,5.4 -4.6,3.8 Z", c, INK, E))
        p.append(path("M -3.8,-2.2 Q -1.2,1.2 -3.6,4.0 M -0.6,-3.4 Q 2.0,1.0 -0.4,4.8 M 2.6,-3.2 Q 5.0,0.8 2.8,4.2", "none", INK, 1.0))
        p.append(ellipse(-8.0, 1.6, 1.9, 2.2, c, INK, 1.0))
        p.append(path("M -8.4,0 Q -10.2,-2.4 -11,-3.4 M -7.4,-0.2 Q -8.0,-3.4 -8.2,-4.6", "none", INK, 0.9))
        p.append(ellipse(-1.6, -5.6, 4.4, 2.2, WHITE, INK, 0.9, 'transform="rotate(-28 -1.6 -5.6)" opacity="0.85"'))
        p.append(ellipse(3.0, -4.8, 3.6, 1.9, WHITE, INK, 0.9, 'transform="rotate(-6 3.0 -4.8)" opacity="0.85"'))
    elif name == "flag":
        c = col or TEAL_L
        p.append(stroke_double("M -4.6,9.4 L -4.6,-7.4", GOLD, 1.6, INK, 0.8))
        p.append(path("M -4.6,-7.4 C -1.2,-9.8 2.4,-9.8 6.4,-8.2 L 6.4,-0.8 C 2.6,-2.4 -0.8,-2.4 -4.6,0 Z", c, INK, E))
        p.append(path("M -2.6,-5.6 Q 1.0,-6.6 4.2,-5.8 M -2.6,-3.0 Q 1.0,-4.0 4.2,-3.2", "none", GOLD_L, 0.9, 'opacity="0.8"'))
        p.append(path("M -8.4,9.4 L 8.4,9.4", "none", INK, 1.3))
    elif name == "nefer":
        c = col or LAPIS_L
        p.append(stroke_double("M 0,-1.6 C 5.6,-1.6 5.6,-8.2 0,-8.2 C -5.6,-8.2 -5.6,-1.6 0,-1.6 Z", c, 2.1, INK, 0.9))
        p.append(stroke_double("M -6.2,2.2 L 6.2,2.2 M 0,-1.2 L 0,9.4", c, 2.1, INK, 0.9))
    elif name == "scarab":
        c = col or TEAL
        p.append(ellipse(0, 1.6, 4.6, 6.4, c, INK, E))
        p.append(path("M -4.2,-1.0 C -3.4,-4.6 3.4,-4.6 4.2,-1.0 Z", c, INK, E))
        p.append(path("M 0,-4.8 L 0,8.0 M -4.0,1.6 Q 0,3.0 4.0,1.6", "none", INK, 0.9))
        p.append(path("M -4.2,-2.2 Q -7.6,-5.4 -8.8,-8.0 M -4.8,1.0 Q -8.2,0.4 -9.4,-1.8 M -4.2,4.2 Q -7.6,6.4 -8.2,9.0 M 4.2,-2.2 Q 7.6,-5.4 8.8,-8.0 M 4.8,1.0 Q 8.2,0.4 9.4,-1.8 M 4.2,4.2 Q 7.6,6.4 8.2,9.0", "none", INK, 1.2))
        p.append(path("M -1.6,-6.2 Q -3.2,-8.2 -5.0,-8.4 M 1.6,-6.2 Q 3.2,-8.2 5.0,-8.4", "none", INK, 1.0))
    elif name == "hand":
        c = col or GOLD_L
        p.append(path("M -6.2,7.0 C -7.2,3.0 -6.2,-1.0 -4.2,-2.8 L -4.2,-7.6 Q -4.2,-9.4 -2.8,-9.0 Q -1.6,-8.6 -1.6,-7.2 L -1.6,-3.2 L -0.6,-8.8 Q -0.2,-10.6 1.2,-10.2 Q 2.6,-9.8 2.4,-8.2 L 2.2,-3.2 L 3.8,-7.8 Q 4.4,-9.4 5.6,-8.8 Q 6.8,-8.0 6.2,-6.6 L 5.2,-1.2 C 7.2,0.8 7.0,5.2 4.2,8.0 L -1.6,8.4 Z", c, INK, E))
        p.append(path("M -2.0,1.6 Q 0.2,3.4 2.6,1.8", "none", INK, 0.9))
    elif name == "snake":
        c = col or GREEN_L
        p.append(stroke_double("M -9.0,2.6 C -5.6,-3.2 -2.6,-3.8 0.2,0.8 C 2.4,4.6 5.2,4.6 8.0,-1.2", c, 2.5, INK, 0.9))
        p.append(ellipse(8.8, -2.4, 2.4, 1.7, c, INK, 1.0))
        p.append(circle(9.2, -2.8, 0.65, INK))
        p.append(path("M 10.6,-2.6 L 11.6,-3.2", "none", INK, 0.8))
        p.append(path("M -4.6,0.4 L -3.4,1.4 M -1.6,-1.0 L -0.4,0.0 M 2.4,-0.8 L 3.2,0.2 M 4.6,1.6 L 5.6,2.2", "none", INK, 0.7, 'opacity="0.7"'))
    elif name == "shen":
        c = col or GOLD
        p.append(stroke_double("M 0,-5.2 A 4.8 4.8 0 1 1 -0.1,-5.2", c, 2.3, INK, 0.9))
        p.append(stroke_double("M -7.4,5.2 L 7.4,5.2", c, 2.3, INK, 0.9))
    elif name == "shrine":
        c = col or LAPIS_L
        p.append(path("M -6.8,8.6 L -6.8,-8.6 L 6.8,-8.6 L 6.8,8.6 Z", c, INK, E))
        p.append(path("M -6.8,-8.6 Q -2.8,-5.4 6.8,-8.6 M -6.8,-5.8 Q -2.8,-2.8 6.8,-5.8", "none", GOLD_L, 1.4))
        p.append(rect(-2.4, -1.6, 4.8, 10.2, GOLD_D, 1.0, INK, 1.0))
        p.append(line(0, -1.6, 0, 8.6, INK, 0.8))
    elif name == "sieve":
        c = col or GOLD
        p.append(path("M -6.2,8.6 L -6.2,-1.2 C -6.2,-6.8 6.2,-6.8 6.2,-1.2 L 6.2,8.6 Z", c, INK, E))
        for yy in (2.4, 5.0, 7.4):
            p.append(line(-4.0, yy, 4.0, yy, INK, 0.9))
        for xx in (-2.2, 2.2):
            p.append(circle(xx, 3.8, 0.7, INK))
    else:
        p.append(circle(0, 0, 4.0, col or GOLD, INK, E))
    return "".join(p)


SIGN_TONES = {
    "sun": [RED_L, RED, GOLD],
    "ankh": [LAPIS_L, TEAL_L, GOLD, LAPIS],
    "djed": [GREEN_L, TEAL_L, GOLD],
    "was": [GOLD, GOLD_L, TEAL_L],
    "eye": [LAPIS, TEAL, GOLD_D],
    "reed": [GREEN, GREEN_L, TEAL],
    "water": ["#2f6689", "#356f8d"],
    "mouth": [RED_L, "#b35a3e"],
    "loaf": [GOLD_L, "#d8b47a", GOLD],
    "basket": [GOLD, RED_L, TEAL_L],
    "house": [TEAL, LAPIS_L, LAPIS],
    "arm": [RED_L, SKIN, GOLD],
    "legs": [RED_L, SKIN_D],
    "cobra": [GOLD, GOLD_L, GREEN_L],
    "feather": [LAPIS_L, TEAL_L, "#7b9aa9"],
    "lotus": [LAPIS_L, TEAL_L, "#8aa9b8"],
    "owl": [GOLD, "#b89a63", GOLD_L],
    "falcon": [GOLD, TEAL_L],
    "bee": [GOLD, GOLD_L, "#b89a63"],
    "flag": [TEAL_L, RED_L, LAPIS_L],
    "nefer": [LAPIS_L, TEAL_L],
    "scarab": [TEAL, LAPIS_L, GREEN],
    "hand": [GOLD_L, SKIN_L],
    "snake": [GREEN_L, TEAL_L],
    "shen": [GOLD, GOLD_L, RED_L],
    "shrine": [LAPIS_L, TEAL_L, RED_L],
    "sieve": [GOLD, "#d8b47a", TEAL_L],
}


def draw_sign(name, cx, cy, s=1.0, tone=None):
    return group(sign_paths(name, tone), f"translate({n(cx)} {n(cy)}) scale({n(s)})")


# 出现频率（近似真实铭文里的常见符号）
SIGN_POOL = [
    "sun", "ankh", "djed", "was", "eye", "reed", "water", "mouth", "loaf", "basket",
    "house", "arm", "legs", "cobra", "feather", "lotus", "owl", "falcon", "bee", "flag",
    "nefer", "scarab", "hand", "snake", "shen", "shrine", "sieve",
    "water", "water", "loaf", "reed", "ankh", "djed", "eye", "owl", "basket", "mouth",
    "sun", "cobra", "feather", "lotus", "water", "arm", "legs", "falcon", "flag", "nefer",
]


def text_column(x, y0, y1, seed, step=27, width=29, s=0.94, cartouche=True):
    """竖排圣书字栏：细蓝线分隔、彩色符号、偶夹王名圈。"""
    rnd = random.Random(seed)
    out = []
    n_rows = int((y1 - y0) // step) + 1
    out.append(line(x - width / 2, y0 - 9, x - width / 2, y0 + (n_rows - 1) * step + 9,
                    "#3c5d76", 1.5, 'opacity="0.78"'))
    out.append(line(x - width / 2, y0 - 11, x + width / 2 - 3, y0 - 11, RED, 1.6, 'opacity="0.8"'))
    out.append(line(x - width / 2, y0 + (n_rows - 1) * step + 11, x + width / 2 - 3, y0 + (n_rows - 1) * step + 11, RED, 1.6, 'opacity="0.8"'))
    rows = []
    i = 0
    prev = None
    while i < n_rows:
        # 每栏在大约 1/3 或 2/3 高度处放一个王名圈（占三行）
        place_cart = cartouche and i >= 3 and i + 3 <= n_rows and (i == 4 or i == n_rows - 5 or (i == n_rows // 2 and rnd.random() < 0.4))
        if place_cart:
            names = []
            for k in range(3):
                cand = rnd.choice(SIGN_POOL)
                while cand == prev or cand in ("water", "sieve", "shrine"):
                    cand = rnd.choice(SIGN_POOL)
                names.append(cand); prev = cand
            cy0 = y0 + i * step
            cy_mid = cy0 + step
            # 王名圈：圆头长椭圆 + 底部横杠
            hh = step * 3 + 6
            out.append(path(f"M {n(x - 10.5)},{n(cy_mid)} C {n(x - 11.5)},{n(cy0 - 8)} {n(x + 11.5)},{n(cy0 - 8)} {n(x + 10.5)},{n(cy_mid)} C {n(x + 11.5)},{n(cy0 + hh + 4)} {n(x - 11.5)},{n(cy0 + hh + 4)} {n(x - 10.5)},{n(cy_mid)} Z", "none", GOLD_D, 2.3))
            out.append(path(f"M {n(x - 10.5)},{n(cy_mid)} C {n(x - 11.5)},{n(cy0 - 8)} {n(x + 11.5)},{n(cy0 - 8)} {n(x + 10.5)},{n(cy_mid)} C {n(x + 11.5)},{n(cy0 + hh + 4)} {n(x - 11.5)},{n(cy0 + hh + 4)} {n(x - 10.5)},{n(cy_mid)} Z", "none", GOLD_L, 1.0))
            out.append(line(x - 12.5, cy0 + hh + 10, x + 12.5, cy0 + hh + 10, GOLD_D, 2.0))
            for k, nm in enumerate(names):
                tone = rnd.choice(SIGN_TONES.get(nm, [None]))
                out.append(draw_sign(nm, x, y0 + (i + k) * step, 0.75, tone))
            i += 3
            continue
        cand = rnd.choice(SIGN_POOL)
        guard = 0
        while cand == prev and guard < 8:
            cand = rnd.choice(SIGN_POOL); guard += 1
        prev = cand
        tone = rnd.choice(SIGN_TONES.get(cand, [None]))
        out.append(draw_sign(cand, x + rnd.uniform(-1.0, 1.0), y0 + i * step, s * rnd.uniform(0.93, 1.05), tone))
        i += 1
    return "".join(out)


def build_text_columns():
    out = []
    outer_y = 112 if PLAIN_TOP else 154
    wing_l_y = 214 if PLAIN_TOP else 244
    wing_r_y = 212 if PLAIN_TOP else 242
    # 左侧四栏
    for k, xx in enumerate((134, 162, 190, 218)):
        out.append(text_column(xx, outer_y, 770, seed=110 + k))
    # 国王与供桌之间两栏（从翼尖下方起）
    for k, xx in enumerate((548, 576)):
        out.append(text_column(xx, wing_l_y, 768, seed=210 + k))
    # 供桌与神龛之间四栏
    for k, xx in enumerate((912, 940, 968, 996)):
        out.append(text_column(xx, wing_r_y, 768, seed=310 + k))
    # 神龛右侧三栏
    for k, xx in enumerate((1456, 1484, 1512)):
        out.append(text_column(xx, outer_y, 770, seed=410 + k))
    return "".join(out)


# ==========================================================================
# 三、带翼日轮（Behdety，丹德拉/帝王谷神庙檐口常见母题）
# ==========================================================================
def _feather(root, length, width, tilt, fill, shaft_col="#f0dfb9"):
    """指向 +y 的圆头羽毛；tilt 为顺时针角度。"""
    hw = width / 2
    r = hw * 1.05
    d = (f"M {n(-hw)},-6 L {n(-hw)},{n(length - r)} Q {n(-hw)},{n(length)} 0,{n(length)} "
         f"Q {n(hw)},{n(length)} {n(hw)},{n(length - r)} L {n(hw)},-6 Z")
    g = [path(d, fill, "#3d2b1c", 1.15)]
    if shaft_col:
        g.append(line(0, -4, 0, length - 2.2, shaft_col, 0.85, 'opacity="0.55"'))
    return group(g, f"translate({n(root[0])} {n(root[1])}) rotate({n(tilt)})")


def _wing_right_parts():
    """右翼：x 832→1038，以中心 (800,170) 的日轮为根。"""
    p0, p1, p2, p3 = (832, 161), (902, 136), (974, 138), (1038, 150)
    out = []
    # 1) 初级飞羽（最外层长羽，蓝/孔雀蓝交替）
    prim_cols = [LAPIS, "#3c678a", TEAL_D, LAPIS_L, "#345d83"]
    u = 0.0
    k = 0
    while u <= 1.0001:
        pt = cubic_pt(p0, p1, p2, p3, u)
        length = 57 - 25 * (u ** 0.9)
        width = 11.2 - 1.6 * u
        tilt = -(6 + 23 * u)
        out.append(_feather((pt[0], pt[1] + 5.5), length, width, tilt, prim_cols[k % len(prim_cols)], "#d7c59e"))
        u += 0.0625
        k += 1
    # 2) 次级飞羽（中层，暖赭/红/绿/金交替，稍短）
    sec_cols = [GOLD, TEAL_L, RED_L, "#c4a15f", GREEN_L, "#c98a55", LAPIS_L]
    u = -0.01
    k = 0
    while u <= 0.84:
        pt = cubic_pt(p0, p1, p2, p3, u)
        length = 35 - 15 * u
        width = 9.8 - 1.4 * u
        tilt = -(3 + 16 * u)
        out.append(_feather((pt[0], pt[1] + 1.5), length, width, tilt, sec_cols[k % len(sec_cols)], "#4a3020"))
        u += 0.070
        k += 1
    # 3) 小覆羽（最上层一排，红/金/蓝/绿的小圆羽）
    cov_cols = [RED_L, GOLD_L, LAPIS_L, GREEN_L, RED, TEAL_L, GOLD]
    u = -0.02
    k = 0
    while u <= 0.92:
        pt = cubic_pt(p0, p1, p2, p3, u)
        length = 19 - 5 * u
        width = 8.4 - 0.8 * u
        tilt = -(1 + 11 * u)
        out.append(_feather((pt[0], pt[1] - 0.5), length, width, tilt, cov_cols[k % len(cov_cols)], "#523420"))
        u += 0.072
        k += 1
    # 4) 翼前缘金边（两条细线：深赭描边 + 金色填心 + 金红内缘）
    pts = [cubic_pt((829, 161), p1, p2, (1041, 151), i / 24) for i in range(25)]
    d = "M " + " L ".join(f"{n(x)},{n(y)}" for x, y in pts)
    out.append(path(d, "none", SEPIA, 5.6))
    out.append(path(d, "none", GOLD, 3.3))
    out.append(path(d, "none", GOLD_L, 1.0, 'opacity="0.8"'))
    pts2 = [(x, y + 3.4) for x, y in pts]
    out.append(path("M " + " L ".join(f"{n(x)},{n(y)}" for x, y in pts2), "none", RED, 1.35, 'opacity="0.9"'))
    # 翼尖小卷钩
    out.append(path("M 1038,150 C 1044,151 1046,156 1042,161 C 1040,163 1037,163 1035,161", "none", GOLD, 3.0))
    return "".join(out)


def _uraeus(cx, cy, side=1, s=1.0):
    """日轮下方的圣蛇（乌赖乌斯），金身、细线、红眼。side=1 为右侧。"""
    g = []
    # 盘曲的身体
    g.append(stroke_double("M -2,1 C 9,9 8,19 -4,20 C -15,21 -18,29 -10,32 C -2,35 8,30 12,24", GOLD, 3.5, SEPIA, 1.2))
    # 眼镜蛇兜帽与头部
    g.append(path("M 9,11 C 15,7 23,11 22,19 C 21,24 15,26 10,23 C 6,20 6,14 9,11 Z", GOLD_L, SEPIA, 1.4))
    g.append(path("M 12,13 C 16,12 19,15 18,19 C 17,22 14,22 12,20", "none", RED, 1.1))
    g.append(ellipse(19.5, 16.5, 4.6, 3.2, GOLD_L, SEPIA, 1.3, 'transform="rotate(14 19.5 16.5)"'))
    g.append(circle(21.0, 15.8, 1.05, RED_D))
    g.append(path("M 23.4,16.5 L 27.4,15.6 M 24,18.6 L 27.6,19.4", "none", RED_D, 1.0))
    # 腹部横纹
    for yy in (17.2, 22.0, 26.8, 30.0):
        g.append(path(f"M -7,{yy} Q -1,{yy + 1.4} 5,{yy - 1.2}", "none", GOLD_D, 0.9, 'opacity="0.8"'))
    tr = f"translate({n(cx)} {n(cy)}) scale({n(side * s)} {n(s)})"
    return group(g, tr)


def build_winged_sun():
    cx, cy = 800, 170
    out = []
    right = _wing_right_parts()
    out.append(right)
    out.append(group(right, f"translate({2 * cx} 0) scale(-1 1)"))
    # 日轮：金环 + 红盘
    out.append(circle(cx, cy, 34.5, GOLD, SEPIA, 2.0))
    out.append(circle(cx, cy, 29.0, "none", GOLD_L, 1.6))
    out.append(circle(cx, cy, 25.5, "url(#sunDisk)", SEPIA, 1.8))
    # 左右两条圣蛇
    out.append(_uraeus(cx - 29, cy + 17, -1, 0.92))
    out.append(_uraeus(cx + 29, cy + 17, 1, 0.92))
    if PLAIN_TOP:
        return group(out, "translate(0 -24)")
    return "".join(out)


# ==========================================================================
# 五、人物：共用的新王国侧脸单元（严格侧面 + 正面杏眼）
# ==========================================================================
def face_unit(skin_fill, skin_l, skin_d, line_col, lip_col="#8a3b2b", iris_col="#4a2e1c"):
    """经典头部的局部坐标 (0,0) 约在颅腔中心，面朝 +x。"""
    p = []
    # 侧脸轮廓：额—眉弓—鼻梁—鼻尖—人中—上下唇—颏—下颌—颧后
    face_d = ("M 18,-42 C 27,-40 33,-33 33,-25 C 33,-21 31,-18 34,-14 "
              "C 39,-8 50,4 53,12 C 54,16 51,19 47,19 C 44,19 43,20 43,23 "
              "C 46,24 48,26 48,28 C 46,30 44,31 45,33 C 47,35 47,37 46,39 "
              "C 44,41 43,43 43,46 C 43,51 39,55 33,53 C 27,51 20,48 14,43 "
              "C 8,38 3,34 -1,27 C -3,23 -4,17 -5,11 C -10,2 -24,-6 -25,-22 "
              "C -26,-34 -14,-42 0,-43 C 6,-44 12,-43 18,-42 Z")
    # 平涂轮廓：下颌与面颊不施明暗，只用轮廓线表现结构
    p.append(path(face_d, skin_fill, line_col, 1.9))
    # 耳（耳轮、对耳轮、耳屏）
    ear = "M -5,1 C -11,-1 -17,4 -17,12 C -17,20 -12,27 -6,26 C -2,25 -1,21 -3,18 C 1,15 2,10 1,5 C 0,2 -2,1 -5,1 Z"
    p.append(path(ear, skin_fill, line_col, 1.6))
    p.append(path("M -7,5 C -11,7 -12,12 -10,17 C -9,20 -6,22 -4,20 C -3,17 -4,14 -2,12", "none", line_col, 1.1))
    p.append(path("M -4,10 Q -1,11 -1,14", "none", line_col, 1.1))
    # 杏眼：眼白、虹膜、瞳孔、上下眼线、延长眼尾
    p.append(path("M 11,-5 C 17,-11 30,-11 39,-4 C 32,2 19,2 11,-5 Z", WHITE, INK, 1.2))
    p.append(circle(26, -4.2, 3.2, iris_col, INK, 0.8))
    p.append(circle(26.3, -4.2, 1.5, INK))
    p.append(path("M 9,-4 C 15,-12 30,-12 40,-4", "none", INK, 2.3))
    p.append(path("M 9,-4 L 5,-3", "none", INK, 1.5))
    p.append(path("M 39,-4 C 43,-4 46,-6 49,-9", "none", INK, 1.9))
    p.append(path("M 13,-2.5 C 20,1.5 32,1 38,-4", "none", INK, 0.9, 'opacity="0.8"'))
    # 眉（实心柳叶眉）
    p.append(path("M 7,-14 C 18,-21 33,-19 44,-10 C 32,-16 20,-16 10,-12 Z", INK))
    # 鼻孔与唇
    p.append(path("M 46,15 C 48,12.5 50,13 51,15.5", "none", line_col, 1.1))
    # 双唇以赭红颜料平涂，边缘由细线勾勒
    p.append(path("M 46,25 C 44,26 40,27 37,29.5 C 40,30.8 44,30.6 47,29.4 C 48,28 47,26 46,25 Z", lip_col, line_col, 1.0))
    p.append(path("M 45,32 C 42,32 38.5,33 36,34.8 C 38,37.6 42.5,37.4 45.2,36.2 C 46,35 46,33.2 45,32 Z", lip_col, line_col, 1.0))
    p.append(path("M 48,29.2 C 45,30.5 41,31 37,29.8", "none", line_col, 1.2))
    return p


def uraeus_small(x, y, s=1.0, flip=False):
    """人物额前的小型金圣蛇。"""
    g = []
    g.append(stroke_double("M 0,4 C -6,0 -7,-7 -2,-13 C 2,-18 8,-18 10,-12", GOLD, 3.0, SEPIA, 1.0))
    g.append(path("M 3,-22 C 9,-26 16,-23 16,-16 C 16,-10 10,-8 5,-11 C 1,-15 0,-19 3,-22 Z", GOLD_L, SEPIA, 1.2))
    g.append(path("M 6,-20 C 10,-21 12,-18 12,-15 C 11,-12 8,-12 6,-14", "none", RED, 1.0))
    g.append(ellipse(13.8, -16.4, 3.7, 2.6, GOLD_L, SEPIA, 1.1))
    g.append(circle(15.2, -17.0, 0.85, RED_D))
    g.append(path("M 17.2,-16.4 L 20,-17.0 M 17.4,-15.2 L 20,-14.6", "none", RED_D, 0.85))
    g.append(path("M -1,1 C 4,2 6,0 8,-3", "none", GOLD_D, 0.9, 'opacity="0.8"'))
    tr = f"translate({n(x)} {n(y)}) scale({n(-s if flip else s)} {n(s)})"
    return group(g, tr)


def arm_band(cx, cy, dx, dy, half, col=GOLD, accent=LAPIS, width=2.6):
    """跨过肢体的臂钏/腕钏。dx,dy 为单位垂直方向向量。"""
    x1, y1 = cx - dx * half, cy - dy * half
    x2, y2 = cx + dx * half, cy + dy * half
    out = [line(x1, y1, x2, y2, SEPIA, 9.0), line(x1, y1, x2, y2, col, 6.6)]
    # 内嵌彩色细线
    xm, ym = cx, cy
    out.append(line(x1 * 0.82 + xm * 0.18, y1 * 0.82 + ym * 0.18, x2 * 0.82 + xm * 0.18, y2 * 0.82 + ym * 0.18, accent, width))
    out.append(line(x1 * 0.62 + xm * 0.38, y1 * 0.62 + ym * 0.38, x2 * 0.62 + xm * 0.38, y2 * 0.62 + ym * 0.38, RED, 1.3))
    return "".join(out)


# ==========================================================================
# 六、献祭的王者：站立、近臂举香炉、远臂持瓦斯权杖
# ==========================================================================
def build_king_local():
    out = []
    # ---------- 瓦斯权杖（远手持握，竖直落在脚边） ----------
    sx = 9
    out.append(line(sx, -548, sx, -12, SEPIA, 7.0))
    out.append(line(sx, -548, sx, -12, GOLD, 4.0))
    # 分叉杖脚
    out.append(path("M 9,-32 L -7,2 L -2,4 L 9,-20 L 20,4 L 25,2 Z", GOLD, SEPIA, 1.5))
    # 杖首：塞特兽首剪影
    out.append(path("M 9,-548 L 9,-566 C 6,-574 8,-583 16,-585 L 16,-596 L 21,-586 C 29,-586 36,-582 39,-575 L 39,-568 L 34,-566 L 33,-559 C 30,-552 23,-549 17,-550 L 17,-542 Z", GOLD, SEPIA, 1.6))
    out.append(circle(23, -578, 1.25, INK))
    out.append(path("M 38,-570 L 42,-568 M 34,-566 L 37,-563", "none", SEPIA, 1.1))
    # 杖首下的蓝红绑带
    out.append(line(4.5, -548, 13.5, -548, SEPIA, 5.2)); out.append(line(4.5, -548, 13.5, -548, LAPIS, 3.2))
    out.append(line(4.5, -542.5, 13.5, -542.5, SEPIA, 4.8)); out.append(line(4.5, -542.5, 13.5, -542.5, RED, 2.8))

    # ---------- 远臂（沿背下垂，握杖） ----------
    out.append(path("M 2,-562 C -8,-535 -10,-498 -6,-472 C -4,-448 -2,-418 2,-400 L 19,-398 C 22,-425 18,-452 22,-474 C 28,-508 28,-540 26,-562 Z", SKIN_D, SKIN_LN, 1.8))
    out.append(path("M 15,-470 C 17,-462 17,-454 15,-446", "none", SKIN_LN, 1.0, 'opacity="0.85"'))
    # 远手：四指握住杖杆
    palm = "M 2,-404 C 1,-398 3,-389 8,-384 C 13,-380 21,-382 24,-388 C 27,-394 25,-402 21,-406 Z"
    out.append(path(palm, SKIN_D, SKIN_LN, 1.6))
    for k, yy in enumerate((-399.0, -392.5, -386.0, -380.0)):
        xx1 = 5 + k * 0.3
        out.append(path(f"M {n(xx1)},{n(yy)} C {n(xx1 + 6)},{n(yy - 1.6)} {n(xx1 + 13)},{n(yy - 1.2)} {n(xx1 + 18.5)},{n(yy + 1.0)} C {n(xx1 + 20)},{n(yy + 4.2)} {n(xx1 + 14)},{n(yy + 5.6)} {n(xx1 + 8)},{n(yy + 5.0)} C {n(xx1 + 3)},{n(yy + 4.6)} {n(xx1 - 1)},{n(yy + 3.0)} {n(xx1)},{n(yy)} Z", SKIN, SKIN_LN, 1.15))
    out.append(path("M 8,-405 C 12,-410 19,-411 23,-407 C 27,-403 24,-398 19,-399 C 14,-400 9,-402 8,-405 Z", SKIN, SKIN_LN, 1.15))
    out.append(arm_band(12, -444, 1.0, -0.06, 11.5, GOLD, LAPIS))

    # ---------- 双腿（修长，膝、踝、脚趾分明） ----------
    far_leg = ("M 42,-300 C 36,-272 35,-250 38,-226 C 38,-190 42,-130 44,-86 "
               "C 45,-62 42,-38 38,-22 C 37,-14 42,-8 50,-5 L 140,-1.5 "
               "C 154,-1 162,-5 160,-12 C 158,-18 150,-20 140,-19 L 70,-19 "
               "C 65,-26 65,-48 68,-74 C 74,-122 78,-178 76,-224 C 76,-250 84,-274 86,-300 Z")
    near_leg = ("M 66,-300 C 60,-272 59,-250 62,-226 C 62,-190 68,-132 70,-88 "
                "C 71,-64 68,-42 65,-24 C 64,-14 69,-8 77,-5 L 174,-1.5 "
                "C 188,-1 197,-5 195,-12 C 193,-18 185,-21 175,-20 L 96,-20 "
                "C 91,-28 91,-48 94,-74 C 100,-122 104,-178 102,-224 C 102,-250 110,-274 112,-300 Z")
    out.append(path(far_leg, "#9a5437", SKIN_LN, 1.9))
    # 远腿：仅保留足趾与踝部的轮廓刻线
    out.append(path("M 49,-4 L 48,-16 M 57,-3.5 L 57,-15 M 65,-3 L 66,-13", "none", SKIN_LN, 1.0, 'opacity="0.75"'))
    out.append(path("M 69,-21 Q 64,-28 67,-38", "none", SKIN_LN, 1.1))
    out.append(path(near_leg, SKIN, SKIN_LN, 2.0))
    # 近腿：膝、踝与足趾的轮廓刻线，不做受光面
    out.append(path("M 82,-262 C 96,-256 100,-246 102,-230", "none", SKIN_LN, 1.2, 'opacity="0.9"'))
    out.append(path("M 78,-246 Q 86,-236 82,-224", "none", SKIN_LN, 1.15, 'opacity="0.9"'))
    out.append(path("M 76,-5.5 L 75,-19 M 86,-5 L 86,-18.5 M 96,-4.5 L 96,-17 M 106,-4 L 107,-15 M 115,-3.6 L 116,-13", "none", SKIN_LN, 1.05, 'opacity="0.8"'))
    out.append(path("M 100,-21 Q 93,-30 97,-42", "none", SKIN_LN, 1.1))
    out.append(path("M 151,-1.2 Q 150,-9 144,-17", "none", SKIN_LN, 1.0, 'opacity="0.5"'))

    # ---------- 颈与躯干 ----------
    out.append(path("M 42,-618 C 45,-604 44,-590 42,-574 L 82,-574 C 81,-588 80,-602 82,-614 Z", SKIN, SKIN_LN, 1.7))
    out.append(path("M 70,-600 C 69,-590 70,-583 72,-576", "none", SKIN_LN, 1.0, 'opacity="0.85"'))
    torso = ("M 42,-575 C 26,-571 10,-566 4,-554 C 0,-536 6,-510 14,-484 "
             "C 22,-460 26,-442 28,-424 L 28,-350 L 94,-350 L 92,-420 "
             "C 94,-440 99,-458 106,-478 C 113,-498 116,-522 112,-542 "
             "C 108,-560 94,-570 80,-575 Z")
    out.append(path(torso, SKIN, SKIN_LN, 1.9))
    # 胸、腹只用赭红细线勾出肌肉和肚脐，体块全部平涂
    out.append(path("M 100,-526 C 88,-512 72,-514 60,-534", "none", SKIN_LN, 1.25, 'opacity="0.9"'))
    out.append(circle(95, -516, 1.7, "#8c422a", None, 0))
    out.append(path("M 62,-562 Q 80,-554 94,-560", "none", SKIN_LN, 1.0, 'opacity="0.8"'))
    out.append(path("M 76,-450 Q 79,-443 75,-438", "none", SKIN_LN, 1.25, 'opacity="0.9"'))
    out.append(path("M 70,-400 Q 72,-370 70,-344", "none", SKIN_LN, 1.1, 'opacity="0.8"'))

    # ---------- 亚麻褶裙（shendyt） ----------
    out.append(path("M 26,-430 C 20,-398 12,-354 4,-302 C 0,-282 -2,-266 -2,-254 L 86,-266 C 92,-318 96,-380 94,-430 Z", LINEN, SEPIA, 1.75))
    # 主裙垂褶
    for k in range(15):
        t = (k + 0.5) / 15
        xt = lerp(31, 86, t)
        xb = lerp(1, 82, t)
        yy = lerp(-426, -262, t)
        out.append(path(f"M {n(xt)},-424 C {n(lerp(xt, xb, 0.4) + (t - 0.5) * 6)},{n(lerp(-424, yy, 0.4))} {n(lerp(xt, xb, 0.8) - (t - 0.5) * 3)},{n(lerp(-424, yy, 0.8))} {n(xb)},{n(yy)}", "none", "#a88756", 1.1, 'opacity="0.9"'))
    # 前襟三角褶片
    out.append(path("M 58,-429 L 96,-429 C 105,-394 123,-342 143,-286 L 111,-258 L 76,-268 C 78,-322 68,-374 58,-429 Z", LINEN, SEPIA, 1.8))
    for k in range(9):
        t = (k + 0.5) / 9
        xt = lerp(62, 94, t)
        xb = lerp(79, 138, t)
        yb = lerp(-266, -285, t)
        out.append(path(f"M {n(xt)},-424 C {n(lerp(xt, xb, 0.45) + 4)},{n(lerp(-424, yb, 0.45))} {n(lerp(xt, xb, 0.8))},{n(lerp(-424, yb, 0.8))} {n(xb)},{n(yb)}", "none", "#ad8b59", 1.15, 'opacity="0.9"'))
    # 前襟下摆金边
    out.append(path("M 76,-268 L 111,-258 L 143,-286", "none", GOLD, 2.6))
    out.append(path("M 77,-265 L 111,-255 L 141,-282", "none", RED, 1.2))
    # 正中饰带（蓝/红/金分节）与流苏
    x0, y0, x1, y1 = 74, -427, 113, -266
    for k in range(8):
        t0, t1 = k / 8, (k + 1) / 8
        xa, ya = lerp(x0, x1, t0), lerp(y0, y1, t0)
        xb, yb = lerp(x0, x1, t1), lerp(y0, y1, t1)
        wdt = 11
        pts = [(xa - wdt / 2, ya), (xa + wdt / 2, ya), (xb + wdt / 2, yb), (xb - wdt / 2, yb)]
        cc = [LAPIS, RED, GOLD_L, TEAL][k % 4]
        out.append(path(poly(pts), cc, SEPIA, 1.15))
        # 金珠分隔
        out.append(line(xb - wdt / 2, yb, xb + wdt / 2, yb, GOLD_L, 1.2))
    # 两条流苏
    for tx, ty in ((106, -263), (118, -268)):
        out.append(path(f"M {tx},{ty} L {tx - 1},{ty + 12}", "none", SEPIA, 3.4))
        out.append(path(f"M {tx},{ty} L {tx - 1},{ty + 12}", "none", GOLD, 1.8))
        out.append(path(f"M {tx - 1},{ty + 10} C {tx - 6},{ty + 18} {tx - 5},{ty + 27} {tx - 2},{ty + 32} L {tx + 5},{ty + 31} C {tx + 6},{ty + 22} {tx + 4},{ty + 15} {tx + 1},{ty + 10} Z", GOLD, SEPIA, 1.15))
        for fx in range(-3, 5, 2):
            out.append(line(tx + fx * 0.8, ty + 15, tx + fx, ty + 30, GOLD_D, 0.9))
    # 腰带
    out.append(path("M 25,-438 C 46,-444 74,-444 96,-438 L 95,-424 C 72,-430 48,-430 26,-424 Z", GOLD, SEPIA, 1.7))
    for xx, cc in ((33, LAPIS), (45, RED), (57, LAPIS_L), (69, GOLD_L), (81, RED)):
        out.append(rect(xx, -437.5, 8, 10.5, cc, 1.2, SEPIA, 1.0))
    out.append(circle(75, -425.5, 4.2, GOLD_L, SEPIA, 1.1))
    out.append(path("M 71,-425 Q 75,-431 79,-425 M 72,-423 Q 75,-418 78,-423", "none", RED, 1.0))

    # ---------- 宽项圈（wesekh）：多排彩色珠饰 ----------
    collar = [
        ("M 2,-562 C 12,-538 36,-522 60,-520 C 84,-522 104,-539 114,-562", LAPIS, 9.5),
        ("M 10,-565 C 20,-545 40,-531 60,-530 C 80,-531 98,-546 107,-564", RED, 6.2),
        ("M 17,-568 C 26,-551 43,-539 60,-538 C 77,-539 92,-552 100,-566", TEAL_L, 5.6),
        ("M 24,-571 C 32,-557 45,-547 60,-546 C 75,-547 87,-558 94,-569", GOLD_L, 5.2),
        ("M 31,-574 C 38,-562 48,-554 60,-553 C 72,-554 82,-563 88,-573", LAPIS_L, 4.4),
    ]
    for d, cc, ww in collar:
        out.append(path(d, "none", SEPIA, ww + 2.6))
        out.append(path(d, "none", cc, ww))
    # 珠粒/金点与外侧水滴坠
    out.append(path("M 2,-562 C 12,-538 36,-522 60,-520 C 84,-522 104,-539 114,-562", "none", GOLD_L, 2.2, 'stroke-dasharray="0.6 7.2"'))
    out.append(path("M 17,-568 C 26,-551 43,-539 60,-538 C 77,-539 92,-552 100,-566", "none", GOLD_L, 1.9, 'stroke-dasharray="0.5 6.4"'))
    out.append(path("M 10,-565 C 20,-545 40,-531 60,-530 C 80,-531 98,-546 107,-564", "none", "#e5c98e", 1.4, 'stroke-dasharray="0.4 8.6"'))
    for k in range(13):
        t = (k + 0.5) / 13
        # 沿外弧摆坠
        ang = math.pi * (0.08 + 0.84 * t)
        cx0 = 60 - math.cos(ang) * 58
        cy0 = -556 + math.sin(ang) * 31 + 4
        col_drop = TEAL if k % 2 else LAPIS_L
        out.append(ellipse(cx0, cy0 + 4.5, 2.2, 4.6, col_drop, SEPIA, 0.9))
        out.append(circle(cx0, cy0, 1.5, GOLD_L, SEPIA, 0.6))
    # ---------- 近臂（举香炉） ----------
    arm_d = ("M 92,-560 C 110,-555 120,-532 128,-510 C 134,-492 140,-480 147,-472 "
             "C 153,-466 160,-470 168,-478 C 176,-486 182,-494 189,-501 L 195,-512 "
             "C 185,-522 175,-520 167,-514 C 159,-508 153,-498 148,-490 "
             "C 144,-483 139,-483 135,-490 C 128,-503 121,-520 115,-538 C 109,-551 101,-558 92,-560 Z")
    out.append(path(arm_d, SKIN, SKIN_LN, 1.95))
    # 肘窝用一条细线表示转折，不作受光
    out.append(path("M 140,-481 C 143,-484 146,-483 149,-480", "none", SKIN_LN, 1.15, 'opacity="0.9"'))
    out.append(path("M 133,-494 C 136,-486 142,-480 150,-475", "none", SKIN_LN, 1.2, 'opacity="0.85"'))
    # 臂钏（上臂）与腕钏
    out.append(arm_band(111, -527, 0.84, -0.54, 15.5, GOLD, LAPIS, 2.4))
    out.append(arm_band(188.5, -507, 0.63, 0.78, 11.0, GOLD_L, TEAL, 2.2))
    # 腕钏金珠
    out.append(circle(190, -506, 1.6, RED, SEPIA, 0.6))
    out.append(circle(186, -509.5, 1.3, GOLD_L, SEPIA, 0.6))

    # ---------- 香炉与香烟 ----------
    # 烟（在一切之上、半透明）
    for dx, top, ww, op in ((0, -690, 2.6, 0.78), (-6, -662, 1.9, 0.68), (7, -652, 1.6, 0.60)):
        d = (f"M {n(216 + dx)},{n(-578)} C {n(209 + dx)},{n(-598)} {n(226 + dx)},{n(-612)} {n(217 + dx)},{n(-632)} "
             f"C {n(209 + dx)},{n(-648)} {n(225 + dx)},{n(-664)} {n(218 + dx)},{n(top)}")
        out.append(path(d, "none", "#f1e6d0", ww, f'opacity="{op:.2f}"'))
    # 香炉：金碗、红蓝珠边
    out.append(path("M 191,-553 C 194,-541 203,-535 216,-535 C 229,-535 238,-541 241,-553 Z", GOLD, SEPIA, 1.7))
    out.append(ellipse(216, -553, 25, 5.0, GOLD_L, SEPIA, 1.5))
    out.append(path("M 196,-547 C 204,-541 228,-541 236,-547", "none", LAPIS, 1.8))
    out.append(path("M 200,-543 Q 216,-538 232,-543", "none", "#b84a32", 1.2, 'stroke-dasharray="1 5"'))
    for dx in (-17, -9, 0, 9, 17):
        out.append(circle(216 + dx, -553 + abs(dx) * 0.055, 1.6, [RED_L, TEAL, GOLD_D, LAPIS_L][(dx + 20) // 9 % 4], SEPIA, 0.55))
    # 香堆、火焰
    out.append(path("M 204,-556 C 206,-565 210,-568 216,-570 C 222,-568 226,-565 228,-556 C 222,-551 210,-551 204,-556 Z", "#8f4a2c", SEPIA, 1.2))
    out.append(path("M 209,-561 Q 216,-567 223,-561 M 211,-557 Q 216,-561 221,-557", "none", GOLD_L, 0.9))
    out.append(path("M 216,-569 C 211,-576 213,-582 218,-589 C 223,-583 225,-577 219,-570 Z", "#c4542d", SEPIA, 1.1))
    out.append(path("M 217,-572 C 215,-577 217,-581 219,-584 C 221,-580 221,-576 218,-572 Z", GOLD_L, None, 0))

    # ---------- 近手托炉 ----------
    palm2 = ("M 183,-510 C 187,-523 198,-534 210,-539 C 219,-542 227,-535 224,-526 "
             "C 221,-516 211,-509 200,-502 C 193,-497 185,-502 183,-510 Z")
    out.append(path(palm2, SKIN, SKIN_LN, 1.7))
    # 拇指
    out.append(path("M 195,-514 C 198,-522 203,-533 202,-542 C 202,-547 209,-547 211,-540 C 213,-531 209,-519 203,-511 Z", SKIN, SKIN_LN, 1.3))
    # 托住炉底的弯指
    for dy in (0, 4.4, 8.8):
        out.append(path(f"M 203,{n(-525 + dy)} C 211,{n(-527 + dy)} 220,{n(-527 + dy)} 226,{n(-523 + dy)} C 230,{n(-519 + dy)} 227,{n(-515 + dy)} 222,{n(-517 + dy)} C 216,{n(-519 + dy)} 208,{n(-519 + dy)} 203,{n(-519 + dy)} Z", SKIN, SKIN_LN, 1.1))
    out.append(path("M 190,-513 Q 196,-515 201,-512", "none", SKIN_LN, 1.0))

    # ---------- 头部：假发、脸、额饰、假胡须 ----------
    hood = ("M 24,-54 C 4,-58 -22,-52 -36,-36 C -46,-24 -46,-6 -41,10 C -38,22 -36,36 -34,48 "
            "L -36,80 C -36,91 -25,97 -14,93 C -6,90 -4,82 -8,74 L -16,56 C -20,44 -19,30 -17,18 "
            "C -15,6 -5,-6 8,-14 C 18,-20 26,-28 28,-37 C 28,-45 27,-51 24,-54 Z")
    head = []
    wig = []
    wig.append(path(hood, "#211812", "#1b130e", 1.8))
    # 发卷肌理（裁切在假发范围内）
    curls = []
    for r in range(18):
        yy = -50 + r * 8.0
        for k in range(9):
            xx = -44 + k * 8.6 + (4.3 if r % 2 else 0)
            curls.append(path(f"M {n(xx)},{n(yy)} q 2.8,3.8 5.6,0 M {n(xx)},{n(yy + 3.6)} q 2.8,3.8 5.6,0", "none", "#4a3625", 1.15, 'opacity="0.55"'))
    for k in range(8):
        yy = -10 + k * 12.5
        curls.append(path(f"M -33,{n(yy)} q 4,3.6 8.0,0.4 M -33,{n(yy + 4.6)} q 4,3.6 8.0,0.4", "none", "#5b4230", 1.2, 'opacity="0.6"'))
    wig.append(group(curls, extra='clip-path="url(#clipWig)"'))
    head.append(group(wig))
    # 脸
    head.extend(face_unit(SKIN, SKIN_L, SKIN_D, SKIN_LN))
    # 额前饱满的发际（覆盖前额上缘，形成真正的黑色波波假发）
    fringe = ("M 34,-39 C 30,-50 18,-56 2,-52 C -8,-48 -4,-36 5,-28 "
              "C 12,-33 20,-37 30,-36 C 32,-36 34,-37 34,-39 Z")
    head.append(path(fringe, "#211812", "#1b130e", 1.6))
    fcurls = []
    for r in range(5):
        yy = -51 + r * 5.0
        for k in range(7):
            xx = -6 + k * 5.6 + (2.8 if r % 2 else 0)
            fcurls.append(path(f"M {n(xx)},{n(yy)} q 2.1,3.0 4.2,0 M {n(xx)},{n(yy + 2.8)} q 2.1,3.0 4.2,0", "none", "#5b4230", 1.0, 'opacity="0.6"'))
    head.append(group(fcurls, extra='clip-path="url(#clipFringe)"'))
    # 金头环（细金带、蓝红嵌片）
    circ = "M 31,-38 C 19,-45 1,-48 -17,-43 C -28,-40 -39,-32 -46,-23"
    head.append(path(circ, "none", SEPIA, 6.0))
    head.append(path(circ, "none", GOLD, 4.2))
    head.append(path(circ, "none", LAPIS, 1.5, 'stroke-dasharray="3.4 7"'))
    head.append(path(circ, "none", RED, 1.5, 'stroke-dasharray="3.4 7" stroke-dashoffset="3.7"'))
    # 王名圈式样的额前圣蛇
    head.append(group([uraeus_small(0, 0, 0.90)], "translate(31 -40)"))
    out.append(group(head, "translate(60 -632)"))
    # 假胡须（辫状、金箍、下端微卷）
    beard = []
    beard.append(path("M 36,51 C 34,63 33,78 35,92 C 36,100 40,105 45,105 C 50,104 53,98 52,88 C 51,75 49,61 46,51 Z", "#2a1f18", SEPIA, 1.2))
    for xx in (38.5, 41.0, 43.5, 46.0):
        beard.append(path(f"M {xx},54 C {xx - 0.8},69 {xx - 0.6},86 {xx + 1.2},101", "none", "#6e5138", 0.85, 'opacity="0.65"'))
    beard.append(path("M 35,62 Q 41,65 48,60", "none", GOLD, 2.5))
    beard.append(path("M 35,94 Q 42,97 51,92", "none", GOLD, 2.5))
    out.append(group(beard, "translate(60 -632)"))
    return "".join(out)


def build_king_scene():
    # 全高约 700（自地面 -0 至烟/圣蛇顶），地面 808，缩放 0.88 → 顶约 192
    return (f'<clipPath id="clipWig"><path d="M 24,-54 C 4,-58 -22,-52 -36,-36 C -46,-24 -46,-6 -41,10 C -38,22 -36,36 -34,48 L -36,80 C -36,91 -25,97 -14,93 C -6,90 -4,82 -8,74 L -16,56 C -20,44 -19,30 -17,18 C -15,6 -5,-6 8,-14 C 18,-20 26,-28 28,-37 C 28,-45 27,-51 24,-54 Z"/></clipPath>'
            + '<clipPath id="clipFringe"><path d="M 34,-39 C 30,-50 18,-56 2,-52 C -8,-48 -4,-36 5,-28 C 12,-33 20,-37 30,-36 C 32,-36 34,-37 34,-39 Z"/></clipPath>'
            + group(build_king_local(), "translate(312 808) scale(0.88)"))


# ==========================================================================
# 三·B、神龛与奥西里斯（坐像）
# ==========================================================================
def osiris_green_grip(x, y, s=1.0, shaft_col=LAPIS):
    """绿色手掌拄握一根竖杖。"""
    out = []
    # 掌背与拇指
    out.append(path(f"M {n(x-15*s)},{n(y-8*s)} C {n(x-18*s)},{n(y+2*s)} {n(x-13*s)},{n(y+13*s)} {n(x-2*s)},{n(y+14*s)} "
                    f"C {n(x+10*s)},{n(y+15*s)} {n(x+16*s)},{n(y+6*s)} {n(x+13*s)},{n(y-4*s)} "
                    f"C {n(x+9*s)},{n(y-12*s)} {n(x-8*s)},{n(y-13*s)} {n(x-15*s)},{n(y-8*s)} Z", SKIN_G, SKIN_GLN, 1.6))
    out.append(path(f"M {n(x-13*s)},{n(y-5*s)} C {n(x-17*s)},{n(y-14*s)} {n(x-9*s)},{n(y-21*s)} {n(x-3*s)},{n(y-19*s)} "
                    f"C {n(x+1*s)},{n(y-17*s)} {n(x+1*s)},{n(y-12*s)} {n(x-3*s)},{n(y-10*s)} Z", SKIN_G, SKIN_GLN, 1.3))
    # 四根卷握的手指
    for k in range(4):
        yy = y - 8.5*s + k * 5.6*s
        out.append(path(f"M {n(x-14*s)},{n(yy)} C {n(x-6*s)},{n(yy-3.4*s)} {n(x+7*s)},{n(yy-3.2*s)} {n(x+14*s)},{n(yy+0.6*s)} "
                        f"C {n(x+17*s)},{n(yy+3.6*s)} {n(x+12*s)},{n(yy+6.6*s)} {n(x+6*s)},{n(yy+5.4*s)} "
                        f"C {n(x-1*s)},{n(yy+4.2*s)} {n(x-8*s)},{n(yy+4.4*s)} {n(x-14*s)},{n(yy+4.2*s)} Z", SKIN_G, SKIN_GLN, 1.2))
    # 指节只用刻线交代，不画高光
    out.append(path(f"M {n(x-8*s)},{n(y-12*s)} Q {n(x+2*s)},{n(y-15*s)} {n(x+9*s)},{n(y-10*s)}", "none", SKIN_GLN, 1.2, 'opacity="0.9"'))
    return "".join(out)


def build_shrine_back():
    """神龛后部：龛内暗底、台基、檐口与檐顶小圣蛇。世界坐标。"""
    out = []
    # 龛内与墙面同色平涂，不制造明暗进深
    # 台基
    out.append(rect(1074, 790, 360, 18, "#c2944d", 0, SEPIA, 2.2))
    out.append(rect(1088, 782, 332, 10, GOLD, 0, SEPIA, 1.8))
    for xx in range(1100, 1410, 28):
        out.append(rect(xx, 794, 18, 10, LAPIS if (xx // 28) % 2 else RED, 0, SEPIA, 0.9, 'opacity="0.85"'))
    # 檐口（凹弧形 cavetto，上宽下窄）
    cor = "M 1094,186 C 1100,176 1088,160 1072,150 L 1436,150 C 1420,160 1408,176 1414,186 Z"
    out.append(path(cor, "#c69a53", SEPIA, 2.3))
    # 檐口分层彩带
    out.append(path("M 1074,152 L 1434,152", "none", GOLD, 3.2))
    out.append(path("M 1082,162 L 1426,162", "none", LAPIS, 5.0))
    out.append(path("M 1082,162 L 1426,162", "none", LAPIS_D, 0.9, 'stroke-dasharray="2 4"'))
    out.append(path("M 1088,170 L 1420,170", "none", RED, 3.0))
    out.append(path("M 1090,176 L 1418,176", "none", GOLD, 2.4))
    # 檐口立面的竖条彩绘（象形装饰）
    cols = [LAPIS, RED, GOLD, TEAL, LAPIS_L]
    for i, xx in enumerate(range(1092, 1408, 15)):
        out.append(rect(xx, 178, 10.5, 7.5, cols[i % len(cols)], 0, SEPIA_L, 0.7, 'opacity="0.9"'))
    # 檐顶一排小圣蛇（uraei）
    for i, xx in enumerate((1086, 1132, 1178, 1240, 1302, 1364, 1410)):
        flip = i in (0, 6)
        body = []
        body.append(path("M 0,0 C -5,-3 -6,-8 -3,-11 C 0,-14 4,-13 5,-10 C 6,-6 3,-3 0,-4 C -2,-4 -2,-7 0,-8", "none", GOLD, 2.4))
        body.append(path("M -3,-11 C -5,-17 0,-20 4,-18 C 8,-16 8,-11 4,-10 Z", GOLD, SEPIA, 1.0))
        body.append(circle(2.5, -14.5, 0.7, INK))
        out.append(group(body, f"translate({xx} 150) scale({-0.9 if flip else 0.9} 0.9)"))
    return "".join(out)


def build_shrine_front():
    """神龛前部：两根基座纸莎草束柱，框住神像。世界坐标。"""
    out = []
    for cx in (1114, 1396):
        g = []
        # 柱身基色
        g.append(path("M -13,232 L -13,778 L 13,778 L 13,232 Z", GOLD, SEPIA, 2.0))
        # 凹槽（束茎棱线）
        for dx in (-8, -2.5, 3, 8.5):
            g.append(line(dx, 236, dx, 776, SEPIA_L, 1.0, 'opacity="0.75"'))
        # 柱身束带
        for yy, c1, c2 in ((252, LAPIS, RED), (500, RED, LAPIS), (742, LAPIS, GOLD_L)):
            g.append(rect(-14, yy, 28, 18, c1, 0, SEPIA, 1.5))
            g.append(rect(-14, yy + 4, 28, 4, GOLD, 0, None, 0))
            g.append(rect(-14, yy + 11, 28, 4, c2, 0, None, 0))
            g.append(line(-14, yy, 14, yy, SEPIA, 1.2))
            g.append(line(-14, yy + 18, 14, yy + 18, SEPIA, 1.2))
        # 柱头：开放的纸莎草花萼
        g.append(path("M -13,238 C -18,216 -24,206 -25,198 L 25,198 C 24,206 18,216 13,238 Z", GOLD, SEPIA, 2.0))
        for dx, cc in ((-14, TEAL), (-5, LAPIS_L), (5, LAPIS_L), (14, TEAL)):
            g.append(path(f"M {dx*0.55:.1f},236 C {dx*0.75:.1f},220 {dx*0.9:.1f},208 {dx:.1f},200", "none", cc, 4.2))
            g.append(path(f"M {dx*0.55:.1f},236 C {dx*0.75:.1f},220 {dx*0.9:.1f},208 {dx:.1f},200", "none", SEPIA, 1.0, 'opacity="0.9"'))
        # 柱头纸莎草束箍
        g.append(rect(-16, 230, 32, 9, GOLD, 0, SEPIA, 1.4))
        # 顶板（abacus）
        g.append(rect(-26, 184, 52, 14, GOLD, 0, SEPIA, 1.9))
        g.append(rect(-26, 188, 52, 3.0, RED, 0, None, 0))
        out.append(group(g, f"translate({cx} 0)"))
    return "".join(out)


def build_osiris_local():
    """奥西里斯坐像（局部坐标：面向 +x，地面 y=-10，冠顶约 y=-740）。"""
    out = []

    # ---------- 王座：椅背 ----------
    back_d = "M -128,-236 L -128,-452 C -128,-466 -118,-475 -105,-475 C -92,-475 -82,-466 -82,-452 L -82,-236 Z"
    out.append(path(back_d, GOLD, SEPIA, 2.2))
    out.append(path("M -122,-250 L -122,-450 C -122,-461 -114,-468 -105,-468 C -96,-468 -88,-461 -88,-450 L -88,-250 Z", LAPIS_D, GOLD_D, 1.6))
    # 椅背面板：三根玛阿特羽毛
    for xx in (-114, -105, -96):
        out.append(path(f"M {xx},-444 C {xx-5},-398 {xx-5},-338 {xx-1},-300 C {xx+5},-342 {xx+5},-400 {xx},-444 Z", LAPIS_L, GOLD_L, 1.2))
        out.append(path(f"M {xx},-440 C {xx-1.5},-396 {xx-1.5},-340 {xx-0.5},-306", "none", GOLD_L, 1.0))
        for k in range(8):
            yy = -430 + k * 15
            out.append(path(f"M {xx},{yy} q -3,5 -4.6,12 M {xx},{yy} q 3,5 4.6,12", "none", GOLD_L, 0.9))
    out.append(rect(-122, -276, 34, 14, GOLD, 0, SEPIA, 1.2))
    out.append(rect(-122, -466, 34, 11, GOLD, 0, SEPIA, 1.2))
    out.append(path("M -114,-468 L -114,-276 M -96,-468 L -96,-276", "none", SEPIA, 0.9, 'opacity="0.8"'))
    out.append(circle(-105, -480, 6.2, GOLD_L, SEPIA, 1.5))
    out.append(circle(-105, -480, 2.2, RED, SEPIA, 0.8))

    # ---------- 王座：两条狮足椅腿 ----------
    for lx0, lx1, pawx in ((-126, -94, -62), (52, 84, 112)):
        lg = []
        lg.append(path(f"M {lx0},-196 L {lx1},-196 L {lx1},-14 C {lx1},-10 {pawx},-10 {pawx},-14 C {pawx},-24 {lx1+6},-26 {lx1},-36 L {lx0},-36 Z", DARKWOOD, SEPIA, 2.2))
        # 狮爪趾缝
        lg.append(path(f"M {lx1-2},-13 C {lx1+2},-18 {lx1+6},-19 {pawx-6},-18 M {lx1-2},-19 C {lx1+4},-24 {pawx-10},-24 {pawx-4},-22", "none", GOLD_D, 1.2))
        lg.append(rect(lx0, -168, lx1 - lx0, 9, GOLD, 0, SEPIA, 1.2))
        lg.append(rect(lx0, -78, lx1 - lx0, 7, GOLD_D, 0, SEPIA, 1.1))
        out.append("".join(lg))

    # ---------- 王座：座框、彩绘镶板 ----------
    out.append(rect(-116, -248, 196, 68, DARKWOOD, 0, SEPIA, 2.2))
    out.append(rect(-116, -248, 196, 15, GOLD, 0, SEPIA, 1.6))
    # 座框前沿的彩釉方砖
    cols = [LAPIS, RED, GOLD, TEAL, LAPIS_L, RED, GOLD]
    for i, xx in enumerate(range(-108, 72, 19)):
        out.append(rect(xx, -230, 15, 15, cols[i % len(cols)], 0, SEPIA, 1.0))
        out.append(line(xx + 7.5, -230, xx + 7.5, -215, SEPIA, 0.7, 'opacity="0.75"'))
    out.append(rect(-116, -208, 196, 8, GOLD_D, 0, SEPIA, 1.2))

    # ---------- 王座：底座下彩绘裙板（菱形格与花饰） ----------
    out.append(path("M -84,-192 L 52,-192 L 52,-22 L -84,-22 Z", LAPIS_D, SEPIA, 2.2))
    out.append(path("M -78,-186 L 46,-186 L 46,-28 L -78,-28 Z", "none", GOLD, 1.6))
    pl = []
    for k in range(-10, 20):
        x0 = -78 + k * 22
        pl.append(line(x0, -186, x0 + 140, -46, GOLD, 1.15, 'opacity="0.72"'))
        pl.append(line(x0, -186, x0 + 140, -46, GOLD, 1.15, 'opacity="0.72"', ))
        pl.append(line(x0, -186, x0 - 140, -46, GOLD, 1.15, 'opacity="0.72"'))
    # 重新以更简洁的交叉格栅绘制菱形
    pl = []
    for k in range(0, 15):
        pl.append(line(-78 + k * 9.2, -186, 46, -58 + k * 1.0, GOLD, 1.0, 'opacity="0.55"'))
        pl.append(line(-78 + k * 9.2, -186, -78, -58 + k * 9.0, GOLD, 1.0, 'opacity="0.55"'))
    out.append(group(pl, extra='clip-path="url(#clipThronePanel)"'))
    # 中央花饰（法尤姆蓝绿釉莲花）
    cx0, cy0 = -16, -106
    for ang, col in ((0, GOLD), (60, TEAL), (120, GOLD), (180, TEAL), (240, RED), (300, RED)):
        a = math.radians(ang)
        px = cx0 + math.cos(a) * 13; py = cy0 + math.sin(a) * 13
        out.append(ellipse(px, py, 9.5, 4.8, col, SEPIA, 1.0, f'transform="rotate({ang} {n(px)} {n(py)})"'))
    out.append(circle(cx0, cy0, 5.2, GOLD_L, SEPIA, 1.3))
    out.append(circle(cx0, cy0, 2.0, RED, None, 0))
    out.append(rect(-84, -40, 136, 12, GOLD, 0, SEPIA, 1.2))
    out.append(rect(-84, -56, 136, 5, RED, 0, None, 0))
    out.append(rect(-84, -190, 136, 5, RED, 0, None, 0))

    # ---------- 坐垫 ----------
    out.append(path("M -120,-258 C -120,-266 -112,-270 -102,-270 L 48,-270 C 62,-270 72,-264 74,-254 L 74,-242 L -120,-242 Z", "#a84834", SEPIA, 1.9))
    out.append(path("M -116,-256 C -60,-262 20,-262 70,-254", "none", GOLD_L, 1.6))
    out.append(path("M 70,-268 C 78,-264 84,-256 82,-244 L 74,-242 Z", GOLD, SEPIA, 1.4))

    # ---------- 裹尸布坐像（清楚的坐姿 L 形侧影：躯干—大腿—垂直小腿—足） ----------
    body = ("M -28,-566 C -40,-548 -38,-514 -32,-482 C -26,-454 -22,-430 -24,-408 "
            "C -28,-384 -38,-352 -35,-318 C -33,-288 -34,-264 -30,-250 "
            "C -22,-239 -4,-238 14,-238 L 50,-238 C 62,-237 72,-241 78,-250 "
            "C 80,-262 77,-280 77,-298 C 74,-262 74,-224 75,-180 "
            "C 76,-130 78,-80 78,-46 C 78,-30 82,-14 94,-11 L 140,-10 "
            "C 152,-10 160,-13 160,-22 C 160,-31 152,-35 142,-35 C 134,-35 128,-34 122,-29 "
            "C 119,-62 121,-110 123,-160 C 125,-206 129,-250 130,-286 "
            "C 131,-304 132,-322 131,-338 C 129,-356 116,-372 104,-388 "
            "C 82,-410 56,-428 44,-448 C 42,-474 44,-520 40,-548 "
            "C 38,-560 34,-566 28,-568 C 10,-570 -10,-570 -28,-566 Z")
    out.append(path(body, LINEN, "#6b5440", 2.1))
    folds = []
    # 裹尸布只用等深细线画出一圈圈亚麻绷带与中缝，全部平涂
    for yy in range(-528, -404, 17):
        folds.append(path(f"M -36,{yy} Q 4,{yy + 5.5} 50,{yy - 1}", "none", "#ad9770", 1.05, 'opacity="0.85"'))
    # 从臀胯斜向前膝的裹布排线
    for yy in range(-392, -248, 17):
        folds.append(path(f"M -38,{yy} Q 44,{yy + 9} 126,{yy - 14}", "none", "#ad9770", 1.12, 'opacity="0.85"'))
    # 膝部转折的弧形束褶
    for k in range(6):
        folds.append(path(f"M {n(74 + k*6)},{n(-386 + k*2)} C {n(104 + k*4)},{n(-368 + k*3)} {n(132 - k*0.5)},{n(-350 - k*3)} {n(126 - k*1.2)},{n(-304 - k*7)}", "none", "#ad9770", 1.0, 'opacity="0.8"'))
    # 垂直小腿段横向细褶
    for yy in range(-280, -40, 21):
        folds.append(path(f"M 74,{yy} Q 104,{yy + 5} 132,{yy - 1}", "none", "#ad9770", 1.05, 'opacity="0.85"'))
    # 躯干中缝、小腿中缝
    folds.append(path("M 28,-560 C 32,-504 32,-434 34,-374 C 36,-332 28,-292 20,-250", "none", "#ad9770", 1.2, 'opacity="0.85"'))
    folds.append(path("M 102,-284 C 102,-224 98,-122 99,-42", "none", "#ad9770", 1.1, 'opacity="0.85"'))
    # 裹布下双足的隆起与趾缝
    folds.append(path("M 108,-46 C 118,-56 136,-56 146,-45 C 150,-38 148,-30 138,-28 M 120,-24 C 126,-32 136,-34 144,-32", "none", "#907a58", 1.3))
    folds.append(path("M 136,-13 C 138,-20 140,-27 140,-34 M 146,-14 C 148,-20 149,-26 148,-31", "none", "#907a58", 1.0))
    out.append(group(folds, extra='clip-path="url(#clipOsirisBody)"'))
    # 底边淡金褐包边
    out.append(path("M 96,-13 L 142,-13 C 150,-14 156,-18 158,-23", "none", GOLD_D, 2.0))

    # ---------- 权杖与连枷 ----------
    # 牧杖（heka）在胸前一侧
    crook = "M 30,-448 L 30,-508 C 30,-526 48,-532 56,-518 C 60,-510 56,-501 49,-502"
    out.append(path(crook, "none", SEPIA, 8.4))
    out.append(path(crook, "none", LAPIS, 5.8))
    for yy in (-478, -460):
        out.append(line(25.5, yy, 34.5, yy, GOLD, 2.8))
    out.append(circle(48, -512, 3.4, GOLD_L, SEPIA, 1.0))
    # 连枷（nekhakha）在另一侧，珠串摆向胸前
    out.append(path("M 0,-444 L -4,-493", "none", SEPIA, 6.2))
    out.append(path("M 0,-444 L -4,-493", "none", GOLD_D, 3.8))
    out.append(path("M -12,-492 Q -4,-498 5,-492", "none", SEPIA, 5.0))
    out.append(path("M -12,-492 Q -4,-498 5,-492", "none", GOLD, 2.8))
    strands = (((-11, -493), (-2, -482), (16, -464)),
               ((-4, -495), (8, -484), (25, -466)),
               ((2, -493), (15, -488), (28, -470)))
    for si, (p0, p1, p2) in enumerate(strands):
        out.append(path(f"M {p0[0]},{p0[1]} Q {p1[0]},{p1[1]} {p2[0]},{p2[1]}", "none", SEPIA, 1.2))
        for bi in range(1, 11):
            t = bi / 11.0
            bx, by = quad_pt(p0, p1, p2, t)
            col = (GOLD, LAPIS_L, GOLD_D, RED_L)[(bi + si) % 4]
            out.append(circle(bx, by, 2.35 if bi < 9 else 2.9, col, SEPIA, 0.75))
            if bi < 9:
                out.append(circle(bx, by, 2.55, "none", SEPIA, 0.65))

    # ---------- 交叉的双臂（白布袖）与绿手 ----------
    # 远侧前臂（画面左）
    far_sleeve = "M -26,-540 C -22,-514 -12,-494 -2,-478 L 14,-486 C 6,-504 -4,-526 -8,-546 Z"
    out.append(path(far_sleeve, LINEN_S, "#6b5440", 1.8))
    for k in range(3):
        out.append(path(f"M {-19 + k*4},{-534 + k*3} C {-13 + k*4},{-514 + k*2} {-3 + k*4},{-498 + k} {5 + k*3},{-486 + k}", "none", "#a98f67", 1.0))
    out.append(osiris_green_grip(1, -475, 0.92))
    # 近侧前臂（画面右）
    near_sleeve = "M 38,-542 C 46,-520 44,-498 36,-482 L 20,-476 C 22,-498 20,-522 22,-546 Z"
    out.append(path(near_sleeve, LINEN, "#6b5440", 1.9))
    for k in range(4):
        out.append(path(f"M {31 + k*3.2},{-535} C {35 + k*2.6},{-516} {34 + k*2.2},{-500} {29 + k*2},{-484}", "none", "#a98f67", 1.0))
    out.append(path("M 22,-546 Q 34,-536 40,-544", "none", GOLD, 1.8))
    out.append(osiris_green_grip(27, -475, 1.0))

    # ---------- 颈部、宽项圈 ----------
    out.append(path("M -12,-610 L 22,-606 C 22,-590 22,-574 26,-548 L -22,-550 C -16,-572 -14,-594 -12,-610 Z", SKIN_G, SKIN_GLN, 1.9))
    # 项圈内颈圈
    out.append(path("M 2,-604 C -4,-590 -2,-576 6,-568 C 14,-578 16,-592 10,-604 Z", GOLD, SEPIA, 1.3))
    out.append(path("M 0,-600 C 2,-590 5,-582 8,-578 C 12,-586 13,-594 10,-602", "none", LAPIS, 1.6))
    # 宽项圈各排
    rows = [("M -29,-558 C -24,-532 22,-514 42,-554", LAPIS, 8.6),
            ("M -23,-557 C -19,-536 19,-520 37,-553", RED, 5.6),
            ("M -17,-556 C -13,-540 16,-526 33,-552", TEAL, 5.0),
            ("M -11,-555 C -7,-543 13,-532 29,-551", GOLD_L, 4.4),
            ("M -5,-554 C -1,-546 11,-538 25,-550", LAPIS_L, 3.8)]
    for d, col, wd in rows:
        out.append(path(d, "none", SEPIA, wd + 2.0))
        out.append(path(d, "none", col, wd))
    out.append(path("M -21,-545 C -15,-530 17,-516 36,-545", "none", GOLD_L, 1.7, 'stroke-dasharray="0.5 6.2"'))
    for k in range(9):
        t = 0.08 + k * 0.105
        bx, by = cubic_pt((-29, -558), (-24, -532), (22, -514), (42, -554), t)
        out.append(ellipse(bx, by + 4.0, 2.3, 4.2, GOLD_L if k % 2 else TEAL_L, SEPIA, 0.75))

    # ---------- 头、阿特夫冠与假胡须 ----------
    canon = []
    # 冠后的两根鸵鸟羽（先画，被白冠遮住根部）
    fcol = TEAL
    canon.append(path("M -16,-38 C -34,-54 -44,-78 -42,-106 C -30,-94 -20,-72 -10,-44 Z", fcol, SEPIA, 1.8))
    canon.append(path("M -16,-40 C -28,-58 -36,-80 -41,-101", "none", GOLD_L, 1.4))
    for yy in (-52, -64, -76, -88):
        canon.append(path(f"M {n(-15 - (-52-yy)*0.55)}, {yy} L {n(-32 - (yy+52)*0.25)}, {yy+3}", "none", GOLD, 1.1))
    canon.append(path("M 10,-40 C 20,-58 28,-80 34,-104 C 22,-96 12,-74 4,-46 Z", fcol, SEPIA, 1.8))
    canon.append(path("M 10,-42 C 18,-60 25,-82 32,-100", "none", GOLD_L, 1.4))
    for yy in (-54, -66, -78, -90):
        canon.append(path(f"M {n(9 + (-54-yy)*0.42)}, {yy} L {n(22 + (yy+54)*0.12)}, {yy+3}", "none", GOLD, 1.1))
    # 白色中央冠
    canon.append(path("M -21,-42 C -29,-60 -27,-85 -13,-99 C -4,-107 10,-105 17,-96 C 26,-82 26,-58 20,-42 Z", LINEN, SEPIA, 2.0))
    canon.append(path("M -8,-46 C -14,-64 -9,-84 1,-99 M 8,-46 C 12,-64 11,-84 6,-96", "none", SEPIA_L, 1.1, 'opacity="0.85"'))
    canon.append(path("M -20,-50 Q 0,-56 21,-50", "none", GOLD, 2.4))
    canon.append(path("M -19,-56 Q 0,-62 22,-56", "none", RED, 1.6))
    # 脸部（绿肤）
    canon.extend(face_unit(SKIN_G, SKIN_GL, SKIN_GD, SKIN_GLN, lip_col="#3b5a49", iris_col="#3a2a16"))
    # 冠箍（金带）
    band = "M -28,-39 C -12,-46 12,-46 35,-38 L 35,-30 C 12,-38 -12,-37 -28,-30 Z"
    canon.append(path(band, GOLD, SEPIA, 1.8))
    canon.append(path("M -25,-38 C -10,-44 12,-44 33,-37", "none", LAPIS, 1.6, 'stroke-dasharray="3 5"'))
    canon.append(path("M -25,-36 C -10,-42 12,-42 33,-35", "none", RED, 1.3, 'stroke-dasharray="3 5" stroke-dashoffset="3"'))
    # 公羊角
    canon.append(path("M -26,-38 C -38,-36 -42,-25 -36,-18 C -31,-13 -24,-16 -23,-22 C -27,-24 -31,-23 -31,-28 C -31,-32 -28,-33 -25,-32 Z", GOLD_L, SEPIA, 1.5))
    canon.append(path("M 30,-39 C 35,-36 39,-30 38,-24", "none", GOLD_L, 2.6))
    # 圣蛇额饰
    canon.append(group([uraeus_small(0, 0, 0.92)], "translate(33 -39)"))
    out.append(group(canon, "translate(2 -632)"))

    # 长辫假胡须
    out.append(path("M 36,-580 C 35,-560 38,-537 42,-516 C 45,-503 53,-498 59,-505 C 64,-511 62,-524 59,-538 C 55,-553 52,-568 50,-582 Z", "#2a1f18", SEPIA, 1.3))
    for dx in (0, 4.5, 9, 13.5):
        out.append(path(f"M {36+dx},-575 C {38+dx},-556 {41+dx},-534 {45+dx*0.75},-508", "none", "#6e5138", 0.9, 'opacity="0.9"'))
    out.append(path("M 38,-560 Q 46,-554 55,-561", "none", GOLD, 2.5))
    out.append(path("M 43,-521 Q 51,-514 60,-521", "none", GOLD, 2.5))
    return "".join(out)


def build_osiris_scene():
    clip_body = ('<clipPath id="clipOsirisBody"><path d="M -28,-566 C -40,-548 -38,-514 -32,-482 C -26,-454 -22,-430 -24,-408 '
                 'C -28,-384 -38,-352 -35,-318 C -33,-288 -34,-264 -30,-250 C -22,-239 -4,-238 14,-238 L 50,-238 C 62,-237 72,-241 78,-250 '
                 'C 80,-262 77,-280 77,-298 C 74,-262 74,-224 75,-180 C 76,-130 78,-80 78,-46 C 78,-30 82,-14 94,-11 L 140,-10 '
                 'C 152,-10 160,-13 160,-22 C 160,-31 152,-35 142,-35 C 134,-35 128,-34 122,-29 C 119,-62 121,-110 123,-160 '
                 'C 125,-206 129,-250 130,-286 C 131,-304 132,-322 131,-338 C 129,-356 116,-372 104,-388 C 82,-410 56,-428 44,-448 '
                 'C 42,-474 44,-520 40,-548 C 38,-560 34,-566 28,-568 C 10,-570 -10,-570 -28,-566 Z"/></clipPath>'
                 '<clipPath id="clipThronePanel"><rect x="-78" y="-186" width="124" height="158"/></clipPath>')
    osiris = group(build_osiris_local(), "translate(1268 816.4) scale(-0.82 0.82)")
    return clip_body + build_shrine_back() + osiris + build_shrine_front()


# ==========================================================================
# 五、供桌、莲花束与丰盛祭品
# ==========================================================================
def lotus_bloom(x, y, s=1.0, kind="blue", rot=0.0):
    """新王国壁画式蓝莲/白莲：尖瓣分层、赤陶色花萼，细赭线勾边。"""
    if kind == "blue":
        outer_l, outer_r = LAPIS, LAPIS_L
        mid_l, mid_r, back = "#a8c0c6", "#d3dcd4", "#e8e1cb"
        front_l, front_r = LAPIS_L, TEAL_L
        vein = LAPIS_D
    elif kind == "pink":
        outer_l, outer_r = TEAL, TEAL_L
        mid_l, mid_r, back = "#dcb9a8", "#efdcc9", "#f1e8d4"
        front_l, front_r = "#c7897b", "#e3c0aa"
        vein = RED_D
    else:
        outer_l, outer_r = GREEN, GREEN_L
        mid_l, mid_r, back = "#c8d4c0", "#e5e6cf", "#f1ead6"
        front_l, front_r = "#a9c0a0", "#cfd8ba"
        vein = GREEN_D
    p = []
    # 后层外瓣
    p.append(path("M -2,-5 C -18,-11 -31,-25 -35,-44 C -21,-37 -8,-22 0,-7 Z", outer_l, SEPIA, 1.35))
    p.append(path("M 2,-5 C 18,-12 29,-27 33,-46 C 20,-38 8,-23 0,-7 Z", outer_r, SEPIA, 1.35))
    # 中层花瓣
    p.append(path("M -1,-5 C -14,-14 -21,-31 -17,-52 C -8,-39 -2,-22 0,-7 Z", mid_l, SEPIA, 1.25))
    p.append(path("M 1,-5 C 13,-16 20,-33 17,-55 C 9,-41 3,-23 0,-8 Z", mid_r, SEPIA, 1.25))
    # 中央后瓣
    p.append(path("M 0,-5 C -9,-20 -10,-39 0,-58 C 10,-39 9,-20 0,-5 Z", back, SEPIA, 1.25))
    # 前层小瓣
    p.append(path("M -1,0 C -9,-10 -11,-23 -7,-31 C -3,-22 -1,-11 0,-3 Z", front_l, SEPIA, 1.15))
    p.append(path("M 1,0 C 9,-11 12,-24 8,-33 C 4,-23 2,-11 0,-3 Z", front_r, SEPIA, 1.15))
    # 瓣脉
    for d in ("M 0,-9 C -5,-21 -11,-33 -20,-44", "M 0,-9 C -3,-22 -5,-36 -7,-48",
              "M 0,-9 C 4,-23 8,-38 11,-50", "M 0,-9 C 8,-21 16,-31 24,-41",
              "M 0,-8 C 2,-20 2,-34 0,-46"):
        p.append(path(d, "none", vein, 0.8, 'opacity="0.5"'))
    # 花托与短柄
    p.append(path("M -8,2 C -11,-2 -8,-8 -3,-8 L 3,-8 C 8,-8 11,-2 8,2 C 3,5 -3,5 -8,2 Z", RED_L, SEPIA, 1.25))
    p.append(path("M -6,0 Q 0,3 6,0", "none", GOLD_L, 1.1))
    return group(p, f"translate({n(x)} {n(y)}) rotate({n(rot)}) scale({n(s)})", 'data-role="lotus"')


def lotus_bud(x, y, s=1.0, kind="pink", rot=0.0):
    p = []
    if kind == "pink":
        body, core, tip = "#d8b09f", "#edd8c4", "#b96e61"
    else:
        body, core, tip = "#a9c2c6", "#dbe3d6", "#4c7b8f"
    p.append(path("M -3,-2 C -14,-11 -15,-24 -2,-35 C -7,-24 -6,-12 -1,-3 Z", TEAL, SEPIA, 1.2))
    p.append(path("M 2,-2 C 12,-12 13,-24 2,-35 C 6,-23 5,-12 1,-3 Z", TEAL_L, SEPIA, 1.2))
    p.append(path("M 0,0 C -9,-10 -9,-25 0,-37 C 9,-25 9,-10 0,0 Z", body, SEPIA, 1.3))
    p.append(path("M 0,-2 C -4,-13 -3,-25 0,-34 C 3,-25 4,-13 0,-2 Z", core, SEPIA_L, 0.95))
    p.append(path("M 0,-2 C -1,-13 -1,-24 0,-32", "none", tip, 1.0, 'opacity="0.8"'))
    p.append(path("M -3,-1 L -4,-8 M 3,-1 L 4,-8", "none", RED_L, 1.6))
    p.append(path("M -6,1 C -8,-2 -5,-6 -2,-6 L 2,-6 C 5,-6 8,-2 6,1 C 2,4 -2,4 -6,1 Z", RED_L, SEPIA, 1.2))
    return group(p, f"translate({n(x)} {n(y)}) rotate({n(rot)}) scale({n(s)})", 'data-role="bud"')


def slim_leaf(x, y, s=1.0, rot=0.0, fill=GREEN_L):
    p = [
        path("M 0,0 C 10,-12 34,-15 56,-3 C 38,9 15,10 0,0 Z", fill, SEPIA, 1.25),
        path("M 2,-1 C 18,-2 37,-4 53,-3", "none", GREEN_D, 0.9, 'opacity="0.7"'),
        path("M 16,-3 L 24,-9 M 27,-4 L 36,-10 M 38,-4 L 45,-8", "none", GREEN_D, 0.7, 'opacity="0.45"'),
    ]
    return group(p, f"translate({n(x)} {n(y)}) rotate({n(rot)}) scale({n(s)})")


def stem(d, w=3.0):
    return path(d, "none", SEPIA, w + 1.7) + path(d, "none", "#5d7f5a", w)


def banded_cake(x, y, s=1.0):
    """层叠的圆顶祭饼，仿新王国供桌上层叠的白面包与彩釉横带。"""
    p = []
    tiers = [
        (36, 24, "#e8d8b6", RED_L), (31, 23, "#efe2c6", LAPIS_L), (26, 22, "#e9dabc", GOLD),
        (21, 21, "#f2e7cf", TEAL_L), (15, 20, "#eadcbd", RED_L), (8, 19, "#f4ecd9", LAPIS),
        (2, 17, "#efe3c8", GOLD_D),
    ]
    yy = 0
    for i, (rx, ry, fill, band) in enumerate(tiers):
        top = yy - ry * 2 + 3
        d = (f"M {n(-rx)},{n(yy)} Q {n(-rx - 1)},{n(yy - ry * 1.15)} 0,{n(yy - ry * 1.7)} "
             f"Q {n(rx + 1)},{n(yy - ry * 1.15)} {n(rx)},{n(yy)} Z")
        p.append(path(d, fill, SEPIA, 1.6))
        # 彩釉横带
        p.append(path(f"M {n(-rx * 0.82)},{n(yy - ry * 0.42)} Q 0,{n(yy - ry * 0.42 + 5)} {n(rx * 0.82)},{n(yy - ry * 0.42)}",
                      "none", band, 3.4))
        # 细点珠纹
        for k in range(-3, 4):
            p.append(circle(k * rx * 0.23, yy - ry * 0.66 + abs(k) * 0.35, 1.05, GOLD_L))
        yy = yy - ry * 1.32
    # 顶部莲花苞
    p.append(path("M -5,-99 C -9,-106 -4,-114 1,-118 C 6,-112 8,-104 4,-99 Z", GOLD_L, SEPIA, 1.2))
    p.append(circle(0, -98, 3.2, RED_L, SEPIA, 1.0))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(s)})")


def tall_jar(x, y, s=1.0, body=LAPIS, body_l=LAPIS_L, band=RED_L, kind="lotus"):
    """带双耳与花环的细长陶罐/雪花石瓶，底部落在 y。"""
    p = []
    # 双耳
    p.append(path("M -14,-64 C -29,-68 -31,-50 -23,-42 C -19,-38 -15,-39 -12,-42", "none", SEPIA, 5.2))
    p.append(path("M -14,-64 C -29,-68 -31,-50 -23,-42 C -19,-38 -15,-39 -12,-42", "none", body, 2.8))
    p.append(path("M 14,-64 C 29,-68 31,-50 23,-42 C 19,-38 15,-39 12,-42", "none", SEPIA, 5.2))
    p.append(path("M 14,-64 C 29,-68 31,-50 23,-42 C 19,-38 15,-39 12,-42", "none", body_l, 2.8))
    # 瓶身
    d = ("M -8,-82 L 8,-82 C 9,-76 11,-72 16,-64 C 26,-48 28,-24 24,-10 "
         "C 21,-2 11,2 0,2 C -11,2 -21,-2 -24,-10 C -28,-24 -26,-48 -16,-64 C -11,-72 -9,-76 -8,-82 Z")
    p.append(path(d, body, SEPIA, 1.8))
    # 瓶口
    p.append(path("M -11,-84 L 11,-84 L 8,-92 L -8,-92 Z", band, SEPIA, 1.5))
    p.append(ellipse(0, -92, 8.5, 2.2, GOLD, SEPIA, 1.2))
    # 彩带
    for yy, cc, ww in ((-76, GOLD, 2.4), (-58, band, 3.2), (-48, GOLD_L, 1.5), (-24, band, 2.2), (-14, GOLD, 2.8), (-6, band, 2.0)):
        rx = 22 if yy < -50 else 24
        if yy > -20: rx = 22
        p.append(path(f"M {n(-rx)},{yy} Q 0,{yy + 6} {n(rx)},{yy}", "none", cc, ww))
    # 肩部莲瓣花环
    if kind == "lotus":
        for k in range(-3, 4):
            fx = k * 5.6
            fy = -42 + abs(k) * 1.3
            p.append(path(f"M {n(fx)},{n(fy)} C {n(fx - 3.2)},{n(fy - 8)} {n(fx - 1.6)},{n(fy - 15)} {n(fx)},{n(fy - 18)} C {n(fx + 1.8)},{n(fy - 14)} {n(fx + 3.4)},{n(fy - 8)} {n(fx)},{n(fy)} Z", LINEN_L, GOLD_D, 0.9))
            p.append(circle(fx, fy + 1, 1.3, RED_L))
        p.append(path("M -22,-24 Q 0,-18 22,-24", "none", GOLD_D, 1.2))
    else:
        # 雪花石膏瓶的细金纹
        for k in range(-2, 3):
            p.append(path(f"M {k * 8},-44 Q {k * 8 - 3},-32 {k * 8},-20", "none", GOLD_D, 1.0, 'opacity="0.6"'))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(s)})")


def grape_bunch(x, y, s=1.0, kind="purple"):
    p = []
    base_c = VIOLET if kind == "purple" else "#8f5a3e"
    pts = [(-12, -2), (-4, -3), (4, -3), (12, -2),
           (-16, 5), (-8, 5), (0, 5), (8, 5), (16, 5),
           (-11, 12), (-3, 12), (5, 12), (12, 12),
           (-6, 19), (2, 19), (8, 20),
           (-1, 26), (4, 27)]
    p.append(path("M -1,-8 C 0,-16 4,-20 8,-23", "none", SEPIA, 2.2))
    for i, (dx, dy) in enumerate(pts):
        p.append(circle(dx, dy, 4.7, base_c, SEPIA, 0.95))
    # 两片葡萄叶
    p.append(path("M -1,-9 C -10,-18 -22,-20 -30,-14 C -24,-7 -12,-4 -3,-7 Z", GREEN, SEPIA, 1.1))
    p.append(path("M -2,-10 C -12,-14 -21,-14 -28,-14", "none", GREEN_D, 0.8))
    p.append(path("M 0,-9 C 7,-19 18,-22 27,-17 C 22,-8 10,-5 2,-7 Z", GREEN_L, SEPIA, 1.1))
    p.append(path("M 1,-10 C 10,-15 18,-17 25,-17", "none", GREEN_D, 0.8))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(s)})")


def fig_bowl(x, y, s=1.0):
    p = []
    # 碗中无花果与葡萄
    fruits = [(-20, -15, "#87566b", 9), (-6, -20, "#9a5b67", 10), (10, -20, "#7a4a62", 10),
              (24, -15, "#a5626a", 8.5), (0, -28, "#8d5462", 9.5), (-16, -28, "#b2746f", 7)]
    for i, (dx, dy, cc, rr) in enumerate(fruits):
        p.append(path(f"M {dx - rr},{dy + 2} C {dx - rr - 2},{dy - rr * 0.7} {dx - rr * 0.4},{dy - rr} {dx},{dy - rr * 0.9} "
                      f"C {dx + rr * 0.6},{dy - rr} {dx + rr + 1},{dy - rr * 0.6} {dx + rr},{dy + 2} "
                      f"C {dx + rr * 0.7},{dy + rr * 0.7} {dx - rr * 0.6},{dy + rr * 0.7} {dx - rr},{dy + 2} Z", cc, SEPIA, 1.15))
        p.append(path(f"M {dx},{dy - rr * 0.85} L {dx + 1.6},{dy - rr - 3.5}", "none", GREEN_D, 1.6))
    # 切开的石榴/无花果
    p.append(circle(17, -6, 8.3, "#b54d3f", SEPIA, 1.2))
    p.append(circle(17, -6, 6.4, "#d88f73", None, 0))
    for ang in range(0, 360, 60):
        import math
        xx = 17 + 3.7 * math.cos(math.radians(ang)); yy = -6 + 3.7 * math.sin(math.radians(ang))
        p.append(circle(xx, yy, 1.0, "#7a2f2b"))
    # 莲瓣纹陶碗
    p.append(path("M -38,-8 C -34,10 -14,17 0,17 C 14,17 34,10 38,-8 Z", "#d5b576", SEPIA, 1.7))
    p.append(path("M -36,-3 C -20,4 20,4 36,-3", "none", LINEN_L, 2.8))
    p.append(path("M -33,2 C -18,9 18,9 33,2", "none", LAPIS, 2.6))
    for k in range(-4, 5):
        p.append(path(f"M {k * 7.4},4 q 2.8,5 0,10 q -2.8,-5 0,-10 Z", "#e3c689", SEPIA_L, 0.7))
    p.append(rect(-39, -12, 78, 6, GOLD, 3, SEPIA, 1.5))
    p.append(path("M -15,17 L -11,22 L 11,22 L 15,17 Z", GOLD_D, SEPIA, 1.5))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(s)})")


def roast_fowl(x, y, s=1.0):
    """白瓷盘上的平涂烤禽，配香草与无花果；以单一赭金颜料平涂禽身。"""
    p = []
    p.append(ellipse(0, 0, 50, 11, "#e6dbc1", SEPIA, 1.6))
    p.append(ellipse(0, -1, 43, 7.5, "none", GOLD, 2.2))
    # 香草与配菜
    for k in range(4):
        p.append(path(f"M -36,{0 + k*1.3} q -8,-7 -17,-4 q 7,4 17,4 Z", GREEN, SEPIA, 0.9))
        p.append(path(f"M 26,{2 + k*0.8} q 9,-6 17,-2 q -7,4 -17,2 Z", GREEN_L, SEPIA, 0.9))
    # 烤禽身体
    body = ("M -30,-2 C -34,-14 -24,-24 -10,-26 C 3,-36 22,-31 27,-20 "
            "C 32,-12 31,-2 27,4 C 12,10 -15,10 -30,-2 Z")
    p.append(path(body, "#b9763f", SEPIA, 1.9))
    # 翅
    p.append(path("M -13,-6 C -4,-17 14,-18 21,-9 C 13,-3 -2,-1 -13,-6 Z", "#c68a4f", SEPIA, 1.35))
    p.append(path("M -9,-6 C 0,-12 12,-12 18,-8 M -10,-3 C 0,-7 9,-8 16,-5", "none", SEPIA_L, 0.9))
    # 腿与骨端
    p.append(path("M 12,-8 C 22,-17 36,-17 42,-10 C 38,-4 26,-2 14,-4 Z", "#a96b39", SEPIA, 1.6))
    p.append(path("M 40,-12 C 45,-16 50,-16 52,-12 C 53,-8 48,-5 43,-7 Z", "#ede1c8", SEPIA, 1.3))
    # 颈首与收拢的翅尖
    p.append(path("M -25,-15 C -31,-22 -30,-32 -22,-36 C -16,-38 -12,-34 -15,-29 C -19,-25 -18,-21 -17,-18 Z", "#c18850", SEPIA, 1.7))
    p.append(circle(-22.5, -33.5, 1.1, INK))
    p.append(path("M -15,-29 L -9,-27 L -15,-26 Z", "#be6136", SEPIA, 1.0))
    p.append(path("M 7,8 C 13,2 25,2 30,8 C 26,11 13,12 7,8 Z", RED_L, SEPIA, 1.1))
    # 香草碎与香料点
    for dx, dy in ((-8, -12), (2, -19), (11, -24), (-1, -8), (14, -14)):
        p.append(path(f"M {dx},{dy} l 2.2,-1.5", "none", GREEN_D, 1.2, 'stroke-dasharray="0.1 3.2"'))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(s)})")


def bread_basket(x, y, s=1.0):
    p = []
    # 后排圆面包
    for dx, dy, r in ((-18, -17, 11), (0, -22, 12), (18, -17, 11), (-8, -11, 11), (9, -11, 11)):
        p.append(path(f"M {dx - r},{dy + 5} C {dx - r - 1},{dy - r * 0.7} {dx - r * 0.5},{dy - r} {dx},{dy - r} "
                      f"C {dx + r * 0.6},{dy - r} {dx + r + 1},{dy - r * 0.6} {dx + r},{dy + 5} Z", "#dcb87b", SEPIA, 1.4))
        p.append(path(f"M {dx - r * 0.55},{dy - r * 0.45} Q {dx},{dy - r * 0.8} {dx + r * 0.55},{dy - r * 0.45}", "none", SEPIA_L, 1.2))
        p.append(path(f"M {dx - r * 0.3},{dy - r * 0.2} L {dx + r * 0.3},{dy - r * 0.2}", "none", SEPIA_L, 0.9, 'opacity="0.85"'))
    # 编织篮
    p.append(path("M -34,-2 C -32,9 -25,20 0,20 C 25,20 32,9 34,-2 Z", "#b98a4d", SEPIA, 1.7))
    p.append(path("M -31,3 C -18,8 18,8 31,3", "none", LAPIS, 2.6))
    for k in range(-5, 6):
        p.append(path(f"M {k * 5.4},5 l -1.2,11", "none", SEPIA_L, 0.9, 'opacity="0.85"'))
        p.append(path(f"M -28,{8 + abs(k)*0.3} Q -14,{12 + abs(k)*0.2} {k*5.4},{10 + abs(k)*0.3}", "none", SEPIA_L, 0.9, 'opacity="0.7"'))
    p.append(rect(-36, -6, 72, 6, "#d2aa67", 3, SEPIA, 1.6))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(s)})")


def fruit_plate(x, y, s=1.0):
    p = []
    p.append(ellipse(0, 0, 44, 9.5, "#e5d9bf", SEPIA, 1.6))
    p.append(ellipse(0, -1, 36, 6.2, "none", GOLD, 2))
    # 两个石榴
    for dx, dy, rr in ((-14, -15, 12), (10, -14, 11.5)):
        p.append(circle(dx, dy, rr, "#b85a44", SEPIA, 1.5))
        p.append(path(f"M {dx - 5},{dy - rr - 1} L {dx - 2.8},{dy - rr - 6} L {dx + 1.2},{dy - rr - 4.2} L {dx + 3},{dy - rr - 7} L {dx + 5},{dy - rr - 1} Z", RED_D, SEPIA, 1.1))
    # 一串葡萄垂在盘沿
    p.extend([grape_bunch(25, -13, 0.78, "purple")])
    # 无花果与莲蓬
    p.append(path("M -34,-4 C -31,-12 -24,-13 -20,-9 C -23,-4 -29,-2 -34,-4 Z", GREEN_L, SEPIA, 1.1))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(s)})")


def linen_stack(x, y, s=1.0):
    p = []
    for i in range(4):
        yy = -i * 7
        off = (i % 2) * 2.2 - 1
        p.append(rect(-19 + off, yy - 9, 38, 9, ("#eee2c7", "#e4d1ab", "#f3ead6", "#dcc69c")[i], 2.2, SEPIA, 1.35))
        p.append(line(-15 + off, yy - 4.5, 15 + off, yy - 4.5, (RED, LAPIS, GOLD, TEAL)[i], 1.6, 'opacity="0.85"'))
        p.append(line(-12 + off, yy - 7.2, -12 + off, yy - 1.8, SEPIA_L, 0.8, 'opacity="0.8"'))
    # 顶端小蓝釉杯
    p.append(path("M -8,-40 L 8,-40 C 9,-32 7,-25 3,-24 L -3,-24 C -7,-25 -9,-32 -8,-40 Z", LAPIS_L, SEPIA, 1.3))
    p.append(ellipse(0, -40, 8.2, 2.1, LAPIS_D, SEPIA, 1.0))
    p.append(path("M -7,-33 Q 0,-30 7,-33", "none", GOLD_L, 1.4))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(s)})")


def build_offering_scene():
    out = []
    cx = 730
    # ---------------- 高脚供桌 ----------------
    # 梯形台座
    out.append(path("M 662,808 L 798,808 L 786,789 L 674,789 Z", GOLD_D, SEPIA, 1.9))
    out.append(path("M 682,789 L 778,789 L 765,777 L 695,777 Z", "#d9b573", SEPIA, 1.7))
    out.append(rect(688, 796, 84, 6, RED_L, 0, SEPIA, 1.2))
    out.append(line(690, 799, 770, 799, GOLD, 1.6))
    # 柱身
    out.append(path("M 706,777 L 754,777 L 748,592 L 712,592 Z", "#d7b271", SEPIA, 1.8))
    for xf in (726, 732, 738):
        out.append(line(xf, 773, xf, 596, SEPIA_L, 0.9, 'opacity="0.9"'))
    # 彩釉箍带
    for yy, cc in ((594, GOLD_L), (604, LAPIS), (617, RED), (698, GOLD_L), (710, LAPIS), (723, GOLD_L), (756, RED_L)):
        out.append(rect(711, yy, 40, 5.4, cc, 1.2, SEPIA, 1.15))
    # 莲花柱头
    out.append(path("M 710,594 C 698,586 682,575 662,566 L 798,566 C 778,575 762,586 750,594 Z", GOLD, SEPIA, 1.8))
    for k in range(-3, 4):
        out.append(path(f"M 730,{590} Q {730 + k * 12},{574} {730 + k * 19},{568}", "none", SEPIA, 1.3))
        out.append(path(f"M {730 + k * 7},{590 - abs(k)} L {730 + k * 10},{571}", "none", GOLD_L, 1.5))
    out.append(path("M 700,587 Q 730,598 760,587", "none", GOLD, 2.0))
    # 托盘底与托盘沿
    out.append(path("M 606,552 L 854,552 L 842,568 Q 730,588 618,568 Z", "#52301f", SEPIA, 2.0))
    out.append(path("M 618,568 Q 730,588 842,568 L 838,573 Q 730,594 622,573 Z", DARKWOOD, SEPIA, 1.3))
    out.append(rect(602, 541, 256, 9, "#d8b16d", 4.5, SEPIA, 1.9))
    # 托盘正面木胎上的彩色珠饰
    for i, xx in enumerate(range(622, 844, 14)):
        yy = 557 + 2.0 * (1 - ((xx - 730) / 112) ** 2)
        out.append(circle(xx, yy, 2.2, (LAPIS_L, RED_L, TEAL_L, GOLD_L)[i % 4], SEPIA, 0.75))
    # 托盘底部垂莲
    out.append(path("M 704,571 Q 730,602 756,571 Q 742,571 730,580 Q 718,571 704,571 Z", TEAL, SEPIA, 1.4))
    out.append(circle(730, 582, 3.1, RED_L, SEPIA, 1.05))
    # ---------------- 束于桌后的莲花与纸莎草 ----------------
    stems = [
        ("M 726,540 C 702,494 668,438 654,372", 3.2),
        ("M 730,540 C 722,480 708,408 710,318", 3.3),
        ("M 732,540 C 752,480 770,410 780,350", 2.9),
        ("M 728,540 C 712,500 690,462 672,420", 2.4),
        ("M 734,540 C 766,500 798,462 816,434", 2.4),
        ("M 730,540 C 734,504 738,468 742,432", 2.2),
        ("M 734,540 C 766,514 792,496 801,466", 1.9),
    ]
    for d, w in stems:
        out.append(stem(d, w))
    # 茎上的叶片
    for lx, ly, ls, lrot, lfill in ((702, 492, 0.68, -148, GREEN), (690, 454, 0.58, -128, GREEN_L),
                                    (744, 486, 0.62, -40, GREEN), (768, 462, 0.6, -32, GREEN_L),
                                    (716, 474, 0.52, -166, TEAL), (782, 482, 0.52, -26, TEAL),
                                    (806, 436, 0.46, -44, GREEN_L), (668, 420, 0.48, -136, GREEN)):
        out.append(slim_leaf(lx, ly, ls, lrot, lfill))
    # 花与花苞（顶端在局部坐标 y=0 附近，故基点在目标下方 52*s）
    out.append(lotus_bloom(652, 370, 1.26, "blue", -17))
    out.append(lotus_bloom(710, 314, 1.36, "blue", -4))
    out.append(lotus_bloom(782, 346, 1.2, "blue", 11))
    out.append(lotus_bud(742, 432, 0.9, "pink", 4))
    out.append(lotus_bloom(670, 420, 0.92, "pink", -25))
    out.append(lotus_bloom(818, 432, 0.96, "blue", 22))
    out.append(lotus_bud(800, 470, 0.62, "pink", 28))
    # ---------------- 后排高件 ----------------
    out.append(tall_jar(630, 543, 0.78, LINEN, "#f1e7d1", RED_L, "alabaster"))
    out.append(banded_cake(688, 543, 0.98))
    out.append(tall_jar(812, 543, 0.98, LAPIS, LAPIS_L, RED_L, "lotus"))
    out.append(linen_stack(840, 543, 0.82))
    # ---------------- 中后排果品与面包 ----------------
    out.append(fruit_plate(757, 519, 0.82))
    out.append(bread_basket(748, 538, 0.86))
    # ---------------- 前排盘碗 ----------------
    out.append(fig_bowl(626, 536, 0.92))
    out.append(roast_fowl(685, 536, 0.92))
    # 桌面上的零星水果
    for dx, dy, rr in ((716, 543, 4.5), (724, 545, 4.1), (708, 546, 3.8)):
        out.append(circle(dx, dy, rr, RED_L, SEPIA, 1.0))
    # 卷曲的莲花花环沿桌沿垂下一段
    for k in range(12):
        t = k / 11
        xx = 612 + t * 55
        yy = 556 + 6 * math.sin(t * math.pi * 2.4)
        out.append(path(f"M {n(xx - 3)},{n(yy)} q 3,-7 6,0 q -3,3 -6,0 Z", (TEAL_L, RED_L, LAPIS_L, GOLD_L)[k % 4], SEPIA, 0.8))
    return "".join(out)


# ==========================================================================
# 六、底部尼罗河纹带：纸莎草、蓝莲、游鱼与野禽
# ==========================================================================
def lily_pad(x, y, s=1.0, rot=0.0, fill=TEAL, vein="#9fb7a7"):
    p = [
        path("M 0,0 L 26,-16 C 46,-18 60,-6 58,6 C 54,18 30,22 10,14 L 0,0 Z", fill, SEPIA, 1.4),
        path("M 2,0 L 27,-9 M 4,1 L 38,-8 M 5,2 L 45,-2 M 5,3 L 40,7 M 4,4 L 24,11", "none", vein, 0.9, 'opacity="0.7"'),
    ]
    return group(p, f"translate({n(x)} {n(y)}) rotate({n(rot)}) scale({n(s)})")


def papyrus_umbel(x, head_y, base_x, base_y, s=1.0, lean=0.0, rays=13, phase=0):
    """纸莎草伞形花序：细茎顶生羽状散开的细丝小穗，穗端带微小褐黄花药。"""
    p = []
    cxm = (base_x + x) / 2 + lean
    d_stem = f"M {n(base_x)},{n(base_y)} Q {n(cxm)},{n((base_y + head_y) / 2)} {n(x)},{n(head_y)}"
    p.append(path(d_stem, "none", SEPIA, 3.4 * s))
    p.append(path(d_stem, "none", "#5f7e58", 1.9 * s))
    # 花序基部的两枚绿色苞片
    for sgn in (-1, 1):
        p.append(path(f"M {n(x)},{n(head_y + 7*s)} Q {n(x + sgn * 9*s)},{n(head_y + 5*s)} {n(x + sgn * 14*s)},{n(head_y - 2*s)} Q {n(x + sgn * 6*s)},{n(head_y + 1*s)} {n(x)},{n(head_y + 3*s)} Z", GREEN, SEPIA, 1.05))
    L = 24 * s
    # 两层细丝：后层略暗略短，前层较亮；不再画连续外弧，避免像折扇或雨伞
    for layer in range(2):
        count = rays - (1 if layer == 0 else 0)
        for i in range(count):
            t = i / (count - 1)
            ang = math.radians(-58 + t * 116 + (layer * 4.0))
            size_f = (0.82 if layer == 0 else 0.94) + 0.16 * math.cos(ang)
            rr = L * size_f * (0.98 + 0.04 * math.sin(i * 2.3 + phase))
            ex = x + math.sin(ang) * rr
            ey = head_y - math.cos(ang) * rr + (math.sin(ang) ** 2) * 3.2 * s
            midx = x + math.sin(ang) * rr * 0.52
            midy = head_y - math.cos(ang) * rr * 0.58 - 1.2 * s
            col = ("#7c955f", "#98a06a", "#6d8b59")[(i + phase + layer) % 3] if layer == 0 else (GREEN_L, "#a0a46c", "#c2a25e")[(i + phase) % 3]
            p.append(path(f"M {n(x)},{n(head_y + 2*s)} Q {n(midx)},{n(midy)} {n(ex)},{n(ey)}", "none", col, (0.85 if layer == 0 else 1.05) * s))
            # 穗端羽状小丛：三根极短分叉
            for k, da in enumerate((-0.55, 0.0, 0.55)):
                aa = ang + da * 0.55
                tl = (3.6 - 0.7 * abs(k - 1)) * s
                p.append(path(f"M {n(ex)},{n(ey)} l {n(math.sin(aa) * tl)},{n(-math.cos(aa) * tl)}", "none", "#b28b54" if layer else "#8e7a4d", 1.0 * s))
            if layer == 1 and i % 2 == 0:
                p.append(circle(ex + math.sin(ang) * 4.2 * s, ey - math.cos(ang) * 4.2 * s, 1.15 * s, (GOLD_L, RED_L, "#c6985a")[(i + phase) % 3], None, 0))
    return "".join(p)


def fish_tilapia(x, y, s=1.0, facing=1, tone="gold"):
    """尼罗河罗非鱼（bolti）：高背椭圆身、棘状背鳍、扇尾与成排细鳞。"""
    _l = globals()["line"]
    if tone == "gold":
        base, light, back, fin = "#c7a66d", "#e8d6a8", "#997b4c", "#b16a45"
        fin2, line, scale_col = "#d3b987", SEPIA, "#8f6f43"
    else:
        base, light, back, fin = "#8fa8a2", "#d5dbc9", "#5e7f80", "#b16a45"
        fin2, line, scale_col = "#b6c4b7", "#324745", "#4e6d6e"
    p = []
    # 尾鳍（左侧）：柔和的扇形尾，不用锯齿形
    p.append(path("M -34,-5 C -46,-17 -58,-22 -71,-19 C -67,-8 -67,8 -71,20 C -57,22 -45,15 -34,6 Z", fin2, line, 1.55))
    for k in range(5):
        p.append(path(f"M -39,{n(-1.5 + k*0.8)} L {n(-67)},{n(-14 + k*8.2)}", "none", line, 0.8, 'opacity="0.5"'))
    # 背鳍：一整片低矮的圆帆状鳍，内画细鳍条
    p.append(path("M -24,-22 C -25,-32 -14,-37 -2,-35 C 12,-34 23,-29 31,-21 Z", fin2, line, 1.4))
    for k in range(6):
        bx = -20 + k * 8
        tx = -17 + k * 7.3
        ty = -32 + abs(k - 2.5) * 1.1
        p.append(_l(bx, -22, tx, ty, line, 0.75, 'opacity="0.5"'))
    # 臀鳍与腹鳍：小而圆的平涂鳍片
    p.append(path("M -15,20 C -20,25 -18,29 -13,29 C -8,27 -4,28 1,27 C 3,24 4,23 5,21 Z", fin2, line, 1.3))
    # 身体
    body = ("M -40,0 C -32,-20 -14,-31 4,-29 C 23,-28 38,-17 47,-2 "
            "C 40,13 26,25 6,27 C -14,28 -32,18 -40,0 Z")
    p.append(path(body, base, line, 1.8))
    # 鱼身只用一种赭黄颜料平涂，靠鳞片与鳍条线表现结构
    # 细鳞（由椭圆边界筛选位置）
    cx0, cy0, rx0, ry0 = 2.0, -1.0, 38.0, 23.5
    for row in range(-3, 4):
        for col_i in range(-5, 7):
            sx = col_i * 6.6 + (3.3 if row % 2 else 0)
            sy = row * 6.6 - 1
            # 头胸与鳍基附近不放鳞
            if ((sx - cx0) / rx0) ** 2 + ((sy - cy0) / ry0) ** 2 > 0.78 or sx > 15 or sx < -29:
                continue
            p.append(path(f"M {n(sx - 2.6)},{n(sy)} q 2.6,3.4 5.2,0", "none", scale_col, 0.8, 'opacity="0.6"'))
    # 侧线
    p.append(path("M -30,3 C -8,0 16,0 42,3", "none", line, 0.9, 'opacity="0.45"'))
    # 鳃盖
    p.append(path("M 21,-21 C 30,-11 31,8 22,22", "none", line, 1.3, 'opacity="0.8"'))
    p.append(path("M 24,-14 C 28,-7 28,5 24,13", "none", line, 0.8, 'opacity="0.45"'))
    # 胸鳍
    p.append(path("M 14,3 C 4,7 -6,14 -11,23 C 0,21 10,17 18,9 Z", fin, line, 1.3))
    for k in range(3):
        p.append(_l(12 - k * 3, 6 + k * 1.5, 0 - k * 3, 17 + k * 1.5, line, 0.7, 'opacity="0.55"'))
    # 眼睛、唇、鼻孔
    p.append(circle(31, -6, 4.3, GOLD_L, line, 1.2))
    p.append(circle(32, -6, 2.2, INK))
    p.append(circle(40, -3.0, 0.95, line))
    p.append(path("M 47,-2 C 43,0 41,2 38,3 M 45,3 Q 40,4 37,2.5", "none", line, 1.25))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(facing * s)} {n(s)})", 'data-role="tilapia"')


def fish_perch(x, y, s=1.0, facing=1):
    """修长的尼罗河鲈：银绿长身、四道暗色横带，呼应内巴蒙壁画中的游鱼。"""
    _l = globals()["line"]
    base, light, back, fin, line = "#a8b29c", "#e0ddc4", "#6d876f", "#8a9d83", "#3a493e"
    p = []
    # 尾鳍：柔和的扇形
    p.append(path("M -43,-4 C -55,-17 -65,-22 -75,-18 C -71,-5 -71,8 -75,21 C -62,23 -52,15 -42,5 Z", fin, line, 1.6))
    for k in range(4):
        p.append(_l(-47, 0, -70, -13 + k * 10, line, 0.75, 'opacity="0.5"'))
    # 背鳍：低而长的圆帆状鳍
    p.append(path("M -27,-14 C -24,-26 -11,-31 4,-29 C 16,-28 25,-23 31,-15 Z", fin, line, 1.35))
    for k in range(5):
        bx = -22 + k * 10
        tx = -19 + k * 9.0
        ty = -26 + abs(k - 2) * 1.2
        p.append(_l(bx, -15, tx, ty, line, 0.7, 'opacity="0.5"'))
    # 臀鳍
    p.append(path("M -12,12 C -16,18 -14,23 -9,24 C -4,22 1,23 6,21 C 8,18 8,15 8,13 Z", fin, line, 1.25))
    # 身体
    body = ("M -45,0 C -36,-15 -14,-22 8,-21 C 28,-20 42,-10 49,-1 "
            "C 42,10 28,19 8,20 C -14,21 -36,14 -45,0 Z")
    p.append(path(body, base, line, 1.75))
    # 四道深青灰横斑：这是体表花纹，用线条平描，不是明暗
    for bx in (-22, -8, 8, 23):
        p.append(path(f"M {bx},-17 C {bx + 3},-7 {bx + 3},6 {bx - 1},17", "none", "#526b57", 3.6, 'opacity="0.85"'))
    # 细鳞弧
    for row in range(-2, 3):
        for col_i in range(-5, 5):
            sx = col_i * 6.3 + (3.1 if row % 2 else 0)
            sy = row * 6.2
            if abs(sx + 3) > 31 or abs(sy) > 13:
                continue
            p.append(path(f"M {n(sx - 2.3)},{n(sy)} q 2.3,2.9 4.6,0", "none", "#5e7562", 0.75, 'opacity="0.85"'))
    p.append(path("M 23,-19 C 30,-9 30,8 23,19", "none", line, 1.25, 'opacity="0.8"'))
    # 胸鳍
    p.append(path("M 11,2 C 1,5 -9,11 -15,19 C -4,17 7,13 16,7 Z", fin, line, 1.25))
    p.append(circle(34, -5, 3.7, GOLD_L, line, 1.15))
    p.append(circle(35, -5, 1.9, INK))
    p.append(path("M 49,-1 C 45,0 43,2 40,3 M 46,3 Q 41,4 39,2.5", "none", line, 1.2))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(facing * s)} {n(s)})", 'data-role="perch"')


def waterfowl(x, y, s=1.0, facing=1, kind="goose"):
    """游水的埃及鹅或绿头鸭：分层羽翼、S 形颈、水中倒影与涟漪。"""
    if kind == "goose":   # 埃及鹅：黄褐身、栗色胸斑、深色眼斑、白色翼覆羽
        body, body_l, back, wing, wing_d = "#c8ad7e", "#ead7ae", "#8a6f4a", "#a58658", "#71573a"
        breast, head, neck, bill, spec = "#9a5c3d", "#cdb389", "#d9c295", "#c98d59", "#f1e5c8"
        bill_tip = "#6f3d2b"; eye_patch = "#4a3020"; ring = None; tail = "#4a3826"
    else:                 # 绿头鸭：青绿头、白颈环、栗胸、灰褐身
        body, body_l, back, wing, wing_d = "#b5a688", "#e1d7be", "#7e725f", "#9e9380", "#665d4e"
        breast, head, neck, bill, spec = "#8e4e36", "#315f6b", "#274f5a", "#d4a94f", "#4f7d9e"
        bill_tip = "#4a3523"; eye_patch = None; ring = "#eee4ce"; tail = "#3d3329"
    p = []
    # 尾羽
    p.append(path("M -40,-3 C -54,-12 -64,-14 -70,-8 C -64,-3 -58,3 -50,7 C -45,5 -42,1 -40,-3 Z", tail, SEPIA, 1.55))
    # 身体
    body_d = ("M -42,4 C -36,-12 -18,-22 5,-21 C 24,-20 38,-11 41,1 "
              "C 35,15 14,23 -10,21 C -26,20 -37,14 -42,4 Z")
    p.append(path(body_d, body, SEPIA, 1.8))
    # 栗色胸斑是第二块平涂羽色
    p.append(path("M 22,-8 C 34,-6 40,0 39,5 C 34,14 20,18 8,18 C 16,10 22,2 22,-8 Z", breast, SEPIA, 1.0))
    # 折翼：主体与三层覆羽
    p.append(path("M -33,-2 C -24,-14 -4,-18 16,-13 C 24,-11 29,-7 31,-3 C 18,4 -4,8 -26,6 C -31,5 -33,2 -33,-2 Z", wing, SEPIA, 1.5))
    # 翼羽鳞列
    for r, (yy, nspan, rad) in enumerate((( -9, 7, 3.4), (-4, 8, 3.6), (1, 8, 3.4))):
        for k in range(nspan):
            fx = -24 + k * (46 / (nspan - 1)) + (r % 2) * 2.2
            fy = yy + (0.7 * k if r > 0 else -0.3 * k)
            p.append(path(f"M {n(fx - rad)},{n(fy)} q {n(rad)},4.2 {n(rad * 2)},0", "none", SEPIA_L if r != 2 else "#d1b987", 1.25, 'opacity="0.85"'))
    # 白色翼镜/覆羽带
    if kind == "goose":
        p.append(path("M -24,3 C -10,-2 8,-3 20,0", "none", spec, 4.0))
        p.append(path("M -15,-3 C -3,-8 12,-8 23,-4", "none", "#7a5c3b", 2.2))
    else:
        p.append(path("M -13,-5 C -3,-8 9,-7 17,-3 C 8,0 -3,0 -13,-2 Z", spec, SEPIA, 1.05))
        p.append(path("M -20,5 C -8,1 6,0 16,2", "none", "#eee3c8", 2.8))
    # 尾端白斑（埃及鹅有白臀羽）
    if kind == "goose":
        p.append(path("M -37,-2 C -31,-8 -24,-8 -20,-4 C -26,0 -31,5 -36,6 Z", "#eee2c8", SEPIA, 1.1))
    # 颈部：水禽在水面游动时昂起的长颈，呈自然 S 形，不贴着头画成海豹状
    neck_d = ("M 17,-7 C 21,-24 27,-38 32,-50 C 36,-59 43,-67 51,-64 C 59,-62 62,-53 57,-47 "
              "C 52,-42 46,-34 44,-25 C 42,-17 41,-11 41,-5 Z")
    p.append(path(neck_d, neck, SEPIA, 1.75))
    # 颈侧羽毛细纹
    for k in range(4):
        p.append(path(f"M {n(25 + k*3.3)},{n(-19 - k*7)} q 5,-3 9,-2", "none", "#a69067", 1.0, 'opacity="0.85"'))
    # 头
    p.append(ellipse(51, -61, 11.6, 9.6, head, SEPIA, 1.65, 'transform="rotate(-8 51 -61)"'))
    if ring:
        p.append(path("M 29,-35 Q 38,-31 46,-37", "none", ring, 3.4))
    if eye_patch:
        p.append(path("M 45,-66 C 48,-70 54,-69.5 58,-66 C 54,-66.5 50,-65.5 45,-66 Z", eye_patch, None, 0))
    p.append(circle(53.5, -62.4, 2.0, "#e8cf9b" if kind == "goose" else GOLD_L, SEPIA, 0.9))
    p.append(circle(54.0, -62.4, 1.1, INK))
    # 喙
    p.append(path("M 61,-64 C 69,-64 79,-61 86,-57 C 82,-53 75,-51 66,-52 C 64,-56 62,-60 61,-64 Z", bill, SEPIA, 1.4))
    p.append(path("M 76,-61 C 80,-60 84,-58 86,-57 C 82,-53 78,-52 74,-52 C 76,-55 77,-58 76,-61 Z", bill_tip, None, 0))
    p.append(path("M 63,-56 Q 71,-56 82,-56", "none", SEPIA, 1.0))
    p.append(circle(69, -60, 0.95, SEPIA, None, 0))
    # 水线涟漪
    for i, yy in enumerate((20, 24)):
        ww = 46 - i * 8
        p.append(path(f"M {n(-ww)},{yy} q 11,-4 22,0 t 22,0 t 22,0 t 22,0", "none", "#a9c0bd", 1.4, 'opacity="0.5"'))
    return group(p, f"translate({n(x)} {n(y)}) scale({n(facing * s)} {n(s)})", 'data-role="waterfowl"')


def lotus_clump(base_x, base_y, blooms, buds, leaves, s=1.0):
    """从水中丛生的莲花：bloom/bud 项为 (x, y, scale, kind, rot)。"""
    p = []
    # 叶丛（贴水或斜出）
    for (lx, ly, ls, lr, lf) in leaves:
        p.append(slim_leaf(lx, ly, ls, lr, lf))
    # 茎与花苞
    for (bx, by, bs, bk, br) in blooms + buds:
        ctrl_x = base_x + (bx - base_x) * 0.3
        ctrl_y = base_y - (base_y - by) * 0.55
        d = f"M {n(base_x)},{n(base_y)} Q {n(ctrl_x)},{n(ctrl_y)} {n(bx)},{n(by)}"
        p.append(stem(d, 2.7))
    for (bx, by, bs, bk, br) in buds:
        p.append(lotus_bud(bx, by, bs, bk, br))
    for (bx, by, bs, bk, br) in blooms:
        p.append(lotus_bloom(bx, by, bs, bk, br))
    # 根部小水纹
    p.append(path(f"M {n(base_x - 34)},{n(base_y + 2)} q 12,-5 24,0 t 24,0 t 20,0", "none", "#b3c8c2", 1.5, 'opacity="0.5"'))
    return "".join(p)


def build_nile_scene():
    out = []
    out.append('<g clip-path="url(#clipNile)">')
    # 贴水睡莲叶（在鱼与花丛之后）
    for px, py, ps, pr, pf in ((118, 965, 0.82, -8, TEAL), (210, 944, 0.6, 4, GREEN),
                               (735, 968, 0.8, 6, TEAL_D), (852, 950, 0.56, -6, GREEN),
                               (1390, 967, 0.82, 5, TEAL), (1500, 943, 0.58, -10, GREEN),
                               (516, 959, 0.5, 9, GREEN)):
        out.append(lily_pad(px, py, ps, pr, pf))
    # 左侧莲花丛
    out.append(lotus_clump(152, 978, blooms=[(120, 906, 0.86, "blue", -20), (154, 878, 0.96, "blue", 1), (194, 899, 0.78, "white", 18)],
                           buds=[(174, 932, 0.62, "pink", 16), (133, 940, 0.58, "pink", -16)],
                           leaves=[(126, 957, 0.62, -18, GREEN), (164, 968, 0.72, -152, GREEN_D), (180, 962, 0.66, -28, TEAL), (142, 974, 0.55, -172, GREEN_L)]))
    # 纸莎草第一丛
    for tx, hy, lean, sc, ph, bx in ((474, 864, -4, 0.9, 0, 498), (502, 854, 2, 1.0, 1, 500), (532, 874, 5, 0.82, 2, 504)):
        # 茎从水底丛生，头部分散
        dx = tx - bx
        out.append(papyrus_umbel(tx, hy, bx, 979, sc, lean, 13, ph))
    for lx, ly, lr, ls, lf in ((476, 969, -140, 0.82, GREEN), (488, 970, -108, 0.72, GREEN_L), (514, 971, -62, 0.8, GREEN), (522, 970, -30, 0.68, GREEN_D)):
        out.append(slim_leaf(lx, ly, ls, lr, lf))
    # 中左莲花丛
    out.append(lotus_clump(780, 979, blooms=[(746, 902, 0.8, "white", -18), (786, 878, 0.9, "blue", 4), (822, 914, 0.7, "blue", 22)],
                           buds=[(806, 936, 0.56, "pink", 16), (728, 938, 0.52, "pink", -22)],
                           leaves=[(750, 968, 0.7, -160, GREEN), (792, 974, 0.7, -20, GREEN_L), (814, 965, 0.62, -38, TEAL), (770, 974, 0.6, -186, GREEN_D)]))
    # 第二丛纸莎草
    for tx, hy, lean, sc, ph, bx in ((1184, 860, -3, 0.9, 1, 1208), (1212, 852, 2, 1.0, 0, 1210), (1242, 874, 5, 0.82, 2, 1214)):
        out.append(papyrus_umbel(tx, hy, bx, 979, sc, lean, 13, ph))
    for lx, ly, lr, ls, lf in ((1186, 970, -144, 0.8, GREEN), (1198, 972, -110, 0.72, GREEN_L), (1226, 971, -58, 0.82, GREEN), (1234, 970, -28, 0.68, GREEN_D)):
        out.append(slim_leaf(lx, ly, ls, lr, lf))
    # 右侧莲花丛
    out.append(lotus_clump(1444, 977, blooms=[(1414, 905, 0.82, "white", -20), (1452, 878, 0.94, "blue", 2), (1486, 900, 0.78, "blue", 20)],
                           buds=[(1472, 930, 0.58, "pink", 18), (1420, 938, 0.55, "pink", -18)],
                           leaves=[(1418, 970, 0.66, -156, GREEN), (1458, 968, 0.68, -26, GREEN_L), (1478, 968, 0.58, -44, TEAL), (1435, 975, 0.58, -184, GREEN_D)]))
    # ---------------- 游鱼 ----------------
    out.append(fish_tilapia(252, 893, 0.92, 1, "gold"))
    out.append(fish_perch(1012, 888, 0.9, -1))
    out.append(fish_tilapia(642, 884, 0.98, -1, "gold"))
    out.append(fish_perch(900, 940, 0.62, 1))
    out.append(fish_tilapia(1318, 900, 0.92, 1, "blue"))
    # ---------------- 水禽 ----------------
    out.append(waterfowl(384, 940, 0.92, -1, "goose"))
    out.append(waterfowl(1082, 944, 0.88, 1, "duck"))
    # 零星小鱼与浮萍
    for fx, fy, s, fc, fac in ((716, 940, 0.5, "#8fa8a2", 1), (556, 932, 0.34, "#c7a66d", -1), (1246, 934, 0.38, "#c7a66d", -1), (476, 902, 0.3, "#8fa8a2", 1)):
        out.append(fish_perch(fx, fy, s, fac))
    # 水泡
    for bx, by, r in ((300, 862, 2.3), (314, 852, 1.6), (286, 876, 1.4), (668, 852, 2.1), (1050, 860, 2.0),
                      (1068, 848, 1.5), (1352, 866, 1.8), (1340, 854, 1.3), (566, 900, 1.6), (820, 862, 1.6)):
        out.append(circle(bx, by, r, "none", "#9eb9b4", 1.1, 'opacity="0.55"'))
    out.append('</g>')
    return "".join(out)


# ==========================================================================
# 七、矿物颜料颗粒（不做裂纹、剥片与缺角）
# ==========================================================================
def build_aging():
    """矿物颜料的细小颗粒：只做点状颗粒，不做裂纹、剥片、缺角或任何光影。"""
    rnd = random.Random(1954)
    out = []
    light = ["#ead7ad", "#f1e2bf", "#e2c998"]
    dark = ["#7a5634", "#66472c", "#8b643d"]
    zones = ((330, 438, 176, 310), (1168, 1288, 234, 332))

    def blocked(px, py):
        return any(x0 <= px <= x1 and y0 <= py <= y1 for x0, x1, y0, y1 in zones)

    px0, px1 = (10, 1590) if PLAIN_TOP else (60, 1540)
    py0, py1 = (8, H - 12) if PLAIN_TOP else (54, 1006)
    # 细小的浅/深矿物颗粒
    for _ in range(300):
        px = rnd.uniform(px0, px1); py = rnd.uniform(py0, py1)
        if blocked(px, py):
            continue
        r = rnd.uniform(0.35, 1.0)
        if rnd.random() < 0.55:
            col = rnd.choice(light); op = rnd.uniform(0.22, 0.52)
        else:
            col = rnd.choice(dark); op = rnd.uniform(0.10, 0.28)
        out.append(circle(px, py, r, col, None, 0, f'opacity="{op:.2f}"'))
    # 少量稍大的矿物颗粒（半径仍约 1 像素）
    for _ in range(45):
        px = rnd.uniform(px0, px1); py = rnd.uniform(py0, py1)
        if blocked(px, py):
            continue
        out.append(circle(px, py, rnd.uniform(0.9, 1.35), rnd.choice(light + dark), None, 0,
                          f'opacity="{rnd.uniform(0.16,0.36):.2f}"'))
    return "".join(out)


# ==========================================================================
# 四、SVG defs 与页面装配（后续在各节补齐人物、神龛、供桌、河池）
# ==========================================================================
def build_defs():
    clip_main = (f'<rect x="0" y="0" width="1600" height="{H}"/>' if PLAIN_TOP
                 else '<rect x="48" y="48" width="1504" height="758"/>')
    clip_nile = ('' if PLAIN_TOP
                 else '<rect x="48" y="818" width="1504" height="168"/>')
    return f"""
<defs>
  <!-- 古埃及壁画设色：每种颜料只有一个平涂色，不设明暗渐变、高光或投影 -->
  <linearGradient id="wallBase"><stop offset="0" stop-color="#c89a5c"/><stop offset="1" stop-color="#c89a5c"/></linearGradient>
  <linearGradient id="plasterGrad"><stop offset="0" stop-color="#d2a669"/><stop offset="1" stop-color="#d2a669"/></linearGradient>
  <linearGradient id="registerGrad"><stop offset="0" stop-color="#d0a466"/><stop offset="1" stop-color="#d0a466"/></linearGradient>
  <linearGradient id="friezeShade"><stop offset="0" stop-color="#d9b276" stop-opacity="0"/><stop offset="1" stop-color="#d9b276" stop-opacity="0"/></linearGradient>
  <linearGradient id="skyGrad"><stop offset="0" stop-color="#1e4058"/><stop offset="1" stop-color="#1e4058"/></linearGradient>
  <linearGradient id="nileGrad"><stop offset="0" stop-color="#1c4552"/><stop offset="1" stop-color="#1c4552"/></linearGradient>
  <linearGradient id="sunDisk"><stop offset="0" stop-color="#a94830"/><stop offset="1" stop-color="#a94830"/></linearGradient>
  <linearGradient id="skinGrad"><stop offset="0" stop-color="#b3613b"/><stop offset="1" stop-color="#b3613b"/></linearGradient>
  <linearGradient id="skinArmGrad"><stop offset="0" stop-color="#b3613b"/><stop offset="1" stop-color="#b3613b"/></linearGradient>
  <linearGradient id="linenGrad"><stop offset="0" stop-color="#efe4c9"/><stop offset="1" stop-color="#efe4c9"/></linearGradient>
  <linearGradient id="linenShroud"><stop offset="0" stop-color="#efe4c9"/><stop offset="1" stop-color="#efe4c9"/></linearGradient>
  <linearGradient id="goldGrad"><stop offset="0" stop-color="#c99c4b"/><stop offset="1" stop-color="#c99c4b"/></linearGradient>
  <linearGradient id="gilt"><stop offset="0" stop-color="#e0bb6c"/><stop offset="1" stop-color="#e0bb6c"/></linearGradient>
  <linearGradient id="woodGrad"><stop offset="0" stop-color="#4b2f20"/><stop offset="1" stop-color="#4b2f20"/></linearGradient>
  <linearGradient id="greenGrad"><stop offset="0" stop-color="#557f68"/><stop offset="1" stop-color="#557f68"/></linearGradient>
  <linearGradient id="tealGrad"><stop offset="0" stop-color="#3c7977"/><stop offset="1" stop-color="#3c7977"/></linearGradient>
  <linearGradient id="crownGrad"><stop offset="0" stop-color="#efe3c8"/><stop offset="1" stop-color="#efe3c8"/></linearGradient>
  <linearGradient id="shrineShade"><stop offset="0" stop-color="#a9793f" stop-opacity="0"/><stop offset="1" stop-color="#a9793f" stop-opacity="0"/></linearGradient>
  <clipPath id="clipMain">{clip_main}</clipPath>
  <clipPath id="clipNile">{clip_nile}</clipPath>
  <!-- 材质颗粒：细小的深/浅砂粒与淡淡的水彩式不匀，不含方向性，不制造光影 -->
  <filter id="grainCoarse" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="3" seed="7" stitchTiles="stitch" result="noise"/>
    <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0.38  0 0 0 0 0.25  0 0 0 0 0.12  0.75 0 0 0 -0.18"/>
  </filter>
  <filter id="grain" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="2" seed="11" stitchTiles="stitch" result="noise"/>
    <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0.17  0 0 0 0 0.11  0 0 0 0 0.06  1.10 0 0 0 -0.28"/>
  </filter>
  <filter id="grainLight" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="2" seed="29" stitchTiles="stitch" result="noise"/>
    <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0.98  0 0 0 0 0.90  0 0 0 0 0.72  0.95 0 0 0 -0.34"/>
  </filter>
</defs>
"""


def build_frame_lines():
    out = []
    # 外框与各分区之间的线脚（细线，不用粗黑框）
    def frame_rect(x0, y0, x1, y1, col, w, extra=""):
        return rect(x0, y0, x1 - x0, y1 - y0, "none", 0, col, w, extra)
    if PLAIN_TOP:
        # 无边框版：不画外框与底部块饰边，也不设河池；只保留人物脚下的地面线
        x0, x1 = 0, W
    else:
        out.append(frame_rect(40, 32, 1560, 1028, SEPIA, 2.4))
        out.append(frame_rect(46, 38, 1554, 1022, GOLD, 2.8))
        out.append(frame_rect(52, 44, 1548, 1016, GOLD_D, 1.1))
        out.append(frame_rect(56, 48, 1544, 1012, RED_D, 1.0, 'opacity="0.75"'))
        x0, x1 = 48, 1552
    # 主画面底边（人物与神祇脚下的地面线）
    out.append(line(x0, 807, x1, 807, SEPIA, 3.0))
    out.append(line(x0, 811, x1, 811, GOLD, 2.2))
    out.append(line(x0, 815, x1, 815, RED_D, 1.3))
    if not PLAIN_TOP:
        # 尼罗河带上下线脚
        out.append(line(48, 818, 1552, 818, GOLD_D, 2.2))
        out.append(line(48, 822, 1552, 822, RED, 1.0))
        out.append(line(48, 984, 1552, 984, RED, 1.1))
        out.append(line(48, 987, 1552, 987, GOLD, 2.4))
    return "".join(out)


def build_dado():
    out = []
    # 古埃及「块饰边」：赭红、埃及蓝、金赭与孔雀绿的大色块依次排列，不作小方格或中线
    out.append(rect(48, 993, 1504, 27, "#c49a58", 0))
    cols = [RED, LAPIS, GREEN, GOLD_L, RED, LAPIS, GREEN, GOLD_L]
    x = 48
    i = 0
    while x < 1552:
        w = 32
        out.append(rect(x + 4, 997, w - 8, 19, cols[i % len(cols)], 0, SEPIA, 0.9, 'opacity="0.92"'))
        x += w
        i += 1
    out.append(line(48, 1020, 1552, 1020, SEPIA, 2.0))
    out.append(line(48, 1023, 1552, 1023, GOLD, 1.6))
    return "".join(out)


def build_svg():
    parts = []
    parts.append('<?xml version="1.0" encoding="UTF-8"?>')
    parts.append(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" aria-labelledby="muralTitle muralDesc">')
    variant = "（无顶饰带·无边框·无河池纹带版）" if PLAIN_TOP else ""
    parts.append(f'<title id="muralTitle">奥西里斯的供桌 · 新王国底比斯墓室壁画风矢量插画{variant}</title>')
    top_note = "顶部不设星空天花与赫克尔植物饰带，四周不设边框线脚与底部块饰边，底部也不设尼罗河动植物纹带，只留赭黄灰泥墙满幅通到画布边缘" if PLAIN_TOP else "顶部为星空天花与赫克尔植物饰带"
    bottom_note = "底部不设尼罗河动植物纹带，人物脚下保留细地面线，其余为素灰泥墙" if PLAIN_TOP else "底部为尼罗河莲花、纸莎草、鱼与野鸭纹带"
    parts.append(f'<desc id="muralDesc">原创古埃及新王国墓室壁画风格矢量图（{top_note}）：赭黄灰泥底上，一位戴假发与金头环的王者手持香炉，向端坐神龛中绿肤白裹尸布的奥西里斯献祭；中央为堆满面包、禽肉、果品、酒罐与蓝莲花的供桌；背景为带翼日轮与密集的竖排圣书体装饰铭文，{bottom_note}。全图由程序化 SVG 路径构成。</desc>')
    parts.append(build_defs())
    parts.append('<g id="background">' + build_background() + '</g>')
    if not PLAIN_TOP:
        parts.append('<g id="dado">' + build_dado() + '</g>')
    parts.append('<g id="frame-lines">' + build_frame_lines() + '</g>')
    parts.append('<g id="hieroglyph-columns">' + build_text_columns() + '</g>')
    parts.append('<g id="winged-sun">' + build_winged_sun() + '</g>')
    scenes = [("shrine-osiris", "build_osiris_scene"), ("offering-table", "build_offering_scene"),
              ("king", "build_king_scene")]
    if not PLAIN_TOP:
        scenes.append(("nile-frieze", "build_nile_scene"))
    scenes.append(("aging", "build_aging"))
    for name, fn in scenes:
        if fn in globals():
            parts.append(f'<g id="{name}">' + globals()[fn]() + '</g>')
    # 细密的灰泥与矿物颜料颗粒（材质纹理，不是光影）
    parts.append('<g id="grain-overlay">')
    parts.append(f'<rect id="paper-coarse" x="0" y="0" width="{W}" height="{H}" fill="#ffffff" filter="url(#grainCoarse)" opacity="0.27"/>')
    parts.append(f'<rect id="paper-grain" x="0" y="0" width="{W}" height="{H}" fill="#ffffff" filter="url(#grain)" opacity="0.48"/>')
    parts.append(f'<rect id="paper-light" x="0" y="0" width="{W}" height="{H}" fill="#ffffff" filter="url(#grainLight)" opacity="0.38"/>')
    parts.append('</g>')
    parts.append('</svg>')
    return "\n".join(parts)


def main():
    global PLAIN_TOP, H
    PLAIN_TOP = "--plain-top" in sys.argv[1:]
    H = 900 if PLAIN_TOP else 1060
    ROOT.mkdir(parents=True, exist_ok=True)
    svg = build_svg()
    name = "egyptian_mural_plain_top.svg" if PLAIN_TOP else "egyptian_mural_flatcolor.svg"
    out = ROOT / name
    out.write_text(svg, encoding="utf-8")
    print(f"Wrote {out} ({out.stat().st_size} bytes, {len(svg)} chars)")


if __name__ == "__main__":
    main()
