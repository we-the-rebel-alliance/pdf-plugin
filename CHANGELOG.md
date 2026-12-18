# Changelog

All notable changes to `@we-the-rebel-alliance/pdf-plugin` are recorded in this file.

## [Unreleased]

- Initial `@we-the-rebel-alliance/pdf-plugin` implementation wrapping Darkline's headless `darkline` CLI (`info`, `text`, `search`, `diff`, `pdf.render`, `pdf.transform`, `pdf.export`, `pdf.annotate`, `pdf.form`, `pdf.redact`) with strict workspace path confinement, untrusted data framing, and static `musl` + FP16 PP-OCR packaging workflow.
- Every command, flag and positional order now matches the pinned `anomalyco/darkline@4bb67b3` clap definitions exactly: `search FILE QUERY` and `find FILE [QUERY]` take the confined file first, `render` uses `-o` and `--sheet`, `text` uses `--format markdown`, `export` uses `--to` and `--images`, `form fill` always passes `--no-scripts`, `redact` uses `--text`/`--pattern`/`--regex`/`--area`, and `grep` exit status 1 is an empty result.
- `plan_redact` now names every text, pattern, regular expression and area the commit will apply, and every preview says when it overwrites an existing file.
- A dangling symbolic link is refused for writes, and `projectDirectory` is confined once without re-resolving a relative path against a second root.
- The plugin no longer assumes a vendor install prefix: the binary and the OCR models resolve through options, environment variables, the machine's `PATH` and its XDG cache, and `status` reports the model directory, variant and installed models.
- The pinned PaddleOCR notice is now verbatim upstream's `models/ocr/NOTICE.txt`, and the `actions/download-artifact` pin in `native.yml` names a commit that exists.

