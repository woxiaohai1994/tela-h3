"""AI 提示词扩写。

把用户的一段简短想法，按 MiniMax H3 官方提示词规范重写成可直接提交的提示词。

规范不是在这里手写的：直接读官方技能包里的原文
    skills/h3-prompt-writing/references/base-en.txt   T2VA / I2VA / FL2VA / L2VA
    skills/h3-prompt-writing/references/ref-en.txt    Ref2VA 六段
文件缺失就直接报错，不静默降级到任何「摘要版」——否则写出来的东西看着像规范、其实不是。

支持多家 OpenAI 兼容供应商（沿用生图系统里的那套），也支持任意自定义地址。
配置保存在 config/llm.json，属于本机私有数据，不进 git。
环境变量 TELA_LLM_BASE_URL / TELA_LLM_MODEL / TELA_LLM_API_KEY / TELA_LLM_PROXY 可覆盖。
"""
from __future__ import annotations

import base64
import io
import json
import os
import re
import shutil
import ssl
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

CONFIG_FILE = Path(__file__).resolve().parent / "config" / "llm.json"
SPEC_DIR = Path(__file__).resolve().parent / "skills" / "h3-prompt-writing" / "references"

# 常用供应商预设：主用 OpenAI 兼容形态（纯文本扩写），
# native 是同一家给多模态用的原生 Gemini 通道——只有它能收 video / audio。
PRESETS = {
    "grsai": {"name": "GRS AI", "base_url": "https://grsai.dakka.com.cn", "path_prefix": "/v1", "model": "gemini-3.8-flash",
              "native": {"path": "/v1beta", "auth": "x-goog"}},
    "deepseek": {"name": "DeepSeek 官方", "base_url": "https://api.deepseek.com", "path_prefix": "/v1", "model": "deepseek-v4-flash"},
    "siliconflow": {"name": "硅基流动", "base_url": "https://api.siliconflow.cn", "path_prefix": "/v1", "model": "Qwen/Qwen3.8-27B"},
    "runninghub": {"name": "RunningHub 海外", "base_url": "https://llm.runninghub.ai", "path_prefix": "/v1", "model": "google/gemini-3.8-flash",
                   "native": {"path": "/v1beta", "auth": "bearer"}},
    "xiaomi": {"name": "Xiaomi MiMo", "base_url": "https://token-plan-cn.xiaomimimo.com", "path_prefix": "/v1", "model": "mimo-v2.5"},
    "minimax": {"name": "MiniMax 官方", "base_url": "https://api.minimaxi.com", "path_prefix": "/v1", "model": ""},
    "openai": {"name": "OpenAI", "base_url": "https://api.openai.com", "path_prefix": "/v1", "model": ""},
    "custom": {"name": "自定义", "base_url": "", "path_prefix": "/v1", "model": ""},
}
DEFAULT_PROXY = "http://127.0.0.1:7897"

# ---------------------------------------------------------------- 模式
# 官方五种写法；引擎只有三种，i2va / l2va 落到 fl2va（只给首帧 / 只给尾帧）。
PROMPT_MODES = {
    "t2v": {"name": "T2VA", "spec": "base", "fields": "base"},
    "i2va": {"name": "I2VA", "spec": "base", "fields": "base"},
    "fl2va": {"name": "FL2VA", "spec": "base", "fields": "base"},
    "l2va": {"name": "L2VA", "spec": "base", "fields": "base"},
    "ref2va": {"name": "Ref2VA", "spec": "ref", "fields": "ref"},
}
ENGINE_MODE = {"t2v": "t2v", "i2va": "fl2va", "fl2va": "fl2va", "l2va": "fl2va", "ref2va": "ref2va"}
MODE_ALIASES = {"t2va": "t2v", "i2v": "i2va", "fl2v": "fl2va", "l2v": "l2va",
                "ref2v": "ref2va", "ref": "ref2va", "full": "ref2va"}
BASE_FIELDS = "integrated_multimodal_description → overall_soundscape → non_diegetic_music"
REF_FIELDS = ("subject_definitions → summary → retention_analysis → detailed_description → "
              "overall_soundscape → non_diegetic_music")

RETENTION_MARKERS = ("fully_preserved", "partially_preserved", "attribute_transfer", "weak_reference",
                     "fully_copy", "partially_copy", "reference")
ROLE_LABELS = {"image": "Picture", "video": "Video", "audio": "Audio"}

ADVICE_RE = re.compile(r"\[\[MODE_ADVICE\s*(\{.*?\})\s*\]\]", re.S)
SECTION_RE = re.compile(r"^(subject_definitions|summary|retention_analysis|detailed_description|"
                        r"integrated_multimodal_description|overall_soundscape|non_diegetic_music):", re.M)
ALIGN_RE = re.compile(r"^[ \t]*(?:How the reference pictures align with the target video|"
                      r"For the target video, at 0\.00 seconds)", re.M | re.I)
SHOT_RE = re.compile(r"\[Shot[ \t]*(\d+)\]", re.I)
CUT_RE = re.compile(r"\[Shot[ \t]*(\d+)\][^.\n]{0,40}?At[ \t]+([0-9:.]+)", re.I)
CUT_OK = re.compile(r"^\d{2}:\d{2}\.\d{3}$")
CUT_FIX_RE = re.compile(r"(\[Shot[ \t]*\d+\][^.\n]{0,40}?At[ \t]+)"
                        r"(\d{1,2}:\d{2}(?:\.\d{1,3})?|\d{1,3}(?:\.\d{1,3})?)", re.I)
# 正文里散着写的「at 06.000」不是官方写法，顺手归一；后面紧跟 second 的是 i2va 官方首句，不能动
LOOSE_TIME_RE = re.compile(r"(?i)\bat[ \t]+([0-9]{1,3}\.[0-9]{1,3})(?![0-9:.])(?![ \t]*second)")
# retention_analysis 的官方式样是「<X 1> (appears in [Shot N]): 标记 - 说明」，
# 模型常漏掉 appears in（写成 ([Shot 1]) 或 (in [Shot 1])），机械补回来即可
RET_FIX_RE = re.compile(r"(^[ \t]*<[^>\n]+>[ \t]*)\((?!appears in)([^)\n]*\[Shot[^)\n]*)\)", re.M)

ADVICE_SPEC = """You choose the H3 prompt mode for one short video request.

Modes:
- ref2va: the images are references for a subject / product / style that should be reused or preserved.
- i2va: the single image is the literal first frame, and the video continues forward from it.
- fl2va: the two images are the opening and ending states of one continuous shot.

Read the user's brief and the reference inventory. Decide which mode produces the better video.
Only answer with JSON: {"mode":"ref2va|i2va|fl2va","confidence":0.0-1.0,"reason":"<=16 words in the brief's language"}
Rules:
- Choose fl2va only when the two images clearly read as before/after states of the same scene, or the brief says
  it starts somewhere and ends somewhere.
- Choose i2va only when the image is clearly the starting frame the video grows out of.
- Otherwise keep ref2va."""


class ExpandError(RuntimeError):
    """扩写失败，消息直接展示给用户。"""


# ================================================================ 配置

def _load_raw() -> dict:
    try:
        data = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (FileNotFoundError, ValueError, OSError):
        return {}


def _save_raw(data: dict) -> None:
    CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def _entry(slug: str, raw: dict) -> dict:
    preset = PRESETS.get(slug, PRESETS["custom"])
    saved = (raw.get("providers") or {}).get(slug) or {}
    key = str(saved.get("api_key") or "")
    return {
        "slug": slug,
        "name": preset["name"],
        "base_url": str(saved.get("base_url") or preset["base_url"]).rstrip("/"),
        "path_prefix": "/" + str(saved.get("path_prefix") or preset["path_prefix"]).strip("/"),
        "model": str(saved.get("model") or preset["model"]),
        "api_key": key,
        "proxy": str(saved.get("proxy") or ""),
        "has_key": bool(key.strip()),
        "native": dict(saved.get("native") or preset.get("native") or {}),
    }


def settings() -> dict:
    """对外的配置视图，密钥只暴露是否已填。"""
    raw = _load_raw()
    active = str(raw.get("active") or "grsai")
    env = {
        "base_url": os.getenv("TELA_LLM_BASE_URL", "").strip(),
        "model": os.getenv("TELA_LLM_MODEL", "").strip(),
        "api_key": os.getenv("TELA_LLM_API_KEY", "").strip(),
    }
    vision = bool(raw.get("vision"))
    if env["api_key"]:
        item = _entry("env", raw)
        item.update(name="环境变量", slug="custom", has_key=True,
                    base_url=env["base_url"] or item["base_url"],
                    model=env["model"] or item["model"], api_key=env["api_key"])
        return {"active": "custom", "providers": [item], "env_only": True, "vision": vision}
    items = [_entry(slug, raw) for slug in PRESETS]
    if active not in PRESETS:
        active = "grsai"
    for item in items:
        item.pop("api_key", None)
    return {"active": active, "providers": items, "env_only": False, "vision": vision}


def save(payload: dict) -> dict:
    raw = _load_raw()
    providers = dict(raw.get("providers") or {})
    slug = str(payload.get("slug") or "").strip()
    if slug not in PRESETS:
        raise ExpandError("未知的供应商")
    current = providers.get(slug) or {}
    entry = {
        "base_url": str(payload.get("base_url") or current.get("base_url") or "").strip(),
        "path_prefix": str(payload.get("path_prefix") or current.get("path_prefix") or "/v1").strip(),
        "model": str(payload.get("model") or current.get("model") or "").strip(),
        "api_key": str(payload.get("api_key") or "").strip() or current.get("api_key") or "",
        "proxy": str(payload.get("proxy") if payload.get("proxy") is not None else current.get("proxy") or "").strip(),
    }
    if len(entry["api_key"]) > 500 or "\n" in entry["api_key"]:
        raise ExpandError("密钥格式不正确")
    if payload.get("clear_key"):
        entry["api_key"] = ""
    providers[slug] = entry
    active = str(payload.get("active") or raw.get("active") or slug)
    _save_raw({"active": active if active in PRESETS else slug, "providers": providers,
               "vision": raw.get("vision", False)})
    return settings()


def resolve(slug: str | None = None) -> dict:
    raw = _load_raw()
    active = str(raw.get("active") or "grsai")
    chosen = slug or active
    env_key = os.getenv("TELA_LLM_API_KEY", "").strip()
    item = _entry(chosen, raw)
    if env_key:
        item["api_key"] = env_key
        item["base_url"] = os.getenv("TELA_LLM_BASE_URL", "").strip().rstrip("/") or item["base_url"]
        item["model"] = os.getenv("TELA_LLM_MODEL", "").strip() or item["model"]
        item["has_key"] = True
    if not item["api_key"].strip():
        raise ExpandError("还没有配置扩写密钥，点右上角「工作台设置」里的 AI 扩写填一下")
    if not item["base_url"] or not item["model"]:
        raise ExpandError("扩写接口地址或模型名未填写")
    item["vision"] = raw.get("vision", "auto")
    return item


# ================================================================ 官方规范

_spec_cache: dict[str, str] = {}


def spec(name: str) -> str:
    """读官方规范原文。缺文件直接报错——不拿手写摘要顶替。"""
    if name in _spec_cache:
        return _spec_cache[name]
    filename = {"base": "base-en.txt", "ref": "ref-en.txt"}[name]
    path = SPEC_DIR / filename
    try:
        text = path.read_text(encoding="utf-8-sig").strip()
    except (FileNotFoundError, OSError) as exc:
        raise ExpandError("找不到 H3 官方规范：" + str(path) +
                          "。把官方技能的 references/" + filename + " 放回这个位置再试") from exc
    if not text:
        raise ExpandError("H3 官方规范是空文件：" + str(path))
    _spec_cache[name] = text
    return text


def normalize_mode(mode: str | None) -> str:
    value = str(mode or "").strip().lower()
    value = MODE_ALIASES.get(value, value)
    return value if value in PROMPT_MODES else "t2v"


def infer_mode(keyframes: dict | None, refs: list) -> str:
    """没有显式模式时按素材槽位推导。"""
    first = bool((keyframes or {}).get("first"))
    last = bool((keyframes or {}).get("last"))
    if first and last:
        return "fl2va"
    if first:
        return "i2va"
    if last:
        return "l2va"
    return "ref2va" if refs else "t2v"


def _ss(seconds: float) -> str:
    return "%.2f" % max(0.01, float(seconds or 4))


def first_line(mode: str, seconds: float, last_shot: int | None = None) -> str:
    """官方规定的首行；FL2VA/L2VA 的 [Shot N] 等正文定稿后再校准。"""
    ss = _ss(seconds)
    n = last_shot if last_shot else "N"
    if mode == "i2va":
        return ("For the target video, at 0.00 seconds into the target video, "
                "<Picture 1> (from [Shot 1]) is fully referenced.")
    if mode == "fl2va":
        return ("How the reference pictures align with the target video — Picture 1 (from Shot 1) "
                "aligns with the 0.00-second mark of the target video; Picture 2 (from Shot " + str(n) + ") "
                "aligns with the " + ss + "-second mark of the target video.")
    if mode == "l2va":
        return ("How the reference pictures align with the target video — <Picture 1> (from [Shot " + str(n) + "]) "
                "aligns with the " + ss + "-second mark of the target video.")
    return ""


def _run_block(mode: str, seconds: float, size, can_see: bool = False) -> str:
    meta = PROMPT_MODES[mode]
    width, height = (size or [1280, 704])[:2]
    lines = ["## This run — overrides the guide only where it conflicts",
             "Prompt mode: %s (%s)" % (meta["name"], mode),
             "Target duration: %s seconds. Use exactly %s wherever the guide asks for S.SS."
             % (_ss(seconds), _ss(seconds)),
             "Aspect ratio: %d:%d" % (int(width), int(height)),
             "Field order: " + (REF_FIELDS if meta["fields"] == "ref" else BASE_FIELDS)]
    if mode == "t2v":
        lines.append("No keyframe instruction: start directly with integrated_multimodal_description.")
    elif mode == "i2va":
        lines.append("Your first line must be exactly this, followed by one blank line:\n" + first_line("i2va", seconds))
        lines.append("<Picture 1> is the real first frame at 0.00 seconds and belongs to [Shot 1]: establish its "
                     "style, subjects, composition and scene first, then develop forward and keep identity, "
                     "clothing, colors and spatial relations consistent.")
    elif mode == "fl2va":
        lines.append("Your first line must start exactly like this, followed by one blank line:\n"
                     + first_line("fl2va", seconds))
        lines.append("Replace [Shot N] with the index of your own final shot. Picture 1 is the opening state, "
                     "Picture 2 the ending state. Prefer a single shot, and make the last shot end exactly on Picture 2.")
    elif mode == "l2va":
        lines.append("Your first line must start exactly like this, followed by one blank line:\n"
                     + first_line("l2va", seconds))
        lines.append("Replace [Shot N] with the index of your own final shot. <Picture 1> is the final frame only: "
                     "infer a plausible earlier state, then converge onto it at the end.")
    else:
        lines.append("No alignment line. Start directly with subject_definitions: and keep the six sections in order.")
    lines += [
        "",
        "## Reference rules are binding",
        "- The reference inventory in the user message is the ground truth: use exactly those labels and numbering, "
        "never renumber and never invent an extra label.",
        "- A role / retention / shot scope / note stated there is the user's decision. Reflect it in the matching "
        "section with the official marker vocabulary, and never soften or contradict it.",
    ]
    if can_see:
        lines += [
            "- The reference files are attached to the user message, each one right after its label. Look at them. "
            "Every appearance claim you write (color, bulb shape, material, layout, setting, light quality) must match "
            "what is actually visible; if the brief says 'keep the look unchanged', spell out the real look instead of "
            "a generic mood.",
            "- Never invent a color palette the files do not show. A multicolor bulb strand is not a warm golden glow.",
            "- For an attached video: its subject, colours, materials, framing and camera motion are facts you can see. "
            "Reuse them; do not describe motion the video does not show.",
            "- For an attached audio: its voices, music and sound effects are facts you can hear. "
            "Put them where they belong in the soundscape sections.",
        ]
    else:
        lines.append("- You cannot see the reference files. Do not describe what they look like beyond what the user "
                     "message says; when a visual detail is unknown, keep it general instead of inventing it.")
    lines += [
        "",
        "## Output",
        "Output only the final prompt. No preamble, no commentary, no code fences, no quotes around it.",
    ]
    return "\n".join(lines)


def _system(mode: str, seconds: float, size, can_see: bool = False) -> str:
    return spec(PROMPT_MODES[mode]["spec"]) + "\n\n---\n\n" + _run_block(mode, seconds, size, can_see)


# ================================================================ 素材清单

def _norm_refs(refs) -> list:
    """收编素材：既接受前端结构化字典，也接受旧的 kind 字符串。"""
    out = []
    counters: dict[str, int] = {}
    for item in refs or []:
        if isinstance(item, dict):
            kind = str(item.get("kind") or "image")
            label = str(item.get("label") or "")
            if not label:
                counters[kind] = counters.get(kind, 0) + 1
                label = "<%s %d>" % (ROLE_LABELS.get(kind, "Picture"), counters[kind])
            out.append({"label": label, "kind": kind, "tag": str(item.get("tag") or ""),
                        "name": str(item.get("name") or ""),
                        "path": str(item.get("path") or ""),
                        "role": str(item.get("role") or ""),
                        "retention": str(item.get("retention") or ""),
                        "shots": [int(x) for x in (item.get("shots") or []) if str(x).strip().isdigit()],
                        "note": str(item.get("note") or "")})
        else:
            kind = str(item)
            counters[kind] = counters.get(kind, 0) + 1
            out.append({"label": "<%s %d>" % (ROLE_LABELS.get(kind, "Picture"), counters[kind]),
                        "kind": kind, "tag": "", "name": "", "path": "", "role": "",
                        "retention": "", "shots": [], "note": ""})
    return out


def _inventory(refs: list, keyframes: dict | None) -> str:
    lines = ["Reference assets, in the exact order the engine receives them (labels are fixed):"]
    if refs:
        for item in refs:
            bits = [item["label"], item["tag"] or "(no tag)", item["kind"]]
            if item["role"]:
                bits.append("role=" + item["role"])
            if item["retention"]:
                bits.append("retention=" + item["retention"])
            if item["shots"]:
                bits.append("appears in " + ", ".join("[Shot %d]" % n for n in item["shots"]))
            if item["note"]:
                bits.append("note=" + item["note"])
            lines.append("— " + " · ".join(bits))
    else:
        lines.append("— none")
    kf = keyframes or {}
    frames = []
    if kf.get("first"):
        frames.append("first frame = <Picture 1> (provided)")
    if kf.get("last"):
        frames.append("last frame = <Picture %d> (provided)" % (2 if kf.get("first") else 1))
    lines.append("Keyframes: " + ("; ".join(frames) if frames else "none"))
    return "\n".join(lines)


def _brief(mode: str, draft: str, seconds: float, size, refs: list, keyframes: dict | None) -> str:
    width, height = (size or [1280, 704])[:2]
    return "\n".join([
        PROMPT_MODES[mode]["name"] + " · %s seconds · %d:%d" % (_ss(seconds), int(width), int(height)),
        "",
        _inventory(refs, keyframes),
        "",
        "User brief (rewrite it, keep its intent and every constraint):",
        draft.strip(),
    ])


# ---------------------------------------------------------------- 看得见素材
# 图片压一压就够；视频另作处理：原片几十 MB 上传要 50 秒，压到 480p 只要 6~10 秒。
# 更要紧的是通道：grsai / runninghub 的 /chat/completions 会把 video 块静默丢掉
# （回了「你没给我视频」），只有原生 generateContent 的 inline_data 才真收。
# 所以带素材的请求一律走原生通道，不走 OpenAI 兼容层。

VISION_SIDE = 896          # 图片缩到这个边长，够看清明暗、颜色和材质
VISION_QUALITY = 82
VIDEO_SIDE = 480           # 视频缩到这个边长，够认主体、颜色、运镜
VIDEO_FPS = 12
VIDEO_SECONDS = 15         # 长片只喂前 15 秒，避免几十 MB 上传
VIDEO_BUDGET = 3_000_000   # 压完还超这个字节数就再压一档
AUDIO_SECONDS = 30
MEDIA_LIMITS = {"image": 4, "video": 3, "audio": 2}
MEDIA_ORIGINAL_BUDGET = 30_000_000   # 转码失败时直接送原片的上限（base64 后约 40MB）


def _mime_of(path: str) -> str:
    ext = Path(path).suffix.lower()
    return {".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
            ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
            ".m4a": "audio/mp4", ".wav": "audio/wav", ".mp3": "audio/mpeg",
            ".flac": "audio/flac", ".ogg": "audio/ogg"}.get(ext, "application/octet-stream")


def _vision_enabled(cfg: dict) -> bool:
    """只表示「允许试」；真拒绝会直接报错，不偷偷退回纯文本。"""
    mode = str(cfg.get("vision") or "auto").strip().lower()
    return mode not in ("off", "false", "0", "no", "none")


def _tool(name: str) -> str:
    """本机自带的 ffmpeg / ffprobe 优先，其次 PATH。"""
    local = Path(__file__).resolve().parent / "bin" / "bin" / (name + (".exe" if os.name == "nt" else ""))
    if local.exists():
        return str(local)
    return shutil.which(name) or ""


def _run(cmd: list):
    """返回 (是否成功, 诊断片段)。

    输出不走管道：Windows 上服务进程里反复用 capture_output 偶发 rc=5 且 stderr 全空，
    写进临时文件既稳又能拿到报错。
    """
    log = Path(tempfile.gettempdir()) / ("tela_run_%s.log" % uuid.uuid4().hex[:8])
    try:
        extra = {"creationflags": 0x08000000} if os.name == "nt" else {}
        with open(log, "wb") as fh:
            done = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=fh, stderr=fh,
                                  timeout=240, **extra)
        detail = log.read_text("utf-8", "replace").strip() if log.exists() else ""
        if done.returncode != 0:
            detail = ("rc=%d %s" % (done.returncode, detail)) if detail else "rc=%d 无输出" % done.returncode
        return done.returncode == 0, detail[:200]
    except Exception as exc:
        return False, ("%s: %s" % (type(exc).__name__, exc))[:200]
    finally:
        log.unlink(missing_ok=True)


def _duration(path: str) -> float:
    probe = _tool("ffprobe")
    if not probe:
        return 0.0
    try:
        extra = {"creationflags": 0x08000000} if os.name == "nt" else {}
        out = subprocess.run([probe, "-v", "error", "-show_entries", "format=duration",
                              "-of", "csv=p=0", path],
                             capture_output=True, timeout=90, **extra).stdout
        return float(out.decode("utf-8", "replace").strip())
    except Exception:
        return 0.0


def _inline(mime: str, data: bytes) -> dict:
    return {"type": "media", "mime": mime, "base64": base64.b64encode(data).decode()}


def _image_part(path: str):
    """图片压成 896px JPEG：原图直传慢，供应商还可能当坏请求拒掉。"""
    try:
        from PIL import Image
        with Image.open(path) as im:
            im = im.convert("RGB")
            im.thumbnail((VISION_SIDE, VISION_SIDE))
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=VISION_QUALITY, optimize=True)
    except Exception:
        return None
    return _inline("image/jpeg", buf.getvalue())


def _media_log(text: str) -> None:
    try:
        path = Path(__file__).resolve().parent / "logs" / "media.log"
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(time.strftime("%m-%d %H:%M:%S ") + text + "\n")
    except Exception:
        pass


def _video_part(path: str):
    """视频压成 480p / 12fps / 前 15 秒。返回 (part, 说明)。"""
    ffmpeg = _tool("ffmpeg")
    if not ffmpeg:
        return None, "本机找不到 ffmpeg"
    if not Path(path).exists():
        return None, "源文件不存在"
    tmp = Path(tempfile.gettempdir()) / ("tela_media_%s.mp4" % uuid.uuid4().hex[:8])
    length = _duration(path)
    cut = ["-t", str(VIDEO_SECONDS)] if length > VIDEO_SECONDS else []

    def encode(side: int, crf: int, out: Path):
        ok, err = _run([ffmpeg, "-y", "-nostdin", "-v", "error", "-i", str(path), *cut,
                        "-map", "0:v:0", "-map", "0:a?",
                        "-vf", "scale=%d:-2,fps=%d" % (side, VIDEO_FPS),
                        "-c:v", "libx264", "-crf", str(crf), "-preset", "veryfast",
                        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "48k",
                        "-movflags", "+faststart", str(out)])
        return (ok and out.exists() and out.stat().st_size > 0), err

    ok, err = encode(VIDEO_SIDE, 30, tmp)
    if not ok:
        # Windows 上偶发 rc=5 且没有任何输出：多半是服务进程的临时目录/句柄抖了。
        # 换一个全新的临时目录再试一次，别让一次环境抖动毁掉整次扩写。
        tmp = Path(tempfile.mkdtemp(prefix="tela_media_")) / "clip.mp4"
        ok, err = encode(VIDEO_SIDE, 30, tmp)
    if ok and tmp.stat().st_size > VIDEO_BUDGET:
        ok, err = encode(320, 34, tmp)
    if not ok:
        # 还是不行就直接送原片：模型一样看得见，只是传得慢、费 token。
        # 宁可慢，也不能让「参考视频没送上」这种事悄悄发生。
        try:
            raw = Path(path).read_bytes()
        except Exception:
            raw = b""
        if raw and len(raw) <= MEDIA_ORIGINAL_BUDGET:
            _media_log("video fallback original %s %dKB err=%r" %
                       (Path(path).name, len(raw) // 1024, err))
            return (_inline(_mime_of(path), raw),
                    "%0.1f s, original file sent" % length if length else "original file sent")
        tmp.unlink(missing_ok=True)
        _media_log("video fail dir=%s path=%s exists=%s err=%r" %
                   (tempfile.gettempdir(), path, Path(path).exists(), err))
        return None, "视频转码失败" + ("：" + err.strip()[:120] if err.strip() else "（ffmpeg 无输出）")
    data = tmp.read_bytes()
    tmp.unlink(missing_ok=True)
    meta = {"seconds": min(length, VIDEO_SECONDS) if length else 0,
            "cut": bool(cut), "kb": max(1, len(data) // 1024)}
    return _inline("video/mp4", data), _media_note(meta)


def _audio_part(path: str):
    """音频压成 16k 单声道，够听出人声、音乐和音效。"""
    ffmpeg = _tool("ffmpeg")
    if not ffmpeg:
        return None, "本机找不到 ffmpeg，音频没交给扩写模型"
    tmp = Path(tempfile.gettempdir()) / ("tela_media_%s.m4a" % uuid.uuid4().hex[:8])
    ok, err = _run([ffmpeg, "-y", "-nostdin", "-v", "error", "-i", path, "-t", str(AUDIO_SECONDS),
                    "-vn", "-ac", "1", "-ar", "16000", "-c:a", "aac", "-b:a", "48k", str(tmp)])
    if not ok or not tmp.exists() or tmp.stat().st_size == 0:
        try:
            raw = Path(path).read_bytes()
        except Exception:
            raw = b""
        if raw and len(raw) <= MEDIA_ORIGINAL_BUDGET:
            tmp.unlink(missing_ok=True)
            _media_log("audio fallback original %s %dKB err=%r" % (Path(path).name, len(raw) // 1024, err))
            return _inline(_mime_of(path), raw), "original file sent"
        _media_log("audio fail path=%s err=%r" % (path, err))
        tmp.unlink(missing_ok=True)
        return None, "音频转码失败" + ("：" + err[:120] if err else "")
    data = tmp.read_bytes()
    tmp.unlink(missing_ok=True)
    return _inline("audio/mp4", data), ""


def _media_note(meta: dict) -> str:
    bits = []
    if meta.get("seconds"):
        bits.append("%0.1f s" % meta["seconds"])
    if meta.get("cut"):
        bits.append("only the first %d s" % VIDEO_SECONDS)
    if meta.get("kb"):
        bits.append("%d KB sent" % meta["kb"])
    return ", ".join(bits)


def _with_media(user: str, refs: list, frames_images: list | None = None):
    """把参考素材按标签顺序贴到文字后面。返回 (content parts, 各类型实际数量)。"""
    parts: list = [{"type": "text", "text": user}]
    counts = {kind: 0 for kind in MEDIA_LIMITS}
    skipped: list = []

    def put(label: str, part, kind: str, intro: str) -> bool:
        if not part or counts[kind] >= MEDIA_LIMITS[kind]:
            return False
        parts.append({"type": "text", "text": intro})
        parts.append(part)
        counts[kind] += 1
        return True

    for item in refs:
        kind = str(item.get("kind") or "")
        path = str(item.get("path") or "")
        if kind not in MEDIA_LIMITS or not path:
            continue
        name = item.get("name") or "file"
        why = ""
        if kind == "image":
            ok = put(item["label"], _image_part(path), "image",
                     "Attached reference %s (%s):" % (item["label"], name))
        elif kind == "video":
            part, why = _video_part(path)
            ok = put(item["label"], part, "video",
                     "Attached reference %s (%s, %s): read its actual subject, colours, "
                     "materials, framing and motion." % (item["label"], name, why or "mp4"))
        else:
            part, why = _audio_part(path)
            ok = put(item["label"], part, "audio",
                     "Attached reference %s (%s, audio%s): listen to its actual voices, "
                     "music and sound effects." % (item["label"], name, ", " + why if why else ""))
        if not ok:
            skipped.append(item["label"] + "（" + str(why).strip() + "）" if why else item["label"])

    have_first = any(entry.get("key") == "first" for entry in (frames_images or []))
    for entry in frames_images or []:
        label = "<Picture 1>" if entry.get("key") == "first" or not have_first else "<Picture 2>"
        put(label, _image_part(str(entry.get("path") or "")), "image",
            "Attached keyframe %s (%s frame): this is the literal %s image." %
            (label, entry.get("key"), entry.get("key")))

    if not any(counts.values()):
        return user, counts, skipped
    return parts, counts, skipped


def _append_note(content, note: str):
    if isinstance(content, str):
        return content + note
    return list(content) + [{"type": "text", "text": note}]


def _convertible(refs: list, keyframes: dict | None) -> bool:
    """只有「全是图片、且正好 1 或 2 张」才可能换成关键帧模式。"""
    if keyframes and (keyframes.get("first") or keyframes.get("last")):
        return False
    if not refs or any(item["kind"] != "image" for item in refs):
        return False
    return len(refs) in (1, 2)


# ================================================================ 传输

def _ssl_context() -> ssl.SSLContext:
    return ssl.create_default_context()


def _post(url: str, body: dict, headers: dict, proxy: str, timeout: float) -> dict:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(url, data=data, headers=headers, method="POST")
    handler = urllib.request.ProxyHandler({"http": proxy, "https": proxy} if proxy else {})
    opener = urllib.request.build_opener(handler, urllib.request.HTTPSHandler(context=_ssl_context()))
    try:
        with opener.open(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:400]
        try:
            detail = json.loads(detail).get("error", {}).get("message") or detail
        except ValueError:
            pass
        if exc.code in (401, 403):
            raise ExpandError("密钥被拒绝（" + str(exc.code) + "）：" + detail) from exc
        if exc.code == 404:
            raise ExpandError("接口地址或模型名不对（404）：" + detail) from exc
        raise ExpandError("扩写接口返回 " + str(exc.code) + "：" + detail) from exc
    except urllib.error.URLError as exc:
        raise ExpandError("连不上扩写接口：" + str(getattr(exc, "reason", exc))) from exc
    except TimeoutError as exc:
        raise ExpandError("扩写接口超时，稍后重试或换个模型") from exc


def _soft_retry(call, tries: int = 3):
    """供应商偶发「please try again / 429 / 负载高」时退避重试；其它错误原样抛出。"""
    for attempt in range(tries):
        try:
            return call()
        except ExpandError as exc:
            message = str(exc).lower()
            soft = ("please try again" in message or "429" in message
                    or "load is too high" in message or "overload" in message)
            if not soft or attempt == tries - 1:
                raise
            time.sleep(3 + attempt * 6)


def _chat(messages: list, cfg: dict, *, timeout: float = 180.0, max_tokens: int = 4000,
          temperature: float = 0.8) -> tuple[str, dict]:
    url = cfg["base_url"].rstrip("/") + cfg["path_prefix"] + "/chat/completions"
    body = {"model": cfg["model"], "messages": messages, "temperature": temperature,
            "max_tokens": max_tokens, "stream": False}
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + cfg["api_key"]}
    proxy = cfg.get("proxy") or os.getenv("TELA_LLM_PROXY", "").strip()
    attempts = [proxy] if proxy else ["", DEFAULT_PROXY]
    last = None
    for i, address in enumerate(attempts):
        try:
            data = _soft_retry(lambda: _post(url, body, headers, address, timeout))
        except ExpandError as exc:
            last = exc
            message = str(exc)
            network = message.startswith("连不上") or "超时" in message
            if network and i == 0 and not proxy and len(attempts) > 1:
                continue
            raise
        usage = data.get("usage") or {}
        choices = data.get("choices") or []
        content = ""
        if choices:
            message = choices[0].get("message") or {}
            content = message.get("content") or message.get("reasoning_content") or ""
            if isinstance(content, list):
                content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
        if not str(content).strip():
            raise ExpandError("扩写接口返回了空内容，换个模型试试")
        return str(content).strip(), usage
    raise last or ExpandError("扩写请求失败")


def _gemini_parts(parts: list) -> list:
    """把内部 parts 转成 Gemini 的 parts（text / inline_data）。"""
    out = []
    for part in parts:
        if isinstance(part, str):
            out.append({"text": part})
            continue
        kind = part.get("type")
        if kind == "text":
            out.append({"text": part.get("text") or ""})
        elif kind == "media":
            out.append({"inline_data": {"mime_type": part["mime"], "data": part["base64"]}})
        elif kind in ("image_url", "video_url"):
            url = (part.get(kind) or {}).get("url") or ""
            mime, _, data = url.partition(";base64,")
            mime = mime.replace("data:", "") or ("image/jpeg" if kind == "image_url" else "video/mp4")
            if data:
                out.append({"inline_data": {"mime_type": mime, "data": data}})
    return out


def _gemini_text(data: dict) -> str:
    chunks = []
    for candidate in data.get("candidates") or []:
        for part in (candidate.get("content") or {}).get("parts") or []:
            if part.get("thought"):
                continue
            text = part.get("text")
            if isinstance(text, str):
                chunks.append(text)
    return "".join(chunks).strip()


def _native_chat(system: str, parts: list, cfg: dict, *, timeout: float = 300.0,
                 max_tokens: int = 4000, temperature: float = 0.8) -> tuple[str, dict]:
    """走供应商的原生 generateContent 贴素材。

    OpenAI 兼容层只认 text / image_url，video 块会被静默丢掉（grsai 甚至回
    「你没有提供视频」），所以带图片/视频/音频时不能走 /chat/completions。
    """
    native = cfg.get("native") or {}
    if not native:
        raise ExpandError("这家的原生多模态通道没配（config/llm.json 里 providers." +
                          str(cfg.get("slug") or "?") + ".native），图片/视频没法交给模型")
    url = (cfg["base_url"].rstrip("/") + "/" + str(native.get("path") or "/v1beta").strip("/") +
           "/models/" + str(native.get("model") or cfg["model"]) + ":generateContent")
    headers = {"Content-Type": "application/json"}
    if str(native.get("auth") or "bearer") in ("x-goog", "x-goog-api-key"):
        headers["x-goog-api-key"] = cfg["api_key"]
    else:
        headers["Authorization"] = "Bearer " + cfg["api_key"]
    body = {"contents": [{"role": "user", "parts": _gemini_parts(parts)}],
            "generationConfig": {"temperature": temperature, "maxOutputTokens": max_tokens,
                                 "thinkingConfig": {"thinkingBudget": 0}}}
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    proxy = cfg.get("proxy") or os.getenv("TELA_LLM_PROXY", "").strip()
    attempts = [proxy] if proxy else ["", DEFAULT_PROXY]
    last = None
    for i, address in enumerate(attempts):
        try:
            data = _soft_retry(lambda: _post(url, body, headers, address, timeout))
        except ExpandError as exc:
            last = exc
            message = str(exc)
            network = message.startswith("连不上") or "超时" in message
            if network and i == 0 and not proxy and len(attempts) > 1:
                continue
            raise ExpandError("把素材交给扩写模型时失败：" + message +
                              "\n这条不走 OpenAI 兼容层，是原生的 generateContent。"
                              "先确认这家开了多模态通道，再确认它是收提示里的这种文件。") from exc
        text = _gemini_text(data)
        if not text:
            reason = ""
            for candidate in data.get("candidates") or []:
                reason = reason or str(candidate.get("finishReason") or "")
            raise ExpandError("扩写接口返回了空内容" + ("（" + reason + "）" if reason else "") +
                              "，换个模型试试")
        raw = data.get("usageMetadata") or {}
        usage = {"prompt_tokens": raw.get("promptTokenCount"),
                 "completion_tokens": raw.get("candidatesTokenCount"),
                 "total_tokens": raw.get("totalTokenCount"),
                 "media": raw.get("promptTokensDetails")}
        return text, usage
    raise last or ExpandError("扩写请求失败")


# ================================================================ 结果整理

def _strip_fence(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
        text = re.sub(r"```\s*$", "", text).strip()
    return text


def _clean(text: str, mode: str) -> str:
    """只留正文：砍掉前言，但保留官方要求的首行（以前按字段切，把首行吃掉了）。"""
    text = _strip_fence(text)
    text = ADVICE_RE.sub("", text).strip()
    starts = []
    hit = ALIGN_RE.search(text)
    if hit:
        starts.append(hit.start())
    first = "subject_definitions:" if mode == "ref2va" else "integrated_multimodal_description:"
    index = text.find(first)
    if index >= 0:
        starts.append(index)
    if starts:
        text = text[min(starts):]
    text = re.sub(r"\*\*(subject_definitions|summary|retention_analysis|detailed_description|"
                  r"integrated_multimodal_description|overall_soundscape|non_diegetic_music)\*\*",
                  r"\1", text)
    return text.strip()


def _sections(text: str) -> list:
    return SECTION_RE.findall(text)


def _fix_alignment(text: str, mode: str, seconds: float) -> str:
    """首行按官方原句重写：正文定稿后才知道最后一个镜头是几。"""
    if mode not in ("i2va", "fl2va", "l2va"):
        return text
    shots = [int(n) for n in SHOT_RE.findall(text)]
    last = max(shots) if shots else 1
    line = first_line(mode, seconds, last)
    lines = text.splitlines()
    for i, row in enumerate(lines):
        if ALIGN_RE.match(row):
            lines[i] = line
            if i + 1 < len(lines) and lines[i + 1].strip():
                lines.insert(i + 1, "")
            return "\n".join(lines).strip()
    return (line + "\n\n" + text.lstrip()).strip()


def _mmss(value: str) -> str:
    """把 03.00 / 3.5 / 1:03.5 一律写成官方要求的 MM:SS.mmm。"""
    text = str(value or "").strip()
    try:
        if ":" in text:
            minutes, rest = text.split(":", 1)
            total = int(minutes) * 60 + float(rest)
        else:
            total = float(text)
    except ValueError:
        return value
    minutes = int(total // 60)
    return "%02d:%06.3f" % (minutes, total - minutes * 60)


def _fix_retention(text: str) -> str:
    """把 <X 1> ([Shot 1]) / (in [Shot 1]) 补成官方的 <X 1> (appears in [Shot 1])。"""
    def repl(match):
        inner = re.sub(r"^(?:in|at)\s+", "", match.group(2).strip(), flags=re.I)
        return match.group(1) + "(appears in " + inner + ")"
    return RET_FIX_RE.sub(repl, text)


def _fix_cut_times(text: str) -> str:
    """镜头时间是格式问题，机械改就行，别为这个再请一次模型。"""
    text = CUT_FIX_RE.sub(lambda m: m.group(1) + _mmss(m.group(2)), text)
    head, sep, body = text.partition("\n\n")
    if sep and ALIGN_RE.match(head.strip().splitlines()[0] if head.strip() else ""):
        return head + sep + LOOSE_TIME_RE.sub(lambda m: "at " + _mmss(m.group(1)), body)
    return LOOSE_TIME_RE.sub(lambda m: "at " + _mmss(m.group(1)), text)


def _time_defects(text: str, seconds: float) -> list:
    """镜头切换时间必须是 At MM:SS.mmm，且落在时长内、逐镜递增（官方 4.2）。"""
    problems = []
    body = text.split("overall_soundscape:", 1)[0]
    times = []
    for number, value in CUT_RE.findall(body):
        if int(number) <= 1:
            continue
        if not CUT_OK.match(value):
            problems.append("[Shot %s] cut time must be written as At MM:SS.mmm, not %s" % (number, value))
            continue
        minutes, rest = value.split(":")
        total = int(minutes) * 60 + float(rest)
        if total <= 0 or total > float(seconds) + 0.001:
            problems.append("[Shot %s] cut time %s is outside the %s-second duration"
                            % (number, value, _ss(seconds)))
        times.append(total)
    shots = [int(n) for n in SHOT_RE.findall(body)]
    later = sorted(n for n in set(shots) if n > 1)
    if later and not CUT_RE.search(body):
        problems.append("later shots need a cut time like [Shot 2] At 00:03.000")
    if times and times != sorted(times):
        problems.append("cut times must strictly increase from shot to shot")
    return problems


EXAMPLE_MARKERS = ("baker opening the shutters of a small street bakery",
                   "rain-soaked cyclist begins", "intact drinking glass near the edge",
                   "young woman shown in <picture 1> remains beside the rain-covered train window")


def _defects(text: str, mode: str, seconds: float) -> list:
    """按官方结构挑毛病，交给模型修一次。"""
    found = _sections(text)
    if not found:
        return ["no recognised field names at all"]
    expected = ["subject_definitions", "summary", "retention_analysis", "detailed_description",
                "overall_soundscape", "non_diegetic_music"] if mode == "ref2va" else \
               ["integrated_multimodal_description", "overall_soundscape", "non_diegetic_music"]
    problems = []
    missing = [name for name in expected if name not in found]
    if missing:
        problems.append("missing sections: " + ", ".join(missing))
    order = [name for name in found if name in expected]
    if order != sorted(set(order), key=expected.index):
        problems.append("sections are out of order; order must be " + " → ".join(expected))
    if mode in ("i2va", "fl2va", "l2va"):
        head = text.lstrip().splitlines()[0] if text.strip() else ""
        want = first_line(mode, seconds).split("[Shot")[0].lower()[:40]
        if not head.lower().startswith(want):
            problems.append("the prompt must start with the official alignment line")
    problems += _time_defects(text, seconds)
    if mode == "ref2va":
        tail = text.split("retention_analysis:", 1)[-1]
        retention = tail.split("detailed_description:", 1)[0]
        if not any(marker in retention for marker in RETENTION_MARKERS):
            problems.append("retention_analysis must use the official markers "
                            "(fully_preserved / partially_preserved / attribute_transfer / weak_reference)")
        if not any(tag in text for tag in ("<Subject", "<Picture", "<Video", "<Audio")):
            problems.append("reference labels are missing from the rewrite")
    lowered = text.lower()
    if any(marker in lowered for marker in EXAMPLE_MARKERS):
        problems.append("the answer copied the guide's example; write the user's own scene instead")
    return problems


def _advice(raw: str) -> dict | None:
    hit = ADVICE_RE.search(raw or "")
    if not hit:
        return None
    try:
        data = json.loads(hit.group(1))
    except ValueError:
        return None
    mode = normalize_mode(str(data.get("mode") or ""))
    try:
        confidence = max(0.0, min(1.0, float(data.get("confidence") or 0)))
    except (TypeError, ValueError):
        confidence = 0.0
    return {"mode": mode, "confidence": confidence, "reason": str(data.get("reason") or "")[:120]}


def classify(draft: str, refs: list, keyframes: dict | None, provider: str | None = None) -> dict | None:
    """只在「1~2 张纯图片」这种可切换的情况下问一次：换错模式代价大，宁可多一次小调用。"""
    cfg = resolve(provider)
    user = _brief("ref2va", draft, 6, None, refs, keyframes)
    try:
        raw, _usage = _chat([{"role": "system", "content": ADVICE_SPEC},
                             {"role": "user", "content": user}], cfg, timeout=60,
                            max_tokens=200, temperature=0.2)
    except ExpandError:
        return None
    match = re.search(r"\{.*\}", raw, re.S)
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
    except ValueError:
        return None
    mode = normalize_mode(str(data.get("mode") or ""))
    try:
        confidence = max(0.0, min(1.0, float(data.get("confidence") or 0)))
    except (TypeError, ValueError):
        confidence = 0.0
    return {"mode": mode, "confidence": confidence, "reason": str(data.get("reason") or "")[:120]}


# ================================================================ 对外

def expand(draft: str, *, mode: str | None = None, seconds: float = 4.0, size=None,
           refs=None, keyframes=None, frames_images=None,
           previous: str | None = None, previous_draft: str | None = None,
           include_previous: bool = False, auto_mode: bool = True,
           provider: str | None = None) -> dict:
    """把 draft 扩写成 H3 结构化提示词。"""
    draft = str(draft or "").strip()
    if not draft:
        raise ExpandError("请先写下你的想法")
    if len(draft) > 4000:
        raise ExpandError("原稿太长了，请精简到 4000 字以内")
    items = _norm_refs(refs or [])
    frames = {"first": bool((keyframes or {}).get("first")), "last": bool((keyframes or {}).get("last"))}
    requested = normalize_mode(mode) if mode else infer_mode(frames, items)
    wanted = requested
    cfg = resolve(provider)

    switched, reason, confidence = None, "", 0.0
    if auto_mode and _convertible(items, frames):
        # 用户选的是全能参考、却只放了一两张图：可能按关键帧写更贴合。
        guess = classify(draft, items, frames, provider)
        need = {"i2va": 1, "fl2va": 2}
        if (guess and guess["confidence"] >= 0.7 and guess["mode"] != wanted
                and need.get(guess["mode"]) == len(items)):
            switched = guess["mode"]
            reason, confidence = guess["reason"], guess["confidence"]
            wanted = switched

    user = _brief(wanted, draft, seconds, size, items, frames)
    if include_previous and str(previous or "").strip():
        # 修订模式：用户这次写的往往只是「增量」，所以把上一版扩写稿当基线，
        # 同时用上一版原稿理解他的原始意图与因果。
        user += ("\n\nThis is a REVISION of an earlier rewrite, not a fresh brief.\n"
                 "Earlier rewrite (the current cut; keep it as the baseline):\n<<<\n"
                 + str(previous).strip() + "\n>>>\n")
        if str(previous_draft or "").strip():
            user += ("The brief the user gave when that rewrite was made "
                     "(intent only, never copy it verbatim):\n<<<\n"
                     + str(previous_draft).strip() + "\n>>>\n")
        user += ("The new brief above is an INCREMENT: it usually states only what to add or change "
                 "(for example what happens next, or one beat to replace).\n"
                 "Rules:\n"
                 "- Keep every unchanged shot, subject reference, camera move, lighting and sound cue "
                 "from the earlier rewrite, in the same order.\n"
                 "- Merge the new brief into the correct place in the timeline so the causal chain still "
                 "reads naturally; adjust shot numbering and durations where needed.\n"
                 "- Drop only what the new brief contradicts. Do not restyle or rewrite untouched parts.\n"
                 "- Output the COMPLETE new prompt in the required format. Never output a diff, a change "
                 "log, or commentary.")

    # 有素材就必须让扩写模型真看见它。看不见宁可报错停下——瞎写出来的稿子
    # 会一路带到引擎，浪费一整次渲染（用户明确要求：不要静默降级）。
    media = [item for item in items if item.get("kind") in MEDIA_LIMITS and item.get("path")]
    frames = [entry for entry in (frames_images or []) if entry.get("path")]
    content, media_sent, skipped = user, {}, []
    if media or frames:
        if not _vision_enabled(cfg):
            raise ExpandError("扩写被设置成不看素材（config/llm.json 里 vision=off）。"
                              "带着素材扩写必须让模型看见它，否则外观只能靠猜；"
                              "把 vision 改回 auto，或换成支持多模态的供应商再试。")
        content, counts, skipped = _with_media(user, items, frames_images)
        if not any(counts.values()):
            raise ExpandError("素材没能附给扩写模型（" + ("、".join(skipped) or "文件读不出来") +
                              "）。看不到素材就不往下写，先去素材库确认这些文件还在。")
        media_sent = {kind: num for kind, num in counts.items() if num}
    can_see = bool(media_sent)
    system_text = _system(wanted, seconds, size, can_see)

    def call(system: str, body, use_media: bool):
        """带素材走原生通道，纯文本走 OpenAI 兼容接口。"""
        if use_media:
            return _native_chat(system, body, cfg)
        return _chat([{"role": "system", "content": system},
                      {"role": "user", "content": body}], cfg)

    started = time.time()
    raw, usage = call(system_text, content, can_see)
    extra = _advice(raw)

    def finish(raw_text: str) -> str:
        body = _clean(raw_text, wanted)
        if wanted == "ref2va":
            body = _fix_retention(body)
        return _fix_cut_times(_fix_alignment(body, wanted, seconds))

    text = finish(raw)
    problems = _defects(text, wanted, seconds)
    repairs = 0
    while problems and repairs < 2:
        repairs += 1
        note = ("\n\nYour previous answer broke the official format: " + "; ".join(problems) +
                ".\nFix exactly that and output only the corrected prompt.")
        raw2, usage2 = call(system_text, _append_note(content, note), can_see)
        text = finish(raw2)
        problems = _defects(text, wanted, seconds)
        if usage2:
            usage = {"prompt_tokens": (usage.get("prompt_tokens") or 0) + (usage2.get("prompt_tokens") or 0),
                     "completion_tokens": (usage.get("completion_tokens") or 0) + (usage2.get("completion_tokens") or 0),
                     "total_tokens": (usage.get("total_tokens") or 0) + (usage2.get("total_tokens") or 0),
                     "repair": repairs}

    found = _sections(text)
    expected = 6 if wanted == "ref2va" else 3
    return {
        "text": text,
        "mode": wanted,
        "mode_name": PROMPT_MODES[wanted]["name"],
        "engine_mode": ENGINE_MODE[wanted],
        "requested_mode": requested,
        "switched_from": requested if switched else None,
        "switch_reason": reason,
        "switch_confidence": round(confidence, 2),
        "advice": extra,
        "problems": problems,
        "vision": can_see,
        "media_sent": media_sent,
        "media_skipped": skipped,
        "images_sent": media_sent.get("image", 0),
        "transport": "native" if can_see else "chat",
        "provider": cfg["slug"],
        "model": cfg["model"],
        "usage": usage,
        "seconds": round(time.time() - started, 1),
        "sections": found,
        "complete": len(found) >= expected and not problems,
    }


def probe(slug: str | None = None) -> dict:
    """发一条最小请求，确认地址、模型和密钥都通。"""
    cfg = resolve(slug)
    started = time.time()
    text, usage = _chat([{"role": "user", "content": "Reply with the single word: ok"}], cfg, timeout=60,
                        max_tokens=20)
    return {"ok": True, "provider": cfg["slug"], "model": cfg["model"],
            "reply": text[:120], "seconds": round(time.time() - started, 1), "usage": usage}
