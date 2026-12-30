"""
哞哞桌宠一键「图生视频 -> 高帧率透明循环 WebP」自动化生产管线。

功能亮点：
1. 自动调用本机 ffmpeg 按指定帧率（默认 20fps）拆帧，支持截取时间段（--start / --duration）
2. 支持两种去背模式：
   - white（默认）：纯白棚拍无影背景，采用四边连通域 BFS（绝不误抠奶白皮毛）+ 去白晕抗锯齿
   - green：纯绿幕背景（Chroma Key + 去绿溢色 Despill）
3. 全序列统一稳像包围盒 + 统一脚底基准线（绝不左右抖动或上下跳帧）
4. 支持 --boomerang（往返乒乓无缝循环，解决非首尾同帧视频的跳接问题）
5. 自动压制轻巧高清 320x320 透明循环 Animated WebP 到 assets/animations/<state>.webp，并生成暗底 6 帧验收条。

用法示例：
  python tools/video-to-pet-webp.py --input idle.mp4 --state idle
  python tools/video-to-pet-webp.py --input wave.mp4 --state wave --fps 20 --boomerang
  python tools/video-to-pet-webp.py --input sleep.mp4 --state sleeping --bg green --mode sleep
"""

import argparse
import collections
import glob
import math
import os
import shutil
import subprocess
import tempfile
from PIL import Image, ImageDraw, ImageFilter


def find_ffmpeg() -> str:
    found = shutil.which("ffmpeg")
    if found:
        return found
    candidates = glob.glob(
        os.path.join(
            os.environ.get("LOCALAPPDATA", ""),
            "Microsoft",
            "WinGet",
            "Packages",
            "*FFmpeg*",
            "*",
            "bin",
            "ffmpeg.exe",
        )
    )
    if candidates:
        return candidates[0]
    raise RuntimeError("未找到 ffmpeg，请先安装 ffmpeg 并加入 PATH。")


def remove_white_bg_frame(img_rgb: Image.Image, thresh: float = 22.0, soft: float = 28.0) -> Image.Image:
    """四边连通域去纯白背景 + 边缘柔化去白晕（严格保护奶白色角色内部不被抠穿）。"""
    img = img_rgb.convert("RGBA")
    w, h = img.size
    px = img.load()

    def wdist(r: int, g: int, b: int) -> float:
        return math.sqrt((255 - r) ** 2 + (255 - g) ** 2 + (255 - b) ** 2)

    is_bg = bytearray(w * h)
    q = collections.deque()

    def seed(x: int, y: int):
        idx = y * w + x
        if is_bg[idx]:
            return
        r, g, b, _ = px[x, y]
        if wdist(r, g, b) <= thresh:
            is_bg[idx] = 1
            q.append((x, y))

    for x in range(w):
        seed(x, 0)
        seed(x, h - 1)
    for y in range(h):
        seed(0, y)
        seed(w - 1, y)

    while q:
        cx, cy = q.popleft()
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                nidx = ny * w + nx
                if not is_bg[nidx]:
                    r, g, b, _ = px[nx, ny]
                    if wdist(r, g, b) <= thresh:
                        is_bg[nidx] = 1
                        q.append((nx, ny))

    border = []
    for y in range(h):
        row = y * w
        for x in range(w):
            if is_bg[row + x]:
                px[x, y] = (0, 0, 0, 0)
            else:
                if (
                    (x > 0 and is_bg[row + x - 1])
                    or (x + 1 < w and is_bg[row + x + 1])
                    or (y > 0 and is_bg[row - w + x])
                    or (y + 1 < h and is_bg[row + w + x])
                ):
                    border.append((x, y))

    for x, y in border:
        r, g, b, _ = px[x, y]
        d = wdist(r, g, b)
        if d < thresh + soft:
            t = max(0.0, min(1.0, (d - thresh * 0.65) / (soft + 1e-6)))
            alpha = int(round(255 * (t ** 0.85)))
            if alpha <= 10:
                px[x, y] = (0, 0, 0, 0)
            else:
                a = alpha / 255.0
                nr = int(max(0, min(255, round((r - (1.0 - a) * 255.0) / max(a, 0.25)))))
                ng = int(max(0, min(255, round((g - (1.0 - a) * 255.0) / max(a, 0.25)))))
                nb = int(max(0, min(255, round((b - (1.0 - a) * 255.0) / max(a, 0.25)))))
                px[x, y] = (nr, ng, nb, alpha)

    return img


def remove_green_bg_frame(img_rgb: Image.Image) -> Image.Image:
    """绿幕去背 + 去绿溢色（Despill）。"""
    img = img_rgb.convert("RGBA")
    w, h = img.size
    px = img.load()
    for y in range(h):
        for x in range(w):
            r, g, b, _ = px[x, y]
            rb_max = max(r, b)
            greenness = g - rb_max
            if greenness > 42 and g > 95:
                px[x, y] = (0, 0, 0, 0)
            elif greenness > 14 and g > 70:
                a = max(0.0, min(1.0, 1.0 - (greenness - 14) / 28.0))
                # Despill: 限制绿色通道不超过红蓝均值
                ng = min(g, int((r + b) * 0.52))
                px[x, y] = (r, ng, b, int(round(a * 255)))
    return img


def build_qc_strip(frames: list[Image.Image], out_path: str):
    """抽 6 帧拼暗底横向验收条，快速检查抠图边缘与动作连贯度。"""
    n = min(6, len(frames))
    picks = [frames[int(i * (len(frames) - 1) / max(1, n - 1))] for i in range(n)]
    cell = 180
    pad = 12
    strip = Image.new("RGBA", (n * (cell + pad) + pad, cell + pad * 2), (28, 36, 50, 255))
    for i, fr in enumerate(picks):
        thumb = fr.resize((cell, cell), Image.Resampling.LANCZOS)
        strip.alpha_composite(thumb, (pad + i * (cell + pad), pad))
    strip.convert("RGB").save(out_path, "PNG", optimize=True)


def main():
    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    parser = argparse.ArgumentParser(description="将图生视频转为哞哞桌宠透明循环 Animated WebP")
    parser.add_argument("--input", required=True, help="源视频文件路径（.mp4 / .mov / .webm）")
    parser.add_argument("--state", required=True, help="目标状态名，如 idle / wave / thinking / working / sleeping")
    parser.add_argument("--bg", choices=["white", "green"], default="white", help="视频背景类型（默认 white）")
    parser.add_argument("--fps", type=int, default=20, help="目标帧率（默认 20fps）")
    parser.add_argument("--size", type=int, default=320, help="输出边长像素（默认 320x320）")
    parser.add_argument("--start", type=float, default=0.0, help="截取起始秒数")
    parser.add_argument("--duration", type=float, default=0.0, help="截取时长秒数（0 表示整段）")
    parser.add_argument("--thresh", type=float, default=22.0, help="白底色差阈值（默认 22）")
    parser.add_argument("--boomerang", action="store_true", help="开启乒乓往返循环（适合非首尾同帧视频）")
    parser.add_argument("--quality", type=int, default=82, help="WebP 压缩质量（默认 82）")
    parser.add_argument("--out-dir", default=os.path.join(root_dir, "assets", "animations"), help="输出目录")
    parser.add_argument("--mode", choices=["stand", "sleep", "center", "peek"], default="stand", help="基准线对齐方式")
    args = parser.parse_args()

    ffmpeg = find_ffmpeg()
    os.makedirs(args.out_dir, exist_ok=True)
    tmp_dir = tempfile.mkdtemp(prefix="moumou-vid-")

    try:
        # 1. ffmpeg 拆帧（先缩放到最长边 <= 540px 加速抠图且保锐利）
        vf = f"fps={args.fps},scale='min(540,iw)':'min(540,ih)':force_original_aspect_ratio=decrease"
        cmd = [ffmpeg, "-y"]
        if args.start > 0:
            cmd += ["-ss", str(args.start)]
        cmd += ["-i", args.input]
        if args.duration > 0:
            cmd += ["-t", str(args.duration)]
        cmd += ["-vf", vf, os.path.join(tmp_dir, "frame_%04d.png")]
        subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

        frame_paths = sorted(glob.glob(os.path.join(tmp_dir, "frame_*.png")))
        if not frame_paths:
            raise RuntimeError("未能从视频中拆出任何帧，请检查输入视频路径与格式。")

        # 2. 逐帧去背并统计全序列联合稳像包围盒
        cleaned = []
        union_bbox = None
        for fp in frame_paths:
            raw = Image.open(fp).convert("RGB")
            rgba = remove_green_bg_frame(raw) if args.bg == "green" else remove_white_bg_frame(raw, thresh=args.thresh)
            bb = rgba.getbbox()
            if bb:
                if union_bbox is None:
                    union_bbox = list(bb)
                else:
                    union_bbox[0] = min(union_bbox[0], bb[0])
                    union_bbox[1] = min(union_bbox[1], bb[1])
                    union_bbox[2] = max(union_bbox[2], bb[2])
                    union_bbox[3] = max(union_bbox[3], bb[3])
            cleaned.append(rgba)

        if union_bbox is None:
            raise RuntimeError("所有帧去背后均为空白，请调低 --thresh 或检查 --bg 参数。")

        # 3. 按全序列统一包围盒裁切并对齐到 size x size（零抖动）
        ux0, uy0, ux1, uy1 = union_bbox
        uw, uh = ux1 - ux0, uy1 - uy0
        target = args.size
        pad_ratio = 0.86 if args.mode != "sleep" else 0.88
        scale = min((target * pad_ratio) / uw, (target * pad_ratio) / uh)
        nw, nh = max(1, round(uw * scale)), max(1, round(uh * scale))
        ox = 0 if args.mode == "peek" else (target - nw) // 2
        if args.mode == "stand":
            oy = int(target * 0.95) - nh
        elif args.mode == "sleep":
            oy = int(target * 0.93) - nh
        else:
            oy = (target - nh) // 2

        final_frames = []
        for fr in cleaned:
            cropped = fr.crop((ux0, uy0, ux1, uy1)).resize((nw, nh), Image.Resampling.LANCZOS)
            canvas = Image.new("RGBA", (target, target), (0, 0, 0, 0))
            canvas.paste(cropped, (ox, oy), cropped)
            final_frames.append(canvas)

        if args.boomerang and len(final_frames) > 2:
            final_frames = final_frames + list(reversed(final_frames[1:-1]))

        # 4. 压制透明循环 Animated WebP
        out_webp = os.path.join(args.out_dir, f"{args.state}.webp")
        duration_ms = max(20, round(1000 / args.fps))
        final_frames[0].save(
            out_webp,
            format="WEBP",
            save_all=True,
            append_images=final_frames[1:],
            duration=duration_ms,
            loop=0,
            lossless=False,
            quality=args.quality,
            method=4,
            background=(0, 0, 0, 0),
        )

        qc_path = os.path.join(root_dir, "design", f"qc-anim-{args.state}.png")
        os.makedirs(os.path.dirname(qc_path), exist_ok=True)
        build_qc_strip(final_frames, qc_path)

        print(
            f"OK: {out_webp} | frames={len(final_frames)} | fps={args.fps} | "
            f"size={target}x{target} | bytes={os.path.getsize(out_webp)} | qc={qc_path}"
        )
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
