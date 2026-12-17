# Changelog

All notable changes to this project are documented in this file.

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