"""The NovelAI image client. Written from `docs/09`, not from memory.

Every constant here was observed in a response on 2026-08-29 — the host, the
envelope, the field names, the prices. `docs/09` is the record; this file is
that record as code, and the two are meant to be read together. If NovelAI
changes something, re-run `tools/probe_nai.py`, update `docs/09`, then change
this.

Three things are deliberately **not** hardcoded:

  models        There is no endpoint that lists them and no published schema.
                A model id is data (it comes from a preset) and `exists()` asks
                the service, which answers in ~330ms for nothing.
  parameters    Same reason. `DEFAULTS` below is a floor that produced a 200,
                not a schema; a preset's `params` is merged over it and unknown
                keys ride along untouched.
  what is free  Generation cost nothing throughout the probe because that
                account is Opus. It is an entitlement, not a property of the
                API, so nothing here says "free" - `subscription()` is read
                before and after and the difference is reported.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import io
import json
import os
import zipfile
from pathlib import Path
from typing import Any

import httpx

from . import config, db, log

# RISUHINA_NAI_BASE points the image API elsewhere - a local fake NovelAI
# for the browser harness (tools/fake_nai.py); nothing else sets it.
BASE = (os.environ.get("RISUHINA_NAI_BASE") or "https://image.novelai.net").rstrip("/")

# What a spec without a model gets. The agent's studio_generate call skipped
# the HTTP handler's "model is required" and sent "" straight to NovelAI,
# which answered "model doesn't exist" for every image of the batch.
DEFAULT_MODEL = "nai-diffusion-4-5-full"
# Ids seen answering 200 in the probe; anything else is asked about first.
KNOWN_MODELS = {"nai-diffusion-4-5-full", "nai-diffusion-4-5-curated",
                "nai-diffusion-4-full", "nai-diffusion-4-curated-preview",
                "nai-diffusion-5-full", "nai-diffusion-5-curated"}

# Measured: validation answers in ~330ms, a generation in 4-8s, and a director
# call in 6-13s. The long one is the ceiling.
TIMEOUT = 300.0
QUICK_TIMEOUT = 60.0

# An impossible size: the model-existence check must never be able to produce
# an image. With `parameters: {}` the service fills in defaults and generates -
# that is how one probe run made a picture it did not mean to (docs/09 §5).
NO_GENERATE = {"width": 7, "height": 7}

# A floor that returned 200 on nai-diffusion-4-5-full and -5-full. Accepted as
# a set; no field here is proven individually necessary, and a preset may
# replace any of it. steps 28 / scale 5 are the web client's v4.5 defaults
# (the reference tool nai-models.ts); cfg_rescale 0.4 and quality tags OFF are this
# studio's own defaults (user, 2026-08-30).
DEFAULTS: dict[str, Any] = {
    "params_version": 3,
    "width": 832,
    "height": 1216,
    "scale": 5,
    "sampler": "k_euler_ancestral",
    "steps": 28,
    "n_samples": 1,
    # None (§1-87): Heavy/Light/Human Focus all put `nsfw` and their quality
    # block in the negative, which nobody chose when they left it unset.
    "ucPreset": 2,
    "qualityToggle": False,
    "cfg_rescale": 0.4,
    "noise_schedule": "karras",
}

# Quality tags and the UC preset are CLIENT-side text merges: the NAI web
# client appends/prepends these strings itself and sends qualityToggle /
# ucPreset only as metadata. Text and index mapping are the reference tool's byte-asserted
# web captures (tests/fixtures/nai-web-*.json there), adopted verbatim.
# **None is BOTH 2 and 4**: the wider NovelAI ecosystem numbers the presets
# 0 Heavy · 1 Light · 2 None · 3 Human Focus (novelai-python, koishi
# novelai-bot), while the web UI's own index used 4 for none - a spec saying
# `ucPreset: 2` used to fall through get()'s default only by luck, so both
# are explicit now (§1-28: the NSFW field report's UC trap).
QUALITY_SUFFIX = ", very aesthetic, masterpiece, no text"
_UC_HEAVY = ("nsfw, lowres, artistic error, film grain, scan artifacts, worst quality, "
             "bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, "
             "halftone, screentone, multiple views, logo, too many watermarks, negative space, "
             "blank page")
UC_PRESETS: dict[int, str] = {
    0: _UC_HEAVY,
    1: ("nsfw, lowres, artistic error, scan artifacts, worst quality, bad quality, "
        "jpeg artifacts, multiple views, very displeasing, too many watermarks, "
        "negative space, blank page"),
    2: "",
    3: _UC_HEAVY + ", @_@, mismatched pupils, glowing eyes, bad anatomy",
    4: "",
}
# Names an agent (or a hand-written spec) reaches for. A string used to be
# forwarded to NovelAI as-is and came back as HTTP 500, which an agent then
# read as "the studio forces the Heavy block" (§1-87).
_UC_NAMES = {"heavy": 0, "light": 1, "none": 2, "없음": 2, "humanfocus": 3, "human": 3}


def uc_preset_index(value: Any) -> int:
    """`ucPreset` as the integer NovelAI takes: 0 Heavy · 1 Light · 2/4 None ·
    3 Human Focus. Accepts those names too; anything else is refused here,
    before it can cost a request."""
    if value is None or value == "":
        return int(DEFAULTS["ucPreset"])
    if isinstance(value, bool):
        raise ValueError(f"ucPreset 값을 읽을 수 없습니다: {value!r}")
    if isinstance(value, (int, float)) and int(value) in UC_PRESETS:
        return int(value)
    key = str(value).strip().lower().replace(" ", "").replace("_", "")
    if key.lstrip("-").isdigit() and int(key) in UC_PRESETS:
        return int(key)
    if key in _UC_NAMES:
        return _UC_NAMES[key]
    raise ValueError(f"ucPreset 은 0 Heavy · 1 Light · 2 None · 3 Human Focus 중 하나입니다 (받은 값: {value!r})")

# `req_type` values the service recognises. An unknown one is refused by name,
# which is how this list was found; the control is in docs/09 §7b. These are
# touch-up tools - an expression set is made with an emotion preset and
# ordinary generations, not with `emotion` here.
DIRECTOR_ACTIONS = ("emotion", "bg-removal", "lineart", "declutter", "colorize", "sketch")

# Vibe transfer is two calls and the first one is the one you pay for, so its
# result is cached by (image, model, information_extracted) - all three change
# the output. Re-encoding one reference across a batch of thirty is thirty
# times the price of encoding it once.
VIBE_CACHE_DIR = "config/.studio/vibe"


class NaiError(RuntimeError):
    pass


def token() -> str:
    """The persistent token.

    The `api_keys` row whose provider is `novelai` is the normal place - it is
    what the settings page writes. `NAI_API_KEY` in the environment wins over
    it, for the same reason every other `RISUHINA_*` override exists: an
    operator running this as a service may want the secret in their process
    manager rather than in the data directory.
    """
    import os
    env = (os.environ.get("NAI_API_KEY") or "").strip()
    if env:
        return env
    row = db.one(
        "SELECT api_key FROM api_keys WHERE lower(provider) IN ('novelai','nai') "
        "AND api_key <> '' ORDER BY updated_at DESC LIMIT 1")
    return str(row["api_key"]) if row else ""


def configured() -> bool:
    return bool(token())


import threading as _threading

_conn_lock = _threading.Lock()
_conn: "httpx.Client | None" = None
_conn_token = ""


def _client() -> httpx.Client:
    """ONE persistent connection, shared and kept alive.

    A client per request meant a TCP+TLS handshake per image - a good part of
    the "why is NAI slow" gap against clients that reuse the connection
    (Node's fetch pools by default). httpx.Client is thread-safe for
    requests; a narrower timeout (the subscription probes) rides per request.
    The pool is rebuilt when the token changes. Callers must NOT close it -
    no `with` on what this returns.
    """
    global _conn, _conn_token
    t = token()
    if not t:
        raise NaiError("NovelAI 토큰이 없습니다 — 설정 → API 키에 provider 'novelai' 로 추가해 주세요")
    with _conn_lock:
        if _conn is None or _conn_token != t:
            if _conn is not None:
                try:
                    _conn.close()
                except Exception:  # noqa: BLE001
                    pass
            _conn = httpx.Client(
                base_url=BASE,
                headers={"Authorization": f"Bearer {t}",
                         "Content-Type": "application/json",
                         "User-Agent": f"{config.APP_NAME}/{config.VERSION}"},
                timeout=TIMEOUT,
                limits=httpx.Limits(max_keepalive_connections=2, keepalive_expiry=120.0),
            )
            _conn_token = t
        return _conn


def _reset_conn() -> None:
    global _conn
    with _conn_lock:
        if _conn is not None:
            try:
                _conn.close()
            except Exception:  # noqa: BLE001
                pass
            _conn = None


def _req(method: str, path: str, **kw: Any) -> httpx.Response:
    """One request, retried once on a torn connection.

    The keep-alive client is the speed win, and its cost is exactly this
    failure: a connection the server quietly closed while idle raises
    RemoteProtocolError ("peer closed connection without sending complete
    message body") on the next use. Nothing usable arrived, so one retry on a
    fresh connection is safe - and it is the difference between a batch image
    failing and nobody noticing anything.
    """
    try:
        return _client().request(method, path, **kw)
    except (httpx.RemoteProtocolError, httpx.ReadError, httpx.ConnectError) as e:
        log.warn("nai: %s %s tore mid-flight (%s: %s) - retrying once on a fresh connection",
                 method, path, type(e).__name__, e)
        _reset_conn()
        return _client().request(method, path, **kw)


def _fail(r: httpx.Response, what: str) -> NaiError:
    """NovelAI's errors are short and worth quoting; a 500 has no body worth
    reading, so say what we asked for instead of pretending it explained."""
    try:
        msg = str(r.json().get("message") or "")
    except Exception:  # noqa: BLE001
        msg = ""
    if not msg:
        msg = f"HTTP {r.status_code}" + (" (본문 없음)" if not r.content else "")
    return NaiError(f"{what}: {msg}")


# --- account -----------------------------------------------------------------

def subscription() -> dict:
    """Anlas and the v5 usage meter. Two separate currencies (docs/09 §2)."""
    r = _req("GET", "/user/subscription", timeout=QUICK_TIMEOUT)
    if r.status_code >= 300:
        raise _fail(r, "구독 정보를 읽지 못했습니다")
    d = r.json()
    steps = d.get("trainingStepsLeft") or {}
    usage = d.get("usage") or {}
    return {
        "anlas": int(steps.get("fixedTrainingStepsLeft") or 0)
                 + int(steps.get("purchasedTrainingSteps") or 0),
        "fixed": int(steps.get("fixedTrainingStepsLeft") or 0),
        "purchased": int(steps.get("purchasedTrainingSteps") or 0),
        # The v5 quota: the REMAINING percent, which goes down as v5 images
        # are made (measured 2026-11-29: ~6-12 plain 832x1216 images per
        # percent, docs/09 §2). No generation response carries it.
        "usagePercent": usage.get("percent"),
        "usageNegative": bool(usage.get("isNegative")),
        "usagePurchased": usage.get("purchasedPercent"),
        # Reported as is; its unit was never seen non-zero (assumed seconds).
        "usageNextSeconds": usage.get("timeUntilNextPercent"),
        "tier": d.get("tier"),
        "active": bool(d.get("active")),
        "expiresAt": d.get("expiresAt"),
    }


def anlas() -> int:
    try:
        return int(subscription()["anlas"])
    except Exception:  # noqa: BLE001
        return -1


def meters() -> tuple[int, int | None]:
    """(Anlas, remaining v5 usage percent) from one read; (-1, None) on failure.
    A batch reads it before and after to report both differences."""
    try:
        s = subscription()
        pct = s.get("usagePercent")
        return int(s["anlas"]), (int(pct) if isinstance(pct, (int, float)) else None)
    except Exception:  # noqa: BLE001
        return -1, None


# --- models ------------------------------------------------------------------

def exists(model: str) -> bool:
    """Does this model id exist? Free, and cannot generate (see NO_GENERATE)."""
    if not model:
        return False
    r = _req("POST", "/ai/generate-image", timeout=QUICK_TIMEOUT,
             json={"input": "x", "model": model, "parameters": dict(NO_GENERATE)})
    if r.status_code == 200:
        # Would mean the guard stopped working - a 200 here is an image we did
        # not want and may have paid for. Loud, not silent.
        log.warn("nai: existence check for %s produced a response body (%d bytes)",
                 model, len(r.content))
        return True
    try:
        return "doesn't exist" not in str(r.json().get("message") or "")
    except Exception:  # noqa: BLE001
        return True


# --- generation --------------------------------------------------------------

def _unzip(raw: bytes, what: str) -> bytes:
    """The response is a ZIP holding `image_0.png`; it is never a bare PNG."""
    if raw[:4] == b"\x89PNG":
        return raw
    try:
        z = zipfile.ZipFile(io.BytesIO(raw))
        name = next((n for n in z.namelist() if n.lower().endswith(".png")), "")
        if not name:
            raise NaiError(f"{what}: ZIP 안에 PNG 가 없습니다 ({z.namelist()})")
        return z.read(name)
    except zipfile.BadZipFile as e:
        raise NaiError(f"{what}: 응답이 ZIP 도 PNG 도 아닙니다 ({len(raw)} 바이트)") from e


# The only sizes the internal /encode-director service accepts (docs/09 §7d);
# anything else is an opaque 400 from inside NovelAI, so the check lives here
# where the refusal can name the buckets.
CHARREF_BUCKETS = ((1024, 1536), (1536, 1024), (1472, 1472))
# 5 Anlas per accepted generation carrying a director reference - measured
# four runs in a row at tier 3, no cache (docs/09 §7d). A CERTAIN cost.
CHARREF_ANLAS = 5


def supports_charref(model: str) -> bool:
    """v4.5 since 2026-08-30; v5 since 2026-11-28 (docs/09 §7d-2) - on
    2026-08-30 the v5 encoder host did not exist."""
    return "diffusion-4-5" in model or "diffusion-5" in model


def charref_fidelity_locked(model: str) -> bool:
    """v5 refuses any fidelity but 1: `only supports fidelity 1
    (director_reference_secondary_strength_values must be 0)` (docs/09 §7d-2)."""
    return "diffusion-5" in model


def charref_fidelity(model: str, fidelity: float) -> float:
    """The fidelity actually sent. The card keeps its own value for v4.5."""
    return 1.0 if charref_fidelity_locked(model) else float(fidelity)


def build_parameters(prompt: str, negative: str, params: dict | None = None,
                     vibes: list[dict] | None = None,
                     charrefs: list[dict] | None = None) -> dict:
    """The `parameters` object for one generation.

    `params` is the preset's, merged over DEFAULTS with unknown keys kept - the
    preset is data and may carry fields this file has never heard of. `vibes`
    is a list of {encoding, strength, informationExtracted}: the *multiple*
    naming is NovelAI's and it means exactly that, a list with per-item
    strengths (docs/09 §7). `charrefs` is a list of {image (b64 PNG at a
    CHARREF_BUCKETS size), mode, strength, fidelity} - the director reference,
    whose request shape is docs/09 §7d verbatim: descriptions are
    V4ConditionInput objects whose base_caption is the MODE
    ("character" / "character&style" / "style"), information_extracted must be exactly
    1.0, the strengths field is `director_reference_strength_values` on the
    wire even though the PNG Comment echoes it back as `..._strengths`, and
    충실도 rides as `secondary_strength_values = 1 - fidelity`.

    qualityToggle / ucPreset are applied HERE as text (§7d cross-check with
    the reference tool: the web client merges these strings itself and sends the flags as
    metadata). The merged prompt is what `v4_prompt` carries - a caller that
    needs the top-level `input` must read it back from there so the two can
    never disagree.
    """
    p = {**DEFAULTS, **(params or {})}
    if p.get("qualityToggle"):
        prompt = f"{prompt}{QUALITY_SUFFIX}" if prompt.strip() else QUALITY_SUFFIX.strip(", ")
    p["ucPreset"] = uc_preset_index(p.get("ucPreset"))
    uc = UC_PRESETS[p["ucPreset"]]
    if uc:
        negative = f"{uc}, {negative}" if negative.strip() else uc
    p["negative_prompt"] = negative
    p["v4_prompt"] = {
        "caption": {"base_caption": prompt,
                    "char_captions": p.pop("char_captions", []) or []},
        "use_coords": bool(p.pop("use_coords", False)),
        "use_order": bool(p.pop("use_order", True)),
    }
    p["v4_negative_prompt"] = {
        "caption": {"base_caption": negative,
                    "char_captions": p.pop("negative_char_captions", []) or []},
        "legacy_uc": False,
    }
    if vibes:
        p["reference_image_multiple"] = [v["encoding"] for v in vibes]
        p["reference_information_extracted_multiple"] = [
            float(v.get("informationExtracted", 1.0)) for v in vibes]
        p["reference_strength_multiple"] = [float(v.get("strength", 0.6)) for v in vibes]
    if charrefs:
        p["director_reference_images"] = [c["image"] for c in charrefs]
        p["director_reference_descriptions"] = [
            {"caption": {"base_caption": str(c.get("mode") or "character"), "char_captions": []},
             "legacy_uc": False}
            for c in charrefs]
        p["director_reference_information_extracted"] = [1.0] * len(charrefs)
        p["director_reference_strength_values"] = [
            float(c.get("strength", 0.6)) for c in charrefs]
        p["director_reference_secondary_strength_values"] = [
            round(1.0 - float(c.get("fidelity", 0.6)), 4) for c in charrefs]
    return p


def check_charref_png(png: bytes, name: str = "") -> None:
    """Refuse a director reference the internal encoder would 400 on, with
    the buckets named instead of NovelAI's opaque error."""
    w, h = png_size(png)
    if (w, h) not in CHARREF_BUCKETS:
        raise NaiError(
            f"캐릭터 레퍼런스는 1024x1536(세로), 1536x1024(가로), "
            f"1472x1472(정사각) PNG 중 하나여야 합니다"
            f"{f': {name}' if name else ''} (지금 {w}x{h}) — 패널이 올릴 때 맞춰 줍니다")


def generate(model: str, prompt: str, negative: str = "",
             params: dict | None = None, vibes: list[dict] | None = None,
             charrefs: list[dict] | None = None) -> bytes:
    """One image, as PNG bytes."""
    p = build_parameters(prompt, negative, params, vibes, charrefs)
    # input mirrors v4_prompt AFTER the quality/UC merge - one source of text.
    body = {"input": p["v4_prompt"]["caption"]["base_caption"], "model": model,
            "action": "generate", "parameters": p}
    r = _req("POST", "/ai/generate-image", json=body)
    if r.status_code >= 300:
        raise _fail(r, "생성에 실패했습니다")
    return _unzip(r.content, "생성")


# One suggestion query is tiny and the same prefixes repeat while typing, so a
# small in-process cache keeps the autocomplete from hammering NovelAI.
_SUGGEST_CACHE: dict[tuple[str, str], list[dict]] = {}


def suggest_tags(query: str, model: str = "") -> list[dict]:
    """Danbooru-tag suggestions from NovelAI's own endpoint.

    `GET /ai/generate-image/suggest-tags?model=…&prompt=…` - the endpoint the
    NAI web client types against (the reference tool endpoints.ts names it too). The
    response shape is treated as data: anything without a `tag` is dropped,
    unknown fields ride along untouched.
    """
    q = (query or "").strip()
    model = (model or "").strip() or DEFAULT_MODEL
    if len(q) < 2:
        return []
    key = (model, q.lower())
    hit = _SUGGEST_CACHE.get(key)
    if hit is not None:
        return hit
    r = _req("GET", "/ai/generate-image/suggest-tags",
             params={"model": model, "prompt": q}, timeout=QUICK_TIMEOUT)
    if r.status_code >= 300:
        raise _fail(r, "태그 추천을 받지 못했습니다")
    try:
        raw = r.json().get("tags") or []
    except ValueError:
        raw = []
    out: list[dict] = []
    for t in raw:
        if isinstance(t, dict) and t.get("tag"):
            out.append({"tag": str(t["tag"]),
                        "count": int(t.get("count") or 0),
                        "confidence": t.get("confidence")})
    if len(_SUGGEST_CACHE) > 512:
        _SUGGEST_CACHE.clear()
    _SUGGEST_CACHE[key] = out
    return out


def generate_stream(model: str, prompt: str, negative: str = "",
                    params: dict | None = None, vibes: list[dict] | None = None,
                    charrefs: list[dict] | None = None,
                    on_preview=None) -> bytes:
    """One image via `/ai/generate-image-stream`, intermediate frames included.

    The HYPHEN path. docs/09 §7 probed `/ai/generate-image/stream` (slash),
    got 404, and concluded no streaming exists - that conclusion was about a
    path that never existed. The hyphen endpoint takes the ordinary body plus
    `parameters.stream = "msgpack"` and `Accept: application/x-msgpack`, and
    answers with repeated `[4-byte BE length][msgpack map]` frames:
    `event_type: "intermediate"` carries `step_ix` and (usually) a small PNG,
    `"final"` carries the finished image. An in-band `error`/`message` aborts;
    a stream that ends without a final frame is a failure, and the caller's
    ZIP path (`generate`) is the fallback.

    `on_preview(step_ix, png_bytes)` is called for each intermediate frame; a
    preview callback must never kill the image, so its errors are swallowed.
    """
    try:
        import msgpack
    except ImportError as e:  # pragma: no cover - a dependency, not a state
        raise NaiError("msgpack 이 설치되어 있지 않습니다 (requirements.in)") from e
    p = build_parameters(prompt, negative, params, vibes, charrefs)
    p["stream"] = "msgpack"
    body = {"input": p["v4_prompt"]["caption"]["base_caption"], "model": model,
            "action": "generate", "parameters": p}
    final: bytes | None = None
    with _client().stream("POST", "/ai/generate-image-stream", json=body,
                          headers={"Accept": "application/x-msgpack"}) as r:
        if r.status_code >= 300:
            r.read()
            raise _fail(r, "스트리밍 생성에 실패했습니다")
        buf = b""
        for chunk in r.iter_bytes():
            buf += chunk
            while len(buf) >= 4:
                n = int.from_bytes(buf[:4], "big")
                if n <= 0 or n > 50 * 1024 * 1024:
                    raise NaiError(f"스트림 프레임 길이가 이상합니다: {n}")
                if len(buf) < 4 + n:
                    break
                frame = buf[4:4 + n]
                buf = buf[4 + n:]
                try:
                    m = msgpack.unpackb(frame, raw=False)
                except Exception as e:  # noqa: BLE001
                    raise NaiError(f"스트림 프레임을 읽지 못했습니다: {e}") from e
                if not isinstance(m, dict):
                    continue
                if m.get("error") or (m.get("message") and not m.get("event_type")):
                    raise NaiError(f"스트림 오류: {m.get('error') or m.get('message')}")
                ev = m.get("event_type")
                img = m.get("image")
                if ev == "intermediate" and img and on_preview is not None:
                    try:
                        on_preview(int(m.get("step_ix") or 0), bytes(img))
                    except Exception:  # noqa: BLE001
                        pass
                elif ev == "final" and img:
                    final = bytes(img)
    if final is None:
        raise NaiError("스트림이 final 프레임 없이 끝났습니다")
    return final


def inpaint_model(model: str) -> str:
    """The inpainting twin of a model id.

    `infill` is refused by the ordinary models by name, and every generation
    has a `-inpainting` id (docs/09 §7c), so the caller names the model it is
    working with and this points at the right one. v5 curated is the one
    exception: it has no twin of its own and the web client routes it to the
    v4.5 curated inpainter (the reference tool's model table).
    """
    if model.endswith("-inpainting"):
        return model
    if model == "nai-diffusion-5-curated":
        return "nai-diffusion-4-5-curated-inpainting"
    return model + "-inpainting"


def infill(model: str, png: bytes, mask: bytes, prompt: str, negative: str = "",
           params: dict | None = None, add_original: bool = True,
           strength: float = 1.0) -> bytes:
    """Repaint the white part of `mask` and leave the rest alone.

    Measured (docs/09 §7c, 2026-09-06 addendum):

    - **The mask must sit on the 8px latent grid.** A rectangle whose edges
      are not multiples of 8 comes back with a grey frame along the edge and
      the ORIGINAL showing through the repaint like a ghost - the §1-57
      failure report. Snapped to 8, the same request is clean. Callers build
      masks with `studio.make_mask`, which snaps.
    - With `add_original_image` everything outside the mask is byte-identical,
      which is what makes this safe on an asset someone has already chosen.
      With it off the frame is the model's decode everywhere (outside differs
      by ~2/255) - also clean once the mask is aligned; the overlay was never
      the ghost's cause.
    - `inpaintImg2ImgStrength` (web default 1.0) and `noise` 0 are what the web
      client sends; leaving them out changes nothing visible, they ride along
      for parity. So do the two sampler flags the web sets and the server
      defaults differently (`deliberate_euler_ancestral_bug` false,
      `prefer_brownian` true) - a preset may still override them.
    """
    w, h = png_size(png)
    p = build_parameters(prompt, negative, {**(params or {}), "width": w, "height": h})
    p["image"] = base64.b64encode(png).decode()
    p["mask"] = base64.b64encode(mask).decode()
    p["add_original_image"] = bool(add_original)
    p["inpaintImg2ImgStrength"] = float(strength)
    p["noise"] = 0
    p.setdefault("deliberate_euler_ancestral_bug", False)
    p.setdefault("prefer_brownian", True)
    body = {"input": p["v4_prompt"]["caption"]["base_caption"],
            "model": inpaint_model(model), "action": "infill", "parameters": p}
    r = _req("POST", "/ai/generate-image", json=body)
    if r.status_code >= 300:
        raise _fail(r, "인페인트에 실패했습니다")
    return _unzip(r.content, "인페인트")


def augment(action: str, model: str, png: bytes, prompt: str = "",
            width: int = 0, height: int = 0) -> bytes:
    """A director tool. About 10 Anlas a call - the expensive path."""
    if action not in DIRECTOR_ACTIONS:
        raise NaiError(f"모르는 도구입니다: {action} (가능: {', '.join(DIRECTOR_ACTIONS)})")
    w, h = (width, height) if width and height else png_size(png)
    body = {"req_type": action, "model": model,
            "image": base64.b64encode(png).decode(), "prompt": prompt,
            "width": w, "height": h}
    r = _req("POST", "/ai/augment-image", json=body)
    if r.status_code >= 300:
        raise _fail(r, f"{action} 에 실패했습니다")
    return _unzip(r.content, action)


# --- vibe transfer -----------------------------------------------------------

def supports_vibe(model: str) -> bool:
    """v5 cannot encode a vibe; v4.5 can (measured, docs/09 §7)."""
    return "diffusion-4" in model


def _vibe_key(png: bytes, model: str, information_extracted: float) -> str:
    h = hashlib.sha256()
    h.update(png)
    h.update(model.encode("utf-8"))
    h.update(f"{information_extracted:.4f}".encode("ascii"))
    return h.hexdigest()


def encode_vibe(png: bytes, model: str, information_extracted: float = 1.0,
                cache_root: Path | None = None) -> tuple[bytes, bool]:
    """Encode a reference image. Returns (encoding, was_cached).

    **2 Anlas every time it actually runs**, so the cache is a cost control
    rather than a speed one. A raw image cannot be used instead - putting one
    straight into `reference_image_multiple` is a 500 (docs/09 §7).
    """
    if not supports_vibe(model):
        raise NaiError(f"{model} 은 바이브 트랜스퍼를 지원하지 않습니다 (v5 는 아직 불가)")
    key = _vibe_key(png, model, information_extracted)
    cached = (cache_root / VIBE_CACHE_DIR / f"{key}.bin") if cache_root else None
    if cached and cached.is_file():
        return cached.read_bytes(), True
    r = _req("POST", "/ai/encode-vibe", json={
        "model": model,
        "image": base64.b64encode(png).decode(),
        "information_extracted": information_extracted,
    })
    if r.status_code >= 300:
        raise _fail(r, "레퍼런스 인코딩에 실패했습니다")
    if cached:
        cached.parent.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(r.content)
    return r.content, False


def vibe_entry(encoding: bytes, strength: float = 0.6,
               information_extracted: float = 1.0) -> dict:
    return {"encoding": base64.b64encode(encoding).decode(),
            "strength": strength, "informationExtracted": information_extracted}


# --- reading a NovelAI PNG ----------------------------------------------------

def png_size(png: bytes) -> tuple[int, int]:
    if len(png) < 24 or png[:4] != b"\x89PNG":
        return 0, 0
    return int.from_bytes(png[16:20], "big"), int.from_bytes(png[20:24], "big")


def png_text_chunks(png: bytes) -> list[tuple[str, str]]:
    """Every tEXt chunk before the image data, as (keyword, text).

    The feather inpaint re-saves through an image library, which drops the
    chunks the service wrote (`Comment` above all) - this is how they are
    carried across so the result stays as self-describing as the source.
    """
    out: list[tuple[str, str]] = []
    if png[:8] != b"\x89PNG\r\n\x1a\n":
        return out
    off = 8
    while off + 12 <= len(png):
        length = int.from_bytes(png[off:off + 4], "big")
        kind = png[off + 4:off + 8]
        if kind == b"IDAT":
            break
        if kind == b"tEXt":
            key, _, value = png[off + 8:off + 8 + length].partition(b"\x00")
            out.append((key.decode("latin-1", "replace"), value.decode("utf-8", "replace")))
        off += 12 + length
    return out


def recipe(png: bytes) -> dict:
    """The generation parameters NovelAI embedded in its own output.

    A NovelAI PNG carries `Comment` as JSON holding every applied parameter,
    defaults included (docs/09 §5b). So an image is self-describing: "make more
    like this one" needs no bookkeeping of ours, and an image made elsewhere
    can be read the same way. Returns {} for anything that is not one.
    """
    out: dict[str, Any] = {}
    if png[:8] != b"\x89PNG\r\n\x1a\n":
        return out
    off = 8
    while off + 12 <= len(png):
        length = int.from_bytes(png[off:off + 4], "big")
        kind = png[off + 4:off + 8]
        if kind == b"IDAT":
            break
        if kind == b"tEXt":
            key, _, value = png[off + 8:off + 8 + length].partition(b"\x00")
            name = key.decode("latin-1", "replace")
            text = value.decode("utf-8", "replace")
            if name == "Comment":
                try:
                    parsed = json.loads(text)
                except ValueError:
                    parsed = None
                if isinstance(parsed, dict):
                    out["parameters"] = parsed
                else:
                    out["comment"] = text
            elif name == "parameters":
                # A1111/Forge write their whole recipe as one plain-text
                # `parameters` chunk. Stored under its own key: "parameters"
                # is NovelAI's dict, and a string there broke studio_recipe.
                out["sd_parameters"] = text
            elif name == "hina-params":
                # Our own record (studio.png_embed): what was asked for and
                # which library files it came from. base64(JSON) because tEXt
                # is Latin-1 only.
                try:
                    out["hina"] = json.loads(base64.b64decode(text))
                except (ValueError, binascii.Error):
                    out[name.lower()] = text
            else:
                out[name.lower()] = text
        off += 12 + length
    return out
