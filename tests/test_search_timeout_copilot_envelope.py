"""Two field reports, no network.

1. GitHub Copilot's Gemini answers a non-streamed chat request without
   `object`; pydantic-ai refused it, so every context summary failed and the
   run stopped with ContextCapacityError (2026-11-25, gemini-4-carbon).
2. Native web search: the remembered shape ran past 60s on the agent's real
   question and the search fell through to the other shapes for minutes;
   the card's short test query had worked (2026-12, OpenRouter Gemini).
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from unittest.mock import patch

sys.stdout.reconfigure(encoding="utf-8")  # the log prints Korean and em dashes
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pyserver"))
from openai._models import construct_type  # noqa: E402
from openai.types.chat import ChatCompletion  # noqa: E402
from pydantic_ai.models.openai import OpenAIChatModel  # noqa: E402
from pydantic_ai.providers.openai import OpenAIProvider  # noqa: E402

from app import agent, websearch as W  # noqa: E402

# --- 1. Copilot envelope -------------------------------------------------------
# The model's own validation hook (the class behind it moved in pydantic-ai 2.7x).
_validate = OpenAIChatModel("m", provider=OpenAIProvider(api_key="x"))._validate_completion
raw = {"choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": "요약"}}],
       "created": 1, "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}}
out = construct_type(type_=ChatCompletion, value=raw)
try:
    _validate(out)
    raise AssertionError("the bare response should not validate")
except Exception as e:  # noqa: BLE001
    assert "ValidationError" in type(e).__name__, e
agent._fill_completion(out, "gemini-4-carbon")
v = _validate(out)
assert v.object == "chat.completion" and v.model == "gemini-4-carbon"
full = construct_type(type_=ChatCompletion, value={**raw, "id": "x", "model": "m", "object": "chat.completion"})
agent._fill_completion(full, "other")
assert (full.id, full.model) == ("x", "m")
agent._fill_completion("not a completion", "m")   # streams and strings pass through
print("ok copilot envelope")

# --- 2. native search timeout ----------------------------------------------------
calls: list[tuple[str, int]] = []


def shapes(_a):
    async def slow(q):
        calls.append(("openrouter", W._timeout()))
        await asyncio.sleep(10)
        return "never"

    async def other(q):
        calls.append(("responses", W._timeout()))
        return "wrong shape"
    return [("responses", other), ("openrouter", slow)]


async def main():
    with patch.object(W, "_runtime_agent", lambda a: a), patch.object(W, "_agent_cfg", lambda: {}), \
         patch.object(W, "_shape_candidates", shapes), \
         patch.object(W, "_cfg", lambda: {"nativeShape": "openrouter"}), \
         patch.object(W, "USE_TIMEOUT", 0.2), patch.object(W, "mode", lambda: "native"), \
         patch.object(W, "ready", lambda: True):
        text = await W.run("질문")
    assert calls == [("openrouter", 0.2)], calls          # no fall-through, long limit applied
    assert "초 안에 끝나지 않았습니다" in text and "OpenRouter" in text, text
    assert W._timeout() == W.NATIVE_TIMEOUT               # limit restored
asyncio.run(main())
print("ok native search timeout")
