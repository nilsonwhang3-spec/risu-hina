"""Gemini helper web search picks its Google surface from the chosen key (§1-139, no network).

The report: with an OpenRouter or a Vertex key picked in the helper's key list,
every search came back 400 API_KEY_INVALID - the helper sent any key to AI Studio.
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from unittest.mock import patch

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pyserver"))
from app import keys, websearch as W  # noqa: E402

ROWS = {
    "or": {"id": "or", "name": "OpenRouter", "provider": "openrouter", "baseUrl": "https://openrouter.ai/api/v1", "apiKey": "sk-or-x"},
    "vx": {"id": "vx", "name": "Vertex", "provider": "vertex",
           "baseUrl": "https://aiplatform.googleapis.com/v1/projects/p-1/locations/global/endpoints/openapi", "apiKey": '{"type":"service_account"}'},
    "gg": {"id": "gg", "name": "AI Studio", "provider": "google",
           "baseUrl": "https://generativelanguage.googleapis.com/v1beta/openai", "apiKey": "AIza-1"},
    "bare": {"id": "bare", "name": "그냥 키", "provider": "", "baseUrl": "", "apiKey": "AIza-2"},
}
assert [W.gemini_key_kind(ROWS[k]) for k in ("or", "vx", "gg", "bare")] == ["", "vertex", "aistudio", "aistudio"]
assert W.gemini_key_kind(None) == ""

sent: list[tuple[str, dict]] = []


class Resp:
    status_code = 200
    text = ""

    def json(self):
        return {"candidates": [{"content": {"parts": [{"text": "답"}]}}]}


class Client:
    def __init__(self, *a, **k): pass
    async def __aenter__(self): return self
    async def __aexit__(self, *a): return False
    async def post(self, url, headers=None, json=None):
        sent.append((url, headers or {}))
        return Resp()


def search(ref: str, typed: str = "") -> str:
    cfg = {"mode": "gemini", "geminiKeyRef": ref, "geminiApiKey": typed, "geminiModel": "gemini-4-neon"}
    with patch.object(W, "_cfg", lambda: cfg), patch.object(keys, "get", lambda i: ROWS.get(i)), \
         patch.object(keys, "runtime", lambda base, key: (base, "ya29.token")), \
         patch.object(W.httpx, "AsyncClient", Client):
        return asyncio.run(W.run("질문"))


assert search("vx") == "답"
url, headers = sent.pop()
assert url == ("https://aiplatform.googleapis.com/v1/projects/p-1/locations/global/publishers/google/models/"
               "gemini-4-neon:generateContent"), url
assert headers.get("Authorization") == "Bearer ya29.token" and "x-goog-api-key" not in headers

assert search("gg") == "답"
url, headers = sent.pop()
assert url.startswith("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon") and headers["x-goog-api-key"] == "AIza-1"

assert search("", typed="AIza-typed") == "답" and sent.pop()[1]["x-goog-api-key"] == "AIza-typed"

text = search("or")
assert not sent, "an OpenRouter key must never reach Google"
assert "AI Studio·Vertex 키가 아닙니다" in text and "메인 에이전트 내장 검색툴" in text, text

with patch.object(keys, "list_all", lambda: [{"id": k} for k in ROWS]), patch.object(keys, "get", lambda i: ROWS.get(i)):
    assert W._gemini_key_kinds() == {"vx": "vertex", "gg": "aistudio", "bare": "aistudio"}
print("ok gemini helper keys")
