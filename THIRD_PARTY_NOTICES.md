# Third-party notices

`dsh-sag2-manager` itself is MIT licensed (see [LICENSE](./LICENSE)).
It runs inside DeepSeek Harness and depends on the following third-party software and data.
None of these are bundled in this repository except where noted under "Bundled source".

## Bundled source

| Component | Where | License | Copyright |
| --- | --- | --- | --- |
| SAG-Benchmark scripts (`vendor/sag2/scripts/*.py`, `sag2.py`, `chunking.py`, `local_reranker.py`, `model_api.py`, `sag2_rank.py`, `search_local.py`) | `sag2/vendor/sag2/` | MIT | Copyright (c) 2026 Zleap Team — upstream `Zleap-AI/SAG-Benchmark`; the `LICENSE` file is kept next to the scripts. |

The SAG2 MCP server (`sag2/server.py`) is part of this repository and MIT-licensed like the rest of it.

## Runtime dependencies (installed into `sag2/.venv`, not committed)

| Package | Tested version | License | Upstream |
| --- | --- | --- | --- |
| `zleap-sag2` | 0.4.0 | MIT | https://github.com/Zleap-AI/zleap |
| `mcp` (Python SDK) | 2.3.0 | MIT | https://github.com/modelcontextprotocol/python-sdk |
| `markitdown` + extras `pdf,docx,xlsx,xls,pptx` | 0.1.10 | MIT | https://github.com/microsoft/markitdown |
| `torch` | 2.9.0+cu129 (any >=2.6,<3) | BSD-3-Clause | https://pytorch.org |
| `transformers` | 5.27.1 | Apache-2.0 | https://github.com/huggingface/transformers |
| `accelerate` | 1.16.0 | Apache-2.0 | https://github.com/huggingface/accelerate |
| `safetensors` | 0.8.0 | Apache-2.0 | https://github.com/huggingface/safetensors |
| `tokenizers` | 0.23.3 | Apache-2.0 | https://github.com/huggingface/tokenizers |
| `huggingface_hub` | 2.7.0 | Apache-2.0 | https://github.com/huggingface/huggingface_hub |
| `pdfminer.six` | 20260107 | MIT | https://github.com/pdfminer/pdfminer.six |
| `pdfplumber` / `pypdfium2` | 0.11.11 / 5.15.2 | MIT / Apache-2.0 + BSD-3-Clause | https://github.com/jsvine/pdfplumber |
| `mammoth` | 1.13.1 | BSD-2-Clause | https://github.com/mwilliamson/python-mammoth |
| `openpyxl` | 3.1.5 | MIT | https://openpyxl.readthedocs.io |
| `python-pptx` | 1.0.2 | MIT | https://github.com/scanny/python-pptx |
| `xlrd` | 2.0.2 | BSD-3-Clause | https://github.com/python-excel/xlrd |
| `pandas` | 3.1.2 | BSD-3-Clause | https://pandas.pydata.org |
| `numpy` | 2.5.5 | BSD-3-Clause | https://numpy.org |
| `pydantic` / `pydantic-settings` | 2.14.4 / 2.16.4 | MIT | https://github.com/pydantic/pydantic |
| `SQLAlchemy` | 2.1.10 | MIT | https://www.sqlalchemy.org |
| `aiosqlite` | 0.22.1 | MIT | https://github.com/omnilib/aiosqlite |
| `jieba` | 0.42.1 | MIT | https://github.com/fxsjy/jieba |
| `tiktoken` | 0.14.0 | MIT | https://github.com/openai/tiktoken |
| `aiohttp` | 3.14.5 | Apache-2.0 | https://github.com/aio-libs/aiohttp |
| `regex` | 2026.12.10 | Apache-2.0 AND CNRI-Python | https://github.com/mrabarnett/mrab-regex |
| `pyuca` | 1.2 | MIT | https://github.com/jtauber/pyuca |

Other transitive packages pulled in by `pip install -r sag2/requirements.txt` keep their own licenses.

## Model weights (downloaded separately, not in this repository)

| Model | Source | License |
| --- | --- | --- |
| `Qwen3-Reranker-0.6B` | https://www.modelscope.cn/models/Qwen/Qwen3-Reranker-0.6B (also on Hugging Face: `Qwen/Qwen3-Reranker-0.6B`) | Apache-2.0 |

## Runtime platform (not bundled, not redistributed)

- DeepSeek Harness Desktop / Web (host application that loads this plugin).
- Node.js >= 22.19 (the runtime DSH ships with; no npm dependencies are installed by this plugin).
- Python >= 3.11 (3.12.3 was used for the reference install).

## Design references

The settings page borrows interaction ideas (a marching dashed drop frame with spinner/check/error status rows)
from DawnUI (https://github.com/csuyincs-creator/dawnui, Copyright 2026 清晨方白晓, PolyForm Noncommercial License 1.0.0).
No DawnUI source code is copied; the CSS and DOM are written from scratch against the DSH theme tokens. If you
plan to redistribute this plugin commercially, re-check that license or drop the look-alike styling.
