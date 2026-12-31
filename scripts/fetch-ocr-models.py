"""Fetch verified model files for the native and test workflows only."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
import sys

root = Path(sys.argv[1])
manifest = json.loads(Path("manifest/darkline.json").read_text())["ocrModels"]


def fetch(entry):
    dest = root / entry["model"] / entry["filename"]
    dest.parent.mkdir(parents=True, exist_ok=True)
    url = f"{manifest['baseUrl']}/{entry['sha256']}/{entry['publishedName']}"
    data = subprocess.check_output([
        "curl", "--proto", "=https", "--proto-redir", "=https", "-fsSL",
        "--max-time", "90", "--retry", "3", url,
    ])
    if hashlib.sha256(data).hexdigest() != entry["sha256"]:
        raise ValueError(f"SHA-256 mismatch for {entry['publishedName']}")
    dest.write_bytes(data)


with ThreadPoolExecutor(max_workers=4) as pool:
    list(pool.map(fetch, manifest["files"]))
