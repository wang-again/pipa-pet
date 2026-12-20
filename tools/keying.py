#!/usr/bin/env python3
"""噼啪桌宠 · 抠像（白底 → 透明）

为什么不用「全局白键」：
    旧实现（rebuild.key_out v1）把画面里**任何**接近背景白的像素都判成背景。
    结果角色自己的白色部位——肚皮、脸颊、耳内、爪尖——一起被抠成洞，
    透明窗口叠在桌面文字上时，文字会从肚子中间透出来。
    洞还是「孤岛」：不与画面边界连通，所以用「边界连通」判据就能把两者分开。

v2 做法：
    1. 背景色 = 四条边环的中位数（比只取 4 个角更抗压缩噪声）
    2. 近背景掩码（逐通道容差）
    3. 泛洪：只保留**与画面边界连通**的近背景区域 → 角色内部的白完整保留
    4. 软边：紧贴背景的一圈按颜色距离给 alpha 渐变，去掉硬锯齿
    5. 去白边（unpremultiply）：半透明边缘是「角色色×a + 白底×(1-a)」的混合，
       反解回角色本色，叠到深色桌面上才不会有一圈白描边
"""
import cv2
import numpy as np

TOL = 26        # 近背景容差（逐通道最大差）
SOFT = 14       # 软边过渡带宽（容差内侧的渐变像素数）


def _border_labels(lab):
    return (set(lab[0, :].tolist()) | set(lab[-1, :].tolist()) |
            set(lab[:, 0].tolist()) | set(lab[:, -1].tolist()))


def key_out(rgb, tol=TOL, soft=SOFT, bg=None):
    """rgb: HxWx3 uint8 → RGBA uint8（白底透明，内部白保留，边缘去白边）"""
    h, w, _ = rgb.shape
    if bg is None:
        ring = np.concatenate([rgb[0:3].reshape(-1, 3), rgb[h - 3:h].reshape(-1, 3),
                               rgb[:, 0:3].reshape(-1, 3), rgb[:, w - 3:w].reshape(-1, 3)])
        bg = np.median(ring, axis=0).astype(np.float32)

    diff = np.abs(rgb.astype(np.int16) - bg.astype(np.int16)).max(axis=2)
    near = (diff <= tol).astype(np.uint8)

    n, lab = cv2.connectedComponents(near, connectivity=4)
    keep = [l for l in _border_labels(lab) if l != 0]
    conn = np.isin(lab, keep) if keep else np.zeros_like(near, dtype=bool)

    alpha = np.where(conn, 0, 255).astype(np.float32)
    # 紧贴背景的一圈：alpha = 颜色距离的线性渐变
    edge = cv2.dilate(conn.astype(np.uint8), np.ones((3, 3), np.uint8), 1).astype(bool) & ~conn
    soft_a = np.clip((diff.astype(np.float32) - (tol - soft)) / (2.0 * soft), 0, 1) * 255.0
    alpha[edge] = np.minimum(alpha[edge], soft_a[edge])
    a8 = alpha.astype(np.uint8)

    out = rgb.astype(np.float32).copy()
    m = (a8 > 0) & (a8 < 250)
    if m.any():
        af = (a8[m].astype(np.float32) / 255.0)[:, None]
        out[m] = np.clip((out[m] - (1 - af) * bg[None, :]) / np.maximum(af, 0.05), 0, 255)

    return np.dstack([out.astype(np.uint8), a8])


def count_holes(alpha, thresh=16):
    """alpha 里不与画面边界连通的透明孤岛像素数（>0 说明角色身上有洞）"""
    fg = (alpha > thresh).astype(np.uint8)
    n, lab = cv2.connectedComponents(1 - fg, connectivity=4)
    border = _border_labels(lab)
    return sum(int((lab == l).sum()) for l in range(1, n) if l not in border)
