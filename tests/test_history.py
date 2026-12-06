"""session.neutralise_thinking: a Responses model must not be handed reasoning
ids another provider minted (400 "Invalid 'input[N].id': 'reasoning'")."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pyserver"))

from pydantic_ai.messages import (  # noqa: E402
    ModelRequest, ModelResponse, RetryPromptPart, TextPart, ThinkingPart, ToolCallPart, ToolReturnPart,
    UserPromptPart,
)

from app.session import drop_empty_replies, drop_foreign_signatures, neutralise_thinking  # noqa: E402

fails = 0


def check(label: str, ok: bool, detail: str = "") -> None:
    global fails
    print(("  ok   " if ok else "  FAIL ") + label + (f" - {detail}" if detail and not ok else ""))
    if not ok:
        fails += 1


class FakeResponses:
    system = "openai"


FakeResponses.__name__ = "OpenAIResponsesModel"


class FakeChat:
    system = "openai"


FakeChat.__name__ = "OpenAIChatModel"


history = [
    ModelRequest(parts=[UserPromptPart(content="hi")]),
    ModelResponse(parts=[
        # From a chat-completions gateway: id named after the field.
        ThinkingPart(content="thought", id="reasoning", provider_name="openai"),
        TextPart(content="a"),
    ]),
    ModelResponse(parts=[
        # The Responses API's own, replayable.
        ThinkingPart(content="", id="rs_abc", signature="enc", provider_name="openai"),
        TextPart(content="b"),
    ]),
    ModelResponse(parts=[
        # Another provider's Responses-shaped id: still not ours.
        ThinkingPart(content="x", id="rs_other", provider_name="vercel"),
        TextPart(content="c"),
    ]),
]

out = neutralise_thinking(history, FakeResponses())
th = [p for m in out if isinstance(m, ModelResponse) for p in m.parts if isinstance(p, ThinkingPart)]
check("three thinking parts survive as text", len(th) == 3 and th[0].content == "thought")
check("the chat-completions id is dropped", th[0].id is None)
check("our own rs_ item keeps id and signature", th[1].id == "rs_abc" and th[1].signature == "enc")
check("a foreign rs_ id is dropped", th[2].id is None)
check("requests untouched", isinstance(out[0], ModelRequest) and out[0] is history[0])
check("untouched responses are the same objects", out[2] is history[2])
check("the input is not mutated", history[1].parts[0].id == "reasoning")

same = neutralise_thinking(history, FakeChat())
check("chat models get the history as is", same is history)

print("\ntest_empty_replies_are_dropped (§1-122)")
# The 2026-10-31 session: view_image result -> empty reply -> nudge -> empty
# reply -> our failure note; then the next prompt, the same again.
nudge = "Please return text or call a tool."
stuck = [
    ModelRequest(parts=[UserPromptPart(content="보여줘")]),
    ModelResponse(parts=[ToolCallPart(tool_name="view_image", args={"path": "a.png"}, tool_call_id="c1")]),
    ModelRequest(parts=[ToolReturnPart(tool_name="view_image", content="남자 1명", tool_call_id="c1")]),
    ModelResponse(parts=[]),
    ModelRequest(parts=[RetryPromptPart(content=nudge)]),
    ModelResponse(parts=[ThinkingPart(content="hmm")]),
    ModelResponse(parts=[TextPart(content="(이 턴은 완료되지 못했습니다: ...)")]),
    ModelRequest(parts=[UserPromptPart(content="다시")]),
    ModelResponse(parts=[TextPart(content="  ")]),
    ModelRequest(parts=[RetryPromptPart(content=nudge)]),
    ModelResponse(parts=[TextPart(content="네")]),
]
clean = drop_empty_replies(stuck)
kinds = [type(m).__name__ for m in clean]
check("no empty reply survives", not any(isinstance(m, ModelResponse) and not m.parts for m in clean))
check("thinking-only and blank-text replies go too",
      all(any(isinstance(p, (TextPart, ToolCallPart)) and str(getattr(p, "content", "x")).strip() for p in m.parts)
          for m in clean if isinstance(m, ModelResponse)), str(kinds))
check("the nudges go with them",
      not any(isinstance(p, RetryPromptPart) for m in clean for p in m.parts))
check("requests and replies alternate again",
      all(kinds[i] != kinds[i + 1] for i in range(len(kinds) - 1)), str(kinds))
check("the real conversation is kept", len(clean) == 6 and clean[-1].parts[0].content == "네", str(kinds))
# pydantic-ai 2.7x builds that nudge as a RetryFeedbackPart (§1-141).
from pydantic_ai.messages import RetryFeedbackPart  # noqa: E402
from pydantic_ai import Agent  # noqa: E402
from pydantic_ai.models.function import FunctionModel  # noqa: E402
_calls = []
def _empty_then_text(messages, info):
    _calls.append(1)
    return ModelResponse(parts=[]) if len(_calls) == 1 else ModelResponse(parts=[TextPart(content="네")])
_run = Agent(FunctionModel(_empty_then_text)).run_sync("다시")
_nudges = [p for m in _run.all_messages() for p in m.parts if isinstance(p, (RetryFeedbackPart, RetryPromptPart))]
check("a 2.7x run nudges an empty reply with a retry part", bool(_nudges), str([type(p).__name__ for p in _nudges]))
clean = drop_empty_replies(_run.all_messages())
check("and that nudge goes with the empty reply too",
      not any(isinstance(p, (RetryFeedbackPart, RetryPromptPart)) for m in clean for p in m.parts)
      and [type(m).__name__ for m in clean] == ["ModelRequest", "ModelResponse"], str([type(m).__name__ for m in clean]))
tool_retry = [ModelRequest(parts=[RetryPromptPart(content="bad args", tool_name="read_file", tool_call_id="c2")])]
check("a tool's own retry prompt is kept", drop_empty_replies(tool_retry) == tool_retry)

print("\ntest_foreign_signatures_dropped (2026-12-05: Vercel history -> Gemini API)")
SIGX = {"extra_content": {"google": {"thought_signature": "vercel-minted"}}}


class FakeGemini:
    system = "openai"
    base_url = "https://generativelanguage.googleapis.com/v1beta/openai/"


hist = [
    ModelRequest(parts=[UserPromptPart(content="hi")]),
    ModelResponse(parts=[ToolCallPart(tool_name="read_card", args={}, tool_call_id="v1", provider_name="openai",
                                      provider_details=dict(SIGX)),
                         ToolCallPart(tool_name="list_lore", args={}, tool_call_id="v2")],
                  provider_url="https://ai-gateway.vercel.sh/v1/"),
    ModelRequest(parts=[ToolReturnPart(tool_name="read_card", content="x", tool_call_id="v1"),
                        ToolReturnPart(tool_name="list_lore", content="y", tool_call_id="v2")]),
    ModelResponse(parts=[ToolCallPart(tool_name="read_file", args={}, tool_call_id="g1", provider_name="openai",
                                      provider_details=dict(SIGX))],
                  provider_url="https://generativelanguage.googleapis.com/v1beta/openai/"),
    ModelResponse(parts=[ToolCallPart(tool_name="old", args={}, tool_call_id="o1", provider_details=dict(SIGX))]),
]
out, foreign = drop_foreign_signatures(hist, FakeGemini())
check("the gateway's calls are foreign", foreign == frozenset({"v1", "v2"}), str(foreign))
check("their signature is stripped", out[1].parts[0].provider_details is None)
check("the call itself stays", out[1].parts[0].tool_call_id == "v1" and out[1].parts[0].tool_name == "read_card")
check("this endpoint's own signature stays", out[3] is hist[3])
check("a response without provider_url is left alone", out[4] is hist[4])
check("the input is not mutated", hist[1].parts[0].provider_details == SIGX)
same, none = drop_foreign_signatures(hist, FakeChat())
check("a model without base_url changes nothing", same is hist and not none)

print()
if fails:
    print(f"FAIL - {fails} check(s)")
    sys.exit(1)
print("PASS - thinking ids neutralised for the Responses API; empty replies dropped")
