from __future__ import annotations

import argparse
from collections import defaultdict
from compression import zstd
from contextlib import closing
from datetime import date, datetime, timezone
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import socket
import sqlite3
import subprocess
from threading import Lock, Timer
from urllib.parse import urlsplit
import webbrowser
from manage_codex import ManagedCodex


HERE = Path(__file__).resolve().parent
WEB = HERE / "web"
HOME = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex"))
CACHE = Path(os.environ.get("LOCALAPPDATA", HERE)) / "CodexUsageMonitor" / "usage.sqlite3"
FIELDS = ("input_tokens", "cached_input_tokens", "cache_write_input_tokens",
          "output_tokens", "reasoning_output_tokens", "total_tokens")
REFERENCE_FIELDS = ("inputTokens", "cacheReadTokens", "cacheCreationTokens",
                    "outputTokens", "reasoningOutputTokens", "totalTokens")
ZERO = (0,) * len(FIELDS)
ROLLOUT_ID = re.compile(r"([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.jsonl(?:\.zst)?$", re.I)
RELEVANT = (b'"token_count"', b'"token_usage_record"', b'"compacted"', b'"session_meta"')
LOCK = Lock()


def raw_counts(obj):
    if not isinstance(obj, dict) or not any(key in obj for key in FIELDS):
        return None
    counts = tuple(obj.get(key, 0) for key in FIELDS)
    return counts if all(type(n) is int and n >= 0 for n in counts) else None


def normalized(counts):
    inp, cached, created, out, reasoning, total = counts
    cached = min(inp, cached)
    return (inp, cached, min(created, inp - cached), out, reasoning, total)


def add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def utc_day(stamp):
    if not isinstance(stamp, str):
        return None
    try:
        value = datetime.fromisoformat(stamp)
        return value.astimezone(timezone.utc).date().isoformat() if value.tzinfo else None
    except ValueError:
        return None


def read_rollout(path):
    fallback = ROLLOUT_ID.search(path.name)
    thread = fallback[1] if fallback else path.name
    cwd = ""
    previous = ZERO
    days = defaultdict(lambda: ZERO)
    records = {}
    compacted = set()
    covered = set()
    latest = None
    problems = 0
    fork_pending = False
    saw_owned_record = False
    opener = zstd.open if path.suffix == ".zst" else open
    with opener(path, "rb") as source:
        for line in source:
            if not any(marker in line for marker in RELEVANT):
                continue
            try:
                entry = json.loads(line)
            except (ValueError, UnicodeError):
                problems += int(line.endswith(b"\n") or path.suffix == ".zst")
                continue
            if not isinstance(entry, dict):
                continue
            kind = entry.get("type")
            payload = entry.get("payload") or {}
            if not isinstance(payload, dict):
                continue
            day = utc_day(entry.get("timestamp"))
            if kind == "session_meta":
                thread = payload.get("id") or thread
                cwd = payload.get("cwd") or cwd
                fork_pending = bool(payload.get("forked_from_id") or payload.get("forked_from_thread_id"))
            elif kind == "token_usage_record":
                latest = payload.get("response_id")
                counts = raw_counts(payload.get("usage"))
                owner = payload.get("thread_id")
                saw_owned_record |= owner == thread
                if latest and day and counts and (not owner or owner == thread):
                    records.setdefault(latest, (day, normalized(counts), raw_counts(payload.get("thread_token_usage"))))
            elif kind == "compacted":
                response = payload.get("compaction_response_id")
                if response:
                    compacted.add(response)
            elif kind == "event_msg" and payload.get("type") == "token_count":
                info = payload.get("info")
                if not isinstance(info, dict):
                    continue
                total = raw_counts(info.get("total_token_usage"))
                last = raw_counts(info.get("last_token_usage"))
                advances = total is None or total != previous
                delta = last if last is not None else tuple(max(0, x - y) for x, y in zip(total or previous, previous))
                if total is not None:
                    previous = total
                if not advances or not day or (fork_pending and not saw_owned_record):
                    continue
                delta = normalized(delta)
                if latest in records and (records[latest][1] == delta or records[latest][2] == total):
                    covered.add(latest)
                if any(delta):
                    days[day] = add(days[day], delta)
    for response in compacted - covered:
        if response in records:
            day, counts, _ = records[response]
            days[day] = add(days[day], counts)
    return {"id": thread, "cwd": cwd, "days": {day: list(counts) for day, counts in days.items()}, "problems": problems,
            "fork_unresolved": fork_pending and not saw_owned_record}


def titles_from_index(home):
    names = {}
    index = home / "session_index.jsonl"
    if index.is_file():
        with index.open(encoding="utf-8-sig", errors="replace") as stream:
            for line in stream:
                try:
                    item = json.loads(line)
                except ValueError:
                    continue
                if isinstance(item, dict) and item.get("id") and item.get("thread_name"):
                    names[item["id"]] = str(item["thread_name"])[:300]
    return names


def registered_projects(home):
    """Read Codex project assignments when the desktop state exposes them."""
    stores = sorted(home.glob("state_*.sqlite"), key=lambda path: path.stat().st_mtime, reverse=True)
    for store in stores:
        try:
            with closing(sqlite3.connect(store.resolve().as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
                rows = db.execute(
                    "SELECT threads.id, projects.id, projects.name FROM threads "
                    "JOIN projects ON projects.id = threads.project_id"
                ).fetchall()
            return {thread: (f"project:{project}", name) for thread, project, name in rows}
        except (OSError, sqlite3.Error):
            continue
    return {}


def project_for(cwd):
    if not cwd:
        return ("", "بدون پروژه")
    path = Path(cwd)
    for parent in (path, *path.parents):
        if (parent / ".git").exists():
            if (parent / ".git").is_file():
                try:
                    items = subprocess.check_output(
                        ["git", "-C", str(parent), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                        text=True, encoding="utf-8", stderr=subprocess.DEVNULL, timeout=3,
                    ).strip()
                    common = Path(items)
                    if common.name == ".git":
                        parent = common.parent
                except (OSError, subprocess.SubprocessError):
                    pass
            path = parent
            break
    if path.name.casefold() == "new-chat" and path.parent.name:
        return (os.path.normcase(str(path.parent)), path.parent.name)
    return (os.path.normcase(str(path)), path.name or str(path))


def discover(home):
    copies = {}
    for folder in ("sessions", "archived_sessions"):
        root = home / folder
        for path in sorted(root.rglob("rollout-*.jsonl*"), key=lambda p: (p.suffix == ".zst", str(p))):
            if path.name.endswith((".jsonl", ".jsonl.zst")) and path.is_file():
                copies.setdefault(path.relative_to(root).as_posix().removesuffix(".zst"), (folder, path))
    return list(copies.values())


def scan(home, cache):
    with LOCK, closing(sqlite3.connect(cache, timeout=10)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS rollouts_v1 "
                   "(path TEXT PRIMARY KEY, fingerprint TEXT, summary TEXT)")
        names = titles_from_index(home)
        assignments = registered_projects(home)
        sessions = {}
        failures = unreadable = forks = 0
        files = discover(home)
        projects = {}
        for folder, path in files:
            key = str(path)
            try:
                info = path.stat()
                fingerprint = f"{info.st_size}:{info.st_mtime_ns}"
                cached = db.execute("SELECT summary FROM rollouts_v1 WHERE path=? AND fingerprint=?",
                                    (key, fingerprint)).fetchone()
                parsed = json.loads(cached[0]) if cached else read_rollout(path)
                if not cached:
                    db.execute("INSERT OR REPLACE INTO rollouts_v1 VALUES (?, ?, ?)",
                               (key, fingerprint, json.dumps(parsed, ensure_ascii=False)))
            except (OSError, EOFError, zstd.ZstdError):
                failures += 1
                continue
            thread = parsed["id"]
            unreadable += parsed["problems"]
            forks += parsed["fork_unresolved"]
            if thread in assignments:
                project, project_name = assignments[thread]
            else:
                if parsed["cwd"] not in projects:
                    projects[parsed["cwd"]] = project_for(parsed["cwd"])
                project, project_name = projects[parsed["cwd"]]
            if thread in sessions:
                # Keep the active copy. Distinct replacement histories are surfaced in scan metadata.
                continue
            sessions[thread] = {"id": thread, "title": names.get(thread) or f"نشست {thread[:8]}",
                                "project": project, "project_name": project_name, "cwd": parsed["cwd"],
                                "archived": folder == "archived_sessions", "days": parsed["days"],
                                "rollout": path.relative_to(home / folder).as_posix().removesuffix(".zst").removesuffix(".jsonl")}
    return {"sessions": list(sessions.values()), "files": len(files), "failures": failures,
            "unreadable": unreadable, "forks": forks, "duplicates": len(files) - failures - len(sessions),
            "scanned": datetime.now(timezone.utc).isoformat(timespec="seconds")}


def parse_date(value):
    return date.fromisoformat(value).isoformat()


def reference_values(counts):
    inp, cached, created, out, reasoning, total = counts
    return dict(zip(REFERENCE_FIELDS, (inp - cached - created, cached, created, out, reasoning, total)))


def verify(args):
    env = os.environ.copy()
    env.update(CODEX_HOME=str(args.home.resolve()), CCUSAGE_TELEMETRY_DISABLED="1")
    dates = []
    if args.since:
        dates.extend(("--since", args.since))
    if args.until:
        dates.extend(("--until", args.until))
    command = [args.ccusage]
    if args.node_script:
        command = [shutil.which("node") or "node", str(args.node_script.resolve())]
    version = subprocess.check_output([*command, "--version"], env=env, text=True).strip()
    for _ in range(3):
        before = scan(args.home, args.cache)
        reports = {}
        for group in ("daily", "session"):
            result = subprocess.check_output(
                [*command, "codex", group, "--json", "--no-cost", "--timezone", "UTC", *dates],
                env=env, encoding="utf-8",
            )
            reports[group] = json.loads(result)
        after = scan(args.home, args.cache)
        if before["sessions"] == after["sessions"]:
            break
    local_day = defaultdict(lambda: ZERO)
    local_session = defaultdict(lambda: ZERO)
    lower, upper = args.since or "0001-01-01", args.until or "9999-12-31"
    for session in after["sessions"]:
        for day, counts in session["days"].items():
            if lower <= day <= upper:
                local_day[day] = add(local_day[day], counts)
                local_session[session["rollout"]] = add(local_session[session["rollout"]], counts)

    differences = {}
    for group, local, key, entries in (
        ("daily", local_day, "date", "daily"), ("session", local_session, "sessionId", "sessions"),
    ):
        remote = {row[key]: {field: row[field] for field in REFERENCE_FIELDS} for row in reports[group][entries]}
        matches = {identifier: reference_values(counts) for identifier, counts in local.items()}
        differences[group] = sorted({*remote, *matches} - {k for k in remote if remote[k] == matches.get(k)})
    totals = ZERO
    for counts in local_day.values():
        totals = add(totals, counts)
    local_total = reference_values(totals)
    remote_total = {field: reports["daily"]["totals"][field] for field in REFERENCE_FIELDS}
    matched = (not any(differences.values()) and local_total == remote_total
               and not any(after[key] for key in ("failures", "unreadable", "forks")))
    summary = {"ccusage": version, "match": matched, "verified_at_utc": after["scanned"],
               "since": args.since or min(local_day, default=None), "until": args.until or max(local_day, default=None),
               "days": len(local_day), "sessions": len(local_session),
               "projects": len({s["project"] for s in after["sessions"] if s["rollout"] in local_session}),
               "local": local_total, "ccusage_totals": remote_total, "differences": differences}
    print(json.dumps(summary, indent=2))
    return 0 if matched else 1


class MonitorServer(ThreadingHTTPServer):
    def server_bind(self):
        if os.name == "nt":
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class Handler(BaseHTTPRequestHandler):
    server_version = "CodexUsageMonitor/1.0"
    sys_version = ""

    def do_POST(self):
        host = f"127.0.0.1:{self.server.server_port}"
        if (self.headers.get("Host") != host or self.headers.get("Origin") != f"http://{host}"
                or self.headers.get_content_type() != "application/json"):
            self.send_error(403)
            return
        route = urlsplit(self.path).path
        if route not in {"/api/runs/start", "/api/runs/stop"}:
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 100000:
                raise ValueError("اندازهٔ درخواست معتبر نیست.")
            params = json.loads(self.rfile.read(length))
            if not isinstance(params, dict):
                raise ValueError("درخواست معتبر نیست.")
            controller = self.server.controller
            result = controller.start(params) if route.endswith("/start") else controller.stop(params.get("id"))
        except (ValueError, OSError) as error:
            self.respond(400, json.dumps({"error":str(error)[:500]}, ensure_ascii=False).encode(), "application/json")
            return
        self.respond(200, json.dumps(result, ensure_ascii=False).encode(), "application/json")

    def do_GET(self):
        if self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}":
            self.send_error(403)
            return
        route = urlsplit(self.path).path
        assets = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
                  "/style.css": ("style.css", "text/css"), "/mark.svg": ("mark.svg", "image/svg+xml"),
                  "/import-worker.js": ("import-worker.js", "text/javascript"),
                  "/analysis.js": ("analysis.js", "text/javascript"),
                  "/insights.js": ("insights.js", "text/javascript"),
                  "/controls.js": ("controls.js", "text/javascript"),
                  "/demo.js": ("demo.js", "text/javascript")}
        if route == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return
        if route == "/runtime.js":
            data = b"export const LIVE_CODEX = true;\n"
            mime = "text/javascript"
        elif route == "/api/usage":
            try:
                data = json.dumps(scan(self.server.home, self.server.cache), ensure_ascii=False).encode("utf-8")
            except (OSError, sqlite3.Error):
                self.send_error(503, "Could not read local usage")
                return
            mime = "application/json"
        elif route == "/api/runs":
            data = json.dumps(self.server.controller.snapshot(), ensure_ascii=False).encode()
            mime = "application/json"
        elif route in assets:
            name, mime = assets[route]
            try:
                data = (WEB / name).read_bytes()
            except OSError:
                self.send_error(503, "Build the web assets before starting the monitor")
                return
        else:
            self.send_error(404)
            return
        self.respond(200, data, mime)

    def respond(self, status, data, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (ConnectionError, OSError):
            pass

    def log_message(self, *_):
        pass


def open_existing(port):
    with closing(HTTPConnection("127.0.0.1", port, timeout=2)) as connection:
        try:
            connection.request("GET", "/")
            response = connection.getresponse()
            if response.status == 200 and response.getheader("Server", "").startswith("CodexUsageMonitor/"):
                webbrowser.open(f"http://127.0.0.1:{port}")
                return True
        except (OSError, HTTPException):
            pass
    return False


def main():
    parser = argparse.ArgumentParser(description="Local Codex usage monitor and managed runs")
    parser.add_argument("--home", type=Path, default=HOME)
    parser.add_argument("--cache", type=Path, default=CACHE)
    commands = parser.add_subparsers(dest="command", required=True)
    serve = commands.add_parser("serve")
    serve.add_argument("--port", type=int, default=8765)
    serve.add_argument("--open", action="store_true")
    commands.add_parser("scan")
    check = commands.add_parser("verify")
    check.add_argument("--ccusage", default="ccusage")
    check.add_argument("--node-script", type=Path)
    check.add_argument("--since", type=parse_date)
    check.add_argument("--until", type=parse_date)
    args = parser.parse_args()
    if not args.home.is_dir():
        parser.error(f"Codex data folder does not exist: {args.home}")
    args.cache.parent.mkdir(parents=True, exist_ok=True)
    if args.command == "scan":
        print(json.dumps(scan(args.home, args.cache), ensure_ascii=True))
    elif args.command == "verify":
        return verify(args)
    else:
        if args.open and open_existing(args.port):
            return 0
        try:
            server = MonitorServer(("127.0.0.1", args.port), Handler)
        except OSError as error:
            if args.open and open_existing(args.port):
                return 0
            parser.error(f"Could not bind to 127.0.0.1:{args.port}: {error}")
        with server:
            server.home, server.cache = args.home, args.cache
            server.controller = ManagedCodex(args.home)
            url = f"http://127.0.0.1:{server.server_port}"
            print(f"Codex Monitor: {url}  (Ctrl+C to stop)", flush=True)
            if args.open:
                Timer(0.1, webbrowser.open, args=(url,)).start()
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
            finally:
                server.controller.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
