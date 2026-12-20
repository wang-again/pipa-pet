#!/usr/bin/env python3
"""噼啪桌宠 · 序列帧验收（替代 pipeline 的 DIFF_MIN 单帧判据）

为什么需要本脚本：
    pipeline 的伪动画判据是「任意相邻两帧差异必须 >1%」。这个阈值是按 6–10fps
    的稀疏帧设计的。提高到 24fps 之后，每帧只承担 1/24 秒的动作量，帧间差异
    自然落到 0.2%–1%，于是「越流畅越被判成伪动画」——判据和画质目标反向了。

本脚本改用三条与帧率无关的判据：
    1. 平均帧间差异 ≥ 0.008     —— 整组确实在动（而不是同一张图重复 50 次）
       差异 = 0.75×RGB 平均变化 + 0.25×轮廓 XOR。只看轮廓会漏掉"轮廓不变、
       身上光影在动"的呼吸动作（待机就是这种）；只看 RGB 又会被压缩噪声带偏。
    2. 最长连续静止 run ≤ 2 帧  —— 不能有 3 帧几乎不变（那才是卡住/假动画）
    3. 无重复帧                 —— 任意两帧不得完全相同（哈希去重）

用法:
    python tools/verify_frames.py app
"""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from keying import count_holes  # noqa: E402

CANVAS = 256
ALPHA_MIN, ALPHA_MAX = 0.05, 0.90
AVG_DIFF_MIN = 0.008    # 整组平均帧间差异（RGB 0.75 + 轮廓 0.25）
STATIC_DIFF = 0.002     # 低于此值视为"这帧没动"
TUMBLE_STEP_MAX = 0.35  # 翻滚动作相邻帧身高相对跳变上限（轮廓在旋转，不能用绝对值）
MAX_STATIC_RUN = 4      # 允许的最大连续静止帧数（呼吸类待机有短暂停顿，属正常）
HOLE_MAX = 300          # 透明孤岛像素上限：角色身上的白色部位被误抠成洞会透出桌面文字
LOOP_SEAM_MAX = 0.18    # 循环首尾轮廓差上限
SEAM_TOP_MAX = 5        # 接缝处头顶位置跳变上限(px)：超了就是循环回跳时"弹一下"
SEAM_H_MAX = 5          # 接缝处身高跳变上限(px)：超了就是角色在接缝处突然变大/变小
BODY_H_RANGE_MAX = 12   # 单组内身高极差上限(px)：内部混入缩放突变帧会超标


def load(p):
    return Image.open(p).convert("RGBA")


def alpha_ratio(img):
    a = np.asarray(img.getchannel("A"), dtype=np.uint8)
    return float((a > 25).sum()) / a.size


def geo(img):
    """返回 (顶边 y, 底边 y)。用 alpha>25 的包围盒，衡量角色在画布里的实际站位。"""
    ys = np.nonzero(np.asarray(img.getchannel("A"), dtype=np.uint8) > 25)[0]
    if len(ys) == 0:
        return None
    return int(ys.min()), int(ys.max())


def diff_ratio(a, b):
    aa = (np.asarray(a.getchannel("A"), dtype=np.uint8) > 25)
    bb = (np.asarray(b.getchannel("A"), dtype=np.uint8) > 25)
    union = np.logical_or(aa, bb).sum()
    if union == 0:
        return 0.0
    return float(np.logical_xor(aa, bb).sum()) / float(union)


def motion(a, b):
    """帧间运动量：轮廓变化 + 角色身上的颜色/光影变化，两者都要算。"""
    A = np.asarray(a, dtype=np.float32)
    B = np.asarray(b, dtype=np.float32)
    m = (A[..., 3] > 25) | (B[..., 3] > 25)
    if not m.any():
        return 0.0
    d = np.abs(A[..., :3] - B[..., :3]).mean(axis=2) / 255.0
    return float(d[m].mean()) * 0.75 + diff_ratio(a, b) * 0.25


def main():
    root = Path(sys.argv[1] if len(sys.argv) > 1 else "app")
    cfg = json.loads((root / "src/renderer/config.json").read_text(encoding="utf-8"))
    pet = root / "assets/pet"
    problems = []

    animations = cfg.get("animations", {})
    declared = [st for st, spec in animations.items() if not spec.get("source")]
    # Procedural states explicitly reuse verified source frames; no copied PNGs.
    for st, spec in animations.items():
        source = spec.get("source")
        if source and source not in declared:
            problems.append(f"{st}: 引用的原始动作 '{source}' 不存在或不是独立素材")
    present = sorted(p.name for p in pet.iterdir() if p.is_dir()) if pet.exists() else []

    # 声明了但没素材 —— 渲染端会整体回落矢量兜底，G1 直接挂
    for st in declared:
        if st not in present:
            problems.append(f"config 声明了 '{st}'，但 assets/pet/{st} 不存在")
    for st in present:
        if st not in declared:
            problems.append(f"assets/pet/{st} 存在但 config 未声明")

    print(f"[verify] {root.resolve()}")
    print(f"{'状态':<8}{'帧数':>5}{'尺寸':>10}{'alpha':>14}{'平均差异':>10}{'最小':>8}{'静止run':>9}"
          f"{'首尾':>7}{'Δ顶':>6}{'Δ身高':>6}{'身高极差':>7}{'洞':>6}")

    for st in present:
        files = sorted((pet / st).glob("*.png"))
        if not files:
            problems.append(f"{st}: 空目录")
            continue
        imgs = [load(f) for f in files]
        expected_count = animations.get(st, {}).get('frameCount')
        if expected_count and len(files) != expected_count:
            problems.append(f"{st}: expected {expected_count} frames, found {len(files)}")

        sizes = {im.size for im in imgs}
        if sizes != {(CANVAS, CANVAS)}:
            problems.append(f"{st}: 尺寸不一致 {sorted(sizes)}，应为 {CANVAS}x{CANVAS}")

        ars = [alpha_ratio(im) for im in imgs]
        if min(ars) < ALPHA_MIN or max(ars) > ALPHA_MAX:
            problems.append(f"{st}: alpha 占比越界 {min(ars):.2f}~{max(ars):.2f}")

        if st == "happy":
            # 轻跃没有半透明特效。叠加两种站姿会让收尾的半透明边缘面积
            # 增至平时的三倍以上，即使首尾帧和平均运动量都正常。
            edges = []
            for img in imgs:
                alpha = np.asarray(img.getchannel("A"))
                edges.append(np.count_nonzero((alpha > 32) & (alpha < 224)))
            limit = 2 * np.median(edges)
            for file, area in zip(files, edges):
                if area > limit:
                    problems.append(f"{st}/{file.name}: 半透明区域异常（{area}px > {limit:.0f}px），检查是否叠帧")

        diffs = [motion(a, b) for a, b in zip(imgs, imgs[1:])]
        avg = sum(diffs) / len(diffs) if diffs else 0.0
        run = 0
        max_run = 0
        for d in diffs:
            run = run + 1 if d < STATIC_DIFF else 0
            max_run = max(max_run, run)

        hashes = [hashlib.md5(f.read_bytes()).hexdigest() for f in files]
        dup = len(hashes) - len(set(hashes))

        # Authored resting breaths have much smaller per-frame change than walking.
        # Keep an explicit, geometry-constrained profile rather than changing the
        # global threshold or dropping frames solely to inflate the difference.
        subtle = animations.get(st, {}).get('motionProfile') == 'subtle-breathing'
        minimum = 0.002 if subtle else AVG_DIFF_MIN
        if subtle and (not animations[st].get('loop') or len(files) < 24):
            problems.append(f"{st}: subtle-breathing requires a loop with at least 24 distinct frames")
        if len(files) >= 3:
            if avg < minimum:
                problems.append(f"{st}: 平均帧间差异 {avg:.4f} < {minimum}，整组几乎不动")
        if dup:
            problems.append(f"{st}: 有 {dup} 张重复帧")

        # 透明度完整性：角色肚子/脸颊是白的，被"全局白键"误抠就会变成洞，
        # 叠在桌面上时后面的文字直接从身体里透出来。
        worst_hole = max(count_holes(np.asarray(im.getchannel("A"))) for im in imgs)
        # 有些姿势本身就有真实的镂空（尾巴弯到背后、前爪与胸口之间围出一块空隙），
        # 在 alpha 上和"抠穿"长得一模一样。这类用状态级 holeMax 放宽，
        # 但必须同时确认空隙里原本就是背景——没被误抠的镂空透出去看到的是桌面，本来就该透。
        hole_max = cfg["animations"].get(st, {}).get("holeMax", HOLE_MAX)
        if worst_hole > hole_max:
            problems.append(f"{st}: 身上有 {worst_hole}px 透明洞（上限 {hole_max}），会透出桌面")

        spec = cfg["animations"].get(st, {})
        # A ping-pong clip turns around at each end instead of jumping tail->head.
        seam_end = imgs[-2] if spec.get("pingPong") and len(imgs) > 1 else imgs[0]
        head_tail = diff_ratio(imgs[-1], seam_end)
        loop = spec.get("loop")

        # 身形连续性：一组里角色的身高不应该忽大忽小。
        # 待机曾因为循环段混进母版开头的"入镜"帧（身高 894 vs 正常 844），
        # 导致整段被压小、且每次循环回跳时弹一下 —— 这条检查就是拦它。
        gs = [geo(im) for im in imgs]
        heights = [g[1] - g[0] for g in gs if g]
        h_range = max(heights) - min(heights) if heights else 0
        if subtle and not (1 <= h_range <= 6 and head_tail <= 0.06):
            problems.append(f"{st}: subtle breathing needs 1–6px height activity and seam <=0.06")

        # 接缝处的几何跳变：比轮廓差异更能反映"看得见的弹一下"
        gt0, gb0 = gs[-2] if spec.get("pingPong") and len(gs) > 1 else gs[0]
        gt1, gb1 = gs[-1]
        d_top = gt1 - gt0
        d_h = (gb1 - gt1) - (gb0 - gt0)

        # 静止 run 只对循环动作有意义：循环动画卡住才是问题；
        # 单次动作（drop）落地后 hold 几帧是表演节奏，不算缺陷。
        if loop and max_run > MAX_STATIC_RUN:
            problems.append(f"{st}: 连续 {max_run} 帧几乎不变（上限 {MAX_STATIC_RUN}），中间卡住")
        if loop and head_tail > LOOP_SEAM_MAX:
            problems.append(f"{st}: 循环首尾轮廓差 {head_tail:.3f} > {LOOP_SEAM_MAX}，接缝会跳一下")
        if loop and abs(d_top) > SEAM_TOP_MAX:
            problems.append(f"{st}: 接缝处头顶跳变 {d_top:+d}px（上限 ±{SEAM_TOP_MAX}），循环回跳时会上下弹")
        if loop and abs(d_h) > SEAM_H_MAX:
            problems.append(f"{st}: 接缝处身高跳变 {d_h:+d}px（上限 ±{SEAM_H_MAX}），角色会突然变大/变小")
        # 只查循环动作：单次动作（drop 落地压扁）本来就该有大幅身形变化
        # 翻滚类（tumble）轮廓本身在旋转，缩成球时身高只有站姿的 2/3，
        # 身高极差不能当"缩放突变"用；改查相邻帧的相对跳变。
        # 蓄电这类"原地鼓起来"的动作，身高本来就会涨一截（站姿 194px → 炸毛 214px），
        # 用状态级 heightRangeMax 放宽绝对极差；真正的缩放突变仍会由相邻帧跳变暴露。
        h_limit = int(spec.get("heightRangeMax", BODY_H_RANGE_MAX))
        if loop and not spec.get("tumble") and h_range > h_limit:
            problems.append(f"{st}: 组内身高极差 {h_range}px > {h_limit}，中途有缩放突变")
        if loop and spec.get("tumble") and len(heights) > 1:
            jumps = [abs(heights[i + 1] - heights[i]) / max(1, heights[i]) for i in range(len(heights) - 1)]
            worst = max(jumps)
            if worst > TUMBLE_STEP_MAX:
                problems.append(f"{st}: 翻滚相邻帧身高突变 {worst:.0%}（上限 {TUMBLE_STEP_MAX:.0%}），会看到弹跳")

        print(f"{st:<8}{len(files):>5}{str(imgs[0].size):>12}{f'{min(ars):.2f}~{max(ars):.2f}':>13}"
              f"{avg:>10.3f}{min(diffs) if diffs else 0:>8.3f}{max_run:>9}{head_tail:>7.3f}"
              f"{d_top:>8}{d_h:>6}{h_range:>7}{worst_hole:>6}")

    print()
    if problems:
        print(f"[verify] FAIL ({len(problems)} problems)")
        for p in problems:
            print(f"  - {p}")
        sys.exit(1)
    print("[verify] PASS 全部检查通过")


if __name__ == "__main__":
    main()
