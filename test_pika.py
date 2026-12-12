"""Check the command actually sent to Tela without requiring weights or a GPU."""
import unittest
from unittest.mock import patch

import tela_runner as tr
import hardware as hw
import vram_plan as vp
import test_continuation_controls as fixtures


class RenderProfiles(unittest.TestCase):
    setUp = fixtures.ContinuationControls.setUp

    def test_profiles_go_through_queue_and_use_live_gpu(self):
        s = self.server
        for profile, sampler, steps in (("preview", "turbo4", 4),
                                        ("balanced", "pika_fl2va", 6),
                                        ("quality", "turbo8", 8)):
            with self.subTest(profile=profile):
                req = s.SubmitReq(mode="t2v", prompt="test", render_profile=profile,
                                  size=[704, 1280], frames=243, lora="none", seed=5)
                task = s.queue.get(s.submit(req)["task"]["id"])
                self.assertEqual(task.params["lora"], sampler)
                self.assertEqual(task.params["fidelity"], "high" if steps == 8 else "fast")
                with patch.dict(tr.GPU, cc="12.0"), patch.object(vp, "read_gpu", return_value={
                        "total_mb": 32607, "free_mb": 27000}):
                    s.queue._dispatch_once(task, task.params, None)
                args = self.render.call_args.args[0]
                plan = self.render.call_args.kwargs["plan"]
                self.assertEqual(plan["steps"], steps)
                self.assertEqual(plan["budget_arg"] == "auto", steps == 8)
                self.assertEqual("attn=fp4" in args, steps != 8)
                self.assertEqual("dit=nvfp4a8" in args, steps == 8)
                self.assertNotIn("--ref-cache", args)
                self.assertNotIn("--window-frames", args)
                self.assertIn("704x1280", args)
                with patch.dict(tr.GPU, cc="8.9"), patch.object(vp, "read_gpu", return_value={
                        "total_mb": 16384, "free_mb": 11000}):
                    s.queue._dispatch_once(task, task.params, None)
                self.assertNotIn("attn=fp4", self.render.call_args.args[0])
                self.assertLess(self.render.call_args.kwargs["plan"]["budget_mb"], 11000)

    def test_inventory_and_legacy(self):
        s = self.server
        self.assertEqual(s.presets()["render_profiles"]["ref2va"]["balanced"], "pika_ref2va")
        self.inventory["adapters"] = ["turbo8", "turbo4_ref2va"]
        self.assertEqual(hw.render_profiles("ref2va", self.inventory)["quality"], "turbo4")
        self.assertEqual(hw.render_profiles("fl2va", self.inventory)["preview"], "turbo8")
        req = s.SubmitReq(mode="t2v", prompt="test", lora="none", fidelity="high")
        self.assertEqual(s.generation_model("fl2va", req)["lora"], "none")
        with self.assertRaises(ValueError):
            s.SubmitReq(mode="t2v", prompt="test", render_profile="unknown")

    def test_duration_pressure_and_cache(self):
        def plan(**changes):
            settings = dict(mode="ref2va", size=(1280, 704), frames=362, refs=2,
                            gpu=dict(free_mb=27000, total_mb=32607), render_profile="preview")
            return vp.resolve(**dict(settings, **changes))
        self.assertIn("dna", tr._video_args(plan()))
        self.assertFalse(plan(render_profile="balanced")["dna"])
        self.assertFalse(plan(gpu={})["dna"])
        self.assertFalse(plan(gpu={"free_mb": 9000}, size=(1920,1088))["dna"])
        long = plan(frames=597)
        self.assertEqual((long["frames"], long["window_frames"], long["window_overlap"],
                          long["windows"]), (600, 226, 39, 3))
        self.assertIn("pin", tr._video_args(long))
        self.assertNotIn("--ref-cache", tr._video_args(long))
        self.assertEqual(plan(memory_retry=True)["window_frames"], 141)
        self.assertFalse(plan(frames=600, render_profile="quality")["window_frames"])
        self.assertFalse(plan(frames=600, mode="fl2va", allow_window=False)["pin"])
        self.assertEqual(vp.window_args(plan(render_profile=None)), [])
        with self.assertRaises(ValueError):
            plan(gpu={"free_mb": 0, "total_mb": 32607})


class PikaTests(unittest.TestCase):
    def command(self, fn, adapter, **kwargs):
        with patch.object(tr, "video_weights", return_value=("test.safetensors", "nvfp4")), \
             patch.object(vp, "read_gpu", return_value={"free_mb": 26000, "total_mb": 32607}), \
             patch.object(tr.Path, "exists", return_value=True), \
             patch.object(tr, "run_tela", side_effect=lambda args, **kw: args):
            return fn("测试", lora=adapter, out_path="sample.mp4", **kwargs)

    def test_pika_sampling_across_inputs(self):
        cases = [(tr.run_t2v, "pika_fl2va", {}),
                 (tr.run_ref2va, "pika_ref2va", {"refs": ["ref.jpg"]})]
        for first, last in [("a.jpg", None), (None, "b.jpg"), ("a.jpg", "b.jpg")]:
            cases.append((tr.run_fl2va_keyframes, "pika_fl2va",
                          dict(first_frame=first, last_frame=last)))
        for fn, adapter, kwargs in cases:
            with self.subTest(mode=fn.__name__, inputs=kwargs):
                args = self.command(fn, adapter, **kwargs)
                for flag, expected in [("--sampler", "lcm"), ("--shift", "12/3"), ("--cfg", "1.0")]:
                    self.assertEqual(args.count(flag), 1)
                    self.assertEqual(args[args.index(flag)+1], expected)
                self.assertIn(tr.LORAS[adapter][0] + ":1.0:branch", args)
                sigmas = list(map(float, args[args.index("--knots")+1].split(",")))
                expected = [1, 0.972973, 0.923077, 0.8, 0.571429, 0.333333, 0]
                self.assertEqual(len(sigmas), 7)
                for a, b in zip(sigmas, expected):
                    self.assertAlmostEqual(a, b, places=6)
                for field in ("first", "last"):
                    self.assertEqual("--"+field+"-frame" in args, bool(kwargs.get(field+"_frame")))

    def test_other_schedules(self):
        for adapter, steps in [("turbo4", 4), ("turbo8", 8), ("none", 25)]:
            args = self.command(tr.run_fl2va_keyframes, adapter, first_frame="a.jpg")
            self.assertEqual(args[args.index("--sampler")+1], "euler")
            self.assertEqual(args[args.index("--shift")+1], "6/3")
            self.assertEqual(len(args[args.index("--knots")+1].split(",")), steps+1)

    def test_video_steps_independent_of_duration(self):
        for fn, pika, inputs in [
            (tr.run_ref2va, "pika_ref2va", dict(refs=["ref.jpg"])),
            (tr.run_fl2va_keyframes, "pika_fl2va", dict(first_frame="a.jpg", last_frame="b.jpg")),
            (tr.run_t2v, "pika_fl2va", {}),
        ]:
            for adapter, steps in [("turbo4", 4), (pika, 6), ("turbo8", 8), ("none", 25)]:
                for frames in (n for n in tr.VALID_FRAMES if n > 1):
                    with self.subTest(mode=fn.__name__, adapter=adapter, frames=frames):
                        args = self.command(fn, adapter, frames=frames, **inputs)
                        if adapter in ("turbo4", "turbo8"):
                            family = "ref2v" if fn == tr.run_ref2va else "fl2v"
                            weight = args[args.index("--lora", args.index("--lora")+1)+1]
                            self.assertTrue(weight.startswith(f"minimax_h3_{family}_turbo_{steps}step_"))
                        self.assertEqual(int(args[args.index("--frames")+1]), tr.snap_frames(frames))
                        self.assertEqual(len(args[args.index("--knots")+1].split(",")), steps+1)

    def test_cross_mode_rejected(self):
        with self.assertRaises(tr.TelaError):
            self.command(tr.run_t2v, "pika_ref2va")
