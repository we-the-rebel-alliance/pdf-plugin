"""Verify the target, static linkage and headless build of the Darkline CLI."""

import os
from pathlib import Path
import re
import subprocess
import sys


MACHINES = {
    "x86_64-unknown-linux-musl": "Advanced Micro Devices X86-64",
    "aarch64-unknown-linux-musl": "AArch64",
}


def check_cli(target, headers, dependencies, binary):
    machine = re.search(r"^\s*Machine:\s*(.+)$", headers, re.MULTILINE)
    if not machine or machine[1].strip() != MACHINES[target] or "LOAD " not in headers:
        raise ValueError(f"expected a loadable {target} ELF executable")
    if "INTERP" in headers or "(NEEDED)" in headers:
        raise ValueError("the musl CLI has a program interpreter or shared library dependency")

    # Inspect the CLI's enabled target dependencies. The workspace lockfile also covers the desktop app.
    packages = {line.split()[0] for line in dependencies.splitlines() if line.strip()}
    if not {"reader-cli", "reader-core"}.issubset(packages):
        raise ValueError("expected the reader-cli dependency tree with --prefix none")
    for package in sorted(packages):
        if package in {"rune-gpu", "wgpu"} or package.startswith("wgpu-"):
            raise ValueError(f"unexpected GPU dependency: {package}")

    # Match the runtime markers from Darkline's scripts/release-linux.sh. Naga embeds URLs and
    # extension names containing 'wgpu' even when the CLI only validates shader text on the CPU.
    for marker in (b"wgpu_core", b"wgpu_hal", b"rune_gpu", b"wgpu::"):
        if marker in binary:
            raise ValueError(f"unexpected GPU runtime marker: {marker.decode()}")


if __name__ == "__main__":
    _, path, target, tree = sys.argv
    headers = subprocess.check_output(
        ["readelf", "-hlWd", path], text=True, env={**os.environ, "LC_ALL": "C"}
    )
    check_cli(target, headers, Path(tree).read_text(), Path(path).read_bytes())
    print(f"Verified the static {target} CLI and checked its GPU dependencies and runtime markers.")
