"""Exercise the real stdio entrypoint against a local HTTP/SSE server."""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import queue
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import zipfile

import pytest


ROOT = Path(__file__).resolve().parents[1]
SERVER = ROOT / "pyserver"
PYTHON = SERVER / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
if not PYTHON.exists():
    PYTHON = Path(sys.executable)
TOKEN = "stdio-test-secret"


def rpc(method, id=1):
    return {"jsonrpc": "2.0", "id": id, "method": method}


@pytest.fixture
def endpoint():
    requests = []
    deleted = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def respond(self, status, body=b"", content_type="application/json", headers=None):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            for name, value in (headers or {}).items():
                self.send_header(name, value)
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append((request, dict(self.headers)))
            method = request["method"]
            response = {"jsonrpc": "2.0", "id": request.get("id"), "result": {}}
            if method == "initialize":
                response["result"] = {"protocolVersion": "2025-03-26", "capabilities": {}}
                self.respond(200, json.dumps(response).encode(), headers={"Mcp-Session-Id": "session-one"})
            elif method == "notifications/initialized":
                self.respond(202)
            elif method == "tools/list":
                # Comments, ignored fields, CRLF and multiline JSON data.
                payload = (': keepalive\r\nevent: message\r\nid: event-one\r\n'
                           'data: {"jsonrpc":"2.0","method":"notifications/message",\r\n'
                           'data: "params":{"data":"알림"}}\r\n\r\n'
                           'event: message\r\ndata: {"jsonrpc":"2.0",\r\n'
                           f'data: "id":{json.dumps(request["id"])},"result":{{"tools":[]}}}}\r\n\r\n')
                self.respond(200, payload.encode("utf-8"), "text/event-stream; charset=utf-8",
                             {"Mcp-Session-Id": "session-two"})
            elif method == "tools/call":
                response["result"] = {"content": [{"type": "text", "text": "성공 🐱"}]}
                self.respond(200, json.dumps(response).encode())
            elif method in ("unauthorized", "limited", "server_error"):
                self.respond({"unauthorized": 401, "limited": 429, "server_error": 500}[method],
                             TOKEN.encode())
            elif method == "disconnect":
                self.connection.shutdown(socket.SHUT_RDWR)
                self.connection.close()
            elif method == "slow":
                time.sleep(0.3)
                self.respond(200, json.dumps(response).encode())
            elif method == "bad_json":
                self.respond(200, b"not json")
            elif method == "bad_sse":
                self.respond(200, b"data: not json\n\n", "text/event-stream")
            elif method == "wrong_type":
                self.respond(200, b"<html>oops</html>", "text/html")

        def do_DELETE(self):
            requests.append(("DELETE", dict(self.headers)))
            deleted.set()
            self.respond(204)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/mcp", requests, deleted
    finally:
        server.shutdown()
        server.server_close()
        worker.join(timeout=5)


def environment(**extra):
    env = {key: value for key, value in os.environ.items() if not key.startswith("RISUHINA_MCP_")}
    env["RISUHINA_MCP_TOKEN"] = TOKEN
    env.update(extra)
    return env


def run_bridge(messages, args=(), env=None, cwd=SERVER):
    result = subprocess.run(
        [str(PYTHON), "-m", "app.mcp_stdio", *args], cwd=cwd,
        env=environment() if env is None else env,
        input="".join(json.dumps(item, ensure_ascii=False) + "\n" for item in messages),
        encoding="utf-8", capture_output=True, timeout=15,
    )
    return result, [json.loads(line) for line in result.stdout.splitlines()]


def test_interactive_session(endpoint):
    url, requests, deleted = endpoint
    process = subprocess.Popen(
        [str(PYTHON), "-m", "app.mcp_stdio", "--url", url], cwd=SERVER,
        env=environment(), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, encoding="utf-8",
    )
    output = queue.Queue()

    def read_stdout():
        for line in process.stdout:
            output.put(line)

    reader = threading.Thread(target=read_stdout, daemon=True)
    reader.start()

    def send(message):
        process.stdin.write(json.dumps(message) + "\n")
        process.stdin.flush()

    def receive():
        return json.loads(output.get(timeout=5))

    try:
        send(rpc("initialize"))
        assert receive()["result"]["protocolVersion"] == "2025-03-26"
        send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        send(rpc("tools/list", "list"))
        assert receive()["params"]["data"] == "알림"
        assert receive() == {"jsonrpc": "2.0", "id": "list", "result": {"tools": []}}
        send(rpc("tools/call", 0))
        assert receive() == {"jsonrpc": "2.0", "id": 0,
                             "result": {"content": [{"type": "text", "text": "성공 🐱"}]}}
        send(rpc("unauthorized", None))
        error = receive()
        assert error["id"] is None and error["error"]["code"] == -32000
        assert "401" in error["error"]["message"]
        process.stdin.close()
        assert process.wait(timeout=5) == 0
        reader.join(timeout=5)
        assert output.empty()
        assert deleted.wait(1)
        assert [req[0] if isinstance(req[0], str) else req[0]["method"] for req in requests] == [
            "initialize", "notifications/initialized", "tools/list", "tools/call", "unauthorized", "DELETE"]
        assert "Mcp-Session-Id" not in requests[0][1]
        for index, (_, headers) in enumerate(requests):
            assert headers["Authorization"] == f"Bearer {TOKEN}"
            assert headers["Content-Type"] == "application/json"
            assert headers["Accept"] == "application/json, text/event-stream"
            if index:
                assert headers["Mcp-Session-Id"] == ("session-one" if index < 3 else "session-two")
                assert headers["MCP-Protocol-Version"] == "2025-03-26"
        stderr = process.stderr.read()
        assert "401" in stderr and TOKEN not in stderr
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)
        for stream in (process.stdin, process.stdout, process.stderr):
            stream.close()


@pytest.mark.parametrize("method,detail", [
    ("limited", "429"), ("server_error", "500"), ("disconnect", "network"),
    ("slow", "ReadTimeout"), ("bad_json", "Invalid"), ("bad_sse", "Invalid"), ("wrong_type", "Invalid"),
])
def test_errors_and_recovery(endpoint, method, detail):
    url, requests, deleted = endpoint
    result, output = run_bridge([
        rpc(method, "failed"), {"jsonrpc": "2.0", "method": method}, rpc("tools/call", "next"),
    ], ["--url", url, "--timeout", "0.1"])
    assert result.returncode == 0, result.stderr
    assert len(output) == 2  # Failed notifications never produce a response.
    assert output[0]["id"] == "failed"
    assert output[0]["error"]["code"] == -32000
    assert detail in output[0]["error"]["message"]
    assert output[1]["id"] == "next" and "result" in output[1]
    assert TOKEN not in result.stderr + result.stdout
    assert not deleted.is_set()


@pytest.mark.parametrize("source", ["default_env", "custom_env", "file_arg", "file_env"])
def test_configuration(endpoint, tmp_path, source):
    url, requests, _ = endpoint
    env = environment(RISUHINA_MCP_URL=url)
    args = []
    if source == "custom_env":
        env["CUSTOM_TOKEN"] = TOKEN
        env["RISUHINA_MCP_TOKEN"] = "wrong"
        args = ["--token-env", "CUSTOM_TOKEN"]
    elif source.startswith("file"):
        token_file = tmp_path / "token with spaces.txt"
        token_file.write_text("\ufeff" + TOKEN + "\n", encoding="utf-8")
        env["RISUHINA_MCP_TOKEN"] = "wrong"
        if source == "file_arg":
            env["RISUHINA_MCP_TOKEN_FILE"] = "missing-default-file"
            args = ["--token-file", str(token_file)]
        else:
            env["RISUHINA_MCP_TOKEN_FILE"] = str(token_file)
    result, output = run_bridge([rpc("tools/call")], args, env)
    assert result.returncode == 0, result.stderr
    assert output[0]["id"] == 1
    assert requests[0][1]["Authorization"] == f"Bearer {TOKEN}"


def test_url_override(endpoint):
    url, _, _ = endpoint
    result, output = run_bridge([rpc("tools/call")], ["--url", url],
                                environment(RISUHINA_MCP_URL="http://127.0.0.1:1/mcp"))
    assert result.returncode == 0 and "result" in output[0]


@pytest.mark.parametrize("args,env", [
    ([], {"RISUHINA_MCP_TOKEN": ""}),
    (["--token-file", "missing-token-file"], {}),
    (["--timeout", "nan"], {}),
    (["--timeout", "0"], {}),
    (["--url", "file:///tmp/mcp"], {}),
])
def test_configuration_errors(args, env):
    result, output = run_bridge([], args, environment(**env))
    assert result.returncode != 0 and not output and result.stderr


@pytest.mark.parametrize("target", ["win", "linux"])
def test_bundle_contains_runnable_module(tmp_path, monkeypatch, target):
    spec = importlib.util.spec_from_file_location("stdio_test_bundle", ROOT / "tools" / "bundle.py")
    bundle = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bundle)
    stage = tmp_path / "stage"
    (stage / "pyserver").mkdir(parents=True)
    dummy_plugin = tmp_path / "dummy.js"
    dummy_plugin.write_text("// fixture", encoding="utf-8")
    bundle.stage_app(stage, dummy_plugin)
    monkeypatch.setattr(bundle, "OUT", tmp_path)
    monkeypatch.setattr(bundle, "version", lambda: "test")
    archive = bundle.pack(target, stage)
    with zipfile.ZipFile(archive) as zipped:
        name = "risu-hina/pyserver/app/mcp_stdio.py"
        assert zipped.read(name) == (SERVER / "app" / "mcp_stdio.py").read_bytes()
        zipped.extractall(tmp_path / "unpacked")
    # Run the archived app from its deployment working directory. Runtime
    # binaries are platform-specific; this check uses the current interpreter.
    result, output = run_bridge([], cwd=tmp_path / "unpacked" / "risu-hina" / "pyserver")
    assert result.returncode == 0 and not output and not result.stderr
    if target == "win":
        assert ".." in bundle.PTH.splitlines()  # Embedded Python imports sibling app/.
