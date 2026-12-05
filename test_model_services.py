import unittest
from types import SimpleNamespace
import model_services as ms
from scheduling import GpuGate, next_index


class ModelServicesTest(unittest.TestCase):
    def setUp(self):
        self.posts = []
        self.queue = dict(queue_running=[], queue_pending=[])
        self.rows = ms.inventory(self.call, [("ComfyUI",8188), ("Ollama",11434), ("LM Studio",1234)])

    def call(self, port, path, body=None):
        if body is not None:
            self.posts.append((path, body))
            return {}
        return {"/queue": self.queue, "/tela/local-models": {"models":["Flux"]},
                "/api/ps":{"models":[{"name":"cpu","size_vram":0},{"name":"gpu","size_vram":1024}]},
                "/api/v1/models":{"models":[{"loaded_instances":[{"id":"loaded"}]},
                                             {"loaded_instances":[]}]}}[path]

    def test_only_resident_models(self):
        self.assertEqual([r["models"] for r in self.rows], [["Flux"],["gpu"],["loaded"]])
        self.assertFalse(ms.release(self.rows, lambda:True, self.call)[1])
        self.assertEqual(self.posts, [("/free",dict(unload_models=True,free_memory=True)),
            ("/api/generate",dict(model="gpu",keep_alive=0,stream=False)),
            ("/api/v1/models/unload",dict(instance_id="loaded"))])

    def test_queue_changed_before_release(self):
        self.queue["queue_pending"].append("work")
        self.assertTrue(ms.release(self.rows[:1],lambda:True,self.call)[1])
        self.assertFalse(self.posts)

    def test_cancel_or_reschedule(self):
        self.assertTrue(ms.release(self.rows,lambda:False,self.call)[1])
        self.assertFalse(self.posts)

    def test_unrecognized_service(self):
        rows = ms.inventory(lambda *args: {}, [("ComfyUI",8000)])
        self.assertEqual(rows[0]["state"],"unknown")
        ms.release(rows,lambda:True,self.call)
        self.assertFalse(self.posts)

    def test_resident_weights_do_not_prevent_cleanup(self):
        now = 0
        data = dict(total_mb=32000, used_mb=26000, free_mb=6000, gpu=1, encoder=0, decoder=0)
        gate = GpuGate(lambda:data.copy(),lambda:now)
        for now in range(0,31,3):
            g = gate.sample()
        self.assertTrue(g["compute_ready"])
        self.assertFalse(g["ready"])
        data["gpu"]=80
        now+=3
        self.assertFalse(gate.sample()["compute_ready"])

    def test_scheduled_gate(self):
        t=SimpleNamespace(status="queued",params={"release_vram":True},scheduled_at=100)
        other=SimpleNamespace(status="queued",params={},scheduled_at=0)
        self.assertIsNone(next_index([t],99,0,gpu_ready=True,prepared=t))
        self.assertEqual(next_index([t,other],100,0,gpu_ready=True),1)
        self.assertEqual(next_index([t,other],100,0,gpu_ready=False,prepared=t),0)
