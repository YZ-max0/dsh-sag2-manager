"""Local SAG2 MCP server: zleap-sag2 0.4.0 engine + Qwen3-Reranker-0.6B local scorer.

stdio MCP server. Text/markdown documents are ingested into a local SQLite
database; search uses the SAG2 multi-hop pipeline (SQLite FTS5 + BM25 +
term expansion + DPP) with the local Qwen reranker replacing the JEV scorer.

Environment:
  SAG2_HOME        base dir (default: directory of this file)
  SAG2_DB          sqlite path (default: <home>/data/sag.db)
  SAG2_MODEL_DIR   local Qwen3-Reranker weights (default: <home>/models/qwen3-reranker-0.6b)
  SAG2_CACHE_DIR   reranker response cache (default: <home>/cache)
  SAG2_DEVICE      auto | cpu | cuda (default: auto)
  SAG2_BATCH_SIZE  reranker batch size (default: 4)
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import sqlite3
import sys
from pathlib import Path

HOME = Path(os.environ.get("SAG2_HOME", str(Path(__file__).resolve().parent)))
VENDOR = HOME / "vendor" / "sag2" / "scripts"
if str(VENDOR) not in sys.path:
    sys.path.insert(0, str(VENDOR))
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

DB_PATH = Path(os.environ.get("SAG2_DB", str(HOME / "data" / "sag.db")))
MODEL_DIR = Path(os.environ.get("SAG2_MODEL_DIR", str(HOME / "models" / "qwen3-reranker-0.6b")))
CACHE_DIR = Path(os.environ.get("SAG2_CACHE_DIR", str(HOME / "cache")))
DEVICE = os.environ.get("SAG2_DEVICE", "auto")
BATCH_SIZE = int(os.environ.get("SAG2_BATCH_SIZE", "4"))
DATA_SOURCE = "local"

from mcp.server.mcpserver import MCPServer
from zleap.sag2 import DataEngine, EngineConfig, RelationalConfig, SearchOptions, SearchRequest, SearchScope


class LazyLocalScorer:
    """Builds the Qwen reranker on first search, then delegates to upstream LocalScorer."""

    def __init__(self):
        self._inner = None
        self._lock = asyncio.Lock()

    async def _get(self):
        if self._inner is None:
            async with self._lock:
                if self._inner is None:
                    from local_reranker import LocalReranker, LocalScorer

                    def build():
                        engine = LocalReranker(MODEL_DIR, "qwen", "transformers", DEVICE, BATCH_SIZE)
                        return LocalScorer(engine, CACHE_DIR / "responses")

                    self._inner = await asyncio.to_thread(build)
        return self._inner

    async def score(self, query, candidates, evidence):
        inner = await self._get()
        return await inner.score(query, candidates, evidence)


ENGINE: DataEngine | None = None
ENGINE_LOCK = asyncio.Lock()
SCORER = LazyLocalScorer()


async def engine() -> DataEngine:
    global ENGINE
    if ENGINE is None:
        async with ENGINE_LOCK:
            if ENGINE is None:
                DB_PATH.parent.mkdir(parents=True, exist_ok=True)
                cfg = EngineConfig(relational=RelationalConfig(path=str(DB_PATH)))
                eng = DataEngine(cfg, data_source_id=DATA_SOURCE, scorer=SCORER)
                await eng.start()
                ENGINE = eng
    return ENGINE


def source_id_for(library: str, title: str) -> str:
    digest = hashlib.sha1(title.encode("utf-8")).hexdigest()[:12]
    return f"{library}/{digest}"


TEXT_SUFFIXES = {".md", ".markdown", ".txt", ".rst"}
CONVERT_SUFFIXES = {".pdf", ".docx", ".xlsx", ".xls", ".pptx", ".csv"}
SUPPORTED_SUFFIXES = TEXT_SUFFIXES | CONVERT_SUFFIXES


def _read_document(path: Path):
    """Return (text, converter). Plain text/markdown is read directly; PDF/Office
    go through markitdown (installed in this venv)."""
    suffix = path.suffix.lower()
    if suffix in TEXT_SUFFIXES:
        return path.read_text(encoding="utf-8", errors="replace"), "utf-8"
    if suffix not in CONVERT_SUFFIXES:
        raise ValueError(f"unsupported file type: {suffix or path.name}")
    from markitdown import MarkItDown

    result = MarkItDown().convert(str(path))
    text = getattr(result, "text_content", None)
    if not isinstance(text, str) or not text.strip():
        raise ValueError(f"markitdown produced no text for {path.name}")
    return text, f"markitdown {suffix.lstrip(chr(46))}"


def library_counts() -> dict[str, int]:
    """Document counts per library, including registered empty libraries.

    `data/libraries.json` is the same registry the DSH plugin page writes when the user
    creates a library before importing anything into it.
    """
    counts: dict[str, int] = {}
    registry = DB_PATH.parent / "libraries.json"
    try:
        names = json.loads(registry.read_text(encoding="utf-8")).get("libraries") or []
        for name in names:
            if isinstance(name, str) and name.strip():
                counts[name.strip()] = 0
    except (OSError, ValueError, AttributeError):
        pass
    if not DB_PATH.exists():
        return counts
    conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    try:
        for (descriptor,) in conn.execute("select descriptor from sag2_sources where active_version is not null"):
            try:
                lib = json.loads(descriptor).get("creator_id") or "default"
            except Exception:
                lib = "default"
            counts[lib] = counts.get(lib, 0) + 1
        return counts
    finally:
        conn.close()


server = MCPServer(
    name="sag2",
    instructions=(
        "Local SAG2 knowledge base (SQLite FTS5 + BM25 + multi-hop expansion, "
        "scored by a local Qwen3-Reranker-0.6B; no network). "
        "Standing rule: whenever a user question may be answered from the team's own "
        "documents (requirements, specs, criteria, manuals, handbooks, meeting notes, "
        "patents, spreadsheets, any local file they mention), call sag2_search BEFORE "
        "answering from general knowledge, and say which document the answer comes from. "
        "Do this on your own initiative - the user should not have to ask you to search. "
        "If sag2_libraries is empty, say so instead of guessing. "
        "Use sag2_search to retrieve passages, sag2_ingest to add text, sag2_ingest_file "
        "for a local file (.md/.markdown/.txt/.rst, or .pdf/.docx/.xlsx/.xls/.pptx/.csv "
        "via markitdown), sag2_import_dir for a whole folder, sag2_libraries to list "
        "libraries, sag2_stats for index status."
    ),
)


@server.tool()
async def sag2_search(query: str, library: str = "", top_k: int = 8, max_hops: int = 2, candidate_k: int = 30) -> str:
    """Search the local SAG2 knowledge base. `library` empty searches every library.

    candidate_k caps the BM25 candidate pool scored by the local reranker (GPU: ~0.02s each; CPU: ~0.14s each).
    """
    eng = await engine()
    scope = SearchScope(
        data_source_ids=(DATA_SOURCE,),
        creator_ids=(library,) if library else None,
    )
    request = SearchRequest(
        query=query,
        scope=scope,
        options=SearchOptions(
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
    return json.dumps(
        {"query": query, "library": library or "*", "count": len(hits), "hits": hits,
         "elapsed_ms": round(result.elapsed_ms, 1)},
        ensure_ascii=False,
    )


@server.tool()
async def sag2_ingest(text: str, title: str, library: str = "default") -> str:
    """Add or replace a document. Same title in the same library replaces the old text."""
    eng = await engine()
    library = (library or "default").strip() or "default"
    descriptor = {
        "source_type": "text",
        "title": title,
        "creator_id": library,
        "source_id": source_id_for(library, title),
    }
    ref = await eng.ingest(text, descriptor=descriptor)
    return json.dumps(
        {"source_id": ref.source_id, "library": library, "chunks": len(ref.chunk_ids),
         "version_id": ref.version_id},
        ensure_ascii=False,
    )


@server.tool()
async def sag2_ingest_file(path: str, library: str = "", title: str = "") -> str:
    """Ingest one local file (.md/.markdown/.txt/.rst, or .pdf/.docx/.xlsx/.xls/.pptx/.csv via markitdown).
    `library` defaults to the folder name."""
    eng = await engine()
    file_path = Path(path).expanduser().resolve()
    if not file_path.is_file():
        return json.dumps({"error": f"file not found: {file_path}"}, ensure_ascii=False)
    lib = (library or file_path.parent.name or "default").strip() or "default"
    doc_title = title or file_path.stem
    try:
        text, converter = await asyncio.to_thread(_read_document, file_path)
    except Exception as exc:  # noqa: BLE001 - report unsupported/broken files as JSON
        return json.dumps({"error": f"{type(exc).__name__}: {exc}", "file": str(file_path)}, ensure_ascii=False)
    descriptor = {
        "source_type": "text",
        "title": doc_title,
        "creator_id": lib,
        "source_id": source_id_for(lib, doc_title),
    }
    ref = await eng.ingest(text, descriptor=descriptor)
    return json.dumps(
        {"source_id": ref.source_id, "library": lib, "title": doc_title,
         "chunks": len(ref.chunk_ids), "converter": converter},
        ensure_ascii=False,
    )


@server.tool()
async def sag2_import_dir(directory: str, library: str = "") -> str:
    """Ingest every supported file under a folder (recursive, one level of libraries).
    Supported: .md/.markdown/.txt/.rst and .pdf/.docx/.xlsx/.xls/.pptx/.csv (markitdown).
    """
    eng = await engine()
    root = Path(directory).expanduser().resolve()
    if not root.is_dir():
        return json.dumps({"error": f"directory not found: {root}"}, ensure_ascii=False)
    files = sorted(p for p in root.rglob("*") if p.is_file() and p.suffix.lower() in SUPPORTED_SUFFIXES)
    imported, errors = [], []
    for f in files:
        rel = f.relative_to(root)
        lib = library or (rel.parts[0] if len(rel.parts) > 1 else root.name) or "default"
        try:
            text, converter = await asyncio.to_thread(_read_document, f)
            descriptor = {
                "source_type": "text",
                "title": f.stem,
                "creator_id": lib,
                "source_id": source_id_for(lib, f.stem),
            }
            ref = await eng.ingest(text, descriptor=descriptor)
            imported.append({"file": str(rel), "library": lib, "chunks": len(ref.chunk_ids), "converter": converter})
        except Exception as exc:  # noqa: BLE001 - report per-file failure
            errors.append({"file": str(rel), "error": f"{type(exc).__name__}: {exc}"})
    return json.dumps({"imported": imported, "errors": errors, "total": len(imported)}, ensure_ascii=False)


@server.tool()
async def sag2_libraries() -> str:
    """List libraries (folders/topics) with their document counts."""
    counts = await asyncio.to_thread(library_counts)
    return json.dumps(
        {"libraries": [{"name": k, "documents": v} for k, v in sorted(counts.items())]},
        ensure_ascii=False,
    )


@server.tool()
async def sag2_stats() -> str:
    """Show index status: database path, chunk count, provider, reranker state."""
    eng = await engine()
    health = await eng.health()
    payload = {
        "db": str(DB_PATH),
        "model_dir": str(MODEL_DIR),
        "model_loaded": SCORER._inner is not None,
        "health": health.model_dump(),
        "libraries": await asyncio.to_thread(library_counts),
    }
    return json.dumps(payload, ensure_ascii=False, default=str)


def main() -> None:
    server.run(transport="stdio")


if __name__ == "__main__":
    main()
