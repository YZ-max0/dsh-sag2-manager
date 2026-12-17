# SAG2 runtime (bundled scaffold)

This directory is the **runtime half outside the DSH plugin** that `dsh-sag2-manager` drives:

| Path | What it is | Committed? |
| --- | --- | --- |
| `server.py` | Local SAG2 MCP server (stdio). Exposes `sag2_search`, `sag2_ingest`, `sag2_ingest_file`, `sag2_import_dir`, `sag2_libraries`, `sag2_stats`. The DSH plugin imports its `_read_document`, `engine()`, `source_id_for()` so imports use the same descriptor shape as the MCP tools. | yes |
| `vendor/sag2/` | Up-stream reranker and SAG2 helper scripts (`local_reranker.py`, `sag2.py`, ...), MIT, from `Zleap-AI/SAG-Benchmark`. | yes |
| `bootstrap.py` | One-shot installer: venv + requirements + ModelScope download of the reranker + import self-check. | yes |
| `requirements.txt` | Python packages and pinned versions the runtime was tested with. | yes |
| `.venv/` | Python 3.12 virtual environment. | no (create it) |
| `models/qwen3-reranker-0.6b/` | `Qwen/Qwen3-Reranker-0.6B` weights (~1.1 GB `safetensors`). | no (download it) |
| `data/sag.db` | SQLite index; created on first ingest. | no |
| `cache/` | Reranker score cache. | no |

## Setup

One command sets everything up (venv, Python packages, reranker weights, import check):

```bash
python sag2/bootstrap.py              # add --cuda cu129 for a CUDA build of torch
python sag2/bootstrap.py --check      # report only, change nothing
```

The script is standard-library Python; it reads the file list of `Qwen/Qwen3-Reranker-0.6B` from the ModelScope API and
downloads each file (skipping files whose size + sha256 already match). To set up a runtime outside the repo, pass
`--home D:\sag2` (and then point the plugin at it with `SAG2_HOME` or `config.sag2Home`).

The same steps manually, from the repository root (or from this directory):

```bash
python -m venv sag2/.venv
# Windows: sag2\.venv\Scripts\python.exe   macOS/Linux: sag2/.venv/bin/python
sag2/.venv/Scripts/python -m pip install -r sag2/requirements.txt
```

`torch` is installed from the default index (CPU) by `requirements.txt`. For a CUDA build install it first:

```bash
sag2/.venv/Scripts/python -m pip install torch --index-url https://download.pytorch.org/whl/cu129
sag2/.venv/Scripts/python -m pip install -r sag2/requirements.txt
```

Then download the reranker weights into `sag2/models/qwen3-reranker-0.6b/`. The directory must contain `model.safetensors`
plus the tokenizer/config files (see `models/` in the model repository `Qwen/Qwen3-Reranker-0.6B` on ModelScope or Hugging Face):

```bash
pip install modelscope
modelscope download --model Qwen/Qwen3-Reranker-0.6B --local_dir sag2/models/qwen3-reranker-0.6b
```

No network is used at runtime: the engine sets `HF_HUB_OFFLINE=1` and `local_files_only=True`.

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `SAG2_HOME` | directory of `server.py` | Runtime root (venv, vendor, model, data all resolved under it). |
| `SAG2_DB` | `<home>/data/sag.db` | SQLite index path. |
| `SAG2_MODEL_DIR` | `<home>/models/qwen3-reranker-0.6b` | Reranker weights. |
| `SAG2_CACHE_DIR` | `<home>/cache` | Score cache. |
| `SAG2_DEVICE` | `auto` (`cuda` if `torch.cuda.is_available()`, then `mps`, else `cpu`) | `cpu` / `cuda` / `auto`. |
| `SAG2_BATCH_SIZE` | `4` | Reranker batch size. |

## Run standalone (MCP)

```bash
sag2/.venv/Scripts/python -X utf8 sag2/server.py
```

It speaks MCP over stdio. Register it in DeepSeek Harness so the agent can call the tools — see
[`docs/SETUP.md`](../docs/SETUP.md#3-register-the-sag2-mcp-server-optional-but-recommended).

## Formats

`markitdown[pdf,docx,xlsx,xls,pptx]` converts PDF/Office files to Markdown; `.md/.markdown/.txt/.rst` are read directly.
The plugin page and the MCP tools share the same reader.

## License

`vendor/sag2/` is MIT-licensed by Zleap Team (see `vendor/sag2/LICENSE`). The rest of this directory is covered by the
repository [LICENSE](../LICENSE). Third-party packages installed into `.venv` keep their own licenses.
