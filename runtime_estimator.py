"""Local, incremental nearest-neighbour runtime estimates. All durations are seconds."""

from __future__ import annotations

import json
import logging
import math
import threading
from functools import lru_cache
from pathlib import Path
from statistics import median

STEPS = {"turbo4": 4, "turbo8": 8, "pika_fl2va": 6, "pika_ref2va": 6, "none": 25}
MODES = ("t2v", "fl2va", "ref2va")


def features(p):
    if p.get("parts"):
        raise ValueError("Multi-pass edits have no single-render forecast")
    if p.get("edit_version"):
        anchors = dict(p["anchors"])
        source = [] if p.get("reference_source") is False else [p["source"]]
        refs = [*source, *anchors, *p["refs"]] if p["engine"] == "ref2va" else []
        p = dict(p, mode=p["engine"], refs=refs,
                 first_frame=not refs and "first_frame" in anchors,
                 last_frame=not refs and "last_frame" in anchors)
    w, h = p["size"]
    frames = int(p["frames"])
    if p["mode"] not in MODES or not (
        0 < w <= 4096 and 0 < h <= 4096 and 0 < frames <= 10000
    ):
        raise ValueError("Unsupported render dimensions or mode")
    adapter = p.get("lora") or "none"
    return dict(
        mode=p["mode"],
        pixels=int(w * h),
        frames=frames,
        adapter=adapter,
        steps=STEPS[adapter],
        family=p.get("family") or "nvfp4",
        precision=p.get("fidelity") or "fast",
        audio=p.get("audio", "generate"),
        refs=len(p.get("refs") or []),
        first=bool(p.get("first_frame")),
        last=bool(p.get("last_frame")),
    )


def historical(t, device):
    """Import old successful tasks even when their output has since been removed."""
    if t.get("status") != "done" or t.get("mode") not in MODES:
        return None
    return dict(
        id=t["id"],
        device=device,
        status="done",
        created=t.get("created", 0),
        x=features(t["params"]),
        elapsed=float(t["elapsed"]),
        stages=t.get("stage_times") or {},
        steps=t.get("step_times") or [],
        forecast=t.get("forecast"),
        source="legacy",
    )


def volume(x):
    return x["pixels"] * x["frames"] / (1280 * 704 * 73)


def work(x):
    # Linear token work plus attention. A conservative prior, not a hardware benchmark.
    v = volume(x)
    return (
        v * (1 + 0.14 * v) * (x["steps"] + 1) * (1.2 if x["precision"] == "high" else 1)
    )


def distance(x, y):
    return (
        abs(math.log(x["pixels"] / y["pixels"]))
        + abs(math.log(x["frames"] / y["frames"]))
        + 0.55 * abs(math.log(x["steps"] / y["steps"]))
        + 0.32 * (x["adapter"] != y["adapter"])
        + 1.5 * (x["family"] != y["family"])
        + 0.45 * (x["precision"] != y["precision"])
        + 0.12 * (x["audio"] != y["audio"])
        + 0.19 * abs(x["refs"] - y["refs"])
        + 0.12 * (x["first"] != y["first"])
        + 0.12 * (x["last"] != y["last"])
    )


def weighted(values):
    values = sorted(values)
    half = sum(w for _, w in values) / 2
    for value, weight in values:
        half -= weight
        if half <= 1e-10:
            return value
    return values[-1][0]


def split(row):
    total, st = row["elapsed"], row["stages"]
    if 0 < st.get("step", 0) < total:
        before = min(
            total - st["step"],
            sum(st.get(k, 0) for k in ("startup", "loading", "encode")),
        )
        return before, st["step"], total - before - st["step"]
    # Legacy records only have total time. Bound fixed costs on long renders.
    before = min(total * 0.35, 9)
    tail = min(total * 0.15, 1.5 + 1.6 * volume(row["x"]))
    return before, total - before - tail, tail


PHASES = ("startup", "loading", "encode", "step", "decode", "done")


def phase_estimates(x, candidates):
    """Choose neighbours separately for each cost. Never learn invented splits."""
    pools = {k: [] for k in PHASES}
    for d, age, row in candidates:
        y, st = row["x"], row["stages"]
        if not all(st.get(k, 0) > 0 for k in PHASES[:-1]):
            continue
        # Older logs stop the stage timer on entry to 'done'. Include the
        # unaccounted wall time in finalization once, even for newer logs.
        finish = max(0, row["elapsed"] - sum(st[k] for k in PHASES[:-1]))
        ratio = volume(x) / volume(y)
        frames = x["frames"] / y["frames"]
        model = 1.5 * (x["family"] != y["family"]) + 0.45 * (
            x["precision"] != y["precision"]
        )
        audio = 0.25 * (x["audio"] != y["audio"])
        refs = 0.3 * (abs(x["refs"] - y["refs"]) + (x["last"] != y["last"]))
        size = abs(math.log(ratio))
        estimates = {
            "startup": (model, st["startup"]),
            "loading": (model + 0.2 * (x["adapter"] != y["adapter"]), st["loading"]),
            "encode": (model + refs + audio, st["encode"]),
            "step": (d, st["step"] * work(x) / work(y)),
            "decode": (size + audio + 0.2 * model, st["decode"] * ratio),
            "done": (size + audio, finish * (0.35 + 0.65 * frames)),
        }
        for k, (dist, value) in estimates.items():
            pools[k].append((dist, age, value))
    if not pools["step"]:
        return None
    # A distant measured run must not displace a near-identical total-only run.
    if min(pools["step"])[0] > candidates[0][0] + 0.65:
        return None
    result = {}
    for k, pool in pools.items():
        pool.sort()
        minimum = pool[0][0]
        result[k] = weighted(
            [
                (v, 1 / ((0.16 + d - minimum) ** 2 * (1 + age / 80)))
                for d, age, v in pool[:16]
                if d <= minimum + 0.65
            ]
        )
    return result


def prior_weights(n):
    # Tela Spark estimates the first two dense steps at 1.5x a sparse step.
    return [1.5 if i < 2 else 1.0 for i in range(n)]


def predict(x, rows):
    candidates = [
        (distance(x, r["x"]), i, r)
        for i, r in enumerate(reversed(rows))
        if r["status"] == "done" and r["elapsed"] > 0 and r["x"]["mode"] == x["mode"]
    ]
    if not candidates:
        return None
    candidates.sort(key=lambda a: a[:2])
    nearest = candidates[0][0]
    near = [
        (r, 1 / ((0.16 + d - nearest) ** 2 * (1 + i / 80)))
        for d, i, r in candidates[:16]
        if d <= nearest + 0.65
    ]
    estimates, profiles, errors = [], [], []
    for r, weight in near:
        y = r["x"]
        before, sampling, tail = split(r)
        ratio = volume(x) / volume(y)
        parts = (before, sampling * work(x) / work(y), tail * (0.35 + 0.65 * ratio))
        estimates.append((parts, weight))
        prev = r.get("forecast") or {}
        if prev.get("mid") and not prev.get("rough"):
            errors.append(abs(r["elapsed"] / prev["mid"] - 1))
        trace = r.get("steps") or []
        if x["steps"] == y["steps"] == len(trace) and all(
            t["index"] == j + 1 and t["seconds"] > 0 for j, t in enumerate(trace)
        ):
            times = [t["seconds"] for t in trace]
            profiles.append(([v / sum(times) for v in times], weight))
    phases = phase_estimates(x, candidates)
    if phases:
        before = sum(phases[k] for k in ("startup", "loading", "encode"))
        sampling = phases["step"]
        tail = phases["decode"] + phases["done"]
        # When extrapolating, retain the total-time signal from nearby older
        # runs. Only the uncertain sampling budget absorbs the difference.
        if any(not r["stages"].get("step") for r, _ in near):
            prior = weighted([(sum(p), w) for p, w in estimates])
            trust = 1 / (1 + nearest * nearest * 4)
            sampling = trust * sampling + (1 - trust) * max(
                0.25 * sampling, prior - before - tail
            )
            phases["step"] = sampling
        mid = before + sampling + tail
    else:
        # Total-only legacy data cannot identify individual phase costs.
        mid = weighted([(sum(p), w) for p, w in estimates])
        parts = [weighted([(p[i], w) for p, w in estimates]) for i in range(3)]
        before, sampling, tail = [v * mid / sum(parts) for v in parts]
    spread = weighted([(abs(sum(p) / mid - 1), w) for p, w in estimates])
    rough = nearest > 0.3 or len(near) < 3
    margin = max(
        0.12,
        0.26 if rough else 0,
        min(0.9, nearest * 0.32),
        1.6 * spread,
        sorted(errors)[int(0.8 * (len(errors) - 1))] if len(errors) >= 5 else 0,
    )
    weights = prior_weights(x["steps"])
    if profiles:
        weights = [
            weighted([(p[i], w) for p, w in profiles]) for i in range(x["steps"])
        ]
    return dict(
        mid=round(mid, 2),
        lo=max(1, math.floor(mid * (1 - margin))),
        hi=math.ceil(mid * (1 + margin)),
        count=len(near),
        rough=rough,
        phases=phases,
        before=before,
        sampling=sampling,
        tail=tail,
        weights=weights,
        profiles=len(profiles),
    )


class StepClock:
    """The HUD labels the step in progress. Only the next boundary confirms completion."""

    def __init__(self):
        self.index = 0
        self.since = 0.0
        self.samples = []
        self.finished = False

    def observe(self, stage, index, now, total):
        if self.finished:
            return None
        end = stage in ("decode", "done", "saved")
        if not end and (
            stage != "step" or not 0 < index <= total or index <= self.index
        ):
            return None
        following = total + 1 if end else index
        record = None
        if self.index and following > self.index and now > self.since:
            record = dict(
                index=self.index,
                through=following - 1,
                seconds=round(now - self.since, 3),
            )
            self.samples.append(record)
        self.index, self.since, self.finished = following, now, end
        return record

    def remaining(self, forecast, stage, elapsed, stage_age, now, total, fallback=None):
        f = forecast
        if f and f.get("phases") and stage != "step":
            parts = f["phases"]
            current = "done" if stage == "saved" else stage or "startup"
            if current not in PHASES:
                return None
            later = sum(parts[k] for k in PHASES[PHASES.index(current) + 1 :])
            age = stage_age if stage else elapsed
            left = max(0, parts[current] - age)
            if fallback and current in ("loading", "encode", "decode"):
                left = fallback
            return round(left + later, 1) if left + later >= 1 else None
        if stage in ("decode", "done", "saved"):
            if not f:
                return None
            tail = f["tail"] if stage == "decode" else min(2, f["tail"])
            return round(tail - stage_age, 1) if tail - stage_age >= 1 else None
        if stage != "step":
            if not f:
                return None
            return round(max(0, f["before"] - elapsed) + f["sampling"] + f["tail"], 1)
        index, since = self.index, self.since
        if not f and fallback:
            return fallback
        if not total or not index:
            return fallback
        weights = (
            f["weights"] if f and len(f["weights"]) == total else prior_weights(total)
        )
        tail = f["tail"] if f else 0
        rate = f["sampling"] / sum(weights) if f else None
        recent = list(self.samples)[-5:]
        if recent:
            rates = [
                t["seconds"] / sum(weights[t["index"] - 1 : t["through"]])
                for t in recent
            ]
            observed = median(rates)
            trust = min(0.9, 0.45 + 0.15 * len(recent))
            rate = observed if rate is None else rate * (1 - trust) + observed * trust
        if rate is None or index > total:
            return fallback
        i = index - 1
        if now - since > 2 * rate * weights[i]:
            return fallback
        left = max(0, rate * weights[i] - (now - since)) + rate * sum(weights[i + 1 :])
        return round(left + tail, 1) if left + tail >= 1 else None


class Estimator:
    def __init__(self, path, device, history=None):
        self.path, self.device = Path(path), device
        self.lock = threading.RLock()
        self.rows, self.ids = [], set()
        self.cached = lru_cache(maxsize=512)(self._predict)
        for r in self.read(self.path):
            self.add(r, persist=False)
        if history:
            self.import_history(history)

    @staticmethod
    def read(path):
        if Path(path).is_file():
            try:
                stream = Path(path).open(encoding="utf8", errors="replace")
            except OSError:
                logging.exception("Cannot read runtime history")
                return
            with stream as f:
                for line in f:
                    try:
                        row = json.loads(line)
                        if isinstance(row, dict):
                            yield row
                    except ValueError:
                        continue

    def import_history(self, path):
        for t in self.read(path):
            try:
                if t.get("id") not in self.ids:
                    self.add(historical(t, self.device))
            except (KeyError, TypeError, ValueError, OverflowError):
                continue

    def add(self, row, persist=True):
        with self.lock:
            if not row or not row.get("id") or row["id"] in self.ids:
                return
            self.ids.add(row["id"])
            if persist:
                try:
                    with self.path.open("a", encoding="utf8") as f:
                        f.write(json.dumps(row, ensure_ascii=False) + "\n")
                except OSError:
                    logging.exception("Cannot persist runtime sample")
            if (
                row.get("device") == self.device
                and row.get("status") == "done"
                and row.get("elapsed", 0) > 0
            ):
                self.rows.append(row)
                self.rows = self.rows[-2000:]
                self.cached.cache_clear()

    def _predict(self, key):
        return predict(dict(key), self.rows)

    def estimate(self, p):
        try:
            key = tuple(features(p).items())
            with self.lock:
                return self.cached(key)
        except (KeyError, TypeError, ValueError, OverflowError, ZeroDivisionError):
            return None
