"""Exercise the real Bridge receive loop on a virtual clock, without an upstream server."""
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("instance", Path(__file__).with_name("instance.py"))
instance = importlib.util.module_from_spec(spec)
spec.loader.exec_module(instance)


class PrivateRepliesTest(unittest.TestCase):
    def test_late_matching_frame_with_heartbeat_and_bounded_close(self):
        clock = [0.0]
        base = dict(type="reply", reply_ctx="this turn", session_key="this chat", content="收到")
        pending = [(2, dict(base, reply_ctx="other")), (3, dict(base, session_key="other")),
                   (4, dict(base, msg_id="wrong")), (5, dict(base, content="queued")), (72, base)]
        pings, accepted = [], []

        class Socket:
            def send(self, data):
                self_msg = json.loads(data)
                pings.append(self_msg["type"])

            def recv(self, timeout):
                if pending and pending[0][0] <= clock[0] + timeout:
                    clock[0], frame = pending.pop(0)
                    return json.dumps(frame)
                clock[0] += timeout
                raise TimeoutError()

        with patch.object(instance.time, "monotonic", lambda: clock[0]):
            instance.private_replies(Socket(), "this turn", "this chat", 300, accepted.append, "12")
        self.assertEqual(accepted, [{"text": "queued"}, {"text": "收到"}])
        self.assertGreaterEqual(pings.count("ping"), 2)
        self.assertEqual(clock[0], 300)


    def test_registration_and_saved_id_match_the_emitted_route(self):
        import contextlib
        import io
        import sys
        import tempfile
        import types
        from unittest.mock import Mock
        clock = [0]
        outbound = []
        class Socket:
            protocol = SimpleNamespace(max_size=1024 * 1024)
            def send(self, data):
                outbound.append(json.loads(data))
            def recv(self, timeout):
                last = outbound[-1]
                if not getattr(self, "ack", False):
                    self.ack = True
                    if mid == 41:
                        return json.dumps(dict(type="register_ack", ok=True))
                    return json.dumps(dict(type="register_ack", ok=True,
                                           accepted_capabilities={42:["private_text_turn_v1"],
                                               43:["private_text_turn_v1",instance.MEDIA_MODE],
                                               44:[instance.MEDIA_MODE]}.get(mid,[])))
                if not getattr(self, "snapshot", False):
                    self.snapshot = True
                    return '{"type":"capabilities_snapshot","v":1,"projects":[{"project":"books"}]}'
                if not getattr(self, "answered", False):
                    self.answered = True
                    return json.dumps(dict(type="reply", reply_ctx=last["reply_ctx"],
                                           session_key=last["session_key"], msg_id=last["msg_id"], format="text", part=1, content="合成回答"))
                clock[0] += timeout
                raise TimeoutError()
        fake = types.ModuleType("websockets.sync.client")
        fake.connect = Mock(side_effect=lambda *a, **kw: contextlib.nullcontext(Socket()))
        modules = {"websockets":types.ModuleType("websockets"), "websockets.sync":types.ModuleType("websockets.sync"),
                   "websockets.sync.client":fake}
        def directory(port, token, route):
            return {"roles":[{"name":"books"}]} if route.endswith("/roles") else {"roles":{"reader":{"user_ids":["arcade:sam"]}}}
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, modules), patch.object(
                instance, "read_json", directory), patch.object(instance, "instance_id", return_value="fixture"), patch.object(
                instance.time, "monotonic", lambda:clock[0]), patch.object(instance.time, "time", lambda:1000+clock[0]):
            descriptor = Path(folder)/"connection.toml"
            descriptor.write_text('[management]\nenabled=true\ntoken="local"\n[bridge]\nenabled=true\ntoken="local"\n[friends]\ntext_projects=["books"]\n')
            for mid in (41, 42, 43, 44):
                out = io.StringIO()
                start = clock[0]
                request = dict(account="sam",action="chat",direct=True,tracked=True,stream=True,
                               text="hi",scope=["same chat",1,1],messageId=mid,receiptRef=f"{mid:032x}",
                               offerMedia=True, expires=int((1000+start+37)*1000))
                with contextlib.redirect_stdout(out):
                    instance.run(descriptor, request)
                bound, reply = map(json.loads,out.getvalue().splitlines())
                sent = next(row for row in outbound if row.get("msg_id")==str(mid))
                self.assertEqual(sent.get("receipt_mode"),"private_text_turn_v1" if mid in (42,43) else None)
                self.assertEqual(bound["negotiated"],mid in (42,43))
                self.assertEqual(reply.get("part"),1 if mid in (42,43) else None)
                self.assertEqual(bound["media"],mid==43)
                self.assertEqual(bound["legacyMedia"],mid==41)
                self.assertEqual(sent.get("media"),dict(mode=instance.MEDIA_MODE,kinds=["audio","image"],
                                                       expires_at_ms=request["expires"]) if mid==43 else None)
                self.assertEqual(sent["reply_ctx"],request["receiptRef"])
                for key in ["msg_id","session_key","reply_ctx"]:
                    self.assertEqual(bound[key],sent[key])
                    self.assertEqual(reply[key],sent[key])
                self.assertEqual(reply["text"],"合成回答")
                self.assertEqual(clock[0]-start,37)
            platforms = [r["platform"] for r in outbound if r["type"]=="register"]
            self.assertEqual(len(set(platforms)),5)
            offers=[r["capabilities"] for r in outbound if r["type"]=="register"]
            self.assertEqual(offers.count(["text","private_text_turn_v1",instance.MEDIA_MODE]),4)
            self.assertEqual(offers[1],["text","image","audio"])
            self.assertEqual(instance.run(descriptor, request), {})
            self.assertEqual(sum(row["type"] == "message" for row in outbound), 4)

    def test_media_on_the_same_socket_after_text_end(self):
        route=dict(msg_id="1",session_key="chat",reply_ctx="turn")
        rows=[dict(route,type="private_turn_media",event="accepted",media_id=1,kind="audio"),
              dict(route,type="private_text_turn",event="end",parts=0,outcome="no_text",media_pending=[1]),
              dict(route,type="audio",media_id=1,format="wav",data="QQ==")]
        emitted=[]
        class Socket:
            def recv(self,timeout):
                if rows:
                    if rows[0]["type"]=="audio":
                        self_test.assertGreater(timeout,0)
                    return json.dumps(rows.pop(0))
                raise EOFError
        self_test=self
        with patch.object(instance.time,"monotonic",return_value=0),self.assertRaises(EOFError):
            instance.private_replies(Socket(),"turn","chat",300,emitted.append,"1",True,True)
        self.assertEqual(emitted[1]["media_pending"],[1])
        self.assertEqual(emitted[-1],dict(media_event="payload",media_id=1,kind="audio",mime="wav",data="QQ=="))

    def test_full_turn_and_retransmissions_until_end_on_open_socket(self):
        route = dict(msg_id="12", session_key="chat", reply_ctx="turn")
        queued = dict(route, type="private_text_turn", event="queued")
        end = dict(route, type="private_text_turn", event="end", outcome="answered", parts=32)
        # The matching end lands at the full wire budget: 447 queued + 64
        # (32 parts, each retransmitted) + 1 end. Controls cost no text slots.
        rows = [queued] * 447
        for part in range(1, 33):
            row = dict(route, type="reply", part=part, format="text", content=str(part))
            rows.extend([row, row])
        rows.append(end)
        accepted = []
        waits = []

        class Socket:
            def recv(self, timeout):
                if rows:
                    return json.dumps(rows.pop(0))
                waits.append(timeout)
                if timeout:
                    raise AssertionError("waited for the peer to close after end")
                raise TimeoutError()

        with patch.object(instance.time, "monotonic", return_value=0):
            instance.private_replies(Socket(), "turn", "chat", 300, accepted.append, "12", True)
        self.assertEqual([f["event"] for f in accepted], ["queued"] + ["part"]*32 + ["end"])
        self.assertEqual(waits, [])
        rows.extend([end, end, dict(end, outcome="failed")])
        accepted.clear()
        with patch.object(instance.time, "monotonic", return_value=0):
            instance.private_replies(Socket(), "turn", "chat", 300, accepted.append, "12", True)
        self.assertEqual([f["outcome"] for f in accepted], ["answered", "answered", "failed"])
        self.assertEqual(waits, [0])

    def test_unsealed_control_flood_releases_with_no_terminal_frame(self):
        queued = json.dumps(dict(type="private_text_turn", event="queued", msg_id="12",
                                 session_key="chat", reply_ctx="turn"))
        accepted = []
        class Socket:
            calls = 0
            def recv(self, timeout):
                self.calls += 1
                if self.calls > 512:
                    raise AssertionError("wire budget exceeded")
                return queued
        ws = Socket()
        with patch.object(instance.time, "monotonic", return_value=0):
            instance.private_replies(ws, "turn", "chat", 300, accepted.append, "12", True)
        self.assertEqual(ws.calls, 512)
        self.assertEqual([f["event"] for f in accepted], ["queued"])


if __name__ == "__main__":
    unittest.main()
