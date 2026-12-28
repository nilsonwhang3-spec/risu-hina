"""Skills: procedures the agent loads when a job calls for them.

A skill is a folder under `data/skills/<slug>/`:

    SKILL.md          front matter (name, description, always) + the procedure
    references/*.md   material the procedure points at
    scripts/*.py      code the procedure runs through run_python
    …anything else    assets, examples - the folder is the unit

Only the **catalog** - one line per enabled skill, its name and its
description - goes into the system prompt. The description is the trigger: it
says when the skill applies, and the model is told to call `load_skill` before
starting a job that matches. The body reaches the context then, as a tool
result, and only then. This is the shape Claude Code and the Agent Skills
specification use, for the same reason: a procedure that is always in the
prompt is paid for on every turn of every conversation, and ten of them push
the actual work out of the model's attention. A skill that is loaded when its
trigger fires costs nothing until it is needed and is visible in the tool
trace when it is.

`always: true` in the front matter opts a skill back into the prompt - for a
rule that has to hold in every conversation (a house style, a hard limit).
That is the exception, so it is spelled out per skill rather than being the
default.

The same confinement as before (`sandbox.py`): skills are global, workspaces
are per bot, so the runner copies the enabled folders into `<ws>/skills/` on
every run rather than opening a hole to a shared directory. The agent reads
`skills/<slug>/references/x.md` with read_file and runs
`skills/<slug>/scripts/x.py` with run_python, both inside the workspace.
"""
from __future__ import annotations

import io
import hashlib
import json
import threading
from functools import wraps
import re
import shutil
import uuid
import zipfile
import zlib
from pathlib import Path
from typing import Any

from . import config, db, log

SKILL_FILE = "SKILL.md"
_EDIT_LOCK = threading.RLock()


def _locked(fn):
    @wraps(fn)
    def call(*args, **kwargs):
        with _EDIT_LOCK:
            return fn(*args, **kwargs)
    return call
MAX_BODY = 40_000          # loaded on demand, so it may be long - but not a book
MAX_DESCRIPTION = 400      # the catalog line; this one is paid for every turn
MAX_FILE = 2_000_000
MAX_SKILLS = 100
CATALOG_LIMIT = 6_000      # the whole catalog block
ALWAYS_LIMIT = 16_000      # bodies of always-on skills, combined
TEXT_EXT = {".md", ".txt", ".py", ".json", ".yaml", ".yml", ".csv", ".html", ".js", ".lua", ".xml"}

# v6 added the NSFW asset-generation pitfalls reference (§1-28); rotating the
# key re-runs seed_once, which dedupes by name, so existing installs gain
# only the new skill.
# v7 added "보고 조정하기" (the vision loop, §1-42).
# v8 adds simulation-bot structure and state-management guidance.
# v9 adds the three bot-UI guides drawn from the vepo bots (option panel,
# asset output, status panel; §1-67).
# v10 adds the solo-bot and regex guides (§1-69).
# v11 adds the source-verification skill and its fetch script (§1-71).
SEED_KEY = "skills_seeded_v11"
FOLDER_KEY = "skills_folders_v1"
SEED_DIR = Path(__file__).resolve().parent / "seeds"


class SkillError(ValueError):
    pass


class SkillConflictError(SkillError):
    """An import names a skill that is already installed; `conflict` says which."""

    def __init__(self, message: str, conflict: dict) -> None:
        super().__init__(message)
        self.conflict = conflict


def root() -> Path:
    return config.DATA_DIR / "skills"


# --- SKILL.md --------------------------------------------------------------------

_FRONT = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*\r?\n?", re.S)


def parse(text: str) -> tuple[dict[str, Any], str]:
    """Front matter (a flat `key: value` subset of YAML) and the body.

    Not a YAML parser on purpose: the keys a skill needs are strings and one
    flag, and pulling in a YAML library for that would add a dependency to the
    bundled interpreter for three lines of parsing. Multi-line values use the
    `>` / `|` block forms, which are the ones people actually write.
    """
    meta: dict[str, Any] = {}
    m = _FRONT.match(text or "")
    if not m:
        return meta, (text or "")
    block, body = m.group(1), (text or "")[m.end():]
    lines = block.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        i += 1
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if ":" not in line or line[0] in " \t":
            continue
        key, _, value = line.partition(":")
        key = key.strip()
        value = value.strip()
        if value in (">", "|", ">-", "|-"):
            # Block scalar: the indented lines that follow.
            chunk: list[str] = []
            while i < len(lines) and (not lines[i].strip() or lines[i][0] in " \t"):
                chunk.append(lines[i].strip())
                i += 1
            value = (" " if value.startswith(">") else "\n").join(c for c in chunk if c).strip()
        elif len(value) >= 2 and value[0] == value[-1] == '"':
            # render() escapes \ and " inside double quotes; undo exactly that,
            # or every save stacked another layer of backslashes (§1-134).
            value = re.sub(r'\\(["\\])', r"\1", value[1:-1])
        elif len(value) >= 2 and value[0] == value[-1] == "'":
            value = value[1:-1]
        meta[key] = value
    return meta, body


def _yaml_str(value: str) -> str:
    v = (value or "").replace("\r", " ").replace("\n", " ").strip()
    if not v:
        return '""'
    if any(c in v for c in ":#{}[]&*!|>'\"%@`") or v[0] in " -?":
        return '"' + v.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return v


def render(meta: dict[str, Any], body: str) -> str:
    """SKILL.md from its parts. Our keys first, anything else kept as it was."""
    lines = ["---"]
    lines.append(f"name: {_yaml_str(str(meta.get('name') or ''))}")
    lines.append(f"description: {_yaml_str(str(meta.get('description') or ''))}")
    if _truthy(meta.get("always")):
        lines.append("always: true")
    for k, v in meta.items():
        if k in ("name", "description", "always"):
            continue
        lines.append(f"{k}: {_yaml_str(str(v))}")
    lines.append("---")
    return "\n".join(lines) + "\n\n" + (body or "").strip() + "\n"


def _truthy(v: Any) -> bool:
    return str(v).strip().lower() in ("1", "true", "yes", "on")


# --- folders ---------------------------------------------------------------------

def slugify(name: str) -> str:
    """A folder name from a skill name. Unicode letters survive - a Korean
    name is a fine folder name on every OS we run on - punctuation does not."""
    s = (name or "").strip().lower()
    s = re.sub(r"[\s/\\]+", "-", s)
    s = "".join(c for c in s if c.isalnum() or c in "-_.")
    s = re.sub(r"-{2,}", "-", s).strip("-._")
    return s[:60] or ("skill-" + uuid.uuid4().hex[:6])


def _dir(slug: str) -> Path:
    if not slug or slug != slugify(slug) or slug in (".", ".."):
        raise SkillError(f"잘못된 스킬 id 입니다: {slug!r}")
    return root() / slug


def _safe_rel(rel: str) -> Path:
    """A path inside a skill folder: at most five parts, no traversal."""
    parts = [p for p in re.split(r"[\\/]+", (rel or "").strip()) if p and p != "."]
    if not parts or any(p == ".." for p in parts) or len(parts) > 5:
        raise SkillError("파일 경로는 `scripts/x.py` 처럼 스킬 폴더 안이어야 하고, 하위 폴더는 네 단계까지만 됩니다")
    clean = []
    for p in parts:
        q = "".join(c for c in p if c.isalnum() or c in "._-")
        if not q or q.startswith("."):
            raise SkillError(f"쓸 수 없는 파일 이름입니다: {p!r}")
        clean.append(q[:80])
    if clean[-1].upper() == SKILL_FILE.upper():
        raise SkillError("SKILL.md 는 스킬 편집에서 고쳐 주세요")
    return Path(*clean)


def _state(slug: str) -> dict:
    r = db.one("SELECT enabled, sort_order, updated_at FROM skill_state WHERE slug = ?", (slug,))
    if r is None:
        return {"enabled": True, "sortOrder": 0, "updatedAt": None}
    return {"enabled": bool(r["enabled"]), "sortOrder": int(r["sort_order"] or 0),
            "updatedAt": r["updated_at"]}


def _set_state(slug: str, *, enabled: bool | None = None, sort_order: int | None = None) -> None:
    cur = _state(slug)
    db.execute(
        "INSERT INTO skill_state(slug, enabled, sort_order, updated_at) VALUES(?,?,?,?) "
        "ON CONFLICT(slug) DO UPDATE SET enabled=excluded.enabled, sort_order=excluded.sort_order, "
        "updated_at=excluded.updated_at",
        (slug, int(cur["enabled"] if enabled is None else bool(enabled)),
         int(cur["sortOrder"] if sort_order is None else sort_order), db.now()),
    )


def _files(d: Path) -> list[dict]:
    out = []
    for f in sorted(d.rglob("*")):
        if not f.is_file() or f.name == SKILL_FILE:
            continue
        rel = f.relative_to(d)
        if any(p.startswith(".") for p in rel.parts):
            continue
        out.append({"path": rel.as_posix(), "size": f.stat().st_size,
                    "textual": f.suffix.lower() in TEXT_EXT})
    return out


def _revision(text: str, d: Path, files: list[dict]) -> str:
    """The version of a skill folder: SKILL.md, plus its files when it has any
    (so a skill without files keeps the hash its older snapshots carry)."""
    h = hashlib.sha256(text.encode("utf-8"))
    for f in files:
        try:
            sha = hashlib.sha256((d / f["path"]).read_bytes()).hexdigest()
        except OSError:
            sha = "unreadable"
        h.update(f"\0{f['path']}\0{sha}".encode("utf-8"))
    return h.hexdigest()


def _prune_empty(d: Path) -> None:
    """Remove emptied subfolders, deepest first."""
    for sub in sorted((p for p in d.rglob("*") if p.is_dir()), key=lambda p: len(p.parts), reverse=True):
        try:
            sub.rmdir()
        except OSError:
            pass  # not empty


def _replace_files(d: Path, files: dict[str, bytes]) -> None:
    """Make `files` the folder's files; SKILL.md and hidden files stay."""
    for f in _files(d):
        (d / f["path"]).unlink()
    _prune_empty(d)
    for rel, payload in files.items():
        target = d / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(payload)


def _read(slug: str, d: Path) -> dict | None:
    md = d / SKILL_FILE
    if not md.is_file():
        return None
    try:
        text = md.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    meta, body = parse(text)
    st = _state(slug)
    files = _files(d)
    return {
        "id": slug,
        "revision": _revision(text, d, files),
        "slug": slug,
        "name": str(meta.get("name") or slug).strip(),
        "description": str(meta.get("description") or "").strip(),
        "always": _truthy(meta.get("always")),
        "enabled": st["enabled"],
        "sortOrder": st["sortOrder"],
        "body": body.strip(),
        "bodyChars": len(body.strip()),
        "files": files,
        # The newest file, so versions that differ only in files have their own time.
        "updatedAt": max([md.stat().st_mtime] + [(d / f["path"]).stat().st_mtime for f in files]),
        "meta": {k: v for k, v in meta.items() if k not in ("name", "description", "always")},
    }


def list_all(*, with_body: bool = False) -> list[dict]:
    r = root()
    if not r.is_dir():
        return []
    out = []
    for d in sorted(r.iterdir()):
        if not d.is_dir() or d.name.startswith("."):
            continue
        sk = _read(d.name, d)
        if sk is None:
            continue
        if not with_body:
            sk = {**sk, "body": ""}
        out.append(sk)
    out.sort(key=lambda s: (s["sortOrder"], s["name"].lower()))
    return out


def get(slug: str) -> dict | None:
    try:
        d = _dir(slug)
    except SkillError:
        return None
    return _read(slug, d) if d.is_dir() else None


def find(name_or_slug: str) -> dict | None:
    """By slug first, then by name, case-insensitively - the model says names."""
    want = (name_or_slug or "").strip()
    hit = get(slugify(want)) if want else None
    if hit is not None:
        return hit
    low = want.lower()
    for sk in list_all(with_body=True):
        if sk["name"].lower() == low or sk["slug"] == low:
            return sk
    return None


def listing() -> dict:
    items = list_all()
    block = prompt()
    return {
        "skills": items,
        "catalogChars": len(block),
        "catalogLimit": CATALOG_LIMIT + ALWAYS_LIMIT,
        "maxBodyChars": MAX_BODY,
        "maxDescriptionChars": MAX_DESCRIPTION,
        "dir": str(root()),
    }


# --- editing -----------------------------------------------------------------------

@_locked
def save(name: str, description: str, body: str, *, slug: str | None = None,
         always: bool = False, enabled: bool | None = None,
         sort_order: int | None = None, extra_meta: dict | None = None) -> dict:
    label = str(name or "").strip()
    if not label:
        raise SkillError("스킬 이름을 입력해 주세요")
    if len(label) > 80:
        raise SkillError("스킬 이름이 너무 깁니다 (80자까지)")
    desc = " ".join(str(description or "").split())
    if not desc:
        raise SkillError("설명(언제 쓰는 스킬인지)을 입력해 주세요 — 이 한 줄이 에이전트가 스킬을 고르는 근거입니다")
    if len(desc) > MAX_DESCRIPTION:
        raise SkillError(f"설명은 {MAX_DESCRIPTION}자까지입니다 (지금 {len(desc)}자)")
    text = str(body or "").strip()
    if not text:
        raise SkillError("스킬 본문을 입력해 주세요")
    if len(text) > MAX_BODY:
        raise SkillError(f"스킬 본문은 {MAX_BODY}자까지입니다 (지금 {len(text)}자)")

    if slug:
        d = _dir(slug)
        if not d.is_dir():
            raise SkillError("없는 스킬입니다")
        previous = _read(slug, d) or {}
    else:
        if len(list_all()) >= MAX_SKILLS:
            raise SkillError(f"스킬은 {MAX_SKILLS}개까지입니다")
        slug = _unique_slug(label)
        d = _dir(slug)
        previous = {}
        d.mkdir(parents=True, exist_ok=True)

    meta = dict(extra_meta if extra_meta is not None else previous.get("meta") or {})
    meta.update({"name": label, "description": desc, "always": bool(always)})
    if previous:
        _archive(previous)
    (d / SKILL_FILE).write_text(render(meta, text), encoding="utf-8")
    _set_state(slug, enabled=enabled if enabled is not None else previous.get("enabled", True),
               sort_order=sort_order)
    log.info("skill saved slug=%s name=%s always=%s chars=%s", slug, label, bool(always), len(text))
    return get(slug) or {}


def _archive(skill: dict) -> None:
    """Snapshot a skill as it is on disk now: SKILL.md's parts in
    `<revision>.json`, its files by content under `blobs/`."""
    directory = config.DATA_DIR / "skill-history" / skill["id"]
    blobs = directory / "blobs"
    blobs.mkdir(parents=True, exist_ok=True)
    target = directory / (skill["revision"] + ".json")
    if target.exists() and "fileBlobs" in json.loads(target.read_text(encoding="utf-8")):
        return
    d = _dir(skill["id"])
    file_blobs: dict[str, str] = {}
    for f in _files(d):
        payload = (d / f["path"]).read_bytes()
        sha = hashlib.sha256(payload).hexdigest()
        if not (blobs / sha).exists():
            # Renamed into place: a blob that has its name is complete.
            part = blobs / (sha + ".part")
            part.write_bytes(payload)
            part.replace(blobs / sha)
        file_blobs[f["path"]] = sha
    target.write_text(json.dumps({**skill, "fileBlobs": file_blobs}, ensure_ascii=False, indent=2),
                      encoding="utf-8")


def _snapshot_files(slug: str, file_blobs: dict[str, str]) -> dict[str, bytes]:
    """A snapshot's files, all read and checked before a restore writes any."""
    base = _dir(slug).resolve()
    blobs = config.DATA_DIR / "skill-history" / slug / "blobs"
    out: dict[str, bytes] = {}
    for rel, sha in file_blobs.items():
        if not re.fullmatch(r"[0-9a-f]{64}", str(sha)) or not (base / rel).resolve().is_relative_to(base):
            raise SkillError(f"변경 기록의 첨부 파일 정보가 잘못되었습니다: {rel}")
        try:
            payload = (blobs / sha).read_bytes()
        except OSError as e:
            raise SkillError(f"변경 기록의 첨부 파일을 읽지 못해 되돌리지 않았습니다: {rel}") from e
        if hashlib.sha256(payload).hexdigest() != sha:
            raise SkillError(f"변경 기록의 첨부 파일이 손상되어 되돌리지 않았습니다: {rel}")
        out[rel] = payload
    return out


def revisions(slug: str) -> list[dict]:
    _dir(slug)  # validate before resolving history
    directory = config.DATA_DIR / "skill-history" / slug
    if not directory.is_dir():
        return []
    return sorted([json.loads(p.read_text(encoding="utf-8")) for p in directory.glob("*.json")],
                  key=lambda s: s.get("updatedAt", 0), reverse=True)


def restore(slug: str, revision: str) -> dict:
    with _EDIT_LOCK:
        current = get(slug)
        if not current:
            raise SkillError("없는 스킬입니다")
        old = next((s for s in revisions(slug) if s["revision"] == revision), None)
        if not old:
            raise SkillError("없는 변경 기록입니다")
        # Snapshots from before files were archived restore SKILL.md only.
        files = _snapshot_files(slug, old["fileBlobs"]) if "fileBlobs" in old else None
        restored = save(old["name"], old["description"], old["body"], slug=slug,
                        always=current["always"], extra_meta=old.get("meta"))
        if files is None:
            return restored
        _replace_files(_dir(slug), files)
        _set_state(slug)
        return get(slug) or {}


def improve(name: str, description: str, body: str, evidence: str, *,
            slug: str = "", revision: str = "", session_id: str = "", project: str = "") -> dict:
    """Record a verified lesson without changing user enable/always choices."""
    if not evidence.strip() or len(evidence) > 4000:
        raise SkillError("검증한 결과나 사용자 수정 근거를 1~4000자로 기록해 주세요")
    with _EDIT_LOCK:
        previous = get(slug) if slug else next((s for s in list_all(with_body=True)
                                               if s["name"] == name.strip()), None)
        if slug and not previous:
            raise SkillError("없는 스킬입니다")
        if previous and revision != previous["revision"]:
            raise SkillError("스킬을 다시 읽고 현재 revision으로 개선해 주세요 (동시 수정 보호)")
        meta = dict(previous.get("meta") or {}) if previous else {}
        meta.update({"learned_evidence": " ".join(evidence.split()),
                     "learned_session": session_id, "learned_project": project})
        result = save(name, description, body, slug=previous["id"] if previous else None,
                      always=bool(previous and previous["always"]), extra_meta=meta)
        _archive(result)
        return result


def _unique_slug(label: str) -> str:
    base = slugify(label)
    slug = base
    n = 2
    while (root() / slug).exists():
        slug = f"{base}-{n}"
        n += 1
    return slug


def set_enabled(slug: str, enabled: bool) -> dict:
    if get(slug) is None:
        raise SkillError("없는 스킬입니다")
    _set_state(slug, enabled=enabled)
    return get(slug) or {}


def delete(slug: str) -> dict:
    d = _dir(slug)
    if get(slug) is None:
        raise SkillError("없는 스킬입니다")
    shutil.rmtree(d, ignore_errors=True)
    db.execute("DELETE FROM skill_state WHERE slug = ?", (slug,))
    log.info("skill deleted slug=%s", slug)
    return {"deleted": slug}


@_locked
def put_file(slug: str, rel: str, data: bytes) -> dict:
    """Write one file into a skill folder (a script, a reference, an asset)."""
    d = _dir(slug)
    if get(slug) is None:
        raise SkillError("없는 스킬입니다")
    if len(data) > MAX_FILE:
        raise SkillError(f"파일 하나는 {MAX_FILE // 1_000_000}MB 까지입니다")
    target = d / _safe_rel(rel)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    _set_state(slug)  # bumps updated_at so the agent rebuilds
    return {"slug": slug, "path": target.relative_to(d).as_posix(), "size": len(data)}


def read_file(slug: str, rel: str, limit: int = 60_000) -> dict:
    d = _dir(slug)
    target = d / _safe_rel(rel)
    if not target.is_file():
        raise SkillError(f"파일이 없습니다: {rel}")
    if target.suffix.lower() not in TEXT_EXT:
        return {"path": rel, "textual": False, "content": "", "size": target.stat().st_size}
    text = target.read_text(encoding="utf-8", errors="replace")
    return {"path": rel, "textual": True, "content": text[:limit],
            "truncated": len(text) > limit, "size": target.stat().st_size}


@_locked
def delete_file(slug: str, rel: str) -> dict:
    d = _dir(slug)
    target = d / _safe_rel(rel)
    if not target.is_file():
        raise SkillError(f"파일이 없습니다: {rel}")
    target.unlink()
    _prune_empty(d)  # an emptied subfolder is noise in the listing
    _set_state(slug)
    return {"slug": slug, "deleted": rel}


# --- importing -------------------------------------------------------------------------

def import_file(filename: str, text: str) -> dict:
    """A single file becomes a skill of its own.

    The old shape - upload one .md or one .py and get a skill - still works,
    because that is how most skills start. A .py becomes `scripts/<name>` with
    a SKILL.md that says to run it; a long .md becomes `references/<name>`
    with a SKILL.md that says to read it; a short .md *is* the SKILL.md body.
    """
    base = Path((filename or "").replace("\\", "/")).name.strip() or "skill.md"
    stem = Path(base).stem or "skill"
    ext = Path(base).suffix.lower()
    if ext == ".zip":
        raise SkillError("zip 은 import_zip 으로")
    label = stem.replace("_", " ").replace("-", " ").strip()[:80] or "스킬"
    if ext == ".py":
        desc = _docline(text) or f"{base} 스크립트를 실행해야 할 때"
        body = (f"이 스킬의 스크립트는 `scripts/{base}` 에 있다.\n"
                f"run_python 에서 `exec(open('skills/{{slug}}/scripts/{base}', encoding='utf-8').read())` "
                f"로 실행하거나, 먼저 read_file 로 읽어 무엇을 하는지 확인해라.")
        sk = save(label, desc, body)
        put_file(sk["slug"], f"scripts/{base}", text.encode("utf-8"))
        return _fix_slug_placeholder(sk["slug"])
    meta, md_body = parse(text)
    if meta.get("name") and meta.get("description"):
        # Already a SKILL.md - take it as written.
        return save(str(meta["name"]), str(meta["description"]), md_body,
                    always=_truthy(meta.get("always")),
                    extra_meta={k: v for k, v in meta.items() if k not in ("name", "description", "always")})
    if len(text) > 3000:
        desc = _leadin(text) or f"{base} 자료가 필요할 때"
        fname = base if ext == ".md" else stem + ".md"
        body = (f"이 스킬의 자료는 `references/{fname}` 에 있다. "
                f"필요한 부분을 read_file 로 읽어라. 통째로 외우려 하지 마라.")
        sk = save(label, desc, body)
        put_file(sk["slug"], f"references/{fname}", text.encode("utf-8"))
        return _fix_slug_placeholder(sk["slug"])
    desc = _leadin(text) or f"{label} 작업을 할 때"
    return save(label, desc, text)


def _fix_slug_placeholder(slug: str) -> dict:
    sk = get(slug) or {}
    if "{slug}" in sk.get("body", ""):
        save(sk["name"], sk["description"], sk["body"].replace("{slug}", slug),
             slug=slug, always=sk["always"], extra_meta=sk.get("meta"))
    return get(slug) or {}


def _zip_read(zf: zipfile.ZipFile, info: zipfile.ZipInfo) -> bytes:
    if info.file_size > MAX_FILE:
        raise SkillError(f"{info.filename}: 파일 하나는 {MAX_FILE // 1_000_000}MB 까지입니다")
    try:
        return zf.read(info)
    except (zipfile.BadZipFile, zlib.error, EOFError, RuntimeError, NotImplementedError) as e:
        # Damaged, encrypted, or packed with a method we cannot read.
        raise SkillError(f"zip 안의 {info.filename} 을 읽지 못했습니다: {e}") from e


def _zip_files(zf: zipfile.ZipFile, infos: list[zipfile.ZipInfo], top: str, *, strict: bool) -> dict[str, bytes]:
    """The files a skill zip carries, by their path in the skill folder. Read in
    full before anything is written. A file that cannot be taken refuses the
    zip when `strict` (an update must not lose files), else it is left out."""
    out: dict[str, bytes] = {}
    taken: set[str] = set()    # casefolded: Windows folders ignore case
    folders: set[str] = set()
    total = 0
    for info in infos:
        try:
            rel = _safe_rel(info.filename[len(top):])
            key = rel.as_posix().casefold()
            parents = {p.as_posix().casefold() for p in rel.parents} - {"."}
            if key in taken or key in folders or parents & taken:
                raise SkillError(f"zip 안의 파일 경로가 서로 겹칩니다: {info.filename}")
            if total + info.file_size > MAX_FILE * 5:
                raise SkillError("zip 내용이 너무 큽니다")
            payload = _zip_read(zf, info)
        except SkillError as e:
            if strict:
                raise
            log.warn("skill zip: skipped %s (%s)", info.filename, e)
            continue
        total += len(payload)
        taken.add(key)
        folders |= parents
        out[rel.as_posix()] = payload
    return out


@_locked
def import_zip(filename: str, data: bytes, *, overwrite: bool = False) -> dict:
    """A zipped skill folder: SKILL.md at the root, or inside one top folder.

    A skill already installed under that name is a SkillConflictError, or with
    `overwrite` is updated in place: same folder, same enabled/order, the old
    version archived, and its files replaced by the zip's.
    """
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise SkillError("zip 파일이 아닙니다")

    def noise(name: str) -> bool:
        return any(p == "__MACOSX" or (p.startswith(".") and p not in (".", ".."))
                   for p in re.split(r"[\\/]+", name))

    infos = [i for i in zf.infolist() if not i.is_dir() and not noise(i.filename)]
    md = [i for i in infos if Path(i.filename).name.upper() == SKILL_FILE.upper()]
    if not md:
        raise SkillError("zip 안에 SKILL.md 가 없습니다. 각 스킬 폴더(SKILL.md가 최상위 또는 한 단계 폴더 안)를 "
                         "하나씩 압축해 올려 주세요.")
    if len(md) > 1:
        raise SkillError(f"zip 하나에 스킬이 여러 개({len(md)}개) 들어 있습니다. 상위 폴더 전체 대신 각 스킬 폴더를 "
                         "하나씩 압축해 올려 주세요 (파일 선택 창에서 여러 zip을 한 번에 고를 수 있습니다).")
    top = md[0].filename[: -len(SKILL_FILE)]
    if top.count("/") > 1:
        raise SkillError("SKILL.md 는 zip 의 최상위나 한 단계 폴더 안에 있어야 합니다. 여러 스킬이 들어 있는 "
                         "상위 폴더 대신 각 스킬 폴더를 하나씩 압축해 올려 주세요.")
    meta, body = parse(_zip_read(zf, md[0]).decode("utf-8", errors="replace"))
    label = str(meta.get("name") or Path(filename).stem or "스킬").strip()
    desc = str(meta.get("description") or "") or _leadin(body) or f"{label} 작업을 할 때"
    existing = find(label)
    if existing and not overwrite:
        raise SkillConflictError(f"이미 “{existing['name']}” 스킬이 있습니다. 덮어써서 새 버전으로 업데이트할까요?",
                                 conflict={"id": existing["id"], "name": existing["name"]})
    files = _zip_files(zf, [i for i in infos if i is not md[0] and i.filename.startswith(top)], top,
                       strict=existing is not None)
    always = _truthy(meta["always"]) if "always" in meta else bool(existing and existing.get("always", False))
    if existing:
        _archive(existing)
    sk = save(label, desc, body or "(본문 없음)", slug=existing["slug"] if existing else None, always=always,
              enabled=existing["enabled"] if existing else None,
              sort_order=existing["sortOrder"] if existing else None,
              extra_meta={k: v for k, v in meta.items() if k not in ("name", "description", "always")})
    _replace_files(_dir(sk["slug"]), files)
    _set_state(sk["slug"])
    return get(sk["slug"]) or {}


# --- what the agent sees ---------------------------------------------------------------

def enabled_skills() -> list[dict]:
    return [s for s in list_all(with_body=True) if s["enabled"]]


def enabled_dirs() -> list[tuple[str, Path]]:
    """(slug, folder) for the runner to copy into the workspace."""
    return [(s["slug"], root() / s["slug"]) for s in enabled_skills()]


def catalog_lines(items: list[dict] | None = None) -> list[str]:
    items = enabled_skills() if items is None else items
    out = []
    for s in items:
        tag = " (항상 적용됨)" if s["always"] else ""
        out.append(f"- **{s['name']}**{tag} — {s['description'] or '(설명 없음)'}")
    return out


def prompt() -> str:
    """The block appended to the instructions: the catalog, then always-on bodies."""
    items = enabled_skills()
    if not items:
        return ""
    head = (
        "\n\n## 스킬\n"
        "아래는 사용자가 등록한 작업 절차다. **해당하는 작업이면 시작하기 전에 `load_skill(이름)` 으로 "
        "본문을 불러 그대로 따른다.** 본문을 읽기 전에 절차를 지어내지 마라. 설명이 맞지 않는 작업에는 "
        "부르지 마라. 스킬 폴더의 파일은 워크스페이스의 `skills/<id>/…` 에 있다 — 자료는 read_file, "
        "스크립트는 run_python 으로 쓴다.\n\n"
    )
    lines = catalog_lines(items)
    block = head + "\n".join(lines)
    if len(block) > CATALOG_LIMIT:
        # Keep whole lines; say what was cut. A silently missing skill looks
        # exactly like an agent that ignored it.
        kept: list[str] = []
        used = len(head)
        for ln in lines:
            if used + len(ln) + 1 > CATALOG_LIMIT:
                break
            kept.append(ln)
            used += len(ln) + 1
        dropped = len(lines) - len(kept)
        log.warn("skill catalog over %s chars: %s skipped", CATALOG_LIMIT, dropped)
        block = head + "\n".join(kept) + f"\n(스킬 {dropped}개가 길이 제한으로 목록에서 빠졌습니다. 설정에서 설명을 줄여 주세요.)"

    always = [s for s in items if s["always"] and s["body"]]
    if always:
        used = 0
        parts = []
        for s in always:
            piece = f"\n\n### 항상 적용: {s['name']}\n{s['body']}"
            if used + len(piece) > ALWAYS_LIMIT:
                log.warn("always-on skills over %s chars: %s skipped", ALWAYS_LIMIT, s["name"])
                parts.append(f"\n\n(스킬 “{s['name']}” 의 본문이 길이 제한으로 빠졌습니다 — load_skill 로 불러라.)")
                continue
            parts.append(piece)
            used += len(piece)
        block += "".join(parts)
    return block


def load(name_or_slug: str) -> str:
    """What `load_skill` returns: the body, and the files it can reach."""
    sk = find(name_or_slug)
    if sk is None:
        names = ", ".join(s["name"] for s in enabled_skills()) or "(없음)"
        return f"그런 스킬이 없습니다: {name_or_slug!r}. 있는 스킬: {names}"
    if not sk["enabled"]:
        return (f"스킬 “{sk['name']}” 은 사용자가 꺼 두었습니다 — 부르지 말고, 그 스킬 없이 진행하세요. "
                "(꺼진 스킬은 카탈로그에도 없습니다; 다시 시도하지 마세요.)")
    lines = [f"# 스킬: {sk['name']}", f"id={sk['id']} revision={sk['revision']}",
             f"_{sk['description']}_", "", sk["body"] or "(본문 없음)"]
    if sk["files"]:
        lines.append("")
        lines.append(f"## 이 스킬의 파일 (워크스페이스 `skills/{sk['slug']}/` 아래)")
        for f in sk["files"]:
            lines.append(f"- `skills/{sk['slug']}/{f['path']}` ({f['size']}B)"
                         + ("" if f["textual"] else " · 텍스트 아님"))
        lines.append("자료는 read_file 로 읽고, 스크립트는 run_python 안에서 "
                     f"`exec(open('skills/{sk['slug']}/scripts/<이름>.py', encoding='utf-8').read())` 로 실행한다.")
    return "\n".join(lines)[:MAX_BODY + 4000]


def fingerprint() -> str:
    """Changes whenever the prompt block or an enabled folder changed, so the
    agent is rebuilt and the workspace copy refreshed."""
    r = root()
    stamp: list[str] = []
    if r.is_dir():
        for d in sorted(r.iterdir()):
            md = d / SKILL_FILE
            if md.is_file():
                st = _state(d.name)
                stamp.append(f"{d.name}:{int(st['enabled'])}:{md.stat().st_mtime_ns}:{st['updatedAt'] or 0}")
    return "|".join(stamp) or "none"


# --- descriptions from files (for single-file imports) -------------------------------------

def _leadin(text: str) -> str:
    """A document's opening lines, as its "when to open this"."""
    out: list[str] = []
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line:
            if out:
                break
            continue
        if line.startswith(("#", "-", "|", "---", "```")):
            if out:
                break
            continue
        out.append(line)
        if len(" ".join(out)) > 200:
            break
    return " ".join(out)[:MAX_DESCRIPTION]


def _docline(source: str) -> str:
    """A script's first docstring or comment line, as its description."""
    for raw in (source or "").splitlines()[:12]:
        line = raw.strip()
        if not line or line.startswith(("import ", "from ", "#!")):
            continue
        for delim in ('"""', "'''"):
            if line.startswith(delim):
                rest = line[len(delim):]
                end = rest.find(delim)
                return (rest if end < 0 else rest[:end]).strip()[:200]
        if line.startswith("#"):
            return line.lstrip("#").strip()[:200]
        return ""
    return ""


# --- seeds and migration ---------------------------------------------------------------

MANIFEST_FILE = "manifest.json"
_SEED_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(md|py)$")


def validate_manifest(data: Any) -> list[dict]:
    """The bundled skill list, checked: the same rules hold for this server's
    seeds/manifest.json and for one fetched from a release tag (skillbundle),
    so a malformed or hostile manifest is refused before any file is named."""
    if not isinstance(data, dict) or data.get("format") != 1 or not isinstance(data.get("skills"), list):
        raise SkillError("스킬 목록(manifest.json) 형식이 아닙니다")
    out: list[dict] = []
    seen: set[str] = set()
    for e in data["skills"]:
        if not isinstance(e, dict):
            raise SkillError("스킬 목록 항목이 객체가 아닙니다")
        name = str(e.get("name") or "").strip()
        desc = str(e.get("description") or "").strip()
        if not name or not desc or len(name) > 80 or len(desc) > MAX_DESCRIPTION:
            raise SkillError(f"스킬 목록 항목의 이름/설명이 잘못되었습니다: {name!r}")
        if name.lower() in seen:
            raise SkillError(f"스킬 목록에 같은 이름이 두 번 있습니다: {name}")
        seen.add(name.lower())
        has_body, has_file = isinstance(e.get("body"), str), isinstance(e.get("file"), str)
        if has_body == has_file:
            raise SkillError(f"스킬 목록 항목에는 body 와 file 중 하나만 있어야 합니다: {name}")
        files = ([e["file"]] if has_file else []) + list(e.get("scripts") or [])
        for f in files:
            if not isinstance(f, str) or not _SEED_NAME.fullmatch(f):
                raise SkillError(f"스킬 목록의 파일 이름을 쓸 수 없습니다: {f!r}")
        if has_body and (e.get("scripts") or e.get("method")):
            raise SkillError(f"본문형 스킬에는 scripts/method 를 쓸 수 없습니다: {name}")
        history = e.get("history") or {}
        if not isinstance(history, dict) or any(
                f not in files or not isinstance(hs, list)
                or not all(isinstance(h, str) and re.fullmatch(r"[0-9a-f]{16}", h) for h in hs)
                for f, hs in history.items()):
            raise SkillError(f"스킬 목록의 history 형식이 잘못되었습니다: {name}")
        out.append({"name": name, "description": desc,
                    **({"body": e["body"]} if has_body else {"file": e["file"]}),
                    "enabled": e.get("enabled", True) is not False,
                    "method": bool(e.get("method")),
                    "scripts": [str(s) for s in e.get("scripts") or []],
                    # short sha256 of every committed version of each file (tools/skill_history.py)
                    "history": {f: list(hs) for f, hs in history.items()}})
    return out


def load_manifest(seed_dir: Path | None = None) -> list[dict]:
    path = (seed_dir or SEED_DIR) / MANIFEST_FILE
    return validate_manifest(json.loads(path.read_text(encoding="utf-8")))


# The bundled skills live in seeds/manifest.json (§1-134), so a release tag can
# be read for them by the skill update. These names are views of it.
MANIFEST = load_manifest()
SEEDS: list[tuple[str, str, str]] = [(e["name"], e["description"], e["body"])
                                     for e in MANIFEST if "body" in e]

# Seeds that were shipped once and are retired: removed from installs that
# still carry them untouched (the user asked; the agent does the job as well
# without a procedure card).
RETIRED_SEEDS = ("말투 통일", "NSFW 에셋 생성 함정")
# Bumped when RETIRED_SEEDS grows, so an existing install sweeps the new
# entry once (defaults_once ran on 0.7.2 installs and never again).
RETIRE_KEY = "skills_retire_v2"


def retire_once() -> None:
    """Remove retired seeds an existing install still carries (§1-39: the
    NSFW pitfalls card confused more than it helped, and studio_generate no
    longer asks for it - a disabled skill the prompt still named was a
    load_skill failure every time)."""
    if db.has_migration(RETIRE_KEY):
        return
    gone = 0
    for s in list_all():
        if s["name"].strip() in RETIRED_SEEDS:
            try:
                delete(s["slug"])
                gone += 1
            except Exception as e:  # noqa: BLE001
                log.warn("retire %s: %s", s["slug"], e)
    db.mark_migration(RETIRE_KEY)
    if gone:
        log.info("skills: retired %s seed(s)", gone)

# filename -> (display name, description, starts enabled), from the manifest.
SEED_FILES: dict[str, tuple[str, str, bool]] = {
    e["file"]: (e["name"], e["description"], e["enabled"]) for e in MANIFEST if "file" in e}

# Scripts a methodology skill carries next to its reference (scripts/<name>).
SEED_SCRIPTS: dict[str, tuple[str, ...]] = {
    e["file"]: tuple(e["scripts"]) for e in MANIFEST if "file" in e and e["scripts"]}

# The bot-making methodology references (§1-69): rewritten in English from the
# reference-bot study. Their skill names stay Korean; descriptions, bodies and
# references are English, and refresh_method_skills_once replaces them on
# existing installs.
METHOD_FILES = tuple(e["file"] for e in MANIFEST if "file" in e and e["method"])

def seed_once() -> None:
    """Install the starter skills once, as folders. Idempotent by name too."""
    if db.has_migration(SEED_KEY):
        return
    have = {s["name"].strip().lower() for s in list_all()}
    made = 0
    for name, desc, body in SEEDS:
        if name.strip().lower() in have:
            continue
        try:
            save(name, desc, body, sort_order=made)
            made += 1
        except SkillError as e:  # noqa: PERF203
            log.warn("could not seed skill %s: %s", name, e)
    for filename, (label, desc, enabled) in SEED_FILES.items():
        if label.strip().lower() in have:
            continue
        path = SEED_DIR / filename
        try:
            data = path.read_bytes()
        except OSError as e:
            log.warn("seed file missing: %s (%s)", filename, e)
            continue
        try:
            _seed_file_skill(label, desc, filename, data, enabled, made)
            made += 1
        except SkillError as e:  # noqa: PERF203
            log.warn("could not seed %s: %s", filename, e)
    db.mark_migration(SEED_KEY)
    log.info("seeded %s starter skills", made)


DEFAULTS_KEY = "skills_defaults_v1"


def defaults_once() -> None:
    """One-time alignment of an existing install with the 0.7.2 defaults:
    every skill switched on, and retired seeds removed. Runs after seeding
    so a fresh install gets the same end state by construction."""
    if db.has_migration(DEFAULTS_KEY):
        return
    on = 0
    gone = 0
    for s in list_all():
        if s["name"].strip() in RETIRED_SEEDS:
            try:
                delete(s["slug"])
                gone += 1
            except SkillError:
                pass
            continue
        if not s["enabled"]:
            _set_state(s["slug"], enabled=True)
            on += 1
    db.mark_migration(DEFAULTS_KEY)
    log.info("skill defaults: enabled %s, retired %s", on, gone)


# Rotating the key re-copies the seed into existing installs on next boot -
# _v2 added the batch-spec section (inline scenes, name addressing, adhoc dir).
STUDIO_OPS_KEY = "skills_studio_ops_charref_v4"

LORE_SCOPE_KEY = "skills_lore_scope_v1"
LORE_SCOPE_NOTE = """<!-- risuhina-lore-scope-v1 -->
The bot lorebook is scope="global" (the botlore tab): stored in this bot's card and reused across chats.
The chat lorebook is scope="local" (the lore tab): it applies only to one chat's progress.
"global" does not mean shared by every bot, and permanent storage is separate from the alwaysActive trigger.
The scope the user names wins. When none is named, a bot edit targets the bot lorebook and a chat edit
targets the current chat lorebook. Never turn a request to write the bot lorebook into a move to the chat
lorebook screen. General wording about "the chat lorebook" below does not limit the schema both share.
"""


def refresh_lore_scope_once() -> None:
    """Add scope guidance to installed skills, preserving custom text and state."""
    if db.has_migration(LORE_SCOPE_KEY):
        return
    for skill in list_all():
        if skill["name"].strip() not in ("RisuAI 로어북 구조", "RisuAI 로어북 작성 규칙"):
            continue
        current = get(skill["slug"])
        if not current or "<!-- risuhina-lore-scope-v1 -->" in current["body"]:
            continue
        description = current["description"].replace("챗 로어북 항목을", "봇·챗 로어북 항목을")
        save(current["name"], description, LORE_SCOPE_NOTE + "\n" + current["body"],
             slug=current["slug"], always=current.get("always", False))
    db.mark_migration(LORE_SCOPE_KEY)


LORE_AUTHORING_KEY = "skills_lore_authoring_v1"
LORE_AUTHORING_MARKER = "<!-- risuhina-lore-authoring-v1 -->"
LORE_AUTHORING_NOTES = {
    "RisuAI 로어북 작성 규칙": ("risuai-lorebook-style.md", """Follow this current guidance when writing or editing lorebook entries; it wins over older material below.
- Write content headings as ###, ####, or []. ## belongs to the outer prompt, so lorebooks use H3 and below.
- Entries are placed top to bottom from the lowest priority, and a short budget cuts the lowest priority first.
  Losing part of a block to the length budget is acceptable when unavoidable.
- Split a roster entry that maps the whole cast (e.g. an NPC list) from detail entries injected on activation.
- Keep entries pinned with @@position, @@depth, @@end, etc. at their positions, apart from the general order.
  Not every @@ decorator sets a position.
- Review that related meanings (characters, world events, world setting, personalities) sit in nearby
  priority bands, that ###/####/[] headings nest correctly, and whether the overall order needs fixing.
- For the overall layout of a multi-character bot, see the skill 'RisuAI 시뮬봇 구조와 제작'.
"""),
    "RisuAI 로어북 구조": ("risuai-lorebook.md", """Current placement guidance: ordinary entries are placed top to bottom from the lowest priority.
A short budget cuts the lowest priority first; losing part of a block is acceptable when unavoidable.
Entries positioned with @@position, @@depth, @@end, etc. go to that position.
Where older material below says a higher insertorder is placed first, this guidance wins.
"""),
    "RisuAI CBS 문법": ("risuai-cbs.md", """In CBS conditions ::=:: does not work; never write {{#when::A::=::B}}.
For string equality use {{#when::A::is::B}} or {{#when::{{equal::A::B}}}}.
"""),
}


def refresh_lore_authoring_once() -> None:
    """Update older skill guidance without replacing user-edited references/state."""
    if db.has_migration(LORE_AUTHORING_KEY):
        return
    for skill in list_all():
        note = LORE_AUTHORING_NOTES.get(skill["name"].strip())
        if note is None:
            continue
        current = get(skill["slug"])
        if not current or LORE_AUTHORING_MARKER in current["body"]:
            continue
        filename, guidance = note
        reference = _dir(skill["slug"]) / "references" / filename
        if reference.is_file() and reference.read_bytes() == (SEED_DIR / filename).read_bytes():
            continue  # Fresh/current references already contain this guidance.
        save(current["name"], current["description"],
             LORE_AUTHORING_MARKER + "\n" + guidance + "\n" + current["body"],
             slug=current["slug"], always=current.get("always", False))
    db.mark_migration(LORE_AUTHORING_KEY)


PRESET_SCOPE_KEY = "skills_preset_scope_v1"
PRESET_SCOPE_MARKER = "<!-- risuhina-preset-scope-v1 -->"
PRESET_SCOPE_NOTE = (
    "<!-- risuhina-preset-scope-v1 -->\n"
    "In RisuAI the prompt preset, supplied by a separate preset author, sets the lorebook insertion order, "
    "the narrative point of view, and whether the model may write the user's part. Bot cards and lorebooks "
    "hold the world, characters, events, state, and the bot's own systems; those narration options follow "
    "the preset. Treat the preset's controls as production knowledge only and do not restate them as rules "
    "in the card or lorebook.\n"
)
PRESET_SCOPE_FILES = {
    "RisuAI 시뮬봇 구조와 제작": "risuai-simbot.md",
    "RisuAI 로어북 작성 규칙": "risuai-lorebook-style.md",
    "RisuAI 로어북 구조": "risuai-lorebook.md",
}


def refresh_preset_scope_once() -> None:
    """Add preset ownership guidance; preserve custom material and enable/order choices."""
    if db.has_migration(PRESET_SCOPE_KEY):
        return
    old = '모든 인물을 매 장면에 등장시킬 필요는 없으며 유저의 선택을 대신 확정하지 않는다.'
    replacement = '모든 인물을 매 장면에 등장시킬 필요는 없다.'
    for skill in list_all():
        filename = PRESET_SCOPE_FILES.get(skill['name'].strip())
        if not filename:
            continue
        current = get(skill['slug'])
        if not current:
            continue
        body = current['body'].replace(old, replacement)
        if PRESET_SCOPE_MARKER not in body:
            body = PRESET_SCOPE_NOTE + "\n" + body
        if body != current['body']:
            save(current['name'], current['description'], body, slug=current['slug'],
                 always=current.get('always', False))
        ref = _dir(current['slug']) / 'references' / filename
        if ref.is_file():
            content = ref.read_text(encoding='utf-8')
            updated = content.replace(old, replacement)
            if PRESET_SCOPE_MARKER not in updated:
                updated = PRESET_SCOPE_NOTE + "\n" + updated
            if content != updated:
                put_file(current['slug'], 'references/' + filename, updated.encode('utf-8'))
    db.mark_migration(PRESET_SCOPE_KEY)


def refresh_studio_ops_once() -> None:
    """The seeded studio skill's reference drifts as the studio grows (the
    space move in 0.11.0, then the batch-spec rules). Replace that one
    reference file with the current seed, once per key rotation."""
    if db.has_migration(STUDIO_OPS_KEY):
        return
    db.mark_migration(STUDIO_OPS_KEY)
    target = next((s for s in list_all()
                   if s["name"].strip() == "에셋 스튜디오 이미지 가공"), None)
    if not target:
        return
    try:
        data = (SEED_DIR / "studio-image-ops.md").read_bytes()
        put_file(target["slug"], "references/studio-image-ops.md", data)
        log.info("studio image-ops reference refreshed for the space")
    except (OSError, SkillError) as e:
        log.warn("could not refresh the studio image-ops reference: %s", e)


# User-authorized refresh: overwrite installed methodology guidance after the host-source audit.
METHOD_KEY = "skills_method_source_audit_v2"


def _method_body(slug: str, filename: str, scripts: tuple[str, ...] | None = None) -> str:
    """The English SKILL.md body of a methodology reference: a pointer, with
    the preset note in front where the preset migration puts it."""
    body = (f"This skill's material is in `references/{filename}`. Read the sections you need with "
            f"read_file from `skills/{slug}/references/{filename}` (the table of contents is at the top; "
            f"a long file ends with the offset to continue from). Do not try to memorize it whole.")
    for script in (SEED_SCRIPTS.get(filename, ()) if scripts is None else scripts):
        body += (f" Its script is `skills/{slug}/scripts/{script}`: in run_python, "
                 f"`exec(open('skills/{slug}/scripts/{script}', encoding='utf-8').read())`, "
                 f"then call the functions the reference names.")
    if filename in PRESET_SCOPE_FILES.values():
        body = PRESET_SCOPE_NOTE + "\n" + body
    return body


def refresh_method_skills_once() -> None:
    """§1-69: the methodology references were rewritten in English from the
    reference-bot study. Replace reference, body and description on existing
    installs unconditionally (the user's call); keep enabled and order."""
    if db.has_migration(METHOD_KEY):
        return
    for filename in METHOD_FILES:
        label, desc, _enabled = SEED_FILES[filename]
        target = find(label)
        if not target:
            continue  # seed_once installs it
        try:
            put_file(target["slug"], f"references/{filename}", (SEED_DIR / filename).read_bytes())
            for script in SEED_SCRIPTS.get(filename, ()):
                put_file(target["slug"], f"scripts/{script}", (SEED_DIR / script).read_bytes())
            save(target["name"], desc, _method_body(target["slug"], filename),
                 slug=target["slug"], always=target.get("always", False))
        except (OSError, SkillError) as e:
            log.warn("could not refresh %s: %s", filename, e)
    db.mark_migration(METHOD_KEY)


def file_skill_body(slug: str, filename: str, method: bool, scripts: tuple[str, ...] = ()) -> str:
    """The SKILL.md body a bundled file skill gets: a pointer to its file."""
    if method:
        return _method_body(slug, filename, tuple(scripts))
    script = filename.endswith(".py")
    sub = "scripts" if script else "references"
    body = (f"이 스킬의 {'스크립트' if script else '자료'}는 `{sub}/{filename}` 에 있다. "
            + (f"run_python 안에서 `exec(open('skills/{slug}/scripts/{filename}', encoding='utf-8').read())` 로 실행한다. "
               "먼저 read_file 로 읽어 인자와 동작을 확인해라."
               if script else
               f"필요한 절을 read_file 로 `skills/{slug}/{sub}/{filename}` 에서 읽어라. 통째로 외우려 하지 마라."))
    for s in scripts:
        body += (f" 함께 쓰는 스크립트는 `skills/{slug}/scripts/{s}` 다: run_python 안에서 "
                 f"`exec(open('skills/{slug}/scripts/{s}', encoding='utf-8').read())` 로 불러 자료가 말하는 함수를 쓴다.")
    return body


def file_skill_paths(filename: str, scripts: tuple[str, ...] = ()) -> list[str]:
    """Where a bundled file skill's files land inside its folder."""
    sub = "scripts" if filename.endswith(".py") else "references"
    return [f"{sub}/{filename}"] + [f"scripts/{s}" for s in scripts]


def _seed_file_skill(label: str, desc: str, filename: str, data: bytes, enabled: bool, order: int,
                     target: dict | None = None, *, method: bool | None = None,
                     scripts: dict[str, bytes] | None = None) -> dict:
    """Install or replace one bundled file skill. `method`/`scripts` default
    to this server's seeds; the skill update passes a release's instead."""
    if method is None:
        method = filename in METHOD_FILES
    if scripts is None:
        scripts = {s: (SEED_DIR / s).read_bytes() for s in SEED_SCRIPTS.get(filename, ())}
    slug = target["slug"] if target else _unique_slug(label)
    always = target.get("always", False) if target else False
    body = file_skill_body(slug, filename, method, tuple(scripts))
    sk = save(label, desc, body, slug=slug if target else None, always=always,
              enabled=enabled, sort_order=order)
    paths = file_skill_paths(filename, tuple(scripts))
    put_file(sk["slug"], paths[0], data)
    for name, payload in scripts.items():
        put_file(sk["slug"], f"scripts/{name}", payload)
    return get(sk["slug"]) or {}


def stamp_meta(slug: str, updates: dict[str, str]) -> None:
    """Rewrite front-matter keys only (no revision archived: the body and the
    user's choices are untouched) - provenance such as the bundle version."""
    with _EDIT_LOCK:
        md = _dir(slug) / SKILL_FILE
        meta, body = parse(md.read_text(encoding="utf-8", errors="replace"))
        meta.update(updates)
        md.write_text(render(meta, body), encoding="utf-8")


@_locked
def sync_bundled() -> dict:
    """Explicitly replace bundled guidance with this server's version, every call.

    User-created skills and enable/order choices survive. This does not fetch
    or update server code and does not depend on one-time migration markers.
    The same path as the selective skill update (skillbundle), for every entry.
    """
    from . import skillbundle
    bundle = skillbundle.server_bundle()  # reads every file before any write
    return skillbundle.apply(bundle, [e["name"] for e in bundle["entries"]])


def migrate_rows_once() -> None:
    """Old installs kept skills as database rows; turn each into a folder.

    Runs once. Rows are left in place (harmless, and a rollback path) and the
    enabled flag is carried over, because a skill the user turned off must
    not come back on by being moved.
    """
    if db.has_migration(FOLDER_KEY):
        return
    try:
        rows = db.query("SELECT * FROM skills ORDER BY sort_order, name COLLATE NOCASE")
    except Exception:  # noqa: BLE001 - the table may not exist on a fresh install
        rows = []
    have = {s["name"].strip().lower() for s in list_all()}
    moved = 0
    for i, r in enumerate(rows):
        d = db.row_to_dict(r) or {}
        name = str(d.get("name") or "").strip()
        if not name or name.lower() in have:
            continue
        kind = d.get("kind") or "md"
        body = str(d.get("body") or "")
        enabled = bool(d.get("enabled"))
        try:
            if kind in ("script", "reference"):
                fname = d.get("filename") or (name + (".py" if kind == "script" else ".md"))
                desc = (_docline(body) if kind == "script" else _leadin(body)) or f"{name} 이 필요할 때"
                _seed_file_skill(name, desc, fname, body.encode("utf-8"), enabled, i)
            else:
                desc = _leadin(body) or f"{name} 작업을 할 때"
                save(name, desc, body, enabled=enabled, sort_order=i)
            have.add(name.lower())
            moved += 1
        except SkillError as e:  # noqa: PERF203
            log.warn("could not migrate skill %s: %s", name, e)
    db.mark_migration(FOLDER_KEY)
    if moved:
        log.info("migrated %s skill rows into folders under %s", moved, root())


def rename_learned_project(old: str, new: str) -> int:
    """Follow a renamed bot folder in the `learned_project` provenance of
    improved skills. Rewrites the front matter only (no revision archived:
    the body and the user's choices are untouched). Returns the count."""
    if not old or old == new:
        return 0
    n = 0
    with _EDIT_LOCK:
        base = root()
        if not base.is_dir():
            return 0
        for d in sorted(p for p in base.iterdir() if p.is_dir()):
            md = d / SKILL_FILE
            if not md.is_file():
                continue
            text = md.read_text(encoding="utf-8", errors="replace")
            meta, body = parse(text)
            if str(meta.get("learned_project") or "") != old:
                continue
            meta["learned_project"] = new
            md.write_text(render(meta, body), encoding="utf-8")
            n += 1
    return n
