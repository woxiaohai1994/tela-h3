"""Exercise continuation requests through the queue and CLI without starting a GPU job."""
import importlib.util
import json
import sys
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import continuation
import hardware as hw
import tela_runner as tr


class ContinuationControls(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        for name in ("ROOT", "UPLOAD_DIR", "OUTPUT_DIR", "LOG_DIR", "MODELS_DIR"):
            stack.enter_context(patch.object(tr, name, root if name == "ROOT" else root / name))
        # Import an isolated server with no production queue or worker.
        spec = importlib.util.spec_from_file_location("test_studio_server", Path(__file__).with_name("server.py"))
        self.server = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = self.server
        self.addCleanup(sys.modules.pop, spec.name)
        with patch("threading.Thread.start"):
            spec.loader.exec_module(self.server)
        self.inventory = dict(models={"fl2va": ["nvfp4", "int8"], "ref2va": ["nvfp4"]},
                              adapters=list(hw.ADAPTERS), missing=[])
        stack.enter_context(patch.object(hw, "installed", return_value=self.inventory))
        (tr.OUTPUT_DIR / "source.mp4").touch()
        (tr.MODELS_DIR / "loras").mkdir(parents=True)
        for filename, _, _ in tr.LORAS.values():
            (tr.MODELS_DIR / "loras" / filename).touch()
        stack.enter_context(patch.object(continuation, "inspect",
                                         return_value=continuation.Clip(73, 1280, 704, False)))
        stack.enter_context(patch.object(continuation, "_extract_frame"))
        stack.enter_context(patch.object(continuation, "_extract_context"))
        self.render = stack.enter_context(patch.object(tr, "run_tela", return_value=SimpleNamespace(ok=False)))

    def submit(self, **changes):
        fields = dict(source="source.mp4", direction="after", reference_frames=1, total_frames=145)
        fields.update(changes)
        result = self.server.submit_continuation(self.server.ContinuationReq(**fields))
        return self.server.queue.get(result["task"]["id"])

    def command(self, **changes):
        task = self.submit(**changes)
        self.server.queue._dispatch(task, lambda line: None)
        return self.render.call_args.args[0]

    def test_native_retry_and_server_contract(self):
        s=self.server
        index=dict(frames=[0,40000,80000],duration=120000,width=128,height=64,version="v")
        fields=dict(edit_version=2,version="v",source="source.mp4",direction="middle",insert=True,
                    reference="image",engine="fl2va",start=1,end=1,frames=39,operation_id="one")
        with patch.object(s.native_edit,"probe",return_value=index):
            submit=lambda **kw:s.submit_edit(s.EditReq(**{**fields,**kw}))["task"]
            task=submit()
            self.assertEqual(submit()["id"],task["id"])
            with patch("threading.Thread.start"),patch.object(s,"queue",s.Queue()):
                self.assertEqual(submit()["id"],task["id"])
            for kw in [dict(start_us=1),dict(anchors=[("last_frame",0),("first_frame",1)]),
                       dict(anchors=[]),dict(version="other"),dict(frames=40),dict(refs=["missing"])]:
                with self.assertRaises(s.HTTPException):
                    submit(**kw)

    def test_image_generation_is_not_a_workbench_mode(self):
        with self.assertRaises(ValueError):
            self.server.SubmitReq(mode="image", prompt="unsupported")

    def test_legacy_chain_inherits_previous_edits(self):
        rows = [
            ("tail.mp4", dict(mode="continuation",source="base.mp4",direction="after",
                              source_frames=100,total_frames=140,overlap_frames=10)),
            ("head.mp4", dict(mode="continuation",source="tail.mp4",direction="before",
                              source_frames=140,total_frames=170,overlap_frames=5)),
        ]
        self.server.HISTORY_FILE.write_text("\n".join(
            json.dumps(dict(result=dict(name=name),params=p)) for name,p in rows))
        state = self.server.source_edit_state("head.mp4")
        self.assertEqual(state["output_cuts"],[0,35,120,170])

    def test_task_history_survives_restart_and_deleted_output(self):
        server = self.server
        legacy = server.Task("t2v", {"mode": "t2v", "prompt": "older render"})
        legacy.status = "done"
        server.HISTORY_FILE.write_text(json.dumps(legacy.to_dict()) + "\n", encoding="utf-8")
        cancelled = self.submit()
        self.assertTrue(server.queue.cancel(cancelled.id))
        req = server.EditReq(source="source.mp4", direction="replace", start=4, end=18,
                             frames=39, engine="ref2va")
        edited = server.submit_edit(req)["task"]["id"]
        self.assertEqual(server.queue._next_ready(), edited)
        output = tr.OUTPUT_DIR / "edited.mp4"
        output.touch()
        with patch.object(server.queue, "_dispatch", return_value=tr.RenderResult(True, str(output))), \
                patch.object(server.scheduling.gpu_gate, "sample", return_value={}):
            server.queue._run(server.queue.get(edited))
        pending = self.submit()

        # A restart between writing history and updating the queue must not repeat the edit.
        state = json.loads(server.Queue.STATE_FILE.read_text(encoding="utf-8"))
        state["pending"].append(dict(id=edited, mode="continuation", params={}))
        server.Queue.STATE_FILE.write_text(json.dumps(state), encoding="utf-8")
        with patch("threading.Thread.start"):
            server.queue = server.Queue()

        first = server.tasks(limit=1, include_active=True)
        self.assertEqual([task["id"] for task in first["tasks"]], [pending.id, edited])
        self.assertTrue(first["has_more"])
        last = server.tasks(limit=1, offset=2, include_active=True)
        self.assertEqual([task["id"] for task in last["tasks"]], [pending.id, legacy.id])
        self.assertFalse(last["has_more"])
        self.assertEqual(server.task_detail(cancelled.id)["task"]["status"], "cancelled")
        self.assertTrue(server.task_detail(edited)["task"]["output_available"])
        self.assertEqual(server.queue._queue, [pending.id])

        output.unlink()
        task = server.task_detail(edited)["task"]
        self.assertEqual(task["status"], "done")
        self.assertFalse(task["output_available"])
        self.assertEqual(server.history()["history"], [])

    def test_edit_turbo_keeps_reference_checkpoint_and_schedule(self):
        for requested,steps in [(None,4),("turbo4",4),("turbo8",8)]:
            req=self.server.EditReq(source="source.mp4",direction="replace",start=4,end=18,
                                    frames=39,engine="ref2va",lora=requested,sound="generate")
            task=self.server.queue.get(self.server.submit_edit(req)["task"]["id"])
            adapter=f"turbo{steps}"
            self.assertEqual(task.params["lora"],adapter)
            self.server.queue._dispatch(task,lambda line:None)
            args=self.render.call_args.args[0]
            self.assertIn(Path(hw.checkpoint("ref2va","nvfp4")).name,args)
            self.assertIn(tr.LORAS[adapter + "_ref2va"][0]+":1.0:branch",args)
            self.assertEqual(args.count("--ref"),3)
            self.assertEqual(args[args.index("--sampler")+1],"euler")
            self.assertEqual(args[args.index("--shift")+1],"6/3")
            self.assertEqual(len(args[args.index("--knots")+1].split(",")),steps+1)

    def test_unified_edit_dispatch_and_history_parameters(self):
        for engine in ("ref2va", "fl2va"):
            req = self.server.EditReq(source="source.mp4", direction="replace", start=4, end=18,
                                      frames=39, engine=engine, seed=123, sound="mute")
            task = self.server.queue.get(self.server.submit_edit(req)["task"]["id"])
            self.assertEqual(task.params["total_frames"], 98 if engine=="ref2va" else 96)
            self.server.queue._dispatch(task, lambda line: None)
            args = self.render.call_args.args[0]
            self.assertEqual(args.count("--ref"), 3 if engine=="ref2va" else 0)
            self.assertEqual("--last-frame" in args, engine=="fl2va")
            self.assertEqual(args[args.index("--audio")+1], "none")

    def test_splice_can_skip_original_video_but_keep_boundary_frames(self):
        s = self.server
        req = s.EditReq(source="source.mp4", direction="replace", start=12, end=35,
                        frames=39, engine="ref2va", reference_source=False)
        task = s.queue.get(s.submit_edit(req)["task"]["id"])
        s.queue._dispatch(task, lambda line: None)
        args = self.render.call_args.args[0]
        self.assertEqual(args.count("--ref"), 2)
        self.assertNotIn("<Video 1>", task.params["prompt"])
        self.assertEqual([call.args[1] for call in continuation._extract_frame.call_args_list], [11, 35])
        continuation._extract_context.assert_not_called()

    def test_middle_uses_selected_weights_precision_adapter_and_seed(self):
        args = self.command(direction="middle", split_frame=32, total_frames=144, family="nvfp4",
                            fidelity="high", lora="turbo4", seed=123)
        self.assertIn("dit=nvfp4a8", args)
        self.assertIn(tr.LORAS["turbo4"][0] + ":1.0:branch", args)
        self.assertEqual(args[args.index("--seed") + 1], 123)
        self.assertIn("--first-frame", args)
        self.assertIn("--last-frame", args)

    def test_other_family_and_explicit_base_sampler(self):
        args = self.command(family="int8", fidelity="fast", lora="none")
        self.assertIn(Path(hw.checkpoint("fl2va", "int8")).name, args)
        self.assertIn("dit=int8", args)
        self.assertEqual(args.count("--lora"), 1)
        self.assertEqual(args[args.index("--lora") + 1], "none")

    def test_overlap_survives_queue_and_selects_retained_anchor(self):
        for direction, index, flag in (("before", 24, "--last-frame"), ("after", 48, "--first-frame")):
            args = self.command(direction=direction, overlap_frames=24, frames=73,
                                total_frames=121, fidelity="high")
            self.assertEqual(continuation._extract_frame.call_args.args[1], index)
            self.assertIn(flag, args)
            self.assertIn("dit=nvfp4a8", args)
            self.assertNotIn("--ref", args)

    def test_invalid_overlap_never_enters_queue(self):
        for fields in (dict(overlap_frames=73, total_frames=89),
                       dict(overlap_frames=72, total_frames=73),
                       dict(direction="middle", split_frame=1, overlap_frames=1, total_frames=144),
                       dict(reference_frames=12, total_frames=146)):
            with self.assertRaises(self.server.HTTPException):
                self.submit(**fields)
        for invalid in (-1, 1.5):
            with self.assertRaises(ValueError):
                self.submit(overlap_frames=invalid)
        self.assertEqual(self.server.queue.list(), [])

    def test_replacement_survives_queue_and_dispatch(self):
        task = self.submit(direction="middle", split_frame=1, resume_frame=9, total_frames=85)
        self.assertEqual(task.params["frames"], 22)
        self.assertEqual(task.params["total_frames"], 85)
        self.server.queue._dispatch(task, lambda line: None)
        self.assertEqual([call.args[1] for call in continuation._extract_frame.call_args_list], [0, 9])

    def test_non_native_or_mismatched_requests_are_rejected(self):
        for fields in (dict(total_frames=146), dict(frames=90),
                       dict(direction="middle", split_frame=1, resume_frame=9, total_frames=73)):
            with self.assertRaises(self.server.HTTPException):
                self.submit(**fields)
        self.assertEqual(self.server.queue.list(), [])

    def test_invalid_ranges_never_enter_queue(self):
        for fields in (dict(resume_frame=9), dict(direction="middle", split_frame=10, resume_frame=8),
                       dict(direction="middle", split_frame=1, resume_frame=73),
                       dict(direction="middle", split_frame=1, resume_frame=9, total_frames=65)):
            with self.assertRaises(self.server.HTTPException):
                self.submit(**fields)
        self.assertEqual(self.server.queue.list(), [])

    def test_ref_turbo_inventory_is_independent_of_frame_weights(self):
        s = self.server
        req = SimpleNamespace(family=None, lora="turbo4", fidelity="fast")
        self.inventory["adapters"] = ["turbo4", "turbo8_ref2va"]
        self.assertEqual(s.presets()["installed"]["edit_turbo"], ["turbo8"])
        with self.assertRaises(s.HTTPException):
            s.generation_model("ref2va", req)
        self.assertEqual(s.generation_model("fl2va", req)["lora"], "turbo4")
        req.lora = "turbo8_ref2va"
        self.assertEqual(s.generation_model("ref2va", req)["lora"], "turbo8")
        with self.assertRaises(s.HTTPException):
            s.generation_model("fl2va", req)

    def test_regular_reference_generation_accepts_both_turbo_adapters(self):
        for adapter in ("turbo4", "turbo8"):
            req = SimpleNamespace(family=None, lora=adapter, fidelity="fast")
            self.assertEqual(self.server.generation_model("ref2va", req)["lora"], adapter)

    def test_reject_incompatible_or_uninstalled_options_before_enqueue(self):
        self.inventory["adapters"].remove("turbo4")
        for fields in (dict(reference_frames=2, total_frames=146, lora="turbo4"), dict(family="int4"),
                       dict(lora="pika_ref2va")):
            with self.assertRaises(self.server.HTTPException):
                self.submit(**fields)
        self.assertEqual(self.server.queue.list(), [])
