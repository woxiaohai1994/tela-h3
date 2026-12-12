"""Shared hardware policy for setup, web UI and dispatch. Sizes are MiB."""
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent
LOCK = json.loads((ROOT / "models.lock.json").read_text(encoding="utf8"))
FAMILIES = {
    "int4": "INT4 / W4A8 · 通用省空间，推荐 RTX 30、40 系及小显存 50 系",
    "nvfp4": "NVFP4 / NVFP4A8 · RTX 50 系原生加速，两档共用权重，推荐 16 GB 以上",
    "int8": "INT8 · 对照画质，权重较大，建议 24 GB 以上的 30、40、50 系",
}
MODES = {"fl2va": "文生视频、单帧、首尾帧", "ref2va": "全能参考，多图、视频或音频"}
ADAPTERS = {
    "turbo4": ("fl2va", "minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors", "4 步，快速试稿"),
    "turbo8": ("fl2va", "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors", "8 步，首尾帧和常规生成"),
    "turbo4_ref2va": ("ref2va", "minimax_h3_ref2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors", "4 步，全能参考专用"),
    "turbo8_ref2va": ("ref2va", "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors", "8 步，全能参考专用"),
    "pika_fl2va": ("fl2va", "pika_h3_flex_fl2va_v1_bf16.safetensors", "6 步，文生视频、单帧和首尾帧加速"),
    "pika_ref2va": ("ref2va", "pika_h3_flex_ref2va_v1_bf16.safetensors", "6 步，多素材参考加速"),
}
# Keep public sampler names stable for saved jobs and external clients.
REF_TURBO = {"turbo4": "turbo4_ref2va", "turbo8": "turbo8_ref2va"}


def sampler_key(mode, weight):
    if mode == "ref2va":
        return next((k for k, v in REF_TURBO.items() if v == weight), weight)
    return weight


def adapter_key(mode, sampler):
    return REF_TURBO.get(sampler, sampler) if mode == "ref2va" else sampler


def reference_turbo(installed):
    return [k for k, weight in REF_TURBO.items() if weight in installed["adapters"]]


def render_profiles(mode, installed):
    """Resolve once per checkpoint type. Never substitute a weight for the other engine."""
    pika = "pika_" + mode
    preferences = {
        "preview": ("turbo4", pika, "turbo8"),
        "balanced": (pika, "turbo4", "turbo8"),
        "quality": ("turbo8", pika, "turbo4"),
    }
    return {
        key: next((s for s in order if adapter_key(mode, s) in installed["adapters"]), "none")
        for key, order in preferences.items()
    }


BASE = [k for k in LOCK if k.startswith(("text_encoders/", "vae/"))]


def detect():
    try:
        r = subprocess.run(["nvidia-smi", "--id=0", "--query-gpu=name,compute_cap,memory.total,driver_version",
                            "--format=csv,noheader,nounits"], capture_output=True, text=True,
                           timeout=5, check=True, creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        name, cc, mb, driver = map(str.strip, r.stdout.strip().split(","))
        return dict(name=name, cc=cc, mb=int(mb), driver=driver)
    except (ValueError, OSError, subprocess.SubprocessError):
        return dict(name="未识别 NVIDIA 显卡", cc="", mb=0, driver="")


def recommend(gpu):
    return "nvfp4" if gpu["cc"] in ("12.0","12.1") and gpu["mb"] >= 15000 else "int4"


def budget(mb):
    if not mb or mb >= 22000:
        return "auto"
    return next((f"{n}gb" for n in (16,12,8,6) if mb >= n*960), "6gb")


def free_target(mb):
    """定时任务开跑前要求的最低可用显存。

    真正决定这一单预算的是开跑那一刻的实时 free（见 vram_plan），
    这里只拦"别的程序正占着卡在干活"，不再死等总量的 80%——
    被占 6G 时 80% 永远等不到，任务会排一晚上不动。
    """
    return min(8192, max(6144, int(mb * 0.5)))


def checkpoint(mode, family):
    if mode not in MODES or family not in FAMILIES:
        raise ValueError("未知视频模式或模型")
    name = (f"minimax_h3_{mode}_pruned_int8_convrot" if family == "int8"
            else f"minimax-h3-{mode}-{family}")
    return "diffusion_models/" + name + ".safetensors"


def quant(family, fidelity):
    return {"int4":"w4a8", "int8":"int8",
            "nvfp4":"nvfp4a8" if fidelity=="high" else "nvfp4"}[family]


def installed(root, gpu):
    def present(key):
        path = root / key
        return path.is_file() and path.stat().st_size == LOCK[key]["size"]
    order = list(dict.fromkeys([recommend(gpu), *FAMILIES]))
    models = {m:[f for f in order if (f!="nvfp4" or gpu["cc"] in ("","12.0","12.1"))
                  and present(checkpoint(m,f))] for m in MODES}
    return dict(models=models, missing=[k for k in BASE if not present(k)],
                adapters=[key for key,(_,name,_) in ADAPTERS.items() if present("loras/"+name)],
                budget=os.getenv("TELA_VRAM_BUDGET") or budget(gpu["mb"]), gpu=gpu)
