"""Local Bothouse transport. Never serialize configuration, credentials or provider settings."""
from contextlib import ExitStack
import base64
import hashlib
import http.client
import json
import re
import secrets
import socket
import sys
import time
import tomllib
from pathlib import Path
from urllib.parse import quote


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def read_json(endpoint, token, route):
    conn = http.client.HTTPConnection("127.0.0.1", endpoint, timeout=3)
    try:
        conn.request("GET", route,
                     headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
        res = conn.getresponse()
        if res.status != 200:
            raise ValueError("unavailable")
        raw = res.read(1024 * 1024 + 1)
        if len(raw) > 1024 * 1024:
            raise ValueError("response limit exceeded")
        data = json.loads(raw)
        if data.get("ok") is not True:
            raise ValueError("unavailable")
        return data["data"]
    finally:
        conn.close()


def instance_id(cfg, file):
    data_dir = Path(cfg.get("data_dir") or file.parent).expanduser()
    if not data_dir.is_absolute():
        raise ValueError("ambiguous data directory")
    try:
        line = (data_dir / "identity" / "signing.pub").read_text().strip()
    except FileNotFoundError:
        # Bothouse lazily creates its keypair on its own public identity endpoint.
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as local:
            local.settimeout(3)
            local.connect(str(data_dir / "run" / "identity.sock"))
            conn = http.client.HTTPConnection("localhost", timeout=3)
            conn.sock = local
            try:
                conn.request("GET", "/identity/pubkey")
                res = conn.getresponse()
                if res.status != 200:
                    raise ValueError("unknown instance")
                line = json.loads(res.read(4096))["pubkey"]
            finally:
                conn.close()
    public = line.split()
    if len(public) != 2 or public[0] != "bothouse-ed25519" or len(base64.b64decode(public[1], validate=True)) != 32:
        raise ValueError("unknown instance")
    return digest(public[1])


# Bothouse records avatar choices by exact Bridge project in the wizard teams.
# Ambiguous choices fall back to the standard avatar.
def role_portrait(get, port, project):
    setup = get("setup/state").get("setup", {})
    matches = {entry.get("avatar") or "" for key in ("team", "cloud_web_team")
               for entry in (setup.get(key) or []) if entry.get("project") == project}
    if len(matches) != 1:
        return {}
    slug = matches.pop()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,31}", slug):
        return {}
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        conn.request("GET", "/api/v1/library/avatar-image/" + slug)
        res = conn.getresponse()
        mime = res.getheader("Content-Type")
        if res.status != 200 or mime not in ("image/png", "image/jpeg"):
            return {}
        limit = 2 * 1024 * 1024
        data = res.read(limit + 1)
        if not data or len(data) > limit:
            return {}
        return {"mime": mime, "portrait": base64.b64encode(data).decode("ascii")}
    finally:
        conn.close()


def upstream_identity(access, actor, link, instance, project):
    ids = {value for rule in access.get("roles", {}).values() for value in rule.get("user_ids", [])}
    if actor in ids:
        return actor
    if link.get("instance") == instance:
        if link.get("identity") is not None and link["identity"] in ids:
            return link["identity"]
        if access.get("configured") is False and project in link.get("projects", []):
            return actor
    return None


def is_bridge_role(row):
    # Management /roles omits the default source; the role-state feed names it.
    return row.get("source") in (None, "", "bridge")


MEDIA_MODE = "private_turn_media_v1"
MEDIA_ENCODED_LIMIT = 4 * ((4 * 1024 * 1024 + 2) // 3)


def private_replies(ws, ref, session, deadline, emit, message_id=None, negotiated=False, media=False, legacy_media=False):
    # Stock Bridge sends independent frames, including TTS after the text.
    # Neither reply nor typing_stop acknowledges the last frame of a turn.
    legacy_count = 0
    queued = False
    parts = {}
    # After end, only inspect frames already buffered by this socket.
    drain = None
    text_ended = False
    # All inbound WS messages share this wire budget, including repeats and
    # unrelated/control messages. The 32 distinct text parts are a separate limit.
    remaining_events = 512
    encoded_remaining = 3 * MEDIA_ENCODED_LIMIT
    heartbeat = time.monotonic() + 25
    while time.monotonic() < deadline and remaining_events > 0 and (negotiated or legacy_count < 32):
        try:
            now = time.monotonic()
            if drain is None and message_id is not None and now >= heartbeat:
                ws.send(json.dumps({"type": "ping", "ts": int(time.time() * 1000)}))
                heartbeat = now + 25
            until = min(heartbeat, deadline) if message_id is not None else deadline
            timeout = max(0, until - now)
            if drain is not None:
                if drain == 0:
                    return
                drain -= 1
                timeout = 0
            row = json.loads(ws.recv(timeout=timeout))
            remaining_events -= 1
        except TimeoutError:
            if message_id is not None and drain is None:
                continue
            break
        if not isinstance(row, dict):
            continue
        if (media or legacy_media) and row.get("type") in ("audio", "image"):
            data = row.get("data")
            if isinstance(data, str):
                encoded_remaining -= len(data)
                if encoded_remaining < 0:
                    return
        if message_id is not None and "msg_id" in row and row["msg_id"] != message_id:
            continue
        if row.get("reply_ctx") != ref or row.get("session_key") != session:
            continue
        kind = row.get("type")
        if negotiated:
            if media and row.get("msg_id") == message_id and kind in ("private_turn_media", "audio", "image"):
                if kind == "private_turn_media":
                    emit(dict(media_event=row.get("event"), kind=row.get("kind"), media_id=row.get("media_id"),
                              outcome=row.get("outcome")))
                else:
                    data = row.get("data")
                    emit(dict(media_event="payload", kind=kind, media_id=row.get("media_id"),
                              mime=row.get("mime_type" if kind == "image" else "format"),
                              data=data if isinstance(data, str) and len(data) <= MEDIA_ENCODED_LIMIT else None))
                continue
            if row.get("msg_id") != message_id or kind not in ("private_text_turn", "reply"):
                continue
            if kind == "private_text_turn":
                frame = {key: row.get(key) for key in ("event", "parts", "outcome")}
                if media and frame["event"] == "end" and "media_pending" in row:
                    manifest = row["media_pending"]
                    frame["media_pending"] = (manifest if isinstance(manifest, list) and len(manifest) <= 32
                                              and all(type(item) is int and 1 <= item <= 32 for item in manifest)
                                              else None)
                if drain is None and frame["event"] == "queued":
                    if queued:
                        continue
                    queued = True
            else:
                frame = {"event": "part", "part": row.get("part"), "text": row.get("content")}
                if (row.get("format") != "text" or not isinstance(frame["text"], str)
                        or not frame["text"].strip() or len(frame["text"]) > 4000):
                    frame = {"event": "invalid"}
                elif drain is None and type(frame["part"]) is int and 1 <= frame["part"] <= 32:
                    part = frame["part"]
                    if parts.get(part) == frame["text"]:
                        continue
                    parts.setdefault(part, frame["text"])
            emit(frame)
            # Node reconciles the manifest with actually accepted items and
            # terminates this same reader after the final payload or failure.
            if not text_ended and frame["event"] == "end":
                text_ended = True
                if not frame.get("media_pending"):
                    drain = 32
            continue
        if kind == "reply":
            text = row.get("content")
            if not isinstance(text, str) or not text.strip() or len(text) > 4000:
                continue
            frame = {"text": text}
        elif legacy_media and kind in ("image", "audio"):
            data = row.get("data")
            mime = row.get("mime_type" if kind == "image" else "format")
            allowed = ("image/png", "image/jpeg") if kind == "image" else ("wav", "audio/wav")
            if mime not in allowed or not isinstance(data, str) or not 0 < len(data) <= MEDIA_ENCODED_LIMIT:
                continue
            frame = {"kind": kind, "mime": mime, "data": data}
        else:
            continue
        if legacy_count < 32:
            emit(frame)
            legacy_count += 1


def run(file, request):
    with file.open("rb") as stream:
        cfg = tomllib.load(stream)
    mgmt = cfg["management"]
    if not mgmt.get("enabled") or not mgmt.get("token"):
        raise ValueError("unavailable")
    account = request.get("account")
    actor = "arcade:" + account if account else None
    authority = request["action"] == "authority"
    link = request.get("link") or {}
    text_projects = cfg.get("friends", {}).get("text_projects", [])
    if not isinstance(text_projects, list) or not all(isinstance(p, str) for p in text_projects):
        raise ValueError("Invalid shared project configuration")
    def get(route):
        return read_json(mgmt.get("port") or 9820, mgmt["token"], "/api/v1/" + route)
    bridge = cfg.get("bridge", {})
    roles = []
    instance = None
    upstream_user = actor
    rows = get("roles")["roles"]
    # Stock Bridge projects are identified by their exact registered project ID.
    # A DSH-only management row does not prove a chat transport.
    for item in rows:
        project = item["name"]
        if not is_bridge_role(item) or not project or "/" in project or project in (".", ".."):
            continue  # Only explicitly identified Bridge projects can receive a turn.
        if instance is None:
            instance = instance_id(cfg, file)
        number = "bh_" + digest(instance + "\0" + project)[:21]
        label = item.get("display_name") or project
        if "number" in request and request["number"] != number:
            continue
        access_route = "projects/" + quote(project, safe="") + "/users"
        access = get(access_route)
        if authority:
            ids = {value for rule in access.get("roles", {}).values() for value in rule.get("user_ids", [])}
            roles.append(dict(id=project, displayName=label,
                              selectable=access.get("configured") is False and project in text_projects, matches=request.get("identity") in ids))
            continue
        authorized = upstream_identity(access, actor, link, instance, project)
        if authorized is None:
            continue
        upstream_user = authorized
        ready = bool(bridge.get("enabled") and bridge.get("token") and not item.get("paused")
                     and project in text_projects)
        if request["action"] == "portrait":
            if not request.get("number") or not ready:
                return {}
            portrait = role_portrait(get, mgmt.get("port") or 9820, project)
            if portrait and upstream_identity(get(access_route), actor, link, instance, project) is not None:
                return portrait
            return {}
        roles.append(dict(id=project, number=number, displayName=label,
                          configured=ready, kind="ai", source="bothouse"))
    if authority:
        return {"instance": instance, "projects": roles}
    listing = request["action"] == "list"
    if not roles:
        if not listing:
            return {"error": "unavailable"}
        return {"contacts": [], "directoryStatus": "empty",
                "directoryReason": "no_roles" if instance is None else "not_shared"}
    if not any(r["configured"] for r in roles):
        return {"contacts": roles, "directoryStatus": "offline"} if listing else {"error": "unavailable"}
    if not listing and (request["action"] not in ("chat", "text_task", "text_capability") or len(roles) != 1):
        raise ValueError("invalid target")

    from websockets.sync.client import connect
    target = roles[0]["id"]
    if request.get("project") is not None and target != request["project"]:
        raise ValueError("changed task recipient")
    tracked = request["action"] == "chat" and request.get("direct") is True and request.get("tracked") is True
    offer = tracked and not request["text"].lstrip().startswith("/")
    offer_media = offer and request.get("offerMedia") is True
    capabilities = ["text"]
    if offer:
        capabilities.append("private_text_turn_v1")
    if offer_media:
        capabilities.append(MEDIA_MODE)
    ref = request["receiptRef"] if tracked else secrets.token_hex(16)
    route = bridge.get("path") or "/bridge/ws"
    if not route.startswith("/") or "?" in route or "#" in route:
        raise ValueError("invalid bridge path")
    url = "ws://127.0.0.1:" + str(bridge.get("port") or 9810) + route
    def register(stack, offered, max_size):
        socket = stack.enter_context(connect(url, additional_headers={"Authorization": "Bearer " + bridge["token"]},
                                             open_timeout=3, close_timeout=1, max_queue=2, max_size=max_size, proxy=None))
        socket.send(json.dumps({"type": "register", "platform": "arcade-" + secrets.token_hex(10),
                                "capabilities": offered, "metadata": {"control_plane": ["capabilities_snapshot_v1"]}}))
        ack = json.loads(socket.recv(timeout=3))
        if ack.get("type") != "register_ack" or ack.get("ok") is not True:
            raise ValueError("registration failed")
        snapshot = json.loads(socket.recv(timeout=3))
        if snapshot.get("type") != "capabilities_snapshot" or snapshot.get("v") != 1:
            raise ValueError("unknown bridge")
        return socket, ack, snapshot

    with ExitStack() as connections:
        ws, ack, snapshot = register(connections, capabilities, 1024 * 1024)
        accepted = ack.get("accepted_capabilities", [])
        negotiated = offer and isinstance(accepted, list) and "private_text_turn_v1" in accepted
        media = negotiated and offer_media and MEDIA_MODE in accepted
        projects = {p["project"] for p in snapshot["projects"]}
        # Stock Bridge acknowledges registration without a negotiated capability list.
        # Register the original media reader before sending anything on either socket.
        legacy_media = offer_media and "accepted_capabilities" not in ack and target in projects
        if legacy_media:
            connections.close()
            ws, legacy_ack, legacy_snapshot = register(connections, ["text", "image", "audio"], MEDIA_ENCODED_LIMIT + 65536)
            projects = {p["project"] for p in legacy_snapshot["projects"]}
            if ("accepted_capabilities" in legacy_ack or snapshot.get("host") != legacy_snapshot.get("host")
                    or instance_id(cfg, file) != instance or target not in projects
                    or upstream_identity(get(access_route), actor, link, instance, target) != upstream_user):
                return {"error": "unavailable"}
        for role in roles:
            role["configured"] = role["configured"] and role["id"] in projects
        if listing:
            return {"contacts": roles, "directoryStatus": "ready" if any(r["configured"] for r in roles) else "offline"}
        if not roles[0]["configured"]:
            return {"error": "unavailable"}
        if request["action"] == "text_capability":
            return {"available": True, "executor": "bridge"}
        task = request["action"] == "text_task"
        session = "arcade:" + digest(json.dumps([instance, actor, target, request["scope"]]))[:48]
        # The board worker owns this adapter until handback or cancellation.
        # Ordinary chat keeps its short observation deadline.
        deadline = None if task else time.monotonic() + 60
        try:
            if tracked:
                remaining = min(300, request["expires"] / 1000 - time.time())
                if remaining <= 0:
                    return {}
                deadline = time.monotonic() + remaining
                receipt = dict(msg_id=str(request["messageId"]), session_key=session, reply_ctx=ref)
                print(json.dumps(dict(receipt, receipt="bound", negotiated=negotiated, media=media, legacyMedia=legacy_media)), flush=True)
            media_options = {}
            if media:
                ws.protocol.max_size = MEDIA_ENCODED_LIMIT + 65536
                media_options["media"] = dict(mode=MEDIA_MODE, kinds=["audio", "image"], expires_at_ms=request["expires"])
            ws.send(json.dumps(dict(type="message", project=target, msg_id=str(request["messageId"]),
                                    user_id=upstream_user, session_key=session, reply_ctx=ref,
                                    direct=request["direct"], mentioned=not request["direct"],
                                    from_bot=False, content=request["text"], **media_options,
                                    **({"receipt_mode":"private_text_turn_v1"} if negotiated else {}))))
            if tracked:
                private_replies(ws, ref, session, deadline,
                                lambda frame: print(json.dumps(dict(receipt, receipt="reply", **frame)), flush=True),
                                str(request["messageId"]), negotiated, media, legacy_media)
                return {}
            heartbeat = time.monotonic() + 30
            while deadline is None or time.monotonic() < deadline:
                if task and time.monotonic() >= heartbeat:
                    # Bothouse resets the adapter's read deadline on application frames.
                    ws.send(json.dumps({"type": "ping", "ts": int(time.time() * 1000)}))
                    heartbeat = time.monotonic() + 30
                timeout = max(0.01, (heartbeat if task else deadline) - time.monotonic())
                try:
                    row = json.loads(ws.recv(timeout=timeout))
                except TimeoutError:
                    if not task:
                        raise
                    continue
                if row.get("type") == "reply" and row.get("reply_ctx") == ref and row.get("session_key") == session:
                    text = row.get("content")
                    if isinstance(text, str) and text.strip() and len(text) <= 4000:
                        return {"text": text}
                    break
        except Exception:
            if task:
                return {"error": "receipt_unknown"}
            raise
    return {"error": "unavailable"}


if __name__ == "__main__":
    try:
        result = run(Path(sys.argv[1]), json.load(sys.stdin))
    except Exception:
        result = {"error": "unavailable"}
    print(json.dumps(result))
