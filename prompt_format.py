"""Compile the studio's editable description into H3 sections at submission."""
import re

FIELDS = ("主体", "概述", "保留要求", "画面", "环境声", "配乐")


def compile_prompt(text, mode, kinds):
    parts = {k: [] for k in FIELDS}
    field = "画面"
    for line in text.splitlines():
        match = re.match(r"^【(主体|概述|保留要求|画面|环境声|配乐)】\s*(.*)", line)
        if match:
            field, line = match.groups()
        parts[field].append(line)
    def value(k):
        s = "\n".join(parts[k]).strip()
        s = re.sub(r"【镜头\s*(\d+)】", r"[Shot \1]", s)
        s = re.sub(r"【主体\s*(\d+)】", r"<Subject \1>", s)
        return s.replace("【对白】", "<d>").replace("【对白结束】", "</d>")
    scene = value("画面") or value("概述") or value("主体")
    if not scene:
        raise ValueError("请描述画面内容")
    shots = scene if scene.startswith("[Shot ") else "[Shot 1] " + scene
    sections = []
    if mode == "ref2va":
        counts, tokens = {}, []
        for kind in kinds:
            label = {"image":"Picture", "video":"Video", "audio":"Audio"}[kind]
            counts[label] = counts.get(label, 0) + 1
            tokens.append(f"<{label} {counts[label]}>")
        summary = re.sub(r"\[Shot \d+\]", "", scene).strip().splitlines()
        sections = [
            ("subject_definitions", value("主体") or "参考素材：" + "、".join(tokens)),
            ("summary", value("概述") or (summary[0][:120] if summary else scene)),
            ("retention_analysis", value("保留要求") or "按画面描述使用参考素材。"),
            ("detailed_description", shots),
        ]
    else:
        extra = "\n".join(value(k) for k in ("主体","概述","保留要求") if value(k) and value(k)!=scene)
        sections.append(("integrated_multimodal_description", (extra+"\n"+shots).strip()))
    sections.extend([("overall_soundscape", value("环境声") or "N/A"),
                     ("non_diegetic_music", value("配乐") or "N/A")])
    return "\n\n".join(f"{key}:\n{body}" for key,body in sections)
