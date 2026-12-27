"""Auth migration wire behavior, using isolated server processes."""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from test_http import Server, PYSERVER


class AuthMigrationTests(unittest.TestCase):
    def server(self, **kwargs):
        server = Server(**kwargs)
        self.addCleanup(server.stop)
        self.assertTrue(server.wait_ready(), server.drain())
        return server

    @staticmethod
    def legacy(data):
        (data / "token.txt").write_text("legacy-token", encoding="utf-8")

    def test_default_and_explicit_opt_out(self):
        for setting, expected in ((None, 401), (True, 401), (False, 200)):
            with self.subTest(setting=setting):
                s = self.server(require_token=setting)
                self.assertEqual(s.get("/config", token=None)[0], expected)
                self.assertEqual(s.get("/config")[0], 200)
                self.assertEqual(s.get("/health", token=None)[1]["auth"], {"claimable": False})
                self.assertFalse((s.data / "auth_migration.json").exists())

    def test_grace_proxy_headers_and_one_time_claim(self):
        s = self.server(seed=self.legacy)
        state = json.loads((s.data / "auth_migration.json").read_text())
        self.assertFalse(state["claimed"])
        self.assertAlmostEqual(state["openUntil"] - time.time(), 14 * 86400, delta=30)
        self.assertEqual(s.get("/config", token=None)[0], 200)
        self.assertTrue(s.get("/health", token=None)[1]["auth"]["claimable"])
        for header in ("X-Forwarded-For", "Forwarded", "Tailscale-User-Login",
                       "Cf-Connecting-Ip", "X-Real-IP", "Via", "X-Forwarded-Proto"):
            with self.subTest(header=header):
                headers = {header: "127.0.0.1"}
                self.assertEqual(s._req("GET", "/config", token=None, extra_headers=headers)[0], 401)
                self.assertFalse(s._req("GET", "/health?_direct_loopback=true", token=None,
                                       extra_headers=headers)[1]["auth"]["claimable"])
                self.assertEqual(s._req("POST", "/auth/claim", {"_direct_loopback": True},
                                        token=None, extra_headers=headers)[0], 403)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: s.post("/auth/claim", token=None), range(2)))
        self.assertEqual(sorted(status for status, _ in results), [200, 404])
        self.assertEqual(next(body for status, body in results if status == 200), {"token": s.token})
        self.assertTrue(json.loads((s.data / "auth_migration.json").read_text())["claimed"])
        self.assertEqual(s.get("/config", token=None)[0], 401)
        self.assertEqual(s.get("/config")[0], 200)
        self.assertFalse(s.get("/health", token=None)[1]["auth"]["claimable"])
        self.assertEqual(s.post("/auth/claim", token=None)[0], 404)
        self.assertEqual(s.post("/auth/claim", token=None)[0], 429)

    def test_invalid_expired_and_claimed_grace(self):
        for state in ("broken", "[]", json.dumps({"openUntil": time.time() - 1, "claimed": False}),
                      json.dumps({"openUntil": time.time() + 10000, "claimed": True}),
                      '{"openUntil": Infinity, "claimed": false}'):
            def seed(data):
                self.legacy(data)
                (data / "auth_migration.json").write_text(state, encoding="utf-8")
            with self.subTest(state=state):
                s = self.server(seed=seed)
                self.assertEqual(s.get("/config", token=None)[0], 401)
                self.assertFalse(s.get("/health", token=None)[1]["auth"]["claimable"])
                self.assertEqual(s.post("/auth/claim", token=None)[0], 404)

    def test_fresh_restart_and_nonloopback(self):
        # ASGI permits deterministic remote-peer tests without exposing a port.
        code = '''
import asyncio, json
from app import config
config.ensure_token()
assert not config.REQUIRE_TOKEN_EXPLICIT
assert config.REQUIRE_TOKEN
assert not config.AUTH_MIGRATION_PATH.exists()
config.TOKEN = ""
config.ensure_token()
assert not config.AUTH_MIGRATION_PATH.exists()
config.AUTH_MIGRATION_PATH.write_text(json.dumps({"openUntil": 9999999999, "claimed": False}))
from app.main import app
import httpx
async def test():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=("192.0.2.1", 1234)), base_url="http://test") as client:
        assert (await client.get("/config")).status_code == 401
        response = await client.post("/auth/claim", json={"_direct_loopback": True, "_addr": "127.0.0.1"})
        assert response.status_code == 403, response.text
        # Health's schema-refused branch avoids unrelated DB bootstrap.
        from app import db
        db.REFUSED = "test"
        response = await client.get("/health?_addr=127.0.0.1&_direct_loopback=true")
        assert response.json()["auth"] == {"claimable": False}, response.text
asyncio.run(test())
'''
        with tempfile.TemporaryDirectory() as data:
            env = {**os.environ, "RISUHINA_DATA_DIR": data, "PYTHONIOENCODING": "utf-8"}
            env.pop("RISUHINA_TOKEN", None)
            env.pop("RISUHINA_REQUIRE_TOKEN", None)
            result = subprocess.run([sys.executable, "-c", code], cwd=PYSERVER, env=env,
                                    capture_output=True, text=True, encoding="utf-8", timeout=60)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
