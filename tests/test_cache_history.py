"""GET /agent/cache-history (§1-138): prompt-cache share per turn and per model."""
import os
from pathlib import Path
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pyserver"))
DATA = tempfile.TemporaryDirectory(prefix="hina-cache-", ignore_cleanup_errors=True)
os.environ["RISUHINA_DATA_DIR"] = DATA.name
sys.stdout.reconfigure(encoding="utf-8")

from app import config, db, main, session  # noqa: E402

config.load()
db.connect()

assert main.h_agent_cache_history({}) == {"turns": [], "byModel": [], "rate": 0}

db.execute("INSERT INTO sessions(id, chat_key, title, created_at, updated_at) VALUES('s1','chat:a','캐시 테스트',1,1)")
turns = [("copilot/gemini", 100_000, 0), ("openrouter/gemini", 80_000, 60_000),
         ("openrouter/gemini", 40_000, 30_000)]
for model, inp, cache in turns:
    session._save_message("s1", "assistant", "답", usage={"input": inp, "output": 500, "requests": 3,
                                                          "toolCalls": 2, "cacheRead": cache, "model": model},
                          cost=0.01)
session._save_message("s1", "assistant", "사용량 없음", usage={"input": 0, "model": "x"})   # skipped
session._save_message("s1", "user", "질문")                                                  # no usage

r = main.h_agent_cache_history({"turns": "10"})
assert [t["model"] for t in r["turns"]] == ["openrouter/gemini", "openrouter/gemini", "copilot/gemini"], r["turns"]
newest = r["turns"][0]
assert (newest["input"], newest["cacheRead"], newest["rate"], newest["title"], newest["requests"]) == \
    (40_000, 30_000, 0.75, "캐시 테스트", 3), newest
by = {m["model"]: m for m in r["byModel"]}
assert by["openrouter/gemini"]["rate"] == round(90_000 / 120_000, 3) and by["openrouter/gemini"]["hitTurns"] == 2
assert by["copilot/gemini"]["rate"] == 0 and by["copilot/gemini"]["hitTurns"] == 0
assert r["rate"] == round(90_000 / 220_000, 3)
assert len(main.h_agent_cache_history({"turns": "1"})["turns"]) == 1
assert main.ROUTES["GET /agent/cache-history"] is main.h_agent_cache_history
print("ok cache history")
