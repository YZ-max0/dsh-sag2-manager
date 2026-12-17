# Changelog

All notable changes to this project are documented in this file.

## [1.3.0] - 2026-12-17

### Added

- Delete one document from the settings page (trash button per row, inline confirmation). Uses the SAG2 engine
  `delete_source` (soft delete: `active_version` cleared); `scripts/state.py` and `library_counts()` now skip those rows.
- Delete a library: deactivates every document in it and removes the name from `data/libraries.json` and from
  every session selection. `default` can be deleted too.
- Session knowledge picker in the composer tool row (`conversation.input.left`, id `sag2-session-knowledge`):
  tick which libraries this conversation searches; saved immediately to `<home>/data/sessions.json`; empty selection
  means "search nothing". Modelled on the RAGFlow plugin's session picker.
- Six Host tools `sag2_search` / `sag2_ingest` / `sag2_ingest_file` / `sag2_import_dir` / `sag2_libraries` / `sag2_stats`,
  replacing the MCP server for DSH. `sag2_search` scopes by the calling session (`exec.agent.id`) unless `library` is given,
  and reports `libraries_used` / `scope_source`.
- Long-lived Python worker (`scripts/worker.py`, JSON lines over stdio) started when the plugin is applied; page imports
  and tool calls share it, so model loading happens once on first search. Mutating ops are serialized; searches run concurrently.
- `scripts/sag2_ops.py`: shared engine operation functions (search with multiple libraries, ingest, delete, stats).

### Changed

- `sag2/server.py` `library_counts()` ignores soft-deleted sources (active_version null).
- New routes: `POST /sag2-manager/libraries/delete`, `POST /sag2-manager/documents/delete`, `GET|POST /sag2-manager/session`.
- Profile note: disable the `mcp-sag2` row when upgrading, otherwise both tool sets exist and the reranker loads twice.
- README/docs spell out the known limits: soft delete leaves chunk rows behind (`sag.db` does not shrink); a same-name
  file in the same library silently replaces the old document; the page's refresh/state reads still spawn the one-shot
  `scripts/state.py` (0.3–2 s) instead of using the worker.

## [1.2.1] - 2026-12-17

### Fixed

- New-library button could stay disabled because `disabled` was derived from the controlled input state
  (`newLibrary`). Under React 19 in the DSH renderer, IME composition / event quirks could leave that state
  empty, so the button never became clickable.
- The name field is now an uncontrolled input read via `ref` at submit time; the button is only disabled while a
  create request is in flight, and an empty submit shows "请输入分区名" inline instead of being silently blocked.
- Enter that confirms an IME candidate (isComposing / keyCode 229) is ignored; plain Enter submits.

## [1.2.0] - 2026-12-17

### Fixed

- Creating a library now works across reloads. Previously "新建分区" only kept the name in React state and the
  chip disappeared on any `load()` (a refresh or the reload after an import).
- New partitions are persisted on the host: `POST /sag2-manager/libraries { name }` stores the name in
  `<home>/data/libraries.json` (dedup, temp-file + rename, per-home lock) and `GET /sag2-manager/state` merges
  registered names with `documents: 0, chunks: 0` so an empty library stays visible after a refresh/restart.
- The new-library input now shows the host error inline, disables the button while creating, and only selects/clears
  the input after the host confirms.
- Host validates the name (no `/`, `\`, NUL; <= 80 chars; not `.`/`..`) and returns 400 for bad JSON/empty name.

### Tests

- Host tests for `POST /libraries`: register, duplicate (`created: false`), state merge, invalid name, bad JSON,
  missing body, wrong method.
- `sag2/server.py` `library_counts()` now merges `<db dir>/libraries.json`, so the MCP tools `sag2_libraries`
  and `sag2_stats` also report empty libraries created from the plugin page (documents: 0).
- `sag2/server.py` in the repository is kept in sync with the reference runtime.

## [1.1.0] - 2026-12-17

### Added

- `sag2/bootstrap.py`: one-shot setup of the local SAG2 runtime (outside the DSH plugin).
  - Creates `sag2/.venv` with the current Python (>= 3.11).
  - Installs `sag2/requirements.txt`; `--cuda cu129` installs a CUDA build of torch first.
  - Downloads `Qwen/Qwen3-Reranker-0.6B` through the ModelScope files API into `sag2/models/qwen3-reranker-0.6b`
    (stdlib only, no `modelscope` package needed; skips files whose size + sha256 already match, writes `*.part`
    then renames after verification).
  - Runs an import probe (engine, MCP SDK, converters, torch/transformers/accelerate) and prints a health report.
  - `--check` reports what is present/missing without changing anything; `--home` sets up a runtime outside the
    repo and copies `server.py` + `vendor/sag2/` there; `--skip-pip` / `--skip-requirements` / `--skip-model` /
    `--no-verify` allow running the stages separately.
- `npm run setup:sag2` shorthand for `python sag2/bootstrap.py`.
- README and `docs/SETUP.md` now lead with the bootstrap command; the manual steps remain as an alternative.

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