# Installation

`pdf-plugin` installs from a release tag with no runtime npm dependencies (`dist/index.js` is bundled).

```sh
opencode plugin add github:we-the-rebel-alliance/pdf-plugin#v0.0.0-beta.1
```

`v0.0.0-beta.1` is a beta release for OpenCode 2.6.7. It targets OpenCode `2.6.7` only. The manifest's `tested` list is empty; an
outside host starts and reports its untested status, and a missing required host API refuses with `UNAVAILABLE` naming
the API. No account or sign-in is needed.

The beta uses host-supplied native assets only. The plugin tarball contains no `darkline` binary or CLI archive and no
OCR model file, and the release attaches none. The host provides the static `darkline` CLI binary: on `PATH`, or at
`options.binaryPath`, or named by `PDF_DARKLINE_BIN` or `DARKLINE_BIN`, or in the user's `~/.local/bin` or a standard
system location. For optional OCR, install the pinned FP16 PP-OCR ONNX models at `options.ocrModelsDir`, or at
`READER_OCR_MODELS`, or in an `ocr-models` folder beside the binary, or in the machine's XDG cache at
`~/.cache/reader-ocr/models`. Pins for every CLI archive and executable, OCR target, upstream FP32 source, conversion
recipe and immutable upstream notice are in [manifest/native-assets.json](https://github.com/we-the-rebel-alliance/pdf-plugin/blob/master/manifest/native-assets.json); exact
licence texts and limitations are in [THIRD-PARTY-NOTICES.md](https://github.com/we-the-rebel-alliance/pdf-plugin/blob/master/THIRD-PARTY-NOTICES.md). `tools.pdf.status` reports
whether the binary is ready. If the selected model directory lacks a detector or recogniser, `nextStep` names the
missing model. A ready response omits the model inventory.
Request OCR to discover availability, and report `UNAVAILABLE` rather than claiming OCR ran when the models are absent.
