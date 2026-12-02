#!/usr/bin/env bash
# Pre-deploy gate. Prints ALL GREEN or BLOCKED and nothing in between.
#
# Same shape as active-recall's gate: one command, one verdict, no partial
# credit. A suite that "mostly passes" is a suite nobody reads.
set -u

cd "$(dirname "$0")/.." || exit 1

PY="${RISUHINA_TEST_PY:-pyserver/.venv/Scripts/python.exe}"
[ -x "$PY" ] || PY="$(command -v python3 || command -v python)"

fail=0
run() {
  echo "=== $1 ==="
  shift
  if "$@"; then
    echo "--- ok"
  else
    echo "--- FAILED"
    fail=1
  fi
  echo
}

run "chatfmt round-trip"      "$PY" tests/test_roundtrip.py
run "skill guidance upgrades" "$PY" tests/test_skill_guidance.py
run "manual skill sync HTTP" "$PY" tests/test_skill_sync_http.py
run "skill update from a release (manifest, status, selective apply)" "$PY" tests/test_skill_bundle.py
# Legacy installs are judged against every shipped version of each seed file.
run "skill manifest history covers committed seeds" "$PY" tools/skill_history.py --check
run "durable plans and learning review" "$PY" tests/test_workplan.py
run "Vertex token renewal"    "$PY" tests/test_vertexauth.py
run "Sign in with ChatGPT"     "$PY" tests/test_codexauth.py
run "Vertex web search/vision auth" "$PY" tests/test_websearch_vertex.py
run "Keyless endpoint (local LLM, no API key)" "$PY" tests/test_keyless_endpoint.py
run "OpenCode session header (x-opencode-session)" "$PY" tests/test_opencode_session_header.py
run "GitHub Copilot key (device login, token swap, headers)" "$PY" tests/test_copilot_key.py
run "Copilot envelope & native search timeout" "$PY" tests/test_search_timeout_copilot_envelope.py
run "cache history (per turn, per model)" "$PY" tests/test_cache_history.py
run "all chats' AI conversations (GET /sessions/all)" "$PY" tests/test_sessions_all.py
run "Gemini helper picks AI Studio / Vertex by key" "$PY" tests/test_websearch_gemini_keys.py
run "provider plan & hints"   "$PY" tests/test_providers.py
run "history thinking ids"    "$PY" tests/test_history.py
run "partial replace"         "$PY" tests/test_textedit.py
run "reference bots are read-only" "$PY" tests/test_reference_bots.py
run "bots RisuAI no longer has" "$PY" tests/test_bot_presence.py
run "storage cleanup: orphan chats/modules, snapshots, temp kinds" "$PY" tests/test_storage_cleanup.py
run "shared snapshots, restore over baseline, image store" "$PY" tests/test_snapshot_share.py
run "three-way merge"         "$PY" tests/test_merge.py
run "edit-session lifecycle"  "$PY" tests/test_lifecycle.py
run "backend HTTP (black-box)" "$PY" tests/test_http.py
run "newer database refused, not migrated down" "$PY" tests/test_schema_guard.py
run "self-update in Docker, Linux lock parity" "$PY" tests/test_updater.py
# The optional MCP add-on: install (cached in .cache/mcp-addon after the first
# run), the always-tokened /mcp route, and the panel bridge.
run "MCP add-on and bridge" "$PY" tests/test_mcp.py
run "lost answers, host runs, MCP file refresh, carried conversations" "$PY" tests/test_host_recovery.py
run "RisuAI server save watch" "$PY" tests/test_risupersist.py
# Runs real Python through the real runner: the confinement claims in
# sandbox.py are only worth stating if something checks them each time.
run "workspace confinement" "$PY" tests/test_sandbox.py
# The studio is a second file scope on the same code path; the wall between it
# and a bot workspace is the thing worth re-checking on every change.
run "studio scope isolation" "$PY" tests/test_studio.py
run "asset naming and alternatives" "$PY" tests/test_assetrules.py
run "studio learning and recovery" "$PY" tests/test_studio_improvements.py
run "assistant memory, context and jobs" "$PY" tests/test_agent_memory_context_jobs.py
run "durable work continuity and cache prefix" "$PY" tests/test_continuity.py
run "staged PNG/WebP asset writeback" "$PY" tests/test_staged_assets.py
run "AI batch settings confirmation" "$PY" tests/test_batch_review.py
# The global space: upload targets, per-bot cleanup, and searches that must
# state what they clipped.
run "global file space" "$PY" tests/test_files.py
# A bot's project folder renames as a project (bots.json, notes, asset rules,
# studio output and sidecars follow); persona folders under projects/페르소나.
run "project folder rename" "$PY" tests/test_project_folder.py
# RisuAI personas as a working copy: sync, snapshots, 반영, AI proposals.
run "persona working copies" "$PY" tests/test_personas.py
# RisuAI modules as card working copies: merge, combos, risum/charx, agent target.
run "module working copies" "$PY" tests/test_modules.py
run "reversible AI temp cleanup" "$PY" tests/test_ai_cleanup.py
# Side events (artifact / images) and the artifact writer's file rules.
run "stream side events" "$PY" tests/test_stream_events.py
# Gemini thought signatures round-trip through the OpenAI-compatible client.
run "tool signatures"       "$PY" tests/test_toolsigs.py
# The vision tools: metrics, refusal detection, history scrub, helper wire shape.
run "vision tool"           "$PY" tests/test_vision.py
run "history pruning & stop" "$PY" tests/test_compact.py
# Real model, real tool loop. Skips itself when no credentials are configured,
# so the gate stays runnable offline.
run "agent end-to-end (real model)" "$PY" tests/test_agent.py

if [ -d plugin/node_modules ]; then
  run "asset rename and mode approval" "$PY" tests/test_asset_rename.py
  run "shell server responsiveness" "$PY" tests/test_shell_responsiveness.py
  run "plugin typecheck" node plugin/node_modules/typescript/bin/tsc -p plugin/tsconfig.json --noEmit
  run "cross-view file clipboard" node tests/test_file_clipboard.mjs
  run "host canon vs RisuAI run-time stamps" node tests/host_canon.mjs
  run "host save result names what was written" node tests/host_save_and_listing.mjs
  run "hilite mirror follows a set value" node tests/hilite_value.mjs
  run "backend-behind hints and the version gate" node tests/version_hints.mjs
  run "masked desktop fetch failure and local https" node tests/connect_hints.mjs
  run "complete JSON response deadline" node tests/transport_timeout.mjs
  run "markdown progress and CRLF" node tests/markdown_progress.mjs
  run "planning and mobile proposal UI" node tests/agent_planning_ui.mjs
  run "skill update UI" node tests/skills_update_ui.mjs
  run "bot context switching" node tests/bot_context.mjs
  run "lost AI turn outcome + report log entries" node tests/agent_stream_outcome.mjs
  run "asset upload concurrency" node tests/asset_concurrency.mjs
  run "plugin build"     node plugin/build.config.mjs
  run "plugin smoke (real DOM + real backend)" node tests/plugin_smoke.mjs
else
  echo "=== plugin ==="
  echo "--- skipped (run 'npm install' in plugin/)"
  echo
fi

if [ "$fail" -eq 0 ]; then
  echo "ALL GREEN"
  exit 0
fi
echo "BLOCKED - not deploying"
exit 1
