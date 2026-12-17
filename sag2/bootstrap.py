"""Bootstrap the local SAG2 runtime: virtualenv, Python dependencies, reranker weights.

This is the "everything outside the DSH plugin" one-shot installer. Run it from the
repository root (or anywhere; the runtime home defaults to the folder containing this
script, i.e. <repo>/sag2):

    python sag2/bootstrap.py              # create .venv, pip install, download the model
    python sag2/bootstrap.py --cuda cu129 # install a CUDA build of torch first, then the rest
    python sag2/bootstrap.py --check      # report what is present / missing, change nothing
    python sag2/bootstrap.py --home D:\\sag2  # set up (or check) a runtime outside the repo

What it does, in order:
  1. creates <home>/.venv with the current Python (>= 3.11)
  2. installs the requirements (zleap-sag2, mcp, markitdown extras, torch, transformers, ...)
  3. downloads Qwen/Qwen3-Reranker-0.6B from ModelScope into <home>/models/qwen3-reranker-0.6b
     (files already present with the right size and sha256 are skipped)
  4. verifies that the engine, MCP SDK, converters and reranker stack import
  5. if --home is elsewhere, copies server.py and vendor/sag2/scripts next to it when missing

Afterwards the DSH plugin finds the runtime automatically (it probes <repo>/sag2), or point
it at --home with SAG2_HOME / config.sag2Home. See docs/SETUP.md.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_ENDPOINT = "https://www.modelscope.cn"
DEFAULT_MODEL_REPO = "Qwen/Qwen3-Reranker-0.6B"
MODEL_DIRNAME = "qwen3-reranker-0.6b"
USER_AGENT = "dsh-sag2-manager-bootstrap/1.1"
CHUNK = 1024 * 1024
MIN_PYTHON = (3, 11)

# import name -> distribution stem (lower-case, as it appears in *.dist-info)
REQUIRED_PACKAGES = [
    ("zleap-sag2", "zleap_sag2"),
    ("mcp", "mcp"),
    ("markitdown", "markitdown"),
    ("torch", "torch"),
    ("transformers", "transformers"),
    ("accelerate", "accelerate"),
    ("safetensors", "safetensors"),
    ("pdfminer.six", "pdfminer.six"),
    ("mammoth", "mammoth"),
    ("openpyxl", "openpyxl"),
    ("python-pptx", "python_pptx"),
    ("xlrd", "xlrd"),
]

IMPORT_PROBE = (
    "import mcp, zleap.sag2, markitdown, transformers, torch, accelerate, safetensors;"
    " from markitdown import MarkItDown;"
    " import pptx, xlrd, openpyxl, mammoth, pdfminer;"
    " print('imports ok: torch', torch.__version__, 'cuda', torch.cuda.is_available())"
)


def venv_python(home: Path) -> Path:
    if sys.platform == "win32":
        return home / ".venv" / "Scripts" / "python.exe"
    return home / ".venv" / "bin" / "python"


def site_packages(venv_dir: Path) -> Path | None:
    candidates = [venv_dir / "Lib" / "site-packages", venv_dir / "lib"]
    for base in candidates:
        if base.is_dir():
            if base.name == "lib":
                for child in sorted(base.glob("python*")):
                    sp = child / "site-packages"
                    if sp.is_dir():
                        return sp
            else:
                return base
    return None


def missing_distributions(venv_dir: Path) -> list[str]:
    sp = site_packages(venv_dir)
    if sp is None:
        return [name for name, _ in REQUIRED_PACKAGES]
    installed: set[str] = set()
    for entry in sp.iterdir():
        if entry.is_dir() and entry.name.endswith(".dist-info"):
            installed.add(normalize_dist_name(entry.name.split("-")[0]))
    return [name for name, stem in REQUIRED_PACKAGES if normalize_dist_name(stem) not in installed]


def normalize_dist_name(name: str) -> str:
    return name.lower().replace("_", "-").replace(".", "-")


def run(cmd: list[str], what: str) -> None:
    print(f"[bootstrap] {what}: {' '.join(str(c) for c in cmd)}", flush=True)
    try:
        subprocess.run([str(c) for c in cmd], check=True)
    except FileNotFoundError as exc:
        raise SystemExit(f"[bootstrap] cannot run {cmd[0]}: {exc}") from exc
    except subprocess.CalledProcessError as exc:
        raise SystemExit(f"[bootstrap] FAILED ({what}) with exit code {exc.returncode}") from exc


def check_python() -> None:
    if sys.version_info < MIN_PYTHON:
        raise SystemExit(
            f"[bootstrap] Python {MIN_PYTHON[0]}.{MIN_PYTHON[1]}+ is required, this is "
            f"{sys.version.split()[0]} ({sys.executable})"
        )


def ensure_venv(home: Path) -> Path:
    vdir = home / ".venv"
    vpy = venv_python(home)
    if vpy.is_file():
        print(f"[bootstrap] venv exists: {vdir}", flush=True)
        return vpy
    home.mkdir(parents=True, exist_ok=True)
    run([sys.executable, "-m", "venv", str(vdir)], "create virtualenv")
    if not vpy.is_file():
        raise SystemExit(f"[bootstrap] venv created but {vpy} is missing; is python3-venv installed?")
    return vpy


def install_requirements(vpy: Path, requirements: Path, cuda: str | None) -> None:
    if not requirements.is_file():
        raise SystemExit(f"[bootstrap] requirements file not found: {requirements}")
    if cuda:
        run(
            [vpy, "-m", "pip", "install", "--disable-pip-version-check", "torch",
             "--index-url", f"https://download.pytorch.org/whl/{cuda}"],
            f"install CUDA torch ({cuda})",
        )
    run(
        [vpy, "-m", "pip", "install", "--disable-pip-version-check", "-r", str(requirements)],
        "install Python requirements",
    )


def _api_headers() -> dict[str, str]:
    return {"User-Agent": USER_AGENT, "Accept": "application/json"}


def _list_model_files(endpoint: str, repo: str, root: str) -> list[dict]:
    query = urllib.parse.urlencode({"Revision": "master", "Root": root})
    url = f"{endpoint.rstrip('/')}/api/v1/models/{repo}/repo/files?{query}"
    req = urllib.request.Request(url, headers=_api_headers())
    with urllib.request.urlopen(req, timeout=60) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    if payload.get("Success") is False or payload.get("Code") not in (None, 200):
        raise RuntimeError(f"ModelScope API error for {repo} {root!r}: {payload.get('Message') or payload.get('Code')}")
    return list(payload.get("Data", {}).get("Files") or [])


def walk_model_files(endpoint: str, repo: str, root: str = "") -> list[tuple[str, int, str | None]]:
    """Return [(relative_path, size, sha256)] for every blob under root, recursively."""
    found: list[tuple[str, int, str | None]] = []
    for entry in _list_model_files(endpoint, repo, root):
        name = str(entry.get("Name") or "")
        if not name:
            continue
        kind = entry.get("Type")
        path = name if root == "" else f"{root}/{name}"
        if kind == "tree":
            found.extend(walk_model_files(endpoint, repo, path))
        elif kind == "blob":
            found.append((path, int(entry.get("Size") or 0), entry.get("Sha256")))
    return found


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def download_file(endpoint: str, repo: str, path: str, dest: Path, size: int, expected_sha: str | None) -> str:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size == size:
        if not expected_sha or sha256_file(dest).lower() == expected_sha.lower():
            return "skip"
    part = dest.with_name(dest.name + ".part")
    url = f"{endpoint.rstrip('/')}/models/{repo}/resolve/master/{urllib.parse.quote(path)}"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    digest = hashlib.sha256()
    done = 0
    next_report = 100 * 1024 * 1024
    print(f"[bootstrap] download {path} ({size / 1048576:.1f} MB)", flush=True)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp, part.open("wb") as out:
            while True:
                block = resp.read(CHUNK)
                if not block:
                    break
                out.write(block)
                digest.update(block)
                done += len(block)
                if done >= next_report:
                    print(f"[bootstrap]   {path}: {done / 1048576:.0f} MB", flush=True)
                    next_report += 100 * 1024 * 1024
    except (urllib.error.URLError, OSError) as exc:
        part.unlink(missing_ok=True)
        raise SystemExit(f"[bootstrap] download failed for {path}: {exc}") from exc
    actual_sha = digest.hexdigest()
    if size and done != size:
        part.unlink(missing_ok=True)
        raise SystemExit(f"[bootstrap] size mismatch for {path}: expected {size}, got {done}")
    if expected_sha and actual_sha.lower() != expected_sha.lower():
        part.unlink(missing_ok=True)
        raise SystemExit(f"[bootstrap] sha256 mismatch for {path}")
    part.replace(dest)
    return actual_sha


def download_model(endpoint: str, repo: str, model_dir: Path) -> None:
    print(f"[bootstrap] resolving {repo} from {endpoint} ...", flush=True)
    files = walk_model_files(endpoint, repo)
    if not files:
        raise SystemExit(f"[bootstrap] no files listed for {repo} at {endpoint}")
    total = sum(size for _, size, _ in files)
    print(f"[bootstrap] {len(files)} files, {total / 1048576:.1f} MB total", flush=True)
    model_dir.mkdir(parents=True, exist_ok=True)
    skipped = 0
    for path, size, sha in files:
        if Path(path).name == ".gitattributes":
            continue
        if download_file(endpoint, repo, path, model_dir / path, size, sha) == "skip":
            skipped += 1
    print(f"[bootstrap] model ready: {model_dir} ({skipped} file(s) already up to date)", flush=True)


def copy_scaffold(home: Path, source: Path) -> None:
    """Copy server.py and vendor scripts into a runtime home outside the repository."""
    if home == source:
        return
    targets = [("server.py", source / "server.py", home / "server.py")]
    for item in sorted((source / "vendor" / "sag2").rglob("*")):
        if item.is_file() and "__pycache__" not in item.parts:
            rel = item.relative_to(source)
            targets.append((str(rel), item, home / rel))
    copied = 0
    for _label, src, dst in targets:
        if src.is_file() and not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            copied += 1
    if copied:
        print(f"[bootstrap] copied {copied} runtime file(s) into {home}", flush=True)


def verify(vpy: Path) -> None:
    run([vpy, "-X", "utf8", "-c", IMPORT_PROBE], "verify imports")


def model_summary(model_dir: Path) -> tuple[int, int]:
    if not model_dir.is_dir():
        return 0, 0
    files = [p for p in model_dir.rglob("*") if p.is_file() and p.suffix != ".part"]
    return len(files), sum(p.stat().st_size for p in files)


def report(home: Path, requirements: Path) -> int:
    vpy = venv_python(home)
    model_dir = home / "models" / MODEL_DIRNAME
    db = home / "data" / "sag.db"
    print(f"SAG2 home: {home}")
    print(f"  host python: {sys.version.split()[0]} ({sys.executable})")
    if vpy.is_file():
        missing = missing_distributions(home / ".venv")
        print(f"  venv python: ok ({vpy})")
        print(f"  python packages: {'all present' if not missing else 'missing: ' + ', '.join(missing)}")
    else:
        print(f"  venv python: missing (expected {vpy})")
        print(f"  python packages: unknown (no venv yet)")
    print(f"  requirements file: {'ok' if requirements.is_file() else 'MISSING'} ({requirements})")
    count, size = model_summary(model_dir)
    if count > 0:
        print(f"  reranker model: {count} file(s), {size / 1048576:.1f} MB ({model_dir})")
    else:
        print(f"  reranker model: missing ({model_dir})")
    print(f"  index db: {'present' if db.is_file() else 'not created yet'} ({db})")
    print(f"  server.py: {'ok' if (home / 'server.py').is_file() else 'missing'}")
    vendor = home / "vendor" / "sag2" / "scripts" / "sag2.py"
    print(f"  vendor scripts: {'ok' if vendor.is_file() else 'missing'}")
    ok = vpy.is_file() and not missing_distributions(home / ".venv") and count > 0
    print("status:", "ready" if ok else "not set up yet (run: python sag2/bootstrap.py)")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="bootstrap.py",
        description="Set up the local SAG2 runtime (venv + Python deps + Qwen3-Reranker-0.6B weights).",
    )
    parser.add_argument("--home", default=None,
                        help="runtime directory (default: the folder containing this script)")
    parser.add_argument("--check", action="store_true",
                        help="report what is present/missing and exit; changes nothing")
    parser.add_argument("--cuda", default=None, metavar="TAG",
                        help="install torch from https://download.pytorch.org/whl/<TAG> first, e.g. cu129")
    parser.add_argument("--requirements", default=None,
                        help="requirements file (default: requirements.txt next to this script)")
    parser.add_argument("--endpoint", default=DEFAULT_ENDPOINT,
                        help=f"ModelScope endpoint (default: {DEFAULT_ENDPOINT})")
    parser.add_argument("--model-repo", default=DEFAULT_MODEL_REPO,
                        help=f"model repository id (default: {DEFAULT_MODEL_REPO})")
    parser.add_argument("--skip-pip", action="store_true", help="do not create/update the venv")
    parser.add_argument("--skip-requirements", action="store_true", help="create the venv but do not pip install")
    parser.add_argument("--skip-model", action="store_true", help="do not download the reranker weights")
    parser.add_argument("--no-verify", action="store_true", help="skip the final import check")
    args = parser.parse_args(argv)

    home = Path(args.home).expanduser().resolve() if args.home else SCRIPT_DIR
    requirements = Path(args.requirements).expanduser().resolve() if args.requirements else SCRIPT_DIR / "requirements.txt"

    if args.check:
        return report(home, requirements)

    check_python()
    home.mkdir(parents=True, exist_ok=True)
    copy_scaffold(home, SCRIPT_DIR)

    vpy = venv_python(home)
    if not args.skip_pip:
        vpy = ensure_venv(home)
        if not args.skip_requirements:
            install_requirements(vpy, requirements, args.cuda)
    if not args.skip_model:
        download_model(args.endpoint.rstrip("/"), args.model_repo, home / "models" / MODEL_DIRNAME)
    if not args.no_verify:
        if not vpy.is_file():
            raise SystemExit(f"[bootstrap] no venv python at {vpy}; cannot verify (run without --skip-pip)")
        verify(vpy)

    print("[bootstrap] done.", flush=True)
    print(f"[bootstrap] runtime home: {home}", flush=True)
    if home != SCRIPT_DIR:
        print(f"[bootstrap] point the plugin at it: set SAG2_HOME={home} or config.sag2Home", flush=True)
    return report(home, requirements)


if __name__ == "__main__":
    raise SystemExit(main())
