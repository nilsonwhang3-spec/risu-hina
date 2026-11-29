"""The asset studio's storage: a second file scope, and the wall between them.

`files.py` used to serve exactly one root, a bot's workspace. The studio added
a second — global, bot-independent, and optionally on another drive — by making
the root a parameter rather than by growing a second file API. That is a good
trade only if the wall between the two scopes holds, so this is mostly a test
about paths that must not resolve:

    python tests/test_studio.py
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pyserver"))

DATA = Path(tempfile.mkdtemp(prefix="risuhina-studio-"))
os.environ["RISUHINA_DATA_DIR"] = str(DATA)
try:
    sys.stdout.reconfigure(encoding="utf-8")  # Windows consoles default to cp949
except Exception:  # noqa: BLE001
    pass

from app import config, db, files, store, workspace  # noqa: E402

FAILURES: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if cond:
        print(f"  ok   {name}")
    else:
        print(f"  FAIL {name}{(' - ' + detail) if detail else ''}")
        FAILURES.append(name)


def raises(name: str, fn, *args) -> None:
    try:
        fn(*args)
    except (files.FileError, ValueError):
        print(f"  ok   {name}")
    except Exception as e:  # noqa: BLE001
        print(f"  FAIL {name} - raised {type(e).__name__}: {e}")
        FAILURES.append(name)
    else:
        print(f"  FAIL {name} - no error")
        FAILURES.append(name)


config.load()
db.connect()

# A real bot workspace to be walled off from.
CK = store.upsert_character("cha-studio-test", "Studio Test", {"name": "Studio Test"}, 0)
workspace.root(CK).mkdir(parents=True, exist_ok=True)
(workspace.root(CK) / "uploads").mkdir(exist_ok=True)
(workspace.root(CK) / "uploads" / "secret.txt").write_text("bot only", encoding="utf-8")

print("\ntest_studio_is_a_folder_of_the_space")
lib = workspace.ensure_studio()
check("the library lives at space/studio", lib == config.DATA_DIR / "space" / "studio", str(lib))
check("the library areas were created", all((lib / a).is_dir() for a in workspace.STUDIO_SUBDIRS),
      str(sorted(p.name for p in lib.iterdir())))
check("the SYSTEM dir stays outside the space",
      files._root(files.SPACE) not in files._root(CK).parents
      and files._root(CK) != files._root(files.SPACE))

print("\ntest_area_tables")
check("the space's areas", set(files.areas_for(files.SPACE)) == set(files.SPACE_AREAS))
check("a bot's SYSTEM areas are the old table", set(files.areas_for(CK)) == set(files.AREAS))
# The user tree is the user's own; "정리" must never be able to sweep it.
check("nothing visible in the space is cleanable",
      not any(c for a, (_d, c) in files.SPACE_AREAS.items() if not a.startswith(".")),
      str(files.SPACE_AREAS))

print("\ntest_the_wall_holds")
# The containment check compares resolved paths, so these must fail whatever
# shape the escape takes. The wall is around the space now - the SYSTEM dirs
# (scope.db, original/) are what must stay out of reach.
raises("../ out of the space", files.read, files.SPACE, "../workspace/x.txt")
raises("absolute path into a SYSTEM dir", files.read, files.SPACE,
       str(workspace.root(CK) / "uploads" / "secret.txt"))
raises("deep ../ chain", files.read, files.SPACE, "studio/images/../../../../../etc/passwd")
raises("a SYSTEM view cannot read into the space", files.read, CK, "../space/studio/styles/x.md")

print("\ntest_files_api_over_the_space")
files.upload(files.SPACE, "note.md", text="# hi", into="studio/styles/테스트")
raises("the SYSTEM view takes no uploads",
       lambda: files.upload(CK, "note.md", text="# bot", into="uploads"))
s_listing = files.listing(files.SPACE)
b_listing = files.listing(CK)
s_paths = [f["path"] for a in s_listing["areas"] for f in a["files"]]
b_paths = [f["path"] for a in b_listing["areas"] for f in a["files"]]
check("a flat-era path lands in the two-tier tree",
      "studio/config/styles/테스트/note.md" in s_paths, str(s_paths))
check("the space listing does not show SYSTEM files", "uploads/secret.txt" not in s_paths, str(s_paths))
check("a SYSTEM listing does not show the space",
      not any(p.startswith("studio/") for p in b_paths), str(b_paths))
check("nested folders survive", (lib / "config" / "styles" / "테스트" / "note.md").is_file())

files.mkdir(files.SPACE, "studio/images/보관")
files.move(files.SPACE, "studio/styles/테스트/note.md", "studio/images/보관/note.md")
check("move works inside the space (legacy paths canonicalised)",
      (lib / "output" / "보관" / "note.md").is_file())
files.delete(files.SPACE, "studio/output/보관/note.md")
check("delete works inside the space", not (lib / "output" / "보관" / "note.md").exists())

print("\ntest_clean_never_touches_the_library")
files.upload(files.SPACE, "keep.md", text="x", into="studio/output")
before = files.clean(files.SPACE)
check("a space-wide clean can only touch the machine area",
      set(before["areas"]) <= {".hina"}, str(before))
check("and the library file is still there", (lib / "output" / "keep.md").is_file())

print("\ntest_space_path_is_configurable")
elsewhere = Path(tempfile.mkdtemp(prefix="risuhina-space-"))
config.update({"workspace": {"globalPath": str(elsewhere)}})
check("the space follows the setting", workspace.space_root() == elsewhere, str(workspace.space_root()))
workspace.ensure_studio()
files.upload(files.SPACE, "far.md", text="x", into="studio/styles")
check("and files land there", (elsewhere / "studio" / "config" / "styles" / "far.md").is_file())
# Containment is against the configured root, not the data dir, so an escape
# attempt from a space outside data/ still has to fail.
raises("the wall holds outside the data dir", files.read, files.SPACE, "../../etc/passwd")
config.update({"workspace": {"globalPath": ""}})
check("clearing the setting restores the default",
      workspace.space_root() == config.DATA_DIR / "space")

print("\ntest_prompt_assembly")
from app import studio  # noqa: E402

files.upload(files.SPACE, "수채화.md", text=(
    "---\nname: 수채화\ndescription: 부드러운 수채\n---\n"
    "## positive\n스타일A, 스타일B\n\n## negative\n제외A, 제외B\n"), into="studio/styles")
files.upload(files.SPACE, "히나.json", text=json.dumps(
    {"name": "히나", "caption": "캐릭터A", "negative": "제외C"},
    ensure_ascii=False), into="studio/characters")
files.upload(files.SPACE, "기본.json", text=json.dumps(
    {"version": 1, "scenes": [
        {"name": "happy", "prompt": "<조각프롬.a>, 씬A", "negativePrompt": "", "width": 832, "height": 1216},
        {"name": "sad", "prompt": "씬B", "negativePrompt": "제외D", "width": 512, "height": 512},
        {"name": "angry", "prompt": "{{강조}}, 씬C", "negativePrompt": "", "width": 0, "height": 0}]},
    ensure_ascii=False), into="studio/scenes")
files.upload(files.SPACE, "조각프롬.json", text=json.dumps(
    {"a": "조각A"}, ensure_ascii=False), into="studio/fragments")

s = studio.read_style("styles/수채화.md")
check("front matter is read", s["name"] == "수채화", s["name"])
check("positive and negative are split",
      s["positive"] == "스타일A, 스타일B" and s["negative"] == "제외A, 제외B",
      f"{s['positive']!r} / {s['negative']!r}")
# A file someone pasted a prompt into, with no headings at all, must still work.
files.upload(files.SPACE, "민무늬.md", text="본문만 있는 파일", into="studio/styles")
check("a heading-less style is all positive",
      studio.read_style("styles/민무늬.md")["positive"] == "본문만 있는 파일")

pos, neg, caps = studio.compose({
    "style": "styles/수채화.md", "characters": ["characters/히나.json"], "emotion": "씬A"})
check("style, character and emotion are composed in order",
      pos == "스타일A, 스타일B, 캐릭터A, 씬A", pos)
check("negatives are collected too", "제외A" in neg and "제외C" in neg, neg)
check("one character needs no char_captions", caps == [], str(caps))

print("\ntest_name_addressing")
# A card can be named by its display name - the agent says "수채화", not a path.
n = studio.normalize_spec({"styles": ["수채화"], "characters": []})
check("a style name resolves to its path", n["styles"] == ["studio/config/styles/수채화.md"],
      str(n["styles"]))
raises("an unknown name is refused", studio.normalize_spec,
       {"styles": ["없는스타일"], "characters": []})
n = studio.normalize_spec({"styles": [], "characters": [], "params": {"ucPreset": "None"}})
check("a spec's ucPreset name becomes its number before the job (§1-87)",
      n["params"]["ucPreset"] == 2, repr(n["params"]))
raises("a spec's unreadable ucPreset is refused before the job", studio.normalize_spec,
       {"styles": [], "characters": [], "params": {"ucPreset": "nope"}})
files.upload(files.SPACE, "dup1.md", text="---\nname: 중복이름\n---\nA", into="studio/styles")
files.upload(files.SPACE, "dup2.md", text="---\nname: 중복이름\n---\nB", into="studio/styles")
try:
    studio.normalize_spec({"styles": ["중복이름"], "characters": []})
    check("an ambiguous name is refused with its candidates", False)
except studio.StudioError as e:
    check("an ambiguous name is refused with its candidates",
          "dup1" in str(e) and "dup2" in str(e), str(e))
files.delete(files.SPACE, "studio/styles/dup1.md")
files.delete(files.SPACE, "studio/styles/dup2.md")

print("\ntest_naming_and_parsing")
name = studio.build_name(studio.DEFAULT_TEMPLATE, character="히나",
                         emotion="happy", index=0, stamp="20260829-120000")
check("the template fills in", name == "히나-happy-20260829-120000-1.png", name)
# The delimiter inside a field would shift every field the parser reads.
check("a hyphen in a name is neutralised",
      "_" in studio.build_name("{character}-x", character="a-b"),
      studio.build_name("{character}-x", character="a-b"))
# Empty fields are dropped with their delimiter - no 무제 padding.
bare = studio.build_name(studio.DEFAULT_TEMPLATE, stamp="20260829-120000")
check("empty fields are omitted, not padded", bare == "20260829-120000-1.png", bare)
solo = studio.build_name(studio.DEFAULT_TEMPLATE, emotion="angry", stamp="20260829-120000")
check("an emotion alone keeps its place", solo == "angry-20260829-120000-1.png", solo)
r = studio.parse_names([name, bare, solo, "히나-교복-happy-20260829-120000-2.png", "엉망진창.png"])
by = {d["filename"]: d for d in r["matched"]}
check("a two-token name parses as character-emotion",
      by[name].get("character") == "히나" and by[name].get("emotion") == "happy", str(by.get(name)))
check("a stamp-only name still matches", bare in by, str(r["matched"]))
check("one token before the stamp is the emotion", by[solo].get("emotion") == "angry", str(by.get(solo)))
check("a legacy three-token name reads character and emotion",
      by["히나-교복-happy-20260829-120000-2.png"].get("emotion") == "happy"
      and by["히나-교복-happy-20260829-120000-2.png"].get("character") == "히나")
# §1-52: the default rule never gives up - a name without the delimiter is
# its own group (the whole stem as the emotion) instead of 못 읽음.
check("a delimiter-less name is its own group, not unmatched",
      r["unmatched"] == [] and by["엉망진창.png"].get("emotion") == "엉망진창", str(r["unmatched"]) + str(by.get("엉망진창.png")))
r2 = studio.parse_names(["Ichijou Midori-sex_doggy-1 (3).png", "Chiba Erika--fellatio--Chiba Erika_fellatio.2.png",
                         "happy_3.png", "IMG 0007.png", "히나-happy-20260829-120000-2 (2).png"])
b2 = {d["filename"]: d for d in r2["matched"]}
check("copy suffix and sequence number are stripped",
      b2["Ichijou Midori-sex_doggy-1 (3).png"] == {"character": "Ichijou Midori", "emotion": "sex_doggy", "n": "1", "filename": "Ichijou Midori-sex_doggy-1 (3).png"},
      str(b2.get("Ichijou Midori-sex_doggy-1 (3).png")))
check("double hyphens and a dotted number still read",
      b2["Chiba Erika--fellatio--Chiba Erika_fellatio.2.png"].get("character") == "Chiba Erika"
      and b2["Chiba Erika--fellatio--Chiba Erika_fellatio.2.png"].get("n") == "2",
      str(b2.get("Chiba Erika--fellatio--Chiba Erika_fellatio.2.png")))
check("emotion_N reads emotion and n", b2["happy_3.png"] == {"emotion": "happy", "n": "3", "filename": "happy_3.png"}, str(b2.get("happy_3.png")))
check("a camera-style name groups by its word", b2["IMG 0007.png"].get("emotion") == "IMG" and b2["IMG 0007.png"].get("n") == "0007")
check("a stamped name with a copy suffix keeps its n", b2["히나-happy-20260829-120000-2 (2).png"].get("n") == "2"
      and b2["히나-happy-20260829-120000-2 (2).png"].get("emotion") == "happy")

print("\ntest_scene_presets")
sc = studio.read_scenes("scenes/기본.json")
check("the the reference tool file is read verbatim", len(sc["scenes"]) == 3, str(len(sc["scenes"])))
check("each scene carries its own size",
      sc["scenes"][1]["width"] == 512 and sc["scenes"][0]["width"] == 832)
check("a zero size means 'use the run\'s'", sc["scenes"][2]["width"] is None)

# `<collection.key>` is spliced in; `{{…}}` is NovelAI's own emphasis and has to
# reach NovelAI exactly as written - this file never parses or rewrites it.
text, missing = studio.resolve_refs("<조각프롬.a>, {{강조}}")
check("a fragment reference is resolved", text == "조각A, {{강조}}", text)
check("NovelAI emphasis is untouched", "{{강조}}" in text)
check("nothing was missing", missing == [], str(missing))
# A whole file by name, and a folder-qualified one. File wins over a key.
files.upload(files.SPACE, "조각파일.md", text="조각B", into="studio/fragments")
files.upload(files.SPACE, "조각파일.md", text="조각C", into="studio/fragments/폴더")
whole, _ = studio.resolve_refs("<조각파일>, 씬A")
check("a whole .md fragment is called by name", whole == "조각B, 씬A", whole)
nested, _ = studio.resolve_refs("<폴더/조각파일>, 씬A")
check("and a folder-qualified one", nested == "조각C, 씬A", nested)
allof, _ = studio.resolve_refs("<조각프롬>")
check("a whole .json collection joins its values", allof == "조각A", allof)

text, missing = studio.resolve_refs("<없는것.x>, 씬A")
check("an unknown reference is reported", missing == ["<없는것.x>"], str(missing))
check("and left in the prompt rather than dropped", "<없는것.x>" in text, text)

# A multi-line fragment is a random POOL: one line per resolution, comment
# and blank lines never candidates, the picked line's own refs resolved
# (the reference tool's wildcard semantic - §1-27, "그중 1줄만 랜덤").
files.upload(files.SPACE, "눈색.md",
             text="# 아래에서 한 줄\nblue eyes\n\nred eyes, <조각프롬.a>\ngreen eyes",
             into="studio/fragments")
lo, _m = studio.resolve_refs("<눈색>", rng=lambda: 0.0)
check("a multi-line fragment picks ONE line (first at rng=0)", lo == "blue eyes", lo)
hi, _m = studio.resolve_refs("<눈색>", rng=lambda: 0.999)
check("and the last at rng→1, comments/blanks never candidates", hi == "green eyes", hi)
mid, mid_missing = studio.resolve_refs("<눈색>", rng=lambda: 0.5)
check("a picked line's own reference resolves recursively",
      mid == "red eyes, 조각A" and mid_missing == [], mid)
rolled = {studio.resolve_refs("<눈색>")[0] for _ in range(40)}
check("the default rng actually varies the pick", len(rolled) >= 2, str(rolled))
check("a single-line fragment is untouched by the pool rule",
      studio.resolve_refs("<조각파일>")[0] == "조각B")
files.delete(files.SPACE, "studio/fragments/눈색.md")

# The card's front-matter name is an address too: rename the card in the
# editor and `<새이름>` keeps working without touching the filename.
files.upload(files.SPACE, "eye-detail.md",
             text="---\nname: 눈 디테일\n---\n섬세한 눈", into="studio/fragments")
byname, byname_missing = studio.resolve_refs("<눈 디테일>")
check("a fragment resolves by its front-matter name", byname == "섬세한 눈", byname)
check("with nothing reported missing", byname_missing == [], str(byname_missing))
bystem, _ = studio.resolve_refs("<eye-detail>")
check("the stem still resolves as before", bystem == "섬세한 눈", bystem)
# A stem always beats a display name: a name that shadows another file's stem
# must not hijack that file's references.
files.upload(files.SPACE, "shadow.md",
             text="---\nname: 조각파일\n---\n가짜", into="studio/fragments")
shadowed, _ = studio.resolve_refs("<조각파일>")
check("a display name never shadows a real stem", shadowed == "조각B", shadowed)
frag_rows = {i["path"]: i for i in studio.listing("fragments")}
check("the fragment listing shows the front-matter name",
      frag_rows["studio/config/fragments/eye-detail.md"]["name"] == "눈 디테일",
      str(frag_rows.get("studio/config/fragments/eye-detail.md")))
check("and falls back to the stem without one",
      frag_rows["studio/config/fragments/조각파일.md"]["name"] == "조각파일")
files.delete(files.SPACE, "studio/fragments/shadow.md")
files.delete(files.SPACE, "studio/fragments/eye-detail.md")

print("\ntest_batch_plan")
items = studio.plan({"style": "styles/수채화.md", "characters": ["characters/히나.json"],
                     "scenePreset": "scenes/기본.json", "characterName": "히나",
                     "count": 2, "seed": 7})
check("one entry per scene x count", len(items) == 6, str(len(items)))
check("every scene is present", {i["scene"] for i in items} == {"happy", "sad", "angry"},
      str({i["scene"] for i in items}))
check("the scene's prompt lands in the composed prompt",
      any("씬B" in i["prompt"] for i in items), items[0]["prompt"])
check("its fragment reference was resolved",
      any("조각A" in i["prompt"] for i in items),
      next(i["prompt"] for i in items if i["scene"] == "happy"))
check("the scene's own negative is carried",
      any("제외D" in i["negative"] for i in items),
      next(i["negative"] for i in items if i["scene"] == "sad"))
check("a scene's size overrides the run's",
      next(i for i in items if i["scene"] == "sad")["size"] == {"width": 512, "height": 512})
check("a scene with no size leaves it to the run",
      "size" not in next(i for i in items if i["scene"] == "angry"))
check("seeds advance within a group, not across it",
      sorted({i["seed"] for i in items}) == [7, 8], str(sorted({i["seed"] for i in items})))
check("names are unique", len({i["name"] for i in items}) == 6)
check("only= picks a subset",
      len(studio.plan({"scenePreset": "scenes/기본.json", "only": ["sad"]})) == 1)
est = studio.estimate({"vibes": []}, len(items))
check("an estimate never claims generation is free",
      est["anlasCertain"] == 0 and "등급" in est["note"], json.dumps(est, ensure_ascii=False))
check("but names the certain cost when references are used",
      studio.estimate({"vibes": [{"path": "x"}, {"path": "y"}]}, 1)["anlasCertain"] == 4)

print("\ntest_batch_plan_entries")
# The v2 shape: the queue IS the list. Per-entry scenes, counts, and casts -
# 씬 A 3장 + 씬 B 1장 with different characters is ONE job, in order, not a
# (scenes x count) multiplication.
# (the legacy 히나.json was folded into a folder card by the earlier plan's
# listing call - entries address the migrated card)
items = studio.plan({"styles": ["styles/수채화.md"], "characters": [], "entries": [
    {"scenePreset": "scenes/기본.json", "scene": "happy", "count": 3,
     "characters": ["characters/히나"], "cast": "히나 단독"},
    {"scenePreset": "scenes/기본.json", "scene": "sad", "count": 1},
    {"scene": {"name": "인라인", "prompt": "커스텀", "width": 640, "height": 640}, "count": 2},
    {"scenePreset": "scenes/기본.json", "scene": "happy", "count": 1,
     "characters": ["characters/히나"], "cast": "히나 단독"},
]})
check("entries expand to their own counts, in order",
      [i["scene"] for i in items] == ["happy", "happy", "happy", "sad", "인라인", "인라인", "happy"],
      str([i["scene"] for i in items]))
check("the cast label fills the filename's {character}",
      items[0]["name"].startswith("히나 단독-happy"), items[0]["name"])
check("the cast and entry index ride each item for the results grid",
      items[0]["cast"] == "히나 단독" and items[0]["entryIx"] == 0
      and items[3]["entryIx"] == 1, json.dumps(items[0], ensure_ascii=False)[:200])
check("an entry names its own characters",
      items[0]["characters"] == ["characters/히나"] and items[3]["characters"] == [],
      str(items[0]["characters"]))
check("an inline scene carries its prompt and size",
      "커스텀" in items[4]["prompt"] and items[4]["size"] == {"width": 640, "height": 640},
      items[4]["prompt"])
check("names stay unique across entries that share a name key",
      len({i["name"] for i in items}) == len(items), str([i["name"] for i in items]))
check("a preset scene's own size still wins",
      next(i for i in items if i["scene"] == "happy")["size"]["width"] == 832,
      str(next(i for i in items if i["scene"] == "happy").get("size")))
try:
    studio.plan({"entries": [{"scenePreset": "scenes/기본.json", "scene": "없는씬", "count": 1}]})
    check("an unknown scene name is refused", False)
except studio.StudioError as e:
    check("an unknown scene name is refused, naming the preset", "없는씬" in str(e), str(e))

print("\ntest_stream_preview_store")
# The live frame store: memory only (a per-step frame written to payload_json
# would grind SQLite), rev-gated so an unchanged poll costs nothing.
from app import studiojob  # noqa: E402

studiojob._preview_put("job_x", 3, 28, "a.png", b"\x89PNG123")
p1 = studiojob.preview("job_x", 0)
check("a frame comes back with its rev, step, and png",
      p1["rev"] == 1 and p1["step"] == 3 and p1["total"] == 28
      and p1["current"] == "a.png" and bool(p1["png"]), json.dumps({k: p1[k] for k in ("rev", "step")}))
check("the same rev answers with the rev alone",
      studiojob.preview("job_x", p1["rev"]) == {"rev": 1})
studiojob._preview_put("job_x", 4, 28, "a.png", b"\x89PNG456")
check("a newer frame advances the rev",
      studiojob.preview("job_x", p1["rev"])["rev"] == 2)
check("an unknown job answers None", studiojob.preview("nope", 0) is None)
with studiojob._preview_lock:
    studiojob._preview.pop("job_x", None)

print("\ntest_batches_run_serially")
# NovelAI locks concurrent generation per account (HTTP 429 / "Concurrent
# generation is locked" - the §1-28 field report), so jobs started together
# must take turns. Two jobs, a fake generator that counts overlap: max
# concurrency has to be 1 and both still finish.
import threading as _th  # noqa: E402
import time as _t  # noqa: E402

from app import nai as _nai  # noqa: E402

_orig_gen, _orig_anlas, _orig_meters = _nai.generate, _nai.anlas, _nai.meters
_par = {"cur": 0, "max": 0}
_plk = _th.Lock()


def _fake_gen(model, prompt, negative="", params=None, vibes=None, charrefs=None):
    with _plk:
        _par["cur"] += 1
        _par["max"] = max(_par["max"], _par["cur"])
    _t.sleep(0.2)
    with _plk:
        _par["cur"] -= 1
    return studio.make_mask(8, 8, [])


_nai.generate = _fake_gen
_nai.anlas = lambda: -1
_nai.meters = lambda: (-1, None)
try:
    from app import studiojob as _sj  # noqa: E402

    _specs = [{"model": "nai-diffusion-4-5-full", "styles": [], "characters": [],
               "scenes": [{"name": f"s{i}", "prompt": "a"}], "count": 2,
               "streaming": False, "folder": "studio/output/직렬테스트"} for i in (1, 2)]
    _ids = [_sj.start(s)["jobId"] for s in _specs]
    _deadline = _t.time() + 30
    while _t.time() < _deadline:
        _states = {( _sj.get(i) or {}).get("state") for i in _ids}
        if _states <= {"done", "partial", "error"}:
            break
        _t.sleep(0.2)
    check("both jobs finished", _states == {"done"}, str(_states))
    check("they never generated concurrently", _par["max"] == 1, str(_par))
finally:
    _nai.generate = _orig_gen
    _nai.anlas = _orig_anlas
    _nai.meters = _orig_meters

print("\ntest_adoption_needs_no_copy")
# The library and the workspace are one space: an image is adopted by its own
# global path, checked (PNG-ness) rather than copied.
from app import assets  # noqa: E402

png = bytes.fromhex("89504e470d0a1a0a") + b"\x00" * 40
(studio.root() / "output").mkdir(parents=True, exist_ok=True)
(studio.root() / "output" / "hop.png").write_bytes(png)
staged = assets.stage_file(studio._rel("images/hop.png"))
check("the checked path is the global (canonical) path",
      staged["path"] == "studio/output/hop.png", staged["path"])
check("and the library keeps its own", (studio.root() / "output" / "hop.png").is_file())


def _stage_md() -> None:
    assets.stage_file(studio._rel("styles/수채화.md"))


def _raises_asset(name: str, fn) -> None:
    try:
        fn()
    except assets.AssetError:
        print(f"  ok   {name}")
    except Exception as e:  # noqa: BLE001
        print(f"  FAIL {name} - raised {type(e).__name__}: {e}")
        FAILURES.append(name)
    else:
        print(f"  FAIL {name} - no error")
        FAILURES.append(name)


_raises_asset("a non-PNG is refused", _stage_md)

print("\ntest_grouping_and_selection")
shots = studio.root() / "output" / "고르기"
shots.mkdir(parents=True, exist_ok=True)
PNG = bytes.fromhex("89504e470d0a1a0a") + b"\x00" * 40
for n in ("히나-happy-20260829-120000-1.png", "히나-happy-20260829-120000-2.png",
          "히나-교복-sad-20260829-120000-1.png", "제멋대로 지은 이름.png"):
    (shots / n).write_bytes(PNG)

g = studio.group("images/고르기")
check("groups come from the filename", [x["key"] for x in g["groups"]] == ["happy", "sad", "제멋대로 지은 이름"],
      str([x["key"] for x in g["groups"]]))
check("candidates land in their group",
      len(g["groups"][0]["items"]) == 2 and len(g["groups"][1]["items"]) == 1)
# §1-52: a free-form name is its own group under the default rule (a custom
# regex that misses it still reports it as unmatched - see below).
check("a free-form name is its own group", "제멋대로 지은 이름" in [x["key"] for x in g["groups"]] and g["unmatched"] == [],
      str([x["key"] for x in g["groups"]]) + str(g["unmatched"]))

# Composite group_by (§1-30): two captured tokens, grouped by both joined.
gc = studio.group("images/고르기", r"^(?P<t1>[^-.]+)-(?P<t2>[^-.]+)", "t1+t2")
kc = sorted(x["key"] for x in gc["groups"])
check("a composite key joins the captured tokens",
      "히나-happy" in kc and "히나-교복" in kc, str(kc))

studio.write_selection("images/고르기", {
    "히나-happy-20260829-120000-1.png": {"use": True, "inpaint": False, "delete": False},
    "히나-happy-20260829-120000-2.png": {"use": False, "inpaint": True, "delete": False},
})
back = studio.group("images/고르기")
picked = [i for grp in back["groups"] for i in grp["items"] if i["selection"]["use"]]
check("a selection survives a round trip", len(picked) == 1, str(len(picked)))
check("the three flags are independent",
      back["groups"][0]["items"][1]["selection"] == {"use": False, "inpaint": True, "delete": False},
      str(back["groups"][0]["items"][1]["selection"]))

print("\ntest_export")
r = studio.export_selected("images/고르기", character="히나")
sel_dir = shots / "selected"
names = sorted(p.name for p in sel_dir.iterdir())
check("the chosen one gets the canonical name", "히나-happy.png" in names, str(names))
check("the one to fix goes to inpaint/", (sel_dir / "inpaint").is_dir() and
      any((sel_dir / "inpaint").iterdir()))
# The empty .txt is what sends you back to generate just that slot.
check("a group with nothing chosen leaves a placeholder",
      "히나-sad.txt" in names, str(names))
check("the counts are reported", r["used"] == 1 and r["inpaint"] == 1 and r["empty"] == 2,
      json.dumps(r, ensure_ascii=False))

print("\ntest_rep_priority")
# The 대표 flag: written only when set (three-flag-era files keep their exact
# shape), passed through group() untouched, and the flagged image takes the
# canonical name on export - without one, filename order stands, as above.
(shots / "히나-happy-20260829-120000-2.png").write_bytes(PNG + b"REP")
studio.write_selection("images/고르기", {
    "히나-happy-20260829-120000-1.png": {"use": True, "inpaint": False, "delete": False},
    "히나-happy-20260829-120000-2.png": {"use": True, "inpaint": False, "delete": False, "rep": True},
})
back_rep = studio.group("images/고르기")
reps = [i["filename"] for grp in back_rep["groups"] for i in grp["items"] if i["selection"].get("rep")]
check("rep survives a round trip", reps == ["히나-happy-20260829-120000-2.png"], str(reps))
r_rep = studio.export_selected("images/고르기", character="히나")
check("the rep takes the canonical name",
      (shots / "selected" / "히나-happy.png").read_bytes().endswith(b"REP"),
      json.dumps(r_rep, ensure_ascii=False))
check("the runner-up gets the .2 suffix",
      (shots / "selected" / "히나-happy.2.png").is_file())
# `<character>-<emotion>` is exactly RisuAI's emotionImages naming, which is
# why the export is directly adoptable.
check("export names match the emotionImages convention",
      all(("-" in n) for n in names if n.endswith(".png")), str(names))

print("\ntest_bulk_rename")
plan = studio.rename_plan("images/고르기", [
    {"from": "제멋대로 지은 이름.png", "to": "히나-angry-20260829-120000-1.png"}])
check("a clean rename plans", plan["rename"] and not plan["problems"], json.dumps(plan, ensure_ascii=False))
bad = studio.rename_plan("images/고르기", [
    {"from": "없는파일.png", "to": "x.png"},
    {"from": "히나-교복-sad-20260829-120000-1.png", "to": "히나-happy-20260829-120000-1.png"},
    {"from": "히나-교복-sad-20260829-120000-1.png", "to": "../탈출.png"}])
check("every problem is named", len(bad["problems"]) == 3, json.dumps(bad, ensure_ascii=False))
check("a rename cannot leave the folder",
      any("폴더" in p["why"] for p in bad["problems"]), str(bad["problems"]))
# All or nothing: a half-applied rename is worse than none.
raises("a plan with problems applies nothing", studio.rename_apply, "images/고르기",
       [{"from": "없는파일.png", "to": "x.png"}])
studio.rename_apply("images/고르기", plan["rename"])
check("the rename landed", (shots / "히나-angry-20260829-120000-1.png").is_file())
check("and it now parses into a group",
      "angry" in [x["key"] for x in studio.group("images/고르기")["groups"]])

print("\ntest_inpaint_mask")
from app import nai  # noqa: E402

mask = studio.make_mask(64, 48, [{"x": 0.25, "y": 0.5, "w": 0.5, "h": 0.25}])
check("it is a PNG", mask[:8] == b"\x89PNG\r\n\x1a\n")
check("of the size asked for", nai.png_size(mask) == (64, 48), str(nai.png_size(mask)))
# Written with zlib alone on purpose: Pillow is not in the release bundle, and
# the one image operation on the core path must not need it.
check("it needs no image library",
      "PIL" not in sys.modules and "Pillow" not in sys.modules)
# White is what gets repainted (docs/09 §7c), so an empty box list would
# repaint nothing and is refused rather than silently doing a no-op.
raises("no region is refused",
       lambda: studio.inpaint("images/고르기/히나-교복-sad-20260829-120000-1.png", [], "x",
                              model="nai-diffusion-4-5-full"))
check("the inpainting model is derived, not guessed",
      nai.inpaint_model("nai-diffusion-4-5-full") == "nai-diffusion-4-5-full-inpainting")
check("and an inpainting id is left alone",
      nai.inpaint_model("nai-diffusion-3-inpainting") == "nai-diffusion-3-inpainting")
check("v5 curated goes to the v4.5 curated inpainter (it has none of its own)",
      nai.inpaint_model("nai-diffusion-5-curated") == "nai-diffusion-4-5-curated-inpainting")
# §1-59: the measured cause of the ghosted repaint was a mask edge off the
# 8px latent grid. Every rectangle is widened to the grid, never narrowed.
check("box edges snap outward to 8", studio._box_pixels(200, 200, [{"x": 0.1, "y": 0.1, "w": 0.3, "h": 0.3}], snap=8)
      == [(16, 16, 80, 80)], str(studio._box_pixels(200, 200, [{"x": 0.1, "y": 0.1, "w": 0.3, "h": 0.3}], snap=8)))
check("and stay inside the picture", studio._box_pixels(100, 100, [{"x": 0.9, "y": 0.9, "w": 0.5, "h": 0.5}], 10, snap=8)
      == [(80, 80, 100, 100)])
_pad, _sig = studio.feather_defaults(1024, 1024)
check("padding reaches past the feather's tail", _pad >= 3.7 * _sig and _sig == 12, f"{_pad}/{_sig}")

print("\ntest_lore_folder_entry")
# §1-61: RisuAI shows a folder only for an entry with mode 'folder'; the
# helper the agent tool and the HTTP path share builds exactly that.
_f1 = store.lore_folder_entry("캐릭터")
_f2 = store.lore_folder_entry("장소", key="my-folder")
check("a folder entry has mode folder and no body", _f1["mode"] == "folder" and _f1["content"] == "" and _f1["alwaysActive"] is False)
check("its id is generated and readable", _f1["key"].startswith("folder-") and len(_f1["key"]) > 10, _f1["key"])
check("two folders never share an id", store.lore_folder_entry("x")["key"] != _f1["key"])
check("a given id is kept", _f2["key"] == "my-folder" and _f2["comment"] == "장소")
check("the mode list is RisuAI's", store.LORE_MODES == ("normal", "constant", "multiple", "child", "folder"))

print("\ntest_png_carries_its_recipe")
# save_image embeds what we asked for as a hina-params tEXt chunk instead of
# writing a .json sidecar beside every image (which doubled every folder).
saved = studio.save_image("images/기록", "임베드-happy-20260829-120000-1.png",
                          mask, {"scene": "happy", "prompt": "웃음", "model": "테스트"})
rec_dir = studio.root() / "output" / "기록"
check("no sidecar is written", list(rec_dir.glob("*.json")) == [],
      str(list(rec_dir.glob("*.json"))))
emb = (rec_dir / "임베드-happy-20260829-120000-1.png").read_bytes()
check("the file is still a PNG", emb[:8] == b"\x89PNG\r\n\x1a\n")
check("and still reads as an image", nai.png_size(emb) == (64, 48), str(nai.png_size(emb)))
rec = nai.recipe(emb)
check("the record reads back from the PNG itself",
      rec.get("hina", {}).get("prompt") == "웃음" and rec["hina"]["scene"] == "happy",
      json.dumps(rec, ensure_ascii=False)[:160])
check("with the filename and a timestamp riding along",
      rec["hina"]["file"] == "임베드-happy-20260829-120000-1.png" and rec["hina"]["createdAt"] > 0)
check("a non-PNG passes through png_embed untouched",
      studio.png_embed(b"not a png", {"x": 1}) == b"not a png")
# An A1111/Forge i2i output keeps its recipe as one plain-text `parameters`
# chunk; it used to land on the key where NovelAI's dict goes, and
# studio_recipe's p[k] raised "string indices must be integers" (§1-122).
_sd = studio.png_embed(emb, {}, keyword="parameters")
_sdrec = nai.recipe(_sd)
check("a non-NovelAI parameters chunk is not taken for NovelAI's",
      "parameters" not in _sdrec and "sd_parameters" in _sdrec, json.dumps(_sdrec, ensure_ascii=False)[:160])

print("\ntest_duplicates_and_emotion_check")
dup = studio.root() / "output" / "중복"
dup.mkdir(parents=True, exist_ok=True)
same = PNG + b"same"
for n in ("a.png", "aa-longer-name.png", "b.png"):
    (dup / n).write_bytes(same)
(dup / "different.png").write_bytes(PNG + b"other")
d = studio.duplicates("images/중복")
check("identical files are grouped", len(d["groups"]) == 1, str(d["groups"]))
check("the shortest name is kept", d["groups"][0]["keep"].endswith("a.png"), d["groups"][0]["keep"])
check("the rest are candidates, not casualties", len(d["groups"][0]["others"]) == 2)
check("a different file is not a duplicate", d["duplicateFiles"] == 2, str(d["duplicateFiles"]))
check("nothing was deleted", len(list(dup.iterdir())) == 4, str(len(list(dup.iterdir()))))

# Both directions matter and they look nothing alike: a slot with no asset is
# work to do, an asset nothing names is dead weight.
files.upload(files.SPACE, "12종.json", text=json.dumps(
    {"version": 1, "scenes": [{"name": "happy", "prompt": "씬A"},
                              {"name": "sad", "prompt": "씬B"},
                              {"name": "angry", "prompt": "씬C"}]},
    ensure_ascii=False), into="studio/scenes")
db.execute("INSERT INTO char_assets(char_key, seq, field, name, ext, risu_key) "
           "VALUES(?,?,?,?,?,?)", (CK, 0, "emotion", "happy", "png", "assets/x.png"))
db.execute("INSERT INTO char_assets(char_key, seq, field, name, ext, risu_key) "
           "VALUES(?,?,?,?,?,?)", (CK, 1, "emotion", "떠돌이", "png", "assets/y.png"))
e = studio.emotion_check(CK, "scenes/12종.json")
check("what the card has is listed", set(e["have"]) == {"happy", "떠돌이"}, str(e["have"]))
check("slots with no asset are named", set(e["missing"]) == {"sad", "angry"}, str(e["missing"]))
check("and the note counts them", "2개가 카드에 없습니다" in e["note"], e["note"])

# The card model: a style or a character carries its own on/off and order in
# its front matter, the way a lorebook entry carries alwaysActive/insertorder.
print("\ntest_prompt_cards")
files.upload(files.SPACE, "카드A.md", text="---\nname: 카드A\nenabled: true\norder: 20\n---\n스타일A2",
             into="studio/styles")
files.upload(files.SPACE, "카드B.md", text="---\nname: 카드B\nenabled: true\n---\n스타일B2\n## negative\n제외B2",
             into="studio/styles")
sA = studio.read_style("styles/카드A.md")
check("enabled and order come from the front matter", sA["enabled"] is True and sA["order"] == 20)
check("an absent enabled means OFF", studio.read_style("styles/수채화.md")["enabled"] is False)
check("active styles come in (order, path) order",
      studio.active("styles") == ["studio/config/styles/카드A.md", "studio/config/styles/카드B.md"],
      str(studio.active("styles")))

r = studio.set_meta("styles/카드A.md", {"enabled": False})
check("set_meta flips the switch", r["enabled"] is False)
check("and preserves the body byte for byte",
      studio._read_text("styles/카드A.md").endswith("---\n스타일A2"))
studio.set_meta("styles/카드A.md", {"enabled": True, "order": 20})

pos, neg, _caps = studio.compose({"styles": ["styles/카드A.md", "styles/카드B.md"], "characters": []})
check("plural styles concatenate in order", pos == "스타일A2, 스타일B2", pos)
check("their negatives collect too", neg == "제외B2", neg)
pos, _n, _c = studio.compose({"style": "styles/카드B.md", "characters": []})
check("the legacy singular style still folds in", pos == "스타일B2", pos)
pos, _n, _c = studio.compose({"characters": []})
check("unstated styles mean the active cards", pos == "스타일A2, 스타일B2", pos)
pos, _n, _c = studio.compose({"styles": [], "characters": []})
check("an explicit empty list means none", pos == "", pos)

print("\ntest_character_folder_cards")
files.upload(files.SPACE, "레거시.json", text=json.dumps(
    {"name": "레거시", "caption": "캐릭터B", "negative": "제외D2"}, ensure_ascii=False),
    into="studio/characters")
(studio.config_dir("characters") / "레거시.png").write_bytes(PNG)
moved = studio.migrate_characters()
check("a legacy stem-pair becomes a folder card", moved >= 1
      and (studio.config_dir("characters") / "레거시" / "prompt.md").is_file()
      and (studio.config_dir("characters") / "레거시" / "레거시.png").is_file(),
      str(moved))
check("and the legacy files are gone", not (studio.config_dir("characters") / "레거시.json").exists())
check("migration is idempotent", studio.migrate_characters() == 0)

c = studio.read_character("characters/레거시")
check("the folder card reads whole", c["name"] == "레거시" and c["caption"] == "캐릭터B"
      and c["negative"] == "제외D2", json.dumps(c, ensure_ascii=False)[:200])
check("the migrated png became a vibe entry", len(c["vibe"]) == 1
      and c["vibe"][0]["file"] == "레거시.png" and c["vibe"][0]["strength"] == 0.6, str(c["vibe"]))
check("a card starts disabled", c["enabled"] is False)
studio.set_meta("characters/레거시", {"enabled": True})
check("the folder toggle lands in prompt.md", studio.read_character("characters/레거시")["enabled"] is True)
lst = studio.listing("characters")
check("the listing is one card per folder",
      any(i["path"] == "studio/config/characters/레거시" and i["vibe"] == 1 for i in lst), str(lst)[:300])

# 히나.json was itself migrated by the earlier listing call - the folder is
# the card now, and this asserts both folder cards compose together.
pos, neg, caps = studio.compose({"styles": [], "characters": ["characters/레거시", "characters/히나"]})
check("two characters become char_captions", len(caps) == 2, str(caps))
check("no centers means no captions with coords", all(not cc["centers"] for cc in caps))

print("\ntest_character_reference")
from app import nai  # noqa: E402

check("charref works on v4.5 and v5 (docs/09 §7d-2)",
      nai.supports_charref("nai-diffusion-4-5-full") and nai.supports_charref("nai-diffusion-5-full")
      and nai.supports_charref("nai-diffusion-5-curated") and not nai.supports_charref("nai-diffusion-3"))
check("v5 sends fidelity 1 whatever the card says; v4.5 keeps the card's value",
      nai.charref_fidelity("nai-diffusion-5-full", 0.6) == 1.0
      and nai.charref_fidelity("nai-diffusion-4-5-full", 0.6) == 0.6)
bucket = studio.make_mask(1024, 1536, [])
square_bucket = studio.make_mask(1472, 1472, [])
wrong = studio.make_mask(1024, 1024, [])
try:
    nai.check_charref_png(bucket)
    nai.check_charref_png(square_bucket)
    print("  ok   a bucket-sized PNG passes the check")
except nai.NaiError as e:
    check("a bucket-sized PNG passes the check", False, str(e))
try:
    nai.check_charref_png(wrong, "x.png")
    check("an off-bucket PNG is refused with the buckets named", False)
except nai.NaiError as e:
    check("an off-bucket PNG is refused with the buckets named",
          "1024x1536" in str(e) and "1472x1472" in str(e) and "x.png" in str(e), str(e))

p = nai.build_parameters("1girl", "blurry", {}, None,
                         [{"image": "AAAA", "mode": "character&style", "strength": 0.8, "fidelity": 0.25}])
check("the director request shape is 7d verbatim",
      p["director_reference_images"] == ["AAAA"]
      and p["director_reference_descriptions"][0]["caption"]["base_caption"] == "character&style"
      and p["director_reference_information_extracted"] == [1.0]
      and p["director_reference_strength_values"] == [0.8],
      json.dumps({k: v for k, v in p.items() if "director" in k}, ensure_ascii=False)[:200])
check("충실도 rides as secondary = 1 - fidelity",
      p["director_reference_secondary_strength_values"] == [0.75],
      str(p.get("director_reference_secondary_strength_values")))
check("the style-only mode rides as its own caption",
      nai.build_parameters("x", "", {}, None, [{"image": "A", "mode": "style"}])
      ["director_reference_descriptions"][0]["caption"]["base_caption"] == "style")
check("the mode defaults to character",
      nai.build_parameters("x", "", {}, None, [{"image": "A"}])
      ["director_reference_descriptions"][0]["caption"]["base_caption"] == "character")

est = studio.estimate({"charrefs": [{"path": "x"}]}, 3)
check("a charref batch names its certain cost", est["anlasCertain"] == 15
      and "5 Anlas" in est["note"], json.dumps(est, ensure_ascii=False)[:200])
est = studio.estimate({"model": "nai-diffusion-5-full", "charrefs": [{"path": "x"}]}, 3)
check("a v5 charref batch is priced too, and says fidelity is fixed at 1",
      est["anlasCertain"] == 15 and est["charrefImages"] == 3 and "충실도 1" in est["note"],
      json.dumps(est, ensure_ascii=False)[:300])
est = studio.estimate({"model": "nai-diffusion-5-full",
                       "vibes": [{"path": "x"}], "charrefs": [{"path": "y"}]}, 2)
check("v5 skips the vibe and does not price it", est["vibeEncodes"] == 0
      and est["anlasCertain"] == 10 and "바이브" in est["note"], json.dumps(est, ensure_ascii=False)[:300])
# Per image that carries one: a mixed batch where only one item's card has a charref.
mixed = [{"referenceSpecs": {"vibes": [], "charrefs": [{"path": "a"}]}},
         {"referenceSpecs": {"vibes": [], "charrefs": []}},
         {"referenceSpecs": {"vibes": [{"path": "v"}], "charrefs": []}},
         {"referenceSpecs": {"vibes": [{"path": "v"}], "charrefs": []}}]
est = studio.estimate({"model": "nai-diffusion-4-5-full"}, 4, mixed)
check("charrefs are priced per carrying image, encodes per distinct vibe",
      est["charrefImages"] == 1 and est["vibeEncodes"] == 1 and est["anlasCertain"] == 7,
      json.dumps(est, ensure_ascii=False)[:300])
est = studio.estimate({"model": "nai-diffusion-3"}, 4, mixed)
check("a model with no charref support prices none", est["charrefImages"] == 0,
      json.dumps(est, ensure_ascii=False)[:300])

print("\ntest_quality_and_uc_merge")
# The flags are metadata; the text is what acts (the reference tool web captures). Quality
# tags append to the prompt, the UC preset text prefixes the negative, and
# v4_prompt / v4_negative_prompt carry the merged text so `input` can mirror it.
pq = nai.build_parameters("1girl", "bad hands", {"qualityToggle": True, "ucPreset": 0})
check("quality tags ride the prompt text",
      pq["v4_prompt"]["caption"]["base_caption"] == "1girl" + nai.QUALITY_SUFFIX,
      pq["v4_prompt"]["caption"]["base_caption"])
check("the Heavy UC preset prefixes the negative",
      pq["negative_prompt"].startswith("nsfw, lowres") and pq["negative_prompt"].endswith(", bad hands"),
      pq["negative_prompt"][:80])
check("v4_negative_prompt matches the merged negative",
      pq["v4_negative_prompt"]["caption"]["base_caption"] == pq["negative_prompt"])
pd = nai.build_parameters("x", "y", {})
check("the defaults are the studio's: steps 28, rescale 0.4, quality OFF",
      pd["steps"] == 28 and pd["cfg_rescale"] == 0.4
      and pd["v4_prompt"]["caption"]["base_caption"] == "x",
      f"steps={pd['steps']} rescale={pd['cfg_rescale']}")
check("ucPreset 4 (없음) merges nothing",
      nai.build_parameters("x", "y", {"ucPreset": 4})["negative_prompt"] == "y")
# The ecosystem numbering (novelai-python, koishi bot) says 2 = None; specs
# written against it used to hit our get() default only by luck (§1-28).
check("ucPreset 2 is None too, explicitly",
      2 in nai.UC_PRESETS and nai.build_parameters("x", "y", {"ucPreset": 2})["negative_prompt"] == "y")
check("ucPreset 3 is Human Focus, NOT None",
      nai.build_parameters("x", "y", {"ucPreset": 3})["negative_prompt"].startswith("nsfw"))
# §1-87: unset used to mean Heavy, which put `nsfw` in every negative; an
# agent's "None" string reached NovelAI as-is and came back HTTP 500.
check("the default UC preset is None - no nsfw block unless asked for",
      pd["negative_prompt"] == "y" and pd["ucPreset"] == 2, pd["negative_prompt"][:60])
for name, want in (("None", 2), ("none", 2), ("Heavy", 0), ("light", 1), ("Human Focus", 3), ("2", 2)):
    got = nai.build_parameters("x", "y", {"ucPreset": name})
    check(f"ucPreset {name!r} is sent as the number {want}", got["ucPreset"] == want, repr(got["ucPreset"]))
try:
    nai.build_parameters("x", "y", {"ucPreset": "nope"})
    check("an unknown ucPreset is refused before the request", False)
except ValueError as e:
    check("an unknown ucPreset is refused before the request", "Heavy" in str(e), str(e))

print("\ntest_reference_mode")
# 바이브와 캐릭터 레퍼런스는 함께 실리지 않는다: refMode 가 고른다.
_rm = studio.config_dir("characters") / "레퍼모드"
_rm.mkdir(parents=True, exist_ok=True)
(_rm / "prompt.md").write_text("---\nname: 레퍼모드\nenabled: true\n---\n## 프롬프트\n캐릭터A\n",
                               encoding="utf-8")
(_rm / "preset.json").write_text(json.dumps({
    "version": 1,
    "vibe": [{"file": "v.png", "strength": 0.5, "enabled": True}],
    "charref": [{"file": "c.png", "strength": 0.7, "fidelity": 0.3,
                 "mode": "character", "enabled": True}]}, ensure_ascii=False), encoding="utf-8")
c = studio.read_character("characters/레퍼모드")
check("with both lists and no refMode, charref wins",
      c["refMode"] == "charref" and c["vibe"] == [] and len(c["charref"]) == 1,
      json.dumps({k: c[k] for k in ("refMode", "vibe", "charref")}, ensure_ascii=False))
(_rm / "preset.json").write_text(json.dumps({
    "version": 1, "vibe": [{"file": "v.png"}], "charref": []}), encoding="utf-8")
c = studio.read_character("characters/레퍼모드")
check("a vibe-only legacy preset keeps its vibes (no silent upgrade-off)",
      c["refMode"] == "vibe" and len(c["vibe"]) == 1, c["refMode"])
(_rm / "preset.json").write_text(json.dumps({
    "version": 1, "refMode": "vibe",
    "vibe": [{"file": "v.png"}], "charref": [{"file": "c.png"}]}), encoding="utf-8")
c = studio.read_character("characters/레퍼모드")
check("an explicit refMode wins over the inference",
      c["refMode"] == "vibe" and c["charref"] == [])
files.delete(files.SPACE, "studio/characters/레퍼모드")

print("\ntest_selection_slugs")
check("korean folders no longer share one slug",
      studio._slug("images/고르기") != studio._slug("images/버리기"),
      studio._slug("images/고르기"))
# The config/output split must not orphan old selection files: the slug is
# computed on the flat-era form, so output/고르기 keys the same file that
# images/고르기 wrote before the migration.
check("output/ slugs like the flat images/ it replaced",
      studio._slug("studio/output/고르기") == studio._slug("images/고르기"),
      studio._slug("studio/output/고르기"))

print("\ntest_studio_canon")
check("flat areas fold into config/",
      workspace.studio_canon("studio/styles/a.md") == "studio/config/styles/a.md")
check("images folds into output",
      workspace.studio_canon("studio/images/고르기/x.png") == "studio/output/고르기/x.png"
      and workspace.studio_canon("studio/images") == "studio/output")
check(".studio folds under config/",
      workspace.studio_canon("studio/.studio/adhoc/s.json") == "studio/config/.studio/adhoc/s.json")
check("two-tier paths pass through",
      workspace.studio_canon("studio/config/styles/a.md") == "studio/config/styles/a.md"
      and workspace.studio_canon("studio/output/x.png") == "studio/output/x.png")
check("non-studio paths are untouched",
      workspace.studio_canon("projects/봇/images/x.png") == "projects/봇/images/x.png")

# The studio is a third screen, not a half. Adopting an image into the card is
# the studio's own verb, so it passes the gate there; everything else still
# belongs to its edit screen, and the refusal names where the user actually is.
print("\ntest_screen_gate")
from app.agent import screen_gate  # noqa: E402

check("adopt passes on the studio screen", screen_gate("studio", "host_asset_add") is None)
_r = screen_gate("studio", "card_edit")
check("a card edit from the studio is refused by name",
      _r is not None and "에셋 스튜디오" in _r, str(_r))
_r = screen_gate("chat", "host_asset_add")
check("adopt from the chat screen still needs the bot screen",
      _r is not None and "봇 편집" in _r, str(_r))
# The wire filter must not drop the third screen on the floor (it did once).
from app import session as _session  # noqa: E402

check("the session accepts the studio screen", "studio" in _session.SCREEN_MODES,
      str(_session.SCREEN_MODES))

print()
if FAILURES:
    print(f"FAIL - {len(FAILURES)} check(s): " + ", ".join(FAILURES))
    sys.exit(1)
print("\ntest_preview_scaled_for_phones")
# Last on purpose: test_inpaint_mask checks that nothing so far pulled in
# Pillow, and this one does.
studiojob._preview_put("job_x", 3, 28, "a.png", b"\x89PNG123")
# A phone asks for a scaled WebP (§1-55): a real PNG comes back smaller as
# `img`/`mime`; bytes Pillow cannot read fall back to the PNG as before.
check("a frame Pillow cannot decode still answers the png", "png" in studiojob.preview("job_x", 0, w=64))
try:
    from PIL import Image as _Img
    import io as _io
    _buf = _io.BytesIO()
    _Img.new("RGB", (832, 1216), (200, 40, 40)).save(_buf, "PNG")
    studiojob._preview_put("job_x", 5, 28, "a.png", _buf.getvalue())
    _small = studiojob.preview("job_x", 0, w=64)
    check("w=64 answers a WebP", _small.get("mime") == "image/webp" and "img" in _small and "png" not in _small, str(_small)[:80])
    check("the scaled frame is far smaller than the PNG",
          len(_small["img"]) < len(studiojob.preview("job_x", 0)["png"]) // 4)
    check("the scaled bytes are cached with the frame", studiojob._preview["job_x"]["small"][0] == 64)
except ImportError:
    print("  (no Pillow: scaled preview check skipped)")
with studiojob._preview_lock:
    studiojob._preview.pop("job_x", None)


print("\ntest_inpaint_feather")
# §1-57: the dual-mask path. A fake NovelAI returns a solid red frame; the
# original is solid blue. Far from the box the result must be byte-for-byte
# the original, inside it red, and across the edge a gradient - not a step.
try:
    from PIL import Image as _FI
    from PIL.PngImagePlugin import PngInfo
    import io as _fio
    _real_infill = nai.infill
    _seen = {}

    def _fake_infill(model, png, mask, prompt, negative="", params=None, add_original=True, strength=1.0):
        _seen["mask"] = mask
        _seen["add_original"] = add_original
        _seen["prompt"] = prompt
        _seen["negative"] = negative
        _seen["params"] = params
        w, h = nai.png_size(png)
        _seen["size"] = (w, h)
        from PIL.PngImagePlugin import PngInfo as _PI
        _info = _PI()
        _info.add_text("Comment", json.dumps({"prompt": prompt, "uc": negative, "steps": 7}))
        b = _fio.BytesIO()
        _FI.new("RGB", (w, h), (220, 30, 30)).save(b, "PNG", pnginfo=_info)
        return b.getvalue()

    nai.infill = _fake_infill
    try:
        _b = _fio.BytesIO()
        _FI.new("RGBA", (256, 256), (30, 30, 220, 254)).save(_b, "PNG")
        _srcrel = studio.save_image("images/페더", "파랑.png", _b.getvalue(), {"scene": "t"})["path"]
        _box = [{"x": 0.25, "y": 0.25, "w": 0.5, "h": 0.5}]
        _r = studio.inpaint(_srcrel, _box, "빨강", model="nai-diffusion-4-5-full", feather_px=8, padding_px=24)
        check("the record says feather", _r.get("composite") == "feather", str(_r)[:120])
        check("the server overlay stays ON (§1-59: the ghost was the mask, not the overlay)", _seen.get("add_original") is True)
        check("the API gets the flattened original at the same size", _seen.get("size") == (256, 256))
        check("a source without a recipe sends the fix alone and says so",
              _seen.get("prompt") == "빨강" and _r.get("inherited") is False, str(_seen.get("prompt")))
        with _FI.open(_fio.BytesIO(_seen["mask"])) as _gm:
            _gmp = _gm.convert("L")
            # box 64..192 grown by max(24, ceil(3.7*8)=30) = 34..222, snapped outward to 32..224
            check("the generation mask is the box grown by padding, on the 8px grid",
                  _gmp.getpixel((32, 128)) == 255 and _gmp.getpixel((31, 128)) == 0 and _gmp.getpixel((223, 128)) == 255 and _gmp.getpixel((224, 128)) == 0)
        with _FI.open(_fio.BytesIO(studio.read_bytes(_r["path"]))) as _out:
            check("the result keeps the original's mode (alpha survives)", _out.mode == "RGBA", _out.mode)
            check("far from the box the original is untouched, alpha included", _out.getpixel((4, 4)) == (30, 30, 220, 254), str(_out.getpixel((4, 4))))
            check("inside the box it is the model's frame", _out.getpixel((128, 128)) == (220, 30, 30, 254), str(_out.getpixel((128, 128))))
            _o = _out.convert("RGB")
            _row = [_o.getpixel((x, 128))[0] for x in range(40, 90)]
            check("the edge is a gradient, not a step", any(40 < v < 210 for v in _row), str(_row))
            check("and monotonic across the edge", all(_row[i] <= _row[i + 1] + 2 for i in range(len(_row) - 1)))
        _bm = studio.blend_mask_bytes(256, 256, _box, 8)
        with _FI.open(_fio.BytesIO(_bm)) as _m:
            _vals = set(_m.getdata())
            check("the blend mask is L with mid-values", _m.mode == "L" and 0 in _vals and 255 in _vals and any(0 < v < 255 for v in _vals))
            check("the whole box is new picture (>= 0.98 at its edge)", _m.getpixel((64, 128)) >= 248 and _m.getpixel((128, 128)) == 255, str(_m.getpixel((64, 128))))
            check("and ~0 where the generation mask ends (the service's seam)", _m.getpixel((32, 128)) <= 13, str(_m.getpixel((32, 128))))
        _small = studio.blend_mask_bytes(256, 256, [{"x": 0.4, "y": 0.4, "w": 0.2, "h": 0.2}], 8)
        with _FI.open(_fio.BytesIO(_small)) as _m:
            check("a small box is still fully repainted at its centre", _m.getpixel((128, 128)) == 255, str(_m.getpixel((128, 128))))
        with _FI.open(_fio.BytesIO(studio.read_bytes(_r["path"]))) as _out:
            _rc = nai.recipe(studio.read_bytes(_r["path"]))
            check("the service's Comment survives the composite", (_rc.get("parameters") or {}).get("steps") == 7, str(_rc)[:120])
            check("beside our own record", (_rc.get("hina") or {}).get("maskSnap") == 8 and _rc["hina"].get("inherited") is False)
        # Inheritance: a source that carries a NovelAI Comment lends its prompt,
        # uc, sampler settings and character captions; the fix goes in front.
        _ci = PngInfo()
        _ci.add_text("Comment", json.dumps({"prompt": "1girl, watercolor, very aesthetic", "uc": "lowres", "steps": 23, "scale": 6.5,
                                            "sampler": "k_euler", "cfg_rescale": 0.1, "noise_schedule": "karras",
                                            "v4_prompt": {"caption": {"base_caption": "x", "char_captions": [{"char_caption": "girl, red eyes", "centers": [{"x": 0.5, "y": 0.5}]}]}}}))
        _b2 = _fio.BytesIO()
        _FI.new("RGB", (256, 256), (30, 30, 220)).save(_b2, "PNG", pnginfo=_ci)
        _srcrc = studio.save_image("images/페더", "레시피.png", _b2.getvalue(), {"scene": "t"})["path"]
        _r3 = studio.inpaint(_srcrc, _box, "closed eyes", model="nai-diffusion-4-5-full", negative="open eyes", params={"scale": 5})
        check("the fix goes in front of the source's prompt", _seen.get("prompt") == "closed eyes, 1girl, watercolor, very aesthetic", str(_seen.get("prompt")))
        check("and of its negative", _seen.get("negative") == "open eyes, lowres", str(_seen.get("negative")))
        _p = _seen.get("params") or {}
        check("sampler settings and character captions ride along, caller params win",
              _p.get("steps") == 23 and _p.get("sampler") == "k_euler" and _p.get("scale") == 5
              and _p.get("char_captions") == [{"char_caption": "girl, red eyes", "centers": [{"x": 0.5, "y": 0.5}]}], str(_p)[:200])
        check("quality/UC merges are off (the base text already holds them)", _p.get("qualityToggle") is False and _p.get("ucPreset") == 2)
        check("the record names the base prompt", _r3.get("inherited") is True and nai.recipe(studio.read_bytes(_r3["path"]))["hina"].get("basePrompt") == "1girl, watercolor, very aesthetic")
        _r4 = studio.inpaint(_srcrc, _box, "closed eyes", model="nai-diffusion-4-5-full", inherit=False)
        check("inherit=False sends the fix alone", _seen.get("prompt") == "closed eyes" and _r4.get("inherited") is False)
        _r2 = studio.inpaint(_srcrel, _box, "빨강", model="nai-diffusion-4-5-full", composite="server")
        check("composite=server keeps the hard path", _r2.get("composite") == "server" and _seen.get("add_original") is True)
        with _FI.open(_fio.BytesIO(_seen["mask"])) as _sm:
            check("and its mask is on the grid too", _sm.convert("L").getpixel((64, 128)) == 255 and _sm.convert("L").getpixel((63, 128)) == 0)
    finally:
        nai.infill = _real_infill
except ImportError:
    print("  (no Pillow: feather check skipped)")

print("\ntest_style_carries_generation_settings")
# §1-77: a style's front matter may carry the job spec's own settings; the
# enabled styles fill what a spec leaves unsaid, an explicit value wins, and
# between styles the first in the list wins.
_sa = "studio/config/styles/gen-a.md"
_sb = "studio/config/styles/gen-b.md"
_pa = files._resolve(files.SPACE, _sa)
_pa.parent.mkdir(parents=True, exist_ok=True)
_pa.write_text("---\nname: gen-a\nmodel: nai-diffusion-4-5-curated\nsteps: 40\nscale: 6.5\nsampler: k_dpmpp_2m\n"
               "width: 1024\nheight: 1024\nqualityToggle: true\n---\n## positive\nwatercolor\n", encoding="utf-8")
files._resolve(files.SPACE, _sb).write_text("---\nname: gen-b\nsteps: 12\nnoise_schedule: exponential\n---\n## positive\nink\n",
                                            encoding="utf-8")
_g = studio.read_style(_sa)["gen"]
check("read_style parses the settings with their types",
      _g.get("model") == "nai-diffusion-4-5-curated" and _g["params"].get("steps") == 40
      and _g["params"].get("scale") == 6.5 and _g["params"].get("qualityToggle") is True, str(_g))
check("a style without settings has none", studio.read_style(_sb)["gen"]["params"].get("sampler") is None)
_s = studio.apply_style_gen({"styles": [_sa, _sb], "characters": [], "params": {"scale": 9}})
_pp = _s.get("params") or {}
check("missing values fill from the styles", _s.get("model") == "nai-diffusion-4-5-curated"
      and _pp.get("sampler") == "k_dpmpp_2m" and _pp.get("width") == 1024, str(_s)[:300])
check("an explicit value wins", _pp.get("scale") == 9, str(_pp))
check("the first style in the list wins a key both set", _pp.get("steps") == 40, str(_pp))
check("a key only the second style sets still fills", _pp.get("noise_schedule") == "exponential", str(_pp))
check("and the spec says where each came from", (_s.get("styleGen") or {}).get("model") == _sa
      and (_s.get("styleGen") or {}).get("noise_schedule") == _sb, str(_s.get("styleGen")))
_s2 = studio.apply_style_gen({"styles": [_sa], "characters": [], "model": "nai-diffusion-4-5-full"})
check("an explicit model is never replaced", _s2.get("model") == "nai-diffusion-4-5-full")
_s3 = studio.apply_style_gen({"styles": [_sb], "characters": []})
check("no style model = no model filled (the default applies later)", not _s3.get("model"))

# The two web-client sampler flags ride with a style too (V5 presets differ
# on them); a spec without them and a style without them leave them unset.
_sc = "studio/config/styles/gen-c.md"
files._resolve(files.SPACE, _sc).write_text(
    "---\nname: gen-c\nmodel: nai-diffusion-5-full\ndeliberate_euler_ancestral_bug: true\nprefer_brownian: true\n---\nx\n",
    encoding="utf-8")
_s4 = studio.apply_style_gen({"styles": [_sc], "characters": []})
_p4 = _s4.get("params") or {}
check("a style carries deliberate_euler_ancestral_bug and prefer_brownian",
      _p4.get("deliberate_euler_ancestral_bug") is True and _p4.get("prefer_brownian") is True, str(_p4))
_s5 = studio.apply_style_gen({"styles": [_sc], "characters": [], "params": {"deliberate_euler_ancestral_bug": False}})
check("an explicit flag still wins", (_s5.get("params") or {}).get("deliberate_euler_ancestral_bug") is False)
check("a style without the flags leaves them unset",
      "prefer_brownian" not in (studio.apply_style_gen({"styles": [_sa], "characters": []}).get("params") or {}))

print("\ntest_library_one_read")
# §1-90: the panel's left column reads the four card lists and the active
# style's text in ONE request instead of four listings and a file read.
files.upload(files.SPACE, "라이브러리.md",
             text="---\nname: 라이브러리\nenabled: true\norder: -5\n---\n## positive\n도서관\n",
             into="studio/styles")
lib = studio.library()
check("the library holds the four card areas",
      set(lib["areas"]) == {"styles", "characters", "scenes", "fragments"} and lib["errors"] == {},
      str(sorted(lib["areas"])) + str(lib["errors"]))
check("each area is exactly its own listing",
      all(lib["areas"][a] == studio.listing(a) for a in lib["areas"]))
check("the active style's text rides along (the first enabled by order)",
      (lib["activeStyle"] or {}).get("path") == studio.active("styles")[0]
      and "도서관" in (lib["activeStyle"] or {}).get("content", ""),
      str(lib["activeStyle"])[:160])
files.delete(files.SPACE, "studio/styles/라이브러리.md")
lib = studio.library()
check("with none enabled there is no active style text",
      (lib["activeStyle"] is None) == (not studio.active("styles")), str(lib["activeStyle"])[:120])

if FAILURES:
    print(f"FAIL - {len(FAILURES)} check(s): " + ", ".join(FAILURES))
    sys.exit(1)
print("PASS - the studio is a folder of the one space, and the SYSTEM wall holds")
