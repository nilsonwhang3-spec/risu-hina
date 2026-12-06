"""Agent sessions: history, streaming, and cost.

One session is one conversation about one chat. History is persisted per turn so
a closed panel or a restarted backend does not lose the thread - the staged
proposals it produced certainly outlive it, so the reasoning behind them should
too.

Streaming is NDJSON: one JSON object per line, flushed as it happens. Phase 0
measured first-byte at ~289ms over this path and lines arriving at the server's
own cadence, so the panel can render progressively rather than waiting for a
multi-minute run to finish.
"""
from __future__ import annotations

import dataclasses

import asyncio
import json
import re
import shutil
import threading
import time
import uuid
from contextlib import ExitStack
from typing import Any, AsyncGenerator

from pydantic_ai.messages import (
    ModelMessagesTypeAdapter,
    ModelRequest,
    ModelResponse,
    PartDeltaEvent,
    PartStartEvent,
    RetryPromptPart,
    RetryFeedbackPart,
    TextPart,
    TextPartDelta,
    ThinkingPart,
    UserPromptPart,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai import capture_run_messages

from . import agent as agent_mod
from . import modules as modmod
from . import providers
from . import config, db, log, permits, presets, pyexec, skills, staging, store, toolsigs, vision, workspace

_agent_cache: dict[str, Any] = {}
# mcpbridge.MCP_SESSION_TITLE, repeated so this module need not import it.
MCP_SESSION_TITLE = "__mcp__"


def get_agent():
    """Rebuilt whenever anything it was built from changes.

    The fingerprint covers the skills text too, not just credentials. Editing a
    skill and seeing the agent ignore it until the next restart would read as
    the agent disobeying its instructions rather than as a stale cache.
    """
    cfg = config.section("agent")
    fingerprint = presets.fingerprint() + "|skills:" + skills.fingerprint()
    cached = _agent_cache.get("fp")
    if cached != fingerprint or "agent" not in _agent_cache:
        _agent_cache["agent"] = agent_mod.build()
        _agent_cache["fp"] = fingerprint
        log.info("agent rebuilt model=%s", cfg.get("model"))
    return _agent_cache["agent"]


def create(chat_key: str, title: str = "") -> dict:
    row = store.chat_row(chat_key)
    if row is None:
        raise LookupError(f"unknown chat: {chat_key}")
    sid = uuid.uuid4().hex
    now = db.now()
    db.execute(
        "INSERT INTO sessions(id, chat_key, title, created_at, updated_at) VALUES(?,?,?,?,?)",
        (sid, chat_key, title, now, now),
    )
    return {"sessionId": sid, "chatKey": chat_key, "title": title}


def _place(chat_key: str) -> dict:
    """A chat as the user knows it: bot name and chat name."""
    row = db.one("SELECT c.name AS chat, h.name AS bot, c.char_key FROM chats c "
                 "LEFT JOIN characters h ON h.char_key = c.char_key WHERE c.chat_key = ?", (chat_key,))
    if row is None:
        return {"chatKey": chat_key}
    return {"chatKey": chat_key, "charKey": row["char_key"], "bot": row["bot"] or "", "chat": row["chat"] or ""}


def move(session_id: str, chat_key: str) -> dict:
    """Carry a conversation to another chat (§1-100).

    A session hangs off a chat (its scope DB, approval queue and workspace),
    and switching bot or chat used to leave the conversation behind - while a
    user moving between versions of a bot, or from a bot to its chat, wants
    to keep talking with the same context. The rows stay; the session is
    re-pointed and a 'moved' row records from where, so the next turn's
    handover tells the model that the earlier turns were about another bot/chat.
    Proposals already queued stay with the chat they were made for.
    """
    row = db.one("SELECT * FROM sessions WHERE id = ?", (session_id,))
    if row is None:
        raise LookupError(f"unknown session: {session_id}")
    if store.chat_row(chat_key) is None:
        raise LookupError(f"unknown chat: {chat_key}")
    if row["title"] == MCP_SESSION_TITLE:
        raise ValueError("MCP 대화는 옮길 수 없습니다")
    if session_id in _ACTIVE and not _ACTIVE[session_id].is_set():
        raise ValueError("이 대화의 턴이 아직 진행 중입니다. 끝난 뒤 옮겨 주세요")
    if row["chat_key"] == chat_key:
        return {"sessionId": session_id, "chatKey": chat_key, "moved": False}
    src, dst = _place(row["chat_key"]), _place(chat_key)
    db.execute("UPDATE sessions SET chat_key = ?, updated_at = ? WHERE id = ?", (chat_key, db.now(), session_id))
    _save_message(session_id, "moved", {
        "from": src, "to": dst,
        "note": "이 대화는 다른 봇·챗에서 이어온 것입니다. 이전 턴의 봇·챗·제안 id 는 'from' 의 것이고, "
                "지금 툴과 화면은 'to' 에 적용됩니다. 필요한 내용은 지금 봇·챗에서 다시 읽고 확인하세요.",
    })
    log.info("session moved id=%s %s -> %s", session_id, row["chat_key"], chat_key)
    return {"sessionId": session_id, "chatKey": chat_key, "moved": True, "from": src, "to": dst}


def delete(session_id: str) -> dict:
    """Forget one conversation (정보·로그 → AI 대화 목록 → 삭제, §1-142).

    Its transcript, plan and saved tool results go. What it did to the bot or
    chat stays: queued proposals belong to the chat (their session link goes
    to NULL), and the cost ledger keeps what was spent.
    """
    row = db.one("SELECT * FROM sessions WHERE id = ?", (session_id,))
    if row is None:
        raise LookupError(f"unknown session: {session_id}")
    if row["title"] == MCP_SESSION_TITLE:
        raise ValueError("MCP 대화는 지울 수 없습니다")
    if session_id in _ACTIVE and not _ACTIVE[session_id].is_set():
        raise ValueError("이 대화의 턴이 아직 진행 중입니다. 끝난 뒤 지워 주세요")
    with db.transaction():
        n = db.execute("DELETE FROM agent_messages WHERE session_id = ?", (session_id,)).rowcount or 0
        db.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
    try:
        from . import tooloutput
        shutil.rmtree(tooloutput._folder(session_id), ignore_errors=True)
    except Exception:  # noqa: BLE001 - the rows are what matters
        pass
    _ACTIVE.pop(session_id, None)
    log.info("session deleted id=%s chat=%s messages=%d", session_id, row["chat_key"], n)
    return {"deleted": True, "sessionId": session_id, "chatKey": row["chat_key"], "messages": n}


def latest(chat_key: str) -> dict | None:
    row = db.one(
        # The hidden MCP session (mcpserver._session_for) is not a panel
        # conversation and must never become the one the panel reopens.
        "SELECT * FROM sessions WHERE chat_key = ? AND COALESCE(title, '') != ? "
        "ORDER BY updated_at DESC LIMIT 1", (chat_key, MCP_SESSION_TITLE)
    )
    return db.row_to_dict(row)


def list_all(chat_key: str) -> list[dict]:
    """Sessions for a chat, newest first, with enough to label them.

    The title is derived from the first user message rather than asked for:
    nobody names a conversation before having it, and an unnamed list of
    timestamps is unusable once there are more than two.
    """
    rows = db.query(
        "SELECT s.id, s.title, s.created_at, s.updated_at, "
        "  (SELECT COUNT(*) FROM agent_messages m WHERE m.session_id = s.id AND m.role = 'user') AS turns, "
        "  (SELECT content_json FROM agent_messages m WHERE m.session_id = s.id AND m.role = 'user' "
        "     ORDER BY m.seq LIMIT 1) AS first_user, "
        "  (SELECT SUM(cost_usd) FROM cost_ledger c WHERE c.session_id = s.id) AS cost "
        "FROM sessions s WHERE s.chat_key = ? AND COALESCE(s.title, '') != ? ORDER BY s.updated_at DESC",
        (chat_key, MCP_SESSION_TITLE),
    )
    out = []
    for r in rows:
        first = db.unjs(r["first_user"], "") or ""
        label = r["title"] or (str(first)[:40] if first else "")
        out.append({
            "sessionId": r["id"],
            "title": label or "(빈 대화)",
            "turns": r["turns"] or 0,
            "cost": r["cost"],
            "createdAt": r["created_at"],
            "updatedAt": r["updated_at"],
        })
    return out


def list_everywhere(query: str = "", limit: int = 50, offset: int = 0) -> list[dict]:
    """Every chat's conversations, newest first, with the bot and chat each
    belongs to (정보·로그 → AI 대화 목록). The panel's 이전 대화 only lists
    the chat open now, and a conversation had on another bot or chat could
    not be found again without remembering where it was.

    `query` matches the title, the bot or chat name, or any user message.
    A page is `limit` rows from `offset` (the card asks for one more to know
    whether a 더 보기 follows).
    """
    limit = max(1, min(1000, int(limit or 50)))
    offset = max(0, int(offset or 0))
    where = ["COALESCE(s.title, '') != ?"]
    args: list = [MCP_SESSION_TITLE]
    q = (query or "").strip()
    if q:
        like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where.append(
            "(s.title LIKE ? ESCAPE '\\' OR h.name LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR EXISTS ("
            "SELECT 1 FROM agent_messages m WHERE m.session_id = s.id AND m.role = 'user' "
            "AND m.content_json LIKE ? ESCAPE '\\'))")
        args += [like, like, like, like]
    rows = db.query(
        "SELECT s.id, s.chat_key, s.title, s.created_at, s.updated_at, c.name AS chat, c.char_key, h.name AS bot, "
        "  (SELECT COUNT(*) FROM agent_messages m WHERE m.session_id = s.id AND m.role = 'user') AS turns, "
        "  (SELECT content_json FROM agent_messages m WHERE m.session_id = s.id AND m.role = 'user' "
        "     ORDER BY m.seq LIMIT 1) AS first_user, "
        "  (SELECT SUM(cost_usd) FROM cost_ledger l WHERE l.session_id = s.id) AS cost "
        "FROM sessions s LEFT JOIN chats c ON c.chat_key = s.chat_key "
        "LEFT JOIN characters h ON h.char_key = c.char_key "
        f"WHERE {' AND '.join(where)} ORDER BY s.updated_at DESC, s.id LIMIT ? OFFSET ?",
        (*args, limit, offset),
    )
    out = []
    for r in rows:
        first = db.unjs(r["first_user"], "") or ""
        label = r["title"] or (str(first)[:40] if first else "")
        out.append({
            "sessionId": r["id"],
            "chatKey": r["chat_key"],
            "charKey": r["char_key"] or "",
            "bot": r["bot"] or "",
            "chat": r["chat"] or "",
            "title": label or "(빈 대화)",
            "turns": r["turns"] or 0,
            "cost": r["cost"],
            "createdAt": r["created_at"],
            "updatedAt": r["updated_at"],
        })
    return out


def load(session_id: str) -> dict | None:
    row = db.one("SELECT * FROM sessions WHERE id = ?", (session_id,))
    if row is None:
        return None
    return {"sessionId": row["id"], "chatKey": row["chat_key"], "title": row["title"]}


# What the panel shows. The `history` rows (the pydantic-ai wire form the
# next turn resumes from) are NOT in this list: they were, and one session's
# 87 snapshots came to 139MB of JSON that the plugin parsed and threw away on
# every panel open - on an iPhone that alone reloaded the tab (§1-55).
SHOWN_ROLES = ("user", "assistant")


def messages(session_id: str, limit: int | None = None) -> list[dict]:
    """The shown messages in order; the LAST `limit` of them when given."""
    if limit and limit > 0:
        rows = db.query(
            "SELECT seq, role, content_json, cost_usd, usage_json, ts FROM agent_messages "
            "WHERE session_id = ? AND role IN ('user', 'assistant') ORDER BY seq DESC LIMIT ?",
            (session_id, int(limit)),
        )
        rows = list(reversed(rows))
    else:
        rows = db.query(
            "SELECT seq, role, content_json, cost_usd, usage_json, ts FROM agent_messages "
            "WHERE session_id = ? AND role IN ('user', 'assistant') ORDER BY seq", (session_id,)
        )
    return [
        {"seq": r["seq"], "role": r["role"], "content": db.unjs(r["content_json"], ""),
         "cost": r["cost_usd"], "usage": db.unjs(r["usage_json"], None), "ts": r["ts"]}
        for r in rows
    ]


def messages_total(session_id: str) -> int:
    row = db.one(
        "SELECT COUNT(*) AS n FROM agent_messages WHERE session_id = ? AND role IN ('user', 'assistant')",
        (session_id,),
    )
    return int(row["n"]) if row else 0


# Snapshots to keep per session. Only the newest is ever read (`_history`);
# the second survives a crash between the INSERT of a new one and the DELETE
# of the old ones.
HISTORY_KEEP = 2


def dedupe_instructions(messages: list) -> list:
    """Keep the instructions block on the LAST request that carries one and
    blank the earlier copies before storing (§1-62).

    pydantic-ai stamps the full instructions on every ModelRequest; on the
    staging DB that was 1.5MB of an 1.85MB history row (60 copies of 25KB),
    written twice per turn and parsed on every resume. The provider only ever
    sends the latest block, and a resumed run recomputes it from the agent,
    so the older copies carry nothing.
    """
    out = list(messages)
    last = next((i for i in range(len(out) - 1, -1, -1)
                 if isinstance(out[i], ModelRequest) and getattr(out[i], "instructions", None)), None)
    for i, m in enumerate(out):
        if i != last and isinstance(m, ModelRequest) and getattr(m, "instructions", None):
            out[i] = dataclasses.replace(m, instructions=None)
    return out


def drop_empty_replies(messages: list) -> list:
    """Remove the model's empty replies and pydantic-ai's "Please return text
    or call a tool." nudge that answers each one.

    Gemini behind an OpenAI-compatible gateway sometimes answers with nothing
    at all (no text, no tool call, no finish reason). A failed turn stored
    those as-is, so every later turn sent the model a history with empty
    "model" turns in it - and got empty back, in under five seconds, until
    the user started a new conversation (2026-10-31 report, twice). Thinking
    without text counts as empty too: it is not sent back as an answer.
    """
    out = []
    for m in messages:
        if isinstance(m, ModelResponse) and not any(
                isinstance(p, (TextPart, ToolCallPart)) and (not isinstance(p, TextPart) or p.content.strip())
                for p in m.parts):
            # Built-in tool parts (web search on some providers) are kept.
            if all(isinstance(p, (TextPart, ThinkingPart)) for p in m.parts):
                continue
        # The nudge after an empty reply: a RetryPromptPart with no tool on
        # histories from pydantic-ai 2.33, a RetryFeedbackPart from 2.7x (§1-141).
        if isinstance(m, ModelRequest) and m.parts and all(
                isinstance(p, RetryFeedbackPart) or (isinstance(p, RetryPromptPart) and not p.tool_name)
                for p in m.parts):
            continue
        out.append(m)
    return out


def prune_history(session_id: str, keep: int = HISTORY_KEEP) -> int:
    """Drop every history snapshot but the newest `keep`. Returns rows removed."""
    with db.LOCK:
        cur = db.execute(
            "DELETE FROM agent_messages WHERE session_id = ? AND role = 'history' AND seq NOT IN ("
            "  SELECT seq FROM agent_messages WHERE session_id = ? AND role = 'history' "
            "  ORDER BY seq DESC LIMIT ?)",
            (session_id, session_id, int(keep)),
        )
        return int(getattr(cur, "rowcount", 0) or 0)


def _next_seq(session_id: str) -> int:
    row = db.one("SELECT COALESCE(MAX(seq), -1) AS m FROM agent_messages WHERE session_id = ?",
                 (session_id,))
    return (int(row["m"]) + 1) if row else 0


def _save_message(session_id: str, role: str, content: Any,
                  usage: dict | None = None, cost: float | None = None) -> None:
    # Use the same reentrant DB lock as plan transactions. A separate message
    # lock inverts lock order when a tool saves a plan during a checkpoint.
    # Keep sequence allocation and both writes atomic, including nested saves.
    with db.transaction():
        db.execute(
            "INSERT INTO agent_messages(session_id, seq, role, content_json, usage_json, cost_usd, ts) "
            "VALUES(?,?,?,?,?,?,?)",
            (session_id, _next_seq(session_id), role, db.js(content),
             db.js(usage) if usage else None, cost, db.now()),
        )
        db.execute("UPDATE sessions SET updated_at = ? WHERE id = ?", (db.now(), session_id))


def _history(session_id: str) -> list:
    """Rebuild pydantic-ai message history from the stored wire form."""
    row = db.one(
        "SELECT content_json FROM agent_messages WHERE session_id = ? AND role = 'history' "
        "ORDER BY seq DESC LIMIT 1", (session_id,)
    )
    if row is None:
        return []
    raw = db.unjs(row["content_json"], None)
    if not raw:
        return []
    try:
        # Histories stored before §1-122 can still hold empty replies.
        return drop_empty_replies(ModelMessagesTypeAdapter.validate_python(raw))
    except Exception as e:  # noqa: BLE001 - a corrupt history must not brick the session
        log.warn("history restore failed session=%s: %s", session_id, e)
        return []


def _price(model: str, usage: Any) -> tuple[float | None, dict]:
    """Cost for one run, and the token counts behind it.

    An unpriced model reports None rather than 0.00: a cost line that silently
    reads zero is worse than one that admits it does not know.

    Three sources, in order. `usage.cost` is populated by some providers but is
    None on this gateway. `genai_prices` knows the public rates but wants a bare
    model name - a gateway prefixes it ("google/gemini-3.7-flash"), and that
    prefix is enough to make the lookup miss entirely. The config table is the
    last word, so an operator can price a model the library has never heard of.
    """
    counts = {
        "input": getattr(usage, "input_tokens", None),
        "output": getattr(usage, "output_tokens", None),
        "requests": getattr(usage, "requests", None),
        "toolCalls": getattr(usage, "tool_calls", None),
        # Prompt-cache hits, when the provider reports them: input billed at
        # the cached rate. "How much of the 8M was really re-read" - this.
        "cacheRead": getattr(usage, "cache_read_tokens", None),
    }

    reported = getattr(usage, "cost", None)
    if reported is not None:
        try:
            return float(reported), counts
        except (TypeError, ValueError):
            pass

    # The operator's own table wins over the library, so a wrong public rate can
    # be corrected without waiting for an upgrade.
    table = config.section("pricing") or {}
    entry = table.get(model) or table.get(model.split("/")[-1])
    if isinstance(entry, dict) and counts["input"] is not None and counts["output"] is not None:
        try:
            return (counts["input"] * float(entry.get("in", 0))
                    + counts["output"] * float(entry.get("out", 0))) / 1_000_000, counts
        except (TypeError, ValueError):
            pass

    try:
        from genai_prices import calc_price
    except ImportError:
        return None, counts

    for ref in _model_refs(model):
        try:
            return float(calc_price(usage, model_ref=ref).total_price), counts
        except Exception:  # noqa: BLE001 - unknown model is the normal miss here
            continue
    log.debug("no price for model=%s", model)
    return None, counts


def _model_refs(model: str) -> list[str]:
    """Candidate names for a price lookup, most specific first."""
    refs = [model]
    if "/" in model:
        refs.append(model.split("/")[-1])
    # Strip a trailing date stamp: "claude-x-20250101" prices as "claude-x".
    for r in list(refs):
        head = r.rsplit("-", 1)[0]
        if head != r and r.rsplit("-", 1)[1].isdigit():
            refs.append(head)
    return refs


def neutralise_thinking(history: list, model: Any) -> list:
    """Strip provider-specific reasoning ids the current model cannot replay.

    A preset can change between turns. A ThinkingPart a chat-completions
    gateway produced carries id='reasoning' (pydantic-ai names it after the
    field); sent back to the Responses API it becomes a reasoning item whose
    id must start with 'rs_' -> 400 "Invalid 'input[N].id': 'reasoning'".
    The reverse is harmless (chat/completions never replays ids), so the
    rule is one-sided: to a Responses model, keep only its own 'rs_' items;
    everything else loses its id (and signature), which is exactly the
    condition under which pydantic-ai does not send the part at all. The
    text of the thought stays in the history for the transcript.
    """
    from dataclasses import replace
    responses = type(model).__name__ == "OpenAIResponsesModel"
    if not responses:
        return history
    system = getattr(model, "system", "openai")
    out = []
    for m in history:
        if not isinstance(m, ModelResponse):
            out.append(m)
            continue
        parts = []
        changed = False
        for p in m.parts:
            if isinstance(p, ThinkingPart) and (p.id or p.signature):
                own = str(p.id or "").startswith("rs_") and (p.provider_name in (None, system))
                if not own:
                    p = replace(p, id=None, signature=None)
                    changed = True
            parts.append(p)
        out.append(replace(m, parts=parts) if changed else m)
    return out


def _host(url: Any) -> str:
    from urllib.parse import urlsplit
    try:
        return (urlsplit(str(url or "")).hostname or "").lower()
    except ValueError:
        return ""


def drop_foreign_signatures(history: list, model: Any) -> tuple[list, frozenset]:
    """Strip Gemini thought signatures another endpoint minted.

    A signature is only valid where it was issued: a history from the Vercel
    gateway replayed to the Gemini API directly is rejected with 400
    "Corrupted thought signature" (INVALID_THOUGHT_SIGNATURE, 2026-12-05
    report). A response whose provider_url host differs from the current
    model's loses `extra_content` on its tool calls, and their ids are
    returned so toolsigs.attach does not put the stored copy back. Gemini
    checks signatures strictly only in the current turn, which the current
    model writes, so earlier turns can go without. Responses with no
    provider_url (older histories) are left alone.
    """
    from dataclasses import replace
    here = _host(getattr(model, "base_url", None))
    if not here:
        return history, frozenset()
    out = []
    foreign: set[str] = set()
    for m in history:
        there = _host(getattr(m, "provider_url", None)) if isinstance(m, ModelResponse) else ""
        if not there or there == here:
            out.append(m)
            continue
        parts = []
        changed = False
        for p in m.parts:
            if isinstance(p, ToolCallPart):
                if p.tool_call_id:
                    foreign.add(p.tool_call_id)
                pd = p.provider_details or {}
                if "extra_content" in pd:
                    rest = {k: v for k, v in pd.items() if k != "extra_content"}
                    p = replace(p, provider_details=rest or None)
                    changed = True
            parts.append(p)
        out.append(replace(m, parts=parts) if changed else m)
    return out, frozenset(foreign)


# The screens the plugin may report. Anything else is treated as unknown - an
# older plugin, not an error. The studio is the third screen (agent.screen_gate);
# the persona tab is the fourth (it owns no proposal kind; agent.PERSONA_KINDS
# pass from every screen).
SCREEN_MODES = ("chat", "bot", "studio", "persona")

# --- side events ----------------------------------------------------------------
#
# Tools that want to say something structured to the panel - an artifact to
# show, images to strip in - cannot reach the NDJSON stream themselves: they
# run inside pydantic-ai, and _translate only sees the library's events. So
# they push here, keyed by session, and run() drains the queue after every
# translated event (landing the line right after its toolResult) and once
# more before done. The wire vocabulary stays exactly:
#   start | text | tool | toolResult | artifact | images | open | viewed | suggestions | done | error
# `wait` (§1-128) says the model call is being retried after a Vertex 429.
# `viewed` (§1-42) is what the agent LOOKED at through a vision tool - a small
# strip, no file-tab bump; `suggestions` says review verdicts were written
# into a folder's selection file, and the panel reloads the 검수 tab.

_EXTRA: dict[str, list[dict]] = {}
_EXTRA_LOCK = threading.Lock()

# Sessions whose current turn the client cut off (중단). A tool that waits
# on something long (a batch) polls this and gets out - the abort closes the
# stream, but a sync tool already running in its thread hears nothing else.
_STOPPED: set[str] = set()


# Batches a session's tools started (studio_generate): 중단 cancels them too,
# awaited or not.
_JOBS: dict[str, set[str]] = {}


class TurnStopped(Exception):
    """The user pressed 중단 (POST /agent/stop) while the turn was running."""


def stopped(session_id: str | None) -> bool:
    return bool(session_id) and session_id in _STOPPED


# The turn running per session, as the event its `finally` sets. One turn
# per session at a time (§1-56): a phone whose fetch died ("Load failed")
# left the turn running here, the user's re-sent prompt started a SECOND
# turn from a history that had never heard the first one, and when the
# first finally died it wrote its stale prompt on top of the newer history -
# the next "계속 진행해줘" then redid the old job.
_ACTIVE: dict[str, asyncio.Event] = {}
SUPERSEDE_WAIT_S = 20.0
# Silence after which the /chat stream sends {"type":"ping"} (see run()).
PING_EVERY_S = 15.0


async def _supersede(session_id: str) -> None:
    """Stop the turn already running for this session and wait for it to
    save its partial history, so the new turn starts from a history that
    includes the cut-off prompt."""
    prev = _ACTIVE.get(session_id)
    if prev is None or prev.is_set():
        return
    stop(session_id)
    t0 = asyncio.get_event_loop().time()
    try:
        await asyncio.wait_for(prev.wait(), SUPERSEDE_WAIT_S)
        log.info("agent turn superseded session=%s waited=%.1fs",
                 session_id, asyncio.get_event_loop().time() - t0)
    except asyncio.TimeoutError:
        log.warn("agent turn superseded session=%s: the old turn did not end in %.0fs",
                 session_id, SUPERSEDE_WAIT_S)


def _last_history_seq(session_id: str) -> int:
    row = db.one("SELECT COALESCE(MAX(seq), -1) AS m FROM agent_messages "
                 "WHERE session_id = ? AND role = 'history'", (session_id,))
    return int(row["m"]) if row else -1


def note_job(session_id: str | None, job_id: str) -> None:
    if session_id and job_id:
        _JOBS.setdefault(session_id, set()).add(job_id)
        if db.one("SELECT id FROM sessions WHERE id = ?", (session_id,)):
            _save_message(session_id, "checkpoint", {"kind": "job", "jobId": job_id})


def work_log(session_id: str) -> list[dict]:
    rows = db.query("SELECT content_json, ts FROM agent_messages WHERE session_id = ? "
                    "AND role = 'checkpoint' ORDER BY seq DESC LIMIT 30", (session_id,))
    return [{"at": r["ts"], **json.loads(r["content_json"])} for r in reversed(rows)]


def _checkpoint(session_id: str, event: Any) -> None:
    kind = type(event).__name__
    if kind not in ("FunctionToolCallEvent", "FunctionToolResultEvent"):
        return
    part = getattr(event, "part", None)
    _save_message(session_id, "checkpoint", {
        "kind": "started" if kind == "FunctionToolCallEvent" else "returned",
        "tool": getattr(part, "tool_name", ""), "callId": getattr(part, "tool_call_id", ""),
        "result": _short(getattr(part, "content", None), 6000) if kind == "FunctionToolResultEvent" else "",
    })


def stop(session_id: str) -> dict:
    """중단 as an explicit request, not a dropped connection (§1-44): a proxy
    between the browser and the backend may keep the upstream stream open
    long after the client aborted, so the turn learned of 중단 only at its
    next write - one image later for a batch, never for a silent tool. This
    flags the session, kills its script, cancels its batches; the run loop
    sees the flag within a second and ends the turn."""
    from . import studiojob
    _STOPPED.add(session_id)
    pyexec.abort(session_id)
    jobs = _JOBS.pop(session_id, set())
    for j in jobs:
        studiojob.cancel(j)
    log.info("agent stop session=%s jobs=%s", session_id, len(jobs))
    return {"ok": True, "jobsCancelled": len(jobs)}


def push_stream_event(session_id: str | None, obj: dict) -> None:
    """Queue one side event for the running turn. A missing session id means
    there is no stream to land on; the push is dropped rather than raised -
    the tool's text return still says what happened."""
    if not session_id:
        return
    # An MCP call has no turn stream; the panel's MCP long poll carries the
    # side events that need the plugin to act: a requested card save, and
    # studio_open's jump to the 검수 tab.
    if obj.get("type") in ("card-writeback", "open", "host-run", "images"):
        from . import mcpbridge
        if mcpbridge.is_mcp_session(session_id):
            if obj.get("type") == "images":
                # A batch's saved images: the panel's tabs show them now (§1-100).
                mcpbridge.files_changed([str(p) for p in (obj.get("paths") or []) if p])
            else:
                mcpbridge.push_job(obj)
            return
    with _EXTRA_LOCK:
        _EXTRA.setdefault(session_id, []).append(obj)


def _drain_extra(session_id: str) -> list[dict]:
    with _EXTRA_LOCK:
        return _EXTRA.pop(session_id, [])


async def run(session_id: str, prompt: str, mode: str = "", persona: str = "", *,
              target: str = "", modules: list[str] | None = None,
              linked: list[dict] | None = None) -> AsyncGenerator[str, None]:
    """Drive one agent turn, yielding NDJSON lines. `mode` is the screen of
    the panel the user is looking at, see agent.Deps.mode; `persona` the key
    of the persona open in the persona tab (agent.Deps.persona); `target` the
    module the card tabs show ('' = the bot) and `modules` every module opened
    alongside (agent.Deps.modules)."""
    srow = db.one("SELECT * FROM sessions WHERE id = ?", (session_id,))
    if srow is None:
        yield _line({"type": "error", "error": f"unknown session: {session_id}"})
        return
    chat_key = srow["chat_key"]
    crow = store.chat_row(chat_key)
    if crow is None:
        yield _line({"type": "error", "error": f"unknown chat: {chat_key}"})
        return

    # Reference and script skills are files in the bot's hina home, and the
    # agent is told to read them with read_file - so they have to exist
    # before the turn starts, not only after run_python has been called once.
    ws_dir = workspace.root(crow["char_key"])
    pyexec.install_skills(workspace.hina_dir(crow["char_key"]))

    deps = agent_mod.Deps(
        chat_key=chat_key,
        char_key=crow["char_key"],
        session_id=session_id,
        workspace_dir=ws_dir,
        mode=mode if mode in SCREEN_MODES else "",
        persona=str(persona or "")[:200],
    )
    # A module opened next to the bot is edited with the card tools: the turn
    # addresses its working copy (app/modules.py). The bot stays reachable
    # through focus_target, and the chat tools still see the chat.
    deps.bot_key = deps.char_key
    # No bot open (app/home.py): there is no bot to fall back to.
    from . import home
    if home.is_home(deps.char_key):
        deps.bot_key = ""
    deps.modules = [k for k in (modules or []) if modmod.is_module_key(k)]
    deps.linked = list(linked or [])
    if target and modmod.is_module_key(target):
        if target not in deps.modules:
            deps.modules.append(target)
        deps.char_key = target

    # One turn per session: a turn the client lost is stopped and its prompt
    # lands in the history before this one reads it.
    await _supersede(session_id)
    done_ev = asyncio.Event()
    _ACTIVE[session_id] = done_ev
    # The newest history row when this turn started: a partial save later
    # must not bury a history a newer turn wrote meanwhile.
    hist0 = _last_history_seq(session_id)

    _save_message(session_id, "user", prompt)
    _STOPPED.discard(session_id)
    _JOBS.pop(session_id, None)
    vision.reset_turn(session_id)
    yield _line({"type": "start", "sessionId": session_id})

    model_name = (config.section("agent").get("model") or "")
    text_acc: list[str] = []
    drafts: dict = {}
    captured: list = []
    capture_stack = ExitStack()

    try:
        ag = get_agent()
        # Older turns are summarised once the history is past its budget.
        history = _history(session_id)
        history = neutralise_thinking(history, ag.model)
        history, foreign = drop_foreign_signatures(history, ag.model)
        toolsigs.SKIP.set(foreign)
        from . import continuity
        deps.continuity_parts = continuity.build(session_id, crow["char_key"], history)
        captured = capture_stack.enter_context(capture_run_messages())
        # The conversation every request of this turn belongs to - provider
        # session headers (OpenCode) read it, the summariser's calls included.
        providers.CURRENT_SESSION.set(session_id)
        # Prompt-cache routing key = this session (§1-62). Merged over the
        # agent's settings; providers whose plan forbids the field drop it in
        # the client wrapper, and the Codex wrapper keeps it (codexauth).
        async with ag.run_stream_events(
            prompt, deps=deps, message_history=history, usage_limits=agent_mod.turn_limits(),
            model_settings={"openai_prompt_cache_key": f"risu-hina-{session_id}"},
        ) as events:
            # Side events are flushed between model events AND while a tool is
            # still running: a batch that waits minutes inside one tool call
            # pushes an image every few seconds, and those must reach the
            # panel now, not after the tool returns. The pending __anext__ is
            # never cancelled (that would kill the generator) - it is waited
            # on with a timeout and picked up again.
            it = events.__aiter__()
            pending = asyncio.ensure_future(it.__anext__())
            last_out = time.monotonic()
            while True:
                done, _ = await asyncio.wait({pending}, timeout=1.0)
                if stopped(session_id):
                    # POST /agent/stop: end the turn now. The tool thread, if
                    # any, keeps polling stopped() and gets out on its own.
                    pending.cancel()
                    raise TurnStopped()
                if not done:
                    for extra in _drain_extra(session_id):
                        last_out = time.monotonic()
                        yield _line(extra)
                    # A model that thinks before its first token (Gemini on
                    # Vertex, §1-114) sends nothing for minutes, and a proxy in
                    # front of the backend (nginx' 60s proxy_read_timeout)
                    # drops a response that has been silent that long.
                    if time.monotonic() - last_out >= PING_EVERY_S:
                        last_out = time.monotonic()
                        yield _line({"type": "ping"})
                    continue
                last_out = time.monotonic()
                try:
                    ev = pending.result()
                except StopAsyncIteration:
                    break
                pending = asyncio.ensure_future(it.__anext__())
                _checkpoint(session_id, ev)
                for line in _translate(ev, text_acc, drafts):
                    yield line
                # Side events land right after the event whose tool pushed
                # them - "showed it mid-turn" is the whole point.
                for extra in _drain_extra(session_id):
                    yield _line(extra)
            result = events.result
        for extra in _drain_extra(session_id):
            yield _line(extra)

        usage = result.usage
        cost, counts = _price(model_name, usage)
        text = "".join(text_acc) or (result.output if isinstance(result.output, str) else "")

        _save_message(session_id, "assistant", text,
                      usage={**counts, "model": model_name}, cost=cost)
        # Store the wire-form history separately so the next turn can resume the
        # conversation exactly, including tool calls and their results.
        # If the history processor compacted the conversation this turn, the
        # compacted form is what gets stored - otherwise every later turn would
        # pay to summarise the same old messages again.
        agent_mod.COMPACTED.pop(session_id, None)
        stored = result.all_messages()
        # Pictures the vision tools attached stay in THIS turn only: the stored
        # history carries a placeholder, not 100KB of base64 per image (§1-42).
        stored = dedupe_instructions(vision.scrub_history(drop_empty_replies(stored)))
        _save_message(session_id, "history",
                      json.loads(ModelMessagesTypeAdapter.dump_json(stored)))
        prune_history(session_id)
        db.execute(
            "INSERT INTO cost_ledger(session_id, chat_key, model, in_tokens, out_tokens, "
            "cost_usd, priced, ts) VALUES(?,?,?,?,?,?,?,?)",
            (session_id, chat_key, model_name, counts.get("input") or 0,
             counts.get("output") or 0, cost, 1 if cost is not None else 0, db.now()),
        )

        pending = staging.pending(chat_key)
        yield _line({
            "type": "done",
            "usage": counts,
            "cost": cost,
            "model": model_name,
            "staged": len(pending),
            "total": _session_cost(session_id),
        })
        log.info("agent turn session=%s in=%s out=%s cost=%s staged=%s",
                 session_id, counts.get("input"), counts.get("output"), cost, len(pending))
    except BaseException as e:  # noqa: BLE001 - the stream is the only channel back
        # The client's 중단 closes this generator (GeneratorExit / cancel);
        # a tool still waiting in its thread learns of it through stopped().
        _STOPPED.add(session_id)
        # A script the turn started is a separate PROCESS that hears nothing:
        # kill it here, or 중단 only stops the narration while the script
        # keeps running to the end (the §1-27 report).
        pyexec.abort(session_id)
        # A turn that fails or is cut off must still leave its prompt (and
        # whatever text arrived) in the history: the next turn used to start
        # from the last SUCCESSFUL one, so after one error the agent had never
        # heard the prompts in between and lost the thread.
        _save_partial_history(session_id, prompt, "".join(text_acc),
                              _explain(e) if isinstance(e, Exception) else "중단됨", since=hist0,
                              captured=captured)
        if not isinstance(e, Exception):
            # A dropped connection (cancel / GeneratorExit) used to leave no
            # line at all - the one case that matters most to read back.
            log.info("agent turn cut off session=%s (%s)", session_id, type(e).__name__)
            raise
        if isinstance(e, TurnStopped):
            log.info("agent turn stopped session=%s", session_id)
        else:
            log.exception(f"agent run failed session={session_id}")
        yield _line({"type": "error", "error": _explain(e)})
    finally:
        capture_stack.close()
        # "이번 턴 항상 허용" and any unanswered prompt end with the turn.
        permits.end_turn(session_id)
        vision.reset_turn(session_id)
        # A side event pushed after the last drain has no stream to land on.
        _drain_extra(session_id)
        done_ev.set()
        if _ACTIVE.get(session_id) is done_ev:
            _ACTIVE.pop(session_id, None)


class _Turn:
    """One /chat turn's NDJSON lines, kept apart from the HTTP response that
    carries them (§1-119). A connection can die mid-turn for reasons the
    turn has no part in - RisuAI desktop (Tauri) gives every native fetch a
    240s total timeout, a proxy has its own - and the turn used to die with
    it. Now the turn runs to its end in a task of its own and the panel picks
    the stream up again from the line it last read (POST /chat/attach)."""

    def __init__(self) -> None:
        self.lines: list[str] = []
        self.done = False
        self.changed = asyncio.Event()
        self.task: asyncio.Task | None = None


_TURNS: dict[str, _Turn] = {}
# How long a finished turn's lines stay for a panel that is reconnecting.
TURN_KEEP_S = 300.0


def start_turn(session_id: str, prompt: str, mode: str = "", persona: str = "", **kw: Any) -> _Turn:
    """Start `run` in its own task, buffering its lines; follow() reads them."""
    turn = _Turn()
    _TURNS[session_id] = turn

    async def pump() -> None:
        try:
            async for line in run(session_id, prompt, mode, persona, **kw):
                turn.lines.append(line)
                turn.changed.set()
        except BaseException as e:  # noqa: BLE001 - shutdown cancels the task
            if isinstance(e, Exception):
                log.exception(f"agent turn pump failed session={session_id}")
                turn.lines.append(_line({"type": "error", "error": _explain(e)}))
            else:
                raise
        finally:
            turn.done = True
            turn.changed.set()
            await asyncio.sleep(TURN_KEEP_S)
            if _TURNS.get(session_id) is turn:
                _TURNS.pop(session_id, None)

    turn.task = asyncio.ensure_future(pump())
    return turn


def turn_for(session_id: str) -> _Turn | None:
    return _TURNS.get(session_id)


def turn_outcome(session_id: str) -> dict:
    """How the turn ended, for a panel whose stream AND reattaches all failed:
    the error the turn wrote is worth more than the panel's "network error"
    (the 19:38 report: Vertex failed, the panel only saw the broken stream).
    A plain JSON GET, so it can succeed where a streamed fetch did not."""
    turn = _TURNS.get(session_id)
    if turn is None:
        return {"state": "unknown"}
    if not turn.done:
        return {"state": "running"}
    for line in reversed(turn.lines):
        try:
            ev = json.loads(line)
        except ValueError:
            continue
        if ev.get("type") == "error":
            return {"state": "error", "error": str(ev.get("error") or "")}
        if ev.get("type") == "done":
            return {"state": "done"}
    return {"state": "unknown"}


async def follow(turn: _Turn, after: int = 0) -> AsyncGenerator[str, None]:
    """Yield the turn's lines from index `after` on, waiting for new ones until
    the turn ends. A client that goes away only stops this generator; the
    turn itself goes on (중단 is POST /agent/stop)."""
    i = max(0, after)
    last_out = time.monotonic()
    while True:
        while i < len(turn.lines):
            yield turn.lines[i]
            i += 1
            last_out = time.monotonic()
        if turn.done:
            return
        turn.changed.clear()
        if i < len(turn.lines):
            continue
        try:
            await asyncio.wait_for(turn.changed.wait(), 1.0)
        except asyncio.TimeoutError:
            # The run loop pings on its own; this covers a reattach that
            # lands while the turn waits on something silent.
            if time.monotonic() - last_out >= PING_EVERY_S:
                last_out = time.monotonic()
                yield _line({"type": "ping"})


def _save_partial_history(session_id: str, prompt: str, partial: str, why: str,
                          since: int | None = None, captured: list | None = None) -> None:
    try:
        # The pruned/compacted form this turn started from is the one to keep:
        # re-reading the stored row would throw the pruning away, and the next
        # turn would prune the same chars again (seen twice in a row, §1-46).
        compacted = agent_mod.COMPACTED.pop(session_id, None)
        # A newer turn already wrote its history (this one was superseded and
        # outlived the wait): writing ours now would put a stale, cut-off
        # prompt on top of the conversation the user actually continued.
        if since is not None and _last_history_seq(session_id) != since:
            log.warn("partial history skipped session=%s: a newer turn wrote history first", session_id)
            return
        history = list(captured) if captured else (
            list(compacted) if compacted is not None else list(_history(session_id)))
        if captured:
            # A provider needs a result for each call. Preserve completed results
            # and explicitly mark interrupted calls as UNKNOWN, never as failed
            # or safe to repeat (a background job may still have saved images).
            outstanding = {}
            for message in history:
                for part in message.parts:
                    if isinstance(part, ToolCallPart):
                        outstanding[part.tool_call_id] = part
                    elif getattr(part, "part_kind", "") in ("tool-return", "retry-prompt"):
                        outstanding.pop(getattr(part, "tool_call_id", ""), None)
            if outstanding:
                history.append(ModelRequest(parts=[ToolReturnPart(
                    tool_name=p.tool_name, tool_call_id=p.tool_call_id,
                    content="INTERRUPTED: outcome unknown. Inspect existing files/jobs before retrying; do not assume no side effects.",
                ) for p in outstanding.values()]))
        else:
            history.append(ModelRequest(parts=[UserPromptPart(content=prompt)]))
        note = (partial + "\n\n" if partial and not captured else "") + f"(이 턴은 완료되지 못했습니다: {why})"
        history.append(ModelResponse(parts=[TextPart(content=note)]))
        history = dedupe_instructions(vision.scrub_history(drop_empty_replies(history)))
        _save_message(session_id, "history",
                      json.loads(ModelMessagesTypeAdapter.dump_json(history)))
        prune_history(session_id)
    except Exception as e2:  # noqa: BLE001 - best effort, never masks the real error
        log.warn("partial history save failed session=%s: %s", session_id, e2)


def _explain(e: Exception) -> str:
    """Turn a library failure into something the user can act on.

    The raw messages are accurate but describe the library's world, not the
    settings screen. The token-budget one in particular reads as a prompt
    problem when the fix is a number in the settings tab.
    """
    if isinstance(e, TurnStopped):
        return "중단됨"
    if type(e).__name__ == "UsageLimitExceeded":
        return ("이 턴의 한도에 도달해 멈췄습니다 (" + str(e)[:160] + "). 이어서 하려면 다시 말씀해 주세요; "
                "한도는 ⚙ → 에이전트 → 고급 설정에서 바꿀 수 있습니다.")
    raw = f"{type(e).__name__}: {e}"
    text = str(e)
    limit = config.section("agent").get("maxTokens")

    # A provider refusing a request field: say which, and the JSON that
    # stops it being sent, before anything else - the raw message names a
    # library parameter the user never typed.
    fix = providers.hint(text)
    if fix:
        return f"{raw[:400]}\n→ {fix}"

    if "token limit" in text.lower() or "max_tokens" in text.lower():
        # The turn's prompt and text so far are kept (_save_partial_history),
        # so "계속" picks up where it stopped - say that first: raising the
        # limit only helps the NEXT call, and "32000 이상" read as nonsense
        # to someone already at 32000.
        return (
            f"모델이 출력 토큰 한도({limit})를 답을 내기 전에 다 썼습니다. "
            "여기까지 한 작업은 대화에 남아 있으니 '계속 이어서 해주세요'라고 보내면 이어서 진행합니다.\n"
            "자주 반복되면: 사고(reasoning) 모델은 생각한 토큰도 출력으로 계산합니다 — "
            "설정 탭 → AI 에이전트에서 '최대 출력 토큰'을 지금보다 높게 올리거나, "
            "큰 파일은 여러 번에 나눠 쓰도록 요청해 주세요."
        )
    low = text.lower()
    if (config.section("agent").get("provider") or "") == "codex":
        from . import codexauth
        said = codexauth.explain(codexauth.error_text(e))
        if said:
            return said
    # The HTTP status when the library kept one (ModelHTTPError). A digit
    # search in the text matched token counts in a 400's body ("1429000").
    status = getattr(e, "status_code", None)
    if not isinstance(status, int):
        status = None
    if status == 402 or "in_flight_budget" in low:
        return _explain_402(getattr(e, "body", None), low, limit)
    if status == 401 or (status is None and "401" in text) or "unauthorized" in low or "api key" in low:
        return "모델 API 인증에 실패했습니다. 설정 탭에서 API Key를 확인해 주세요."
    if status == 429 or (status is None and "429" in text) or "rate limit" in low or "resource_exhausted" in low:
        return _explain_429(getattr(e, "body", None))
    if "timeout" in low or "timed out" in low:
        return "모델 응답이 시간 안에 오지 않았습니다. 지시를 짧게 나눠 주시거나 다시 시도해 주세요."
    # httpx's RemoteProtocolError: the peer closed mid-body (an idle keep-alive
    # the server dropped, a proxy cutting a long stream). Transient in every
    # observed case - say so instead of quoting the library's sentence.
    if ("peer closed connection" in low or "incomplete chunked read" in low
            or "remoteprotocolerror" in raw.lower() or "server disconnected" in low):
        return ("연결이 응답 도중 끊겼습니다 (일시적인 네트워크/프록시 문제일 가능성이 큽니다). "
                "같은 지시를 한 번 더 보내 주세요 — 진행하던 내용은 대화 기록에 남아 있습니다.")
    if "not found" in low and "model" in low:
        return "설정된 모델 이름을 찾지 못했습니다. 설정 탭에서 모델명을 확인해 주세요."
    # Two empty replies in a row (pydantic-ai's output retry). Gemini sends
    # nothing back with no reason given - most often when it will not
    # describe what the turn just showed it (an NSFW image, §1-122).
    if "exceeded maximum output retries" in low:
        return ("모델이 아무 내용 없는 빈 응답을 연달아 보냈습니다. "
                "Gemini 는 안전 필터에 걸린 내용(방금 본 성인 이미지 등)에 이유 없이 빈 답을 보내곤 합니다. "
                "여기까지 한 작업은 대화에 남아 있으니 '계속 이어서 해주세요'라고 보내 보시고, "
                "계속 반복되면 새 대화로 시작하거나 다른 모델로 바꿔 주세요.")
    return raw


def _provider_message(body: Any) -> str:
    """The provider's own sentence from an error body: OpenAI-style
    {"error": {"message"}}, Vertex's list of those, or a bare {"message"}."""
    if isinstance(body, list) and body:
        body = body[0]
    if isinstance(body, dict):
        inner = body.get("error")
        if isinstance(inner, dict):
            body = inner
        msg = body.get("message")
        if isinstance(msg, str):
            return msg.strip()
    return ""


def _explain_402(body: Any, low: str, limit: Any) -> str:
    """402 = the provider's prepaid credit. OpenRouter checks a request
    against the balance BEFORE running it, reserving the worst case (the
    whole prompt plus `max_tokens` of output): an Opus call over a long bot
    conversation could be refused with credit still left (2026-10-31 report,
    `in_flight_budget_exhausted`), and the raw body read as a Hina failure."""
    said = _provider_message(body)
    head = "모델 제공자의 크레딧(선불 잔액)이 이 요청에 모자라 요청이 거절됐습니다."
    if "in_flight" in low:
        head = ("OpenRouter 가 이 요청을 거절했습니다 (잔액이 있어도 생깁니다): 요청마다 '최대 비용'(지금 대화 전체 입력 + "
                f"최대 출력 토큰 {limit or ''}개분)을 미리 잡아 두는데, 같은 키로 아직 끝나지 않은 요청(방금 중단했거나 "
                "연결이 끊긴 요청도 OpenRouter 쪽에서는 끝날 때까지 돕니다)의 몫과 합친 금액이 동시 사용 한도를 넘었습니다. "
                "Hina 가 몇 번 기다렸다가 다시 보냈지만 풀리지 않았습니다. 실제로 그만큼 쓴 것은 아닙니다.")
    return (head + "\n"
            "여기까지 한 작업은 대화에 남아 있고, 이미 올라온 제안은 승인 목록에 그대로 있습니다.\n"
            "해결: 1~2분 뒤 '계속 이어서 해주세요'로 다시 보내 보세요. 반복되면 크레딧을 충전하거나, ⚙ → AI 에이전트에서 '최대 출력 토큰'을 낮추거나(예: 8000~16000), "
            "새 대화로 시작해 입력을 줄여 주세요. 비싼 모델(Opus 등)일수록 한 번에 잡히는 금액이 큽니다."
            + (f"\n(제공자 메시지: {said[:300]})" if said else ""))


def vertex_429_advice(base: str, model: str) -> str:
    """What to change after Vertex kept saying 429 through Hina's own waits
    (§1-128). Google: a 429 there is shared-capacity contention, not a fixed
    quota; the global endpoint pools capacity worldwide and is the least
    likely to 429, a multi-region one (us, eu) less so, a single region the
    most. Preview models sit outside the usage tiers. Usage tiers are set per
    organisation, so another key or project of the same account does not help."""
    m = re.search(r"/locations/([^/]+)/", base or "")
    loc = (m.group(1) if m else "global").lower()
    tips: list[str] = []
    if loc != "global":
        kind = "멀티 리전" if loc in ("us", "eu") else "단일 리전"
        tips.append(f"지금 리전이 '{loc}'({kind})입니다. ⚙ → AI 에이전트에서 프리셋을 편집해 'Vertex 리전'을 'global'로 바꾸면 "
                    "구글이 전 세계 용량을 묶어 배분해 429가 크게 줄어듭니다(구글 권장).")
    if "preview" in (model or "").lower():
        tips.append(f"'{model}'은 프리뷰 모델이라 공유 용량이 작습니다. 정식(GA) 모델로 바꾸면 덜 걸립니다.")
    tips.append("요청당 입력이 클수록 붐빌 때 밀리기 쉬우니, 반복되면 새 대화로 시작하거나 "
                "⚙ → 에이전트 → 자동 요약 기준을 낮춰 주세요.")
    return ("\n→ Vertex 의 429는 고정 할당량이 아니라 공유 용량이 순간적으로 붐빈다는 뜻입니다. "
            "Hina가 간격을 늘려 가며 자동으로 다시 보냈지만 계속 붐볐습니다.\n- " + "\n- ".join(tips))


def _explain_429(body: Any) -> str:
    """429 after the SDK's own retries. On Vertex it is a quota, not a burst:
    the same session failed again 14 minutes later in the report that led
    here, so "try again shortly" alone sends people round in a circle."""
    said = _provider_message(body)
    out = ("모델 쪽에서 요청 한도에 걸렸습니다 (자동 재시도 후에도 실패). "
           "여기까지 한 작업은 대화에 남아 있으니 1~2분 뒤 '계속 이어서 해주세요'라고 보내면 이어서 진행합니다.")
    if said:
        out += f"\n제공자 응답: {said[:300]}"
    base = (config.section("agent").get("baseUrl") or "").lower()
    if "aiplatform.googleapis.com" in base:
        out += vertex_429_advice(base, str(config.section("agent").get("model") or ""))
    else:
        out += " 잠시 후 다시 시도해 주세요. 계속되면 새 대화로 요청당 입력을 줄여 보세요."
    return out


# How often a tool call still being written reports its size (§1-103).
DRAFT_EVERY_S = 1.0


def _translate(ev: Any, acc: list[str], drafts: dict | None = None) -> list[str]:
    """pydantic-ai events -> our NDJSON vocabulary.

    Only what the panel renders is forwarded; the rest is dropped rather than
    passed through, so the wire format stays ours and a library upgrade cannot
    silently change what the client receives.
    """
    out = []
    if isinstance(ev, PartStartEvent):
        part = ev.part
        if isinstance(part, TextPart) and part.content:
            acc.append(part.content)
            out.append(_line({"type": "text", "text": part.content}))
        elif getattr(part, "tool_name", None):
            out.append(_line({"type": "tool", "name": part.tool_name}))
            if drafts is not None:
                args = getattr(part, "args", None)
                drafts[ev.index] = {"name": part.tool_name, "at": time.monotonic(),
                                    "chars": len(args) if isinstance(args, str) else 0}
    elif isinstance(ev, PartDeltaEvent):
        delta = ev.delta
        if isinstance(delta, TextPartDelta) and delta.content_delta:
            acc.append(delta.content_delta)
            out.append(_line({"type": "text", "text": delta.content_delta}))
        elif drafts is not None and type(delta).__name__ == "ToolCallPartDelta":
            # The model is still WRITING the call: 740 ids is minutes of
            # arguments before the tool runs and its card can appear, and the
            # panel showed nothing the whole time. Its size, once a second.
            d = drafts.setdefault(ev.index, {"name": "", "at": 0.0, "chars": 0})
            d["name"] = d["name"] or (getattr(delta, "tool_name_delta", None) or "")
            a = getattr(delta, "args_delta", None)
            d["chars"] += len(a) if isinstance(a, str) else len(json.dumps(a, ensure_ascii=False)) if a else 0
            now = time.monotonic()
            if now - d["at"] >= DRAFT_EVERY_S:
                d["at"] = now
                out.append(_line({"type": "toolDraft", "name": d["name"], "chars": d["chars"]}))
    else:
        name = type(ev).__name__
        if name == "FunctionToolCallEvent":
            part = getattr(ev, "part", None)
            out.append(_line({
                "type": "tool",
                "name": getattr(part, "tool_name", "?"),
                "args": _short(getattr(part, "args", None)),
            }))
        elif name == "FunctionToolResultEvent":
            content = getattr(getattr(ev, "part", None), "content", None)
            out.append(_line({"type": "toolResult", "result": _short(content)}))
    return out


def _short(v: Any, n: int = 300) -> str:
    if v is None:
        return ""
    v = vision.short_content(v)   # a binary part is a label, not its repr
    s = v if isinstance(v, str) else json.dumps(v, ensure_ascii=False, default=str)
    return s if len(s) <= n else s[:n] + " …"


def _session_cost(session_id: str) -> float | None:
    row = db.one(
        "SELECT SUM(cost_usd) AS c, COUNT(*) AS n, SUM(priced) AS p "
        "FROM cost_ledger WHERE session_id = ?", (session_id,)
    )
    if not row or not row["n"]:
        return None
    # If any call in the session was unpriced the total would understate itself;
    # say nothing rather than something wrong.
    if row["p"] != row["n"]:
        return None
    return float(row["c"] or 0)


def _line(obj: dict) -> str:
    return json.dumps(obj, ensure_ascii=False) + "\n"
