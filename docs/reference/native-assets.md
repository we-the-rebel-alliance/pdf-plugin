# Native assets boundary

The plugin is host-supplied native assets only: no `darkline` binary or CLI archive and no OCR model file is
distributed in the plugin tarball or attached to the GitHub Release. The host provides the pinned `darkline` CLI and
the optional FP16 PP-OCR models. [manifest/native-assets.json](https://github.com/we-the-rebel-alliance/pdf-plugin/blob/master/manifest/native-assets.json)
records every CLI archive and executable pin, every OCR target and upstream FP32 source, the source-revision and
offline verification identities, the conversion toolchain and recipe, and the immutable upstream notice. Exact
upstream licence texts and limitations are listed in
[THIRD-PARTY-NOTICES.md](https://github.com/we-the-rebel-alliance/pdf-plugin/blob/master/THIRD-PARTY-NOTICES.md).
The verbatim upstream OCR notice is
[licenses/paddleocr-NOTICE.txt](https://github.com/we-the-rebel-alliance/pdf-plugin/blob/master/licenses/paddleocr-NOTICE.txt);
the omitted `disable_shape_infer=True` flag and pinned conversion tool versions are recorded only in the separate
[addendum](https://github.com/we-the-rebel-alliance/pdf-plugin/blob/master/licenses/paddleocr-NOTICE-ADDENDUM.md),
leaving the upstream notice unchanged.
