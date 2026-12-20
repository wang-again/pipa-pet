#!/usr/bin/env python3
"""噼啪桌宠 · 在母版里找真正能闭合的循环段

为什么需要它：
    AI 生成的母版开头几帧常带"入镜/落定"过渡（角色偏大、位置偏下），
    如果直接把 [开头..结尾] 或等间距抽样当循环，接缝处就会突然弹一下 ——
    待机抖动就是这么来的：接缝头顶跳 10px、身高跳 6px，每 1.96s 抖一次。

    所以顺序必须是：先找闭合段 → 再 rebuild。不要先定区间再赌。

判据（三项都不达标就不算循环段）：
    1. 接缝轮廓差  首帧与末帧 alpha 掩码的 XOR/union，越小越好
    2. 身高一致    首末帧角色身高差（相对 844 基准归一化）
    3. 段内够活    平均帧间轮廓差，太小说明这段几乎静止

用法:
    python tools/find_loop.py --video assets/videos/raw/idle_v1.mp4
    python tools/find_loop.py --video ... --min-len 20 --max-len 50 --top 8
"""
import argparse

import cv2
import numpy as np

import rebuild as rb

REF_HEIGHT = 844.0   # 角色站立身高基准（idle/walk 母版实测中位数）


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", required=True)
    ap.add_argument("--min-len", type=int, default=20, help="最短段长（帧）")
    ap.add_argument("--max-len", type=int, default=50, help="最长段长（帧）")
    ap.add_argument("--fps", type=float, default=24.0, help="仅用于换算时长")
    ap.add_argument("--top", type=int, default=8, help="输出前 N 个候选")
    ap.add_argument("--strip-rope", action="store_true",
                    help="先去掉头顶向上的绳子再评估（悬挂类母版必须开，否则 bbox 高度=全画面，身高/闭合判据全部失真）")
    args = ap.parse_args()

    cap = cv2.VideoCapture(args.video)
    if not cap.isOpened():
        raise SystemExit(f"cannot open {args.video}")
    masks, tops, hts = [], [], []
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        rgb = cv2.cvtColor(fr, cv2.COLOR_BGR2RGB)
        im = rb.key_out(rgb)
        if args.strip_rope:
            im, _ = rb.strip_rope(im)
        bb = rb.bbox_of(im)
        if bb is None:
            masks.append(None)
            tops.append(-1)
            hts.append(-1)
            continue
        a = np.asarray(im.getchannel("A"))
        # 缩到 120×160 足够判形，快 20 倍
        masks.append(cv2.resize((a > 25).astype(np.uint8), (120, 160),
                                interpolation=cv2.INTER_NEAREST).astype(bool))
        tops.append(bb[1])
        hts.append(bb[3] - bb[1])
    cap.release()

    n = len(masks)
    H = np.array(hts, dtype=float)
    T = np.array(tops, dtype=float)
    print(f"[loop] {args.video}  {n} 帧  {n / args.fps:.2f}s")
    print(f"[loop] 身高 中位={np.median(H):.0f} 极差={H.max() - H.min():.0f}"
          f"（极差 >{REF_HEIGHT * 0.03:.0f} 说明母版里有缩放突变段）")

    def clos(i, j):
        a, b = masks[i], masks[j]
        u = np.logical_or(a, b).sum()
        return float(np.logical_xor(a, b).sum()) / u if u else 1.0

    cands = []
    for L in range(args.min_len, args.max_len + 1):
        for i in range(0, n - L):
            j = i + L
            c = clos(i, j)
            hd = abs(H[i] - H[j]) / REF_HEIGHT
            td = abs(T[i] - T[j])
            # 段内身高极差：母版开头的"入镜"段会在这里露出来。
            # 只看首末帧会漏 —— 首末都是 844，但中间冲到 894 再回来，
            # 等于每次循环角色都胀一下再缩回去，比接缝跳更明显。
            hrange = (H[i:j + 1].max() - H[i:j + 1].min()) / REF_HEIGHT
            inner = np.mean([clos(k, k + 1) for k in range(i, j)])
            # 段内太静 = 这段母版本来就没动作，接缝再干净也是个"死循环"。
            dead = max(0.0, 0.020 - inner) * 10
            score = c + hd * 4 + td / 200.0 + hrange * 4 + dead
            cands.append((score, c, hd, td, inner, i, j, L, hrange))
    cands.sort()

    print()
    print(f"{'评分':>7}{'接缝':>8}{'Δ身高':>7}{'Δ顶':>6}{'段内运动':>9}{'段内极差':>9}   {'区间':<12}{'长度':>5}{'时长':>7}")
    for s, c, hd, td, inn, i, j, L, hr in cands[:args.top]:
        print(f"{s:7.4f}{c:8.4f}{hd:7.3f}{td:6.0f}{inn:9.4f}{hr:9.3f}   "
              f"[{i:3d}..{j:3d}]  {L:5d}{L / args.fps:6.2f}s")

    best = cands[0]
    print()
    print(f"[loop] 建议：--start {best[5]} --end {best[6]}  "
          f"（{best[7]} 帧 / {best[7] / args.fps:.2f}s，接缝 {best[1]:.4f}）")
    if best[1] > 0.12:
        print("[loop] 警告：最佳接缝仍 >0.12，这组母版没有干净闭环，"
              "换母版或用 --trim 加接缝淡化")


if __name__ == "__main__":
    main()
