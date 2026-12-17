"""Ingest one local file into the SAG2 index for the DSH plugin page.

Usage: python ingest.py < json  where json = {"path": ..., "library": ..., "title": ...}
Reads the SAG2 install dir from SAG2_HOME (the Host half sets it), inserts it on sys.path,
and reuses server.py's document reader and engine so descriptors match sag2_ingest_file.
Prints one JSON line: {ok, source_id, library, title, chunks, converter} or {ok:false,error}
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path


def _sag2_home() -> Path:
    value = os.environ.get("SAG2_HOME", "").strip()
    if value == "":
        raise RuntimeError("SAG2_HOME is not set")
    return Path(value).expanduser().resolve()


async def run(request: dict) -> dict:
    home = _sag2_home()
    if str(home) not in sys.path:
        sys.path.insert(0, str(home))
    import server  # noqa: PLC0415 - import after sys.path points at the SAG2 install

    path = Path(str(request.get("path") or "")).expanduser()
    if not path.is_file():
        return {"ok": False, "error": f"file not found: {path}"}
    library = str(request.get("library") or "default").strip() or "default"
    title = str(request.get("title") or path.stem)
    text, converter = await asyncio.to_thread(server._read_document, path)
    eng = await server.engine()
    descriptor = {
        "source_type": "text",
        "title": title,
        "creator_id": library,
        "source_id": server.source_id_for(library, title),
    }
    ref = await eng.ingest(text, descriptor=descriptor)
    return {
        "ok": True,
        "source_id": ref.source_id,
        "library": library,
        "title": title,
        "chunks": len(ref.chunk_ids),
        "converter": converter,
    }


def main() -> int:
    try:
        request = json.loads(sys.stdin.read() or "{}")
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"bad request: {exc}"}, ensure_ascii=False))
        return 0
    try:
        result = asyncio.run(run(request))
    except Exception as exc:  # noqa: BLE001 - report to the plugin page as JSON
        result = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())