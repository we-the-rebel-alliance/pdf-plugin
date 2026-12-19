# Changelog

All notable changes to `@we-the-rebel-alliance/pdf-plugin` are recorded in this file.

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

