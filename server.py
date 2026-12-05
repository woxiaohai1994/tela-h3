# -*- coding: utf-8 -*-
"""
server.py — tela-h3 WebUI 后端

FastAPI 服务：素材上传 / 任务队列 / 进度推送 / 结果画廊 / 显存管理。
推理全部通过 tela_runner.py 起 `tela render` 子进程（不用 tela serve，
因为 serve 的请求体只支持 8 个字段，frames/checkpoint/lora/knots 只能启动时写死）。

启动：
    python server.py                 # 监听 127.0.0.1:8080
    python server.py --listen 0.0.0.0:8080   # 局域网可访问（手机扫码）
"""

from __future__ import annotations

import argparse
import secrets
import continuation
import video_edit
import posters
import work_library
import scheduling
import model_services
import prompt_format
import hardware as hw
import runtime_estimator as runtime
import logging
try:
    import psutil
except ImportError:
    psutil = None
import asyncio
import json
import mimetypes
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import tela_runner as tr

app = FastAPI(title="tela-h3", version="0.1.0")

UI_DIR = tr.ROOT / "ui"
UPLOAD_DIR = tr.UPLOAD_DIR
OUTPUT_DIR = tr.OUTPUT_DIR
HISTORY_FILE = tr.ROOT / "history.jsonl"
DEVICE = {key: tr.GPU.get(key) for key in ("name", "cc", "mb")}
DEVICE["budget"] = hw.installed(tr.MODELS_DIR, tr.GPU)["budget"]
predictor = runtime.Estimator(tr.ROOT / "runtime_stats.jsonl", DEVICE, HISTORY_FILE)


def public_estimate(f):
    return {k: f[k] for k in ("mid", "lo", "hi", "rough", "count", "profiles", "phases")} if f else None


for _d in (UPLOAD_DIR, OUTPUT_DIR, tr.LOG_DIR):
    _d.mkdir(parents=True, exist_ok=True)


# ================================================================ 素材管理

ASSET_EXTS = {
    "image": {".png", ".jpg", ".jpeg", ".webp", ".bmp"},
    "video": {".mp4", ".mov", ".mkv", ".webm", ".avi"},
    "audio": {".wav", ".mp3", ".flac", ".m4a", ".ogg"},
}


def kind_of(filename: str) -> Optional[str]:
    ext = Path(filename).suffix.lower()
    for k, exts in ASSET_EXTS.items():
        if ext in exts:
            return k
    return None


class AssetStore:
    """素材库：上传的文件自动按类型编号（图1/视频1/音频1）。"""

    def __init__(self):
        self._lock = threading.Lock()
        self._items: dict = {}
        self._scan()

    def _scan(self):
        for p in sorted(UPLOAD_DIR.iterdir()):
            if not p.is_file():
                continue
            k = kind_of(p.name)
            if not k:
                continue
            self._items[p.stem] = {
                "id": p.stem, "kind": k, "name": p.name,
                "path": str(p), "size": p.stat().st_size,
                "mtime": p.stat().st_mtime,
            }

    def add(self, path: Path, orig_name: str) -> dict:
        k = kind_of(orig_name) or "image"
        with self._lock:
            item = {
                "id": path.stem, "kind": k, "name": orig_name,
                "path": str(path), "size": path.stat().st_size,
                "mtime": path.stat().st_mtime,
            }
            self._items[item["id"]] = item
            return item

    @staticmethod
    def trash_dir():
        root = UPLOAD_DIR.resolve() / ".trash"
        if root.resolve() != root:
            raise HTTPException(409, "素材回收站路径异常")
        return root

    def remove(self, aid):
        with self._lock:
            item = self._items.get(aid)
            if not item:
                return False
            root = self.trash_dir()
            root.mkdir(exist_ok=True)
            src = Path(item["path"])
            dst = root / src.name
            meta = root / (src.name + ".json")
            if src.resolve() != UPLOAD_DIR.resolve()/src.name or dst.exists() or meta.is_symlink():
                raise HTTPException(409, "素材路径异常或回收站已有同名文件")
            meta.write_text(json.dumps(item["name"]), encoding="utf8")
            src.rename(dst)
            del self._items[aid]
            return True

    @staticmethod
    def original_name(path):
        meta = path.with_name(path.name + ".json")
        try:
            return json.loads(meta.read_text(encoding="utf8")) if not meta.is_symlink() else path.name
        except (OSError, ValueError):
            return path.name

    def trashed(self):
        with self._lock:
            root = self.trash_dir()
            if not root.exists():
                return []
            return [dict(file=p.name, name=self.original_name(p), size=p.stat().st_size)
                    for p in sorted(root.iterdir(),reverse=True)
                    if kind_of(p.name) and p.is_file() and p.resolve()==p]

    def change_trash(self, filename, action):
        with self._lock:
            root = self.trash_dir()
            if Path(filename).name != filename or ":" in filename or not kind_of(filename):
                raise HTTPException(400, "无效素材名")
            src = root / filename
            if src.resolve() != src or not src.is_file():
                raise HTTPException(404, "回收站中没有这份素材")
            if action == "restore":
                dst = UPLOAD_DIR / filename
                if dst.exists() or dst.is_symlink() or dst.stem in self._items:
                    raise HTTPException(409, "已有同名素材")
                name, stat = self.original_name(src), src.stat()
                src.rename(dst)
                self._items[dst.stem] = dict(id=dst.stem,kind=kind_of(filename),name=name,
                    path=str(dst),size=stat.st_size,mtime=stat.st_mtime)
            elif action == "purge":
                src.unlink()
            else:
                raise HTTPException(400, "无效操作")
            (root / (filename + ".json")).unlink(missing_ok=True)

    def get(self, aid: str) -> Optional[dict]:
        return self._items.get(aid)

    def list(self) -> list:
        """按类型分组返回，同类型按上传时间排序 —— 顺序即 <Picture N> 编号顺序。"""
        with self._lock:
            items = list(self._items.values())
        items.sort(key=lambda x: x["mtime"])
        out = []
        counters = {"image": 0, "video": 0, "audio": 0}
        label = {"image": "图", "video": "视频", "audio": "音频"}
        for it in items:
            counters[it["kind"]] += 1
            it = dict(it)
            it["tag"] = f"@{label[it['kind']]}{counters[it['kind']]}"
            it["h3_token"] = {
                "image": f"<Picture {counters['image']}>",
                "video": f"<Video {counters['video']}>",
                "audio": f"<Audio {counters['audio']}>",
            }[it["kind"]]
            out.append(it)
        return out

    def ordered_for_refs(self, ids: list) -> list:
        """按用户选择的顺序返回 (路径, None) 列表。"""
        res = []
        for aid in ids:
            it = self.get(aid)
            if not it:
                raise HTTPException(400, f"素材不存在: {aid}")
            res.append((it["path"], None))
        return res


assets = AssetStore()


# ================================================================ 任务队列

class Task:
    def __init__(self, mode: str, params: dict, scheduled_at: float = 0.0):
        self.id = uuid.uuid4().hex[:12]
        self.mode = mode
        self.params = params
        self.status = "queued"     # queued / running / done / failed / cancelled
        self.progress = ""         # 最新一行 tela 日志
        self.logs: list = []
        self.result: Optional[dict] = None
        self.error = ""
        self.created = time.time()
        self.started = 0.0
        self.finished = 0.0
        self.scheduled_at = scheduled_at   # 0 = 立即；>0 = Unix 时间戳，到点才跑
        self.preflight = {}
        self.cancel = threading.Event()
        # 结构化进度（HUD 解析结果）
        self.stage = ""
        self.step = 0
        self.steps = 0
        self.sec_per_step = 0.0
        self.stage_eta = 0.0
        self.stage_total = 0.0
        self.stage_elapsed = 0.0
        self.pct = 0.0
        self.stage_times = {}
        self.stage_started = 0.0
        self.clock = runtime.StepClock()
        self.forecast = None
        self.submission = None
        self.hud_deadline = 0.0
        self.checkpoints = []
        self.gpu_start = {}

    def update_prog(self, d: dict):
        """用 parse_hud 的结果更新进度。只在有变化时写，避免无谓刷新。"""
        stage = d.get("stage", "")
        if stage in ("compute", "vram", "tela", "render"):
            # 辅助行：只取每步耗时
            if d.get("sec_per_step"):
                self.sec_per_step = d["sec_per_step"]
            return
        now = time.time()
        previous_stage = self.stage
        completed = self.clock.observe(stage, d.get("step", 0), now, d.get("steps") or self.steps)
        if stage and stage != self.stage:
            self.hud_deadline = 0.0
            previous = self.stage or "startup"
            self.stage_times[previous] = round(self.stage_times.get(previous, 0) + now - (self.stage_started or self.started), 2)
            self.stage_started = now
            self.stage_total = self.stage_elapsed = 0
            self.step = self.steps = 0
        if stage == "saved":
            self.pct = 1.0
            self.stage = "saved"
            return
        if stage and stage != self.stage:
            self.stage = stage
        if d.get("steps"):
            self.step, self.steps = d["step"], d["steps"]
        # Loading reports stage time. Sampling reports elapsed and estimated render total.
        if d.get("stage_eta"):
            self.stage_total = d["stage_eta"]
            self.stage_elapsed = d.get("elapsed", 0.0)
            self.hud_deadline = now + max(0, self.stage_total-self.stage_elapsed)

        # 阶段内比例：优先用进度条，其次用 step / blocks 计数
        frac = d.get("bar")
        if frac is None:
            if self.steps:
                frac = self.step / self.steps
            elif d.get("blocks"):
                frac = d["block"] / d["blocks"]
            else:
                frac = 0.0
        if self.stage == "step" and self.steps and d.get("bar") is None:
            frac = max(0, self.step - 1) / self.steps
        # HUD bars include animations and global offsets. Use wall time and
        # the phase-aware remainder when available, keeping progress monotonic.
        eta = self.eta_seconds() if self.forecast and self.forecast.get("phases") else None
        elapsed = max(0, now-self.started)
        if eta is not None and eta > 0:
            p = elapsed / (elapsed + eta)
        elif self.forecast and self.forecast.get("phases"):
            p = self.pct
        else:
            p = tr.overall_progress(self.stage, frac)
        # 进度只增不减，避免阶段切换时回跳
        if p > self.pct:
            self.pct = p

        if completed or previous_stage != stage:
            self.checkpoints.append(dict(stage=stage, step=self.step,
                                         elapsed=round(now-self.started, 3), eta=self.eta_seconds()))

    def eta_seconds(self) -> Optional[float]:
        if self.status != "running" or not self.started:
            return None
        now = time.time()
        fallback = self.hud_deadline-now if self.hud_deadline > now else None
        return self.clock.remaining(self.forecast, self.stage, max(0,now-self.started),
                                    max(0,now-self.stage_started), now, self.steps, fallback)

    def record_runtime(self):
        if self.params.get("parts"):
            return  # Multiple renders have independent clocks.
        # Timing failures must never fail a completed render.
        try:
            now = self.finished or time.time()
            stages = dict(self.stage_times)
            if self.stage_started and self.stage:
                stages[self.stage] = round(stages.get(self.stage,0)+now-self.stage_started, 3)
            predictor.add(dict(id=self.id, device=DEVICE, created=self.created, started=self.started,
                status=self.status, elapsed=round(now-self.started, 3), x=runtime.features(self.params),
                stages=stages, steps=list(self.clock.samples), gpu_start=self.gpu_start,
                submission=self.submission, forecast=public_estimate(self.forecast),
                checkpoints=self.checkpoints, source="live"))
        except Exception:
            logging.exception("Failed to record render timing")

    def to_dict(self) -> dict:
        return {
            "id": self.id, "mode": self.mode, "params": self.params,
            "status": self.status, "progress": self.progress,
            "log_tail": self.logs[-40:],
            "result": self.result, "error": self.error,
            "created": self.created,
            "scheduled_at": self.scheduled_at,
            "forecast": public_estimate(predictor.estimate(self.params) if self.status=="queued" else self.forecast),
            "step_times": list(self.clock.samples),
            "stage_times": dict(self.stage_times),
            "stage_elapsed": round(time.time()-self.stage_started, 2) if self.stage_started and self.status == "running" else 0,
            "elapsed": round(
                (self.finished or time.time()) - (self.started or self.created), 1
            ),
            "prog": {
                "part": getattr(self,"edit_part",0),
                "stage": self.stage,
                "stage_cn": tr.STAGE_CN.get(self.stage, ""),
                "step": self.step, "steps": self.steps,
                "sec_per_step": round(self.sec_per_step, 2),
                "pct": round(self.pct * 100, 1),
                "eta": self.eta_seconds(),
                "sampling_only": self.stage == "step" and not self.forecast,
            },
        }


class Queue:
    """单线程串行队列 —— 一次只跑一个渲染，避免显存打架。
    支持定时：任务带 scheduled_at（Unix 时间戳），到点才开始跑。
    排队任务持久化到 queue.json，服务重启/电脑重启后自动恢复。
    """

    STATE_FILE = tr.ROOT / "queue.json"

    def __init__(self):
        self._lock = threading.Lock()
        self._tasks: dict = {}
        self._order: list = []
        self._queue: list = []
        self._paused = False          # 手动暂停整个队列
        self._restore()
        self._worker = threading.Thread(target=self._loop, daemon=True)
        self._worker.start()

    # ---------------- 持久化 ----------------

    def _persist(self):
        """把「还在排队」的任务写盘。加锁后调用。

        running 的任务也写盘：若服务在生成中途重启，重启后会自动重跑，
        不会把用户排的任务弄丢。
        """
        pend = []
        for tid in self._queue:
            t = self._tasks.get(tid)
            if not t or t.status not in ("queued", "running"):
                continue
            pend.append({
                "id": t.id, "mode": t.mode, "params": t.params, "submission": t.submission,
                "created": t.created, "scheduled_at": t.scheduled_at,
            })
        # 正在跑的任务已从 _queue 取出，单独补上
        for t in self._tasks.values():
            if t.status == "running" and t.id not in self._queue:
                pend.append({
                    "id": t.id, "mode": t.mode, "params": t.params, "submission": t.submission,
                    "created": t.created, "scheduled_at": t.scheduled_at,
                })
        try:
            tmp = self.STATE_FILE.with_suffix(".json.tmp")
            tmp.write_text(
                json.dumps({"paused": self._paused, "pending": pend},
                           ensure_ascii=False, indent=1),
                encoding="utf-8",
            )
            tmp.replace(self.STATE_FILE)
        except OSError:
            pass    # 写盘失败不影响生成

    def _restore(self):
        """启动时读回排队任务。素材路径失效的任务会被跳过并记录。"""
        if not self.STATE_FILE.exists():
            return
        try:
            data = json.loads(self.STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        self._paused = bool(data.get("paused"))
        dropped = 0
        for rec in data.get("pending", []):
            try:
                t = Task(rec["mode"], rec["params"],
                         float(rec.get("scheduled_at") or 0))
            except (KeyError, TypeError, ValueError):
                dropped += 1
                continue
            t.submission = rec.get("submission")
            t.id = rec.get("id") or t.id
            t.created = float(rec.get("created") or t.created)
            self._tasks[t.id] = t
            self._order.append(t.id)
            self._queue.append(t.id)
        if dropped:
            print(f"[queue] 恢复时跳过 {dropped} 条损坏记录")

    def submit(self, mode: str, params: dict, scheduled_at: float = 0.0) -> Task:
        t = Task(mode, params, scheduled_at)
        t.submission = public_estimate(predictor.estimate(params))
        with self._lock:
            required = [*params.get("refs", []), params.get("first_frame"), params.get("last_frame")]
            if any(aid and not assets.get(aid) for aid in required):
                raise HTTPException(409, "参考素材不存在，请恢复或重新选择")
            self._tasks[t.id] = t
            self._order.append(t.id)
            self._queue.append(t.id)
            self._persist()
        return t

    def get(self, tid: str) -> Optional[Task]:
        return self._tasks.get(tid)

    def list(self, limit: int = 100) -> list:
        with self._lock:
            ids = self._order[-limit:][::-1]
            return [self._tasks[i].to_dict() for i in ids if i in self._tasks]

    def set_paused(self, paused: bool):
        with self._lock:
            self._paused = bool(paused)
            self._persist()

    def is_paused(self) -> bool:
        return self._paused

    def cancel(self, tid: str) -> bool:
        t = self._tasks.get(tid)
        if not t:
            return False
        with self._lock:
            if t.status == "queued":
                if tid in self._queue:
                    self._queue.remove(tid)
                t.status = "cancelled"
                t.finished = time.time()
                self._persist()
                return True
        if t.status == "running":
            t.cancel.set()
            return True
        return False

    def _prepare(self, t, gpu):
        """Run outside the queue lock. A reschedule replaces the state token."""
        state = t.preflight
        def current():
            return (not self._paused and t.status == "queued" and t.preflight is state
                    and t.scheduled_at <= time.time() and t.params.get("release_vram"))
        def allowed():
            return current() and scheduling.gpu_gate.sample()["compute_ready"]
        if not current():
            return False
        if not gpu.get("compute_ready"):
            t.progress = ("无法读取显卡，等待重试" if not gpu.get("total_mb") else
                          f'等待显卡持续低负载，还需 {gpu["compute_wait"]} 秒')
            return False
        now = time.monotonic()
        if now < state.get("settle", 0):
            t.progress = "等待驱动更新显存读数"
            return False
        target = hw.free_target(gpu["total_mb"])
        if state.get("ok") and gpu["free_mb"] >= target:
            t.params["vram_check"] = dict(message=state["message"], free_mb=gpu["free_mb"])
            return True
        if now < state.get("retry", 0):
            t.progress = (f'等待可用显存达到 {target/1024:.1f} GiB，当前 {gpu["free_mb"]/1024:.1f} GiB'
                          if state.get("ok") else state["message"] + "，稍后重试")
            return False
        t.progress = "正在检查本机模型服务"
        try:
            rows = model_services.inventory()
            if not current():
                return False
            message, retry = model_services.release(rows, allowed)
        except Exception as exc:
            message, retry = "显存检查失败 " + type(exc).__name__, True
        if current():
            state.update(ok=not retry, message=message, retry=time.monotonic()+60,
                         settle=time.monotonic()+4)
            t.logs.append(message)
            t.logs[:] = t.logs[-40:]
            t.progress = message
        return False

    def _next_ready(self) -> Optional[str]:
        with self._lock:
            if self._paused or not self._queue:
                return None
            pending = [self._tasks[tid] for tid in self._queue]
            timed = next((t for t in pending if t.params.get("release_vram")
                          and t.scheduled_at <= time.time()), None)
            token = timed.preflight if timed else None
            need_gpu = timed or any(t.params.get("idle_minutes") for t in pending)
        gpu = scheduling.gpu_gate.sample() if need_gpu else {}
        prepared = timed if timed and self._prepare(timed, gpu) else None
        with self._lock:
            if self._paused:
                return None
            if prepared and prepared.preflight is not token:
                prepared = None
            now = time.time()
            pending = [self._tasks[tid] for tid in self._queue]
            i = scheduling.next_index(pending, now, scheduling.idle_seconds(),
                                      gpu_ready=gpu.get("ready", False), prepared=prepared)
            if i is not None:
                tid = self._queue.pop(i)
                # Recheck after any intervening render.
                if timed and self._tasks[tid] is not timed:
                    timed.preflight = {}
                self._tasks[tid].status = "running"
                self._tasks[tid].started = now
                self._persist()
                return tid
        return None

    def _loop(self):
        while True:
            tid = self._next_ready()
            if not tid:
                time.sleep(0.5)
                continue
            t = self._tasks.get(tid)
            if not t or t.status == "cancelled":
                continue
            self._run(t)

    def _run(self, t: Task):
        t.forecast = predictor.estimate(t.params)
        t.started = time.time()
        t.status = "running"
        t.stage = ""
        t.pct = 0.0
        t.step = 0
        t.steps = 0
        t.stage_total = 0.0
        t.stage_elapsed = 0.0
        t.sec_per_step = 0.0
        with self._lock:
            self._persist()      # 标记为 running 落盘，中途重启可自动重跑

        try:
            gpu = scheduling.gpu_gate.sample() or {}
            t.gpu_start = {k: gpu.get(k) for k in ("gpu","free_mb","used_mb","total_mb")}
        except Exception:
            pass

        def on_line(line: str, hud: bool = False):
            if hud:
                d = tr.parse_hud(line)
                if d:
                    t.update_prog(d)
                return
            t.logs.append(line)
            if len(t.logs) > 400:
                del t.logs[:200]
            t.progress = line

        try:
            res = self._dispatch(t, on_line)
            t.finished = time.time()
            out = res.out_path
            if res.ok and out and Path(out).exists():
                p = Path(out)
                # Record actual CLI options, excluding paths to user inputs and prompt text.
                opts = {}
                for i, flag in enumerate(res.cmd[:-1]):
                    if flag in {"--checkpoint","--quant","--lora","--sampler","--cfg","--shift","--knots","--steps","--spark","--seed"}:
                        opts.setdefault(flag[2:], []).append(res.cmd[i+1])
                t.params["engine_options"] = opts
                t.result = {
                    "path": str(p),
                    "name": p.name,
                    "url": f"/files/output/{p.name}",
                    "seconds": round(res.seconds, 1),
                    "size": p.stat().st_size,
                }
                t.status = "done"
                t.clock.observe("saved", 0, t.finished, t.steps)
                if t.stage and t.stage_started:
                    t.stage_times[t.stage] = round(t.stage_times.get(t.stage, 0) + t.finished - t.stage_started, 3)
                    t.stage_started = 0
                self._save_history(t)
            else:
                t.status = "cancelled" if t.cancel.is_set() else "failed"
                t.error = res.error or (
                    "未产出文件" if res.ok else "生成失败")
                t.result = {"stderr_tail": res.stderr_tail[-3000:]}
        except HTTPException as e:
            t.status = "failed"
            t.error = str(e.detail)
            t.finished = time.time()
        except Exception as e:
            t.status = "failed"
            t.error = f"{type(e).__name__}: {e}"
            t.finished = time.time()

        t.record_runtime()
        # 任务已出队，刷新落盘状态（避免重启后被当成待跑任务恢复）
        with self._lock:
            self._persist()

    def _dispatch(self, t: Task, on_line) -> tr.RenderResult:
        p = t.params
        kw = {"on_progress": on_line, "cancel_flag": t.cancel, "family":p.get("family")}
        mode = t.mode

        if mode == "continuation":
            if p.get("edit_version"):
                def start_part(index):
                    t.edit_part = index
                    t.pct, t.steps = 0.0, 0
                return video_edit.render(continuation_source(p["source"]), p, assets.list(),
                                         on_line, t.cancel, start_part)
            return continuation.render(
                continuation_source(p["source"]), p["source_frames"], p["total_frames"],
                p["reference_frames"], p["direction"], p["original_prompt"], on_line,
                split=p.get("split_frame"), resume=p.get("resume_frame"), seed=p["seed"], lora=p["lora"],
                overlap=p.get("overlap_frames", 0),
                family=p.get("family"), fidelity=p.get("fidelity", "fast"), cancel_flag=t.cancel)

        if mode == "image":
            raise HTTPException(
                400, "未安装出图模型（image DiT），请使用视频模式")

        if mode == "t2v":
            return tr.run_t2v(
                p["prompt"], size=tuple(p.get("size", (1280, 704))),
                frames=p.get("frames", 73), seed=p.get("seed", -1),
                lora=p.get("lora", "turbo4"), audio=p.get("audio", "generate"),
                fidelity=p.get("fidelity", "fast"), **kw)

        if mode == "ref2va":
            refs = assets.ordered_for_refs(p.get("refs", []))
            return tr.run_ref2va(
                p["prompt"], refs, size=tuple(p.get("size", (1280, 704))),
                frames=p.get("frames", 73), seed=p.get("seed", -1),
                audio=p.get("audio", "generate"),
                fidelity=p.get("fidelity", "fast"),
                lora=p.get("lora", "pika_ref2va"), **kw)

        if mode == "fl2va":
            ff = assets.get(p["first_frame"]) if p.get("first_frame") else None
            lf = assets.get(p["last_frame"]) if p.get("last_frame") else None
            size = tuple(p["size"]) if p.get("size") else None
            return tr.run_fl2va_keyframes(
                p["prompt"],
                first_frame=ff["path"] if ff else None,
                last_frame=lf["path"] if lf else None,
                frames=p.get("frames", 124), size=size,
                seed=p.get("seed", -1), audio=p.get("audio", "generate"),
                lora=p.get("lora", "turbo8"),
                fidelity=p.get("fidelity", "fast"), **kw)

        if mode == "image":
            ref = assets.get(p["ref"]) if p.get("ref") else None
            return tr.run_image(
                p["prompt"], ref=ref["path"] if ref else None,
                ref_size=p.get("ref_size", "640x768"),
                size=tuple(p.get("size", (1728, 2368))),
                seed=p.get("seed", -1),
                fidelity=p.get("fidelity", "fast"), **kw)

        raise HTTPException(400, f"未知模式: {mode}")

    def _save_history(self, t: Task):
        try:
            rec = t.to_dict()
            with open(HISTORY_FILE, "a", encoding="utf-8") as f:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        except Exception:
            pass


queue = Queue()


# ================================================================ 请求模型

class SubmitReq(BaseModel):
    mode: str = Field(..., pattern="^(t2v|ref2va|fl2va|image)$")
    prompt: str = Field(..., min_length=1)
    size: Optional[list] = None
    frames: int = 73
    seed: int = -1
    audio: str = "generate"
    lora: Optional[str] = None
    fidelity: str = "fast"
    family: Optional[str] = None
    refs: list = []
    first_frame: Optional[str] = None
    last_frame: Optional[str] = None
    ref: Optional[str] = None
    ref_size: str = "640x768"
    # 定时：ISO 字符串（如 "2026-12-05T18:30"）或 Unix 时间戳；空 = 立即生成
    scheduled_at: Optional[str] = None
    release_vram: bool = False
    studio_prompt: bool = False
    bindings: dict[str,str] = Field(default_factory=dict)
    idle_minutes: int = Field(0, ge=0, le=240)


class ContinuationReq(BaseModel):
    source: str
    frames: Optional[int] = Field(None, gt=0, strict=True)
    total_frames: int = Field(gt=0, strict=True)
    reference_frames: int = Field(1, gt=0, strict=True)
    overlap_frames: int = Field(0, ge=0, strict=True)
    direction: str = Field(pattern="^(before|after|middle)$")
    split_frame: Optional[int] = Field(None, gt=0, strict=True)
    resume_frame: Optional[int] = Field(None, gt=0, strict=True)
    prompt: str = ""
    family: Optional[str] = None
    lora: Optional[str] = None
    fidelity: str = Field("fast", pattern="^(fast|high)$")
    seed: int = Field(-1, ge=-1, le=2147483647)


# ================================================================ 路由

@app.get("/api/health")
def health():
    available = hw.installed(tr.MODELS_DIR,tr.GPU)
    ck = {m:dict(ready=bool(fs),families=fs) for m,fs in available["models"].items()}
    lr = {}
    for k, (fn, desc, ckpt) in tr.LORAS.items():
        p = tr.MODELS_DIR / "loras" / fn
        lr[k] = {"file": fn, "desc": desc, "ckpt": ckpt,
                 "ready": p.exists(), "gb": round(p.stat().st_size / 1024 ** 3, 2) if p.exists() else 0}
    return {
        "ok": True,
        "tela": tr.TELA_EXE.exists(),
        "checkpoints": ck,
        "loras": lr,
        "gpu": gpu_info(),
        "output_dir": str(OUTPUT_DIR),
    }


def gpu_info() -> dict:
    return scheduling.gpu_gate.sample()


@app.post("/api/estimate")
def estimate(body: dict):
    return {"forecast": public_estimate(predictor.estimate(body))}


@app.get("/api/presets")
def presets():
    return {
        "sizes": {k: [list(x) for x in v] for k, v in tr.SIZE_PRESETS.items()},
        "frames": tr.VALID_FRAMES,
        "frames_seconds": {f: round(tr.frames_to_seconds(f), 2) for f in tr.VALID_FRAMES},
        "loras": {k: {"desc": v[1], "ckpt": v[2]} for k, v in tr.LORAS.items()},
        "installed": hw.installed(tr.MODELS_DIR,tr.GPU),
        "pika_lcm": True,
        "knots": {"pika6": tr.KNOTS_PIKA_6, "turbo4": tr.KNOTS_TURBO_4, "turbo8": tr.KNOTS_TURBO_8,
                  "base25": tr.KNOTS_BASE_25},

        "assets": assets.list(),
    }


@app.get("/api/assets")
def list_assets():
    return {"assets": assets.list()}


@app.post("/api/assets")
async def upload(files: list[UploadFile] = File(...)):
    out = []
    for f in files:
        if not kind_of(f.filename or ""):
            raise HTTPException(400, f"不支持的文件类型: {f.filename}")
        ext = Path(f.filename).suffix.lower()
        stem = f"{int(time.time()*1000)}_{uuid.uuid4().hex[:6]}"
        dst = UPLOAD_DIR / f"{stem}{ext}"
        with open(dst, "wb") as w:
            shutil.copyfileobj(f.file, w)
        out.append(assets.add(dst, f.filename))
    return {"assets": out, "all": assets.list()}


@app.delete("/api/assets/{aid}")
def del_asset(aid: str):
    with queue._lock:
        for task in queue._tasks.values():
            p = task.params
            if task.status in ("queued", "running") and aid in [*p.get("refs", []), p.get("first_frame"), p.get("last_frame")]:
                raise HTTPException(409, "任务正在使用这份素材")
        if not assets.remove(aid):
            raise HTTPException(404, "素材不存在")
    return {"ok": True, "all": assets.list()}


@app.post("/api/expand")
def expand(body: dict):
    """把 @图1 之类标签翻译成 H3 的 <Picture 1>。带 refs 时按选中顺序编号。"""
    prompt = body.get("prompt", "")
    refs = body.get("refs") or []
    if not refs:
        return {"prompt": prompt}
    try:
        return {"prompt": tr.expand_refs_selected(prompt, assets.list(), refs)}
    except tr.TelaError as e:
        raise HTTPException(400, str(e))


def _parse_schedule(s: Optional[str]) -> float:
    """把前端的定时输入解析成 Unix 时间戳。0 = 立即。"""
    if not s:
        return 0.0
    s = str(s).strip()
    if not s:
        return 0.0
    try:
        return float(s)                       # 已经是时间戳
    except ValueError:
        pass
    from datetime import datetime
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S",
                "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M", "%H:%M"):
        try:
            dt = datetime.strptime(s, fmt)
            if fmt == "%H:%M":                # 只给时间 → 今天的这个点
                now = datetime.now()
                dt = dt.replace(year=now.year, month=now.month, day=now.day)
                if dt <= now:                  # 已经过了 → 明天
                    from datetime import timedelta
                    dt += timedelta(days=1)
            return dt.timestamp()
        except ValueError:
            continue
    raise HTTPException(400, f"定时格式无法识别: {s}")


def generation_model(mode, req, *, prefer_pika=False, editing=False):
    available = hw.installed(tr.MODELS_DIR, tr.GPU)
    options = available["models"][mode]
    family = req.family or next(iter(options), None)
    if available["missing"] or family not in options:
        raise HTTPException(400, "缺少公共组件或兼容的 " + mode + " 模型，请运行安装助手")
    adapter = req.lora or "none"
    if prefer_pika and req.lora is None and "pika_" + mode in available["adapters"]:
        adapter = "pika_" + mode
    if editing and req.lora is None and "turbo4" in available["adapters"]:
        adapter = "turbo4"
    cross_turbo = editing and mode == "ref2va" and adapter in tr.EDIT_TURBO
    if adapter != "none" and (adapter not in available["adapters"] or
                              (hw.ADAPTERS[adapter][0] != mode and not cross_turbo)):
        raise HTTPException(400, "未安装或不支持该采样方案，请重新选择")
    return dict(family=family, lora=adapter, fidelity=req.fidelity if family == "nvfp4" else "fast")


@app.post("/api/submit")
def submit(req: SubmitReq):
    params = req.model_dump()
    if req.mode != "image":
        mode = "ref2va" if req.mode=="ref2va" else "fl2va"
        params.update(generation_model(mode, req))
    params["original_prompt"] = req.prompt
    if req.seed == -1:
        params["seed"] = secrets.randbelow(2147483647)
    params.pop("scheduled_at", None)
    if params.get("size"):
        if len(req.size) != 2 or any(x < 32 or x > 4096 for x in req.size):
            raise HTTPException(400, "宽高须在 32 到 4096 之间")
        params["size"] = list(tr.snap_size(*req.size))
    if req.mode != "image":
        params["frames"] = max(5, tr.snap_frames(req.frames))
    # 参考生视频：把 @图N 标签按本次选中顺序翻译成 <Picture N> / <Video N> / <Audio N>
    library = assets.list()
    by_id = {a["id"]: a for a in library}
    if req.studio_prompt:
        tags = set(re.findall(r"@(?:图|视频|音频)[0-9]+",req.prompt))
        if any(req.bindings.get(tag) not in req.refs or
               by_id.get(req.bindings.get(tag),{}).get("tag") != tag for tag in tags):
            raise HTTPException(409, "引用素材已变化，请检查提示词中的素材")
        if any(key not in by_id for key in req.refs):
            raise HTTPException(409, "参考素材已缺失")
    if req.mode == "ref2va" and params.get("refs"):
        try:
            params["prompt"] = tr.expand_refs_selected(
                params["prompt"], library, params["refs"])
        except tr.TelaError as e:
            raise HTTPException(400, str(e))
    if req.studio_prompt:
        try:
            params["prompt"] = prompt_format.compile_prompt(
                params["prompt"], req.mode, [by_id[key]["kind"] for key in req.refs])
        except ValueError as exc:
            raise HTTPException(400, str(exc))
    ts = _parse_schedule(req.scheduled_at)
    if ts and req.idle_minutes:
        raise HTTPException(400, "闲时和定时只能选择一种")
    params["release_vram"] = bool(ts and req.release_vram)
    t = queue.submit(req.mode, params, ts)
    return {"task": t.to_dict()}


def continuation_source(name):
    if Path(name).name != name or ":" in name or not name.lower().endswith(".mp4"):
        raise HTTPException(400, "非法作品文件名")
    path = OUTPUT_DIR / name
    if not path.is_file():
        raise HTTPException(404, "找不到原片")
    return path


def continuation_clip(name):
    try:
        return continuation.inspect(continuation_source(name))
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(422, f"无法读取作品：{exc}") from exc


def source_edit_state(name):
    # Follow older edits backwards until a saved timeline or the original.
    # Only decode matching history lines. New results already carry the full map.
    cuts, pending = None, []
    if HISTORY_FILE.exists():
        for line in reversed(HISTORY_FILE.read_text(encoding="utf8",errors="replace").splitlines()):
            if not name or name not in line:
                continue
            try:
                record = json.loads(line)
            except ValueError:
                continue
            if (record.get("result") or {}).get("name") != name:
                continue
            p = record.get("params",{})
            cuts = p.get("output_cuts")
            ranges = video_edit.generated_interval(p)
            if cuts or not ranges:
                break
            a,stop = ranges
            delta = p["total_frames"]-p["source_frames"]
            pending.append(dict(p,start=a,end=stop-delta,added=stop-a))
            name = p.get("source")
    for edit in reversed(pending):
        cuts = video_edit.output_cuts(dict(edit,cuts=cuts))
    return dict(output_cuts=cuts)


@app.get("/api/continuation/{name}")
def continuation_info(name: str):
    clip = continuation_clip(name)
    installed = hw.installed(tr.MODELS_DIR, tr.GPU)
    return {**source_edit_state(name), "frames": clip.frames, "fps": continuation.FPS, "video_edit": True, "supports_replace": True, "edge_overlap": True,
            "width": clip.width, "height": clip.height, "audio": clip.audio,
            "installed": {**{key: installed[key] for key in ("models", "missing", "adapters")},
                          "edit_turbo": list(tr.EDIT_TURBO)},
            "max_render_frames": continuation.MAX_RENDER_FRAMES,
            "render_stops": continuation.RENDER_STOPS}


class EditReq(BaseModel):
    source: str
    direction: str = Field(pattern="^(whole|before|after|middle|replace)$")
    engine: str = Field(pattern="^(ref2va|fl2va)$")
    start: int = Field(ge=0, strict=True)
    end: int = Field(ge=0, strict=True)
    frames: int = Field(gt=0, strict=True)
    keep_length: bool = False
    segment_budget: int = Field(0, ge=0, le=0, strict=True)
    cuts: list[int] = Field(default_factory=list)
    auto_anchor: bool = True
    extend_side: str = Field("after", pattern="^(before|after)$")
    sound: str = Field("preserve", pattern="^(preserve|generate|mute)$")
    refs: list[str] = Field(default_factory=list)
    bindings: dict[str,str] = Field(default_factory=dict)
    prompt: str = ""
    family: Optional[str] = None
    lora: Optional[str] = None
    fidelity: str = Field("fast", pattern="^(fast|high)$")
    seed: int = Field(-1, ge=-1, le=2147483647)


@app.post("/api/video-edit")
def submit_edit(req: EditReq):
    clip = continuation_clip(req.source)
    p = req.model_dump()
    p.update(generation_model(req.engine, req, prefer_pika=True, editing=True))
    p.update(mode="continuation", edit_version=1, size=[clip.width,clip.height],
             seed=secrets.randbelow(2147483647) if req.seed == -1 else req.seed,
             audio="generate" if req.sound=="generate" else "none",
             original_prompt=req.prompt.strip())
    try:
        p.update(video_edit.plan(clip.frames,p))
        p["output_cuts"] = video_edit.output_cuts(p)
        items, text = video_edit.references(p,assets.list())
        p["prompt"] = video_edit.instruction(p,text,items)
    except ValueError as exc:
        raise HTTPException(400,str(exc)) from exc
    return {"task":queue.submit("continuation",p).to_dict()}


@app.post("/api/continuation")
def submit_continuation(req: ContinuationReq):
    clip = continuation_clip(req.source)
    if (req.direction == "middle") != (req.split_frame is not None):
        raise HTTPException(400, "请选择原片内部的插入位置")
    if req.reference_frames != 1:
        raise HTTPException(400, "续拍已改为单帧衔接，请刷新工作台并重新选择重叠范围")
    try:
        _, render_frames = continuation.plan(clip.frames, req.total_frames, req.reference_frames,
                                             req.split_frame, req.resume_frame, req.overlap_frames)
        if req.frames is not None and req.frames != render_frames:
            raise ValueError("生成档位与预计成片长度不一致，请重新选择")
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    params = req.model_dump()
    params.update(generation_model("fl2va", req, prefer_pika=True))
    middle_label = "局部替换" if req.resume_frame is not None and req.resume_frame > req.split_frame else "中间插入"
    params.update(mode="continuation", source_frames=clip.frames, frames=render_frames,
                  size=[clip.width, clip.height],
                  seed=secrets.randbelow(2147483647) if req.seed == -1 else req.seed,
                  audio="generate" if clip.audio else "none",
                  original_prompt=req.prompt.strip(),
                  prompt=req.prompt.strip() or {"after": "片尾续拍", "before": "片头补拍", "middle": middle_label}[req.direction])
    task = queue.submit("continuation", params)
    return {"task": task.to_dict()}


@app.post("/api/queue/pause")
def queue_pause(body: dict):
    queue.set_paused(bool(body.get("paused", True)))
    return {"ok": True, "paused": queue.is_paused()}


@app.get("/api/local-models")
def local_models():
    return {"services": model_services.inventory()}


@app.get("/api/queue/state")
def queue_state():
    host = {}
    if psutil:
        try:
            cpu = psutil.cpu_percent(interval=0.1)
            ram = psutil.virtual_memory()
            host = dict(cpu=cpu, ram=ram.percent, total=ram.total, available=ram.available)
        except (OSError, psutil.Error):
            pass
    return {"host":host, "paused": queue.is_paused(), "idle_seconds": scheduling.idle_seconds(),
            "idle_gpu": gpu_info()}


@app.post("/api/tasks/{tid}/reschedule")
def reschedule(tid: str, body: dict):
    """改某个排队中任务的开始时间。"""
    t = queue.get(tid)
    if not t:
        raise HTTPException(404, "任务不存在")
    ts = _parse_schedule(body.get("scheduled_at"))
    idle = body.get("idle_minutes", 0)
    if type(idle) is not int or not 0 <= idle <= 240 or (ts and idle):
        raise HTTPException(400, "开始条件无效")
    with queue._lock:
        if t.status != "queued":
            raise HTTPException(400, "只有排队中的任务能改时间")
        t.scheduled_at = ts
        t.params["idle_minutes"] = idle
        t.params["release_vram"] = bool(ts and body.get("release_vram") is True)
        t.preflight = {}
        t.progress = ""
        queue._persist()
    return {"task": t.to_dict()}


@app.get("/api/tasks")
def tasks(limit: int = 100):
    return {"tasks": queue.list(limit)}


@app.get("/api/tasks/{tid}")
def task_detail(tid: str):
    t = queue.get(tid)
    if not t:
        raise HTTPException(404, "任务不存在")
    return {"task": t.to_dict()}


@app.post("/api/tasks/{tid}/cancel")
def cancel(tid: str):
    if not queue.cancel(tid):
        raise HTTPException(400, "无法取消（任务已结束或不存在）")
    return {"ok": True}


@app.get("/api/events")
async def events():
    """SSE：每 0.5 秒推一次任务快照。"""
    async def gen():
        while True:
            snap = json.dumps({"tasks": queue.list(30), "gpu": gpu_info()},
                              ensure_ascii=False)
            yield f"data: {snap}\n\n"
            await asyncio.sleep(0.5)

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache",
                                      "X-Accel-Buffering": "no"})


@app.get("/api/history")
def history(limit: int = 200, compact: bool = False):
    recs = []
    if HISTORY_FILE.exists():
        for line in HISTORY_FILE.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                recs.append(json.loads(line))
            except Exception:
                pass
    recs = recs[-limit:][::-1]
    # 只保留文件还在的
    recs = [r for r in recs
            if r.get("result", {}).get("path")
            and Path(r["result"]["path"]).exists()]
    if compact:
        for record in recs:
            record.pop("log_tail", None)
    return {"history": recs}


class WorkChange(BaseModel):
    ids: list[str]
    action: str
    confirm_permanent: bool = False


@app.get("/api/trash")
def trash_items():
    return {"items": work_library.deleted(HISTORY_FILE, OUTPUT_DIR), "assets": assets.trashed()}


@app.post("/api/trash/assets/{filename}/{action}")
def change_deleted_asset(filename: str, action: str):
    assets.change_trash(filename, action)
    return {"all": assets.list()}


@app.post("/api/works")
def change_works(req: WorkChange):
    if req.action == "purge" and not req.confirm_permanent:
        raise HTTPException(400, "请确认永久删除")
    return work_library.change(HISTORY_FILE, OUTPUT_DIR, req.ids, req.action)


@app.get("/files/cover/{name}")
def video_cover(name: str):
    if Path(name).name != name or ":" in name or not name.lower().endswith(".mp4"):
        raise HTTPException(400, "非法文件名")
    path = OUTPUT_DIR / name
    if not path.is_file():
        raise HTTPException(404, "视频不存在")
    try:
        return FileResponse(posters.cover(path, tr.TELA_EXE.parent, OUTPUT_DIR / ".covers"),
                            headers={"Cache-Control":"private, max-age=86400"})
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise HTTPException(422, "无法提取封面") from exc


@app.get("/files/output/{name}")
def out_file(name: str):
    if "/" in name or "\\" in name or ".." in name:
        raise HTTPException(400, "非法文件名")
    p = OUTPUT_DIR / name
    if not p.exists():
        raise HTTPException(404, "文件不存在")
    return FileResponse(p)


@app.get("/files/upload/{name}")
def up_file(name: str):
    if "/" in name or "\\" in name or ".." in name:
        raise HTTPException(400, "非法文件名")
    p = UPLOAD_DIR / name
    if not p.exists():
        raise HTTPException(404, "文件不存在")
    return FileResponse(p)


# ================================================================ 静态前端

if UI_DIR.is_dir():
    app.mount("/ui", StaticFiles(directory=str(UI_DIR), html=True), name="ui")


@app.get("/")
def root():
    idx = UI_DIR / "index.html"
    if idx.exists():
        return FileResponse(idx)
    return HTMLResponse(
        "<h1>tela-h3 后端已启动</h1>"
        "<p>前端还没放。API 文档: <a href='/docs'>/docs</a></p>"
    )


# ================================================================ 启动

def _lan_ip() -> str:
    import socket
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--listen", default="127.0.0.1:8080")
    args = ap.parse_args()
    host, _, port = args.listen.rpartition(":")
    host = host or "127.0.0.1"
    port = int(port)

    import uvicorn
    def _safe(s: str) -> str:
        enc = sys.stdout.encoding or "utf-8"
        try:
            s.encode(enc)
            return s
        except UnicodeEncodeError:
            return s.encode(enc, "replace").decode(enc)

    print("=" * 56)
    print("  tela-h3 WebUI")
    print(_safe(f"  Local:  http://127.0.0.1:{port}"))
    if host == "0.0.0.0":
        print(_safe(f"  LAN:    http://{_lan_ip()}:{port}"))
    print("=" * 56)
    uvicorn.run(app, host=host, port=port, log_level="info")


if __name__ == "__main__":
    main()
