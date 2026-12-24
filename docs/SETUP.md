# Setup guide

This page lists everything that has to exist **outside** the plugin package for `dsh-sag2-manager` to work:
the Python runtime and model that do the ingestion, the DSH profile entries that load the plugin, and
the plugin's own Host tools `sag2_search` and friends (the old optional MCP row is now legacy).

The plugin itself is plain JavaScript with **no npm dependencies**. Everything below is either built into
DeepSeek Harness, or is the local SAG2 runtime.

## 0. What you need

| Piece | Required? | Tested with | Notes |
| --- | --- | --- | --- |
| DeepSeek Harness Desktop / Web | yes | 0.3.0-rc.3 (plugin API from 0.3.0-rc.2) | Provides `webServer`, `settings.section` slot, React. Other versions untested. |
| Node.js | yes | v24.18.0 | The runtime DSH ships with. `>=22.19` per `package.json` engines. |
| Python | yes | 3.12.3 | 3.11+ is enough for `zleap-sag2` and `mcp`. |
| SAG2 runtime (`sag2/` in this repo, or an existing install) | yes | see §1 | A venv, `server.py`, `vendor/sag2/scripts`, the reranker model, and a SQLite index. |
| NVIDIA GPU + CUDA | optional | RTX 5070, `torch 2.9.0+cu129` | CPU works too; reranking is roughly 10x slower. |
| `modelscope` (or any downloader) | only for the model download | — | Not a runtime dependency. |

## 1. Get the SAG2 runtime (Python side)

The plugin hosts a page and three HTTP routes; it does not re-implement the knowledge base. Reading the index and
ingesting documents is done by `scripts/state.py` and `scripts/ingest.py`, which run under the runtime's
**own Python venv** and reuse `sag2/server.py` (`_read_document`, `engine()`, `source_id_for()`).

### Option A — use the scaffold in this repository (new install)

The repo carries the runtime code under `sag2/`: `server.py`, `vendor/sag2/scripts/*.py` (MIT, from
`Zleap-AI/SAG-Benchmark`) and a pinned `requirements.txt`. The `.venv/`, model weights and database are **not** committed.

The repo has a self-contained bootstrap script, **`sag2/bootstrap.py`** (Python standard library only — it does not
need `modelscope` installed). From the repository root:

```powershell
python sag2\bootstrap.py              # venv + pip install + download the model + import self-check
python sag2\bootstrap.py --cuda cu129 # install CUDA torch first, then the rest
python sag2\bootstrap.py --check      # health report only; changes nothing
```

What it does, in order:

1. creates `<home>/.venv` with the current Python (needs 3.11+; 3.12.3 was used for reference)
2. runs `pip install -r sag2/requirements.txt` inside that venv (plus the CUDA torch index first when `--cuda` is given)
3. lists `Qwen/Qwen3-Reranker-0.6B` through the ModelScope files API and downloads every blob under
   `<home>/models/qwen3-reranker-0.6b/` (15 entries: `model.safetensors` 1.19 GB, tokenizer files, `1_LogitScore/config.json`).
   Existing files whose size and sha256 match are skipped; each file is written as `*.part`, verified, then renamed.
   `README.md` and `.gitattributes` are skipped.
4. runs an import probe with the venv Python: `mcp`, `zleap.sag2`, `markitdown`, `transformers`, `torch`, `accelerate`,
   `safetensors`, `pptx`, `xlrd`, `openpyxl`, `mammoth`, `pdfminer` — prints the torch version and whether CUDA is visible
5. prints a health report (same output as `--check`)

Useful flags: `--home <dir>` installs a runtime outside the repository (creates the dir; copies `server.py` and
`vendor/sag2/` there if missing; tells you to set `SAG2_HOME` / `config.sag2Home`); `--skip-requirements` creates the venv
without installing; `--skip-pip` reuses an existing venv; `--skip-model` skips the download; `--no-verify` skips the
import probe; `--requirements <file>` / `--endpoint <url>` / `--model-repo <id>` override the defaults.

The same steps done by hand (Windows paths; on macOS/Linux use `sag2/.venv/bin/python`):

```powershell
# 1) virtual environment
python -m venv sag2\.venv

# 2) engine + MCP SDK + document converters
sag2\.venv\Scripts\python.exe -m pip install -r sag2\requirements.txt

# 3) (optional, GPU) install a CUDA build of torch first; see note below
sag2\.venv\Scripts\python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cu129

# 4) reranker weights (~1.1 GB) into sag2\models\qwen3-reranker-0.6b
pip install modelscope
modelscope download --model Qwen/Qwen3-Reranker-0.6B --local_dir sag2\models\qwen3-reranker-0.6b
```

`sag2\requirements.txt` pins the versions the project was tested with:

| Package | Pin | Why |
| --- | --- | --- |
| `zleap-sag2` | `0.4.0` | SAG2 retrieval engine (SQLite FTS5 + BM25 + multi-hop + DPP). Also pulls `aiohttp`, `aiosqlite`, `jieba`, `pydantic`, `sqlalchemy`, `tiktoken`, `tokenizers`, `pyuca`, `regex`, `tzdata`. |
| `mcp` | `2.3.0` | MCP SDK, needed by `server.py` (the plugin's `ingest.py` imports `server.py`, so this is required even if you never register the MCP server). |
| `markitdown[pdf,docx,xlsx,xls,pptx]` | `0.1.10` | Converts PDF / Word / Excel / PowerPoint / CSV to Markdown. The extras install `pdfminer.six`, `pdfplumber`, `mammoth`, `openpyxl`, `python-pptx`, `xlrd`, `pandas`. |
| `torch` | `>=2.6,<3` | Reranker inference. `pip` gives you the CPU build by default; install from the CUDA index (as above) for GPU. `torch 2.9.0+cu129` was used in the reference setup. |
| `transformers` | `5.27.1` | Loads the Qwen3 reranker (causal LM with a yes/no logit head). `4.51`+ also works upstream; the pin is what was tested. |
| `accelerate` | `1.16.0` | Required by `transformers` for device placement / `from_pretrained` with `device`. |
| `safetensors` | `0.8.0` | Weight format of the reranker model. |

Environment after step 1–4:

```
sag2/
  server.py                       # MCP server (stdio) — committed
  bootstrap.py                    # one-shot runtime installer — committed
  vendor/sag2/scripts/*.py        # upstream scripts (MIT) — committed
  requirements.txt                # committed
  .venv/                          # created in step 1 — NOT committed
  models/qwen3-reranker-0.6b/     # downloaded in step 4 — NOT committed
  data/sag.db                     # created on first ingest — NOT committed
  cache/                          # reranker score cache — NOT committed
```

The model directory must contain `model.safetensors`, `config.json`, `tokenizer.json`, `tokenizer_config.json`,
`vocab.json`, `merges.txt`, `chat_template.jinja` etc. — i.e. a complete model repository checkout. The engine loads it
with `local_files_only=True` and `HF_HUB_OFFLINE=1`; **no network access happens at runtime**.

### Option B — you already have a SAG2 install elsewhere

An existing directory works as long as it has the same shape:

```
<your-sag2-home>/
  server.py
  vendor/sag2/scripts/...
  .venv/Scripts/python.exe        # Windows; .venv/bin/python on macOS/Linux
  models/qwen3-reranker-0.6b/...
  data/sag.db
```

For example, an install at `D:\Harness-spaces\sag2` laid out next to the plugin source tree is found automatically
(see §2.3). If it lives anywhere else, either set the `SAG2_HOME` environment variable for the DSH process or set
`config.sag2Home` for the plugin (§2.4).

## 2. Install the plugin into DeepSeek Harness

Pick one of the three ways. All of them end in the same place: a dependency on `dsh-sag2-manager`, an entry in
`dsh.profile.bundles`, and the plugin row from `cordis.patch.yml`.

### 2.1 Via the DSH CLI (recommended)

**Fully quit DeepSeek Harness first**, then:

```powershell
# from GitHub
dsh plugin --profile desktop add github:YZ-max0/dsh-sag2-manager

# or from a local clone
dsh plugin --profile desktop add file:D:/Harness-spaces/插件管理/dsh-sag2-manager
```

`dsh plugin` forwards its arguments to `pnpm` in the profile directory. Replace `desktop` with the profile you use
(this is the desktop app's default profile). It adds the package to `dependencies` and enables the bundle.

### 2.2 Manually (what the CLI does, in case you cannot use it)

The desktop profile is at `%USERPROFILE%\.dsh\profiles\desktop\` (e.g. `C:\Users\you\.dsh\profiles\desktop`).
Its `package.json` looks like this — note the two entries:

```jsonc
{
  "dependencies": {
    // 1) dependency pointing at the plugin source
    "dsh-sag2-manager": "file:D:/Harness-spaces/插件管理/dsh-sag2-manager"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        // 2) enable the bundle in the profile
        "dsh-sag2-manager"
      ]
    }
  }
}
```

Then make the package resolvable from the profile: either run `pnpm install` in the profile directory, or create a
directory junction (Windows) / symlink so `profiles\desktop\node_modules\dsh-sag2-manager` points at the checkout:

```powershell
New-Item -ItemType Junction -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-sag2-manager" `
         -Target "D:\Harness-spaces\插件管理\dsh-sag2-manager"
```

Then restart DeepSeek Harness completely. The `cordis.patch.yml` inside this package inserts the plugin row
(`id: sag2-manager`, `name: 'dsh-sag2-manager'`) automatically when the bundle loads.

> **Windows note:** do not rewrite the profile's `package.json` / `cordis.patch.yml` with PowerShell `Set-Content` /
> `Out-File` or `ConvertTo-Json`. On machines with a file-encryption filter driver those writes can turn the files
> into an encrypted container that DSH cannot parse. Prefer the CLI; if you must edit by hand, use an editor that
> writes plain UTF-8, and verify afterwards that Node can `JSON.parse` the file and that it starts with `{`.

### 2.3 How the plugin finds the SAG2 runtime

On every request the host half resolves the runtime directory again (so a runtime installed after DSH started is
picked up without a reload). Candidates, first match wins:

| Order | Candidate | Example |
| --- | --- | --- |
| 1 | `config.sag2Home` — **authoritative when set** (no probing) | `D:\Harness-spaces\sag2` |
| 2 | `SAG2_HOME` environment variable of the DSH process | `D:\Harness-spaces\sag2` |
| 3 | `sag2/` bundled inside the plugin package | `…/dsh-sag2-manager/sag2` |
| 4 | `<repo>/lib/../../../sag2` — a `sag2` folder next to the plugins' parent | `D:\Harness-spaces\sag2` when the plugin is `D:\Harness-spaces\插件管理\dsh-sag2-manager` |
| 5 | `<repo>/lib/../../../Harness-spaces/sag2` | `D:\Harness-spaces\Harness-spaces\sag2` |
| 6 | `~/Harness-spaces/sag2` | `%USERPROFILE%\Harness-spaces\sag2` |

A candidate only counts if its `.venv` Python exists (`<home>\.venv\Scripts\python.exe` on Windows,
`<home>/.venv/bin/python` elsewhere). If none matches, the page shows
`找不到本地 SAG2 的 Python：<path>（尝试过：…）请在插件配置里设置 sag2Home…` — that tells you exactly which paths were tried.

The SQLite index path defaults to `<home>/data/sag.db`; the `SAG2_DB` environment variable overrides it (used by
this repo's tests to point at a temporary database).

### 2.4 Optional config: pin the runtime path

Only needed if auto-detection picks the wrong place (e.g. you have two runtimes). In the profile's `cordis.patch.yml`,
give the plugin row a config (or edit `config:` in this package's own `cordis.patch.yml` before installing):

```yaml
- insert:
    - id: sag2-manager
      name: 'dsh-sag2-manager'
      config:
        sag2Home: 'D:\Harness-spaces\sag2'
```

`sag2Home` accepts either slash style on Windows (`D:/Harness-spaces/sag2` works too). When set, no other candidate
is tried.

### 2.5 Restart and check

Bundle changes only take effect after a **full restart** of the desktop app (quit from the tray as well; the Web
UI at `http://127.0.0.1:<port>` is served by the same process). After restarting:

1. Open **Settings** → the section **SAG2 知识库** appears (registered at `order: 60`).
2. The header should show `索引：<home>\data\sag.db · N 个分区 · M 篇文档 · K 块`.
3. The "刷新" button re-reads the index.

You can also check the host route directly — it is protected by DSH's normal login, so an unauthenticated
`curl` returning `401` means the route **is** mounted (the server rejects anonymous callers); a `404` means the
bundle is not loaded:

```powershell
Invoke-WebRequest http://127.0.0.1:61234/sag2-manager/state -UseBasicParsing
# 200 {"ok":true,"dbPath":"…","libraries":[…],"documents":[…]}  — from a logged-in context
# 401 — route exists, needs auth;  404 — plugin not loaded (check bundles + restart)
```

(The port changes per launch; see the Web GUI URL in DSH.)

## 3. MCP server (legacy; the DSH plugin now registers the tools itself)

As of plugin 1.3.0 the six tools `sag2_search` / `sag2_ingest` / `sag2_ingest_file` / `sag2_import_dir` /
`sag2_libraries` / `sag2_stats` are **Host tools registered by the plugin** — installing the plugin is enough, no MCP row
is needed for DSH. They run in the plugin's long-lived worker (`scripts/worker.py`), started when the plugin is applied.
Host tools are what make the per-conversation library picker real: only a Host tool sees the calling session id
(`exec.agent.id`).

The MCP server (`sag2/server.py`) is kept for third-party MCP clients. If you still have the old `mcp-sag2` row from
earlier versions, set `disabled: true` on it — otherwise both tool sets exist (names collide in the model's eyes) and
the reranker model is loaded twice (two Python processes, ~1.2 GB each).

### Legacy: MCP row (only for non-DSH MCP clients, or plugin < 1.3.0)

Prerequisite: the `@deepseek-ai/dsh-mcp-client` package is present in the profile dependencies (it is built in for the
desktop profile at version `0.3.0-rc.2`). Append to `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml`:

```yaml
- insert:
    - id: mcp-sag2
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: sag2
        transport: stdio
        command: 'D:\Harness-spaces\sag2\.venv\Scripts\python.exe'
        args:
          - 'D:\Harness-spaces\sag2\server.py'
        cwd: 'D:\Harness-spaces\sag2'
        env:
          PYTHONUTF8: '1'
          PYTHONIOENCODING: 'utf-8'
          HF_HUB_OFFLINE: '1'
        startupTimeoutMs: 120000
        toolCallTimeoutMs: 300000
```

Adjust the three paths to your runtime home (§1). Notes:

- `env.PYTHONUTF8: '1'` matters on Windows: without UTF-8 mode `zleap.sag2` imports can fail with a GBK
  `UnicodeDecodeError` when it reads its bundled `unicode61.json`. The plugin's own helper spawns pass `-X utf8`, so the
  page is fine without this, but `server.py` run straight from the config needs the variable.
- `HF_HUB_OFFLINE: '1'` keeps the reranker load offline (the scripts set it too, this is belt and braces).
- `startupTimeoutMs: 120000` covers the first model load on a cold GPU; `toolCallTimeoutMs: 300000` covers long searches.
- With the MCP row the tools appear as `mcp__sag2__sag2_search` etc. — do not keep this row alongside plugin ≥ 1.3.0.
- The five document/session/delete routes and the worker are described in §4 and in README.

### Codex (MCP client)

Codex can reuse the same `sag2/server.py` MCP server and the same runtime home; there is no second backend.
In this repository's runtime layout (`D:\Harness-spaces\sag2`):

```powershell
$home = 'D:\Harness-spaces\sag2'
codex mcp add sag2 `
  --env PYTHONUTF8=1 --env PYTHONIOENCODING=utf-8 `
  --env HF_HUB_OFFLINE=1 --env HF_HUB_DISABLE_TELEMETRY=1 `
  --env "SAG2_HOME=$home" `
  -- "$home\.venv\Scripts\python.exe" -X utf8 "$home\server.py"
```

Check with `codex mcp list` / `codex mcp get sag2`; remove with `codex mcp remove sag2`. The equivalent
`%USERPROFILE%\.codex\config.toml` section is:

```toml
[mcp_servers.sag2]
command = 'D:\Harness-spaces\sag2\.venv\Scripts\python.exe'
args = ["-X", "utf8", 'D:\Harness-spaces\sag2\server.py']

[mcp_servers.sag2.env]
HF_HUB_DISABLE_TELEMETRY = "1"
HF_HUB_OFFLINE = "1"
PYTHONIOENCODING = "utf-8"
PYTHONUTF8 = "1"
SAG2_HOME = 'D:\Harness-spaces\sag2'
```

The six `sag2_*` tools are exposed under the Codex `sag2` MCP server. Running DSH and Codex at the same time loads
one Qwen3-Reranker per process (double memory/VRAM); this is a known limit of sharing the same runtime directory.

## 4. How the pieces talk to each other

```
┌──────────────────────── DeepSeek Harness (Node process) ────────────────────────┐
│  Browser half (lib/client.js)                                                   │
│    settings.section "SAG2 知识库"  ──fetch──▶  Host half (lib/index.js)         │
│    conversation.input.left 会话选择器 ─fetch─▶   │  + 6 Host tools (exec.agent.id)│
│                                                   │                             │
│    state/import/libraries/libraries-delete/       │ JSON lines over stdio       │
│    documents-delete/session                       ▼                             │
│                                        scripts/worker.py (long-lived)           │
│                                          ├─ scripts/sag2_ops.py                 │
│                                          └─ server.py engine()                  │
│    scripts/state.py (one-shot, read-only sqlite) for state listing & session    │
└──────────────────────────────────────────────────────────────────────────────────┘
Legacy: MCP row ── stdio JSON-RPC ──▶ sag2/server.py (same venv/DB, no session id)
```

- The worker, the one-shot `state.py` helper and the legacy MCP server use the same Python venv and the same `data/sag.db`.
- A library (分区) is the `creator_id` field of a SAG2 source descriptor; the plugin lists it verbatim.
- `POST /sag2-manager/libraries { name }` registers an empty library by writing the name to `<home>/data/libraries.json`
  (sorted, deduplicated, written via a temp file + rename). `GET /sag2-manager/state` merges those names into
  `libraries` with `documents: 0, chunks: 0`. Once a document is imported there, the SAG2 row supplies the counts and
  the name stays in the registry (no duplicate chip). The registry is a plain JSON file: deleting it removes only empty,
  never-used names.
- The document title is the file name without its extension. `source_id` is `<library>/<sha1(title)[:12]>`, so importing
  a file with the same name into the same library **replaces** the previous document (same as MCP `sag2_ingest_file`).
- The upload is streamed into the OS temp dir (`sag2-manager-*`), ingested, then deleted. Nothing is written into the
  plugin directory or the profile.
- `POST /sag2-manager/documents/delete` checks the source belongs to the named library (`creator_id`), then calls
  `DataEngine.delete_source`. That is a soft delete: `sag2_sources.active_version` is cleared and the row stays; both
  `state.py` and `library_counts()` skip rows with a null `active_version`. Deleted chunk rows are not vacuumed, so
  `sag.db` never shrinks — only a rebuilt index reclaims the space.
- `POST /sag2-manager/libraries/delete { name }` deletes every active source of that library, removes the name from
  `data/libraries.json` and strips it from every session entry in `data/sessions.json`. `default` can be deleted too.
- `GET|POST /sag2-manager/session` reads/writes `data/sessions.json` (`{version:1,sessions:{<sessionId>:[names]}}`, max
  500 entries, atomic tmp+rename, per-home lock). No record → `inherited: true` (all libraries); an empty array is a
  real choice (search nothing).
- The worker executes ops concurrently (`asyncio` loop on a background thread) while the main thread reads stdin. This
  matters on Windows: a thread blocked in stdin `readline` deadlocks a concurrent first `import torch`, so `torch` and
  `transformers` are imported eagerly on the main thread before the first read.

## 5. Environment variables

Read by the runtime (`sag2/server.py`, `scripts/state.py`):

| Variable | Default | Meaning |
| --- | --- | --- |
| `SAG2_HOME` | directory of `server.py` | Runtime root. Also used by the plugin's home resolution (§2.3). |
| `SAG2_DB` | `<home>/data/sag.db` | SQLite index path. |
| `SAG2_MODEL_DIR` | `<home>/models/qwen3-reranker-0.6b` | Reranker weights. |
| `SAG2_CACHE_DIR` | `<home>/cache` | Reranker score cache. |
| `SAG2_DEVICE` | `auto` | `cpu` / `cuda` / `auto` (`cuda` when `torch.cuda.is_available()`, else `mps`, else `cpu`). |
| `SAG2_BATCH_SIZE` | `4` | Reranker batch size. |

Set them in the environment of the DSH process, or for the MCP server inside the `env:` block of its config row (§3).

## 6. File formats

| Input | Handled by | Installed via |
| --- | --- | --- |
| `.md .markdown .txt .rst` | direct UTF-8 read | — |
| `.pdf` | `markitdown` → `pdfminer.six` / `pdfplumber` | `pdf` extra |
| `.docx` | `markitdown` → `mammoth` | `docx` extra |
| `.xlsx` | `markitdown` → `openpyxl` + `pandas` | `xlsx` extra |
| `.xls` | `markitdown` → `xlrd` + `pandas` | `xls` extra |
| `.pptx` | `markitdown` → `python-pptx` | `pptx` extra |
| `.csv` | `markitdown` | built in |

The plugin page's file picker accepts those extensions; the host rejects anything else with HTTP 400 before touching
the runtime. Uploads are capped at **200 MB per file**, and a single request (convert + embed) times out after
**300 seconds**. Files are uploaded one at a time, in the order they were dropped. Tool calls have their own timeouts
(120 s for search/ingest, 300 s for `sag2_import_dir`, 30 s for libraries/stats).

Scanned (image-only) PDFs have no text layer — `markitdown` cannot extract them and ingestion fails with
`markitdown produced no text for <name>`. OCR is out of scope.

## 7. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `读取失败：找不到本地 SAG2 的 Python：…（尝试过：…）` | None of the candidate homes has `.venv` Python | Install the runtime (§1), or set `sag2Home` / `SAG2_HOME` (§2.4). The message lists every path tried. |
| `读取失败：无法启动 SAG2 的 Python：spawn … ENOENT` | `sag2Home` points at a directory whose `.venv` is missing | Check the folder; create the venv in it (`python -m venv .venv`). |
| `UnicodeDecodeError: 'gbk' codec can't decode byte …` when using MCP tools | `server.py` started without UTF-8 mode | Add `PYTHONUTF8: '1'` (and `PYTHONIOENCODING: 'utf-8'`) to the MCP row's `env`, see §3. |
| `ImportError: No module named pptx` / `xlrd` on `.pptx` / `.xls` | `markitdown` installed without those extras | `pip install "markitdown[pptx,xls]==0.1.10"` in the runtime venv. |
| Settings shows no **SAG2 知识库** section | Bundle not enabled or DSH not fully restarted | Check `dsh.profile.bundles` contains `dsh-sag2-manager`, the junction exists, then quit from the tray and start again (§2.5). |
| `/sag2-manager/state` returns 404 | Route not mounted → bundle not loaded | Same as above. 401 is expected without the DSH session cookie. |
| First load is slow | Model is loaded lazily on the first search, not by the page | Page reads sqlite only (~1–2 s for venv + zleap import). Searches via MCP take ~11 s cold on GPU. |
| `torch.cuda.is_available()` is False though a GPU exists | `pip` installed the CPU wheel | Reinstall torch from the CUDA index (§1), or accept CPU speed. |
| Import of a big file times out | 300 s helper timeout | Split the document; PDFs with thousands of pages will exceed it. |
| Page says `已导入 0 / N` | Each failed row shows its own error in red | Read the row text (unsupported format, empty file, no text layer, …). |

## 8. Updating and uninstalling

```powershell
# update to the latest github version
dsh plugin --profile desktop remove dsh-sag2-manager
dsh plugin --profile desktop add github:YZ-max0/dsh-sag2-manager
# restart DSH completely

# uninstall
dsh plugin --profile desktop remove dsh-sag2-manager
```

Uninstalling the plugin leaves the SAG2 runtime (venv, model, `data/sag.db` with your documents) untouched — delete
that directory yourself if you no longer need it. If you added the MCP row, remove the `mcp-sag2` insert from the
profile's `cordis.patch.yml` as well, then restart.

## 9. Security and data notes

- All seven routes are same-origin and go through DSH's default `webServer` authentication. The plugin does not add any
  anonymous or CORS override. The Host tools are only callable by the model through DSH's registry; deletion is NOT
  exposed as a tool.
- Only the settings page can delete; `sag2_search` explicit `library` overrides the conversation selection for that one
  call, without changing what is stored.
- Library names are limited to 80 characters and may not contain `/`, `\` or NUL. File names are reduced to their base
  name, must have one of the supported extensions, and are written inside a fresh per-upload temp directory.
- Nothing is sent off the machine: the reranker is local and loaded offline, `markitdown` runs without an LLM client.
- The plugin reads `data/sag.db` only through `state.py` (opened read-only, `mode=ro`). Writes go through SAG2's own
  `DataEngine.ingest` in `scripts/ingest.py`.
- The index, model weights and your documents are not part of this repository.
