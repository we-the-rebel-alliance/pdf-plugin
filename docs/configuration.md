# Configuration

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin methods may do: reads always run; writes run under all, ask under ask-changes, and are off under read-only. |
| `allowUntestedHost` | boolean | `false` | Start outside the tested OpenCode range. |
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

In order: `options.ocrModelsDir`, `READER_OCR_MODELS`, an `ocr-models` folder beside the binary (upstream's own
installer convention), `/usr/local/share/darkline/ocr-models`, `/usr/share/darkline/ocr-models`, then
`<XDG_CACHE_HOME>/reader-ocr/models`. `tools.pdf.status` reports which directory won, the pinned variant, and every
pinned model with whether its `inference.onnx` is present.
