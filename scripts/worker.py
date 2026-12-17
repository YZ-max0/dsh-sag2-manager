"""Long-lived SAG2 worker for the DSH host half (JSON lines over stdio).

Protocol: one JSON object per line on stdin `{"id": n, "op": "...", "args": {...}}`;
the worker answers with one JSON line `{"id": n, "ok": true, "result": {...}}` or
`{"id": n, "ok": false, "error": "..."}` on stdout. Everything else (zleap logging,
warnings, prints) is redirected to stderr so stdout stays a clean protocol channel.

Ops: search, ingest, ingest_file, import_dir, libraries, stats, delete_document, delete_library.
Requests are handled concurrently (each in its own task); mutating ops are serialized.

Threading (Windows): the asyncio loop runs in a background thread while the MAIN thread
blocks on stdin. A thread parked in a blocking stdin read plus a concurrent `import torch`
deadlocks on Windows (measured: plain import 3s, same import with a reader thread hung >40s),
so stdin must never be read from a worker thread.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import threading
from pathlib import Path

HOME = Path(os.environ.get("SAG2_HOME", str(Path(__file__).resolve().parent.parent))).resolve()

# Keep the real stdout for protocol frames; anything the engine prints goes to stderr.
_OUT = sys.stdout
sys.stdout = sys.stderr
_WRITE_LOCK = threading.Lock()
sys.path.insert(0, str(HOME))
os.chdir(str(HOME))

# Windows: a thread parked in a blocking stdin read deadlocks a concurrent first `import torch`
# (measured: plain 3s vs >40s hung). Import both here, on the main thread, before any stdin read.
for _module in ("torch", "transformers"):
    try:
        __import__(_module)
    except Exception:  # noqa: BLE001 - a CPU-only install may lack one of them; the engine will say so
        pass

import sag2_ops  # noqa: E402  (needs HOME on sys.path first)

_MUTATION_LOCK: asyncio.Lock | None = None


async def dispatch(op: str, args: dict) -> dict:
    if op == "search":
        return await sag2_ops.search_payload(
            str(args.get("query", "")),
            args.get("libraries") if isinstance(args.get("libraries"), list) else None,
            int(args.get("top_k", 8) or 8),
            int(args.get("max_hops", 2) if args.get("max_hops") is not None else 2),
            int(args.get("candidate_k", 30) or 30),
        )
    if op == "libraries":
        return await sag2_ops.libraries_payload()
    if op == "stats":
        return await sag2_ops.stats_payload()
    async with _MUTATION_LOCK:
        if op == "ingest":
            return await sag2_ops.ingest_payload(str(args.get("text", "")), str(args.get("title", "")), str(args.get("library", "") or "default"))
        if op == "ingest_file":
            return await sag2_ops.ingest_file_payload(str(args.get("path", "")), str(args.get("library", "") or ""), str(args.get("title", "") or ""))
        if op == "import_dir":
            return await sag2_ops.import_dir_payload(str(args.get("directory", "")), str(args.get("library", "") or ""))
        if op == "delete_document":
            return await sag2_ops.delete_document_payload(str(args.get("library", "")), str(args.get("sourceId", "")))
        if op == "delete_library":
            return await sag2_ops.delete_library_payload(str(args.get("library", "")))
    raise ValueError(f"unknown op: {op}")


def _write_frame(frame: dict) -> None:
    text = json.dumps(frame, ensure_ascii=False, default=str) + "\n"
    with _WRITE_LOCK:
        _OUT.write(text)
        _OUT.flush()


async def handle(message: dict) -> None:
    request_id = message.get("id")
    try:
        result = await dispatch(str(message.get("op", "")), message.get("args") or {})
        frame = {"id": request_id, "ok": True, "result": result}
    except ValueError as exc:  # caller-visible validation message, no class prefix
        frame = {"id": request_id, "ok": False, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001 - report any engine failure to the caller
        frame = {"id": request_id, "ok": False, "error": f"{type(exc).__name__}: {exc}"}
    _write_frame(frame)


async def _shutdown() -> None:
    eng = getattr(sys.modules.get("server"), "ENGINE", None)
    if eng is not None:
        try:
            await eng.aclose()
        except Exception:  # noqa: BLE001 - shutdown best effort
            pass


def _run_loop(loop: asyncio.AbstractEventLoop) -> None:
    global _MUTATION_LOCK
    asyncio.set_event_loop(loop)
    _MUTATION_LOCK = asyncio.Lock()
    loop.run_forever()


def main() -> None:
    loop = asyncio.new_event_loop()
    thread = threading.Thread(target=_run_loop, args=(loop,), name="sag2-worker-loop", daemon=True)
    thread.start()
    while True:
        line = sys.stdin.buffer.readline()
        if not line:
            break
        text = line.decode("utf-8", errors="replace").strip()
        if not text:
            continue
        try:
            message = json.loads(text)
        except ValueError:
            continue
        asyncio.run_coroutine_threadsafe(handle(message), loop)
    # Drain in-flight requests, then stop the loop.
    try:
        asyncio.run_coroutine_threadsafe(_shutdown(), loop).result(timeout=15)
    except Exception:  # noqa: BLE001 - best effort on exit
        pass
    loop.call_soon_threadsafe(loop.stop)
    thread.join(timeout=5)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
