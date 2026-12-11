"""AI 提示词扩写。

把用户的一段简短想法，按 MiniMax H3 的提示词规范重写成可直接提交的结构化提示词。
支持多家 OpenAI 兼容供应商（沿用生图系统里的那套），也支持任意自定义地址。

配置保存在 config/llm.json，属于本机私有数据，不进 git。
环境变量 TELA_LLM_BASE_URL / TELA_LLM_MODEL / TELA_LLM_API_KEY / TELA_LLM_PROXY 可覆盖。
"""
from __future__ import annotations

import json
import os
import re
import ssl
import time
import urllib.error
import urllib.request
from pathlib import Path

CONFIG_FILE = Path(__file__).resolve().parent / "config" / "llm.json"

# 常用供应商预设：全部是 base_url + path_prefix + /chat/completions 的 OpenAI 兼容形态。
PRESETS = {
    "grsai": {"name": "GRS AI", "base_url": "https://grsai.dakka.com.cn", "path_prefix": "/v1", "model": "gemini-3.8-flash"},
    "deepseek": {"name": "DeepSeek 官方", "base_url": "https://api.deepseek.com", "path_prefix": "/v1", "model": "deepseek-v4-flash"},
    "siliconflow": {"name": "硅基流动", "base_url": "https://api.siliconflow.cn", "path_prefix": "/v1", "model": "Qwen/Qwen3.8-27B"},
    "runninghub": {"name": "RunningHub 海外", "base_url": "https://llm.runninghub.ai", "path_prefix": "/v1", "model": "google/gemini-3.8-flash"},
    "xiaomi": {"name": "Xiaomi MiMo", "base_url": "https://token-plan-cn.xiaomimimo.com", "path_prefix": "/v1", "model": "mimo-v2.5"},
    "minimax": {"name": "MiniMax 官方", "base_url": "https://api.minimaxi.com", "path_prefix": "/v1", "model": ""},
    "openai": {"name": "OpenAI", "base_url": "https://api.openai.com", "path_prefix": "/v1", "model": ""},
    "custom": {"name": "自定义", "base_url": "", "path_prefix": "/v1", "model": ""},
}
DEFAULT_PROXY = "http://127.0.0.1:7897"


class ExpandError(RuntimeError):
    """扩写失败，消息直接展示给用户。"""


def _blank(text) -> bool:
    return not str(text or "").strip()


def _load_raw() -> dict:
    try:
        data = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (FileNotFoundError, ValueError, OSError):
        return {}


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
    if env["api_key"]:
        item = _entry("env", raw)
        item.update(name="环境变量", slug="custom", has_key=True,
                    base_url=env["base_url"] or item["base_url"],
                    model=env["model"] or item["model"], api_key=env["api_key"])
        return {"active": "custom", "providers": [item], "env_only": True}
    items = [_entry(slug, raw) for slug in PRESETS]
    if active not in PRESETS:
        active = "grsai"
    for item in items:
        item.pop("api_key", None)
    return {"active": active, "providers": items, "env_only": False}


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
    CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text(
        json.dumps({"active": active if active in PRESETS else slug, "providers": providers},
                   ensure_ascii=False, indent=2),
        encoding="utf-8")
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
    return item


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


def _chat(messages: list, cfg: dict, *, timeout: float = 180.0) -> tuple[str, dict]:
    url = cfg["base_url"].rstrip("/") + cfg["path_prefix"] + "/chat/completions"
    body = {"model": cfg["model"], "messages": messages, "temperature": 0.8, "max_tokens": 3000, "stream": False}
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + cfg["api_key"]}
    proxy = cfg.get("proxy") or os.getenv("TELA_LLM_PROXY", "").strip()
    attempts = [proxy] if proxy else ["", DEFAULT_PROXY]
    last = None
    for i, address in enumerate(attempts):
        try:
            data = _post(url, body, headers, address, timeout)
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


BASE_RULES = """You rewrite short video ideas into MiniMax H3 generation prompts.

OUTPUT ONLY the prompt itself. No preamble, no explanation, no markdown code fences, no quotes around it.

Use exactly these three field names, in this order, each followed by its content:

integrated_multimodal_description: [Shot 1] ...
overall_soundscape: ...
non_diegetic_music: ...

Writing rules for integrated_multimodal_description:
- Write in English. Keep dialogue, lyrics and on-screen text exactly as the user gave them, wrapped in <d>[Language] ...</d> for speech, or "double quotes" for visible text.
- [Shot 1] carries no timestamp. Later shots start with a strictly increasing cut time inside the duration, e.g. "[Shot 2] At 00:03.500, the camera cuts to".
- Shot 1 opens with the visual style and the initial composition, e.g. "Live-action, cinematic, a medium-wide shot frames ...".
- Describe subjects, appearance, position, environment, props, actions, reactions, and their changes over time. Every sentence must be something the camera can see or the microphone can hear.
- Give speaking characters stable ids, e.g. "the middle-aged baker with a calm, slightly raspy voice (S1) says: <d>[English] First batch of the morning.</d>". Only characters that vocalize get an id.
- Camera motion must be a natural English phrase inside the shot: one of Zoom In/Out, Push In/Pull Out, Pan Left/Right, Truck Left/Right, Tilt Up/Down, Pedestal Up/Down, Arc Shot, Tracking Shot, Static Shot, Shake Slightly/Strongly, POV, Roll Clockwise/Counterclockwise, optionally extended with "with small amplitude"/"with large amplitude" and "at slow speed"/"at fast speed".
- Story must fit the requested duration; do not stack more actions than fit.

overall_soundscape: one continuous paragraph of 1-4 English sentences covering ambience, physical action sounds and non-verbal human sounds across the whole video. Never repeat dialogue or music here. Use N/A only when the user asks for complete silence.

non_diegetic_music: 1-3 English sentences about music only the audience hears, describing instrumentation, tempo, rhythm and dynamics. Never use mood adjectives. Use N/A when there is no such music.

If the user's brief is in Chinese, understand it and rewrite it in English. Never output Chinese explanation. Never invent brand logos, on-screen text or dialogue the user did not ask for."""

MODE_RULES = {
    "t2v": "Mode: T2VA (text only, no reference media). Build the complete audiovisual timeline from the brief.",
    "fl2va": ("Mode: FL2VA (first and last frame given). The prompt MUST begin with this exact alignment line, "
              "followed by one blank line:\n"
              "How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the "
              "0.00-second mark of the target video; Picture N aligns with the S.SS-second mark of the target video.\n"
              "Replace N with the index of the last shot and S.SS with the total duration formatted to two decimals. "
              "Picture 1 is the opening state, Picture 2 the ending state. Describe the continuous motion path between "
              "them: pose changes, object handling, composition and lighting transition. Prefer a single shot unless "
              "the user asks otherwise, and make the last shot end exactly on Picture 2."),
    "ref2va": ("Mode: Ref2VA (full reference). The prompt MUST contain these six sections in this exact order, each "
               "with its field name:\n"
               "subject_definitions: one line per referenced item, explaining what each label denotes and its role.\n"
               "summary: one short paragraph beginning with a bracketed task type such as [reference generation].\n"
               "retention_analysis: one line per label describing what is fully preserved, partially preserved, "
               "transferred or reused, for both visible content and audio.\n"
               "detailed_description: the full timeline, same shot/camera/speaker rules as below, and it must state "
               "exactly where each <Picture N>, <Video N> or <Audio N> actually appears.\n"
               "overall_soundscape: as below.\n"
               "non_diegetic_music: as below.\n"
               "Use <Subject N> for reusable visible content, <Picture N> for reference images, <Video N> for "
               "reference videos, <Audio N> for audio. Labels keep their meaning across all sections; never leave a "
               "label undefined or unused."),
}


def _system(mode: str) -> str:
    return BASE_RULES + "\n\n" + MODE_RULES.get(mode if mode in MODE_RULES else "t2v")


def _brief(mode: str, draft: str, seconds: float, size, refs: list) -> str:
    width, height = (size or [1280, 704])[:2]
    lines = [MODE_RULES.get(mode, MODE_RULES["t2v"]).split("\n")[0],
             "Duration: %.2f seconds" % float(seconds or 4),
             "Aspect ratio: %d:%d" % (int(width), int(height))]
    kinds = [str(k) for k in (refs or [])]
    if kinds:
        counts: dict[str, int] = {}
        names = {"image": "Picture", "video": "Video", "audio": "Audio"}
        for kind in kinds:
            label = names.get(kind, "Picture")
            counts[label] = counts.get(label, 0) + 1
            lines.append("<%s %d>: reference %s, selected by the user" % (label, counts[label], kind))
    lines += ["", "User brief (rewrite it, keep its intent):", draft.strip()]
    return "\n".join(lines)


def _clean(text: str, mode: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
        text = re.sub(r"```\s*$", "", text).strip()
    first = "subject_definitions:" if mode == "ref2va" else "integrated_multimodal_description:"
    index = text.find(first)
    if index > 0:
        text = text[index:]
    # 有些模型会把字段名写成 **integrated_multimodal_description:**
    text = re.sub(r"\*\*(subject_definitions|summary|retention_analysis|detailed_description|"
                  r"integrated_multimodal_description|overall_soundscape|non_diegetic_music)\*\*",
                  r"\1", text)
    return text.strip()


def _sections(text: str, mode: str) -> list:
    return re.findall(r"^(subject_definitions|summary|retention_analysis|detailed_description|"
                      r"integrated_multimodal_description|overall_soundscape|non_diegetic_music):",
                      text, re.M)


def expand(draft: str, *, mode: str = "t2v", seconds: float = 4.0, size=None,
           refs=None, previous: str | None = None, previous_draft: str | None = None,
           include_previous: bool = False,
           provider: str | None = None) -> dict:
    """把 draft 扩写成 H3 结构化提示词。返回 text / provider / model / usage 等。"""
    draft = str(draft or "").strip()
    if not draft:
        raise ExpandError("请先写下你的想法")
    if len(draft) > 4000:
        raise ExpandError("原稿太长了，请精简到 4000 字以内")
    mode = mode if mode in MODE_RULES else "t2v"
    cfg = resolve(provider)

    user = _brief(mode, draft, seconds, size, refs or [])
    if include_previous and str(previous or "").strip():
        # 修订模式：用户这次写的往往只是「增量」（上一版遇到小猫，这次只写「随后又碰到小狗」），
        # 所以把上一版扩写稿当基线保留，同时用上一版原稿理解他的原始意图与因果。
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

    messages = [{"role": "system", "content": _system(mode)},
                {"role": "user", "content": user}]
    started = time.time()
    text, usage = _chat(messages, cfg)
    text = _clean(text, mode)
    found = _sections(text, mode)
    if not found:
        stricter = [{"role": "system", "content": _system(mode)},
                    {"role": "user", "content": user +
                     "\n\nYour previous answer used the wrong format. Output only the prompt with the exact "
                     "field names, no commentary."}]
        text = _clean(_chat(stricter, cfg, timeout=180)[0], mode)
        found = _sections(text, mode)
    expected = 6 if mode == "ref2va" else 3
    return {
        "text": text,
        "provider": cfg["slug"],
        "model": cfg["model"],
        "usage": usage,
        "seconds": round(time.time() - started, 1),
        "sections": found,
        "complete": len(found) >= expected,
    }


def probe(slug: str | None = None) -> dict:
    """发一条最小请求，确认地址、模型和密钥都通。"""
    cfg = resolve(slug)
    started = time.time()
    text, usage = _chat([{"role": "user", "content": "Reply with the single word: ok"}], cfg, timeout=60)
    return {"ok": True, "provider": cfg["slug"], "model": cfg["model"],
            "reply": text[:120], "seconds": round(time.time() - started, 1), "usage": usage}
