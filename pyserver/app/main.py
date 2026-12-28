"""HTTP surface.

An explicit route table plus one dispatcher, rather than decorated endpoints.
The wire behaviour - which routes exist, what is auth-exempt, what order the
checks run in - is then readable in one screen, and a black-box suite can be
written against it without reading any handler.

Order matters and is deliberate:
    OPTIONS  -> answered first, so preflight never needs auth
    404      -> decided BEFORE auth, so probing routes is not an oracle
    auth     -> token required by default; reach diagnostics always require it
    body cap -> before parsing, so a huge body cannot be used to spend memory

Concurrency: handlers touch SQLite and the filesystem, so they are plain `def`
and run in the threadpool; a slow disk read can never stall the event loop.
"""
from __future__ import annotations

import asyncio
import hmac
import os
import inspect
import json
import pathlib
import re
import sys
import threading
import time
import urllib.parse
import uuid
from collections import defaultdict, deque
from typing import Any, Callable

from fastapi import FastAPI, Request, Response
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool

from . import (chatfmt, config, db, files, log, nai, presets, session, skills, staging,
               store, websearch, workspace)
from . import actions, assets, catalog, charx, codexauth, conflicts, keys, permits, providers, snapshots, updater, vision
from . import agentnotes, assetrules, mcpaddon, mcpbridge, mcpserver, presence, studio, studiojob
from . import card as cardmod
from . import personas as personamod
from . import modules as modmod
from . import memory as mem

Handler = Callable[..., Any]


def _json(status: int, payload: Any, origin: str | None = None) -> Response:
    # Explicit charset: Starlette emits a bare application/json and some clients
    # then decode UTF-8 Korean as latin-1.
    #
    # no-store on every JSON reply: there is a caching CDN in front of at least
    # one real deployment (a Cloudflare tunnel with "ignore query string"
    # caching - 0.7.2 caught it serving one asset for every key). This is a
    # private API where every answer is per-request state, so nothing here may
    # ever be replayed from an intermediary.
    return Response(
        content=json.dumps(payload, ensure_ascii=False),
        status_code=status,
        media_type="application/json; charset=utf-8",
        headers={**config.cors_headers(origin), "Cache-Control": "no-store"},
    )


class ApiError(Exception):
    def __init__(self, status: int, message: str, **extra: Any) -> None:
        super().__init__(message)
        self.status = status
        self.payload = {"error": message, **extra}


# --- auth -------------------------------------------------------------------

_auth_fails: dict[str, deque] = defaultdict(deque)
_AUTH_WINDOW_S = 60
_AUTH_MAX_FAILS = 20
_claim_attempts: deque = deque()
_claim_lock = threading.Lock()


def _rate_limited(addr: str) -> bool:
    now = time.time()
    q = _auth_fails[addr]
    while q and now - q[0] > _AUTH_WINDOW_S:
        q.popleft()
    return len(q) >= _AUTH_MAX_FAILS


def _authorized(request: Request) -> tuple[bool, str]:
    addr = request.client.host if request.client else ""
    if config.direct_loopback(request) and (
        not config.REQUIRE_TOKEN or config.auth_migration_open()
    ):
        return True, addr
    presented = request.headers.get("authorization") or ""
    expected = f"Bearer {config.ensure_token()}"
    return hmac.compare_digest(presented, expected), addr


def h_auth_claim(arg: dict) -> dict:
    if not arg.get("_direct_loopback"):
        raise ApiError(403, "direct loopback required")
    with _claim_lock:
        now = time.monotonic()
        while _claim_attempts and now - _claim_attempts[0] >= 60:
            _claim_attempts.popleft()
        if len(_claim_attempts) >= 3:
            raise ApiError(429, "too many claim attempts")
        _claim_attempts.append(now)
        token = config.claim_auth_token()
    if token is None:
        raise ApiError(404, "no claim available")
    return {"token": token}


# --- argument helpers -------------------------------------------------------

def _char(arg: dict) -> str:
    key = str(arg.get("charKey") or arg.get("key") or "").strip()
    if not key:
        raise ApiError(400, "charKey is required")
    if workspace.info(key) is None:
        raise ApiError(404, f"unknown workspace: {key}")
    return key


def _scope(arg: dict) -> str:
    """Which file scope a request addresses.

    The global space is the default: the file routes serve everyone's one
    tree. `system: true` (plus a charKey) addresses a bot's SYSTEM directory
    instead - the frozen originals and machinery - and that view is read-only
    at the route level. It is a boolean rather than a `scope` string because
    `/lore` already spends that word on something else.
    """
    if arg.get("system"):
        return _char(arg)
    workspace.ensure_space()
    return files.SPACE


def _chat(arg: dict) -> str:
    key = str(arg.get("chatKey") or "").strip()
    if not key:
        raise ApiError(400, "chatKey is required")
    if store.chat_row(key) is None:
        raise ApiError(404, f"unknown chat: {key}")
    return key


def _int(arg: dict, name: str, default: int) -> int:
    raw = arg.get(name)
    if raw is None or raw == "":
        return default
    try:
        return int(raw)
    except (TypeError, ValueError):
        raise ApiError(400, f"{name} must be an integer")


# --- handlers ---------------------------------------------------------------

def agent_ready() -> bool:
    """Whether the agent can actually run.

    Shared by /health and /session so the two can never disagree - they already
    did once, and the panel believed the wrong one.
    """
    a = config.section("agent")
    if (a.get("provider") or "") == "codex":
        return bool((a.get("model") or "").strip()) and codexauth.logged_in()
    # The key is optional: a local endpoint takes none. A cloud endpoint
    # without one answers 401, and that error names the key.
    return bool((a.get("baseUrl") or "").strip()
                and (a.get("model") or "").strip())


def _install_kind() -> str:
    """How this backend is updated: 'docker' when the image owns the code
    (RISUHINA_DISABLE_SELF_UPDATE, set by the Dockerfile), else 'standard'
    (the in-app updater). The panel words its "backend is behind" hint by it."""
    return "docker" if updater.image_managed() else "standard"


def h_health(arg: dict) -> dict:
    auth = {"claimable": bool(arg.get("_direct_loopback") and config.auth_migration_open())}
    if db.REFUSED:
        # The signature stays, so the panel attaches and shows the reason.
        return {"service": "risu-hina", "version": config.VERSION, "ok": False,
                "error": db.REFUSED, "installKind": _install_kind(), "auth": auth,
                "clientIp": arg.get("_addr"),
                "loopback": config.is_loopback(arg.get("_addr") or ""),
                "tokenRequired": config.token_required_for(arg.get("_addr") or "")}
    return {
        # The signature the plugin checks before it is willing to attach a
        # bearer token (plan 7.1). Must stay stable.
        "service": "risu-hina",
        "version": config.VERSION,
        "ok": True,
        "auth": auth,
        "agentReady": agent_ready(),
        "clientIp": arg.get("_addr"),
        "loopback": config.is_loopback(arg.get("_addr") or ""),
        "tokenRequired": config.token_required_for(arg.get("_addr") or ""),
        "codexEnabled": config.codex_enabled(),
        # The agent runs on the user's ChatGPT plan: the panel says so by the
        # composer, with the usage link (SIWC UI guidelines).
        "chatgptPlan": (config.section("agent").get("provider") or "") == "codex",
        # The agent runs on GitHub Copilot: the panel shows its quotas by the composer.
        "copilot": "githubcopilot.com" in str(config.section("agent").get("baseUrl") or "").lower(),
        "workspaces": len(workspace.list_all()),
        "space": str(workspace.space_root()),
        # Cheap flags only: /health is polled. /mcp/status has the detail.
        "mcp": {"loaded": mcpaddon.loaded(), "mounted": mcpserver.mounted()},
        "installKind": _install_kind(),
    }


def h_config_get(arg: dict) -> dict:
    return {"config": config.redacted(), "keepSentinel": config.KEEP}


def h_vision(arg: dict) -> dict:
    return {**vision.status(), "keepSentinel": config.KEEP}


async def h_vision_test(arg: dict) -> dict:
    """The vision card's 테스트: the built-in sample or a chosen image, in the
    configured mode (the native probe writes its verdict)."""
    return await vision.test(str(arg.get("path") or "")[:500], str(arg.get("question") or "")[:300])


def h_websearch(arg: dict) -> dict:
    return {**websearch.status(), "keepSentinel": config.KEEP}


async def h_websearch_test(arg: dict) -> dict:
    """One real search in the configured mode, for the settings card. In
    native mode this is the probe that finds (and remembers) the shape."""
    q = str(arg.get("query") or "RisuAI 최신 릴리스 버전").strip()[:200]
    return await websearch.test(q)


def h_config_set(arg: dict) -> dict:
    patch = arg.get("config")
    if not isinstance(patch, dict):
        raise ApiError(400, "config must be an object")
    try:
        return {"config": config.update(patch)}
    except ValueError as e:
        raise ApiError(400, str(e))


def h_config_test(arg: dict) -> dict:
    """Prove the configured agent credentials actually work.

    Plain completion and tool calling are checked separately because they fail
    independently: a gateway that answers prose but drops `tools` would
    otherwise only surface later, as an agent that "never uses its tools".
    """
    import httpx

    # `section` picks which preset is probed: the editing agent (default) or
    # the search agent - the same test, the same result shape, for both.
    section = "agent_search" if str(arg.get("section") or "") in ("agent_search", "search") else "agent"
    agent = config.section(section)
    # The subscription preset has neither a baseUrl nor a key - the agent goes
    # through codexauth - so the generic check below would refuse a setup that
    # chats perfectly well. It gets its own probe over the same client.
    if (agent.get("provider") or "") == "codex":
        return _config_test_codex(agent)
    base = (agent.get("baseUrl") or "").rstrip("/")
    key = agent.get("apiKey") or ""
    model = agent.get("model") or ""
    if not (base and model):
        return {"ok": False, "stage": "config", "error": "baseUrl · model 이 필요합니다 (API 키는 로컬 LLM 처럼 키가 없는 주소면 비워도 됩니다)"}

    try:
        base, key = keys.runtime(base, key)
    except ValueError as e:
        return {"ok": False, "stage": "auth", "error": str(e)}
    # Vertex addresses a model as <publisher>/<model>; a bare name is a 400
    # from the endpoint, not from the model. Qualify it the same way the agent
    # does so the test measures the request the agent will make.
    model = providers.model_for(base, model)
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    # The same request the agent will make: the plan decides the API
    # (chat/completions or responses), the cap field, and what not to send.
    plan = presets.plan(section)
    responses = plan.api == "responses"
    url = base + ("/responses" if responses else "/chat/completions")
    extra = plan.raw
    # extra_headers is an HTTP header map, not a body field: it used to ride in
    # the JSON body, so a header the preset set (x-opencode-session) never
    # reached the provider and the test failed where the agent would not.
    headers = providers.merge_headers(
        {**headers, **(extra.pop("extra_headers", None) or {})},
        providers.auto_headers(base, "risu-hina-test"))
    if responses:
        extra.pop("reasoning", None)   # the test wants a short answer, not a thought
        extra["max_output_tokens"] = min(int(extra.get("max_output_tokens") or 4096), 4096)
    else:
        for cap in ("max_tokens", "max_completion_tokens"):
            if cap in extra:
                extra[cap] = min(int(extra[cap]), 4096)
    # The test asks two one-line questions; a reasoning setting meant for real
    # work ("high") turned the tool round into a minute-plus think and a
    # ReadTimeout. The probe is about reachability and tool plumbing, not depth.
    if "reasoning_effort" in extra:
        extra["reasoning_effort"] = "low"
    note = " · ".join(plan.notes)

    def with_hint(err: str) -> str:
        fix = providers.hint(err)
        return f"{err}\n→ {fix}" if fix else err

    def body_of(r) -> dict:
        """The JSON body, or a ValueError that names what actually came back.

        A bare JSONDecodeError hides the two common misconfigurations: a host
        that only redirects (api.ollama.com -> ollama.com, which httpx does not
        follow, so a 301 with an empty body reached `r.json()`), and a baseUrl
        that lands on an HTML page. Both used to surface as "Expecting value:
        line 1 column 1", which points at nothing the user can change.
        """
        if 300 <= r.status_code < 400:
            where = r.headers.get("location") or "(Location 헤더 없음)"
            if where.endswith("/chat/completions"):
                where = where[: -len("/chat/completions")]
            raise ValueError(
                f"HTTP {r.status_code} 리다이렉트 → {where} — baseUrl 을 이 주소로 바꿔 주세요")
        if r.status_code >= 400:
            # The provider's own words first - they name the field - then ours.
            # Sanitised: an upstream error body can echo the key back.
            raise ValueError(f"HTTP {r.status_code}: {_scrub(r.text[:200], key)}")
        try:
            data = r.json()
        except ValueError:
            ctype = r.headers.get("content-type") or "?"
            raise ValueError(
                f"응답이 JSON 이 아닙니다 (HTTP {r.status_code}, {ctype}): "
                f"{_scrub(r.text[:120].strip(), key) or '(빈 본문)'} — baseUrl 이 OpenAI 호환 "
                f"엔드포인트(…/v1)인지 확인해 주세요")
        if not isinstance(data, dict):
            raise ValueError(f"응답이 객체가 아닙니다: {_scrub(str(data)[:120], key)}")
        return data

    ask = "Reply with exactly: PONG"
    try:
        if responses:
            r = httpx.post(url, headers=headers, timeout=110, json={
                "model": model, "input": [{"role": "user", "content": ask}], **extra})
        else:
            r = httpx.post(url, headers=headers, timeout=110, json={
                "model": model, "messages": [{"role": "user", "content": ask}], **extra})
        data = body_of(r)
        usage = data.get("usage") or {}
    except ValueError as e:
        return {"ok": False, "stage": "completion", "error": with_hint(str(e)), "api": plan.api, "note": note}
    except Exception as e:
        return {"ok": False, "stage": "completion", "error": _scrub(f"{type(e).__name__}: {e}", key),
                "api": plan.api, "note": note}

    fn = {"name": "read_turns", "description": "Read chat turns by index range.",
          "parameters": {"type": "object",
                         "properties": {"start": {"type": "integer"}, "end": {"type": "integer"}},
                         "required": ["start", "end"]}}
    ask = TOOL_ASK
    answer = ""

    def tool_round(choice: Any) -> list:
        nonlocal answer
        if responses:
            r = httpx.post(url, headers=headers, timeout=110, json={
                "model": model, "input": [{"role": "user", "content": ask}],
                "tools": [{"type": "function", **fn}], "tool_choice": choice, **extra})
            out = body_of(r).get("output") or []
            answer = " ".join(
                str(c.get("text") or "") for o in out if isinstance(o, dict) and o.get("type") == "message"
                for c in (o.get("content") or []) if isinstance(c, dict))
            return [o for o in out if isinstance(o, dict) and o.get("type") == "function_call"]
        r = httpx.post(url, headers=headers, timeout=110, json={
            "model": model, "messages": [{"role": "user", "content": ask}],
            "tools": [{"type": "function", "function": fn}], "tool_choice": choice, **extra})
        m = ((body_of(r).get("choices") or [{}])[0].get("message") or {})
        answer = str(m.get("content") or "")
        return m.get("tool_calls") or []

    try:
        # "required" is the honest probe - the question is whether tools reach
        # the model at all, not whether it feels like using one. A gateway
        # that only knows "auto" answers 400; then auto it is.
        try:
            calls = tool_round("required")
        except ValueError as e:
            if "tool_choice" not in str(e).lower() and "required" not in str(e).lower():
                raise
            calls = tool_round("auto")
    except ValueError as e:
        return {"ok": False, "stage": "tools", "error": with_hint(str(e)), "api": plan.api, "note": note}
    except Exception as e:
        return {"ok": False, "stage": "tools", "error": _scrub(f"{type(e).__name__}: {e}", key),
                "api": plan.api, "note": note}

    return {
        "ok": bool(calls),
        "stage": "done",
        "model": model,
        "api": plan.api,
        "note": note,
        "toolCalls": len(calls),
        "usage": ({"in": usage.get("input_tokens"), "out": usage.get("output_tokens")} if responses
                  else {"in": usage.get("prompt_tokens"), "out": usage.get("completion_tokens")}),
        "error": None if calls else _no_calls(answer),
    }


TOOL_ASK = "Use the read_turns tool to read turns 3 through 5. Call the tool rather than answering in prose."


def _no_calls(answer: str) -> str:
    """Why a tool round came back empty, with what the model said instead -
    a text answer means the gateway dropped `tools`; nothing at all usually
    means the response shape is not what the plan expected."""
    said = _scrub(answer.strip().replace("\n", " ")[:160], "")
    return ("모델이 tool_calls 를 돌려주지 않습니다 — 에이전트가 동작할 수 없습니다"
            + (f". 대신 텍스트로 답했습니다: “{said}”" if said else ". 텍스트도 없는 빈 응답입니다 (응답 형식이 계획과 다를 수 있습니다)"))


def _config_test_codex(agent: dict) -> dict:
    """The connection test for the OpenAI subscription preset.

    Same two probes as the endpoint test (a plain answer, then a tool call),
    but through `codexauth.client()` - the exact client the agent runs on, so
    what passes here is what chats. Runs its own event loop: the handler is
    sync and lives on the threadpool, where no loop is running.
    """
    import asyncio

    model = agent.get("model") or ""
    if not model:
        return {"ok": False, "stage": "config", "error": "ChatGPT 요금제 프리셋에 모델 이름이 필요합니다 (프리셋 편집에서 모델 목록을 눌러 고르세요)"}
    if not codexauth.logged_in():
        return {"ok": False, "stage": "config",
                "error": "ChatGPT 로그인이 필요합니다 (⚙ → API 키 → ChatGPT 요금제)"}

    fn = {"type": "function", "name": "read_turns", "description": "Read chat turns by index range.",
          "parameters": {"type": "object",
                         "properties": {"start": {"type": "integer"}, "end": {"type": "integer"}},
                         "required": ["start", "end"]}}
    # Instructions, not a system message: the ChatGPT-plan route refuses those.
    instructions = "You are a helpful assistant. Follow the user's instruction exactly."

    async def run() -> dict:
        c = codexauth.client()
        stage = "completion"
        try:
            r = await c.responses.create(
                model=model, instructions=instructions,
                input=[{"role": "user", "content": "Reply with exactly: PONG"}])
            usage = getattr(r, "usage", None)
            stage = "tools"

            async def tool_round(choice: Any):
                r2 = await c.responses.create(
                    model=model, instructions=instructions,
                    input=[{"role": "user", "content": TOOL_ASK}],
                    tools=[fn], tool_choice=choice)
                return [o for o in (getattr(r2, "output", None) or []) if getattr(o, "type", "") == "function_call"], \
                    str(getattr(r2, "output_text", "") or "")

            try:
                calls, answer = await tool_round("required")
            except Exception as e:  # noqa: BLE001 - a backend that only knows auto
                if "tool_choice" not in str(e).lower():
                    raise
                calls, answer = await tool_round("auto")
        except Exception as e:  # noqa: BLE001 - reported, not raised
            said = codexauth.explain(codexauth.error_text(e))
            return {"ok": False, "stage": stage,
                    "error": (said or f"{type(e).__name__}: {e}")[:600],
                    "api": "responses", "note": "ChatGPT 요금제"}
        return {
            "ok": bool(calls),
            "stage": "done",
            "model": model,
            "api": "responses",
            "note": "ChatGPT 요금제",
            "toolCalls": len(calls),
            "usage": {"in": getattr(usage, "input_tokens", None), "out": getattr(usage, "output_tokens", None)},
            "error": None if calls else _no_calls(answer),
        }

    return asyncio.run(run())


def _scrub(text: str, secret: str) -> str:
    return text.replace(secret, "***") if secret else text


def h_logs(arg: dict) -> dict:
    """Recent server log, for a bug report.

    Deliberately not a file path: by the time someone needs this they are
    looking at a panel, possibly on a phone over Tailscale, and telling them to
    go and find server.log on the host is not an answer. The panel shows it and
    offers to copy it.
    """
    lines = log.recent(_int(arg, "limit", 300), str(arg.get("level") or ""))
    return {
        "lines": lines,
        "count": len(lines),
        "debug": log.DEBUG,
        "version": config.VERSION,
        "dataDir": str(config.DATA_DIR),
        "port": config.PORT,
    }


def h_diag(arg: dict) -> dict:
    """One block a user can paste into a bug report.

    Everything needed to place a failure - versions, what is configured, how
    much is stored - and nothing that identifies a person or leaks a key. The
    counts are shapes, not contents.
    """
    agent_cfg = config.section("agent")
    counts = {}
    for table in ("characters", "chats", "turns", "memories", "skills",
                  "agent_presets", "sessions", "pending_actions", "asset_blobs", "char_assets"):
        try:
            r = db.one(f"SELECT COUNT(*) AS n FROM {table}")
            counts[table] = int(r["n"]) if r else 0
        except Exception:  # noqa: BLE001 - a missing table is itself the answer
            counts[table] = -1
    return {
        "service": config.APP_NAME,
        "version": config.VERSION,
        "python": sys.version.split()[0],
        "platform": sys.platform,
        "debug": log.DEBUG,
        "agentReady": agent_ready(),
        "agent": {
            "model": agent_cfg.get("model") or "",
            "baseUrlHost": urllib.parse.urlparse(agent_cfg.get("baseUrl") or "").hostname or "",
            "hasKey": bool(agent_cfg.get("apiKey")),
            "maxTokens": agent_cfg.get("maxTokens"),
            "reasoning": agent_cfg.get("reasoning") or "",
            "cache": bool(agent_cfg.get("cache")),
            "flex": bool(agent_cfg.get("flex")),
        },
        "webSearch": websearch.configured(),
        "vision": vision.ready(),
        "assets": assets.summary_for_diag(),
        "counts": counts,
        "routes": len(ROUTES),
        # The settings cards only want the path; walking 20,000 files took
        # 3.5 s and they asked twice on every open. The bug-report block
        # (정보 · 로그) still gets the sizes.
        "space": _space_diag(walk=str(arg.get("space") or "1") != "0"),
    }


def _space_diag(walk: bool = True) -> dict:
    root = workspace.space_root()
    areas: dict[str, dict] = {}
    for a in (("projects", "studio", "hina") if walk else ()):
        d = root / a
        n = size = 0
        if d.is_dir():
            for f in d.rglob("*"):
                if f.is_file():
                    try:
                        size += f.stat().st_size
                    except OSError:
                        continue
                    n += 1
        areas[a] = {"count": n, "size": size}
    return {"path": str(root), "areas": areas, "migrated": db.has_migration("space_v1")}


# --- M0: asset-transfer measurement (bot-edit plan, milestone 0) -------------

def h_diag_asset_echo(arg: dict) -> dict:
    """Receive an asset batch, count it, discard it.

    Measures the plugin->backend transfer path (readImage -> base64 -> POST)
    before the real asset store exists. Nothing touches disk. The address the
    backend saw goes back in the response: the user's own IP means a direct
    fetch, a hub address means the request was relayed - the two paths have
    very different bandwidth and privacy stories, and this is how they are
    told apart.
    """
    import base64
    items = arg.get("items")
    if not isinstance(items, list):
        raise ApiError(400, "items must be a list")
    t0 = time.time()
    total = 0
    bad: list[str] = []
    for it in items:
        row = it if isinstance(it, dict) else {}
        try:
            total += len(base64.b64decode(str(row.get("data") or ""), validate=True))
        except (ValueError, TypeError):
            bad.append(str(row.get("key") or "?"))
    return {
        "items": len(items),
        "bytes": total,
        "decodeMs": int((time.time() - t0) * 1000),
        "badItems": bad,
        "addr": str(arg.get("_addr") or ""),
    }


_RS_HUB = "https://sv.risuai.xyz/rs/"
# Only the exact content-addressed shape may leave this server as a probe.
_RS_KEY = re.compile(r"assets/[0-9a-f]{16,64}\.[A-Za-z0-9]{1,8}")


def h_diag_rs_probe(arg: dict) -> dict:
    """Can this backend pull an asset straight from the RisuAI hub?

    Web-mainline client code fetches `<hub>/rs/assets/<hash>.<ext>` without
    credentials, but whether the server actually gates it is unknowable from
    client source alone. If this returns 200 for an account-synced bot, the
    plugin only ever needs to send key lists and the backend downloads the
    content itself - no browser bandwidth at all.
    """
    import httpx
    key = str(arg.get("key") or "").strip()
    if not _RS_KEY.fullmatch(key):
        raise ApiError(400, "key must look like assets/<hash>.<ext>")
    t0 = time.time()
    try:
        r = httpx.get(_RS_HUB + key, timeout=30, follow_redirects=True)
        return {
            "key": key,
            "status": r.status_code,
            "bytes": len(r.content),
            "contentType": r.headers.get("content-type", ""),
            "ms": int((time.time() - t0) * 1000),
        }
    except Exception as e:  # noqa: BLE001 - the failure itself is the finding
        return {"key": key, "error": f"{type(e).__name__}: {e}",
                "ms": int((time.time() - t0) * 1000)}


# --- M2: the asset store ------------------------------------------------------

def h_assets_manifest(arg: dict) -> dict:
    """The plugin says what the bot references; the store says what it lacks."""
    ck = _char(arg)
    try:
        return assets.manifest(ck, arg.get("refs") or [], hub_pull=bool(arg.get("hubPull")))
    except assets.AssetError as e:
        raise ApiError(400, str(e))


def h_assets_upload(arg: dict) -> dict:
    try:
        return assets.upload(arg.get("items"))
    except assets.AssetError as e:
        raise ApiError(400, str(e))


def h_assets_fail(arg: dict) -> dict:
    keys = arg.get("keys")
    if not isinstance(keys, list):
        raise ApiError(400, "keys must be a list")
    return {"marked": assets.mark_failed([str(k) for k in keys], str(arg.get("reason") or "host read failed"))}


def h_assets_status(arg: dict) -> dict:
    return assets.status(_char(arg))


def h_assets_list(arg: dict) -> dict:
    return assets.listing(_char(arg))


def h_assets_gc(arg: dict) -> dict:
    days = arg.get("days")
    return assets.gc(None if days in (None, "") else float(days))


def h_assets_usage(arg: dict) -> dict:
    """The image store split live / snapshot-only / orphan (§1-103)."""
    return assets.usage()


def h_assets_blob(arg: dict) -> Any:
    raise ApiError(500, "assets/blob must be dispatched directly")


# --- M2: charx ------------------------------------------------------------------

def h_charx_preview(arg: dict) -> dict:
    try:
        return charx.preview(_char(arg))
    except charx.CharxError as e:
        raise ApiError(409, str(e))


def h_charx_build(arg: dict) -> dict:
    """Assemble out/<name>.charx from the working card and the store. A
    refusal over missing assets is a 409 with the list, not an exception."""
    ck = _char(arg)
    try:
        r = charx.build(ck, allow_missing=bool(arg.get("allowMissing")),
                        filename=str(arg.get("name") or "") or None)
    except charx.CharxError as e:
        raise ApiError(409, str(e))
    if not r.get("ok"):
        raise ApiError(409, "에셋이 빠져 있어 charx 를 만들지 않았습니다", **r)
    return r


def h_file_download(arg: dict) -> Any:
    raise ApiError(500, "files/download must be dispatched directly")


def h_file_thumb(arg: dict) -> Any:
    raise ApiError(500, "files/thumb must be dispatched directly")


def h_file_stat(arg: dict) -> dict:
    """Size and, for a PNG/JPEG/WebP, the pixel size of one space file.

    The studio's reference audit used to download every multi-MB charref to
    read the 8 bytes of its PNG header (§1-55).
    """
    try:
        target = files._resolve(_scope(arg), str(arg.get("path") or ""))
    except files.FileError as e:
        raise ApiError(400, str(e))
    if not target.is_file():
        raise ApiError(404, "no such file", path=arg.get("path"))
    st = target.stat()
    out: dict[str, Any] = {"path": arg.get("path"), "size": st.st_size, "modified": st.st_mtime,
                           "width": 0, "height": 0, "format": ""}
    try:
        with target.open("rb") as f:
            head = f.read(32)
        if head[:8] == b"\x89PNG\r\n\x1a\n" and len(head) >= 24:
            out["format"] = "png"
            out["width"] = int.from_bytes(head[16:20], "big")
            out["height"] = int.from_bytes(head[20:24], "big")
        else:
            from PIL import Image  # optional dependency: pillow
            with Image.open(target) as im:
                out["format"] = (im.format or "").lower()
                out["width"], out["height"] = im.size
    except Exception:  # noqa: BLE001 - not an image, or no Pillow: size alone
        pass
    return out


def h_assets_adopt(arg: dict) -> dict:
    """The plugin saved a workspace file into RisuAI; record the key here."""
    ck = _char(arg)
    try:
        if arg.get('sourceKey'):
            source = str(arg['sourceKey'])
            if not source.startswith(assets.PENDING_PREFIX):
                raise assets.AssetError('미반영 에셋 키가 필요합니다')
            stored = assets.read_bytes(source)
            if stored is None:
                raise assets.AssetError('미반영 이미지 사본을 찾지 못했습니다')
            return assets.store_bytes(str(arg.get('key') or ''), stored[0])
        return assets.adopt(ck, str(arg.get("key") or ""), str(arg.get("path") or ""),
                            name=str(arg.get("name") or ""), field=str(arg.get("field") or "additional"))
    except (assets.AssetError, files.FileError) as e:
        raise ApiError(400, str(e))


def _plugin_file() -> "pathlib.Path | None":
    """The newest built plugin, wherever this install keeps it.

    Two locations because there are two situations. A deployment drops the file
    into `data/plugin/`, which survives a version swap. A checkout has it in
    `plugin/dist/`, and during development that is the one that is current.
    Newest wins, so a developer never serves yesterday's build by accident.
    """
    install = pathlib.Path(__file__).resolve().parent.parent.parent
    roots = [
        install / "plugin",          # where a release unpacks it
        config.DATA_DIR / "plugin",  # where an operator may have dropped it
        install / "plugin" / "dist", # a checkout
    ]
    found: list[pathlib.Path] = []
    for root in roots:
        try:
            # Case-insensitively, and both naming shapes. A release ships
            # `Risu.Hina.Plugin.js` - no version, because
            # releases/latest/download needs a name that does not change - and
            # a dev build is `risu-hina-<ver>.js`. Matching one of them meant
            # /plugin.js served nothing on exactly the installs that had it.
            found.extend(f for f in root.glob("*.js")
                         if f.is_file() and f.name.lower().replace(".", "-").startswith("risu-hina"))
        except OSError:
            continue
    if not found:
        return None
    return max(found, key=lambda f: f.stat().st_mtime)


def h_plugin_info(arg: dict) -> dict:
    f = _plugin_file()
    if f is None:
        return {"available": False,
                "hint": "빌드된 플러그인 파일이 없습니다 (data/plugin/ 또는 plugin/dist/)"}
    version = ""
    try:
        head = f.read_text(encoding="utf-8", errors="replace")[:512]
        for line in head.splitlines():
            if line.startswith("//@version"):
                version = line.split(None, 1)[1].strip() if " " in line else ""
                break
    except OSError:
        pass
    return {"available": True, "file": f.name, "version": version,
            "size": f.stat().st_size, "url": "/plugin.js"}


async def h_plugin_js(arg: dict) -> Any:
    """Serve the built plugin so RisuAI's own updater can fetch it.

    Auth-exempt on purpose: the update check is made by RisuAI itself, which
    knows nothing about our bearer token. What it serves is the plugin the user
    already installed - it holds no key and no token, those live in RisuAI's
    plugin storage - so the exposure is the code, which they have anyway.
    Binding stays loopback by default regardless.
    """
    raise ApiError(500, "plugin.js must be dispatched directly")


def h_update_check(arg: dict) -> dict:
    return updater.check()


def h_update_apply(arg: dict) -> dict:
    """Install the latest release, then leave for the launcher to restart us.

    The response is sent before the exit: a client that gets no reply cannot
    tell "installed, restarting" from "crashed mid-install", and those need
    very different reactions.
    """
    try:
        out = updater.apply()
    except updater.UpdateError as e:
        raise ApiError(400, str(e))
    if out.get("updated"):
        _schedule_restart()
    return out


def _schedule_restart() -> None:
    """Exit shortly, so the HTTP response is flushed first."""
    import threading
    threading.Timer(1.5, updater.restart_now).start()


def _client_detail(detail: Any) -> str:
    """A client event's detail, with its strings kept.

    `log.shape` hides string contents on purpose - a request body can be a
    transcript. A plugin event's detail is the opposite case: the error text
    IS the evidence, and `agent stream error {error=str(71)}` was a log line
    that answered nothing. Strings are shown (trimmed), everything else keeps
    the shape treatment, secrets stay redacted.
    """
    if isinstance(detail, str):
        return repr(detail[:400])
    if isinstance(detail, dict):
        parts = []
        for k, v in list(detail.items())[:12]:
            if any(h in str(k).lower() for h in log.SECRET_HINTS):
                parts.append(f"{k}=<redacted>")
            elif isinstance(v, str):
                parts.append(f"{k}={v[:400]!r}")
            else:
                parts.append(f"{k}={log.shape(v)}")
        return "{" + ", ".join(parts) + "}"
    return log.shape(detail)


def h_clientlog(arg: dict) -> dict:
    """Plugin-side events, funnelled into the server log.

    The plugin runs in a sandboxed iframe whose console the developer cannot
    see without the user opening devtools and copying it out. Routing its
    errors and notable actions here is what makes a bug report a log line
    instead of a screenshot.
    """
    level = str(arg.get("level") or "info").lower()
    event = str(arg.get("event") or "")[:200]
    detail = arg.get("detail")
    line = f"[plugin] {event}" + (f" {_client_detail(detail)}" if detail is not None else "")
    if level == "error":
        log.error(line)
        if isinstance(detail, dict) and detail.get("stack"):
            log.error("[plugin] stack: %s", str(detail["stack"])[:2000])
    elif level == "warn":
        log.warn(line)
    elif level == "debug":
        log.debug(line)
    else:
        log.info(line)
    return {"ok": True}


# --- agent ------------------------------------------------------------------

def h_session_create(arg: dict) -> dict:
    tk = _chat(arg)
    return session.create(tk, str(arg.get("title") or ""))


def h_session_move(arg: dict) -> dict:
    """Carry a conversation to the chat the panel has open now (session.move)."""
    tk = _chat(arg)
    try:
        return session.move(str(arg.get("sessionId") or ""), tk)
    except LookupError as e:
        raise ApiError(404, str(e))
    except ValueError as e:
        raise ApiError(409, str(e))


def h_session_get(arg: dict) -> dict:
    """Session state for the agent panel.

    One response shape for both branches. The first version returned early when
    no session existed yet and that branch omitted `agentReady`, so the panel
    read undefined as false and announced "credentials not configured" on every
    first open - while the settings tab's connection test passed, because it
    asked a different endpoint.
    """
    tk = _chat(arg)
    want = str(arg.get("sessionId") or "")
    s = session.load(want) if want else session.latest(tk)
    if want and s is not None:
        s = db.one("SELECT * FROM sessions WHERE id = ?", (want,))
    # `limit` = the LAST n shown messages (a phone asks for 40); `messagesTotal`
    # tells the panel whether there is more to page in (§1-55).
    try:
        limit = int(arg.get("limit") or 0)
    except (TypeError, ValueError):
        limit = 0
    out: dict[str, Any] = {
        "session": None,
        "messages": [],
        "messagesTotal": 0,
        "staged": staging.pending(tk),
        "agentReady": agent_ready(),
        "webSearch": websearch.configured(),
        "vision": vision.ready(),
    }
    if s is not None:
        if s["chat_key"] != tk:
            raise ApiError(404, "이 챗의 대화가 아닙니다")
        out["session"] = {"sessionId": s["id"], "chatKey": s["chat_key"], "title": s["title"]}
        out["messages"] = session.messages(s["id"], limit or None)
        out["messagesTotal"] = session.messages_total(s["id"])
        from . import workplan
        out["plan"] = workplan.get(s["id"])
    return out


async def h_chat(arg: dict) -> Any:
    """Streaming is handled in the dispatcher; this only validates."""
    raise ApiError(500, "streaming route must be dispatched directly")


def h_workplan_get(arg: dict) -> dict:
    return h_workplan({k: v for k, v in arg.items() if k in ('sessionId', 'chatKey')})


def h_workplan(arg: dict) -> dict:
    from . import workplan
    sid = str(arg.get("sessionId") or "")
    found = session.load(sid)
    if found is None or found['chatKey'] != _chat(arg):
        raise ApiError(404, "이 챗의 대화가 아닙니다")
    if "mode" in arg:
        if sid in session._ACTIVE:
            raise ApiError(409, "실행을 중단한 뒤 모드를 전환해 주세요")
        try:
            return workplan.save(sid, int(arg.get("revision", -1)), mode=arg['mode'])
        except (ValueError, TypeError) as e:
            raise ApiError(409, str(e))
    return workplan.get(sid)


def h_sessions(arg: dict) -> dict:
    """All agent conversations for this chat."""
    return {"sessions": session.list_all(_chat(arg))}


def h_sessions_all(arg: dict) -> dict:
    """Every chat's agent conversations, for 정보·로그 → AI 대화 목록."""
    limit = max(1, min(500, int(arg.get("limit") or 50)))
    rows = session.list_everywhere(str(arg.get("q") or ""), limit + 1, int(arg.get("offset") or 0))
    return {"sessions": rows[:limit], "hasMore": len(rows) > limit}


def h_session_delete(arg: dict) -> dict:
    """Delete one AI conversation (정보·로그 → AI 대화 목록)."""
    try:
        return session.delete(str(arg.get("sessionId") or ""))
    except LookupError as e:
        raise ApiError(404, str(e))
    except ValueError as e:
        raise ApiError(409, str(e))


def h_staged(arg: dict) -> dict:
    return {"staged": staging.pending(_chat(arg))}


def h_approve(arg: dict) -> dict:
    tk = _chat(arg)
    approve = arg.get("approve") is not False
    if approve and arg.get('mode') in ('bot', 'studio'):
        raise ApiError(400, '챗 수정 승인은 챗 편집 모드에서만 가능합니다.')
    if arg.get("batchId"):
        n = staging.decide_batch(str(arg["batchId"]), approve)
    elif isinstance(arg.get("ids"), list):
        n = staging.decide([str(i) for i in arg["ids"]], approve)
    elif arg.get("all"):
        n = staging.decide([i["id"] for i in staging.pending(tk)], approve)
    else:
        raise ApiError(400, "ids[] · batchId · all 중 하나가 필요합니다")

    if not approve:
        return {"decided": n, "approved": False}

    # Approval and application are one user action, so applying here keeps the
    # client from having to sequence two calls and handle a half-done state.
    _checkpoint(tk, "에이전트 제안 적용 직전", kind="auto")
    out = staging.apply_approved(tk)
    if out["conflicts"]:
        raise ApiError(409, "승인 이후 턴이 바뀌어서 적용하지 않았습니다", conflicts=out["conflicts"])
    return {"decided": n, "approved": True, **out}


def h_staged_clear(arg: dict) -> dict:
    return {"cleared": staging.clear(_chat(arg))}


def h_cost(arg: dict) -> dict:
    tk = _chat(arg)
    rows = db.query(
        "SELECT model, SUM(in_tokens) AS i, SUM(out_tokens) AS o, SUM(cost_usd) AS c, "
        "COUNT(*) AS n, SUM(priced) AS p FROM cost_ledger WHERE chat_key = ? GROUP BY model",
        (tk,),
    )
    return {"byModel": [dict(r) for r in rows]}


# --- workspace files --------------------------------------------------------

def h_files(arg: dict) -> dict:
    scope = _scope(arg)
    # The panel's "이 봇만" filter needs the bot's folder name under projects/
    # and hina/ - pinned in bots.json, so it is asked for, not guessed.
    bot = str(arg.get("bot") or "")
    folder = ""
    if bot:
        try:
            folder = workspace.bot_folder(bot)
        except workspace.WorkspaceError:
            folder = ""
        if folder and scope == files.SPACE:
            # The tab focuses this folder and uploads land in it: a bot that
            # had never written anything had none, so the tree stayed on
            # projects/ and uploads went to the top level.
            (workspace.ensure_space() / "projects" / folder).mkdir(parents=True, exist_ok=True)
    out = files.listing(scope, str(arg.get("prefix") or ""), bool(arg.get("hidden")))
    if bot:
        out["botFolder"] = folder
    return out


def h_files_outputs(arg: dict) -> dict:
    return files.outputs(_scope(arg))


def h_file_read(arg: dict) -> dict:
    try:
        return files.read(_scope(arg), str(arg.get("path") or ""))
    except files.FileError as e:
        raise ApiError(400, str(e))


def h_file_text(arg: dict) -> dict:
    try:
        content = arg.get("content")
        if "content" in arg and not isinstance(content, str):
            raise files.FileError("content는 텍스트여야 합니다")
        scope = _write_scope(arg) if content is not None else _scope(arg)
        return files.edit_text(scope, str(arg.get("path") or ""), content, str(arg.get("revision") or ""))
    except files.FileError as e:
        raise ApiError(400, str(e))


def _write_scope(arg: dict) -> str:
    """The scope a write may address: the SYSTEM view is read-only here."""
    scope = _scope(arg)
    if scope != files.SPACE:
        raise ApiError(403, "시스템 영역은 읽기 전용입니다")
    return scope


def h_file_upload(arg: dict) -> dict:
    into = str(arg.get("dir") or "")
    bot = str(arg.get("bot") or "")
    if not into and bot:
        # No folder named: the open bot's project folder, not projects/ itself.
        try:
            into = "projects/" + workspace.bot_folder(bot)
        except workspace.WorkspaceError:
            into = ""
    try:
        return files.upload(
            _write_scope(arg), str(arg.get("name") or ""),
            text=arg.get("text") if isinstance(arg.get("text"), str) else None,
            base64_data=arg.get("base64") if isinstance(arg.get("base64"), str) else None,
            into=into,
            extract=bool(arg.get("extract")),
        )
    except files.FileError as e:
        raise ApiError(400, str(e))


def h_file_zip(arg: dict) -> Any:
    raise ApiError(500, "files/zip must be dispatched directly")


def h_file_upload_many(arg: dict) -> Any:
    raise ApiError(500, "files/upload-many must be dispatched directly")


def h_file_upload_chunk(arg: dict) -> Any:
    raise ApiError(500, "files/upload-chunk must be dispatched directly")


def h_file_mkdir(arg: dict) -> dict:
    try:
        return files.mkdir(_write_scope(arg), str(arg.get("path") or ""))
    except files.FileError as e:
        raise ApiError(400, str(e))


def h_file_move(arg: dict) -> dict:
    # `paths` batches (body shape precedent: the zip route); `from` stays for
    # renames and older callers.
    try:
        paths = arg.get("paths")
        if isinstance(paths, list) and paths:
            return files.move_many(_write_scope(arg), [str(x) for x in paths], str(arg.get("to") or ""))
        return files.move(_write_scope(arg), str(arg.get("from") or ""), str(arg.get("to") or ""))
    except files.FileError as e:
        raise ApiError(400, str(e))


def h_file_copy(arg: dict) -> dict:
    try:
        paths = arg.get("paths")
        if isinstance(paths, list) and paths:
            return files.copy_many(_write_scope(arg), [str(x) for x in paths], str(arg.get("to") or ""))
        return files.copy(_write_scope(arg), str(arg.get("from") or ""), str(arg.get("to") or ""))
    except files.FileError as e:
        raise ApiError(400, str(e))


def h_file_delete(arg: dict) -> dict:
    try:
        paths = arg.get("paths")
        if isinstance(paths, list) and paths:
            return files.delete_many(_write_scope(arg), [str(x) for x in paths])
        return files.delete(_write_scope(arg), str(arg.get("path") or ""))
    except files.FileError as e:
        raise ApiError(400, str(e))


def h_file_clean(arg: dict) -> dict:
    # 정리 is a per-bot verb now: this bot's hina/ work areas plus its SYSTEM
    # .scratch. There is deliberately no space-wide clean.
    raw = arg.get("areas")
    areas = [str(a) for a in raw] if isinstance(raw, list) else None
    return files.clean_bot(_char(arg), areas)


def h_file_cleanup_ai(arg: dict) -> dict:
    try:
        return files.cleanup_ai(str(arg.get("plan") or ""))
    except files.FileError as e:
        raise ApiError(409, str(e))


# --- asset studio -------------------------------------------------------------
#
# The library's files ride the same /files/* routes with `studio: true`; these
# are the parts that are not files: what NovelAI says about the account, what a
# batch would be, and running one.

def h_studio_status(arg: dict) -> dict:
    """Two meters and the library path — what the studio tab's header shows.

    Anlas and the v5 usage quota are separate currencies (docs/09 §2), so both
    are reported and neither is derived from the other. A missing token is not
    an error here: the tab is usable for sorting and adopting without one.
    """
    out: dict[str, Any] = {
        "configured": nai.configured(),
        "library": str(workspace.studio_root()),
        # This backend knows the director-reference request shape (docs/09
        # §7d); an older backend does not, and the panel hides the controls.
        "charref": True,
    }
    moved = workspace.space_note()
    if moved:
        out["migrationNote"] = moved
    if not out["configured"]:
        out["note"] = "NovelAI 토큰이 없습니다 — 설정 → API 키에 provider 'novelai' 로 추가하면 생성이 켜집니다"
        return out
    try:
        out["account"] = nai.subscription()
    except nai.NaiError as e:
        out["error"] = str(e)
    return out


def h_studio_tag_suggest(arg: dict) -> dict:
    """Danbooru-tag autocomplete, proxied from NovelAI's own suggest endpoint.

    Empty rather than an error when no token is configured: the prompt editor
    types fine without suggestions, and a red toast per keystroke would not
    help anyone add a token."""
    q = str(arg.get("q") or "")
    model = str(arg.get("model") or "")
    if not nai.configured():
        return {"tags": []}
    try:
        return {"tags": nai.suggest_tags(q, model)}
    except nai.NaiError as e:
        # Autocomplete is a convenience; a failure is a log line, not a toast.
        log.warn("tag-suggest failed: %s", e)
        return {"tags": []}


def h_studio_model_check(arg: dict) -> dict:
    """Does this model id exist? Free — see docs/09 §5 for why it is asked."""
    model = str(arg.get("model") or "").strip()
    if not model:
        raise ApiError(400, "model is required")
    try:
        return {"model": model, "exists": nai.exists(model),
                "supportsVibe": nai.supports_vibe(model),
                "supportsCharref": nai.supports_charref(model),
                "charrefFidelityLocked": nai.charref_fidelity_locked(model)}
    except nai.NaiError as e:
        raise ApiError(502, str(e))


def h_studio_list(arg: dict) -> dict:
    area = str(arg.get("area") or "").strip()
    if area not in studio.AREAS:
        raise ApiError(400, f"area must be one of {sorted(studio.AREAS)}")
    return {"area": area, "items": studio.listing(area)}


def h_studio_library(arg: dict) -> dict:
    """The studio's four card lists and the active style's text, one trip."""
    return studio.library()


def h_studio_meta(arg: dict) -> dict:
    """One card's front matter: the enable toggle and the order, one writer."""
    changes = arg.get("set")
    if not isinstance(changes, dict) or not changes:
        raise ApiError(400, "set{} is required (enabled / order / name / description)")
    try:
        return studio.set_meta(str(arg.get("path") or ""), changes)
    except (studio.StudioError, files.FileError) as e:
        raise ApiError(400, str(e))


def h_studio_plan(arg: dict) -> dict:
    """What a batch would produce, before anything is spent."""
    try:
        # The estimate must price what the run will use, style settings included.
        spec = studio.apply_style_gen(arg)
        items = studio.plan(spec)
    except (studio.StudioError, assetrules.RuleError) as e:
        raise ApiError(400, str(e))
    return {"items": items, "estimate": studio.estimate(spec, len(items), items),
            **({"styleGen": spec["styleGen"]} if spec.get("styleGen") else {})}


def h_studio_generate(arg: dict) -> dict:
    if not nai.configured():
        raise ApiError(400, "NovelAI 토큰이 없습니다 — 설정 → API 키에 추가해 주세요")
    try:
        # An empty model falls back to the default inside start().
        return studiojob.start(arg)
    except (studio.StudioError, assetrules.RuleError) as e:
        raise ApiError(400, str(e))


def h_studio_job(arg: dict) -> dict:
    job_id = str(arg.get("id") or "")
    if not job_id:
        try:
            limit = max(1, min(100, int(arg.get("limit") or 10)))
        except (TypeError, ValueError):
            limit = 10
        return {"jobs": studiojob.recent(limit)}
    job = studiojob.get(job_id)
    if job is None:
        raise ApiError(404, f"unknown job: {job_id}")
    return job


def h_agent_usage(arg: dict) -> dict:
    """The last N turns' token counts, for the 고급 설정 card's 실측 line:
    requests per turn, input per request, cache share."""
    n = max(1, min(200, int(arg.get("turns") or 30)))
    rows = db.query("SELECT usage_json, ts FROM agent_messages WHERE usage_json IS NOT NULL "
                  "ORDER BY ts DESC LIMIT ?", (n,))
    turns = []
    for r in rows:
        u = db.unjs(r["usage_json"], None) or {}
        inp = int(u.get("input") or 0)
        req = int(u.get("requests") or 0)
        if not inp or not req:
            continue
        turns.append({"input": inp, "requests": req, "cacheRead": int(u.get("cacheRead") or 0),
                      "toolCalls": int(u.get("toolCalls") or 0), "ts": r["ts"]})
    if not turns:
        return {"turns": 0}
    tot_in = sum(t["input"] for t in turns)
    tot_req = sum(t["requests"] for t in turns)
    return {
        "turns": len(turns),
        "avgInput": tot_in // len(turns),
        "maxInput": max(t["input"] for t in turns),
        "avgRequests": round(tot_req / len(turns), 1),
        "maxRequests": max(t["requests"] for t in turns),
        "avgPerRequest": tot_in // max(1, tot_req),
        "avgToolCalls": round(sum(t["toolCalls"] for t in turns) / len(turns), 1),
        "cacheShare": round(sum(t["cacheRead"] for t in turns) / tot_in, 2) if tot_in else 0,
        "since": min(t["ts"] for t in turns),
    }


def h_agent_cache_history(arg: dict) -> dict:
    """Prompt-cache hits turn by turn, for the 고급 설정 card's 캐시 기록:
    how much of each turn's input the provider billed as a cache read, and
    the same per model, so a provider or setting that stops caching shows."""
    n = max(1, min(500, int(arg.get("turns") or 100)))
    rows = db.query(
        "SELECT m.usage_json, m.cost_usd, m.ts, m.session_id, s.title FROM agent_messages m "
        "LEFT JOIN sessions s ON s.id = m.session_id "
        "WHERE m.role = 'assistant' AND json_extract(m.usage_json, '$.input') > 0 "
        "ORDER BY m.ts DESC, m.seq DESC LIMIT ?", (n,))
    turns = []
    for r in rows:
        u = db.unjs(r["usage_json"], None) or {}
        inp = int(u.get("input") or 0)
        if not inp:
            continue
        cache = int(u.get("cacheRead") or 0)
        turns.append({"ts": r["ts"], "model": str(u.get("model") or ""), "session": r["session_id"],
                      "title": r["title"] or "", "input": inp, "cacheRead": cache,
                      "output": int(u.get("output") or 0), "requests": int(u.get("requests") or 0),
                      "rate": round(cache / inp, 3), "cost": r["cost_usd"]})
    models: dict[str, dict] = {}
    for t in turns:
        m = models.setdefault(t["model"], {"model": t["model"], "turns": 0, "input": 0, "cacheRead": 0,
                                           "hitTurns": 0, "last": 0.0})
        m["turns"] += 1
        m["input"] += t["input"]
        m["cacheRead"] += t["cacheRead"]
        m["hitTurns"] += 1 if t["cacheRead"] else 0
        m["last"] = max(m["last"], t["ts"])
    by_model = sorted(({**m, "rate": round(m["cacheRead"] / m["input"], 3) if m["input"] else 0}
                       for m in models.values()), key=lambda m: -m["last"])
    tot_in = sum(t["input"] for t in turns)
    return {"turns": turns, "byModel": by_model,
            "rate": round(sum(t["cacheRead"] for t in turns) / tot_in, 3) if tot_in else 0}


def h_agent_learning(arg: dict) -> dict:
    from . import learning
    return {"reviews": learning.recent(str(arg.get("charKey") or ""))}


def h_agent_notes(arg: dict) -> dict:
    try:
        return agentnotes.listing(agentnotes.scope(str(arg.get("charKey") or ""), bool(arg.get("shared") in (True, "true", "1"))))
    except agentnotes.NoteError as e:
        raise ApiError(400, str(e))


def h_agent_note_save(arg: dict) -> dict:
    try:
        return {"note": agentnotes.save(agentnotes.scope(str(arg.get("charKey") or ""), bool(arg.get("shared"))),
                    str(arg.get("title") or ""), str(arg.get("body") or ""), str(arg.get("evidence") or "사용자가 직접 수정"),
                    note_id=str(arg.get("id") or ""), revision=arg.get("revision"))}
    except agentnotes.NoteError as e:
        raise ApiError(400, str(e))


def h_agent_note_delete(arg: dict) -> dict:
    try:
        return agentnotes.delete(agentnotes.scope(str(arg.get("charKey") or ""), bool(arg.get("shared"))),
                                 str(arg.get("id") or ""), arg.get("revision"))
    except agentnotes.NoteError as e:
        raise ApiError(400, str(e))


def h_agent_context(arg: dict) -> dict:
    rows = db.query("SELECT content_json,ts FROM agent_messages WHERE role='context' ORDER BY ts DESC LIMIT 10")
    return {"events": [{"at": r["ts"], **{k: v for k, v in json.loads(r["content_json"]).items() if k != "summary"}} for r in rows]}


def h_agent_stop(arg: dict) -> dict:
    sid = str(arg.get("sessionId") or "")
    if not sid:
        return {"ok": False, "error": "sessionId 가 필요합니다"}
    return session.stop(sid)


def h_chat_outcome(arg: dict) -> dict:
    """The end of a turn the panel lost the stream of (session.turn_outcome)."""
    sid = str(arg.get("sessionId") or "")
    if not sid:
        raise ApiError(400, "sessionId 가 필요합니다")
    return session.turn_outcome(sid)


def h_studio_job_cancel(arg: dict) -> dict:
    job_id = str(arg.get("id") or "")
    if not studiojob.cancel(job_id):
        raise ApiError(404, "없는 JOB입니다")
    return {"ok": True, "job": studiojob.get(job_id)}


def h_studio_job_preview(arg: dict) -> dict:
    """The running job's newest intermediate frame (streaming generation).

    `since` is the rev the caller already has: an unchanged frame answers with
    the rev alone, so the 0.8s poll costs nothing between diffusion steps.
    An empty object means no frame (not streaming, or the job is done).
    """
    job_id = str(arg.get("id") or "")
    try:
        since = int(arg.get("since") or 0)
    except (TypeError, ValueError):
        since = 0
    try:
        w = int(arg.get("w") or 0)
    except (TypeError, ValueError):
        w = 0
    return studiojob.preview(job_id, since, w) or {}


def h_studio_recipe(arg: dict) -> dict:
    """The parameters NovelAI embedded in one of its own PNGs (docs/09 §5b)."""
    try:
        return {"path": arg.get("path"), "recipe": nai.recipe(studio.read_bytes(str(arg.get("path") or "")))}
    except studio.StudioError as e:
        raise ApiError(404, str(e))


def h_studio_parse(arg: dict) -> dict:
    """Split filenames into fields, and say which ones did not match.

    The unmatched list is the point: names are not deterministic, so the caller
    has to see what could not be read rather than have it quietly dropped.
    """
    names = arg.get("names")
    if not isinstance(names, list):
        raise ApiError(400, "names[] is required")
    return studio.parse_names([str(n) for n in names], str(arg.get("pattern") or ""))


def h_studio_naming(arg: dict) -> dict:
    """What this bot calls its emotion assets — the convention is per bot."""
    return studio.naming_from_bot(_char(arg))


def h_studio_duplicates(arg: dict) -> dict:
    """Byte-identical images in one folder. Reports; never deletes."""
    try:
        return studio.duplicates(str(arg.get("folder") or ""))
    except (studio.StudioError, files.FileError) as e:
        raise ApiError(400, str(e))


def h_studio_emotion_check(arg: dict) -> dict:
    """The bot's emotion assets against what it is supposed to have."""
    return studio.emotion_check(_char(arg), str(arg.get("preset") or ""))


def h_studio_inpaint(arg: dict) -> dict:
    """Repaint part of one image. Reports the Anlas actually spent."""
    boxes = arg.get("boxes")
    if not isinstance(boxes, list) or not boxes:
        raise ApiError(400, "boxes[] is required (x, y, w, h as 0..1 fractions)")
    before = nai.anlas()
    try:
        r = studio.inpaint(str(arg.get("path") or ""), boxes,
                           str(arg.get("prompt") or ""),
                           model=str(arg.get("model") or "nai-diffusion-4-5-full"),
                           negative=str(arg.get("negative") or ""),
                           composite=str(arg.get("composite") or "feather"),
                           padding_px=int(arg.get("paddingPx") or 0),
                           feather_px=int(arg.get("featherPx") or 0),
                           inherit=arg.get("inherit", True) not in (False, 0, "0", "false"),
                           strength=float(arg.get("strength") or 1.0))
    except (studio.StudioError, files.FileError) as e:
        raise ApiError(400, str(e))
    except nai.NaiError as e:
        raise ApiError(502, str(e))
    after = nai.anlas()
    return {**r, "anlasBefore": before, "anlasAfter": after,
            "anlasSpent": (before - after) if before >= 0 and after >= 0 else None}


def h_studio_group(arg: dict) -> dict:
    """The folder's images gathered into groups to choose between.

    Carries `unmatched` as its own list: names are not deterministic, so the
    files the regex could not read are shown rather than dropped.
    """
    try:
        folder, pattern, by = str(arg.get("folder") or ""), str(arg.get("pattern") or ""), str(arg.get("groupBy") or "emotion")
        if arg.get("operation") == "profile":
            return {"exists": studio._side(studio.GROUP_DIR, folder).is_file(), **studio.group_profile(folder)}
        result = studio.group(folder, pattern, by)
        studio.save_group_profile(folder, pattern, by)
        return result
    except (studio.StudioError, files.FileError) as e:
        raise ApiError(400, str(e))


def h_studio_asset_rules(arg: dict) -> dict:
    try:
        project = str(arg.get("project") or "")
        if not project and arg.get("charKey"):
            project = workspace.bot_folder(str(arg["charKey"]))
        projects_root = workspace.space_root() / "projects"
        projects = sorted(p.name for p in projects_root.iterdir() if p.is_dir()) if projects_root.is_dir() else []
        if not project:
            return {"project": "", "revision": 0, "rules": [], "sets": [], "projects": projects}
        if "document" in arg:
            return assetrules.save(project, arg["document"])
        return {**assetrules.read(project), "projects": projects}
    except (assetrules.RuleError, files.FileError) as e:
        raise ApiError(400, str(e))


def h_studio_asset_match(arg: dict) -> dict:
    try:
        path = str(arg.get("path") or "")
        p = files._resolve(files.SPACE, path)
        return {"path": path, "asset": assetrules.metadata(p),
                "matches": assetrules.classify(str(arg.get("project") or ""), p.name)}
    except (assetrules.RuleError, files.FileError, OSError) as e:
        raise ApiError(400, str(e))


def h_studio_asset_bind(arg: dict) -> dict:
    try:
        return assetrules.bind(str(arg.get("path") or ""), arg.get("asset") or {})
    except (assetrules.RuleError, files.FileError) as e:
        raise ApiError(400, str(e))


def h_studio_asset_coverage(arg: dict) -> dict:
    try:
        project = assetrules.project_name(str(arg.get("project") or ""))
        folder = str(arg.get("folder") or f"studio/output/{project}")
        return {"folder": folder, **assetrules.coverage(project, str(arg.get("character") or ""),
                                                     assetrules.selected_assets(folder))}
    except (assetrules.RuleError, files.FileError) as e:
        raise ApiError(400, str(e))


def h_studio_selection(arg: dict) -> dict:
    folder = str(arg.get("folder") or "")
    if not folder:
        raise ApiError(400, "folder is required")
    if isinstance(arg.get("selections"), dict):
        return studio.write_selection(folder, arg["selections"])
    return {"folder": folder, "selections": studio.read_selection(folder)}


def h_studio_rename(arg: dict) -> dict:
    """Bulk rename. `apply: true` does it; without it this only reports.

    Renaming in bulk is what makes the selector's regex work at all - the names
    it has to read were not written by us - so a plan is always computable and
    every problem is named before anything moves.
    """
    folder = str(arg.get("folder") or "")
    pairs = arg.get("rename")
    if not folder or not isinstance(pairs, list):
        raise ApiError(400, "folder and rename[] are required")
    try:
        if arg.get("apply"):
            return studio.rename_apply(folder, pairs)
        return studio.rename_plan(folder, pairs)
    except (studio.StudioError, files.FileError) as e:
        raise ApiError(400, str(e))


def h_studio_export(arg: dict) -> dict:
    try:
        return studio.export_selected(
            str(arg.get("folder") or ""),
            pattern=str(arg.get("pattern") or ""),
            group_by=str(arg.get("groupBy") or "emotion"),
            character=str(arg.get("character") or ""),
            delimiter=str(arg.get("delimiter") or "-"), preview=bool(arg.get("preview")))
    except (assetrules.RuleError, studio.StudioError, files.FileError) as e:
        raise ApiError(400, str(e))


def h_studio_stage(arg: dict) -> dict:
    """Check library images for adoption. The library and the workspace are
    one space now, so nothing is copied - the checked global path is exactly
    what the adoption proposal will carry."""
    paths = arg.get("paths")
    if not isinstance(paths, list) or not paths:
        raise ApiError(400, "paths[] is required")
    ck = _char(arg)
    out, failed = [], []
    for p in paths:
        try:
            out.append(assetrules.adoption(studio._rel(str(p))))
        except (assets.AssetError, assetrules.RuleError, files.FileError, OSError) as e:
            failed.append({"path": p, "error": str(e)})
    return {"charKey": ck, "staged": out, "failed": failed}


def h_presets(arg: dict) -> dict:
    """The whole list, plus which one is selected.

    `selected` is repeated at the top level so the panel can render the current
    preset without scanning the list - that is the only thing it shows until
    the user opens the picker.
    """
    return {
        "presets": presets.list_all(),
        "selected": presets.selected("general"),
        # The search agent's, or null: it is allowed to have none.
        "selectedSearch": presets.selected("search"),
        "kinds": list(presets.KINDS),
        "keys": keys.list_all(),
        "keepSentinel": config.KEEP,
        # What a new preset's instructions start as, per kind (the editor
        # prefills them; the user's text replaces, never appends).
        "defaultInstructions": {k: presets.default_instructions(k) for k in presets.KINDS},
        "defaultAgentName": presets.FIELDS["agentName"],
        "reasoningLevels": list(presets.REASONING_LEVELS),
        "maxInstructions": presets.MAX_INSTRUCTIONS,
        # Provider profiles: base URL, auth shape, example JSON, guidance.
        "providers": providers.public(),
        "maxParams": providers.MAX_PARAMS_CHARS,
    }


def h_providers(arg: dict) -> dict:
    """The provider profiles alone (the key page needs them without presets)."""
    return {"providers": providers.public()}


def h_preset_select(arg: dict) -> dict:
    try:
        return presets.select(str(arg.get("id") or ""))
    except presets.PresetError as e:
        raise ApiError(404, str(e))


def h_preset_save(arg: dict) -> dict:
    """Create or update a preset from an explicit payload."""
    values = arg.get("values")
    try:
        return {"preset": presets.save(
            str(arg.get("name") or ""),
            values if isinstance(values, dict) else {},
            str(arg.get("id") or "") or None,
        )}
    except presets.PresetError as e:
        raise ApiError(400, str(e))


def h_preset_capture(arg: dict) -> dict:
    """Save whatever the agent is configured with right now under a name."""
    try:
        return {"preset": presets.capture(str(arg.get("name") or ""), str(arg.get("kind") or "general"))}
    except presets.PresetError as e:
        raise ApiError(400, str(e))


def h_preset_apply(arg: dict) -> dict:
    try:
        return presets.apply(str(arg.get("id") or ""))
    except presets.PresetError as e:
        raise ApiError(404, str(e))


def h_preset_delete(arg: dict) -> dict:
    try:
        return presets.delete(str(arg.get("id") or ""))
    except presets.PresetError as e:
        # "the last preset cannot go" is a rule, not a missing row.
        raise ApiError(404 if "없는" in str(e) else 400, str(e))


def h_preset_deselect(arg: dict) -> dict:
    try:
        return presets.deselect(str(arg.get("kind") or "search"))
    except presets.PresetError as e:
        raise ApiError(400, str(e))


# --- API keys ---------------------------------------------------------------------

def h_keys(arg: dict) -> dict:
    return {"keys": keys.list_all(), "keepSentinel": config.KEEP}


def h_key_save(arg: dict) -> dict:
    values = arg.get("values")
    try:
        return {"key": keys.save(values if isinstance(values, dict) else {}, str(arg.get("id") or "") or None)}
    except keys.KeyError_ as e:
        raise ApiError(400, str(e))


def h_key_delete(arg: dict) -> dict:
    try:
        return keys.delete(str(arg.get("id") or ""))
    except keys.KeyError_ as e:
        raise ApiError(404 if "없는" in str(e) else 400, str(e))


# --- model catalog (models.dev) -------------------------------------------------------

def h_models_catalog(arg: dict) -> dict:
    return catalog.search(str(arg.get("q") or ""), provider=str(arg.get("provider") or ""),
                          refresh=str(arg.get("refresh") or "") in ("1", "true"))


# --- ChatGPT plan (Sign in with ChatGPT; provider id "codex") login ----------------------------------------------

def h_codex_status(arg: dict) -> dict:
    return codexauth.status()


def h_codex_login_start(arg: dict) -> dict:
    try:
        return codexauth.start_login(str(arg.get("account") or ""), bool(arg.get("consent")))
    except codexauth.CodexError as e:
        raise ApiError(400, str(e))


def h_codex_login_status(arg: dict) -> dict:
    return codexauth.login_status(str(arg.get("state") or ""))


def h_codex_login_complete(arg: dict) -> dict:
    try:
        return codexauth.complete_login(str(arg.get("redirect") or arg.get("code") or ""),
                                        str(arg.get("state") or ""))
    except codexauth.CodexError as e:
        raise ApiError(400, str(e))


def h_copilot_login_start(arg: dict) -> dict:
    from . import copilotauth
    try:
        return copilotauth.start_login()
    except copilotauth.CopilotError as e:
        raise ApiError(400, str(e))


def h_copilot_usage(arg: dict) -> dict:
    """Quotas of the GitHub account the general agent's Copilot key belongs to."""
    from . import copilotauth
    a = config.section("agent")
    key = str(a.get("apiKey") or "").strip()
    if not (copilotauth.is_copilot(str(a.get("baseUrl") or "")) and copilotauth.is_github_token(key)):
        raise ApiError(400, "지금 에이전트가 GitHub Copilot 키를 쓰고 있지 않습니다")
    try:
        return copilotauth.usage(key, force=str(arg.get("force") or "") in ("1", "true"))
    except copilotauth.CopilotError as e:
        raise ApiError(502, str(e))


def h_copilot_login_status(arg: dict) -> dict:
    from . import copilotauth
    return copilotauth.login_status(str(arg.get("state") or ""))


def h_codex_logout(arg: dict) -> dict:
    return codexauth.logout()


def h_codex_welcome(arg: dict) -> dict:
    return codexauth.acknowledge_welcome()


# --- permission prompts (shell / pip while a turn runs) --------------------------------

def h_permits(arg: dict) -> dict:
    sid = str(arg.get("sessionId") or "")
    if not sid:
        raise ApiError(400, "sessionId is required")
    return {"sessionId": sid, "pending": permits.pending(sid)}


def h_permit_decide(arg: dict) -> dict:
    try:
        return permits.decide(str(arg.get("id") or ""), bool(arg.get("allow")), bool(arg.get("always")))
    except LookupError as e:
        raise ApiError(404, str(e))


def h_skills(arg: dict) -> dict:
    return skills.listing()


def h_skill_sync(arg: dict) -> dict:
    if arg.get("confirmOverwrite") is not True:
        raise ApiError(400, "기본 스킬의 사용자 편집 내용을 덮어쓰는 데 동의해 주세요")
    try:
        return skills.sync_bundled()
    except (skills.SkillError, OSError) as e:
        raise ApiError(400, f"스킬 동기화에 실패했습니다. 일부 스킬은 이미 갱신되었을 수 있습니다: {e}")


def h_skill_bundle(arg: dict) -> dict:
    """The bundled skills of the latest release (or this server) against what
    is installed: new / current / update / modified, per skill (§1-134)."""
    from . import skillbundle
    try:
        bundle = skillbundle.bundle_for(str(arg.get("source") or "release"),
                                        refresh=str(arg.get("refresh") or "") in ("1", "true"))
        return skillbundle.status(bundle)
    except (skills.SkillError, OSError) as e:
        raise ApiError(400, str(e))


def h_skill_bundle_apply(arg: dict) -> dict:
    """Install the chosen bundled skills from the listed release. `items` is
    [{name, hash}] from the listing; a release that moved since is refused."""
    from . import skillbundle
    items = arg.get("items")
    if not isinstance(items, list) or not items:
        raise ApiError(400, "업데이트할 스킬을 골라 주세요")
    names = [str((i or {}).get("name") or "") for i in items if isinstance(i, dict)]
    expected = {str(i.get("name")): str(i.get("hash") or "") for i in items if isinstance(i, dict)}
    try:
        bundle = skillbundle.bundle_for(str(arg.get("source") or "release"))
        tag = str(arg.get("tag") or "")
        if tag and tag != bundle["tag"]:
            raise ApiError(409, f"그사이 릴리스가 {bundle['tag']} 로 바뀌었습니다 — 다시 확인해 주세요")
        return skillbundle.apply(bundle, names, expected)
    except (skills.SkillError, OSError) as e:
        raise ApiError(400, str(e))


def h_skill_get(arg: dict) -> dict:
    sk = skills.get(str(arg.get("id") or arg.get("slug") or ""))
    if sk is None:
        raise ApiError(404, "없는 스킬입니다")
    return {"skill": sk}


def h_skill_save(arg: dict) -> dict:
    """Create or rewrite a skill's SKILL.md: name, description (the trigger), body."""
    try:
        return {"skill": skills.save(
            str(arg.get("name") or ""),
            str(arg.get("description") or ""),
            str(arg.get("body") or ""),
            slug=str(arg.get("id") or arg.get("slug") or "") or None,
            always=bool(arg.get("always")),
            enabled=(None if arg.get("enabled") is None else bool(arg.get("enabled"))),
            sort_order=arg.get("sortOrder") if isinstance(arg.get("sortOrder"), int) else None,
        )}
    except skills.SkillError as e:
        raise ApiError(400, str(e))


def h_skill_revisions(arg: dict) -> dict:
    try:
        return {"revisions": skills.revisions(str(arg.get("id") or ""))}
    except skills.SkillError as e:
        raise ApiError(400, str(e))


def h_skill_restore(arg: dict) -> dict:
    try:
        return {"skill": skills.restore(str(arg.get("id") or ""), str(arg.get("revision") or ""))}
    except skills.SkillError as e:
        raise ApiError(400, str(e))


def _upload_bytes(arg: dict) -> bytes:
    body = arg.get("body")
    if arg.get("base64"):
        import base64
        try:
            return base64.b64decode(str(body or ""), validate=True)
        except (ValueError, TypeError):
            raise ApiError(400, "base64 본문이 아닙니다")
    return str(body or "").encode("utf-8")


def h_skill_upload(arg: dict) -> dict:
    """Import a skill from a file.

    A .zip is a whole skill folder (SKILL.md plus its files). Anything else
    is one file that becomes a skill of its own: a .py as the script of a new
    skill, a long .md as its reference, a short .md as its body - the shapes
    skills started out in, still accepted so nothing the user has stops
    working.

    A .zip whose skill is already installed is a 409 naming it in `conflict`;
    sent again with `overwrite` it updates that skill in place.
    """
    name = str(arg.get("filename") or "").strip()
    if not name:
        raise ApiError(400, "filename is required")
    overwrite = bool(arg.get("overwrite"))
    data = _upload_bytes(arg)
    try:
        if name.lower().endswith(".zip"):
            with skills._EDIT_LOCK:
                before = {s["id"] for s in skills.list_all()}
                sk = skills.import_zip(name, data, overwrite=overwrite)
            return {"skill": sk, "updated": sk["id"] in before}
        return {"skill": skills.import_file(name, data.decode("utf-8", errors="replace")), "updated": False}
    except skills.SkillConflictError as e:
        raise ApiError(409, str(e), conflict=e.conflict)
    except skills.SkillError as e:
        raise ApiError(400, str(e))


def h_skill_file_put(arg: dict) -> dict:
    """Add or replace one file inside an existing skill folder."""
    try:
        return skills.put_file(str(arg.get("id") or arg.get("slug") or ""),
                               str(arg.get("path") or arg.get("filename") or ""),
                               _upload_bytes(arg))
    except skills.SkillError as e:
        raise ApiError(400, str(e))


def h_skill_file_get(arg: dict) -> dict:
    try:
        return skills.read_file(str(arg.get("id") or arg.get("slug") or ""), str(arg.get("path") or ""))
    except skills.SkillError as e:
        raise ApiError(404, str(e))


def h_skill_file_delete(arg: dict) -> dict:
    try:
        return skills.delete_file(str(arg.get("id") or arg.get("slug") or ""), str(arg.get("path") or ""))
    except skills.SkillError as e:
        raise ApiError(404, str(e))


def h_skill_toggle(arg: dict) -> dict:
    try:
        return {"skill": skills.set_enabled(str(arg.get("id") or arg.get("slug") or ""), bool(arg.get("enabled")))}
    except skills.SkillError as e:
        raise ApiError(404, str(e))


def h_skill_delete(arg: dict) -> dict:
    try:
        return skills.delete(str(arg.get("id") or arg.get("slug") or ""))
    except skills.SkillError as e:
        raise ApiError(404, str(e))


def h_skill_preview(arg: dict) -> dict:
    """Exactly what gets appended to the instructions, so it is inspectable.

    "Why did it not follow my skill" is otherwise unanswerable without server
    log access - the catalog could be empty, truncated, or the skill disabled.
    What a load_skill call would return is previewable too, by name.
    """
    want = str(arg.get("name") or arg.get("id") or "")
    if want:
        text = skills.load(want)
        return {"prompt": text, "chars": len(text), "loaded": want}
    block = skills.prompt()
    return {"prompt": block, "chars": len(block)}


def h_bots(arg: dict) -> dict:
    """Every bot Hina holds, with whether RisuAI still has it (§1-102)."""
    return {"bots": presence.listing()}


def h_bots_presence(arg: dict) -> dict:
    """The panel read RisuAI's character list: record live / trash / missing."""
    chars = arg.get("characters")
    if not isinstance(chars, list):
        raise ApiError(400, "characters 가 필요합니다")
    mods = arg.get("modules")
    try:
        return presence.record(chars, [str(m) for m in mods] if isinstance(mods, list) else None)
    except presence.PresenceError as e:
        raise ApiError(409, str(e))


def h_bots_forget(arg: dict) -> dict:
    """Remove Hina's copy of bots RisuAI no longer has: `charKey`, or
    `charKeys` for many at once (one refusal does not stop the rest)."""
    many = arg.get("charKeys")
    if isinstance(many, list):
        done, failed = [], []
        for ck in [str(k) for k in many if k]:
            try:
                done.append(presence.forget(ck))
            except presence.PresenceError as e:
                failed.append({"charKey": ck, "error": str(e)})
        return {"forgotten": done, "failed": failed}
    ck = str(arg.get("charKey") or "")
    try:
        return presence.forget(ck)
    except presence.PresenceError as e:
        raise ApiError(409, str(e))


def h_chats_orphans(arg: dict) -> dict:
    """Chats of live bots RisuAI no longer has (§1-106)."""
    return {"chats": presence.chat_listing()}


def _forget_many(arg: dict, key: str, fn) -> dict:
    keys = arg.get(key + "s")
    if not isinstance(keys, list):
        keys = [arg.get(key)] if arg.get(key) else []
    done, failed = [], []
    for k in [str(x) for x in keys if x]:
        try:
            done.append(fn(k))
        except presence.PresenceError as e:
            failed.append({key: k, "error": str(e)})
    return {"forgotten": done, "failed": failed}


def h_chats_forget(arg: dict) -> dict:
    return _forget_many(arg, "chatKey", presence.forget_chat)


def h_modules_orphans(arg: dict) -> dict:
    return {"modules": presence.module_listing()}


def h_modules_forget(arg: dict) -> dict:
    return _forget_many(arg, "key", presence.forget_module)


def h_storage_snapshots(arg: dict) -> dict:
    from . import storage
    return {"snapshots": storage.snapshot_listing()}


def h_storage_snapshots_delete(arg: dict) -> dict:
    from . import storage
    items = arg.get("items")
    if not isinstance(items, list):
        raise ApiError(400, "items 가 필요합니다")
    return storage.snapshot_delete(items)


def h_storage_temp(arg: dict) -> dict:
    from . import storage
    return storage.temp_scan()


def h_storage_temp_clean(arg: dict) -> dict:
    from . import storage
    try:
        return storage.temp_clean(str(arg.get("plan") or ""), arg.get("picks") or [])
    except storage.StorageError as e:
        raise ApiError(409, str(e))


def h_workspace_list(arg: dict) -> dict:
    return {"workspaces": workspace.list_all()}


def h_workspace_create(arg: dict) -> dict:
    return {"workspace": workspace.materialize(arg, force=bool(arg.get("force")))}


def h_workspace_get(arg: dict) -> dict:
    return {"workspace": workspace.info(_char(arg))}


def h_turns(arg: dict) -> dict:
    return store.turns(_chat(arg), start=_int(arg, "start", 0), limit=_int(arg, "limit", 100))


def h_turn_edit(arg: dict) -> dict:
    tk = _chat(arg)
    msg_id = str(arg.get("msgId") or "")
    if not msg_id:
        raise ApiError(400, "msgId is required")
    if "after" not in arg:
        raise ApiError(400, "after is required")
    expect = arg.get("before")
    try:
        store.set_body(tk, msg_id, "" if arg["after"] is None else str(arg["after"]),
                       expect=None if expect is None else str(expect))
    except LookupError as e:
        raise ApiError(409, str(e), msgId=msg_id)
    except ValueError as e:
        raise ApiError(409, str(e), msgId=msg_id)
    return {"ok": True, "msgId": msg_id}


def h_turn_insert(arg: dict) -> dict:
    tk = _chat(arg)
    try:
        mid = store.insert_turn(
            tk,
            str(arg.get("afterMsgId") or "") or None,
            str(arg.get("role") or "char"),
            str(arg.get("body") or ""),
            arg.get("name"),
        )
    except LookupError as e:
        raise ApiError(409, str(e))
    return {"ok": True, "msgId": mid}


def h_turn_delete(arg: dict) -> dict:
    tk = _chat(arg)
    if arg.get("msgIds"):
        ids = [str(m) for m in arg["msgIds"] if m]
        return {"ok": True, "deleted": store.delete_turns(tk, ids)}
    if arg.get("fromSeq") is not None or arg.get("toSeq") is not None:
        start = _int(arg, "fromSeq", 0)
        end = _int(arg, "toSeq", start)
        if end < start:
            raise ApiError(400, "toSeq must be >= fromSeq")
        return {"ok": True, "deleted": store.delete_range(tk, start, end)}
    raise ApiError(400, "msgIds[] or fromSeq/toSeq is required")


def h_turn_split(arg: dict) -> dict:
    tk = _chat(arg)
    msg_id = str(arg.get("msgId") or "")
    if not msg_id:
        raise ApiError(400, "msgId is required")
    try:
        return {"ok": True, "newMsgId": store.split_turn(tk, msg_id, _int(arg, "at", 0))}
    except LookupError as e:
        raise ApiError(409, str(e))


def h_turn_merge(arg: dict) -> dict:
    tk = _chat(arg)
    ids = [str(m) for m in (arg.get("msgIds") or []) if m]
    if len(ids) < 2:
        raise ApiError(400, "msgIds[] needs at least two entries")
    try:
        return {"ok": True, "msgId": store.merge_turns(tk, ids, str(arg.get("separator") or "\n\n"))}
    except LookupError as e:
        raise ApiError(409, str(e))


def h_turn_bulk(arg: dict) -> dict:
    """Preview or apply a replacement across many turns.

    Defaults to a dry run: a bulk edit is the operation most likely to do more
    than intended, so the caller has to ask for the write explicitly.
    """
    tk = _chat(arg)
    try:
        return store.bulk_replace(
            tk,
            str(arg.get("pattern") or ""),
            str(arg.get("replacement") or ""),
            regex=bool(arg.get("regex")),
            seq_from=None if arg.get("fromSeq") in (None, "") else _int(arg, "fromSeq", 0),
            seq_to=None if arg.get("toSeq") in (None, "") else _int(arg, "toSeq", 0),
            role=str(arg.get("role") or "") or None,
            dry_run=not bool(arg.get("apply")),
            limit=_int(arg, "limit", 5000),
        )
    except ValueError as e:
        raise ApiError(400, str(e))


def h_turn_bulk_set(arg: dict) -> dict:
    tk = _chat(arg)
    edits = arg.get("edits")
    if not isinstance(edits, list):
        raise ApiError(400, "edits[] is required")
    out = store.bulk_set(tk, edits, expect=arg.get("expect") is not False)
    if out["conflicts"]:
        # All-or-nothing: a batch computed against a stale read is rejected
        # whole rather than applied halfway.
        raise ApiError(409, "일부 턴이 읽은 뒤에 바뀌었습니다 — 전체를 적용하지 않았습니다",
                       conflicts=out["conflicts"])
    return out


def h_search(arg: dict) -> dict:
    ck = _char(arg)
    q = str(arg.get("q") or arg.get("query") or "")
    if not q.strip():
        raise ApiError(400, "q is required")
    raw = arg.get("chatKeys")
    if isinstance(raw, str):
        raw = [k for k in raw.split(",") if k]
    keys = [str(k) for k in raw] if isinstance(raw, list) else None
    return {"query": q, "hits": store.search(ck, q, keys, limit=_int(arg, "limit", 40))}


def _char_of_chat(tk: str) -> str:
    return str((store.chat_row(tk) or {}).get("char_key") or "")


def h_patch(arg: dict) -> dict:
    """Everything one write-back sends, in one response.

    Turns, this chat's lorebook and its memory all follow the same shape -
    working copy against a baseline - and RisuAI holds all three on the same
    chat object, so the plugin writes them in one `setChatToIndex`. Fetching
    them separately invited the state the lorebook tab was in: a write path
    for two of the three and a message claiming the third came along.
    """
    tk = _chat(arg)
    ck = _char_of_chat(tk)
    out = store.patch(tk)
    lore = store.lore_changes(ck, tk)
    out["lore"] = {
        "localLore": [e["entry"] for e in store.lore(ck, "local") if e["chatKey"] == tk],
        # The list as RisuAI last showed it, for the host's guard.
        "before": store.lore_baseline(ck, "local", tk),
        "changed": lore["total"],
        **{k: lore[k] for k in ("added", "edited", "deleted")},
    }
    m = mem.patch(tk)
    out["memory"] = {"data": m["memory"], "changed": m["changed"]}
    return out


def h_workspace_dirty(arg: dict) -> dict:
    """Pending state across the whole bot, for the leave guard: the card and
    every loaded chat, each with its pending total and conflict count."""
    return workspace.dirty_summary(_char(arg))


def h_workspace_folder(arg: dict) -> dict:
    """The bot's pinned folder name, whether it is still the bare key, and a
    rename suggestion (the bot's name, when that name is free)."""
    try:
        return workspace.folder_info(_char(arg))
    except workspace.WorkspaceError as e:
        raise ApiError(400, str(e))


def _folder_error(e: workspace.WorkspaceError) -> ApiError:
    return ApiError(409 if isinstance(e, workspace.FolderConflict) else 400, str(e))


def h_workspace_folder_rename(arg: dict) -> dict:
    """Rename the bot's project folder (projects/, hina/, studio/output/) and
    re-key everything that names it. 409 = the name is taken."""
    try:
        return workspace.rename_bot_folder(_char(arg), str(arg.get("folder") or ""))
    except workspace.WorkspaceError as e:
        raise _folder_error(e)


def h_persona_folder(arg: dict) -> dict:
    """A RisuAI persona's project folder, projects/페르소나/<이름> (created)."""
    try:
        path = workspace.persona_folder(str(arg.get("id") or ""), str(arg.get("name") or ""))
    except workspace.WorkspaceError as e:
        raise _folder_error(e)
    return {"path": path, "folder": path.rsplit("/", 1)[-1]}


def h_persona_folder_rename(arg: dict) -> dict:
    try:
        return workspace.rename_persona_folder(str(arg.get("id") or ""), str(arg.get("name") or ""),
                                               str(arg.get("folder") or ""))
    except workspace.WorkspaceError as e:
        raise _folder_error(e)


# --- persona working copies (personas.py) -------------------------------------------
#
# The panel reads RisuAI's personas and syncs them here; edits, snapshots and
# the AI's approved proposals land in the working copy, and 반영 (plugin) ends
# in /persona/commit. Every route answers with personas.shape().

def _persona_call(fn: Callable[..., Any], *a: Any, **kw: Any) -> Any:
    try:
        return fn(*a, **kw)
    except personamod.PersonaError as e:
        raise ApiError(e.status, str(e))


def _pkey(arg: dict) -> str:
    key = str(arg.get("key") or "")
    if not key:
        raise ApiError(400, "key 가 필요합니다")
    return key


def h_persona_sync(arg: dict) -> dict:
    """RisuAI's persona list as the panel just read it: [{id, index, name,
    prompt, icon, selected}]. needIcon = send the picture (/persona/icon)."""
    return {"personas": _persona_call(personamod.sync, arg.get("personas") or [])}


def h_persona_icon(arg: dict) -> dict:
    return _persona_call(personamod.set_icon, _pkey(arg), str(arg.get("iconKey") or ""),
                         str(arg.get("base64") or ""))


def h_persona_get(arg: dict) -> dict:
    return _persona_call(personamod.get, _pkey(arg))


def h_persona_edit(arg: dict) -> dict:
    """Only the fields present change; image '' drops a pending picture."""
    kw = {k: str(arg[k]) for k in ("name", "prompt", "image") if arg.get(k) is not None}
    return _persona_call(personamod.edit, _pkey(arg), **kw)


def h_persona_reset(arg: dict) -> dict:
    return _persona_call(personamod.reset, _pkey(arg))


def h_persona_checkpoints(arg: dict) -> dict:
    return {"checkpoints": _persona_call(personamod.checkpoints, _pkey(arg))}


def h_persona_checkpoint_create(arg: dict) -> dict:
    return {"id": _persona_call(personamod.checkpoint_create, _pkey(arg), str(arg.get("label") or ""))}


def h_persona_checkpoint_restore(arg: dict) -> dict:
    return _persona_call(personamod.checkpoint_restore, _pkey(arg), str(arg.get("id") or ""))


def h_persona_checkpoint_delete(arg: dict) -> dict:
    _persona_call(personamod.checkpoint_delete, _pkey(arg), str(arg.get("id") or ""))
    return {"ok": True}


def h_persona_checkpoint_rename(arg: dict) -> dict:
    _persona_call(personamod.checkpoint_rename, _pkey(arg), str(arg.get("id") or ""), str(arg.get("label") or ""))
    return {"ok": True}


def h_persona_create(arg: dict) -> dict:
    """A persona RisuAI does not have yet (key 'new:<hex>'); 반영 appends it."""
    return _persona_call(personamod.create, str(arg.get("name") or ""), str(arg.get("prompt") or ""),
                         str(arg.get("image") or ""))


def h_persona_commit(arg: dict) -> dict:
    """The plugin wrote the persona to RisuAI; the baseline moves. For a new
    persona, `id`/`index` are what RisuAI gave the appended entry and the
    response carries the new key (= id)."""
    index = arg.get("index")
    try:
        index = int(index) if index not in (None, "") else None
    except (TypeError, ValueError):
        raise ApiError(400, "index 는 정수여야 합니다")
    return _persona_call(personamod.commit, _pkey(arg), str(arg.get("name") or ""),
                         str(arg.get("prompt") or ""), str(arg.get("iconKey") or ""),
                         str(arg.get("id") or ""), index)


def h_persona_dirty(arg: dict) -> dict:
    return {"personas": personamod.dirty()}


def h_personas(arg: dict) -> dict:
    return {"personas": personamod.listing(str(arg.get("query") or ""))}


# --- RisuAI modules (app/modules.py) ---------------------------------------------
#
# A module's working copy is a card under its own key, so everything after the
# sync (edits, snapshots, changes, patch, commit) goes through the /card routes
# with that key. These are the module-only parts: reading RisuAI's list in,
# which modules are opened together with a bot or a persona, and files.

def _module_call(fn, *a, **kw):
    try:
        return fn(*a, **kw)
    except modmod.ModuleError as e:
        raise ApiError(400, str(e))


def h_home(arg: dict) -> dict:
    """The agent's chat when no bot is open (persona / module editing, app/home.py)."""
    from . import home
    return home.ensure()


def h_modules(arg: dict) -> dict:
    return {"modules": modmod.listing(str(arg.get("query") or ""))}


def h_module_sync(arg: dict) -> dict:
    """One module as the panel just read it from RisuAI (`reset` after 반영)."""
    return _module_call(modmod.sync, arg.get("module") or {}, reset=bool(arg.get("reset")))


def h_module_forget(arg: dict) -> dict:
    ck = str(arg.get("key") or arg.get("charKey") or "")
    modmod.forget(ck)
    return {"ok": True}


def h_module_dirty(arg: dict) -> dict:
    return {"modules": modmod.dirty()}


def h_module_combo(arg: dict) -> dict:
    """GET: the module ids opened with this owner; POST: remember them."""
    owner = str(arg.get("owner") or "")
    if "ids" in arg:
        return {"owner": owner, "ids": _module_call(modmod.set_combo, owner, arg.get("ids") or [])}
    return {"owner": owner, "ids": _module_call(modmod.combo, owner)}


def h_module_parse(arg: dict) -> dict:
    """A .risum / .charx / .json in the space, ready for the plugin to import."""
    try:
        return _module_call(modmod.parse_file, str(arg.get("path") or ""))
    except (files.FileError, assets.AssetError) as e:
        raise ApiError(400, str(e))


def h_module_export(arg: dict) -> dict:
    ck = _char(arg)
    if not modmod.is_module_key(ck):
        raise ApiError(400, "모듈 작업본이 아닙니다")
    try:
        r = _module_call(modmod.export, ck, str(arg.get("format") or "charx"),
                         filename=str(arg.get("name") or ""), allow_missing=bool(arg.get("allowMissing")))
    except charx.CharxError as e:
        raise ApiError(400, str(e))
    if not r.get("ok"):
        raise ApiError(409, "에셋이 빠져 있어 만들지 않았습니다", missing=r.get("missing"), hint=r.get("hint"))
    return r


def h_changes(arg: dict) -> dict:
    """What is pending on this chat, as counts - the shared bar's one line."""
    tk = _chat(arg)
    ck = _char_of_chat(tk)
    p = store.patch(tk)
    turns = {
        "edited": len(p["edits"]), "added": len(p["added"]), "removed": len(p["removed"]),
        "reordered": bool(p["reordered"]), "structural": bool(p["structural"]),
    }
    turns["total"] = turns["edited"] + turns["added"] + turns["removed"] + (1 if p["reordered"] else 0)
    lore = store.lore_changes(ck, tk)
    memory = mem.changes(tk)
    return {
        "chatKey": tk,
        "turns": turns,
        "lore": lore,
        "memory": memory,
        "total": turns["total"] + lore["total"] + memory["total"],
        "staged": len(staging.pending(tk)),
        "actions": len(actions.pending(tk)),
        # Rows where our copy and RisuAI's both moved. 반영 is blocked until
        # they are decided - writing one side of a conflict without saying so
        # is exactly the silent revert this release removes.
        "conflicts": conflicts.count_for_chat(tk),
        "warnings": p["warnings"],
    }


def h_commit(arg: dict) -> dict:
    """The write landed in RisuAI. Take a snapshot and stop holding a copy.

    This used to move every baseline onto the working copy ("rebase"), which
    made the diff go to zero while our own copy stayed behind - and from that
    moment it began drifting from RisuAI again, which is the drift this whole
    release is about. Now the client re-reads the chat it just wrote and
    re-uploads it with `chatReset`, so the working copy and the baseline are
    both simply RisuAI's current state.

    Nothing is deleted here. If that re-upload never arrives (a dropped
    connection), the rows stay exactly as they are and the next open merges
    them: RisuAI and the working copy now hold the same text, which
    `merge.decide` reads as agreement rather than as a conflict.

    NOT called after 복사본 저장: that writes a *new* chat and leaves this one
    untouched in RisuAI, so this chat's edits are still pending against it.
    """
    tk = _chat(arg)
    pending = h_changes({"chatKey": tk})
    _checkpoint(tk, str(arg.get("label") or "반영 직전"), kind="auto")
    log.info("commit chat=%s shipped %s", tk, pending.get("total"))
    return {"chatKey": tk, "shipped": pending.get("total"), "changes": pending}


def h_reset(arg: dict) -> dict:
    """Discard the chat's working copy - turns, local lorebook and memory as
    one unit, the same unit a snapshot captures. This used to reset the turns
    alone, which left lorebook and memory edits silently pending behind a
    chat the user had just declared clean."""
    tk = _chat(arg)
    pending = h_changes({"chatKey": tk})
    ck = _char_of_chat(tk)
    _checkpoint(tk, "reset 직전", kind="auto")
    store.reset_working(tk)
    store.reset_lore_local(ck, tk)
    mem.reset_working(tk)
    return {"ok": True, "chatKey": tk,
            "discarded": {"turns": (pending.get("turns") or {}).get("total") or 0,
                          "lore": (pending.get("lore") or {}).get("total") or 0,
                          "memory": (pending.get("memory") or {}).get("total") or 0,
                          "total": pending.get("total") or 0}}


def h_lore_list(arg: dict) -> dict:
    return {"lore": store.lore(_char(arg), arg.get("scope") or None)}


def h_lore_add(arg: dict) -> dict:
    ck = _char(arg)
    entry = arg.get("entry")
    if not isinstance(entry, dict):
        raise ApiError(400, "entry must be an object")
    scope = str(arg.get("scope") or "global")
    if scope not in ("global", "local"):
        raise ApiError(400, "scope must be global or local")
    tk = str(arg.get("chatKey") or "") or None
    if scope == "local" and not tk:
        raise ApiError(400, "scope=local needs chatKey")
    # Global rows live under chat_key IS NULL; a chatKey that rode along in the
    # payload must not leak into them, or char-level queries never see the row.
    return {"ok": True, "id": store.add_lore(ck, entry, scope, tk if scope == "local" else None)}


def h_lore_update(arg: dict) -> dict:
    _char(arg)
    lid = str(arg.get("id") or "")
    entry = arg.get("entry")
    if not lid:
        raise ApiError(400, "id is required")
    if not isinstance(entry, dict):
        raise ApiError(400, "entry must be an object")
    try:
        return {"ok": True, **store.update_lore(lid, entry)}
    except LookupError as e:
        raise ApiError(404, str(e))


def h_lore_move(arg: dict) -> dict:
    _char(arg)
    try:
        return {"ok": True, **store.move_lore(str(arg.get("id") or ""), _int(arg, "toSeq", 0))}
    except LookupError as e:
        raise ApiError(404, str(e))


def h_lore_get(arg: dict) -> dict:
    _char(arg)
    got = store.lore_entry(str(arg.get("id") or ""))
    if got is None:
        raise ApiError(404, "없는 로어북 항목입니다")
    return got


def h_lore_delete(arg: dict) -> dict:
    _char(arg)
    lid = str(arg.get("id") or "")
    if not lid:
        raise ApiError(400, "id is required")
    return {"ok": True, "deleted": store.delete_lore(lid)}


def h_lore_patch(arg: dict) -> dict:
    """What the plugin writes back for lorebooks.

    globalLore goes through setCharacterToIndex and localLore through
    setChatToIndex; both persist only for the selected character, which is why
    the workspace is character-scoped in the first place.
    """
    ck = _char(arg)
    entries = store.lore(ck)
    return {
        "charKey": ck,
        "globalLore": [e["entry"] for e in entries if e["scope"] == "global"],
        "localLore": [
            {"chatKey": e["chatKey"], "entry": e["entry"]}
            for e in entries if e["scope"] == "local"
        ],
        "added": sum(1 for e in entries if e["origin"] == "added"),
    }


# --- long-term memory -------------------------------------------------------

def h_memory_list(arg: dict) -> dict:
    return mem.listing(_chat(arg))


def h_memory_update(arg: dict) -> dict:
    _chat(arg)
    try:
        return {"item": mem.update(
            str(arg.get("id") or ""),
            str(arg.get("body") or ""),
            arg.get("title") if isinstance(arg.get("title"), str) else None,
        )}
    except LookupError as e:
        raise ApiError(404, str(e))


def h_memory_add(arg: dict) -> dict:
    tk = _chat(arg)
    row = store.chat_row(tk)
    try:
        return {"item": mem.add(
            row["char_key"], tk,
            str(arg.get("kind") or "hypaV3Data"),
            str(arg.get("body") or ""),
            str(arg.get("title") or ""),
        )}
    except ValueError as e:
        raise ApiError(400, str(e))


def h_memory_delete(arg: dict) -> dict:
    _chat(arg)
    try:
        return mem.delete(str(arg.get("id") or ""))
    except LookupError as e:
        raise ApiError(404, str(e))


def h_memory_patch(arg: dict) -> dict:
    """What the plugin writes back into the chat's memory fields."""
    return mem.patch(_chat(arg))


def h_memory_commit(arg: dict) -> dict:
    """Move the baseline after RisuAI accepted the write."""
    return {"rebased": mem.rebase(_chat(arg))}


def h_export_risuchat(arg: dict) -> dict:
    tk = _chat(arg)
    return {"filename": f"{tk}.risuchat.json", "envelope": store.export_envelope(tk)}


def h_export_md(arg: dict) -> dict:
    tk = _chat(arg)
    md = store.export_markdown(tk)
    row = store.chat_row(tk) or {}
    if arg.get("save"):
        ck = workspace.chat_owner(tk)
        if ck:
            workspace.write_out(ck, f"{row.get('name') or tk}.md", md)
    return {"filename": f"{row.get('name') or tk}.md", "markdown": md}


# --- the card (bot editing) -------------------------------------------------
#
# The char-key twins of the chat pipeline: rows, patch, changes, commit,
# reset, checkpoints. Same contracts - commit only after the host confirmed
# the write, reset snapshots first, checkpoint restore is itself undoable.

# Pending-action kinds that belong to the bot bar rather than the chat bar.
_CARD_KINDS = ("card_", "script_", "host_card_", "host_clone_")


def _card_actions_pending(ck: str) -> int:
    rows = db.query(
        "SELECT kind FROM pending_actions WHERE char_key = ? AND status = 'pending'", (ck,))
    return sum(1 for r in rows if str(r["kind"]).startswith(_CARD_KINDS))


def h_card(arg: dict) -> dict:
    return cardmod.listing(_char(arg))


def h_card_scripts(arg: dict) -> dict:
    ck = _char(arg)
    kind = str(arg.get("kind") or "customscript")
    try:
        return {"charKey": ck, "kind": kind, "items": cardmod.scripts(ck, kind)}
    except ValueError as e:
        raise ApiError(400, str(e))


def h_card_assets_rename(arg: dict) -> dict:
    """Bulk-rename asset references in the working card (assets tab tools)."""
    ck = _char(arg)
    fields = arg.get("fields")
    try:
        return cardmod.rename_assets(
            ck, str(arg.get("mode") or "strip-ext"), str(arg.get("pattern") or ""),
            str(arg.get("repl") or ""),
            tuple(str(f) for f in fields) if isinstance(fields, list) and fields else None)
    except ValueError as e:
        raise ApiError(400, str(e))


def h_card_field(arg: dict) -> dict:
    _char(arg)
    fid = str(arg.get("id") or "")
    if not fid:
        raise ApiError(400, "id is required")
    try:
        return {"ok": True, "item": cardmod.update_field(fid, str(arg.get("body") or ""))}
    except LookupError as e:
        raise ApiError(404, str(e))


def h_card_portrait(arg: dict) -> dict:
    """The assets tab picked a workspace image for the profile picture (§1-66):
    stage it on the `image` row; the write-back registers it in RisuAI."""
    ck = _char(arg)
    try:
        r = assets.stage_changes(ck, 'host_asset_replace',
                                 [{'field': 'image', 'name': '프로필', 'path': str(arg.get('path') or '')}])
    except (assets.AssetError, files.FileError) as e:
        raise ApiError(400, str(e))
    return {"ok": True, **r}


def h_card_portrait(arg: dict) -> dict:
    """The assets tab picked a workspace image for the profile picture (§1-66):
    stage it on the `image` row; the write-back registers it in RisuAI."""
    ck = _char(arg)
    try:
        r = assets.stage_changes(ck, 'host_asset_replace',
                                 [{'field': 'image', 'name': '프로필', 'path': str(arg.get('path') or '')}])
    except (assets.AssetError, files.FileError) as e:
        raise ApiError(400, str(e))
    return {"ok": True, **r}


def h_card_greeting_add(arg: dict) -> dict:
    return {"ok": True, "item": cardmod.add_greeting(_char(arg), str(arg.get("body") or ""))}


def h_card_greeting_delete(arg: dict) -> dict:
    _char(arg)
    try:
        return {"ok": True, **cardmod.delete_greeting(str(arg.get("id") or ""))}
    except LookupError as e:
        raise ApiError(404, str(e))


def h_card_script_update(arg: dict) -> dict:
    _char(arg)
    sid = str(arg.get("id") or "")
    entry = arg.get("entry")
    if not sid:
        raise ApiError(400, "id is required")
    if not isinstance(entry, dict):
        raise ApiError(400, "entry must be an object")
    try:
        return {"ok": True, **cardmod.update_script(sid, entry)}
    except LookupError as e:
        raise ApiError(404, str(e))


def h_card_script_add(arg: dict) -> dict:
    ck = _char(arg)
    entry = arg.get("entry")
    if not isinstance(entry, dict):
        raise ApiError(400, "entry must be an object")
    try:
        return {"ok": True, "id": cardmod.add_script(ck, str(arg.get("kind") or ""), entry)}
    except ValueError as e:
        raise ApiError(400, str(e))


def h_card_script_delete(arg: dict) -> dict:
    _char(arg)
    return {"ok": True, "deleted": cardmod.delete_script(str(arg.get("id") or ""))}


def h_card_script_move(arg: dict) -> dict:
    _char(arg)
    try:
        return {"ok": True, **cardmod.move_script(str(arg.get("id") or ""), _int(arg, "toSeq", 0))}
    except LookupError as e:
        raise ApiError(404, str(e))


def h_card_patch(arg: dict) -> dict:
    patch = cardmod.patch(_char(arg))
    pending = any(str(row['entry'].get('key') or '').startswith(assets.PENDING_PREFIX)
                  for row in cardmod.scripts(_char(arg), cardmod.ASSET_KIND))
    if pending and str(arg.get('stagedAssets') or '') != '1':
        raise ApiError(409, '미반영 에셋이 있습니다. 플러그인을 0.15.6 이상으로 갱신한 뒤 반영해 주세요.')
    return patch


def h_card_changes(arg: dict) -> dict:
    ck = _char(arg)
    out = cardmod.changes(ck)
    out["charKey"] = ck
    out["full"] = cardmod.is_full(ck)
    out["actions"] = _card_actions_pending(ck)
    out["conflicts"] = conflicts.count_for_card(ck)
    return out


def h_card_commit(arg: dict) -> dict:
    """The card write landed. Snapshot, and let the client re-read (see h_commit).

    The snapshot is the card as RisuAI held it BEFORE this write - the rows'
    baseline, which the re-read is about to replace. It used to be the
    working copy, i.e. what had just been written: a "반영 직전" that held the
    state after the 반영, so restoring it could not undo one (§1-103)."""
    ck = _char(arg)
    pending = cardmod.changes(ck)
    snapshots.create_card(ck, str(arg.get("label") or "반영 직전"), kind="auto", baseline=True)
    log.info("card commit char=%s shipped %s", ck, pending.get("total"))
    return {"charKey": ck, "shipped": pending.get("total"), "changes": pending}


def h_conflicts(arg: dict) -> dict:
    return conflicts.listing(str(arg.get("charKey") or ""), str(arg.get("chatKey") or ""))


def h_conflict_resolve(arg: dict) -> dict:
    try:
        if arg.get("all"):
            return conflicts.resolve_all(
                str(arg.get("kind") or ""), str(arg.get("choice") or "mine"),
                char_key=str(arg.get("charKey") or ""), chat_key=str(arg.get("chatKey") or ""))
        return conflicts.resolve(str(arg.get("kind") or ""), str(arg.get("id") or ""),
                                 str(arg.get("choice") or ""))
    except conflicts.ConflictError as e:
        raise ApiError(400, str(e))


def h_card_reset(arg: dict) -> dict:
    """Discard the card's working copy, global lorebook included, and say how
    much went - the bar's confirmation line wants the number, not the verb."""
    ck = _char(arg)
    pending = cardmod.changes(ck)
    snapshots.create_card(ck, "reset 직전", kind="auto")
    out = cardmod.reset_working(ck)
    out["lore"] = store.reset_lore_global(ck)
    return {"ok": True, "charKey": ck, **out, "discarded": pending.get("total") or 0}


def h_card_checkpoint_create(arg: dict) -> dict:
    kind = "auto" if arg.get("auto") else "user"
    return {"id": snapshots.create_card(_char(arg), str(arg.get("label") or ""), kind=kind)}


def h_card_checkpoint_list(arg: dict) -> dict:
    return {"checkpoints": snapshots.listing_card(_char(arg))}


def h_card_checkpoint_delete(arg: dict) -> dict:
    try:
        snapshots.delete_card(_char(arg), str(arg.get("id") or ""))
    except LookupError as e:
        raise ApiError(404, str(e))
    return {"ok": True}


def h_card_checkpoint_clear(arg: dict) -> dict:
    try:
        keep = int(arg.get("keep") or 0)
    except (TypeError, ValueError):
        raise ApiError(400, "keep 은 정수여야 합니다")
    return {"deleted": snapshots.clear_card(_char(arg), keep)}


def h_card_checkpoint_rename(arg: dict) -> dict:
    try:
        snapshots.rename_card(_char(arg), str(arg.get("id") or ""), str(arg.get("label") or ""))
    except LookupError as e:
        raise ApiError(404, str(e))
    except ValueError as e:
        raise ApiError(400, str(e))
    return {"ok": True}


def h_card_checkpoint_restore(arg: dict) -> dict:
    try:
        return snapshots.restore_card(_char(arg), str(arg.get("id") or ""))
    except LookupError as e:
        raise ApiError(404, str(e))


# --- checkpoints ------------------------------------------------------------

def _checkpoint(tk: str, label: str, kind: str = "user") -> str:
    """Kept as the local name; the implementation lives in snapshots.py so the
    action executor and this handler cannot drift apart."""
    return snapshots.create(tk, label, kind=kind)


def h_checkpoint_create(arg: dict) -> dict:
    # `auto: true` marks the plugin's own protective snapshots (before a bulk
    # replace, a range delete); without it this is the user pressing 저장.
    kind = "auto" if arg.get("auto") else "user"
    return {"id": _checkpoint(_chat(arg), str(arg.get("label") or ""), kind=kind)}


def h_checkpoint_list(arg: dict) -> dict:
    return {"checkpoints": snapshots.listing(_chat(arg))}


def h_checkpoint_delete(arg: dict) -> dict:
    try:
        snapshots.delete(_chat(arg), str(arg.get("id") or ""))
    except LookupError as e:
        raise ApiError(404, str(e))
    return {"ok": True}


def h_checkpoint_clear(arg: dict) -> dict:
    """Delete this chat's snapshots, keeping the `keep` newest (0 = all)."""
    try:
        keep = int(arg.get("keep") or 0)
    except (TypeError, ValueError):
        raise ApiError(400, "keep 은 정수여야 합니다")
    return {"deleted": snapshots.clear(_chat(arg), keep)}


def h_checkpoint_rename(arg: dict) -> dict:
    try:
        snapshots.rename(_chat(arg), str(arg.get("id") or ""), str(arg.get("label") or ""))
    except LookupError as e:
        raise ApiError(404, str(e))
    except ValueError as e:
        raise ApiError(400, str(e))
    return {"ok": True}


def h_checkpoint_restore(arg: dict) -> dict:
    try:
        return snapshots.restore(_chat(arg), str(arg.get("id") or ""))
    except LookupError as e:
        raise ApiError(404, str(e))


# --- the approval queue -----------------------------------------------------

def h_actions(arg: dict) -> dict:
    # `charKey` lists EVERY pending proposal of the bot, each with the chat it
    # rode on (§1-38): the bars' "제안 N 대기" counts across chats, and the
    # agent panel only ever showed the active chat's - the rest piled up
    # with no way to see or discard them.
    ck = str(arg.get("charKey") or "").strip()
    if ck and not arg.get("chatKey"):
        # Modules opened next to the bot (comma-separated keys) are listed too:
        # the agent's proposals for them are the same session's work.
        mods = [m for m in str(arg.get("modules") or "").split(",") if m and modmod.is_module_key(m)]
        keys_ = [ck, *mods]
        rows = db.query(
            f"SELECT * FROM pending_actions WHERE char_key IN ({','.join('?' * len(keys_))}) "
            "AND status = 'pending' ORDER BY created_at", tuple(keys_))
        names = {str(r.get("chat_key") or ""): str(r.get("name") or "") for r in store.chats_of(ck)}
        mod_names = {m: modmod.row(m)["name"] for m in mods}
        out = []
        for r in rows:
            a = actions._row(r)
            a["chatKey"] = str(r["chat_key"])
            a["chatName"] = names.get(str(r["chat_key"]), "")
            if a["charKey"] in mod_names:
                a["moduleName"] = mod_names[a["charKey"]]
            out.append(a)
        return {"actions": out}
    return {"actions": actions.pending(_chat(arg))}


def h_action_decide(arg: dict) -> dict:
    tk = _chat(arg)
    if arg.get('approve') is not False:
        action = actions.get(str(arg.get('id') or ''))
        if action:
            current = db.one('SELECT char_key FROM chats WHERE chat_key=?', (tk,))
            # A module opened next to the bot (app/modules.py) is not "another bot".
            if current and action['charKey'] != current['char_key'] and not modmod.is_module_key(action['charKey']):
                raise ApiError(400, '현재 봇의 제안만 승인할 수 있습니다.')
            if (actions.scope_of(action) == 'chat' or action['kind'] in ('host_writeback', 'host_save_copy')) and action['chatKey'] != tk:
                raise ApiError(400, '선택한 챗의 제안만 승인할 수 있습니다.')
    try:
        return actions.decide(str(arg.get("id") or ""), arg.get("approve") is not False, str(arg.get('mode') or ''))
    except actions.ActionError as e:
        raise ApiError(400, str(e))


def h_action_status(arg: dict) -> dict:
    """One proposal's recorded state - the panel asks after a dropped answer
    to its own approval, so it reports what happened instead of a failure."""
    act = actions.get(str(arg.get("id") or ""))
    if act is None:
        raise ApiError(404, "없는 작업입니다")
    return {"id": act["id"], "kind": act["kind"], "status": act["status"], "result": act["result"],
            "summary": act["summary"]}


def h_action_complete(arg: dict) -> dict:
    """The plugin reporting back on an action only it could carry out."""
    _chat(arg)
    try:
        return actions.complete(
            str(arg.get("id") or ""),
            arg.get("ok") is not False,
            str(arg.get("detail") or ""),
        )
    except actions.ActionError as e:
        raise ApiError(404, str(e))


def h_actions_clear(arg: dict) -> dict:
    ck = str(arg.get("charKey") or "").strip()
    if ck and not arg.get("chatKey"):
        # Every pending proposal of the bot, marked rejected (not deleted:
        # the log of what was proposed and turned down stays).
        n = db.execute(
            "UPDATE pending_actions SET status = 'rejected', decided_at = ? "
            "WHERE char_key = ? AND status = 'pending'", (db.now(), ck)).rowcount or 0
        log.info("actions cleared char=%s n=%s", ck, n)
        return {"cleared": n}
    return {"cleared": actions.clear(_chat(arg))}


# --- MCP (optional add-on, docs/08) -------------------------------------------

def h_mcp_status(arg: dict) -> dict:
    return {"addon": mcpaddon.status(), "bridge": mcpbridge.status()}


def h_mcp_reach(arg: dict) -> dict:
    try:
        return mcpserver.reach(str(arg.get("url") or ""))
    except (ValueError, OSError) as e:
        raise ApiError(400, str(e)) from e


def h_mcp_probe(arg: dict) -> dict:
    nonce = str(arg.get("nonce") or "")
    if not mcpserver.consume_probe_nonce(nonce):
        raise ApiError(404, "probe not found")
    return {"nonce": nonce}


def h_mcp_install(arg: dict) -> dict:
    return mcpaddon.install()


def h_mcp_uninstall(arg: dict) -> dict:
    return mcpaddon.uninstall()


def h_mcp_token(arg: dict) -> dict:
    """The MCP bearer token, for the panel to show and copy. Behind the
    backend token like every other route; `rotate` cuts off old clients."""
    return {"token": mcpbridge.token(rotate=bool(arg.get("rotate")))}


def h_mcp_activate(arg: dict) -> dict:
    if not mcpserver.mounted():
        raise ApiError(409, "MCP 가 설치되지 않았거나 불러오지 못했습니다. 설정 → 고급 기능에서 확인해 주세요.")
    return mcpbridge.set_enabled(True, arg.get("context") or {})


def h_mcp_deactivate(arg: dict) -> dict:
    return mcpbridge.set_enabled(False)


def h_risu_saved(arg: dict) -> dict:
    """When RisuAI's own save last reached its server (§1-80), for the panel's
    watch after a write-back. `available: false` = cannot tell on this setup."""
    from . import risupersist
    return risupersist.status()


async def h_mcp_poll(arg: dict) -> dict:
    return await mcpbridge.poll(arg.get("context") or {}, arg.get("_disconnected"))


ROUTES: dict[str, Handler] = {
    "GET /health": h_health,
    "POST /auth/claim": h_auth_claim,
    # The same health check as a POST, because a POST is the one thing a CDN
    # will not answer from its cache. The panel's connect probe uses this: a
    # cached error page on GET /health left it unable to connect for 49 and 79
    # seconds in the log, with no request reaching this process at all.
    "POST /health": h_health,

    "POST /clientlog": h_clientlog,
    "GET /logs": h_logs,
    "GET /plugin": h_plugin_info,
    "POST /update/check": h_update_check,
    "POST /update/apply": h_update_apply,
    "GET /plugin.js": h_plugin_js,
    "GET /diag": h_diag,
    "POST /diag/asset-echo": h_diag_asset_echo,
    "GET /diag/rs-probe": h_diag_rs_probe,

    "GET /studio/status": h_studio_status,
    "GET /studio/tag-suggest": h_studio_tag_suggest,
    "POST /studio/model-check": h_studio_model_check,
    "GET /studio/list": h_studio_list,
    "GET /studio/library": h_studio_library,
    "POST /studio/meta": h_studio_meta,
    "POST /studio/plan": h_studio_plan,
    "POST /studio/generate": h_studio_generate,
    "GET /studio/job": h_studio_job,
    "GET /studio/job/preview": h_studio_job_preview,
    "POST /studio/job/cancel": h_studio_job_cancel,
    "POST /agent/stop": h_agent_stop,
    "GET /chat/outcome": h_chat_outcome,
    "GET /agent/usage": h_agent_usage,
    "GET /agent/cache-history": h_agent_cache_history,
    "GET /agent/notes": h_agent_notes,
    "GET /agent/learning": h_agent_learning,
    "POST /agent/notes/save": h_agent_note_save,
    "POST /agent/notes/delete": h_agent_note_delete,
    "GET /agent/context": h_agent_context,
    "POST /studio/recipe": h_studio_recipe,
    "POST /studio/parse": h_studio_parse,
    "GET /studio/naming": h_studio_naming,
    "POST /studio/inpaint": h_studio_inpaint,
    "POST /studio/duplicates": h_studio_duplicates,
    "GET /studio/emotion-check": h_studio_emotion_check,
    "POST /studio/group": h_studio_group,
    "GET /studio/asset-rules": h_studio_asset_rules,
    "POST /studio/asset-rules": h_studio_asset_rules,
    "POST /studio/asset-match": h_studio_asset_match,
    "POST /studio/asset-bind": h_studio_asset_bind,
    "POST /studio/asset-coverage": h_studio_asset_coverage,
    "GET /studio/selection": h_studio_selection,
    "POST /studio/selection": h_studio_selection,
    "POST /studio/rename": h_studio_rename,
    "POST /studio/export": h_studio_export,
    "POST /studio/stage": h_studio_stage,

    "POST /assets/manifest": h_assets_manifest,
    "POST /assets/upload": h_assets_upload,
    "POST /assets/fail": h_assets_fail,
    "GET /assets/status": h_assets_status,
    "GET /assets/list": h_assets_list,
    "POST /assets/gc": h_assets_gc,
    "GET /assets/usage": h_assets_usage,
    "GET /assets/blob": h_assets_blob,
    "POST /assets/blob": h_assets_blob,
    "POST /files/download": h_file_download,
    "GET /charx/preview": h_charx_preview,
    "POST /charx/build": h_charx_build,
    "GET /files/download": h_file_download,
    "GET /files/thumb": h_file_thumb,
    "POST /files/thumb": h_file_thumb,
    "GET /files/stat": h_file_stat,
    "POST /files/stat": h_file_stat,
    "POST /files/zip": h_file_zip,
    "POST /files/upload-many": h_file_upload_many,
    "POST /files/upload-chunk": h_file_upload_chunk,
    "POST /assets/adopt": h_assets_adopt,

    "GET /config": h_config_get,
    "POST /config": h_config_set,
    "POST /config/test": h_config_test,
    "GET /websearch": h_websearch,
    "POST /websearch/test": h_websearch_test,
    "GET /vision": h_vision,
    "POST /vision/test": h_vision_test,

    "GET /presets": h_presets,
    "POST /presets/save": h_preset_save,
    "POST /presets/capture": h_preset_capture,
    "POST /presets/apply": h_preset_apply,
    "POST /presets/deselect": h_preset_deselect,
    "GET /keys": h_keys,
    "POST /keys/save": h_key_save,
    "POST /keys/delete": h_key_delete,
    "GET /models/catalog": h_models_catalog,
    "GET /catalog/providers": h_providers,
    "GET /codex/status": h_codex_status,
    "POST /codex/login/start": h_codex_login_start,
    "GET /codex/login/status": h_codex_login_status,
    "POST /codex/login/complete": h_codex_login_complete,
    "POST /codex/logout": h_codex_logout,
    "POST /codex/welcome": h_codex_welcome,
    "POST /copilot/login/start": h_copilot_login_start,
    "GET /copilot/login/status": h_copilot_login_status,
    "GET /copilot/usage": h_copilot_usage,
    "GET /permits": h_permits,
    "POST /permits/decide": h_permit_decide,
    "POST /presets/select": h_preset_select,
    "POST /presets/delete": h_preset_delete,

    "GET /skills": h_skills,
    "GET /skills/get": h_skill_get,
    "GET /skills/preview": h_skill_preview,
    "POST /skills/save": h_skill_save,
    "POST /skills/sync": h_skill_sync,
    "GET /skills/bundle": h_skill_bundle,
    "POST /skills/bundle/apply": h_skill_bundle_apply,
    "GET /skills/revisions": h_skill_revisions,
    "POST /skills/restore": h_skill_restore,
    "POST /skills/upload": h_skill_upload,
    "POST /skills/toggle": h_skill_toggle,
    "POST /skills/delete": h_skill_delete,
    "POST /skills/file": h_skill_file_put,
    "GET /skills/file": h_skill_file_get,
    "POST /skills/file/delete": h_skill_file_delete,

    "GET /files": h_files,
    "GET /files/outputs": h_files_outputs,
    "GET /files/read": h_file_read,
    "POST /files/text": h_file_text,
    "POST /files/upload": h_file_upload,
    "POST /files/delete": h_file_delete,
    "POST /files/mkdir": h_file_mkdir,
    "POST /files/move": h_file_move,
    "POST /files/copy": h_file_copy,
    "POST /files/clean": h_file_clean,
    "POST /files/cleanup-ai": h_file_cleanup_ai,

    "GET /workspace": h_workspace_list,
    "GET /bots": h_bots,
    "POST /bots/presence": h_bots_presence,
    "POST /bots/forget": h_bots_forget,
    "GET /chats/orphans": h_chats_orphans,
    "POST /chats/forget": h_chats_forget,
    "GET /modules/orphans": h_modules_orphans,
    "POST /modules/forget-orphans": h_modules_forget,
    "GET /storage/snapshots": h_storage_snapshots,
    "POST /storage/snapshots/delete": h_storage_snapshots_delete,
    "GET /storage/temp": h_storage_temp,
    "POST /storage/temp/clean": h_storage_temp_clean,
    "POST /workspace": h_workspace_create,
    "GET /workspace/get": h_workspace_get,
    "GET /workspace/dirty": h_workspace_dirty,
    "GET /workspace/folder": h_workspace_folder,
    "POST /workspace/folder/rename": h_workspace_folder_rename,
    "POST /persona/folder": h_persona_folder,
    "POST /persona/folder/rename": h_persona_folder_rename,
    "POST /persona/sync": h_persona_sync,
    "POST /persona/icon": h_persona_icon,
    "GET /persona": h_persona_get,
    "POST /persona/edit": h_persona_edit,
    "POST /persona/reset": h_persona_reset,
    "GET /persona/checkpoints": h_persona_checkpoints,
    "POST /persona/checkpoint": h_persona_checkpoint_create,
    "POST /persona/checkpoint/restore": h_persona_checkpoint_restore,
    "POST /persona/checkpoint/delete": h_persona_checkpoint_delete,
    "POST /persona/checkpoint/rename": h_persona_checkpoint_rename,
    "POST /persona/commit": h_persona_commit,
    "POST /persona/create": h_persona_create,
    "GET /persona/dirty": h_persona_dirty,
    "GET /personas": h_personas,
    "GET /modules": h_modules,
    "POST /home": h_home,
    "POST /module/sync": h_module_sync,
    "POST /module/forget": h_module_forget,
    "GET /module/dirty": h_module_dirty,
    "GET /module/combo": h_module_combo,
    "POST /module/combo": h_module_combo,
    "POST /module/parse": h_module_parse,
    "POST /module/export": h_module_export,

    "GET /turns": h_turns,
    "POST /turn": h_turn_edit,
    "POST /turn/insert": h_turn_insert,
    "POST /turn/delete": h_turn_delete,
    "POST /turn/split": h_turn_split,
    "POST /turn/merge": h_turn_merge,
    "POST /turn/bulk": h_turn_bulk,
    "POST /turn/bulk-set": h_turn_bulk_set,

    "GET /search": h_search,
    "GET /patch": h_patch,
    "GET /changes": h_changes,
    "POST /commit": h_commit,

    "POST /chat": h_chat,
    "POST /chat/attach": h_chat,
    "POST /session": h_session_create,
    "GET /session": h_session_get,
    "POST /session/move": h_session_move,
    "GET /sessions": h_sessions,
    "GET /sessions/all": h_sessions_all,
    "POST /session/delete": h_session_delete,
    "GET /agent/plan": h_workplan_get,
    "POST /agent/plan": h_workplan,
    "GET /staged": h_staged,
    "POST /approve": h_approve,
    "POST /staged/clear": h_staged_clear,
    "GET /cost": h_cost,
    "POST /reset": h_reset,

    "GET /lore": h_lore_list,
    "POST /lore": h_lore_add,
    "GET /lore/get": h_lore_get,
    "POST /lore/update": h_lore_update,
    "POST /lore/delete": h_lore_delete,
    "POST /lore/move": h_lore_move,

    "GET /memory": h_memory_list,
    "POST /memory/update": h_memory_update,
    "POST /memory/add": h_memory_add,
    "POST /memory/delete": h_memory_delete,
    "GET /memory/patch": h_memory_patch,
    "POST /memory/commit": h_memory_commit,
    "GET /lore/patch": h_lore_patch,

    "GET /card": h_card,
    "GET /card/scripts": h_card_scripts,
    "POST /card/field": h_card_field,
    "POST /card/portrait": h_card_portrait,
    "POST /card/greeting": h_card_greeting_add,
    "POST /card/greeting/delete": h_card_greeting_delete,
    "POST /card/script": h_card_script_update,
    "POST /card/script/add": h_card_script_add,
    "POST /card/script/delete": h_card_script_delete,
    "POST /card/script/move": h_card_script_move,
    "POST /card/assets/rename": h_card_assets_rename,
    "GET /card/patch": h_card_patch,
    "GET /card/changes": h_card_changes,
    "GET /conflicts": h_conflicts,
    "POST /conflict/resolve": h_conflict_resolve,
    "POST /card/commit": h_card_commit,
    "POST /card/reset": h_card_reset,
    "POST /card/checkpoint": h_card_checkpoint_create,
    "GET /card/checkpoints": h_card_checkpoint_list,
    "POST /card/checkpoint/rename": h_card_checkpoint_rename,
    "POST /card/checkpoint/delete": h_card_checkpoint_delete,
    "POST /card/checkpoint/clear": h_card_checkpoint_clear,
    "POST /card/checkpoint/restore": h_card_checkpoint_restore,

    "GET /export/risuchat": h_export_risuchat,
    "GET /export/md": h_export_md,

    "POST /checkpoint": h_checkpoint_create,
    "GET /checkpoints": h_checkpoint_list,
    "POST /checkpoint/rename": h_checkpoint_rename,
    "POST /checkpoint/delete": h_checkpoint_delete,
    "POST /checkpoint/clear": h_checkpoint_clear,
    "POST /checkpoint/restore": h_checkpoint_restore,

    "GET /risu/saved": h_risu_saved,
    "POST /risu/saved": h_risu_saved,
    "GET /mcp/status": h_mcp_status,
    "POST /mcp/status": h_mcp_status,
    "POST /mcp/reach": h_mcp_reach,
    "GET /mcp/probe": h_mcp_probe,
    "POST /mcp/install": h_mcp_install,
    "POST /mcp/uninstall": h_mcp_uninstall,
    "POST /mcp/token": h_mcp_token,
    "POST /mcp/bridge/activate": h_mcp_activate,
    "POST /mcp/bridge/deactivate": h_mcp_deactivate,
    "POST /mcp/bridge/poll": h_mcp_poll,

    "GET /actions": h_actions,
    "POST /actions/decide": h_action_decide,
    "POST /actions/complete": h_action_complete,
    "GET /actions/status": h_action_status,
    "POST /actions/clear": h_actions_clear,
}

# /plugin.js is fetched by RisuAI's updater, which cannot know our token.
AUTH_EXEMPT = {"GET /health", "POST /health", "GET /plugin.js", "POST /auth/claim", "GET /mcp/probe"}

_MIME = {
    "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif",
    "webp": "image/webp", "avif": "image/avif", "svg": "image/svg+xml", "bmp": "image/bmp",
    "mp3": "audio/mpeg", "wav": "audio/wav", "ogg": "audio/ogg", "m4a": "audio/mp4",
    "mp4": "video/mp4", "webm": "video/webm", "json": "application/json",
}


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def _log(method: str, path: str, status: int, started: float, note: str = "") -> None:
    """One line per request. Response size is included because payload size is
    itself a failure mode at these transcript sizes."""
    ms = int((time.time() - started) * 1000)
    line = f"{method} {path} -> {status} {ms}ms{(' ' + note) if note else ''}"
    if status >= 500:
        log.error(line)
    elif status >= 400:
        log.warn(line)
    elif path in _CHATTY and ms < 2000:
        # Thumbnail and poll traffic: hundreds of lines a minute that pushed
        # a whole studio session out of the ring. Kept at debug; a slow or
        # failing one still lands at info/warn above.
        log.debug(line)
    else:
        log.info(line)


_CHATTY = {"/assets/blob", "/files/download", "/workspace/dirty", "/studio/job",
           "/studio/job/preview", "/health", "/actions", "/staged", "/permits",
           "/files/stat", "/clientlog", "/mcp/bridge/poll", "/mcp/status"}


@app.api_route("/{path:path}", methods=["GET", "POST", "OPTIONS"])
async def dispatch(path: str, request: Request) -> Response:
    started = time.time()
    origin = request.headers.get("origin")

    if request.method == "OPTIONS":
        return Response(
            status_code=204,
            headers={**config.cors_headers(origin), "Access-Control-Max-Age": "86400"},
        )

    pathname = "/" + path
    key = f"{request.method} {pathname}"
    handler = ROUTES.get(key)

    # 404 before auth: otherwise an unauthenticated caller could map the API by
    # watching 401 vs 404.
    if handler is None:
        _log(request.method, pathname, 404, started)
        return _json(404, {"error": f"no route: {key}"}, origin)

    addr = request.client.host if request.client else ""
    if key not in AUTH_EXEMPT:
        if _rate_limited(addr):
            _log(request.method, pathname, 429, started, addr)
            return _json(429, {"error": "too many failed attempts"}, origin)
        ok, addr = _authorized(request)
        if key == "POST /mcp/reach":
            # Diagnostics require the backend token even during migration grace
            # or an explicit loopback authentication opt-out.
            ok = hmac.compare_digest(request.headers.get("authorization") or "",
                                     f"Bearer {config.ensure_token()}")
        if not ok:
            _auth_fails[addr].append(time.time())
            _log(request.method, pathname, 401, started, addr)
            # Never echo the presented or expected token.
            return _json(401, {"error": "unauthorized"}, origin)

    arg: dict[str, Any] = {"_addr": addr}
    arg.update(dict(request.query_params))

    # A database from a newer version (db.REFUSED): only the probe and the
    # plugin file answer; everything else would touch the DB.
    if db.REFUSED and key not in AUTH_EXEMPT:
        _log(request.method, pathname, 503, started, "schema too new")
        return _json(503, {"error": db.REFUSED}, origin)

    if key == "GET /plugin.js":
        f = _plugin_file()
        if f is None:
            return _json(404, {"error": "no built plugin available"}, origin)
        _log(request.method, pathname, 200, started, f.name)
        return Response(
            content=f.read_bytes(),
            media_type="application/javascript; charset=utf-8",
            headers={**config.cors_headers(origin), "Cache-Control": "no-cache"},
        )

    if key in ("GET /files/thumb", "POST /files/thumb"):
        # A small WebP preview of a space image (usability batch item 4): the
        # studio grids used to pull the full ~2MB PNG per cell through the
        # plugin's RPC relay. files.thumb_bytes renders ~360px into a disk
        # cache keyed by (path, mtime, w); anything it cannot thumb streams
        # the original, so this route never breaks a picture /files/download
        # could serve. no-store for the tunnel-edge reason documented below.
        if request.method == "POST":
            raw = await request.body()
            try:
                arg.update(json.loads(raw) if raw else {})
            except ValueError:
                return _json(400, {"error": "body is not valid JSON"}, origin)
        try:
            ck = _scope(arg)
            target = files._resolve(ck, str(arg.get("path") or ""))
        except ApiError as e:
            _log(request.method, pathname, e.status, started, str(e))
            return _json(e.status, e.payload, origin)
        except files.FileError as e:
            _log(request.method, pathname, 400, started, str(e))
            return _json(400, {"error": str(e)}, origin)
        if not target.is_file():
            _log(request.method, pathname, 404, started, str(arg.get("path") or ""))
            return _json(404, {"error": "no such file", "path": arg.get("path")}, origin)
        try:
            width = max(64, min(1536, int(arg.get("w") or 360)))
        except (TypeError, ValueError):
            width = 360
        data, mime = await run_in_threadpool(files.thumb_bytes, target, width)
        if not mime:
            mime = _MIME.get(target.suffix.lower().lstrip("."), "application/octet-stream")
        _log(request.method, pathname, 200, started, f"{target.name} {len(data) // 1024}KB thumb")
        return Response(content=data, media_type=mime, headers={
            **config.cors_headers(origin),
            "Cache-Control": "no-store",
        })

    if key in ("GET /files/download", "POST /files/download"):
        # A workspace file as bytes, for things the JSON preview cannot carry
        # - a charx, an image the agent made. Streamed: a 150MB charx must not
        # be read into memory to be served. POST as well as GET, and no-store:
        # a cache in front of the backend (a tunnel's edge) was seen serving
        # one GET's bytes for every query string, which turned a grid of
        # thumbnails into a grid of the same picture.
        if request.method == "POST":
            raw = await request.body()
            try:
                arg.update(json.loads(raw) if raw else {})
            except ValueError:
                return _json(400, {"error": "body is not valid JSON"}, origin)
        try:
            ck = _scope(arg)
            target = files._resolve(ck, str(arg.get("path") or ""))
        except ApiError as e:
            _log(request.method, pathname, e.status, started, str(e))
            return _json(e.status, e.payload, origin)
        except files.FileError as e:
            _log(request.method, pathname, 400, started, str(e))
            return _json(400, {"error": str(e)}, origin)
        if not target.is_file():
            _log(request.method, pathname, 404, started, str(arg.get("path") or ""))
            return _json(404, {"error": "no such file", "path": arg.get("path")}, origin)
        size = target.stat().st_size
        _log(request.method, pathname, 200, started, f"{target.name} {size // 1024}KB")
        quoted = urllib.parse.quote(target.name)

        def _iter(p: pathlib.Path, chunk: int = 1 << 20):
            with p.open("rb") as fh:
                while True:
                    block = fh.read(chunk)
                    if not block:
                        break
                    yield block
        return StreamingResponse(
            _iter(target),
            media_type=_MIME.get(target.suffix.lower().lstrip("."), "application/octet-stream"),
            headers={
                **config.cors_headers(origin),
                "Content-Length": str(size),
                "Content-Disposition": f"attachment; filename*=UTF-8''{quoted}",
                "Cache-Control": "no-store",
            },
        )

    if key == "POST /files/upload-many":
        # Binary body: 4-byte big-endian header length, a JSON header
        # ({charKey, dir, extract, files:[{name, rel, size}]}), then the
        # files' bytes back to back. No base64, one round trip per batch.
        raw = await request.body()
        if len(raw) > config.MAX_BODY_BYTES:
            return _json(413, {"error": "body too large", "limit": config.MAX_BODY_BYTES}, origin)
        if len(raw) < 4:
            return _json(400, {"error": "empty body"}, origin)
        hlen = int.from_bytes(raw[:4], "big")
        try:
            header = json.loads(raw[4:4 + hlen])
        except ValueError:
            return _json(400, {"error": "header is not valid JSON"}, origin)
        if not isinstance(header, dict) or not isinstance(header.get("files"), list):
            return _json(400, {"error": "header needs files[]"}, origin)
        try:
            ck = _write_scope(header)
            out = await run_in_threadpool(
                files.upload_many, ck, str(header.get("dir") or ""), header["files"],
                raw[4 + hlen:], extract=bool(header.get("extract")))
        except ApiError as e:
            _log(request.method, pathname, e.status, started, str(e))
            return _json(e.status, e.payload, origin)
        except files.FileError as e:
            _log(request.method, pathname, 400, started, str(e))
            return _json(400, {"error": str(e)}, origin)
        _log(request.method, pathname, 200, started, f"{out['count']} files {out['size'] // 1024}KB")
        return _json(200, out, origin)

    if key == "POST /files/upload-chunk":
        # One piece of a file too big for a single body: same binary framing as
        # upload-many ([u32 header len][JSON header][bytes]), header
        # {charKey, dir, name, rel, offset, total, last, extract}. A 140MB
        # .charx cannot go any other way - the body limit is 64MB, and a relay
        # in front of the backend would not take it even if it could.
        raw = await request.body()
        if len(raw) > config.MAX_BODY_BYTES:
            return _json(413, {"error": "body too large", "limit": config.MAX_BODY_BYTES}, origin)
        if len(raw) < 4:
            return _json(400, {"error": "empty body"}, origin)
        hlen = int.from_bytes(raw[:4], "big")
        try:
            header = json.loads(raw[4:4 + hlen])
        except ValueError:
            return _json(400, {"error": "header is not valid JSON"}, origin)
        if not isinstance(header, dict):
            return _json(400, {"error": "header must be an object"}, origin)
        try:
            ck = _write_scope(header)
            out = await run_in_threadpool(
                files.upload_chunk, ck, str(header.get("dir") or ""),
                str(header.get("name") or ""), str(header.get("rel") or ""),
                _int(header, "offset", 0), _int(header, "total", 0), raw[4 + hlen:],
                last=bool(header.get("last")), extract=bool(header.get("extract")))
        except ApiError as e:
            _log(request.method, pathname, e.status, started, str(e))
            return _json(e.status, e.payload, origin)
        except files.FileError as e:
            _log(request.method, pathname, 400, started, str(e))
            return _json(400, {"error": str(e)}, origin)
        _log(request.method, pathname, 200, started,
             f"{out.get('received', 0) // 1024}KB/{out.get('total', 0) // 1024}KB")
        return _json(200, out, origin)

    if key == "POST /files/zip":
        # Several files, or a folder, as one archive - the files tab's
        # multi-select download. Built in a temp file on the threadpool and
        # streamed, then removed once the response has gone out.
        raw = await request.body()
        try:
            body = json.loads(raw) if raw else {}
        except ValueError:
            return _json(400, {"error": "body is not valid JSON"}, origin)
        paths = body.get("paths")
        if not isinstance(paths, list) or not all(isinstance(p, str) for p in paths):
            return _json(400, {"error": "paths[] 가 필요합니다"}, origin)
        try:
            ck = _scope(body)
            tmp, count = await run_in_threadpool(files.zip_paths, ck, paths)
        except ApiError as e:
            _log(request.method, pathname, e.status, started, str(e))
            return _json(e.status, e.payload, origin)
        except files.FileError as e:
            _log(request.method, pathname, 400, started, str(e))
            return _json(400, {"error": str(e)}, origin)
        size = tmp.stat().st_size
        name = str(body.get("name") or "").strip() or "files"
        if not name.lower().endswith(".zip"):
            name += ".zip"
        _log(request.method, pathname, 200, started, f"{count} files {size // 1024}KB")

        def _iter_tmp(p: pathlib.Path, chunk: int = 1 << 20):
            try:
                with p.open("rb") as fh:
                    while True:
                        block = fh.read(chunk)
                        if not block:
                            break
                        yield block
            finally:
                try:
                    p.unlink()
                except OSError:
                    pass
        return StreamingResponse(
            _iter_tmp(tmp),
            media_type="application/zip",
            headers={
                **config.cors_headers(origin),
                "Content-Length": str(size),
                "Content-Disposition": f"attachment; filename*=UTF-8''{urllib.parse.quote(name)}",
                "Cache-Control": "no-store",
            },
        )

    if key in ("GET /assets/blob", "POST /assets/blob"):
        # Raw bytes, same special case as /plugin.js: the JSON envelope would
        # base64 a 5MB image into 7MB of text for nothing. The panel POSTs the
        # key (see /files/download above for why); GET stays for tools.
        if request.method == "POST":
            raw = await request.body()
            try:
                arg.update(json.loads(raw) if raw else {})
            except ValueError:
                return _json(400, {"error": "body is not valid JSON"}, origin)
        akey = str(arg.get("key") or "")
        found = assets.read_bytes(akey) if assets.key_ok(akey) else None
        if found is None:
            _log(request.method, pathname, 404, started, akey)
            return _json(404, {"error": "asset not in store", "key": akey}, origin)
        data, ext = found
        _log(request.method, pathname, 200, started, f"{len(data) // 1024}KB {akey[-20:]}")
        return Response(
            content=data,
            media_type=_MIME.get(ext, "application/octet-stream"),
            headers={**config.cors_headers(origin), "Cache-Control": "no-store"},
        )

    if key == "POST /chat":
        raw = await request.body()
        try:
            body = json.loads(raw) if raw else {}
        except ValueError:
            return _json(400, {"error": "body is not valid JSON"}, origin)
        sid = str(body.get("sessionId") or "")
        prompt = str(body.get("prompt") or "")
        if not sid or not prompt:
            return _json(400, {"error": "sessionId 와 prompt 가 필요합니다"}, origin)
        mode = str(body.get("mode") or "")
        persona = str(body.get("persona") or "")
        # The module the bot tabs show right now ('' = the bot) and the modules
        # opened alongside (app/modules.py) - the agent edits the target.
        target = str(body.get("target") or "")
        opened = [str(k) for k in (body.get("modules") or []) if k][:40]
        # Modules RisuAI turns on for this bot/chat that the panel has not opened.
        linked = [{"id": str(m.get("id") or ""), "name": str(m.get("name") or "")[:120]}
                  for m in (body.get("linked") or []) if isinstance(m, dict) and m.get("id")][:60]
        log.info("POST /chat session=%s prompt=%sB mode=%s target=%s", sid, len(prompt), mode or "-", target or "-")
        # The turn runs in its own task; this response only follows it, so a
        # dropped connection no longer ends the turn (§1-119).
        turn = session.start_turn(sid, prompt, mode, persona, target=target, modules=opened, linked=linked)
        return StreamingResponse(
            session.follow(turn),
            media_type="application/x-ndjson; charset=utf-8",
            headers={
                **config.cors_headers(origin),
                "Cache-Control": "no-cache, no-transform",
                "X-Accel-Buffering": "no",
            },
        )

    if key == "POST /chat/attach":
        # The panel lost the /chat stream mid-turn and picks it up again from
        # the last line it read (§1-119). 404 = no turn to follow (it ended
        # long ago, or the backend restarted): the panel shows its error.
        raw = await request.body()
        try:
            body = json.loads(raw) if raw else {}
        except ValueError:
            return _json(400, {"error": "body is not valid JSON"}, origin)
        sid = str(body.get("sessionId") or "")
        try:
            after = int(body.get("after") or 0)
        except (TypeError, ValueError):
            after = 0
        turn = session.turn_for(sid)
        if turn is None:
            _log(request.method, pathname, 404, started, sid[:8])
            return _json(404, {"error": "이어 받을 턴이 없습니다"}, origin)
        log.info("POST /chat/attach session=%s after=%s of=%s done=%s", sid, after, len(turn.lines), turn.done)
        return StreamingResponse(
            session.follow(turn, after),
            media_type="application/x-ndjson; charset=utf-8",
            headers={
                **config.cors_headers(origin),
                "Cache-Control": "no-cache, no-transform",
                "X-Accel-Buffering": "no",
            },
        )

    if request.method == "POST":
        raw = await request.body()
        if len(raw) > config.MAX_BODY_BYTES:
            return _json(413, {"error": "body too large", "limit": config.MAX_BODY_BYTES}, origin)
        if raw:
            try:
                parsed = json.loads(raw)
            except ValueError:
                return _json(400, {"error": "body is not valid JSON"}, origin)
            if not isinstance(parsed, dict):
                return _json(400, {"error": "body must be a JSON object"}, origin)
            arg.update(parsed)
            log.debug("%s body %s", key, log.shape(parsed))

    # Trusted connection metadata must overwrite any query/body lookalikes.
    arg["_addr"] = addr
    arg["_direct_loopback"] = config.direct_loopback(request)
    if key == "POST /mcp/bridge/poll":
        # The long poll ends the MCP lease the moment its client goes away
        # (the RisuAI window closed), instead of waiting it out.
        arg["_disconnected"] = request.is_disconnected
    try:
        if inspect.iscoroutinefunction(handler):
            out = await handler(arg)
        else:
            out = await run_in_threadpool(handler, arg)
    except ApiError as e:
        _log(request.method, pathname, e.status, started, str(e))
        return _json(e.status, e.payload, origin)
    except (workspace.WorkspaceError, chatfmt.ChatFormatError) as e:
        _log(request.method, pathname, 400, started, str(e))
        return _json(400, {"error": str(e)}, origin)
    except Exception as e:  # noqa: BLE001 - the dispatcher is the last line
        # A 500 is a bug in us; the traceback is the only thing that makes it
        # diagnosable after the fact, and it goes to the log, never to the client.
        error_id = uuid.uuid4().hex
        summary = log.redact_secrets(f"{type(e).__name__}: {e}")
        summary = " ".join(summary.split())[:200]
        log.exception(f"unhandled errorId={error_id} in {key} arg={log.shape(arg)}")
        _log(request.method, pathname, 500, started, f"errorId={error_id} {summary}")
        return _json(500, {"error": summary, "errorId": error_id}, origin)

    payload = out if out is not None else {"ok": True}
    res = _json(200, payload, origin)
    size = len(res.body or b"")
    _log(request.method, pathname, 200, started, f"{size // 1024}KB" if size > 4096 else "")
    return res


@app.on_event("startup")
async def _startup() -> None:
    config.load()
    config.ensure_token()
    try:
        await run_in_threadpool(db.connect)
    except db.SchemaTooNew as e:
        # Up, but only to explain: everything else on startup touches the DB.
        log.error("refusing to run: %s", e)
        return
    await run_in_threadpool(studiojob.recover_interrupted)
    await run_in_threadpool(config.migrate_once, db.has_migration, db.mark_migration)
    # Rows first, then seeds: an old install's rows become folders, and the
    # seed step (already marked there) leaves them alone.
    await run_in_threadpool(skills.migrate_rows_once)
    await run_in_threadpool(skills.seed_once)
    await run_in_threadpool(skills.defaults_once)
    await run_in_threadpool(skills.retire_once)
    await run_in_threadpool(skills.refresh_studio_ops_once)
    await run_in_threadpool(skills.refresh_lore_scope_once)
    await run_in_threadpool(skills.refresh_lore_authoring_once)
    await run_in_threadpool(skills.refresh_preset_scope_once)
    await run_in_threadpool(skills.refresh_method_skills_once)
    # The per-bot user files and the old studio library move into the global
    # space once (space_v1). Move + manifest only; tools/rollback_space.py
    # replays the manifest in reverse.
    await run_in_threadpool(workspace.migrate_to_space)
    # The studio's flat layout folds into config/ + output/ once (studio_v2).
    await run_in_threadpool(workspace.migrate_studio_v2)
    from . import studiodefaults
    await run_in_threadpool(studiodefaults.install)
    # Deliverables leave the (now hidden) hina/ area for projects/<봇>/out once.
    await run_in_threadpool(workspace.migrate_out_v3)
    # There is always a selected preset; on an existing install it is seeded
    # from whatever config.json already holds, so nothing appears to be lost.
    await run_in_threadpool(presets.ensure_default)
    # The agent's temp files (hina/<봇>/scratch·scripts, .part fragments) are
    # swept by age at boot and on a timer (§1-34, config workspace.autoClean).
    asyncio.get_running_loop().create_task(_auto_clean_loop())
    # The MCP add-on, when installed (mcpaddon): a removal requested while it
    # was loaded happens now, before anything imports it.
    mcpserver.init(asyncio.get_running_loop())
    await run_in_threadpool(mcpaddon.sweep_pending_removal)
    if await run_in_threadpool(mcpaddon.startup):
        try:
            await mcpserver._enable_async()
        except Exception as e:  # noqa: BLE001 - an add-on must never stop the backend
            log.warn("mcp enable failed: %s", e)
    log.info("ready port=%s agent=%s", config.PORT, "on" if agent_ready() else "off")


async def _auto_clean_loop() -> None:
    while True:
        try:
            await run_in_threadpool(files.auto_clean)
        except Exception as e:  # noqa: BLE001 - a sweep must never take the server down
            log.warn("auto-clean failed: %s", e)
        hours = float(((config.section("workspace") or {}).get("autoClean") or {}).get("everyHours") or 6)
        await asyncio.sleep(max(1.0, hours) * 3600)


@app.on_event("shutdown")
async def _shutdown() -> None:
    # A clean stop folds the WAL away, so data/ at rest is one file.
    await run_in_threadpool(db.close)
