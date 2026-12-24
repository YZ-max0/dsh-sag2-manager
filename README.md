# dsh-sag2-manager

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.19-brightgreen)](https://nodejs.org)
[![DSH](https://img.shields.io/badge/DeepSeek%20Harness-0.3.x-blue)](https://github.com/deepseek-ai/deepseek-harness)

DeepSeek Harness 插件：在 **设置 → SAG2 知识库** 里查看本地 SAG2 知识库的分区（library）和文档，
并用**拖拽**或**选择文件**把文件导入到指定分区。

它给本地 SAG2 检索（`sag2_search` 那套东西）做了一个可视化的管理页面：不用开终端，也不用先知道库名，
页面列出所有分区和每个分区里的文档/分块数，选一个分区，把文件拖进去就入库；也负责删除文档/分区，
以及在**输入框左侧**提供「本会话检索哪些分区」的选择器。检索工具已从 MCP 迁到本插件的 Host 工具（见下文「检索工具」）。

> 适用：DeepSeek Harness Desktop / Web `0.3.0-rc.3`（插件 API、`settings.section` 槽位、`webServer` 路由）。
> 其他版本未验证。自 1.3.0 起检索工具也由本插件以 Host 工具注册（`sag2_search` 等）；原来的 MCP 行需在 profile 里 `disabled: true`。

## 功能

- **分区（library）列表**：每个分区的文档数、块数；点选一个分区即作为当前导入目标（不选时是 `default`）。
- **新建分区**：输入名字回车/点按钮，Host 把名字写进 `<home>/data/libraries.json` 并立刻刷新列表——分区胶囊出现并选中，刷新页面/重启 DSH 后依然在（0 篇也保留）。
- **文档列表**：当前分区（或"全部"）下的文档标题、所属分区、块数。
- **拖拽导入**：把文件拖到虚线框上松手；也可以点击框选文件，支持多选，逐个上传。
- **逐个进度**：每一行有转圈图标 + 细进度条 + 百分比，完成后变成打勾和「N 块 · 转换器」标签。
- **同名覆盖**：同一分区里同名文件会**直接替换**旧内容（title = 文件名去扩展名，与 MCP `sag2_ingest_file` 一致）——不弹确认、不留旧版本；想保留旧内容请先改名或换一个分区。
- **自动识别 SAG2 安装位置**：见下文「SAG2 运行环境」；找不到时错误信息会列出所有尝试过的路径。
- **删除文档 / 删除分区**：文档行右侧有垃圾桶按钮，删除后该行消失（同一分区里再导入同名文件可重建）；选中一个分区后胶囊下方出现「删除分区「X」」，会先确认（带文档数），确认后一并注销该分区名。`default` 分区也可删。两项操作只有设置页能点，不暴露给对话里的模型。
- **会话级检索范围**：输入框左侧的「知识库」书签按钮打开面板，勾选**本会话**要检索哪些分区；默认继承「全部分区」，全不选表示本会话不检索任何分区，改动立即保存、立即生效。
- **六个 Host 工具**：`sag2_search` / `sag2_ingest` / `sag2_ingest_file` / `sag2_import_dir` / `sag2_libraries` / `sag2_stats`，由本插件直接注册。只有 Host 工具能从 `exec.agent.id` 知道调用方会话，所以会话级选择才真正约束 `sag2_search` 的范围。
- **常驻 worker**：插件启动时起一个 Python 子进程（`scripts/worker.py`），所有工具调用和页面导入都走它，模型只在第一次检索时加载。

## 界面

页面在设置里的注册项是 `settings.section`（`id: sag2-manager`，`order: 60`，标题「SAG2 知识库」）。

视觉按 [DawnUI](https://github.com/csuyincs-creator/dawnui) 的两个组件重写（只对照它的动效思路自己写 CSS，**未拷贝其代码**；DawnUI 是 PolyForm 非商业许可，所以不能直接搬，只能照观感重做）：

- **Drop Zone**：拖拽框是 SVG 圆角虚线框，虚线持续"行军"；文件拖到框上时虚线提速、变主题色，图标环上浮放大，
  环里的上传箭头**淡出上移、换成文件图标**（对齐 DawnUI 的 `.u` → `.f` 双图标切换），文案变成「松手即可导入」；
  上传中框线继续滚动，成功后框线变绿色实线、图标环变绿。
- **Live Tasks**：上传列表每行有圆形状态图标（转圈 / 打勾 / 感叹号）、细进度条、右侧胶囊标签；完成后变成**实心绿圆 + 深色勾 + 一圈柔和光晕**（DawnUI 的 `.d9-dot` 样式）。

其它：顶部三格统计（分区 / 文档 / 分块），标题副标题，底部显示索引路径。全部配色走 DSH 的 `--dsw-*` 主题变量，
明暗主题自动跟随；按钮/胶囊按下时有轻微回弹（`scale(.97)`）；`prefers-reduced-motion` 下关闭动画。

## 安装

### 前提：SAG2 运行环境（Python 侧，**不在插件包内**）

这是插件之外最重要的一步。插件本身是纯 JavaScript、**没有任何 npm 依赖**；它把读库和入库交给本地 SAG2 运行环境里的
Python venv（见 `scripts/state.py`、`scripts/ingest.py`）。运行环境需要四样东西：

1. `server.py` + `vendor/sag2/scripts/*.py`（**仓库里 `sag2/` 目录已自带**，MIT 来自 `Zleap-AI/SAG-Benchmark`）；
2. Python 3.11+ 的虚拟环境 `.venv`，装好 `sag2/requirements.txt`（`zleap-sag2 0.4.0`、`mcp 2.3.0`、
   `markitdown[pdf,docx,xlsx,xls,pptx] 0.1.10`、`torch`、`transformers 5.27.1`、`accelerate`、`safetensors`）；
3. `Qwen3-Reranker-0.6B` 权重（约 1.1 GB），放在 `models/qwen3-reranker-0.6b/`（不进仓库，需下载）；
4. 首次导入时自动创建的 `data/sag.db`。

**一键搭建（推荐）**：仓库带了一个自包含的引导脚本 `sag2/bootstrap.py`（只用 Python 标准库，不需要先装 `modelscope`）。
在仓库根目录执行：

```powershell
python sag2\bootstrap.py              # 建 .venv + 装依赖 + 从 ModelScope 下载模型（约 1.1 GB）+ 导入自检
python sag2\bootstrap.py --cuda cu129 # 先装 CUDA 版 torch，再装其余依赖
python sag2\bootstrap.py --check      # 只体检：已有哪些、缺哪些，不改动任何东西
```

它依次做：① 用当前 Python（≥3.11）在 `sag2\.venv` 建虚拟环境；② 装 `sag2/requirements.txt`；
③ 从 ModelScope 的 API 列出 `Qwen/Qwen3-Reranker-0.6B` 的文件并逐个下载到 `sag2/models/qwen3-reranker-0.6b/`
（已有且大小/sha256 匹配的文件跳过，先写 `.part` 再校验后改名）；④ 用 venv 的 Python 试导入引擎/MCP/转换器/torch；
⑤ 打印体检报告。`--home D:\sag2` 可以把运行时装到仓库外（会把 `server.py` 和 `vendor/` 复制过去，并在结尾提示设置
`SAG2_HOME` 或 `config.sag2Home`）；`--skip-pip` / `--skip-requirements` / `--skip-model` / `--no-verify` 可分段执行。

也可以手动做同样的事：

```powershell
python -m venv sag2\.venv
sag2\.venv\Scripts\python.exe -m pip install -r sag2\requirements.txt
# （可选 GPU）sag2\.venv\Scripts\python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cu129
pip install modelscope
modelscope download --model Qwen/Qwen3-Reranker-0.6B --local_dir sag2\models\qwen3-reranker-0.6b
```

已经有一个装好的 SAG2 目录（例如 `D:\Harness-spaces\sag2`）也可以直接用，只要结构相同。
**完整的环境变量、目录结构、每个依赖为什么需要、MCP 怎么注册** 见 [`docs/SETUP.md`](./docs/SETUP.md)。

### 安装插件

先**完全退出** DeepSeek Harness（托盘也要退出），再执行其中一种：

```powershell
# 从 GitHub 安装（推荐）
dsh plugin --profile desktop add github:YZ-max0/dsh-sag2-manager

# 或从本地克隆安装
dsh plugin --profile desktop add file:D:/Harness-spaces/插件管理/dsh-sag2-manager
```

`dsh plugin` 会把参数转发给 profile 目录里的 `pnpm`，效果等价于手动做三件事（详见 `docs/SETUP.md` §2.2）：

1. profile 的 `package.json` 的 `dependencies` 里加 `"dsh-sag2-manager": "file:…"`；
2. 同一文件的 `dsh.profile.bundles` 数组里加 `"dsh-sag2-manager"`；
3. `profiles/desktop/node_modules/dsh-sag2-manager` 能解析到插件目录（`pnpm install` 或目录 junction）。

插件自带 `cordis.patch.yml`，加载时会插入一行 `id: sag2-manager, name: 'dsh-sag2-manager'`。
改完**完全重启** DSH：打开 设置 → 应该多出左侧一项 **SAG2 知识库**。

> **Windows 提醒**：不要用 PowerShell 的 `Set-Content` / `Out-File` / `ConvertTo-Json` 改写 profile 的
> `package.json`、`cordis.patch.yml`。装有文件加密过滤驱动的机器上这样写会变成加密容器，DSH 直接解析失败。用 CLI 安装最稳。

### 插件如何找到 SAG2 运行环境

Host 半边**每次请求都重新解析**（先装 DSH 后装 SAG2 也能用），依次尝试，取第一个 `.venv` Python 存在的：

| 顺序 | 候选 |
| --- | --- |
| 1 | 插件配置 `config.sag2Home`（**填了就只认它**，不再探测） |
| 2 | 环境变量 `SAG2_HOME` |
| 3 | 插件包内自带的 `sag2/`（`<repo>/sag2`） |
| 4 | 插件目录往上三级的 `sag2`（`…/Harness-spaces/插件管理/dsh-sag2-manager` → `…/Harness-spaces/sag2`） |
| 5 | 插件目录往上三级的 `Harness-spaces/sag2` |
| 6 | `~/Harness-spaces/sag2` |

Windows 找 `<home>\.venv\Scripts\python.exe`，其他平台找 `<home>/.venv/bin/python`。都不存在时页面报
`找不到本地 SAG2 的 Python：<路径>（尝试过：<全部候选>）`。

要固定路径，在 profile 的 `cordis.patch.yml` 给插件行加配置：

```yaml
- insert:
    - id: sag2-manager
      name: 'dsh-sag2-manager'
      config:
        sag2Home: 'D:\Harness-spaces\sag2'
```

## 使用

1. 设置 → **SAG2 知识库**。顶部显示索引路径、分区数、文档数、分块数；「刷新」重新读索引。
2. 点一个分区胶囊（或点「全部」），下面文档列表跟着过滤；选中的分区就是**导入目标**。
3. 想用新分区：在「新分区名称」输入框输入名字，回车或点「新建分区」——名字保存到 `<home>/data/libraries.json`，胶囊立刻出现并高亮（0 篇也保留，重启后仍在）。按钮只在上一次新建请求进行中时禁用；空名字点按钮会在下方提示「请输入分区名」。
4. 把文件拖到虚线框松手，或点框选择文件（可多选）；每行显示进度和结果。
5. 删除：文档行右侧的垃圾桶 → 行内确认框；选中分区后胶囊下方的「删除分区「X」」→ 确认框（写明会删几篇文档）。
6. 底部「索引：…」显示当前使用的 `sag.db` 路径。

导入完成后，对话里的 `sag2_search(query, library="刚选的分区")` 就能检索到这些文档；不传 `library` 时按输入框左侧「知识库」选择器里**本会话**勾选的分区检索（没设置过就搜全部分区），结果里会回显 `libraries_used` 与 `scope_source`（`session` / `all` / `argument`）。

## 支持的文件

| 输入 | 处理方式 |
| --- | --- |
| `.md .markdown .txt .rst` | 直接按 UTF-8 读入 |
| `.pdf .docx .xlsx .xls .pptx .csv` | `markitdown[pdf,docx,xlsx,xls,pptx]` 转成 Markdown |

单文件上限 **200 MB**；单次处理（转换 + 分块 + 入库）超时 **300 秒**。扫描版 PDF（没有文字层）无法识别。

## 结构

| 路径 | 说明 |
| --- | --- |
| `lib/index.js` | Host 半边：七条路由 + 六个 Host 工具 + worker 进程管理；校验、流式落盘临时文件、按请求解析 SAG2 目录、维护空分区登记 `data/libraries.json` 与会话选择 `data/sessions.json` |
| `lib/client.js` | 浏览器半边：`window.__ModuleLoader__.load({id:'dsh-sag2-manager', …})`，注册 `settings.section`（管理页）和 `conversation.input.left`（会话选择器） |
| `scripts/state.py` | 只读 SQLite（`mode=ro`），列出分区和文档 |
| `scripts/ingest.py` | 旧的一次性导入辅助脚本（保留供 CLI 使用）；页面导入现在走 worker 的 `ingest_file` |
| `scripts/worker.py` | 常驻 JSON-lines worker：search / ingest / ingest_file / import_dir / libraries / stats / delete_document / delete_library；变更类操作串行 |
| `scripts/sag2_ops.py` | worker 与 `server.py` 共用的引擎操作函数（含删除、会话多库检索） |
| `sag2/server.py` | SAG2 MCP 服务（stdio），仍暴露六个 `sag2_*` 工具供第三方客户端；本机 DSH 已停用该 MCP 行、改用 Host 工具 |
| `sag2/vendor/sag2/` | 上游 `SAG-Benchmark` 脚本（MIT，含 LICENSE） |
| `sag2/bootstrap.py` | 一键搭建 SAG2 运行环境：建 venv、装依赖、下载重排模型、导入自检（`--check` 只体检） |
| `sag2/requirements.txt` | Python 依赖与实测版本 |
| `cordis.patch.yml` | bundle 挂载行 |
| `docs/SETUP.md` | 完整安装/配置说明（运行时、profile、MCP、环境变量、故障排查） |
| `THIRD_PARTY_NOTICES.md` | 第三方许可与出处 |
| `test/host.test.js` | Host 路由：注册项、缺目录报错、方法限制、坏请求校验 |
| `test/client.test.js` | 客户端：模块名、槽位注册、空状态渲染 |
| `test/package.test.js` | 包元数据、patch、files[] 一致性 |

## 检索工具

六个工具与原来 MCP 版的参数、返回字段保持一致（`sag2_search` 额外返回 `libraries_used` / `scope_source`，原来的 `library: "*"` 字段仍在）。模型看到的工具名就是 `sag2_search` 等，没有 `mcp__sag2__` 前缀。
在 profile 的 `cordis.patch.yml` 里把 `mcp-sag2` 那行设成 `disabled: true`，否则两套工具并存且会各自加载一份重排模型（显存翻倍）。

### 给 Codex 用（MCP）

Codex 不需要另一套后端：直接复用仓库里的 `sag2/server.py`（stdio MCP），它与插件共用同一个运行目录和 `data/sag.db`。

```powershell
# SAG2_HOME 指向你的 SAG2 运行目录（含 .venv 和 server.py）
$home = 'D:\Harness-spaces\sag2'
codex mcp add sag2 `
  --env PYTHONUTF8=1 --env PYTHONIOENCODING=utf-8 `
  --env HF_HUB_OFFLINE=1 --env HF_HUB_DISABLE_TELEMETRY=1 `
  --env "SAG2_HOME=$home" `
  -- "$home\.venv\Scripts\python.exe" -X utf8 "$home\server.py"
```

验证 / 移除：

```powershell
codex mcp list
codex mcp get sag2
codex mcp remove sag2
```

等价地，也可以直接写在 `%USERPROFILE%\.codex\config.toml`：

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

Codex 会以 `sag2` 这个 MCP 服务调用六个 `sag2_*` 工具。注意：DSH 插件和 Codex 同时使用时，两边会各自加载一次 Qwen3-Reranker（显存/内存翻倍），这是共用同一个运行时的已知限制。

## 路由

七条路由都沿用 DSH `webServer` 的默认登录态，不做匿名放行。

```http
GET /sag2-manager/state
→ { "ok": true, "dbPath": "…", "libraries": [{ "name": "default", "documents": 2, "chunks": 7 }],
    "documents": [{ "sourceId": "default/…", "title": "…", "library": "default", "chunks": 4 }] }

POST /sag2-manager/import?library=<分区>&name=<文件名>
body: 文件原始字节（content-type: application/octet-stream）
→ { "ok": true, "library": "…", "title": "…", "chunks": 3, "converter": "utf-8", "sourceId": "…" }

POST /sag2-manager/libraries
{ "name": "合同" }
→ { "ok": true, "name": "合同", "created": true }   // 已存在时 created:false
```

错误统一 `{ "ok": false, "error": "…" }`，HTTP 400（用户输入/校验问题）或 500。

```http
POST /sag2-manager/libraries/delete       { "name": "合同" } → { "ok": true, "library": "合同", "deleted": 3 }
POST /sag2-manager/documents/delete       { "library": "合同", "sourceId": "合同/…" } → { "ok": true, "deleted": 1, … }
GET  /sag2-manager/session?sessionId=session-…  → { "ok": true, "libraries": […], "selected": ["合同"], "inherited": false }
POST /sag2-manager/session                { "sessionId": "session-…", "libraries": ["合同"] } → { "ok": true, "selected": ["合同"], "inherited": false }
```

`POST /session` 的 `libraries` 必须是当前存在的分区名（不认识的会被丢掉），空数组是合法选择（本会话不检索任何分区）；`GET` 在会话没有记录时 `inherited: true`、`selected` 为全部分区。

## 配置（可选）

插件行可加 `config.sag2Home`（见上）。运行时自己的环境变量：

| 变量 | 默认 | 含义 |
| --- | --- | --- |
| `SAG2_HOME` | `server.py` 所在目录 | 运行时根；插件解析路径时也会看它 |
| `SAG2_DB` | `<home>/data/sag.db` | SQLite 索引路径 |
| `SAG2_MODEL_DIR` | `<home>/models/qwen3-reranker-0.6b` | 重排模型 |
| `SAG2_CACHE_DIR` | `<home>/cache` | 打分缓存 |
| `SAG2_DEVICE` | `auto` | `cpu` / `cuda` / `auto` |
| `SAG2_BATCH_SIZE` | `4` | 重排批大小 |

## 开发

```bash
npm test        # node --test：Host 路由 + 客户端冒烟 + 包元数据（12 个用例，不需要装依赖）
npm run check   # 语法检查
```

客户端只使用 DSH 平台提供的 React（`require('react')`），不打包、不构建。

## 限制

- 不能重命名或移动文档；删除是软删除（`sag2_sources.active_version` 置空），分块行仍留在库里但不再被检索/统计，数据库文件不会因此变小。
- 删除只做在设置页，不提供给模型。
- 页面不做搜索框：检索走对话里的 `sag2_search`。
- 「刷新」与设置页每次读取列表都是新起一个短命的 `scripts/state.py`（只读 SQLite），不经过常驻 worker，所以比删除/导入慢一点（约 0.3～2 秒）；只影响响应速度，不影响数据。
- 会话选择存于 `<home>/data/sessions.json`，上限 500 条（超出的最旧条目淘汰）。
- 拖拽是网页 HTML5 拖放（从资源管理器把文件拖到页面上的虚线框）。
- 文件逐个上传，不是并发。

## 常见问题

- **设置里没有「SAG2 知识库」** → 确认 profile 的 `dsh.profile.bundles` 含 `dsh-sag2-manager`、`node_modules` 里有它，
  并且是完全退出后重启（托盘也退）。
- **报 `找不到本地 SAG2 的 Python`** → 按提示看尝试过的路径；装好运行时或设置 `sag2Home` / `SAG2_HOME`。
- **`spawn … ENOENT`** → `sag2Home` 指向的目录没有 `.venv`；见 `docs/SETUP.md` §1。
- **MCP 工具报 gbk 解码错误** → MCP 配置行缺 `PYTHONUTF8: '1'`；见 `docs/SETUP.md` §3；已改用 Host 工具后不受影响。
- **找不到 `sag2_search` 工具** → 确认 profile 的 `cordis.patch.yml` 里 `mcp-sag2` 已 `disabled: true` 且 `sag2-manager` 插件行在；插件加载失败时工具不注册。
- **输入框左侧没有「知识库」书签按钮** → 该槽位只在有会话的对话页出现；刷新页面后编辑器侧仍显示旧 bundle 时重启 DSH。
- **更多故障** → `docs/SETUP.md` §7。

## 许可

[MIT](./LICENSE)。`sag2/vendor/sag2/` 为上游 MIT 代码（保留 LICENSE）；第三方依赖许可见
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
