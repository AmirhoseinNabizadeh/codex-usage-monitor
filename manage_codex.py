"""Own a single Codex App Server process and only interrupt its tracked turn."""
from __future__ import annotations

from contextlib import suppress
import json
import os
from pathlib import Path
import shutil
import subprocess
from threading import RLock, Thread, Timer
from uuid import uuid4


ACTIVE = {"starting", "running", "stopping"}


class ManagedRun:
    def __init__(self, command, home, cwd, prompt, budget, auto_stop, writable):
        self.command, self.home = command, home
        self.cwd, self.prompt = cwd, prompt
        self.budget, self.auto_stop, self.writable = budget, auto_stop, writable
        self.id = uuid4().hex
        self.lock = RLock()
        self.process = self.timer = None
        self.thread_id = self.turn_id = None
        self.status = "starting"
        self.reason = self.error = self.output = ""
        self.total = None
        self.interrupt_sent = False
        self.running_turn = False
        self.worker = Thread(target=self.run, daemon=True)

    def snapshot(self):
        with self.lock:
            return {
                "id": self.id, "thread": self.thread_id, "status": self.status, "tokens": self.total,
                "budget": self.budget, "autoStop": self.auto_stop, "reason": self.reason,
                "folder": self.cwd.name, "error": self.error, "output": self.output,
            }

    def send(self, method, params=None, identifier=None, error=None):
        if error is not None:
            packet = {"id": identifier, "error": {"code": -32601, "message": error}}
        else:
            packet = {"method": method, "params": params or {}}
            if identifier is not None:
                packet["id"] = identifier
        self.process.stdin.write(json.dumps(packet, ensure_ascii=False) + "\n")
        self.process.stdin.flush()

    def deadline(self, message):
        with self.lock:
            if self.status in ACTIVE:
                self.status, self.error = "failed", message
                if self.process:
                    with suppress(OSError):
                        self.process.terminate()

    def stop(self, reason="user"):
        with self.lock:
            if self.status not in ACTIVE:
                raise ValueError("این اجرا دیگر در جریان نیست.")
            self.reason = self.reason or reason
            self.status = "stopping"
            if self.turn_id and not self.interrupt_sent:
                try:
                    self.send("turn/interrupt", {"threadId": self.thread_id, "turnId": self.turn_id}, 4)
                except OSError:
                    self.deadline("ارتباط با Codex هنگام توقف قطع شد.")
                    return
                self.interrupt_sent = True
                self.timer.cancel()
                self.timer = Timer(15, self.deadline, args=("Codex توقف را در مهلت تعیین‌شده تأیید نکرد.",))
                self.timer.daemon = True
                self.timer.start()

    def turn_ready(self, turn):
        self.turn_id = turn["id"]
        if self.status == "starting":
            self.status = "running"
            self.timer.cancel()
        elif self.status == "stopping":
            self.stop()

    def message(self, message):
        method, identifier = message.get("method"), message.get("id")
        result = message.get("result", {})
        params = message.get("params", {})
        if method and identifier is not None:
            self.send(method, identifier=identifier, error="This client does not grant interactive permissions.")
            return
        if "error" in message and identifier in {1, 2, 3, 4}:
            if identifier == 4:
                detail = str(message["error"].get("message",""))[:260]
                self.error = "Codex درخواست توقف را نپذیرفت. " + detail
                self.status = "running"
                self.timer.cancel()
                self.interrupt_sent = False
                self.reason = ""
            else:
                self.status = "failed"
                self.error = str(message["error"].get("message", "Codex درخواست را نپذیرفت."))[:400]
            return
        if identifier == 1:
            self.send("initialized")
            self.send("thread/start", {"cwd": str(self.cwd), "approvalPolicy": "never",
                                       "sandbox": "workspace-write" if self.writable else "read-only"}, 2)
        elif identifier == 2:
            self.thread_id = result["thread"]["id"]
            if self.status == "stopping":
                self.status = "interrupted"
                return
            self.running_turn = True
            self.send("turn/start", {"threadId": self.thread_id, "cwd": str(self.cwd),
                                     "input": [{"type": "text", "text": self.prompt}]}, 3)
            self.prompt = ""
        elif identifier == 3 or (method == "turn/started" and params.get("threadId") == self.thread_id):
            turn = (result if identifier == 3 else params)["turn"]
            self.turn_ready(turn)
        elif params.get("threadId") == self.thread_id and self.running_turn:
            if method == "turn/completed" and params["turn"]["id"] == self.turn_id:
                turn = params["turn"]
                self.status = turn["status"]
                error = turn.get("error")
                if error:
                    self.error = str(error.get("message", ""))[:400]
                elif self.status == "completed":
                    self.error = ""
            elif params.get("turnId") == self.turn_id:
                if method == "thread/tokenUsage/updated":
                    total = params.get("tokenUsage", {}).get("total", {}).get("totalTokens")
                    if type(total) is int and total >= 0:
                        self.total = max(self.total or 0, total)
                        if self.auto_stop and self.budget and self.total >= self.budget and self.status == "running":
                            self.stop("budget")
                elif method == "item/agentMessage/delta":
                    self.output = (self.output + params.get("delta", ""))[-12000:]

    def run(self):
        try:
            with self.lock:
                if self.status == "stopping":
                    self.status = "interrupted"
                    return
                self.process = subprocess.Popen(
                    self.command, cwd=self.cwd, env={**os.environ, "CODEX_HOME": str(self.home)},
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                    text=True, encoding="utf-8", errors="replace", bufsize=1,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                )
                self.timer = Timer(45, self.deadline, args=("راه‌اندازی Codex در مهلت تعیین‌شده انجام نشد.",))
                self.timer.daemon = True
                self.timer.start()
                self.send("initialize", {"clientInfo": {"name": "token_taraz", "title": "Token Taraz", "version": "2.2.0"}}, 1)
            for line in self.process.stdout:
                try:
                    packet = json.loads(line)
                except ValueError:
                    continue
                with self.lock:
                    if self.status not in ACTIVE:
                        break
                    self.message(packet)
                    if self.status not in ACTIVE:
                        break
            with self.lock:
                if self.status in ACTIVE:
                    self.status, self.error = "failed", "ارتباط پایشگر با Codex پیش از پایان اجرا قطع شد."
        except (OSError, ValueError, KeyError, TypeError) as exc:
            with self.lock:
                self.status = "failed"
                self.error = str(exc)[:400] if isinstance(exc, OSError) else "پاسخ App Server قابل پردازش نبود."
        finally:
            with self.lock:
                self.prompt = ""
                if self.timer:
                    self.timer.cancel()
                process = self.process
            if process:
                with suppress(OSError):
                    process.stdin.close()
                try:
                    process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    with suppress(OSError):
                        process.terminate()
                    try:
                        process.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        with suppress(OSError):
                            process.kill()
                        process.wait()
                process.stdout.close()


class ManagedCodex:
    def __init__(self, home, command=None):
        self.home = home.resolve()
        exe = shutil.which("codex")
        self.command = command if command is not None else ([exe, "app-server", "--listen", "stdio://"] if exe else [])
        self.lock = RLock()
        self.job = None

    def snapshot(self):
        with self.lock:
            return {"available": bool(self.command), "run": self.job.snapshot() if self.job else None}

    def start(self, payload):
        if not self.command:
            raise ValueError("برای اجرا Codex CLI باید در PATH دستگاه باشد.")
        cwd, prompt, budget = (payload.get(key) for key in ("cwd", "prompt", "budget"))
        auto_stop, writable = (payload.get(key, False) for key in ("autoStop", "writable"))
        if not isinstance(cwd, str) or not 0 < len(cwd) <= 2048 or "\x00" in cwd:
            raise ValueError("مسیر پوشهٔ پروژه معتبر نیست.")
        if not isinstance(prompt, str) or not 0 < len(prompt.strip()) <= 16000:
            raise ValueError("متن درخواست باید بین ۱ و ۱۶۰۰۰ نویسه باشد.")
        if type(auto_stop) is not bool or type(writable) is not bool:
            raise ValueError("تنظیمات اجرا معتبر نیست.")
        if budget is not None and (type(budget) is not int or not 1 <= budget <= 1000000000):
            raise ValueError("بودجهٔ هر اجرا باید یک عدد مثبت باشد.")
        if auto_stop and budget is None:
            raise ValueError("برای توقف خودکار، ابتدا بودجهٔ این اجرا را تعیین کن.")
        path = Path(cwd)
        if not path.is_absolute() or not path.is_dir():
            raise ValueError("مسیر کامل یک پوشهٔ موجود روی دستگاه را انتخاب کن.")
        with self.lock:
            if self.job and self.job.snapshot()["status"] in ACTIVE:
                raise ValueError("یک اجرا تحت مدیریت داشبورد در جریان است.")
            self.job = ManagedRun(self.command, self.home, path.resolve(), prompt, budget, auto_stop, writable)
            self.job.worker.start()
            return self.snapshot()

    def stop(self, identifier):
        with self.lock:
            if not self.job or identifier != self.job.id:
                raise ValueError("این اجرا تحت مدیریت داشبورد نیست.")
            self.job.stop()
            return self.snapshot()

    def close(self):
        with self.lock:
            job = self.job
        if job and job.snapshot()["status"] in ACTIVE:
            with suppress(ValueError):
                job.stop()
            job.worker.join(3)
            if job.worker.is_alive():
                job.deadline("پایشگر محلی بسته شد.")
