"""Chronological replay. Each target is predicted before adding it to the training set."""

import argparse
import math
import statistics as stats
from runtime_estimator import Estimator, historical, predict, volume


def previous(x, rows):
    def load(q):
        return volume(q) * q["steps"] * (1.2 if q["precision"] == "high" else 1)

    candidates = []
    for r in reversed(rows):
        y = r["x"]
        if x["mode"] != y["mode"]:
            continue
        ratio = load(x) / load(y)
        dist = (
            abs(math.log(ratio))
            + 0.55 * abs(math.log(x["frames"] / y["frames"]))
            + 0.35 * abs(math.log(x["pixels"] / y["pixels"]))
            + 0.8 * (x["adapter"] != y["adapter"])
            + 1.5 * (x["family"] != y["family"])
            + 0.4 * (x["precision"] != y["precision"])
            + 0.25 * (x["audio"] != y["audio"])
            + 0.18
            * abs(
                (x["refs"] + x["first"] + x["last"])
                - (y["refs"] + y["first"] + y["last"])
            )
            + 0.1 * (x["last"] != y["last"])
        )
        candidates.append((dist, r["elapsed"] * (0.38 + 0.62 * ratio)))
    if not candidates:
        return None
    candidates.sort(key=lambda t: t[0])
    times = [v for d, v in candidates[:12] if d <= candidates[0][0] + 0.12]
    mid = stats.median_high(times)
    margin = max(
        mid * (0.26 if len(times) < 3 or candidates[0][0] > 0.2 else 0.12),
        1.5 * stats.median_high([abs(t - mid) for t in times]),
    )
    return dict(
        mid=mid, lo=max(1, math.floor(mid - margin)), hi=math.ceil(mid + margin)
    )


def report(name, pairs):
    if not pairs:
        print(name, "暂无可评估样本")
        return
    errors = [abs(f["mid"] - t) for f, t in pairs]
    relative = [e / t for e, (_, t) in zip(errors, pairs)]
    print(
        f"{name} n={len(errors)} MAE={stats.mean(errors):.2f}s "
        f"MAPE={stats.mean(relative):.1%} medianAPE={stats.median(relative):.1%} "
        f"within20%={sum(v<=.2 for v in relative)}/{len(errors)} "
        f"range={sum(f['lo']<=t<=f['hi'] for f,t in pairs)}/{len(errors)} "
        f"meanWidth={stats.mean(f['hi']-f['lo'] for f,t in pairs):.1f}s"
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("paths", nargs="*", default=["history.jsonl"])
    parser.add_argument("--details", action="store_true")
    parser.add_argument(
        "--live",
        action="store_true",
        help="Audit recorded predictions in runtime_stats.jsonl",
    )
    args = parser.parse_args()
    if args.live:
        rows = [
            r
            for r in Estimator.read("runtime_stats.jsonl")
            if r.get("source") == "live" and r["status"] == "done"
        ]
        print("已完成任务", len(rows))
        for key, label in (("submission", "提交时"), ("forecast", "启动时")):
            report(label, [(r[key], r["elapsed"]) for r in rows if r.get(key)])
        for stage, label in zip(
            ("startup", "loading", "encode", "step", "decode", "done"),
            ("启动", "加载", "编码", "采样", "解码", "收尾"),
        ):
            errors = []
            for r in rows:
                phases = (r.get("forecast") or {}).get("phases")
                if not phases or stage not in r["stages"]:
                    continue
                actual = r["stages"][stage]
                if stage == "done":
                    actual += r["stages"].get("saved", 0)
                errors.append(abs(phases[stage] - actual))
            if errors:
                print(f"{label} n={len(errors)} MAE={stats.mean(errors):.2f}s")
        errors = [
            abs(c["eta"] - (r["elapsed"] - c["elapsed"]))
            for r in rows
            if r.get("forecast")
            for c in r.get("checkpoints", [])
            if c["stage"] == "step" and c.get("eta") is not None
        ]
        print(
            f"采样进度 n={len(errors)} MAE={stats.mean(errors):.2f}s"
            if errors
            else "暂无可评估的逐步预测"
        )
        return
    train = []
    seen = set()
    for path in args.paths:
        old, new = [], []
        for t in Estimator.read(path):
            if t.get("id") in seen:
                continue
            seen.add(t.get("id"))
            try:
                r = historical(t, "local")
            except (TypeError, KeyError, ValueError):
                continue
            if not r or r["elapsed"] <= 0:
                continue
            x = r["x"]
            a, b = previous(x, train), predict(x, train)
            if a and b:
                old.append((a, r["elapsed"]))
                new.append((b, r["elapsed"]))
                if args.details:
                    print(
                        x["mode"],
                        x["frames"],
                        x["adapter"],
                        round(a["mid"], 1),
                        b["mid"],
                        r["elapsed"],
                    )
            r["forecast"] = b
            train.append(r)
        report("原算法", old)
        report("分阶段近邻", new)


if __name__ == "__main__":
    main()
