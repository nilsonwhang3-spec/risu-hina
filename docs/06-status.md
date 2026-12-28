# 06. Implementation status — as of 2026-12-28 (v0.16.3, Risu Hina)

## 0.16.3 (2026-12-28): 스킬 ZIP 업데이트·다중 가져오기·파일 포함 롤백

- **스킬 ZIP 제자리 업데이트:** 이미 설치된 스킬과 같은 이름의 ZIP을 다시 올리면 409 충돌 확인 모달을 띄우고, 덮어쓰기 선택 시 중복 생성 대신 기존 스킬을 제자리에서 새 버전으로 업데이트합니다(켜기/끄기·순서·상시 적용 유지, 삭제된 구 첨부 파일 정리).
- **다중 파일 선택 및 안내 개선:** 가져오기 파일 선택 창에서 여러 `.zip`/`.md`/`.py` 파일을 한 번에 골라 순차 등록할 수 있습니다. 중첩 폴더·다중 스킬 ZIP 업로드 시 개별 스킬 폴더 압축 안내 문구를 명확히 표시하고, 스킬 내부 첨부 파일 하위 폴더 허용 깊이를 4단계까지 완화했습니다.
- **첨부 파일 포함 스냅샷·복원:** 스킬 변경 기록(`_archive` / `restore`)이 `SKILL.md`뿐 아니라 `references/`·`scripts/` 등 첨부 파일도 함께 백업·복원하도록 보강했습니다(기존 구버전 스냅샷과 하위 호환).

## 0.16.2 (2026-12-27): 보안 하드닝

- **연결 보안:** 연결 확인 전 토큰 선전송을 차단하고, 웹 공개 도메인 릴레이의 위험 동의 게이트와 원격 평문 `http://` 연결 경고/차단을 추가했습니다(`mcp_stdio.py` 포함).
- **시크릿 저장:** 시크릿 디렉터리·파일에 POSIX `0700`/`0600` 및 Windows 사용자/SYSTEM/관리자 전용 ACL을 적용하고, 원자적 교체 방식으로 저장합니다.
- **시크릿 노출 방지:** `.gitignore`/`.dockerignore`/번들러에서 `.env` 및 시크릿을 차단하고, 프론트·백엔드 공통 시크릿 마스킹과 500 오류 ID를 적용했습니다. URL origin 변경 시 토큰을 초기화합니다.

## 0.16.1 (2026-12-27): Claude Desktop용 Python stdio MCP 브리지 및 연결 설정 개선

- **MCP 브리지:** Claude Desktop용 자체 Python stdio MCP 브리지(`python -m app.mcp_stdio`)를 추가했습니다. Node.js 없이 Streamable HTTP/SSE `/mcp`를 중계합니다.
- **MCP 마법사:** Claude Desktop 탭에 OS 토글과 `claude_desktop_config.json` 원클릭 복사를 지원하고 가이드 문서를 업데이트했습니다.

## 0.16.0 (2026-12-27): 인증 기본 정책 강화, MCP 온보딩, 디자인 시스템 개편

- **함께 업데이트:** 백엔드와 플러그인을 반드시 함께 **0.16.0**으로 업데이트해야 합니다.
- **인증:** 로컬 연결에도 토큰을 상시 요구하는 기본 정책으로 전환했습니다. 기존 로컬 사용자는 업그레이드 후 최초 실행부터 14일 이내에 직접 루프백 연결로 기존 토큰을 1회 자동 인계받습니다. 인계 후 또는 기간 만료 시 자동 인계가 닫히며, 필요하면 `data/token.txt`를 연결 설정에 직접 입력합니다.
- **MCP 연결:** 상시 진입점과 4단계 온보딩 마법사를 제공하고 클라이언트별 연결 설정을 원클릭으로 복사할 수 있습니다.
- **MCP 진단:** 인증된 `GET /mcp/status` 진단과 `POST /mcp/reach` 헤어핀 검사를 추가했습니다. Tailscale 주소 검증과 SSRF 방어를 적용합니다. Tailscale은 선택 기능이며 이 프로젝트는 Tailscale과 제휴하지 않습니다.
- **UI:** 전체 프론트엔드 CSS 디자인 시스템을 전면 개편했습니다.
- **라이선스:** MIT 라이선스를 도입했습니다.

## 0.15.67 (2026-12-06): §1-143 approved proposal cards no longer come back, the AI chat keeps the reader's scroll, Auto 모드 from the 승인 popover; §1-144 a Gemini thought signature from another endpoint is not replayed

## §1-143 (2026-12-06): approved cards leave, the log stops jumping, Auto from the 승인 popover

- **Report (user):** after approving an AI proposal its card stayed in the conversation; as they piled up during
  follow-up work the conversation could not be seen, and the scroll kept resetting. Request: an Auto 모드 button next
  to 전체 승인 in the title-row 승인 popover.
- **Cause 1 (cards):** several queue reads overlap during a turn (every proposing tool's result, the title-row 승인's
  decided hook, the MCP poll, the row's own re-read). Each redraws the tray with whatever it got, so a read that started
  before an approval and answered after a newer one put the approved rows back, and they stayed until the next read.
- **Change 1 (`ui/agent.ts`):** `refreshStaged` / `refreshActions` number their reads (`stagedGen`, `actionsGen`); only
  the newest issued read draws.
- **Cause 2 (scroll):** `scroll()` jumped to the bottom on every stream event (tool, thinking, text), so scrolling up to
  read during a turn was undone within a second.
- **Change 2:** the log follows the bottom only while the reader is within 48px of it (a scroll listener sets
  `pinned`); a new turn and a loaded conversation force it; a ResizeObserver keeps a pinned log at the bottom when the
  tray grows over it.
- **Change 3 (`ui/pendingpop.ts`):** `Auto 모드 켜기` beside 전체 승인 / 전체 거절 while this conversation is Manual. It is the
  agent pane's own toggle (`setAutoToggle`, registered by `agentpane.ts`), so it turns on Auto for the open AI
  conversation only and approves what waits there; the popover re-reads 1.5s later.
- **Test:** tsc, plugin smoke, agent_planning_ui, agent_stream_outcome. The race and the scroll were not driven by a test;
  not measured in a live panel.

## §1-144 (2026-12-05): a thought signature another endpoint minted is not sent to Gemini

- **Report:** a conversation started through the Vercel AI gateway and continued on the Gemini API directly failed with
  400 "Corrupted thought signature" (INVALID_THOUGHT_SIGNATURE).
- **Cause:** a Gemini thought signature is only valid where it was issued; the history (and `toolsigs`' stored copy)
  replayed the gateway's signatures to the other endpoint.
- **Change:** `session.drop_foreign_signatures` strips `extra_content` from tool calls of responses whose `provider_url`
  host differs from the current model's `base_url` host and returns their ids; `toolsigs.SKIP` (a ContextVar) keeps
  `toolsigs.attach` from putting the stored copy back and removes one already on such a call. Responses without
  `provider_url` (older histories) are left alone.
- **Test:** `tests/test_history.py`, `tests/test_toolsigs.py` (gate). Not measured against a live Gemini endpoint.

## 0.15.66 (2026-12-02): §1-141 pydantic-ai 2.33 → 2.77 (GHSA-4cj4-hgwf-4hc4); §1-142 정보 · 로그 leads with the 캐시 기록 chart and every chat's AI conversations (paged, open, delete)

## 0.15.65 (2026-12-01): §1-137 MCP card explains Antigravity; §1-138 캐시 기록 (cache share per turn and per model); §1-139 Gemini search helper uses Vertex keys and refuses other keys

## 0.15.64 (2026-12-01): §1-136 Copilot Gemini summaries no longer fail (ContextCapacityError); a slow native web search waits 180s and stops instead of falling through

## 0.15.63 (2026-11-29): §1-134 스킬 업데이트 from a release, arca HTML / reroll-safe checkpoints / reasoning bypass in the skills; §1-135 v5 remaining quota

## 0.15.62 (2026-11-28): §1-133 character reference on v5 (fidelity fixed at 1), one cost estimate, the style-only mode

## 0.15.61 (2026-11-17): §1-132 the Copilot device code is visible on a phone

## 0.15.60 (2026-11-16): §1-131 Manual/Auto 승인 toggle; GitHub Copilot as an API key (device-code login, usage line)

## 0.15.59 (2026-11-15): §1-130 the lorebook token budget goes up to 999999; saving 메타정보 no longer cuts it to 4096

## 0.15.58 (2026-11-11): §1-128 a Vertex 429 is waited out and retried, and names the endpoint; §1-129 setup.bat -Service without admin or NSSM still starts the server; a ChatGPT-plan limit mid-stream is explained

## 0.15.57 (2026-11-05): §1-125 output-cap hint says 32000; §1-126 the API key is optional (local LLM); §1-127 OpenCode Go/Zen get x-opencode-session

## 0.15.56 (2026-10-31): §1-124 Google AI Studio no longer gets fields it now refuses (prompt_cache_key 400)

## 0.15.55 (2026-10-31): §1-123 an OpenRouter in-flight 402 waits and retries, and explains itself

## 0.15.54 (2026-10-31): §1-122 studio_recipe reads an i2i PNG; empty Gemini replies no longer jam a conversation

## 0.15.53 (2026-10-26): §1-120 검수 keeps its grid during a batch; §1-121 a lost AI turn shows its own error, 429 by status, reports keep the error line

## 0.15.52 (2026-10-24): §1-119 an AI turn survives its connection (RisuAI desktop 240s cap); the panel reattaches

## 0.15.51 (2026-10-23): §1-118 the title row keeps 닫기 on screen on an upright iPhone; studio defaults trimmed

## 0.15.50 (2026-10-20): §1-117 web RisuAI connects to a backend on 127.0.0.1

## 0.15.49 (2026-10-18): §1-116 an MCP add-on that lost a dependency reinstalls itself at startup

## 0.15.48 (2026-10-18): §1-115 MCP installs on Python 3.14 (FastAPI 0.118.3 / Starlette 0.48.0)

## 0.15.47 (2026-10-18): §1-113~114 오류 제보 block, a long silent think no longer drops the AI chat at 60 seconds

## 0.15.46 (2026-10-17): §1-112 an entry deleted in RisuAI no longer blocks every 반영 after the conflict is resolved

## 0.15.45 (2026-10-16): §1-111 setup.bat starts the server as an ordinary process, from any install path

## 0.15.44 (2026-10-16): §1-110 PocketRisu relay connect failure named, setup.bat waits when double-clicked, Docker PocketRisu guide

## 0.15.43 (2026-10-15): §1-107~109 대조 without the panel blinking, orphan chat JSON, desktop fetch-failure hint, context compression before the hard limit

## 0.15.42 (2026-10-12): §1-106 저장공간 정리 in four sections — orphan bots/chats/modules, snapshots, images, temp files

## 0.15.41 (2026-10-11): §1-103~105 shared snapshots, image store, proposal progress, 새 대화, workspace speed, renamed bot folders

## §1-142 (2026-12-02): 정보 · 로그 leads with 캐시 기록 (as a chart) and every chat's AI conversations

- **Request (user):** 캐시 기록 was folded in 고급 설정 and not found — move it to the top of 정보 · 로그 and draw it as a
  graph. And a card listing the AI conversations, a click opening one: someone could not find an earlier conversation
  (the panel's 이전 대화 lists only the chat open now).
- **Change (`ui/infocards.ts`):** 캐시 기록 card = turn-count picker (50/100/200/500), overall rate, an SVG bar per turn
  (oldest left, height = cache rate, zero-cache turns a grey stub, dashed overall line, hover names the turn), one line
  per model, the table folded under 턴별 표 보기. Removed from 고급 설정. AI 대화 목록 card = search (title · bot · chat ·
  any user message) over `GET /sessions/all?q=&limit=&offset=` (`session.list_everywhere`: every chat, newest first,
  with bot and chat names; the hidden MCP session left out; LIKE wildcards escaped), 50 a page with `hasMore` and a
  더 보기 button (user: the list must be paginated). A click calls `AgentPanel.openSession`:
  this chat's conversation opens as it is; another chat's is shown with the §1-100 carry question (여기서 이어가기 /
  이 챗의 대화로 전환) via `state.pointCarry`, then settings closes. Both cards read on first sight of the pane
  (`paneShown`), not when settings is built.
- **삭제 (user):** each row has a two-press 삭제 → `POST /session/delete` (`session.delete`): the transcript (plan
  included) and the session row go, and its saved tool results folder; queued proposals stay with the chat (their
  `session_id` goes NULL by the FK) and the cost ledger keeps the spend. Refused: the MCP session, a turn still running
  (409). Deleting the conversation the panel shows or offers to carry resets the panel.
- **Test:** `tests/test_sessions_all.py` (gate: listing, search, paging, delete); plugin smoke checks the card order,
  both read on showing, 50 + 더 보기, and the two-press delete. The open-on-click path is not driven by the smoke.

## §1-141 (2026-12-01): pydantic-ai 2.33.0 → 2.77.0 (openai 3.3.1 → 3.61.0)

- **Why:** §1-140 (GHSA-4cj4-hgwf-4hc4 applies to Hina's stored-and-reloaded history).
- **History writes (`agentcontext.AutoContext`):** from 2.7x `before_model_request` gets a copy of the history; only
  `append`/`extend` are mirrored back (deprecated). Hina's in-place edits — clipped tool results, the continuity
  handoff, the plan, and the summary that replaces the head — lasted one request: the plan vanished on the tool step,
  and every request of a turn summarized again. `before_model_request` now works on a plain copy and writes the result
  to `ctx.messages` (the run's history) in a `finally`, so a paid summary stays even when the run then stops at the hard
  budget. Skipped when the request list and history differ in length (a resumed suspended response).
  New test: `test_summary_persists_across_the_requests_of_a_run` — old code on 2.77 makes 2 summaries, fixed 1.
- **Error text (`agent._error_text`):** openai 3.61's `str(APIStatusError)` is "Error code: 429" without the body, so a
  per-day Vertex quota read as contention (waited ~2 min) and an OpenRouter in-flight 402 would not be recognised. Both
  checks read message + parsed body + response text.
- **Empty-reply nudge (`session.drop_empty_replies`, §1-122):** 2.7x answers an empty reply with a `RetryFeedbackPart`
  (2.33: a tool-less `RetryPromptPart`); only the old kind was dropped, so the stored history would read request,
  request, response again — the shape that jammed conversations. Both are dropped now (test_history: a real 2.77 run).
- **Copilot envelope:** 2.77 still validates `object` strictly (`LenientChatCompletion`); `_fill_completion` stays. Its
  test uses the model's `_validate_completion` hook instead of the moved private class.
- **Checked, no change:** GPT-6 / GPT-5.6 names already go to `OpenAIResponsesModel`; OpenRouter `openai/gpt-5.4` keeps
  the chat flag off. Copilot `gpt-5.4` over chat has `openai_chat_function_tools_require_reasoning_off` on, so with
  사고 on and tools 2.77 refuses before sending (unmeasured whether Copilot accepted it on 2.33). 60 recent stored
  histories from the test server (2,842 tool calls, 163 thinking parts) load and round-trip on 2.77.
- **Locks:** `requirements.in` 2.77.0; the three locks regenerated with the old lock as constraints except the
  pydantic family (truststore 0.10.4 → 0.10.5 required); LF endings. Gemini through `OpenAIChatModel` now reports final
  streamed usage instead of summed running totals and counts thinking as output — cost / 캐시 기록 numbers change.

## §1-140 (2026-12-01): pydantic-ai 2.77 checked — not upgraded (gate BLOCKED)

- **Asked (user):** does pydantic need an update? Pinned `pydantic-ai-slim[openai]==2.33.0` (openai 3.3.1, pydantic 2.13.4,
  genai-prices 0.1.4); latest 2.77.0 (openai 3.61.0, pydantic 2.14.4, genai-prices 0.2.5).
- **Why it matters:** GHSA-4cj4-hgwf-4hc4 (medium, fixed 2.66.0) — a tool result shaped like a serialized file part is
  rebuilt as that file when history is reloaded. Hina stores and reloads history through `ModelMessagesTypeAdapter`,
  and tool results carry third-party text (web search, imported cards). Also: Gemini through `OpenAIChatModel` stops
  summing streamed running usage totals and counts thinking as output — cost and cache figures change.
- **Measured:** the full gate on a scratch venv with 2.77.0: four sections fail — durable plans (`workplan` hand-over
  `[1, 0] != [1, 1]`; plan lost after compaction), continuity (`Snapshot two` handoff missing from the request), stream
  side events (a per-day Vertex 429 is waited on — `_is_contention` reads `str(e)`, whose text changed with openai
  3.61), and `tests/test_search_timeout_copilot_envelope.py` (`_ChatCompletion` is gone; `pydantic_ai.models.openai`
  is a package now). The first two are `AutoContext.before_model_request` injecting `UserPromptPart`s — 2.77 moved
  run-start context placement and compaction receipts. An upgrade is its own task: fix those four, then re-run.

## §1-139 (2026-12-01): the Gemini search helper uses Vertex keys, and refuses other keys before they reach Google

- **Report:** helper web search always failed `HTTP 400 … API key not valid (API_KEY_INVALID)` "with OpenRouter and with
  Vertex", for a long time.
- **Cause:** the helper's key list showed every saved key, and the helper sent whichever was picked to AI Studio
  (`x-goog-api-key`): an OpenRouter key or a Vertex service-account JSON.
- **Change (`websearch.py`):** `gemini_key_kind(row)` = `vertex` (aiplatform host / provider vertex) | `aistudio`
  (generativelanguage host / provider google, or a bare `AIza`/`AQ.` key) | `''`. `_gemini_target` sends a Vertex key
  to `…/publishers/google/models/<m>:generateContent` with the exchanged OAuth token (same as the native Vertex shape),
  AI Studio as before, and any other key raises before a request with what to use instead. The status carries
  `gemini.keyKinds`; the picker lists only those keys (a saved incompatible choice stays, marked), and the card text
  says AI Studio or Vertex. Test: `tests/test_websearch_gemini_keys.py` (gate).

## §1-138 (2026-12-01): 캐시 기록 — prompt-cache share per turn and per model

- **Request (user):** a cache-rate / cache-hit history log in settings.
- **Change:** `GET /agent/cache-history?turns=N` (≤500, default 100) reads the assistant rows' `usage_json`
  (`input`, `cacheRead`, `requests`, `model`; input > 0 filtered in SQL so the limit counts real turns) with the AI
  conversation's title, plus per-model totals (rate, hit turns). 고급 설정 (공통) gets a folded 캐시 기록 that loads on
  open: overall rate, one line per model, and a table (시각 · 모델 · AI 대화 · 입력 · 캐시 읽기 · 캐시율 · 요청),
  zero-cache rows dimmed. Rates are the provider's reported cache reads; a provider that reports none reads 0%.
- **Test:** `tests/test_cache_history.py` (gate); plugin smoke opens it against the real backend.

## §1-137 (2026-12-01): the MCP card explains Antigravity too

- **Request (user):** 고급 설정 → MCP shows how to register Claude Code and Codex; add Antigravity.
- **Change (`ui/mcp-ui.ts`):** Antigravity has no `mcp add`; the card says where its `mcp_config.json` is (agent
  panel ⋯ → MCP Servers → Manage MCP Servers → View raw config; global `~/.gemini/config/mcp_config.json`) and shows
  the `risu-hina` entry (`serverUrl` + `headers.Authorization: Bearer`, token masked) with an [Antigravity 설정 복사]
  button that copies it with the real token, plus a warning that the file then holds the token. The local-address
  warning, the usage line and the title-row switch tooltip name Antigravity alongside Claude Code / Codex. docs/08 §0.
- **Test:** plugin smoke parses the box as JSON (serverUrl ends in /mcp, Bearer header, token not shown). Format from
  Antigravity's MCP docs; not measured against a running Antigravity.

## §1-136 (2026-12-01): Copilot Gemini summaries no longer fail; a slow native web search stops instead of falling through

- **Report 1 (Copilot Pro+, gemini-4-carbon):** ContextCapacityError around 145K tokens with "이번에는 대화 요약이
  실패했습니다"; the same preset on OpenRouter / OpenCode Go never hit it. The same report's connection test failed with
  `Invalid response from openai chat completions endpoint … object Input should be 'chat.completion' [input_value=None]`.
- **Cause:** Copilot's Gemini answers a non-streamed chat request without the `object` field. pydantic-ai validates the
  whole ChatCompletion and refuses it. The agent streams, so turns worked; the context summary and the connection test
  do not, so every summary failed, the history never shrank and the run stopped at the hard budget
  (window 220,000 − instructions/tools − max output). The reporter's guess (a missing `X-GitHub-Api-Version` header
  hiding the model's extended context) does not apply: the window is Hina's own '자동 요약 기준' setting, never read
  from the provider.
- **Change:** `agent._fill_completion` — the client wrapper fills `object` / `id` / `model` on a non-streamed
  ChatCompletion that lacks them. Streams and complete responses pass through.
- **Report 2 (OpenRouter Gemini, native web search):** the card's test searched (slowly), chat searches "timed out".
- **Cause:** one native-shape attempt had 60s. The agent's real, multi-part query on a thinking model ran past that
  where the short test query did not, and a timeout of the remembered shape fell through to the three other shapes
  (60s each, plus the openai client's own retries inside that window) — minutes, then all TimeoutError.
- **Change (`websearch.py`):** a shape already known to work — the remembered native shape, the Gemini helper — gets
  `USE_TIMEOUT` 180s; if it still times out the search stops with an explanation (slow model: split the query, or use a
  faster model / an external provider) instead of trying the others. Probing unknown shapes (the card's test) stays at
  60s each; the openai clients of the search shapes no longer retry. The limit rides a ContextVar (`_within`).
- **Test:** `tests/test_search_timeout_copilot_envelope.py` (gate): the bare Copilot shape fails validation before and
  passes after; the remembered shape timing out makes one call at the long limit and does not fall through. Not measured
  against a real Copilot Pro+ account or OpenRouter key.

## §1-135 (2026-11-29): the v5 quota shown as what remains, and per batch

- **Request (user):** NovelAI v5 has its own usage limit — is it in the response? Then measure it and show it.
- **Measured (docs/09 §2):** no generation response carries it (headers are Cloudflare's and the zip's only);
  `/user/subscription` `usage{percent, purchasedPercent, isNegative, timeUntilNextPercent}` is the **remaining** v5
  quota and goes down — 12 plain 832×1216 v5 images took it 159 → 158; Anlas unchanged (Opus).
- **Change:** `nai.subscription` also returns `usagePurchased` / `usageNextSeconds` (unit assumed seconds — never seen
  non-zero); `nai.meters()` reads Anlas and the percent in one call; a studio batch records `usageBefore/After` and
  `result.usageSpent`; the agent's job report prints "v5 남은 사용량 a% → b%". Panel (`ui/v5usage.ts`): the three v5
  badges read "v5 남은 N%" with a tooltip (what it is, ~6-12 images per 1%, purchased extra, time to the next percent
  when non-zero, over-limit), and the batch notice / history line add "v5 −1%" when it moved.

## §1-134 (2026-11-29): 스킬 업데이트 from a release; arca HTML, reroll-safe checkpoints and reasoning bypass in the skills

- **Request (user):** a skill update button that selectively syncs skills with the central repository's release; the
  arca.live HTML skill should follow the background/image approach of the user's latest showcase generator; the
  bot-variable backup protocol (message IDs, restore from backup) with the streaming fix; Lua tag parsing must skip
  reasoning.
- **Skill update:** the bundled skill list moved from `skills.py` into `pyserver/app/seeds/manifest.json` (validated:
  format 1, one of body/file, plain `[A-Za-z0-9._-]` md/py names). `skillbundle.py` reads it from this server or from
  the latest release tag via `raw.githubusercontent.com/<repo>/<tag>/pyserver/app/seeds/` (repo = the update setting),
  fetching every file before any write. Each skill gets a content hash (its version) and a status — new / current /
  update / modified — from the installed folder's signature (description, SKILL.md body, bundle-owned files) against
  the stamp written at the last update (`bundle_hash`, `bundle_sig`, `bundle_source` in the front matter). An install
  from before the stamps is judged by its files: each must be byte-for-byte some version ever committed — the manifest
  carries `history` (short sha256, LF and CRLF forms) per file, written by `tools/skill_history.py` (the gate runs
  `--check`, so editing a seed without refreshing it blocks); a script newer than the install does not count as an edit.
  On the test server this turned 6 false "modified" into "update".
- **Follow-up (user):** the 스킬 업데이트 button checks once when the skills card opens (latest release, then this
  server's bundle if the release has no list or GitHub is unreachable) and, when new/clean updates exist, glows green
  with their count; the tooltip names them and the modal opens on the source that had them. The old "고급 · 스킬 동기화"
  (overwrite every bundled skill from this server) is removed from the panel — the modal with "이 서버에 포함된 버전"
  does the same, showing what changes and double-confirming edited skills. `POST /skills/sync` stays for older plugins. `GET /skills/bundle`, `POST /skills/bundle/apply` (items carry the
  listed hash; a moved release is 409/400, nothing written). `sync_bundled` (the old all-at-once sync) now runs the
  same apply. Panel: 스킬 → [스킬 업데이트] modal; new and clean updates are pre-ticked, edited skills are shown but
  not ticked and need a second click; enable/always/order and custom skills are kept. Releases before this one have no
  manifest and say so.
- **Fixed on the way:** `skills.parse` did not unescape `\"` inside double-quoted front matter, so every save of a
  description containing quotes added a layer of backslashes.
- **arca-html:** new sections — per-block background bands (an outer wrapper's background does not survive), the arca
  dark-theme rules against a `#222` page (light solid background → same-colour gradient; dark text without its own
  background → `rgba(0,0,0,0.004)` guard), one-line minify, fixed-px inline-block image placement (copy-paste from the
  preview freezes % widths; ≤ ~300px per element for a 360px phone), div rows instead of tables, palette constants in
  one place. New script `seeds/arca_build.py` (band, arca_safe, figure, gallery, kv, check, build, write_outputs).
- **Lua:** `risuai-lua.md` §9 gains the streaming hazard (editOutput sees the live partial reply per chunk; onOutput
  runs once and not on abort) and §9e, the message-ID checkpoint protocol: ID-only markers, one versioned setState
  store written before the marker, restore-first in onStart, retention by input group along the selected branch, and two
  commit variants — once in onOutput, or completeness-gated editOutput reusing the in-flight ID from the pre-reply state.
  §15a: strip reasoning blocks (`<Thoughts>` and preset tags, unclosed to end) before any tag parse or marker lookup,
  last valid match, escape thoughts in editDisplay (snippet checked with lupa on 8 cases). The status-panel skill's
  editOutput-uid advice and the hooks skill point at these.

## §1-133 (2026-11-28): character reference on v5 (fidelity fixed at 1), one cost estimate, the style-only mode

- **Request (user):** NovelAI updated the v5 character & style reference — check it from Risu Hina; then lock 충실도
  to 1 on screen for v5, price it in the estimate, and add the style-only mode.
- **Measured (docs/09 §7d-2):** v5 now takes the director reference in all three modes (`character`,
  `character&style`, `style`), 5 Anlas per carrying image, but refuses any fidelity but 1 (`400 ... only supports
  fidelity 1`). Vibe is still refused on v5. `style` also measured on v4.5 (200, fidelity 0.6).
- **Before:** `nai.supports_charref` was v4.5-only, so a v5 batch silently dropped every character reference with
  a note; the estimate was worked out three ways (plan / approval sheet / job) and disagreed — the plan ignored card
  references, the approval sheet priced v5 references that would be skipped, and a charref was priced for every
  image of the batch even when one item carried it.
- **Fix:** `supports_charref` covers v5; `nai.charref_fidelity(model, f)` sends 1 on v5 (the card keeps its value
  for v4.5); `studio.estimate(spec, images, items)` is the one price — per item's own references, per carrying
  image, unsupported references skipped and said so, the v5 fidelity rule named. `/studio/model-check` returns
  `supportsCharref` / `charrefFidelityLocked`. Panel: the 충실도 slider shows `1.00 · v5 고정` (disabled) under a
  v5 model; the request-settings note and model check say what rides; the card mode select gains 스타일.
- **Verified:** on the test server, a v5 batch with a card at fidelity 0.7 cost exactly 5 Anlas and the PNG
  Comment echoed `director_reference_secondary_strengths [0.0]`, strength 0.8, mode `character`.

## §1-132 (2026-11-17): the Copilot device code is visible on a phone

- **Report:** after 0.15.60, the Copilot login screen was hard to see on mobile.
- **Cause (measured, harness 360x600 + headless Chrome):** the login button sat below the long provider note, so the
  code appeared at y=679 in a 600px frame with nothing scrolling to it; and `window.open` sent the phone to GitHub
  before the code was ever on screen.
- **Fix (`plugin/src/ui/tab-settings.ts`, plugin only):** the GitHub login box comes right under 프로바이더 (above the
  provider note); the notice shows the code + 코드 복사 first, then the link; it scrolls itself to centre; GitHub is
  opened automatically only on a wide, fine-pointer screen. Measured after: code at y=266 of 600.

## §1-131 (2026-11-16): 자동 승인 및 반영 (per conversation); GitHub Copilot as an API key (device-code login)

- **Request (user):** (1)(2) AI 제안 자동 승인 및 반영 for a conversation; (3) GitHub Copilot as an auth provider with the
  8-character device code. Mid-task the user asked whether Copilot should sit inside the API key list like Vertex
  rather than in its own box like the ChatGPT plan - it should, and it was rebuilt that way (see below).
- **Auto approve (`plugin/src/ui/agent.ts`):** first built as a 고급 설정 switch plus a button beside each 승인; after
  trying it on the test server the user found that awkward, so the switch and the per-row buttons are gone and the
  feature is always available as a **Manual 승인 ↔ Auto 승인** toggle in the agent header, right after 실행 모드.
  Toggling writes a guidance note into the conversation (what Auto does and does not do). The mode is per conversation
  (localStorage `hina.autoApproveSessions`, last 50 session ids; a new conversation starts Manual). In Auto every
  proposal of that conversation is approved as it arrives (turn edits via `approveStaged(true)`), and once the turn has
  ended every scope with unapplied work and no conflict is written to RisuAI (`leaveguard.collect` + `applyOne`, the
  same path as 상단 반영 → 모두 반영). Not automatic: `studio_batch` (image generation spends Anlas) and scopes with
  conflicts (noted in the chat). A failed approval stops the pass. Smoke: the toggle follows 실행 모드, Manual first.
- **Copilot (`pyserver/app/copilotauth.py`, `keys.py`, `providers.py` profile `github-copilot`):** the key form shows
  "GitHub 로그인 (기기 코드)" instead of the key field when the provider is GitHub Copilot. The backend runs GitHub's
  OAuth device flow (public client id of GitHub's Copilot editor integration, scope `read:user`), shows the user code
  and github.com/login/device, polls, and proves Copilot access with one token exchange before reporting done. Saving
  sends `copilot-device:<state>`; `keys.save` claims the GitHub token there (the panel never holds it) and sets the
  base URL to the account's Copilot API host (individual/business/enterprise) and the note to the GitHub login.
  At request time `keys.runtime`/`client_key` swap the GitHub token for the short Copilot token
  (`copilot_internal/v2/token`, cached, renewed 5 min before expiry) - the Vertex pattern - and `auto_headers` adds
  the editor headers (`Copilot-Integration-Id: vscode-chat`, `Editor-Version`, ...). The profile sends `max_tokens`,
  non-strict tools, drops prompt-cache/tier/store fields, and routes codex models to /responses (GPT-5.6+/6 were
  already routed by `unsupported_for`). The agent client sets `X-Initiator: agent` on tool rounds so only the user's
  message counts as a user-initiated request. No web search on Copilot. The form warns that using Copilot outside
  GitHub's editors is a terms grey area.
- Verified: `tests/test_copilot_key.py` (gate) - token swap and cache/renewal, relay keys untouched, profile/plan,
  claim-once save with business host, X-Initiator user/agent and editor headers on the wire (mocked); a live
  `POST github.com/login/device/code` returned an `XXXX-XXXX` code; typecheck and build. Not run: a real Copilot
  login and chat, the auto-approve flow in a browser.
- **Staging report (same day):** login and key save worked on the test server; `gemini-3.8-flash` came back 400
  `model_not_supported`. `/models` with that key showed the model present but `policy.state: disabled` (only
  gpt-4.1, claude-haiku-4.5, kimi-k3-*, gpt-5.6-luna, gpt-6-luna, mai-code-1.1-flash enabled; `model_picker_enabled`
  is false on every row, so it cannot be used as a filter). The user then confirmed the cause: the signed-in GitHub
  account is on Copilot Free, which has no setting to enable those models at all. `providers.hint` now explains
  `model_not_supported` as a plan limit first (Pro or higher; then enable it at github.com/settings/copilot; use
  Copilot's id; models that work on Free), and `mai-code` joins the /responses rule.
- **Quota check (same day, user asked whether tool calls count as premium requests):** `GET
  api.github.com/copilot_internal/user` with the GitHub token returns `quota_snapshots` (chat / completions /
  premium_interactions: remaining, entitlement). On the Free account (chat 200, completions 2000, premium 0) three
  gpt-4.1 calls - a user-initiated tool call, its tool-result follow-up as `X-Initiator: agent`, the same follow-up as
  `user` - left chat at 200/200 and premium at 0 with fresh snapshot timestamps: gpt-4.1 did not draw on either quota
  on this account, so the agent/user split could not be told apart by this model. To measure it, repeat with a model
  that is billed (a premium model on a paid plan).
- **Copilot usage line:** like "ChatGPT 요금제 사용 중" by the composer, a "GitHub Copilot (Free) · 채팅 n/N · 프리미엄
  n/N · MM-DD 초기화 · 사용량 관리" line shows while the general agent's key is a Copilot key (`/health` `copilot`,
  `GET /copilot/usage` -> `copilotauth.usage`, cached 60 s, forced after every turn).
- **Auto toggle fix (same day):** the header toggle showed its note but never changed: the mode was read back from
  localStorage only, and inside RisuAI that write can fail silently. It is now held in memory (module-wide) with
  localStorage as a mirror; on it reads **Auto 모드 On** in green (`.autotoggle.on`). Confirmed by the user on the
  test server. Smoke clicks it with localStorage writes blocked.

## §1-130 (2026-11-15): the lorebook token budget goes up to 999999; saving 메타정보 no longer cuts it to 4096

- **Report (user):** bots that need a large lorebook budget set `tokenBudget` to 99999 or more in RisuAI; the
  메타정보 tab capped it at 4096.
- **Before:** the 로어북 설정 form had `max=4096` and its save clamped to 0-4096, so saving the form with a
  99999 budget already on the card silently wrote 4096 back. `propose_lore_settings` clamped the same way.
- **Fix:** the form (`plugin/src/ui/tab-meta.ts`) and `propose_lore_settings` (`pyserver/app/agent.py`) take
  0-999999. Reading and writing the card (`card.py`, `cardfields.ts`) never clamped.
- Verified: typecheck and build; the test server served the new bundle (`clamp(budget, 0, 999999`) and the new
  `agent.py` on 0.15.58 before the release. Not run: saving 999999 from the panel in RisuAI.

## §1-129 (2026-11-11): `setup.bat -Service` without admin or NSSM still leaves a running server

- **Report (community):** a user's backend was not running after a reboot (`127.0.0.1:6020` refused); the answer was
  `setup.bat -Service`, which raised the question of what it does on a PC without admin rights or NSSM.
- **Before:** the whole install ran, then `Install-Service` threw on the first missing thing - admin first, NSSM
  only on the next try - and `-Service` had skipped the ordinary start, so the user was left with nothing listening.
- **Fix (`manage.ps1`):** with `-Service`, an existing `RisuHina` service still fails at once (a hand-started server
  would fight it for the port); otherwise admin and NSSM are checked together before installing, every missing one
  is listed with its fix, the install goes on and the server starts the ordinary way, a closing notice says it will
  not survive a reboot, and the script exits 2 (what was asked for did not happen). A later `setup.bat -Service`
  stops the hand-started server before the service starts.
- Verified: a copy of the install in a path with a space, non-admin and no NSSM: both missing items listed, `/health`
  up on the test port, exit 2. Not run: the service take-over (needs admin and NSSM).

## §1-128 (2026-11-11): a Vertex 429 is waited out and retried, and the explanation names the endpoint

- **Reports (community, mostly Vertex):** turns failing with 429 again and again; the question was whether rolling
  several API keys would spread the load.
- **Why rolling keys does not help:** Google's docs (Standard PayGo / error 429, pasted by the user): a 429 on Vertex
  does not mean a fixed quota was reached but "transient high contention for a shared resource", to be handled with
  exponential backoff; usage tiers apply per organisation, and preview models sit outside them. Another key or
  project of the same account shares the same capacity, and a different project starts its prompt cache from zero.
  The endpoint matters: global pools capacity worldwide (recommended, least 429), a multi-region one (us, eu) less,
  a single region (us-central1, asia-northeast3) is the most likely to 429.
- **Before:** only the SDK's own two retries (a few seconds in all), then the explanation.
- **Fix:** `agent._contention_retry` wraps the Vertex client's `create`: a 429 is retried with waits of
  5 / 10 / 20 / 40 / 40 s (+-20% jitter, cap 40 s, Retry-After honoured if larger), the same request each time so
  the cache keeps hitting; a 429 that names a per-day quota is not waited on. Each wait goes to the panel as a
  `wait` stream event ("모델 서버가 붐빕니다(429) · 약 N초 뒤 다시 보냅니다 (n/5)", then "다시 보냈습니다 ·
  응답을 기다리는 중입니다…" once the wait is over). An older panel ignores the event. If it still fails,
  `session.vertex_429_advice` says it is shared capacity, names a non-global region and suggests 'global', names a
  preview model, and suggests a smaller request.
- Verified: `tests/test_stream_events.py` (gate) - mock transport through the agent's own client: 429 twice then
  200 succeeds with identical requests, waits ~5 s then ~10 s, two `wait` events on the session; gives up after the
  last try; a per-day 429 and a non-Vertex 429 are not retried here; advice for a single region, a multi-region,
  global + preview. Not checked against live Vertex contention.

## §1-127 (2026-11-05): OpenCode Go/Zen get `x-opencode-session` on their own

- **Report (community):** an OpenCode Go key failed the connection test with HTTP 400 `MissingSessionID` ("Request is
  missing x-opencode-session"); the preset form has no header field, and `extra_headers` in the parameter JSON did
  not help either. They also asked for the header to be filled in automatically, with a session id that rotates.
- **Two causes:** (1) nothing ever sent the header; (2) the connection test copied `plan.raw` into the JSON *body*, so
  `extra_headers` from the parameter JSON travelled as a body field and never became a header (the agent itself, via
  pydantic-ai, did send it).
- **Fix:** the `opencode-go` / `opencode` profiles carry `sessionHeader: x-opencode-session` and `identify` (a
  `risu-hina/<version>` User-Agent - OpenCode's docs ask third-party clients not to send a generic library UA).
  `providers.auto_headers` builds them; the agent's client wrapper adds them per request from `prompt_cache_key`
  (read before the plan drops that field - OpenCode marks it unsupported), so one Hina conversation = one id
  `risu-hina-<sessionId>`, the same routing key the other providers get as prompt_cache_key. Calls without a cache
  key (the context summariser, the vision helper) take it from `providers.CURRENT_SESSION`, which `session.run`
  sets for the turn; outside a conversation one id per process. A header set in `extra_headers` wins
  (case-insensitive). The connection test moves `extra_headers` into the HTTP headers and adds the auto ones.
- **Not done: timed rotation.** OpenCode's Go docs ask for "a stable session ID for each conversation so we can
  optimize routing and prompt caching"; rotating it on a timer would break the cache mid-conversation. A new Hina
  conversation (새 대화) already gets a new id.
- Verified: `tests/test_opencode_session_header.py` (gate) - profiles, id precedence, merge rules, mock-transport
  requests through the agent's own client (header present, prompt_cache_key still dropped from the body, user
  override kept, other providers untouched), and the connection test with and without `extra_headers`. Not checked
  against the live OpenCode endpoint (no Go key here).

## §1-126 (2026-11-03): the API key is optional (a local LLM takes none)

- **Report (community):** a local LLM endpoint needs no key, but Hina demanded one; any made-up key happened to work
  with theirs, and they pointed out that this will not hold everywhere.
- **Where the key was required:** `main.agent_ready` (the panel's 전송 disabled + "자격증명이 아직 설정되지 않았습니다"),
  `agent._model_for` (RuntimeError before any request), the connection test (`config` stage "baseUrl · apiKey · model
  이 모두 필요합니다"), and `websearch.ready` in native mode. The vision helper already allowed no key, on loopback only.
- **Fix:** all four ask for baseUrl + model. The OpenAI SDK (3.3.1) refuses an empty key ("Missing credentials"), so
  `keys.client_key` returns the stand-in `keys.NO_KEY` = `sk-no-key-required` (llama.cpp's own placeholder; a server
  without a key configured ignores the bearer); the native search clients use it too. The connection test is a raw
  httpx request and sends no Authorization header when the key is empty. A cloud endpoint left without a key now
  fails with its own 401 at the test or the first turn instead of the setup notice.
- Verified: `tests/test_keyless_endpoint.py` (gate) - readiness without a key, the stand-in, a mock-transport request
  through the agent's own client carrying `Bearer sk-no-key-required`, the model building without a key.

## §1-125 (2026-10-31): the preset form no longer invites a 240000 output cap

- **Report:** an AI Studio user with 402 (prepaid credit) had entered 최대 출력 토큰 240000 after reading the hint
  "사고 모델은 생각한 토큰도 출력에 포함됩니다 — 32000 이상 권장".
- **What such a value does:** AI Studio accepts it (measured: 32000 / 65536 / 65537 / 240000 all 200 on
  gemini-3.8-flash), so it causes no error there itself. In Hina the whole value is reserved out of the history budget
  (`agentcontext` hard budget = window − fixed − max_tokens − 1024; at or above the 자동 요약 기준 it bottoms out at
  2000 tokens), and a prepaid route that reserves the worst case per request (OpenRouter, §1-123) reserves that much.
  Whether AI Studio prepay does the same is not known; Google documents its 402 as a depleted prepay wallet.
- **Fix (`ui/presets.ts`):** the hint says 32000 is the recommendation and that a value above the model's limit gains
  nothing; above 65536 a warning under the field explains the history budget and the prepaid reservation.

## §1-124 (2026-10-31): Google AI Studio no longer gets fields it now refuses

- **Report (the test server, gemini-3.8-flash on generativelanguage.googleapis.com):** every turn failed with 400
  `Invalid JSON payload received. Unknown name "prompt_cache_key": Cannot find field.`
- **Cause:** the AI Studio OpenAI-compatible endpoint used to ignore unknown fields (the profile said so and listed
  none as unsupported); it now rejects them, and `session.run` sends `prompt_cache_key` on every turn (§1-62).
  Probed one field at a time with the test server's key: 400 for `store`, `prompt_cache_key`,
  `prompt_cache_retention`, `seed`, `metadata`, `logprobs`, `frequency_penalty`, and `presence_penalty` ("Penalty is
  not enabled for this model"); accepted: `parallel_tool_calls`, `stream_options`, `reasoning_effort`, `user`,
  `tool_choice`, `service_tier`, `top_p`, `temperature`.
- **Fix:** the `google` profile lists those (plus `top_logprobs`, `logit_bias`) as unsupported, so `agent._client` pops
  them; the profile note says unknown fields are refused. Verified: `agent._client` with the new plan, sending
  `prompt_cache_key`/`prompt_cache_retention`/`store`, gets 200 from AI Studio. Vertex was not probed (its profile
  still lists nothing). Tests: `test_providers.py`. Gate.

## §1-123 (2026-10-31): an OpenRouter in-flight 402 waits and retries, and explains itself

- **Field report (오류 제보, anthropic/claude-opus-5.5 via OpenRouter, max output 32000, script edit):** the turn stopped
  with the raw `ModelHTTPError: status_code: 402 ... in_flight_budget_exhausted`; the reporter read it as Hina
  spending credit without saving the edit.
- **Reporter:** more than $10 left, key with no limit. So not the balance: OpenRouter reserves each request's worst
  case (whole prompt + `max_tokens` output) and adds the requests still running on the key (`current in-flight
  requests`); a request the panel just stopped, or whose connection dropped, keeps running upstream until it settles.
  Opus over a long bot conversation with 32000 max output makes each reservation large. The reporter's log is not
  available, so which request was still in flight is not confirmed. Proposals made earlier in the turn are stored
  (`actions.propose`) and stay in the approval list.
- **Fix:** (1) `agent._in_flight_retry` in the OpenAI-compatible client wrapper: a 402 whose body says `in_flight`
  waits (Retry-After, at least 3/6/9s, at most 30s) and retries up to 3 times; the SDK's own retries skip 402. A 중단
  during the wait still ends the turn (session cancels the pending call). Other 402s (no credit) are not retried.
  (2) `session._explain_402`: says what the reservation is, that it happens with credit left, that the work and the
  proposals are kept, and the remedies (retry in 1-2 min with '계속 이어서 해주세요', credit, a lower 최대 출력 토큰,
  a new conversation), with the provider's message. Tests: `test_stream_events.py`. Gate.

## §1-122 (2026-10-31): studio_recipe reads an i2i PNG; empty Gemini replies no longer jam a conversation

- **Field reports (오류 제보, gemini-4-argon via Vercel AI Gateway, iPhone, the test server):** (1) `TypeError: string
  indices must be integers, not 'str'` from `studio_recipe` on an A1111/Forge i2i image. (2) `UnexpectedModelBehavior:
  Exceeded maximum output retries (1)` after a view_image of an NSFW image, then the same error on every following
  prompt of that conversation within 5 seconds, until 새 대화 (same pattern in the log on 2026-10-25).
- **(1) Cause:** `nai.recipe` stored every unknown tEXt chunk under its lowercased name; A1111/Forge write their recipe
  as one plain-text `parameters` chunk, which landed on the key where NovelAI's `Comment` dict goes, and
  `studio_recipe` indexed the string. **Fix:** `parameters` holds only a dict from `Comment` (a non-dict Comment goes to
  `comment`); A1111's chunk is `sd_parameters`, and `studio_recipe` shows it as text, or says the PNG has no NovelAI
  parameters.
- **(2) Cause:** the model answered with nothing (no text, no tool call, no finish reason - most likely the provider's
  silent safety block). The failed turn's history was stored as captured: empty `ModelResponse`s, pydantic-ai's
  "Please return text or call a tool." nudges, and our failure note as a second consecutive response. Every later
  turn replayed those empty model turns and got empty back. **Fix:** `session.drop_empty_replies` removes empty /
  thinking-only / blank-text replies and the nudge requests (a tool's own retry prompt, which names its tool, is kept);
  applied when a history is stored (success and partial) and when it is loaded, so existing stuck conversations heal.
  `_explain` names the error: an empty reply, Gemini's safety filter as the likely reason, '계속 이어서 해주세요' first,
  then 새 대화 / another model.
- Not verified against the live model: whether argon answers once the cleaned history is replayed (the stuck session
  is the reporter's, and replaying it is a full-context paid call). Tests: `test_history.py`, `test_studio.py`. Gate.

## §1-121 (2026-10-26): a lost turn shows its own error; 429 by status; reports keep the error line

- **Field reports (오류 제보, Vertex gemini-4-argon, desktop):** (1) "모델 쪽에서 요청 한도" at 12:22 and again 12:36
  in one session - not a burst, and "잠시 후 다시" sent the user in a circle. (2) A 32-minute Lua-writing turn: the
  model call failed 19:38:35, the panel showed only `network error` 14s later (= the 1+2+3+4+5s reattach backoff:
  the stream broke and all five `/chat/attach` failed). Neither report showed the cause: the block cut every log
  entry at 240 chars, and a traceback is ONE entry whose last line (`ModelHTTPError: status_code ..., body ...`)
  is the error.
- **Fix:** (1) `bugreport.ts` `logEntry` keeps a multi-line entry's first and last lines; the log section also takes
  the info lines of a lost stream (`agent stream reattach|outcome`, `POST /chat/attach`, `agent turn cut off`); the
  3500-char cap (`fitReport`) now drops the OLDEST entries - a plain slice used to cut the newest, i.e. the failure.
  (2) `session._explain` judges 401/429 by `ModelHTTPError.status_code` (a digit search matched token counts in a
  400 body), quotes the provider's message, and on Vertex points at the quota (TPM, preview-model shared quota) and
  smaller requests. (3) `GET /chat/outcome` (`session.turn_outcome`: running / done / error / unknown from the
  buffered turn); after the last reattach fails the panel asks it and shows the turn's own error with the break
  named, instead of a bare `network error`.
- (4) The output-token-limit and 429 messages now say first that the work so far is kept and '계속 이어서 해주세요' continues it (the reporter recovered exactly that way); the token one no longer says "32000 이상" to someone already at 32000.
- Root cause of report (2)'s simultaneous break is still unknown (needs the info lines (1) now carries).
- Tests: `test_stream_events.py` (outcome states, explain by status), `tests/agent_stream_outcome.mjs`. Gate.

## §1-120 (2026-10-24): 검수 keeps its grid while a batch writes into the folder

- **Request:** every image a batch saved rebuilt the 검수 DOM; reviewing while the batch ran was not possible.
- **Two causes:** (1) `pollGroups` (every 5s while 검수 shows) called `drawCentre()` whenever the folder's file set
  changed - once per new image; (2) a files change (`filesRev`, bumped per image by an agent batch, and once by
  `finishJob`) went through `refresh()` as a visit, which invalidated the groups and redrew twice (a "읽는 중"
  frame, then the grid). `hasGroups` also tied the drawn groups to `filesRev`, so any redraw after a bump re-read.
- **Fix (`studio/selector.ts`, `index.ts`, `gen.ts`):** while 검수 is on screen with groups drawn (`inspectLive()`), a
  background re-read is held in `pendingGroups` and the head row shows **"새 이미지 N장 · 표시"** (plus "N장 빠짐").
  Pressing it takes the re-read (flags the user just set win, as before) and keeps the scroll. A redraw the user
  causes anyway (drill, view switch) takes it along. An empty folder still shows its first images at once.
  `refresh()` from a files change or a finished batch is not a visit (`visit: entering || openStudioRequest`) and
  neither invalidates nor redraws a live 검수; it nudges `pollGroups` instead. `hasGroups` only honours explicit
  invalidation. Clicking the 검수 tab reads the folder fresh.
- Verified (headless Chrome on the harness, 4 images in `studio/output/test`): copying a fifth file in left the same
  `.selgrid` node connected after the poll, with "새 이미지 1장 · 표시"; pressing it redrew to 5장 and cleared the
  button. Gate.

## §1-119 (2026-10-24): an AI turn survives its connection; the panel reattaches

- **Field reports (오류 제보):** (1) Vertex Gemini, cut at exactly 1m 0s with `network error` - the 2026-10-18 report
  §1-114 already fixed (pings), sent again. (2) Vertex Gemini on a 100K-token request, cut at exactly **4m 0s**:
  `POST /chat` 06:40:06, `agent turn cut off (CancelledError)` 06:44:06, with a run_python result in between, so
  the stream was not silent and pings could not help.
- **Cause (RisuAI source, `src-tauri/src/main.rs` `streamed_fetch`):** RisuAI desktop sends a plugin's
  `nativeFetch` through reqwest with `.timeout(timeout_secs.unwrap_or(240))`, and reqwest's timeout covers the
  whole response body. The JS side passes the key as `timeout_secs`, which Tauri 2 by default does not map to the snake_case
  parameter (it expects `timeoutSecs`; not verified on a desktop build), so even a `requestTimeoutMs` would likely not lift it. Node self-host
  `/proxy2` has its own 600s default. A plugin cannot keep one HTTP response open past these.
- **Fix:** the turn no longer lives inside the response. `session.start_turn` runs `run()` in its own task and
  buffers its NDJSON lines; `/chat` only `follow()`s that buffer, so a dropped connection ends the reading, not the
  turn (중단 has been an explicit `POST /agent/stop` since §1-44). New `POST /chat/attach {sessionId, after}`
  replays from line `after` and follows to the end; 404 when there is no turn (ended over `TURN_KEEP_S` = 300s ago,
  or the backend restarted). The panel (`state.agentChat`) counts lines read; a break before `done`/`error` waits
  1-5s and attaches, up to 5 times in a row without progress; a 404 rethrows the original break. An older backend
  answers 404 for the route, so a new plugin degrades to the old behaviour.
- Side effect, intended: closing or reloading the panel mid-turn no longer kills the turn; it finishes and saves
  its history. A new prompt on the same session still supersedes a running turn (§1-56).
- Verified: `test_turn_outlives_its_connection` (tests/test_stream_events.py: reader closed after `start`, the
  turn still reaches `done`, attach from line 1 replays `text`..`done` without `start`, the buffer is dropped
  after its grace); test_http: attach to no turn is 404, and it needs the token.

## §1-118 (2026-10-23): the title row keeps 닫기 on screen on an upright iPhone

- **Report (critical):** iPhone, portrait. With 승인 N / 반영 N and the MCP switch showing, the title row ran past
  the right edge and the X went with it. The X is the only way back to RisuAI after 반영, so the panel became a trap.
- **Cause:** every title-row button kept its natural width and the row had nowhere to put the overflow; the version,
  the bug button (§1-113) and the icons simply did not fit 390px. Reproduced in `tools/harness.mjs` at `?w=390` with
  every chip forced visible: settings was the last thing on screen.
- **Fix (styles.ts, the <=760px block):** the version and the bug button hide (the report is still on every red
  notice and in ⚙ 정보); buttons keep their size and only the status pill shrinks; the row may wrap, with the
  stretchy parts at basis 0 so only the buttons themselves can force a wrap, and the X takes `margin-left: auto` so a
  wrapped X sits at the right of the second line.
- Verified (headless Chrome via CDP on the harness, all chips shown with two-digit counts): 390 and 375 -> one row,
  X right edge 380 / 365; 320 -> two rows, X at the right of the second. Before the fix, 390 had no X at all.
- Also in this release: the studio defaults ship only the expression fragments, the style card and the lighting /
  bokeh / out-of-focus fragments (`fe62470`, `fdebdb4`).

## §1-117 (2026-10-20): web RisuAI connects to a backend on 127.0.0.1

- **Field report (오류 제보 block):** web RisuAI, `연결 blocked`, twenty minutes of "백엔드에 닿지 못했습니다 (웹에서는
  사설망 직접 호출 불가. Tauri 또는 LAN Node self-host 사용)", wrapped in our "check the URL and VPN / first connection
  takes 3 minutes / retrying every 30s" - none of which could help.
- **Cause (read from the RisuAI source and the bundle risuai.xyz serves):** `fetchNative` with
  `networkRoute: 'local_network'` throws that message on web for any localhost / 127.0.0.1 / 10.x / 172.16-31 /
  192.168 / 169.254 / `.local` / dotless host, before any request. The plugin set that route on every request (it
  made PocketRisu's relay 2.3s faster). So on web RisuAI the plugin itself made every local backend unreachable.
- **Fix:** on `platform === 'web'` the route is `'auto'`. With RisuAI's "직접 요청 보내기" (Use Plain Fetch; 고급 설정 →
  비권장 설정 보이기) the page fetches the backend itself; Chrome asks for Local Network Access once. Plain fetch off
  -> the request goes to sv.risuai.xyz, which cannot reach it, the signature check fails and the token is never
  sent (the leak guard is unchanged).
- **Second find, same session:** a URL typed without a scheme (`127.0.0.1:6020`) is a relative path to nativeFetch;
  web RisuAI fetched its own index.html and the probe said "HTTP 200 · <!DOCTYPE html>". `normalizeBackendUrl`
  prefixes `http://`.
- Hints: the host refusal (older plugin / undetected platform) -> update the plugin, plain fetch, permission, and the
  reconnect loop stops (`transport.refusedPrivate`); web + IP + "Failed to fetch" -> the site's local network
  permission; web + IP + a foreign answer -> plain fetch is off. The 3-minute note shows only for a domain URL. The
  오류 제보 block carries `주소 <loopback|private|tailscale|domain|invalid>/<scheme>` - `invalid` is what gave away the
  missing scheme. README / RELEASE_README name the setting by its Korean label and say 127.0.0.1 works on web.
- Verified: the user, web RisuAI (risuai.xyz) + Chrome 155 + this PC's backend at `http://127.0.0.1:6020`: the
  permission prompt appeared and the panel connected. Before that, from an https page, `POST /health` returned 200
  once the permission was granted and hung on the prompt before. `tests/connect_hints.mjs`.

## §1-116 (2026-10-18): an MCP add-on that lost a dependency reinstalls itself at startup

- **Found on the test server right after 0.15.48:** `/mcp` gone, `loadError: ModuleNotFoundError: No module named
  'cryptography'`. The agent had once pip-installed cryptography into the bundled python/, so the add-on's install
  pruned its own copy as a shadowed duplicate. 0.15.48 changed the lock, the update swapped in a fresh python/, and
  the package went with the old one. Any install with an extra package in python/ would hit this on a lock change.
- **Fix:** startup calls `mcpaddon.startup()`: a child process imports the add-on first (a failed import here would
  leave its .pyd files locked on Windows and block the swap); on `ModuleNotFoundError` the add-on is reinstalled in
  the background - resolving against the new interpreter - and mounts /mcp when done. Otherwise `load()` as before.
- Verified: `test_mcp_missing_dependency` (seeded add-on minus cryptography -> reinstall starts, loads, cryptography
  back, /mcp mounted); gate ALL GREEN; the test server healed on update.

## §1-115 (2026-10-18): MCP installs on Python 3.14 (FastAPI 0.118.3 / Starlette 0.48.0)

- **Field report (Termux Debian, setup.sh venv, Python 3.14.4):** 설정 → 고급 기능 → MCP 설치 failed with
  `mcp 2.2.0 depends on starlette>=0.48.0; python_version >= "3.14"` / `The user requested (constraint)
  starlette==0.41.3` / `ResolutionImpossible`.
- **Cause:** mcpaddon pins every installed package with `-c` (so the add-on resolves against what will be imported),
  and FastAPI 0.115.6 caps Starlette at <0.42. mcp 2.2.0 asks for Starlette >=0.48 on 3.14 only, so 3.11 bundles never
  hit it. Reproduced on a CPython 3.14.0 venv with the mcpaddon constraint logic.
- **Fix:** `requirements.in` FastAPI 0.115.6 -> 0.118.3 (the smallest step whose range, <0.49, admits 0.48), and the three
  cp311 locks get fastapi 0.118.3 / starlette 0.48.0 (both py3-none-any, same hash on every platform; every other line
  unchanged). Bundled installs stage a new python/ on update as with any lock change. A venv install keeps its old
  packages after an update, so a ResolutionImpossible failure now tells the user to re-run setup.sh.
- Verified: gate ALL GREEN on FastAPI 0.118.3 (test_mcp reinstalls the add-on for real); test_mcp ALL PASS with the
  server on CPython 3.14.0 (add-on installed into py314, every MCP check); the old pins on 3.14 still fail the same way.

## §1-114 (2026-10-18): a long silent think no longer drops the AI chat at 60 seconds

- **Field report (Vertex Gemini, thinking):** answers that took under a minute arrived; past one minute the panel showed
  `중단됨 1m 0s` / `network error`, and the server logged `agent turn cut off (CancelledError)` exactly 60s after
  `POST /chat`.
- **Cause:** a thinking model on Vertex sends no tokens until it has finished thinking, and the `/chat` NDJSON stream
  wrote nothing in the meantime. Something between panel and backend (a reverse proxy - nginx' default
  `proxy_read_timeout` is 60s - or a relay) closes a response that has been silent that long.
- **Fix:** the run loop already wakes every second to flush side events; when nothing has gone out for
  `PING_EVERY_S` (15s) it writes `{"type":"ping"}`. The panel skips it before any event handling. Older plugins have no
  `case 'ping'` and ignore it too, so the backend update alone fixes the drop.
- Verified: `test_ping_while_the_model_thinks` (tests/test_stream_events.py: a FunctionModel silent for 2.6s with a
  0.5s interval yields pings before the text and still ends in `done`); gate ALL GREEN.

## §1-113 (2026-10-17): 오류 제보 — one block to paste under the maker's community post

- **Problem:** reports stalled until someone told the user where the log was: 진단 정보 and 서버 로그 sit two clicks deep
  in ⚙ → 정보. GitHub issues and a mail/form relay were considered and dropped (user's call: too much for the reporter
  and for the maker); reports arrive as community comments, so the panel only has to produce one pasteable block.
- **Entry points:** every red notice (`.notice.err`, anywhere in the panel) grows an [오류 제보] button - one
  `MutationObserver` in `ui/bugreport.ts` instead of edits at forty call sites, so new screens get it for free; a bug
  icon in the title row for "something feels wrong" with nothing on screen; [오류 제보] first in ⚙ → 정보's debug card.
- **The block:** time, plugin/backend versions (or the connect error when the backend is down), RisuAI platform,
  route, server OS/python, install kind, screen, OS/browser, AI model/host/reasoning/max output, the active tab, the
  error clicked, the panel's own recent errors (notices and uncaught errors, kept client-side so a dead backend still
  leaves them) and the server's last warn/error lines (404 probes dropped). An optional "상황" line the user types leads
  it. Capped at 3500 characters. No key or token; Windows/home paths become `<path>\…\<file>`, home names `<user>`,
  e-mail addresses `<email>`, because a comment is public.
- Copy goes through `host.copyToClipboard` (execCommand, the path that works in the iframe); when it is refused the
  box is selected and the user is told to copy it by hand.
- Verified: smoke `test_bug_report` (button on a notice, versions + clicked error, masking with a spaced path - which
  caught a first regex that broke on "Risu Hina\pyserver", 3600-char cap, no token, the typed line leads); gate ALL GREEN.

## §1-112 (2026-10-17): an entry deleted in RisuAI no longer blocks every 반영 after the conflict is resolved

- **Field report (PocketRisu):** after deleting lorebook entries in PocketRisu's own editor, every 봇 반영 failed with
  "RisuAI 쪽에서 봇 로어북이(가) 바뀌었습니다. 패널을 다시 열어 병합한 뒤 반영해 주세요", even after the conflicts
  were resolved and the panel reopened.
- **Cause (reproduced in a test):** an entry edited here and deleted in RisuAI is a `deleted-upstream` conflict. The
  merge kept the row's **old baseline** (`original_json`), so `lore_baseline` - the `before` the plugin's guard compares
  with live - still listed an entry RisuAI no longer has. Neither choice cleared it: 내 것 only dropped the flag, RisuAI
  것 turned the row into a tombstone that still carried the baseline. And a row deleted on both sides was re-raised as a
  conflict on every open. Greetings (`card_fields.original`) and scripts (`card_scripts.original_json`) had the same
  `COALESCE(theirs, original)`.
- **Fix:** a row RisuAI no longer has carries no baseline. On merge: deleted on both sides -> the row goes quietly;
  otherwise baseline/base_seq cleared and the row becomes an addition (lore/scripts `origin='added'`), the ancestor kept
  in `conflict_json.base` for the conflict view. Resolving: 내 것 also clears the baseline (mends rows resolved before
  this fix), RisuAI 것 deletes the row. Rows already stuck heal on the next open.
- Verified: `test_deleted_in_risu_can_write_back` (lore, greeting, regex: `before == live` while unresolved, after 내 것,
  after a reopen, after RisuAI 것) - fails 7 checks on the old code; gate ALL GREEN.

## §1-111 (2026-10-16): setup.bat starts the server as an ordinary process, from any install path

- **Field report (same reporter, PocketRisu = Windows portable, not Docker):** right after setup.bat,
  `listening yes`/`health ok`, a few seconds later `Test-NetConnection` False; `.\python\python.exe .\run.py` by hand
  stayed up and the plugin connected. Their own workaround: a .bat running that.
- **Found 1 - unquoted path (measured):** `Start-Server` gave WMI `cmd.exe /c <path>\start.bat <port>` with no
  quotes. With a space or a parenthesis anywhere in the install path nothing ran and Create still returned 0 -
  setup printed `processes 0`/`health unreachable`. Now `cmd.exe /c ""<bat>" <port>"`; measured with "a b",
  "(paren)", "(홍길동)", "x (y) & z" via both WMI and Start-Process.
- **Found 2 - the WMI child lives in WmiPrvSE's job (measured `IsProcessInJob` = True, grandparent WmiPrvSE).**
  Not reproduced here: the server survived 4+ min, a 9-min wait for the host's idle exit, and an 800 MB
  allocation (host quota MemoryPerHost 512 MB is not enforced on it). The reporter's cause stays unconfirmed
  (WMI host lifetime or an antivirus rule against WMI-spawned processes are the candidates).
- **Fix:** WMI only over ssh (`SSH_CONNECTION`/`SSH_CLIENT`, the reason it was introduced); at the desk
  `Start-Process cmd.exe -WindowStyle Hidden`, an ordinary child like the reporter's working run. Measured: from a
  path with a space, parentheses and Korean it starts, outlives the setup shell, and survives the launching
  console being killed.
- **Start check:** instead of a fixed 5 s sleep, wait up to 30 s for `/health` (first boot seeds skills and took
  longer - status said `listening NO` with health ok), look again 5 s later, and on failure say so with the log
  path and "double-click pyserver\start.bat".
- Verified: gate ALL GREEN.

## §1-110 (2026-10-16): PocketRisu's relay connect failure is named; setup.bat waits when double-clicked

- **Field report:** setup.bat double-clicked "flashed and closed"; run from PowerShell it installed and `/health`
  answered on 6020, yet 연결 said "백엔드에서 Risu Hina 응답을 받지 못했습니다 (HTTP 500 · {"error":"fetch failed"})
  주소가 다른 서버를 가리키거나..." with the URL left at `http://127.0.0.1:6020`.
- **What the 500 is:** not the backend. PocketRisu's `/proxy2` (server.cjs `reverseProxyFunc`) passes a Node
  `fetch()` connect error to `next(err)`, and its last Express handler answers 500 `{error: err.message}` -
  undici's message is just "fetch failed". So PocketRisu's node process could not open 127.0.0.1:6020: most likely
  PocketRisu in Docker (its loopback is the container), or the backend down at that moment. Asked the reporter.
- **`relayFailureHint`** (transport.ts): on a non-Hina reply whose body names a relay connect failure (fetch
  failed / Proxy request failed / ECONN*), say the RisuAI server could not connect, and for a loopback URL list
  "backend off" and "PocketRisu in Docker·WSL·another PC" with `http://host.docker.internal:6020` to try.
- **setup.bat / uninstall.bat:** manage.ps1 pauses ("Done/FAILED ... Press Enter") only when its parent cmd's
  command line ends `.bat" "` - Explorer's signature, measured against PowerShell `&`, `cmd /c` and Start-Process;
  only the shell launch matched. ssh/automation never pause. The flash was a successful install closing.
- **status `listening`** matched only `127.0.0.1:<port>` and said NO for `RISUHINA_HOST=0.0.0.0`; now either.
- **Docker docs** (docs/17, RELEASE_README §2): PocketRisu's official compose network is `risuai-nodeonly_default`
  (project `risuai-nodeonly`), not `pocketrisu_default`; its save is the named volume `risuai-nodeonly_risuai-save`,
  mountable read-only. New: installed backend + Docker PocketRisu (host.docker.internal → `RISUHINA_HOST=0.0.0.0`
  + token). Measured: a `$env:` var does not reach the WMI-started backend, a `setx` User variable does.
  Unmeasured: whether Docker Desktop's host.docker.internal reaches a 127.0.0.1-only bind (no Docker here).
- Verified: tests/connect_hints.mjs, gate ALL GREEN.

## §1-109 (2026-10-15): a large max-output setting no longer stops every step with ContextCapacityError

- **Field report:** since switching to Gemini 4 (Argon), every few steps stopped with "요약/축소 후에도 입력 한도를
  넘어 ... 맥락 한도 설정을 확인해 주세요", and the user found no such setting.
- **Cause 1 - soft budget above the hard one:** the soft (summarize) budget reserved `min(maxTokens, 12K)`, the
  hard (stop) budget the whole `maxTokens`. Past `0.1 × window + 13K` output (≈35K at 220K; Gemini presets often
  use 65536) history between the two was never summarized and every step raised. The soft budget is now
  `min(soft, hard)`; at the 32K default it is unchanged.
- **Cause 2 - thinking ate the summary cap:** the summary ran with `max_tokens` 8000, which Gemini-style models
  spend on thoughts too, leaving no text (then a 10-minute cooldown). Now 16000 (`compactSummaryMaxTokens`), and a
  response with no text that hit the cap or only thought gets one retry at twice the cap; diagnostics record
  `retriedMaxTokens`, usage sums both attempts.
- **The message** names the real settings (⚙ → 에이전트 → 'AI 메모리 · 자동 컨텍스트 압축' → '사용 모델의 컨텍스트 크기',
  preset '최대 출력 토큰'), the estimated history, the hard budget and its parts, and whether the summary failed.
  The settings hint and the advanced-card simulation now state the 90%/hard-limit formula (they said 80%).
- **Not the model's limit:** raising the setting to a 1M model's window makes every request carry up to ~900K
  tokens. It is now '자동 요약 기준 (토큰)', its hint calls it a per-request cost cap (22만 recommended even on 1M
  models, never above the model's limit), and the error suggests a new chat or a lower max output first.
- Verified: tests (large max_tokens compresses at the hard budget; error text; summary retry), gate ALL GREEN.

## §1-108 (2026-10-14): a masked desktop fetch failure is named; https on a local backend is flagged

- **Field report:** "실패했습니다. 백엔드에 닿지 못했습니다 (Expected double-quoted property name in JSON at
  position 18 ...)" on the RisuAI desktop app, after the user toggled a VPN. The cause was the URL
  `https://127.0.0.1:6020` - the backend serves plain HTTP, so the TLS handshake failed. Switching to http fixed it.
- **Why the message was useless:** RisuAI's Tauri `streamed_fetch` (src-tauri/src/main.rs) reports a failed
  request as `format!(r#"{{"success":false, body:{}}}"#, e)` - `body` unquoted - and its own JSON.parse of that
  throws; position 18 is the `b`. The real reqwest error never reaches the plugin. Upstream bug, not ours.
- **`explainFetchFailure`** (transport.ts) turns that parse error (V8 and WebKit wording) into "연결 자체가 실패했습니다
  ... http/https, 포트, 백엔드 실행 여부"; other errors pass through.
- **`localHttpsHint`**: https:// on loopback, RFC 1918, link-local or 100.64/10 (Tailscale) gets "http 입니다 -
  <http URL> 로 바꿔 주세요", in the connect error and live under the URL field in ⚙ → 연결 (`.hint.schemewarn`,
  hidden when empty; not `.hint.warn`, which the MCP card's smoke check selects). Domains are left alone.
- Verified: tests/connect_hints.mjs (added to the gate), gate ALL GREEN.

## §1-107 (2026-10-12): 대조 without the panel blinking away, orphan chats save as JSON

- **Field report on 0.15.42:** pressing 'RisuAI와 대조' closed the panel to RisuAI for a moment and came back.
  `host.readInventory` hid the container on every read (for the 'db' permission prompt that sits behind the
  fullscreen panel). It now steps aside only when the read has not answered within 900 ms - the same race
  `modules.ts` already used; a granted permission answers at once and the panel stays.
- **Orphan chats get 'JSON으로 저장'** like orphan bots' CharX: the existing GET /export/risuchat builds the
  risuChat envelope from Hina's copy (RisuAI's chat import takes it); saved as `<봇> - <챗>.json`.
- Verified: plugin smoke (no hideContainer on a quick read; a live bot's chat RisuAI lacks is the only orphan,
  saves as risuChat with its message, and 삭제 forgets it).

## §1-106 (2026-10-12): 저장공간 정리 in four sections — orphan bots/chats/modules, snapshots, images, temp files by kind

Asked: the cleanup tab should cover 봇/챗/모듈 (orphans of each), a snapshot list, images, and the
workspace temp files broken down. Measured on the test install first: hina/.cleanup (the old quarantine,
585 MB, 6,345 files), studio thumbnails 250 MB, data/workspace/<key>/scratch 90 MB (assets an old
fetch_assets wrote to the SYSTEM folder, e4f7627) and .scratch 48 MB, data/tool-results 21 MB, 42
automatic bot snapshots holding 68 MB of the DB.

- **One comparison, three kinds.** `host.readInventory` reads `characters` (each with its chat ids) and
  `modules` in one getDatabase; POST /bots/presence takes `modules` too. `chats.risu_state` (new columns
  `risu_state`, `risu_checked_at`): a chat of a LIVE bot whose id RisuAI no longer has is `missing`; a
  trashed/missing bot's chats are reset to '' (they go with the bot), a chat without an id is never judged,
  a character sent without `chats` (older panel) is not judged. Modules: `risuState` in the module's meta
  row. Uploading a chat / syncing a module marks it live.
- **Forget:** `presence.forget_chat` (sessions + agent_messages, turns_original, staged_edits, checkpoints,
  memories, local lore, pending_actions, the chat row → turns cascade, original/<chat_key>.md/.hypa.json) and
  `presence.forget_module` (card snapshots, proposals, lore, working copy, system folder). Both refused
  unless the last comparison said `missing`. Routes GET /chats/orphans, POST /chats/forget {chatKeys},
  GET /modules/orphans, POST /modules/forget-orphans {keys}.
- **Snapshots (`storage.snapshot_listing`):** card_checkpoints (bot/module), checkpoints (chat),
  persona_checkpoints in one list with owner, user vs automatic, size, and "주인 없음" (owner gone from Hina,
  or a persona RisuAI no longer lists). POST /storage/snapshots/delete {items:[{type,id}]}. Deleting the
  snapshots is what turns snapshot-only images into collectable ones (이미지 section).
- **Temp files (`storage.temp_scan` / `temp_clean`):** nine kinds — 옛 정리 보관함, AI 작업 임시(scratch),
  AI 실행 스크립트 (helper risuhina.py excluded), 공간 scratch/, 캐시·조각 (__pycache__/.cache, .tmp, `.part`
  older than a day), RisuAI 소스 사본 (hina/.sources), 썸네일 캐시, 시스템 작업 폴더 (data/workspace/*/scratch
  and .scratch, named by bot), 지난 도구 결과 (tool-results of sessions not running). Each kind has per-bot
  groups and its largest files. A clean deletes exactly the scanned entries (the plan id holds them; used
  once), skips files whose size/mtime changed, prunes emptied folders but never the scratch/scripts roots,
  and is refused while an AI turn runs. projects/, out/, studio output and skills never appear.
- **Panel:** `ui/storage-cleanup.ts` (was bot-cleanup.ts): section buttons 봇 · 챗 · 모듈 / 스냅샷 / 이미지 /
  임시파일 (last one remembered per browser); one `pagedList` for every list (filter, chip rows, 30 rows a
  page, "조건에 맞는 N개 모두 선택", bulk 삭제, row 삭제). Orphan modules can be saved as .risum, bots as .charx.
  Snapshots and images load when their section is first opened; the temp scan runs on open and on 다시 확인
  only (it walks the space).
- Verified: tests/test_storage_cleanup.py (new, in the gate), plugin smoke (four sections, chat ids sent,
  snapshot and temp sections render).

## §1-105 (2026-10-11): a renamed bot's folder follows the name; the AI renames folders the right way

Real use: a bot was renamed in RisuAI and the user asked the AI to rename its workspace and studio OUT
folders too. The AI had no tool for it and was never told which folder is the bot's, so it renamed a
similar-named bot's folder with run_python first, put it back, then moved the right ones - but only the
directories. bots.json still pinned the bot to the old name, `out_dir()` regrew it empty, and the notes,
asset rules, review sidecars and `hina/<bot>/` stayed behind.

- **New agent / MCP tool `rename_bot_folder(new_name)`** runs the existing project rename
  (`workspace.rename_bot_folder`: projects/, hina/, studio/output/, bots.json, notes, asset rules,
  sidecars, skills). The instructions now name the current bot's folder and forbid moving bot folders
  with run_python or file tools.
- **run_python guard:** pinned bot folders are listed before and after; one that disappeared gets a
  warning in the tool result (put another bot's folder back; use rename_bot_folder for this bot's).
- **A rename adopts an unpinned folder under the new name** (merge, file clashes still refused). It also
  carries the old name's review sidecars and asset assignments to files already moved there, so a hand
  move is repaired by renaming. (A "another bot's folder is missing, refuse" guard was tried and dropped:
  on the real install 4 bots have `hina/<bot>/` but never had a project folder.)
- **The panel asks when the bot is renamed** (`folder_info.reason = 'renamed'`), not only for key-named
  placeholder folders. It does not ask when the user picked the folder name (`renamedFrom` without
  `followsName`) or when another bot sharing the folder still has the old name. The prompt says when it
  will merge into an existing folder.

## §1-104 (2026-10-11): 새 대화 on the carry screen, workspace folders and uploads show at once

- **새 대화 needed two presses:** with the last conversation from another chat on screen (§1-100 carry),
  `newConversation` made a session and then called `render()` without it; render saw the carry again, set
  `state.sessionId = ''` and offered the old conversation, so a message sent then continued it. 새 대화 now
  answers the carry (pendingCarry cleared, carryDecided, `forgetCarry`) and renders the new session.
  tests/agent_planning_ui.mjs covers it (without the fix the panel loops).
- **Workspace tab:** a new folder or uploaded files waited for a full `/files` refresh (megabytes on a real
  space) before showing. `addLocal` inserts them into the held listing at once and `touchFiles` reconciles in
  the background; the toolbar, tree and list menus share `makeFolder`. The list's right-click menu has 새 폴더.
  The first listing shows a spinner (the studio's) instead of empty panes.

## §1-103 (2026-10-11): shared bot snapshots, restore over today's baseline, image store, "제안 작성 중"

- **Asked:** (1) can bots with (almost) the same name share snapshots like they share a folder; (2) can a
  deletion of assets be restored from a snapshot - designed together with orphan asset / orphan bot cleanup;
  (3) a 740-asset deletion proposal took minutes to show its card with nothing on screen.
- **Found while checking (2):** a bot snapshot restore put the snapshot's rows back *baseline included*. After
  a 반영 that is wrong: the restored rows read as unchanged (0 changes, 반영 sent nothing), their `before` no
  longer matched live, and the next open deleted them again. And the automatic "반영 직전" snapshot was taken
  in h_card_commit from the working copy, i.e. the state *after* the write - restoring it could not undo it.
  RisuAI also deletes asset files no character references on every boot (bootstrap.ts `cleanChunks`, when not
  account-synced), so a restored reference may name a file RisuAI no longer has.
- **Restore = content over today's baseline:** `card.restore_content` / `store.restore_lore_content_global`
  keep original/original_json/base_seq and pair the snapshot's rows with the baseline via `merge.match`
  (pair → unchanged/edited, baseline-only → deleted, snapshot-only → added). The change list is exactly what
  반영 will do. Works the same before 반영 (restores to "no change"), after 반영, and across bots.
- **Images come back:** after a restore, every asset reference (and the profile picture) the RisuAI card does
  not hold gets a pending key over the bytes Hina stored (`assets.revive`), so 반영 registers them again through
  `saveAsset` (same content key). References whose bytes Hina never had are counted (`assetsLost`).
- **"반영 직전" is now the card before the write:** `create_card(baseline=True)` snapshots the rows' baseline.
- **Shared snapshots (1):** `workspace.folder_mates` = bots pinned to the same folder (family + name_stem,
  §1-94). `snapshots.listing_card` lists all of them; a mate's row carries `from` (badge `↔ 이름` in the 버전
  popover and the landing list); restore/rename/delete accept a mate's id; `restore 직전` stays the bot's own.
  Forgetting a bot (저장공간 정리) hands its snapshots to a live mate (`source_name` column keeps the origin)
  instead of deleting them; the list says where they will go.
- **Image store (orphan assets):** GC never drops a key a bot snapshot references (`snapshot_keys`); live keys
  now include deleted-not-yet-반영 and baseline keys. `GET /assets/usage` splits the store into live /
  snapshot-only / orphan; 저장공간 정리 has an 이미지 저장소 card (loads when scrolled into view) with
  "안 쓰는 이미지 정리". Deleting snapshots is what frees snapshot-only images.
- **(3) Proposal progress:** `session._translate` turns ToolCallPartDelta into `toolDraft {name, chars}` at most
  once a second; the panel shows "제안 작성 중… N자". When streamed text stops for 2.5s the "…중입니다" row comes
  back ("다음 단계를 준비하는 중입니다…") - providers that deliver a call whole send no deltas. Root cause fix:
  `propose_assets_delete(name_filter/names/field/invert, preview)` picks rows on the server, so the model never
  writes hundreds of ids; the instructions point bulk deletes at it.
- Verified: tests/test_snapshot_share.py (new, in the gate), gate ALL GREEN.

## 0.15.40 (2026-10-10): §1-101~102 landing pages, studio layout, 1장 finish, reference bots, 저장공간 정리

## §1-102 (2026-10-10): bots RisuAI no longer has, no more 새 봇으로 저장, fragment editor height

- **Field report:** Hina's DB held "Over The Next" twice - 0.2 imported, trashed in PocketRisu (restorable),
  0.3 imported. RisuAI gives an imported .charx a new chaId, so every re-import is a new Hina bot and the old
  one stays; the reference lookup (§1-101) saw both. Asked for: decide how trashed / hidden bots are treated,
  list Hina's bots that RisuAI no longer has in a 저장공간 정리 tab beside 고급 기능 (people have hundreds of
  bots), delete them or save them as .charx. Also: drop the bot's "save as" (새 봇으로 저장) - it only makes more
  same-named bots; and the fragment editor jumped to the top on every folder click and did not fill the panel.
- **What a plugin can see** (upstream sources, 2026-10-10): RisuAI's trash is the live `characters` entry with
  `trashTime`, removed for good at a boot three days later (bootstrap.ts). PocketRisu's trash and 비활성화 move
  the character out of `characters` into `nodeOnlyArchivedCharacters` (trash = stub + `trashedAt`), and 가리기
  lists the chaId in `nodeOnlyHiddenCharacterIds`; neither key is in the plugin API's allowed list. So: hidden =
  live; PocketRisu trash / deactivated = absent, indistinguishable from deleted.
- **Presence** (`presence.py`, columns `characters.risu_state / risu_trash_time / risu_checked_at`): the panel's
  'RisuAI와 대조' reads `getDatabase(['characters'])` (identity only: chaId, name, trashTime; the panel steps
  aside for the db permission prompt) and `POST /bots/presence` records `live` / `trash` / `missing` for every
  bot (not modules, not the home chat). An empty list is refused. Opening a bot (materialize) marks it live.
  `GET /bots` lists them with chats, turns, pending proposals, `liveNamesake` (a live bot of the same name -
  usually the re-imported version) and `charxReady` (a full card; an old partial upload cannot become .charx).
- **Forget** (`POST /bots/forget`, `charKey` or `charKeys`): only `trash` / `missing` bots. Deletes the DB rows
  (chats → turns, lore, card fields/scripts, asset refs cascade; sessions + messages, staged edits, checkpoints,
  memories, proposals, card checkpoints explicitly) and the bot's system folder unless a live family member
  shares it. RisuAI is never touched; projects/ files stay; blobs go with asset GC. `workspace.destroy` (unused,
  and it removed a shared family folder) is left alone.
- **설정 → 저장공간 정리** (`ui/bot-cleanup.ts`): its own tab after 고급 기능 - 대조 button and summary, a name
  filter, chips (전체 · 휴지통 · RisuAI에 없음 · 같은 이름이 RisuAI에 있음), 30 rows a page (natural sort),
  checkboxes with 이 쪽 전체 and one armed bulk 삭제; per row: state, RisuAI's purge date for trash, CharX로 저장
  (`/charx/build` with any charKey, missing assets left out, then downloaded) and Hina에서 삭제.
- **Reference tools:** a name shared by a live bot and its leftovers resolves to the live one; leftovers are
  tagged [RisuAI 휴지통] / [RisuAI에 없음] in list_reference_bots.
- **새 봇으로 저장 removed:** the 반영 popover's 고급 · 새 봇으로 저장, `state.saveAsNewBot`, `host.cloneBot`,
  the agent's `propose_clone_bot`; `actions.propose` refuses `host_clone_bot`, and a card queued before the update
  fails with a message instead of cloning. The instructions point to snapshots / save_bot_charx instead.
- **Fragment editor:** the view fills the centre (list and editor scroll on their own, the body box takes the rest;
  a narrow centre stacks them via a container query), the list's tools stay above its scrolling rows, and the
  list / editor scroll positions survive the redraw each click causes.
- Verified: tests/test_bot_presence.py (new, in the gate), test_reference_bots, plugin_smoke (cleanup tab,
  no 새 봇으로 저장, 7 settings tabs), harness in Chrome (46 leftover bots: pages, filter, CharX, bulk delete;
  fragment scroll kept at 250px across clicks), gate.

## §1-101 (2026-10-10): long landing lists, studio layout, 1장 finish, reference bots

- **Field report (5 + 1):** 모듈/페르소나/챗 편집 lists had no filter or pages; the studio's left column
  had cards inside cards, boxed counts inside buttons, a − 장수 + of three heights and "저장 안 됨" said
  four times; the fragment editor's ＋ 폴더 / ＋ 조각 sat oddly; a 28-step 1장 run "stopped blurry before
  the end"; many queued batches pushed the 배치 tab's scene preset down. Added during the round: with bot
  A open, read bot B in Hina's DB as a reference ("B 봇의 ~ 기능 참고해서 구현해줘").
- **Landing lists:** each list (chat, persona, module) carries its own filter box from 8 entries
  (`input[data-landfilter]`; the menu-line box was hidden on a phone and absent for personas) and shows
  30 rows a page with ‹ 이전 · n–m / N · 다음 ›. Typing redraws the rows, never the box; a state-driven
  redraw keeps the caret. A chat search is one flat list of hits; without one, the loose list and each
  folder page on their own.
- **Studio left column:** four sections with one header each and a rule between them (스타일 프롬프트 ·
  임시 프롬프트 · 캐릭터 · 조각 · 장수), no frame around the style block, ▸/▾ carets instead of boxed
  +/−, counts as text (`.toolcount`), "저장 안 됨" once in the header (a row shows only 적용 중), and the
  run footer's − n + as one 28px stepper.
- **Fragments:** the header says where you are (← 돌아가기 · 조각 프롬프트 · n개 · 참조 방법 fold); 찾기,
  ＋ 조각, ＋ 폴더 sit on top of the list they act on; a folder's ＋ shows on hover. In a narrow centre the
  editor wraps under the list (capped at 50vh) instead of shrinking to a column of single characters;
  the editor's title is the reference (`<폴더/이름>`), the path is its tooltip.
- **1장 finish:** measured against NovelAI (28 steps): intermediate `step_ix` 0..26 (small blurry
  PNGs), then `final` ~0.6s later. The panel showed the raw index (26/28 - "never reaches the end"),
  fetched the 1-2 MB PNG behind the strip's thumbnails, and on a failed load or a failed run kept the
  blurry frame for good (a hint never blanks a picture). Now: steps done (27/28) and 마무리 중 over the
  frame near the end; 완성본 불러오는 중 while the finished picture loads as a 1280px WebP at the FRONT of
  the fetch queue (`blobUrl(..., { front: true })`); a failed load drops the frame for the reason and
  다시; a run that saved nothing shows the last failure's error. When the stream breaks mid-image the job
  sets `payload.streaming = false` and drops its frame; the 1장 tab says it is drawing again without
  previews (ZIP fallback). `tools/fake_nai.py` + `RISUHINA_NAI_BASE` run the harness against a local
  fake NovelAI (`--drop-at N` tears the stream).
- **배치 tab:** the server queue is one folded line (서버 작업 · 실행 n · 대기 n) over a 30vh scrolling
  list whose rows name the job by its first scene/image (id in the tooltip); the tab reads in three
  regions (preset · 씬 · 예약/생성).
- **검수 rule race (found by the gate):** the 5s poll read the server's saved grouping rule and applied it
  over a token the user had just clicked whose save had not landed - the click was undone. A rule
  generation counter drops replies that started before the last change.
- **Reference bots:** `list_reference_bots(query)`, `ref_bot_overview`, `ref_search`, `ref_read_card`,
  `ref_list_scripts`, `ref_list_lore`, `ref_read(bot, id)`, `ref_read_script_text` - `bot` is a name
  (exact, then unique substring) or charKey; the open bot, modules and the home chat are not references.
  Other bots' CHATS stay invisible. Read-only is enforced where it matters: `actions.propose` refuses
  any `id`/`ids` that is a card field, script or lore row of another bot (it used to accept any row id -
  harmless while no other bot's id was visible). INSTRUCTIONS / MCP instructions: never say other bots
  cannot be seen; bring things over as NEW entries on the open bot. Allowed in planning mode.
- Verified: tests/test_reference_bots.py (new, in the gate), plugin_smoke (landing pages + filter,
  folded job queue), harness + fake NovelAI in Chrome (normal run, torn stream → ZIP, NovelAI down),
  tsc, gate.

## 0.15.39 (2026-10-09): §1-100 lost answers, new modules, MCP file refresh, tray ✕, carried conversations

- **Field report (5), checked against the test server's log and DB:**
  1. Files made over MCP (upload_file, batches) did not show in the files / studio tabs until 새로고침.
  2. A 반영 that RisuAI already held was reported to the model as failed. Log, 2026-10-09 08:25-08:30: the
     user pressed 반영 (card commit shipped 1); during a run of provider "overloaded" errors the model then
     called write_card_to_risu; the panel did not start it within `save_card`'s 15s, the backend cancelled it
     (decide approve=False), the panel's approval a moment later got 400 "이미 처리된 작업입니다 (rejected)",
     and the model was told "플러그인에서 저장이 시작되지 않아" - and retried, with the same result.
  3. "에셋 모듈로 만들어서 추가해줘": the model said it had no way to create a module and asked the user to
     make an empty one in RisuAI by hand (session of 2026-10-09 15:01).
  4. The proposal cards between the log and the input could not be closed, and the conversation got narrower.
  5. Switching chat or bot dropped the AI conversation; users move between versions of a bot (another
     creator's new release) or from a bot to its chat and want to keep the context - ask, then continue.
- **Lost answers:** `actions.decide` answers a repeat with the recorded outcome (`already`) instead of an
  error: a done proposal returns its result, an approved-but-unreported write-back / open hands its host block
  out again (`RERUNNABLE_HOST_KINDS`; never a copy, a clone or a new module), a repeated rejection is quiet.
  The plugin retries a decide or `/actions/complete` whose answer was lost (fetch threw / timed out) once.
  `GET /actions/status` reads one proposal's state.
- **save_card / write_card_to_risu:** nothing unshipped (`card.changes().total == 0`) → `done` + "이미 반영됨",
  no action queued. The panel's start window is 60s (`hostwriteback.START_S`), and the cancellation says
  nothing was written. `run_host` is the general form (user-requested host actions, no second click).
- **Turn handover (continuity):** `proposalOutcomes` (the session's proposals as recorded: 완료 / 실패 / 거절됨 /
  승인됨 · 실행 결과 대기 / 승인 대기, with results), `unshippedToRisu` (card total, chat turns) and
  `sessionMoves`; the marker tells the model not to repeat a write that is done or has nothing to write.
- **create_module(name, reason, description, link_to_bot):** only on the user's request; `host_module_create`
  through `run_host` - the panel creates an empty module in `db.modules`, adds its id to the bot's
  `char.modules` when asked (`host.linkModule`, read back), opens it on its card tabs and reports `id=`; the tool
  adds the key to `deps.modules` so `focus_target` works in the same turn. A module of that name is not made
  twice. INSTRUCTIONS: never say modules cannot be created. Over MCP the 'host-run' event rides the long poll.
- **MCP file refresh:** `mcpbridge.files_changed(paths)` queues one coalesced `files` job (only while the panel's
  MCP is on): after an upload (and upload+extract), after a tool that writes into the space
  (`mcpserver._FILE_TOOLS`, the writing `studio_*` verbs; proposals reach the panel through the pending rev),
  after approve_proposals / approve_staged, and for a batch's `images` event on the
  MCP session. The plugin evicts those thumbnails and bumps `filesRev`.
- **Tray ✕:** each proposal card has ✕; it hides the card until the queue (its ids) changes. The title-row
  승인 still counts what is hidden.
- **Carried conversations:** the plugin remembers the last conversation (`state.carry`, localStorage, 24h).
  When the panel opens on another chat (or the home chat), it shows that conversation with "「봇 · 챗」에서 하던
  대화입니다. 지금 「…」에서 이어갈까요?" - 여기서 이어가기 (or just sending) calls `POST /session/move`
  (`session.move`: re-points the session, writes a `moved` row the handover reports; refused while its turn
  runs and for the MCP session); 이 챗의 대화로 전환 shows the chat's own conversation. Proposals already queued
  stay with their chat.
- **Settings open/close was slow (report 6).** The test server's log of one open: `/diag` 3.5s twice (the
  connection and assets cards; `_space_diag` walked all ~23,000 files of the space for sizes neither card shows),
  `/codex/status` 4.3s (token refresh + the account's `/models`, cached 10 min - left as is). On close: `/session`
  (200 messages re-rendered) and `/files` 3.3MB. Causes: the presets card's mount-time read called `onChanged`
  (reconnect + `agentPanel().invalidate()`), so leaving settings re-fetched the whole conversation; and the
  agent panel's `refreshOutputs` fetched the entire file listing to find `projects/*/out/` files - on every
  open and after every turn. Fixes: reading presets no longer counts as a change (only 선택/수정/삭제/추가 do);
  `GET /diag?space=0` skips the walk (the settings cards use it; 정보 · 로그 keeps the full one);
  `GET /files/outputs` lists only the out/ folders (`files.outputs`), the plugin falls back to `/files` on 404.
- Verified: tests/test_host_recovery.py (new, in the gate), plugin_smoke (settings open + close fetches no
  `/session` / `/files`, light `/diag`; fails on the previous bundle), tsc.

## 0.15.38 (2026-10-08): §1-99 quick fix — a persona id the key check refused failed the whole persona list

- **Field report:** on PocketRisu 1.13 (backend on loopback) 페르소나 편집 said "페르소나 id 가 올바르지 않습니다" and
  no persona list loaded.
- **Cause:** `workspace._persona_key` raised on an id longer than 200 characters or with a control character, and
  `personas.sync` turned that into an error for the whole list - one persona with such an id (a fork's or imported
  data's) took every persona down. Which shape PocketRisu's id has is not measured yet (asked the reporter).
- **Fix:** such an id (`workspace.persona_id_odd`) is keyed by its digest, `idh:<sha256[:32]>` - stable across syncs,
  the row keeps the id as RisuAI has it (the plugin still finds the entry by it) - and the sync logs a warning with
  the index, length and first 40 characters so the next report says what the id looked like.
- Verified: tests/test_personas.py (a 500-character id and one with a newline next to a normal one: list loads, ids
  kept, the same key on the next sync, the persona editable), gate.

## 0.15.37 (2026-10-06): §1-98 quick fix — 모듈 편집 without a bot, AI chat on persona/module screens

## §1-98 (2026-10-06) 모듈 편집 with no bot, the AI chat there, screen-fitting prompt examples

- **Field report (3):** 모듈 편집 needed a bot selected in RisuAI (페르소나 편집 did not); the module screen had no
  AI chat on the right; the AI chat's examples on the persona / module screens were the bot's and the chat's.
- **No bot needed:** the card tabs' gate (`kit.makeTab`, gate 'bot') checked `activeCharKey`, so a module open with
  no bot showed "먼저 패널을 연 봇이 있어야 합니다" and no right pane. It now checks `state.botKey` (the module target
  or the bot); everything under the card tabs already addressed `botKey`.
- **AI chat with no bot:** an agent session hangs off a chat. The backend now keeps one reserved home character +
  chat (`app/home.py`, key `hina-home`, folder `_공용`; `POST /home` creates it once, `workspace.list_all` hides it).
  The plugin's `state.agentChatKey` = the open chat, else the home chat (fetched on entering persona / module mode
  or by the agent panel); the session, plan, staged edits, approval queue, title-row 승인 and the MCP context use it.
  `session.run` / `mcpserver._deps` clear `bot_key` on the home chat (no focus_target back to a bot), and the screen
  line tells the model no bot is selected (module mode with nothing open says to propose opening one).
- **Prompt examples per screen:** the input's placeholder, the welcome title, the "knows" line and the three examples
  now follow the material: 챗 / 봇 / 페르소나 / 모듈 (a module on the card tabs is 모듈, not 봇).
- Verified: tests/test_modules.py (home chat idempotent and unlisted, a session on it, card tools on a module with no
  bot, a module proposal approved from the home chat, whole turns in persona / empty-module / module mode), tsc.

## 0.15.36 (2026-10-06): RisuAI modules, §1-95 ~ §1-97 released

A fourth mode, 모듈 편집: RisuAI modules are edited as card working copies and opened next to a bot or persona from
the tab row's ＋, the combination remembered (§1-95); bots get the toggle and hide-icon fields, modules save as
.charx/.risum from every screen, and the AI knows why bots use dedicated modules and how toggles work (§1-96);
module lists scroll, one click opens, and the AI proposes opening a linked module and saves charx/risum files
itself (§1-97). Also fixed: an exported charx said lowLevelAccess on whenever the row was off.

## 0.15.35 (2026-10-06): GitHub #5 · #6, §1-92 ~ §1-94 released

The launcher survives a weekday date (#6) and the persona picture refreshes after 반영 (#5); the selected persona
saves as a copy and RisuAI-side changes are flagged (§1-93); the Docker image is published to GHCR with each
release (§1-92); dashboard cards wrap, the title-row 승인 waits for its card, bots of the same name share one
folder (old `~N` folders merge back), and uploads land in the project being edited (§1-94).

## unreleased (2026-10-06): §1-97 module lists scroll, one-click open, the AI opens linked modules and saves charx/risum

- **Field report (4 + 1):** the 모듈 편집 list and the ＋ picker were cut off with no scroll; "연결됨" read as
  "already loaded" and opening needed tick + confirm; asked whether a linked module could be edited, the AI said to
  switch screens; the AI said it could not encode charx.
- **Scroll:** `.chatlist { overflow: hidden }` sits later in the stylesheet than `.modlist { max-height; overflow-y:
  auto }`, so the list was capped and unscrollable. `.chatlist.modlist` now grows with the page on the landing and
  scrolls inside the picker (min(52vh, 460px)); the picker popover may be 82vh tall.
- **Picker:** one click opens (row or 열기), the module shows on the card tabs at once and the popover stays for more;
  an open row says ✓ 패널에 열림 with 편집 / 닫기. RisuAI's own state is worded apart: "RisuAI: 이 봇에 켜짐" /
  "RisuAI: 전역". "RisuAI에서 켜진 모듈 모두 열기 (n)" opens the rest. Same badges on the landing list.
- **AI opens linked modules:** `/chat` and the MCP context carry `linked` (modules RisuAI turns on for the bot/chat that
  the panel has not opened; the plugin reads the module list once before the first prompt). The screen line names
  them and says to propose instead of sending the user elsewhere; `propose_open_module(module, reason)` queues
  `host_open_module` (a UI move, any screen), and on approval the panel opens it where the user is, on its card tabs.
  focus_target on an unopened module points at it.
- **AI saves files:** `save_bot_charx(filename, allow_missing)` (the bot's working card via charx.build, also while a
  module is the target) and `save_module_file(module, format=charx|risum, allow_missing)` (modules.export) write into
  the project's out/; missing store assets come back as a list with the allow_missing hint. INSTRUCTIONS say the
  model never encodes charx/risum itself.
- Verified: tests/test_modules.py (linked line, propose_open_module → host action from any screen, focus_target hint,
  already-open refusal, save_module_file both formats, save_bot_charx while a module is the target), plugin_smoke
  (picker: RisuAI badge vs ✓ 패널에 열림, one-click open), browser harness with 28 modules (landing scrolls to the
  end, picker list scrolls inside), gate.

## unreleased (2026-10-06): §1-96 bot toggles, modules saved as files from every screen, module guidance for the AI

- **Bot toggles:** in current RisuAI a charx and a module are the same structure, and the character editor already
  edits `customModuleToggle` (CharConfig.svelte) and `hideChatIcon`; the sidebar merges global + module + character
  toggles (Toggles.svelte). Both are now bot scalars (card.SCALARS): the meta tab shows 토글 next to 기본 변수 and
  채팅 아이콘 숨기기 as a checkbox; 반영 writes them; the bot charx exports them (`toggles`, `hideChatIcon`). An older
  bot's working copy gains the two rows on its next read.
- **Modules as files from every screen** (`.charx` recommended, `.risum` legacy; into each module's project out/):
  the bot bar's charx popover has "이 봇의 모듈도 파일로 저장" (the modules opened with the bot and those RisuAI links
  to it - a linked one is read from RisuAI, given a working copy and its images imported first), the module export
  popover lists the other open modules, the persona bar has 모듈 저장, and each row of the 모듈 편집 list has ⬇ 저장.
  "모두 .charx 로 저장" saves them in one go; missing images offer "빼고 저장". (`state.exportModuleById`,
  `state.ownerModules`, ui/module-export.ts.)
- **AI guidance (agent INSTRUCTIONS):** why bots and personas carry dedicated modules (Realm refuses an update past
  ~150MB, so assets - often the NSFW set - go to a separate asset module, usually a charx; personas get their own
  module for images/rules; prompt and generic modules), and toggle background: the line syntax, `toggle_<key>`
  values (checkbox "1"/"0", **select = option index**, text = string), how CBS/Lua read them
  (`{{#when::toggle::k}}`, `{{#when::k::tis::1}}`, getGlobalVar), local pinned values, and renaming keys together.
  The meta tab's toggle hint says select stores the index.
- Verified: tests/test_modules.py (bot toggle rows, patch, charx export, older card gains rows), plugin_smoke (bot
  charx popover lists and saves a module, bot meta lists 토글), gate ALL GREEN.

## unreleased (2026-10-06): §1-95 RisuAI modules: 모듈 편집 mode, modules opened next to a bot or persona, .risum/.charx

- **Ask:** after persona editing, a module editing mode. A RisuAI module (`db.modules`, process/modules.ts) bundles
  lorebook, Regex, triggers, assets, a toggle definition and a background embedding, and is combined with a bot
  (asset modules - "에셋봇", extra toggles and images), a prompt preset (prompt modules - Regex, toggles) or anything
  (status window, inventory, magic, items). Open several modules from 봇 편집 (＋ after the card tabs) and
  페르소나 편집 (＋ after 페르소나), edit them in the same context, and remember the combination.
- **A module is edited as a card** (pyserver/app/modules.py). RisuAI converts one into the other itself
  (interchangeability.ts; a module exported today IS the charx of the converted character), so a module gets a
  `characters` row under its own key (`m<hash>`, never a bot's `c<hash>`) and every card route, merge, conflict,
  snapshot, diff and agent tool works on it unchanged. Mapping (mirrored in plugin/src/modules.ts):
  name→name, description→creatorNotes, lorebook→globalLore, regex→customscript, trigger→triggerscript,
  assets→additionalAssets, lowLevelAccess, hideIcon→hideChatIcon, backgroundEmbedding→backgroundHTML,
  namespace→moduleNamespace, customModuleToggle, icon→image. `card.MODULE_SCALARS` replaces the bot scalars for a
  module key (no greetings/desc); `hideChatIcon` is a typed bool row on both sides. MCP modules are refused
  (nothing to edit).
- **Routes:** `GET /modules`, `POST /module/sync` (first read loads, later reads merge, `reset` after 반영),
  `POST /module/forget`, `GET /module/dirty`, `GET|POST /module/combo` (per owner `bot:<key>` / `persona:<key>` /
  `module`, in `meta`), `POST /module/parse` (.risum / .charx / risuModule .json in the space → a module whose
  images are in the store under pending keys), `POST /module/export` (`<name>.module.charx` through the charx
  builder, or `<name>.risum` - rpack + blobs - into the module's `projects/<폴더>/out/`).
- **반영:** the plugin writes the card patch onto the module in `db.modules` (modules.ts writeModule: every scalar's
  `before` and every list's base are checked first, then one setDatabase, then a read-back), commits, and re-syncs
  with reset. Pending asset keys are registered with saveAsset first, as for a bot. RisuAI caches the modules of the
  open chat until its module set changes or its module settings page closes; the panel says so after 반영.
- **Panel:** a fourth mode card 모듈 편집 (list, MCP greyed, 파일에서 가져오기 from the PC). In every mode but chat
  the tab row ends with one group per open module - `◫ 이름` and, while it is the target, its own
  정보 · 로어북 · Regex · 트리거 · 에셋 and ✕ - then ＋. The group's tabs are the bot tabs re-pointed:
  `state.botKey` is `cardTarget || activeCharKey`, so the tabs, the bot bar, conflicts and lore follow the module;
  the bot's own tabs point back at the bot. The bar's 반영 writes the module (no live bot needed), its charx button
  becomes 내보내기 (.charx 권장 / .risum), 새 봇으로 저장 is not offered, and 반영 offers "RisuAI 쪽 다시 읽기 (병합)".
  The ＋ picker is multi-select, marks modules RisuAI turns on for this bot/chat (연결됨, re-read live) or globally
  (전역), selects all linked ones in one click, and imports a file. The chosen set is saved per owner and reopened
  (read from RisuAI and merged) when that bot / persona / module mode is entered again; a module deleted in RisuAI
  drops out. Modules with pending work are in the title-row 반영 (scope `module`) and in the leave guard; their AI
  proposals are in the title-row 승인 (`/actions?modules=`). Uploads and the files tab follow the module's folder.
- **Agent / MCP:** `/chat` and the MCP bridge context carry `target` (the module the card tabs show) and `modules`
  (the open ones). The turn's `char_key` is the target, so the card tools edit it; `bot_key` keeps the bot. The
  screen line says which module and what its fields mean; `list_modules` lists them, `focus_target("bot" | module)`
  moves the card tools inside a turn (over MCP it lasts until the panel's own target changes). Greetings and clone
  proposals are refused on a module; an emotion image staged for a module becomes an additional asset. A decided
  host action carries its `charKey`, so `host_card_writeback` of a module writes that module and `host_open_tab`
  opens its tab. A module proposal is approvable from the bot's chat.
- **Also fixed:** `charx.working_character` put typed rows on the card as their row text, so an exported charx had
  `lowLevelAccess: true` whenever the row said "0" (bots too). Decoded now (bools and loreSettings).
- Verified: tests/test_modules.py (new, in the gate: sync/merge/reset, scalars, patch, combos, risum round trip and a
  real RisuAI .risum, charx/risum export read back, agent target/focus/refusals, approvals), tests/plugin_smoke.mjs
  (module mode, module tabs, 반영 into db.modules, ＋ with 연결됨, the bot reopening its modules), the browser
  harness (stub modules: picker, persona combo, ✕, export .risum → import), gate ALL GREEN.

## unreleased (2026-10-06): §1-94 GitHub #6, dashboard cards, 승인 before its card, one folder per bot name, uploads into the project

- **GitHub #6 — the launcher died on a weekday date:** with a Windows date format that shows the weekday
  (`2026-10-05 (월)`), `%DATE%` inside start.bat's `if ( … )` block closed the block early and cmd quit. The
  echo now quotes `"%DATE% %TIME%"`, and the two `set SERVER=…` lines in a block are `set "SERVER=…"` so an
  install path under `Program Files (x86)` cannot do the same. Reproduced with a stand-in `DATE`: the old line
  fails, the new one passes.
- **GitHub #5** was fixed in §1-93 (asset-key stamp on the cached picture) and ships here.
- **Dashboard mode cards:** a card is a `<button>`, and buttons are `white-space: nowrap`, so a long description
  (the bot card's, or a disabled reason) ran out of the card. The card wraps now (`white-space: normal`,
  `overflow-wrap: anywhere`); the bot name line keeps its ellipsis, a disabled reason wraps.
- **The title-row 승인 lit up before the AI's card was there:** the backend queues a proposal the moment a
  propose_*/stage_* tool runs, and the title row re-counts on any state change (300ms) or every 8s, but the agent
  panel drew the card only at `done`, after two more round trips. The panel now redraws the queues on the
  `toolResult` of a proposing tool (propose_*, stage_*, studio_generate), mid-turn, and reads staged edits and
  actions alongside the change summaries instead of after them.
- **One folder per bot name (no more `이름~2`):** bots.json pinned each bot key to its own folder and a second bot
  of the same name got `이름~2`, splitting notes, asset rules and studio work. A creator often keeps several bots
  under one name, so bots whose names are (almost) the same now share one folder: `workspace.name_stem` folds
  width and case, drops copy/version tails (`(사본)`, `copy`, `~2`, `(2)`, `v2`, `ver 1.3`) and ignores spacing
  and symbols. A new bot whose stem matches a pinned folder is pinned to it. An existing `이름~N` (not one the
  user renamed to) is merged into its namesake the next time it is used: files move one by one, notes, asset
  rules, review sidecars and skills' learned_project follow (the rename machinery, now `_relocate(merge=True)`),
  and `folder-renames.json` records it so `project_alias` resolves the old name in PNG bindings. A file, notes or
  rules on both sides refuse the merge (nothing is overwritten); the `~N` stays and is not retried until restart.
  Renaming a shared folder moves every bot pinned to it; bots sharing the folder are not "another bot" for the
  name check.
- **Uploads landed at the top of the space; persona editing opened the bot's folder:**
  - an AI-chat attachment (and the assets tab's portrait swap, which still asked for the long-gone `uploads/`
    area and was refused) sent no folder, so the backend put it in `projects/`. `uploadFile` without a folder
    now sends `bot`, and `/files/upload` uses `projects/<봇>`; in persona mode the persona's folder is used.
  - the files tab focused the bot's folder only if it already existed, so a bot that had never written anything
    stayed on `projects/` and every drop/paste/upload went there. `/files?bot=` now creates the bot's project
    folder; under "이 봇만" an upload with `projects/` itself selected goes to the project being edited.
  - in persona mode the tab follows the persona: its folder (`projects/페르소나/<이름>`) is kept by the "이 봇만"
    filter (it was filtered out, so 파일 탭에서 열기 fell back to the bot), the tree re-focuses on it when persona
    editing starts or the persona changes, and a requested folder that is not listed selects its nearest parent
    instead of being dropped.
- Verified: tests/test_project_folder.py (stem rules, sharing, rename of a shared folder, `~2` merge with files
  and notes, a clash keeps `~2` untouched, upload default per bot), tests/test_files.py updated (same name
  shares), plugin tsc/build/smoke, the gate.

## unreleased (2026-10-04): §1-93 personas: the selected one saves as a copy, RisuAI-side changes, GitHub #5

- **Stale "selected":** which persona RisuAI has selected was read only when the persona list was first loaded
  (or on 다시 읽기), so after switching persona in RisuAI and coming back, the panel (and the AI tools, which read
  the backend's synced flag) still called the old one selected. Every panel open (shell `bootstrap`) now re-reads
  the persona list once it has been loaded. 반영 itself always checked RisuAI live.
- **반영 of the selected persona = a new persona (사본):** RisuAI keeps a live copy of the selected persona that
  plugins cannot write (persona.ts), so instead of refusing, 반영 appends the working copy as a new persona —
  the edited name, or `<name> (사본)` when not renamed; the original's picture, note and large-portrait setting
  come along unless a new picture was set. The original's working copy is reset to RisuAI's (auto snapshot
  "버리기 직전" keeps the edit), the list is re-read and the copy opens. The bar button reads "사본으로 반영".
  `propose_persona_writeback` no longer refuses; it proposes the copy, and the plugin decides at approval time
  from RisuAI's live selection. `writePersona` still refuses the selected one as a guard.
- **RisuAI changed a persona that has unapplied edits here:** sync used to move the baseline silently, so 반영
  overwrote RisuAI's change with no word. Now the row is flagged `risuChanged` (kept in base_json, no schema
  change; cleared by 반영 and 변경 취소), RisuAI's version is saved as an auto snapshot "RisuAI 쪽 변경 (반영 전에
  받아 둠)", and the panel (notice + list badge), list_personas/read_persona and the 반영 proposal say 반영 will
  overwrite it. A clean working copy still follows RisuAI as before.
- **GitHub #5:** after 반영 of a new picture the centre picture showed the old one: the cached copy keeps its
  name (`RisuAI 프로필.png`), so the blob cache (keyed by path) returned the old object URL. The picture is now
  stamped with RisuAI's asset key (`workspaceImage(..., { stamp: iconKey })`), which changes with the picture —
  also when it changes on RisuAI's side or another device.

## unreleased (2026-10-04): §1-92 the Docker image is an official release artifact (GHCR)

- **What:** every published GitHub release now also ships `ghcr.io/nilsonwhang3-spec/risu-hina` for linux/amd64
  and linux/arm64, tagged `X.Y.Z`, `X.Y` and (full releases) `latest`.
  `.github/workflows/release-image.yml`:
  - builds each architecture on its native runner, runs tests/test_docker.py on that image, and only then pushes
    by digest; the publish job joins the digests into one manifest list;
  - refuses a tag that differs from `config.VERSION`; `workflow_dispatch` rebuilds an existing tag (a failed
    run, a refreshed base image).
- **compose.yaml** now pulls the image (`${RISUHINA_IMAGE:-…:latest}`). `latest` because the plugin updates
  itself to the latest release: a `0.15` pin would leave the backend behind at the next minor and trip the
  gate. Pinning goes through `.env`. Building from source is `compose.build.yaml` (`build: .`,
  `pull_policy: build`).
- **Update wording:** the in-app check's Docker `reason` and the panel's "백엔드 업데이트 필요" hint name
  `docker compose pull && docker compose up -d`.
- **Docs:** docs/17-docker.md is rewritten (image first: tags, pinning, update, backup and rollback with the
  newer-DB guard, source build as an option, and the release/rebuild workflow for maintainers); the README's
  install section offers the two ways.
- **Release procedure:** after `gh release create`, watch the "Release image" run (about 10 min). The GHCR
  package must be public (set once in the package settings; a new package starts private).

## 0.15.34 (2026-10-04): GitHub #3, §1-91, Docker (PR #4) released

The 반영 lock now goes up before the save-clock read (GitHub #3); the panel says when the backend is an older
patch than the plugin, and a backend refuses a database written by a newer one (§1-91); Docker Compose for
AMD64/ARM64 from an outside contributor (PR #4), with the in-app update check kept alive in Docker.

## unreleased (2026-10-04): §1-91 versions out of step: the backend behind the plugin, a database from a newer backend

- **Context:** reviewing PR #4 (Docker Compose, AMD64/ARM64). The plugin updates itself from `master` the moment a
  release lands; a backend waits for its owner - longest in Docker, where the image owns the code. Two gaps
  were not Docker's alone, so they are fixed here for every install.
- **Backend behind the plugin (patch level):** the version gate lets the same major.minor through, but a patch
  can add routes the plugin then calls (0.15.33's personas on 0.15.32). `transport.backendBehind` names it; the
  title row shows "백엔드 업데이트 필요" with the way to update: the in-app updater (⚙ → 정보 · 로그), or for a
  Docker install, rebuild/pull the image and recreate the container. `/health` now says `installKind`
  (`docker` when `RISUHINA_DISABLE_SELF_UPDATE` is set, else `standard`).
- **A database from a newer backend:** an older backend over newer data (a rolled-back image, an old release
  unpacked over new data) used to run its migrations and stamp its lower schema number into `meta`, so the
  next upgrade would replay one-time migrations. `db.connect` now refuses (`SchemaTooNew`): the server stays up
  only to say why - `/health` answers `ok: false` + the reason (the panel shows it as the connection error),
  every other route is 503 - and the database is left as it was.
- Verified: tests/test_schema_guard.py (refused, 503 elsewhere, schema number untouched; installKind standard /
  docker), tests/version_hints.mjs (backendBehind wording per install kind, the gate unchanged). Both in the gate.
- **PR #4 (Docker Compose for AMD64/ARM64, by an outside contributor) merged** (rebase; aarch64 lock hashes
  checked against PyPI; native AMD64/ARM64 CI green). Follow-up on master instead of a second review round:
  `updater.check()` still looks up the release in Docker (`image_managed()`), reports `newer`/`latest`, and
  only refuses the install (`installable: false`, the tag and the rebuild command as `reason`; the existing
  update card already shows it); `/health.installKind` uses the same function; tests/test_updater.py asserts
  that and keeps the two Linux locks' `package==version` sets equal (in the gate and the Docker CI);
  tests/test_docker.py follows the new contract; the Docker guide moved to docs/17-docker.md (07 was taken).

## 0.15.33 (2026-10-04): §1-88 ~ §1-90 released

Everything below down to 0.15.32 ships in this version: style folders and folding prompts in the studio (§1-88),
the three-mode first screen with persona editing, the project folder rename and the no-blink open (§1-89, two
rounds: personas as a working copy with snapshots, 반영, AI tools and new personas), and the studio's one-read
left panel with explicit style saves (§1-90). Schema 15 (persona tables). The §1-89/§1-90 backends ran on
the test server staging before release; the plugin was checked with a re-imported bundle (round 1) and in the browser
harness at 390px (round 2).

## unreleased (2026-10-04): §1-90 studio left panel: one read, explicit save, folded prompts

- **Field report:** entering the studio left the left panel empty for a long while (even on LAN) and then filled
  it piece by piece; the style's saved parts should sit together (긍정·부정·요청 설정), then the unsaved temporary
  prompts, then the character/fragment pickers; prompts must save explicitly; style prompts folded by default.
- **Cause of the wait:** not the backend (each list 10-75ms warm) but round trips through the relay: entry waited
  on four `/studio/list` + the OUTPUT listing before drawing, then the style editor fired a dependent
  `/files/read` - two visible steps, 9 requests before the style text. **Fix:** `GET /studio/library` answers all
  four lists plus the active style's text in one read (404 → old per-area reads); library, OUTPUT and pins load in
  parallel; a skeleton paints at once; data is kept across visits (and in localStorage per backend), re-reads
  patch only what changed, `/studio/plan` only when cards changed. Measured with 150/400ms simulated latency:
  first paint 247/490ms → 9/12ms, style text 426/914ms in two steps → 244/492ms in one.
- **Order and save:** style picker → one framed block (긍정 · 부정 · ⚙ 요청 설정 + 미저장 badge · 되돌리기 · 저장,
  Ctrl+S) → 임시 프롬프트 (저장 안 됨) → 캐릭터 · 조각. The 800ms prompt autosave and the 요청 설정 autosave are
  gone; switching style with unsaved edits asks (저장하고 계속 / 버리고 계속 / 취소); a run with unsaved prompt
  edits asks (the backend reads the saved file); leaving the tab warns.
- **Folded by default:** `hina.studioPromptOpen.pos/neg` default folded; only an explicit unfold is remembered.
- Verified: plugin_smoke (skeleton, one library read, order, folded, no write before 저장, guards), test_studio
  (`test_library_one_read`), test_studio_improvements.

## unreleased (2026-10-04): §1-89 round 2 - personas like the bot (working copy, snapshots, 반영, AI), new personas

- **Field report after staging:** the persona screen had no AI pane; 폴더 이름 바꾸기 "failed" at 20s; 선택 came
  back to the unfolded persona list (no way to the dashboard); the AI must change persona pictures, search and
  browse other personas and edit the persona open in the panel; personas need snapshots/반영 like bot and chat;
  a NEW persona must be creatable ("이 봇에 어울리는 페르소나 3개" → pick → create → studio picture → Pillow crop →
  set → 반영); the staged studio failed with a uc_preset error.
- **Working copy (personas.py, schema 15):** `personas` / `persona_checkpoints` tables. The plugin syncs RisuAI's
  list (`/persona/sync`) and caches each RisuAI picture as `<folder>/RisuAI 프로필.<ext>` (the AI views it);
  edits (`/persona/edit`, typed with a 700ms pause), snapshots (manual + auto "복원 직전"/"버리기 직전"/"반영 직전"),
  `/persona/commit` after a verified write. New personas are `new:<hex>` rows; 반영 appends them to RisuAI's list
  (persona.ts createPersona) and the row is re-keyed to the RisuAI id. A picture from outside the persona folder
  is copied in as `프로필 <n>.<ext>`.
- **Title-row 반영 / leave guard** list dirty personas next to the card and chats (`/persona/dirty`), 반영 and
  변경 취소 per persona; approvals of `persona_*` proposals refresh the list; `host_persona_writeback` is carried
  out by the plugin. RisuAI's selected persona can be edited; its 반영 is refused (its live copy is not writable).
- **AI:** list_personas / read_persona / list_persona_snapshots / propose_persona_edit|create|snapshot|restore|
  writeback (agent and MCP); the open persona rides `/chat` and the MCP bridge context as `persona`. Picture
  guidance: square PNG (512 recommended) cropped from the studio's 832x1216 with run_python + Pillow.
- **Persona tab** is a three-pane like the others: persona list (＋ 새 페르소나) · editor · AI pane; a bar with
  반영 · 스냅샷 · 버전 · 변경 취소. Checked at 390px in tools/harness (which now has stub personas).
- **선택 / ‹ 뒤로** always lands on the folded dashboard (foldLanding).
- **Folder rename 29s → paths only:** the rename read, hashed and parsed every moved PNG to rewrite embedded
  asset bindings. Saved assignments now move by path with their digest, and embedded bindings naming a renamed
  project are translated when read (`workspace.project_alias` over `.hina/folder-renames.json`). The panel waits
  up to 180s and, if the answer is lost, reads the folder back instead of reporting a failure.
- **Staging lesson:** the test server's backend was still 0.15.31 (its /update/apply had been held), and the first
  staging copied only files changed since 0.15.32 - the new studio.py called the old nai.py (uc_preset_index).
  Stage everything changed since the version the target actually runs (`/health` version), not since the last tag.

## unreleased (2026-10-04): §1-89 three-mode first screen · persona editing · project folder rename · no-blink open · title-row 반영 in step

- **Field report (7 items):** a landing that separates 봇 / 챗 / 페르소나 편집; 봇 unfolds current-or-snapshot,
  챗 unfolds the chat list, 페르소나 unfolds the personas; personas get `projects/페르소나/<이름>` projects; "can I
  rename the `c…` folder of a blank bot, and could Hina offer the bot's name once it has one"; the open blinks
  through 봇 → 업로드 → 에셋 → 스냅샷; the title-row 반영 lagged far behind the bot bar's.
- **First screen (tab-chats.ts rewritten):** three mode cards, one unfolds at a time (remembered across 뒤로).
  봇: 현재 작업본 row first, then saved snapshots, then the automatic ones folded. The mode chip is hidden on the
  first screen (no mode chosen yet).
- **No blink:** the screen re-rendered on every emit, rebuilt its scroller (jump to top), refetched snapshots and
  the dirty summary (lists vanished and came back) and closed every folder. Now the `.pad` scroller is kept, the
  fetched lists are cached per bot+epoch and drawn synchronously (a refetch keeps showing the previous value), a
  first load holds its place with a spinner row, and open folders are remembered. While the FIRST open of a bot
  is still uploading, the cards are shut and the steps (연결 · 봇 읽기 · 작업본 올리기) tick in place; a re-open
  of a bot already on the backend shows only a slim spinner line. Assets keep syncing in the background.
- **Personas (persona.ts, tab-persona.ts):** `personas` / `selectedPersona` are on RisuAI's plugin DB allow-list;
  `username / userIcon / personaPrompt` (the selected persona's live copy) are not - a write there lands in
  pluginCustomStorage. So the SELECTED persona is refused (in the list and again at write time): an edit would
  show nowhere and be overwritten from the stale live copy on the next switch. Others: name, description,
  picture (upload, or pick from the persona's project folder; saved with `saveAsset`), 반영 = setDatabase +
  read-back. Unsent edits stay as a draft, marked 미반영 on the first screen. The 'db' permission dialog draws
  under the panel: the read gets 900ms, then the panel steps aside for it. The agent is told the screen
  (`mode=persona`); it has no persona-writing tool.
- **Project folder rename (backend):** the folder is pinned in `.hina/bots.json`, and notes, asset rules, studio
  output/sidecars and learned skills are keyed by its name - a files-tab rename broke all of that and the pin
  regrew an empty old folder. `workspace.rename_bot_folder` moves projects/ hina/ studio/output and re-keys the
  rest (`GET /workspace/folder`, `POST /workspace/folder/rename`); `/files/move` of a pinned `projects/<x>` to
  `projects/<y>` goes through it, other moves of pinned roots are refused. `페르소나` is reserved. The panel offers
  the rename (sticky notice) when the folder is key-named and the bot has a name - after an open and whenever
  the re-read workspace carries a new name (a card 반영); "그대로 두기" is remembered per bot+name.
- **Title-row 반영 in step (commitbar.ts):** the asset sync's 400ms progress emits kept restarting the 700ms
  debounce, and each 8s poll threw away the previous answer (a backend slower than 8s painted nothing). Progress
  ticks are ignored, one request at a time and every answer painted, and the card/open-chat counts are painted
  at once from `botChanges` / `changes` - the numbers the bars show.
- Verified: plugin_smoke (landing, scroller kept, folder survives a re-render, persona list/lock/write/refusal,
  title-row count drops with the chat bar; the 2.2s counters check now holds the 8s poll off - it lined up with
  the window after the new tests shifted timing), tests/test_project_folder.py (new, in the gate).

## unreleased (2026-10-03): §1-88 style folders · each style prompt folds

- **Field report:** "에셋스튜디오 스타일 프리셋도 폴더 만들어줘 / 왼쪽 패널에서 프롬프트 접을 수 있게".
- **Style folders:** the backend already listed every area recursively with a `folder` per item, and active
  styles / name lookup already worked in subfolders - only the picker was flat. `openListPicker` takes an
  opt-in `folders` (list / create / move / createIn): top-level rows first, then one foldable section per
  folder with ＋ (new style there), 이동 on each row, ＋ 폴더 under the list. The other pickers are unchanged.
  The current-style row shows the folder as a badge.
- **Prompt folds:** the single faint "프롬프트 수정" fold is gone; 긍정 and 부정 each fold with a −/+ header
  like the temporary prompts, keep their first line as a preview when folded, and remember their state
  (`hina.studioPromptOpen.pos/neg`, seeded from the old `hina.studioStyleOpen`).
- Verified: plugin_smoke (grouping order, 이동, ＋ 폴더, one prompt folds alone and unfolds). Two gate runs
  each had one unrelated timing failure (a 2.2s request window; a 120s MCP wait) that passed in the other run
  and alone - the machine was slow that day.

## 0.15.32 (2026-10-03): §1-83 ~ §1-87 released

Everything below down to 0.15.31 ships in this version: `import risuhina` on the Windows install (§1-83, GitHub
#2), an approved chat 반영 becomes the baseline (§1-84, #1), studio 검수 and 자세히 보기 at PC quality (§1-85), a
picked fragment shows its text (§1-86) and the UC preset defaulting to None with its numbers documented
(§1-87). §1-83 ~ §1-86 ran on the test server staging before release; §1-87 did not (a batch was running).

## unreleased (2026-10-03): §1-87 UC preset: default None, names accepted, the numbers documented

- **Field report:** the agent tried to drop `nsfw` from the negative and concluded "the studio core assembles
  the Heavy block itself; no spec field can remove it", then worked around it with `2::nsfw::` in the prompt.
- **What actually happened (job rows on the test server):** it sent `ucPreset: "None"` and `"none"` (forwarded to
  NovelAI as strings -> HTTP 500) and `3` (Human Focus, which *is* Heavy plus more). It never sent `2`, which
  removes the block - the tool text listed `ucPreset` without saying what the numbers mean. The style in use
  carried no ucPreset; the Heavy came from the default (0) filling the unset key. Explicit values were never
  overridden.
- **Fix:** the default is 2 (None) in the backend and the panel; a panel card saved under the old default
  migrates once (0 -> 2, flag `ucDefault2`), and 4 (the web client's None) shows as 없음. `nai.uc_preset_index`
  accepts the names (none/heavy/light/human focus/없음) and refuses anything else - in `normalize_spec`,
  before a job exists, and in `build_parameters`. The tool text spells out 0/1/2/3 and that Heavy, Light and
  Human Focus all contain `nsfw`.
- Verified: test_studio (default None, names -> numbers, unknown refused in build and in normalize_spec),
  plugin_smoke (the panel sends 2).

## unreleased (2026-10-03): §1-86 a picked fragment shows its text

- **Field report:** "조각 프롬프트에서 프롬프트를 골라도 오른쪽에 조각 프롬 내용이 안 보인다".
- **Cause:** the card editor (fragments, style cards) decorates its body with the NAI hilite first and fills it
  after `readFile` resolves, by assigning `.value`. A hilite'd textarea draws transparent text under a mirror,
  and the mirror re-rendered only on input and resize events - an assignment fires neither, so the fetched
  text was there but invisible. Other editors fill before decorating, which is why only these showed it.
- **Fix:** attachHilite hooks the textarea's own `value` setter, so every assignment re-renders the mirror.
- Verified: tests/hilite_value.mjs (in the gate) assigns a value after decorating and reads the mirror; it fails
  on the previous hilite.

## unreleased (2026-10-03): §1-85 asset studio 검수 and 자세히 보기 at PC quality

- **Field report:** "에셋 검수 및 자세히보기 모달에서 이미지 해상도가 너무 떨어진다 - PC에서 봤을 때도 괜찮게".
- **Cause (measured on a real 832x1216 studio picture from the test server):** the size was not the problem - the
  검수 cell already asked for >=768px. The WebP thumbnail was encoded at quality 82, which smears line art
  (hair strands, lashes, collar edges) even at the picture's own size. q95 is indistinguishable from the PNG
  at ~130KB (the PNG is ~1.2MB). The 자세히 보기 modal showed the original but capped at 72vh, ~700px on a
  1080p screen.
- **Fix:** thumbnails of 720px and up encode at quality 95 (grid thumbs stay q82); the cache key carries "q2"
  so old q82 files are not served. On a desktop 검수 asks for at least 1024px, so 832px pictures come back at
  their own size. The modal grows to 94vw/94vh and the picture fills its height.

## unreleased (2026-10-03): §1-84 an approved chat 반영 becomes the baseline (issue #1)

- **Field report (GitHub #1):** MCP `stage_delete` 7 turns -> `approve_staged` -> approved `propose_writeback`
  said "턴 45건을 RisuAI에 반영하고 저장을 확인했습니다", yet the chat still counted 7 pending; a second 반영 was
  refused as "RisuAI 쪽에서 챗이 바뀌었습니다", and leaving the panel forced 반영사항 버림 (RisuAI already had the
  deletes, so nothing was lost - but the user could not tell).
- **Cause:** the chat write leaves the commit to its caller. The bar's 반영 and the leave guard commit after a
  verified write; `decideAction` (the approval queue - MCP, the title-row 승인, the agent pane) did not. The
  baseline stayed at the old 52 turns, so the diff stayed and `beforeTurns` no longer matched the live chat.
  Card write-back commits inside `cardWriteBack`, which is why only the chat path had it.
- **Fix:** `decideAction` commits after a verified host_writeback that shipped anything (turns, lorebook or
  memory); a lorebook/memory-only write no longer reads "반영할 변경이 없었습니다" either.
- Verified: host_save_and_listing.mjs asserts one commit per landed write and none on noop/unverified; it
  fails on the previous decideAction.

## unreleased (2026-09-30): §1-83 `import risuhina` on the Windows install

- **Field reports:** agent reports said "risuhina/realooc import가 모두 실패" (Parma Knights lorebook audit,
  twice) and fell back to reading entries one tool call at a time.
- **Cause (measured on the test server):** the Windows bundle's embeddable Python has `python311._pth`, which runs
  it isolated - `sys.flags.isolated=1, ignore_environment=1, safe_path=True`. run_python handed the helper's
  folder over only as `PYTHONPATH`, so the import failed on every Windows install and worked from a checkout
  (`.venv`) - hence "sometimes". `realooc` is the pre-§1-71 alias the agent tried next; it lives in the same
  folder and failed the same way. The alias stays removed.
- **Fix:** the bootstrap puts `hina/<bot>/scripts` (and any PYTHONPATH entries) on `sys.path` itself, sets
  `sys.dont_write_bytecode`, and reconfigures stdout/stderr to UTF-8 when they are not - the three things the
  ignored environment was meant to do.
- Verified: test_sandbox runs a script under `-I` (the same mode on any interpreter): the helper imports and
  Korean output survives; the check fails on the previous bootstrap.

## 0.15.31 (2026-09-30): §1-76 ~ §1-82 released

Everything below that was marked "unreleased" ships in this version: title-row 승인 / 반영 from anywhere
(§1-76), a style carries its generation settings (§1-77), studio saves stop reloading everything (§1-78), an
MCP batch waits in the approval queue (§1-79), RisuAI's own server save is watched and partial edits of one
field all land (§1-80), Vertex tokens renew on a cached agent (§1-81), and the ChatGPT plan through the
official Sign in with ChatGPT (§1-82; a real sign-in was checked on the test server staging before release).

## unreleased (2026-09-30): §1-82 the ChatGPT plan through the official Sign in with ChatGPT

- **Why:** OpenAI now documents ChatGPT plan usage for open-source, locally hosted apps
  (developers.openai.com/siwc/token-sharing-open-source; help article 20001410). The old login copied
  Codex CLI's private flow (its client id, chatgpt.com/backend-api/codex, `chatgpt-account-id`), which the
  card warned was not explicitly allowed. That warning and the 챗챈 line are gone. In their place, at the
  user's request: "Sign in with ChatGPT는 로깅 및 학습에 관한 공개된 정책이 없습니다. 자신의 책임 하에 사용해
  주세요." (the SIWC developer docs state none; checked 2026-09-30).
- **What changed (codexauth.py rewritten; provider id stays `codex` so presets keep working):** authorize at
  `auth.openai.com/api/accounts/authorize` with `client_id=dynamic_agent_client` + `agent_name_hint=Risu Hina`
  on first sign-in, the issued `oaiapp_…` client id (+ `id_token_hint`/`login_hint`) after; a stable
  `ext_agent_host_id` (urn:uuid, data/codex-host.json); `nonce`; scopes `openid profile email offline_access
  resource.invoke chatgpt.tokens.use.direct` with `resource=https://api.openai.com/v1`; redirect on
  `127.0.0.1` (1455, or any free port - only the port may vary). The callback's issued client id is required
  for a new registration (so the paste fallback wants the whole address, not the bare code) and must match on
  reauth. The ID token is verified: RS256 against OpenAI's JWKS (with `rsa`, already shipped via google-auth),
  issuer, audience, expiry, nonce, and the same `sub` on reauth. Plan usage counts only when the granted
  scopes carry `chatgpt.tokens.use.direct`; otherwise the card offers "요금제 사용 허용" (prompt=consent).
- Inference goes to the public `https://api.openai.com/v1/responses` with the OAuth token as the bearer
  (a callable key, fresh per request), stream on / store off, and the refused fields dropped (temperature,
  max_output_tokens, top_p, metadata, user, previous_response_id, service tier, ...); `system` input items go
  as `developer`. Models come from `GET /v1/models` (`visibility: list`). Refresh: form-encoded, issued client
  id + resource, no scope, rotating refresh token saved together; the documented dead-token codes clear the
  tokens but keep the registration, network/5xx keep everything. Sign-out revokes the refresh token at the
  discovery document's revocation endpoint and keeps the registration and host id. Several accounts can be
  registered (다른 계정 추가 / 이 계정으로 로그인). Errors `subscription_sharing_*` / `chatpass_v2_*` are
  explained in the panel (usage limit links to chatgpt.com/settings/usage); a 401 on this path no longer says
  "API Key 를 확인".
- UI per the SIWC UI guidelines: "Continue with ChatGPT", a one-time "ChatGPT 요금제를 사용 중입니다" notice,
  "사용량 관리" links, and "ChatGPT 요금제 사용 중" by the composer (`/health.chatgptPlan`).
- **Existing logins:** a Codex CLI record reads as `legacy` - one new sign-in is needed.
- **Unverified against the live service** (no account here): the whole flow runs against faked endpoints with
  really signed tokens (tests/test_codexauth.py, in the gate). One guess is hedged: the preview-limitations page
  says to group function tools in namespaces; plain top-level tools are sent first, and a refusal naming that
  switches the process to one `risu_hina` namespace.

## unreleased (2026-09-30): §1-81 Vertex tokens renew on a cached agent

- **Field report:** "모델 API 인증에 실패했습니다" about an hour into a Vertex session, cured by switching the
  model or reasoning level. The token was exchanged once when the agent was built and the agent is cached until
  its preset changes. `keys.client_key` now hands the OpenAI client a callable that asks `vertexauth` per
  request (cached, renewed 5 minutes before expiry). test_vertexauth reproduces the stale bearer on the old code.

## unreleased (2026-09-27): §1-80 did RisuAI keep it? · partial edits of one field

- **Incident (user, reconstructed from both servers' logs):** MCP work from 18:21 to 20:14 (assets, Regex,
  background HTML, global note, first message) vanished after a RisuAI reload, with 241 conflicts. Cause: at
  16:46 the RisuAI (NodeOnly) tab's save to its server failed with a Cloudflare 524 while the test server was
  thrashing (my 6.8 GB data backup was running at the same time); the full-write fallback failed too, and the
  tab then saved NOTHING to its server for 3.5 hours, with only a console error. Every Risu Hina write-back in
  that window "verified" - by reading the tab's memory. The 20:15 reload fetched the server's old database.
  Recovered from Hina's working copy (conflicts kept as "mine", written back 20:31; RisuAI's server save
  confirmed 20:32). Diagnosis: RisuAI `save/logs.db` (524, `setItem failed`) and `save/risuai.db` kv
  `database/database.bin` updated_at.
- **Built:** `risupersist.py` reads that stamp read-only through the same `pocketrisu.savePath` the asset fast
  path uses (`GET /risu/saved`). `write_card_to_risu` and MCP-relayed host approvals wait up to 45 s for a save
  newer than the moment the plugin took the job up and append "RisuAI 서버 저장 확인됨" or a warning not to
  reload. The panel's two write-back wrappers take the server clock before writing and watch afterwards
  (`persistwatch.ts`): a minute without a save pins a red banner (do not reload / close; nudge RisuAI to save or
  export first), cleared with a green note when the save lands. Silent on setups where it cannot tell.
- **Field bug 2:** four partial edits of the first message approved together left only the last - each
  `card_edit` carried a body precomputed from the original. `propose_card_replace` / `propose_memory_replace`
  now also carry the edit, and approval re-applies it to the CURRENT text (`actions._rebased_body`); a full
  rewrite carries its base and is refused if the text changed since, instead of undoing the other edit.
  Lorebook replaces already did this (`contentReplace`); scripts refuse stale edits by hash. Old pending
  proposals keep the old behaviour.
- Verified: test_risupersist (new, in the gate); test_mcp (the fake save folder: tool result says confirmed;
  two partial edits both land; a stale full rewrite is refused) - the partial-edit check fails on the old code.

## unreleased (2026-09-27): §1-79 an MCP batch is approved from the queue

- **Report (user):** a batch started over MCP showed no approval prompt, and could not be approved over MCP.
- **Cause:** `studio_generate` confirms 2+ image batches with a permit (`agent._permitted`), and the permit
  prompt is drawn only in the panel's own agent conversation - the hidden `__mcp__` session has none. The tool
  blocked until the permit timed out, and the MCP client cannot call another tool while one blocks.
- **Now:** for an `__mcp__` session a 2+ image batch becomes a proposal, kind `studio_batch`, and the tool
  returns at once with its id and per-batch lines (model, styles, characters, size, cost). It shows in the
  title-row 승인 (badge 생성, with the lines) and `approve_proposals` takes it. The EXACT expansion that was
  shown is held in `batchreview.hold` (memory, 24 h); the executor starts it via `studiojob.start(planned_
  items=)` and never replans - a restarted backend makes the approval fail with a sentence, not re-plan. No
  NovelAI key fails the approval with a sentence too. The in-panel agent keeps its permit flow.
- Verified: test_mcp `test_mcp_batch_needs_approval` (returns at once, queued with lines, MCP approval reaches
  the executor); test_batch_review `test_held_mcp_batch_runs_the_plan_that_was_shown` (no replan, once).

## unreleased (2026-09-27): §1-78 studio saves stop reloading everything

- **Report (user):** editing and saving a style prompt or a character prompt re-rendered the DOM often and
  stuttered, the save took very long to show, and sometimes a list vanished and did not come back.
- **Measured on the test server (281 character cards):** `/studio/list?area=characters` 0.84 s, `/files?prefix=
  studio/output` 0.6 s, `/studio/plan` (the unresolved-reference check after every save) 0.66 s. A character
  save did: rename check, two uploads, the whole list re-read, **the open editor rebuilt** (re-reading
  prompt.md, preset.json and stat-ing its reference images), a plan, and a panel-wide emit that set off the
  title-row counters' three requests (§1-76).
- **Backend:** the listing's time was path resolution, not reading - `files._root` realpath'd the space root
  on every `_resolve` (844 calls) and each card file was resolved again. `_root` is cached (keyed by the
  unresolved path); the listing walk passes each card folder to `read_character(at=)`, which reads its two
  files directly (symlinked folders/files skipped). 0.56-0.89 s → ~0.2 s, output identical (sha256 of the
  listing JSON, real data).
- **Panel:** a card save no longer emits (`state.touchFilesQuiet`; the files tab still re-reads when shown;
  new batch outputs still emit for their badge). `refreshArea(area, { keepEditor })` refreshes the list data
  and redraws everything except the editor that just saved (unless the card was renamed and moved). A full
  refresh whose area read fails keeps that area's previous list instead of replacing it with `[]` - the
  "list flew away" symptom.
- Verified: plugin smoke (the editor element survives a save; one `/studio/list`; no `/workspace/dirty` or
  `/actions`) - both key checks fail on the previous code; test_studio / test_files / studio_improvements.

## unreleased (2026-09-27): §1-77 a style carries its generation settings

- **Ask (user):** saving a style prompt should be able to save the generation settings too (model, steps,
  sampler ...). **Checked first: it could not.** A style file held name / description / enabled / order and
  the two prompts; the generation card lived only in the browser's localStorage (`hina.studioGen`), per
  device, unconnected to any style, and invisible to the agent's runs.
- **Format:** the style's front matter takes the job spec's own names - `model`, `steps`, `scale`,
  `cfg_rescale`, `sampler`, `noise_schedule`, `width`, `height`, `qualityToggle`, `ucPreset`, and the two
  web-client sampler flags `deliberate_euler_ancestral_bug` / `prefer_brownian` (no card control; V5 presets differ on
  them - added after the MCP session asked, `919d26f`) - readable and
  editable by hand or by the agent (the studio_plan docstring says so).
- **Backend:** `studio.style_gen` parses them (typed) into `read_style()["gen"]`; `studio.apply_style_gen`
  fills whatever a spec leaves unsaid from its active styles (explicit value always wins; the first style in
  the list wins a key both set; `styleGen` records the source of each filled value). Called by
  `studiojob.start`, `POST /studio/plan` (so the estimate prices what will run) and the agent's
  `studio_plan`, whose result now shows the resolved model/params and `fromStyle`.
- **Panel:** the style editor gets a 제작 설정 row - what the style carries, `현재 제작 설정 저장` (the
  card's values into the front matter; the prompts keep autosaving, the settings are saved on purpose),
  `불러오기` (re-reads the file, so an agent/hand edit applies) and `지우기`. Picking a style that carries
  settings puts them on the generation card with a notice.
- **Revised same day (user):** the manual 요청 설정 overrode the style (the panel sends them explicitly; the
  backend only fills gaps), and the separate 제작 설정 row under the prompts was one place too many. Now a
  style and 요청 설정 are one thing, like the prompt: picking or opening a style loads its settings into
  요청 설정, and an edit there is written back into the active style (debounced; `styleSync` in store.ts,
  registered by left-prompt.ts). The dialog names the style it saves into; seed / folder / asset stay per run.
  The row and its buttons are gone. The two sampler flags are ordinary settings now, tri-state in the
  dialog (기본 = not sent, 켬, 끔). And `batchreview.prepare` applies the style before the defaults
  (`c9dc4b3`): AI/MCP batches had run the defaults - field evidence, a V5 style job on 4-5-full / 28 steps.
- Verified: test_studio `test_style_carries_generation_settings` (types, fill, precedence, source);
  plugin smoke (save writes the keys without losing prompt/name; 불러오기 applies a hand edit; picking a
  second style applies its settings; the later full-parameter check still sees the defaults).

## unreleased (2026-09-27): §1-76 approve and write back from anywhere

- **Ask (user, field use of MCP and the panel):** 반영 should write the chat and the card together;
  approvals should not need a trip to 챗 편집 / 봇 편집; the asset studio should approve and 반영 in place;
  the 반영 button and the approval list must always be on screen (phone included, folded panes included);
  pending approvals should stand out outside the chat log too.
- **Reverses §1-16's one-dirty-thing-at-a-time rule, knowingly.** That rule (and the rejection of
  writeBackAll) answered "saving the bot quietly re-saved the chat". The answer now is that nothing is
  written quietly: one 반영 lists every scope it writes, by name, before and after. `workspace.
  cross_scope_blocker` and its two call sites (`actions.decide`, `h_approve`) are gone; the card and any
  number of chats may hold unapplied work together. test_lifecycle pins the new behaviour.
- **No screen gate on decisions:** the plugin sends `mode: ''` for `/actions/decide` and none for
  `/approve` (the backend still honours a mode if a caller sends one; the in-panel agent's own proposal
  tools keep their screen gate).
- **Title row (ui/commitbar.ts):** `승인 N` (every proposal of the bot + the open chat's turn edits; amber
  and pulsing while anything waits) and `반영 N` (card + every dirty chat from `/workspace/dirty`; blue while
  dirty). Counts follow state changes (debounced) and an 8 s visible-only poll. On a phone the labels fold to
  ✓ / ⇪ with the count.
- **승인 popover (ui/pendingpop.ts, rewritten):** both queues, per-row and 전체 승인 / 전체 거절, from any
  tab. A host action for a chat that is not open (반영 / 사본 저장 write the open chat) opens that chat
  first. Stops at the first failure.
- **반영 popover:** each dirty scope with its count, `모두 반영` (the leave guard's `applyOne` per scope, so
  the verification rules are the same) or one at a time; scopes with conflicts are held back with a 해결
  button. The user is returned to the chat they were on.
- **Leave guard narrowed:** moving between the picker, 봇 편집, 챗 열기, a snapshot restore and the agent's
  open-tab no longer prompts. 닫기 (X) and 🔄 still do - those are the exits that lose or re-read work.
- Verified: gate; plugin smoke `test_leave_guard_resolves_on_every_exit` rewritten (picker / 봇 편집 do not
  ask, the title-row 반영 writes a dirty chat from the bot screen and says what it wrote, 승인 opens there).

## 0.15.30 (2026-09-27): §1-75 MCP, after the first field use

The user installed 0.15.29 on the test server and used it through `hina.example.com` (cloudflared, docs/08 §0).
What came out of that, all in docs/08 §0:

- **Settings cards follow a backend update** - the panel goes straight from the old health to the new one,
  so the MCP card said "not supported" until a reload; a changed version now refreshes the cards.
- **The MCP card explains addresses** - 127.0.0.1 only works on the backend PC; Tailscale / cloudflared for
  a remote one; a loopback URL in the field is flagged. The command carries `-s user` and says to run it in
  a terminal (pasting it into a chat leaves the token in the transcript).
- **Off means off** - switching off (or the lease lapsing) forgets the context; `hina_status` names no bot
  while off; `hina_guide` needs the switch like every tool.
- **The switch moved to the title row** (left of reload), built once and updated in place so it appears
  right after an install, and sparkles while on.
- **MCP ends with the panel** - X and unload deactivate; a closed RisuAI window is caught by the held
  poll's disconnect (measured through the tunnel: under 1 s), lease 15 s after a poll.
- **Review over MCP** - `view_image` / `compare_images` always hand the pictures to the client and are not
  cut off after 12 calls; `studio_open` reaches the panel. Decisions stay in the 검수 tab.
- **`download_file` / `upload_file`** - one-time curl URLs, nothing passes through the model's context.
- **A backend restart no longer drops MCP** - the panel re-activates by itself.

## 0.15.29 (2026-09-27): §1-75 MCP — Claude Code drives the panel's bot

- **Ask (user):** install Risu Hina on a remote PC behind a domain, open the
  panel in local RisuAI, press 'MCP 활성화' and keep the screen open, then call
  it from a local Claude Code. `mcp` must NOT go into the release bundle: an
  opt-in 설정 → 고급 기능 → MCP 설치 installs it into the backend install, and
  the switch appears on the 봇/챗 first screen only after that.
- **Built (design and wire details in `docs/08`):** `mcpaddon.py` (pip
  `--target <data>/addons/mcp/<pytag>` with every bundled package pinned as a
  constraint, pinned `mcp==2.2.0`, duplicates pruned, `site.addsitedir` at
  startup, survives interpreter swaps, removal-on-restart when loaded),
  `mcpserver.py` (exact route `/mcp`, stateless Streamable HTTP with SSE, the
  in-panel agent's toolset minus 9 panel-only tools + `hina_status` /
  `hina_guide`, stand-in model so no agent preset is needed, its own bearer
  token that is required even on loopback), `mcpbridge.py` (the panel's long
  poll = lease + current bot/chat + host jobs; a requested card save reaches
  the plugin through it). Plugin: `mcp.ts`, `ui/mcp-ui.ts` (the 고급 기능
  sub-tab card: install/remove, external URL, token, `claude mcp add …` copy;
  the picker switch beside 봇 편집), agent pane refreshes its proposal list
  when the poll says the queue moved. Hidden `__mcp__` session per chat keeps
  MCP work out of the panel's conversation list.
- **Follow-up (same day):** approvals from the client - `approve_proposals` / `approve_staged` (the panel's
  승인 handlers as tools; host actions such as 반영 relayed to the panel and awaited). docs/08 §0.
- **Verified:** `tests/test_mcp.py` (in the gate: real pip install first run,
  then cached in `.cache/mcp-addon/`; 31 checks incl. 401s, tool list, a
  proposal landing in the queue, the card-save relay), plugin smoke
  `test_mcp_switch` (6 checks), and once with a **real Claude Code**
  (`claude -p --mcp-config`, client `claude-code`): hina_status → list_turns →
  propose_lore_add, answered correctly and reported the proposal as awaiting
  approval. Not yet tried through the Cloudflare tunnel or on the bundled
  3.11 interpreter (its install goes to `addons/mcp/py311`).

## 0.15.28 (2026-09-27): §1-74 web search and vision helper on a Vertex key

- **Field report:** native web search on a Vertex agent failed every shape
  with `401 ... Expected OAuth 2 access token` (Responses `web_search`,
  Vercel `exa_search`, `web_search_options`).
- **Cause:** §1-68 taught the agent to exchange the stored service-account
  JSON for an OAuth token (`keys.runtime`) and to qualify the model
  (`providers.model_for`), but `websearch._shape_candidates` read
  `agent.apiKey` raw - the JSON itself went out as the bearer. The vision
  helper (`vision.describe_with_helper`) had the same gap.
- **Fix:** `websearch._runtime_agent` resolves token and model the way
  agent.py does. A Vertex host gets its own shape, `vertex`:
  `…/publishers/google/models/<m>:generateContent` with Google Search
  grounding (the AI Studio body, shared through `_grounded`). The OpenAI
  guesses are not tried on Vertex - its OpenAI surface has none of them - and
  a non-Google model there gets one sentence pointing at the Gemini helper or
  a search provider. The vision helper exchanges the key too.
  `tests/test_websearch_vertex.py` (in the gate) pins both, no network.
  Not yet checked against a live Vertex project.

## 0.15.27 (2026-09-24): §1-73 one bot's AI conversation pushed the agent off the screen

- **Field report (after 0.15.26):** on the iPad in landscape the AI chat was
  gone for *The Irregular at Magic High School* but not for Parma; folding the
  agent brought back the right part of the centre, unfolding pushed it off.
- **Reproduced** with that bot's card and its latest agent session (read-only
  from <server>: `characters.card_json`, `GET /session` over loopback)
  injected into the harness: the tab laid out ~3000px wide, the agent starting
  at x=1511 of 1180 - and at 1920px on a desktop too. **Not a 0.15.26
  regression:** the released 0.15.25 bundle does the same with that session;
  the session (long replies from 12:57 that day) is what exposed it.
- **Cause:** `.right` is `flex: 0 0 50%`, and a percentage basis is
  indefinite while the tab's intrinsic width is computed, so the agent pane
  contributed its max-content - every reply on one line. `.split > .left`
  already had `contain: inline-size` for the same reason (§1-35); the right
  pane never did.
- **Fix:** `.split > .right { contain: inline-size }` and `.panel
  { min-width: 0 }`. After: 1180×820 agent at x=590 w=590, 1024×768 and
  1920×1000 halves, phone unchanged, same result in WebKit, gutter drag still
  resizes. `tools/harness.mjs` takes `RISUHINA_HARNESS_CARD=<card.json>` to
  load a real bot in place of the fixture.

## 0.15.26 (2026-09-24): §1-72 the AI chat no longer vanishes when proposals arrive (phone · iPad)

- **Field report:** on an iPad in landscape the chat disappeared the moment a
  proposal card came in and came back only when the window was shrunk to
  phone width; the right-panel fold did nothing for it. On a phone the log and
  the proposals split the pane awkwardly with no way to adjust it.
- **Cause (measured in the harness over CDP):** `승인 대기` and `승인 요청`
  were two `.stagedbox`es, each `max-height: 42%` and `flex-shrink: 0`; with
  the plan box (30%), the head and the input none of them could shrink, so
  the log - the only shrinkable child - went to **0px** and the input was
  pushed below the screen (1180×820: log 0, input bottom 832 > 820; 390×760
  with both cards opened: the same). At phone width the cards are drawn
  folded (`smallScreen()`), which is why shrinking the iPad window "fixed" it;
  above 1024px they arrive open.
- **Fix:** both boxes sit in one `.agenttray` (max 45%, shrinks first, scrolls
  as a whole, keeps about a summary line); `.agentlog` has a floor of
  `min(120px, 30%)`; the plan box may shrink too. A `.traygrip` above the tray
  drags its limit (saved as `hina.trayMax`), a tap folds/opens every card,
  a double tap resets. After: iPad landscape log 229px, phone with both cards
  open 181px, dragging the grip down took the log to 377px, input on screen
  in every case. `tests/agent_planning_ui.mjs` checks the tray structure.
- **Enter on a phone/tablet is a newline** (user request, same day): the AI
  chat input sends on Enter only with a fine pointer; on a touch device
  (`smallScreen()` or `pointer: coarse`, so an iPad in landscape too) only the
  send button sends. IME composition never sends. Tested in the same file.
- **위 접기 on a phone** (user request): a button on the phone view bar
  (`📄 편집 / 💬 AI 챗`) folds the header, tab row and tool row away
  (`.wrap.topfold`, remembered as `hina.topFold`), leaving the bar as the top
  of the screen - the AI chat log went 456px → 591px at 390×760. The CSS only
  applies it while the active panel has that bar (`:has(.mbar)`), so the
  선택/files/studio tabs, which have no bar, always show the header and no tab
  can strand the user without a way back. 360px wide still fits one row.

## 0.15.25 (2026-09-23): source-audited skills and manual skill synchronization

- Twelve methodology references corrected against RisuAI 25001174 and PocketRisu a14c911f:
  empty CBS regex patterns, cache invalidation, depth-0 timing, V2 support, Lua defaults,
  lorebook injection syntax, asset matching, and fork-specific behavior.
- Settings > Skills > Advanced now synchronizes bundled skills from the connected server.
  A visible overwrite warning and two-click confirmation precede the authenticated
  POST /skills/sync request. It restores missing bundled skills and preserves custom
  standalone skills, enabled/always flags and ordering. This does not update server code.
- User-authorized skills_method_source_audit_v2 startup migration replaces existing
  methodology skill edits. Manual synchronization remains available after migration.
- Regression coverage includes replacement/preservation, repeated synchronization,
  missing-bundle preflight, HTTP authentication/confirmation and UI busy/error states.
- Validation: full tests/gate.sh ALL GREEN, including the real-model agent and
  plugin DOM/backend smoke tests; manual sync HTTP/UI coverage is part of the gate.

## 0.15.24 (2026-09-23): §1-71 source-check skill · old names removed · README rewritten

- **`RisuAI 소스 대조 검증`** (`risuai-source-check.md` + `scripts/risu_sources.py`,
  seed v11). For verification only: `fetch_sources('risuai'|'pocketrisu')`
  downloads the upstream zip (~40 MB, ~10 s) and keeps `src/`, `docs/` and a
  few top-level files in `hina/.sources/<repo>/` (hidden, shared by all bots;
  `SOURCE.json` records the commit, a matching copy is reused);
  `grep_source` / `show_source` / `key_files` search and read it. The
  reference maps questions to files, gives the compare procedure and a table
  of outdated patterns to check first (§1-70's findings). Seeding learned to
  carry scripts next to a methodology reference (`SEED_SCRIPTS`). Verified
  through the real sandbox runner (network, writes, rename inside the space).
  `.ts/.tsx/.svelte/.mjs/.cjs` joined `files.TEXTUAL` so read_file can open
  the fetched source.
- **Old names removed** (the user's call, after being told what they did):
  `REALOOC_`/`RISUELF_` env prefixes, the `risuelf.db`/`realooc.db`
  adoption, the `import realooc` helper shim, the plugin's acceptance of the
  `risu-elf`/`real-ooc` handshake, `plugin/Risu.Elf.Plugin.js` (old-name
  installs no longer receive updates; reinstall the plugin) and the
  `real-ooc-plugin` package-lock name. Upgrading straight from Risu Elf
  ≤0.4: rename `data/risuelf.db` to `data/risuhina.db` by hand.
- **README rewritten** around the current product: an integrated bot
  making and editing plugin with chat editing (bot making, card editing,
  asset studio, chat editing, the agent); the bundled `INSTALL.md` intro and
  `docs/05` install paths follow.
- `vepo-bot/referece-bots/공통구조-분석.md` gained [소스] notes and a
  "소스 기준 정정" table: where the reference bots' practice is outdated
  against current RisuAI.

## 0.15.23 (2026-09-23): §1-69~70 methodology skills rewritten from 14 reference bots and verified against current RisuAI · read_file pages

### §1-69 the bot-making skills, in English, from a reference-bot study (seed v10)

The user put 7 popular multi-character sim bots and 7 solo bots in
`vepo-bot/referece-bots/` and asked for their common structure and for the
shipped methodology skills to be updated along nine topics (sim-bot lorebook,
solo-bot lorebook, status panel, regex, option panel, asset output, Lua and
advanced mechanisms, sim-bot narrative/events, solo-bot narrative/charm).
All 14 were decoded with the vepo `charx` skill (the PNG card by hand from its
`ccv3` chunk); the Korean summary is `vepo-bot/referece-bots/공통구조-분석.md`.

- **Rewritten in English, titles kept Korean** (the user's rule): CBS 문법,
  로어북 작성 규칙, 로어북 구조, 시뮬봇 구조와 제작, 처리 순서, Lua 트리거, 옵션 패널,
  에셋 출력식, 상태창. Existing content kept and translated, duplicates
  dropped, and generalized as §1-67 was: no reference bot,
  character, tag, variable, CSS prefix or bug is named (grep-checked against
  the identifier lists of the study). The old seeds' own leftovers (a
  reference-card table, one bot's character in the style example) are gone.
- **Two new skills**: `RisuAI 일인봇 구조와 제작` (`risuai-solobot.md`: sheet
  layouts, lorebook contents, a copyable sheet template, charm techniques such
  as wound→behavior chains, mask/leak table, truth budget, stage machine with
  regression, optional numeric model with the reroll warning, greetings,
  persona compatibility) and `RisuAI 정규식 작성법` (`risuai-regex.md`: fields
  and flag metas, type by purpose, ordering, CBS in OUT/IN, sliding-window,
  anchored-panel, sentinel, chain, repair, macro and theme recipes, debugging).
- **Facts corrected against the RisuAI source** while rewriting: admitted
  lorebook entries are placed lowest insertorder first (the old seed said the
  reverse); a `pt_` entry without its `{{position::}}` anchor is dropped;
  `@@move_top` is a regex output prefix, not a decorator; flag metas
  (`<move_top>`, `<order>`, `<cbs>`) need `ableFlag`; listenEdit callbacks get
  `(id, value, meta)` with `meta` nil for editRequest; onStart runs on every
  send; `{{arg::1}}` is the first `call` argument; CBS setters do not run in
  regex/lorebook text; `risu-trigger`/`{{button}}` call a global Lua
  function. Lua names the old seed listed but the checked source lacks are
  marked as such.
- **Existing installs are replaced unconditionally** (the user's call):
  `refresh_method_skills_once` (`skills_method_en_v1`) writes each
  methodology reference, an English pointer body and the English description
  over the installed skill, keeping enabled and order (SKILL.md history is
  archived by `save`). `SEED_KEY` → `skills_seeded_v10` installs the two new
  ones. The migration notes (`PRESET_SCOPE_NOTE`, `LORE_SCOPE_NOTE`,
  `LORE_AUTHORING_NOTES`) are English now, same markers. The non-method seeds
  (charx, studio, vision loop, arca HTML) are untouched.

### §1-70 CBS, Lua and trigger claims re-verified against current RisuAI

The user: CBS changed recently, old bots may use outdated forms, and trigger
V1/V2 are deprecated in favour of Lua. The local `vepo-bot/RisuAI` checkout
was 17 commits behind and `PocketRisu` 194, so both `origin/main` trees were
extracted with `git archive` (working trees untouched) and every CBS, Lua and
hook claim in the eleven methodology seeds was checked against them
(mainline canonical, PocketRisu differences labelled). Main corrections:

- **Setters** (`setvar`/`addvar`/`setdefaultvar`) run only in the variable
  pass over stored messages (request start, and right after a reply is
  finalized, before `onOutput`); in lorebook, description, global note,
  greetings, background HTML, editdisplay/editprocess OUT and Lua `cbs()` they
  stay literal text. The `setdefaultvar`-in-an-always-on-entry pattern is
  replaced by `defaultVariables`.
- `#func` arguments start at `{{arg::1}}` (`arg::0` is the name; two seed
  examples were broken). `#if`/`#if_pure`/`#pure` are the deprecated blocks;
  examples now use `#when`, with the differences stated (both `#when` branches
  are parsed; operators evaluate right to left). Unset variables read
  `"null"`. `{{roll}}` without argument is 1; `pick`/`rollp` are seeded per
  chat and message count. `{{lorebook}}` lists all entries. Asset names
  resolve case-insensitively with a fuzzy fallback; only `{{assetlist}}`
  checks are exact. `{{// }}` has no handler since the 2025-07 refactor.
- **Lua**: `onInput` runs before the message is appended; `onStart` runs after
  lorebook matching, on reroll and continue too; stopping a send works only
  from `onStart` (the slash-command recipe moved there); listenEdit
  callbacks must not be `async`; editRequest `meta` is `{}`; alerts do not work
  in editDisplay; no rollback of chat vars on reroll/edit/delete;
  `defaultVariables` are read-time fallbacks for every chat; editOutput re-runs
  per streamed chunk; LLM/axLLM requests skip editRequest; the engine cache is
  per mode, so card + module scripts reset globals.
- **Triggers**: V1 and V2 are marked deprecated (V1 warned by the editor, V2's
  deprecated effects hidden behind `showDeprecatedTriggerV2`); the Lua skill
  gained a porting table and no skill recommends block triggers any more.

### read_file pages by offset

`files.agent_read` returned the first 40,000 characters and said so, with no
way to reach the rest - a long reference, report or log was cut for good.
`read_file(path, offset=0, limit=40000)` now returns a window and, when more
follows, ends with `이어 읽기: offset=N`. Skill pointer bodies mention it.

Gate ALL GREEN. Tests (`test_skill_guidance.py`): v10 installs the two new
guides once; the method refresh replaces reference/body/description and keeps
state, idempotently; method seeds are English (<1% Hangul, ≤60k characters,
preset marker where required) and the catalog fits `CATALOG_LIMIT`;
`agent_read` paging. Backend-only.

## 0.15.22 (2026-09-23): §1-68 Vertex — publisher-qualified model, google-auth repair

Two field reports from a Vertex setup, both of them things the panel could not
have been talked through.

- **`HTTP 400 Malformed publisher model (…expected '<publisher>/<model>')`.**
  Vertex's OpenAI-compatible surface (`…/endpoints/openapi`) addresses a model
  as `<publisher>/<model>`; a bare `gemini-3.8-flash` is refused by the
  endpoint before the model is ever consulted. The provider profile already
  said so in its `modelExample`, which is not where anyone reads it. Now
  `providers.model_for(base_url, model)` qualifies a bare name for Vertex
  (family table: gemini/gemma/imagen → `google`, llama → `meta`, mistral →
  `mistralai`, claude → `anthropic`, …, unknown → `google`), and both request
  paths pass through it - `agent._model_for` and the connection test in
  `main.py`, so the test measures the request the agent will make. An
  already-qualified name and every other provider are untouched.
  `providers.hint` also answers this error in words, and the Vertex profile
  note now states the format.
- **`Vertex JSON 인증에 필요한 google-auth가 설치되지 않았습니다` on an updated
  install.** google-auth has been a pinned dependency since 0.15.14 and every
  release bundle carries it, but `updater.py` cannot replace the interpreter it
  is running on: it stages the new one as `python.new` for the launcher to swap
  in. An install started another way (run.py directly, or a source `.venv`)
  therefore gains new code on old packages, and the person configuring Vertex
  has no way to fix that from the panel. `vertexauth._google_auth()` now
  repairs it once per process with the bundled pip, on the pin read from the
  shipped `requirements.in`, logging what it does; if that fails too, the error
  names the cause (staged `python.new`, a `.venv` install, or an old install)
  and gives the exact `-m pip install` command with this interpreter's path.

Gate ALL GREEN. Tests: the qualification table, the hint and the repair
(failure path, one attempt per process, success path) in `test_providers.py`
and `test_vertexauth.py`. Backend-only; the plugin bundle changes only by
version.

## 0.15.21 (2026-09-22): §1-67 three bot-UI skills (옵션 패널 · 에셋 출력식 · 상태창)

### §1-67 seeded skills, generalized (seed v9)

Three new seeded skills, each a `references/*.md`. They were distilled from
four decoded bots in `vepo-bot/` (and `aux_asset_guide v2.1.md`), then
generalized on the user's review: bot-specific naming (the `-`/`_`
separators, one bot's NSFW composite tokens, its tag names such as the
status-panel root tag, its variable names, one bot's misspelled asset
keyword) is out; placeholders (`bot-`, `asset_aux`, `<bot-panel>`) stand in,
and each file says up front that names and structure vary per bot and must
be read from the bot being edited. No bot names or vepo file paths remain.
`SEED_KEY` rotated to `skills_seeded_v9`, so existing installs gain exactly
these three on next boot (`seed_once` dedupes by name). Test:
`test_seed_v9_installs_bot_ui_guides_once`.

- **RisuAI 옵션 패널 (슬라이딩 드로어)** (`risuai-option-panel.md`). Caching
  the panel HTML in a chat variable is not needed; the cost is CBS re-parsed
  on every message and whole-GUI `reloadDisplay`. Pattern: Lua builders
  assemble the drawer from chatvars, `listenEdit('editDisplay')` inserts it
  before an anchor tag in the TIP message only (`meta.index` early return +
  CBS tip gate); open/close/tab are pure CSS (hidden checkbox + `<label
  for>` + `:checked ~`); option buttons are `<label for="busy"
  risu-btn="…">` whose `onButtonClick` only sets chatvars - the host
  re-renders that one message. Default-closed policy, markdown-it sibling
  trap, transition vs animation, CSS combinatorial explosion, migration
  checklist.
- **RisuAI 에셋 출력식** (`risuai-asset-output.md`). Instruction in
  `post_history_instructions` behind a mode-variable gate with
  `{{position::PI}}`; validation/fallback in the editdisplay regex
  (`{{contains::{{assetlist}}::full}}` → base → nothing) with the capture
  adapted to the bot's separator; character tiers by asset set; NSFW as a
  design choice (single-act vs composite keywords) plus the rules every
  design needs; hidden variant sets chosen by regex; aux-model (axLLM) flow,
  triple main-model suppression, retag button; naming principles.
- **RisuAI 상태창** (`risuai-status-panel.md`). TAG OUTPUT lorebook entry
  (constant, high insertion_order, `@@position pt_PI`) and its components;
  tag-grammar trade-offs; how `{{position::PI}}` + `@@position pt_PI`
  moves the entry to the prompt tail and `@@depth 0` as the
  preset-independent alternative; regex order eraser → wrapper → field with
  the `{{? {{lastmessageid}}-2}}` eraser; when not to strip in editprocess;
  Lua watchdog; CSS; optional Lua tier; pitfalls.

Backend-only (seeds + skills.py); the plugin bundle changes only by version.

## 0.15.20 (2026-09-20): §1-64~66 group row · 기본 변수 · the rest of the card editable · regex flags apply

### §1-66 the rest of the card is editable · regex flags actually apply

The audit against a real card (Parma Knights v2.0.5, decoded charx) and
RisuAI's own CharConfig / LoreBookSetting found what the panel still could
not touch. Done, in the order asked:

- **systemPrompt and exampleMessage are back** as meta rows. The 08-24
  retirement assumed RisuAI's editor had dropped them; CharConfig shows both
  unconditionally, and a non-empty systemPrompt REPLACES the preset's main
  prompt (`process/index.svelte.ts:411`) - this bot carries one, so it was
  uneditable here. personality/scenario stay retired (RisuAI hides them
  behind the "unrecommended" toggle). Hints above the editor say what each
  does.
- **Regex flags were silently ignored.** RisuAI applies `flag` only while
  the entry's `ableFlag` is on (`scripts.ts:157`, else plain `g`); every
  regex on this bot has it off and neither the tab nor the tools could turn
  it on, so a `gi` set here changed nothing in RisuAI. Now the tab has a
  플래그 적용 checkbox (typing a flag ticks it), `propose_regex_edit` turns it
  on when a flag is given (`able_flag="on"|"off"` for just the switch), and
  `propose_regex_add` applies a given flag.
- **Lorebook settings** (the release ritual: 글로벌 설정 off, 재귀 검색 off):
  a `loreSettings` row, "" = use the global settings (RisuAI keeps the field
  undefined), else four `key=value` lines. Meta tab: 로어북 설정 with a
  글로벌 설정 사용 checkbox and, when off, 재귀 검색 · 전체 단어 일치 · 깊이 · 토큰
  예산. Tool `propose_lore_settings(use_global | recursive_scanning,
  full_word_matching, scan_depth, token_budget)`.
- **lowLevelAccess** (Lua low-level API): a "1"/"0" row, a checkbox on the
  meta tab, `propose_low_level_access(enabled)`.
- **translatorNote**: a plain meta row.
- **The profile picture** (`image`): a row holding the asset key. The assets
  tab's 프로필 cell gets 교체… (PNG/WebP → uploads/ → the row, via
  `POST /card/portrait`); `propose_portrait_replace(path)` does the same for
  the agent. The write-back resolves it like the list assets: the pending key
  is registered with `Risuai.saveAsset`, the real key written to
  `char.image`; the reset upload afterwards settles the row.

Typed rows are the one new mechanism: every row is still a string, and
`card.py` (BOOL_FIELDS, encode/decode_lore_settings) and
`plugin/src/cardfields.ts` encode identically - the host overlay compares
live values as encoded text (`liveValue`), writes through `applyField`, and
verifies through the same encoder. The free-text card tools refuse typed rows
and name the right tool. Checked by hand: both encoders on the same inputs
(esbuild + node vs. python) produce identical text; ingest without the rows →
refresh with them → `adopt`; a staged profile picture lands on the `image`
row as a pending key with the bytes in the store; patch carries every typed
before/after. Server + plugin; needs a release and `+`.

Not done, on purpose: lorebook entry flags (secondkey/selective/useRegex,
none used by this bot), and the remaining CharConfig metadata (creator,
nickname, license, tags, additionalText, depth_prompt, bias, utilityBot,
largePortrait, hideChatIcon, escapeOutput, removedQuotes, inlayViewScreen,
viewScreen, customModuleToggle, newGenData, virtualscript, supaMemory, TTS).

### §1-65 기본 변수 on the meta tab and in the AI tools

- **The card's default variables could not be edited at all.** RisuAI's
  `defaultVariables` (기본 변수, one `key=value` per line, the value a chat's
  scriptstate falls back to) was never in `card.SCALARS`, so neither the meta
  tab nor `read_card` / `propose_card_edit` ever saw it - the agent, asked to
  change an arc variable, had to admit it had no tool for it. Now it is a
  scalar row like `replaceGlobalNote`: `card.py` lists it (rank 40 on the
  meta tab, label 기본 변수, a one-line format hint above the editor),
  `risuai.d.ts` declares it, and the tool docstrings name it. Nothing else
  changes: the host overlay writes any listed scalar generically, `ingest`'s
  merge path adopts the missing row on an existing DB at the next open, and
  the patch carries before/after like every other field (checked by hand:
  reset ingest without the field → refresh with it → `adopt: 1` → edit →
  patch entry). Server + plugin; needs a release and `+` to reach RisuAI.

### §1-64 group row under the tabs · 애셋 채택 on it

- **Group row above the 1장 · 배치 · 검수 strip.** `drawSelector` draws
  into the whole centre pane (the strip is already its first child) and
  prepended the sticky `.review-nav`, so it sat above the tabs. Now it is
  inserted right after `.centretabs`.
- **애셋 채택 hard to find inside a group.** It lived on the `seltools` bar,
  which scrolls away. Inside a group the button moves to the sticky group
  row (right end); the overview keeps it on the bar.

## 0.15.19 (2026-09-20): §1-63 trigger write-back rejected · focus editor collapsed

Two staging reports right after 0.15.18.

- **"RisuAI 쪽에서 트리거가 바뀌었습니다".** RisuAI's `triggers.ts` stamps
  `lowLevelAccess` onto every trigger object each time triggers run; the
  object we wrote is the one in its state, so the re-read after a write
  already differed (logged as `cardWriteBack unverified … 트리거 … 쓰기 전
  내용 그대로`) and the retry saw live ≠ baseline (`changed`). The write had
  in fact landed. Fix: `host.canon` and `merge.canon` ignore run-time-only
  fields (`lowLevelAccess`). Tests: `tests/host_canon.mjs` (gate),
  `test_merge.py`.
- **집중 편집 two rows tall in code mode.** The hilite mirror wraps the box in
  `.hlwrap`, a plain block inside the flex column, so the big textarea got
  its intrinsic height. Fix: `.focusbody > .hlwrap` carries the flex height.


## 0.15.18 (2026-09-20): §1-62 review tab simplification · plan strip · iPhone zoom · one cleanup · downloads · less ritual · context budget

Five items of feedback on 0.15.17 plus the staging context audit. Released as v0.15.18 (plugin and backend together; both sides must move). Note: 0.15.17 was committed but never published as a GitHub release, so v0.15.18 follows v0.15.16 publicly.

- **검수 tab, two rows.** Row 1: 검수⇄썸네일 · path · 못 읽음 badge. Row 2:
  그룹별/전체 · columns · (AI 제안 N건 적용 when there are any) · 애셋 채택 ·
  **⋯** menu. The menu holds what used to be seven buttons: 그룹 규칙 바꾸기
  (with the rule summary), AI 재검수, 제안 지우기, 채택 없는 그룹 다시 생성
  예약, 에셋 규칙, 캐릭터 부족분, 폴더 정리. The 채택 없는 그룹 line shows six
  names as links (click = drill into that group), the rest behind 외 N개.
  The drill nav shows the position (3/40).
- **Chat 검수 → the group.** The strip's 검수 button passes the batch's paths
  (`requestOpenStudio(folder, 'group', paths)`); the selector unfolds the group
  the first of them is in and rings the fresh ones (`.fresh`), so 채택/수정/
  버림 is one tap away and 이전/다음 walks the rest. Images no rule can place
  fall back to the flat view. `tests/review_decisions.mjs` covers the routing.
- **Plan / Todo strip.** 11.5px one-line summary when folded (ellipsised),
  12px quiet card when open; markdown headings inside capped at 12px.
- **iPhone zoom on focus.** iOS zooms the page into any focused field under
  16px, which pushed the send button off screen. On touch/narrow screens
  every text field is 16px (the agent box 16px/1.45, min 64px).
- **One cleanup.** Tree foot = 전체 보기/이 봇만 · 숨김 파일 표시 · 임시파일 정리.
  `/files/cleanup-ai` now DELETES (no `hina/.cleanup` quarantine; old
  quarantines are swept too; emptied folders pruned, scratch/scripts roots
  kept). Response: `removed`/`freed`/`failed`. `tests/test_ai_cleanup.py`
  updated; docs/15 updated. The per-bot 이 봇 정리 button is gone (its
  endpoint stays).
- **Downloads.** New `ui/download.ts` (`saveToDevice`): a corner card shows
  bytes arriving (`transport.postBinaryProgress`, Content-Length when sent),
  then on a desktop the download starts as before; on a phone the card ends
  in a 내 기기에 저장 button whose tap (a fresh user gesture) calls
  `navigator.share` with the file (iOS: 파일에 저장), falling back to the
  anchor. `state.downloadFile`/`downloadZip` route through it, so every
  내려받기/폴더 zip/내 PC에 저장 button gets both. Not yet measured on a real
  iPhone.

- **Save-as-new-bot folded.** The RisuAI 반영 modal shows the one button and a
  short hint; the backup-name field and 새 봇으로 저장 sit under a closed
  `고급 · 새 봇으로 저장` details at the bottom (user: rare use).
- **Less ritual per turn (backend).** The staging log showed every user
  request re-reading read_plan · prompt.md/preset.json · asset rules ·
  recall_notes · list_skills, then an update_plan, a re-injected plan turn
  and a forced review_learning: 0.6~1.2M input tokens per request.
  - `learning.py`: the output validator no longer raises ModelRetry; the
    instructions follow Claude Code's memory rules (save what is non-obvious
    and durable, check for a duplicate only when about to save, most turns
    need no note, review_learning optional).
  - `agent.py` plan discipline: plan/Todo only when the user asks (계획 세워
    줘 · 할 일 정리 · plan mode) or a plan already exists; no habitual
    read_plan; update when scope changes, not per tool call.
  - `agentcontext.py`: the plan is handed over once per run (user turn or
    post-compaction), not re-sent after every update_plan inside the run.
  - `tests/test_workplan.py` rewritten for the new contract (13 pass).

- **Context budget, compaction, cache (backend, from the staging audit).**
  Measured on staging: a request = instructions ~10K + tool schema ~21K
  (105 tools) + history 60~110K tokens; compaction fired at an estimated
  135K (54% of a 250K window), 10 times in a 3-hour session; 66
  `context summary failed` lines, mostly TimeoutError at 60s; cache hits
  10~60% although the instructions were byte-identical across 60 requests.
  - `agentcontext.py`: soft budget = 90% of the window − fixed − min(max_tokens,
    12K) (`compactReserveTokens`); a summary keeps 35% instead of 50%; the
    summariser gets 180s (`compactSummaryTimeout`) and low reasoning effort;
    retry cooldown 60s → 600s; tool-return preview threshold 8K → 12K chars.
  - `codexauth.py`: `prompt_cache_key` is no longer stripped for the Codex
    backend (the Codex CLI sends it); refused once → dropped for the process.
    `session.py` sets the key to `risu-hina-<session id>` per run (providers
    that forbid it drop it in the client wrapper).
  - `session.py dedupe_instructions`: stored history keeps the instructions
    block on the last request only (1.5MB of the 1.85MB row was copies).
  - `studio.review_page`: a `status`-filtered page returns compact rows
    (filename, path, group, status, suggest) - the 15KB page the model then
    re-read in three `read_tool_result` calls is gone.
  - `continuity.build`: the notes block is replaced by a pointer when it is
    identical to the previous handover still in the history.
  - Tests: test_agent_memory_context_jobs (budget formula, dedupe),
    test_continuity (notes pointer), test_review_discovery, test_compact,
    test_workplan, test_providers, test_studio, test_http pass.
  - Not measured yet: the actual cache-hit change on Codex needs a staging
    turn (`agent turn … cacheRead=` in the log).

Gate: tsc, build, review_decisions, agent_planning_ui, file_clipboard,
transport_timeout, test_ai_cleanup, test_files pass. plugin_smoke / test_http
not run in this pass.


## 0.15.17: concurrent plan/checkpoint deadlock

After staging updated to 0.15.16, a plan tool and streamed checkpoint acquired
DB/message locks in opposite order. A live thread dump showed the event loop
holding the message lock while waiting for the DB lock, and the plan worker
holding the DB lock while waiting for the message lock. Even /health stopped
responding although the Windows service and TCP listener stayed alive.

Message persistence now uses the existing reentrant DB transaction exclusively,
keeping sequence allocation, message insertion and session timestamp atomic.
A subprocess-bounded regression forces the observed interleaving and verifies
both writes complete with distinct sequences and the plan revision persists.
The staging service was recovered with this patch before the full release.
Validation: the regression times out with the old lock and passes with the fix;
the complete release gate passed (real model and browser smoke included). Both
platform archives passed CRC, SHA256 and all 83 app-source/plugin equality checks.

## 0.15.17: update-check rendering hang

Observed on the test server with backend 0.15.15: `/update/check` returned HTTP 200 in
426–442 ms and reported 0.15.16 installable. The published release notes carried
12 CRLF line endings. The Markdown parser recognized a bullet prefix but its
full-line match rejected the trailing CR, leaving the input index unchanged and
blocking the UI thread indefinitely. Rendering the exact notes in an isolated
worker reproduced the hang; LF-normalized notes completed on the old parser.

The public 0.15.16 release body was corrected to LF without changing its content
or assets. The staging endpoint now returns the corrected notes, so existing
plugins recover after refreshing the frozen page and checking again.

The plugin now normalizes CRLF/CR and guarantees progress for malformed
list/block prefixes. A separate transport defect was also reproduced: the JSON
request deadline ended at response headers. It now covers success/error body
consumption and attempts cancellation on expiry. These fixes ship together with the backend deadlock repair in 0.15.17. Validation: exact published-note
reproduction, stalled success/error-body tests, malformed Markdown regression,
and the full release gate (real model and plugin smoke included) all passed.

## 0.15.16: preset ownership guidance

Bot/lorebook authoring follows prompt-preset options for lorebook insertion,
narrative viewpoint and user portrayal. The earlier fixed user-choice restriction
is removed from the simulation-bot guide. Existing installs receive the same
clarification once while preserving custom references and enabled/order settings.
Validation: full release gate ALL GREEN, including the real-model agent and full
plugin smoke; both archives passed CRC, checksums and equality checks for all 83
application source files and the bundled plugin.

## 0.15.16: plans, Todo tracking and learning

The agent header switches between planning and execution per conversation.
Planning permits an explicit list of research tools and plan/handoff recording;
a server capability blocks every other tool, including scripts, proposals,
generation and persistent memory/skill edits. Only the UI/API can change mode;
mode changes refuse active runs and do not approve pending changes.

`read_plan`/`update_plan` persist a Markdown document and stable-ID tasks in the
session journal, with revision conflict detection, one active task, and evidence
for completed/blocked tasks. Each model request receives the latest plan when
it changes; compaction preserves the latest snapshot and a fresh conversation
starts independently. The panel shows progress, current task, document and
verification evidence. Users send their next instruction after switching to
execution; switching itself does not start a paid model request.

Both proposal card types now collapse to a count, default collapsed on mobile.
Refreshes and incoming proposals preserve the user's fold choice. Opening or
closing a card never approves anything.

Learning instructions now explicitly distinguish assistant notes/skills from
RisuAI memory edits requiring review. They are first-class agent instructions,
not only prose inside a handoff-data block. Substantial tool work gets one final
learning-review reminder if skipped; the agent saves verified memories/skills
or records why no update is warranted. No lesson is fabricated automatically.
The settings panel exposes recent reviews, including a missed review after the
single reminder. Memory-disabled settings remain authoritative; plan mode defers
learning writes. Skill improvement also works without a selected bot.

The development data has no user conversation journal, so the user's historical
cessation cannot be dated here. Conflicting approval wording and lack of an
end-of-turn review checkpoint were confirmed in the source; persistence and
model retry behavior are covered by offline regression tests.

## 0.15.16: Vertex authentication guidance

Vertex settings now describe service-account JSON upload and automatic OAuth
renewal instead of manual one-hour Bearer tokens or an AI Studio workaround.
The credential label and URL hint match the JSON flow. Express mode uses a
separate API key and endpoint; this connector does not implement it, and JSON
upload does not enable it. Token caching and renewal are verified offline with
a simulated clock, including requests more than one hour after the first token.
Sources: [OAuth and renewal](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/migrate/openai/auth-and-credentials),
[Express mode](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/start/express-mode/overview).

## 0.15.16: bot selection context

Reopening the panel after selecting another RisuAI character clears the active
workspace, chat/session pointers, pending navigation and cached agent panel.
The files tab reloads on bot identity changes and selects that bot's project;
stored projects and conversation history remain intact. Reopening the same bot
and chat keeps its current panel and draft. Responses from the previous bot's workspace,
turn, session and change-summary requests cannot restore the old selection.

## 0.15.15 skill guidance

Adds simulation-bot authoring guidance grounded in three local reference cards:
world/cast/NPC/place/background/event structure, overview and detail lorebooks,
public versus internal state, Tag Output/Regex/Lua/CBS integration, and optional
response-ID snapshots for reroll/deletion recovery. Lorebook heading, priority,
budget and ordering guidance is corrected, and CBS documents that `::=::` does
not work as a comparison. Existing installations gain the new skill; older
lorebook/CBS skills receive a one-time guidance preface while custom reference
files, descriptions, enabled flags and ordering remain intact.
Validation: full release gate (including the real-model agent and plugin smoke),
17 discovery regressions, 3 skill upgrade regressions, and both archive content/CRC/checksum checks passed.


## 0.15.13 field fix

Multiple pending AI proposal cards can now safely edit different parts of the
same lorebook entry. Partial replacements are rebased onto the latest approved
working copy instead of replacing it with a stale whole-entry snapshot, and a
pending lore edit/delete/move keeps a semantic target locator so it survives a
clean workspace reload that regenerates the private database row id. Ambiguous
targets are refused. Regression coverage exercises two pending replacements,
an intervening id change, and sequential approval.

## 0.15.12 field fixes

User requested staging and release of the bot/chat lorebook distinction,
full Lua/TXT file editor, raw DB script search/patch/export/import tools,
and OAuth callback URL/code input handling. See `docs/16-script-text-editing.md`.
Validation includes the 15 discovery/review regression tests, Lua editor UI test,
TypeScript checks and real-backend plugin smoke test. OAuth exchange is mocked
in tests; actual user credentials are not used for release verification.

## 0.15.11 field fixes

User requested staging on the test server and a public release. See
`docs/15-agent-discovery-and-review.md` for tool-result recovery, bot discovery,
live exclusive review decisions, naming/inpaint preservation, temporary prompts,
mobile navigation, explicit AI writeback, and workspace transfer fixes.
The remainder below retains the previous implementation history.

One page for whoever picks this up next session (= me). What exists, what changed, how far it is deployed,
and what is left. The *why* of the design is `docs/04` (assets and charx are in Appendix E), the storage layout is `docs/02`, the deployment environment is `docs/00`.
The original plan for bot edit mode (M0 measurements, M2 spec) is `~/.claude/plans/risu-hina-whimsical-lovelace.md`.

## 0. Starting point for the next session (read this first)

**Releases are manual now (2026-08-29, the user's instruction).** The plugin has users other than us, so **do not release or deploy after every fix**. Land the change, run the gate, leave it on master, and say what is waiting; `tools/release.py`, `gh release create` and the the test server deploy happen **only when the user asks for them**. One mechanical consequence to keep in mind: `tools/bundle.py` writes `plugin/Risu.Hina.Plugin.js` (and the old-name twin) into the repository, and *that committed file is what RisuAI's `+` update check reads* — so a release is not the tag, it is that commit. An ordinary fix commit must leave those two files alone, which `node plugin/build.config.mjs` does by itself (it only writes `plugin/dist/`).

**Code state**: master = **0.11.0 (unreleased)** - §1-17 the ONE global file space (the studio-asset
branch rebased in) **+ §1-18 the tab kit · prompt cards · character reference (measured) · artifacts**
(the whole of plan risu-elf-1-distributed-magpie) **+ §1-19 the 26-item studio field report**
(names as identity · 무제 gone · PNG-embedded recipes · charref fidelity/mode measured · reference
tabs · request settings · the scoped refresh · the live queue · path copy · the documented spec)
**+ §1-20 the studio redesign, second field report** (left = 프롬프트/OUTPUT tabs with ONE style
edited in place and the character view · centre = 1장/배치/잡 히스토리 with the reservation queue
(entries jobs) · streaming previews · folder grid with drags · visible group-by and 부족분 →
reservations; plan `~/.claude/plans/zesty-dazzling-lagoon.md`) **+ §1-21 the third field report**
(tabs that read as tabs · characters picked in one place, casts gone · batch = queue only, results
as history fold-outs · no window.prompt · draggable character folders · click-select folder grid ·
token-chip grouping with 전체/그룹별 · the LRU blob cache fix · one keep-alive NAI client)
**+ §1-22 the fourth field report** (character column as list→editor · references as picture
cards with sliders, every upload a real bucketed PNG, bad references skipped not fatal · toasts ·
foldable style editor · cheap preset delete) **+ §1-23** (studio_generate waits and streams each
image into the chat · session loop flushes side events mid-tool · panel adopts agent-started jobs ·
default model, bogus model refused once · artifacts retired, inline `![](path)` with path
normalization · splitter clamp measures siblings) **+ §1-24** (검수 tab · 애셋 채택 and 봇에 반영
only in selected/ · agent → 검수 via studio_open and strip buttons · 중단 cancels the batch ·
per-panel collapse toggles · live job section in the batch tab) **+ §1-25** (log file on disk +
noise cut · bulk asset/script proposals · one card write for many assets)
**+ §1-26 the files/studio field report** (studio_v2: config/ + output/ two-tier layout with a
boot migration and path canon on every door · filebar icons + fold-out search · right-click
rename/copy/paste (`/files/copy`) · internal drag-move · the corner upload overlay with a real
progress bar · '선택' → '‹ 뒤로' + a mode chip on the tab bar · NAI prompt tints + NAI tag
autocomplete (`/studio/tag-suggest`) · markdown tints on lorebook bodies · write_file refuses
projects/ · NAI torn-connection retry + a friendly RemoteProtocolError message · the realooc
old-name note) **+ §1-27** (중단 kills the running run_python subprocess · multi-line fragments
are a random one-line pool per image (the reference tool semantics, recursive, depth 10) · the splitter
re-clamps on container resize + an actual-overflow belt, so the agent pane can no longer sit
past the right edge) **+ §1-28** (the NSFW asset-generation pitfalls SKILL seeded from the
user's try-and-error notes · ucPreset 2 = None for real · batches globally serial (429 guard) ·
agent-made files show up without a manual 새로고침) **+ §1-29 the 17-item usability batch**
(2026-09-01; plan `~/.claude/plans/risu-elf-async-melody.md`. Files: machinery default-hidden
behind ONE 숨김 파일 toggle (server filter, `hidden=1` reveals; sizes stay disk-truth) · a
document-level drop guard, so an OS file dropped on dead space no longer navigates the app away,
and the whole tree column is a drop target · count-pill inset + `scrollbar-gutter` · icon tree-head
(smoke finds them by title prefix) · tree multi-select (Ctrl/Shift) + right-click folder verbs
(two-menu delete confirm, no window.confirm) + tree keyboard Ctrl+C/X/V·Del · batched
`paths[]` move/copy/delete (one round trip, per-item failures reported, clash no longer aborts) ·
empty-space rubber-band in the centre (tree marquee ruled out: native dragstart wins). Studio:
Pillow server thumbnails (`/files/thumb`, ~360px WebP disk-cached by path+mtime+w under
`config/.studio/thumbs`, non-thumbable streams the original; **pillow joined requirements.in — 기존
설치는 재 setup**) + in-flight dedup + 45s/25s image timeouts + reserved-aspect `phbox` cells +
IntersectionObserver lazy grids · mirror tints fixed for real (scrollbar-width compensation,
`padding-block` bands + `box-decoration-break: clone`, textarea-background capture) · the 잡
히스토리 tab REPLACED by the always-visible bottom strip (newest saves, live cell with step badge;
jobSection survives as the batch live box; adoption watcher relocated to a studio-level 5s tick) ·
scene cards keep 832/1216, memoised scene→thumb map, ± patches in place · the working scene gets a
ring + step bar and the submit row a one-segment-per-image bar with a client-EMA ETA; syncLive
diff-patches instead of rebuilding every 1.5s · 검수: flag clicks patch in place (the full-redraw
lag is gone), delimiter changes only re-split the chips (reload on pick), 대표 flag (exclusive per
group, implies 채택, takes the canonical name on export — `rep` written only when set so old
selection files keep their shape) + a 대표 gallery view, 못 읽음 as a warn badge, chat auto-folds
on entering 검수 and restores on leave (manual toggle wins) · one segCtl/colPicker component for
every column row (selCols persisted for the selector). Editors: regex / regex-out (CBS · $backrefs ·
HTML comments) / lua (island scanner: cross-line strings+comments, keywords lose inside them)
tint modes on the same mirror, 집중 편집 tinted too (dom↔hilite cycle is call-time-safe) · fragment
autocomplete offers folder-qualified keys (`<폴더/조각>` already resolved server-side; the popup
dims the folder; duplicate stems get a 중복 이름 badge; `<.../이름>` NOT adopted, consistent with
the the reference tool restraint list) · neutral '선택된 … 없음' empty-hints on the three pickers. Chat: the
whole agent panel takes drops — internal rows/cells/fragment cards attach as PATH chips (no
upload; the message says read_file/list_files), card assets ride a new `DRAG_ASSETS` payload as
NAME chips (fetch_assets), OS folders now walk in via collectDrop; sources advertise `copyMove`
and targets pick the cursor.) **+ §1-30 six §1-29-use follow-ups** (2026-09-02:
studio panel toggles = VS Code-style icons on the SHELL tab row beside the 에셋 badge
(`shell.setLayoutControls`; rails + the overlay button over the agent header retired - the
overlay was most of "the right panel is hard to adjust") + an invisible 4px apron each side of
every gutter · the 검수 grouping rule folds into ONE `규칙:` button opening a popover, and its
token chips MULTI-select (1-2-3.webp groups by 1, by 2, or by 1+2 - the pattern captures each
selected position and the backend `_group_key` joins `t1+t2` composites; legacy `tokenIndex`
saves fold into `tokens[]`) · the OUTPUT tree carries the file tab's right-click folder verbs
(새 폴더 · rename · copy/cut/paste · path · zip · two-menu delete) · the files tab select-all
icon toggles to deselect and the empty-space menu gains 선택 해제.)
(gate ALL GREEN; the minor went up so the version gate trips when it ships). **Staged on the test server
2026-08-30 night AT §1-25 (= §1-19~24 included): service stopped → backup `data-backup-20260830-s120`
(11,358 files) → app/*.py + seeds/studio-image-ops.md + tools/probe_nai.py + requirements.in scp'd,
msgpack 1.1.0 pip-installed into the bundled interpreter, the 0.11.0 dev bundle refreshed in
`data/plugin/` (712,599 B served at `/plugin.js`) → `/health` 0.11.0 · 12 workspaces ·
`/studio/status` charref:true · `?limit=` works · `/studio/job/preview` answers. **The streaming
endpoint is now MEASURED from this codebase** (two live probe jobs, tier 3, 0 Anlas): an entries-v2
job generated through `/ai/generate-image-stream` with no fallback warn, and a 28-step run showed
intermediate frames arriving per step (rev 3→27, step 2/28→26/28, preview b64 12.8→17.5 KB) through
the rev-gated poll before the final file saved. The cast label fills the filename
(프로브-probe-…), a castless entry collapses the field (probe2-…). Probe leftovers live in
`studio/images/스테이징프로브/` (2 images). The user reinstalls the dev plugin once from
`/plugin.js` (the `+` check still reads the committed 0.10.0 bundle). Still unmeasured live: a
mixed-cast multi-entry batch from the panel.** Released = **v0.10.0 BETA** (§1-16 the edit-session lifecycle: leave guard, 변경 취소, write verification, snapshot kinds - **schema 13**; the minor went up because `/workspace/dirty`, the reset payloads and the `kind` column mean the backend and the plugin go together, so **the version gate trips**: update the backend, then press `+` on the plugin in RisuAI) (§1-15 any chat opens from the picker · §1-14 the repo goes English · §1-13 3-way merge on reopen · §1-12 an intermediate cache blocking the connection (POST probe, no-store) · §1-11 one web-search tool card with three options · §1-10 built-in search measured, mobile, plugin-reload diagnosis · §1-9 search · §1-8 round 10 · §1-7 · §1-6 · §1-5; the docs/07 planning is still pending) — gate ALL GREEN. 0.7.0 changes the minor, so **the version gate trips**: raise the backend and the plugin on the RisuAI side has to be raised with `+` as well (the header says so).

**Deployment state (2026-08-25 21:01 `deploy.ps1`, verified in a new SSH session)**:

| Where | What | Notes |
|---|---|---|
| the test server **running** | **0.11.0 (unreleased, STAGED 2026-08-30)** — scp of `app/*.py` + seeds + tools + the dev plugin bundle into `data/plugin/` (served at `/plugin.js`); service stopped, `data` backed up to `data-backup-20260830-space` (11,263 files), then the space_v1 boot migration verified: manifest 1,868 moves = the pre-inventory exactly, 0 left in the old workspaces, 34 original/ files untouched, Korean bot folders intact on disk, `/health` 0.11.0 + space path, `/diag migrated:true`, `/studio/status charref:true`. Trap found: remote `pyserver\tools` was a 20KB FILE from the 2026-08-29 staging (scp'd without the dir) — deleted, mkdir, re-sent. The user installs the 0.11.0 dev plugin once from the backend's `/plugin.js` (the `+` check reads the committed 0.10.0 bundle). Previously: **0.10.0 BETA** (2026-08-30, `/update/apply` from the release (after a staging round of the same code by scp) -> new SSH session `/health` 0.10.0 `agentReady:true` `codexEnabled:true`, 12 workspaces; schema 13 backfill verified live (chat auto 9, card auto 2 / user 1); `data-backup-20260830` was taken with the service stopped before the schema migration. The user still has to press `+` on the plugin - the minor went up, so the version gate holds the panel until then). That update overwrote the 2026-08-29 asset-studio staging (scp of `app/*.py` + seeds + a dev plugin build into `data/plugin/`, unreleased) — the studio code lives only on this branch again, while that machine’s `data/studio` (characters/ included) is still on disk. 0.9.6 was (2026-08-29, `/update/apply` → new SSH session `/health` 0.9.6 `agentReady:true` `codexEnabled:true`, 10 workspaces intact). 0.9.5 was (2026-08-29, `/update/apply` → `/health` 0.9.5 `agentReady:true`). 0.8.3 was (evening of 2026-08-28, `/update/apply` → `/health` 0.8.3 `agentReady:true`; the user's setting, which had been `provider=native`, was migrated to **mode=native** — measured remotely via `/websearch/test`: on the general agent glm-5.3-flash@ollama.com, **the Ollama cloud web_search API in 1.4 s**, a result list (including the release page body), `nativeShape=ollama` remembered). 0.8.2 was (2026-08-28, `/update/apply` → `/health` 0.8.2; confirmed `native` added to the `/websearch` provider list). 0.8.1 was (2026-08-27 23:20, `/update/apply`; `/websearch` duckduckgo and the search test OK, 9 skills seeded). 0.8.0 was (22:05). 0.7.2 was (21:45; skill default migration, POST blob verified). 0.7.1 was (21:08, the same way; `/config/test` `ok:true toolCalls:1`, hook skill seeding confirmed). 0.7.0 was (2026-08-27 20:33 — I ran `curl -X POST /update/apply` over loopback via ssh → the updater fetched the GitHub asset, installed it and restarted NSSM; new session `/health` 0.7.0 `agentReady:true`; the user only has to press `+` on the plugin in RisuAI). Before that, 0.5.2 — clean install at `D:\code\risu-hina`, **NSSM service `RisuHina`** (`cmd.exe /c start.bat 6020`, Automatic, the same way as ActiveRecall and risuai). On the night of 2026-08-26, over ssh: removed the damaged `pyserver\python` → unpacked the 0.5.2 zip over the folder (keeping `data/`) → `nssm stop/start` → confirmed `/health` 0.5.2 `agentReady:true` | Old data at `D:\code\risu-elf-backup\data` (**not migrated** — to move it, stop the service first; the first startup adopts `risuelf.db→risuhina.db`) |
| the test server config | `pocketrisu.savePath = D:\code\risu-nodeonly\Risuai-NodeOnly\save` → `/diag` `fastPath:true, serverWrite:true` | Reads the PocketRisu on the same PC directly through SQLite |
| GitHub releases | **v0.9.6 · BETA Latest** (2026-08-29, commit `1abd018` — plugin-only change; the backend moved by its version number alone, so the patch level does not trip the gate and `+` on the plugin is enough) · v0.9.5 (2026-08-29, commit `cc7f403`) · v0.9.4 · v0.9.3 · v0.9.2 · v0.9.1 · v0.9.0 · v0.8.4 · v0.8.3 (2026-08-28, commit `32dca6e`) · v0.8.2 (commit `28a2073`) · v0.8.1 (2026-08-27 23:19) · v0.8.0 · v0.7.2 · v0.7.1 · v0.7.0 (2026-08-27 20:32, 4 assets, done by me directly with `gh release create` — it went through even in auto mode; the notes go in the scratchpad because `tools/bundle.py` empties `release/`) · v0.6.2 · v0.6.1 · v0.6.0 · v0.5.2 · … · v0.1.0 | `gh release create` is blocked by the auto-mode classifier — in manual permission mode I run it myself (0.3.1, 0.3.2). the test server has 0.3.2 deployed and verified, and the raw URL is 0.3.2 too |
| Plugin installed in RisuAI | **0.3.1 has to be reinstalled by hand once** — the installed copy's `//@update-url` is a release URL with no CORS, so `+` never appears (docs/04 B.4) | After that it is the raw URL, so `+` appears |

**0.3.2 (night of 2026-08-25)** — first real use: 312 images for a bot in the PC browser (risu.xyz) in 0.6 s, 2980 images for `office counseling` on the iPhone (risu.xyz) in 5.3 s, all `fast=N` (cache hits in the PocketRisu `risuai.db` on the same PC, zero browser transfer). The user suspected "it read them as if connected from PocketRisu" → confirmed the bytes are identical since the key is SHA-256, then made `assets.store_bytes` verify **key hash = byte hash** (rejecting regardless of origin) and made the sync line state the origin (PocketRisu DB / hub / this browser) (docs/04 E.2). The fast path is read-only, and writes always go only to the connected client.

**0.3.1 (night of 2026-08-25)** — the real reason `+` never appeared was not "same version" but **CORS**: RisuAI reads `//@update-url` with a browser `fetch`, and the redirect response from the release URL carries no CORS header. Changed `//@update-url` to
`https://raw.githubusercontent.com/nilsonwhang3-spec/risu-hina/master/plugin/Risu.Hina.Plugin.js`, and made `tools/bundle.py` write that file into the repository (included in the release commit). In the backend code only VERSION changed.

**+ §1-61 (2026-09-06, 0.14.8) - lorebook folders are folders in RisuAI too**. The report: a folder the agent made showed up in Risu Hina's tree but not in RisuAI after 반영 - RisuAI treats the entry as `mode: none`/normal, and the only way out was RisuAI's own editor plus moving members one by one. Cause: RisuAI recognises a folder ONLY as a lorebook entry with `mode: 'folder'` (its `key` is the id members name in `folder`, its `comment` the name), and neither `propose_lore_add` nor `propose_lore_edit` could set `mode`, while the panel's tree grouped by the members' `folder` value alone - so a "folder" existed here that RisuAI had never been told about. Now: (1) `store.LORE_MODES` / `lore_folder_key` / `lore_folder_entry`; `propose_lore_add(mode=...)` (default normal; `mode="folder"` makes the container - comment is the name, keys the id or a generated one, the proposal names it) and `propose_lore_edit(mode=...)` (`folder` converts an entry, generating an id if its key is empty; the summary says 폴더로 전환); `list_lore` says so. (2) The lorebook tab: 새 폴더 beside 새 항목; a folder row carries ✎ opening the folder's own editor (name, id, member count, 저장 / 일반 항목으로 / 삭제 with the member count in the confirm); an empty folder still has a row; members naming an id no folder entry has get a 폴더 만들기 button on their row that creates the missing container under that id; an entry's editor has 폴더로 전환. plugin_smoke `test_lore_folders`, test_studio `test_lore_folder_entry`.

**+ §1-60 (2026-09-06, 0.14.8) - the review grid no longer jumps on a phone**. The report: scrolling the 검수 grid on the phone, past a point "the next picture jumps to the top". Cause: §1-55 drops a thumbnail's `<img>` when its cell scrolls 600px away and fetches it again on return, and the review grid sizes cells by the picture (`.selgrid .assetpic { aspect-ratio: auto; min-height: 60px }`) - so `loadThumb`'s unload (`clear(mount)`) collapsed the cell to 60px and the reload grew it back. Every unload ABOVE the viewport moved the page by the difference, and iOS Safari has no scroll anchoring to absorb it (the file grids were spared: `workspaceImage` already freezes its box, the selector's own loader did not). Now the picture's natural ratio is pinned on the cell as an inline `aspect-ratio` on load and survives the clear; a cell dropped before its picture ever finished loading freezes at its current size instead. Plugin only; visible after the next release and `+`.

**+ §1-59 (2026-09-06, 0.14.7) - inpaint: the ghost was the mask**. The report: two §1-57
results (`인페인트실패_Mibu Sayaka-*.png`, `composite=feather, paddingPx 46, featherPx 32`) showed the
original shining through the repaint inside the box, one of them with a face where an arm was asked
for. Measured against the service (docs/09 §7c addendum, ten `infill` calls on a 832×1216 source,
0 Anlas): **a mask rectangle whose edges are not multiples of 8 comes back with a grey frame along the
edge and the original ghosted through the repaint - every time**; the same request with the edges
snapped to the 8px latent grid is clean, with the overlay on or off, with or without
`inpaintImg2ImgStrength`. So (1) `studio.make_mask` snaps every rectangle OUTWARD to 8
(`MASK_SNAP`, `_box_pixels(snap=)`) and the feather path keeps the server overlay **ON** again
(outside the generation mask the bytes are the original's - the §1-57 "overlay off" reasoning was
wrong about the cause; both are clean once aligned). (2) The blend geometry was translucent by
construction: the old mask blurred the box in place, so the box EDGE sat at 50% and a 133px box never
reached 90% at its centre. Now `feather_px` is the σ of the edge, the blend rectangle is the box grown
by 2σ (0.98 at the box edge) and `padding_px` is forced to ≥ 3.7σ (`FEATHER_REACH`) so the thin seam
the service leaves along the generation mask's edge (seen in every aligned run) falls where the blend
is ≈0. Defaults at 1024: σ 12, padding 46. (3) A fix sent alone ("anatomically correct female left
arm…") costs the model the scene: `studio.inherit_recipe` puts the fix IN FRONT of the source PNG's
own `Comment` prompt/uc, carries its sampler settings and `char_captions`, and switches the
quality/UC merges off (the base text already holds them; the DEFAULTS' Heavy preset had been putting
`nsfw` into the negative of an NSFW repaint). `inherit=False` sends the fix alone; a PNG without a
recipe falls back to our `hina-params` sidecar and the record says `inherited: false`. (4) The
feather re-save dropped the service's `Comment`; `nai.png_text_chunks` carries it (and Source,
Software, Title, Description) into the composite, so an inpaint result reads back with `nai.recipe`
and a second inpaint on it inherits `basePrompt` from `hina-params` rather than the stacked text.
`nai.infill` also sends the web's `inpaintImg2ImgStrength` (the new `strength`, default 1.0),
`noise 0`, `deliberate_euler_ancestral_bug false`, `prefer_brownian true`; `nai.inpaint_model` maps
`nai-diffusion-5-curated` to `nai-diffusion-4-5-curated-inpainting` (there is no v5 curated
inpainter). `studio_inpaint` (agent) and `POST /studio/inpaint` take `inherit` / `strength`; the
tool's docstring now says the prompt is the fix only and the box should be generous. test_studio:
snap outward + clamp, `feather_defaults` reach, overlay ON, grid-aligned generation mask, blend ≥ 0.98
at the box edge and ≤ 0.05 at the seam, a small box fully repainted, Comment surviving the composite,
inheritance (fix in front, caller params win, merges off, `basePrompt` recorded), `inherit=False`, the
server path's mask on the grid too. Verified with the real service on `characters/히나.png` (feather
default, fix "closed eyes, open mouth, laughing"): clean face, no frame, no seam, watercolor style
kept.

**+ §1-58 (2026-09-06, 0.14.6) - the batch that would not leave, and a folder picker that is
a tree**: (1) after a network error the 배치 tab kept the job on screen for good and 취소 did
nothing: `pollJob`'s tick ENDED the poll on the first failed fetch and left `S.jobId` set, and the
5s scan skipped `loadJobs` while a job id was set. Now a failed tick keeps polling (a notice after
8 misses), a 404/empty answer forgets the job, `loadJobs` reconciles the job on screen against the
server's list (absent → forgotten with a notice; finished → the normal finish path, `finishJob`;
running without a poll → adopted), the scan re-reads the list whenever the poll is not alive, and
취소 awaits the cancel and then reconciles the same way. (2) 검수할 폴더 (다른 폴더 열기) was a flat
list of every folder path - two thousand pictures under the studio made it unusable. It is a tree
now (`treeRow`, top two levels open, a folder with no pictures of its own is dimmed and only
unfolds) with a filter box that opens every folder on the way to a match; the count is the folder
and everything below it.

**+ §1-57 (2026-09-06, 0.14.6) - inpaint with a feathered edge**: the report (with the
analysis): a wider box still showed the same rectangle outline, because NovelAI's
`add_original_image` pastes the original back along the HARD mask edge inside the returned
bytes - nothing done afterwards can soften it. `studio.inpaint` now runs a dual-mask path
(`composite="feather"`, default): the GENERATION mask is the boxes grown by `padding_px` (default
~4.5% of the short side, 24..96) so the model sees its surroundings, sent with the overlay OFF
(`nai.infill(..., add_original=False)`); the whole frame comes back and is composited over the
original with a BLEND mask - the boxes themselves, one L-mode mask for all boxes blurred ONCE with
`GaussianBlur(feather_px)` (default ~2.5%, 12..64). The API gets a flattened RGB frame; the
composite happens in the original's mode, so an RGBA sprite keeps its alpha and every pixel away
from the boxes stays byte-identical. `composite="server"` keeps the old hard overlay; without
Pillow the feather request falls back to it and the record says so (`composite`, `paddingPx`,
`featherPx` in the PNG recipe). `studio_inpaint` (agent) and `POST /studio/inpaint` take
`padding_px` / `feather_px` / `composite`. test_studio `test_inpaint_feather` (fake NovelAI,
last because it needs Pillow): overlay off, generation mask grown, far pixel identical with alpha,
centre = the frame, a monotonic gradient across the edge, an L blend mask with mid-values, and the
server mode unchanged.

**+ §1-56 (2026-09-06, 0.14.5) - one turn per session: a lost connection no longer forks the
conversation**. The report: after a network error, "계속 진행해줘" redid the PREVIOUS job instead
of the last instruction. The log (15:15:28 `POST /chat`, 15:18:03 `agent chat failed Load failed`,
no `agent turn` line, 15:18:13 the re-sent prompt, 15:21:12 its completion) shows why: the phone's
fetch died but the backend turn kept running; the re-sent prompt started a SECOND turn from a
history that had never heard the first; and when the zombie finally died, `_save_partial_history`
appended its stale prompt + "(이 턴은 완료되지 못했습니다)" on top of the newer history - the next
turn's most recent user message was the OLD one. Now `run()` records the active turn per session
(`_ACTIVE`); a new turn calls `stop()` on it and waits (≤20s) for its partial save, so the cut-off
prompt is in the history the new turn reads; a partial save whose turn was superseded (a newer
history row exists since it started) is skipped and logged; a cancelled/dropped turn logs `agent
turn cut off` instead of nothing. The panel says after a dropped fetch that the backend may still
be working and that the next message stops it and keeps the lost request. test_compact covers the
wait, the flag and both partial-save cases.

**+ §1-55 (2026-09-06, 0.14.5) - iPhone memory: the whole plugin on a budget**. The phone kept
reloading (`plugin boot` at 15:40:46 / 15:41:07 / 15:41:30 / 15:42:09 in the staging log, iOS 18.7).
What the log showed right after each boot: **`GET /session -> 200 1337ms 164249KB`** - the agent
panel downloaded 164MB of JSON per open. `session.messages()` returned every `agent_messages` row,
and the `history` rows (the pydantic-ai wire form saved after EVERY turn, 87 rows / 139MB for the
active session, 236 rows / 218MB in the DB) came along; the plugin rendered user/assistant and threw
the rest away. Only the newest history row is ever read back. Fixes, by group:
(1) **backend**: `messages()` returns user/assistant only, takes `limit` (the LAST n) and the reply
carries `messagesTotal`; `prune_history()` keeps the newest two snapshots per session after every
save; **schema 14** prunes every session once and VACUUMs (both logged). The panel asks for 40 on a
phone / 200 elsewhere and offers "이전 메시지 N개 더 보기".
(2) **pictures** (`blobimg.ts`): the object-URL cache is capped in BYTES (24MB phone / 256MB desktop)
as well as count; an evicted URL is revoked at once unless a connected `<img>` still shows it (then
30s); the defensive byte copy is gone; the IntersectionObserver map is a WeakMap; and `watchImage()`
gives every grid cell a picture that follows the viewport - fetched within 600px of it and, on a
phone, DROPPED when it scrolls far away (the decoded bitmap is the real cost: a 20KB thumb is ~700KB
decoded). Wired into the studio folder grid (which fetched every ORIGINAL in the folder, eagerly -
the single worst line), 검수, the files grid, the assets tab (its private 400-entry full-size cache
is gone; it rides the same budget under `asset:` keys), the strip and the reference cards (720px
thumbs). `char-edit`'s audit reads PNG headers through the new `POST /files/stat` instead of
downloading each multi-MB reference.
(3) **studio**: the live preview is ONE object URL shared by its three `<img>`s instead of a base64
data URL rebuilt per 0.8s poll and decoded three times; a phone asks `/studio/job/preview?w=512`
and gets a WebP (~20-40KB, cached per rev with the frame); `releasePreview()` lets the held frame go
once the finished file shows (and 20s after the job in any case).
(4) **DOM and timers**: `pollWhileVisible()` (dom.ts) replaces `setInterval` for the studio's 5s
scan, the preview and job polls, the codex login poll and the permit poll - all pause while the
page is hidden and the studio ones skip ticks while another tab shows (closing the panel now calls
`noteStudioLeft()`); streamed prose is re-rendered at most every 120ms, not per token; the agent log
folds entries past 60 (phone) / 300; `resetAgentPane()` destroys the old panel (abort, clock,
DOM); the NDJSON reader is cancelled on abort; splitter ResizeObservers disconnect once their split
left the page, hilite's is one-per-textarea and self-disconnecting, TurnList has `destroy()`; on a
phone a content tab left alone for 60s gives its DOM back (rebuilt on the next visit).
(5) **telemetry**: `mem` lines every 30s on a phone (blob count/MB, images, DOM nodes, agent log
length, running polls, heap where Chrome offers it) and in ⚙ → 진단 정보; the boot line carries
`sinceHideS` (seconds since the previous `pagehide`, from localStorage) and `phone`. Tests:
test_compact (messages/limit/prune/migration), test_http (`/files/stat`), test_studio (scaled
preview, last because it needs Pillow). Deferred: virtualising the 검수 grid's DOM (lazy+unload made
the pictures cheap; the cells themselves are text).

**+ §1-54 (2026-09-06, unreleased) - iPhone, the agent pane wider than the screen**: in the
stacked (≤760px) layout nothing capped the pane's width, so a code block, a long path, a tool
card or a wide table pushed it past the viewport and pinch-zoom could not bring it back. The
mobile block now caps `.right`/`.agentpanel`/`.agentlog` at 100vw with overflow-x hidden, makes
every child `max-width: 100%`, wraps text anywhere, and turns pre/code/table into wrapping,
in-place-scrolling blocks; the composer's textarea is `min-width: 0`.

**+ §1-53 (2026-09-06, unreleased) - iPhone**: (1) the send button: a tap blurred the textarea,
the keyboard closed, the layout shifted and the click landed nowhere - `mousedown` keeps focus
(preventDefault) and `touchend` submits directly; (2) "검수에 들어가면 계속 리셋": the likeliest
cause is iOS reloading the page when the tab runs out of memory - the blob cache held up to 600
object URLs of 720px thumbs. `blobimg.smallScreen()` (≤760px, or coarse pointer ≤1024px) caps
the cache at 90 and the 검수 thumbs at 360px; (3) to SEE it in the log: the plugin now posts
`plugin boot` with the navigation type (reload / back_forward / navigate), UA, viewport and
deviceMemory, plus `uncaught error`, `unhandled rejection` and `pagehide` - a phone that
reloads shows as `pagehide` followed by `plugin boot navigation=reload` in
`data/logs/risuhina.log` (⚙ → 정보 · 로그).

**+ §1-52 (2026-09-06, unreleased) - the default name rule with fallbacks**: why a rule at all:
the selector groups candidates of one scene, and the name is the only thing every image
carries; the rule reads what our template writes (`{character}-{emotion}-{stamp}-{n}`). It
used to return None for anything else (one token, a `-fix` suffix, `a--b--c.2`), which put the
file in 못 읽음 - hidden from the groups. `_parse_default` now falls back in order: (1) stamp →
[character-][emotion-]stamp[-n] as before (legacy first/last); (2) no stamp → strip the " (N)"
copy suffix and a trailing sequence number in any spelling (-N _N .N " N"), character = first
`-` token, emotion = the rest joined; (3) no `-` → the whole stem is the emotion, a group of its
own. Never 못 읽음 under the default rule (a user regex that misses still reports). Tests in
test_studio.py (copy suffix, double hyphens + dotted number, emotion_N, camera names).

**+ §1-51 (2026-09-06, after 0.14.3, unreleased)**: (1) 검수 tools row: AI 재검수 / 제안 N건 모두
적용 / 제안 지우기 are icon buttons (🔍 · ✔ N · 🧹, `aria-label` + title carry the words); (2) the
chat's image/viewed strips go ABOVE the "…중입니다" row like text (a strip under it read as
"stopped"); (3) `studio.inpaint` saves under the SOURCE name - save_image's never-overwrite
makes `이름 (2).png` in the same folder, which the 검수 parser reads into the same group; the
old `-fix` suffix produced a name the token rule could not read, so the result never showed;
(4) in 검수 a click on the picture opens it in the artifact modal (the flags are the buttons
under it; the picture no longer toggles 채택).

**+ §1-50 (2026-09-06, unreleased)**: (1) the studio's `refresh()` (both columns) also waits
for blur while a field in the studio has focus - §1-49 guarded only drawLeft, and an AGENT
batch's `images` events go through touchFiles (not touchQuiet), so every image re-ran the whole
refresh; (2) an **Anlas meter** on the shell tab row beside the layout toggles (`anlasmeter`,
warn under 200, click = re-read; loadStatus updates it, a finished batch calls loadStatus);
(3) "다시 진행해" redoing an earlier turn: the INSTRUCTIONS say 이어서 means the LAST request and
older turns are done work, the 계속 이어서 button's text says the same, and the drop-fallback
note now says its list is of already-handled requests, not a to-do list.

**+ §1-49 (2026-09-06, after 0.14.2, unreleased)**: (1) the agent panel says "대화를 불러오는
중입니다…" while the session loads; (2) the artifact modal is bounded (88vw/1200px, 90vh, the
head stays put) and has a worded "닫기 (Esc)" beside the ✕; (3) a turn that ends on a question
("이대로 진행할까요?") gets quick replies 네, 진행해 주세요 / 아니요 (typed replies, nothing is
approved by them), and the INSTRUCTIONS say to stage the proposal before asking so the card is
there; (4) the studio's left column is not rebuilt while a field in it has focus (a batch
re-rendered it per image and ate keystrokes) - the redraw waits for blur.

**+ §1-48 (2026-09-06, unreleased)**: files that land in a 검수 folder while it is on screen
were not shown ("재생성/inpaint 후 `이름 (3).png` 이 검수기에 안 나타남"): the grid served its
cached groups until filesRev moved, and an agent inpaint / a script copy / a batch adopted as
S.jobId never moved it in time. `selector.pollGroups()` re-reads the folder from the studio's
5s tick whenever 검수 is showing (also while a batch runs) and redraws only when the set of
files or their mtimes changed, keeping flags the user just clicked. `studio_inpaint` now
pushes an `images` event like a batch does. (The backend parses `…-1 (3).png` correctly -
the never-overwrite suffix is stripped before the token rule.)

**+ §1-47 (2026-09-06, unreleased) - 고급 설정 (공통)**: a foldable card at the bottom of ⚙ →
에이전트 (`buildAdvancedCard`, folded by default) with six per-turn cost knobs, each with a
Korean explanation and "blank = recommended": `historyBudgetChars` 120000, `pruneKeepTurns` 2,
`pruneClipChars` 600, `maxRequestsPerTurn` 40, `maxToolCallsPerTurn` 30, `maxInputTokensPerTurn`
0 (= off). The last three become pydantic-ai `UsageLimits` (`agent.turn_limits()`, passed to
`run_stream_events`); exceeding one ends the turn with a message naming the card. The card
shows a live simulation (요청 1회 ≈ 15K fixed + budget/2; 보통 턴 = × measured average
requests; 최악 턴 = × the request cap; the input cap's position) and a 실측 line from the new
`GET /agent/usage?turns=30` (avg/max input, requests, per-request, tool calls, cache share).
`prune_tool_parts` reads its numbers from config. Also §1-46's follow-ups: a stopped turn keeps
the pruned history; the 240K→120K budget migration `cfg_history_120k` (runs before the older
maxTokens marker's early return).

**+ §1-46 (2026-09-06, after 0.14.1, unreleased)**: (1) the agent asks before regenerating:
the "Seeing images" rule now says look → report what was seen and the one change → wait for
the user; an autonomous loop only when the user explicitly asked for one ("알아서 고쳐").
`seeds/vision-loop.md` says the same (existing installs keep their seeded copy - the built-in
rule governs anyway). (2) 검수 tools row gets **AI 재검수**: `state.requestPrompt(text)` →
agentpane.ts types it into the one panel (`AgentPanel.sendText`; a toast when a turn is
running) - the prompt asks for review_folder → suggest_selection with flags untouched.

**+ §1-45 (2026-09-06, → v0.14.1)**: the centre panel's armed delete label ("정말? (N)") was
invisible - `button.iconbtn` (transparent, later in the sheet) outranked `button.danger`; a
`button.iconbtn.danger` rule paints it red. Released as 0.14.1 with §1-43/§1-44.

**+ §1-44 (2026-09-06, the 8M-token turns and 중단)**: measured on <server>: one session's
stored history had grown to 104MB (694 messages, 178 run_python calls), turns of 7-30 model
requests billed 5-14M input tokens each, and the log showed `history compaction failed:
… finish_reason 'content_filter: PROHIBITED_CONTENT'` on EVERY turn - Gemini refused to
summarise the adult transcript, so nothing was ever compacted and each request carried the
whole session. Fix in `agent.compact_history`, three stages: (1) `prune_tool_parts` clips tool
returns and oversized call args older than the last 2 user turns to 600 chars every turn (no
model; dict args stay dicts); (2) the model summary as before; (3) when the summary fails,
`_drop_turns` drops whole turns from the front with a plain list of the dropped requests, so
the budget (`agent.historyBudgetChars`, 240K) holds without a model. Whatever changed lands
in COMPACTED and is stored. `usage.cacheRead` is recorded beside input/output so the ledger
says how much of the input was cached. 중단: the plugin's abort alone reached the backend
only at the turn's next write (a proxy keeps the upstream open), so a batch ran one more
image and a silent tool never heard it. New `POST /agent/stop {sessionId}` (`session.stop`):
flags the session, kills its script, cancels every batch its tools started (`note_job` in
`_studio_generate_one`), and the run loop raises `TurnStopped` within a second. The plugin's
중단 posts it before aborting the fetch. Test `tests/test_compact.py` in the gate.

**+ §1-43 (2026-09-06, field report after 0.14.0, 5 items)**: (1) the vision card hides the
주소 field when a key is picked from the list (the key's own address applies; the card saves
`helperBaseUrl: ''`); (2) the web-search and vision cards are FOLDABLE (`foldableCard` in
presets.ts, heading toggles, folded by default, choice remembered per card in localStorage);
(3) the artifact viewer is a MODAL (`ui/artifact.ts` → `dom.modal`, class `artifactmodal`) instead
of an overlay parked in the active tab's centre: a preview the agent opened no longer sits on
top of 검수 ("파일이 열려 있을 때 검수가 안 열림"), and it is the one way anything is shown large
- the files tab's 카드로 크게 보기, the chat strips, the reopen chip, and now the assets tab;
`remountArtifact` is a no-op kept for the shell; (4) 검수 no longer folds the agent pane
automatically (`autoRight` removed from studio/index.ts - the manual toggles are the only fold);
(5) the 에셋 tab's grid cells get a `⤢ 크게` button and a zoom-in cursor on the picture: the asset
at full size in the same modal (bytes from the store via `thumbBytes`, passed as a ready `<img>`
through the new `ArtifactSpec.node`). Smoke: the viewer checks target `.modalback .artifactview`
and close through the modal's ✕. Plugin-only round - nothing to stage on the backend.

**+ §1-42 (2026-09-06, 0.14.0 - the vision tool; plan `~/.claude/plans/serialized-watching-boole.md`,
design `docs/10-vision-tool.md`)**: the agent can LOOK at images. `app/vision.py` mirrors
websearch.py: modes native (the agent's own model sees the picture via `ToolReturn` +
`BinaryImage`, gated on a two-colour-PNG probe remembered as `vision.nativeProbe`) / helper (any
OpenAI-compatible vision endpoint, `image_url` data URIs, key via `keys.resolve`, loopback needs
none) / off (numbers only). Tools `view_image`, `compare_images`, `image_metrics` (Pillow:
brightness · contrast · sharpness · letterbox · dhash near-duplicates · NAI recipe; header-only
dims without Pillow), `review_folder` (groups + numbers + helper JSON verdicts or attached
pictures), `suggest_selection` (→ `studio.merge_suggestions`, a `suggest {verdict, reason, by, at}`
per file beside the flags; `write_selection` preserves it). Refusals (`is_refusal`: HTTP safety
bodies, finish reasons, blockReason, empty answers, EN/KO sentences) degrade to `VISION REFUSED`
+ numbers; the INSTRUCTIONS "Seeing images" bullet says never to describe an unseen image.
History hygiene: `scrub_history` before both persists, `_msg_chars`/`_msg_text`/`_short`
image-aware, `reset_turn` per turn. Routes `GET /vision`, `POST /vision/test`; config
`vision.*`; `"vision"` in the capability flags. Panel: `buildVisionCard` after the web-search
card; `viewed` and `suggestions` stream events; 검수 `.sugline` badges with 적용/× and the bulk
`제안 N건 모두 적용`/`제안 지우기`; TOOL_GLYPH entries. Skill seed `vision-loop.md` (보고 조정하기,
SEED_KEY v7). Tests: `tests/test_vision.py` (gate), test_http vision checks, smoke card + badge
checks. MINOR (0.14.0): backend and plugin go together. **Not measured with real vision models
yet** - the manual checklist is in docs/10 §Verification. Also in this round, from a field
report ("AI 창의 썸네일이 반복된다 / 새 에셋을 만들었다는데 옛 파일만"): the panel's blob cache
keyed thumbnails by PATH alone, so a file rewritten under the same name kept its old picture
until a reload - `blobimg.evictBlob(paths)` on every `images` event and studio `touchQuiet`,
and `studio.group()` items carry `modified` (mtime) which the selector stamps into the cache
key. (Since 0.13.1 `save_image` never overwrites, so the second symptom was the same stale
picture, not a lost file.)

**+ §1-41 (2026-09-06, 0.13.3 - four more)**: ① **the agent's instructions are English** - the
whole `agent.INSTRUCTIONS` block and all 74 tool docstrings (spliced by function name from
the scratchpad `docstrings_en.py`; the Korean that remains is quoted UI wording, skill names
and example paths the model must reproduce verbatim), plus the `search` preset instruction.
The answer language rule stays (polite Korean). ② **deliverables go where they belong**: the
instructions name subfolders (`projects/<bot>/로어북/`, `보고서/`, `out/` only as the fallback,
`studio/output/<bot>/<topic>/` for images) and demand the exact path in the answer;
`write_file` accepts any path under THIS bot's project folder (other bots' stay read-only).
③ the 채택 없는 그룹 list folds at six names (`외 N개 · 펼치기`). ④ Delete in the left
프롬프트 editor opened "정말 삭제": the OUTPUT tree's key handler sits on the shared left
column - it now ignores the 프롬프트 tab and any key typed into an input/textarea.

**+ §1-40 (2026-09-06, 0.13.2 - six more)**: ① a `selected/` folder in 검수 shows the CHOSEN
images as a gallery (`selector.drawSelectedGallery`: 봇에 반영 over the whole folder, the empty
`.txt` slots listed, `inpaint/` one click away) instead of the group selector asking again.
② the OUTPUT tree multi-selects (Ctrl/Shift, `left-output.treeSel`, `visiblePaths`); the
context menu's 복사/잘라내기/내려받기/삭제 act on the set, Delete asks the two-menu confirm,
Escape collapses. ③ the chat's 검수 button opens the FLAT view with the flags on every image
(`requestOpenStudio(folder, 'all')` → `selector.setViewMode`). ④ 검수 ⇄ 썸네일 is one
segmented switch on both heads (`selector.viewSwitch`; the 정리 button and the grid's
← 검수/검수하기 buttons are gone). ⑤ in the 썸네일 grid a click shows the picture large above
the grid (`.bigpick`, 1024px thumb); double-click still opens the 1장 tab. ⑥ the 1장 tab's
per-batch result strip and the 배치 tab's live section under the submit are gone - the bottom
최근 생성 strip is the one list (`jobSection` no longer used by the batch tab).

**+ §1-39 (2026-09-06, 0.13.1 - the 17-item field report after 0.13.0)**: ① `state.files`
names an empty/odd listing reply instead of "Cannot read properties of null (reading 'areas')"
(+ `buildNodes` guard). ② the studio's 5s tick re-reads when `filesRev` moved (the agent's
card edits showed only on the next tab visit). ③ a style is edited on the LEFT only - the
picker's 수정 row (centre card editor) is gone. ④ the 1장 count + 생성 시작/취소 moved to the
left column (`center-single.buildRunControls`, `syncControls` tolerant of either half missing,
`jobTick` calls it). ⑤ the NSFW pitfalls skill is retired (seed removed, `RETIRED_SEEDS` +
`retire_once` sweeps existing installs; `studio_generate` no longer asks for it). ⑥ `skills.load`
on a disabled skill says "부르지 말 것". ⑦ `studio_plan`/`studio_generate` accept an ARRAY of
specs (each a job, in order; `_studio_generate_one`). ⑧ 검수 thumbnails at 720px
(`blobUrl {w}` → `/files/thumb?w=`), the files-tab preview at 1024px thumb instead of the
original bytes. ⑨ 채택/버림 are exclusive; the 대표 flag/view are retired. ⑩ 부족분 = a group
with no 채택 (not a preset comparison); the button says 부족분 다시 생성 예약. ⑪ `save_image`
never overwrites (`이름 (2).png`). ⑫ `_parse_default` reads stampless names
(`character-emotion-n`, `emotion-n`, `character-emotion`) instead of sending the whole folder
to 못 읽음. ⑬ 그룹마다 첫 장 removed. ⑭ the selector re-reads groups when `filesRev` moved
(`groupsRev`; the screen cached the old folder). ⑮ a 검수 button on the files-tab bar of any
folder with pictures.

**+ §1-38 (2026-09-06, 0.13.0)**: ① **Gemini 3 thought signatures.** A user hit `400 Function
call is missing a thought_signature in functionCall parts … default_api:list_lore, position 8`
on gemini-3.8-flash. Cause: Gemini's OpenAI-compatible endpoint returns
`extra_content.google.thought_signature` on every tool call and requires it back when the
history is replayed; pydantic-ai 2.33's OpenAI chat model has no code for the field, so the
second model call of any tool-using turn failed. Fix: `app/toolsigs.py` - `capture` reads the
field off plain responses and streamed deltas (a `_StreamProxy` that maps index→id for
signatures arriving on a later delta), `remember` keeps it by tool_call_id in the new
`tool_sigs` table (the history is persisted and replayed across turns/sessions; pruned after
30 days), `attach` puts it back on the request's assistant tool calls; wired in `agent._client`'s
existing `create` wrapper, chat/completions only. `tests/test_toolsigs.py` joins the gate. ②
**"제안 10 대기 … 이거 어케 함".** The bars counted every pending proposal of the bot; the
agent panel's approval card only ever listed the ACTIVE chat's, so proposals from other chats
or ended sessions piled up behind a number nobody could act on. `GET /actions?charKey=` lists
them all (with `chatKey`/`chatName`), `POST /actions/clear {charKey}` rejects them all, and the
chip is a button (`ui/pendingpop.ts`, `syncPendingChip` on both bars): a popover with per-row
거절 everywhere, 승인 where the proposal's chat is the open one, and 전체 거절. MINOR bump
(0.13.0): the plugin calls the new listing.

**+ §1-37 (2026-09-05, unreleased)**: multi-file delete from the row context menu - "press the
red button on the bar" pointed at a bar that had wrapped or scrolled away; the menu now opens
the tree's two-menu confirm (`정말 삭제 (N개)`) at the cursor and runs `runDelete`.

**+ §1-36 (2026-09-05, two more, unreleased)**: ① "1 in the workspace - but where?": the tab
badge no longer clears on opening the files tab; an unseen file keeps a red dot on its row and
on every folder above it in the tree (`TreeNode.dot`, `state.hasUnseenUnder`), and looking at
a folder (`selectTreeFolder` → `state.markOutputsSeenIn`) is what marks its files seen. ② the
bot's own folders are the default view: `onlyMine` defaults to true and the button offers
`전체 보기` (or `이 봇만` once everything shows); remembered in `hina.filesOnlyMine`.

**+ §1-35 (2026-09-05, three more, unreleased)**: ① `⚙ 요청 설정` is a third tool button
in the left 프롬프트 column (with 캐릭터 · 조각), gone from the 1장 and 배치 toolbars - the
request parameters belong with the material, not with whichever view is open. ② the centre
still would not shrink under a long history: `.split > .left { contain: inline-size }` -
the centre's floor is its `min-width` (260px) and nothing its content says; the strip fix
(§1-34) was one instance of the general rule. ③ Ctrl+C / Ctrl+X / Ctrl+V everywhere files
are listed: the files tab's centre list already had the keys but lost focus on the redraw
after every click (fixed like the tree: `drawCentre` refocuses the list; rows and cells
show `clipcut`/`clipcopy`); the studio gains ONE clipboard (`left-output.setClip/pasteIn/
clipClass`) used by the OUTPUT tree (`mount.onkeydown`, the selected folder; roots are not
cut) and the 정리 grid (its selection; Ctrl+V pastes into the open folder; Escape clears),
with `index.drawLeft` refocusing the selected row. Smoke: 요청 설정 is looked for in
`.explorer`.

**+ §1-34 (2026-09-05, four first-use reports on §1-33, unreleased)**: ① the bot portrait
blinked while assets synced - every settled emit rebuilt the picker and re-read the portrait
through the host bridge (initials → picture → initials); `tab-chats.loadPortrait` keeps ONE
decoded `<img>` per path and moves it into place on a rebuild. ② with 38 cells in the bottom
strip the centre went fixed-width and the agent gutter would not drag: `min-width:0` (§1-32)
did not stop the strip's 2254px intrinsic width from propagating through `.left` and
`.panel`; `.genstrip { contain: inline-size }` does (harness: centre 2254 → 950). ③ automatic
temp cleanup: `files.sweep_temp` (hina/<봇>/scratch older than 7 days, scripts older than 30,
`.part` fragments older than a day; deliverables and the studio never), `files.auto_clean`
reads `config workspace.autoClean {scratchDays, scriptsDays, everyHours}`, `main._auto_clean_loop`
runs it at boot and every 6h. ④ Ctrl+C / Ctrl+X in the tree did nothing visible: the click
that selected the row also rebuilt the tree, focus fell to `<body>`, and the key never reached
the tree; `drawTree` restores focus to the selected row, and the rows show the clipboard
(`clipcut` dims, `clipcopy` dashed) via `TreeNode.cls`. `test_files` covers the sweep.

**+ §1-33 (2026-09-05, unreleased — the file-space cleanup + a real-browser UI pass)**: the
user's two asks. (1) *Files.* The agent's `hina/<봇>/` is INTERNAL now: the files tab hides it
behind the one 숨김 toggle (`DEFAULT_AREAS` = projects·studio; `USER_AREAS` still says where
drops may land), the 임시 문서 virtual folder is gone (3,104 "documents" on the real install
= noise), and **deliverables live in `projects/<봇>/out/`** (`workspace.out_dir/out_rel`;
`write_out`, `write_artifact`, the charx build, the sandbox helper `risuhina.out()` via
`RISUHINA_OUT`, `clean_bot(["out"])`, the agent prompt + `write_file`'s one carve-out under
projects/, the panel's out/-watcher on `(projects|hina)/*/out/`). Boot migration **`out_v3`**
(`migrate_out_v3`, manifest `.hina/migration-out_v3.json`, `_move_tree` = never overwrite).
`write_out` keeps Hangul names (the ASCII `SAFE` made 보고서.md into `___.md`). `studio_generate`
without a folder lands in `studio/output/<봇폴더>/`. Files tab: **"이 봇만"** toggle
(`GET /files?bot=` answers `botFolder`; projects/·hina/ narrowed to it, persisted), the
three-line how-to paragraph folded into one line + `ⓘ 사용법`, a folder of pictures gets
**"검수 열기 (에셋 스튜디오)"** in its right-click menu (`openTabRequest='studio'` +
`requestOpenStudio`). (2) *검수 anywhere.* The studio pins folders outside OUTPUT
(`store.extraPaths` in `hina.studioExtraFolders`, `S.extraRoots` built from one prefix listing
each, `find()` searches every root); the OUTPUT tab shows them under **다른 폴더** with a
`폴더 열기…` picker (every space folder that directly holds pictures) and 목록에서 빼기; the
backend never cared (`_rel` passes projects/·hina/ through). (3) *The 검수 rule.* The summary
button says what it produced (`규칙: 자동 → 그룹 6`), the popover shows ANY file as the sample
(‹ ›), the tokens as a chip strip joined by the delimiter glyph with index badges, a 묶는 기준
segment for 자동 mode (감정 · 캐릭터 · 캐릭터+감정), and a live result line (그룹 N · 못 읽음 M,
plus "장마다 그룹 하나" when the rule is too fine); 못 읽음 is a button into the popover and the
unmatched section has 규칙 바꾸기. (4) *Layout, measured in the harness at 1254px.* The
selector toolbar is two rows (head: 정리 · path · rule · 못 읽음; tools: view · columns · bulk ·
애셋 채택), the path title no longer shouts (`.sectiontitle.path`, the uppercase turned v3 into
V3), columns default to **자동** (`auto-fill, minmax(190px,1fr)`; `selCols` 0). **The real
overflow bug**: two splitters each clamped its stored width against the OTHER's current one
(stored widths arrive async; a hidden panel measures 0), so tree 384 + agent 627 overflowed
a 1254px viewport by 37px and the agent pane sat past the edge. `splitter.ts` now keeps a
per-container registry, `applyAll` re-clamps the siblings, the belt measures overflow against
the nearest clipping ancestor / viewport (the split and its `.panel` both grow), a hidden
split (span 0) is left alone, observers watch the viewport + the split itself, and `shell.setTab`
re-clamps the shown split at 0/800ms (ResizeObservers only run while the tab is painted -
the harness in a background tab proved it). `reclamp()` is also called by the fold toggles.
Tab rows hide their scrollbar and `setTab` scrolls the lit tab into view (phone). Tests: the
smoke's files section seeds `projects/Parma Knights/out`, expects hina/ hidden and 이 봇만,
and reads chips by their `.idx` badge; `test_files` covers `out_dir`/`write_out`/`out_v3`.
Gate ALL GREEN (test_http re-run after the charx path fix). **Unreleased, not staged.**

**+ §1-32 (2026-09-03 night, 0.11.1)**: `.split` and the bottom `.genstrip`/`.striprow` carry
`min-width: 0` - a long strip of cells is a scroll container whose intrinsic width sized the
split's min-content, so the centre grew past the screen and pushed the agent pane off it · a
RUNNING asset sync emits with `state.emitReason = 'assetSync'` and the shell answers it with the
badge + an in-place swap of the picker's one `.assetsync` line (`tab-chats.refreshAssetSyncLine`)
instead of `renderActive()` - the 400ms full rebuild (portrait reload included) was the flicker
on the 선택 screen; settled syncs still emit plainly and take the full path.

**+ §1-31 the release round (2026-09-03)**: the agent's prompt and welcome follow the ACTIVE
TAB's half (`shell.activeHalf`: 봇 on a bot tab, 챗 on a chat tab; synced on every mount since
`load()` dedupes renders) · the cast list is dense rows with a slide toggle (`listRow` grew
`toggle.style: 'switch'` + `cls`; `.switch` CSS) · the fold icons are on the tab row for EVERY
three-pane tab (`panes.installFoldControls`, one remembered state `hina.panelFold`; the shell
re-installs them after a render that reused a cached split; the studio opts out and keeps its
own auto-fold) · the fragment organizer auto-folds the chat like 검수 and the list column is
220px (the "half width" was the agent pane's 50% default) · **Codex login ships ON**
(`OPENAI_CODEX` default 1; a hand-edited 0 turns it off; `codexEnabled` on /health), the card
carries the responsibility caveat with the parenthesis in `<strong>`, and the `originator` on the
authorization URL and every request is **`risu-hina`** (the OAuth client id stays Codex CLI's
public app id - OpenAI issues no other for this flow) · the name sweep: no other program or
plugin is named in code, comments, tests or tracked docs any more (the NovelAI reference tool
became "the reference tool"; the two provider profiles for the opencode.ai API endpoints stay,
they are a vendor, not a benchmark). Two OLD commit messages still name other programs and are
left as history (no rewrite of a public master). Smoke: +11 checks (placeholder per half, fold
icons outside the studio, compact rows + switch, the caveat card and its `<strong>`).

**Handoff 2026-08-31 (the studio feedback marathon, §1-19 ~ §1-25).** Where the next session picks up:

- **State (2026-09-06, later)**: **v0.13.0 BETA RELEASED** = §1-38 (Gemini thought signatures
  round-trip via `toolsigs.py` + `tool_sigs` table; the "제안 N 대기" chip opens a bot-wide
  proposal popover with reject/approve/전체 거절). MINOR: backend, then plugin `+`.
- **State (2026-09-06)**: **v0.12.0 BETA RELEASED** = §1-33 ~ §1-37 (the file-space cleanup,
  검수 anywhere, the rule popover, the two-splitter overflow, the portrait blink, strip/centre
  containment, the auto temp sweep, clipboard keys everywhere, red dots for unseen files, 이 봇만
  by default, the row-menu delete confirm). The MINOR went up: backend and plugin go together
  (`/files?bot=`, deliverables in `projects/<봇>/out/`, `out_v3`), so the version gate trips -
  update the backend, then `+` on the plugin. Release notes: the scratchpad `notes-0.12.0.md`
  (bundle.py empties `release/`). <server>: deployed by `/update/apply` after the release.
- **State (2026-09-05, later)**: + **§1-34** (portrait blink, strip containment, auto temp
  sweep, tree clipboard focus) - restaged on the test server the same way.
- **State (2026-09-05)**: master = 0.11.1 + **§1-33 unreleased** (files: hina/ hidden,
  deliverables in `projects/<봇>/out/` with the `out_v3` boot migration, 이 봇만, 검수 on any
  folder, the rule popover redone, the two-splitter overflow fixed). When it ships the
  backend and plugin go together (the out/ move + `?bot=`), so bump the MINOR. The live
  site at 2026-09-05 06:40 KST ran 0.11.1 on both ends (the test server updated by the user).
- **State (2026-09-03 night)**: master = **0.11.1 RELEASED** (§1-32, two first-use fixes on 0.11.0: the split no longer grows past the screen because of the bottom strip; a running asset sync no longer rebuilds the 선택 page every 400ms). 0.11.0 (`31d7a71`) was released earlier the same evening and hand-deployed to the test server (backup `data-backup-20260903`, six app modules + the bundle to `data/plugin/`, `/plugin.js` hash = release bundle). 0.11.1 is a PATCH: the version gate stays quiet, so the test server updates through 설정 → 백엔드 업데이트 (release assets) and the plugin through `+`. The user's next action: update both, then the Codex originator real-use check.
  (2026-08-31 night: stop → backup `data-backup-20260831` (20,576 files) → 10 app modules + 2
  seeds + the 764,648B dev bundle → start; verified live: `/health` 0.11.0, **studio_v2 moved
  1,809 files into config/+output/** (manifest 511KB), skills seed v6 landed the NSFW skill,
  `/studio/tag-suggest` answered real NovelAI candidates in 763ms. Service `RisuHina`, dev
  bundle served at `/plugin.js`; older backups `data-backup-20260830-*` s120/r3~r7 plus
  `data-backup-20260831` can be pruned once the user is happy). The design record for
  the whole redesign is `~/.claude/plans/zesty-dazzling-lagoon.md`; each round's ledger is
  §1-20~§1-25 below.
- **The user's next actions**: reinstall the dev plugin once from the backend's `/plugin.js`
  (the `+` check still reads the committed 0.10.0 bundle), then use the studio for real.
- **Waiting to be measured live** (needs the user's bot open / real use):
  ① a BULK approval - 여러 에셋을 `propose_assets_add`/`propose_scripts_delete` 한 카드로 제안받아
  전체 승인 (§1-25's one-card-write path; watch `data/logs/risuhina.log`, which now keeps the
  whole story) · ② a multi-entry batch driven from the 배치 tab (reservations across presets)
  · ③ streaming previews and the chat narration during an agent-run batch (§1-23) · ④ 검수 tab
  round trip: 폴더 → 그룹별 검수 → 애셋 채택 → selected/ → 봇에 반영.
- **When feedback comes back**: continue the ledger at **§1-26**, same shape (one commit per
  round, gate, restage by [[risu-hina-staging-deploy]]-style scp - stop → backup → copy changed
  `app/*.py` + `plugin/dist` bundle → start → `/health`).
- **Release only when the user asks** (§5-1 has the procedure; the version gate will trip -
  minor went up - so the backend and the plugin `+` go together).
- Historical note kept below: the one-time manual reinstall advice for 0.1.0-era installs.

→ (historical) **First thing to do**: the user reinstalls `plugin/Risu.Hina.Plugin.js` into RisuAI **by hand, once** (the installed 0.1.0's update-url cannot be read because of CORS) → check that `+` appears from the next release on → verify M2 in real use (§5-2).

## 1-32. 2026-09-03 (night) - 0.11.1: the strip that widened the split, the sync that flickered the picker

Two items from the first minutes of 0.11.0 in use, one patch release.

- **The centre grew past the screen in the studio** once the bottom strip held a batch's worth of
  results. Cause: `.striprow` is `overflow-x: auto`, but a scroll container's intrinsic width is
  still its content's, and `.split` (a flex item of `.panel.active`) had `min-width: auto` - so
  the split's min-content became the strip's full width, the split refused to shrink, and the
  agent pane went off the right edge. Fix: `min-width: 0` on `.split`, `.genstrip` and
  `.striprow` (plus `max-width: 100%` on the strip). Not measurable in the smoke (no layout);
  reasoned from the flexbox min-size rules and to be confirmed in use.
- **The 선택 screen flickered while assets synced.** Every progress emit (throttled to 400ms)
  went through the shell's generic `renderActive()`, which rebuilt the whole picker - the bot
  card's portrait re-fetched as a blob each time, the snapshot list re-mounted, and the page
  moved. Now a running sync sets `state.emitReason = 'assetSync'` for the span of its emit; the
  shell refreshes the tab-row badge and, on the picker, swaps only the `.assetsync` line
  (`refreshAssetSyncLine`); other tabs ignore the tick. A settled sync (done/error/cancelled)
  emits without a reason and takes the full path, so the assets tab's keyed render still sees
  `finishedAt` move.

**Status**: tsc · build · smoke green; version 0.11.1 in the four places (package.json,
package-lock ×2, config.py); gate → release commit → tag → push → `gh release create`.

## 1-31. 2026-09-03 - 0.11.0 RELEASE: seven pre-release fixes and the name sweep

The user's "몇가지만 추가 수정하고 릴리즈" round, one commit = the release commit.

- **The agent's copy follows the half in front of the user.** The compose box said "챗에서 …"
  while a bot card was being edited. `shell.activeHalf()` answers 봇 for a bot tab and 챗 for a
  chat tab (falling back to the mode chip elsewhere), and both the placeholder and the welcome's
  three examples read it. It is re-synced on every `mountAgent` because `load()` dedupes renders
  and a tab switch is exactly what changes the half.
- **The cast list is a list, not a settings page**: `listRow` learned `cls` (the row gets
  `compact`: 3px padding, 11px hint) and `toggle.style: 'switch'` (a hidden checkbox under a
  28×16 knob; clicks stop at the label so the row's own click stays a select). Only 캐릭터 uses it
  so far; skills and presets keep their checkboxes.
- **Fold icons everywhere.** `panes.installFoldControls(root)` puts the two `.laybtn` icons on the
  shell tab row for any `threePane` split and applies one remembered state (`hina.panelFold`,
  shared across tabs). Cached splits (the kit tabs and the editor keep theirs) are covered by the
  shell re-installing after `renderActive`. The studio passes `{ controls: false }` and keeps its
  own state, because 검수 (and now the fragment organizer) auto-fold there.
- **The fragment organizer had half the screen** because the agent pane takes 50% by default;
  it now auto-folds the chat the way 검수 does (manual toggle wins, leaving restores), the list
  column is 220px, the editor takes the rest and its textarea starts at 50vh.
- **Codex login on by default.** `config.DEFAULTS["OPENAI_CODEX"] = 1`; `codex_enabled()` reads
  the flag with 1 as the fallback; the only way off is a hand-edited 0 (a settings patch still
  cannot reach a top-level key - asserted). The card says how the login works and carries the
  caveat verbatim: "오픈소스 에이전트 프로그램에서 Codex 구독 사용은 명시적으로 허용되지 않았습니다.
  개인의 책임하에 사용해 주세요." with **(특히 챗챈에서 언급은 자제하여 주십시오.)** in `<strong>`.
- **No disguise.** The module presented itself as another program (`originator: codex_cli_rs`).
  It is `risu-hina` now, on the authorization URL and on every request header. What cannot change
  is the OAuth `client_id`: it is Codex CLI's public app id, and OpenAI issues no other for this
  flow - the docstring says so instead of implying otherwise. Whether the backend accepts an
  unfamiliar originator is the one thing this session could not measure (no login here); the
  user's real-use test covers it, and the fallback is one constant.
- **The name sweep.** Every mention of another RisuAI plugin or tool in code, comments, tests,
  smoke and tracked docs is gone (40+ sites; the NovelAI reference tool is "the reference tool",
  its GitHub URL and zip path dropped, the user-facing scene error and the agent's system prompt
  no longer name it). Kept on purpose: the two `PROFILES` for the opencode.ai API endpoints -
  they are a vendor's service the user can point a preset at, not a benchmark. Two old commit
  messages (the providers commit, the docs-naming commit) still carry names; rewriting a public
  master's history for that is not worth the update-url breakage, so they stay.

**Status**: tsc · build · test_http (codex flag flipped: template ships 1, hand edit 0 verified on
its own server, originator asserted) · test_providers · smoke (600+11) green piecewise; the gate
runs once more before the release commit. Release = `tools/release.py` → gate → commit (the two
committed plugin bundles included) → tag `v0.11.0` → push → `gh release create`.

## 1-30. 2026-09-02 - 0.11.0 (unreleased, continued): panel toggles on the tab row, the compact multi-token rule, OUTPUT-tree verbs

Six follow-ups from §1-29's first real use, one commit.

- **Panel toggles are VS Code-style icons on the SHELL tab row** (beside the 에셋 sync badge;
  `shell.setLayoutControls`, the studio registers them on every render): the slim rails and the
  button floating over the agent header are gone - that overlay sat on the agent's own controls
  and was most of "the right panel is hard to adjust". Every splitter gutter also grew an
  invisible 4px apron per side (a 5px line is honest to look at and mean to grab). 검수's
  auto-fold reads back into the icons' on-state, and a manual toggle still wins.
- **The 검수 grouping rule folds into ONE compact button** (`규칙: - · 1+2번째`) opening a
  popover: delimiter, token chips, 자동, and the raw regex behind 고급. The old full-width row
  of labels + chips ate two lines above every grid.
- **Token chips MULTI-select** (the user's ask: `1-2-3.webp` must group by 1, by 2, or by 1 AND
  2): the delim pattern captures every selected position (`t1`, `t2`, …) and the backend joins
  `t1+t2` composites with '-' (`_group_key` - a display/grouping key, not a filename). Legacy
  single-`tokenIndex` saves fold into `tokens[]` on read; a chip toggle applies after a 350ms
  debounce and the popover survives the redraw.
- **The OUTPUT tree carries the file tab's right-click folder verbs** (검수 열기 · 새 폴더 ·
  rename · copy/cut/paste on a studio-side clipboard · 경로 복사 · zip · the two-menu delete
  confirm) - same shared tree component, same conventions.
- The files tab's select-all icon **toggles** (everything selected → the same button deselects)
  and the empty-space context menu gains 선택 해제.
- Smoke pins moved with the UI: the rail checks became header `.laybtn` fold/unfold clicks, the
  token chips are found inside the rule popover (multi-select asserted: a `하나-교복` composite
  card), and the rule row is asserted as one `.rulebtn`.

**Status (2026-09-03, session ended on the user's 문서화-하고-종료 - START HERE)**: all six items
are implemented and UNCOMMITTED in the working tree (last commit = §1-29's docs `9dcf825`).
Verified piecewise green: tsc, the build, every backend suite (test_studio incl. the composite-key
test) inside the one full gate run - whose ONLY failure was a smoke ASSERTION typo: the
multi-select check looked for `히나-교복` (the backend fixture's name) while the smoke fixture is
`하나-…`; the failure detail itself showed the feature working (`규칙: - · 1+2번째`, groups
`하나-happy`/`하나-교복`). After the one-character fix the smoke suite re-ran standalone to
**PASS (600 checks, the multi-select check ok)**. What did NOT happen: one continuous
`gate.sh` ALL GREEN, and the §1-30 commit. **Next session: `bash tests/gate.sh` once (expect ALL
GREEN), then commit §1-30 as one commit.** Trap reminder: a killed gate/smoke can orphan a
`node tests/plugin_smoke.mjs` process that makes the NEXT gate hang forever - none left this
time (checked), but look at `tasklist` before running.

**Closed 2026-09-03**: `gate.sh` ALL GREEN in one continuous run, §1-30 committed. The "hang"
had a cause, not just a trap: the smoke printed PASS and then never exited - the plugin leaves
timers alive (sync polling, thumbnail LRU) and the script had no `process.exit(0)` after the
verdict, so every gate since §1-29 stalled on its last line until the harness killed it. Fixed
in the same commit (explicit exit after PASS); an orphaned smoke is no longer expected.

## 1-29. 2026-09-01 - 0.11.0 (unreleased, continued): the 17-item usability batch (tree · thumbnails · bottom strip · 검수 · code tints · chat drops)

Seventeen items of real-use feedback, one working session, plan `~/.claude/plans/risu-elf-async-melody.md`
(the full §0 chain entry carries the per-item summary). The record-worthy decisions:

- **Tree clutter is a DISPLAY filter, not a move** (the user chose this over relocating
  `.studio`/skills out of the space): `files.listing(include_hidden=)` skips dot components
  (leaf included) + `hina/<bot>/skills/**` + the three regenerated helper scripts, counts them
  per area, and the one 숨김 파일 toggle sends `hidden=1`. Sizes stay disk-truth. `_hidden`
  (search) is unchanged and spares the leaf; the listing filter deliberately does not.
- **Thumbnails are server-side** (the user chose Pillow): `/files/thumb` is REGISTERED IN THE
  ROUTES TABLE like `/files/download` — the table doubles as the allow-list and an unregistered
  raw route 404s "no route" before the special-cases run (found the hard way: the markdown-image
  smoke check was the only caller that asserted an actual `<img>`). Pillow missing / non-image /
  decode failure all stream the original bytes, so the route can never break a picture.
  **pillow==11.3.0 joined requirements.in: existing installs need a re-setup** (release note).
- **`<.../이름>` recursive fragment lookup NOT adopted** (consistent with the the reference tool restraint
  list further up): the backend already resolves `<폴더/조각>`, the actual gap was the completer
  never offering folder-qualified keys. Duplicate stems now carry a 중복 이름 badge instead of a
  silent first-match.
- **No tree marquee**: every row/cell is `draggable`, and a native dragstart fires before any
  movement threshold can be judged — the centre rubber-band therefore starts from EMPTY space
  only, and the tree (nested `<button>`s in a 210px column) keeps Ctrl/Shift + the context menu.
- **`rep` is written only when set**, so three-flag-era selection files and the pinned test
  shapes stay byte-identical; on export the rep takes the canonical name via a sort key that
  degenerates to the old filename order without one.
- Smoke pins that moved with the UI: tree-head buttons are found **by title prefix**
  (`findByTitle`), the tab list is three tabs + `.genstrip`, `.selflags` is 4 buttons, the
  숨김 파일 toggle label, and the history-sections test became the bottom-strip test.

Not done here (deliberate): storage relocation of machinery (rejected), per-category danbooru
tint colours (NAI suggest-tags drops `category`; a 1-line pass-through when wanted), md/nai
집중 편집 tints (only code modes wired), marquee edge auto-scroll.

**Staged on the test server 2026-09-02 (commit 9c22085)**: stop → backup `data-backup-20260902`
(20,590 files) → files.py/main.py/studio.py + requirements.in → **pillow 11.3.0 pip-installed
into the bundled interpreter** → dev bundle 803,875 B into `data/plugin/` → start. Verified:
`/health` 0.11.0 · a real probe image (`스테이징프로브/probe2-…png`, 1.9 MB) answers `/files/thumb`
as **16 KB image/webp** · `?hidden=1` carries the per-area `hidden` counts · the once-missing
route registration answers ("no such file", not "no route"). The user reinstalls the dev plugin
once from `/plugin.js` (the §1-29 UI ships in the bundle). Release still waits on the user —
the release note must say existing installs re-run setup for pillow.

## 1-28. 2026-08-31 - 0.11.0 (unreleased, continued): the NSFW-assets skill, ucPreset 2, serial batches, no-refresh file visibility

The user's generation try-and-error notes become a SKILL, plus one bug ("파일을 생성하면
새로고침 해야 보임"). One commit, gate ALL GREEN. Staged to the test server 2026-08-31 night
together with §1-26·§1-27 (see §0 Handoff for the verified record).

- **New seeded skill "NSFW 에셋 생성 함정"** (`seeds/studio-nsfw-assets.md`, SEED_KEY → v6 so
  existing installs gain it on next boot; name-deduped). The user's document, adapted to this
  backend: charref letterbox rule (contain into 1024×1536, never crop) · the ucPreset table with
  the recipe-verification step (`studio_recipe` → `parameters.uc` must not start with `nsfw,`)
  · never `male`/`boy` in negatives (they suppress the man; fix the partner in positive) ·
  female-charref solo-composition bias countermeasures (1boy/hetero up front, full body wide
  shot, adhoc male, slightly lower ref strength) · partially-undressed vs nude variant prompts ·
  style/composition tag separation for two-person scenes · serial batches with Anlas
  before/after checks · the pre-flight checklist and the post-generation recipe/image checks.
  studio_generate's docstring points at the skill for NSFW runs.
- **ucPreset 2 is None for real** (`nai.UC_PRESETS[2] = ""`): the ecosystem numbering
  (novelai-python, koishi bot - 0 Heavy · 1 Light · 2 None · 3 Human Focus) said 2, our table
  only had 4; a spec saying 2 fell through `get()`'s default only by luck. Both are explicit
  now, 3 stays Human Focus, tests pin all three.
- **Batches are globally serial** (`studiojob._GEN_GATE`): NovelAI locks concurrent generation
  per account (HTTP 429 / "Concurrent generation is locked" from the user's parallel job
  registrations), so a job now waits its turn - state stays `pending` while queued (the panel
  reads 대기), 취소 still works in the queue, and the agent docstring says to check one batch's
  results before starting the next. test_studio proves two jobs never overlap a generation.
- **Files show up without 새로고침**: the agent panel's out/-watcher only saw `hina/*/out`, so
  a write_file into studio/ or a script's scratch/ product stayed invisible until the manual
  refresh. Now every `images` stream event bumps `touchFiles(paths)` mid-turn and every `done`
  bumps `touchFiles()` once - the files tab (filesRev key) and the studio (renderedRev guard)
  re-read on their own. Panel-driven batch completion already did this (gen.ts touchQuiet).

## 1-27. 2026-08-31 - 0.11.0 (unreleased, continued): abort kills scripts, fragment random lines, splitter re-clamp

Three items from the §1-26 round's use, one commit, gate ALL GREEN. Staged 2026-08-31 night
(with §1-26 and §1-28).

- **중단 now kills a running script** ("AI 스크립트 중일 때 중단 요청해도 중단이 잘 안됨"): the
  abort closed the NDJSON stream and set `_STOPPED`, but `run_python`'s tool thread sat in
  `subprocess.run` until the child finished on its own. `pyexec` now uses Popen, registers the
  process per session (`_RUNNING`), and `session.run`'s abort path calls `pyexec.abort(session_id)`
  right after `_STOPPED.add` - the child dies (the audit hook already forbids grandchildren, so
  nothing survives it), and the result comes back `aborted: true` with "사용자가 중단해서
  스크립트를 종료했습니다" instead of reading as a crash. `tests/test_sandbox.py` proves the kill
  lands well before the timeout.
- **Multi-line fragments are a random pool** ("여러 줄 조각은 그중 1줄만 적용되는 랜덤"): the reference tool's
  wildcard semantic, now in `studio.resolve_refs` - candidates are the body's lines with blanks
  and `#` comment lines dropped (`_fragment_lines` = the reference tool contentToLines), ONE line picked per
  resolution (plan() resolves per image, so each image of a batch rolls its own), and the picked
  line's own `<참조>` resolve recursively (depth 10, the reference tool's guard). A body that is all comments
  contributes ''. `rng` hook for deterministic tests; single-line fragments unchanged. The
  editors' hints and studio_plan's docstring say the rule. NOT adopted (undocumented to users,
  can come later if asked): `<*이름>` sequential, `<a|b|c>` inline, `(a/b)` wildcards.
- **The splitter can no longer push the agent pane off-screen** (studio 1장/배치 report): the
  `.right` basis is a stored PX with flex-shrink 0, and nothing re-clamped it when the CONTAINER
  narrowed (RisuAI window resize, a rail collapse) - the §1-23 clamp only ran at drag time. A
  ResizeObserver on the container re-applies the clamp when its span moves (guarded against
  basis-change refires; the stored preference is untouched so widening restores), and apply()
  grew a belt: after the basis lands, actual `scrollWidth - clientWidth` overflow is taken back
  out of the target - covering any child whose intrinsic min-content beats the 260px floor guess.
  Horizontal only; the stacked mobile column scrolls by design.

## 1-26. 2026-08-31 - 0.11.0 (unreleased, continued): the files/studio field report (14 items + 2 agent errors)

Fourteen usability items from real use plus two errors the agent itself reported, one commit,
gate ALL GREEN (real-model agent test included). Staged 2026-08-31 night (with §1-27·§1-28);
the studio_v2 boot migration moved the machine's `space/studio` into the new shape on first
start - 1,809 files, manifest recorded, verified live (§0 Handoff).

- **studio_v2 layout (item 5)**: the studio is two tiers now - `studio/config/{styles,characters,
  fragments,scenes,.studio}` for material and `studio/output/` for results (was a flat level where
  images/ sat beside the cards). One-time boot migration (`workspace.migrate_studio_v2`, manifest
  `space/.hina/migration-studio_v2.json`, move-only); `workspace.studio_canon` folds every
  flat-era path (`studio/styles/…`, `studio/images/…`, `studio/.studio/…`) at `files._resolve`,
  the listing prefix, and `studio._rel`, so old sidecars, saved specs, selection slugs
  (`_unstudio` keys on the flat form) and agent habits keep resolving. Plugin constants moved
  (`OUTPUT_ROOT='studio/output'`, `CONFIG_ROOT`, `areaOfPath`/`canonPath`; persisted gen.folder
  and reservation keys are canonicalised on load).
- **Files tab (items 1·2·14)**: 전체 선택 · 보기 토글 · 이동 · 삭제 are SVG icon buttons with
  tooltips (`FICON`, `armedIcon` keeps the two-step confirm on an icon); '이 폴더에서 찾기' is a
  fold-out search icon on the filebar (the menu-line box that ate a full row is gone - the kit
  search stays for the other list tabs).
- **Right-click menu (item 11)**: 열기 · 이름 바꾸기 · 복사/잘라내기/붙여넣기 (server-side
  `POST /files/copy`, collisions count up to `이름 (2)`) · 경로 복사 · 내려받기 · 삭제 (arms the
  bar's confirm, never a one-click delete). Ctrl+C/X/V on the list too; empty-space right-click
  pastes into the current folder. `dom.menuAt` is the shared context-menu primitive.
- **Internal drag (item 3)**: rows/cells drag as the selection (shared DRAG_PATHS); tree folders
  AND centre folder rows accept the drop as a move (`moveSelected`).
- **Upload overlay (items 6·7)**: a fixed corner card (`.uploadpanel`) with a byte-accurate
  progress bar, per-file errors collected on the card, and the zip question moved onto it. The
  old progress line was prepended into the centre pane and ANY redraw mid-upload cleared it -
  that is the "100MB 드래그했는데 아무 표시 없음" report. The overlay is outside the pane, so
  nothing eats it.
- **Mode legibility (items 12·13)**: inside an edit screen the first tab reads '‹ 뒤로' (back to
  the picker, leave-guard unchanged); a 봇 편집/챗 편집 chip sits on the tab bar naming the group.
- **Prompt editors (items 9·10, reference-tool source zip)**: `ui/hilite.ts` -
  mirror-behind-textarea background tints (glyphs stay native: selection/caret/IME untouched),
  the reference tool's weight parser verbatim ({}=×1.05, []=÷1.05, `N::…::` numeric, red=emphasis/blue=
  de-emphasis, green=<조각>, grey=#comment), attached to the style editor, fragment/scene/character
  prompt boxes. Autocomplete: `<` completes fragment names locally; other tokens hit
  `GET /studio/tag-suggest` → `nai.suggest_tags` proxying NovelAI's own
  `/ai/generate-image/suggest-tags` (no bundled tag DB; empty when no token; in-process cache).
- **Markdown tints (item 8)**: the same mirror in 'md' mode on lorebook content boxes (headings,
  **bold**, `code`, links, quotes, {{CBS}} extents).
- **Agent hygiene (item 4)**: write_file refuses `projects/` outright (산출물 → hina/<봇>/out,
  임시 → scratch/), instructions + helper docstring say temp docs/scripts live ONLY under
  hina/<봇>/.
- **Agent-reported error 1 (realooc)**: the helper's old name still works (`scripts/realooc.py`
  shim was always written); the run_python tool description now says so, so the model stops
  claiming the helper is missing and rerouting by path.
- **Agent-reported error 2 (RemoteProtocolError)**: `nai._req` retries ONCE on a torn connection
  (RemoteProtocolError/ReadError/ConnectError - the keep-alive client's known failure: the server
  closes an idle connection mid-reuse) for every non-stream NAI call; the streaming path already
  degrades to the ZIP fallback. `session._explain` maps "peer closed connection / incomplete
  chunked read" to a plain-Korean "일시적 - 같은 지시를 다시" message instead of the httpx text.
- Tests: test_studio/test_files updated to the two-tier layout + new `studio_canon`, slug-compat
  and `files.copy` checks; smoke updated for the icon bar, fold-out search and title-based
  lookups.

## 1-25. 2026-08-30 - 0.11.0 (unreleased, continued): logs on disk, bulk proposals, one card write for many assets

The user asked for the staging log after a rough session (a mass asset delete plus 37 adds became
~130 single-item approval cards; 전체 승인 crawled and the asset sync "stopped at the 20s mark").
The ring held four minutes of thumbnail fetches and nothing else, and the service kept nothing on
disk - so the first fix is the log itself. One commit (`0f8fb29`), gate green, restaged (backup
`data-backup-20260830-r7`; `data/logs/risuhina.log` verified receiving lines).

- **Logs**: every line lands in `data/logs/risuhina.log` (5 MB x 5, lazily opened) as well as the
  ring (now 8000). Fast, successful thumbnail/poll requests (`/assets/blob`, `/files/download`,
  `/workspace/dirty`, `/studio/job*`, `/health`, `/actions`, `/staged`, `/permits`) drop to debug -
  slow or failing ones still surface. Tracebacks go through the same sink (they went to stdout
  only). Every action decide/complete logs kind · summary · detail; the plugin logs each asset
  save and the whole apply with timings; sync errors name the STEP that failed.
- **Bulk proposals**: `propose_assets_add(items_json)` → ONE `host_asset_add_many` card;
  `propose_scripts_delete(ids)` → ONE `script_delete_many` card (executor loops, reports misses).
  The instructions tell the agent to use them past one item.
- **One card write for many assets**: `applyAssetActions` saves every image (saveAsset per image -
  the host names keys), then ONE host read, ONE card write, adopt per key, ONE re-read + upload.
  Per item it was 37 host round trips and 37 card uploads, each restarting the asset sync - the
  churn behind "멈췄다". The status polls inside the sync get the 180s upload budget instead of
  the 20s default.
- Not yet measured: a real bulk approval on staging (needs the user's bot open in RisuAI).

## 1-24. 2026-08-30 - 0.11.0 (unreleased, continued): the 검수 tab, per-panel collapse, a 중단 that stops the batch

Ten items from the §1-23 staging, one commit (`09e8648`), gate green, restaged the same night
(backup `data-backup-20260830-r6`, bundle 728,491 B).

- **Tabs**: `1장 · 배치 · 검수 | 잡 히스토리`. 검수 draws the selector for the OUTPUT folder picked on
  the left and holds the left column on OUTPUT; a folder click lands there; the tidy-up grid is
  one button away (정리 / 검수하기). Selector pictures show WHOLE (`.selgrid .assetpic` drops the
  square crop) - the choice is made on the picture (items 3·4·8·9).
- **애셋 채택** replaces 내보내기; **봇에 반영 appears only inside a `selected/` folder**, the one an
  adoption is made from (items 5·6).
- **The agent can send the user to 검수** (item 2 - there was no path at all): `studio_open(folder)`
  pushes an `open` event, every batch strip in the chat carries a 검수 button, and the studio
  consumes `state.openStudioRequest` (folder selected, ancestors unfolded, 검수 tab, left column
  on OUTPUT).
- **중단 stops the batch** (item 7): a cut-off turn is flagged per session (`session._STOPPED`, set
  in the run's except path where the abort lands), and studio_generate's wait loop polls it,
  cancels the job it started, and returns. Before, the abort closed the stream while the tool
  thread and NovelAI kept going.
- **Collapse toggles on the panels themselves** (item 1): a compact one at the end of the left tab
  bar, one pinned in the agent pane's top corner (`.rcollapsebtn`; the agent panel is shared with
  every tab, so the studio overlays the button rather than editing it).
- **The batch tab shows the running job** under the submit (item 10): the history's `jobSection`
  reused, streaming frame on the cell being drawn; finished jobs stay in 잡 히스토리.

## 1-23. 2026-08-30 - 0.11.0 (unreleased, continued): batches narrate themselves; artifacts retired

Three items plus one layout report from the §1-22 staging, one commit (`6046ec0`), gate green
(the real-model agent test ran through the reworked session loop), restaged the same night
(backup `data-backup-20260830-r5`, bundle 724,354 B). Probed live: a spec WITHOUT a model starts a
job; `model: nai-bogus` is refused up front with the default named.

- **"model doesn't exist" on every image**: the agent's studio_generate spec carried no model, the
  tool bypasses the HTTP handler's check, and the runner sent `""` to NovelAI. `nai.DEFAULT_MODEL`
  fills an empty model, and an id outside `nai.KNOWN_MODELS` is asked about once (`exists()`,
  free) so a typo fails the batch ONCE with its name.
- **Batches narrate themselves in the chat** (user: "진행되는대로 대화창에 뿌리게"): studio_generate
  now waits by default and pushes an `images` event per finished picture (wait=false keeps the
  old fire-and-forget). For that to show mid-turn, `session.run` flushes side events WHILE a tool
  is running - the pending model event is awaited with a 1s timeout and never cancelled
  (cancelling `__anext__` kills the generator). The panel also ADOPTS a running job it did not
  start: the history tab watches every 5s, `loadJobs` takes it over, and the ordinary poll drives
  the live section.
- **Artifacts retired** (user: "아티팩트는 없애고 전부 대화창 통해서, 이미지는 뿌려줘야"): the
  show_artifact tool and its instruction are gone; the agent answers in the chat and puts images
  inline as `![설명](space path)`. The `[이미지: …]` text in place of pictures was the model writing
  paths with a leading slash / backslashes / the install prefix - `normalizeWorkspacePath` strips
  those before the blob fetch (schemes and `..` still refused). The plugin-side artifact viewer
  stays as the image lightbox and for the file tab; nothing emits the `artifact` event now.
- **The agent pane dragged off screen**: the splitter's clamp assumed 320px for everything else;
  with the studio's 300px explorer plus the centre's 260px floor the sum overflowed, so a drag
  "did nothing" until a tab switch let the width land beyond the edge. The clamp measures the
  sibling panes now (the centre counts at its floor).

## 1-22. 2026-08-30 - 0.11.0 (unreleased, continued): the fourth field report - the character column, real PNG references, toasts

Ten items from the §1-21 staging, one commit (`8238afd`), gate green, restaged the same night
(backup `data-backup-20260830-r4`, bundle 722,928 B at `/plugin.js`).

- **Root cause of "1장 생성 계속 실패"**: the card's two character references were WebP files
  under `.png` names (the picker's `accept` is a hint, not a guarantee; the vibe path uploaded
  raw bytes), so `png_size` read 0x0 and `check_charref_png` refused EVERY generation. Now every
  picked image goes through a canvas and comes out a real PNG (charrefs letterboxed into the
  1024x1536 / 1536x1024 buckets), stored entries in the wrong shape are flagged 형식 불일치 with
  a 맞추기 button and refitted on save, and the runner SKIPS a reference it cannot take - reason
  kept in the job note - instead of failing the batch. Measured on staging: a job carrying the
  WebP reference generated (done, 1 saved, 0 failed) with the skip noted. The `[이미지: …]`
  fallback in the centre (item 3) was the same corrupt file failing to decode.
- **The character column stays a column**: an open card REPLACES the list (← 목록 returns) with
  [프롬프트 | 레퍼런스] sections; left-column textareas drop promptedit's 42vh floor (that floor,
  meant for the centre's full-page editors, was what made the column and the style prompt
  unshrinkable - items 2 and 9); the style editor folds behind 프롬프트 수정 (remembered).
- **References redone**: a picture card per entry, ✕ ON the picture (the row-end ✕ had deleted
  the wrong image), on/off, 강도/충실도 as sliders with the value beside; no filename, no price
  line; 이미지 추가 is a button over a hidden input; [캐릭터 | 바이브] as a tab strip.
- **Toasts**: notices land in the corner and never shove the centre under the pointer. Preset
  delete drops the row from memory and redraws the column instead of re-listing, rebuilding
  the centre and dry-planning (the "lag").

## 1-21. 2026-08-30 - 0.11.0 (unreleased, continued): the third field report - tabs, one place for characters, visible grouping

Seventeen items from live use of the §1-20 staging, one commit (`296bb11`), gate green, restaged
the same evening (backup `data-backup-20260830-r3`; `/health` 0.11.0, new bundle 715,775 B at
`/plugin.js`, a timed 2-image probe: 10.6s then 9.5s - the keep-alive shaves the handshake, the
rest is NovelAI's own generation time).

- **Tabs read as tabs** (`.tabstrip`: flat strip on a baseline rule, active underlined, never
  wraps into a column) - they used to look like buttons or form fields, and the centre tab strip
  could stack vertically. The two panel-collapse toggles moved to the CENTRE strip's ends: on the
  left bar they had pushed the OUTPUT tab out of the 300px column, which also made collapsing
  unreachable (items 1·2·6·7).
- **Characters are picked in ONE place** - the left column's checked cards ride the job at submit.
  The batch tab's cast (출연) concept is gone with its confusing copy (items 8, mid-round user
  call); the reservation map is plain `[preset][scene] = count` (the brief per-cast shape folds
  over on load). The 배치 tab is STRICTLY the queue: unfold a preset, `전체 +1` or the per-card
  ＋ (전체추가/부분추가, item 10), the fold-out 예약 목록, one submit. Results moved to 잡
  히스토리 as one `<details>` per job - newest open, the live section updating in place with the
  streaming frame (item 12).
- **window.prompt is gone** (it reads as a browser security dialog): `kit.namePopover` (anchored)
  and `kit.askName` (modal) everywhere - new cards, folders, reserve counts (items 4·9).
- **The character view breathes and its folders WORK**: back+title row, then search+buttons; rows
  drag onto folder headers (미분류 included) so a card actually moves (items 3·5).
- **The folder grid selects on plain click** (Shift ranges, double-click opens big), with 전체
  선택/해제 (item 13).
- **The selector's grouping is visible**: 전체/그룹별 views - 그룹별 shows one representative
  card per group with its count and choice state, click unfolds, ← 그룹 returns; the rule is a
  delimiter plus the first filename split into clickable token chips (자동 = the built-in
  stamp-anchored rule, the raw regex behind 고급). The chip-built rule is a generated
  `^(?:[^d]*d){k-1}(?P<g>[^d.]+)` named-group pattern, so the backend needed nothing (items 14·15).
- **Images stopped flickering to empty boxes**: blobimg's cache is a real LRU (hits re-insert)
  capped at 600, evictions revoke on a 30s DELAY - revoke-at-eviction was killing object URLs
  still in the DOM - and the selector rides that one pipeline instead of its own copy (item 16).
- **NAI latency, the part that was ours**: nai.py keeps ONE persistent keep-alive httpx client
  (rebuilt on token change; narrow timeouts ride per request) instead of a TCP+TLS handshake per
  image (item 17; the reference client pools connections by default).

## 1-20. 2026-08-30 - 0.11.0 (unreleased, continued): the studio redesigned - the second field report

The user kept working in the staged studio and sent a second round (items 1-4.14 plus four
amendments given during planning). This is the big one: the screen is rebuilt around the loop the
work actually runs in - generate into a folder → tidy names → classify → see what is missing →
queue exactly that. Seven commits (M1-M7) plus this ledger, each gate-green, all on master, still
0.11.0 unreleased. The design record is `~/.claude/plans/zesty-dazzling-lagoon.md`.

- **M1 shared idioms** (`7734cad`): the agent-preset dropdown (compact current row · 선택/수정/삭제/추가
  behind ›) extracted to `ui/pickers.ts`; the file tab's tree rows + drop wiring to `ui/tree.ts`,
  now also carrying internal drags (`DRAG_PATHS`). Settings and files tabs unchanged.
- **M2 the split** (`21f28f0`): tab-studio.ts (1,900 lines, thirty shared module variables) becomes
  `ui/studio/` - store.ts (the S state object + the hub the modules reach each other through),
  gen, editors, char-edit, selector, stylefile, index. No behavior change.
- **M3 the left column** (`d593c57`): [프롬프트 | OUTPUT]. ONE style rides now - a dropdown picks it
  (the pickers idiom) and its 긍정/부정 unfold in the column, saved as you type (debounced; unsaved
  edits survive a rebuild - the edit-then-generate-one loop). 캐릭터 swaps the column to a
  folder-grouped character view whose rows expand into the full editor (references included;
  the backend lists characters recursively so `studio/characters/<폴더>/<카드>` groups). 조각 opens
  the fragment organizer in the CENTRE (folders, move, editor beside the list). OUTPUT is the
  images tree on the shared component - it finally looks like the file tab's. Both rails collapse
  to a slim strip, remembered per side (the studio is the crowded tab). Styles enabled in numbers
  migrate to one, said once.
- **M4 the centre tabs** (`3069d53`): [1장 | 배치 | 잡 히스토리]. 1장 = one big preview + ⚙ 요청 설정
  (a modal now) + count beside 생성 시작 + the latest batch as a click-to-pin strip (←/→ walks it,
  라이브 releases the pin). 배치 reads results BY JOB - one section per batch, newest first, item
  grid at 2·3·4 columns. 잡 히스토리 is the index; picking a row jumps to that section. A finished
  image anywhere opens big in 1장. An OUTPUT folder opens as a browsable grid (breadcrumb,
  multi-select, drags that move files onto subfolder cells or the tree, OS drops that upload);
  the selector moved one button away (감정 사진 선택). The old queue screen and its trailing 최근
  작업 list are gone; the job poll patches the visible tab in place (hub.jobTick).
- **M5 the queue of entries** (`71f9d05`): the batch spec's v2 shape is `entries` - each names its
  scene (preset+name or inline), its own character combination, and its OWN count; plan() expands
  exactly that list in order, and the {character} filename slot is the cast label, else the first
  card's name (the 캐릭터명 form is gone). References follow the CARDS per item (encode/PNG caches
  make mixed casts cost no extra; an unsupported model skips with a note; the 레퍼런스 사용 switch
  is gone, the legacy key ignored). On screen the queue is the reservation map -
  reserves[preset][scene][cast] - piled on the scene cards, NEVER reset by switching preset or
  cast, listed in a fold-out with per-row remove, drained by 씬 생성 n장 into one job. 출연 (casts)
  live in `studio/casts.json`. Legacy specs (the agent's calls) unchanged.
- **M6 streaming** (`0b026fc`): docs/09's "no streaming" was about the slash path; the hyphen
  `/ai/generate-image-stream` + msgpack framing is real (§3 corrected - source is an external
  client, not yet re-probed here: the dev machine has no token, so the FIRST real batch is the
  probe, and the runner falls back to ZIP after one failure). The newest intermediate frame lives
  in studiojob memory, `GET /studio/job/preview` serves it rev-gated, the panel polls at 0.8s into
  the 1장 preview and the 배치 in-progress cell, and a held frame is only replaced once the
  finished file loads. msgpack==1.1.0 joins requirements.in.
- **M7 the selector closes the loop** (`93f1703`): parsing is per FOLDER - a named-capture regex
  plus a 그룹 기준 picker over the fields that regex produced (복장 today, 감정 tomorrow), export
  riding the same. Groups with nothing chosen and nothing being fixed surface as 부족분 BEFORE any
  export, and 부족분 예약에 담기 turns them into reservations (same-named scenes, current cast,
  one each).

Verified beyond the gate: the smoke suite now drives the new screens end to end (the dropdown
select→enabled front matter→typing saves `## positive`, the character view's inline editor and
refMode save, the organizer's create/rename/폴더 이동, reservation piling→ONE entries job→drained
queue, history→batch section focus→1장 open, regex re-grouping by another field, 부족분 badge);
the backend suite covers `_plan_entries` (order, casts, per-entry counts, unique names, unknown
scene refused) and the preview store (rev-gated, memory only). Staged 2026-08-30 evening and the
streaming endpoint MEASURED live from this codebase (see §0: intermediate frames per step through
the rev-gated poll, no fallback). Still unmeasured live: a mixed-cast multi-entry batch driven
from the panel itself.

## 1-19. 2026-08-30 - 0.11.0 (unreleased, continued): the first studio field report - 26 items

The user staged 0.11.0 on the test server (see §0's table) and used the studio for real; 26 items of
feedback came back. Nine commits (P1-P9), each gate-green, all on master, still 0.11.0 unreleased:

- **P1 names are the identity**: a new card asks for its name first and the name IS the filename
  (timestamp slugs gone); renaming a card renames its file/folder via `/files/move`; the fragment
  table registers front-matter names (weakest key - path and stem always win) so `<이름>` keeps
  resolving after a rename; the fragment listing shows the name; scene presets get a structured
  editor (name + scene rows, raw JSON one click away). Creating a character writes its folder up
  front, which also fixed the blank new-character form being wiped by any refresh.
- **P2 filenames without 무제**: empty template fields are dropped with their delimiter instead of
  being padded with 무제; the outfit field is gone (user: a sim bot is not one character - the
  캐릭터명 box stays manual, never derived from cards); the default parse is a token rule anchored
  on the stamp ([character-][emotion-]stamp-n) that still reads legacy three-token names.
- **P3 the png carries its own recipe**: no more .json sidecar per image - the request record is a
  `hina-params` tEXt chunk (base64 JSON after IHDR, zlib.crc32 by hand, the reference tool's own trick);
  `nai.recipe()` reads it back as `hina`. Legacy sidecars stay on disk (user decision).
- **P4 probe**: `--fidelity` / `--charref-mode` on the charref probe, run live (5 Anlas):
  `director_reference_secondary_strength_values=[0.4]` -> 200 and the Comment echoes it (it was
  null without the field), base_caption "character" accepted. Cross-checked with the reference tool's captured
  web payloads (fidelity rides as secondary = 1 - fidelity; the 캐릭터/캐릭터&스타일 mode is the
  base_caption). docs/09 §7d updated.
- **P5 references and request settings**: charref entries are {file, strength .6, fidelity .6,
  mode 'character'} (description gone); a card's charref/vibe are TABS with a stored refMode -
  the two never ride together (an old preset keeps whichever list it has); picked images upload
  immediately; the bucket fit letterboxes on black; position folds under 고급; quality tags / UC
  preset merged as TEXT with the flags as metadata (the reference tool capture); defaults steps 28,
  cfg_rescale 0.4, quality OFF, UC Heavy; the gen card grew a folded persistent 요청 설정
  (sampler/schedule/UC/quality included) and the reference notice counts charrefs too.
- **P6 the tab stops re-reading the world**: re-reads only on tab re-entry or a filesRev change
  (one checkbox used to cost 7-9 requests and a full rebuild); a toggle is one meta write + an
  in-memory row; `GET /files?prefix=` walks one subtree; migrate_characters once per process;
  studio writes finally bump filesRev (files tab freshness); the four card sections fold
  (persisted); checkboxes get one global rule instead of text-field styling.
- **P7 a live queue in the centre**: one row per planned image (완료+thumbnail / 실패+error /
  생성 중 via the worker's new `current` marker / 대기), progress, elapsed, Anlas on finish,
  중단, and a 최근 작업 list riding the previously-unused id-less `GET /studio/job`.
- **P8 files**: 경로 복사 buttons (crumb, preview, settings 파일 공간); the grid toggle looks at
  the whole subtree and folder cells preview their first nested image.
- **P9 agent**: the panel says "챗 탭에서 챗을 고르면…" instead of surfacing `chatKey is
  required`; studio_plan/generate docstrings document every accepted spec field (inline scenes,
  scenePreset+only, styles[], template, useReference, costs); cards resolve by display name in
  specs (exact match, ambiguity refused with candidates); the temp-preset rule lands in the
  instructions and the seeded skill (key rotated to _v2): one-off batches use inline scenes,
  repeatable ad-hoc specs go to `studio/.studio/adhoc/`, never into studio/scenes/.

Verified beyond the gate: headless-Chrome CDP probe at 390px (device metrics override on the
harness `/app` page) - docW=390 with the studio tab, the unfolded list, 요청 설정 open, the queue
view, the character editor (both reference tabs present), and the files tab.

## 1-18. 2026-08-30 - 0.11.0 (unreleased, continued): the tab kit, prompt cards, artifacts

The rest of plan `risu-elf-1-distributed-magpie.md` (Phases 2-4), on top of §1-17:

- **The tab kit** (`plugin/src/ui/kit.ts`): the five things every tab hand-rolled slightly
  differently - the gate (one empty-state copy per kind), the rebuild guard (declared `keys()`),
  the auto-clearing notice (10 byte-identical copies deleted), the menu-line search box (now
  installed whenever the gate passes; memory/trigger/vars/files gained the filter they lacked),
  and `savedText` (the 반영 rule worded once). `listRow` covers the two row idioms; `armed()`
  returns a controller so the Delete key and the 삭제 button share one two-step confirm (the
  files tab's bespoke confirmBar is gone). `renderActive`'s editor special-case became an
  explicit list of tabs without a menu-line tool. What is deliberately NOT unified is named in
  kit.ts's header.
- **Space images** (`blobimg.ts`): the proven bytes→Blob→objectURL pipeline extracted once
  (POST download, six in flight, LRU); markdown gains `![alt](path)` behind an opt-in callback,
  **space-relative paths only** - a scheme, a leading slash or `..` degrades to the alt text
  (an iframe fetching model-chosen URLs is an exfiltration channel). The stale "mainline has no
  img-src" comments now state the 2026-08 reality.
- **Prompt cards** (§2 of the user's ask): a style or a character is a CARD with its own
  `enabled`/`order` in its front matter (absent = OFF - no silent concatenation on upgrade),
  toggled on the row, edited in the CENTRE pane (the character modal is gone). A character is a
  folder card `studio/characters/<이름>/{prompt.md, preset.json, *.png}` with per-reference
  강도/충실도 presets; legacy stem-pairs migrate lazily. compose/plan speak plural styles;
  unstated = the active cards, explicit [] = none; the panel sends the active sets explicitly.
  Fixed on the way: `use_coords` only with real centers, and Korean folder names no longer
  collapse to one selection slug.
- **Character reference, measured first** (`docs/09 §7d`, probed live 2026-08-30): descriptions
  are V4ConditionInput objects, the strengths request field is
  `director_reference_strength_values`, information_extracted is pinned to exactly 1.0, the
  image must sit in the 1024×1536/1536×1024 bucket (the per-model internal `/encode-director`
  does not exist for v5 → v4.5-only), and **an accepted generation costs 5 Anlas, Opus
  included**. `nai.py` speaks that shape; the editor's 캐릭터 레퍼런스 section is gated on the
  `/studio/status` charref flag and cover-crops uploads into the bucket with a canvas.
- **Artifacts and image strips** (§5·§6): the wire vocabulary grew by exactly two events -
  `artifact` and `images` - pushed by tools through `session.push_stream_event` and drained
  right after their toolResult. `show_artifact(title, content|path)` writes markdown to
  `hina/<봇>/out/artifacts/` (files first; slugged, counted duplicates) and the ONE global
  viewer (`artifact.ts`, re-parented like the agent panel) overlays the current tab's centre -
  markdown through the DOM whitelist with space images, **never raw HTML** (user decision:
  AI-authored HTML executing with the plugin's iframe privileges is the line). 닫기 leaves a
  reopen chip and the file. A finished studio batch pushes its saved paths once as a thumbnail
  strip; fresh out/ images render the same way.
- Verified: gate ALL GREEN throughout; migration rehearsal on a data copy (17 files → space,
  manifest complete, second run a no-op, rollback dry-run clean); headless-Chrome probe at 390px
  shows docW=390 on the studio and files tabs (no horizontal scroll).

## 1-17. 2026-08-30 - 0.11.0 (unreleased): the ONE global file space, and the studio rebased into it

The `studio-asset` branch (12 commits, forked at v0.9.6) was rebased onto master - the only
conflict was this file's deploy row - then fast-forwarded in. Two semantic follow-ups landed
with it: the studio is a **third screen** (`mode:'studio'` on /chat, `agent.screen_gate` as a
pure function; adopt passes there, everything else refuses naming the actual screen - and
`session.SCREEN_MODES` now includes it, because the wire filter silently dropped it at first),
and **asset adds read back like every other write** (writeCharacter verifies the three asset
lists; an unverified adopt fails the action instead of reporting success).

Then the space (plan `risu-elf-1-distributed-magpie.md`, Phase 1, C1-C4):

- **One root, `data/space/`** (`workspace.globalPath`): `projects/<봇이름>/` the user manages,
  `studio/` the library (wire paths are space-rooted; `studio._rel` keeps bare paths working),
  `hina/<봇이름>/{scripts,scratch,out}` the agent's per-bot work, `.hina/` machinery. Bot folder
  names are the bot's own name, pinned in `.hina/bots.json`; collisions take `~2`.
- **SYSTEM stays outside the space** at `data/workspace/<key>/` (card.md, original/, .scratch/
  with scope.db): everything inside the space is readable by every sandbox, and another bot's
  scope.db must not be. The wire reaches it read-only with `system:1`. The DATA axis (scope.db
  contents, docs/07) is untouched.
- **Sandbox**: root = the space, plus this bot's SYSTEM (read; only its .scratch writable - so
  original/ is now write-protected from scripts, tighter than before). cwd = the bot's hina
  home; helper scratch/out follow; uploads() reads projects/<봇>/. Skills copy to home/skills
  per run as before.
- **Agent tools**: list/read/write_file over the space (`system/` and `skills/` prefixes),
  new `find_files`/`search_files` with counted-truncation lines (docs/07 §3-3);
  studio_list/read/write absorbed into the general tools; `studio_adopt` proposes the image's
  own global path - `stage_to_bot` and the copy hop are gone. 정리 is per-bot (`clean_bot`).
- **Boot migration `space_v1`**: uploads→projects/<봇>/, out·scratch·scripts→hina/<봇>/,
  data/studio→space/studio. Move + manifest only (`.hina/migration-space_v1.json`), no deletes;
  `pyserver/tools/rollback_space.py` replays it in reverse. A studio on a configured
  libraryPath is not moved and the status line says so.
- **0.11.0** on both sides - the wire changed shape, the version gate must trip. New
  tests/test_files.py joins the gate; test_sandbox asserts both directions of the wall.

## 1-16. 2026-08-30 - v0.10.0: the edit-session lifecycle - nothing stays silently pending (schema 13)

The user rolled the three post-release commits back (`discarded/snapshot-fixes-2026-08-29` keeps them;
their commit messages are the bug-repro record) and redesigned the lifecycle in one pass. The stated
problems: a backend "임시저장" (= the working copy) that survives every exit unresolved, no visible
cancel, bot/chat edits interleaving ("saving the bot quietly re-saved the chat"), too many automatic
snapshots, and a version list the user cannot trust because nothing in it was consciously saved.
Six commits, each gate-green:

- **Rollback base**: `origin/master` (= eb1b725, v0.9.6 + release docs). The discarded branch's
  writeBackAll ("반영 writes both halves") was explicitly NOT re-adopted - the design goes the other
  way (one dirty thing at a time).
- **lifecycle 1/3 (backend)**: the three data-loss fixes re-landed clean - a restore writes the
  working copy only (`store.restore_turns`; via `ingest_chat(force=True)` it rewrote the baseline,
  so 반영 found 0건 and the next reopen adopted it away); an empty upload over held turns is a
  PocketRisu stub and is refused (`skipped`, force/🔄 still passes); `POST /reset` discards all
  three materials (turns + local lore + memory, new `store.reset_lore_local` / `memory.reset_working`)
  and every reset clears conflict marks (a surviving mark kept 반영 blocked over rows that no longer
  differed). Dead `rebase_*` family deleted. `tests/test_lifecycle.py` joins the gate.
- **lifecycle 2/3 (backend)**: schema **13** - a `kind` column ('user' | 'auto') on both checkpoint
  tables, backfilled once from the labels the code always used (a column, not a label convention:
  the user can rename a label). Auto snapshots self-prune inside create() to `limits.autoBackupKeep`
  (default 5, never zero - RisuAI has no undo for a plugin write); the restore dedup folds only the
  auto 'restore 직전'. '복사본 저장 직후' is no longer snapshotted (the copy in RisuAI is the backup).
- **lifecycle 3/3 (backend)**: `GET /workspace/dirty` (the whole bot: card + every loaded chat, each
  with pending total and conflict count) and `workspace.cross_scope_blocker` - the one-dirty-thing
  rule as a refusal. Guarded at the only two doors that write a working copy without the bars:
  `actions.decide` (via `scope_of`; a lore row answers for itself, global = card material) and
  `h_approve`. A refused approval stays pending. A card write is blocked by every dirty chat
  including the acting one - that pairing IS the reported bug.
- **plugin: write verification**: both host writes read back and compare (`WriteResult.verified`);
  unverified = no commit, no re-read, working copy kept, the reason shown (RisuAI open elsewhere is
  the usual one). This was the worst v0.9.6 hole: a failed write followed by the re-read replaced
  the working copy with the text the write had just failed to change - gone from both sides.
  `rereadCard` now carries the edited chat (chatIndex), ending the quiet activeChatKey swap after a
  card 반영.
- **plugin: 변경 취소** on both bars (two-click, visible only while dirty, names what went); the
  "기준선으로 되돌리기" rows left the 반영 popovers - one verb, one place.
- **plugin: the leave guard** (`ui/leaveguard.ts`): X, the 선택 tab, 봇 편집, chat rows, the header
  🔄 and the agent's cross-scope open-tab all funnel through `ensureResolved` → per dirty scope:
  [반영하고 계속] [버리고 계속] [계속 편집]. Exempt where the action is at home (a chat in itself,
  봇 편집 / snapshot restore in the card). A dead backend never locks the user in. The browser
  closing remains the one unguarded exit - the reopen 3-way merge (§1-13) is unchanged and covers it.
  Picker rows carry a "미반영 N" badge; opening a stub chat surfaces the refusal.
- **plugin: 버전 lists 'user' snapshots only**, autos behind "자동 백업 N개 보기" (restorable, not
  renamable, flagged as possibly behind RisuAI); `/checkpoint/clear` sweeps saved rows only.

Staging round (backend files scp'd to the test server, schema 13 backfill verified live): the user
confirmed the intended behaviour and caught two more - (1) an empty FIRST upload also founded a
0-turn chat (the guard only protected chats already held); the rule completed with a `live` flag -
the plugin marks the chat RisuAI has open, the one chat a lazy host never stubs, and only `live` or
`force` may ingest empty; `materialize` now stops at a refusal instead of overwriting the frozen
original and merging memory/lore from the stub. (2) the 반영 popover hint predated the leave guard -
reworded. Plus, by request: a mode chip in the header (챗 편집 / 봇 편집, edit tabs only) and the
same line injected into Hina's per-run instructions (`@agent.instructions` over `Deps.mode` - it
used to learn the mode only from a tool refusal).

Verification: gate ALL GREEN throughout; the smoke walks the unverified write, the discard button,
X→stay / picker→discard / mode-switch→apply, and the version-list fold end to end. Manual checks
still owed before a release (real RisuAI): the 3-choice modal on 챗→봇 switch, a PocketRisu stub
chat from the picker, an unverified 반영 with RisuAI open in two windows, reopen-merge after closing
the browser dirty, and a schema-12 DB start (kind backfill line in the log).

## 1-15. 2026-08-29 — v0.9.6: clicking a chat loads it, and 반영 follows the chat that was clicked

Reported: selecting a chat that was not loaded flashed "open that chat in RisuAI first and press 🔄", yet
**이 봇의 모든 챗 불러오기 immediately below loaded every chat of the bot and let you edit exactly those chats.**
So the refusal was never a constraint — it was a detour around one that had already been lifted. RisuAI hands the
plugin the whole selected character, chats included, and `getChatFromIndex` reads any index of it.

- **`state.openChat(index)`** — the picker row now uploads that one chat (`upload({ chatIndex })`) and opens the
  editor on it. The row's button says 불러오는 중… while it runs: a few hundred turns is megabytes, and it is the
  one click on that screen that is not instant.
- **The write-back had to move with it, and this is the part that was a latent bug.** `writeBack` and `saveCopy`
  addressed `state.slot` — *whichever chat RisuAI has open* — so the pre-existing 모든 챗 불러오기 path could send
  chat B's material into chat A. The turn paths would have failed loudly (`beforeTurns` mismatch, or an unknown
  `msgId`), but a **lorebook or memory-only** write-back on two chats whose lorebooks were both empty passed every
  guard and landed on the wrong chat. Both paths now go through **`state.chatSlot()`**: the chat **id** is the
  identity, and the index is re-derived from a fresh `readCharacter` — an index recorded at upload time is stale as
  soon as chats are reordered, copied or deleted in RisuAI. `host.writeChat` then re-reads at that index and still
  refuses the write if the id moved again in between, so the two checks are belt and braces.
- **`rereadChat`** (the re-read that follows a successful 반영) took the live chat too, which would have left the
  edited chat holding a baseline one write behind. It now re-reads the chat that was actually written.
- The one real refusal that survives: PocketRisu loads chats lazily and hands `readCharacter` **stubs** with no
  `message` list for chats it has not opened yet (already known — `host.cloneBot` skips them). `state.chatAt`
  therefore asks `getChatFromIndex` first and falls back to the card's copy, and only when both are stubs does the
  picker say "RisuAI가 이 챗을 아직 읽어 두지 않았습니다" — the old message, now an exception rather than the rule.
- Covered by `tests/plugin_smoke.mjs` → `test_open_a_chat_risuai_does_not_have_open`: click the chat in the folder
  (RisuAI's `chatPage` stays 0 throughout), edit a turn, 반영, and assert the edit landed in `chats[1]` with its
  `chatId`s and turn count intact **and `chats[0]` byte-identical**. Gate ALL GREEN.
- **Confirmed on a real host (2026-08-29, the user)**: a chat RisuAI does not have open is written back and saved. That is the `docs/02` host constraint seen from the other side — the autosave `$effect` snapshots the **selected character's** whole `chats` array, so every chat of that bot is in scope and the only boundary is the character. Phase 0's T-12/T-13 (an existing
  index round-trips, a nonexistent one is ignored) were the grounds for expecting it; this is the measurement.
  **The character boundary does not fall with it**: a write to a character other than the selected one is still
  dropped by the host (`docs/02`), which is why 새 봇으로 저장 clones a new bot instead of editing another one in place.

## 1-14. 2026-08-29 — v0.9.5: the repo goes English

- **Every doc under `docs/` and all 27 GitHub release notes are now in English.** `README.md` and
  `pyserver/RELEASE_README.md` (shipped in the zip as `INSTALL.md`) stay Korean — they are what a Korean user
  reads. Korean that is a literal on-screen label or a printed string stays as written, with a one-time English
  gloss (`반영`, `⚙ → 연결`, `"이하 N개 생략"`); translating those would make them unfindable in a Korean UI, and in
  §1-12 below one of them is load-bearing evidence — the byte count only works with the Korean string.
- Structure was held line-for-line through the translation: every heading, table row and code fence is present
  and in the same order (`docs/04` grew 16 lines purely from paragraph re-wrapping).
- **v0.9.5 itself is a single change to the config template** (`config.DEFAULTS`), recorded in commit `cc7f403`.
  Nothing user-facing moved, and an existing `data/config.json` is left alone on upgrade.

## 1-13. Night of 2026-08-28 — v0.9.0: 3-way merge on reopen (changes on the RisuAI side were mistaken for "things I edited")

- Symptom (user): open the bot → upload → carry the chat further in RisuAI or edit the lorebook by hand → open again → old values show up as if they were new changes, and the diff is judged in the direction that **reverts to the past**.
- Cause: on reopen, **only the baseline** was moved to RisuAI's new values while the working copy was left as it was. Rows nobody had touched became `working copy ≠ baseline`, showed up as "modified", and the two sides of the diff flipped (`original` = RisuAI's new text, working copy = the old text). On top of that, the `patch` built in that state carried `{before: live value, after: stale value}`, which **passed** the `before` check in `host.writeCharacter` and approved the revert. Per material:
  - Turns: only `turns_original` was rewritten wholesale → turns added in RisuAI were classified as `removed` → `structural` → **the whole array replaced with the old one** (every message created since the last open lost).
  - Lorebook: **skipped entirely** unless it was a reset → RisuAI's edits were not even visible in the panel, and 반영 (write back to RisuAI) overwrote them with the old list.
  - Card fields, greetings, scripts, memory: only the baseline moved. Greetings, scripts and summaries are addressed **by position (index)**, so a single insertion throws all of them out of alignment.
- **`pyserver/app/merge.py` (new)**: `canon` (sort keys + ignore RisuAI's default booleans) · three-stage matching (content match → natural key → position) · a 3-way decision. The core safety logic in one line — **only `adopt` can lose anything, and it only happens when `ours == base`. So anything matched by position alone is never adopted; it becomes a conflict.** Natural keys: turn `msg_id`, lorebook `id`→folder `key`→`comment`→keyword set→first 200 characters of the body, Regex `in`, trigger `comment`, asset `assets/<sha256>`, summary `chatMemos`, chat variable name. `tests/test_merge.py` added to the gate.
- Schema **12**: `conflict_json` on five tables, `base_seq` on the three list-shaped ones (the working copy's `seq` gets renumbered by the move buttons, so the `before` list has to be ordered by this instead). Compatibility with existing DBs is **not** kept (user's decision) — the first startup after the upgrade DROPs the six working-copy tables; snapshots, sessions, presets and keys are kept. `db.transaction()` added: a merge runs "read the old baseline → decide → overwrite", so being cut off in the middle loses the ancestor (`execute` committed on every call).
- **Nothing of the working copy is left after 반영** (user's instruction): the `rebase` family removed, `POST /commit` and `/card/commit` leave only a snapshot, and the plugin re-reads what it just wrote and reloads only that scope (new `chatReset`/`cardReset` scope flags). **Exception — 복사본 저장 (save a copy) for chats**: that writes to a new chat, so the current chat's edits have not been written back yet; re-reading here would lose the edits, so it does not commit. As a bonus, `merge.decide` gets the rule "if both sides moved to the **same value** it is not a conflict" — even if the re-read right after 반영 fails, the next open converges quietly.
- **Write-back check**: `card.patch`/`store.patch` carry a `before` for every list (the baseline, in `base_seq` order) and, for structural changes, `beforeTurns` (ordered `msg_id` + FNV-1a 32-bit of the body), and `canon`/`sameList` in `host.ts` check **all of it before** writing. On a mismatch nothing is written and it says "패널을 다시 열어 병합한 뒤 반영해 주세요" (reopen the panel, merge, then write back). Before this there was **no check at all** on the lists (lorebook, greetings, scripts, the three asset kinds), so edits made outside the panel vanished silently.
- **Conflict UI**: `GET /conflicts` · `POST /conflict/resolve {kind,id,choice}` (plus a batch form), `ui/conflicts.ts` (⚠ 충돌 (conflict) badge · my version and RisuAI's side by side as a diff · two buttons · a modal that gathers them all), the conflict count on the chat and bot bars with **반영 blocked**, the tab badge in red, and one line of shell notice after reopening ("RisuAI 쪽 변경을 받았습니다 (수정 3건 · 추가 12건). 편집 중이던 1건은 충돌로 표시했습니다" — took in the changes from the RisuAI side, 3 modified and 12 added; 1 item you were editing is marked as a conflict).
- **0.9.3 (large file upload)**: the user tried to put a 138MB `.charx` into the workspace and failed. Two layers of size limit were the cause — the plugin rejects anything over 60MB (`tab-files.ts` SOLO), and the backend body cap is 64MB (`MAX_BODY_BYTES`). A character charx is normally 140–180MB, so it can never go in one request (the relay in front cannot take it either). **Chunked upload** added: `POST /files/upload-chunk` (the same binary framing as upload-many, header `{charKey,dir,name,rel,offset,total,last,extract}`); the server appends to `<name>.part` and **checks the offset against the real size on disk** (this stops retries and races from combining into a plausible-looking corrupt file), then verifies the size on the last chunk and renames. `.part` is excluded from listings. The plugin cuts files larger than a batch (16MB) with `file.slice()` — it does not read 180MB into one array. **Measured: a real 138MB charx in 9 chunks, 1.0 s, sizes matched.** Six regression tests (chunk received, incomplete not in the listing, mismatched offset rejected, completion, bytes match, size mismatch rejected).
- **0.9.2 (picker screen cleanup, zip README)**: the user's complaint was "I can't tell what any of the buttons are". On the picker screen only **봇 편집 (edit bot)** is left and `카드만 다시 읽기` (re-read the card only) is deleted (from 0.9 on, reopening merges by itself, and the header 🔄 is the only "throw away my copy"); bot snapshots have only **편집 (edit) · ✕** per row (the top "지금 편집 중인 작업본/현재/봇 편집" line and the cleanup controls at the bottom removed — there were four entry points to editing on one screen); chat rows have only **챗 편집 (edit chat)** (the `열림` and `불러옴` badges deleted); `다시 동기화` (resync) only when there was an error, an abort or a failure. **The README inside the zip = the repository root README** (`tools/bundle.py`), and the install guide goes in the same folder as `INSTALL.md` (previously the zip README was `pyserver/RELEASE_README.md`). The smoke test's assertion that "the resync button is there even after the sync finishes" was replaced with the new contract.
- **0.9.1 (same night, found right after deploying)**: because the reuse decision was based on whether a `chats` row existed, the **first open after schema 12 emptied the working copy was reported as "N added" rather than a reset** (the result was correct, only the notice was confusing). The decision now looks at **whether a `turns` or `turns_original` row exists** — right after the upgrade both are empty, so it is a reset, and when the agent has deleted every working-copy turn the baseline is still there so it does not reset (the deletion is respected). Regression test added.
- Tests: `test_reopen_merges_risu_changes` (adopt · keep · absorb · not structural · conflict · resolve · upstream delete) · `test_reopen_merges_card_and_lore` (card field adopted · lorebook adopted/kept/added · a greeting insertion does not shift the rest · the conflict list). The existing commit tests were fixed **to follow the real write-back flow** (the `write_back`/`write_back_card` helpers apply the patch to the chat/card to produce "this is what RisuAI now looks like", then re-read with `chatReset`/`cardReset`). A re-read creates new row ids, so the tests have to **look the ids up again** just like the panel does (`desc_id`).

## 1-12. Night of 2026-08-28 — v0.8.4: the culprit behind "the backend takes ages to connect" = an intermediate cache (confirmed from the log)

- Symptom: opening the panel in web RisuAI, the backend connection comes up a long while later, every time.
- **Evidence 1 — the log**: two `[plugin] connect recovered` entries in `server.log`, `attempts=5 seconds=49` / `attempts=6 seconds=79` (exactly matching the retry intervals 3, 5, 8, 12, 20 = 48 seconds).
- **Evidence 2 — the length of the error string**: at the time, `lastError=str(181)`. Working out the lengths of the two candidate strings, 181 = the "백엔드에서 Risu Hina 응답을 받지 못했습니다 (…)" string (90 characters) + `HTTP nnn · ` (11 characters) + **80 characters of body (hitting the slice cap exactly)**. So this was not a network failure: **an HTTP response arrived, and its body was non-JSON (HTML) of 80 characters or more**.
- **Evidence 3 — decisive**: during the two failure windows (21:04:30~21:06:29, 21:51:30~21:53:37) **zero requests reached the backend**, and the first request that did arrive (`GET /health -> 200 7ms`) succeeded immediately, with the recovered log written right after it. → The request never reached the origin yet a response came back = **something in the middle answered instead**.
- Checking what sits in front: the test server runs a **Cloudflare Tunnel** (two `cloudflared` services; it is a remotely-managed token tunnel, so the ingress config lives in the dashboard), and the backend listens on `127.0.0.1:6020`, **IPv4 loopback only**. The event log has nothing but the service starting at boot — no reconnections. In 0.7.2 we already confirmed that **the same edge ignores the query string and caches** (every asset thumbnail came back as one image) → there is a cache in front behaving like "Cache Everything + Ignore Query String", and the reading is that it had latched onto an error page and kept handing it back for `GET /health` for the length of the TTL (≈1 minute).
- Fix (on our side, at the root):
  - **Added a `POST /health` route** (same handler, same AUTH_EXEMPT). The plugin's connection probe `transport.probe()` goes **POST first**, falling back to GET on 404/405 (for backends at 0.8.3 and below). A CDN cannot serve a POST out of cache — a query cache-buster is meaningless at this edge (it ignores the query), so POST is the only sure method.
  - **`Cache-Control: no-store` on every JSON response** (`_json`). This API is per-request state throughout; nothing in the middle should be replaying it.
  - On failure, `transport.probeInfo` records **who answered** (status, content-type, cache-control, age, expires, 80 characters of body), and it is written into the `connect recovered` log as `lastProbe`. Only the CORS safelisted headers are readable, but content-type and cache-control are enough to tell an intermediary from the backend.
- Caught in the log as a bonus: on every reconnect recovery, `POST /workspace`, `assets manifest`, `/turns` and `/changes` were each logged **twice** → `state.connect()` calls `emit()`, the "connected by another route" watcher starts an upload, and right after that the reconnect loop starts one more. An in-flight promise guard added to `uploadAfterConnect` (the second call joins the first).
- Recommended on the user's side (dashboard): ① set **Cache Rule = Bypass cache** on the tunnel hostname (or set Caching Level to Standard) — this API must not be cached. ② point the tunnel ingress at **`http://127.0.0.1:6020`** instead of `http://localhost:6020` (the backend listens on IPv4 loopback only, so `localhost` can try `::1` first and produce a 502, and a cached 502 is exactly the symptom above).

## 1-11. 2026-08-28 — v0.8.3: one web-search tool card, one of three search options (the user's design)

- The user's instruction: "Replace search systematically, with a web-search-tool settings card under the general agent. One of three search options; picking the option at the top changes the layout below it; a test button. ① the main agent's built-in search tool (do not block specific addresses, use the test instead) ② a Gemini helper agent (instructions, fixed to Google AI Studio, default gemini-3.7-flash, key from a preset or entered directly) ③ an external search provider (duckduckgo by default, firecrawl and so on)."
- **The "search agent" preset kind is gone from the screen** (the DB row, the `agent_search` section and `/config/test section=agent_search` are kept). The agent tool is **a single `web_search(query)`** (formerly `web_research`): the per-mode docstring is injected at registration time via `websearch.tool_doc()` (`@agent.tool` reads the description at registration, so changing `__doc__` afterwards is useless), and `websearch.mode/provider` went into `presets.fingerprint()` so changing the mode rebuilds the agent. The instructions too: "for outside facts, use web_search".
- `websearch.py` rewritten — `mode()` native | gemini | provider (the default; the old `provider=native` maps to native), `ready()/why_not()/tool_doc()/run()/test()`:
  - **native**: against the general agent's endpoint (`config.agent`), **tries the candidate shapes one after another** and remembers the first that answers in `websearch.nativeShape` (the test searches again with `force`). The host-specific certainties first — `ollama.com` (**the Ollama cloud `POST /api/web_search`**, same key; a result list) · `anthropic.com` (`web_search_20250305`) · `generativelanguage.googleapis.com` (grounding) — then, for any host at all, four OpenAI-compatible guesses: Responses `web_search` → chat `vercel:exa_search` → chat `web_search_options` → OpenRouter `plugins:[{id:web}]`. An empty response counts as a failure (Vercel's Responses returns 200 with an empty output). No address whitelist.
  - **gemini**: Google AI Studio's **native REST** (`v1beta/models/<m>:generateContent`, `tools:[{google_search:{}}]`, `x-goog-api-key`) — the OpenAI-compatible layer has no grounding. The answer plus the URLs in `groundingMetadata.groundingChunks` as sources. The key is `geminiKeyRef` (the id of an entry on the API key tab) or `geminiApiKey` (secret: KEEP, redact), the model defaults to `gemini-3.7-flash`, and a default instruction text is supplied. **Not measured** (no Google key on the remote machine) — the request format was parse-verified against a fake response.
  - **provider**: the existing five plus **Firecrawl** (`v2/search`, with `scrapeOptions.formats=[markdown]` putting part of the body into the summary column; it also reads the v1 `data[]` shape). The main agent reads the results itself (previously the search preset's model read them).
  - `POST /websearch/test` → `websearch.test()`: `{ok, mode, detail(shape, model/provider), text, error, ms}`; native can take a few minutes (60 seconds per candidate). The plugin waits 330 seconds.
- Plugin `buildWebsearchCard()` (presets.ts, `#websearch-card`): directly under the general agent card, a "검색 옵션" (search option) select → switching the per-mode panel (`.wsmode`), 저장 (save) · a test question · 테스트 (test) (saves, then runs a real search and shows the results and the time taken). The Gemini panel: model, a select over the key list (`/keys`) or direct entry, an instructions textarea plus "기본 지침으로" (back to the default instructions). The search agent card, `testButton('search')` and the unset button are removed. Smoke: card position, the order of the three options, provider as the default, panel switching, the test button (linkedom's select has no `.value` setter, so it is chosen through the `selected` attribute). test_http: the three modes, the default, native's not-ready reason, gemini with no key / a key / KEEP / redact, firecrawl.

## 1-10. Morning of 2026-08-28 — v0.8.2: the search engine moves inside the agent · built-in search measured · 3 mobile items · "no backend connection after another plugin updates"

- **"Why are the agent and the provider separate?"** — the roles: the preset model composes the query and reads and organises the results; the provider actually queries the web. A vendor's built-in search does not come through the OpenAI-compatible chat completions path (relays such as Vercel), so we have to attach a search engine ourselves. UI: the "검색 제공자" (search provider) card was folded **inside** the search agent card as a `details.fold` labelled "검색 엔진 — 기본 DuckDuckGo · 결과가 부실하면 여기서 바꿉니다" (search engine — DuckDuckGo by default, change it here if the results are poor) (for the user it is "just pick one preset"). Smoke-tested.
- **Built-in search measured** (the test server; the probe script was deleted after running, and credentials never left that PC): Vercel AI Gateway (gemini-3.7-flash): the `google_search` and `web_search` types give 400 (allowed: function · custom · `vercel:exa_search` · `parallel_search` · `perplexity_search` · `tako_search`), and `extra_body google.tools` is silently ignored. `vercel:exa_search` 17.3 s · $0.066 · the 8/24 release (approximately), `vercel:parallel_search` 10.2 s · $0.032 · **the March release (a five-month-stale wrong answer)**; prompt tokens 38k–72k (the gateway stuffs the results into the prompt). → a **`native` provider, "모델 내장 검색"** (the model's built-in search): `websearch.native_kind()` picks the shape from the endpoint's host (`ai-gateway.vercel.sh` → vercel, '' when it recognises nothing); `agent.native_research()` calls it directly without pydantic-ai (vercel uses `exa_search`), with `research()` branching first; `POST /websearch/test` runs one real query asynchronously. **The default stays duckduckgo** (a fresh install may have neither). Three test_http cases (the list, the not-ready reason, and the test giving the same reason without making a call).
- **risu.xyz "no backend connection for a while after another plugin (cupcake) shows an update notice"** — checked the RisuAI source (`plugins.svelte.ts`, `apiV3/v3.svelte.ts`, `factory.ts`): `updatePlugin → importPlugin → loadPlugins()` → `loadV3Plugins` **unloads every running V3 plugin** (waits 1 second for the onUnload callback → `host.terminate()` = remove the message listener + **remove the iframe**) and runs them again. So whenever any plugin is updated or installed, our panel disappears and the next open is a cold start. The server ring log (06:52:56 `GET /health` → **a 2-minute gap** → 06:54:57 `/health` plus a normal 3-second load, no `connect recovered`) shows the first open sitting for 2 minutes in `readHost` (the host bridge `getCharacterFromIndex` = `$state.snapshot(the whole character)`) — the backend answered instantly, but the panel was empty and that read as "not connected" (the same symptom as round 10's "3 minutes for the first connection on web"). Fixes: (1) **boot stages** in the header status line ("백엔드에 연결하는 중… / RisuAI에서 봇을 읽는 중… / 백엔드에 올리는 중…" — connecting to the backend / reading the bot from RisuAI / uploading to the backend), (2) `clientLog('boot', {connectMs, hostMs, uploadMs, platform, hostError})` on every open — warn if hostMs > 5 seconds, (3) `clientLog('unloaded by host (plugin reload or disable)')` in `onUnload`, (4) `h_clientlog` records the strings in detail verbatim (`_client_detail`; previously the content vanished as `agent stream error {error=str(71)}`). The next report can be settled from the log.
- **Three mobile items** — measured with `tools/harness.mjs` (the plugin bundle + a stub host for the browser + a temporary backend, captured in headless Chrome). Headless Chrome **refuses a window width under 500px** (at viewport 500 only the capture was cropped to 390, which made "the buttons go off screen" look real when it was an illusion) → the plugin page is put in an iframe of the requested size (`/?w=390&h=760`) so the media queries see the iframe width; with `&probe=1` the layout numbers are written to the parent's `#probe` via `postMessage` and read out with `--dump-dom`. The real problems confirmed: ① the switch button (a floating pill) sits **on top of** the attach and send buttons in the AI chat view, and its label is the name of "the other side", which is confusing → a segment bar at the top of the split, `.mbar` (📄 편집 | 💬 AI 챗, current view lit) plus "☰ 목록 펼치기/접기" (expand/collapse the list) on the tree tab (`.m-list`: 150px ↔ 62%); ② the tree strip had `max-height:190px` + `overflow-y:hidden` (inherited from the strip rule), so everything from the fifth item on was unreachable → `.explorer:has(.tree)` is block · 150px · `overflow-y:auto`; ③ the header status pill folded into 3 lines at 80px → one line, nowrap, with the bot name hidden.
- **Stretching the input box pushed the buttons off screen** — the textarea's default `resize: both` dragged the width along and pushed things outside the column → `resize: vertical`, `max-width:100%`, `max-height:min(220px, 40vh)`.
- Using the harness: `node tools/harness.mjs --port 8765` → `http://127.0.0.1:8765/?w=390&h=760&tab=botlore&view=centre` (`tab=settings&sub=에이전트`, `mode=chat&tab=editor`). Capture: `chrome --headless=new --window-size=520,820 --virtual-time-budget=9000 --screenshot=<abs> <url>` — **a separate profile directory for every capture** (with the same `--user-data-dir` it hands off to the live instance and exits, so no file is produced), and the output path must be an absolute Windows path.

## 1-9. Night of 2026-08-27 — v0.8.1: the web search agent could not search in the first place

- Structure: the search agent = the model from the `agent_search` preset + the **search provider API** in the `websearch` section (brave, tavily, serper, searxng). But **the card for configuring the provider was not in the plugin** (only the settings section existed, and the help text pointed at "the connection tab") → `research()` always said "웹 검색 프로바이더가 설정되지 않았습니다" (no web search provider is configured).
- Fix: `websearch.PROVIDERS` + **DuckDuckGo as a key-free default provider** (parsing `html.duckduckgo.com/html`, unofficial, measured OK), `provider_id()` empty → duckduckgo, `configured()/why_not()`, `GET /websearch`, `POST /websearch/test`. Plugin: a **"검색 제공자" (search provider) card** under the search agent card on the agent tab (choice, key, address, result count, save, search test). test_http `test_websearch_card`.
- **The main agent does not search the web itself**: the `web_search` tool removed, `web_research` always registered (returning an explanatory string when there is no search agent), and a rule in the instructions. Measured remotely: the search agent (gemini-3.7-flash@vercel) test succeeded in 26 seconds — the `ReadTimeout` on the user's screen was a tool round exceeding 60 seconds per request (`reasoning: high`) → the test now allows 110 seconds per request with `reasoning_effort=low`, and the plugin waits 240 seconds.
- **Lorebook writing-rules skill** `seeds/risuai-lorebook-style.md` (on by default, SEED_KEY v4): measured against Parma Knights (81 entries) — the body runs `### heading` → `#### subheading` → bullets, character sheets are 7–13k characters over 17 subheadings, keywords carry English/Korean/Japanese aliases, insertorder is layered (10000 output format · 2000 always-on canon · 1000 leads/system · 980 arc stage · 900 royalty · 800 supporting cast · 700 worldbuilding · 600 places · 500 monsters · 300 extras), 7 folders, the only decorator is `@@position pt_PI` on system entries, and progressive state uses the CBS `{{#when}}`. **Correction of fact**: `@@position`, `@@role`, `@@scan_depth` and `@@priority` are all in the RisuAI source (`lorebook.svelte.ts`, the `CCardLib.decorator.parse` callback) and do work (one per line at the very top) — the house style simply does not use them, and priority is the `insertorder` field (it is priority and order at once: a larger value survives the budget and is placed first). §5 of the spec skill corrected. `insert_order` and `folder` arguments added to the agent's `propose_lore_add/edit`, `order=` to `list_lore`, and a rule in the instructions. A **priority field** in the plugin's lorebook editor plus a numeric tag in the list (before this there was no field, so everything was 100).
- Agent panel: after the stream's `done`, it keeps blinking "제안·변경 카드를 정리하는 중입니다…" (organising the proposal and change cards…) while the cards (proposals, approvals, out/) load, and shows "완료" (done) once they are all in (before, the clock stopped and the cards turned up late, so it looked hung).

## 1-8. Night of 2026-08-27 — v0.8.0 **BETA**: 5 items of round 10 feedback (batch upload)

- **Folder upload speed** (1003 assets were slow) — one request per file plus base64 JSON was the cause. `POST /files/upload-many`: a binary body of `[u32 header length][JSON header {charKey,dir,extract,files:[{name,rel,size}]}][bytes back to back]`, and the plugin bundles roughly 16MB at a time and sends **2 concurrently** (`transport.postBytes`, `state.uploadBatch`); if a whole batch fails, only those files are retried individually. Files over 60MB are rejected. `files.upload_many` + a test_http check.
- Added to the picker screen's notice while disconnected: "웹 RisuAI(risuai.xyz)에서는 최초 연결까지 3분 정도 걸릴 수 있습니다 (프록시 → 직접 연결 폴백)" (on web RisuAI the first connection can take about 3 minutes — proxy, then direct-connection fallback) (only on a web host).
- The AI chat pane defaults to **50%** width (`.right { flex: 0 0 50% }`, double-clicking the gutter also gives half; the storage key was changed to `panelWidth2` so old values are ignored).
- The "weird characters" in front of file names = 🖼 and 🗜 breaking in an environment with no colour emoji font → files get an extension tag (`png`, `md`) and only folders get 📁.
- The count next to a folder: a pill badge (`.filetree .treebranch .n`, blue background when selected).
- The 새 봇으로 저장 (save as a new bot) tooltip and help text now say "기준선(편집 전 상태)" (the baseline — the state before editing). A BETA line in the README.

## 1-7. Night of 2026-08-27 — v0.7.2: 13 items of round 9 feedback (an intermediate cache collapsing the thumbnails into one · save as a new bot)

- **Every asset preview was the profile image** — the server log shows **only one** `GET /assets/blob` arriving per grid render (178KB). Every key was correct and present. So a cache between the browser and the backend (the tunnel edge) ignored the query string and returned the first response for every key (RisuAI's sw.js only catches `/sw/*` and `/tf/*`, so it is not that). Fix: binary reads go over **POST** (`POST /assets/blob {key}`, `POST /files/download {charKey,path}`) with `Cache-Control: no-store`; GET is kept for tooling.
- **Workspace "Cannot read properties of undefined (reading 'filter')"** — when the same middleman returns HTML with a 200, `readJson`'s `{_raw}` fallback flowed on as if it were a normal response and blew up at `data.areas.filter`. `transport.json()` now detects `{_raw}` and throws "백엔드 대신 다른 응답이 왔습니다 (JSON 이 아님): …" (a different response arrived instead of the backend's — not JSON: …), and the files tab records the failure in `clientLog` with a stack.
- **The URL and token fields looked empty after a plugin update** — RisuAI clears `//@arg backend_url/backend_token` on every update, while the real values were in `pluginCustomStorage`. The two `@arg` lines were removed from the header and the `getArgument/setArgument` path deleted — ⚙ → 연결 is the only place to enter them.
- Settings connection tab: the "에셋 덤프 실측" (measure asset dump) card deleted (`measureAssetDump` survives only in code); "에셋 스토어" (asset store) → **"포켓리스 직렬연결 (포켓리스 사용시만)"** (direct PocketRisu connection — only if you use PocketRisu).
- **Search agent connection test** — `POST /config/test {section:"agent_search"}`, the same button on both preset cards.
- Skills: every seed on by default, the "말투 통일" (unify the tone) seed deleted (`RETIRED_SEEDS`), and existing installs get `skills.defaults_once()` (migration `skills_defaults_v1`: turn everything on and delete the retired seed). The skill card's description became "매 요청에 실리는 것은 이 목록뿐 … 본문은 load_skill 로 그때" (only this list rides on every request … the body comes then, via load_skill).
- Meta tab order: name → description → first message (+ alternate greetings) → global note override → divider → bot version → creator notes (`FIELD_RANK`).
- AI chat: the attach button goes **above** the send button, stacked vertically (`.agentbtns`).
- **Cloning hung at "복제 중…"** (cloning…) — RisuAI's db permission dialog opens **behind** the fullscreen plugin container. `host.cloneBot` now calls `hideContainer` before `getDatabase` and `showContainer('fullscreen')` when it finishes.
- **Create a cloned bot → 새 봇으로 저장** (`state.saveAsNewBot`): clone the current RisuAI state (the baseline) as "<이름> (백업)" (<name> (backup)), chats included → write the edits back into this bot and commit → carry on editing. Popup: "현재 편집 중인 봇을 새 봇으로 저장하였습니다. 기존 봇은 "…(백업)" 이름으로 복제되었습니다." (the bot you were editing has been saved as a new bot; the original was cloned under the name "…(백업)"). The agent's `propose_clone_bot` is unchanged.
- Smoke: `test_save_as_new_bot` (the backup name, chats coming along, the edits written to the live bot, container hide/show, returning with no changes).

## 1-6. Night of 2026-08-27 — v0.7.1: 4 items of round 8 feedback (partial-replace tools · a hooks reference)

- The header connection status is only a dot + "백엔드 연결 안 됨" (backend not connected) + (retrying) — the error text and the settings button moved to the picker screen notice and the ⚙ → 연결 diagnostics (they stay in the tooltip).
- The skills card was holding on to a pre-connection error ("토큰을 보내지 않았습니다" — no token was sent) → `buildSkillsCard({onMount})` registers it in `refreshers` (the same path as the preset and key cards).
- **Partial-replace tools** `propose_lore_replace / propose_memory_replace / propose_card_replace(find, replace, replace_all)` — `textedit.replace_once` (exactly one site; none, and it hints at similar lines; two or more, and it demands context). The whole-replace tools' docstring became "only when rewriting the whole thing". A rule added to the instructions. `tests/test_textedit.py` in the gate.
- **A RisuAI processing-order reference** `seeds/risuai-hooks.md` (verified against the sources `index.svelte.ts`, `scripts.ts`, `scriptings.ts`: editinput (stored) → start → editprocess (for the request) → assembly → Lua editRequest → model → editoutput (stored) → output → editdisplay (displayed); the Lua hook runs before the regexes of the same stage; `@@emo/inject/move_top/repeat_back`, the `<order N>` and `<cbs>` flags, a misdiagnosis table). Seeded as an on-by-default skill (`SEED_KEY` v3 — existing installs pick it up on the next startup), with a 6-line summary in the instructions.

## 1-5. Night of 2026-08-27 — v0.7.0: 14 items of round 7 feedback (a misdiagnosed connection · files tab rewritten · diff)

- **"Please turn on Use Plain Fetch" was a misdiagnosis.** The server log (`/logs`): 19:30:04 `/health` 200 → up to 19:32:04 the requests **never reached the backend at all** → normal from 19:32:04 on, with no config change. So it was the tunnel/VPN warming up. Checked the mainline source (`globalApi.svelte.ts` `fetchNative`): on web, `throughProxy = !db.usePlainFetch`, and `networkRoute:'local_network'` applies only to private IPs, where web throws anyway. Fix: `transport.connect` now (a) on a fetch exception → "백엔드에 닿지 못했습니다 (원인) … 자동 재시도" (could not reach the backend (reason) … retrying automatically), (b) on a signature mismatch → **quotes the response it got** ("HTTP n · 80 characters of body") — Plain Fetch is mentioned only as the third possibility on the diagnostics card. `startReconnect` now **retries forever** at 30-second intervals (it used to give up after 10 → the user reloaded), the header shows "자동 재시도 n회째" (auto-retry number n), and the moment it connects `clientLog('connect recovered', {attempts, seconds, lastError})` means **next time the actual error is in the server log**.
- **Agent panel**: (1) the timer stopped at the first text, so the clock next to the tool stage's "…중입니다" (…in progress) was frozen → it now runs to the end of the turn (`finish`). (2) tool chips were pinned to one line **above** the body → the bubble became **sequential segments** (chip line → body → chip line → body…, with permission cards in place too). (3) approval request cards get **전체 승인·실행 / 전체 거절** (approve and run all / reject all) (run in sequence, stopping on failure) plus folding past 6 items. (4) the send button vanished when the panel was narrowed → `.agentinput { flex:1; min-width:0 }` + `.sendbtn { flex-shrink:0 }`.
- **Workspace files tab rewritten** (`tab-files.ts`): left = **the folder tree only** (areas and subfolders, carets, droppable folders), centre = **the file list of the selected folder** (name, size, modified; checkboxes; click/Ctrl/Shift multi-select; Delete to delete — a confirmation line plus Delete once more; Enter/double-click to open; Ctrl+A) or a **thumbnail grid** (image folders, 6 at a time through the backend's `/files/download`), a preview (text, images; everything else saves), **download = one zip when it is several files or a folder** (`POST /files/zip`, named from the common parent), **drag upload** (file and folder trees via `webkitGetAsEntry`, folder upload via `webkitdirectory`, with progress shown), **a zip is extracted or left as-is** by choice (`/files/upload extract`, excluding `..`, absolute paths and `__MACOSX`, capped at 512MB/5000 entries), out/ is a valid upload target too, and nested folders are created automatically. "임시 문서" (scratch documents) is a virtual folder. base64 via FileReader (the old byte loop took seconds on 20MB).
- **Tab position**: the asset sync badge (`margin-left:auto`) sat between assets and workspace files, which pushed the files tab to the opposite end → the badge moved to the end of the row.
- **Deleting bot snapshots from the picker screen** (a ✕ per row plus cleanup of the last 5 / all), **immediate feedback on snapshot deletion** (the row dims — the server takes 5ms, the round trip is the slow part; the confirmation label is "삭제 확인" (confirm delete)).
- **Focused editing** (`dom.focusEdit/focusButton`): a ⤢ on the text boxes for meta, lorebook (chat/bot), Regex (out, background HTML), Lua and long-term memory — a full-screen modal whose input is mirrored into the original box in real time (saving still uses the original button).
- **Diff of the changes** (`dom.lineDiff/diffView/diffCard`): an LCS line diff (common head and tail stripped, capped at 4M cells), IDE-style marks down the left (a coloured −/+ gutter), identical runs folded as "… N줄 같음" (… N lines identical). Meta, Regex, background HTML, Lua, long-term memory (when open) plus the lorebook (a content diff + a summary of name/key/always-on changes). The backend sends `original` along: `store.lore()` and `card._script_row()` (edited rows only).
- **Asset thumbnails**: calling the host's `readImage` for 300 images at once broke half of them on web → **prefer the backend store's `/assets/blob`** (whatever is present), 6 at a time, with the host as the fallback.
- Skipped: line wrapping in the mobile search box (the user said to skip it).
- Verification: test_http plus zip/extract/original checks (482 ok), smoke rewritten for the files tab plus diff/focused-editing checks (320 ok). The Plain Fetch row of the docs/05 troubleshooting table replaced.

## 1-4. Morning of 2026-08-27 — v0.6.2: two errors in the server log

- **A Responses endpoint not answering** = `400 Invalid 'input[29].id': 'reasoning'. Expected an ID that begins with 'rs'`. pydantic-ai's chat/completions path leaves the response's `reasoning` field as `ThinkingPart(id='reasoning')`, and the Responses path resends the history's ThinkingPart as a reasoning item with that `id` intact → switch a preset from the gateway to a Responses endpoint and it blows up. Fix: `session.neutralise_thinking(history, model)` — when the target is `OpenAIResponsesModel`, keep the id only for items that start with `rs_` and come from the same system, and set the rest to `id=None, signature=None` (the condition under which pydantic-ai does not send them). `tests/test_history.py` added to the gate.
- **Only 18 lorebook entries** = `list_lore` attached 1500 characters of body each and was silently truncated at 25000 characters. Fix: the listing carries all of them with no bodies (name, key, always-on, character count, an 80-character preview, and an explicit "이하 N개 생략" (N further entries omitted) past 60000 characters), bodies come from a new tool `read_lore_entry(id)`, and `read_lore` is identical to the listing. **Correction**: a workaround through scripting did exist — the sandbox already has `.scratch/scope.db` with only this bot's rows copied into it, plus `risuhina.lore()/conn()` (it is in the instructions too). The agent did not use it, and the tool did not report the truncation.
- **Planning for the next session (user's instruction: no simple fixes)** → `docs/07-agent-data-access-plan.md`: the snapshot (`scope.db`) versioning issue (the stamp cannot see changes to lore, script content, assets or memory), the two-pronged permission model (tools vs scripts), option A (strengthen the stamp) / **B (a live, read-only, bot-scoped connection to the original DB through an authorizer, with the settings and API key tables blocked at the source and every write going through the approval queue)**, and a full audit of the truncation rules.

## 1-3. Night of 2026-08-26 — v0.6.1: 10 items of real-use feedback on 0.6.0

- **Thumbnails on web too**: the CSP in RisuAI mainline's `factory.ts` changed to `img-src * data: blob:` (8/25 source; the old note "mainline has no img-src" is stale) → the `hostPlatform==='web'` gate in `tab-assets.loadThumb` removed. Thumbnails go `readImage` → blob (nothing to do with the backend; the hash key is the same).
- Markdown **tables** (`markdown.ts` GFM tables, alignment colons), and `renderMarkdown` for update notes.
- Snapshot **delete/cleanup**: `snapshots.delete/clear(keep)` and `delete_card/clear_card`, routes `/checkpoint/{delete,clear}` and `/card/checkpoint/{delete,clear}`, UI `snapshotCleanup` (✕ per row, last 5, all). A "현재" (current) row at the top of the version list plus a "최신 스냅샷" (latest snapshot) badge (chat, bot, and the bot picker screen).
- The snapshot list on the bot picker screen became a full-width `chatlist snaplist` outside the card (the same shape as the chat list). **The default mode is bot** (`shell.mode`, `state.editMode`). `openPicker` reopens after a preset is saved. Popover `maxWidth = vw-16` plus `.catalogpop` width `min(520px, 100vw-32px)`. Help text shortened.
- test_http: checkpoint delete/clear checks.
- **Single-screen mobile** (`panes.ts` `mobileToggle`/`showMobileAgent`, `.split.m-agent|.m-centre`, `localStorage hina.mobileView`, agent by default): at ≤760px the gutter is hidden and the `.mtoggle` button at the bottom right swaps between the edit screen and the AI chat. Dragging leaves an inline flex-basis, hence `!important`.

## 1-2. Night of 2026-08-26 — v0.6.0: parameters are data, not code (docs/04 Appendix H)

- **Why**: pydantic-ai sends `temperature` even to the gpt-5 family (400 "Only the default (1) value is supported"), puts `strict:true` in tool definitions, and sends the cap as `max_completion_tokens`. Survey (from the docs, 2026-08-26): official OpenAI **refuses Chat Completions with tool calls outright** on the gpt-5.6 family (Responses required); the Anthropic, Gemini and Vertex compatibility layers **ignore** fields they do not know; Ollama takes only `max_tokens`; OpenCode splits between `/responses` and `/chat/completions` per model, and Go is `opencode.ai/zen/go/v1`; Neuralwatt = `api.neuralwatt.com/v1`; Vertex takes OAuth tokens only (no API key).
- **Structure** (`pyserver/app/providers.py`): `PROFILES` (id · api · hosts · auth · modelExample · endpoint chat|responses · capField · strictTools · unsupported · modelRules · template · note · docs) → `plan_for(cfg)` builds `Plan{settings, drop, cap_field, strict_tools, api}` in this order: the section's numeric fields → the profile's reject list → the preset's **`params` JSON** (real field names, `null` = do not send, with `api` and `strict` as pseudo keys). `agent._model_for` picks `OpenAIChatModel`/`OpenAIResponsesModel` from `_client` (a create wrapper that pops the `drop` fields — library fields such as `stream_options` too) plus `_profile` (`merge_profile(openai_model_profile, {max_completion_tokens supported, strict allowed})`). `hint(text)` pulls the field out of a 400 body and states the JSON to put in — applied in `session._explain`, the connection test and the search agent. The connection test sends with the same plan (API and fields).
- Presets: `temperature` defaults to **None (not sent)** — `-1` in the NOT NULL DB column (`TEMP_UNSET`); a `params` column (schema v11). `providers` and `maxParams` on `/presets`, plus `GET /catalog/providers`. Plugin: a *parameter JSON* field in the editor plus a provider guidance box (fills in example JSON), and auth/address guidance on the key form.
- Everything else (user feedback): Hina's default instructions moved to English with the Korean speech style "~해요/~할까요?" (presets still on the old default text are refreshed automatically by `_migrate_default_text`) · the agent's scroll position survives a tab switch (`mountAgent` saves and restores scrollTop before detaching) · progress and results shown for approve / approve all / clone bot (left in the conversation as a `bubble note`) · snapshots can be named and renamed (`/checkpoint/rename`, `/card/checkpoint/rename`, `openSnapshotName`) · a lorebook `alwaysActive` badge and checkbox (turning it on clears the key) plus the agent's `always_active` · a per-tab change-count badge on the bot tabs (`refreshTabBadges`) · `start.bat` respects `RISUHINA_HOST` · **a full revision of the bundle README** (types 1 and 2, NSSM and pm2, Tailscale, Cloudflare and LAN, updating).
- Verification: `tests/test_providers.py` (added to the gate), params/providers/rename checks in test_http, and the smoke test fixed to find the instructions textarea by placeholder. Released as v0.6.0. **the test server gets raised by the user pressing plugin `+` → backend update (doubling as the first real-use verification of the 0.5.2 updater)** — if that fails, overwrite with the zip over ssh (`nssm stop` first).

## 1. 2026-08-26 — round 3 + the rename (v0.5.0) (docs/04 Appendix G)

| Area | What |
|---|---|
| Rename | Risu Elf → **Risu Hina** throughout (plugin `risu-hina`, the signature, assets `Risu.Hina.*`, DB `risuhina.db`, environment variables `RISUHINA_*`). Compatibility: the old prefix, signature and DB are adopted, and `plugin/Risu.Elf.Plugin.js` is kept as the same bundle. The repository and directory names stay as they were |
| Agent | passes `mode` and refuses edits made from the wrong screen (`_wrong_half`) · failed and aborted turns are stored in the history too · automatic summarisation when the budget is exceeded (`compact_history`, called right before the run) · abort (AbortController) and a continue button · a welcome message |
| Bot/files | meta `replaceGlobalNote` · a bot snapshot list on the first screen · workspace folders (`/files/mkdir`, `/files/move`, upload folders) · sharing across bot versions (`family_key`, the `risu_hina.family` stamp) · the bot name in the header · a settings shortcut in the connection warning |
| Settings | opening settings replaces the tab row with sections (`getSettingsBar`) · cards reload after connecting (`refreshers`) · an API key / auth tab (add and edit modals) · preset `›` |
| Verification | test_http `test_workspace_folders_and_family` and others, smoke updated. Gate ALL GREEN |

**Deployment**: at the user's request, not deployed to the test server directly — the user verifies the plugin `+` → backend update path themselves. The old updater picks its asset by `Install.Package`+OS, so it takes the `Risu.Hina.*` zip too, and it looks for `*/pyserver/app` inside the zip, so the changed top-level folder name does not matter either.

## 1-0. Night of 2026-08-26 — v0.5.2: the updater died moving its own interpreter, and the version gate

- **The first real backend update (0.5.0→0.5.1) failed**: `_install` did a `shutil.move` on the running `python/` → Windows had the loaded `.pyd` (jiter) locked, giving `PermissionError`, and the second attempt hit `FileNotFoundError` on a half-deleted tree. The `Unauthorized` before that was the reinstalled plugin (under its new name) having an empty token.
- Fix: the interpreter is **staged as `python.new`**, and `start.bat`/`start.sh` swap it in on the next startup (`python`→`python.old`). The same bundle (the `python/bundle.txt` stamp = Python version + lock hash) is skipped. **An install running the old launcher needs its launcher replaced by hand once** for the swap to happen (the updater leaves it as `start.bat.new`).
- Fixed a bug where the plugin's `selectedValue()` read the `selected` attribute ahead of the user's own choice (key selection not taking, a missing keyRef). If the connection comes up late, it retries and uploads (`startReconnect`, watching for health to come up).
- **Version gate**: when major.minor differ, the plugin refuses every call except `/health`, `/update/*`, `/plugin`, `/logs`, `/diag` and `/config`, and the header says "버전이 다릅니다 → 백엔드 업데이트로 / 플러그인 업데이트" (the versions differ → go to backend update / update the plugin). The backend update card moved to the **top of the connection tab**.
- the test server recovery (done, directly over ssh): `manage.ps1 stop` → deleted the damaged `pyserver\python` and `python.new` → `Expand-Archive -Force` of the 0.5.2 zip over `D:\code` (keeping `data/`) → confirmed `bundle.txt`=`3.11.9 deps=4fe2e353af438144 pip` → restarted the NSSM service → `/health` 0.5.2.
- **NSSM operating rule**: the `RisuHina` service is `AppExit Restart`, so `manage.ps1 -Action stop` on its own (killing the process) just has NSSM bring it back moments later, and in between the status reads **Paused**. Replacing files or moving `data/` must go `nssm stop RisuHina` (or `Stop-Service RisuHina`) → do the work → `nssm start RisuHina`. nssm path: `C:\Users\<user>\AppData\Local\Microsoft\WinGet\Packages\NSSM.NSSM_…\win64\nssm.exe`. An ssh session carries an administrator token, so `setup.bat -Service` works as-is (if it is already registered it stops with "already exists" — run `uninstall.bat`, then register again).

## 1-1. 2026-08-26 — round 4 (v0.5.1)

| Area | What |
|---|---|
| Agent | the default preset = the '히나' (Hina) persona instructions (`presets.DEFAULT_INSTRUCTIONS`, prefilled into new presets, a fallback for empty instructions), default instructions for the search preset, an **agent name** (`agentName`, "당신의 이름은 …" (your name is …) in the instructions) · the `run_shell`/`pip_install` tools = **a permission prompt** (`permits.py`: the tool waits, the panel polls `GET /permits`, allow / deny / always allow this turn, reset when the turn ends) |
| Settings | the API key / auth card = name, provider, API key, memo (the URL comes automatically from provider → models.dev / the pinned list, with manual entry folded away) · picking a key in a preset hides the URL and key inputs · an explicit **선택** (select) button on list rows · `›` on empty rows too · the key and preset modals do not close on an outside click (`modal sticky`) · **✕ 닫기** (close) at the end of the settings row · padding on the save notice |
| Connection | 401 → the guidance "data/token.txt 를 ⚙→연결→토큰에" (put data/token.txt into ⚙ → 연결 → 토큰), 429 → retry shortly |
| Bundle | **the pip wheel is bundled** into the Windows embedded Python (added to `_pth`) → `pip_install` works in an installed copy too |

## 1a. Night of 2026-08-25 — round 2 (v0.4.0): 20-odd items of bot tab and settings feedback (docs/04 Appendix F)

| Area | What |
|---|---|
| Meta | a bot version row added (`characterVersion` ↔ `additionalData.character_version`) · 첫 인사 → 퍼스트 메시지 (first greeting → first message) · `backgroundCSS` retired (it is not in the RisuAI UI) |
| List/search | the left tree column can be resized (`splitter side:'left'`, `treeWidth`) · every search box moved onto the toolbar row (`shell.setToolbarSearch`) |
| Triggers | the same mode buttons as RisuAI, V2/Lua (+V1) · Lua is a single text box (no event selection) · a read-only summary for V2/V1 · switching mode goes through RisuAI's initial object |
| Assets | a grid (thumbnail + name) · click the name to edit · ✕ deletes the reference · tools: strip extensions in bulk, bulk rename by regex (`POST /card/assets/rename`) · **an asset reference = `card_scripts kind='assetref'`**, and the patch turns it back into the three lists to write it back |
| Gate | 반영 no longer waits for the sync · only asset edits and charx wait · a `syncbadge` (%) at the end of the tab row · the charx button moved to the bot bar |
| Agent panel | the welcome examples differ by mode (bot/chat) · the note "현재 탭뿐 아니라 선택된 봇·챗 전반을 안다" (it knows the whole of the selected bot and chat, not just the current tab) |
| Mobile | `.gutter { touch-action: none }` (touches were being taken as scrolls and throwing pointercancel) |
| Settings | sections 연결 / API 키 / 에이전트 / 스킬 / 정보·로그 (connection / API keys / agent / skills / info · logs) · one selection each for the **general and search agents** (`kind`, the `agent_search` section, the `web_research` tool) · an **API key tab** (`api_keys`, DB v10, `keyRef`) · a **model catalogue** (models.dev, `GET /models/catalog`) · the token warning on the diagnostics card only on failure |
| Agent knowledge | the random pool (same name = one at random), the charx `_N` filename rule, and how to edit an assetref row went into the instructions and describe_helper |

Tests: test_http `test_card_assets` and `test_keys_and_agent_kinds`; in smoke, the asset grid, trigger modes, toolbar search, syncbadge, the 5 settings tabs, key selection. Gate **ALL GREEN**.
**0.4.2**: settings cards re-read once the connection is up (`tab-settings.refreshers` — the "토큰을 보내지 않았습니다" (no token was sent) error loaded before connecting used to stay on the card).
**0.4.1**: an internal follow-up to 0.4.0 — nothing user-facing of its own.

## 1b. What went in on 2026-08-25 — the release and all of M2

**Operations**: M1.1 deployed (19:51) → v0.2.0 tagged and pushed → 0.2.0 deployed (20:03) → M2 ①–⑦ → v0.3.0 tagged and pushed → 0.3.0 deployed (21:01).
Remote execution (`ssh <server> "powershell -File …deploy.ps1"`) is **something I can run myself** (the earlier "the classifier blocks it" was wrong). What does get blocked is
`gh release create` (publishing externally) and compound remote commands with `del` mixed in. The script is `_stage\deploy.ps1` (generic: `*.py` + the newest `risu-hina-*.js`).

**M2 ① backend asset store** (`assets.py`, commit `ba015b0`) — `data/assets/<sha256>.<ext>` globally, DB **v9** `asset_blobs`/`asset_keys(state present|missing|failed)`/`char_assets` (the manifest, in card order).
`POST /assets/manifest{refs,hubPull}` → check against the store → fill immediately over the SQLite fast path → hub pull on a background thread (httpx, 6 workers) → return `missing`.
`POST /assets/upload{items[{key,data}]}` (per-item failure reporting), `POST /assets/fail`, `GET /assets/status` (`complete` = missing 0 ∧ no pull running), `GET /assets/list`, `POST /assets/gc` (unreachable + 7 days), `GET /assets/blob?key` (raw).
config `assets{maxItemBytes,gcDays,hubPull,hubWorkers,hubTimeoutSeconds}`, `pocketrisu{savePath,serverUrl}`. An `assets` summary in `/diag`. `char_assets` in the `run_python` scope.db.

**M2 ② plugin background importer** (`assets.ts syncAssets`, `a383b5b`) — automatic right after `state.upload()`. manifest → (if pulling, poll status → request the manifest again) → readImage for the missing keys only, **4 concurrent (web) / 6** → batch upload at 8MB / 50 items (up to 2 batches overlapping in flight) → `/assets/fail`. A 404 on the route means `unsupported` (the gate opens).
`state.assetSync`/`assetGateReason` → read by the bot bar's `applyBlockReason` (`setAssetGate` deleted). A progress line, a bar, and 중단/다시 동기화 (abort / resync) on the bot card.

**M2 ③ SQLite fast path** — `assets._fast_fill`: `file:…?mode=ro` + `query_only` + `busy_timeout`, with automatic detection of the key/value table (PocketRisu uses `kv(key TEXT, value BLOB)` with the original bytes as-is — measured on the test server). If `__jwt_secret` is present, `serverWrite:true` (a flag only).

**M2 ④ assets tab** (`tab-assets.ts`, `b8642be`) — the fifth bot tab (`BOT_TABS` += assets, 11 tabs). Grouped by field, search, status badges, item detail (key, hash, size), desktop thumbnails (readImage→blob, 40 cached), and format icons on web. Settings → 연결 → an **에셋 스토어** (asset store) card (saves savePath, store size, GC).
**The header redraws only when the sync state changes** — drawing on every emit wiped the charx result (the smoke test caught it).

**M2 ⑤ charx** (`charx.py`, `d6f5919`) — a Python port of `createBaseV3` plus the working-copy overlay (`working_character`: card_fields/greetings/global lore/scripts) → `out/<name>.charx`. x_meta→asset cross-reference, assets STORED, card.json last, **no module.risum** (inline — confirmed against the importer source), and the icon entry always present. `POST /charx/build{allowMissing,name}` (409 + a list if anything is missing), `GET /charx/preview`. `GET /files/download?charKey&path` = a raw stream (Content-Disposition). Plugin: "charx 만들기" (build charx) on the assets tab (with a fallback that builds without the missing assets), and "내 PC에 저장" (save to my PC) on the files tab (`transport.getBinary` + `host.downloadBytes`).

**M2 ⑦ agent assets** (`14f14f0`) — `list_assets` / `fetch_assets(names)`→`scratch/assets/` / `propose_asset_add(name,path,field)` / `propose_asset_replace(name,path)` (PNG validation, `assets.stage_file`). HOST_KINDS += `host_asset_add` and `host_asset_replace` → the plugin's `applyAssetAction`: `/files/download` → `Risuai.saveAsset` → `host.writeCharacter{additionalAssets|emotionImages|ccAssets}` (a CardUpdate extension) → `POST /assets/adopt` → readHost + upload. assets added to `propose_open_tab`.

**⑥ the fflate in-plugin assembly fallback is on hold** (Appendix E.5). The RisuAI/PocketRisu sources are at `C:\code\vepo-bot\{RisuAI,PocketRisu}` (updated today to `c0ed1026` / v1.10.0 `98e96833`; the charx import code in both is identical). The charx skill original is `C:\code\vepo-bot\.claude\skills\charx\`.

Tests: test_http `test_assets_store` (manifest/upload/dedup/gate/failed retry/blob/GC/400 and 404) · `test_charx_build` (rejection → allowMissing → a normal build → zip structure, the working copy applied, download, adopt); smoke `test_asset_sync` (import one portrait → complete → 0 uploads the second time) and, in `test_bot_tabs`, the gate opening, the assets tab, the charx build, the files tab save button. Gate **ALL GREEN**.

## 2. What exists right now (at a glance)

```
RisuAI(PocketRisu | web risu.xyz) ── plugin iframe(risu-hina.js) ──nativeFetch──▶ backend (FastAPI)
   127.0.0.1:6020 or a public address (cloudflared http://elf.example.com)   ├─ data/risuhina.db   turns · lorebook · memory · variables · card fields/scripts · asset keys/manifest · sessions · approval queue · snapshots
                                                                            ├─ data/assets/<sha256>.<ext>   content-addressed store (shared across bots)
                                                                            ├─ data/workspace/<char>/  card.md · original/ · out/(charx) · scratch/assets/ · skills/
                                                                            ├─ data/skills/<id>/SKILL.md
                                                                            └─ Pydantic AI agent (OpenAI-compatible gateway)
   asset inflow: hub pull (web account) | reading risuai.db directly (PocketRisu, same PC) | plugin push (everything else)
```

**Plugin tabs**: `선택 ┃ [챗: 챗 에딧·챗 로어북·장기기억·챗 변수 | 봇: 메타·봇 로어북·Regex·트리거·에셋] ┃ 워크스페이스 파일` (+ ⚙) (picker ┃ [chat: chat edit · chat lorebook · long-term memory · chat variables | bot: meta · bot lorebook · Regex · triggers · assets] ┃ workspace files).
The asset sync is waited on by **asset editing and charx only** (반영 does not wait). Adding or replacing an asset (on approval) is the only card change written to RisuAI immediately; renaming and deleting are card material (assetref), so they happen at 반영 time.

## 3. Deployment procedure (verified, I run it myself)

```
# (from 0.5.2 on, NSSM service) — for a hotfix, unpack the zip over D:\code or replace only app/*.py:
#   ssh <server> "<nssm> stop RisuHina" → scp/Expand-Archive → ssh <server> "<nssm> start RisuHina" → /health in a new session
# (the 0.4.x era, path D:\code\risu-elf — gone now)
scp -q pyserver/app/*.py plugin/dist/risu-hina-<ver>.js <server>:D:/code/risu-elf/_stage/
ssh <server> "powershell -ExecutionPolicy Bypass -File D:\code\risu-elf\_stage\deploy.ps1"   # stop → app.bak-<time> → replace → delete __pycache__ → start
ssh <server> "curl.exe -s http://127.0.0.1:6020/health"   # must be a new SSH session
```
The original `deploy.ps1` is in the session scratchpad; a copy is still in the remote `_stage`. If the seeds change, upload `_stage\seeds\` too (the script copies it when it is there).
The plugin is reinstalled into RisuAI by the user. **Move `data/` with the server stopped** (§4).

## 4. The 2026-08-23 incident — the DB went back to 17:47

The dev install's `data/` was copied along with its `-wal` and `-shm`, and the server started on it trusted the stale wal-index and wrote commits outside the chain; the next restart threw away 60 commits.
Evidence in `data/forensic-20260823/`. Rule: **move `data/` with the server stopped.** (`docs/00`)

## 5. What to do next (in order)

1. ~~**GitHub release v0.3.1**~~ — done (21:20). Procedure for the next release — **run it only when the user asks for a release (§0)**: bump the version in 5 places → `pyserver/.venv/Scripts/python.exe tools/release.py` (this refreshes `plugin/Risu.Hina.Plugin.js` in the repository too) → gate → commit (bundle included), tag, push → deploy →
   `cd release && gh release create v<ver> -R nilsonwhang3-spec/risu-hina --title "Risu Hina <ver>" --notes-file notes-<ver>.md <the 2 zips> Risu.Hina.Plugin.js SHA256SUMS-<ver>.txt`
   (run it in manual permission mode, since the classifier blocks it in auto mode). The user has to reinstall `plugin/Risu.Hina.Plugin.js` into RisuAI by hand once before `+` starts appearing.
2. **Real-use check (M2)** — PocketRisu (the test server, fastPath on): open the panel → the progress line on the bot card → complete within seconds (reading SQLite directly) → thumbnails on the assets tab → build charx → save from the files tab → **import into PocketRisu** (whether the assets, lore, triggers, Regex and CBS render the same as the original — this is the core verification for charx). Web Risu (elf.example.com): hub pull progress, 0 items the second time, the gate.
   Agent: "turn the profile black and white and add it as an extra asset" → fetch_assets → PIL → propose_asset_add → approve → check the card in RisuAI.
3. **Security review of the public backend** — `elf.example.com`: token length, the rate limit on failures (present: 20 per 60 seconds), the `tokenRequired:false` exposure on `/health`, and whether `/diag/*`, `/assets/*` and `/files/download` sit behind auth (AUTH_EXEMPT is health and plugin.js only — confirmed).
4. **On hold, written up but not started**: an MCP surface on the backend so Claude Code and other clients can work
   the workspace with RisuAI closed — `docs/08`. The relay idea that came with it (the plugin as a headless job
   runner) was dropped there: a RisuAI tab has to be open either way, and then the panel is the better UI.
   `docs/08` §4 says why it should be planned together with `docs/07`.
5. On hold: the in-plugin fflate assembly fallback (⑥), PocketRisu bulk-write (non-PNG), module assets (v2), a block GUI for trigger V2, polishing the skill descriptions, recovering the 6 lost lorebook entries (drafts in `out/`).

## 6. Quick commands

```
bash tests/gate.sh                               # gate (system python is 3.6 → venv automatically)
pyserver/.venv/Scripts/python.exe tools/release.py   # release assets (the system python gives a SyntaxError)
node plugin/build.config.mjs && node tests/plugin_smoke.mjs
ssh <server> "curl.exe -s http://127.0.0.1:6020/diag"          # assets{blobs,bytes,fastPath,serverWrite}
ssh <server> "curl.exe -s \"http://127.0.0.1:6020/assets/status?charKey=<ck>\""
ssh <server> "curl.exe -s \"http://127.0.0.1:6020/charx/preview?charKey=<ck>\""
```
