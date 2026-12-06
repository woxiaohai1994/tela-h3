"""Non-destructive H3 edits. All frame ranges are zero-based, half-open."""
from pathlib import Path
import re
import tempfile

import continuation as c
import prompt_format
import tela_runner as tr

LABELS = dict(whole="整段编辑", replace="局部编辑", middle="中间插入", before="片头补拍", after="片尾续拍")
TOKENS = dict(image="Picture", video="Video", audio="Audio")


# Conservative working sizes, not model limits. Each pass includes up to
# twelve context frames on either side. Discard that context when joining.
BATCH_STOPS = (90, 175, 345)


def segments(n, budget):
    if budget not in BATCH_STOPS:
        raise ValueError("无效的分段档位")
    width = budget - 24
    count = (n + width - 1) // width
    parts = []
    for i in range(count):
        a, b = i*n//count, (i+1)*n//count
        lo, hi = max(0,a-12), min(n,b+12)
        frames = next(x for x in c.RENDER_STOPS if x >= hi-lo)
        # Use spare native frames for real context where possible.
        lo = max(0,min(n-frames,lo))
        hi = min(n,lo+frames)
        parts.append(dict(start=a,end=b,lo=lo,hi=hi,frames=frames))
    return parts


def plan(n, p):
    a, b, op = p["start"], p["end"], p["direction"]
    if not 0 <= a <= b <= n or not dict(whole=a == 0 and b == n, replace=a < b,
            middle=0 < a == b < n, before=a == 0 and b < n, after=0 < a and b == n)[op]:
        raise ValueError("所选范围与编辑方式不符")
    if p.get("reference_source") is not None and not (op == "replace" and 0 < a < b < n):
        raise ValueError("替换中间需要保留左右两侧的画面")
    hard = p["engine"] == "fl2va"
    if p.get("segment_budget"):
        if op != "whole" or hard or not p["keep_length"]:
            raise ValueError("分段编辑仅支持全能参考整片等长编辑")
        parts = segments(n,p["segment_budget"])
        return dict(frames=max(x["frames"] for x in parts),added=n,total_frames=n,
                    anchors=[],context=[0,n],offset=0,source_frames=n,parts=parts)
    if not hard and b-a > c.MAX_RENDER_FRAMES:
        raise ValueError("参考选区过长，请分割或缩短选区")
    edges = [(key, idx) for key, idx in (("first_frame", a-1), ("last_frame", b)) if 0 <= idx < n]
    anchors = edges
    if not hard and op in ("whole","replace"):
        anchors = [("first_frame",max(0,a-1)),("last_frame",min(n-1,b))]
    elif not hard and op=="before":
        anchors = [("context_frame",0),*edges] if b else [*edges,("context_frame",min(1,n-1))]
    elif not hard and op=="after":
        anchors = [*edges,("context_frame",n-1)] if a<n else [("context_frame",max(0,n-2)),*edges]
    elif not edges and hard:
        anchors = [("first_frame",0),("last_frame",n-1)]
    if not hard and not p["auto_anchor"]:
        anchors = []
    shared = len(edges) if hard else 0
    keep = p["keep_length"]
    frames = p["frames"]
    if keep:
        if op not in ("whole", "replace"):
            raise ValueError("插入和续拍需要选择生成时长")
        frames = next((x for x in c.RENDER_STOPS if x >= b-a+shared), None)
    if frames not in c.RENDER_STOPS:
        raise ValueError("超出原生生成档位，请缩短选区或改用自定义时长")
    if hard and keep and frames-shared != b-a:
        raise ValueError("首尾帧模式需保留两端，请选择原生时长")
    added = b-a if keep else frames-shared
    if op in ("before", "after") and added <= b-a:
        raise ValueError("请缩短重叠或增加生成时长")
    lo, hi = a, b
    if op in ("before", "after", "middle"):
        width = min(n, max(2*c.FPS, b-a))
        lo = max(0, min(n-width, a-(width-(b-a))//2))
        hi = lo+width
    return dict(frames=frames, added=added, total_frames=n-(b-a)+added, anchors=anchors,
                context=[lo, hi], offset=int(hard and a > 0), source_frames=n)


def generated_interval(p):
    """Recover cut locations for old works that did not save a timeline."""
    if p.get("mode") != "continuation":
        return []
    if p.get("edit_version"):
        return p["start"],p["start"]+p["added"]
    if not p.get("total_frames") or not p.get("source_frames"):
        return []
    n, total = p["source_frames"], p["total_frames"]
    overlap = p.get("overlap_frames",0)
    if p.get("split_frame") is not None:
        a = p["split_frame"]
        b = p.get("resume_frame") or a
    elif p.get("direction") == "before":
        a,b = 0,overlap
    else:
        a,b = n-overlap,n
    return a,b+total-n


def output_cuts(p):
    """Keep untouched cuts and shift everything after the rendered interval."""
    n, a, b = p["source_frames"], p["start"], p["end"]
    cuts = p.get("cuts") or [0,n]
    if cuts != sorted(set(cuts)) or cuts[0] != 0 or cuts[-1] != n:
        raise ValueError("时间轴切点无效，请重新打开作品")
    delta = p["total_frames"]-n
    return sorted({0,a,a+p["added"],p["total_frames"],
                   *(x for x in cuts if x<a), *(x+delta for x in cuts if x>b)})


def references(p, library):
    ids = p["refs"]
    if len(set(ids)) != len(ids):
        raise ValueError("请勿重复添加素材")
    by_id = {x["id"]: x for x in library}
    if any(i not in by_id or not Path(by_id[i]["path"]).is_file() for i in ids):
        raise ValueError("参考素材已移除，请重新选择")
    items = [by_id[i] for i in ids]
    hard = p["engine"] == "fl2va"
    if hard and items:
        raise ValueError("添加额外参考素材请切换全能参考")
    counts = dict(video=int(p.get("reference_source") is not False), image=len(p["anchors"]), audio=0)
    tokens = {}
    for item in items:
        k = item["kind"]
        counts[k] += 1
        tokens[item["id"]] = f"<{TOKENS[k]} {counts[k]}>"
    if p.get("parts") and len(p["parts"])>1 and p["auto_anchor"]:
        counts["image"] += 1
    if not hard and not sum(counts.values()):
        raise ValueError("全能参考至少需要一项素材。可启用参考原片、自动衔接，或添加参考素材。")
    if sum(counts.values()) > 12 or counts["image"] > 9 or max(counts["video"], counts["audio"]) > 3:
        raise ValueError("含自动素材最多 12 项，其中图片 9、视频 3、音频 3")
    def expand(match):
        tag = match.group()
        key = p["bindings"].get(tag)
        if key not in tokens:
            raise ValueError(f"{tag} 未关联素材，请重新添加或移除引用")
        return tokens[key]
    text = re.sub(r"@(?:图|视频|音频)\d+", expand, p["original_prompt"])
    return items, text


def instruction(p, text, items):
    op = p["direction"]
    a, b = p["start"], p["end"]
    extra = p["added"]-(b-a)
    task = text or "保持主体、光线和运动连续，动作自然衔接。"
    if p["engine"] == "fl2va":
        return prompt_format.compile_prompt(task, "fl2va", [])
    lo, _ = p["context"]
    roles = {"first_frame":"用于衔接开头的构图与动作", "last_frame":"用于衔接结尾的构图与动作",
             "context_frame":"仅参考原片中的主体和运动，不限制延伸方向的终点"}
    cues = [f"<Picture {i}> {roles[key]}。" for i,(key,_) in enumerate(p["anchors"],1)]
    if op in ("whole", "replace"):
        if p.get("reference_source") is False:
            label = "segment replacement"
            goal = "只生成用于替换的片段，按提示词和参考素材衔接前后的画面。"
        else:
            label = "video editing"
            goal = "The target video is an edited version of <Video 1>. 保留未要求修改的内容和运动。"
        if op == "whole" and extra > 0:
            label += " + video continuation"
            goal += f"在片{'头向前' if p['extend_side']=='before' else '尾向后'}自然延伸 {extra/c.FPS:.3f} 秒。"
        elif extra < 0:
            goal += "在目标时长内完成修改。"
    elif op == "middle":
        label = "keyframe completion"
        goal = f"只生成插入 <Video 1> 第 {a-lo} 帧之后、下一帧之前的新动作，不重复上下文。"
    else:
        label = "video continuation"
        head = op == "before"
        redo = f"重拍 <Video 1> {'开头' if head else '末尾'}的 {b-a} 帧，" if b>a else ""
        goal = redo + f"向{'前' if head else '后'}延伸 {extra/c.FPS:.3f} 秒。按正常时间顺序只输出重拍和新增画面。"
    if p.get("previous_guide"):
        cues = ["<Picture 1> 是上一段已编辑画面，作为本段开头的外观和风格参考。"]
    if p["keep_length"] and p["frames"] > p["added"]:
        goal += f"在前 {p['added']/c.FPS:.3f} 秒内完成编辑和衔接，剩余时间保持结束状态。"
    if items:
        label += " + reference generation"
    kinds = [] if p.get("reference_source") is False else ["video"]
    compiled = prompt_format.compile_prompt(task, "ref2va",
        kinds + ["image"]*len(cues) + [x["kind"] for x in items])
    return compiled.replace("summary:\n", f"summary:\n[{label}] {goal}\n", 1).replace(
        "retention_analysis:\n", "retention_analysis:\n"+" ".join(cues)+"\n", 1)


def tracks(p):
    a, b, n, added, offset = (p[k] for k in ("start","end","source_frames","added","offset"))
    left, right = (0,0,a), (0,b,n)
    video = [left, (1,offset,offset+added), right]
    if p["sound"] == "mute":
        return video, []
    if p["sound"] == "generate":
        return video, video
    count = min(b-a, added)
    pad = (None,0,added-count)
    head = p["direction"] == "before" or (p["direction"] == "whole" and p["extend_side"] == "before" and added > count)
    middle = [pad,(0,b-count,b)] if head else [(0,a,a+count),pad]
    return video, [left,*middle,right]


def render(source, p, library, on_line, cancel, on_part=None):
    clip = c.inspect(source)
    if (clip.frames,clip.width,clip.height) != (p["source_frames"],*p["size"]):
        raise ValueError("原片已变更，请重新编辑")
    p = {**p, **plan(clip.frames,p)}
    if p.get("parts"):
        return render_segments(source,clip,p,library,on_line,cancel,on_part)
    items, text = references(p,library)
    prompt = instruction(p,text,items)
    with tempfile.TemporaryDirectory(dir=tr.OUTPUT_DIR) as tmp:
        folder = Path(tmp)
        raw, staged = folder/"generated.mp4", folder/"joined.mp4"
        keys = {}
        for key, index in p["anchors"]:
            path = folder/(key+".png")
            c._extract_frame(source,index,path)
            keys[key] = str(path)
        kw = {k:p[k] for k in ("frames","seed","family","lora","fidelity","audio")}
        kw.update(size=tuple(p["size"]),out_path=str(raw),on_progress=on_line,cancel_flag=cancel)
        if p["engine"] == "fl2va":
            result = tr.run_fl2va_keyframes(prompt, **keys, **kw)
        else:
            refs = []
            if p.get("reference_source") is not False:
                lo,hi = p["context"]
                guide = source
                if (lo,hi) != (0,clip.frames) or hi-lo < 5:
                    guide = folder/"context.mp4"
                    c._extract_context(source,clip,lo,hi-lo,True,guide)
                refs.append(str(guide))
            refs.extend(keys.values())
            refs.extend(x["path"] for x in items)
            result = tr.run_ref2va(prompt,refs,edit_turbo=True,**kw)
        if not result.ok:
            return result
        if cancel.is_set():
            return tr.RenderResult(ok=False,error="已取消")
        new = c.inspect(raw)
        if new.frames != p["frames"]:
            raise ValueError("模型输出帧数与编辑计划不符")
        on_line("正在拼接画面和声音")
        video, sound = tracks(p)
        if p["sound"] == "generate" and not new.audio:
            raise ValueError("模型未返回请求的声音，请检查模型或切换声音选项")
        if p["sound"] == "preserve" and not clip.audio:
            sound = []
        c.assemble(source,clip,raw,new,video,sound,staged)
        if c.inspect(staged).frames != p["total_frames"]:
            raise ValueError("成片帧数校验失败")
        if cancel.is_set():
            return tr.RenderResult(ok=False,error="已取消")
        target = tr._new_out_path(".mp4","edit")
        staged.replace(target)
        result.out_path = str(target)
        return result


def render_segments(source, clip, p, library, on_line, cancel, on_part):
    """Bound each inference independently. Publish only the complete movie."""
    parts = p["parts"]
    generated_audio = p["sound"] == "generate"
    with tempfile.TemporaryDirectory(dir=tr.OUTPUT_DIR) as tmp:
        folder = Path(tmp)
        manifest = folder/"clips.txt"
        previous = None
        names = []
        for i, part in enumerate(parts):
            if cancel.is_set():
                return tr.RenderResult(ok=False,error="已取消")
            a,b,lo,hi,frames = (part[k] for k in ("start","end","lo","hi","frames"))
            if on_part:
                on_part(i+1)
            label = f"分段 {i+1}/{len(parts)}"
            on_line(f"{label} · 编辑第 {a+1}–{b} 帧")
            guide, raw = folder/f"source{i}.mp4", folder/f"raw{i}.mp4"
            c._extract_context(source,clip,lo,hi-lo,True,guide)
            refs = [str(guide)]
            anchor = previous is not None and p["auto_anchor"]
            if anchor:
                # The previous render covers the start of this context window.
                image = folder/f"seam{i}.png"
                c._extract_frame(previous,lo-parts[i-1]["lo"],image)
                refs.append(str(image))
            job = dict(p,parts=[],context=[lo,hi],start=lo,end=hi,frames=frames,
                       added=hi-lo,anchors=[("first_frame",lo)] if anchor else [],previous_guide=anchor)
            items,text = references(job,library)
            prompt = instruction(job,text,items)
            refs.extend(x["path"] for x in items)
            def progress(line,hud=False):
                on_line(line if hud else f"{label} · {line}",hud)
            result = tr.run_ref2va(prompt,refs,size=tuple(p["size"]),frames=frames,
                out_path=str(raw),on_progress=progress,cancel_flag=cancel,
                **{k:p[k] for k in ("seed","family","lora","fidelity","audio")})
            if not result.ok:
                result.error = f"{label} · {result.error}"
                return result
            if cancel.is_set():
                return tr.RenderResult(ok=False,error="已取消")
            new = c.inspect(raw)
            if new.frames != frames or (generated_audio and not new.audio):
                raise ValueError(f"{label} 输出帧数或声音不完整")
            target = folder/f"part{i}.mkv"
            args = ["-i",raw,"-vf",f"trim=start_frame={a-lo}:end_frame={b-lo},setpts=N/(24*TB)",
                    "-r",24,"-c:v","libx264","-crf",16,"-pix_fmt","yuv420p"]
            if generated_audio:
                args += ["-af",f"aresample=48000,apad,atrim=start_sample={(a-lo)*2000}:end_sample={(b-lo)*2000},asetpts=N/SR/TB",
                         "-ac",2,"-c:a","pcm_s16le"]
            else:
                args += ["-an"]
            c._tool("ffmpeg",*args,target,timeout=600)
            names.append(f"file '{target.name}'")
            if previous is not None:
                previous.unlink()
            previous = raw
            guide.unlink()
        on_line("正在合并分段并校验成片")
        manifest.write_text("\n".join(names)+"\n",encoding="ascii")
        staged = folder/"joined.mp4"
        args = ["-f","concat","-safe",1,"-i",manifest,"-i",source,"-map","0:v:0",
                "-vf","setpts=N/(24*TB)","-r",24,"-c:v","libx264","-crf",17]
        preserve = p["sound"]=="preserve" and clip.audio
        if generated_audio or preserve:
            args += ["-map","0:a:0" if generated_audio else "1:a:0","-af",
                     f"aresample=48000,apad,atrim=end_sample={clip.frames*2000},asetpts=N/SR/TB",
                     "-c:a","aac","-b:a","160k"]
        c._tool("ffmpeg",*args,"-movflags","+faststart",staged,timeout=1800)
        final = c.inspect(staged)
        if final.frames != clip.frames or final.audio != (generated_audio or preserve):
            raise ValueError("分段合并后的帧数或音轨校验失败")
        if cancel.is_set():
            return tr.RenderResult(ok=False,error="已取消")
        target = tr._new_out_path(".mp4","edit")
        staged.replace(target)
        result.out_path = str(target)
        return result
