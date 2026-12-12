# -*- coding: utf-8 -*-
"""
tela_runner.py — MiniMax-H3 / tela 命令行封装层

把 tela render 的四种生成模式封装成 Python 函数，供 WebUI 后端调用。

生成参数：
  1. 视频权重和适配器来自 hardware 与 models.lock.json。
  2. 显式传入 checkpoint、量化方式和 Spark 设置，避免依赖引擎默认预设。
  3. NVFP4 和 NVFP4A8 共用权重，可按任务切换。
  4. knots = sigma 调度，公式 sigma(t) = shift*t / (1 + (shift-1)*t)
     8-step turbo 用 shift=6、t=i/8；25-step base 用 shift=3、t=i/25
  5. --frames 只能是 1（静帧）或 17k+5
  6. 显式 WxH 必须是 32 的正整数倍
"""

from __future__ import annotations

import hardware as hw
import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
import vram_plan as vp
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

# ---------------------------------------------------------------- 路径配置

ROOT = Path(__file__).resolve().parent
TELA_EXE = ROOT / "bin" / "bin" / ("tela.exe" if os.name=="nt" else "tela")
GPU = hw.detect()
MODELS_DIR = ROOT / "models"
OUTPUT_DIR = ROOT / "output"
UPLOAD_DIR = ROOT / "uploads"
LOG_DIR = ROOT / "logs"

# 确保 ffmpeg 在 PATH 里（tela 编 mp4 必需）
_FFMPEG_BIN = ROOT / "bin" / "bin"
if _FFMPEG_BIN.is_dir():
    os.environ["PATH"] = str(_FFMPEG_BIN) + os.pathsep + os.environ.get("PATH", "")


# ---------------------------------------------------------------- 模型清单

@dataclass(frozen=True)
class Checkpoint:
    key: str
    filename: str
    desc: str
    # 该 checkpoint 支持的模态
    modes: tuple


CHECKPOINTS = {
    "image": Checkpoint(
        "image", "minimax-h3-image-nvfp4.safetensors",
        "高清静帧出图（H3-Image）", ("image",),
    ),
}

# LoRA 清单：key -> (文件名, 说明, 适用 checkpoint)
LORAS = {key: (name, desc, mode) for key, (mode, name, desc) in hw.ADAPTERS.items()}


# ---------------------------------------------------------------- 采样调度

def sigma(t: float, shift: float) -> float:
    """tela 的 flow shift 变换：sigma(t) = shift*t / (1 + (shift-1)*t)"""
    return shift * t / (1.0 + (shift - 1.0) * t)


def build_knots(steps: int, shift: float, precision: int = 6) -> str:
    """
    生成 --knots 的 CSV 值。

    实测反推的规律（已与官方文档三组数值逐位核对通过）：
      - 8-step turbo (shift=6)  → t = i/8，i 从 8 降到 0，共 9 个值
      - 25-step base (shift=3)  → t = i/25，共 26 个值
      - 4-step turbo (shift=6)  → t = i/4，共 5 个值（文档未给，本模块推导）
    最后一个值恒为 0.0。
    """
    vals = [sigma(i / steps, shift) for i in range(steps, -1, -1)]
    vals[-1] = 0.0
    out = []
    for v in vals:
        s = f"{v:.{precision}f}".rstrip("0")
        if s.endswith("."):
            s += "0"          # 保证至少一位小数：1.0 而不是 1
        out.append(s)
    return ",".join(out)


# 官方文档给出的三组 knots，用于自检
_DOC_KNOTS_8STEP = "1.0,0.976744,0.947368,0.909091,0.857143,0.782609,0.666667,0.461538,0.0"
_DOC_KNOTS_25STEP = ("1.0,0.986,0.972,0.957,0.940,0.923,0.905,0.885,0.864,0.842,0.818,"
                     "0.792,0.765,0.735,0.702,0.667,0.628,0.585,0.538,0.486,0.429,0.364,"
                     "0.290,0.207,0.111,0.0")


# 预设档位
KNOTS_TURBO_4 = build_knots(4, 6.0)      # 5 值
KNOTS_TURBO_8 = build_knots(8, 6.0)      # 9 值（应与 _DOC_KNOTS_8STEP 一致）
KNOTS_BASE_25 = build_knots(25, 3.0)     # 26 值（应与 _DOC_KNOTS_25STEP 一致）


# ---------------------------------------------------------------- 尺寸 / 帧数

# 16:9 / 9:16 / 1:1 的合法档位（均为 32 的倍数，接近 0.92 MP）
SIZE_PRESETS = {
    "16:9": [(1280, 704), (1024, 576), (1536, 864), (1920, 1056)],
    "9:16": [(736, 1312), (704, 1280), (576, 1024), (864, 1536), (1056, 1920)],
    "1:1":  [(960, 960), (1024, 1024), (1280, 1280)],
    "4:3":  [(1024, 768), (1280, 960)],
    "3:4":  [(768, 1024), (960, 1280)],
}

# 合法帧数：1（静帧）或 17k+5
VALID_FRAMES = [1, 5, 22, 39, 56, 73, 90, 124, 141, 243, 362, 481, 597]


def snap_frames(n: int) -> int:
    """把任意帧数向上吸附到合法的 17k+5 档位。"""
    if n <= 1:
        return 1
    if n <= 5:
        return 5
    k = -(-(n - 5) // 17)  # ceil
    return 17 * k + 5


def snap_size(w: int, h: int) -> tuple:
    """把宽高吸附到 32 的倍数。"""
    def _s(v):
        v = max(32, int(v))
        return int(round(v / 32.0)) * 32
    return _s(w), _s(h)


def frames_to_seconds(frames: int, fps: float = 24.0) -> float:
    return max(0.0, (frames - 1) / fps) if frames > 1 else 0.0


# ---------------------------------------------------------------- 结果结构

@dataclass
class RenderResult:
    ok: bool
    out_path: Optional[str] = None
    cmd: list = field(default_factory=list)
    seconds: float = 0.0
    stderr_tail: str = ""
    error: str = ""
    plan: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "ok": self.ok,
            "out_path": self.out_path,
            "cmd": " ".join(self.cmd),
            "seconds": round(self.seconds, 2),
            "stderr_tail": self.stderr_tail[-4000:],
            "error": self.error,
            "plan": self.plan,
        }


class TelaError(Exception):
    pass


# ---------------------------------------------------------------- 核心执行

from contextvars import ContextVar
studio_reserve = ContextVar("studio_reserve", default=None)


def studio_budget(free_mb, reserve_mb, configured):
    import re
    limit = max(6144, free_mb - max(512, int(reserve_mb)))
    if configured.lower() != "auto":
        match = re.fullmatch(r"([0-9]+)([mg])i?b", configured.lower())
        if not match:
            raise TelaError("无法识别本机显存上限")
        limit = min(limit, int(match[1]) * (1024 if match[2] == "g" else 1))
    # The reserve is a preference. Let the engine try its low-memory path.
    return str(limit) + "mb"


def _base_env(plan=None) -> dict:
    """预算按「真实可用显存 − 预留」算，而不是按显卡总量。

    传 MiB 直值（`11632mb`），不用 6/8/12/16 档位：档位只说明权重装不装得下，
    说不出"这一单装不装得下"。用户手动设了 TELA_VRAM_BUDGET 则以手动为准。
    """
    env = os.environ.copy()
    if "TELA_VRAM_BUDGET" not in os.environ:
        if plan and plan.get("budget_arg"):
            env["TELA_VRAM_BUDGET"] = plan["budget_arg"]
        else:
            env["TELA_VRAM_BUDGET"] = hw.budget(GPU["mb"])
    if studio_reserve.get() is not None:
        import scheduling
        gpu = scheduling.read_gpu()
        if not gpu:
            raise TelaError("启动前无法读取显存")
        env["TELA_VRAM_BUDGET"] = studio_budget(
            gpu["free_mb"], studio_reserve.get(), env["TELA_VRAM_BUDGET"])
    env["TELA_MODELS"] = str(MODELS_DIR)
    env["TELA_OUTPUT_DIR"] = str(OUTPUT_DIR)
    env["TELA_OVERWRITE"] = "1"
    env["TELA_PREVIEW_PROTO"] = "off"
    return env


def check_encoder_layout(path: Path) -> None:
    """Cheap structural check. Only a trusted digest verifies the tensor contents."""
    try:
        with path.open("rb") as f:
            size = os.fstat(f.fileno()).st_size
            n = int.from_bytes(f.read(8), "little")
            if not 0 < n <= min(size - 8, 100_000_000):
                raise ValueError("文件头长度异常")
            header = json.loads(f.read(n))
            end = max(v["data_offsets"][1] for k, v in header.items()
                      if k != "__metadata__")
            expected = 8 + n + end
            if size != expected:
                raise ValueError(f"文件头声明 {expected} 字节，实际 {size} 字节")
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
        raise TelaError(f"文本编码器异常 {path}，请核对官方 SHA-256。{exc}") from exc


def _utf8_prompt_args(args: list) -> list:
    """Windows 把非 ASCII 的 argv 按 ANSI 码页交给 tela.exe，中文提示词会变成
    乱码，条件等于丢失（画面退化成无关内容）。这类提示词改写进 UTF-8 文件，
    改传 --prompt @文件，引擎按 UTF-8 读取，语义正常。ASCII 提示词原样传递。"""
    out = [str(a) for a in args]
    for i, a in enumerate(out):
        if a not in ("--prompt", "--prompt-neg") or i + 1 >= len(out):
            continue
        value = out[i + 1]
        if value.startswith("@") or value.isascii():
            continue
        folder = ROOT / "downloads" / ".prompts"
        folder.mkdir(parents=True, exist_ok=True)
        cutoff = time.time() - 3600
        for stale in folder.glob("prompt-*.txt"):
            try:
                if stale.stat().st_mtime < cutoff:
                    stale.unlink()
            except OSError:
                pass
        path = folder / f"prompt-{uuid.uuid4().hex}.txt"
        path.write_text(value, encoding="utf-8", newline="\n")
        out[i + 1] = "@" + str(path)
    return out


def _quick_diag(env):
    """子进程一句话都没输出就退出时，额外探一下引擎本身能不能启动。"""
    out = []
    for label, args in (
        ("cmd-echo", [os.environ.get("COMSPEC", "cmd.exe"), "/c", "echo hi"]),
        ("--version", [str(TELA_EXE), "--version"]),
        ("tiny-render", [str(TELA_EXE), "render", "--prompt", "x", "--size", "320x320",
                         "--frames", "1", "--audio", "none",
                         "-o", str(LOG_DIR / "_diag_render.png")]),
    ):
        try:
            r = subprocess.run(args, capture_output=True, text=True, timeout=120,
                               env=env, cwd=str(ROOT), errors="replace")
            text = (r.stdout or "").strip() or (r.stderr or "").strip()
            out.append(f"{label}: rc={r.returncode} out={text[:400]!r}")
        except Exception as exc:
            out.append(f"{label}: EXC {type(exc).__name__}: {exc}")
    return "\n".join(out)


def _log_failure(cmd, env, rc, stderr_lines, stdout_lines, diag=""):
    """把一次失败的命令与环境落到 logs/tela_fail.log，避免只剩一个退出码。"""
    try:
        LOG_DIR.mkdir(exist_ok=True)
        shown = " ".join(str(c) for c in cmd)
        if len(shown) > 900:
            shown = shown[:900] + " …"
        with (LOG_DIR / "tela_fail.log").open("a", encoding="utf-8") as f:
            f.write(f"\n=== {time.strftime('%Y-%m-%d %H:%M:%S')} rc={rc} ===\n")
            f.write(f"cwd: {ROOT}\ncmd: {shown}\n")
            for key in ("TELA_MODELS", "TELA_VRAM_BUDGET", "TELA_PREVIEW_PROTO",
                        "TELA_OUTPUT_DIR", "TELA_CACHE", "CUDA_VISIBLE_DEVICES", "TEMP"):
                f.write(f"env {key}={env.get(key)!r}\n")
            f.write(f"PATH={env.get('PATH','')[:600]}\n")
            f.write(f"stderr_lines={len(stderr_lines)} stdout_lines={len(stdout_lines)}\n")
            for line in stdout_lines[-40:]:
                f.write("out| " + line + "\n")
            for line in stderr_lines[-40:]:
                f.write("err| " + line + "\n")
            if diag:
                f.write("--- diag ---\n" + diag + "\n")
    except OSError:
        pass


def run_tela(args: list, *, timeout: Optional[int] = None,
             on_progress: Optional[Callable[[str], None]] = None,
             cancel_flag: Optional[threading.Event] = None,
             plan: Optional[dict] = None,
             vram_budget: Optional[str] = None) -> RenderResult:
    """
    起子进程跑 tela render，实时回调 stderr 进度行。

    plan:    vram_plan.resolve() 的结果。给了就按它设预算、窗口与超时，
             并在跑完后把实测峰值/步速回写画像。
    timeout: 不给就用 plan 算出来的（按帧数和分辨率缩放，不再是写死的 3600）。
    """
    if not TELA_EXE.exists():
        raise TelaError(f"tela 可执行文件不存在: {TELA_EXE}")

    plan = plan or {}
    if vram_budget:
        # 失败自愈用：调用方指定本单的显存上限（MiB 字符串），覆盖规划值
        plan = dict(plan, budget_arg=str(vram_budget),
                    budget_mb=int(str(vram_budget).rstrip("mbM")))
    timeout = int(timeout or plan.get("timeout_s") or 3600)
    watch = vp.RateWatch(plan)
    stage = {"now": ""}
    stats, stop_peak = vp.peak_sampler(stage_of=lambda: stage["now"])
    used_before = plan.get("used_mb")

    encoder = MODELS_DIR / "text_encoders" / "qwen3vl_32b_minimax_h3_int8_convrot.safetensors"
    if encoder.exists():
        check_encoder_layout(encoder)
    cmd = [str(TELA_EXE), "render"] + _utf8_prompt_args(args)
    t0 = time.time()
    lines = []
    out_lines = []
    proc = None

    def done(res: RenderResult) -> RenderResult:
        """收尾：停采样、把这一单的真实表现写进画像（失败样本也写）。"""
        peak_all = stats.get("peak") or None
        step_peak = (stats.get("by_stage") or {}).get("step") or None
        stop_peak()
        res.plan = dict(plan)
        try:
            vp.record(mode=plan.get("mode", ""), size=plan.get("size") or (0, 0),
                      frames=plan.get("frames") or 0, refs=plan.get("refs") or 0,
                      steps=plan.get("steps") or 8, ok=res.ok, seconds=res.seconds,
                      plan=plan, peak_used_mb=peak_all, step_peak_mb=step_peak,
                      used_before_mb=used_before,
                      streamed=vp.streamed_of(res.stderr_tail), error=res.error,
                      log_tail=res.stderr_tail,
                      extra={"cmd": res.cmd})
        except Exception:
            pass
        return res

    try:
        env = _base_env(plan)
        if plan:
            budget = env["TELA_VRAM_BUDGET"]
            if budget != plan.get("budget_arg"):
                match = re.fullmatch(r"(\d+)([mg])i?b", budget.lower())
                plan.update(budget_arg=budget, budget_mb=(
                    int(match[1]) * (1024 if match[2] == "g" else 1) if match else None))
            note = "[plan] " + vp.describe(plan)
            lines.append(note)
            if on_progress:
                try:
                    on_progress(note, False)
                except Exception:
                    pass
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            cwd=str(ROOT),
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )

        def _pump():
            try:
                for line in proc.stderr:
                    line = line.rstrip("\n")
                    if not line:
                        continue
                    hud = is_hud_line(line)
                    # HUD 重绘行不进货到日志（一次渲染几千行），只喂给进度解析
                    if not hud:
                        lines.append(line)
                        if "[tela:perf]" in line and "ref_cache=" in line:
                            plan["ref_cache_report"] = line.split("ref_cache=", 1)[1].split()[0]
                    else:
                        d = parse_hud(line)
                        if d:
                            # 辅助行 `compute spark ...` 会盖掉当前主阶段，
                            # 它表示"正在算"，按 step 记，不能让阶段回退。
                            st = d.get("stage")
                            if st == "compute":
                                st = "step"
                            if st:
                                stage["now"] = st
                            watch.observe(d)
                    if on_progress:
                        try:
                            on_progress(line if hud else clean_ansi(line), hud)
                        except Exception:
                            pass
            except Exception:
                pass

        def _pump_stdout():
            # 不读 stdout 会让管道缓冲写满后阻塞子进程；顺带留下诊断线索。
            try:
                for line in proc.stdout:
                    line = line.rstrip("\n")
                    if line:
                        out_lines.append(line)
            except Exception:
                pass

        th_out = threading.Thread(target=_pump_stdout, daemon=True)
        th_out.start()

        th = threading.Thread(target=_pump, daemon=True)
        th.start()

        # 轮询取消标志
        deadline = t0 + timeout
        while proc.poll() is None:
            if cancel_flag is not None and cancel_flag.is_set():
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                return done(RenderResult(
                    ok=False, cmd=cmd, seconds=time.time() - t0,
                    stderr_tail="\n".join(lines[-60:]), error="已取消",
                ))
            if watch.reason:
                # 病态路径：某一组参数在这台机器上跑成了几十倍慢，
                # 继续等只会烧 GPU，直接中止并留下可读的原因。
                proc.kill()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    pass
                lines.append("[abort] " + watch.reason)
                return done(RenderResult(
                    ok=False, cmd=cmd, seconds=time.time() - t0,
                    stderr_tail="\n".join(lines[-60:]),
                    error=watch.reason + "，已中止",
                ))
            if time.time() > deadline:
                proc.kill()
                return done(RenderResult(
                    ok=False, cmd=cmd, seconds=time.time() - t0,
                    stderr_tail="\n".join(lines[-60:]),
                    error=f"超时（{timeout} 秒）",
                ))
            time.sleep(0.3)

        th.join(timeout=5)
        th_out.join(timeout=2)
        # stdout 也收一下（doctor/--help 用 stdout，render 正常为空）
        try:
            if proc.stdout:
                proc.stdout.close()
        except Exception:
            pass

        rc = proc.returncode
        tail = "\n".join(lines[-80:])
        if rc != 0:
            diag = ""
            if not lines and not out_lines:
                diag = _quick_diag(env)
            _log_failure(cmd, env, rc, lines, out_lines, diag)
            err = f"tela 退出码 {rc}"
            extra = tail or "\n".join(out_lines[-20:])
            if extra:
                err = f"{err}｜{extra.strip().splitlines()[-1][:160]}"
            return done(RenderResult(
                ok=False, cmd=cmd, seconds=time.time() - t0,
                stderr_tail=tail or "\n".join(out_lines[-40:]), error=err,
            ))
        # 成功：回填实际产出路径（tela 可能按自己的规则改了文件名）
        real = _find_output(lines)
        return done(RenderResult(ok=True, cmd=cmd, seconds=time.time() - t0,
                                 stderr_tail=tail, out_path=real))
    except Exception as e:
        if proc and proc.poll() is None:
            try:
                proc.kill()
            except Exception:
                pass
        return done(RenderResult(ok=False, cmd=cmd, seconds=time.time() - t0,
                                 stderr_tail="\n".join(lines[-60:]),
                                 error=f"{type(e).__name__}: {e}"))


# ---------------------------------------------------------------- 公共参数

def _new_out_path(ext: str, prefix: str = "h3") -> Path:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    ts = time.strftime("%Y%m%d_%H%M%S")
    return OUTPUT_DIR / f"{prefix}_{ts}_{uuid.uuid4().hex[:6]}{ext}"


_OUT_RE = re.compile(r"\bout=(?P<path>[^\s]+?\.(?:mp4|png|webp))", re.I)
# 开 HUD（--preview on）后 tela 不再打印 `clip ... out=`，改打 `saved <path>` 纯文本行
_SAVED_RE = re.compile(r"^\s*saved\s+(?P<path>.+?\.(?:mp4|png|webp))\s*$", re.I)


def _find_output(lines: list) -> Optional[str]:
    """从 tela 日志里抓实际产出路径。

    关 HUD 时 tela 打印 `clip i=1/1 ... out=F:\\...\\xxx.mp4 ...`；
    开 HUD（--preview on）时改打 `saved <path>`。
    以日志为准比用预期路径更可靠（tela 可能改文件名/加后缀）。
    """
    for line in reversed(lines):
        m = _OUT_RE.search(line) or _SAVED_RE.search(line)
        if not m:
            continue
        raw = m.group("path").strip().strip('"').strip("'")
        p = Path(raw)
        if not p.is_absolute():
            p = ROOT / raw
        if p.exists():
            return str(p)
    return None


def _resolve_ckpt(key: str) -> str:
    ck = CHECKPOINTS.get(key)
    if not ck:
        raise TelaError(f"未知的 checkpoint: {key}（可选: {list(CHECKPOINTS)}）")
    p = MODELS_DIR / "diffusion_models" / ck.filename
    if not p.exists():
        raise TelaError(f"模型文件缺失: {p}")
    return ck.filename


def _resolve_lora(key: Optional[str], mode: str) -> list:
    """
    返回 --lora 参数列表。key=None 表示不挂 LoRA。

    NVFP4 是预量化 self-contained checkpoint，不能用 :fold 折叠 LoRA，
    必须用 :branch（运行时保留 BF16 branch）。实测确认。
    """
    if not key or key == "none":
        return ["--lora", "none"]
    name, _desc, ck = LORAS[key]
    p = MODELS_DIR / "loras" / name
    if not p.exists():
        raise TelaError(f"LoRA 文件缺失: {p}")
    if ck != mode:
        raise TelaError(f"LoRA {key} 适用于 {ck}，不能用于 {mode}")
    return ["--lora", "none", "--lora", f"{name}:1.0:branch"]


def video_weights(mode, family=None):
    options = hw.installed(MODELS_DIR,GPU)["models"][mode]
    family = family or next(iter(options),None)
    if family not in options:
        raise TelaError(f"未安装兼容的 {mode} {family or ''} 权重，请运行安装助手")
    return Path(hw.checkpoint(mode,family)).name, family


def _quant_args(fidelity="fast",family="nvfp4"):
    return ["--quant", "dit="+hw.quant(family,fidelity), "--quant", "vae-video-dec=int8"]


def _video_plan(mode, size, frames, lora, family, fidelity, kw, refs=0):
    profile = kw.pop("render_profile", None)
    return vp.resolve(mode=mode, size=size, frames=frames, refs=refs,
                      steps=vp.STEPS.get(lora, 8), allow_window=mode != "fl2va",
                      render_profile=profile, memory_retry=kw.pop("memory_retry", False),
                      fp4_capable=(family == "nvfp4" and fidelity == "fast"
                                   and GPU.get("cc") in ("12.0", "12.1")))


def _video_args(plan):
    args = vp.window_args(plan)
    if plan.get("fp4_attention"):
        args += ["--quant", "attn=fp4"]
    if plan.get("dna"):
        args += ["--ref-cache", "dna"]
    return args


# ---------------------------------------------------------------- 四种模式

# Pika's raw times are [1000, 750, 500, 250, 100, 40, 0].
# Tela takes shifted video sigmas and derives the audio clock from --shift.
# LCM re-noises the clean prediction between steps, unlike Euler.
KNOTS_PIKA_6 = ",".join(f"{sigma(t / 1000, 12):.9g}" for t in (1000, 750, 500, 250, 100, 40, 0))


def video_sampling(mode, lora):
    lora = hw.sampler_key(mode, lora)
    adapter = _resolve_lora(hw.adapter_key(mode, lora), mode)
    if lora in ("pika_fl2va", "pika_ref2va"):
        sampler, shift, knots = "lcm", "12/3", KNOTS_PIKA_6
    else:
        sampler, shift = "euler", "6/3"
        knots = {"turbo4": KNOTS_TURBO_4, "turbo8": KNOTS_TURBO_8}.get(lora, KNOTS_BASE_25)
    return [*adapter, "--sampler", sampler, "--cfg", "1.0", "--shift", shift, "--knots", knots]


def run_t2v(prompt: str, *, size=(1280, 704), frames: int = 73, seed: int = -1,
            lora: str = "turbo4", audio: str = "generate",
            fidelity: str = "fast", out_path: Optional[str] = None,
            **kw) -> RenderResult:
    """文生视频（FL2VA，零参考）。"""
    ck, family = video_weights("fl2va",kw.pop("family",None))
    frames = snap_frames(frames)
    w, h = snap_size(*size)
    out = Path(out_path) if out_path else _new_out_path(".mp4", "t2v")
    plan = _video_plan("t2v", (w, h), frames, lora, family, fidelity, kw)

    args = [
        "--models", MODELS_DIR,
        "--checkpoint", ck,
        *_quant_args(fidelity,family),
        "--spark", "on",
        *video_sampling("fl2va", lora),
        "--size", f"{w}x{h}", "--frames", frames,
        *_video_args(plan),
        "--audio", audio, "--seed", seed,
        "--preview", "on",
        "--prompt", prompt,
        "-o", out,
    ]
    return run_tela(args, plan=plan, **kw)


def run_ref2va(prompt: str, refs: list, *, size=(1280, 704), frames: int = 73,
               seed: int = -1, audio: str = "generate", fidelity: str = "fast",
               lora: str = "pika_ref2va", out_path: Optional[str] = None,
               **kw) -> RenderResult:
    """
    参考生视频 / 图生视频 / 多参考合成（Ref2VA）。

    refs: [(路径, 尺寸后缀或None), ...]
          图片 → 提示词里用 <Picture 1..N>
          视频 → <Video 1>；音频 → <Audio 1>
    """
    if not refs:
        raise TelaError("ref2va 至少需要一个参考素材")
    ck, family = video_weights("ref2va",kw.pop("family",None))
    frames = snap_frames(frames)
    w, h = snap_size(*size)
    out = Path(out_path) if out_path else _new_out_path(".mp4", "ref2va")
    plan = _video_plan("ref2va", (w, h), frames, lora, family, fidelity, kw, refs=len(refs))

    args = [
        "--models", MODELS_DIR,
        "--checkpoint", ck,
        *_quant_args(fidelity,family),
        "--spark", "on",
        *video_sampling("ref2va", lora),
    ]

    for r in refs:
        if isinstance(r, (tuple, list)):
            path, suffix = r[0], (r[1] if len(r) > 1 else None)
        else:
            path, suffix = r, None
        spec = str(path)
        if suffix:
            spec += f":{suffix}"
        args += ["--ref", spec]

    args += [
        "--size", f"{w}x{h}", "--frames", frames,
        *_video_args(plan),
        "--audio", audio, "--seed", seed,
        "--preview", "on",
        "--prompt", prompt,
        "-o", out,
    ]
    return run_tela(args, plan=plan, **kw)


def run_fl2va_keyframes(prompt: str, *, first_frame: Optional[str] = None,
                        last_frame: Optional[str] = None, frames: int = 124,
                        size: Optional[tuple] = None, seed: int = -1,
                        audio: str = "generate", lora: str = "turbo8",
                        fidelity: str = "fast", out_path: Optional[str] = None,
                        **kw) -> RenderResult:
    """
    首尾帧过渡（FL2VA）。

    first == last → 无缝循环；只给 first → 图生视频；只给 last → 尾帧到达。
    与 --ref 图片/视频互斥，--frames 必须 >= 5。
    """
    if not first_frame and not last_frame:
        raise TelaError("首尾帧模式至少需要 first_frame 或 last_frame")
    ck, family = video_weights("fl2va",kw.pop("family",None))
    frames = max(5, snap_frames(frames))
    out = Path(out_path) if out_path else _new_out_path(".mp4", "fl2va")
    # 首尾帧和 --keyframe-until 不在 windowed MultiDiffusion 的支持范围内，
    # 所以这个模式不切段，只靠预算和分辨率保。
    plan = _video_plan("fl2va", size or (1280, 704), frames, lora, family, fidelity,
                       kw, refs=sum(map(bool, (first_frame, last_frame))) if kw.get("render_profile") else 0)

    args = [
        "--models", MODELS_DIR,
        "--checkpoint", ck,
        *_quant_args(fidelity,family),
        "--spark", "on",
        *video_sampling("fl2va", lora),
        *_video_args(plan),
        "--frames", frames,
        "--audio", audio, "--seed", seed,
        "--preview", "on",
    ]
    if first_frame:
        args += ["--first-frame", first_frame]
    if last_frame:
        args += ["--last-frame", last_frame]
    if size:
        w, h = snap_size(*size)
        args += ["--size", f"{w}x{h}"]
    args += ["--prompt", prompt, "-o", out]
    return run_tela(args, plan=plan, **kw)


def run_image(prompt: str, *, ref: Optional[str] = None, ref_size: str = "640x768",
              size=(1728, 2368), seed: int = -1, fidelity: str = "fast",
              out_path: Optional[str] = None, **kw) -> RenderResult:
    """
    静帧出图（H3-Image）。

    输出 .png，tela 会自动设 --frames 1 --audio none --image-vae auto。
    size 上限约 3552x4736（16.82 MP）。
    """
    ck = _resolve_ckpt("image")
    w, h = snap_size(*size)
    out = Path(out_path) if out_path else _new_out_path(".png", "img")
    plan = vp.resolve(mode="image", size=(w, h), frames=1, steps=vp.STEPS["none"],
                      allow_window=False)

    args = [
        "--models", MODELS_DIR,
        "--checkpoint", ck,
        *_quant_args(fidelity),
        "--spark", "on",
        "--lora", "none",
        "--image-vae", "auto",
        "--frames", "1", "--audio", "none",
        "--seed", seed,
        "--preview", "on",
    ]
    if ref:
        args += ["--ref", f"{ref}:{ref_size}"]
    args += ["--size", f"{w}x{h}", "--prompt", prompt, "-o", out]
    return run_tela(args, plan=plan, **kw)


# ---------------------------------------------------------------- 提示词工具

PROMPT_TEMPLATE = """subject_definitions:
<Subject 1>: 描述主体，保留自 <Picture 1> 的脸型、发型、肤色。

summary:
[reference generation] 一句话概括镜头类型与场景。

retention_analysis:
<Subject 1> (throughout [Shot 1]): face, identity, natural skin, and hair fully_preserved from <Picture 1>.

detailed_description:
[Shot 1] 详细描述画面内容、动作、镜头运动、台词用 <d>[中文] ...</d> 包裹。

overall_soundscape: 环境声描述。

non_diegetic_music: N/A
"""


def expand_refs(prompt: str, assets: list) -> str:
    """
    把界面上的 @图1 / @视频1 / @音频1 标签翻译成 H3 认的
    <Picture 1> / <Video 1> / <Audio 1>。

    assets: [{"kind": "image"|"video"|"audio", "path": "..."} , ...]
            顺序即编号顺序。
    """
    out = prompt
    counters = {"image": 0, "video": 0, "audio": 0}
    label = {"image": "Picture", "video": "Video", "audio": "Audio"}
    cn = {"image": "图", "video": "视频", "audio": "音频"}
    for a in assets:
        k = a.get("kind", "image")
        counters[k] = counters.get(k, 0) + 1
        tag = f"<{label[k]} {counters[k]}>"
        for pat in (f"@{cn[k]}{counters[k]}", f"@{cn[k]}{counters[k]} ",
                    f"@{label[k]}{counters[k]}"):
            out = out.replace(pat.strip(), tag)
    return out


LABEL = {"image": "Picture", "video": "Video", "audio": "Audio"}


# ---------------------------------------------------------------- HUD 进度解析

_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
_BAR_CHARS = "█▓▒░·"


def clean_ansi(s: str) -> str:
    """去掉 ANSI 转义和回车，返回可读文本。"""
    return _ANSI_RE.sub("", s).replace("\r", "").replace("\x08", "")


def is_hud_line(raw: str) -> bool:
    """HUD 重绘行（含 ANSI 控制码）不进货到日志，只用于解析进度。"""
    return "\x1b[" in raw or raw.lstrip().startswith(("▀", "░", "▒", "▓", "█"))


_STEP_RE = re.compile(r"\b(?:step|done)\s+(\d+)/(\d+)")
_BLOCK_RE = re.compile(r"(\d+)/(\d+)\s+blocks")
_ETA_RE = re.compile(r"([\d.]+)\s*s\s*/\s*~?([\d.]+)\s*s")
_ELAPSED_RE = re.compile(r"([\d.]+)\s*s\s*$")
_SPS_RE = re.compile(r"([\d.]+)\s*s/step")
_STAGE_RE = re.compile(r"^\s*([a-z]+)\b")


def parse_hud(raw: str) -> Optional[dict]:
    """
    解析 tela HUD 的一行，返回结构化进度；解析不出返回 None。

    tela HUD 主进度行形如：
        ▀▀▀  step 2/4   ███▓▒░···    18.4 s / ~32 s
        ░▒▓█ loading    ██▓▒░·····   11/50 blocks · 0.6 s / ~3 s · <file>
        ▀▀▀  decode     ████▓▒░··    30.2 s
    辅助行：
        ▀▀▀  compute    spark 20% · 1.9 s/step · 467 TOPS
    """
    s = clean_ansi(raw).strip()
    if not s:
        return None
    body = s.lstrip("▀░▒▓█ \t")
    m = _STAGE_RE.match(body)
    if not m:
        return None
    stage = m.group(1)
    if stage not in ("loading", "encode", "step", "decode", "done", "compute",
                     "vram", "tela", "saved", "render"):
        return None

    out: dict = {"stage": stage}
    ms = _STEP_RE.search(body)
    if ms:
        out["step"] = int(ms.group(1))
        out["steps"] = int(ms.group(2))
    mb = _BLOCK_RE.search(body)
    if mb:
        out["block"] = int(mb.group(1))
        out["blocks"] = int(mb.group(2))
    me = _ETA_RE.search(body)
    if me:
        out["elapsed"] = float(me.group(1))
        out["stage_eta"] = float(me.group(2))
    else:
        mel = _ELAPSED_RE.search(body)
        if mel:
            out["elapsed"] = float(mel.group(1))
    mp = _SPS_RE.search(body)
    if mp:
        out["sec_per_step"] = float(mp.group(1))

    # 进度条本身的填充比例（比 step 计数更细）
    bar = "".join(ch for ch in body if ch in _BAR_CHARS)
    if len(bar) >= 8:
        filled = sum(1 for ch in bar if ch in "█▓▒")
        out["bar"] = round(filled / len(bar), 4)
    return out


# 整体进度的阶段权重（占整单比例）。首个任务用这套，之后按实际耗时自适应。
STAGE_WEIGHTS = {
    "loading": 0.08,
    "encode": 0.22,
    "step": 0.52,
    "decode": 0.13,
    "done": 0.05,
}
STAGE_ORDER = ["loading", "encode", "step", "decode", "done"]
STAGE_CN = {
    "loading": "加载模型", "encode": "理解提示词", "step": "生成画面",
    "decode": "解码", "done": "收尾", "saved": "写文件", "render": "渲染",
}


def overall_progress(stage: str, frac: float) -> float:
    """阶段 + 阶段内比例 → 整体百分比 0..1。"""
    if stage not in STAGE_WEIGHTS:
        return 0.0
    done = 0.0
    for s in STAGE_ORDER:
        if s == stage:
            return min(1.0, done + STAGE_WEIGHTS[s] * max(0.0, min(1.0, frac)))
        done += STAGE_WEIGHTS[s]
    return 1.0


def expand_refs_selected(prompt: str, all_assets: list, ref_ids: list) -> str:
    """
    提交用：按「本次选中的顺序」重新编号，再翻译成 H3 token。

    界面上的 @图N 是素材库全局编号（按上传时间），但传给 tela 的 --ref
    只包含本次选中的素材，顺序是用户点选顺序。所以必须按选中顺序重编号，
    否则 <Picture N> 会指向错误的素材。

    all_assets: assets.list() 的结果，每项含 id / kind / tag（全局标签）
    ref_ids:    本次选中的 asset id，顺序即 --ref 顺序

    引用了未选中的素材时抛 TelaError，由调用方转成 400 提示用户。
    """
    by_id = {a["id"]: a for a in all_assets}
    tag2id = {a["tag"]: a["id"] for a in all_assets}

    counters = {"image": 0, "video": 0, "audio": 0}
    token_of: dict = {}
    for aid in ref_ids:
        a = by_id.get(aid)
        if not a:
            raise TelaError(f"素材不存在: {aid}")
        k = a["kind"]
        counters[k] += 1
        token_of[aid] = f"<{LABEL[k]} {counters[k]}>"

    def replace_tag(match):
        tag = match.group(0)
        aid = tag2id.get(tag)
        if aid is None:
            raise TelaError(f"提示词引用的素材不存在: {tag}")
        if aid not in token_of:
            raise TelaError(f"提示词引用了未选中的素材 {tag}，请先选中它或删掉这个标签")
        return token_of[aid]

    # 一次匹配完整编号，避免 @图1 抢先替换 @图10 的前缀。
    return re.sub(r"@(?:图|视频|音频)[0-9]+", replace_tag, prompt)


# ---------------------------------------------------------------- 自检

def selftest() -> int:
    """不需要模型就能跑的参数层自检。"""
    ok = True
    print("== knots 自检（对照官方文档数值）==")
    # 文档 8-step 写 6 位小数、25-step 只写 3 位，所以按 3 位容差比对
    for name, got, want in (
        ("8-step shift6", KNOTS_TURBO_8, _DOC_KNOTS_8STEP),
        ("25-step shift3", KNOTS_BASE_25, _DOC_KNOTS_25STEP),
    ):
        g = [float(x) for x in got.split(",")]
        w = [float(x) for x in want.split(",")]
        match = len(g) == len(w) and all(abs(a - b) < 1e-3 for a, b in zip(g, w))
        print(f"  {'OK ' if match else 'FAIL'} {name}（{len(g)} 值）: {got}")
        if not match:
            print(f"       期望: {want}")
            ok = False

    print(f"  -- 4-step shift6（文档未给，本模块推导）: {KNOTS_TURBO_4}")

    print("== 帧数吸附 ==")
    for n in (1, 3, 10, 73, 100, 200, 300, 600):
        print(f"  {n:>4} -> {snap_frames(n)}")
    assert snap_frames(1) == 1
    assert snap_frames(73) == 73
    assert all((snap_frames(n) - 5) % 17 == 0 for n in range(2, 620))

    print("== 尺寸吸附 ==")
    for wh in ((1280, 704), (1281, 705), (700, 1300)):
        print(f"  {wh} -> {snap_size(*wh)}")
    assert all(v % 32 == 0 for v in snap_size(1281, 705))

    print("== 提示词标签翻译 ==")
    p = expand_refs("把 @图1 的脸换到 @视频1 的人身上，配 @音频1 的声音",
                    [{"kind": "image", "path": "a.png"},
                     {"kind": "video", "path": "b.mp4"},
                     {"kind": "audio", "path": "c.wav"}])
    print(f"  {p}")
    assert "<Picture 1>" in p and "<Video 1>" in p and "<Audio 1>" in p

    print("== 环境 ==")
    print(f"  tela:   {TELA_EXE}  {'OK' if TELA_EXE.exists() else 'MISSING'}")
    print(f"  models: {MODELS_DIR}")
    print(hw.installed(MODELS_DIR,GPU))
    for k, (fn, desc, ck) in LORAS.items():
        p = MODELS_DIR / "loras" / fn
        sz = p.stat().st_size / 1024 ** 3 if p.exists() else 0
        print(f"    lora[{k:11}] {sz:5.2f} GB  {desc}")
    print(f"\n{'全部通过' if ok else '有失败项'}")
    return 0 if ok else 1


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "selftest":
        sys.exit(selftest())
    print(__doc__)
    print("用法: python tela_runner.py selftest")
