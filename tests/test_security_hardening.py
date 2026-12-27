"""Regression checks for private storage, transport and diagnostics."""
import os
from pathlib import Path
import stat
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pyserver"))
from app import config, log


@pytest.mark.parametrize("name", [".env", ".env.local", "local.env", "NAI_KEY.env",
                                  "pyserver/app/.env", "pyserver/app/.env.production"])
def test_gitignore_secrets(name):
    result = subprocess.run(["git", "check-ignore", "--no-index", name], cwd=ROOT,
                            capture_output=True, text=True)
    assert result.returncode == 0


def test_gitignore_keeps_example():
    result = subprocess.run(["git", "check-ignore", "--no-index", ".env.example"], cwd=ROOT,
                            capture_output=True, text=True)
    assert result.returncode == 1


@pytest.mark.parametrize("text,secret", [
    ("Authorization: Bearer bearer-value", "bearer-value"),
    ("hmcp_private-token", "hmcp_private-token"),
    ("sk-proj-private-key", "sk-proj-private-key"),
    ("AIzaPrivateKey", "AIzaPrivateKey"),
    ("https://example.test/?key=query-secret&x=1", "query-secret"),
    ('{"apiKey": "json secret with spaces"}', "json secret with spaces"),
    ("refresh_token=refresh-secret", "refresh-secret"),
    ("https://user:password@example.test", "user:password"),
])
def test_redact_secrets(text, secret):
    redacted = log.redact_secrets(text)
    assert secret not in redacted
    assert "[REDACTED]" in redacted


def test_final_log_output_is_redacted(monkeypatch, capsys):
    written = []
    monkeypatch.setattr(log, "_sink", written.append)
    log.info("credential=%s", "hmcp_log-secret")
    assert "hmcp_log-secret" not in capsys.readouterr().out
    assert "hmcp_log-secret" not in written[-1]
    assert "hmcp_log-secret" not in log.recent(1)[0]


@pytest.mark.parametrize("url,flag,env_value,expected", [
    ("http://example.test/mcp", False, "", 1),
    ("http://example.test/mcp", True, "", 0),
    ("http://example.test/mcp", False, "1", 0),
    ("http://example.test/mcp", False, "0", 1),
    ("http://localhost.evil.test/mcp", False, "", 1),
    ("http://127.0.0.1/mcp", False, "", 0),
    ("http://localhost/mcp", False, "", 0),
    ("http://[::1]/mcp", False, "", 0),
    ("https://example.test/mcp", False, "", 0),
])
def test_stdio_transport_policy(url, flag, env_value, expected):
    env = dict(os.environ, RISUHINA_MCP_TOKEN="test-token",
               RISUHINA_MCP_ALLOW_INSECURE_HTTP=env_value)
    env.pop("RISUHINA_MCP_TOKEN_FILE", None)
    command = [sys.executable, "-m", "app.mcp_stdio", "--url", url]
    if flag:
        command.append("--allow-insecure-http")
    # Empty stdin exercises startup validation without sending network requests.
    result = subprocess.run(command, input="", capture_output=True, text=True,
                            cwd=ROOT / "pyserver", env=env, timeout=15)
    assert result.returncode == expected, result.stderr
    if expected:
        assert "Remote plain HTTP is disabled" in result.stderr


def test_atomic_secret_write(tmp_path, monkeypatch):
    target = tmp_path / "private" / "token.txt"
    config.write_secret_file(target, "old")
    replace = os.replace
    observed = []

    def inspect_replace(source, destination):
        assert Path(destination) == target
        assert target.read_text() == "old"
        assert Path(source).parent == target.parent
        assert Path(source).read_text(encoding="utf-8") == "new secret"
        if os.name != "nt":
            assert stat.S_IMODE(Path(source).stat().st_mode) == 0o600
        observed.append(source)
        replace(source, destination)

    monkeypatch.setattr(config.os, "replace", inspect_replace)
    config.write_secret_file(target, "new secret")
    assert observed
    assert target.read_text(encoding="utf-8") == "new secret"
    assert list(target.parent.iterdir()) == [target]
    if os.name != "nt":
        assert stat.S_IMODE(target.stat().st_mode) == 0o600
        assert stat.S_IMODE(target.parent.stat().st_mode) == 0o700


def test_atomic_secret_failure_preserves_original(tmp_path, monkeypatch):
    target = tmp_path / "token.txt"
    config.write_secret_file(target, "old")

    def fail_replace(*args):
        raise OSError("simulated replace failure")

    monkeypatch.setattr(config.os, "replace", fail_replace)
    with pytest.raises(OSError):
        config.write_secret_file(target, "new")
    assert target.read_text() == "old"
    assert list(tmp_path.iterdir()) == [target]


@pytest.mark.parametrize("url,host", [
    ("https://user:secret@example.test:8443/v1?key=private", "example.test"),
    ("http://[::1]:6020/v1", "::1"),
    ("https://EXAMPLE.test/v1", "example.test"),
    ("", ""),
])
def test_diag_host(url, host, monkeypatch):
    from app import main
    monkeypatch.setattr(config, "section", lambda name: {"baseUrl": url})
    monkeypatch.setattr(main.db, "one", lambda *args: {"n": 0})
    monkeypatch.setattr(main, "agent_ready", lambda: False)
    monkeypatch.setattr(main.websearch, "configured", lambda: False)
    monkeypatch.setattr(main.vision, "ready", lambda: False)
    monkeypatch.setattr(main.assets, "summary_for_diag", lambda: {})
    monkeypatch.setattr(main, "_space_diag", lambda **kwargs: {})
    assert main.h_diag({})["agent"]["baseUrlHost"] == host


def test_500_response_is_short_redacted_and_correlated(monkeypatch):
    from app import main
    from fastapi.testclient import TestClient

    def fail(arg):
        raise RuntimeError("Bearer private-bearer key=private-key\n" + "details " * 100)

    written = []
    monkeypatch.setitem(main.ROUTES, "GET /security-test", fail)
    monkeypatch.setattr(main, "_authorized", lambda request: (True, "testclient"))
    monkeypatch.setattr(main.db, "REFUSED", "")
    monkeypatch.setattr(log, "_sink", written.append)
    # No lifespan: do not start the database or background tasks.
    client = TestClient(main.app)
    try:
        response = client.get("/security-test")
    finally:
        client.close()
    assert response.status_code == 500
    payload = response.json()
    assert len(payload["error"]) <= 200
    assert len(payload["errorId"]) == 32
    assert any(payload["errorId"] in line for line in written)
    assert "private-bearer" not in response.text + "".join(written)
    assert "private-key" not in response.text + "".join(written)


@pytest.mark.skipif(os.name != "nt", reason="Windows ACL fallback")
def test_windows_acl_failure_warns_and_continues(tmp_path, monkeypatch):
    warnings = []

    def unavailable(*args, **kwargs):
        raise FileNotFoundError("icacls unavailable")

    monkeypatch.setattr(config.subprocess, "run", unavailable)
    monkeypatch.setattr(log, "warn", lambda *args: warnings.append(args))
    config.write_secret_file(tmp_path / "token.txt", "private")
    assert (tmp_path / "token.txt").read_text() == "private"
    assert warnings
