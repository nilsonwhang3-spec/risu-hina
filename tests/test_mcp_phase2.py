"""Reach diagnostics: HTTP contract and deterministic hairpin failure cases."""
import json
import socket
import urllib.parse

import pytest

from test_http import PYSERVER, Server


@pytest.mark.parametrize("mode", ["default", "opt-out", "migration"])
def test_reach_wire_contract(mode):
    def seed(data):
        (data / "token.txt").write_text("legacy-token", encoding="utf-8")

    server = Server(require_token=False if mode == "opt-out" else None,
                    seed=seed if mode == "migration" else None)
    try:
        assert server.wait_ready(), server.drain()
        assert server.post("/mcp/reach", token=None)[0] == 401
        assert server.post("/mcp/reach", token="wrong")[0] == 401
        status, result = server.post("/mcp/reach")
        assert status == 200
        candidate = f"http://127.0.0.1:{server.port}/mcp"
        assert candidate in result["candidates"]
        assert result["bind"] == {"host": "127.0.0.1", "port": server.port}
        assert isinstance(result["tailscale"]["installed"], bool)
        status, result = server.post("/mcp/reach", {"url": candidate})
        assert status == 200
        assert result["hairpin"] == {"ok": True, "status": 200}
        assert server.token not in json.dumps(result)
        assert server.post("/mcp/reach", {"url": "http://192.168.1.1/mcp"})[0] == 400
        assert server.get("/mcp/probe?nonce=unknown", token=None)[0] == 404
    finally:
        server.stop()


@pytest.fixture
def mcp(monkeypatch, tmp_path):
    monkeypatch.syspath_prepend(str(PYSERVER))
    monkeypatch.setenv("RISUHINA_DATA_DIR", str(tmp_path))
    from app import mcpserver
    monkeypatch.setattr(mcpserver, "_probe_nonces", {})
    return mcpserver


def test_nonce_one_use_expiry_and_capacity(mcp, monkeypatch):
    monkeypatch.setattr(mcp.time, "monotonic", lambda: 100)
    nonce = mcp._new_probe_nonce()
    assert mcp.consume_probe_nonce(nonce)
    assert not mcp.consume_probe_nonce(nonce)
    expired = mcp._new_probe_nonce()
    monkeypatch.setattr(mcp.time, "monotonic", lambda: 116)
    assert not mcp.consume_probe_nonce(expired)
    for _ in range(128):
        mcp._new_probe_nonce()
    with pytest.raises(ValueError):
        mcp._new_probe_nonce()


@pytest.mark.parametrize("reply", ["echo", "redirect", "invalid-json", "timeout", "success"])
def test_hairpin_requires_local_consumption_and_valid_reply(mcp, monkeypatch, reply):
    candidate = "http://127.0.0.1:6020/mcp"

    def get(url, address):
        parsed = urllib.parse.urlsplit(url)
        assert parsed.path == "/mcp/probe"
        assert address == "127.0.0.1"
        nonce = urllib.parse.parse_qs(parsed.query)["nonce"][0]
        if reply == "timeout":
            raise TimeoutError()
        if reply != "echo":
            assert mcp.consume_probe_nonce(nonce)
        return (302 if reply == "redirect" else 200,
                b"not json" if reply == "invalid-json" else json.dumps({"nonce": nonce}).encode())

    monkeypatch.setattr(mcp, "_probe_get", get)
    assert mcp._hairpin(candidate, [candidate], {})["ok"] == (reply == "success")
    assert not mcp._probe_nonces


@pytest.mark.parametrize("addresses", [["127.0.0.1"], ["192.168.1.1"], ["169.254.169.254"],
                                         ["::1"], ["8.8.8.8", "10.0.0.1"], []])
def test_hairpin_rejects_nonpublic_dns(mcp, monkeypatch, addresses):
    candidate = "https://device.example.ts.net/mcp"
    monkeypatch.setattr(mcp.socket, "getaddrinfo", lambda *a, **kw: [
        (socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 443)) for ip in addresses])
    monkeypatch.setattr(mcp, "_probe_get", lambda *a: pytest.fail("must not connect"))
    with pytest.raises(ValueError):
        mcp._hairpin(candidate, [candidate], {})
    assert not mcp._probe_nonces


def test_reach_candidates_and_own_tailscale_ip(mcp, monkeypatch):
    ts = {"installed": True, "running": True, "dnsName": "device.example.ts.net", "ip": "100.64.1.2"}
    monkeypatch.setattr(mcp, "_tailscale_summary", lambda: ts)
    monkeypatch.setattr(mcp.config, "PORT", 6020)
    monkeypatch.setattr(mcp.config, "HOST", "127.0.0.1")
    assert mcp.reach()["candidates"] == ["http://127.0.0.1:6020/mcp", "https://device.example.ts.net/mcp"]
    monkeypatch.setattr(mcp.config, "HOST", "0.0.0.0")
    candidate = "http://100.64.1.2:6020/mcp"
    assert candidate in mcp.reach()["candidates"]
    seen = []
    monkeypatch.setattr(mcp, "_probe_get", lambda url, address: (seen.append(address) or 503, b""))
    assert not mcp.reach(candidate)["hairpin"]["ok"]
    assert seen == [ts["ip"]]
    with pytest.raises(ValueError):
        mcp.reach("http://100.64.1.3:6020/mcp")
