# Installation

`pdf-plugin` installs from its release tag with no runtime npm dependencies (`dist/index.js` is bundled).

```sh
opencode plugin add github:we-the-rebel-alliance/pdf-plugin#v0.0.1
```

It supports OpenCode `>=2.4.5 <2.6.0` (tested on `2.5.1`). The host must provide the static `darkline` CLI binary on
`PATH` (or `/opt/metal/bin/darkline`, or `options.binaryPath`) and, for OCR, local FP16 PP-OCR ONNX models at
`READER_OCR_MODELS` (or `/opt/metal/share/darkline/ocr-models`, or `~/.cache/reader-ocr/models`).
