# Configuration

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin methods may do: reads always run; writes run under all, ask under ask-changes, and are off under read-only. |
| `allowUntestedHost` | boolean | `false` | Start outside the tested OpenCode range. |
| `binaryPath` | string | none | Path to the darkline CLI binary (defaults to PDF_DARKLINE_BIN, DARKLINE_BIN, /opt/metal/bin/darkline, or PATH). |
| `ocrModelsDir` | string | none | Directory holding pinned PP-OCR ONNX models (defaults to READER_OCR_MODELS, /opt/metal/share/darkline/ocr-models, or ~/.cache/reader-ocr/models). |
| `maxOutputBytes` | integer | `16777216` | Maximum stdout bytes accepted from darkline per call. |
| `timeoutMs` | integer | `120000` | Per-call timeout in milliseconds for darkline. |
<!-- /generated:configuration -->

## Environment fallbacks

- `PDF_DARKLINE_BIN` or `DARKLINE_BIN`: overrides the `darkline` executable path when `options.binaryPath` is unset.
- `READER_OCR_MODELS`: overrides the local PP-OCR ONNX model directory when `options.ocrModelsDir` is unset.
