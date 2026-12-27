"""Line-delimited MCP stdio bridge to the local Streamable HTTP endpoint.

Run from pyserver with ``python -m app.mcp_stdio``. A token file takes
precedence over the selected token environment variable. Relative file paths
are resolved from the working directory; use an absolute path in Desktop.
Only httpx and the standard library are required; importing the server is not.
"""
from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
import sys
from typing import Iterator

import httpx


def emit(message: object) -> None:
    print(json.dumps(message, ensure_ascii=False, separators=(",", ":")), flush=True)


def log(message: str) -> None:
    print(f"mcp_stdio: {message}", file=sys.stderr, flush=True)


def sse_payloads(lines: Iterator[str]) -> Iterator[str]:
    """Dispatch data at blank lines, joining multiline data per SSE rules."""
    data: list[str] = []
    for line in lines:
        if not line:
            if data:
                yield "\n".join(data)
                data.clear()
            continue
        field, sep, value = line.partition(":")
        if field == "data":
            data.append(value[1:] if sep and value.startswith(" ") else value)
    # Also tolerate servers that close immediately after their last data line.
    if data:
        yield "\n".join(data)


class Bridge:
    def __init__(self, client: httpx.Client, url: str, token: str) -> None:
        self.client = client
        self.url = url
        self.headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }

    def forward(self, request: dict) -> None:
        try:
            with self.client.stream("POST", self.url, headers=self.headers,
                                    json=request) as response:
                response.raise_for_status()
                session = response.headers.get("Mcp-Session-Id")
                if session:
                    self.headers["Mcp-Session-Id"] = session
                if response.status_code == 202:
                    return
                content_type = response.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
                if content_type == "application/json":
                    response.read()
                    self.deliver(response.json(), request)
                elif content_type == "text/event-stream":
                    response.encoding = "utf-8"
                    for payload in sse_payloads(response.iter_lines()):
                        self.deliver(json.loads(payload), request)
                else:
                    raise ValueError("Unsupported HTTP response Content-Type")
        except httpx.HTTPStatusError as exc:
            self.fail(request, f"HTTP {exc.response.status_code} from MCP endpoint")
        except httpx.RequestError as exc:
            # Do not echo server bodies, URLs or exception details containing credentials.
            self.fail(request, f"MCP network error ({type(exc).__name__})")
        except (ValueError, UnicodeError):
            self.fail(request, "Invalid MCP response or request encoding")

    def deliver(self, message: object, request: dict) -> None:
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            raise ValueError("Expected a JSON-RPC 2.0 object")
        if request.get("method") == "initialize" and message.get("id") == request.get("id"):
            result = message.get("result")
            if isinstance(result, dict) and isinstance(result.get("protocolVersion"), str):
                self.headers["MCP-Protocol-Version"] = result["protocolVersion"]
        emit(message)

    def fail(self, request: dict, message: str) -> None:
        log(message)
        if "id" in request:
            emit({"jsonrpc": "2.0", "id": request["id"],
                  "error": {"code": -32000, "message": message}})

    def close(self) -> None:
        if "Mcp-Session-Id" in self.headers:
            try:
                with self.client.stream("DELETE", self.url, headers=self.headers,
                                        timeout=5.0) as response:
                    response.raise_for_status()
            except (httpx.HTTPError, ValueError):
                log("MCP session cleanup failed")


def positive_timeout(value: str) -> float:
    seconds = float(value)
    if not math.isfinite(seconds) or seconds <= 0:
        raise argparse.ArgumentTypeError("timeout must be a finite positive number")
    return seconds


def main(argv: list[str] | None = None) -> int:
    # Windows pipes otherwise inherit the locale encoding, not MCP's UTF-8.
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=os.environ.get("RISUHINA_MCP_URL", "http://127.0.0.1:6020/mcp"))
    parser.add_argument("--token-env", default="RISUHINA_MCP_TOKEN")
    parser.add_argument("--token-file", default=os.environ.get("RISUHINA_MCP_TOKEN_FILE"))
    parser.add_argument("--timeout", type=positive_timeout, default=60.0)
    parser.add_argument("--allow-insecure-http", action="store_true",
                        default=os.environ.get("RISUHINA_MCP_ALLOW_INSECURE_HTTP") == "1")
    args = parser.parse_args(argv)
    try:
        token = (Path(args.token_file).read_text(encoding="utf-8-sig")
                 if args.token_file else os.environ.get(args.token_env, "")).strip()
    except (OSError, UnicodeError):
        log("Cannot read MCP token file")
        return 1
    if not token or any(ord(char) < 33 or ord(char) > 126 for char in token):
        log("Missing or invalid MCP token; set --token-file or the selected token environment variable")
        return 1
    try:
        url = httpx.URL(args.url)
        if url.scheme not in ("http", "https") or not url.host or url.username or url.password:
            raise ValueError("Invalid URL")
    except (httpx.InvalidURL, ValueError):
        log("MCP URL must be an HTTP(S) URL without embedded credentials")
        return 1
    # A local bridge should not inherit unrelated HTTP proxy settings.
    if (url.scheme == "http" and url.host.lower() not in {"127.0.0.1", "localhost", "::1"}
            and not args.allow_insecure_http):
        log("Remote plain HTTP is disabled; use HTTPS or explicitly set --allow-insecure-http")
        return 1
    with httpx.Client(timeout=args.timeout, trust_env=False) as client:
        bridge = Bridge(client, args.url, token)
        try:
            for line in sys.stdin:
                if not line.strip():
                    continue
                try:
                    request = json.loads(line)
                except ValueError:
                    log("Invalid JSON on stdin")
                    emit({"jsonrpc": "2.0", "id": None,
                          "error": {"code": -32700, "message": "Parse error"}})
                    continue
                if not isinstance(request, dict) or request.get("jsonrpc") != "2.0" or not isinstance(request.get("method"), str):
                    emit({"jsonrpc": "2.0", "id": request.get("id") if isinstance(request, dict) else None,
                          "error": {"code": -32600, "message": "Invalid Request"}})
                    continue
                bridge.forward(request)
        finally:
            bridge.close()
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (KeyboardInterrupt, BrokenPipeError):
        raise SystemExit(0)
