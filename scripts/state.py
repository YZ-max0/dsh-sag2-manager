"""Read-only summary of the local SAG2 index for the DSH plugin page.

Usage: python state.py <sag2Home>
Prints one JSON line: {ok, dbPath, libraries:[{name,documents,chunks}], documents:[...]}
"""
from __future__ import annotations

import json
import os
import sqlite3
import sys
from pathlib import Path


def main() -> int:
    home = Path(sys.argv[1] if len(sys.argv) > 1 else os.environ.get("SAG2_HOME", ".")).resolve()
    override = os.environ.get("SAG2_DB", "").strip()
    db = Path(override).expanduser() if override else home / "data" / "sag.db"
    payload = {"ok": True, "dbPath": str(db), "libraries": [], "documents": []}
    if not db.exists():
        print(json.dumps(payload, ensure_ascii=False))
        return 0
    try:
        conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        conn.row_factory = sqlite3.Row
        try:
            rows = conn.execute(
                "select s.id, s.descriptor, s.active_version from sag2_sources s"
            ).fetchall()
            counts = {}
            for row in rows:
                version = row["active_version"]
                if version is None:
                    continue
                counts[version] = conn.execute(
                    "select count(*) from sag2_chunks where version_id = ?", (version,)
                ).fetchone()[0]
            libs: dict[str, dict] = {}
            for row in rows:
                # deleted documents keep their row with active_version cleared; they are gone
                if row["active_version"] is None:
                    continue
                descriptor = json.loads(row["descriptor"]) if row["descriptor"] else {}
                library = descriptor.get("creator_id") or "default"
                title = descriptor.get("title") or ""
                chunks = counts.get(row["active_version"], 0)
                lib = libs.setdefault(library, {"name": library, "documents": 0, "chunks": 0})
                lib["documents"] += 1
                lib["chunks"] += chunks
                payload["documents"].append({
                    "sourceId": descriptor.get("source_id") or row["id"],
                    "title": title,
                    "library": library,
                    "chunks": chunks,
                })
            payload["libraries"] = sorted(libs.values(), key=lambda item: item["name"].lower())
            payload["documents"].sort(key=lambda item: (item["library"].lower(), item["title"].lower()))
        finally:
            conn.close()
    except Exception as exc:  # noqa: BLE001 - report to the plugin page as JSON
        payload = {"ok": False, "error": f"{type(exc).__name__}: {exc}", "dbPath": str(db)}
    print(json.dumps(payload, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())