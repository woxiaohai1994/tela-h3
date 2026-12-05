import tempfile
import unittest
from pathlib import Path
from runtime_estimator import Estimator, StepClock, historical, predict, features

P = dict(mode="t2v", size=[1280, 704], frames=73, lora="turbo4", prompt="private-text")


def sample():
    return historical(
        dict(
            id="a",
            mode="t2v",
            params=P,
            status="done",
            elapsed=65,
            stage_times=dict(startup=10, step=50),
        ),
        "gpu",
    )


class RuntimeTests(unittest.TestCase):
    def test_persist(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "stats"
            e = Estimator(path, "gpu")
            self.assertIsNone(e.estimate(P))
            e.add(dict(sample(), status="failed", id="f"))
            self.assertIsNone(e.estimate(P))
            e.add(sample())
            e.add(sample())
            self.assertEqual(e.estimate(P)["mid"], 65)
            self.assertTrue(e.estimate(P)["rough"])
            self.assertNotIn("private-text", path.read_text())
            self.assertEqual(len(Estimator(path, "gpu").rows), 1)
            self.assertIsNone(Estimator(path, "other").estimate(P))
            self.assertIsNone(e.estimate(dict(P, mode="fl2va")))

    def test_step_rate(self):
        c = StepClock()
        f = predict(features(P), [sample()])
        c.observe("step", 1, 10, 4)
        self.assertEqual(c.remaining(f, "step", 10, 0, 10, 4), 55)
        c.observe("step", 1, 12, 4)
        c.observe("step", 2, 40, 4)
        self.assertGreater(c.remaining(f, "step", 40, 30, 40, 4), 40)
        c.observe("step", 4, 80, 4)
        c.observe("decode", 0, 90, 4)
        c.observe("saved", 0, 95, 4)
        self.assertEqual(
            [(x["index"], x["through"], x["seconds"]) for x in c.samples],
            [(1, 1, 30), (2, 3, 40), (4, 4, 10)],
        )
        self.assertEqual(c.remaining(f, "decode", 92, 2, 92, 0), 3)

    def test_profile(self):
        r = sample()
        r["steps"] = [
            dict(index=i + 1, through=i + 1, seconds=t)
            for i, t in enumerate([20, 10, 10, 10])
        ]
        f = predict(features(P), [r])
        self.assertEqual(f["profiles"], 1)
        self.assertAlmostEqual(f["weights"][0], 0.4)
        self.assertGreater(predict(features(dict(P, frames=145)), [r])["mid"], 65)

    def test_no_history(self):
        c = StepClock()
        c.observe("step", 1, 2, 4)
        self.assertEqual(c.remaining(None, "step", 3, 1, 3, 4, 17), 17)
        self.assertIsNone(c.remaining(None, "step", 3, 1, 3, 4))

    def test_independent_phases(self):
        r = sample()
        r["stages"] = dict(startup=1, loading=3, encode=6, step=45, decode=7, done=3)
        f = predict(features(P), [r])
        self.assertEqual(sum(f["phases"].values()), 65)
        self.assertEqual(f["phases"]["done"], 3)
        c = StepClock()
        # A loading overrun must not consume the encoding budget.
        self.assertEqual(c.remaining(f, "encode", 100, 2, 100, 0), 59)
        self.assertEqual(c.remaining(f, "loading", 2, 1, 2, 0, 8), 69)
        self.assertEqual(c.remaining(f, "decode", 160, 2, 160, 0), 8)
        self.assertEqual(c.remaining(f, "done", 170, 1, 170, 0), 2)
        faster = predict(features(dict(P, lora="turbo8")), [r])["phases"]
        self.assertGreater(faster["step"], 45)
        self.assertEqual(faster["decode"], 7)
        self.assertEqual(faster["loading"], 3)

    def test_no_fake_stage_details(self):
        self.assertIsNone(predict(features(P), [sample()])["phases"])

    def test_old_finalization_residual(self):
        r = sample()
        r["stages"] = dict(startup=1, loading=3, encode=6, step=45, decode=7)
        self.assertEqual(predict(features(P), [r])["phases"]["done"], 3)
