"""Local SAG2 engine bridge shared by the MCP server (server.py) and the DSH worker.

Not a protocol by itself: every function returns plain dicts so both callers can
reuse one code path. Search takes an optional list of library names because the
DSH host resolves per-conversation library selection before calling in.
"""
from __future__ import annotations

import asyncio
import json
import sqlite3
from pathlib import Path

# `server` (the MCP entry module in the same directory) owns HOME/DB_PATH/engine/scorer.
import server as _srv

DATA_SOURCE = _srv.DATA_SOURCE


def source_ids_in_library(library: str) -> list[str]:
    """Active source ids whose descriptor names this library (read-only SQLite)."""
    db = _srv.DB_PATH
    if not db.exists():
        return []
    conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        ids: list[str] = []
        for (descriptor,) in conn.execute(
            "select descriptor from sag2_sources where active_version is not null"
        ):
            try:
                data = json.loads(descriptor)
            except Exception:
                continue
            if (data.get("creator_id") or "default") != library:
                continue
            source_id = data.get("source_id")
            if isinstance(source_id, str) and source_id:
                ids.append(source_id)
        return ids
    finally:
        conn.close()


def source_owner(source_id: str) -> str | None:
    """Library name (creator_id) of an active source, or None when it is not active."""
    db = _srv.DB_PATH
    if not db.exists():
        return None
    conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        for (descriptor,) in conn.execute(
            "select descriptor from sag2_sources where active_version is not null"
        ):
            try:
                data = json.loads(descriptor)
            except Exception:
                continue
            if data.get("source_id") == source_id:
                return data.get("creator_id") or "default"
        return None
    finally:
        conn.close()


async def delete_document_payload(library: str, source_id: str) -> dict:
    """Deactivate one document after checking that it belongs to the named library."""
    if not source_id:
        raise ValueError("缺少 sourceId")
    owner = await asyncio.to_thread(source_owner, source_id)
    if owner is None:
        raise ValueError("文档不存在或已被删除")
    if owner != library:
        raise ValueError("文档不属于分区「" + library + "」")
    eng = await _srv.engine()
    outcome = await eng.delete_source(data_source_id=DATA_SOURCE, source_id=source_id)
    deleted = outcome if isinstance(outcome, int) else (1 if outcome is not None else 0)
    if deleted <= 0:
        raise ValueError("文档不存在或已被删除")
    return {"deleted": deleted, "library": library, "sourceId": source_id}


async def delete_sources_payload(source_ids: list[str]) -> dict:
    """Deactivate each source id. A missing source is counted as 0, not an error."""
    eng = await _srv.engine()
    deleted = 0
    for source_id in source_ids:
        if not isinstance(source_id, str) or not source_id:
            continue
        outcome = await eng.delete_source(data_source_id=DATA_SOURCE, source_id=source_id)
        if isinstance(outcome, int):
            deleted += outcome
        else:
            deleted += 1
    return {"deleted": deleted}


async def delete_library_payload(library: str) -> dict:
    """Deactivate every active document whose creator_id is this library."""
    source_ids = await asyncio.to_thread(source_ids_in_library, library)
    if not source_ids:
        return {"deleted": 0, "library": library}
    result = await delete_sources_payload(source_ids)
    result["library"] = library
    return result


async def search_payload(
    query: str,
    libraries: list[str] | None = None,
    top_k: int = 8,
    max_hops: int = 2,
    candidate_k: int = 30,
) -> dict:
    """Run one SAG2 search. `libraries=None` searches every library; `[]` searches nothing."""
    if libraries is not None and len(libraries) == 0:
        return {"query": query, "libraries": [], "count": 0, "hits": [], "elapsed_ms": 0.0}
    eng = await _srv.engine()
    scope = _srv.SearchScope(
        data_source_ids=(DATA_SOURCE,),
        creator_ids=tuple(libraries) if libraries is not None else None,
    )
    request = _srv.SearchRequest(
        query=query,
        scope=scope,
        options=_srv.SearchOptions(
            top_k=max(1, min(top_k, 50)),
            max_hops=max(0, min(max_hops, 2)),
            candidate_k=max(top_k, min(candidate_k, 200)),
        ),
    )
    result = await eng.search(request)
    hits = []
    for hit in result.hits:
        meta = hit.metadata or {}
        hits.append({
            "title": hit.title,
            "library": meta.get("library") or (hit.source_id or "").split("/")[0],
            "source_id": hit.source_id,
            "heading": hit.heading,
            "score": round(float(hit.score or 0.0), 4),
            "hop": hit.hop,
            "content": hit.content,
        })
    return {
        "query": query,
        "libraries": list(libraries) if libraries is not None else None,
        "count": len(hits),
        "hits": hits,
        "elapsed_ms": round(result.elapsed_ms, 1),
    }


async def ingest_payload(text: str, title: str, library: str = "default") -> dict:
    eng = await _srv.engine()
    library = (library or "default").strip() or "default"
    descriptor = {
        "source_type": "text",
        "title": title,
        "creator_id": library,
        "source_id": _srv.source_id_for(library, title),
    }
    ref = await eng.ingest(text, descriptor=descriptor)
    return {"source_id": ref.source_id, "library": library, "chunks": len(ref.chunk_ids), "version_id": ref.version_id}


async def ingest_file_payload(path: str, library: str = "", title: str = "") -> dict:
    eng = await _srv.engine()
    file_path = Path(path).expanduser().resolve()
    if not file_path.is_file():
        return {"error": f"file not found: {file_path}"}
    lib = (library or file_path.parent.name or "default").strip() or "default"
    doc_title = title or file_path.stem
    try:
        text, converter = await asyncio.to_thread(_srv._read_document, file_path)
    except Exception as exc:  # noqa: BLE001 - reported to the caller as an error field
        return {"error": f"{type(exc).__name__}: {exc}", "file": str(file_path)}
    descriptor = {
        "source_type": "text",
        "title": doc_title,
        "creator_id": lib,
        "source_id": _srv.source_id_for(lib, doc_title),
    }
    ref = await eng.ingest(text, descriptor=descriptor)
    return {
        "source_id": ref.source_id,
        "library": lib,
        "title": doc_title,
        "chunks": len(ref.chunk_ids),
        "converter": converter,
    }


async def import_dir_payload(directory: str, library: str = "") -> dict:
    eng = await _srv.engine()
    root = Path(directory).expanduser().resolve()
    if not root.is_dir():
        return {"error": f"directory not found: {root}"}
    files = sorted(p for p in root.rglob("*") if p.is_file() and p.suffix.lower() in _srv.SUPPORTED_SUFFIXES)
    imported, errors = [], []
    for f in files:
        rel = f.relative_to(root)
        lib = library or (rel.parts[0] if len(rel.parts) > 1 else root.name) or "default"
        try:
            text, converter = await asyncio.to_thread(_srv._read_document, f)
            descriptor = {
                "source_type": "text",
                "title": f.stem,
                "creator_id": lib,
                "source_id": _srv.source_id_for(lib, f.stem),
            }
            ref = await eng.ingest(text, descriptor=descriptor)
            imported.append({"file": str(rel), "library": lib, "chunks": len(ref.chunk_ids), "converter": converter})
        except Exception as exc:  # noqa: BLE001 - per-file failure is reported, not fatal
            errors.append({"file": str(rel), "error": f"{type(exc).__name__}: {exc}"})
    return {"imported": imported, "errors": errors, "total": len(imported)}


async def libraries_payload() -> dict:
    counts = await asyncio.to_thread(_srv.library_counts)
    return {"libraries": [{"name": k, "documents": v} for k, v in sorted(counts.items())]}


async def stats_payload() -> dict:
    eng = await _srv.engine()
    health = await eng.health()
    return {
        "db": str(_srv.DB_PATH),
        "model_dir": str(_srv.MODEL_DIR),
        "model_loaded": _srv.SCORER._inner is not None,
        "health": health.model_dump(),
        "libraries": await asyncio.to_thread(_srv.library_counts),
    }
