#!/usr/bin/env python3
"""噼啪桌宠 · 从母版视频按帧区间重建一组序列帧

比"均匀抽 16 帧"更可靠的做法：先在母版里定位闭合循环段，再整段取帧。
帧数决定流畅度，帧率只决定时长 —— 16 帧撑不起顺滑，50 帧 @24fps 才是连续动作。

流程: 读帧区间 -> 去白底 -> 整组统一缩放 -> 脚底中心对齐(128,236) -> 输出 frame_000.png...

用法:
    python tools/rebuild.py --video assets/videos/raw/idle_v1.mp4 \
        --start 8 --end 58 --out app/assets/pet/idle --fps 24
"""
import argparse
import shutil
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from keying import key_out as _key_rgba  # noqa: E402
from keying import count_holes  # noqa: E402

CANVAS = 256
ANCHOR_X = 128
ANCHOR_Y = 236
BAND_RATIO = 0.12


def key_out(rgb):
    """去白底 → RGBA（边界连通泛洪，保留角色内部白色；边缘去白边）。见 tools/keying.py"""
    return Image.fromarray(_key_rgba(rgb), "RGBA")


def strip_rope(img, thresh=24, head_ratio=3.0, head_min=30):
    """去掉母版里从头顶往上延伸的绳子。

    绳子是画面里最靠上的、宽度很小的竖向结构，一直捅到画面上边缘。
    留着它有两个后果：
      1. 并集 bbox 的顶被绳子拉到画面顶 → 缩放基准被虚高的"身高"带偏，角色整体变小；
      2. 出图后绳子在画布顶部被截断 → 头顶上挂一截没接上任何东西的绳头。
    这里按"逐行不透明像素宽度"判定：宽度还是绳子量级就清掉，一旦骤增到头部量级就停。
    悬挂的绳子改由渲染端按鼠标位置动态绘制（见 renderer.js drawRope）。
    """
    a = np.array(img)
    al = a[..., 3]
    h = al.shape[0]
    profile = []
    for y in range(h):
        xs = np.where(al[y] > thresh)[0]
        profile.append((y, xs))
    tops = [y for y, xs in profile if len(xs)]
    if not tops:
        return img, 0
    y0 = tops[0]
    xs0 = profile[y0][1]
    rope_w = len(xs0)
    limit = max(head_min, int(rope_w * head_ratio))
    if rope_w > limit:          # 顶部本来就是头部 → 没有绳子
        return img, 0
    x0, x1 = int(xs0.min()), int(xs0.max())
    head_top = y0
    for y in range(y0, h):
        xs = profile[y][1]
        if len(xs) == 0:
            continue
        if len(xs) > limit:
            head_top = y
            break
        x0 = min(x0, int(xs.min())); x1 = max(x1, int(xs.max()))
    if head_top <= y0:
        return img, 0
    removed = 0
    band = al[y0:head_top, max(0, x0 - 1):x1 + 2]
    removed = int((band > thresh).sum())
    band[...] = 0
    al[y0:head_top, max(0, x0 - 1):x1 + 2] = band
    return Image.fromarray(a, "RGBA"), removed


def bbox_of(img, thresh=25):
    return img.getchannel("A").point(lambda v: 255 if v > thresh else 0).getbbox()


def feet_center_x(img, bbox):
    x0, y0, x1, y1 = bbox
    band = max(6, int((y1 - y0) * BAND_RATIO))
    crop = img.crop((x0, max(y0, y1 - band), x1, y1))
    a = np.asarray(crop.getchannel("A"), dtype=np.float64)
    a[a < 40] = 0.0
    col = a.sum(axis=0)
    total = col.sum()
    if total <= 0:
        return (x0 + x1) / 2.0
    return x0 + float((col * np.arange(len(col))).sum() / total)


def defloor(img, bbox, ratio=0.07, sat_max=18, bright_min=155):
    """去掉母版里的地面投影：脚底一带的低饱和浅灰，在透明桌面上会显成灰条纹。
    只处理 bbox 底部 ratio 高度，不碰角色主体（脚掌是暖色，饱和度高）。"""
    a = np.array(img)
    y1 = bbox[3]
    y0 = max(0, int(y1 - (y1 - bbox[1]) * ratio))
    band = a[y0:y1, bbox[0]:bbox[2]]
    if band.size == 0:
        return img
    rgb = band[..., :3].astype(np.int16)
    sat = rgb.max(axis=2) - rgb.min(axis=2)
    bright = rgb.max(axis=2)
    kill = (band[..., 3] > 40) & (sat < sat_max) & (bright > bright_min)
    band[..., 3][kill] = 0
    a[y0:y1, bbox[0]:bbox[2]] = band
    return Image.fromarray(a, "RGBA")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", required=True)
    ap.add_argument("--start", type=int, required=True, help="起始帧(含)")
    ap.add_argument("--end", type=int, required=True, help="结束帧(含)")
    ap.add_argument("--out", required=True)
    ap.add_argument("--fps", type=float, default=None, help="仅用于打印建议时长")
    ap.add_argument("--height", type=int, default=235)
    ap.add_argument("--align", choices=["fixed", "per-frame"], default="fixed",
                    help="fixed=整段统一变换(默认，无抖动) / per-frame=逐帧重新居中(母版静止时才用)")
    ap.add_argument("--no-level-feet", dest="level_feet", action="store_false",
                    help="关闭脚底钉基线（默认开启）")
    ap.add_argument("--no-defloor", dest="no_defloor", action="store_true",
                    help="保留母版的地面投影（默认去掉）")
    ap.add_argument("--strip-rope", action="store_true",
                    help="去掉头顶向上延伸的绳子（悬挂/拖拽类母版；绳子改由渲染端动态绘制）")
    ap.add_argument("--clean", action="store_true", help="输出前清空目标目录")
    args = ap.parse_args()

    cap = cv2.VideoCapture(args.video)
    if not cap.isOpened():
        raise SystemExit(f"cannot open {args.video}")
    frames = []
    idx = 0
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        if args.start <= idx <= args.end:
            frames.append(cv2.cvtColor(fr, cv2.COLOR_BGR2RGB))
        idx += 1
    cap.release()
    if not frames:
        raise SystemExit("empty frame range")

    imgs = [key_out(f) for f in frames]
    if args.strip_rope:
        stripped, cut = [], 0
        for im in imgs:
            im2, rm = strip_rope(im)
            stripped.append(im2)
            cut += 1 if rm else 0
        imgs = stripped
        print(f"[rebuild] 去绳：{cut}/{len(imgs)} 帧命中")
    boxes = [bbox_of(im) for im in imgs]
    for i, b in enumerate(boxes):
        if b is None:
            raise SystemExit(f"frame {i} fully transparent after keying")

    if not args.no_defloor:
        imgs = [defloor(im, bb) for im, bb in zip(imgs, boxes)]
        boxes = [bbox_of(im) for im in imgs]

    tallest = max(b[3] - b[1] for b in boxes)

    out = Path(args.out)
    if args.clean and out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("frame_*.png"):
        old.unlink()

    xs = []
    if args.align == "per-frame":
        # 逐帧按 bbox 重新居中：只适合母版完全静止的场景。
        # 母版若有缓慢漂移，会把漂移放大成左右晃，等于凭空制造抖动。
        scale = args.height / tallest
        for k, (im, bb) in enumerate(zip(imgs, boxes)):
            subj = im.crop(bb)
            w = max(1, round(subj.width * scale))
            h = max(1, round(subj.height * scale))
            subj = subj.resize((w, h), Image.LANCZOS)
            fx = (feet_center_x(im, bb) - bb[0]) * scale
            canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
            px = round(ANCHOR_X - fx)
            canvas.paste(subj, (px, ANCHOR_Y - h), subj)
            canvas.save(out / f"frame_{k:03d}.png")
            xs.append(px)
    else:
        # 固定变换（默认）：整段共用一个裁剪框 + 一个缩放比例 + 一个粘贴位置。
        # 帧间位置零变化，原始动作的连续性 100% 保留，不会自己制造抖动。
        ux0 = min(b[0] for b in boxes); uy0 = min(b[1] for b in boxes)
        ux1 = max(b[2] for b in boxes); uy1 = max(b[3] for b in boxes)
        side = max(ux1 - ux0, uy1 - uy0)
        cx = (ux0 + ux1) / 2.0
        left = int(round(cx - side / 2.0))
        top = uy1 - side                      # 以并集底边为脚底基线
        scale = args.height / side
        size = max(1, round(side * scale))
        px = round(ANCHOR_X - size / 2.0)
        # 整段共用一个粘贴 y。
        # level_feet 曾经按"每帧自己的脚底"算 fy 再取整，脚底在 900/901 之间抖动时
        # 就会得到 235/236 两个值，等于凭空给一组静止的脚加了 1px 上下跳。
        # 正确语义是「把整段的脚底基线钉到锚点」，所以这里只算一次。
        if args.level_feet:
            base_bottom = max(b[3] for b in boxes)
            py = ANCHOR_Y - round((base_bottom - top) * scale)
        else:
            py = ANCHOR_Y - size
        py = max(0, min(CANVAS - size, py))
        for k, im in enumerate(imgs):
            subj = im.crop((left, top, left + side, top + side)).resize((size, size), Image.LANCZOS)
            canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
            canvas.paste(subj, (px, py), subj)
            canvas.save(out / f"frame_{k:03d}.png")
            xs.append(px)

    dur = len(frames) / args.fps if args.fps else None
    tip = f" @ {args.fps:g}fps = {dur:.2f}s" if dur else ""
    print(f"[rebuild] {args.video} [{args.start}..{args.end}] -> {out}")
    print(f"[rebuild] {len(frames)} 帧{tip}  scale={scale:.4f} 站立高={args.height}px align={args.align}")
    print(f"[rebuild] 粘贴x {min(xs)}~{max(xs)}（跨度 {max(xs)-min(xs)}px，越小越稳）")

    # 洞自检：透明孤岛 = 角色身上被误抠掉的白色部位（肚子/脸颊/耳内）。
    # 透明窗口叠在桌面上时，这些洞会透出后面的桌面文字，表现为"角色身上有白底"。
    hole_max = 0
    for f in sorted(out.glob("frame_*.png")):
        hole_max = max(hole_max, count_holes(np.array(Image.open(f))[:, :, 3]))
    flag = "OK" if hole_max == 0 else "⚠ 有洞，会透出桌面"
    print(f"[rebuild] 洞自检 holes_max={hole_max} {flag}")

    # 段内身形突变告警：母版开头的"入镜/落定"段会让角色先变大再缩回，
    # 混进循环就会每次回跳弹一下。这里只提醒，不自动裁 —— 裁哪里得人判断。
    hs = [b[3] - b[1] for b in boxes]
    spread = max(hs) - min(hs)
    if spread > 0.03 * (sum(hs) / len(hs)):
        k_max = hs.index(max(hs)) + args.start
        print(f"[rebuild] ⚠ 段内身高极差 {spread}px（第 {k_max} 帧最高）——"
              f"疑似混入母版的入镜过渡段，循环回跳会弹。先跑 tools/find_loop.py 选闭合段。")


if __name__ == "__main__":
    main()
