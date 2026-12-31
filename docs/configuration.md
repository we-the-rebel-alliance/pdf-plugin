# Configuration

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin methods may do: under all every non-denied method runs under your rules, ask-changes asks before changes, and read-only allows reads only. |
| `allowUntestedHost` | boolean | `false` | Accepted and has no effect. The plugin starts on other OpenCode versions, and status reports them as untested. |
| `binaryPath` | string | none | Path to the darkline CLI binary (defaults to PDF_DARKLINE_BIN, DARKLINE_BIN, the user's ~/.local/bin, the system locations or PATH). |
| `ocrModelsDir` | string | none | Directory holding the pinned PP-OCR ONNX models (defaults to READER_OCR_MODELS, a folder beside the binary, the system location, or the XDG cache). |
| `maxOutputBytes` | integer | `16777216` | Maximum stdout bytes accepted from darkline per call. |
| `timeoutMs` | integer | `120000` | Per-call timeout in milliseconds for darkline. |
<!-- /generated:configuration -->

## Environment fallbacks

- `PDF_DARKLINE_BIN` or `DARKLINE_BIN`: overrides the `darkline` executable path when `options.binaryPath` is unset.
- `READER_OCR_MODELS`: overrides the local PP-OCR ONNX model directory when `options.ocrModelsDir` is unset.
- `XDG_CACHE_HOME`: the base of the fallback model cache (`<XDG_CACHE_HOME>/reader-ocr/models`), as it is for every
  other tool on the machine.

## Where the binary is looked for

In order: `options.binaryPath`, `PDF_DARKLINE_BIN`, `DARKLINE_BIN`, `~/.local/bin/darkline`,
`/usr/local/bin/darkline`, `/opt/homebrew/bin/darkline`, `/usr/bin/darkline`, then `darkline` on `PATH`. No
vendor-specific prefix is assumed.

## Where the OCR models are looked for

The first existing directory wins: `options.ocrModelsDir`, `READER_OCR_MODELS`, an `ocr-models` folder beside the
binary, an `ocr-models` folder one level above that, `/usr/local/share/darkline/ocr-models`,
`/usr/share/darkline/ocr-models`, then `<XDG_CACHE_HOME>/reader-ocr/models`. OCR is optional. With no model directory,
`tools.pdf.status` still reports `state: "ready"` for ordinary PDF reading. With a directory, the plugin checks for
both detection and recognition models. If either is missing, `state` is `"error"` and `nextStep` names the required
models to add. It gives the path when it fits in 160 characters and points to `options.ocrModelsDir` otherwise.
Readiness does not prove that inference works. Request OCR to check it and report `UNAVAILABLE` if it cannot run.

## Bounds and staging

- `maxOutputBytes` limits the standard output accepted from one `darkline` call (minimum 65,536 bytes, default
  16,777,216 bytes, maximum 67,108,864 bytes). A larger answer is refused with `TOO_LARGE`.
- Staged output files have their own limits, separate from `maxOutputBytes`: at most 2 GiB (2,147,483,648 bytes) in
  aggregate and at most 5,000 files per write. The free space of the workspace disk is checked before the command runs,
  and a running command is stopped when its files pass the limit or nine tenths of the space that was free.
- `timeoutMs` limits one `darkline` call and the staging/install budget (minimum 1,000 ms, default 120,000 ms, maximum
  600,000 ms). A timed out call is refused with `UNAVAILABLE` and a next step that names the timeout option.
- One write may stage at most 5,000 output files. Filenames are checked to be safe, non-symbolic and at most 255 bytes;
  templates may use placeholders only in the final filename. Commits stage in an adjacent private workspace directory,
  bind approved overwrites to the reviewed file identity and content, install new outputs with atomic no-replace hard
  links (no cross-device copy fallback), and roll back on failure. If a target is on another filesystem or cannot be
  installed with a hard link, fail closed before changing user files or preserve externally changed content and the
  previous file in the retained private work directory with an uncertain outcome and no automatic retry; use a new
  output path or a private folder on the workspace filesystem instead.
- Preview narrowing kept by this plugin: at most 32 accessibility alt/decorative entries and 300 characters each (no
  control characters), at most 16 redaction targets and form fields, 300-character text values, at most 5,000 split
  parts/outputs, and placeholder tokens only in the final filename. Individual split outputs are listed when they fit
  within the contract's 20 change lines and 500-character line limit; a preview requiring more is refused explicitly
  rather than hiding an overwrite (using fewer parts or fresh output paths resolves it). Header/footer slots equal to the exact empty string
  are skipped, whitespace-only slots are accepted, and used slots keep the 300-character/control limit. Transform
  takes `[original, revised]` for `overlay` and `replace_pages`, several files for `merge` and `images_to_pdf` and one
  file otherwise. Export supports `md`, `txt`, `docx` and `xlsx` (not
  upstream `--to json`); render omits upstream layer/raster-thread options; diff returns regions in `mode: "visual"`
  without writing diff images; redaction defaults `removeHidden: true` (unlike upstream's warning-only default).
  Redaction regex validation is left to upstream Rust regex syntax, so invalid patterns surface as `invalid_argument` at
  commit.
- `allowUntestedHost` is accepted and has no effect. The plugin starts on other OpenCode versions, and status reports them as untested.
