"""Exercise the real Bridge receive loop on a virtual clock, without an upstream server."""
import importlib.util
import json
from pathlib import Path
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
            def send(self, data):
                outbound.append(json.loads(data))
            def recv(self, timeout):
                last = outbound[-1]
                if not getattr(self, "ack", False):
                    self.ack = True
                    return json.dumps(dict(type="register_ack", ok=True,
                                           accepted_capabilities=["private_text_turn_v1"] if mid==42 else []))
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
                instance.time, "monotonic", lambda:clock[0]):
            descriptor = Path(folder)/"connection.toml"
            descriptor.write_text('[management]\nenabled=true\ntoken="local"\n[bridge]\nenabled=true\ntoken="local"\n[friends]\ntext_projects=["books"]\n')
            for mid in (41, 42):
                out = io.StringIO()
                request = dict(account="sam",action="chat",direct=True,tracked=True,stream=True,
                               text="hi",scope=["same chat",1,1],messageId=mid,receiptRef=f"{mid:032x}")
                with contextlib.redirect_stdout(out):
                    instance.run(descriptor, request)
                bound, reply = map(json.loads,out.getvalue().splitlines())
                sent = next(row for row in outbound if row.get("msg_id")==str(mid))
                self.assertEqual(sent.get("receipt_mode"),"private_text_turn_v1" if mid==42 else None)
                self.assertEqual(bound["negotiated"],mid==42)
                self.assertEqual(reply.get("part"),1 if mid==42 else None)
                self.assertEqual(sent["reply_ctx"],request["receiptRef"])
                for key in ["msg_id","session_key","reply_ctx"]:
                    self.assertEqual(bound[key],sent[key])
                    self.assertEqual(reply[key],sent[key])
                self.assertEqual(reply["text"],"合成回答")
            platforms = [r["platform"] for r in outbound if r["type"]=="register"]
            self.assertEqual(len(set(platforms)),2)


if __name__ == "__main__":
    unittest.main()
