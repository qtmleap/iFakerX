#!/usr/bin/env python3
"""Render the iFakerX promo video from genuine raw footage.

Usage:
  render-promo-video.py --raw raw.mov --timeline timeline.json \
      --output out.mp4 --icon icon.png [--font FONT.ttc]

timeline.json: {"crop": [x, y, width, height],
                "clips": [{"start": <s>, "duration": <s>}, ...]}
Clips must total exactly 12 s, be in raw order, and not overlap.

Japanese text is rasterised with Pillow into lossless exact WebP overlays
(ffmpeg here lacks drawtext), stored in <output stem>.assets/ with a manifest.
A recipe JSON (<output stem>.recipe.json) is kept beside the MP4.
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1080, 1920, 30
REGION = (60, 300, 960, 1500)
LAYOUTS = {
    'social': {'size': (W, H), 'region': REGION, 'captionHeight': 300, 'footerHeight': 120},
    'iphone-full': {'size': (1206, 2622), 'region': (0, 300, 1206, 2222), 'captionHeight': 300, 'footerHeight': 100},
}
FOOTAGE_SECONDS, TOTAL_SECONDS = 12, 15
BG = (10, 13, 20)
THREADS = "4"
CAPTIONS = [
    (0, 3, "そのサイト、\n本名まで必要？"),
    (3, 9, "必要のない個人情報を、\n渡さないために。"),
    (9, 12, "ダミー情報の入力を\nSafariで。"),
]
WORDMARK = "iFakerX"
DISCLAIMER = "撮影用デモ・自動送信なし"
FONT_CANDIDATES = [
    "/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/Library/Fonts/Arial Unicode.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
]


class RenderError(Exception):
    pass


def run(cmd, **kw):
    """Run an external tool by argument list (never through a shell)."""
    try:
        return subprocess.run([str(c) for c in cmd], check=True, text=True,
                              capture_output=True, **kw).stdout
    except FileNotFoundError:
        raise RenderError(f"tool not found: {cmd[0]}")
    except subprocess.CalledProcessError as e:
        raise RenderError(f"{cmd[0]} failed ({e.returncode}):\n{(e.stderr or '')[-2000:]}")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and abs(v) != float("inf")


def probe_raw(raw):
    out = run(["ffprobe", "-v", "error", "-select_streams", "v:0",
               "-show_entries", "stream=width,height:format=duration",
               "-of", "json", raw])
    info = json.loads(out)
    try:
        stream = info["streams"][0]
        return int(stream["width"]), int(stream["height"]), float(info["format"]["duration"])
    except (KeyError, IndexError, ValueError):
        raise RenderError("ffprobe could not read video stream/duration from raw input")


def load_timeline(path, vw, vh, duration):
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise RenderError(f"timeline unreadable: {e}")
    if not isinstance(data, dict) or set(data) != {"crop", "clips"}:
        raise RenderError("timeline must be an object with exactly keys: crop, clips")
    crop, clips = data["crop"], data["clips"]
    if (not isinstance(crop, list) or len(crop) != 4
            or not all(isinstance(v, int) and not isinstance(v, bool) for v in crop)):
        raise RenderError("crop must be [x, y, width, height] integers")
    x, y, w, h = crop
    if x < 0 or y < 0 or w <= 0 or h <= 0 or x + w > vw or y + h > vh:
        raise RenderError(f"crop {crop} outside raw frame {vw}x{vh}")
    if not isinstance(clips, list) or not clips:
        raise RenderError("clips must be a non-empty list")
    prev_end, total = 0.0, 0.0
    for i, c in enumerate(clips):
        if not isinstance(c, dict) or set(c) != {"start", "duration"}:
            raise RenderError(f"clip {i}: must have exactly keys start, duration")
        s, d = c["start"], c["duration"]
        if not is_num(s) or not is_num(d) or s < 0 or d <= 0:
            raise RenderError(f"clip {i}: invalid start/duration")
        if s < prev_end - 1e-9:
            raise RenderError(f"clip {i}: overlaps previous clip or is out of raw order")
        if s + d > duration + 1e-6:
            raise RenderError(f"clip {i}: ends at {s + d:.3f}s beyond raw duration {duration:.3f}s")
        prev_end, total = s + d, total + d
    if abs(total - FOOTAGE_SECONDS) > 1e-6:
        raise RenderError(f"clips total {total:.6f}s, must be exactly {FOOTAGE_SECONDS}s")
    return crop, clips


def find_font(explicit):
    for cand in ([explicit] if explicit else FONT_CANDIDATES):
        if cand and Path(cand).is_file():
            return str(cand)
    raise RenderError("no Japanese font found; pass --font")


def fit_font(font_path, lines, max_size, min_size, max_width):
    for size in range(max_size, min_size - 1, -2):
        font = ImageFont.truetype(font_path, size)
        if max(font.getlength(line) for line in lines) <= max_width:
            return font, size
    raise RenderError(f"text {lines!r} does not fit width {max_width} at {min_size}px")


def draw_lines(draw, font, lines, cx, top, fill, spacing=1.3):
    y = top
    for line in lines:
        draw.text((cx, y), line, font=font, fill=fill, anchor="ma")
        y += int(font.size * spacing)
    return y


def save_webp(img, path, icc):
    kw = {"lossless": True, "exact": True, "quality": 100, "method": 6}
    if icc:
        kw["icc_profile"] = icc
    img.save(path, "WEBP", **kw)
    with Image.open(path) as back:
        if back.convert('RGBA').tobytes() != img.tobytes() or back.size != img.size:
            raise RenderError(f"WebP roundtrip not pixel-identical: {path}")
        if icc and back.info.get("icc_profile") != icc:
            raise RenderError(f"WebP ICC profile not preserved: {path}")


def build_assets(adir, font_path, icon_path, layout=None):
    layout = layout or LAYOUTS['social']
    width, height = layout['size']
    caption_height, footer_height = layout['captionHeight'], layout['footerHeight']
    """Create overlay WebPs; returns ({name: (path, x, y)}, manifest list)."""
    adir.mkdir(parents=True, exist_ok=True)
    manifest, assets = [], {}

    def emit(name, img, pos, icc=None, scale=None):
        p = adir / f"{name}.webp"
        save_webp(img, p, icc)
        manifest.append({"file": p.name, "sha256": sha256(p), "width": img.width,
                         "height": img.height, "x": pos[0], "y": pos[1],
                         "scale": scale, "retinaScale": 1, "icc_preserved": bool(icc),
                         "sourceRGBA_SHA256": hashlib.sha256(img.tobytes()).hexdigest(),
                         "iccSHA256": hashlib.sha256(icc or b'').hexdigest(),
                         "sourceRGBABytes": len(img.tobytes()), "outputBytes": p.stat().st_size,
                         "identicalRGBA": True, "tool": f'Pillow {Image.__version__} lossless=True exact=True'})
        assets[name] = (p, *pos)

    clear = (0, 0, 0, 0)
    white, dim = (255, 255, 255, 255), (170, 178, 195, 255)
    for i, (_, _, text) in enumerate(CAPTIONS):
        lines = text.split("\n")
        font, size = fit_font(font_path, lines, round(64 * width / W), 48, width - 120)
        img = Image.new("RGBA", (width, caption_height), clear)
        block = int(size * 1.3) * len(lines)
        draw_lines(ImageDraw.Draw(img), font, lines, width // 2, max(10, (caption_height - block) // 2), white)
        emit(f"caption{i}", img, (0, 0))

    footer = Image.new("RGBA", (width, footer_height), clear)
    fd = ImageDraw.Draw(footer)
    small = ImageFont.truetype(font_path, round(30 * width / W))
    fd.text((60, footer_height // 2), DISCLAIMER, font=small, fill=dim, anchor="lm")
    fd.text((width - 60, footer_height // 2), WORDMARK, font=small, fill=dim, anchor="rm")
    emit("footer", footer, (0, height - footer_height))

    with Image.open(icon_path) as icon:
        icc = icon.info.get("icc_profile")
        icon = icon.convert("RGBA")
        side = round(360 * width / W)
        scaled = icon.resize((side, side), Image.LANCZOS)
        scale = side / icon.width
    end = Image.new("RGBA", (width, height), BG + (255,))
    end.alpha_composite(scaled, ((width - side) // 2, round(420 * height / H)))
    ed = ImageDraw.Draw(end)
    big, _ = fit_font(font_path, [WORDMARK], round(120 * width / W), 48, width - 120)
    ed.text((width // 2, round(900 * height / H)), WORDMARK, font=big, fill=white, anchor="mt")
    cta, _ = fit_font(font_path, ["App Storeでチェック"], round(64 * width / W), 48, width - 120)
    ed.text((width // 2, round(1100 * height / H)), "App Storeでチェック", font=cta, fill=white, anchor="mt")
    emit("endcard", end, (0, 0), icc=icc, scale=round(scale, 6))
    return assets, manifest


def build_command(raw, tmp_out, crop, clips, assets, layout=None):
    layout = layout or LAYOUTS['social']
    width, height = layout['size']
    n = len(clips)
    x, y, w, h = crop
    rx, ry, rw, rh = layout['region']
    bg = "0x%02X%02X%02X" % BG
    parts = [f"[0:v]fps={FPS}:round=near,split={n}" + "".join(f"[s{i}]" for i in range(n))]
    for i, c in enumerate(clips):
        s, d = c["start"], c["duration"]
        parts.append(f"[s{i}]trim=start={s!r}:duration={d!r},setpts=PTS-STARTPTS,"
                     f"fps={FPS}:round=near[c{i}]")
    parts.append("".join(f"[c{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0,"
                 f"crop={w}:{h}:{x}:{y},"
                 "colorspace=space=bt709:primaries=bt709:trc=iec61966-2-1:range=tv:fast=0,format=rgb24,"
                 f"scale={rw}:{rh}:force_original_aspect_ratio=decrease:flags=lanczos,"
                 f"pad={rw}:{rh}:(ow-iw)/2:(oh-ih)/2:color={bg},setsar=1,"
                 f"trim=duration={FOOTAGE_SECONDS},setpts=PTS-STARTPTS[foot]")
    parts.append(f"color=c={bg}:s={width}x{height}:r={FPS}:d={TOTAL_SECONDS},format=rgba[bg0]")
    parts.append(f"[bg0][foot]overlay={rx}:{ry}:format=rgb:eof_action=pass:"
                 f"enable='lt(t,{FOOTAGE_SECONDS})'[v0]")
    inputs = ["-i", raw]
    names = [f"caption{i}" for i in range(len(CAPTIONS))] + ["footer", "endcard"]
    windows = [(a, b) for a, b, _ in CAPTIONS] + [(0, FOOTAGE_SECONDS),
                                                    (FOOTAGE_SECONDS, TOTAL_SECONDS)]
    last = "v0"
    for k, (name, (a, b)) in enumerate(zip(names, windows)):
        path, ox, oy = assets[name]
        inputs += ["-loop", "1", "-framerate", str(FPS), "-t", str(TOTAL_SECONDS), "-i", str(path)]
        out = f"v{k + 1}"
        parts.append(f"[{last}][{k + 1}:v]overlay={ox}:{oy}:format=rgb:"
                     f"enable='gte(t,{a})*lt(t,{b})'[{out}]")
        last = out
    parts.append(f"[{last}]scale=out_color_matrix=bt709:out_range=tv,format=yuv444p,"
                 "colorspace=all=bt709:ispace=bt709:iprimaries=bt709:itrc=iec61966-2-1:irange=tv:range=tv,"
                 "format=yuv420p,setsar=1[vout]")
    return (["ffmpeg", "-hide_banner", "-nostdin", "-y", "-threads", THREADS,
             "-filter_threads", THREADS, "-filter_complex_threads", THREADS] + inputs +
            ["-filter_complex", ";".join(parts), "-map", "[vout]", "-an",
             "-r", str(FPS), "-frames:v", str(FPS * TOTAL_SECONDS),
             "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "slow", "-crf", "16",
             "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
             "-x264-params", f"threads={THREADS}", "-movflags", "+faststart",
             "-f", "mp4", tmp_out])


def verify_output(path, layout=None):
    layout = layout or LAYOUTS['social']
    out = run(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
               "-show_entries", "stream=codec_name,pix_fmt,width,height,nb_read_frames,color_space,color_primaries,color_transfer,color_range:format=duration",
               "-of", "json", path])
    info = json.loads(out)
    s, dur = info["streams"][0], float(info["format"]["duration"])
    ok = (s["codec_name"] == "h264" and s["pix_fmt"] == "yuv420p" and
          (int(s["width"]), int(s["height"])) == layout['size'] and
          int(s["nb_read_frames"]) == FPS * TOTAL_SECONDS and abs(dur - TOTAL_SECONDS) < 0.05 and
          s.get("color_space") == 'bt709' and s.get("color_primaries") == 'bt709' and
          s.get("color_transfer") == 'bt709' and s.get("color_range") == 'tv')
    if not ok:
        raise RenderError(f"output verification failed: {info}")
    return info


def tool_version(tool):
    return run([tool, "-version"]).splitlines()[0]


def main(argv=None):
    ap = argparse.ArgumentParser(description="Render iFakerX promo video (Pillow + ffmpeg).")
    ap.add_argument("--raw", required=True, type=Path, help="raw simulator recording (.mov)")
    ap.add_argument("--timeline", required=True, type=Path, help="timeline JSON")
    ap.add_argument("--output", required=True, type=Path, help="output .mp4")
    ap.add_argument("--icon", required=True, type=Path, help="existing app icon (read only)")
    ap.add_argument("--font", type=Path, help="Japanese font (default: Hiragino)")
    ap.add_argument("--layout", choices=LAYOUTS, default='social')
    a = ap.parse_args(argv)

    try:
        for label, p in (("raw", a.raw), ("timeline", a.timeline), ("icon", a.icon)):
            if not p.is_file():
                raise RenderError(f"missing {label} input: {p}")
        if a.output.suffix.lower() != ".mp4":
            raise RenderError("output must end in .mp4")
        if not a.output.parent.is_dir():
            raise RenderError(f"output directory missing: {a.output.parent}")
        if a.output.resolve() in {a.raw.resolve(), a.timeline.resolve(), a.icon.resolve()}:
            raise RenderError("output would overwrite an input")
        font = find_font(a.font)
        versions = {"ffmpeg": tool_version("ffmpeg"), "ffprobe": tool_version("ffprobe"),
                    "python": sys.version.split()[0], "pillow": Image.__version__}
        vw, vh, duration = probe_raw(a.raw)
        crop, clips = load_timeline(a.timeline, vw, vh, duration)
        layout = LAYOUTS[a.layout]
        if a.layout == 'iphone-full' and ((vw, vh) != layout['size'] or crop != [0, 0, vw, vh]):
            raise RenderError('iphone-full requires the complete 1206x2622 native frame')
        icon_hash = sha256(a.icon)

        adir = a.output.with_suffix(".assets")
        assets, manifest = build_assets(adir, font, a.icon, layout)
        if sha256(a.icon) != icon_hash:
            raise RenderError("icon changed during render")
        (adir / "manifest.json").write_text(
            json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        tmp_out = str(a.output.with_name(a.output.name + ".partial.mp4"))
        cmd = build_command(str(a.raw), tmp_out, crop, clips, assets, layout)
        try:
            run(cmd)
            verify_output(tmp_out, layout)
            os.replace(tmp_out, a.output)
        finally:
            if os.path.exists(tmp_out):
                os.unlink(tmp_out)
        cmd[cmd.index(tmp_out)] = str(a.output)

        recipe = {
            "layout": a.layout, "canvas": layout,
            "ffmpeg_command": cmd,
            "timeline": {"crop": crop, "clips": clips},
            "font": font,
            "inputs": {"raw": {"path": str(a.raw), "sha256": sha256(a.raw)},
                       "timeline": {"path": str(a.timeline), "sha256": sha256(a.timeline)},
                       "icon": {"path": str(a.icon), "sha256": icon_hash}},
            "assets": manifest,
            "output": {"path": str(a.output), "sha256": sha256(a.output)},
            "tools": versions,
        }
        recipe_path = a.output.with_suffix(".recipe.json")
        recipe_path.write_text(json.dumps(recipe, indent=2, ensure_ascii=False) + "\n",
                               encoding="utf-8")
        print(f"wrote {a.output}\nrecipe {recipe_path}\nassets {adir}")
        return 0
    except RenderError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
