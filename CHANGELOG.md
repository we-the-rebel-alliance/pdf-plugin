# Changelog

All notable changes to `@we-the-rebel-alliance/pdf-plugin` are recorded in this file.

## Unreleased

**Pending changes**

- Move the `@we-the-rebel-alliance/plugin-contract` pin from tag `v0.10.0` (commit `2b82d278d07186852382fba26b51f974f3529466`) to the prerelease tag `v0.0.0-beta` (commit `06404083bb6a9f201e05c95410afefcbee0ca570`), record it as version `0.0.0-beta` in `NOTICE`, `README.md`, `CONTRIBUTING.md` and `docs/reference/contract.md`, and widen the contract pin assertions so a prerelease suffix is accepted.

## [0.0.5] - 2026-12-20

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## [0.0.4] - 2026-12-20

- **Darkline `1.2.0` upstream pin (`anomalyco/darkline@9709f6dc7c79`):** updates `manifest/darkline.json` from `4bb67b36ad79` to `9709f6dc7c790b9cce61b83821996efe228cff5f` (picking up Darkline `1.0.0` through `1.2.0` rendering, font/ToUnicode/CJK, BrotliDecode, form script, and borderless table export fixes), and updates `licenses/darkline-NOTICE.txt` and `THIRD-PARTY-NOTICES.md` (`image-webp =0.2.5`, root `LICENSE-MIT` / `LICENSE-APACHE`).
- **New Darkline CLI capabilities:** adds `sizes`, `colors`, and `standards` flags plus `standards` and `watermarks` sections to `info`; adds `webp` format and `darkPages` to `pdf.render`; adds `linearize` to `compress` and new `pdf.transform` operations (`nup`, `booklet`, `margins`, `greyscale`, `pdfa` with `checkOnly`, `remove_watermarks`, `accessibility_repair`); adds `header_footer` to `pdf.annotate`; and adds `annotations` to `form flatten`.

## [0.0.3] - 2026-12-19

- **OpenCode 2.6.4 and contract pin (`v0.9.0`):** upgrades `@opencode/plugin` and `@opencode/sdk` to `2.6.4`, sets `host.opencode` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4", "2.5.1"]`), and pins `@we-the-rebel-alliance/plugin-contract` (`plugin-contract` v0.9.0) at commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a` over `git+https://`.

## 0.0.2 (2026-12-19)

- The Release workflow now packs `conformance.json` with `plugin-kit conformance --json` and fails when the report's
  `ok` is not `true`, so the pack step no longer stops with `KIT_USAGE: check takes no positional arguments`.

## [Unreleased]

- Initial `@we-the-rebel-alliance/pdf-plugin` implementation wrapping Darkline's headless `darkline` CLI (`info`, `text`, `search`, `diff`, `pdf.render`, `pdf.transform`, `pdf.export`, `pdf.annotate`, `pdf.form`, `pdf.redact`) with strict workspace path confinement, untrusted data framing, and static `musl` + FP16 PP-OCR packaging workflow.
- Every command, flag and positional order now matches the pinned `anomalyco/darkline@4bb67b3` clap definitions exactly: `search FILE QUERY` and `find FILE [QUERY]` take the confined file first, `render` uses `-o` and `--sheet`, `text` uses `--format markdown`, `export` uses `--to` and `--images`, `form fill` always passes `--no-scripts`, `redact` uses `--text`/`--pattern`/`--regex`/`--area`, and `grep` exit status 1 is an empty result.
- `plan_redact` now names every text, pattern, regular expression and area the commit will apply, and every preview says when it overwrites an existing file.
- A dangling symbolic link is refused for writes, and `projectDirectory` is confined once without re-resolving a relative path against a second root.
- A Markdown export's figures folder is confined and checked before the run: an export writes `image-<object>.<ext>` by name, so a folder that is a link, a plain file, or holds anything at all is refused rather than written through, and the folder is never created when a document has no figures.
- The plugin no longer assumes a vendor install prefix: the binary and the OCR models resolve through options, environment variables, the machine's `PATH` and its XDG cache. `status` reports readiness, and answers `state: "error"` with a `nextStep` naming a missing `darkline` binary or a missing required OCR model.
- The pinned PaddleOCR notice is now verbatim upstream's `models/ocr/NOTICE.txt`, and the `actions/download-artifact` pin in `native.yml` names a commit that exists.

