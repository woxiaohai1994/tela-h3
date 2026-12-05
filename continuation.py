"""Generate a native-length segment and splice it at its original speed."""
import json
import os
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

import prompt_format
import tela_runner as tr

FPS = 24
MAX_RENDER_FRAMES = 600
RENDER_STOPS = tuple(n for n in range(5, MAX_RENDER_FRAMES + 1) if tr.snap_frames(n) == n)


@dataclass(frozen=True)
class Clip:
    frames: int
    width: int
    height: int
    audio: bool


def _tool(name, *args, timeout=30):
    executable = tr.TELA_EXE.parent / (name + ".exe") if os.name == "nt" else name
    result = subprocess.run([str(executable), "-v", "error", *map(str, args)],
                            capture_output=True, text=True, encoding="utf-8", errors="replace",
                            timeout=timeout, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if result.returncode:
        raise ValueError(result.stderr.strip() or f"{name} 处理失败")
    return result.stdout


def inspect(path):
    streams = json.loads(_tool("ffprobe", "-show_streams", "-of", "json", path))["streams"]
    video = next((s for s in streams if s["codec_type"] == "video"), {})
    if video.get("avg_frame_rate") != "24/1" or not video.get("nb_frames", "").isdigit():
        raise ValueError("无法读取作品的 24 帧/秒时间轴")
    return Clip(int(video["nb_frames"]), video["width"], video["height"],
                any(s["codec_type"] == "audio" for s in streams))


def plan(source, total, reference, split=None, resume=None, overlap=0):
    """Return joined and rendered segment lengths. Edge overlap replaces source frames."""
    if resume is None:
        resume = split
    if not 1 <= reference <= source:
        raise ValueError("参考范围为 1 帧到原片全长")
    if split is None and resume is not None:
        raise ValueError("只有中间插入或替换可以选择结束帧")
    if split is not None and (reference != 1 or not 0 < split <= resume < source):
        raise ValueError("请选择按先后顺序排列的两个不同衔接帧")
    if overlap < 0 or overlap >= source or (overlap and (split is not None or reference != 1)):
        raise ValueError("重叠范围无效，片头或片尾至少要保留一帧作为衔接帧")
    removed = resume - split if split is not None else overlap
    if split is None and total <= source:
        raise ValueError("重叠过长，请至少留出一帧新增画面")
    added = total - source + removed
    if added < 1:
        raise ValueError("新生成的片段至少需要 1 帧")
    anchors = 2 if split is not None else int(reference == 1)
    render = added + anchors
    if render not in RENDER_STOPS:
        raise ValueError("生成帧数不符合原生档位，请重新选择生成时长")
    return added, render


def render(source, expected_frames, total, reference, direction, story, on_line,
           split=None, resume=None, overlap=0, **options):
    clip = inspect(source)
    if clip.frames != expected_frames:
        raise ValueError("原片时长已变化，请重新选择成片总时长")
    if resume is None:
        resume = split
    added, render_frames = plan(clip.frames, total, reference, split, resume, overlap)
    prepend = direction == "before"
    middle = split is not None
    anchor = reference == 1
    mode = "fl2va" if anchor else "ref2va"
    part = "开头" if prepend else "结尾"
    default_action = ("同一镜头中自然铺垫动作，最后衔接指定尾帧。" if prepend
                      else "从指定首帧自然延续同一镜头，动作已经结束时保持结束后的状态。")
    action = story.strip() or default_action
    seam = "补拍段自然过渡到指定尾帧的画面和动作状态" if prepend else "从指定首帧的画面和动作状态接起"
    if middle:
        seam = "从切点前的画面接起，新增段结尾自然过渡到切点后的画面"
        action = story.strip() or "自然补足两个画面之间的动作和运镜，动作连续。"
    summary = (f"在 <Video 1> 的{part}{'之前补拍' if prepend else '之后续拍'}同一个镜头。"
               if not anchor else f"{seam}。")
    prompt = prompt_format.compile_prompt(
        f"【概述】{'[video continuation] ' if not anchor else ''}{summary}\n"
        f"【画面】{seam}。保持接缝处的主体、环境、光线和构图。{action}",
        mode, [] if anchor else ["video"])
    with tempfile.TemporaryDirectory(prefix="continuation-", dir=tr.OUTPUT_DIR) as directory:
        scratch = Path(directory)
        reference_file = scratch / ("guide.png" if anchor else "guide.mp4")
        raw = scratch / "segment.mp4"
        start = 0 if prepend else clip.frames - reference
        if anchor:
            start = split - 1 if middle else (overlap if prepend else clip.frames - 1 - overlap)
            _extract_frame(source, start, reference_file)
            if middle:
                closing_frame = scratch / "end.png"
                _extract_frame(source, resume, closing_frame)
        else:
            _extract_context(source, clip, start, reference, prepend, reference_file)
        settings = dict(options, on_progress=on_line, size=(clip.width, clip.height),
                        frames=render_frames, audio="generate" if clip.audio else "none",
                        out_path=str(raw))
        if anchor:
            key = "last_frame" if prepend else "first_frame"
            keyframes = {key: str(reference_file)}
            if middle:
                keyframes["last_frame"] = str(closing_frame)
            result = tr.run_fl2va_keyframes(prompt, **keyframes, **settings)
        else:
            result = tr.run_ref2va(prompt, [str(reference_file)], **settings)
        if not result.ok or options["cancel_flag"].is_set():
            return result
        on_line("正在拼接续拍成片")
        new_clip = inspect(raw)
        if new_clip.frames != render_frames:
            raise ValueError(f"生成结果为 {new_clip.frames} 帧，与所选 {render_frames} 帧不符，已停止拼接")
        # Only strip the shared endpoints. All other generated frames survive.
        cut_start = int(anchor and not prepend)
        cut_end = cut_start + added
        staged = scratch / "joined.mp4"
        _join(source, clip, raw, new_clip, cut_start, cut_end, prepend, split, staged, resume, overlap)
        if inspect(staged).frames != total:
            raise ValueError("拼接结果与所选总时长不一致")
        if options["cancel_flag"].is_set():
            return tr.RenderResult(ok=False, error="已取消")
        target = tr._new_out_path(".mp4", "continuation")
        staged.replace(target)
        result.out_path = str(target)
        return result


def _extract_frame(source, index, output):
    _tool("ffmpeg", "-i", source, "-vf", f"select=eq(n\\,{index})",
          "-frames:v", 1, output, timeout=300)


def _extract_context(source, clip, start, count, prepend, output):
    # Tela needs at least five frames for a video guide. Repeat the far edge
    # so all selected real frames still reach the generation boundary.
    padding = max(0, 5 - count)
    edge = "stop" if prepend else "start"
    video = f"trim=start_frame={start}:end_frame={start+count},setpts=PTS-STARTPTS"
    if padding:
        video += f",fps={FPS},tpad={edge}_mode=clone:{edge}={padding},setpts=N/({FPS}*TB)"
    args = ["-i", source, "-map", "0:v:0", "-vf", video, "-r", FPS, "-c:v", "libx264", "-crf", 16]
    if clip.audio:
        audio = f"atrim=start={start/FPS:.9f}:end={(start+count)/FPS:.9f},asetpts=PTS-STARTPTS"
        if padding:
            audio += (f",apad=pad_dur={padding/FPS:.9f}" if prepend else
                      f",adelay={round(padding/FPS*1000)}:all=1")
        args += ["-map", "0:a:0", "-af", audio, "-c:a", "aac"]
    _tool("ffmpeg", *args, output, timeout=300)
    if inspect(output).frames != count + padding:
        raise ValueError("参考片段的实际帧数与选择不一致")


def _join(source, clip, raw, new_clip, start, end, prepend, split, target, resume=None, overlap=0):
    added = (1, start, end)
    original = (0, overlap, clip.frames) if prepend else (0, 0, clip.frames - overlap)
    if split is not None:
        pieces = [(0, 0, split), added, (0, split if resume is None else resume, clip.frames)]
    else:
        pieces = [added, original] if prepend else [original, added]
    assemble(source, clip, raw, new_clip, pieces, pieces if clip.audio else [], target)


def assemble(source, clip, raw, new_clip, pieces, sound, target):
    """Splice independent picture and sound ranges. None denotes silence."""
    pieces = [x for x in pieces if x[2] > x[1]]
    sound = [x for x in sound if x[2] > x[1]]
    filters, video_inputs, audio_inputs = [], [], []
    for i, (stream, begin, stop) in enumerate(pieces):
        count = stop - begin
        filters.append(f"[{stream}:v]trim=start_frame={begin}:end_frame={stop},"
                       f"scale={clip.width}:{clip.height},setsar=1,setpts=PTS-STARTPTS[v{i}]")
        video_inputs.append(f"[v{i}]")
    for i, (stream, begin, stop) in enumerate(sound):
        if stream is None or not (new_clip if stream else clip).audio:
            audio = "anullsrc=r=48000:cl=stereo"
        else:
            audio = (f"[{stream}:a]atrim=start={begin/FPS:.9f}:end={stop/FPS:.9f},"
                     "asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,apad")
        samples = (stop - begin) * (48000 // FPS)
        filters.append(f"{audio},atrim=end_sample={samples},asetpts=N/SR/TB[a{i}]")
        audio_inputs.append(f"[a{i}]")
    # A one-frame prefix has no measurable frame interval in concat. Rebuild
    # timestamps from frame indices so that it cannot shift the following cut.
    filters.append(f"{''.join(video_inputs)}concat=n={len(pieces)}:v=1:a=0,setpts=N/({FPS}*TB)[v]")
    if sound:
        filters.append(f"{''.join(audio_inputs)}concat=n={len(sound)}:v=0:a=1[a]")
    args = ["-i", source, "-i", raw, "-filter_complex", ";".join(filters), "-map", "[v]"]
    if sound:
        args += ["-map", "[a]", "-c:a", "aac", "-b:a", "160k"]
    _tool("ffmpeg", *args, "-r", FPS, "-c:v", "libx264", "-crf", 17,
          "-pix_fmt", "yuv420p", "-movflags", "+faststart", target, timeout=600)
