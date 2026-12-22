"""Exercise real JSONL framing without spending API tokens."""
import json
from pathlib import Path
import sys
import tempfile
import time
import unittest

if __name__ == "__main__" and "--fixture" in sys.argv:
    def output(**message):
        print(json.dumps(message), flush=True)

    for line in sys.stdin:
        message = json.loads(line)
        method, identifier = message.get("method"), message.get("id")
        if method == "initialize":
            output(id=identifier, result={})
        elif method == "thread/start":
            assert message["params"]["sandbox"] == "read-only"
            assert message["params"]["approvalPolicy"] == "never"
            output(id=identifier, result={"thread":{"id":"test-thread"}})
        elif method == "turn/start":
            assert message["params"]["input"][0]["text"] == "synthetic"
            output(id=identifier, result={"turn":{"id":"test-turn"}})
            output(method="thread/tokenUsage/updated", params={
                "threadId":"test-thread","turnId":"test-turn","tokenUsage":{"total":{"totalTokens":101}},
            })
        elif method == "turn/interrupt":
            assert message["params"] == {"threadId":"test-thread","turnId":"test-turn"}
            output(id=identifier, result={})
            output(method="turn/completed", params={
                "threadId":"test-thread","turn":{"id":"test-turn","status":"interrupted"},
            })
            break
    sys.exit(0)

from manage_codex import ManagedCodex


class ManagedCodexTests(unittest.TestCase):
    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        self.cwd = Path(self.scratch.name)
        self.app = ManagedCodex(self.cwd,[sys.executable,str(Path(__file__).resolve()),"--fixture"])
        self.addCleanup(self.app.close)

    def data(self, **kwargs):
        return {"cwd":str(self.cwd),"prompt":"synthetic","budget":100,**kwargs}

    def wait_for(self, check):
        end = time.monotonic() + 8
        while time.monotonic() < end:
            run = self.app.snapshot()["run"]
            if run and check(run):
                return run
            time.sleep(.025)
        self.fail(str(self.app.snapshot()))

    def test_budget_interrupts_only_owned_turn(self):
        self.app.start(self.data(autoStop=True))
        run = self.wait_for(lambda job: job["status"]=="interrupted")
        self.assertEqual((run["tokens"],run["reason"]),(101,"budget"))
        self.app.job.worker.join(3)

    def test_manual_stop_rejects_wrong_identifier_and_duplicate_start(self):
        self.app.start(self.data(autoStop=False))
        run = self.wait_for(lambda job: job["tokens"]==101)
        with self.assertRaises(ValueError):
            self.app.stop("another-turn")
        with self.assertRaises(ValueError):
            self.app.start(self.data())
        self.app.stop(run["id"])
        stop = self.wait_for(lambda job: job["status"]=="interrupted")
        self.assertEqual(stop["reason"],"user")
        self.app.job.worker.join(3)

    def test_invalid_budget_and_paths(self):
        for rejected in (self.data(autoStop=True,budget=None),self.data(budget=True),self.data(cwd="relative")):
            with self.assertRaises(ValueError):
                self.app.start(rejected)


if __name__ == "__main__":
    unittest.main()
