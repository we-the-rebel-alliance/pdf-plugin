# PaddleOCR notice addendum

This addendum accompanies the verbatim upstream notice in `licenses/paddleocr-NOTICE.txt`. That notice is
byte-identical to `models/ocr/NOTICE.txt` at pinned `anomalyco/darkline` commit
`f6120199e37b985e54ac7d2f604cccb632c9f616` (1,729 bytes, SHA-256
`e7d7665077d905f73aedbf7ef268e06a445056a70d74f1613023dc370cb1d94e`, git blob
`5fc887ec518bcdabd945c5339fedaa9a40ccc296`). It is preserved verbatim and must not be edited. This addendum records
a correction and additional provenance without changing the upstream notice.

## Conversion call correction

The upstream notice describes the FP16 conversion as `convert_float_to_float16(keep_io_types=True)`. The pinned
upstream `.github/release/prepare-models.sh` (8,497 bytes, SHA-256
`6a08841475a67c34eb06178e4e653b9f963b5cc54380b299d275d43ba527e2ee`, git blob
`04139dd53d1270b405294b645b392f8e37bf4d4c`) calls:

```text
onnx.save(float16.convert_float_to_float16(model, keep_io_types=True, disable_shape_infer=True), sys.argv[2])
```

The upstream notice omits the `disable_shape_infer=True` argument. The pinned script is the source for the recipe
recorded here and in `manifest/native-assets.json`; it was read statically and not executed for this plugin metadata.

## Pinned conversion toolchain

The pinned upstream `.github/workflows/release-models.yml` (13,034 bytes, SHA-256
`c0a0f74712192844b7ce8fd29d9dd0e82a9a404406e9336b066d375b48ec9405`, git blob
`63cde598343afa739b5d4ab9e2220d791cc3f072`) installs these exact versions:

- `onnx==1.23.2`
- `onnxconverter-common==1.16.0`
- `numpy==2.5.5`
- `protobuf==7.36.2`
- `ml-dtypes==0.7.0`
- `packaging==26.4`
- `typing-extensions==4.16.0`

The pinned `prepare-models.sh` converts each FP32 source twice and requires bit-identical output before checking the
published target SHA-256. An independent implementation of the recipe reproduced all six FP16 models offline on
CPython 3.12.3, Linux x86_64 with glibc. For each model, two isolated runs produced identical bytes matching the
published target. Conversion evidence SHA-256: `21fde22e31ef336371de2f1b6f462b210d2fe9fa4b67197331309ccf27801a1c`.

The inputs were the six pinned ONNX files from the mutable `ocr-models-source-1.0.0` prerelease. The verification
retained those files and six matching YAML files separately from this package. The check covered the captured
bytes and toolchain only. It did not contact Hugging Face, run the upstream script or test OCR inference.

## Licence text provenance

The upstream `models/ocr` tree contains this notice and no full Apache-2.0 licence file. The exact Apache-2.0 text
from the pinned Darkline root `LICENSE-APACHE` is included separately as `licenses/darkline-LICENSE-APACHE.txt`
(11,358 bytes, SHA-256 `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`). That root file is the
Darkline repository's dual licence file; its inclusion here records verified text and is not a legal compliance
determination.
