"""Selective skill update from a release (§1-134).

The bundled skills are listed in `seeds/manifest.json`. That file and the
files it names exist at every release tag of the central repository, so the
panel can ask "what does the latest release ship?" without updating the
backend: the manifest and its files are read from
`raw.githubusercontent.com/<repo>/<tag>/pyserver/app/seeds/`, the same tree the
release bundle was built from.

Each bundled skill has a content hash (its description, body or file bytes,
scripts and kind - not where it is installed), which is its version. An
installed skill is compared by its *signature*: description, SKILL.md body and
the bundle-owned files as they sit in its folder. After an update the
signature is stamped into the front matter (`bundle_sig`), so a later edit by
the user shows as "직접 수정됨" instead of being overwritten silently.

Nothing is written until every selected file has been read and its hash
matches what the listing showed - a release that moved between the listing
and the click is refused, not half-applied.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
from typing import Any

from . import config, log, skills, updater

RAW = "https://raw.githubusercontent.com/{repo}/{tag}/pyserver/app/seeds/{name}"
CACHE_SECONDS = 600
MAX_TOTAL = 8_000_000

_lock = threading.Lock()
_cache: dict[str, Any] = {}


class BundleError(skills.SkillError):
    pass


# --- bundles -----------------------------------------------------------------------

def _needed(entries: list[dict]) -> list[str]:
    names: list[str] = []
    for e in entries:
        for f in ([e["file"]] if "file" in e else []) + e["scripts"]:
            if f not in names:
                names.append(f)
    return names


def server_bundle() -> dict:
    """What this server ships (seeds/), read in full before anything is written."""
    entries = skills.load_manifest(skills.SEED_DIR)
    files = {n: (skills.SEED_DIR / n).read_bytes() for n in _needed(entries)}
    return {"source": "server", "tag": f"v{config.VERSION}", "entries": entries, "files": files}


def release_bundle(*, refresh: bool = False) -> dict:
    """The latest release's skills, fetched from its tag (cached ten minutes)."""
    name = updater.repo()
    if not name:
        raise BundleError("업데이트할 저장소가 설정되어 있지 않습니다 (설정 → 업데이트)")
    with _lock:
        hit = _cache.get("release")
        if hit and not refresh and time.time() - hit["at"] < CACHE_SECONDS:
            return hit["bundle"]
    try:
        rel = updater._http_json(updater.API.format(repo=name))
    except updater.UpdateError as e:
        raise BundleError(f"최신 릴리스를 확인하지 못했습니다: {e}") from e
    tag = str(rel.get("tag_name") or "").strip()
    if not tag:
        raise BundleError("최신 릴리스의 태그를 읽지 못했습니다")

    def fetch(fname: str) -> bytes:
        try:
            return updater._http_bytes(RAW.format(repo=name, tag=tag, name=fname), timeout=60)
        except updater.UpdateError as e:
            raise BundleError(f"{tag} 의 {fname} 을 받지 못했습니다: {e}") from e

    try:
        raw_manifest = updater._http_bytes(RAW.format(repo=name, tag=tag, name=skills.MANIFEST_FILE), timeout=60)
    except updater.UpdateError as e:
        raise BundleError(f"{tag} 릴리스에는 스킬 목록(manifest.json)이 없습니다 — 스킬 업데이트는 "
                          f"이 기능이 들어간 릴리스부터 됩니다 ({e})") from e
    try:
        entries = skills.validate_manifest(json.loads(raw_manifest.decode("utf-8")))
    except (ValueError, UnicodeDecodeError) as e:
        raise BundleError(f"{tag} 의 스킬 목록을 읽지 못했습니다: {e}") from e
    files: dict[str, bytes] = {}
    total = 0
    for fname in _needed(entries):
        data = fetch(fname)
        if len(data) > skills.MAX_FILE:
            raise BundleError(f"{fname} 이 너무 큽니다")
        total += len(data)
        if total > MAX_TOTAL:
            raise BundleError("스킬 묶음이 너무 큽니다")
        files[fname] = data
    bundle = {"source": "release", "tag": tag, "entries": entries, "files": files}
    with _lock:
        _cache["release"] = {"at": time.time(), "bundle": bundle}
    log.info("skill bundle %s: %s skills, %s bytes", tag, len(entries), total)
    return bundle


def bundle_for(source: str, *, refresh: bool = False) -> dict:
    if source == "server":
        return server_bundle()
    if source == "release":
        return release_bundle(refresh=refresh)
    raise BundleError("source 는 release 또는 server 입니다")


# --- hashes ------------------------------------------------------------------------

def _sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def _desc(text: str) -> str:
    return " ".join(str(text or "").split())


def entry_hash(entry: dict, files: dict[str, bytes]) -> str:
    """A bundled skill's version: what it says, independent of where it lands."""
    doc = {"name": entry["name"], "description": _desc(entry["description"]),
           "method": entry["method"],
           "body": entry.get("body", "").strip(),
           "file": [entry["file"], _sha(files[entry["file"]])] if "file" in entry else None,
           "scripts": [[s, _sha(files[s])] for s in entry["scripts"]]}
    return _sha(json.dumps(doc, ensure_ascii=False, sort_keys=True).encode("utf-8"))[:16]


def _paths(entry: dict) -> list[str]:
    return skills.file_skill_paths(entry["file"], tuple(entry["scripts"])) if "file" in entry else []


def _signature(description: str, body: str, files: dict[str, str]) -> str:
    doc = {"description": _desc(description), "body": (body or "").strip(), "files": files}
    return _sha(json.dumps(doc, ensure_ascii=False, sort_keys=True).encode("utf-8"))[:16]


def installed_signature(skill: dict, entry: dict) -> str:
    """The installed skill as the bundle owns it (extra user files ignored)."""
    folder = skills.root() / skill["slug"]
    files = {}
    for rel in _paths(entry):
        f = folder / rel
        files[rel] = _sha(f.read_bytes()) if f.is_file() else "missing"
    return _signature(skill["description"], skill["body"], files)


def expected_signature(slug: str, entry: dict, files: dict[str, bytes]) -> str:
    """What installing `entry` into folder `slug` would leave behind."""
    if "body" in entry:
        return _signature(entry["description"], entry["body"], {})
    body = skills.file_skill_body(slug, entry["file"], entry["method"], tuple(entry["scripts"]))
    paths = _paths(entry)
    sources = [entry["file"]] + entry["scripts"]
    return _signature(entry["description"], body,
                      {rel: _sha(files[src]) for rel, src in zip(paths, sources)})


# --- status and apply ----------------------------------------------------------------

def status(bundle: dict) -> dict:
    """Per bundled skill: new / current / update / modified, with its version."""
    local: dict[str, tuple[dict, dict]] = {}
    if bundle["source"] != "server":
        try:
            sb = server_bundle()
            local = {e["name"].lower(): (e, sb["files"]) for e in sb["entries"]}
        except (OSError, skills.SkillError) as e:
            log.warn("skill bundle: server seeds unreadable for comparison: %s", e)
    items = []
    for e in bundle["entries"]:
        h = entry_hash(e, bundle["files"])
        sk = skills.find(e["name"])
        item = {"name": e["name"], "description": e["description"], "hash": h,
                "kind": "method" if e["method"] else ("file" if "file" in e else "body"),
                "slug": sk["slug"] if sk else "", "installedHash": "",
                "enabled": bool(sk["enabled"]) if sk else e["enabled"]}
        if sk is None:
            item["status"] = "new"
        else:
            meta = sk.get("meta") or {}
            item["installedHash"] = str(meta.get("bundle_hash") or "")
            cur = installed_signature(sk, e)
            if cur == expected_signature(sk["slug"], e, bundle["files"]):
                item["status"] = "current"
            else:
                stamped = str(meta.get("bundle_sig") or "")
                if stamped:
                    clean = cur == stamped
                else:
                    clean = _legacy_clean(sk, e, bundle["files"], local.get(e["name"].lower()))
                item["status"] = "update" if clean else "modified"
        items.append(item)
    newer = updater._ver_tuple(bundle["tag"]) > updater._ver_tuple(config.VERSION)
    return {"source": bundle["source"], "tag": bundle["tag"], "backendVersion": config.VERSION,
            "newerThanBackend": newer, "items": items}


def _legacy_clean(skill: dict, entry: dict, files: dict[str, bytes],
                  local: tuple[dict, dict] | None) -> bool:
    """An install from before the stamps: unedited when every bundle-owned
    file is byte-for-byte some version that was ever shipped (the manifest's
    history, this server's seeds or the bundle itself). The SKILL.md body of
    a file skill is generated, so only the files and - for a body skill - the
    body decide. Anything else is treated as the user's edit."""
    if "body" in entry:
        bodies = {entry["body"].strip()}
        if local and "body" in local[0]:
            bodies.add(local[0]["body"].strip())
        return skill["body"].strip() in bodies
    folder = skills.root() / skill["slug"]
    sources = [entry["file"]] + entry["scripts"]
    for rel, src in zip(_paths(entry), sources):
        f = folder / rel
        if not f.is_file():
            if src in entry["scripts"]:
                continue  # a script newer than the installed version: not an edit
            return False
        known = set(entry["history"].get(src) or [])
        known.add(_sha(files[src])[:16])
        if local:
            le, lfiles = local
            known.update(le["history"].get(src) or [])
            if src in lfiles:
                known.add(_sha(lfiles[src])[:16])
        if _sha(f.read_bytes())[:16] not in known:
            return False
    return True


def _apply_one(entry: dict, files: dict[str, bytes], order: int) -> bool:
    """Install or replace one bundled skill, keeping enabled/always/order.
    Returns True when it existed."""
    target = skills.find(entry["name"])
    if "body" in entry:
        skills.save(entry["name"], entry["description"], entry["body"],
                    slug=target["slug"] if target else None,
                    always=target.get("always", False) if target else False,
                    enabled=None if target else entry["enabled"],
                    sort_order=None if target else order)
    else:
        skills._seed_file_skill(
            entry["name"], entry["description"], entry["file"], files[entry["file"]],
            target["enabled"] if target else entry["enabled"],
            target["sortOrder"] if target else order, target=target,
            method=entry["method"], scripts={s: files[s] for s in entry["scripts"]})
    return target is not None


def apply(bundle: dict, names: list[str], expected: dict[str, str] | None = None) -> dict:
    """Install the named skills from `bundle`. With `expected` (name -> hash
    from the listing), a skill whose content changed since is refused."""
    by_name = {e["name"].lower(): e for e in bundle["entries"]}
    chosen: list[dict] = []
    for n in names:
        e = by_name.get(str(n).strip().lower())
        if e is None:
            raise BundleError(f"{bundle['tag']} 에 없는 스킬입니다: {n}")
        if expected is not None:
            want = expected.get(e["name"]) or expected.get(str(n))
            if want and want != entry_hash(e, bundle["files"]):
                raise BundleError(f"“{e['name']}” 의 내용이 목록을 본 뒤 바뀌었습니다 — 다시 확인해 주세요")
        if e not in chosen:
            chosen.append(e)
    created = updated = 0
    applied = []
    with skills._EDIT_LOCK:
        for e in chosen:
            existed = _apply_one(e, bundle["files"], len(skills.list_all()))
            sk = skills.find(e["name"])
            if sk:
                skills.stamp_meta(sk["slug"], {
                    "bundle_hash": entry_hash(e, bundle["files"]),
                    "bundle_sig": installed_signature(skills.find(e["name"]) or sk, e),
                    "bundle_source": bundle["tag"]})
            updated += int(existed)
            created += int(not existed)
            applied.append(e["name"])
    log.info("skill bundle %s applied: %s", bundle["tag"], ", ".join(applied))
    return {"tag": bundle["tag"], "applied": applied, "updated": updated, "created": created}
