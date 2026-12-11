import unittest
from types import SimpleNamespace
from unittest.mock import patch
import test_continuation_controls as fixtures
import studio_bridge as bridge

class SharedQueue(unittest.TestCase):
    setUp = fixtures.ContinuationControls.setUp

    def endpoint(self, path):
        return next(r.endpoint for r in self.server.app.state.studio_api.routes if r.path == "/integration/v1/"+path)

    def test_mixed_queue_retry_wait_cancel_and_restore(self):
        s=self.server
        q=s.queue
        s.submit(s.SubmitReq(mode="t2v",prompt="local"))
        submit=self.endpoint("generate/{tid}")
        req=SimpleNamespace(url=SimpleNamespace(path="/integration/v1/generate/test"))
        for _ in range(2):
            self.assertEqual(submit("a"*64,dict(mode="t2v",prompt="studio"),req)["status"],"queued")
        self.assertEqual(len(q._queue),2)
        for i,tid in enumerate(q._queue):
            q.get(tid).submission={"mid":60+i}
        q._persist()
        with patch("threading.Thread.start"):
            restored=s.Queue()
        data=bridge.summary(restored)
        self.assertEqual([r["source"] for r in data["rows"]],["Tela","主站"])
        self.assertEqual(data["rows"][1]["wait"],60)
        self.assertEqual(data["wait"],121)
        first=restored.get(restored._queue[0])
        first.scheduled_at=10**11
        delayed=bridge.summary(restored)
        self.assertEqual((delayed["ahead"],delayed["deferred"],delayed["wait"]),(1,1,61))
        self.assertEqual(delayed["rows"][0]["ahead"],0)
        self.assertNotIn("task",delayed["rows"][0])
        self.assertEqual(bridge.summary(restored,internal=True)["rows"][0]["task"],"a"*64)
        first.scheduled_at=0
        restored._paused=True
        self.assertIsNone(bridge.summary(restored)["wait"])
        self.assertEqual(self.endpoint("tasks/{tid}/cancel")("a"*64)["status"],"cancelled")
        self.assertEqual(len(q._queue),1)

    def test_auth_inventory_and_unknown_wait(self):
        with patch.dict("os.environ",MINIMAX_H3_LOCAL_KEY="test-only"):
            with self.assertRaises(bridge.HTTPException):
                bridge.authorize("wrong")
            bridge.authorize("test-only")
        self.assertTrue(self.endpoint("capabilities")()["ready"])
        s=self.server
        s.submit(s.SubmitReq(mode="t2v",prompt="local"))
        s.queue.get(s.queue._queue[0]).submission=None
        self.assertIsNone(bridge.summary(s.queue)["wait"])

    def test_workbench_shows_the_shared_address_and_actual_port(self):
        endpoint=next(r.endpoint for r in self.server.app.routes if r.path=="/api/lan-share")
        request=SimpleNamespace(scope={"server":("0.0.0.0",8090)})
        bridge.lan_cache.update(at=0.0,port=None,urls=[])
        with (patch("shared_worker.lan_addresses", return_value=["192.168.1.23", "192.168.2.23"]),
              patch("shared_worker.listening", side_effect=[True, False]) as listening,
              patch.object(self.server, "access_mode", return_value="lan-share"),
              patch.object(bridge, "share_on", return_value=True)):
            self.assertEqual(endpoint(request),
                {"enabled":True,"shared":True,"mode":"lan-share","addresses":["http://192.168.1.23:8090"]})
            listening.assert_any_call(8090, host="192.168.1.23")
            listening.assert_any_call(8090, host="192.168.2.23")
        with (patch("shared_worker.lan_addresses") as lookup, patch.object(bridge, "share_on", return_value=False),
              patch.object(self.server, "access_mode", return_value="local")):
            bridge.lan_cache.update(at=0.0,port=None,urls=[])
            self.assertEqual(endpoint(request),{"enabled":False,"shared":False,"mode":"local","addresses":[]})
            lookup.assert_not_called()
        with (patch.object(bridge, "share_on", return_value=False),
              patch.object(self.server, "access_mode", return_value="lan"),
              patch("shared_worker.lan_addresses", return_value=["192.168.1.23"]),
              patch("shared_worker.listening", return_value=True)):
            bridge.lan_cache.update(at=0.0,port=None,urls=[])
            self.assertEqual(endpoint(request),
                {"enabled":True,"shared":False,"mode":"lan","addresses":["http://192.168.1.23:8090"]})

    def test_local_mode_only_answers_this_machine(self):
        import asyncio
        server = self.server
        keep=(server.listen_host, server.access["mode"], dict(server._own_addresses))
        self.addCleanup(lambda: (setattr(server, "listen_host", keep[0]),
                                 server.access.update(mode=keep[1]),
                                 server._own_addresses.update(keep[2])))
        server.listen_host="0.0.0.0"
        async def call_next(request):
            return "passed"
        def probe(host):
            request=SimpleNamespace(client=SimpleNamespace(host=host))
            return asyncio.run(server.lan_gate(request, call_next))
        server.access["mode"]="local"
        server._own_addresses.update(set=set(),at=time.time())
        server._own_addresses["set"]={"192.168.31.53"}
        self.assertEqual(probe("127.0.0.1"),"passed")
        self.assertEqual(probe("192.168.31.53"),"passed")
        self.assertEqual(probe("192.168.31.99").status_code,403)
        server.access["mode"]="lan"
        self.assertEqual(probe("192.168.31.99"),"passed")
        server.access["mode"]="lan-share"
        self.assertEqual(probe("192.168.31.99"),"passed")

    def test_windows_lan_listing_uses_only_active_physical_adapters(self):
        import shared_worker

        output = SimpleNamespace(stdout="192.168.1.23\r\n192.168.1.23\r\n169.254.0.2\r\n")
        with patch.object(shared_worker.sys,"platform","win32"),patch("shared_worker.subprocess.run",return_value=output) as lookup:
            self.assertEqual(shared_worker.lan_addresses(),["192.168.1.23"])
        command = lookup.call_args.args[0][-1]
        self.assertIn("Get-NetAdapter -Physical",command)
        self.assertIn("$_.InterfaceIndex -in $adapters.ifIndex",command)
import json,threading,urllib.request,urllib.error,time,unittest
import uvicorn
import test_continuation_controls as fixtures
import studio_bridge
from unittest.mock import patch

class HttpContract(unittest.TestCase):
    setUp=fixtures.ContinuationControls.setUp
    def test_loopback(self):
        with patch.dict("os.environ",MINIMAX_H3_LOCAL_KEY="fixture"):
            server=uvicorn.Server(uvicorn.Config(self.server.app,host="127.0.0.1",port=0,log_level="critical"))
            thread=threading.Thread(target=server.run,daemon=True)
            thread.start()
            try:
                for _ in range(100):
                    if server.started: break
                    time.sleep(.02)
                port=server.servers[0].sockets[0].getsockname()[1]
                url=f"http://127.0.0.1:{port}/integration/v1/"
                def call(path,data=None,method="GET"):
                    req=urllib.request.Request(url+path,data,{"x-local-video-key":"fixture","Content-Type":"application/json"},method=method)
                    with urllib.request.urlopen(req,timeout=3) as r:return json.load(r)
                with self.assertRaises(urllib.error.HTTPError) as err:
                    urllib.request.urlopen(url+"queue")
                self.assertEqual(err.exception.code,401)
                self.assertTrue(call("capabilities")["ready"])
                tid="b"*64
                for _ in range(2):
                    self.assertEqual(call("generate/"+tid,b'{"mode":"t2v","prompt":"test"}',"PUT")["status"],"queued")
                self.assertEqual(len(call("queue")["rows"]),1)
                self.assertEqual(call("tasks/"+tid+"/cancel",b"{}","POST")["status"],"cancelled")
            finally:
                server.should_exit=True
                thread.join(3)
