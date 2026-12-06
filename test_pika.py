"""Check the command actually sent to Tela without requiring weights or a GPU."""
import unittest
from unittest.mock import patch

import tela_runner as tr


class PikaTests(unittest.TestCase):
    def command(self, fn, adapter, **kwargs):
        with patch.object(tr, "video_weights", return_value=("test.safetensors", "nvfp4")), \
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
