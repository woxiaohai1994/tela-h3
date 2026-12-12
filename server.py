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
import native_edit
import posters
import work_library
import scheduling
import model_services
import prompt_format
import prompt_ai
import hardware as hw
import runtime_estimator as runtime
import vram_plan as vp
import logging
import os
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
from itertools import islice
from pathlib import Path
from typing import Annotated, Optional

from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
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


def history_records():
    try:
        with HISTORY_FILE.open(encoding="utf-8", errors="replace") as file:
            for line in file:
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                if isinstance(row, dict):
                    yield row
    except FileNotFoundError:
        return


def output_available(record):
    if record.get("status") != "done":
        return False
    result = record.get("result")
    path = result.get("path") if isinstance(result, dict) else None
    return isinstance(path, str) and bool(path) and Path(path).is_file()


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

# 成片引用登记表：作品 id -> 素材 id。同一条成片反复引用只留一份素材，
# 素材文件优先用硬链接（同一份数据，不额外占空间），跨盘时才退回复制。
CITE_FILE = tr.ROOT / "config" / "cited-works.json"
CITE_LOCK = threading.Lock()


def cited_map():
    try:
        data = json.loads(CITE_FILE.read_text(encoding="utf8"))
    except (OSError, ValueError):
        return {}
    return {str(k): str(v) for k, v in data.items()} if isinstance(data, dict) else {}


def save_cited(data):
    try:
        CITE_FILE.parent.mkdir(parents=True, exist_ok=True)
        CITE_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=0), encoding="utf8")
    except OSError:
        pass


TAG_FILE = tr.ROOT / "config" / "tags.json"


class TagStore:
    """作品与素材的自定义标签：id -> [标签]，只存在本机 config/tags.json。"""

    SCOPES = ("works", "assets")
    LIMIT = 12

    def __init__(self):
        self._lock = threading.Lock()
        self._data = self._read()

    @staticmethod
    def _read():
        try:
            raw = json.loads(TAG_FILE.read_text(encoding="utf8"))
        except (OSError, ValueError):
            raw = {}
        out = {}
        for scope in TagStore.SCOPES:
            group = raw.get(scope) if isinstance(raw, dict) else None
            out[scope] = {}
            if isinstance(group, dict):
                for key, value in group.items():
                    if isinstance(value, list):
                        names = [str(t) for t in value if str(t).strip()]
                        if names:
                            out[scope][str(key)] = names[: TagStore.LIMIT]
        return out

    @staticmethod
    def clean(items):
        out = []
        for item in items:
            name = " ".join(str(item).split()).lstrip("#")[:16]
            if name and name not in out:
                out.append(name)
        return out[: TagStore.LIMIT]

    def all(self):
        with self._lock:
            return {scope: {key: list(value) for key, value in group.items()}
                    for scope, group in self._data.items()}

    def set(self, scope, key, items):
        if scope not in self.SCOPES:
            raise HTTPException(400, "标签类型无效")
        if not key:
            raise HTTPException(400, "缺少对象编号")
        names = self.clean(items)
        with self._lock:
            group = self._data[scope]
            if names:
                group[key] = names
            else:
                group.pop(key, None)
            TAG_FILE.parent.mkdir(parents=True, exist_ok=True)
            tmp = TAG_FILE.with_name(TAG_FILE.name + ".tmp")
            tmp.write_text(json.dumps(self._data, ensure_ascii=False, indent=1), encoding="utf8")
            tmp.replace(TAG_FILE)
            return {s: {k: list(v) for k, v in g.items()} for s, g in self._data.items()}


tags = TagStore()


NAME_FILE = tr.ROOT / "config" / "names.json"


class NameStore:
    """作品与素材的自定义名字：id -> 名字，只存在本机 config/names.json。

    不改磁盘上的文件名，只覆盖界面显示，所以下载、引用、回收站都不受影响。
    """

    SCOPES = ("works", "assets")
    LIMIT = 40

    def __init__(self):
        self._lock = threading.Lock()
        self._data = self._read()

    @staticmethod
    def _read():
        try:
            raw = json.loads(NAME_FILE.read_text(encoding="utf8"))
        except (OSError, ValueError):
            raw = {}
        out = {}
        for scope in NameStore.SCOPES:
            group = raw.get(scope) if isinstance(raw, dict) else None
            out[scope] = {
                str(key): str(value)[: NameStore.LIMIT]
                for key, value in (group or {}).items()
                if isinstance(value, str) and value.strip()
            } if isinstance(group, dict) else {}
        return out

    @staticmethod
    def clean(name):
        text = "".join(ch for ch in str(name) if ch.isprintable())
        return " ".join(text.split())[: NameStore.LIMIT]

    def all(self):
        with self._lock:
            return {scope: dict(group) for scope, group in self._data.items()}

    def set(self, scope, key, name):
        if scope not in self.SCOPES:
            raise HTTPException(400, "名字类型无效")
        if not key:
            raise HTTPException(400, "缺少对象编号")
        clean = self.clean(name)
        with self._lock:
            group = self._data[scope]
            if clean:
                group[key] = clean
            else:
                group.pop(key, None)
            NAME_FILE.parent.mkdir(parents=True, exist_ok=True)
            tmp = NAME_FILE.with_name(NAME_FILE.name + ".tmp")
            tmp.write_text(json.dumps(self._data, ensure_ascii=False, indent=1), encoding="utf8")
            tmp.replace(NAME_FILE)
            return {s: dict(g) for s, g in self._data.items()}


names = NameStore()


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
    待处理任务保存在 queue.json，已结束的任务保存在 history.jsonl。
    """

    STATE_FILE = tr.ROOT / "queue.json"

    def __init__(self):
        self._lock = threading.Lock()
        self._tasks: dict = {}
        self._archive = {}
        self._unarchived = {}
        self._order: list = []
        self._queue: list = []
        self._paused = False          # 手动暂停整个队列
        self._restore()
        self._worker = threading.Thread(target=self._loop, daemon=True)
        self._worker.start()

    # ---------------- 持久化 ----------------

    def _persist(self):
        """在持有队列锁时保存尚未归档的任务，运行中的任务重启后会重跑。"""
        pending_ids = dict.fromkeys([*self._queue, *self._tasks])
        pend = [
            dict(id=t.id, mode=t.mode, params=t.params, submission=t.submission,
                 created=t.created, scheduled_at=t.scheduled_at)
            for t in (self._tasks[tid] for tid in pending_ids)
        ]
        try:
            tmp = self.STATE_FILE.with_suffix(".json.tmp")
            tmp.write_text(
                json.dumps({"paused": self._paused, "pending": pend,
                            "unarchived": list(self._unarchived.values())},
                           ensure_ascii=False, indent=1),
                encoding="utf-8",
            )
            tmp.replace(self.STATE_FILE)
        except OSError:
            logging.exception("Failed to persist the render queue")

    def _restore(self):
        """恢复任务历史和待处理任务，避免重跑已经归档的任务。"""
        for rec in history_records():
            if (isinstance(rec.get("id"), str) and isinstance(rec.get("params"), dict)
                    and isinstance(rec.get("created"), (int, float))
                    and rec.get("status") in ("done", "failed", "cancelled")):
                self._archive[rec["id"]] = rec
        try:
            data = json.loads(self.STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        if not isinstance(data, dict):
            data = {}
        self._paused = bool(data.get("paused"))
        for rec in data.get("unarchived", []):
            if rec["id"] not in self._archive:
                self._archive[rec["id"]] = rec
                if not self._save_history(rec):
                    self._unarchived[rec["id"]] = rec
        dropped = 0
        for rec in data.get("pending", []):
            try:
                t = Task(rec["mode"], rec["params"],
                         float(rec.get("scheduled_at") or 0))
                t.created = float(rec.get("created") or t.created)
            except (KeyError, TypeError, ValueError):
                dropped += 1
                continue
            t.submission = rec.get("submission")
            t.id = rec.get("id") or t.id
            if t.id in self._archive or t.id in self._tasks:
                continue
            self._tasks[t.id] = t
            self._queue.append(t.id)
        if dropped:
            print(f"[queue] 恢复时跳过 {dropped} 条损坏记录")
        created = {tid: rec["created"] for tid, rec in self._archive.items()}
        created.update((tid, t.created) for tid, t in self._tasks.items())
        self._order = sorted(created, key=created.get)

    def submit(self, mode: str, params: dict, scheduled_at: float = 0.0) -> Task:
        t = Task(mode, params, scheduled_at)
        if studio_bridge is not None and studio_bridge.external_id.get():
            t.id = studio_bridge.external_id.get()
            if tr.studio_reserve.get() is not None:
                t.params["studio_reserve_mb"] = tr.studio_reserve.get()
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

    def _snapshot(self, tid: str):
        t = self._tasks.get(tid)
        rec = t.to_dict() if t else self._archive.get(tid)
        if rec is None:
            return None
        rec = dict(rec, output_available=output_available(rec))
        # 队首的排队任务：界面用它显示「下一个生成」，插队后立刻能看到变化。
        if t is not None and t.status == "queued" and tid in self._queue:
            rec["queue_rank"] = self._queue.index(tid)
        return rec

    def detail(self, tid: str):
        with self._lock:
            return self._snapshot(tid)

    def list(self, limit: int = 100) -> list:
        return self.page(limit)[0]

    def page(self, limit: int, offset: int = 0, include_active: bool = False):
        with self._lock:
            if include_active:
                ids = []
                archived = 0
                active = 0
                end = min(offset + limit, len(self._archive))
                for tid in reversed(self._order):
                    if tid in self._tasks:
                        ids.append(tid)
                        active += 1
                    elif archived < end:
                        if archived >= offset:
                            ids.append(tid)
                        archived += 1
                    if active == len(self._tasks) and archived == end:
                        break
                total = len(self._archive)
            else:
                total = len(self._order)
                ids = reversed(self._order[max(0, total - offset - limit):max(0, total - offset)])
            return [self._snapshot(tid) for tid in ids], total > offset + limit

    def set_paused(self, paused: bool):
        with self._lock:
            self._paused = bool(paused)
            self._persist()

    def is_paused(self) -> bool:
        return self._paused

    def cancel(self, tid: str) -> bool:
        with self._lock:
            t = self.get(tid)
            if not t:
                return False
            if t.status == "queued":
                t.status = "cancelled"
                t.finished = time.time()
                if tid in self._queue:      # 预检中的任务可能已被挪走
                    self._queue.remove(tid)
                t.cancel.set()
                self._finish(t)
                return True
            if t.status == "running":
                t.cancel.set()
                return True
        return False

    def jump(self, tid: str) -> str:
        """插队：把排队中的任务挪到队首，当前任务结束后先跑它。
        返回错误文案，空字符串表示成功。"""
        with self._lock:
            t = self._tasks.get(tid)
            if not t:
                return "任务不存在"
            if t.status != "queued" or tid not in self._queue:
                return "任务已经开始，无法插队"
            if t.params.get("idle_minutes") or t.scheduled_at > time.time():
                return "定时或闲时任务不能插队，请先把开始时间改成「立即」"
            if self._queue[0] == tid:
                return ""
            self._queue.remove(tid)
            self._queue.insert(0, tid)
            self._persist()
            return ""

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
            t.forecast = predictor.estimate(t.params)
            budget_token = tr.studio_reserve.set(t.params.get("studio_reserve_mb"))
            try:
                res = self._dispatch(t, on_line)
            finally:
                tr.studio_reserve.reset(budget_token)
            t.finished = time.time()
            if res.plan:
                # 这一单到底给了多少显存、有没有分段、超时给了多久——留档可查
                t.params["vram_plan"] = {
                    k: res.plan.get(k) for k in
                    ("budget_mb", "budget_arg", "free_mb", "total_mb", "act_mb",
                     "window_frames", "window_overlap", "windows", "fp4_attention", "ref_cache_report",
                     "expect_s", "timeout_s", "rough", "gpu_error")
                }
            out = res.out_path
            if res.ok and out and Path(out).exists():
                p = Path(out)
                # Record actual CLI options, excluding paths to user inputs and prompt text.
                opts = {}
                for i, flag in enumerate(res.cmd[:-1]):
                    if flag in {"--checkpoint","--quant","--lora","--sampler","--cfg","--shift","--knots","--steps","--spark","--seed",
                                "--ref-cache","--window-blend","--window-frames","--window-overlap"}:
                        opts.setdefault(flag[2:], []).append(res.cmd[i+1])
                t.params["engine_options"] = opts
                t.result = {
                    "path": str(p),
                    "name": p.name,
                    "url": f"/files/output/{p.name}",
                    "seconds": round(res.seconds, 1),
                    "size": p.stat().st_size,
                }
                status = "done"
                t.clock.observe("saved", 0, t.finished, t.steps)
                if t.stage and t.stage_started:
                    t.stage_times[t.stage] = round(t.stage_times.get(t.stage, 0) + t.finished - t.stage_started, 3)
                    t.stage_started = 0
            else:
                status = "cancelled" if t.cancel.is_set() else "failed"
                t.error = res.error or (
                    "未产出文件" if res.ok else "生成失败")
                t.result = {"stderr_tail": res.stderr_tail[-3000:]}
        except HTTPException as e:
            status = "failed"
            t.error = str(e.detail)
            t.finished = time.time()
        except Exception as e:
            status = "failed"
            t.error = f"{type(e).__name__}: {e}"
            t.finished = time.time()

        with self._lock:
            t.status = status
            self._finish(t)
        t.record_runtime()

    def _dispatch(self, t: Task, on_line) -> tr.RenderResult:
        """失败自愈：OOM、超时、步速异常都换一档重来。

        降档顺序对画面伤害最小：先不动画面（少给显存 / 分段），最后才降分辨率。
        用户取消、参数错误这类失败不重试。
        """
        plans = vp.attempts(t.params) if t.mode in ("t2v", "ref2va", "fl2va") else [{}]
        last = None
        for i, patch in enumerate(plans):
            if patch.get("memory_retry") and last.plan and 0 < last.plan.get("window_frames", 0) <= 141:
                break
            if i:
                t.logs.append(f"[retry] 第 {i+1} 次尝试：{patch}")
                t.progress = f"降档重试（第 {i+1} 次）"
            supply = dict(t.params, **patch)
            last = self._dispatch_once(t, supply, on_line)
            if last.ok:
                if patch and not patch.get("memory_retry"):
                    t.params.update(patch)
                return last
            if i + 1 == len(plans) or not vp.retryable(last.error):
                return last
        return last

    def _dispatch_once(self, t: Task, p: dict, on_line) -> tr.RenderResult:
        kw = {"on_progress": on_line, "cancel_flag": t.cancel, "family":p.get("family")}
        if p.get("render_profile"):
            kw["render_profile"] = p["render_profile"]
            kw["memory_retry"] = p.get("memory_retry", False)
        mode = t.mode

        if mode == "continuation":
            if p.get("edit_version") == 2:
                return native_edit.render(continuation_source(p["source"]), p, assets.list(), on_line, t.cancel)
            if p.get("edit_version") not in (None, 0, 1):
                raise ValueError("不支持的编辑版本，请更新工作台")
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

        raise HTTPException(400, f"未知模式: {mode}")

    def _finish(self, t: Task):
        """在持有队列锁时先写历史，再从待处理状态移除。"""
        rec = t.to_dict()
        if not self._save_history(rec):
            self._unarchived[t.id] = rec
        self._archive[t.id] = rec
        del self._tasks[t.id]
        self._persist()

    @staticmethod
    def _save_history(rec: dict):
        try:
            with open(HISTORY_FILE, "a", encoding="utf-8") as f:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
            return True
        except OSError:
            logging.exception("Failed to archive render task %s", rec["id"])
            return False


if __name__ == "__main__" and sys.platform == "win32" and Path(__file__).with_name("shared_worker.py").is_file():
    import shared_worker
    _worker_lock = shared_worker.acquire()
    if shared_worker.listening(int(sys.argv[sys.argv.index("--listen")+1].rsplit(":",1)[1]) if "--listen" in sys.argv else 8080):
        raise SystemExit("Port already in use")
    shared_worker.wait_for_renderer(tr.TELA_EXE)
queue = Queue()
listen_host = "127.0.0.1"

# 局域网访问是运行期状态，改开关不需要重启进程：
#   本机 / 局域网 / 主站共享 三档只影响「谁能访问」和「主站接口要不要密钥」，
#   端口绑定在启动时决定，只有「只绑了本机地址却要开放局域网」才需要重启。
access = {"mode": None}
LOCAL_HOSTS = {"127.0.0.1", "::1", "localhost", "0.0.0.0"}
_own_addresses = {"at": 0.0, "set": set()}


def own_addresses():
    """本机自己的网卡地址：用 192.168.x.x 打开工作台时客户端 IP 就是它，不能当成外网。"""
    if time.time() - _own_addresses["at"] > 30 or not _own_addresses["set"]:
        try:
            import shared_worker
            _own_addresses["set"] = set(shared_worker.lan_addresses())
        except Exception:
            _own_addresses["set"] = set()
        _own_addresses["at"] = time.time()
    return _own_addresses["set"]


def access_mode():
    if access["mode"] is None:
        mode = "local"
        if listen_host not in ("127.0.0.1", "localhost"):
            try:
                import shared_worker
                mode = shared_worker.read_mode()
            except Exception:
                mode = "lan"
        access["mode"] = mode
    return access["mode"]


def sharing():
    return access_mode() == "lan-share"


@app.middleware("http")
async def lan_gate(request: Request, call_next):
    """本机模式只接受这台电脑发起的请求；局域网与主站共享放行整个网段。"""
    if access_mode() == "local":
        host = (request.client.host if request.client else "") or ""
        if host not in LOCAL_HOSTS and host not in own_addresses():
            return JSONResponse({"detail": "局域网访问已关闭"}, status_code=403)
    return await call_next(request)


# ================================================================ 请求模型

class SubmitReq(BaseModel):
    render_profile: Optional[str] = Field(None, pattern="^(preview|balanced|quality)$")
    mode: str = Field(..., pattern="^(t2v|ref2va|fl2va)$")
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
    # 定时：ISO 字符串（如 "2026-12-05T18:30"）或 Unix 时间戳；空 = 立即生成
    scheduled_at: Optional[str] = None
    release_vram: bool = False
    studio_prompt: bool = False
    bindings: dict[str,str] = Field(default_factory=dict)
    idle_minutes: int = Field(0, ge=0, le=240)
    # 版本谱系：draft 是用户自己写的原稿，expanded 是 AI 扩写稿。
    draft: Optional[str] = None
    expanded: Optional[str] = None
    version_root: Optional[str] = None
    version_parent: Optional[str] = None


class ExpandPromptReq(BaseModel):
    draft: str = Field(..., min_length=1, max_length=4000)
    # 五种提示词模式；空 = 按素材槽位推导（前端正常都会传）
    mode: Optional[str] = None
    seconds: float = 4.0
    size: Optional[list] = None
    # 按引擎顺序：{"id", "role", "retention", "shots", "note"}；也兼容旧的纯 id 字符串
    refs: list = []
    # {"first": bool, "last": bool}：只有关键帧模式才有
    keyframes: dict = {}
    auto_mode: bool = True
    previous: Optional[str] = None
    previous_draft: Optional[str] = None
    include_previous: bool = False
    provider: Optional[str] = None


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
    available = hw.installed(tr.MODELS_DIR, tr.GPU)
    return {
        "sizes": {k: [list(x) for x in v] for k, v in tr.SIZE_PRESETS.items()},
        "frames": tr.VALID_FRAMES,
        "frames_seconds": {f: round(tr.frames_to_seconds(f), 2) for f in tr.VALID_FRAMES},
        "loras": {k: {"desc": v[1], "ckpt": v[2]} for k, v in tr.LORAS.items()},
        "installed": {**available, "edit_turbo": hw.reference_turbo(available)},
        "render_profiles": {m: hw.render_profiles(m, available) for m in hw.MODES},
        "pika_lcm": True,
        "knots": {"pika6": tr.KNOTS_PIKA_6, "turbo4": tr.KNOTS_TURBO_4, "turbo8": tr.KNOTS_TURBO_8,
                  "base25": tr.KNOTS_BASE_25},

        "assets": assets.list(),
    }


@app.get("/api/assets")
def list_assets():
    return {"assets": assets.list()}


@app.get("/api/tags")
def read_tags():
    return tags.all()


class TagEdit(BaseModel):
    scope: str
    id: str
    tags: list[str] = []


@app.post("/api/tags")
def write_tags(req: TagEdit):
    return tags.set(req.scope, req.id, req.tags)


@app.get("/api/names")
def read_names():
    return names.all()


class NameEdit(BaseModel):
    scope: str
    id: str
    name: str = ""


@app.post("/api/names")
def write_names(req: NameEdit):
    return names.set(req.scope, req.id, req.name)


class WorkCite(BaseModel):
    id: str


@app.post("/api/assets/from-work")
def asset_from_work(req: WorkCite):
    """把一条成片登记成素材，供提示词引用。

    同一条成片只登记一次：已经在素材库里就直接复用，不再复制一份；
    新建时优先硬链接到成片（同一个 inode，不重复占磁盘），跨盘才复制。
    """
    record = next((row for row in history_records() if row.get("id") == req.id), None)
    if not record or not output_available(record):
        raise HTTPException(404, "找不到这条作品的成片文件，可能已移入回收站")
    src = Path(record["result"]["path"])
    if src.parent.resolve() != OUTPUT_DIR.resolve() or src.suffix.lower() != ".mp4":
        raise HTTPException(409, "成片路径异常")
    with CITE_LOCK:
        cited = cited_map()
        existing = assets.get(cited.get(req.id))
        if existing:
            return {"asset": existing, "all": assets.list(), "reused": True}
        params = record.get("params") or {}
        text = " ".join(str(params.get("original_prompt") or params.get("prompt") or "").split())
        label = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", text)[:24].strip() or "成片"
        stem = f"{int(time.time()*1000)}_{uuid.uuid4().hex[:6]}"
        dst = UPLOAD_DIR / f"{stem}.mp4"
        try:
            os.link(src, dst)
            # 硬链接继承的是成片的旧时间戳，会让新素材按「上传时间」排到中间、
            # 把已有素材的编号整体顶走；这里统一盖上引用时间，编号和排序才和以前一致。
            os.utime(dst, None)
        except OSError:
            shutil.copyfile(src, dst)
        item = assets.add(dst, label + ".mp4")
        # 素材被移进回收站或删掉后，登记表里的旧 id 不再复用。
        cited = {k: v for k, v in cited.items() if assets.get(v)}
        cited[req.id] = item["id"]
        save_cited(cited)
    return {"asset": item, "all": assets.list(), "reused": False}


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
        with CITE_LOCK:
            cited = cited_map()
            left = {k: v for k, v in cited.items() if v != aid}
            if left != cited:
                save_cited(left)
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


# ---------------------------------------------------------------- AI 扩写

@app.get("/api/prompt/settings")
def prompt_settings():
    return prompt_ai.settings()


@app.post("/api/prompt/settings")
def save_prompt_settings(body: dict):
    try:
        return prompt_ai.save(body)
    except prompt_ai.ExpandError as e:
        raise HTTPException(400, str(e))


@app.post("/api/prompt/test")
def prompt_test(body: dict):
    try:
        return prompt_ai.probe((body or {}).get("provider"))
    except prompt_ai.ExpandError as e:
        raise HTTPException(400, str(e))


@app.post("/api/prompt/expand")
def prompt_expand(req: ExpandPromptReq):
    """按官方规范扩写。

    素材不只是「有几张图」：把 tag、角色、保留方式、镜号范围一起交过去，
    模型才知道每条参考在图里该起什么作用（以前只传 kind，它只能猜）。
    """
    catalog = {a["id"]: a for a in assets.list()}
    counters = {"image": 0, "video": 0, "audio": 0}
    refs = []
    for raw in req.refs[:12]:
        aid = str(raw.get("id") if isinstance(raw, dict) else raw)
        item = catalog.get(aid)
        if not item:
            continue
        kind = item["kind"]
        counters[kind] += 1
        rules = raw if isinstance(raw, dict) else {}
        try:
            file_path = str(UPLOAD_DIR / item.get("name", ""))
        except Exception:
            file_path = ""
        refs.append({
            "label": "<%s %d>" % (tr.LABEL[kind], counters[kind]),
            "kind": kind,
            "tag": item.get("tag", ""),
            "name": item.get("name", ""),
            "path": file_path if item.get("name") else "",
            "role": str(rules.get("role") or ""),
            "retention": str(rules.get("retention") or ""),
            "shots": rules.get("shots") or [],
            "note": str(rules.get("note") or ""),
        })
    keyframes = {"first": bool((req.keyframes or {}).get("first")),
                 "last": bool((req.keyframes or {}).get("last"))}
    # 关键帧图也让扩写模型看一眼：以前只传了「有没有首帧/尾帧」两个布尔值
    frames_images = []
    for key in ("first", "last"):
        value = (req.keyframes or {}).get(key)
        aid = value if isinstance(value, str) else ""
        item = catalog.get(aid)
        if not item or item.get("kind") != "image":
            continue
        frames_images.append({"key": key, "name": item.get("name", ""),
                              "path": str(UPLOAD_DIR / item.get("name", "")) if item.get("name") else ""})
    try:
        return prompt_ai.expand(
            req.draft, mode=req.mode, seconds=req.seconds, size=req.size,
            refs=refs, keyframes=keyframes, auto_mode=req.auto_mode,
            frames_images=frames_images,
            previous=req.previous, previous_draft=req.previous_draft,
            include_previous=req.include_previous,
            provider=req.provider)
    except prompt_ai.ExpandError as e:
        raise HTTPException(400, str(e))


def _version_rows(tid: str):
    """同一谱系里的所有生成记录，按时间正序。"""
    records: dict = {}
    for task in list(queue._tasks.values()):
        records[task.id] = task.to_dict()
    for rec in history_records():
        rid = rec.get("id")
        if rid and rid not in records:
            records[rid] = rec
    current = records.get(tid)
    if current is None:
        raise HTTPException(404, "找不到这条记录")
    root = ((current.get("params") or {}).get("version") or {}).get("root") or tid
    rows = []
    for rid, rec in records.items():
        p = rec.get("params") or {}
        if ((p.get("version") or {}).get("root") or rid) != root:
            continue
        if p.get("mode") == "continuation":
            continue
        rows.append({
            "id": rid,
            "created": rec.get("created"),
            "status": rec.get("status"),
            "draft": p.get("prompt_draft") or p.get("original_prompt") or "",
            "expanded": p.get("prompt_expanded") or "",
            "prompt": p.get("original_prompt") or p.get("prompt") or "",
            "result": rec.get("result"),
            "error": rec.get("error"),
            "elapsed": rec.get("elapsed"),
            "mode": p.get("mode"),
            "size": p.get("size"),
            "frames": p.get("frames") or p.get("total_frames"),
            "seed": p.get("seed"),
            "lora": p.get("lora"),
            "family": p.get("family"),
            "audio": p.get("audio"),
        })
    rows.sort(key=lambda row: row.get("created") or 0)
    return root, current, rows


@app.get("/api/versions/{tid}")
def work_versions(tid: str):
    root, current, rows = _version_rows(tid.strip())
    for index, row in enumerate(rows):
        row["index"] = index + 1
    return {"root": root, "current": current.get("id"), "versions": rows}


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
    profile = getattr(req, "render_profile", None)
    adapter = req.lora or "none"
    fidelity = req.fidelity
    if profile:
        adapter = hw.render_profiles(mode, available)[profile]
        fidelity = "high" if profile == "quality" else "fast"
    elif prefer_pika and req.lora is None and "pika_" + mode in available["adapters"]:
        adapter = "pika_" + mode
    if not profile and editing and req.lora is None and hw.adapter_key(mode, "turbo4") in available["adapters"]:
        adapter = "turbo4"
    adapter = hw.sampler_key(mode, adapter)
    weight = hw.adapter_key(mode, adapter)
    if mode == "ref2va" and adapter in hw.REF_TURBO and weight not in available["adapters"]:
        raise HTTPException(400, f"请在安装助手中补装全能参考专用权重 {weight}")
    if weight != "none" and (weight not in available["adapters"] or hw.ADAPTERS[weight][0] != mode):
        raise HTTPException(400, "未安装或不支持该采样方案，请重新选择")
    return dict(family=family, lora=adapter, fidelity=fidelity if family == "nvfp4" else "fast")


@app.post("/api/submit")
def submit(req: SubmitReq):
    params = req.model_dump()
    mode = "ref2va" if req.mode=="ref2va" else "fl2va"
    params.update(generation_model(mode, req))
    params["original_prompt"] = req.prompt
    draft = (req.draft or req.prompt).strip()
    params["prompt_draft"] = draft
    params["prompt_expanded"] = (req.expanded or "").strip() or None
    params["version"] = {
        "root": (req.version_root or "").strip() or secrets.token_hex(8),
        "parent": (req.version_parent or "").strip() or None,
    }
    if req.seed == -1:
        params["seed"] = secrets.randbelow(2147483647)
    params.pop("scheduled_at", None)
    if params.get("size"):
        if len(params["size"]) != 2 or any(type(x) is not int or x < 32 or x > 4096 for x in params["size"]):
            raise HTTPException(400, "宽高须在 32 到 4096 之间")
        params["size"] = list(tr.snap_size(*params["size"]))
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
            "source_reference_control": True,
            "width": clip.width, "height": clip.height, "audio": clip.audio,
            "installed": {**{key: installed[key] for key in ("models", "missing", "adapters")},
                          "edit_turbo": hw.reference_turbo(installed)},
            "max_render_frames": continuation.MAX_RENDER_FRAMES,
            "render_stops": continuation.RENDER_STOPS}


def edit_limits(engine):
    # Local H3 declares no additional reference duration bounds.
    return {}


@app.get("/api/video-timeline/{name}")
def video_timeline(name: str):
    try:
        index = native_edit.probe(continuation_source(name))
    except (ValueError, OSError, KeyError, subprocess.SubprocessError) as exc:
        raise HTTPException(422, f"无法读取原片：{exc}") from exc
    installed = hw.installed(tr.MODELS_DIR, tr.GPU)
    return dict(index=index, **source_edit_state(name), render_stops=continuation.RENDER_STOPS,
                limits={k:edit_limits(k) for k in ("ref2va","fl2va")},
                installed={**{k:installed[k] for k in ("models","missing","adapters")},
                           "edit_turbo":hw.reference_turbo(installed)})


class EditReq(BaseModel):
    render_profile: Optional[str] = Field(None, pattern="^(preview|balanced|quality)$")
    edit_version: int = Field(1, ge=1, le=2, strict=True)
    version: str = ""
    reference: str = Field("image", pattern="^(image|video)$")
    insert: bool = Field(False, strict=True)
    locations: list[str] = Field(default_factory=list)
    operation_id: str = Field("", max_length=80)
    anchors: Optional[list[tuple[str,int]]] = None
    start_us: Optional[int] = Field(None, strict=True)
    end_us: Optional[int] = Field(None, strict=True)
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
    reference_source: Optional[bool] = None
    extend_side: str = Field("after", pattern="^(before|after)$")
    sound: str = Field("preserve", pattern="^(preserve|generate|mute)$")
    refs: list[str] = Field(default_factory=list)
    bindings: dict[str,str] = Field(default_factory=dict)
    prompt: str = ""
    family: Optional[str] = None
    lora: Optional[str] = None
    fidelity: str = Field("fast", pattern="^(fast|high)$")
    seed: int = Field(-1, ge=-1, le=2147483647)


_edit_submission = threading.Lock()


@app.post("/api/video-edit")
def submit_edit(req: EditReq):
    if req.edit_version == 2:
        p = req.model_dump()
        p.update(generation_model(req.engine, req, editing=True))
        p.update(mode="continuation", original_prompt=req.prompt.strip(), audio="none", sound="preserve",
                 seed=secrets.randbelow(2147483647) if req.seed == -1 else req.seed)
        if req.frames not in continuation.RENDER_STOPS or req.keep_length:
            raise HTTPException(400,"无效的生成档位或旧版时长设置")
        try:
            index = native_edit.probe(continuation_source(req.source))
            native_edit.prepare(index,p,assets.list(),edit_limits(req.engine))
            boundaries = index["frames"] + [index["duration"]]
            if ((req.start_us is not None and req.start_us != boundaries[req.start]) or
                (req.end_us is not None and req.end_us != boundaries[req.end]) or
                (req.anchors is not None and req.anchors != p["anchors"])):
                raise ValueError("参考角色或源帧时间已变化，请重新打开")
        except (ValueError, OSError, KeyError, subprocess.SubprocessError) as exc:
            raise HTTPException(400,str(exc)) from exc
        with _edit_submission:
            if req.operation_id:
                with queue._lock:
                    for tid in reversed(queue._order):
                        task = queue._tasks.get(tid)
                        previous = task.params if task else queue._archive[tid]["params"]
                        if previous.get("operation_id") == req.operation_id:
                            if previous.get("version") != req.version or previous.get("source") != req.source:
                                raise HTTPException(409,"提交编号已用于另一作品")
                            return {"task":queue._snapshot(tid)}
            return {"task":queue.submit("continuation",p).to_dict()}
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


class LanModeReq(BaseModel):
    mode: str = Field(..., pattern="^(local|lan|lan-share)$")


@app.post("/api/lan-mode")
def set_lan_mode(req: LanModeReq):
    """切换局域网访问模式。运行期即时生效，只有需要重新绑定端口时才重启后台。"""
    import shared_worker as worker
    with queue._lock:
        running = [t for t in queue._tasks.values() if t.status == "running"]
    if running:
        raise HTTPException(409, "有任务正在生成，等队列空闲后再切换局域网访问")
    try:
        worker.write_mode(req.mode)
    except OSError as exc:
        raise HTTPException(500, f"写入局域网模式失败: {exc}") from exc
    # 只绑了本机地址却要开放局域网：必须换监听地址，只能重启进程。
    if req.mode != "local" and listen_host not in ("0.0.0.0", "::"):
        if sys.platform != "win32" or not Path(__file__).with_name("switch_mode.py").is_file():
            raise HTTPException(400, "当前启动方式只监听了本机地址，请用 start.bat 重新启动后再开启局域网")
        subprocess.Popen([sys.executable, "-X", "utf8", "switch_mode.py", req.mode],
                         cwd=str(tr.ROOT), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL,
                         creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP)
        threading.Timer(0.8, lambda: os._exit(0)).start()
        return {"ok": True, "mode": req.mode, "restarting": True}
    access["mode"] = req.mode
    return {"ok": True, "mode": req.mode, "restarting": False}


@app.post("/api/tasks/{tid}/reschedule")
def reschedule(tid: str, body: dict):
    """改某个排队中任务的开始时间。"""
    ts = _parse_schedule(body.get("scheduled_at"))
    idle = body.get("idle_minutes", 0)
    if type(idle) is not int or not 0 <= idle <= 240 or (ts and idle):
        raise HTTPException(400, "开始条件无效")
    with queue._lock:
        t = queue.get(tid)
        if not t:
            if tid in queue._archive:
                raise HTTPException(400, "只有排队中的任务能改时间")
            raise HTTPException(404, "任务不存在")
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
def tasks(limit: Annotated[int, Query(ge=1)] = 100,
          offset: Annotated[int, Query(ge=0)] = 0, include_active: bool = False):
    rows, has_more = queue.page(limit, offset, include_active)
    return {"tasks": rows, "has_more": has_more}


@app.get("/api/tasks/{tid}")
def task_detail(tid: str):
    record = queue.detail(tid)
    if record is None:
        raise HTTPException(404, "任务不存在")
    return {"task": record}


@app.post("/api/tasks/{tid}/cancel")
def cancel(tid: str):
    if not queue.cancel(tid):
        raise HTTPException(400, "无法取消（任务已结束或不存在）")
    return {"ok": True}


@app.post("/api/tasks/{tid}/jump")
def jump(tid: str):
    """排队中的任务插队：挪到队首，当前任务结束后立刻开始。"""
    error = queue.jump(tid)
    if error:
        raise HTTPException(400, error)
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
def history(limit: Annotated[int, Query(ge=1)] = 200, compact: bool = False):
    newest = reversed(list(history_records()))
    recs = list(islice(filter(output_available, newest), limit))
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


@app.get("/files/cover/asset/{name}")
def asset_cover(name: str):
    """素材库里视频的封面，生成一次后缓存在 uploads/.covers。"""
    if Path(name).name != name or ":" in name or kind_of(name) != "video":
        raise HTTPException(400, "非法文件名")
    path = UPLOAD_DIR / name
    if not path.is_file():
        raise HTTPException(404, "视频不存在")
    try:
        return FileResponse(posters.cover(path, tr.TELA_EXE.parent, UPLOAD_DIR / ".covers"),
                            headers={"Cache-Control": "private, max-age=86400"})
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
    global listen_host
    ap = argparse.ArgumentParser()
    ap.add_argument("--listen", default="127.0.0.1:8080")
    args = ap.parse_args()
    host, _, port = args.listen.rpartition(":")
    host = host or "127.0.0.1"
    port = int(port)
    listen_host = host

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


# Some installations supply a private integration alongside the workbench.
# Keep the standalone distribution usable without that optional module.
if Path(__file__).with_name("studio_bridge.py").is_file():
    import studio_bridge
    studio_bridge.install(sys.modules[__name__])
else:
    studio_bridge = None

if __name__ == "__main__":
    main()
