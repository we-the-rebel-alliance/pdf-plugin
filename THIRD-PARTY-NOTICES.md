# Third-Party Notices

This plugin invokes Darkline (`darkline` CLI) and its optional local PP-OCR models when pre-installed on the host.

## Darkline (`anomalyco/darkline`)

- Upstream repository: https://github.com/anomalyco/darkline
- Pinned upstream commit: `9709f6dc7c790b9cce61b83821996efe228cff5f` (Darkline 1.2.0)
- Declared Cargo workspace licence (`Cargo.toml` `[workspace.package]`): `MIT OR Apache-2.0` (`LICENSE-MIT`, `LICENSE-APACHE`)
- See `licenses/darkline-NOTICE.txt` for details and upstream dependency notes (`jbig2enc-rust =0.6.2` MIT/Apache-2.0, `hayro-*` MIT/Apache-2.0, `image-webp =0.2.5` MIT/Apache-2.0, `zune-jpeg` MIT/Apache-2.0/Zlib).

## PaddlePaddle PP-OCR ONNX Models

- Source: https://huggingface.co/PaddlePaddle (mirrored via `anomalyco/darkline/models/ocr/manifest.tsv`)
- Licence: Apache-2.0
- See `licenses/paddleocr-NOTICE.txt` for the verbatim upstream notice.
