# Installation

`pdf-plugin` installs from its release tag with no runtime npm dependencies (`dist/index.js` is bundled).

```sh
opencode plugin add github:we-the-rebel-alliance/pdf-plugin#v0.0.1
```

It supports OpenCode `>=2.4.5 <2.6.0` (tested on `2.5.1`). The host provides the static `darkline` CLI binary: on
`PATH`, or at `options.binaryPath`, or named by `PDF_DARKLINE_BIN` or `DARKLINE_BIN`, or in the user's `~/.local/bin` or
a standard system location. For OCR, install the pinned FP16 PP-OCR ONNX models at `options.ocrModelsDir`, or at
`READER_OCR_MODELS`, or in an `ocr-models` folder beside the binary, or in the machine's XDG cache at
`~/.cache/reader-ocr/models`. `tools.pdf.status` reports which of those was found, the model variant, and which pinned
models are installed.
