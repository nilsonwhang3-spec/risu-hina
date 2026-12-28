"""Skill upgrade preserves custom references and state and discovers the new guide."""
import os
import re
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pyserver"))
DATA = tempfile.TemporaryDirectory(prefix="hina-skill-guidance-", ignore_cleanup_errors=True)
os.environ["RISUHINA_DATA_DIR"] = DATA.name
from app import config, db, skills

db.connect()


class SkillGuidanceTests(unittest.TestCase):
    def setUp(self):
        migrations = set()
        for patcher in (
            patch.object(skills, "root", return_value=Path(DATA.name)/self._testMethodName),
            patch.object(db, "has_migration", side_effect=lambda key: key in migrations),
            patch.object(db, "mark_migration", side_effect=migrations.add),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_upgrade_preserves_custom_guidance_and_state(self):
        for name, (filename, _) in skills.LORE_AUTHORING_NOTES.items():
            created = skills.save(name, "custom description", "사용자 편집 본문", always=True,
                                  enabled=False, sort_order=37)
            skills.put_file(created["slug"], "references/" + filename, b"custom reference")
        skills.refresh_lore_authoring_once()
        for name, (filename, guidance) in skills.LORE_AUTHORING_NOTES.items():
            updated = skills.find(name)
            self.assertIn(guidance, updated["body"])
            self.assertTrue(updated["body"].endswith("사용자 편집 본문"))
            self.assertEqual(updated["description"], "custom description")
            self.assertTrue(updated["always"])
            self.assertFalse(updated["enabled"])
            self.assertEqual(updated["sortOrder"], 37)
            self.assertEqual((skills.root()/updated["slug"]/"references"/filename).read_bytes(), b"custom reference")
        before = {x["slug"]: x["revision"] for x in skills.list_all()}
        skills.refresh_lore_authoring_once()
        self.assertEqual(before, {x["slug"]: x["revision"] for x in skills.list_all()})

    def test_seed_upgrade_installs_new_guide_once(self):
        db.mark_migration("skills_seeded_v7")
        skills.seed_once()
        fresh = skills.find("RisuAI 시뮬봇 구조와 제작")
        self.assertIsNotNone(fresh)
        self.assertTrue(fresh["enabled"])
        self.assertFalse(fresh["always"])
        self.assertIn(fresh["name"], skills.prompt())
        self.assertEqual((skills.root()/fresh["slug"]/"references/risuai-simbot.md").read_bytes(),
                         (skills.SEED_DIR/"risuai-simbot.md").read_bytes())
        before = {x["slug"]: x["revision"] for x in skills.list_all()}
        skills.seed_once()
        self.assertEqual(before, {x["slug"]: x["revision"] for x in skills.list_all()})

    def test_seed_v9_installs_bot_ui_guides_once(self):
        db.mark_migration("skills_seeded_v8")
        skills.seed_once()
        for name, filename in (("RisuAI 옵션 패널 (슬라이딩 드로어)", "risuai-option-panel.md"),
                               ("RisuAI 에셋 출력식", "risuai-asset-output.md"),
                               ("RisuAI 상태창", "risuai-status-panel.md")):
            fresh = skills.find(name)
            self.assertIsNotNone(fresh, name)
            self.assertTrue(fresh["enabled"])
            self.assertIn(fresh["name"], skills.prompt())
            self.assertLessEqual(len(fresh["description"]), skills.MAX_DESCRIPTION)
            self.assertEqual((skills.root()/fresh["slug"]/"references"/filename).read_bytes(),
                             (skills.SEED_DIR/filename).read_bytes())
        before = {x["slug"]: x["revision"] for x in skills.list_all()}
        skills.seed_once()
        self.assertEqual(before, {x["slug"]: x["revision"] for x in skills.list_all()})

    def test_seed_v10_installs_solo_and_regex_guides_once(self):
        db.mark_migration("skills_seeded_v9")
        skills.seed_once()
        for name, filename in (("RisuAI 일인봇 구조와 제작", "risuai-solobot.md"),
                               ("RisuAI 정규식 작성법", "risuai-regex.md")):
            fresh = skills.find(name)
            self.assertIsNotNone(fresh, name)
            self.assertTrue(fresh["enabled"])
            self.assertIn(fresh["name"], skills.prompt())
            self.assertIn(f"references/{filename}", fresh["body"])
            self.assertEqual((skills.root()/fresh["slug"]/"references"/filename).read_bytes(),
                             (skills.SEED_DIR/filename).read_bytes())
        before = {x["slug"]: x["revision"] for x in skills.list_all()}
        skills.seed_once()
        self.assertEqual(before, {x["slug"]: x["revision"] for x in skills.list_all()})

    def test_seed_v11_installs_source_check_with_script_once(self):
        db.mark_migration("skills_seeded_v10")
        skills.seed_once()
        fresh = skills.find("RisuAI 소스 대조 검증")
        self.assertIsNotNone(fresh)
        self.assertTrue(fresh["enabled"])
        self.assertIn("scripts/risu_sources.py", fresh["body"])
        self.assertEqual((skills.root()/fresh["slug"]/"scripts/risu_sources.py").read_bytes(),
                         (skills.SEED_DIR/"risu_sources.py").read_bytes())
        self.assertEqual((skills.root()/fresh["slug"]/"references/risuai-source-check.md").read_bytes(),
                         (skills.SEED_DIR/"risuai-source-check.md").read_bytes())
        before = {x["slug"]: x["revision"] for x in skills.list_all()}
        skills.seed_once()
        self.assertEqual(before, {x["slug"]: x["revision"] for x in skills.list_all()})

    def test_source_script_keeps_only_source_paths(self):
        import io, zipfile
        ns: dict = {}
        exec((skills.SEED_DIR/"risu_sources.py").read_text(encoding="utf-8"), ns)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("RisuAI-abc/src/ts/cbs.ts", "registerFunction({ name: 'getvar' })\n")
            z.writestr("RisuAI-abc/README.md", "readme")
            z.writestr("RisuAI-abc/resources/big.png", "x")
            z.writestr("RisuAI-abc/src-tauri/main.rs", "fn main(){}")
            z.writestr("RisuAI-abc/../evil.ts", "no")
        base = Path(DATA.name)/"srccheck"
        zpath = base/"a.zip"
        base.mkdir(parents=True, exist_ok=True)
        zpath.write_bytes(buf.getvalue())
        count = ns["_extract"](str(zpath), str(base/"risuai"))
        self.assertEqual(count, 2)
        self.assertTrue((base/"risuai/src/ts/cbs.ts").is_file())
        self.assertFalse((base/"risuai/resources").exists())
        self.assertFalse((base/"risuai/src-tauri").exists())
        self.assertEqual(ns["grep_source"]("getvar", "risuai", dest=str(base)), 1)

    def test_method_refresh_replaces_references_and_keeps_state(self):
        db.mark_migration("skills_method_en_v1")  # Existing install before the source audit.
        for filename in skills.METHOD_FILES:
            label = skills.SEED_FILES[filename][0]
            created = skills.save(label, "옛 설명", "사용자 편집 본문", always=True, enabled=False, sort_order=37)
            skills.put_file(created["slug"], "references/" + filename, b"custom reference")
            for script in skills.SEED_SCRIPTS.get(filename, ()):
                skills.put_file(created["slug"], "scripts/" + script, b"custom script")
        skills.refresh_method_skills_once()
        for filename in skills.METHOD_FILES:
            label, desc, _ = skills.SEED_FILES[filename]
            updated = skills.find(label)
            self.assertEqual(updated["description"], desc)
            self.assertNotIn("사용자 편집 본문", updated["body"])
            self.assertTrue(updated["always"])
            for script in skills.SEED_SCRIPTS.get(filename, ()):
                self.assertEqual((skills.root()/updated["slug"]/"scripts"/script).read_bytes(),
                                 (skills.SEED_DIR/script).read_bytes())
            self.assertIn(f"references/{filename}", updated["body"])
            self.assertFalse(updated["enabled"])
            self.assertEqual(updated["sortOrder"], 37)
            self.assertEqual((skills.root()/updated["slug"]/"references"/filename).read_bytes(),
                             (skills.SEED_DIR/filename).read_bytes())
        before = {x["slug"]: x["revision"] for x in skills.list_all()}
        skills.refresh_method_skills_once()
        self.assertEqual(before, {x["slug"]: x["revision"] for x in skills.list_all()})

    def test_manual_sync_overwrites_bundle_preserves_custom_and_state(self):
        skills.seed_once()
        label = skills.SEED_FILES["risuai-cbs.md"][0]
        original = skills.find(label)
        skills.save(label, "edited", "edited body", slug=original["slug"],
                    enabled=False, always=True, sort_order=37)
        skills.put_file(original["slug"], "references/risuai-cbs.md", b"edited reference")
        custom = skills.save("My custom skill", "custom", "keep this")
        skills.put_file(custom["slug"], "scripts/custom.py", b"keep this file")
        custom_before = skills.get(custom["slug"])
        removed_name = skills.SEED_FILES["charx-cards.md"][0]
        skills.delete(skills.find(removed_name)["slug"])
        db.mark_migration(skills.METHOD_KEY)
        result = skills.sync_bundled()
        self.assertEqual(result["created"], 1)
        self.assertEqual(result["updated"], len(skills.SEEDS) + len(skills.SEED_FILES) - 1)
        current = skills.find(label)
        self.assertNotEqual(current["body"], "edited body")
        self.assertFalse(current["enabled"])
        self.assertTrue(current["always"])
        self.assertEqual(current["sortOrder"], 37)
        self.assertEqual((skills.root()/current["slug"]/"references/risuai-cbs.md").read_bytes(),
                         (skills.SEED_DIR/"risuai-cbs.md").read_bytes())
        self.assertEqual(skills.get(custom["slug"]), custom_before)
        self.assertEqual((skills.root()/custom["slug"]/"scripts/custom.py").read_bytes(), b"keep this file")
        skills.save(label, "edited again", "changed again", slug=current["slug"])
        again = skills.sync_bundled()
        self.assertEqual(again["created"], 0)
        self.assertNotEqual(skills.find(label)["body"], "changed again")

    def test_manual_sync_preflights_missing_bundle(self):
        skills.seed_once()
        before = {s["slug"]: skills.get(s["slug"])["revision"] for s in skills.list_all()}
        with patch.object(skills, "SEED_DIR", Path(DATA.name)/"missing-bundle"):
            with self.assertRaises(FileNotFoundError):
                skills.sync_bundled()
        self.assertEqual(before, {s["slug"]: skills.get(s["slug"])["revision"] for s in skills.list_all()})

    def test_method_seeds_are_english_with_catalog_room(self):
        hangul = re.compile(r"[가-힣]")
        for filename in skills.METHOD_FILES:
            label, desc, _ = skills.SEED_FILES[filename]
            self.assertLessEqual(len(desc), skills.MAX_DESCRIPTION, filename)
            self.assertIsNone(hangul.search(desc), filename)
            text = (skills.SEED_DIR/filename).read_text(encoding="utf-8")
            if filename in skills.PRESET_SCOPE_FILES.values():
                self.assertIn(skills.PRESET_SCOPE_MARKER, text, filename)
            # read_file pages by offset, but one file should stay a few windows at most.
            self.assertLessEqual(len(text), 60_000, filename)
            ratio = len(hangul.findall(text)) / max(1, len(text))
            self.assertLess(ratio, 0.01, filename)
        lines = [f"- **{label}** — {desc}" for label, desc, _ in skills.SEED_FILES.values()]
        self.assertLess(len("\n".join(lines)) + 400, skills.CATALOG_LIMIT)

    def test_agent_read_pages_by_offset(self):
        from app import files
        target = Path(DATA.name)/"long.md"
        target.write_text("a" * 50 + "b" * 30, encoding="utf-8")
        with patch.object(files, "_resolve", return_value=target):
            first = files.agent_read("space", "long.md", limit=50)
            self.assertTrue(first.startswith("a" * 50))
            self.assertIn("offset=50", first)
            rest = files.agent_read("space", "long.md", offset=50, limit=50)
            self.assertTrue(rest.startswith("b" * 30))
            self.assertNotIn("offset=80", rest)
            self.assertEqual(files.agent_read("space", "long.md"), "a" * 50 + "b" * 30)
            self.assertIn("offset=999", files.agent_read("space", "long.md", offset=999))

    def test_preset_guidance_upgrade_preserves_custom_content_and_state(self):
        name = "RisuAI 시뮬봇 구조와 제작"
        old = "모든 인물을 매 장면에 등장시킬 필요는 없으며 유저의 선택을 대신 확정하지 않는다."
        created = skills.save(name, "custom", "custom body", enabled=False, always=True, sort_order=37)
        skills.put_file(created['slug'], 'references/risuai-simbot.md', ('custom reference\n' + old).encode('utf-8'))
        skills.refresh_preset_scope_once()
        updated = skills.get(created['slug'])
        self.assertIn(skills.PRESET_SCOPE_NOTE, updated['body'])
        self.assertIn('custom body', updated['body'])
        self.assertFalse(updated['enabled'])
        self.assertTrue(updated['always'])
        self.assertEqual(updated['sortOrder'], 37)
        ref = (skills.root()/created['slug']/'references/risuai-simbot.md').read_text(encoding='utf-8')
        self.assertIn('custom reference', ref)
        self.assertIn(skills.PRESET_SCOPE_NOTE, ref)
        self.assertNotIn(old, ref)
        revision = updated['revision']
        skills.refresh_preset_scope_once()
        self.assertEqual(skills.get(created['slug'])['revision'], revision)

    def test_current_reference_does_not_get_duplicate_guidance(self):
        name = "RisuAI CBS 문법"
        filename = "risuai-cbs.md"
        created = skills.save(name, "current", "Read current reference", slug=(skills.find(name) or {}).get("slug"))
        skills.put_file(created["slug"], "references/" + filename, (skills.SEED_DIR/filename).read_bytes())
        with patch.object(skills, "LORE_AUTHORING_KEY", "test_current_reference"), \
             patch.object(skills, "LORE_AUTHORING_NOTES", {name: skills.LORE_AUTHORING_NOTES[name]}):
            skills.refresh_lore_authoring_once()
        self.assertEqual(skills.get(created["slug"])["body"], "Read current reference")


class SkillZipTests(unittest.TestCase):
    """Zip import, in-place update, and snapshots that carry the files."""

    def setUp(self):
        patcher = patch.object(skills, "root", return_value=Path(DATA.name)/self._testMethodName)
        patcher.start()
        self.addCleanup(patcher.stop)

    def zip(self, files):
        import io, zipfile
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for name, data in files.items():
                z.writestr(name, data)
        return buf.getvalue()

    def md(self, name, body="절차", extra=""):
        return f"---\nname: {name}\ndescription: 설명\n{extra}---\n\n{body}\n"

    def on_disk(self, slug):
        d = skills.root()/slug
        return {f.relative_to(d).as_posix(): f.read_bytes() for f in d.rglob("*")
                if f.is_file() and f.name != "SKILL.md"}

    def refused(self, files, **kw):
        with self.assertRaises(skills.SkillError) as cm:
            skills.import_zip("pack.zip", self.zip(files), **kw)
        return str(cm.exception)

    def test_zip_layout_errors(self):
        self.assertEqual(self.refused({"a/readme.md": "x", "__MACOSX/a/SKILL.md": "x", ".git/SKILL.md": "x"}),
                         "zip 안에 SKILL.md 가 없습니다. 각 스킬 폴더(SKILL.md가 최상위 또는 한 단계 폴더 안)를 "
                         "하나씩 압축해 올려 주세요.")
        self.assertEqual(self.refused({"pack/a/SKILL.md": self.md("a"), "pack/b/SKILL.md": self.md("b")}),
                         "zip 하나에 스킬이 여러 개(2개) 들어 있습니다. 상위 폴더 전체 대신 각 스킬 폴더를 하나씩 "
                         "압축해 올려 주세요 (파일 선택 창에서 여러 zip을 한 번에 고를 수 있습니다).")
        self.assertEqual(self.refused({"pack/a/SKILL.md": self.md("a")}),
                         "SKILL.md 는 zip 의 최상위나 한 단계 폴더 안에 있어야 합니다. 여러 스킬이 들어 있는 상위 폴더 "
                         "대신 각 스킬 폴더를 하나씩 압축해 올려 주세요.")
        self.assertEqual(skills.list_all(), [])

    def test_zip_ignores_noise_and_keeps_deep_files(self):
        sk = skills.import_zip("x.zip", self.zip({
            "x/SKILL.md": self.md("zip noise"), "x/.DS_Store": "n", "x/references/.DS_Store": "n",
            "__MACOSX/x/._SKILL.md": "n", "x/references/a/b/c/deep.md": "deep"}))
        self.assertEqual(self.on_disk(sk["slug"]), {"references/a/b/c/deep.md": b"deep"})

    def test_safe_rel_limits(self):
        self.assertEqual(skills._safe_rel("a/b/c/d/e.md").as_posix(), "a/b/c/d/e.md")
        for bad in ("a/b/c/d/e/f.md", "../x.md", "a/../../x.md", "a/.hidden/x.md", ".env", "SKILL.md", ""):
            with self.assertRaises(skills.SkillError, msg=bad):
                skills._safe_rel(bad)

    def test_same_name_conflicts_then_updates_in_place(self):
        first = skills.import_zip("x.zip", self.zip({
            "x/SKILL.md": self.md("zip update", "옛 절차", "always: true\n"),
            "x/references/old/gone.md": "old", "x/scripts/run.py": "v1"}))
        slug = first["slug"]
        skills._set_state(slug, enabled=False, sort_order=37)
        before = skills.get(slug)
        new = self.zip({"SKILL.md": self.md("zip update", "새 절차"), "scripts/run.py": "v2", "assets/n.txt": "n"})
        with self.assertRaises(skills.SkillConflictError) as cm:
            skills.import_zip("y.zip", new)
        self.assertEqual(cm.exception.conflict, {"id": slug, "name": "zip update"})
        self.assertEqual(skills.get(slug), before)

        after = skills.import_zip("y.zip", new, overwrite=True)
        self.assertEqual([s["slug"] for s in skills.list_all()], [slug])
        self.assertEqual((after["body"], after["enabled"], after["sortOrder"], after["always"]),
                         ("새 절차", False, 37, True))
        self.assertEqual(self.on_disk(slug), {"scripts/run.py": b"v2", "assets/n.txt": b"n"})
        self.assertFalse((skills.root()/slug/"references").exists())
        # What the zip states wins over the installed choice.
        off = self.zip({"SKILL.md": self.md("zip update", "새 절차", "always: false\n")})
        self.assertFalse(skills.import_zip("y.zip", off, overwrite=True)["always"])

        restored = skills.restore(slug, before["revision"])
        self.assertEqual(restored["body"], "옛 절차")
        self.assertEqual(self.on_disk(slug), {"references/old/gone.md": b"old", "scripts/run.py": b"v1"})
        self.assertFalse((skills.root()/slug/"assets").exists())
        self.assertIn(after["revision"], [r["revision"] for r in skills.revisions(slug)])

    def test_bad_zip_leaves_the_installed_skill_alone(self):
        sk = skills.import_zip("x.zip", self.zip({"SKILL.md": self.md("zip bad"), "references/a.md": "a"}))
        before, files = skills.get(sk["slug"]), self.on_disk(sk["slug"])
        md = self.md("zip bad", "바뀐 절차")
        big = b"0" * (skills.MAX_FILE + 1)
        for bad in ({"big.bin": big},
                    {f"{i}.bin": big[:-1] for i in range(6)},
                    {"../evil.md": "x"},
                    {"a": "x", "a/b.md": "x"},
                    {"A.md": "x", "a.md": "y"}):
            self.refused({"SKILL.md": md, **bad}, overwrite=True)
            self.assertEqual(skills.get(sk["slug"]), before)
            self.assertEqual(self.on_disk(sk["slug"]), files)
        self.assertEqual(skills.revisions(sk["slug"]), [])

    def test_files_only_change_is_its_own_revision(self):
        import hashlib
        sk = skills.save("zip files only", "설명", "본문")
        text = (skills.root()/sk["slug"]/"SKILL.md").read_text(encoding="utf-8")
        self.assertEqual(sk["revision"], hashlib.sha256(text.encode("utf-8")).hexdigest())
        skills.put_file(sk["slug"], "references/a.md", b"one")
        one = skills.get(sk["slug"])
        skills._archive(one)
        snapshot = next(r for r in skills.revisions(sk["slug"]) if r["revision"] == one["revision"])
        sha = hashlib.sha256(b"one").hexdigest()
        self.assertEqual(snapshot["fileBlobs"], {"references/a.md": sha})
        blob = config.DATA_DIR/"skill-history"/sk["slug"]/"blobs"/sha
        self.assertEqual(blob.read_bytes(), b"one")
        skills.put_file(sk["slug"], "references/a.md", b"two")
        self.assertNotEqual(skills.get(sk["slug"])["revision"], one["revision"])
        # A missing blob refuses the restore before anything changes.
        blob.unlink()
        with self.assertRaises(skills.SkillError):
            skills.restore(sk["slug"], one["revision"])
        self.assertEqual(self.on_disk(sk["slug"]), {"references/a.md": b"two"})
        blob.write_bytes(b"one")
        self.assertEqual(skills.restore(sk["slug"], one["revision"])["revision"], one["revision"])
        self.assertEqual(self.on_disk(sk["slug"]), {"references/a.md": b"one"})

    def test_old_snapshot_without_files_restores_skill_md_only(self):
        import json
        sk = skills.save("zip legacy", "설명", "옛 본문")
        history = config.DATA_DIR/"skill-history"/sk["slug"]
        history.mkdir(parents=True)
        (history/(sk["revision"] + ".json")).write_text(json.dumps(sk, ensure_ascii=False), encoding="utf-8")
        skills.put_file(sk["slug"], "references/a.md", b"keep")
        skills.save("zip legacy", "설명", "새 본문", slug=sk["slug"])
        self.assertEqual(skills.restore(sk["slug"], sk["revision"])["body"], "옛 본문")
        self.assertEqual(self.on_disk(sk["slug"]), {"references/a.md": b"keep"})


if __name__ == "__main__":
    try:
        unittest.main()
    finally:
        db.close()
