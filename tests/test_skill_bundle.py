"""Selective skill update from a release tag (§1-134): manifest validation,
status (new / current / update / modified), hash-checked apply that keeps the
user's enable/always/order choices, and a stale listing refused."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pyserver"))
DATA = tempfile.TemporaryDirectory(prefix="hina-skill-bundle-", ignore_cleanup_errors=True)
os.environ["RISUHINA_DATA_DIR"] = DATA.name
from app import config, db, skillbundle, skills, updater  # noqa: E402

db.connect()


def fake_release(tag: str, seed_dir: Path, overrides: dict[str, bytes] | None = None,
                 manifest: dict | None = None):
    """GitHub stand-ins: the latest release is `tag`, its seeds are `seed_dir`
    with `overrides` swapped in."""
    overrides = overrides or {}

    def http_json(url, timeout=20):
        assert url == updater.API.format(repo="owner/repo"), url
        return {"tag_name": tag}

    def http_bytes(url, timeout=120):
        prefix = f"https://raw.githubusercontent.com/owner/repo/{tag}/pyserver/app/seeds/"
        assert url.startswith(prefix), url
        name = url[len(prefix):]
        if name == "manifest.json" and manifest is not None:
            return json.dumps(manifest).encode()
        if name in overrides:
            return overrides[name]
        f = seed_dir / name
        if not f.is_file():
            raise updater.UpdateError("HTTP 404")
        return f.read_bytes()
    return http_json, http_bytes


class SkillBundleTests(unittest.TestCase):
    def setUp(self):
        migrations = set()
        skillbundle._cache.clear()
        for patcher in (
            patch.object(skills, "root", return_value=Path(DATA.name) / self._testMethodName),
            patch.object(db, "has_migration", side_effect=lambda key: key in migrations),
            patch.object(db, "mark_migration", side_effect=migrations.add),
            patch.object(updater, "repo", return_value="owner/repo"),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def release(self, tag="v9.9.9", overrides=None, manifest=None):
        j, b = fake_release(tag, skills.SEED_DIR, overrides, manifest)
        for patcher in (patch.object(updater, "_http_json", side_effect=j),
                        patch.object(updater, "_http_bytes", side_effect=b)):
            patcher.start()
            self.addCleanup(patcher.stop)
        skillbundle._cache.clear()
        return skillbundle.release_bundle()

    def by_name(self, listing):
        return {i["name"]: i for i in listing["items"]}

    def test_manifest_is_the_seed_list(self):
        names = [e["name"] for e in skills.MANIFEST]
        self.assertEqual(len(names), len(skills.SEEDS) + len(skills.SEED_FILES))
        for e in skills.MANIFEST:
            for f in ([e["file"]] if "file" in e else []) + e["scripts"]:
                self.assertTrue((skills.SEED_DIR / f).is_file(), f)

    def test_manifest_rejects_paths_and_shapes(self):
        base = {"format": 1, "skills": [{"name": "a", "description": "d", "file": "x.md"}]}
        skills.validate_manifest(base)
        for bad in ("../x.md", "a/b.md", "x.exe", ".hidden.md", "x.md\n"):
            with self.assertRaises(skills.SkillError, msg=bad):
                skills.validate_manifest({"format": 1, "skills": [
                    {"name": "a", "description": "d", "file": bad}]})
        for bad in ({"format": 2, "skills": []},
                    {"format": 1, "skills": [{"name": "a", "description": "d"}]},
                    {"format": 1, "skills": [{"name": "a", "description": "d", "body": "b", "file": "x.md"}]},
                    {"format": 1, "skills": [{"name": "a", "description": "d", "body": "b"},
                                             {"name": "A", "description": "d", "body": "c"}]}):
            with self.assertRaises(skills.SkillError):
                skills.validate_manifest(bad)

    def test_arca_build_script(self):
        ns: dict = {}
        exec((skills.SEED_DIR / "arca_build.py").read_text(encoding="utf-8"), ns)
        pal = {"base": "#101418", "surface": "#1a2026", "text": "#d8d8d8", "mute": "#999999"}
        paper = '<div style="background:#f0e8d8;color:#333333;padding:12px;">종이</div>'
        note = '<div style="color:#333333;">배경 없는 어두운 글자</div>'
        pics = ns["gallery"]([ns["figure"]("https://x/a.webp", "A", 270, pal),
                              ns["figure"]("https://x/b.webp", "B", 270, pal)])
        html = ns["build"]([paper, note + "\n\n", pics], pal)
        self.assertIn("background:linear-gradient(#f0e8d8,#f0e8d8)", html)   # light solid survives dark theme
        self.assertIn("color:#333333;background-color:rgba(0,0,0,0.004)", html)  # dark text guarded
        self.assertNotIn("\n", html)
        self.assertEqual(html.count('<div style="background:linear-gradient(180deg'), 3)  # one band per block
        self.assertIn("width:268px", html)                                     # img = wrapper - border
        self.assertEqual(ns["check"]('<div style="width:50%;">x</div>')[0][:3], "% 폭")
        self.assertTrue(any("넘칠" in p for p in ns["check"]('<div style="width:600px;">x</div>')))
        with self.assertRaises(ValueError):
            ns["build"](['<div style="display:flex;">x</div>'], pal)
        out = Path(DATA.name) / "arca" / "showcase"
        md, preview = ns["write_outputs"](html, str(out))
        self.assertIn("#2a2a2a", Path(preview).read_text(encoding="utf-8"))
        # The bundled skill installs the script and points at it.
        skills.seed_once()
        sk = skills.find(skills.SEED_FILES["arca-html.md"][0])
        self.assertTrue((skills.root() / sk["slug"] / "scripts/arca_build.py").is_file())
        self.assertIn("scripts/arca_build.py", sk["body"])

    def test_quoted_description_survives_repeated_saves(self):
        desc = '"챗 이사", "요약" 같은 요청 \\ 경로'
        sk = skills.save("따옴표", desc, "본문")
        for _ in range(3):
            skills.stamp_meta(sk["slug"], {"bundle_source": "x"})
            sk = skills.save("따옴표", skills.get(sk["slug"])["description"], "본문", slug=sk["slug"])
        self.assertEqual(skills.get(sk["slug"])["description"], desc)

    def test_fresh_install_is_current_against_its_own_server(self):
        skills.sync_bundled()
        listing = skillbundle.status(skillbundle.server_bundle())
        self.assertEqual({i["status"] for i in listing["items"]}, {"current"})

    def test_release_status_and_selective_apply(self):
        skills.seed_once()  # an older install: no bundle stamps
        cbs = skills.SEED_FILES["risuai-cbs.md"][0]
        arca = skills.SEED_FILES["arca-html.md"][0]
        lua = skills.SEED_FILES["risuai-lua.md"][0]
        # The user tuned one skill's state and edited another's reference.
        skills._set_state(skills.find(cbs)["slug"], enabled=False, sort_order=37)
        skills.save(cbs, skills.find(cbs)["description"], skills.find(cbs)["body"],
                    slug=skills.find(cbs)["slug"], always=True)
        skills.put_file(skills.find(arca)["slug"], "references/arca-html.md", b"my own arca notes")
        new_cbs = (skills.SEED_DIR / "risuai-cbs.md").read_bytes() + b"\nnew release text\n"
        new_lua = (skills.SEED_DIR / "risuai-lua.md").read_bytes() + b"\nnew lua text\n"
        bundle = self.release(overrides={"risuai-cbs.md": new_cbs, "risuai-lua.md": new_lua})
        listing = skillbundle.status(bundle)
        self.assertEqual(listing["tag"], "v9.9.9")
        self.assertTrue(listing["newerThanBackend"])
        items = self.by_name(listing)
        self.assertEqual(items[cbs]["status"], "update")       # unedited, release differs
        self.assertEqual(items[lua]["status"], "update")
        self.assertEqual(items[arca]["status"], "modified")    # user edits would be lost
        self.assertEqual(items[skills.SEEDS[0][0]]["status"], "current")

        result = skillbundle.apply(bundle, [cbs], {cbs: items[cbs]["hash"]})
        self.assertEqual(result, {"tag": "v9.9.9", "applied": [cbs], "updated": 1, "created": 0})
        after = skills.find(cbs)
        self.assertEqual((skills.root() / after["slug"] / "references/risuai-cbs.md").read_bytes(), new_cbs)
        self.assertFalse(after["enabled"])
        self.assertTrue(after["always"])
        self.assertEqual(after["sortOrder"], 37)
        self.assertEqual(after["meta"]["bundle_source"], "v9.9.9")
        # Only the chosen one moved; the rest are as they were.
        self.assertNotIn(b"new lua text",
                         (skills.root() / skills.find(lua)["slug"] / "references/risuai-lua.md").read_bytes())
        self.assertEqual((skills.root() / skills.find(arca)["slug"] / "references/arca-html.md").read_bytes(),
                         b"my own arca notes")
        items = self.by_name(skillbundle.status(bundle))
        self.assertEqual(items[cbs]["status"], "current")
        self.assertEqual(items[cbs]["installedHash"], items[cbs]["hash"])
        # An edit after the update is seen against the stamp.
        sk = skills.find(cbs)
        skills.save(cbs, "my description", sk["body"], slug=sk["slug"], always=True)
        self.assertEqual(self.by_name(skillbundle.status(bundle))[cbs]["status"], "modified")

    def test_legacy_install_of_an_old_shipped_version_is_an_update(self):
        skills.seed_once()  # no stamps, as installed before §1-134
        lua = skills.SEED_FILES["risuai-lua.md"][0]
        cbs = skills.SEED_FILES["risuai-cbs.md"][0]
        old = b"an older shipped risuai-lua.md\n"
        skills.put_file(skills.find(lua)["slug"], "references/risuai-lua.md", old)
        skills.put_file(skills.find(cbs)["slug"], "references/risuai-cbs.md", b"never shipped")
        manifest = json.loads((skills.SEED_DIR / "manifest.json").read_text(encoding="utf-8"))
        for e in manifest["skills"]:
            if e.get("file") == "risuai-lua.md":
                e.setdefault("history", {}).setdefault("risuai-lua.md", []).append(
                    skillbundle._sha(old)[:16])
        # An old install has no script the new version added: still an update, not an edit.
        arca = skills.SEED_FILES["arca-html.md"][0]
        (skills.root() / skills.find(arca)["slug"] / "scripts" / "arca_build.py").unlink()
        items = self.by_name(skillbundle.status(self.release(manifest=manifest)))
        self.assertEqual(items[lua]["status"], "update")
        self.assertEqual(items[cbs]["status"], "modified")
        self.assertIn(items[arca]["status"], ("update",))
        # Against this server's own seeds, an unedited old install is an update too.
        with patch.object(skills, "SEED_DIR", skills.SEED_DIR):
            items = self.by_name(skillbundle.status(skillbundle.server_bundle()))
        self.assertEqual(items[cbs]["status"], "modified")

    def test_manifest_history_shape_is_validated(self):
        bad = {"format": 1, "skills": [{"name": "a", "description": "d", "file": "x.md",
                                         "history": {"other.md": ["0" * 16]}}]}
        with self.assertRaises(skills.SkillError):
            skills.validate_manifest(bad)
        bad["skills"][0]["history"] = {"x.md": ["not-a-hash"]}
        with self.assertRaises(skills.SkillError):
            skills.validate_manifest(bad)

    def test_new_skill_from_release_is_created(self):
        skills.seed_once()
        manifest = json.loads((skills.SEED_DIR / "manifest.json").read_text(encoding="utf-8"))
        manifest["skills"].append({"name": "새 스킬", "description": "새 릴리스에만 있는 스킬", "body": "절차"})
        bundle = self.release(manifest=manifest)
        items = self.by_name(skillbundle.status(bundle))
        self.assertEqual(items["새 스킬"]["status"], "new")
        result = skillbundle.apply(bundle, ["새 스킬"])
        self.assertEqual(result["created"], 1)
        self.assertEqual(skills.find("새 스킬")["body"], "절차")

    def test_changed_content_after_listing_is_refused(self):
        skills.seed_once()
        bundle = self.release()
        cbs = skills.SEED_FILES["risuai-cbs.md"][0]
        before = skills.find(cbs)["revision"]
        with self.assertRaises(skillbundle.BundleError):
            skillbundle.apply(bundle, [cbs], {cbs: "0" * 16})
        with self.assertRaises(skillbundle.BundleError):
            skillbundle.apply(bundle, ["없는 스킬"])
        self.assertEqual(skills.find(cbs)["revision"], before)

    def test_release_without_manifest_says_so(self):
        j, b = fake_release("v0.15.62", Path(DATA.name) / "empty")
        with patch.object(updater, "_http_json", side_effect=j), \
                patch.object(updater, "_http_bytes", side_effect=b):
            with self.assertRaises(skillbundle.BundleError) as cm:
                skillbundle.release_bundle(refresh=True)
        self.assertIn("manifest.json", str(cm.exception))

    def test_missing_file_fails_before_any_write(self):
        skills.seed_once()
        before = {s["slug"]: s["revision"] for s in skills.list_all()}
        manifest = json.loads((skills.SEED_DIR / "manifest.json").read_text(encoding="utf-8"))
        manifest["skills"].append({"name": "깨진 스킬", "description": "파일 없음", "file": "nope.md"})
        with self.assertRaises(skillbundle.BundleError):
            self.release(manifest=manifest)
        self.assertEqual(before, {s["slug"]: s["revision"] for s in skills.list_all()})

    def test_update_archives_the_files_it_replaces(self):
        skills.seed_once()
        cbs = skills.SEED_FILES["risuai-cbs.md"][0]
        slug = skills.find(cbs)["slug"]
        skills.put_file(slug, "references/risuai-cbs.md", b"my edited reference")
        before = skills.get(slug)["revision"]
        skillbundle.apply(self.release(), [cbs])
        ref = skills.root() / slug / "references/risuai-cbs.md"
        self.assertNotEqual(ref.read_bytes(), b"my edited reference")
        skills.restore(slug, before)
        self.assertEqual(ref.read_bytes(), b"my edited reference")

    def test_no_repo_configured(self):
        with patch.object(updater, "repo", return_value=""):
            with self.assertRaises(skillbundle.BundleError):
                skillbundle.release_bundle(refresh=True)
        self.assertEqual(config.VERSION, skillbundle.server_bundle()["tag"].lstrip("v"))


if __name__ == "__main__":
    unittest.main()
