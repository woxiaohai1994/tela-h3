import unittest
from types import SimpleNamespace

from scheduling import GpuGate, next_index


def job(minutes=0, start=0, status="queued"):
    return SimpleNamespace(status=status, scheduled_at=start, params={"idle_minutes": minutes})


class SchedulingTests(unittest.TestCase):
    def test_threshold_and_missing_input(self):
        for seconds in (None, 0, 299):
            self.assertIsNone(next_index([job(5)], 100, seconds, gpu_ready=True))
        self.assertEqual(next_index([job(5)], 100, 300, gpu_ready=True), 0)

    def test_ready_normal_before_idle_fifo(self):
        jobs = [job(5), job(start=101), job(start=100), job()]
        self.assertEqual(next_index(jobs, 100, 300, gpu_ready=True), 2)
        self.assertEqual(next_index(jobs, 101, None, gpu_ready=True), 1)

    def test_first_eligible_idle(self):
        jobs = [None, job(status="cancelled"), job(10), job(1), job(5)]
        self.assertEqual(next_index(jobs, 100, 300, gpu_ready=True), 3)


    def test_busy_gpu_only_blocks_idle_jobs(self):
        self.assertIsNone(next_index([job(1)], 100, 999, gpu_ready=False))
        for start in (0, 100):
            self.assertEqual(next_index([job(1), job(start=start)], 100, 999, gpu_ready=False), 1)


class GpuTests(unittest.TestCase):
    def setUp(self):
        self.now = 0
        self.data = dict(total_mb=32000, used_mb=8000, gpu=19, encoder=0, decoder=0)
        self.gate = GpuGate(lambda: self.data.copy(), lambda: self.now)

    def tick(self, seconds=3):
        self.now += seconds
        return self.gate.sample()

    def test_quiet_window_and_gap(self):
        for _ in range(10):
            self.assertFalse(self.tick()["ready"])
        self.assertTrue(self.tick()["ready"])
        self.assertFalse(self.tick(10)["ready"])

    def test_each_busy_signal_resets_timer(self):
        for key in ("gpu", "encoder", "decoder", "used_mb"):
            original = self.data[key]
            for _ in range(11):
                state = self.tick()
            self.assertTrue(state["ready"])
            self.data[key] = 8001 if key == "used_mb" else 20
            state = self.tick()
            self.assertFalse(state["ready"])
            self.assertEqual(state["blocked"], ["memory" if key == "used_mb" else key])
            self.data[key] = original
            self.assertEqual(self.tick()["remaining"], 30)

    def test_missing_sample_and_cache(self):
        good = self.tick()
        self.data = {}
        self.assertIs(self.tick(1), good)
        self.assertEqual(self.tick()["blocked"], ["unknown"])
        self.assertFalse(self.tick()["ready"])
