"""Record every committed version of each bundled skill file in seeds/manifest.json.

    python tools/skill_history.py          # rewrite the "history" lists from git
    python tools/skill_history.py --check  # exit 1 if a committed version is missing

An install from before the skill update (§1-134) has no stamp saying which
version it last received, so the update cannot tell "an old bundled file" from
"a file the user edited". The manifest therefore carries, per file skill, the
short sha256 of every version of its file that was ever committed (LF and CRLF
forms - a Windows checkout may have built the bundle). A legacy install whose
files are all in that list is an unedited old version.

Run it before a release whose seeds changed; the gate runs --check.
"""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEEDS = "pyserver/app/seeds"
MANIFEST = ROOT / SEEDS / "manifest.json"


def short(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()[:16]


def versions(name: str) -> list[str]:
    path = f"{SEEDS}/{name}"
    out = subprocess.run(["git", "log", "--format=%H", "--", path], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout.split()
    seen: list[str] = []
    blobs = [subprocess.run(["git", "show", f"{h}:{path}"], cwd=ROOT, capture_output=True).stdout
             for h in out]
    blobs.append((ROOT / path).read_bytes())
    for b in blobs:
        if not b:
            continue
        lf = b.replace(b"\r\n", b"\n")
        for form in (b, lf, lf.replace(b"\n", b"\r\n")):
            h = short(form)
            if h not in seen:
                seen.append(h)
    return seen


def main() -> int:
    data = json.loads(MANIFEST.read_text(encoding="utf-8"))
    missing = 0
    for e in data["skills"]:
        if "file" not in e:
            continue
        files = [e["file"]] + list(e.get("scripts") or [])
        hist = {f: versions(f) for f in files}
        if "--check" in sys.argv:
            have = e.get("history") or {}
            for f, hs in hist.items():
                lack = [h for h in hs if h not in (have.get(f) or [])]
                if lack:
                    print(f"{e['name']}: {f} lacks {len(lack)} version(s)")
                    missing += 1
        else:
            e["history"] = hist
    if "--check" in sys.argv:
        print("skill history complete" if not missing else "run: python tools/skill_history.py")
        return 1 if missing else 0
    MANIFEST.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print("history written for", sum(1 for e in data["skills"] if "file" in e), "skills")
    return 0


if __name__ == "__main__":
    sys.exit(main())
