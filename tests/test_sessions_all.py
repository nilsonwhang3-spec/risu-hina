"""GET /sessions/all (§1-142): every chat's AI conversations, with bot and chat, searchable."""
import os
from pathlib import Path
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pyserver"))
DATA = tempfile.TemporaryDirectory(prefix="hina-sessall-", ignore_cleanup_errors=True)
os.environ["RISUHINA_DATA_DIR"] = DATA.name
sys.stdout.reconfigure(encoding="utf-8")

from app import config, db, main, session  # noqa: E402

config.load()
db.connect()

assert main.h_sessions_all({}) == {"sessions": [], "hasMore": False}

for ck, name in (("c1", "루치아"), ("c2", "미네트")):
    db.execute("INSERT INTO characters(char_key, cha_id, name, created_at, updated_at) VALUES(?,?,?,1,1)", (ck, ck, name))
db.execute("INSERT INTO chats(chat_key, char_key, chat_id, name, created_at, updated_at) VALUES('t1','c1','x','본편',1,1)")
db.execute("INSERT INTO chats(chat_key, char_key, chat_id, name, created_at, updated_at) VALUES('t2','c2','y','외전',1,1)")
rows = [("s1", "t1", "", 10), ("s2", "t2", "로어북 정리", 30), ("s3", "t1", "", 20),
        ("mcp", "t1", session.MCP_SESSION_TITLE, 40)]
for sid, tk, title, at in rows:
    db.execute("INSERT INTO sessions(id, chat_key, title, created_at, updated_at) VALUES(?,?,?,?,?)", (sid, tk, title, at, at))
session._save_message("s1", "user", "트리거 100% 확률 고쳐줘")
session._save_message("s1", "user", "두 번째")
session._save_message("s3", "user", "에셋 이름 바꾸기")
for sid, _tk, _title, at in rows:   # saving a message bumps updated_at
    db.execute("UPDATE sessions SET updated_at = ? WHERE id = ?", (at, sid))

r = main.h_sessions_all({})["sessions"]
assert [s["sessionId"] for s in r] == ["s2", "s3", "s1"], r          # newest first, MCP hidden
s1 = r[2]
assert (s1["bot"], s1["chat"], s1["chatKey"], s1["charKey"], s1["turns"]) == ("루치아", "본편", "t1", "c1", 2), s1
assert s1["title"].startswith("트리거"), s1
assert r[0]["title"] == "로어북 정리" and r[1]["title"] == "에셋 이름 바꾸기"

ids = lambda q: [s["sessionId"] for s in main.h_sessions_all({"q": q})["sessions"]]  # noqa: E731
assert ids("미네트") == ["s2"]                 # bot name
assert ids("본편") == ["s3", "s1"]              # chat name
assert ids("두 번째") == ["s1"]                 # a later user message
assert ids("100%") == ["s1"] and ids("_") == []  # LIKE wildcards are literal
assert ids("없는말") == []
p1 = main.h_sessions_all({"limit": "2"})
p2 = main.h_sessions_all({"limit": "2", "offset": "2"})
assert [x["sessionId"] for x in p1["sessions"]] == ["s2", "s3"] and p1["hasMore"] is True, p1
assert [x["sessionId"] for x in p2["sessions"]] == ["s1"] and p2["hasMore"] is False, p2
assert main.h_sessions_all({"limit": "3"})["hasMore"] is False
assert main.ROUTES["GET /sessions/all"] is main.h_sessions_all

# §1-142 삭제: the transcript and session go, a queued proposal stays with its chat.
db.execute("INSERT INTO staged_edits(id, session_id, chat_key, op, created_at) VALUES('e1','s1','t1','edit',1)")
from app import tooloutput  # noqa: E402
tooloutput.save("s1", "x" * 10)
assert tooloutput._folder("s1").exists()
d = main.h_session_delete({"sessionId": "s1"})
assert d["deleted"] and d["messages"] == 2, d
assert ids("") == ["s2", "s3"]
assert db.one("SELECT COUNT(*) AS n FROM agent_messages WHERE session_id='s1'")["n"] == 0
e1 = db.one("SELECT session_id FROM staged_edits WHERE id='e1'")
assert e1 is not None and e1["session_id"] is None, dict(e1) if e1 else None
assert not tooloutput._folder("s1").exists()
for bad, code in (({"sessionId": "s1"}, 404), ({"sessionId": "mcp"}, 409)):
    try:
        main.h_session_delete(bad)
        raise AssertionError(f"{bad} should fail")
    except main.ApiError as e:
        assert e.status == code, (bad, e.status)
session._ACTIVE["s3"] = session.asyncio.Event()   # a turn still running
try:
    main.h_session_delete({"sessionId": "s3"})
    raise AssertionError("a running conversation must not be deleted")
except main.ApiError as e:
    assert e.status == 409
session._ACTIVE.pop("s3")
assert main.ROUTES["POST /session/delete"] is main.h_session_delete
print("ok sessions all")
