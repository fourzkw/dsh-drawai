#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
《称心审判》— 古埃及《亡灵书》典故的纯矢量壁画式插画（1600×900，可 2× 导出 3200×1800）

取材自大英博物馆藏《胡内弗亡灵书》（Papyrus of Hunefer，约公元前 1300 年，第 19 王朝）：
  亡者胡内弗由阿努比斯引入审判厅；阿努比斯校准天平，将亡者之心与玛阿特的鸵鸟羽对称；
  鹮首的托特执芦苇笔在书板上记录；鳄首、狮身、河马后躯的阿米特蹲伏等待；
  天平平衡，亡者获称“义者”，由隼首的荷鲁斯引见给端坐神龛的奥西里斯。

造型与设色遵循新王国埃及艺术：
  * 严格侧面头、正面肩、正面杏眼（“正面律”），扁平身体、细赭线、平涂矿物颜料；
  * 不使用明暗渐变、投影或现代奇幻造型；只有均匀细密的灰泥/纸莎草颗粒；
  * 顶部十六位神祇为亡灵书中的审判者；下方为叙事主场景，底部为三行小字铭文。
纯 Python 标准库生成 SVG，无位图、无外部字体、无脚本。
"""
import sys
import math
import random
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import generate_mural_flatcolor as B
from generate_mural_flatcolor import (
    n, lerp, quad_pt, cubic_pt, path, line, pline, rect, circle, ellipse, group, poly,
    star_pts, stroke_double, text_column, draw_sign, face_unit, uraeus_small,
    lotus_bloom, lotus_bud, slim_leaf, lily_pad, papyrus_umbel, _uraeus, _feather,
    build_osiris_local, build_winged_sun as base_winged_sun,
)

W, H = 1600, 900
REPO = ROOT.parents[1]
DEMO = REPO / "demos" / "25-egyptian-mural"

# 矿物颜料调色板（全部平涂）
INK = B.INK; INK_SOFT = B.INK_SOFT; SEPIA = B.SEPIA; SEPIA_L = B.SEPIA_L
SKIN = "#ad5c3a"; SKIN_L = "#c97854"; SKIN_D = "#86422c"; SKIN_LN = "#5e291c"
SKIN_G = B.SKIN_G; SKIN_GL = B.SKIN_GL; SKIN_GD = B.SKIN_GD; SKIN_GLN = B.SKIN_GLN
LINEN = B.LINEN; LINEN_L = B.LINEN_L; LINEN_S = B.LINEN_S; LINEN_SS = B.LINEN_SS
GOLD = B.GOLD; GOLD_L = B.GOLD_L; GOLD_D = B.GOLD_D
LAPIS = B.LAPIS; LAPIS_L = B.LAPIS_L; LAPIS_D = B.LAPIS_D
TEAL = B.TEAL; TEAL_L = B.TEAL_L; TEAL_D = B.TEAL_D
GREEN = B.GREEN; GREEN_L = B.GREEN_L; GREEN_D = B.GREEN_D
RED = B.RED; RED_L = B.RED_L; RED_D = B.RED_D
VIOLET = B.VIOLET; WHITE = B.WHITE
DARKWOOD = B.DARKWOOD; DARKWOOD_L = B.DARKWOOD_L

BG = "#d8b174"           # 赭黄底：平涂
BG_STAIN = "#c59558"     # 同色系稍深色斑（平涂，无渐变）
BG_LIGHT = "#e3c48c"     # 稍浅灰泥斑（平涂）
PLASTER_W = "#f1e6cc"


def limb(d, w, fill, outline=SEPIA, ow=1.8, extra=""):
    """圆头肢体：深色外轮廓 + 平涂肉色。"""
    return (path(d, "none", outline, w + 2 * ow, extra) +
            path(d, "none", fill, w, extra))


def band_line(cx, cy, dx, dy, half, col, accent=None, width=5.0):
    """跨过肢体的臂钏/腕钏（dx,dy 为单位方向向量）。"""
    x1, y1 = cx - dx * half, cy - dy * half
    x2, y2 = cx + dx * half, cy + dy * half
    out = [line(x1, y1, x2, y2, SEPIA, width + 2.6),
           line(x1, y1, x2, y2, col, width)]
    if accent:
        out.append(line(x1, y1, x2, y2, accent, max(1.0, width * 0.28),
                        'stroke-dasharray="1.2 3.2"'))
    return "".join(out)


def ankh_icon(x, y, s=1.0, fill="#4f9b90", outline=SEPIA, sw=1.6):
    """安卡（生命之符）：环结 + 横臂 + 竖柄。"""
    g = []
    g.append(ellipse(0, -15, 7.6, 9.6, "none", outline, 7.2 * s / s if False else 6.8, ""))
    g.append(ellipse(0, -15, 7.6, 9.6, "none", fill, 4.1))
    g.append(line(-15, -2, 15, -2, outline, 7.0))
    g.append(line(-15, -2, 15, -2, fill, 4.0))
    g.append(line(0, -6, 0, 24, outline, 7.0))
    g.append(line(0, -6, 0, 24, fill, 4.0))
    return group(g, f"translate({n(x)} {n(y)}) scale({n(s)})")


# ==========================================================================
# 底墙：满幅赭黄灰泥墙（无边框、无饰带、无裂纹、无明暗）
# ==========================================================================
def build_background():
    out = [rect(0, 0, W, H, BG, 0)]
    # 大面积同色系平涂斑，模拟手工抹灰的深浅不匀；不用渐变
    patches = [
        ("M 40,120 C 180,70 330,108 420,180 C 330,250 180,262 56,218 Z", BG_STAIN, 0.10),
        ("M 980,60 C 1180,28 1400,76 1540,188 C 1300,236 1100,214 980,150 Z", BG_LIGHT, 0.10),
        ("M 150,460 C 360,420 520,480 640,610 C 450,700 230,690 80,620 Z", BG_LIGHT, 0.08),
        ("M 900,520 C 1050,470 1220,500 1360,600 C 1180,690 1000,680 880,610 Z", BG_STAIN, 0.07),
        ("M 1220,880 C 1350,790 1500,800 1590,850 L 1600,900 L 1180,900 Z", BG_STAIN, 0.08),
    ]
    for d, col, op in patches:
        out.append(path(d, col, None, 0, f'opacity="{op}"'))
    return "".join(out)


# ==========================================================================
# 小型符号与王权器物
# ==========================================================================
def was_scepter(height=360, fill=GOLD_L, band=LAPIS):
    """瓦斯权杖：顶端为兽首、下端为叉形，竖直放置，原点在底端。"""
    g = []
    h = height
    # 叉形足
    g.append(path(f"M 0,0 L -12,{n(-30)} L -8,{n(-33)} L 0,{-10} L 8,{n(-33)} L 12,{n(-30)} Z", fill, SEPIA, 1.8))
    # 杖身
    g.append(line(0, -24, 0, -h + 44, SEPIA, 6.8))
    g.append(line(0, -24, 0, -h + 44, fill, 4.0))
    # 蓝色束带
    for yy in (-h + 78, -h + 92, -52):
        g.append(rect(-4.8, yy, 9.6, 8, band, 0, SEPIA, 1.0))
        g.append(line(-4.8, yy + 3.4, 4.8, yy + 3.4, GOLD, 1.2))
    # 兽首（古王国风格的塞特/瓦斯杖头）
    head = []
    head.append(path("M -5,-h+46 L -7,-h+22 C -8,-h+6 0,-h-2 14,-h-2 L 38,-h-3 C 48,-h-4 56,-h+2 60,-h+8 C 62,-h+12 58,-h+16 52,-h+14 L 38,-h+11 C 34,-h+10 30,-h+7 28,-h+2 L 20,-h+2 C 22,-h+12 18,-h+22 10,-h+22 L 5,-h+22 L 4,-h+46 Z", fill, SEPIA, 1.9))
    head.append(path(f"M 14,-h+4 C 18,-h+1 25,-h+1 29,-h+4", "none", SEPIA_L, 1.0))
    head.append(circle(46, -h + 5, 1.5, INK))
    head.append(circle(8, -h + 36, 2.4, band, SEPIA, 0.8))
    g.append(group(head))
    return "".join(g)


# ==========================================================================
# 神兽头部单元（坐标原点≈颅骨中心，面向 +x；后面由调用者缩放/定位）
# ==========================================================================
def jackal_head():
    """阿努比斯：黑色胡狼头，竖耳、长吻、金眼线。"""
    p = []
    # 远侧耳
    p.append(path("M -24,-34 C -38,-62 -52,-96 -55,-130 C -36,-118 -18,-93 -4,-62 C 2,-52 4,-42 4,-34 Z", INK, SEPIA, 1.8))
    p.append(path("M -26,-48 C -35,-68 -44,-90 -47,-112 C -35,-101 -23,-84 -12,-62 Z", "#8a4630", SEPIA_L, 1.0))
    # 近侧耳
    p.append(path("M 4,-40 C 2,-74 9,-113 23,-146 C 35,-121 39,-88 33,-58 C 30,-48 24,-42 18,-36 Z", INK, SEPIA, 1.9))
    p.append(path("M 11,-50 C 11,-77 16,-105 23,-128 C 29,-107 30,-84 25,-60 Z", "#914c33", SEPIA_L, 1.0))
    # 颅骨、长吻与下颌
    p.append(path("M -26,-30 C -20,-44 -4,-50 12,-47 C 24,-44 34,-36 46,-29 C 62,-20 82,-12 96,-6 C 104,-3 104,5 98,9 C 88,12 76,11 64,13 C 50,15 38,17 26,20 C 14,24 2,30 -8,32 C -22,22 -32,4 -32,-14 Z", INK, SEPIA, 2.0))
    p.append(path("M 96,6 C 86,10 72,8 58,10 C 46,12 40,16 34,18", "none", "#8a5a3c", 1.2))
    p.append(path("M 98,2 C 92,-5 82,-9 72,-12 M 92,5 C 96,2 99,0 100,-3", "none", SEPIA_L, 1.1))
    p.append(ellipse(95, -1, 4.2, 3.2, "#5a3b2a", SEPIA_L, 0.9))
    # 眼：白底、金色虹膜、黑瞳、长眼线
    p.append(path("M 27,-4 C 38,-12 52,-11 63,-3 C 52,2 38,2 27,-4 Z", LINEN_L, INK, 1.2))
    p.append(circle(47, -5, 3.7, GOLD, INK, 0.8))
    p.append(circle(47.5, -5, 1.8, INK))
    p.append(path("M 24,-5 C 35,-15 54,-14 66,-4", "none", INK, 2.5))
    p.append(path("M 24,-5 L 13,-7", "none", INK, 1.8))
    p.append(path("M 65,-4 C 76,-5 85,-8 91,-12", "none", GOLD_D, 2.2))
    p.append(path("M 27,6 C 42,2 58,5 72,3", "none", SEPIA_L, 1.0, 'opacity="0.8"'))
    return "".join(p)


def ibis_head():
    """托特：青蓝鹮首、长而下弯的喙、顶戴月轮。原点≈颅骨中心，颈向下延伸。"""
    p = []
    # 长颈（S 形，自下而上）
    p.append(path("M -8,98 C -26,72 -22,44 0,26 C 16,14 14,2 2,-4 L 28,-2 C 38,12 34,24 20,38 C 4,54 0,70 14,94 Z", "#244c61", SEPIA, 1.9))
    # 颈羽纹
    for i, yy in enumerate((82, 66, 50, 36)):
        p.append(path(f"M -10,{yy} Q 0,{yy-5} 10,{yy-1} M -4,{yy+4} Q 4,{yy} 10,{yy+2}", "none", TEAL_L, 0.9, 'opacity="0.8"'))
    # 后脑与头顶
    p.append(path("M -26,-4 C -30,-24 -18,-42 2,-46 C 20,-48 34,-38 34,-22 C 34,-10 26,2 14,6 C 2,8 -12,6 -26,4 Z", "#1f4257", SEPIA, 1.9))
    # 长而下弯的喙
    p.append(path("M 24,-24 C 44,-26 68,-16 90,4 C 102,15 110,30 112,48 C 104,41 97,31 88,24 C 66,7 42,-4 22,-10 Z", "#2b2f2d", SEPIA, 1.9))
    p.append(path("M 30,-15 C 52,-10 76,4 94,22 M 28,-9 C 48,-2 68,8 84,20", "none", TEAL_L, 1.0, 'opacity="0.7"'))
    p.append(path("M 26,-18 C 38,-19 50,-15 58,-10", "none", GOLD_D, 1.4))
    # 眼周白斑与眼
    p.append(path("M 2,-12 C 10,-22 22,-20 28,-10 C 20,-2 8,-2 2,-12 Z", LINEN_L, SEPIA, 1.1))
    p.append(circle(14, -12, 3.2, GOLD, INK, 0.8))
    p.append(circle(14.4, -12, 1.5, INK))
    p.append(path("M 0,-12 C 8,-22 22,-21 30,-11", "none", INK, 2.0))
    p.append(path("M 30,-11 C 37,-13 42,-17 45,-21", "none", GOLD_D, 2.0))
    # 头部细羽
    for (x0, y0, x1, y1) in ((6, -30, 14, -24), (14, -34, 22, -28), (-6, -20, -2, -10), (-12, -8, -6, 0)):
        p.append(line(x0, y0, x1, y1, TEAL_L, 0.9, 'opacity="0.75"'))
    # 月轮与新月托座
    p.append(path("M -30,-38 C -38,-58 -24,-82 0,-84 C 24,-82 38,-58 30,-38 C 22,-50 12,-56 0,-56 C -12,-56 -22,-50 -30,-38 Z", TEAL_D, SEPIA, 1.9))
    p.append(circle(0, -62, 23, GOLD, SEPIA, 2.0))
    p.append(circle(0, -62, 17.5, LINEN_L, SEPIA, 1.2))
    p.append(path("M -12,-68 C -4,-78 12,-76 16,-62 C 8,-68 -2,-68 -12,-60 Z", LAPIS_L, SEPIA, 1.0))
    p.append(circle(0, -62, 4.0, "none", GOLD_D, 1.2))
    # 小型圣蛇
    p.append(group([uraeus_small(0, 0, 0.8)], "translate(-20 -36) scale(-1 1)"))
    return "".join(p)


def falcon_head():
    """荷鲁斯：蓝绿隼首、钩喙、顶戴红日轮与金圣蛇。原点≈颅骨中心。"""
    p = []
    # 头顶与脸颊
    p.append(path("M -28,-20 C -26,-38 -10,-50 8,-48 C 26,-46 38,-34 44,-22 C 48,-14 54,-8 58,-2 C 56,6 50,10 44,8 C 36,6 30,0 24,-4 C 18,2 12,14 10,28 C 8,40 2,48 -8,54 L -30,50 C -22,34 -22,12 -28,-20 Z", "#2b566c", SEPIA, 2.0))
    # 隼首颊部白色羽斑
    p.append(path("M 4,2 C 16,0 28,4 34,12 C 30,24 20,36 8,40 C 0,32 -2,14 4,2 Z", LINEN, SEPIA, 1.2))
    for (x0, y0, x1, y1) in ((6, 12, 12, 14), (10, 20, 16, 22), (4, 26, 11, 28), (14, 28, 19, 30)):
        p.append(line(x0, y0, x1, y1, "#9c8b6c", 0.9))
    # 钩喙
    p.append(path("M 38,-24 C 48,-22 56,-14 61,-5 C 68,3 71,14 67,22 C 65,26 60,26 57,21 C 54,16 58,10 50,5 C 44,1 38,-4 34,-10 C 32,-16 34,-22 38,-24 Z", GOLD_L, SEPIA, 1.9))
    p.append(path("M 42,-20 C 50,-14 56,-6 62,4 C 66,10 66,16 64,20", "none", GOLD_D, 1.3))
    p.append(path("M 37,-15 C 42,-12 46,-8 50,-4 L 54,2 C 48,2 42,-2 38,-6 Z", RED_D, SEPIA, 1.0))
    p.append(circle(46, -12, 1.6, INK))
    # 眼与眉线
    p.append(path("M 10,-18 C 18,-24 28,-22 34,-15 C 26,-10 17,-11 10,-18 Z", LINEN_L, INK, 1.1))
    p.append(circle(22, -17.4, 3.0, GOLD, INK, 0.8))
    p.append(circle(22.4, -17.4, 1.5, INK))
    p.append(path("M 8,-20 C 16,-28 30,-25 38,-16", "none", INK, 2.1))
    p.append(path("M 6,-20 L -3,-22", "none", INK, 1.6))
    # 颈羽片
    for k in range(4):
        yy = 26 + k * 6
        p.append(path(f"M {n(-22 + k*2)}, {yy} Q {n(-12 + k*2)}, {yy+5} {n(-2 + k*2)}, {yy+1}", "none", TEAL_L, 1.0, 'opacity="0.75"'))
    # 日轮
    p.append(circle(0, -66, 25, GOLD, SEPIA, 2.0))
    p.append(circle(0, -66, 18.5, RED, SEPIA, 1.4))
    p.append(circle(0, -66, 18.5, "none", GOLD_L, 1.0))
    # 额前圣蛇
    p.append(group([uraeus_small(0, 0, 0.85)], "translate(41 -33)"))
    return "".join(p)


def human_head_with_wig(skin=SKIN, lip="#7d3427", wig_col="#1f1a15", band=True, band_col=GOLD, curls=True, scale=1.0):
    """普通人首 + 黑色假发（波波头/垂肩发）。返回以头部中心为原点的组。"""
    g = []
    # 后发与头顶
    g.append(path("M 12,-45 C -4,-56 -28,-52 -40,-34 C -50,-18 -46,8 -32,22 C -28,26 -22,26 -18,20 L -16,74 L 2,78 C 4,52 -2,24 2,4 C 4,-16 10,-32 16,-44 Z", wig_col, SEPIA, 1.8))
    # 前垂发
    g.append(path("M 8,-38 C 16,-28 16,-12 12,4 L 12,64 L 26,60 C 28,36 26,4 26,-12 C 26,-24 22,-34 16,-40 Z", wig_col, SEPIA, 1.8))
    # 脸
    g.extend(face_unit(skin, SKIN_L, SKIN_D, SKIN_LN, lip_col=lip))
    # 垂发压住脸侧一部分（耳前）
    g.append(path("M 10,-34 C 14,-22 14,-4 11,10 L 11,56 L 22,54 C 24,30 23,2 22,-14 C 21,-26 18,-34 14,-38 Z", wig_col, SEPIA, 1.6))
    # 发丝细卷纹
    if curls:
        rnd = random.Random(77)
        for row in range(7):
            yy = -40 + row * 10
            for col in range(4):
                xx = -36 + col * 8 + (row % 2) * 3
                g.append(path(f"M {xx},{yy} q 3,4 1,8", "none", "#65503a", 0.85, 'opacity="0.75"'))
        for row in range(3):
            g.append(path(f"M 14,{ -20 + row*12 } q 3,6 1,11", "none", "#65503a", 0.85, 'opacity="0.75"'))
    # 头带
    if band:
        g.append(path("M -38,-37 C -22,-45 4,-47 24,-40 L 24,-33 C 4,-40 -20,-38 -37,-30 Z", band_col, SEPIA, 1.4))
        g.append(path("M -35,-36 C -20,-43 4,-45 23,-39", "none", LAPIS, 1.2, 'stroke-dasharray="3 4"'))
        g.append(path("M -35,-33 C -20,-40 4,-42 23,-36", "none", RED, 1.0, 'stroke-dasharray="2.5 4.5"'))
    return group(g, f"scale({n(scale)})")


def collar(cx, cy, w=48, flip=False, rows=None):
    """宽项圈（wesekh）：多重彩釉弧带 + 金珠坠。cx,cy 为颈部中心；w 为半宽。"""
    if rows is None:
        rows = [(w, 9.5, LAPIS), (w - 7, 6.6, RED), (w - 13, 5.4, TEAL), (w - 18, 4.6, GOLD_L), (w - 23, 4.0, LAPIS_L)]
    out = []
    for dx, wd, col in rows:
        d = f"M {n(cx-dx)},{n(cy-2)} C {n(cx-dx+4)},{n(cy+dx*0.56)} {n(cx+dx-4)},{n(cy+dx*0.56)} {n(cx+dx)},{n(cy-2)}"
        out.append(path(d, "none", SEPIA, wd + 2.0))
        out.append(path(d, "none", col, wd))
    # 金珠点与水滴坠
    midw = w * 0.84
    out.append(path(f"M {n(cx-midw)},{n(cy+2)} C {n(cx-midw+8)},{n(cy+midw*0.55)} {n(cx+midw-8)},{n(cy+midw*0.55)} {n(cx+midw)},{n(cy+2)}", "none", GOLD_L, 1.6, 'stroke-dasharray="0.5 6.2"'))
    for k in range(11):
        t = 0.04 + k * 0.092
        bx, by = cubic_pt((cx - w, cy - 2), (cx - w + 4, cy + w * 0.56), (cx + w - 4, cy + w * 0.56), (cx + w, cy - 2), t)
        col = (GOLD_L, TEAL_L, RED_L)[k % 3]
        out.append(ellipse(bx, by + 5.2, 2.2, 4.0, col, SEPIA, 0.8))
    return "".join(out)


def build_top_assessors():
    """顶部审判者神龛排：16 位坐像，各有姓名小栏、不同肤色/头饰/衣色。"""
    out = []
    # 背景姓名小栏（每位神一列 2-3 个符号）
    rnd = random.Random(42)
    pool = ["sun", "ankh", "feather", "djed", "was", "eye", "water", "reed", "loaf", "basket", "cobra", "lotus", "mouth", "house", "falcon"]
    xs = [70 + i * 64 for i in range(16)]
    for i, jx in enumerate(xs):
        for row in range(3):
            sign = pool[(i * 5 + row * 3 + rnd.randint(0, 4)) % len(pool)]
            out.append(draw_sign(sign, jx - 4 + (row % 2) * 3, 48 + row * 20, 0.50))
        out.append(line(jx - 20, 38, jx - 20, 96, "#7a5b3d", 0.9, 'opacity="0.55"'))
    # 白色台座
    out.append(rect(36, 202, 1078, 12, LINEN_L, 0, SEPIA, 2.0))
    out.append(rect(36, 207, 1078, 2.6, GOLD, 0, None, 0))
    out.append(rect(36, 210.5, 1078, 2.6, RED, 0, None, 0))
    # 16 位审判者
    skins = [SKIN_G, SKIN, "#4e7e92", SKIN_G, "#b0744b", SKIN, SKIN_G, "#c38e5a",
             "#5d8c8a", SKIN, SKIN_G, "#b6624a", "#4e7e92", SKIN, "#9b6e46", SKIN_G]
    dresses = [LINEN_L, WHITE, "#d9cdb0", LINEN, "#e7d8b7", LINEN_L, WHITE, LINEN,
               "#d8cdaF", LINEN_L, WHITE, "#e3d3b2", LINEN, LINEN_L, WHITE, LINEN]
    head_kinds = ["human", "ibis", "human", "falcon", "human", "jackal", "human", "ibis",
                  "human", "falcon", "human", "jackal", "human", "ibis", "human", "falcon"]
    crowns = ["disk", "lunar", "pschent", "falcon_disk", "feather", "jackal", "white", "ibis_lunar",
              "disk", "falcon_disk", "feather", "jackal", "white", "ibis_lunar", "pschent", "falcon_disk"]
    wig_cols = ["#1f2a3b", "#201b17", "#2b3f55", "#201b17", "#223a4a", "#201b17"]
    for i, (jx, skin, dress, hk, crown) in enumerate(zip(xs, skins, dresses, head_kinds, crowns)):
        g = []
        # 坐凳（彩绘木块）
        g.append(rect(-24, -24, 46, 24, DARKWOOD, 0, SEPIA, 1.5))
        g.append(rect(-24, -24, 46, 5, GOLD, 0, SEPIA, 1.0))
        g.append(rect(-18, -16, 12, 11, LAPIS if i % 2 == 0 else RED, 0, SEPIA, 0.8))
        g.append(rect(-2, -16, 12, 11, TEAL if i % 3 else GOLD, 0, SEPIA, 0.8))
        # 包裹坐姿
        g.append(path("M -20,-26 C -24,-52 -20,-88 -10,-102 C -2,-109 8,-107 14,-99 C 20,-88 18,-72 20,-62 C 26,-58 36,-58 42,-52 C 48,-44 46,-28 44,-16 C 42,-8 34,-5 26,-7 L 8,-10 C -4,-12 -16,-16 -20,-26 Z", dress, SEPIA, 1.8))
        # 衣褶
        for k in range(4):
            g.append(path(f"M {-8 + k*8},-96 C {-10 + k*9},-70 {-2 + k*9},-42 {10 + k*8},-14", "none", "#a99269" if dress in (LINEN, LINEN_L, WHITE) else SEPIA_L, 0.9))
        g.append(path("M 22,-58 C 26,-44 28,-28 34,-12", "none", SEPIA, 1.2))
        # 脚
        g.append(path("M 32,-10 C 40,-10 54,-7 62,-4 C 66,-1 64,2 58,1 L 32,1 Z", skin, SEPIA, 1.5))
        g.append(rect(30, -14, 8, 6, GOLD, 0, SEPIA, 0.9))
        # 项圈
        g.append(path("M -10,-99 C -4,-86 8,-82 14,-95", "none", GOLD, 4.2))
        g.append(path("M -9,-96 C -3,-85 7,-82 13,-93", "none", LAPIS, 2.4))
        g.append(circle(0, -97, 5.2, GOLD, SEPIA, 1.0))
        g.append(path("M -2,-96 l 2,-10 M 1,-96 l 1,-10 M 3,-96 l -1,-9", "none", RED_D, 1.0))
        # 前臂与手持安卡
        g.append(limb("M 2,-92 C 14,-84 24,-72 32,-64", 6.4, skin, SEPIA, 1.3))
        g.append(ankh_icon(38, -88, 0.68, fill=(TEAL if i % 2 == 0 else LAPIS_L), sw=1.1))
        g.append(ellipse(33, -64, 4.8, 4.2, skin, SEPIA, 1.2))
        # 头部
        hx, hy = 4, -121
        if hk == "human":
            wc = wig_cols[i % len(wig_cols)]
            g.append(group(human_head_with_wig(skin=skin, lip="#6f3024", wig_col=wc, band=True, band_col=GOLD if i % 2 else LINEN_L, curls=False), f"translate({hx} {hy}) scale(0.46)"))
        elif hk == "ibis":
            g.append(group(ibis_head(), f"translate({hx} {hy}) scale(0.27)"))
        elif hk == "falcon":
            g.append(group(falcon_head(), f"translate({hx} {hy}) scale(0.31)"))
        elif hk == "jackal":
            g.append(group(jackal_head(), f"translate({hx} {hy}) scale(0.27)"))
        # 额外王冠（仅人首需要）
        if hk == "human":
            if crown in ("disk", "lunar"):
                cy0 = hy - 27
                if crown == "disk":
                    g.append(circle(hx, cy0, 10.5, GOLD, SEPIA, 1.4))
                    g.append(circle(hx, cy0, 7.0, RED, SEPIA, 1.0))
                else:
                    g.append(circle(hx, cy0, 11, GOLD, SEPIA, 1.4))
                    g.append(circle(hx, cy0, 7.6, LINEN_L, SEPIA, 1.0))
                    g.append(path(f"M {hx-5},{cy0+1} C {hx-2},{cy0-4} {hx+3},{cy0-4} {hx+5},{cy0+2} C {hx+1},{cy0-1} {hx-2},{cy0-1} {hx-5},{cy0+1} Z", LAPIS_L))
                g.append(path(f"M {hx-12},{cy0+9} Q {hx},{cy0+5} {hx+12},{cy0+9}", "none", GOLD, 3.0))
            elif crown == "feather":
                for fx, fh, col in ((hx - 5, 26, GOLD_L), (hx + 4, 31, TEAL)):
                    g.append(path(f"M {fx},{hy-25} C {fx-4},{hy - 25 - fh*0.5} {fx+3},{hy - 25 - fh*0.8} {fx+5},{hy - 25 - fh} C {fx+8},{hy - 25 - fh*0.55} {fx+5},{hy - 25 - fh*0.2} {fx+2},{hy-25} Z", col, SEPIA, 1.2))
                    g.append(line(fx + 3, hy - 25, fx + 5, hy - 25 - fh + 1, SEPIA_L, 0.9))
                g.append(path(f"M {hx-11},{hy-24} Q {hx},{hy-28} {hx+13},{hy-23}", "none", GOLD, 3.0))
            elif crown == "white":
                g.append(path(f"M {hx-10},{hy-26} C {hx-13},{hy-40} {hx-8},{hy-55} {hx+3},{hy-61} C {hx+12},{hy-52} {hx+15},{hy-38} {hx+11},{hy-25} Z", LINEN, SEPIA, 1.6))
                g.append(path(f"M {hx-8},{hy-29} Q {hx},{hy-33} {hx+11},{hy-28}", "none", RED, 1.8))
                g.append(path(f"M {hx-9},{hy-35} Q {hx},{hy-39} {hx+12},{hy-34}", "none", GOLD, 1.8))
                g.append(path(f"M {hx-11},{hy-22} C {hx-22},{hy-22} {hx-22},{hy-12} {hx-13},{hy-10} C {hx-8},{hy-12} {hx-9},{hy-18} {hx-6},{hy-19} Z", GOLD_L, SEPIA, 1.3))
            elif crown == "pschent":
                # 双冠：红冠前伸卷曲 + 白冠
                g.append(path(f"M {hx-12},{hy-25} C {hx-18},{hy-38} {hx-8},{hy-58} {hx+4},{hy-63} C {hx+14},{hy-52} {hx+15},{hy-34} {hx+12},{hy-24} Z", LINEN, SEPIA, 1.6))
                g.append(path(f"M {hx-15},{hy-25} C {hx-10},{hy-35} {hx-2},{hy-37} {hx+4},{hy-30} C {hx+9},{hy-24} {hx+14},{hy-20} {hx+24},{hy-22} C {hx+27},{hy-18} {hx+24},{hy-13} {hx+18},{hy-13} C {hx+8},{hy-13} {hx+2},{hy-20} {hx-4},{hy-20} L {hx-14},{hy-19} Z", RED, SEPIA, 1.6))
                g.append(line(hx + 4, hy - 55, hx + 4, hy - 28, GOLD_D, 1.6))
                g.append(path(f"M {hx-10},{hy-26} Q {hx},{hy-31} {hx+12},{hy-26}", "none", GOLD, 2.6))
        # 神名小框
        g.append(rect(jx - 35, 186, 70, 4, (GOLD, TEAL, RED_L, LAPIS_L)[i % 4], 0, SEPIA, 0.6, 'opacity="0.85"'))
        # 外层 .assessor 留给动效：入场、点头波、安卡轻抬都只改这一层的 transform。
        out.append(f'<g class="assessor" data-i="{i}">' + group(g, f"translate({jx} 202) scale(0.60)") + '</g>')
    return "".join(out)


# ==========================================================================
# 文本栏与底部铭文
# ==========================================================================
def glyph_block(xs, y0, y1, seed, step=26, width=26, s=0.90, cartouche=False):
    return "".join(text_column(x, y0, y1, seed=seed + i * 7, step=step, width=width, s=s, cartouche=cartouche) for i, x in enumerate(xs))


def build_text_columns():
    """六个铭文区的栏位按阅读顺序排进同一个 DOM 序列。
    每一栏独立成 .glyphcol，JS 可以只给它做“墨色印下”的错峰动画；外观与静态版完全一致。
    """
    blocks = [
        # 胡内弗头顶（六栏小字）
        ([72, 99, 126, 153, 180, 207], 228, 402, 20, 25, 25, 0.84, True),
        # 阿努比斯头顶（六栏短铭，避开竖耳）
        ([236, 264, 292, 320, 348, 376], 222, 302, 31, 25, 25, 0.84, True),
        # 天平横梁上方
        ([470, 498, 526, 554, 582, 610, 638, 666, 694], 226, 302, 42, 25, 25, 0.84, False),
        # 天平与托特之间（长栏，止于阿米特上方）
        ([774, 802, 830, 858, 886], 228, 452, 53, 25, 25, 0.84, True),
        # 托特头顶（短铭）
        ([914, 942, 970, 998], 228, 340, 64, 25, 25, 0.84, True),
        # 荷鲁斯头顶（短铭）
        ([1026, 1054, 1082, 1110], 228, 340, 72, 25, 25, 0.84, True),
    ]
    out = []
    k = 0
    for bi, (xs, y0, y1, seed, step, width, s, cartouche) in enumerate(blocks):
        for i, x in enumerate(xs):
            col = text_column(x, y0, y1, seed=seed + i * 7, step=step, width=width, s=s, cartouche=cartouche)
            out.append(f'<g class="glyphcol" data-block="{bi}" data-k="{i}" data-o="{k}">{col}</g>')
            k += 1
    return "".join(out)


def build_bottom_text():
    out = []
    rnd = random.Random(909)
    good = ["heart", "feather", "ankh", "sun", "eye", "djed", "was", "water", "reed", "lotus", "loaf", "basket", "mouth", "house", "falcon", "cobra", "owl", "bee", "shen", "nefer"]
    # 两行小字铭文，居中铺在底部；略带王名圈
    for row, (yy, ss, step) in enumerate(((846, 0.62, 27), (876, 0.58, 26))):
        x = 70
        cnt = 0
        while x < 1530:
            if (cnt + row * 4) % 13 == 5 and x < 1470:
                # 小王名圈
                w = 52
                out.append(path(f"M {x-10},{yy} L {x-10},{yy-10} C {x-10},{yy-19} {x+w-10},{yy-19} {x+w-10},{yy-10} L {x+w-10},{yy} Z", "none", GOLD_D, 1.8))
                for k in range(2):
                    out.append(draw_sign(rnd.choice(good), x + 9 + k * 24, yy - 5, 0.52))
                out.append(line(x - 12, yy + 5, x + w - 8, yy + 5, GOLD_D, 1.8))
                x += w + 12
                cnt += 2
                continue
            sign = rnd.choice(good)
            out.append(draw_sign(sign, x, yy - 1, ss * rnd.uniform(0.94, 1.04)))
            if cnt % 5 == 2:
                out.append(circle(x + 13, yy - 2, 1.6, RED_D, None, 0, 'opacity="0.75"'))
            x += step
            cnt += 1
    return "".join(out)


# ==========================================================================
# defs / 颗粒
# ==========================================================================
def build_defs():
    clip_body = ('<clipPath id="clipOsirisBody"><path d="M -28,-566 C -40,-548 -38,-514 -32,-482 C -26,-454 -22,-430 -24,-408 '
                 'C -28,-384 -38,-352 -35,-318 C -33,-288 -34,-264 -30,-250 C -22,-239 -4,-238 14,-238 L 50,-238 C 62,-237 72,-241 78,-250 '
                 'C 80,-262 77,-280 77,-298 C 74,-262 74,-224 75,-180 C 76,-130 78,-80 78,-46 C 78,-30 82,-14 94,-11 L 140,-10 '
                 'C 152,-10 160,-13 160,-22 C 160,-31 152,-35 142,-35 C 134,-35 128,-34 122,-29 C 119,-62 121,-110 123,-160 '
                 'C 125,-206 129,-250 130,-286 C 131,-304 132,-322 131,-338 C 129,-356 116,-372 104,-388 C 82,-410 56,-428 44,-448 '
                 'C 42,-474 44,-520 40,-548 C 38,-560 34,-566 28,-568 C 10,-570 -10,-570 -28,-566 Z"/></clipPath>'
                 '<clipPath id="clipThronePanel"><rect x="-78" y="-186" width="124" height="158"/></clipPath>')
    return f"""
<defs>
  <linearGradient id="sunDisk"><stop offset="0" stop-color="#a94830"/><stop offset="1" stop-color="#a94830"/></linearGradient>
  <filter id="ghCoarse" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="3" seed="7" stitchTiles="stitch" result="noise"/>
    <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0.38  0 0 0 0 0.25  0 0 0 0 0.12  0.75 0 0 0 -0.18"/>
  </filter>
  <filter id="ghGrain" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="2" seed="11" stitchTiles="stitch" result="noise"/>
    <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0.17  0 0 0 0 0.11  0 0 0 0 0.06  1.10 0 0 0 -0.28"/>
  </filter>
  <filter id="ghLight" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="2" seed="29" stitchTiles="stitch" result="noise"/>
    <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0.98  0 0 0 0 0.90  0 0 0 0 0.72  0.95 0 0 0 -0.34"/>
  </filter>
  {clip_body}
</defs>
"""


def build_grain():
    out = [
        f'<rect x="0" y="0" width="{W}" height="{H}" fill="#ffffff" filter="url(#ghCoarse)" opacity="0.26"/>',
        f'<rect x="0" y="0" width="{W}" height="{H}" fill="#ffffff" filter="url(#ghGrain)" opacity="0.50"/>',
        f'<rect x="0" y="0" width="{W}" height="{H}" fill="#ffffff" filter="url(#ghLight)" opacity="0.39"/>',
    ]
    return "".join(out)


# ==========================================================================
# 神龛与带翼日轮（奥西里斯）
# ==========================================================================
def build_winged_sun():
    # #wing-motion 的外层负责展翼/脉动（JS 写入 translate → scaleX → translate）。
    return '<g id="wing-motion">' + group([base_winged_sun()], "translate(1364 114) scale(0.86) translate(-800 -170)") + '</g>'


def build_shrine():
    out = []
    # 龛内底色（同色系稍深的平涂）
    out.append(rect(1204, 286, 324, 494, "#cda469", 0))
    # 台基
    out.append(rect(1146, 784, 434, 18, "#c2944d", 0, SEPIA, 2.0))
    out.append(rect(1160, 776, 406, 9, GOLD, 0, SEPIA, 1.6))
    cols = [LAPIS, RED, GOLD_L, TEAL, LAPIS_L, RED, GOLD]
    for i, xx in enumerate(range(1170, 1562, 26)):
        out.append(rect(xx, 790, 20, 8, cols[i % len(cols)], 0, SEPIA, 0.8))
    # 两根纸莎草束柱
    for cx in (1190, 1542):
        g = []
        g.append(path("M -13,300 L -13,776 L 13,776 L 13,300 Z", GOLD, SEPIA, 2.0))
        for dx in (-8, -3, 3, 8):
            g.append(line(dx, 302, dx, 774, SEPIA_L, 0.95, 'opacity="0.75"'))
        for yy, c1, c2 in ((316, LAPIS, RED), (534, RED, LAPIS), (738, LAPIS, GOLD_L)):
            g.append(rect(-14, yy, 28, 17, c1, 0, SEPIA, 1.4))
            g.append(rect(-14, yy + 4, 28, 3.4, GOLD, 0, None, 0))
            g.append(rect(-14, yy + 10, 28, 3.4, c2, 0, None, 0))
            g.append(line(-14, yy, 14, yy, SEPIA, 1.1))
            g.append(line(-14, yy + 17, 14, yy + 17, SEPIA, 1.1))
        # 纸莎草花萼柱头
        g.append(path("M -13,302 C -18,286 -26,278 -31,270 L 31,270 C 26,278 18,286 13,302 Z", GOLD, SEPIA, 2.0))
        for dx, cc in ((-17, TEAL), (-8, LAPIS_L), (8, LAPIS_L), (17, TEAL)):
            g.append(path(f"M {dx*0.5:.1f},300 C {dx*0.7:.1f},288 {dx*0.86:.1f},280 {dx:.1f},272", "none", cc, 3.8))
            g.append(path(f"M {dx*0.5:.1f},300 C {dx*0.7:.1f},288 {dx*0.86:.1f},280 {dx:.1f},272", "none", SEPIA, 0.9, 'opacity="0.85"'))
        g.append(rect(-16, 296, 32, 8, GOLD, 0, SEPIA, 1.3))
        g.append(rect(-31, 256, 62, 14, GOLD, 0, SEPIA, 1.8))
        g.append(rect(-31, 260, 62, 3, RED, 0, None, 0))
        g.append(rect(-31, 266, 62, 2.4, LAPIS, 0, None, 0))
        out.append(group(g, f"translate({cx} 0)"))
    # 檐口（凹弧形 cavetto）
    out.append(path("M 1152,230 L 1580,230 L 1574,240 C 1564,246 1552,250 1548,258 L 1184,258 C 1180,250 1168,246 1158,240 Z", "#c99d52", SEPIA, 2.2))
    out.append(line(1156, 234, 1576, 234, GOLD_L, 2.6))
    out.append(line(1162, 240, 1570, 240, LAPIS, 4.6))
    out.append(line(1162, 240, 1570, 240, LAPIS_D, 0.9, 'stroke-dasharray="2.5 4.5"'))
    out.append(line(1168, 248, 1564, 248, RED, 3.2))
    out.append(line(1176, 254, 1556, 254, GOLD, 2.0))
    # 檐下彩釉竖条
    for i, xx in enumerate(range(1188, 1540, 14)):
        out.append(rect(xx, 260, 9, 8, cols[(i + 2) % len(cols)], 0, SEPIA, 0.8))
    # 檐顶一排小圣蛇
    for i, xx in enumerate(range(1176, 1566, 38)):
        side = 1 if i % 2 == 0 else -1
        out.append(_uraeus(xx, 207, side, 0.58))
    # 龛内边柱细线
    out.append(rect(1204, 286, 324, 494, "none", 0, SEPIA_L, 1.1))
    out.append(line(1214, 286, 1214, 780, LAPIS, 2.6))
    out.append(line(1518, 286, 1518, 780, LAPIS, 2.6))
    return "".join(out)


# ==========================================================================
# 天平的构件
# ==========================================================================
def heart_amulet(cx, cy, s=1.0):
    """亡者之心（ib）：赤陶红心形护符，带双环耳与金纹。"""
    g = []
    g.append(path("M 0,-24 C -6,-38 -27,-36 -27,-19 C -27,-4 -12,9 0,22 C 12,9 27,-4 27,-19 C 27,-36 6,-38 0,-24 Z", RED_L, SEPIA, 2.2))
    g.append(path("M 0,-19 C -5,-30 -21,-29 -22,-18 C -23,-6 -10,5 0,15 C 10,5 23,-6 22,-18 C 21,-29 5,-30 0,-19 Z", "none", GOLD, 1.4))
    # 双耳环
    g.append(circle(-22, -30, 5.2, "none", SEPIA, 4.6))
    g.append(circle(-22, -30, 5.2, "none", GOLD, 2.4))
    g.append(circle(22, -30, 5.2, "none", SEPIA, 4.6))
    g.append(circle(22, -30, 5.2, "none", GOLD, 2.4))
    # 顶部小钮
    g.append(rect(-4.5, -45, 9, 8, GOLD, 0, SEPIA, 1.2))
    # 心内竖纹与点
    g.append(path("M 0,-12 C -2,-2 0,6 0,11 M -11,-12 C -14,-5 -12,0 -8,4 M 11,-12 C 14,-5 12,0 8,4", "none", GOLD_L, 1.1, 'opacity="0.9"'))
    g.append(circle(0, -8, 2.2, GOLD_L, SEPIA, 0.7))
    return group(g, f"translate({n(cx)} {n(cy)}) scale({n(s)})")


def maat_feather(cx, cy, s=1.0):
    """玛阿特的鸵鸟羽：白羽、青蓝/赤金三色羽端、直羽轴。原点在羽根。"""
    g = []
    # 羽片
    g.append(path("M 0,0 C -13,-22 -16,-48 -12,-78 C -10,-100 -8,-118 -6,-130 C 10,-120 17,-98 15,-72 C 13,-45 8,-20 0,0 Z", LINEN_L, SEPIA, 2.0))
    # 顶端三色带
    g.append(path("M -8,-109 C -2,-113 8,-112 14,-104 L 14,-95 C 8,-102 -2,-103 -9,-99 Z", TEAL, SEPIA, 0.9))
    g.append(path("M -10,-96 C -3,-101 8,-100 15,-93 L 15,-84 C 8,-91 -3,-92 -11,-87 Z", RED, SEPIA, 0.9))
    g.append(path("M -11,-84 C -4,-89 8,-88 15,-81 L 15,-73 C 8,-80 -4,-81 -12,-76 Z", GOLD, SEPIA, 0.9))
    # 羽轴
    g.append(path("M 0,6 C 1,-32 2,-78 -5,-128", "none", SEPIA, 3.0))
    g.append(path("M 0,6 C 1,-32 2,-78 -5,-128", "none", GOLD_L, 1.3))
    # 羽枝（细线）
    for i in range(15):
        yy = -6 - i * 6.2
        tt = i / 14.0
        xl = -13 + 7 * (tt ** 1.6)
        xr = 12 - 7 * (tt ** 1.6)
        g.append(path(f"M 0,{n(yy+5)} L {n(xl)},{n(yy)} M 0,{n(yy+5)} L {n(xr)},{n(yy)}", "none", SEPIA_L, 0.85, 'opacity="0.78"'))
    # 羽根短管与红金束
    g.append(path("M -2,10 L -1,-4 L 3,-4 L 3,10 Z", GOLD_L, SEPIA, 1.5))
    g.append(rect(-3.5, 3, 7.5, 4, RED, 0, SEPIA, 0.9))
    return group(g, f"translate({n(cx)} {n(cy)}) scale({n(s)})")


def balance_pan(cx, rim_y, top_y, side=1):
    """天平盘与三条悬链；side=-1 左，+1 右。返回值包含链、盘、装饰。"""
    out = []
    # 吊链
    for dx in (-46, 0, 46):
        x1, y1 = cx, top_y
        x2, y2 = cx + dx, rim_y + 2
        out.append(line(x1, y1, x2, y2, SEPIA, 1.9))
        out.append(line(x1, y1, x2, y2, GOLD_D, 1.0))
        # 链节小点
        for k in range(1, 9):
            t = k / 9.0
            bx, by = lerp(x1, x2, t), lerp(y1, y2, t)
            out.append(ellipse(bx, by, 1.9, 2.8, GOLD_L if k % 2 else LAPIS_L, SEPIA, 0.6))
    # 梁端吊环
    out.append(circle(cx, top_y, 5.8, GOLD, SEPIA, 1.6))
    out.append(circle(cx, top_y, 2.0, BG, SEPIA, 0.9))
    # 盘体（浅碗）
    bowl = f"M {cx-50},{rim_y} C {cx-44},{rim_y+14} {cx-24},{rim_y+27} {cx},{rim_y+27} C {cx+24},{rim_y+27} {cx+44},{rim_y+14} {cx+50},{rim_y} Z"
    out.append(path(bowl, GOLD, SEPIA, 2.0))
    # 碗面放射纹
    for k in range(-3, 4):
        xx = cx + k * 12
        out.append(path(f"M {cx+k*2},{rim_y+5} Q {xx},{rim_y+13} {cx+k*15},{n(rim_y+22 - abs(k)*1.3)}", "none", GOLD_D, 1.0, 'opacity="0.85"'))
    # 盘沿：椭圆口沿
    out.append(ellipse(cx, rim_y, 50, 9, GOLD_L, SEPIA, 2.0))
    out.append(ellipse(cx, rim_y + 1, 44, 6, "#b5863f", SEPIA, 1.0))
    out.append(ellipse(cx, rim_y, 50, 9, "none", GOLD_L, 1.2))
    # 沿口彩珠
    for k in range(11):
        ang = math.radians(180 + k * 18)
        bx, by = cx + math.cos(ang) * 45, rim_y + 3 + math.sin(ang) * 4.0
        out.append(circle(bx, by, 1.6, (LAPIS, RED, TEAL, GOLD_L)[k % 4], SEPIA, 0.5))
    return "".join(out)


SCALE_PIVOT = (582.0, 343.0)
SCALE_ARM = 142.0
HEART_HOME = (440.0, 344.0)
FEATHER_HOME = (724.0, 344.0)


def build_scale_beam():
    """横梁及梁端装饰（不含枢轴）：绕 (582,343) 旋转。"""
    out = []
    beam_y = 343
    out.append(path("M 420,343 C 448,336 492,337 582,337 C 672,337 716,336 744,343 L 736,351 C 708,346 664,347 582,347 C 500,347 456,346 428,351 Z", GOLD_L, SEPIA, 2.0))
    out.append(path("M 434,343 C 470,340 530,340 582,340 C 634,340 694,340 730,343", "none", GOLD, 1.6))
    # 梁端莲蕾饰与彩箍
    for ex in (426, 738):
        sgn = -1 if ex < 582 else 1
        out.append(path(f"M {ex},{beam_y} C {ex+sgn*10},{beam_y-12} {ex+sgn*24},{beam_y-10} {ex+sgn*30},{beam_y-4} C {ex+sgn*22},{beam_y+4} {ex+sgn*10},{beam_y+7} {ex},{beam_y+2} Z", LAPIS, SEPIA, 1.7))
        out.append(path(f"M {ex},{beam_y} C {ex+sgn*10},{beam_y-5} {ex+sgn*20},{beam_y-5} {ex+sgn*28},{beam_y-4}", "none", LAPIS_L, 1.1))
        out.append(line(ex + sgn * 8, beam_y - 6, ex + sgn * 8, beam_y + 6, GOLD, 2.0))
    for xx, cc in ((466, RED), (516, LAPIS), (648, LAPIS), (698, RED)):
        out.append(rect(xx, 337, 8, 10, cc, 0, SEPIA, 1.0))
    return "".join(out)


def build_scale():
    """静：基座、柱、枢轴、指针；动：.scale-beam、.pan-left、.pan-right。
    左盘心有独立 .heart-in-pan，落地前隐藏；飞行的心由动效层另行绘制。
    """
    out = []
    # ---------- 底座 ----------
    out.append(rect(524, 784, 116, 16, "#b98945", 0, SEPIA, 2.1))
    out.append(rect(536, 774, 92, 11, GOLD, 0, SEPIA, 1.8))
    out.append(rect(550, 762, 64, 13, GOLD_D, 0, SEPIA, 1.7))
    for i, xx in enumerate(range(532, 636, 18)):
        out.append(rect(xx, 788, 12, 7, (LAPIS, RED, TEAL)[i % 3], 0, SEPIA, 0.8))
    # ---------- 纸莎草束立柱 ----------
    out.append(path("M 569,762 L 569,424 L 595,424 L 595,762 Z", GOLD_L, SEPIA, 2.1))
    for dx in (-6, 0, 6):
        out.append(line(582 + dx, 760, 582 + dx, 426, SEPIA_L, 1.0, 'opacity="0.8"'))
    for yy, col, col2 in ((724, LAPIS, RED), (646, RED, LAPIS), (520, TEAL, GOLD), (452, LAPIS, GOLD_L)):
        out.append(rect(567, yy, 30, 16, col, 0, SEPIA, 1.5))
        out.append(rect(567, yy + 4, 30, 3.4, GOLD, 0, None, 0))
        out.append(rect(567, yy + 10, 30, 3.2, col2, 0, None, 0))
        out.append(line(567, yy, 597, yy, SEPIA, 1.1))
        out.append(line(567, yy + 16, 597, yy + 16, SEPIA, 1.1))
    # 柱头：开放的纸莎草花萼
    out.append(path("M 568,426 C 564,406 554,390 546,382 L 618,382 C 610,390 600,406 596,426 Z", GOLD_L, SEPIA, 2.0))
    for dx, cc in ((-24, TEAL), (-11, LAPIS_L), (11, LAPIS_L), (24, TEAL)):
        out.append(path(f"M {582+dx*0.42:.1f},424 C {582+dx*0.62:.1f},408 {582+dx*0.84:.1f},394 {582+dx:.1f},384", "none", cc, 4.0))
        out.append(path(f"M {582+dx*0.42:.1f},424 C {582+dx*0.62:.1f},408 {582+dx*0.84:.1f},394 {582+dx:.1f},384", "none", SEPIA, 0.95))
    out.append(rect(560, 418, 44, 9, GOLD, 0, SEPIA, 1.4))
    # 柱头承板
    out.append(rect(546, 368, 72, 16, GOLD, 0, SEPIA, 1.9))
    out.append(rect(546, 372, 72, 3.2, RED, 0, None, 0))
    out.append(rect(546, 378, 72, 2.6, LAPIS, 0, None, 0))
    # ---------- 横梁（可旋转） ----------
    out.append('<g class="scale-beam">' + build_scale_beam() + '</g>')
    # 中央枢轴（不随梁转）
    out.append(circle(582, 343, 11, GOLD, SEPIA, 2.0))
    out.append(circle(582, 343, 6.2, RED, SEPIA, 1.4))
    out.append(circle(582, 343, 2.2, GOLD_L, SEPIA, 0.8))
    # ---------- 铅垂线 ----------
    out.append(line(582, 352, 582, 470, SEPIA, 1.8))
    out.append(line(582, 352, 582, 470, GOLD_L, 0.9))
    out.append(circle(582, 468, 7.0, GOLD, SEPIA, 1.6))
    out.append(path("M 582,472 C 590,478 591,490 582,501 C 573,490 574,478 582,472 Z", TEAL, SEPIA, 1.8))
    out.append(path("M 582,475 L 582,495", "none", TEAL_L, 1.2))
    out.append(rect(579, 474, 6, 9, GOLD_L, 0, SEPIA, 0.9))
    # 横穿铅垂线的小水平指针（与横梁平行，示平衡）
    out.append(line(552, 426, 612, 426, SEPIA, 2.6))
    out.append(line(552, 426, 612, 426, GOLD_L, 1.2))
    out.append(path("M 552,426 l 7,-3 v 6 Z M 612,426 l -7,-3 v 6 Z", GOLD, SEPIA, 0.9))
    out.append(circle(582, 426, 3.2, RED, SEPIA, 0.9))
    # ---------- 左盘（含心形护符） ----------
    left = [balance_pan(440, 534, 344, side=-1)]
    left.append('<g class="heart-in-pan">' + heart_amulet(440, 513, 0.94) + '</g>')
    left.append(ellipse(440, 534, 50, 9, "none", SEPIA, 2.0))
    out.append('<g class="pan-left">' + "".join(left) + '</g>')
    # ---------- 右盘（含玛阿特之羽） ----------
    right = [balance_pan(724, 534, 344, side=1), maat_feather(724, 534, 0.94),
             ellipse(724, 534, 50, 9, "none", SEPIA, 2.0)]
    out.append('<g class="pan-right">' + "".join(right) + '</g>')
    return "".join(out)


def build_bottom_text():
    out = []
    rnd = random.Random(909)
    good = ["heart", "feather", "ankh", "sun", "eye", "djed", "was", "water", "reed", "lotus", "loaf", "basket", "mouth", "house", "falcon", "cobra", "owl", "bee", "shen", "nefer"]
    # 两行小字铭文，居中铺在底部；偶夹王名圈
    for row, (yy, ss, step) in enumerate(((834, 0.68, 27), (858, 0.65, 26), (882, 0.62, 26))):
        x = 70
        cnt = 0
        while x < 1525:
            if (cnt + row * 5) % 17 == 6 and x < 1440:
                w = 54
                out.append(path(f"M {x-10},{yy} L {x-10},{yy-10} C {x-10},{yy-19} {x+w-10},{yy-19} {x+w-10},{yy-10} L {x+w-10},{yy} Z", "none", GOLD_D, 1.8))
                for k in range(2):
                    out.append(draw_sign(rnd.choice(good), x + 9 + k * 24, yy - 5, 0.52))
                out.append(line(x - 12, yy + 5, x + w - 8, yy + 5, GOLD_D, 1.8))
                x += w + 12
                cnt += 2
                continue
            sign = rnd.choice(good)
            out.append(draw_sign(sign, x, yy - 1, ss * rnd.uniform(0.94, 1.04)))
            if cnt % 5 == 2:
                out.append(circle(x + 13, yy - 2, 1.6, RED_D, None, 0, 'opacity="0.75"'))
            x += step
            cnt += 1
    return "".join(out)


# ==========================================================================
# 人物通用部件
# ==========================================================================
def open_hand(x, y, rot=0.0, s=1.0, skin=SKIN):
    """手指朝上张开的掌（局部原点在掌心）。"""
    g = []
    g.append(ellipse(0, 1, 7.2, 9.6, skin, SEPIA, 1.6))
    fingers = [(-5.4, -4, -6.6, -19), (-2.0, -7, -2.4, -24), (1.6, -7, 2.2, -24), (5.2, -4, 6.8, -19)]
    for x1, y1, x2, y2 in fingers:
        g.append(line(x1, y1, x2, y2, SEPIA, 4.8))
        g.append(line(x1, y1, x2, y2, skin, 2.5))
    g.append(path("M -5,2 C -10,-2 -11,-6 -9,-10", "none", SEPIA, 5.2))
    g.append(path("M -5,2 C -10,-2 -11,-6 -9,-10", "none", skin, 2.8))
    # 掌缘细线
    g.append(path("M -3,5 C 0,7 3,7 5,4 M -3,-1 C 0,-3 3,-3 5,-1", "none", SKIN_LN, 0.9, 'opacity="0.8"'))
    return group(g, f"translate({n(x)} {n(y)}) rotate({n(rot)}) scale({n(s)})")


def curled_hand(x, y, rot=0.0, s=1.0, skin=SKIN):
    """半握的掌（局部原点在掌心，用于持物）。"""
    g = []
    g.append(ellipse(0, 0, 8.0, 9.4, skin, SEPIA, 1.6))
    for i, yy in enumerate((-4.8, 0.4, 5.4)):
        g.append(path(f"M -6,{yy} C -1,{yy-3.2} 5,{yy-3.0} 7.6,{yy+1}", "none", SEPIA, 3.4))
        g.append(path(f"M -6,{yy} C -1,{yy-3.2} 5,{yy-3.0} 7.6,{yy+1}", "none", skin, 1.6))
    g.append(path("M -5,-4 C -10,-5 -11,-1 -7,2", "none", SEPIA, 4.6))
    g.append(path("M -5,-4 C -10,-5 -11,-1 -7,2", "none", skin, 2.4))
    return group(g, f"translate({n(x)} {n(y)}) rotate({n(rot)}) scale({n(s)})")


def bare_foot(ax, toe_x, y=0, skin=SKIN, w=15, big=True):
    """赤足侧面：踝在 ax，足尖指向 +x。"""
    g = []
    d = (f"M {ax-9},{y-7} C {ax-11},{y-16} {ax-4},{y-24} {ax+5},{y-22} L {ax+8},{y-12} "
         f"C {ax+22},{y-11} {toe_x-22},{y-10} {toe_x-3},{y-8} C {toe_x+4},{y-7} {toe_x+4},{y-1} {toe_x-4},{y} "
         f"L {ax-4},{y} C {ax-8},{y} {ax-10},{y-3} {ax-9},{y-7} Z")
    g.append(path(d, skin, SEPIA, 1.9))
    # 踝骨与脚背
    g.append(path(f"M {ax+1},{y-21} C {ax-1},{y-15} {ax+1},{y-11} {ax+4},{y-9}", "none", SKIN_LN, 1.0))
    g.append(path(f"M {ax+10},{y-9} C {ax+22},{y-12} {toe_x-28},{y-12} {toe_x-12},{y-11}", "none", SEPIA, 1.1))
    # 趾缝与趾甲
    if big:
        for k, xx in enumerate((toe_x - 18, toe_x - 10, toe_x - 3)):
            g.append(path(f"M {xx},{y-7} C {xx-1},{y-5} {xx-1},{y-2} {xx-2},{y}", "none", SEPIA, 1.2))
        g.append(path(f"M {toe_x-8},{y-7} q 2,1 3,2 M {toe_x-16},{y-7} q 2,1 3,2", "none", GOLD_L, 0.9))
        g.append(path(f"M {toe_x-31},{y-8} q 4,-2 8,0", "none", SKIN_LN, 0.9, 'opacity="0.75"'))
    return "".join(g)


def kilt_pleats(x0, x1, top, bot, rows, color="#b79a6a", width=1.05, curve=0.0):
    """在梯形短裙内画细褶（保持轮廓之内）。"""
    out = []
    for k in range(rows):
        t = (k + 0.5) / rows
        xt = lerp(x0, x1, t)
        xb = xt + (t - 0.5) * 10 + curve
        out.append(path(f"M {n(xt)},{n(top)} C {n(xt + (xb-xt)*0.25)},{n(lerp(top, bot, 0.35))} {n(xt + (xb-xt)*0.7)},{n(lerp(top, bot, 0.7))} {n(xb)},{n(bot)}", "none", color, width, 'opacity="0.9"'))
    return "".join(out)


# ==========================================================================
# 亡者胡内弗：白袍，举手敬拜，近侧手前伸由阿努比斯引路
# ==========================================================================
def build_hunefer_local():
    out = []
    # ---------- 远腿与近腿（袍下露出） ----------
    # 每条腿与赤足各成一组，供电影层做行走摆动（脚掌反向旋转保持贴地）。
    out.append('<g class="hunefer-leg hunefer-leg-far">' +
               '<g class="hunefer-foot hunefer-foot-far">' + bare_foot(-18, 26, 0, SKIN_D, big=False) + '</g>' +
               limb("M -8,-96 C -12,-66 -15,-42 -18,-20", 16, SKIN_D, SEPIA, 1.7) +
               band_line(-16, -30, 1, -0.08, 9.5, GOLD, LAPIS, 3.4) + '</g>')
    out.append('<g class="hunefer-leg hunefer-leg-near">' +
               '<g class="hunefer-foot hunefer-foot-near">' + bare_foot(12, 64, 0, SKIN, big=True) + '</g>' +
               limb("M 8,-96 C 11,-70 13,-48 14,-22", 17.5, SKIN, SEPIA, 1.8) +
               band_line(14, -31, 1, -0.08, 10.5, GOLD, LAPIS, 3.6) + '</g>')

    # ---------- 远侧手臂：高举礼拜 ----------
    far_arm = "M 22,-462 C 42,-476 58,-492 68,-512 C 76,-528 82,-542 86,-552"
    # .hunefer-arm 绕肩 (22,-462) 旋转：入场抬手 / 献心时下放 / 称义后再高举。
    arm = []
    arm.append(limb(far_arm, 12.0, SKIN, SEPIA, 1.75))
    arm.append(band_line(-10, -540, 0.999, 0.06, 7.2, GOLD, LAPIS, 3.2))  # 远臂腕钏（旋转局部）
    # 短袖（远侧）
    arm.append(path("M 12,-476 C 28,-480 44,-470 48,-454 L 30,-448 C 24,-454 18,-460 10,-462 Z", LINEN, SEPIA, 1.7))
    # 远侧掌（掌心向前上）
    arm.append(open_hand(88, -556, 6, 0.86, SKIN))
    out.append('<g class="hunefer-arm">' + "".join(arm) + '</g>')

    # ---------- 白色长袍 ----------
    robe = ("M -30,-474 C -38,-420 -34,-356 -31,-300 C -28,-242 -32,-164 -40,-84 "
            "L 42,-84 C 37,-150 35,-214 33,-272 C 34,-330 42,-410 36,-474 "
            "C 26,-484 -16,-486 -30,-474 Z")
    out.append(path(robe, LINEN, SEPIA, 2.0))
    # 长袍里的细褶与中缝
    pleats = []
    for k, (xt, xb) in enumerate(((-24, -30), (-15, -18), (-6, -6), (3, 5), (12, 16), (21, 26), (29, 35))):
        pleats.append(path(f"M {xt},-458 C {xt + (xb-xt)*0.3 + (2 if k%2 else -2)},-360 {xb-2},-210 {xb},-90", "none", "#bda57a", 1.0, 'opacity="0.9"'))
    out.append(group(pleats))
    # 肩部短袖（近侧）
    out.append(path("M 26,-478 C 42,-478 55,-464 54,-446 L 38,-440 C 36,-452 30,-462 22,-466 Z", LINEN_L, SEPIA, 1.7))
    out.append(path("M 31,-473 C 42,-470 48,-460 50,-450 M 28,-466 C 37,-462 42,-454 44,-445", "none", "#bda57a", 1.0))
    # 腰带与打结垂带（shendyt 式束带）
    out.append(path("M -34,-342 C -10,-333 14,-333 35,-342 L 36,-322 C 12,-314 -10,-314 -35,-322 Z", RED_L, SEPIA, 1.7))
    out.append(path("M -34,-338 C -10,-329 14,-329 35,-338", "none", GOLD, 2.0))
    out.append(path("M 20,-323 C 24,-300 26,-276 24,-252 L 16,-250 C 17,-278 16,-302 13,-320 Z", RED, SEPIA, 1.4))
    out.append(path("M 22,-320 C 26,-300 27,-278 25,-254", "none", GOLD_L, 1.2))
    # 腰间小结
    out.append(ellipse(22, -332, 7.5, 6.0, GOLD, SEPIA, 1.4))
    out.append(path("M 20,-330 q 3,4 5,0", "none", SEPIA, 1.0))

    # ---------- 近侧手臂：前伸，与阿努比斯牵手 ----------
    near_arm = "M 36,-452 C 56,-442 76,-436 96,-444 C 112,-450 128,-458 142,-466"
    out.append(limb(near_arm, 12.6, SKIN, SEPIA, 1.8))
    # 前臂金钏
    out.append(band_line(108, -451, 0.955, -0.30, 8.0, GOLD, RED, 3.6))
    # 伸出的掌，与阿努比斯之手相接
    out.append(open_hand(148, -468, 78, 0.82, SKIN))

    # ---------- 颈、项圈、头 ----------
    out.append(path("M -10,-492 L -8,-474 C 0,-464 12,-466 18,-478 L 16,-498 Z", SKIN, SEPIA, 1.8))
    out.append(collar(2, -480, 40))
    # 胸前护符小坠（绿松石心形）
    out.append('<g class="chest-heart">' + path("M 2,-448 C -4,-456 -12,-450 -8,-442 C -6,-437 -1,-434 2,-430 C 5,-434 10,-437 12,-442 C 16,-450 8,-456 2,-448 Z", TEAL, SEPIA, 1.3) + circle(2, -443, 1.6, GOLD_L, SEPIA, 0.6) + '</g>')

    head = human_head_with_wig(skin=SKIN, lip="#7b3426", wig_col="#221b16", band=True, band_col=GOLD, curls=True, scale=0.95)
    out.append(group([head], "translate(2 -558) rotate(-2)"))
    return "".join(out)


def build_hunefer():
    return group([build_hunefer_local()], "translate(102 798) scale(0.63)")


# ==========================================================================
# 阿努比斯：黑色胡狼首，绿釉鳞纹短衣，白褶裙；一手引亡者，一手持安卡
# ==========================================================================
def build_anubis_local():
    out = []
    # ---------- 后腿（远）与前腿（近）：跨步 ----------
    # 双腿分组：髋部为轴前后摆动；足组绕踝反向转，脚掌落地时保持水平。
    out.append('<g class="anubis-leg anubis-leg-far">' +
               limb("M -14,-366 C -24,-306 -32,-244 -36,-196 C -42,-144 -48,-78 -50,-28", 25.5, SKIN_D, SEPIA, 1.9) +
               path("M -28,-200 C -24,-192 -20,-192 -16,-196 M -36,-198 C -40,-190 -45,-190 -48,-194", "none", SEPIA, 1.3) +
               path("M -44,-168 C -46,-130 -48,-84 -48,-44", "none", SKIN_LN, 1.0, 'opacity="0.8"') +
               band_line(-48, -30, 1, -0.06, 11, GOLD, LAPIS, 4.0) +
               '<g class="anubis-foot anubis-foot-far">' + bare_foot(-50, 26, 0, SKIN_D, big=False) + '</g>' + '</g>')
    toe_marks = "".join(path(f"M {xx},-7 C {xx-1},-4 {xx-1},-2 {xx-1},0", "none", SEPIA, 1.1) for xx in (102, 108, 114))
    out.append('<g class="anubis-leg anubis-leg-near">' +
               limb("M 14,-368 C 22,-312 28,-250 34,-196 C 41,-140 44,-76 44,-26", 27.5, SKIN, SEPIA, 1.9) +
               path("M 26,-200 C 31,-192 36,-192 40,-196 M 34,-197 C 40,-189 46,-189 50,-194", "none", SEPIA, 1.3) +
               path("M 38,-170 C 40,-130 41,-80 40,-40", "none", SKIN_LN, 1.0, 'opacity="0.8"') +
               band_line(44, -31, 1, -0.06, 12, GOLD, LAPIS, 4.0) +
               '<g class="anubis-foot anubis-foot-near">' + bare_foot(44, 122, 0, SKIN, big=True) + toe_marks + '</g>' + '</g>')

    # ---------- 远侧手臂：向后伸出，引着胡内弗 ----------
    back_arm = "M -28,-558 C -50,-538 -68,-520 -78,-508 C -88,-500 -108,-512 -134,-515"
    out.append(limb(back_arm, 15.0, SKIN, SEPIA, 1.9))
    out.append(band_line(-126, -516, 0.98, 0.12, 9.5, GOLD, LAPIS, 4.0))
    out.append(curled_hand(-146, -518, 10, 1.02, SKIN))
    # 远侧肩头绿釉短袖
    out.append(path("M -34,-570 C -50,-552 -52,-530 -44,-514 L -28,-522 C -30,-538 -26,-552 -20,-562 Z", "#3e6a5b", SEPIA, 1.8))
    out.append(path("M -46,-522 C -38,-520 -30,-523 -24,-530", "none", GOLD, 2.0))

    # ---------- 白色褶裙 ----------
    kilt = "M -31,-418 C -36,-368 -40,-308 -47,-230 L 50,-230 C 44,-298 39,-360 31,-418 Z"
    out.append(path(kilt, LINEN_L, SEPIA, 2.0))
    # 细密褶线
    out.append(group([kilt_pleats(-29, 29, -410, -236, 15, "#b89a66", 1.0)]))
    # 裙前金色梯形围裳（apron），带蓝红竖条与流苏
    apron = "M 8,-416 L 34,-416 L 52,-244 L 22,-236 Z"
    out.append(path(apron, GOLD_L, SEPIA, 1.8))
    out.append(path("M 16,-414 L 28,-240", "none", GOLD_D, 1.1))
    out.append(path("M 27,-414 L 41,-242", "none", GOLD_D, 1.1))
    for k, yy in enumerate(range(-400, -260, 20)):
        xx = 12 + (yy + 416) * 0.12
        out.append(rect(xx, yy, 21, 6.5, (LAPIS, RED, TEAL, GOLD)[k % 4], 0, SEPIA, 0.8))
    # 裙底缘彩边
    out.append(path("M -47,-235 L 50,-235", "none", GOLD, 3.0))
    out.append(path("M -46,-241 L 50,-241", "none", RED, 1.3))
    # 流苏
    for k in range(9):
        xx = -42 + k * 11
        out.append(line(xx, -231, xx - 1, -220, SEPIA, 2.4))
        out.append(line(xx, -231, xx - 1, -220, GOLD_L, 1.2))
    # 腰带
    out.append(path("M -33,-426 L 32,-426 L 30,-406 L -32,-406 Z", GOLD, SEPIA, 1.9))
    out.append(path("M -32,-419 L 31,-419 M -32,-412 L 30,-412", "none", RED, 2.2))
    out.append(rect(-6, -428, 12, 24, LAPIS, 0, SEPIA, 1.3))
    out.append(rect(-3.5, -426, 7, 20, RED_L, 0, SEPIA, 0.9))
    out.append(circle(0, -414, 2.6, GOLD_L, SEPIA, 0.8))

    # ---------- 躯干：绿釉鳞纹束腰外衣 ----------
    torso = ("M -36,-566 C -44,-540 -38,-500 -29,-462 L -28,-420 L 31,-420 "
             "C 30,-452 36,-494 39,-528 C 40,-548 35,-564 26,-576 C 12,-586 -18,-584 -36,-566 Z")
    out.append(path(torso, "#3e6a5b", SEPIA, 2.0))
    # 衣上金线鱼鳞/菱格
    scales = []
    for r, yy in enumerate(range(-550, -426, 15)):
        for k in range(-2, 3):
            xx = k * 12 + (6 if r % 2 else 0)
            if abs(xx) < 24 + (yy + 550) * 0.08:
                scales.append(path(f"M {xx-4.5},{yy-2.5} Q {xx},{yy+3.5} {xx+4.5},{yy-2.5}", "none", GOLD_L, 1.1, 'opacity="0.88"'))
                if (r + k) % 2 == 0:
                    scales.append(circle(xx, yy - 1, 0.9, LAPIS_L, None, 0, 'opacity="0.9"'))
    out.append("".join(scales))
    # 衣缘金边与胸下条纹
    out.append(path("M -29,-424 L 31,-424", "none", GOLD, 3.0))
    out.append(path("M -28,-432 L 31,-432", "none", LAPIS, 1.6))
    # 衣侧缝
    out.append(path("M -24,-548 C -27,-510 -24,-470 -22,-440 M 24,-552 C 25,-510 24,-464 23,-438", "none", GOLD_D, 1.0, 'opacity="0.8"'))

    # ---------- 近侧手臂：向前持安卡 ----------
    front_arm = "M 31,-554 C 52,-528 64,-502 70,-478 C 82,-460 98,-440 112,-426"
    out.append(limb(front_arm, 15.6, SKIN, SEPIA, 1.9))
    # 近侧肩袖
    out.append(path("M 22,-572 C 42,-566 52,-548 46,-528 L 30,-530 C 32,-545 26,-558 16,-564 Z", "#3e6a5b", SEPIA, 1.8))
    out.append(path("M 26,-530 C 34,-528 42,-530 48,-535", "none", GOLD, 2.2))
    # 臂钏与腕钏
    out.append(band_line(41, -532, 0.80, 0.60, 11.5, GOLD, LAPIS, 4.4))
    out.append(band_line(104, -436, 0.82, 0.57, 9.5, GOLD, RED, 4.0))
    # 肘部细线
    out.append(path("M 60,-472 C 66,-468 70,-464 72,-458 M 64,-496 C 60,-490 58,-484 60,-478", "none", SKIN_LN, 1.1, 'opacity="0.8"'))
    # 手中安卡：先画吊环与柄，再以手掌压住
    out.append(group([ankh_icon(0, 0, 0.62, fill="#4c9d91", outline=SEPIA, sw=1.7)], "translate(126 -400) rotate(8)"))
    out.append(curled_hand(118, -423, 20, 1.02, SKIN))

    # ---------- 颈、项圈、胡狼首 ----------
    out.append(path("M -14,-614 L -18,-570 L 18,-566 L 14,-612 Z", INK, SEPIA, 1.9))
    out.append(collar(0, -566, 44))
    # 项圈下金坠
    out.append(circle(0, -522, 4.2, GOLD_L, SEPIA, 1.1))
    out.append(path("M -3,-522 l 3,7 l 3,-7 Z", LAPIS, SEPIA, 0.8))
    # 胡狼头
    # .anubis-head 绕 (-2,-646) 轻转：入场抬头、心落定时俯看天平。
    head = jackal_head()
    hd = [group([head], "translate(-2 -646) scale(1.10)")]
    # 颈部金领圈压住头颈交界
    hd.append(path("M -16,-612 C -4,-602 10,-602 22,-612", "none", GOLD, 4.2))
    hd.append(path("M -16,-612 C -4,-602 10,-602 22,-612", "none", SEPIA, 1.1, 'opacity="0.9"'))
    out.append('<g class="anubis-head">' + "".join(hd) + '</g>')
    return "".join(out)


def build_anubis():
    return group([build_anubis_local()], "translate(268 798) scale(0.57)")


# ==========================================================================
# 托特：青蓝鹮首、月轮冠，执芦笔在书板上记录
# ==========================================================================
def build_thoth_local():
    out = []
    # ---------- 双腿 ----------
    out.append(limb("M -10,-366 C -20,-310 -28,-250 -32,-196 C -38,-142 -42,-80 -42,-28", 23.5, SKIN_D, SEPIA, 1.85))
    out.append(bare_foot(-42, 30, 0, SKIN_D, big=False))
    out.append(limb("M 12,-368 C 20,-312 26,-252 31,-198 C 36,-142 39,-82 38,-28", 25.0, SKIN, SEPIA, 1.85))
    out.append(bare_foot(38, 112, 0, SKIN, big=True))
    out.append(path("M -25,-201 C -21,-193 -17,-193 -13,-197 M -31,-199 C -36,-191 -40,-191 -43,-195", "none", SEPIA, 1.2))
    out.append(path("M 24,-202 C 28,-194 33,-194 37,-197 M 31,-199 C 37,-191 42,-191 46,-195", "none", SEPIA, 1.2))
    out.append(path("M 34,-172 C 37,-132 38,-84 37,-42 M -38,-170 C -40,-132 -42,-86 -42,-46", "none", SKIN_LN, 0.95, 'opacity="0.8"'))
    out.append(band_line(-42, -31, 1, -0.05, 10.5, GOLD, LAPIS, 3.8))
    out.append(band_line(38, -32, 1, -0.05, 11, GOLD, LAPIS, 3.8))
    # ---------- 白色褶裙、蓝红长垂带 ----------
    kilt = "M -30,-414 C -35,-366 -39,-306 -45,-228 L 47,-228 C 42,-296 38,-356 30,-414 Z"
    out.append(path(kilt, LINEN_L, SEPIA, 2.0))
    out.append(kilt_pleats(-28, 28, -408, -234, 14, "#b89a66", 1.0))
    # 长前垂带：蓝底金边、红端
    sash = "M 2,-420 L 19,-420 L 25,-214 L 9,-208 Z"
    out.append(path(sash, LAPIS, SEPIA, 1.7))
    out.append(path("M 7,-416 L 14,-212 M 17,-416 L 23,-214", "none", GOLD, 1.3))
    out.append(path("M 5,-254 L 23,-256 L 24,-214 L 9,-208 Z", RED, SEPIA, 1.4))
    out.append(path("M 9,-246 L 21,-248 M 9,-234 L 22,-236", "none", GOLD_L, 1.2))
    for k in range(4):
        out.append(line(11 + k * 3.2, -209, 10 + k * 3.4, -196, SEPIA, 2.2))
        out.append(line(11 + k * 3.2, -209, 10 + k * 3.4, -196, GOLD_L, 1.0))
    out.append(path("M -45,-232 L 47,-232", "none", GOLD, 2.8))
    out.append(path("M -44,-238 L 47,-238", "none", RED, 1.2))
    # 腰带
    out.append(path("M -32,-425 L 31,-425 L 29,-405 L -31,-405 Z", GOLD, SEPIA, 1.9))
    out.append(path("M -31,-418 L 30,-418 M -31,-410 L 29,-410", "none", RED, 2.2))
    out.append(rect(-5, -427, 11, 23, LAPIS, 0, SEPIA, 1.3))
    out.append(rect(-2.6, -425, 6.2, 19, RED_L, 0, SEPIA, 0.9))
    # ---------- 远侧手臂：托书板 ----------
    far_arm = "M -26,-554 C -16,-524 -4,-500 14,-488 C 34,-477 56,-474 74,-474"
    out.append(limb(far_arm, 13.2, SKIN, SEPIA, 1.8))
    out.append(band_line(68, -474, 1, 0, 8.6, GOLD, LAPIS, 3.6))
    # ---------- 书板与芦笔 ----------
    pb = []
    # 木书板：长椭圆角矩形，两色墨池
    pb.append(path("M -34,-8 C -34,-13 -28,-14 0,-14 C 28,-14 34,-13 34,-8 L 34,8 C 34,13 28,14 0,14 C -28,14 -34,13 -34,8 Z", "#c3944c", SEPIA, 1.9))
    pb.append(path("M -29,-5 C -29,-9 -22,-10 0,-10 C 22,-10 29,-9 29,-5 L 29,5 C 29,9 22,10 0,10 C -22,10 -29,9 -29,5 Z", LINEN_L, SEPIA, 1.1))
    # 墨池：黑墨与红墨
    pb.append(ellipse(-19, 0, 6.3, 4.6, INK, SEPIA, 0.9))
    pb.append(ellipse(-8, 0, 5.2, 4.0, RED, SEPIA, 0.9))
    pb.append(circle(-19, -1.2, 1.0, GOLD_L, None, 0, 'opacity="0.7"'))
    # 书写槽与已写小点
    for k in range(5):
        pb.append(circle(3 + k * 4.6, -3.2 if k % 2 else 1.8, 1.05, INK, None, 0))
    pb.append(path("M 0,5 L 26,5", "none", SEPIA, 0.9, 'opacity="0.8"'))
    # 末端的芦苇笔搁
    pb.append(path("M -29,-2 C -34,-2 -34,3 -29,3", "none", SEPIA, 2.6))
    pb.append(path("M -29,-2 C -34,-2 -34,3 -29,3", "none", GOLD, 1.2))
    out.append(group(pb, "translate(103 -472) rotate(-5)"))
    # 远侧手托在书板下缘
    out.append(curled_hand(86, -463, 78, 0.92, SKIN))
    # ---------- 躯干（裸胸、宽肩） ----------
    torso = ("M -32,-566 C -38,-540 -32,-498 -25,-458 L -26,-416 L 29,-416 "
             "C 28,-450 35,-494 35,-530 C 35,-548 30,-562 22,-574 C 8,-582 -18,-580 -32,-566 Z")
    out.append(path(torso, SKIN, SEPIA, 1.95))
    # 胸肌弧线、腹线、肚脐
    out.append(path("M -18,-536 C -8,-524 8,-522 22,-530 M -16,-516 C -5,-506 8,-504 19,-510", "none", SKIN_LN, 1.0, 'opacity="0.8"'))
    out.append(path("M 3,-448 C 2,-438 2,-430 1,-424", "none", SKIN_LN, 1.0, 'opacity="0.8"'))
    out.append(circle(0, -430, 1.8, SKIN_LN, None, 0, 'opacity="0.85"'))
    # ---------- 颈、宽项圈 ----------
    out.append(path("M -8,-614 L -12,-572 L 16,-566 L 12,-612 Z", SKIN, SEPIA, 1.8))
    out.append(collar(1, -566, 40))
    # ---------- 近侧手臂：执笔书写 ----------
    near_arm = "M 28,-554 C 46,-538 56,-514 61,-492 C 66,-482 76,-488 84,-498"
    # .thoth-write 绕肩 (28,-554) 轻摆：书写中的手腕与芦笔一起走，幅度 ±3°。
    arm = []
    arm.append(limb(near_arm, 14.2, SKIN, SEPIA, 1.85))
    arm.append(band_line(37, -532, 0.82, 0.57, 10.5, GOLD, LAPIS, 4.0))
    arm.append(band_line(82, -497, 0.60, 0.80, 8.0, GOLD, RED, 3.4))
    # 芦苇笔：笔杆金褐、笔尖赤黑
    arm.append(line(86, -512, 110, -485, SEPIA, 4.2))
    arm.append(line(86, -512, 109, -486, GOLD_L, 1.9))
    arm.append(path("M 108,-487 L 116,-478 L 109,-480 Z", RED_D, SEPIA, 1.2))
    arm.append(path("M 86,-511 C 84,-514 83,-516 82,-518", "none", SEPIA, 2.2))
    arm.append(curled_hand(86, -503, 20, 0.94, SKIN))
    out.append('<g class="thoth-write">' + "".join(arm) + '</g>')
    # ---------- 鹮首与月轮 ----------
    out.append(group([ibis_head()], "translate(-2 -642) scale(1.04)"))
    # 腰侧挂着的卷轴（书吏身份）
    out.append(rect(-44, -404, 14, 54, LINEN_L, 0, SEPIA, 1.6))
    out.append(ellipse(-37, -405, 7, 3.4, GOLD_L, SEPIA, 1.1))
    out.append(ellipse(-37, -350, 7, 3.4, GOLD_L, SEPIA, 1.1))
    out.append(rect(-44, -384, 14, 4, RED, 0, SEPIA, 0.8))
    out.append(rect(-44, -368, 14, 4, RED, 0, SEPIA, 0.8))
    return "".join(out)


def build_thoth():
    return group([build_thoth_local()], "translate(970 798) scale(-0.56 0.56)")


# ==========================================================================
# 阿米特（Ammit）：鳄首、狮前身、河马后躯的吞心兽
# ==========================================================================
def build_ammit_local():
    """面向 +x，前爪在 +x 一侧；局部基线 y=0。"""
    out = []
    HIPPO = "#7f7b6a"; HIPPO_L = "#9d9884"; HIPPO_D = "#5f5c50"
    LION = "#b98549"; LION_L = "#d0a063"; LION_D = "#946635"
    CROC = "#5c7b54"; CROC_L = "#7f9c70"; CROC_D = "#415d42"
    # ---------- 尾巴 ----------
    tail = [path("M -68,-84 C -90,-84 -108,-70 -114,-52 C -118,-64 -112,-86 -94,-98 C -82,-105 -66,-102 -58,-94 Z", HIPPO, SEPIA, 2.0),
            path("M -74,-88 C -92,-84 -104,-72 -111,-58", "none", HIPPO_D, 1.2),
            # 尾梢小毛簇
            path("M -112,-53 C -120,-48 -122,-40 -118,-34 M -114,-56 C -123,-54 -127,-47 -126,-40", "none", HIPPO_D, 2.0)]
    out.append('<g class="ammit-tail">' + "".join(tail) + '</g>')
    # ---------- 河马后躯（蹲坐的臀与后足） ----------
    rump = ("M -80,-32 C -88,-62 -84,-98 -60,-118 C -38,-136 -8,-136 14,-120 "
            "C 28,-108 32,-88 28,-68 L 14,-36 C 2,-26 -20,-24 -42,-26 C -58,-27 -72,-24 -82,-14 Z")
    out.append(path(rump, HIPPO, SEPIA, 2.2))
    # 河马皮褶与背脊
    for d in ("M -68,-108 C -48,-126 -20,-127 0,-114",
              "M -74,-84 C -52,-96 -26,-100 2,-98",
              "M -72,-58 C -48,-72 -22,-78 8,-80",
              "M -64,-38 C -40,-50 -16,-56 6,-60"):
        out.append(path(d, "none", HIPPO_D, 1.2, 'opacity="0.9"'))
    for d in ("M -62,-114 C -44,-126 -20,-127 -2,-120", "M -70,-90 C -50,-100 -28,-104 -6,-104"):
        out.append(path(d, "none", HIPPO_L, 1.1, 'opacity="0.8"'))
    # 后足（蜷在身侧），三枚大趾甲
    out.append(path("M -76,-12 C -82,-22 -76,-36 -62,-38 C -48,-40 -36,-32 -30,-18 L -26,0 L -82,0 Z", HIPPO_D, SEPIA, 2.0))
    for xx in (-70, -54, -38):
        out.append(path(f"M {xx},-1 C {xx-5},-8 {xx-2},-14 {xx+4},-15 C {xx+10},-14 {xx+12},-8 {xx+8},-1 Z", "#e6d8b8", SEPIA, 1.3))
    out.append(path("M -64,-28 C -54,-30 -42,-24 -36,-14", "none", HIPPO_L, 1.2, 'opacity="0.8"'))
    # 皮肤斑点小圈
    for cx, cy, rr in ((-52, -66, 3.2), (-38, -46, 2.4), (-8, -72, 2.8), (-22, -106, 2.2), (6, -92, 2.4), (-58, -98, 2.0)):
        out.append(circle(cx, cy, rr, "none", HIPPO_D, 1.0, 'opacity="0.7"'))
    # ---------- 狮身前躯 ----------
    torso = ("M -34,-118 C -12,-128 16,-126 36,-112 C 52,-100 60,-80 58,-60 "
             "C 56,-42 44,-28 26,-24 L 2,-30 C -14,-42 -26,-62 -32,-84 C -38,-96 -40,-108 -34,-118 Z")
    out.append(path(torso, LION, SEPIA, 2.1))
    # 胸肩肌肉与腰腹线
    for d in ("M -24,-102 C -4,-114 18,-112 36,-100",
              "M 8,-108 C 18,-92 22,-76 20,-58",
              "M -18,-82 C -6,-70 8,-62 22,-62",
              "M -8,-50 C 2,-44 14,-40 26,-40"):
        out.append(path(d, "none", LION_D, 1.2, 'opacity="0.9"'))
    out.append(path("M -26,-108 C -8,-118 12,-118 30,-108", "none", LION_L, 1.2, 'opacity="0.85"'))
    # 前肢：远、近两条狮腿前伸，爪踏地
    # 远侧腿
    out.append(path("M 22,-62 C 34,-58 46,-46 58,-30 C 68,-20 82,-14 92,-8 L 92,0 L 44,0 C 40,-10 42,-22 34,-32 C 26,-42 20,-52 18,-58 Z", LION_D, SEPIA, 2.0))
    # 近侧腿
    out.append(path("M 38,-64 C 52,-56 66,-42 80,-28 C 94,-16 110,-10 120,-5 L 120,0 L 68,0 C 64,-10 64,-20 54,-32 C 44,-44 34,-54 30,-60 Z", LION, SEPIA, 2.1))
    # 肘部肌肉线与趾爪
    out.append(path("M 44,-56 C 54,-48 64,-38 74,-28 M 56,-48 C 62,-40 70,-34 76,-26", "none", LION_D, 1.15, 'opacity="0.85"'))
    for base_x in (70, 84, 98, 112):
        out.append(path(f"M {base_x},-10 C {base_x+8},-11 {base_x+12},-7 {base_x+9},0 L {base_x-3},0 Z", LION_L, SEPIA, 1.4))
        out.append(path(f"M {base_x+5},-3 l 2,-5", "none", "#efe1c2", 1.6))
    out.append(path("M 76,-9 C 88,-12 102,-9 112,-4", "none", LION_D, 1.0, 'opacity="0.8"'))
    # ---------- 鳄鱼长颈与头 ----------
    neck = ("M 24,-86 C 28,-104 36,-120 42,-140 L 72,-136 C 66,-116 62,-96 58,-78 "
            "C 54,-66 44,-62 34,-66 Z")
    out.append(path(neck, CROC, SEPIA, 2.0))
    # 颈部鳞甲（弧线成排）
    for r, (yy, x0, x1) in enumerate(((-86, 32, 54), (-98, 35, 58), (-110, 38, 62), (-122, 41, 66), (-134, 44, 70))):
        cols = 3 if r % 2 else 2
        for k in range(cols):
            xx = x0 + (x1 - x0) * (k + 0.5) / cols
            out.append(path(f"M {n(xx-5)},{n(yy)} q 5,6 10,0", "none", CROC_L, 1.25, 'opacity="0.92"'))
            out.append(path(f"M {n(xx-5)},{n(yy+2)} q 5,6 10,0", "none", CROC_D, 0.8, 'opacity="0.7"'))
    # 下颌（奶油色腹甲）与口腔暗红归入 .ammit-jaw；铰点在 (54,-134)。
    jaw = []
    jaw.append(path("M 58,-138 C 80,-132 104,-130 128,-136 C 136,-137 140,-133 132,-129 C 108,-120 80,-120 58,-128 C 52,-131 52,-136 58,-138 Z", "#d1b27d", SEPIA, 2.0))
    jaw.append(path("M 60,-138 C 84,-134 108,-132 130,-133 L 132,-129 C 108,-126 82,-126 60,-132 Z", "#612f24", SEPIA, 1.0))
    # 下颌牙（放在上颌牙之前绘制，张颌时从下颌升起；归入 .ammit-jaw）
    for k in range(6):
        xx = 84 + k * 8.0
        jaw.append(path(f"M {xx},-128 L {xx+2.7},-123.2 L {xx+5.4},-128 Z", "#f0e4c8", SEPIA, 0.85))
    out.append('<g class="ammit-jaw">' + "".join(jaw) + '</g>')
    # 上颌与头颅
    head = ("M 34,-142 C 40,-164 60,-178 84,-176 C 100,-175 112,-169 122,-163 "
            "C 134,-161 144,-157 148,-151 C 150,-147 146,-143 140,-143 L 68,-138 "
            "C 52,-141 40,-138 34,-142 Z")
    out.append(path(head, CROC, SEPIA, 2.2))
    out.append(path("M 42,-150 C 58,-170 84,-174 104,-166 C 114,-162 124,-160 136,-154", "none", CROC_L, 1.4, 'opacity="0.9"'))
    # 头顶骨脊与鳞纹
    for k, (x0, y0, x1, y1) in enumerate(((42, -160, 50, -168), (52, -168, 60, -174), (64, -174, 74, -177), (78, -178, 86, -178))):
        out.append(path(f"M {x0},{y0} L {x1},{y1}", "none", CROC_D, 2.0))
    for cx, cy, rr in ((56, -158, 2.3), (68, -163, 2.6), (82, -165, 2.2), (98, -162, 2.4), (112, -158, 2.0), (126, -154, 1.8)):
        out.append(circle(cx, cy, rr, "none", CROC_D, 1.0, 'opacity="0.8"'))
    # 眼眶隆起与鳄眼
    out.append(path("M 54,-158 C 60,-170 78,-172 86,-162 C 78,-154 64,-152 54,-158 Z", CROC_L, SEPIA, 1.5))
    out.append(ellipse(71, -162, 6.0, 4.2, GOLD_L, SEPIA, 1.3))
    out.append(ellipse(71.5, -162, 1.9, 4.2, INK, None, 0))
    out.append(circle(69.4, -163.6, 1.1, WHITE, None, 0, 'opacity="0.9"'))
    out.append(path("M 52,-157 C 62,-167 78,-170 90,-162", "none", SEPIA, 2.2))
    # 鼻孔
    out.append(ellipse(139, -157, 4.2, 3.0, CROC_L, SEPIA, 1.3))
    out.append(path("M 138,-160 q -3,2 -1,5 M 143,-156 q -3,1 -5,2", "none", SEPIA, 1.3))
    # 上颌牙（乳白小三角）
    for k in range(8):
        xx = 78 + k * 8.0
        yy = -139.6 - (0.012 * (xx - 78))
        out.append(path(f"M {xx},-140 L {xx+3.2},-132.6 L {xx+6.4},-140 Z", LINEN_L, SEPIA, 0.9))
    # ---------- 项饰：鳄颈根部金蓝项圈 ----------
    out.append(path("M 24,-76 C 34,-82 52,-82 62,-76", "none", SEPIA, 6.0))
    out.append(path("M 24,-76 C 34,-82 52,-82 62,-76", "none", GOLD, 3.8))
    out.append(path("M 27,-72 C 36,-77 50,-77 59,-72", "none", LAPIS, 2.2))
    for k in range(5):
        out.append(ellipse(30 + k * 6.6, -65 - (k - 2) * (k - 2) * 0.25, 2.3, 3.8, (TEAL, RED, GOLD_L, LAPIS_L, TEAL)[k], SEPIA, 0.8))
    return "".join(out)


def build_ammit():
    # 面向左（头颅朝左）；蹲在天平右盘下方
    return group([build_ammit_local()], "translate(842 798) scale(-0.82 0.82)")


# ==========================================================================
# 荷鲁斯：隼首、日轮冠，白裙，一手持安卡、一手前伸引见
# ==========================================================================
def build_horus_local():
    out = []
    # ---------- 双腿：跨步 ----------
    out.append('<g class="horus-leg horus-leg-far">' +
               limb("M -12,-366 C -22,-306 -30,-244 -34,-196 C -40,-142 -44,-78 -46,-28", 24.5, SKIN_D, SEPIA, 1.9) +
               path("M -27,-200 C -23,-192 -19,-192 -15,-196 M -34,-198 C -38,-190 -42,-190 -45,-194", "none", SEPIA, 1.25) +
               path("M -42,-170 C -44,-132 -46,-86 -46,-44", "none", SKIN_LN, 0.95, 'opacity="0.8"') +
               band_line(-45, -31, 1, -0.05, 11, GOLD, LAPIS, 3.9) +
               '<g class="horus-foot horus-foot-far">' + bare_foot(-46, 26, 0, SKIN_D, big=False) + '</g>' + '</g>')
    out.append('<g class="horus-leg horus-leg-near">' +
               limb("M 14,-368 C 22,-312 28,-250 34,-196 C 41,-140 44,-78 44,-28", 27.0, SKIN, SEPIA, 1.9) +
               path("M 26,-201 C 31,-193 36,-193 40,-196 M 33,-198 C 39,-190 45,-190 49,-194", "none", SEPIA, 1.25) +
               path("M 38,-172 C 40,-132 41,-82 40,-42", "none", SKIN_LN, 0.95, 'opacity="0.8"') +
               band_line(44, -32, 1, -0.05, 12, GOLD, LAPIS, 3.9) +
               '<g class="horus-foot horus-foot-near">' + bare_foot(44, 120, 0, SKIN, big=True) + '</g>' + '</g>')
    # ---------- 白色短褶裙与王纹围裳 ----------
    kilt = "M -31,-416 C -36,-366 -40,-304 -47,-230 L 50,-230 C 44,-298 39,-360 31,-416 Z"
    out.append(path(kilt, LINEN_L, SEPIA, 2.0))
    out.append(kilt_pleats(-29, 29, -409, -236, 15, "#b89a66", 1.0))
    # 中央狮尾式围裳（金底蓝红纹，末端流苏）
    apron = "M 4,-418 L 30,-418 L 46,-250 L 18,-242 Z"
    out.append(path(apron, GOLD_L, SEPIA, 1.8))
    out.append(path("M 12,-416 L 24,-246 M 22,-416 L 35,-248", "none", GOLD_D, 1.1))
    for k, yy in enumerate(range(-402, -268, 20)):
        xx = 8 + (yy + 418) * 0.13
        out.append(rect(xx, yy, 20, 6.2, (LAPIS, RED, TEAL, GOLD)[k % 4], 0, SEPIA, 0.8))
    for k in range(5):
        out.append(line(20 + k * 4.2, -244, 20 + k * 4.0, -231, SEPIA, 2.2))
        out.append(line(20 + k * 4.2, -244, 20 + k * 4.0, -231, GOLD_L, 1.0))
    # 裙摆饰边与流苏
    out.append(path("M -47,-235 L 50,-235", "none", GOLD, 2.8))
    out.append(path("M -46,-241 L 50,-241", "none", RED, 1.2))
    for k in range(9):
        xx = -42 + k * 11
        if xx < 18 or xx > 48:
            out.append(line(xx, -231, xx - 1, -220, SEPIA, 2.2))
            out.append(line(xx, -231, xx - 1, -220, GOLD_L, 1.0))
    # 腰带
    out.append(path("M -33,-428 L 32,-428 L 30,-408 L -32,-408 Z", GOLD, SEPIA, 1.9))
    out.append(path("M -32,-421 L 31,-421 M -32,-414 L 30,-414", "none", RED, 2.2))
    out.append(rect(-7, -430, 12, 24, LAPIS, 0, SEPIA, 1.3))
    out.append(rect(-4, -428, 7, 20, RED_L, 0, SEPIA, 0.9))
    out.append(circle(-0.5, -416, 2.6, GOLD_L, SEPIA, 0.8))
    # ---------- 远侧手臂：垂手持安卡 ----------
    far_arm = "M -28,-554 C -42,-512 -44,-464 -40,-426 C -38,-416 -36,-408 -32,-400"
    out.append(limb(far_arm, 14.2, SKIN, SEPIA, 1.85))
    out.append(band_line(-42, -438, 0.94, 0.33, 9.5, GOLD, LAPIS, 3.8))
    # 下垂的安卡
    out.append(group([ankh_icon(0, 0, 0.66, fill="#4c9d91", outline=SEPIA, sw=1.7)], "translate(-24 -388) rotate(-7)"))
    out.append(curled_hand(-29, -408, -18, 0.98, SKIN))
    # ---------- 躯干：裸胸，肩宽腰细 ----------
    torso = ("M -33,-566 C -40,-540 -34,-500 -26,-458 L -27,-416 L 30,-416 "
             "C 29,-450 36,-494 36,-530 C 36,-548 32,-562 24,-574 C 10,-584 -18,-582 -33,-566 Z")
    out.append(path(torso, SKIN, SEPIA, 1.95))
    out.append(path("M -19,-536 C -8,-522 10,-520 24,-530 M -16,-516 C -4,-504 10,-503 21,-510", "none", SKIN_LN, 1.0, 'opacity="0.8"'))
    out.append(path("M 3,-450 C 2,-440 2,-432 1,-425", "none", SKIN_LN, 1.0, 'opacity="0.8"'))
    out.append(circle(0, -431, 1.8, SKIN_LN, None, 0, 'opacity="0.85"'))
    # 胸前小护符（金蓝圣甲虫/心形）
    out.append(path("M 1,-482 C -4,-489 -11,-484 -7,-477 C -5,-473 -2,-471 1,-468 C 4,-471 7,-473 9,-477 C 13,-484 6,-489 1,-482 Z", GOLD, SEPIA, 1.2))
    out.append(circle(1, -478, 1.7, LAPIS, SEPIA, 0.7))
    # ---------- 近侧手臂：前伸引见 ----------
    near_arm = "M 31,-552 C 48,-530 58,-508 66,-490 C 78,-486 94,-494 104,-504"
    # .horus-gesture 绕肩 (31,-552) 旋转：宣判时向神龛方向“请”一下。
    arm = []
    arm.append(limb(near_arm, 15.2, SKIN, SEPIA, 1.85))
    arm.append(band_line(41, -530, 0.80, 0.60, 11.0, GOLD, LAPIS, 4.2))
    arm.append(band_line(98, -498, 0.84, 0.54, 8.6, GOLD, RED, 3.6))
    arm.append(path("M 60,-484 C 66,-480 70,-476 73,-470", "none", SKIN_LN, 1.1, 'opacity="0.8"'))
    arm.append(open_hand(110, -508, 58, 0.94, SKIN))
    out.append('<g class="horus-gesture">' + "".join(arm) + '</g>')
    # ---------- 颈、宽项圈、隼首 ----------
    out.append(path("M -8,-614 L -12,-566 L 18,-560 L 14,-608 Z", SKIN, SEPIA, 1.85))
    out.append(collar(1, -566, 44))
    # 隼首（自带日轮与额前圣蛇）
    out.append(group([horus_falcon_head()], "translate(-2 -642) scale(1.05)"))
    # 颈部细羽领圈
    out.append(path("M -16,-610 C -2,-600 12,-600 24,-610", "none", GOLD, 4.2))
    out.append(path("M -16,-610 C -2,-600 12,-600 24,-610", "none", SEPIA, 1.1, 'opacity="0.9"'))
    return "".join(out)


def horus_falcon_head():
    """荷鲁斯隼首：青蓝脸颈、白颊羽斑、金钩喙、赤日轮与额前圣蛇。原点≈颅骨中心，面向 +x。"""
    p = []
    FACE = "#2f6378"; FACE_D = "#214a5c"; FACE_L = "#5b92a2"
    # 后脑与颈（略深的青蓝）
    p.append(path("M -30,-22 C -36,-2 -34,22 -26,48 C -18,54 -4,56 6,52 C 4,38 8,22 14,6 C 20,-10 26,-24 28,-36 C 16,-48 -8,-46 -30,-22 Z", FACE, SEPIA, 2.0))
    # 颈羽弧纹
    for k, yy in enumerate((28, 36, 44)):
        p.append(path(f"M {-24 + k*1.5},{yy} Q {-10 + k*2},{yy+6} {2 + k*2},{yy+1}", "none", FACE_D, 1.15))
        p.append(path(f"M {-22 + k*1.5},{yy+2} Q {-10 + k*2},{yy+8} {2 + k*2},{yy+3}", "none", FACE_L, 0.9, 'opacity="0.85"'))
    # 头顶与脸（收窄的脸形，延伸到额喙）
    p.append(path("M -26,-36 C -18,-50 4,-54 20,-48 C 32,-44 40,-34 42,-24 C 44,-16 41,-6 35,2 C 29,10 22,20 18,32 C 12,38 2,40 -4,34 C -8,20 -4,2 -2,-12 C 0,-22 -8,-30 -26,-36 Z", FACE, SEPIA, 2.0))
    # 头顶三道浅羽脊
    p.append(path("M -16,-42 C -2,-49 14,-48 27,-41", "none", FACE_L, 1.6))
    p.append(path("M -10,-37 C 2,-42 14,-41 25,-35", "none", FACE_L, 1.1, 'opacity="0.9"'))
    p.append(path("M -4,-31 C 5,-35 15,-34 22,-29", "none", FACE_D, 1.0))
    # 眼睛上方的深色眉脊
    p.append(path("M -10,-26 C 2,-37 22,-36 36,-24", "none", FACE_D, 3.2))
    # 白颊羽斑（较窄长，带深色羽纹）
    p.append(path("M 10,-9 C 18,-15 28,-11 34,-2 C 31,9 24,19 14,26 C 7,19 5,6 10,-9 Z", LINEN, SEPIA, 1.3))
    for k in range(4):
        p.append(path(f"M {10 + k*2.2},{4 + k*4.7} Q {18 + k*1.8},{6 + k*4.4} {27 - k*2.8},{3 + k*4.4}", "none", "#8e7c60", 0.95, 'opacity="0.9"'))
    # 眼下深色颊纹（隼的泪纹）
    p.append(path("M 32,-13 C 33,-5 30,3 26,10", "none", FACE_D, 2.6))
    # 上喙：自额部前伸、末端下钩
    p.append(path("M 28,-30 C 39,-32 49,-26 56,-16 C 64,-4 71,10 70,23 C 69,32 63,37 56,32 C 52,28 54,21 50,14 C 45,6 36,1 27,-5 C 25,-13 25,-23 28,-30 Z", GOLD_L, SEPIA, 2.0))
    p.append(path("M 33,-26 C 43,-24 52,-15 58,-4 C 63,5 66,15 65,23", "none", GOLD_D, 1.25))
    p.append(path("M 56,32 C 52,28 54,21 50,14 C 57,17 63,21 67,28 C 65,32 61,34 56,32 Z", SEPIA, None, 0, 'opacity="0.9"'))
    p.append(ellipse(41,-19,2.6,1.5,SEPIA,None,0,'transform="rotate(28 41 -19)"'))
    p.append(path("M 30,-12 C 39,-8 46,-1 51,8 C 45,5 37,2 31,-3 Z", RED_D, SEPIA, 1.0))
    # 眼睛：白底、金褐虹膜、黑瞳、长眼线
    p.append(path("M 2,-21 C 10,-29 24,-28 33,-19 C 24,-12 11,-12 2,-21 Z", LINEN_L, INK, 1.2))
    p.append(circle(18.5,-20.4,4.5,GOLD,INK,1.0))
    p.append(circle(19.2,-20.4,2.3,INK))
    p.append(circle(17.8,-21.7,1.0,WHITE,None,0,'opacity="0.9"'))
    p.append(path("M 2,-21 C 10,-31 26,-29 35,-19", "none", INK, 2.2))
    p.append(path("M 2,-21 C -5,-22 -10,-25 -15,-28", "none", INK, 1.9))
    p.append(path("M 35,-19 C 41,-20 46,-24 49,-28", "none", GOLD_D, 2.0))
    # 太阳圆盘与承托金弧
    p.append(path("M -22,-52 C -12,-42 16,-42 26,-52 L 26,-46 C 16,-36 -12,-36 -22,-46 Z", GOLD, SEPIA, 1.7))
    p.append(circle(2,-76,26,GOLD,SEPIA,2.0))
    p.append(circle(2,-76,19,RED,SEPIA,1.4))
    p.append(circle(2,-76,19,"none",GOLD_L,1.0))
    # 额前圣蛇
    p.append(group([uraeus_small(0,0,0.82)], "translate(43 -32)"))
    return "".join(p)


def build_horus():
    return group([build_horus_local()], "translate(1082 798) scale(0.56)")


# ==========================================================================
# 伊西斯：蓝假发、牛角日轮冠、白色长袍，举手祝福
# ==========================================================================
def build_isis_local():
    out = []
    GODDESS = "#c9986a"; GODDESS_L = "#dfb58a"; GODDESS_D = "#9a6a47"; GODDESS_LN = "#6e442c"
    # ---------- 足与长袍（长袍可轻摆，足单独分组做小步） ----------
    out.append('<g class="isis-foot">' + bare_foot(-4, 44, 0, GODDESS, big=True) + '</g>')
    gown_parts = []
    gown = ("M -26,-518 C -22,-484 -26,-430 -20,-380 C -12,-330 -14,-280 -16,-232 "
            "C -19,-160 -24,-78 -26,-8 L 24,-8 C 24,-80 22,-160 22,-232 "
            "C 24,-300 30,-370 26,-430 C 23,-468 22,-496 20,-518 Z")
    gown_parts.append(path(gown, LINEN, SEPIA, 1.9))
    # 长袍细褶
    for k, tx in enumerate((-16, -10, -4, 2, 8, 14, 19)):
        gown_parts.append(path(f"M {tx},-508 C {tx-2},-420 {tx-4},-330 {tx-4},-260 C {tx-4},-170 {tx-5},-80 {tx-4},-14", "none", "#bba277", 1.0, 'opacity="0.86"'))
    # 裙摆饰边
    gown_parts.append(path("M -26,-16 L 24,-16", "none", GOLD, 2.4))
    gown_parts.append(path("M -26,-24 L 24,-24", "none", RED, 1.2))
    # 腰带与长垂带
    gown_parts.append(path("M -23,-362 L 24,-362 L 23,-344 L -22,-344 Z", RED_L, SEPIA, 1.5))
    gown_parts.append(path("M -22,-358 L 23,-358 M -22,-350 L 23,-350", "none", GOLD, 1.7))
    gown_parts.append(path("M 4,-346 L 15,-346 L 11,-158 L 3,-156 Z", "#b93f2b", SEPIA, 1.3))
    gown_parts.append(path("M 9,-342 L 7,-162", "none", GOLD, 1.5))
    out.append('<g class="isis-gown">' + "".join(gown_parts) + '</g>')
    # ---------- 远侧手臂：垂下持安卡 ----------
    far_arm = "M -20,-504 C -32,-474 -36,-440 -32,-408 C -30,-394 -26,-384 -24,-376"
    out.append(limb(far_arm, 11.4, GODDESS, SEPIA, 1.7))
    out.append(band_line(-33, -418, 0.96, 0.28, 7.6, GOLD, LAPIS, 3.2))
    out.append(group([ankh_icon(0, 0, 0.54, fill=TEAL, outline=SEPIA, sw=1.4)], "translate(-19 -360)"))
    out.append(curled_hand(-23, -380, -14, 0.86, GODDESS))
    # ---------- 肩胸（被长袍与项圈覆盖） ----------
    out.append(path("M -24,-520 C -30,-504 -28,-488 -22,-476 L 18,-474 C 26,-488 26,-504 20,-520 Z", GODDESS, SEPIA, 1.7))
    out.append(collar(0, -520, 30))
    # ---------- 近侧手臂：抬起，掌心向前祝福 ----------
    near_arm = "M 20,-504 C 34,-486 42,-464 44,-446 C 50,-440 58,-446 62,-458"
    out.append(limb(near_arm, 11.8, GODDESS, SEPIA, 1.7))
    out.append(band_line(26, -492, 0.75, 0.66, 8.4, GOLD, LAPIS, 3.2))
    out.append(band_line(60, -456, 0.62, 0.78, 6.6, GOLD, RED, 2.8))
    out.append(open_hand(65, -468, 18, 0.78, GODDESS))
    # ---------- 颈与头（蓝假发、牛角日轮） ----------
    out.append(path("M -8,-548 L -10,-516 L 14,-514 L 11,-546 Z", GODDESS, SEPIA, 1.6))
    head = []
    # 脑后的蓝发（垂到肩后）
    head.append(path("M 12,-45 C -6,-58 -32,-54 -44,-34 C -54,-16 -52,10 -42,30 L -40,82 L -14,90 C -6,62 -12,30 -8,4 C -4,-16 4,-32 16,-42 Z", "#1f3d59", SEPIA, 1.7))
    # 发丝金线纹
    for k in range(4):
        head.append(path(f"M {-38 + k*4},{-18 + k*7} C {-44 + k*4},{8 + k*5} {-40 + k*4},{46 + k*2} {-36 + k*4},{78}", "none", GOLD, 0.95, 'opacity="0.82"'))
    # 脸（女性化：柔和面线由 face_unit 提供）
    head.extend(face_unit(GODDESS, GODDESS_L, GODDESS_D, GODDESS_LN, lip_col="#9c4435", iris_col="#3f2c1d"))
    # 前垂蓝发（耳前，露脸）
    head.append(path("M 8,-38 C 18,-30 18,-12 14,6 L 12,46 L 1,44 C 2,22 2,0 2,-18 C 2,-28 4,-34 8,-38 Z", "#1f3d59", SEPIA, 1.6))
    head.append(path("M 8,-34 C 13,-24 12,-4 9,12 L 8,40", "none", GOLD, 0.95, 'opacity="0.85"'))
    # 额前金带与乌赖乌斯
    head.append(path("M -36,-37 C -18,-46 6,-47 24,-39 L 24,-32 C 4,-40 -18,-38 -35,-30 Z", GOLD, SEPIA, 1.4))
    head.append(path("M -32,-36 C -16,-42 6,-43 22,-37", "none", LAPIS, 1.2, 'stroke-dasharray="2.6 4"'))
    head.append(group([uraeus_small(0, 0, 0.62)], "translate(27 -38)"))
    # 牛角日轮冠：左右两角自冠箍向两侧弯起，托住赤日
    horn_l = "M -28,-40 C -44,-40 -56,-24 -56,-4 C -56,12 -46,22 -34,24 C -34,12 -40,2 -35,-10 C -31,-21 -22,-30 -13,-36 Z"
    horn_r = "M 30,-38 C 44,-44 58,-32 60,-14 C 62,2 52,16 40,20 C 41,8 47,-2 40,-12 C 34,-20 26,-26 22,-30 Z"
    head.append(path(horn_l, GOLD_L, SEPIA, 1.6))
    head.append(path(horn_r, GOLD_L, SEPIA, 1.6))
    head.append(path("M -50,-10 C -51,2 -45,12 -38,16 M 55,-12 C 56,-2 51,8 45,13", "none", GOLD_D, 1.2))
    # 日轮（赤红圆心、金环）
    head.append(circle(2, -82, 21, GOLD, SEPIA, 1.8))
    head.append(circle(2, -82, 15.2, RED, SEPIA, 1.4))
    head.append(circle(2, -82, 15.2, "none", GOLD_L, 1.0))
    # 角根金箍
    head.append(path("M -22,-40 C -6,-46 14,-46 28,-40 L 27,-34 C 12,-39 -6,-39 -21,-34 Z", GOLD_L, SEPIA, 1.3))
    out.append(group(head, "translate(2 -568) scale(0.97)"))
    return "".join(out)


def build_isis():
    # 站在奥西里斯右后方，面向左（朝向奥西里斯），略小作为侍神
    return group([build_isis_local()], "translate(1466 776) scale(-0.58 0.58)")


# ==========================================================================
# 神龛内的奥西里斯与左侧莲花
# ==========================================================================
def build_osiris_in_shrine():
    out = []
    # 龛内上方的小字栏（左：莲花之上；右：伊西斯头顶之上）
    out.append(glyph_block([1220, 1246, 1272], 300, 398, seed=75, step=23, width=22, s=0.76, cartouche=False))
    out.append(glyph_block([1452, 1478], 302, 372, seed=81, step=23, width=22, s=0.76, cartouche=False))
    # 莲花：根在神龛台面，细茎与花苞在奥西里斯前方（画面左侧）
    stems = [
        ("M 1224,772 C 1216,660 1206,560 1222,458", GREEN_D, 3.6),
        ("M 1224,772 C 1232,690 1248,590 1260,500", GREEN_D, 3.2),
        ("M 1224,772 C 1238,720 1262,650 1280,582", GREEN_D, 3.0),
        ("M 1224,772 C 1216,708 1206,650 1212,572", GREEN_D, 2.8),
    ]
    for d, col, w in stems:
        out.append(path(d, "none", SEPIA, w + 2.2))
        out.append(path(d, "none", col, w))
    # 茎上叶
    out.append(slim_leaf(1212, 646, 1.0, rot=-38, fill=TEAL))
    out.append(slim_leaf(1238, 676, 0.95, rot=36, fill=GREEN_L))
    out.append(slim_leaf(1264, 642, 0.85, rot=30, fill=TEAL))
    out.append(slim_leaf(1218, 556, 0.9, rot=-36, fill=GREEN_L))
    # 花与苞（蓝莲、粉白莲）
    out.append(lotus_bloom(1222, 456, 0.64, "blue", -8))
    out.append(lotus_bloom(1260, 498, 0.60, "blue", 9))
    out.append(lotus_bloom(1280, 576, 0.50, "blue", 14))
    out.append(lotus_bud(1210, 568, 0.62, "pink", -12))
    out.append(lotus_bud(1244, 604, 0.56, "pink", 8))
    # 底部簇叶
    out.append(slim_leaf(1212, 736, 0.95, rot=-62, fill=GREEN_L))
    out.append(slim_leaf(1238, 740, 0.95, rot=58, fill=TEAL))
    out.append(slim_leaf(1212, 700, 0.85, rot=-72, fill=GREEN_D))
    # 奥西里斯（镜像朝左，坐在龛内）
    osiris = group([build_osiris_local()], "translate(1334 782) scale(-0.60 0.60)")
    out.append(osiris)
    return "".join(out)


def build_ground_lines():
    return (line(0, 800, W, 800, SEPIA, 2.8) + line(0, 804, W, 804, GOLD, 2.0) +
            line(0, 807.5, W, 807.5, RED_D, 1.2))


def build_svg(animated=False):
    """Build the standalone SVG.

    animated=False reproduces the poster artwork of the static generator;
    animated=True adds only class/id hooks and draws the empty left pan —
    geometry and paint order are unchanged, so stills match the poster.
    """
    parts = []
    if not animated:
        parts.append('<?xml version="1.0" encoding="UTF-8"?>')
    parts.append(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" aria-labelledby="t d">')
    parts.append('<title id="t">称心审判 · 古埃及《亡灵书》胡内弗纸草典故矢量插画</title>')
    parts.append('<desc id="d">古埃及新王国《亡灵书》称心审判场景：阿努比斯校准天平，将亡者之心与玛阿特羽毛对称；鹮首托特记录；阿米特蹲伏；荷鲁斯引见；奥西里斯端坐神龛。平涂矿物颜料与细赭线，纯 SVG 路径，无位图。</desc>')
    parts.append(build_defs())
    parts.append('<g id="background">' + build_background() + '</g>')
    parts.append('<g id="glyph-columns">' + build_text_columns() + '</g>')
    parts.append('<g id="assessors">' + build_top_assessors() + '</g>')
    parts.append('<g id="winged-sun">' + build_winged_sun() + '</g>')
    parts.append('<g id="shrine">' + build_shrine() + '</g>')
    parts.append('<g id="scale">' + build_scale() + '</g>')
    if animated:
        # Each figure gets an outer, transform-free group that the film moves.
        # The inner group returned by build_* keeps the poster's placement.
        for gid, fn in (("hunefer", build_hunefer), ("anubis", build_anubis),
                        ("ammit", build_ammit), ("thoth", build_thoth),
                        ("horus", build_horus), ("osiris-group", build_osiris_in_shrine),
                        ("isis", build_isis)):
            parts.append(f'<g id="{gid}">' + fn() + '</g>')
    else:
        for gid, fn in (("figures", lambda: (build_hunefer() + build_anubis() + build_ammit() +
                                             build_thoth() + build_horus() +
                                             build_osiris_in_shrine() + build_isis())),):
            parts.append(f'<g id="{gid}">' + fn() + '</g>')
    parts.append('<g id="bottom-text">' + build_bottom_text() + '</g>')
    parts.append('<g id="ground-lines">' + build_ground_lines() + '</g>')
    parts.append('<g id="grain-overlay">' + build_grain() + '</g>')
    parts.append('</svg>')
    return "\n".join(parts)


def build_fx_exports():
    """Small snippets the HTML motion layer reuses (same pen, same palette)."""
    eye = draw_sign("eye", 0, 0, 2.15)
    feather = group([maat_feather(0, 30, 0.52)], "translate(0 0)")
    heart = heart_amulet(0, 0, 1.0)
    ink_glyphs = {
        name: draw_sign(name, 0, 0, 1.0)
        for name in ("water", "reed", "ankh", "eye", "mouth", "basket", "loaf", "sun")
    }
    return {"heart": heart, "medalEye": eye, "medalFeather": feather, "inkGlyphs": ink_glyphs}


def main():
    animated_svg = build_svg(animated=True)
    static_svg = build_svg(animated=False)
    if DEMO.is_dir():
        js = ("/* AUTO-GENERATED by tools/egyptian_mural/build_art.py — do not edit by hand. */\n"
              "window.__EGYPT_ART__ = " + json.dumps(animated_svg, ensure_ascii=False) + ";\n"
              "window.__EGYPT_FX__ = " + json.dumps(build_fx_exports(), ensure_ascii=False) + ";\n")
        (DEMO / "art.js").write_text(js, encoding="utf-8")
        outdir = DEMO / "out"
        outdir.mkdir(exist_ok=True)
        (outdir / "poster.svg").write_text(static_svg, encoding="utf-8")
        print(f"Wrote {DEMO / 'art.js'} ({len(js)} chars) and out/poster.svg")
    else:
        here = ROOT / "weighing_of_the_heart_animated.svg"
        here.write_text(animated_svg, encoding="utf-8")
        (ROOT / "fx_exports.json").write_text(json.dumps(build_fx_exports(), ensure_ascii=False), encoding="utf-8")
        print(f"Wrote {here} ({here.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
