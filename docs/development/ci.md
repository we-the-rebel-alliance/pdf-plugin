# CI

Four workflows run on the organisation's own runners. Every job asks for `boxd-public` by name; a pull request from a
fork waits for approval before it runs there.

## `ci.yml`

| Job | Does |
|---|---|
| `check` | `npm ci --ignore-scripts`, lint, typecheck, bundle diff, tests including the verified Linux CLI and PP-OCR models, pack check, `plugin-kit check` and `plugin-kit docs --check` |
| `install` | installs OpenCode 2.6.7 in an isolated `HOME` and the pushed commit as a plugin, then proves the package carries `dist/index.js` |
| `docs` | calls `reusable-docs.yml@master` to build the site with `mkdocs build --strict` |
| `actionlint` | calls `reusable-actionlint.yml@master` to check every workflow |
| `repo-check` | calls `reusable-repository-check.yml@master` (`kind: plugin`) for repository standards |
| `brand` | runs `scripts/brand-guard.mjs --self-test`, then the guard, so no runtime file names a product of ours |
| `ci` | passes only when the six jobs above passed |

`ci` is the one check the branch rule requires. It carries `if: always()` and fails when any job in its `needs` did not
succeed, so a red `docs` job fails the required check and not only a side workflow. The workflow also runs on
`merge_group`, so a merge queue waits for the same gate, and its concurrency group cancels a superseded pull request
run but never a push to `master`.

## `docs.yml`

A push to `master` builds the site and deploys it to GitHub Pages:

```sh
python3 -m venv .venv
.venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

The deploy job carries `if: github.event_name == 'push' && github.ref == 'refs/heads/master'`, so a manual run on another
branch builds and stops. Pages itself is a repository setting.

## `native.yml`

Builds static musl `darkline` binaries for the two Linux musl targets and fetches the 12 pinned FP16 PP-OCR target files
from `manifest/darkline.json`, then uploads workflow artifacts including `darkline-native-bundle`. The Darwin targets
declared in the manifest are not built by `native.yml`; its model archive omits the upstream OCR notice and the CLI
archives contain only `darkline`. These are workflow artifacts only and are not attached to the plugin GitHub Release.
The release remains host-supplied native assets only: the plugin package and release carry no binary or model file.
Pins, provenance and limitations are recorded in `manifest/native-assets.json` and `THIRD-PARTY-NOTICES.md`. The
workflow runs on a push to `master` that touches the manifest, the native scripts or the workflow itself, and on `workflow_dispatch`.
Every action is pinned to a full commit SHA with the release it names in a trailing comment, so a tag moved upstream
cannot change what runs here.

Both musl targets are compiled by `cargo zigbuild` against a pinned Zig 0.15.2, the toolchain the other Rust repositories
in this organisation release with, and each Zig and cargo-zigbuild archive is checked against the SHA-256 it publishes.
Zig is the C compiler and the linker of the target and it carries that target's musl C library, which a glibc cross
compiler such as `aarch64-linux-gnu-gcc` does not: the `aws-lc-sys` TLS stack compiles C, so it needs the arm64 musl
headers. The build uses the pinned [Darkline distribution profile](https://github.com/anomalyco/darkline/blob/v1.9.14/Cargo.toml#L32-L36)
with ThinLTO. It keeps one code generation unit per crate and raises the file descriptor limit to avoid exhausting
Zig's open files during linking. Each job logs elapsed build time and the maximum resident memory of a single
process. That memory figure excludes the combined usage of concurrent processes.

The verifier checks the ELF machine for the requested target and rejects a program
interpreter or shared library dependency. It checks the CLI's target-specific Cargo tree for `wgpu` and `rune-gpu`
packages, then scans the binary for the runtime markers in
[Darkline's Linux release checks](https://github.com/anomalyco/darkline/blob/v1.9.14/scripts/release-linux.sh#L109-L114).
The headless CLI uses Naga to validate shader text, so its diagnostics can legitimately mention `wgpu`.
Run the verifier tests with `python3 -B -m unittest discover -s test/native`.

## `release.yml`

A release tag on a `master` commit whose CI passed creates the GitHub Release through the repository release workflow.
The workflow checks the tag against the package version, runs the gate, writes the conformance report, packs the
package, writes bare-filename `SHA256SUMS`, checks the files against it and creates the non-draft Release. Nothing is
published to npm. The release tag and workflow caller pins are finalised by the release integration; no tag is created by
an engineering branch.

## What the bundle proves

`check` runs `npm run bundle && git diff --exit-code dist/`, so the committed bundle is exactly the one the sources
produce. A source change without a fresh bundle fails there, not at install time.
