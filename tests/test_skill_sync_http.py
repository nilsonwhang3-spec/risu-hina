"""Exercise the authenticated manual-sync route against an isolated server."""
import base64
import io
import unittest
import zipfile
from test_http import Server, q


class SkillSyncHttpTests(unittest.TestCase):
    def test_confirmation_and_sync(self):
        server = Server()
        try:
            self.assertTrue(server.wait_ready(), server.drain())
            status, listing = server.get("/skills")
            self.assertEqual(status, 200)
            skill = listing["skills"][0]
            status, _ = server.post("/skills/save", {
                "id": skill["id"], "name": skill["name"], "description": "edited",
                "body": "user edited body", "enabled": False, "always": True,
            })
            self.assertEqual(status, 200)
            status, _ = server.post("/skills/sync", {"confirmOverwrite": True}, token=None)
            self.assertEqual(status, 401)
            for payload in ({}, {"confirmOverwrite": False}, {"confirmOverwrite": "true"}):
                status, _ = server.post("/skills/sync", payload)
                self.assertEqual(status, 400)
            status, current = server.get(q("/skills/get", id=skill["id"]))
            self.assertEqual(current["skill"]["body"], "user edited body")
            status, result = server.post("/skills/sync", {"confirmOverwrite": True})
            self.assertEqual(status, 200, result)
            self.assertGreater(result["updated"], 0)
            status, current = server.get(q("/skills/get", id=skill["id"]))
            self.assertNotEqual(current["skill"]["body"], "user edited body")
            self.assertFalse(current["skill"]["enabled"])
            self.assertTrue(current["skill"]["always"])
        finally:
            server.stop()

    def test_zip_conflict_and_overwrite(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("s/SKILL.md", "---\nname: 충돌 스킬\ndescription: d\n---\n\n절차\n")
            z.writestr("s/scripts/a.py", "x = 1\n")
        payload = {"filename": "s.zip", "body": base64.b64encode(buf.getvalue()).decode(), "base64": True}
        server = Server()
        try:
            self.assertTrue(server.wait_ready(), server.drain())
            status, made = server.post("/skills/upload", payload)
            self.assertEqual((status, made.get("updated")), (200, False), made)
            status, refused = server.post("/skills/upload", payload)
            self.assertEqual(status, 409, refused)
            self.assertEqual(refused["conflict"], {"id": made["skill"]["id"], "name": "충돌 스킬"})
            self.assertIn("덮어써서", refused["error"])
            status, again = server.post("/skills/upload", {**payload, "overwrite": True})
            self.assertEqual((status, again.get("updated")), (200, True), again)
            self.assertEqual(again["skill"]["id"], made["skill"]["id"])
        finally:
            server.stop()


if __name__ == "__main__":
    unittest.main()
