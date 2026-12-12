"""Native timestamp edits. Adapted from ai-image-system 00c578c1,
services/canvas-video-edit.js. See ui/port/LICENSE. Legacy plans stay in video_edit.
"""

import hashlib
import json
import re
import tempfile
from pathlib import Path

import continuation as c
import prompt_format
import tela_runner as tr
import video_edit as legacy


def version(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def probe(path):
    data = json.loads(
        c._tool(
            "ffprobe",
            "-show_entries",
            "stream=codec_type,width,height,duration:stream_side_data=rotation:stream_disposition=attached_pic",
            "-of",
            "json",
            path,
            timeout=180,
        )
    )
    streams = data["streams"]
    videos = [s for s in streams if s["codec_type"] == "video"]
    # Sort presentation timestamps, not decode order (B-frames). Reading packet
    # headers avoids decoding the entire video and audio on every dialog open.
    rows = json.loads(
        c._tool(
            "ffprobe",
            "-select_streams",
            "v:0",
            "-show_entries",
            "packet=pts_time,duration_time",
            "-of",
            "json",
            path,
            timeout=180,
        )
    )["packets"]
    if len(videos) != 1 or not rows:
        raise ValueError("需要单视频流且至少有一帧")
    v = videos[0]
    us = lambda x: round(float(x) * 1e6)
    rows.sort(key=lambda r: us(r["pts_time"]))
    pts = [us(r["pts_time"]) for r in rows]
    times = [t - pts[0] for t in pts]
    if any(b <= a for a, b in zip(times, times[1:])):
        raise ValueError("原片时间戳不严格递增")
    tail = rows[-1]
    last = us(tail.get("duration_time", 0))
    duration = us(v.get("duration", 0)) or times[-1] + last
    if duration <= times[-1]:
        raise ValueError("无法确定末帧时长")
    w, h = v["width"], v["height"]
    if any(x.get("rotation", 0) % 180 for x in v.get("side_data_list", [])):
        w, h = h, w
    return dict(
        frames=times,
        duration=duration,
        width=w,
        height=h,
        version=version(path),
        audio=any(s["codec_type"] == "audio" for s in streams),
    )


def plan(index, p, limits=None):
    times = index["frames"] + [index["duration"]]
    n = len(times) - 1
    a, b, d = p["start"], p["end"], p["direction"]
    insert = p.get("insert", False)
    video = p["reference"] == "video"
    hard = p["engine"] == "fl2va"
    if not (0 <= a <= b <= n) or (insert and d != "middle"):
        raise ValueError("剪辑边界无效")
    if d == "before" and a == 0 and (b < n or video):
        guides = [("last_frame", max(0, b - 1))]
        skip = False, b == 0
    elif d == "after" and b == n and (a > 0 or video):
        guides = [("first_frame", min(a, n - 1))]
        skip = a == n, False
    elif d == "middle" and not video and 0 < a <= b < n and (insert or a < b):
        guides = [("first_frame", a - int(insert)), ("last_frame", b)]
        skip = insert, True
    elif d == "replace" and video and a < b:
        guides, skip = [], (False, False)
    else:
        raise ValueError("动作与参考范围不匹配")
    if video:
        limits = limits or {}
        seconds = (times[b] - times[a]) / 1e6
        if (
            hard
            or not seconds
            or seconds < limits.get("min", 0)
            or seconds > (limits.get("max") or float("inf"))
        ):
            raise ValueError("视频参考模式或时长不符合模型要求")
        guides = []
    first, last = skip if hard else (False, False)
    added = p["frames"] - first - last
    if added <= 0:
        raise ValueError("返回片段过短")
    return dict(
        anchors=guides,
        skipFirst=first,
        skipLast=last,
        reference_source=video,
        source_frames=n,
        added=added,
        total_frames=n - b + a + added,
        size=[index["width"], index["height"]],
    )


def prepare(index, p, library, limits=None):
    if p["version"] != index["version"]:
        raise ValueError("原片已变更，请重新打开")
    p.update(plan(index, p, limits))
    p["output_cuts"] = legacy.output_cuts(p)
    items, text = legacy.references(p, library)
    goal = {
        "before": "只生成前置镜头，按正常时间从更早的动作推进，最后一帧对齐参考的衔接画面。不要倒放或向后续拍。",
        "after": "从衔接画面开始，按时间向后继续动作，只输出新镜头。",
        "middle": "从第一张衔接图自然过渡到第二张，首尾分别对齐，只输出中间镜头。",
        "replace": "编辑 <Video 1> 所示片段，保持未指定变化的主体、运动和镜头连续。",
    }[p["direction"]]
    if p["reference_source"] and p["direction"] != "replace":
        goal += " <Video 1> 是被替换的上下文，" + (
            "末镜对齐其结尾。" if p["direction"] == "before" else "起镜对齐其开头。"
        )
    elif p["engine"] == "ref2va" and p["anchors"]:
        goal += (
            "<Picture 1> 为起点，<Picture 2> 为终点。"
            if p["direction"] == "middle"
            else "<Picture 1> 仅参考衔接处。"
        )
    goal += " 保持衔接处的主体外观、位置、光线、视角与运动方向一致。除非另有要求，使用连续镜头。"
    if p.get("locations"):
        if not set(p["locations"]).issubset(p["refs"]):
            raise ValueError("缺少定位图")
        offset = len(p["anchors"])
        images = [x["id"] for x in items if x["kind"] == "image"]
        tags = "、".join(
            f"<Picture {offset+images.index(i)+1}>" for i in p["locations"]
        )
        goal += tags + " 仅用于定位，禁止将标注、箭头或文字绘入成片。"
    kinds = (
        (["video"] if p["reference_source"] else [])
        + ["image"] * len(p["anchors"])
        + [x["kind"] for x in items]
    )
    p["prompt"] = prompt_format.compile_prompt(
        goal + "\n" + text, p["engine"], [] if p["engine"] == "fl2va" else kinds
    )
    if p["engine"] == "fl2va" and p["direction"] in ("before", "after"):
        shots = re.findall(r"\[Shot\s+(\d+)\]", p["prompt"], re.I)
        alignment = (
            f"Use <Picture 1> as the final frame of [Shot {shots[-1] if shots else 1}] "
            f"at {(p['frames']-1)/24:.2f} seconds. Begin earlier and move forward into this exact composition."
            if p["direction"] == "before"
            else "Use <Picture 1> as the opening frame of [Shot 1] at 0.00 seconds. Continue the motion from that image."
        )
        p["prompt"] = alignment + "\n\n" + p["prompt"]
    return items


def audio_filters(a, b, g, end, before):
    # Preserve the edge nearest the join. Work in integer samples.
    sample = lambda t: (t * 48000 + 500000) // 1000000
    a, b, g, end = map(sample, (a, b, g, end))
    keep = min(b - a, g)
    silence = (None, g - keep)
    middle = [silence, (b - keep, b)] if before else [(a, a + keep), silence]
    filters = []
    for lo, hi in [(0, a), *middle, (b, end)]:
        if hi <= (lo or 0):
            continue
        audio = (
            "anullsrc=r=48000:cl=stereo"
            if lo is None
            else "[0:a:0]aresample=48000,aformat=channel_layouts=stereo,apad"
        )
        filters.append(
            f"{audio},atrim=start_sample={lo or 0}:end_sample={hi},asetpts=N/SR/TB[s{len(filters)}]"
        )
    return filters + [
        "".join(f"[s{i}]" for i in range(len(filters)))
        + f"concat=n={len(filters)}:v=0:a=1[a]"
    ]


def assemble(source, index, raw, new, p, target):
    t = index["frames"] + [index["duration"]]
    u = new["frames"] + [new["duration"]]
    i, j = p["start"], p["end"]
    a, b = t[i], t[j]
    first, last = int(p["skipFirst"]), len(u) - 1 - int(p["skipLast"])
    if last <= first:
        raise ValueError("生成结果没有可用帧")
    g = u[last] - u[first]
    w, h = p["size"]
    filters = []
    parts = []
    base = "[0:v]settb=AVTB,setpts=PTS-STARTPTS"
    if a:
        filters.append(base + f",trim=end_pts={a},setsar=1,format=yuv420p[l]")
        parts.append("[l]")
    filters.append(
        f"[1:v]trim=start_frame={first}:end_frame={last},settb=AVTB,setpts=PTS-STARTPTS+{a},"
        f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[m]"
    )
    parts.append("[m]")
    tail = u[last] - u[last - 1]
    if b < t[-1]:
        filters.append(
            base
            + f",trim=start_pts={b},setpts=PTS-{b}+{a+g},setsar=1,format=yuv420p[r]"
        )
        parts.append("[r]")
        tail = t[-1] - t[-2]
    filters.append(
        "".join(parts)
        + (f"interleave=nb_inputs={len(parts)}" if len(parts) > 1 else "null")
        + "[v]"
    )
    audio = []
    if index["audio"]:
        filters.extend(audio_filters(a, b, g, t[-1], p["direction"] == "before"))
        audio = ["-map", "[a]", "-c:a", "aac"]
    c._tool(
        "ffmpeg",
        "-i",
        source,
        "-i",
        raw,
        "-filter_complex",
        ";".join(filters),
        "-map",
        "[v]",
        *audio,
        "-fps_mode",
        "passthrough",
        "-enc_time_base:v",
        "1:1000000",
        "-bsf:v",
        f"setts=duration={tail}",
        "-c:v",
        "libx264",
        "-bf",
        "0",
        "-preset",
        "veryfast",
        "-crf",
        "17",
        "-movflags",
        "+faststart",
        target,
        timeout=1800,
    )
    expected = (
        t[:i]
        + [a + x - u[first] for x in u[first:last]]
        + [x - b + a + g for x in t[j:]]
    )
    out = probe(target)
    if out["frames"] + [out["duration"]] != expected or out["audio"] != index["audio"]:
        raise ValueError("成片时间或音轨校验失败")
    p.update(
        added=last - first,
        total_frames=len(expected) - 1,
        duration_us=expected[-1],
        timing=dict(start=a, end=b, generated=g, source=t[-1], last=t[max(0, j - 1)]),
    )
    p["output_cuts"] = legacy.output_cuts(p)


def render(source, p, library, on_line, cancel):
    if cancel.is_set():
        return tr.RenderResult(ok=False, error="已取消")
    index = probe(source)
    items = prepare(index, p, library)
    with tempfile.TemporaryDirectory(dir=tr.OUTPUT_DIR) as tmp:
        folder = Path(tmp)
        raw, joined = folder / "generated.mp4", folder / "joined.mp4"
        keys = {}
        for role, i in p["anchors"]:
            path = folder / (role + ".png")
            c._tool(
                "ffmpeg",
                "-i",
                source,
                "-vf",
                f"select=eq(n\\,{i})",
                "-frames:v",
                "1",
                path,
                timeout=180,
            )
            keys[role] = str(path)
        kw = {
            k: p[k] for k in ("frames", "seed", "family", "lora", "fidelity", "audio")
        }
        kw.update(
            render_profile=p.get("render_profile"),
            size=tuple(p["size"]),
            out_path=str(raw),
            on_progress=on_line,
            cancel_flag=cancel,
        )
        refs = list(keys.values())
        if p["reference_source"]:
            path = folder / "context.mp4"
            times = index["frames"] + [index["duration"]]
            a, b = times[p["start"]], times[p["end"]]
            c._tool(
                "ffmpeg",
                "-i",
                source,
                "-vf",
                f"trim=start_frame={p['start']}:end_frame={p['end']},setpts=PTS-STARTPTS",
                "-af",
                f"atrim=start={a/1e6}:end={b/1e6},asetpts=PTS-STARTPTS",
                "-fps_mode",
                "passthrough",
                "-enc_time_base:v",
                "1:1000000",
                "-bsf:v",
                f"setts=duration={b-times[p['end']-1]}",
                "-c:v",
                "libx264",
                "-bf",
                "0",
                "-crf",
                "17",
                path,
                timeout=600,
            )
            refs.append(str(path))
        refs.extend(x["path"] for x in items)
        if cancel.is_set():
            return tr.RenderResult(ok=False, error="已取消")
        result = (
            tr.run_fl2va_keyframes(p["prompt"], **keys, **kw)
            if p["engine"] == "fl2va"
            else tr.run_ref2va(p["prompt"], refs, **kw)
        )
        if not result.ok:
            return result
        if cancel.is_set():
            return tr.RenderResult(ok=False, error="已取消")
        on_line("正在按原始时间戳拼接画面和原声")
        assemble(source, index, raw, probe(raw), p, joined)
        if version(source) != p["version"]:
            raise ValueError("原片已变更，请重新打开")
        if cancel.is_set():
            return tr.RenderResult(ok=False, error="已取消")
        target = tr._new_out_path(".mp4", "edit")
        joined.replace(target)
        result.out_path = str(target)
        return result
