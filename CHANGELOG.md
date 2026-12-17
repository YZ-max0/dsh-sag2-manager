# Changelog

All notable changes to this project are documented in this file.

## [1.0.0] - 2026-12-17

### Added

- Settings section **SAG2 知识库** (`settings.section`, id `sag2-manager`, order 60).
  - Library chips with document and chunk counts, plus an "全部" chip; the selected chip is the import target.
  - "新建分区" input: a pending library appears as a chip immediately and is selectable before its first document is ingested.
  - Documents list for the selected library (title, library, chunk count).
- Drag-and-drop and multi-file picker import, one upload per file with progress, chunk count and converter shown.
  - HTML5 drag-and-drop; the file is streamed to a temp file, then ingested through the SAG2 venv.
  - Same library + same file title replaces the previous document (same descriptor shape as `sag2_ingest_file`).
- Host routes `GET /sag2-manager/state` and `POST /sag2-manager/import?library=&name=`
  (same-origin, authenticated by default; no anonymous override).
- SAG2 install auto-detection: explicit `config.sag2Home` (authoritative when set) → `SAG2_HOME` → sibling
  `Harness-spaces/sag2` above the plugin directory → `~/Harness-spaces/sag2`; the first candidate whose
  `.venv` Python exists wins. Resolved per request, so an install made after DSH started is picked up.
- Helpers `scripts/state.py` (read-only SQLite listing) and `scripts/ingest.py` (reuses the SAG2 MCP server's
  `_read_document` + `engine()`, so descriptors match the MCP tools exactly).
- UI styled after the DawnUI "Drop Zone" and "Live Tasks" patterns: marching dashed frame that speeds up on
  drag-over and turns solid on success, status rows with spinner/check icons, thin progress bars and pill tags,
  three-tile stats header, reduced-motion support, DSH theme tokens throughout.
- Tests: host route validation and packaging metadata consistency (`node --test`).
