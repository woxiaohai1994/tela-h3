# -*- coding: utf-8 -*-
"""vram_plan.py — 显存规划、实测画像与病态判定。

设计前提：不加载权重、不额外跑推理。数据只有三个来源，全部免费：

  1. 开跑前一次 nvidia-smi：真实可用显存（不是显卡总量）
  2. 渲染过程中每 3 秒采样一次显存占用：得到这一单的真实峰值
  3. 引擎自己 stderr 里的 streamed_blocks 与分步耗时

三者合成「输入参数 → 实际峰值 / 每帧耗时」的画像。冷启动用保守公式
（标记 rough），跑几单后自动收敛到本机实测值。

核心约定：
  - 默认用 MiB 直传动态预算，画质优先且显存充足时允许引擎自行规划。
  - 峰值 = 基线占用（系统/浏览器/其它软件）+ 常驻权重 + 激活值。
    基线由开跑前的 used_mb 得到，所以别的软件多占 6G 会自动反映进预算。
  - 短片默认交给引擎决定是否分段，首尾帧不启用窗口。
"""

from __future__ import annotations

import json
import os
import re
import statistics
import subprocess
import threading
import time
from pathlib import Path
from typing import Optional

ROOT = Path(__file__).resolve().parent
MODELS_DIR = ROOT / "models"
PROFILE = ROOT / "vram_profile.jsonl"

# 显存下限：引擎在这个量级还能跑（6gb 档 7/50 常驻）
FLOOR_MB = 6144
# 系统 / 驱动 / 桌面抖动余量。读数本身有滞后，不能贴着用。
SLACK_MB = 512
# 安全水位：预测峰值不得超过可用显存的这个比例
TARGET = 0.94
# 激活值先验（MiB / 每百万像素·每帧），以及固定缓冲（文本编码器卸载后残留、
# VAE 解码、引擎工作区）。由实测 597 帧单趟反推：1800 + 3.6×Mpx·帧 ≈ 3.7G。
ACT_PER_MPX_FRAME = 3.6
ACT_FIXED = 1800
# 每张参考图带来的额外缓冲（参考编码缓存 + 序列长度）
REF_MB = 700
# 每帧耗时先验：0.9 MP、8 步基准。实测 4 步 1280×704 是 0.30–0.50 秒/帧，
# 换算到 8 步约 0.64，所以先验按 0.64 起（宁可高估，别把正常任务判成病态）。
SPF_PRIOR = 0.64
VALID_FRAMES = [1, 5, 22, 39, 56, 73, 90, 124, 141, 243, 362, 481, 600]
STEPS = {"turbo4": 4, "turbo4_ref2va": 4, "turbo8": 8, "turbo8_ref2va": 8,
         "pika_fl2va": 6, "pika_ref2va": 6, "none": 25}

_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
_lock = threading.Lock()
# 最近一次读显卡失败的原因。读数失败会把预算退化成"总量的 80%"，
# 这种静默降级必须能被看见，否则排查时只会看到一堆莫名其妙的失败。
LAST_ERROR = {"text": ""}


# ---------------------------------------------------------------- 显卡读数

def read_gpu() -> dict:
    """真实显存读数。读不到返回 {}（调用方按保守值兜底）。

    nvidia-smi 在个别情况下会偶发返回非零（驱动忙、别的进程刚建了上下文），
    所以先重试一次，再退到 scheduling 里已经跑通的那份实现——两处都失败
    才认定为真的读不到。
    """
    for _ in range(2):
        try:
            r = subprocess.run(
                ["nvidia-smi", "--id=0",
                 "--query-gpu=name,memory.total,memory.used,memory.free",
                 "--format=csv,noheader,nounits"],
                capture_output=True, text=True, timeout=3,
                creationflags=_NO_WINDOW)
            if r.returncode != 0:
                LAST_ERROR["text"] = (f"nvidia-smi rc={r.returncode} "
                                      f"{(r.stderr or r.stdout or '').strip()[:120]}")
                time.sleep(0.4)
                continue
            name, total, used, free = [x.strip() for x in r.stdout.strip().split(",")]
            total, used, free = int(total), int(used), int(free)
            if total > 0 and 0 <= used <= total and 0 <= free <= total:
                LAST_ERROR["text"] = ""
                return dict(name=name, total_mb=total, used_mb=used, free_mb=free)
            LAST_ERROR["text"] = f"读数异常 total={total} used={used} free={free}"
        except Exception as exc:
            LAST_ERROR["text"] = f"{type(exc).__name__}: {exc}"
        time.sleep(0.4)
    try:
        import scheduling
        g = scheduling.read_gpu()
        if g:
            LAST_ERROR["text"] = ""
            return dict(name=g["name"], total_mb=g["total_mb"],
                        used_mb=g["used_mb"], free_mb=g["free_mb"])
        LAST_ERROR["text"] += " / scheduling 也没读到"
    except Exception as exc:
        LAST_ERROR["text"] += f" / scheduling: {type(exc).__name__}: {exc}"
    return {}


def snap_frames(n: int) -> int:
    """帧数只能是 1（静帧）或 17k+5，这里按公式向上吸附，不用预设列表。"""
    n = max(1, int(n))
    if n <= 1:
        return 1
    if n <= 5:
        return 5
    k = -(-(n - 5) // 17)
    return 17 * k + 5


def snap_window(n: int) -> int:
    """窗口长度必须是 17k+5，且至少 39 帧（两段才有意义）。"""
    n = max(39, int(n))
    k = -(-(n - 5) // 17)
    return min(VALID_FRAMES[-1], 17 * k + 5)


def weights_mb(cmd: Optional[list] = None) -> float:
    """按 checkpoint 文件大小估算全量权重。纯磁盘 stat，毫秒级。"""
    name = None
    if cmd:
        for i, a in enumerate(cmd[:-1]):
            if a == "--checkpoint":
                name = cmd[i + 1]
                break
    if not name:
        return 11700.0
    p = MODELS_DIR / "diffusion_models" / Path(name).name
    try:
        return p.stat().st_size / (1024 * 1024)
    except OSError:
        return 11700.0


# ---------------------------------------------------------------- 实测画像

def _read_samples() -> list:
    if not PROFILE.is_file():
        return []
    rows = []
    try:
        with PROFILE.open(encoding="utf-8", errors="replace") as f:
            for line in f:
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                if isinstance(r, dict) and r.get("k") is not None:
                    rows.append(r)
    except OSError:
        return []
    return rows


def record(*, mode: str, size, frames: int, refs: int, steps: int,
           ok: bool, seconds: float, plan: dict, peak_used_mb: Optional[int],
           used_before_mb: Optional[int], streamed: Optional[str],
           error: str = "", extra: Optional[dict] = None,
           step_peak_mb: Optional[int] = None, log_tail: str = "") -> None:
    """把一单的真实表现写进画像。失败样本也记（失败也是有信息的）。

    激活值只用采样阶段的峰值算：加载和编码阶段含文本编码器，会把激活值算大。
    """
    w, h = int(size[0]), int(size[1])
    mpix = w * h / 1e6
    total = weights_mb(extra.get("cmd") if extra else None)
    st, tot = None, 50
    if streamed and "/" in str(streamed):
        try:
            st, tot = [int(x) for x in str(streamed).split("/")[:2]]
        except ValueError:
            st = None
    resident = total * (tot - st) / tot if st is not None else total
    act = None
    k = None
    head = step_peak_mb or peak_used_mb
    if head and used_before_mb and mpix * frames > 0:
        act = head - used_before_mb - resident
        if act > 0:
            k = round(act / (mpix * frames), 3)
    row = dict(
        ts=round(time.time(), 1), device=(read_gpu().get("name") or ""),
        mode=mode, w=w, h=h, frames=frames, refs=refs, steps=steps, ok=bool(ok),
        seconds=round(seconds, 2),
        budget_mb=plan.get("budget_mb"), peak_used_mb=peak_used_mb,
        step_peak_mb=step_peak_mb,
        used_before_mb=used_before_mb, free_before_mb=plan.get("free_mb"),
        resident_mb=round(resident, 1), streamed=streamed,
        act_mb=None if act is None else round(act, 1),
        k=k, window=plan.get("window_frames") or 0, error=error[:200],
        dit_s=metric_of(log_tail, "dit"), enc_s=metric_of(log_tail, "enc"),
        pid=os.getpid(),
        env_debug={k: v for k, v in os.environ.items()
                   if "CUDA" in k or "NVIDIA" in k or k.startswith("TELA")},
    )
    try:
        with _lock:
            with PROFILE.open("a", encoding="utf-8") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
    except OSError:
        pass


def _near(rows: list, mode: str, mpix: float, frames: int) -> list:
    out = []
    for r in rows:
        if r.get("mode") != mode or not r.get("ok"):
            continue
        rm = (r.get("w") or 0) * (r.get("h") or 0) / 1e6
        if rm <= 0:
            continue
        if abs(rm / mpix - 1) > 0.35:
            continue
        if abs((r.get("frames") or 1) / max(1, frames) - 1) > 3.0:
            continue
        out.append(r)
    return out[-40:]


def act_model(mode: str, mpix: float, frames: int, refs: int = 0) -> tuple:
    """估算这一单的临时缓冲（激活 + 解码），只用于两个判断：

      1. 峰值会不会物理上装不下（决定是否分段）
      2. 给用户一个"预计占用"的说明

    实测发现引擎会把总占用顶到预算附近，帧数变化主要是把预算在
    "常驻权重"和"临时缓冲"之间重新分配（597 帧单趟常驻 42/50，
    260 帧单趟常驻 32/50，两者峰值都是 14.6G）。所以这里取保守线性估值，
    不再试图从运行数据反解——那些数字会被引擎的自适应搅在一起。
    """
    return ACT_FIXED + ACT_PER_MPX_FRAME * mpix * frames + REF_MB * refs


def k_estimate(mode: str, mpix: float, frames: int) -> tuple:
    """兼容旧接口：返回 (线性系数, 0)。0 表示这是先验，不是实测拟合。"""
    return ACT_PER_MPX_FRAME, 0


def spf_estimate(mode: str, mpix: float, frames: int, steps: int) -> tuple:
    """(每帧采样秒数, 样本数)。优先用引擎自己报的 dit=，那是纯采样时间，
    不含权重加载和提示词编码，拿来算步速才准。"""
    rows = [r for r in _read_samples()
            if r.get("mode") == mode and r.get("dit_s") and r.get("frames")
            and r.get("steps") == steps
            and abs(((r.get("w") or 0) * (r.get("h") or 0) / 1e6) / mpix - 1) <= 0.3]
    vals = [r["dit_s"] / r["frames"] for r in rows[-40:] if r["dit_s"] > 0]
    if vals:
        return statistics.median(vals), len(vals)
    base = SPF_PRIOR * (mpix / 0.9) ** 0.85 * max(1.0, steps / 8.0)
    return base, 0


# ---------------------------------------------------------------- 规划

def resolve(*, mode: str, size, frames: int, refs: int = 0, steps: int = 8,
            gpu: Optional[dict] = None, allow_window: bool = True,
            render_profile=None, fp4_capable=False, memory_retry=False) -> dict:
    """开跑前算清这单要多少显存，并定下预算、窗口、超时。

    返回的 dict 直接喂给 tela_runner：budget_arg / window_* / timeout_s。
    """
    g = read_gpu() if gpu is None else gpu
    free = int(g.get("free_mb") or 0)
    used = int(g.get("used_mb") or 0)
    total = int(g.get("total_mb") or 0)
    w, h = int(size[0]), int(size[1])
    frames = snap_frames(frames)
    mpix = w * h / 1e6

    measured = free > 0
    if render_profile and "free_mb" in g and free < 2560:
        raise ValueError("当前可用显存不足，请释放显存后重试")
    if free <= 0:
        # 读不到实时显存时不能假装"还剩很多"：按总量的 60% 保守假设，
        # 宁可慢一点也不能给超。
        total = total or 16384
        free = max(4096, int(total * 0.6))
    slack = max(SLACK_MB, int(free * 0.02))

    act = act_model(mode, mpix, frames, refs)
    window = 0
    overlap = 0

    # 预算 = 真实可用 − 少量余量。引擎内部自己会按激活大小决定常驻几块，
    # 我们再扣一遍"激活"只会让它多流式、白慢一截（实测 73 帧因此慢了 2.3 倍）。
    budget = free - slack - int(REF_MB * refs * 0.4)

    # 分段是"内存根本装不下"时的最后手段，不是优化手段。
    # 实测对比（597 帧 1280×704，同一台 16G 卡）：
    #   单趟  → 8/50 流式，316 秒，正常
    #   分段  → 41/50 流式，1331 秒，慢 4 倍
    # 分段会破坏常驻权重的复用，所以只在单趟物理上跑不了时才用。
    weights = 11700.0
    if allow_window and act > free * 0.8:
        target = min(weights * 0.65, max(FLOOR_MB, free * 0.6))
        room = free - slack - target - ACT_FIXED - REF_MB * refs
        per_frame = max(0.001, ACT_PER_MPX_FRAME * mpix)
        cand = snap_window(int(room / per_frame))
        if cand < frames * 0.75:
            window = cand
            overlap = max(0, (window // 4) // 17 * 17)
            act = act_model(mode, mpix, window, refs)
    # 5090 实测的 720p 长参考片。只在相近负载复用 226/39，
    # 低显存、其它画幅保留原来的流式策略，避免切段反而拖慢。
    if memory_retry and allow_window:
        window = min(window or frames, 141 if free >= 14 * 1024 else 90)
        act = act_model(mode, mpix, window, refs)
    elif (render_profile in ("preview", "balanced") and allow_window and not window
            and mode == "ref2va" and refs >= 2 and measured and budget >= 22 * 1024
            and 0.8 <= mpix <= 1.05 and frames >= 481):
        window, overlap = 226, 39
        act = act_model(mode, mpix, window, refs)
    budget = max(2048, min(budget, free - slack))
    # 画质档只在有足够余量时放宽预算。低显存仍用按单计算的 MiB。
    native = render_profile == "quality" and measured and not window and budget >= 24 * 1024
    pin = bool(render_profile and allow_window and mode in ("t2v", "ref2va"))
    if pin and window:
        overlap = min(39, window - 17)
    dna = (render_profile == "preview" and mode == "ref2va" and refs > 0
           and measured and not window and frames <= 362 and act < budget * 0.55)

    spf, spf_n = spf_estimate(mode, mpix, frames, steps)
    per_window = window or frames
    stride = max(1, per_window - overlap)
    n_win = max(1, -(-(frames - overlap) // stride))
    # 每多一段要重载一次权重再重编码，按 10 秒计；重叠区会被重算一次。
    expect = (9 + 3.0 * refs + per_window * n_win * spf
              + n_win * 10 + mpix * frames * 0.25)
    timeout = int(max(900, min(7200, expect * 3.2 + 300)))
    # 单步耗时 = 一窗的帧数 × 每帧耗时 ÷ 步数（窗口内每一步都要重算整窗）
    s_per_step = per_window * spf / max(1, steps)

    return dict(
        mode=mode, size=(w, h), frames=frames, refs=refs, steps=steps,
        free_mb=free, used_mb=used, total_mb=total, slack_mb=slack,
        k=ACT_PER_MPX_FRAME, k_samples=0, rough=spf_n < 3,
        act_mb=round(act, 1), budget_mb=None if native else int(budget),
        budget_arg="auto" if native else f"{int(budget)}mb",
        render_profile=render_profile, pin=pin, dna=dna,
        fp4_attention=bool(fp4_capable and render_profile in ("preview", "balanced")),
        window_frames=int(window), window_overlap=int(overlap), windows=n_win,
        s_per_frame=round(spf, 3), s_per_step=round(s_per_step, 3),
        spf_samples=spf_n,
        expect_s=round(expect, 1), timeout_s=timeout,
        over_budget=bool(act + slack > free * TARGET),
        gpu_error=(LAST_ERROR["text"] if not g else ""),
    )


def window_args(plan: dict) -> list:
    """Pin 也用于引擎自行触发的分段，短片不指定窗口长度。"""
    if plan and plan.get("pin"):
        args = ["--window-blend", "pin"]
        if plan["window_frames"]:
            args += ["--window-frames", str(plan["window_frames"]),
                     "--window-overlap", str(plan["window_overlap"])]
        return args
    if not plan or not plan.get("window_frames"):
        return []
    return ["--window-frames", str(plan["window_frames"]),
            "--window-overlap", str(plan.get("window_overlap") or 0),
            "--window-rope", "global", "--window-blend", "auto"]


def describe(plan: dict) -> str:
    """给日志和界面看的一行话。"""
    if not plan:
        return ""
    src = "粗估" if plan.get("rough") else "实测 %d 单" % plan.get("spf_samples", 0)
    budget = plan['budget_arg']
    head = (f"显存 {plan['free_mb']/1024:.1f}G 可用 → 预算 {budget}"
            f"（{'每段' if plan.get('window_frames') else ''}激活约 "
            f"{plan['act_mb']/1024:.1f}G，k={plan['k']} {src}）")
    if plan.get("window_frames"):
        head += (f"｜分 {plan['windows']} 段，每段 {plan['window_frames']} 帧"
                 f"（重叠 {plan['window_overlap']}）")
    else:
        head += "｜窗口由引擎决定" if plan.get("pin") else "｜单趟"
    return head


# ---------------------------------------------------------------- 病态判定

class RateWatch:
    """拿实际步速和预期比。慢到 3 倍就认定这组参数在这台机器上跑不动。

    引擎 HUD 的 `step 2/4  18.4 s / ~32 s` 里，18.4 秒是**从开跑算起**的总
    时间，含权重加载和提示词编码，所以不能拿 elapsed/step 当步速（会对短片
    立刻误杀）。这里只看相邻两次 step 增量：(Δelapsed / Δstep)。
    """

    def __init__(self, plan: Optional[dict], factor: float = 3.0):
        self.plan = plan or {}
        # 没有实测样本时只能用先验，先验可能偏乐观，阈值放得更松，
        # 避免把第一次跑的正常任务误杀。有实测数据后才收紧到 3 倍。
        self.factor = factor if not self.plan.get("rough") else max(factor, 6.0)
        self.reason = ""
        self.rate = 0.0
        self.step = 0
        self.samples = []
        self.last = None

    def observe(self, hud: dict) -> str:
        if self.reason or not self.plan:
            return ""
        if hud.get("stage") != "step" or not hud.get("step") or hud.get("elapsed") is None:
            return ""
        idx, elapsed = int(hud["step"]), float(hud["elapsed"])
        if elapsed <= 0:
            return ""
        self.step = max(self.step, idx)
        prev, self.last = self.last, (idx, elapsed)
        if not prev or idx <= prev[0] or elapsed <= prev[1]:
            return ""
        delta = (elapsed - prev[1]) / (idx - prev[0])
        if delta <= 0:
            return ""
        self.rate = delta
        self.samples.append(delta)
        expect = float(self.plan.get("s_per_step") or 0)
        if expect > 0.05 and len(self.samples) >= 2 and delta > expect * self.factor:
            self.reason = (f"步速异常：{delta:.2f} 秒/步，预期 {expect:.2f}"
                           f"（{delta/expect:.1f} 倍）")
        return self.reason


def peak_sampler(interval: float = 3.0, stage_of=None):
    """后台每 3 秒读一次显存占用，返回 (stats, stop)。

    stage_of() 返回当前 HUD 阶段时，顺带按阶段记峰值：采样阶段的峰值才是
    "权重 + 激活"，加载/编码阶段的峰值含文本编码器，混在一起会算错激活值。
    """
    stats = {"peak": 0, "by_stage": {}, "stop": False}

    def loop():
        while not stats["stop"]:
            g = read_gpu()
            if g:
                used = int(g["used_mb"])
                stats["peak"] = max(stats["peak"], used)
                stage = ""
                if stage_of:
                    try:
                        stage = stage_of() or ""
                    except Exception:
                        stage = ""
                if stage:
                    stats["by_stage"][stage] = max(stats["by_stage"].get(stage, 0), used)
            time.sleep(interval)

    th = threading.Thread(target=loop, daemon=True)
    th.start()
    return stats, (lambda: stats.__setitem__("stop", True))


def streamed_of(text: str) -> str:
    for line in reversed((text or "").splitlines()):
        if "streamed_blocks=" in line:
            seg = line.split("streamed_blocks=", 1)[1].split()[0]
            return seg.strip()
    return ""


def metric_of(text: str, key: str) -> Optional[float]:
    """从 `[tela:perf] ... dit=100.2s ...` 这种行里取一个数值。"""
    m = re.search(r"\b" + re.escape(key) + r"=([0-9.]+)", text or "")
    return float(m.group(1)) if m else None


# ---------------------------------------------------------------- 失败自愈

SIZE_STEPS = [(1280, 704), (1024, 576), (960, 544), (736, 416)]


def retryable(error: str) -> bool:
    """哪些失败值得换一档再试一次。取消不算，用户手动停的不重跑。"""
    e = (error or "").lower()
    if not e or "已取消" in e or "cancel" in e:
        return False
    keys = ("退出码", "超时", "步速异常", "out of memory", "oom", "cuda", "allocat")
    return any(k.lower() in e for k in keys)


def attempts(params: dict) -> list:
    """降档顺序：先少给显存（只换速度），再降分辨率（才动画面）。

    每一次都是完整的一单，失败就按顺序往下降，最多三次。
    """
    out = [{}]
    if params.get("render_profile"):
        # 自动档只重试分段，不把竖屏重试成横屏。
        if params.get("mode") in ("ref2va", "t2v") and params.get("frames", 0) > 141:
            out.append({"memory_retry": True})
        return out
    size = params.get("size")
    if size:
        try:
            w, h = int(size[0]), int(size[1])
        except (TypeError, ValueError):
            w = h = 0
        lower = next(((a, b) for a, b in SIZE_STEPS if a * b < w * h), None)
        if lower:
            out.append({"size": lower})
            lower2 = next(((a, b) for a, b in SIZE_STEPS if a * b < lower[0] * lower[1]), None)
            if lower2:
                out.append({"size": lower2})
    return out
