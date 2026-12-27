# Third-Party Notices

For the beta, `pdf-plugin` uses host-supplied native assets only. The plugin tarball does not contain and the
GitHub Release does not attach any `darkline` CLI archive or binary, or any PP-OCR model file. The host installs
`darkline` and, when OCR is wanted, the pinned FP16 PP-OCR models. [manifest/native-assets.json](manifest/native-assets.json)
records the pinned identity of every CLI archive and inner executable, every OCR target and upstream FP32 source, the
source revision and offline verification identities, the conversion toolchain and recipe, and the immutable upstream
notice and licence texts. [manifest/darkline.json](manifest/darkline.json) remains the unchanged runtime and model pin.

## Darkline (`anomalyco/darkline`)

- Repository: https://github.com/anomalyco/darkline
- Release: `v1.2.0` (version `1.2.0`), release ID `489568801`, lightweight tag, `immutable=false`
- Pinned commit: `9709f6dc7c790b9cce61b83821996efe228cff5f`
- Pinned tree: `336ddc4682a37a5e5c741080d34ee0874fa79763`
- Workspace licence: `MIT OR Apache-2.0` (`Cargo.toml`, rust-version `1.99.1`)
- Exact upstream licence texts, copied verbatim from the pinned root:
  - [licenses/darkline-LICENSE-MIT.txt](licenses/darkline-LICENSE-MIT.txt): 1,064 bytes, SHA-256
    `b1fe69afe2f6fe0884efc8936dab69bbdf3a319b3828a965ee1304fbd6a60021`, git blob
    `66aed1269d38e8aa2c090fbe20c52775e0fa9b32`
  - [licenses/darkline-LICENSE-APACHE.txt](licenses/darkline-LICENSE-APACHE.txt): 11,358 bytes, SHA-256
    `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`, git blob
    `d645695673349e3947e8e5ae42332d0ac3164cd7`
- [licenses/darkline-NOTICE.txt](licenses/darkline-NOTICE.txt): plugin-authored summary naming key crates and bounded
  fallback fonts. The exact fallback-font OFL 1.1 and Liberation Font License texts and a complete Cargo dependency
  licence inventory are not present in the retained verified offline sources; they are not invented or included here.
- Offline verification evidence: 39,278 bytes, SHA-256
  `461ed5d69020617aad349fc4abb4bf5fdc42e6d8c42c2619c096973beceabfc3`, result `pass`.

### CLI archives and executables

Each v1.2.0 archive contains exactly one regular root member `darkline` at mode `0755` and no licence or notice file.
Archive sizes and digests are covered by the Ed25519-signed `SHA256SUMS` (2,167 bytes, SHA-256
`eb7588466ae77c483e9d789b26734a5d9741619b747913443d90bfbd64aac2f4`) anchored by `.github/release/signing.pub`
(SHA-256 `72a7f6f1fc75173fad538d96799c0cc788f9b020c9f3ab6d0fb5b55eda9347e9`, OpenSSH fingerprint
`SHA256:SF7/UhdEieZA4cy8qN537TI2H9LbORIloa5xK89sRkM`). Inner executable sizes and digests are recorded
observations. A separate offline smoke test ran only the `linux-x64-musl` executable. It made 46 confined CLI
invocations with synthetic fixtures and no OCR models. Evidence SHA-256:
`6cba7762e771de198d9ab9b4ee77124bb6fc572efffc01f7985bf8108c162833`.

| Target | Triple | Archive | Archive bytes | Archive SHA-256 | `darkline` bytes | `darkline` SHA-256 |
|---|---|---|---:|---|---:|---|
| `linux-x64-musl` | `x86_64-unknown-linux-musl` | `darkline-1.2.0-linux-x64-musl.tar.gz` | 23561110 | `e7f681818c94a7b03d9783c211452e1718d290c5eacc29527a793d2f34cf019e` | 61552592 | `a385a34fef4bcb9b3c2ebc6375a4e57579617ac4e0ee3de0c6199c3e51291806` |
| `linux-arm64-musl` | `aarch64-unknown-linux-musl` | `darkline-1.2.0-linux-arm64-musl.tar.gz` | 21914615 | `79d1adb206acbabd45ece10065a422ac9fbbfec55be16e53324721ccb79d0b90` | 55444104 | `723de978536a168b36e297611a56ea134398a2d2e3ea10f351791571354573aa` |
| `darwin-arm64` | `aarch64-apple-darwin` | `darkline-1.2.0-darwin-arm64.tar.gz` | 19710517 | `292e0e37ca522dbcc299547cb9dadc2c6b00840aaab381c137d29d82e2514503` | 50419536 | `d1bf38e4ed5e38d90ce4d55b4262abb7ece6f940f04023a24cd2e216c589f189` |
| `darwin-x64` | `x86_64-apple-darwin` | `darkline-1.2.0-darwin-x64.tar.gz` | 21983433 | `e7e6b659a444468aa6559955e4b7f5d1a52d5d00e232465ffea2af8b983fb132` | 55769840 | `2919d05e968a300ae27baf2ea76a0a9e26f5fd0fd1f32b4de731376a104b823b` |

The Linux musl targets are static with no program interpreter or shared library dependency; the Darwin targets are
Mach-O dynamic executables with a code-signature load command present. The checks did not cover Darwin code-signature
validity, notarisation or runtime behaviour. `native.yml` builds only the two Linux musl targets and its workflow artifacts are
not attached to the plugin GitHub Release.

## PaddlePaddle PP-OCR ONNX models

- Declared licence: Apache-2.0
- Base URL for published target files: `https://anoma.ly/release/darkline/files`
- Pinned upstream conversion manifest `models/ocr/manifest.tsv`: 5,863 bytes, SHA-256
  `67b9314f5a4758723547f8ef87ee1b67d786bb208d11032a1e05b530cb8adc60`, git blob
  `fdcf5ca6e6b6881762e48f1c2e401e09ac5f5ab7` (version `1.0.0`, 19 rows: 12 upstream, 6 FP16, 1 repository notice)
- Upstream source release: `ocr-models-source-1.0.0`, release ID `474530345`, mutable prerelease (`immutable=false`),
  tag commit `850a34c2ca0e7e6ec298aa4c52d5a40943d551c3`, which differs from the pinned Darkline commit. The release body
  claims byte-identical mirroring of PaddlePaddle Hugging Face exports as of 2026-12-09; Hugging Face originals were
  not contacted and that claim was not independently checked.
- Verbatim upstream notice [licenses/paddleocr-NOTICE.txt](licenses/paddleocr-NOTICE.txt): 1,729 bytes, SHA-256
  `e7d7665077d905f73aedbf7ef268e06a445056a70d74f1613023dc370cb1d94e`, git blob
  `5fc887ec518bcdabd945c5339fedaa9a40ccc296`.
- Addendum [licenses/paddleocr-NOTICE-ADDENDUM.md](licenses/paddleocr-NOTICE-ADDENDUM.md): 2,958 bytes, SHA-256
  `e3e974b3ee1814bd1ac307f942d7c7f807bfaf5d22cc2de9ec0d7e85a9824b9f`. It corrects the upstream notice's conversion
  description, which omits `disable_shape_infer=True`, and records the pinned toolchain without editing the verbatim
  notice.
- The upstream `models/ocr` tree contains the notice and no full Apache-2.0 licence file. The exact Apache-2.0 text
  from the pinned Darkline root is included separately as
  [licenses/darkline-LICENSE-APACHE.txt](licenses/darkline-LICENSE-APACHE.txt); its provenance is recorded above and
  it is not a legal compliance determination.

### Pinned OCR targets and upstream FP32 sources

All target byte lengths are measured observations: YAML lengths also match GitHub release metadata, while FP16 ONNX
target lengths have no authoritative upstream length pin. The verification retained the six FP32 source files
and six shared YAML files outside this package. The hashes below identify the captured bytes.

| Model | Target file | Target bytes | Target SHA-256 | Upstream source | Upstream SHA-256 |
|---|---|---:|---|---|---|
| `PP-OCRv6_small_det` | `inference.onnx` | 4977468 | `b53dc00c618e9c77d2602b815527d9c4ac74a4916b54971e4da9643bbc8364cc` | `PP-OCRv6_small_det.onnx` | `d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e` |
| `PP-OCRv6_small_det` | `inference.yml` | 885 | `193f435274bf9f0b5f71a929bbfbcf148282df7e633b34e7c373e8f44741b516` | `PP-OCRv6_small_det.yml` | `193f435274bf9f0b5f71a929bbfbcf148282df7e633b34e7c373e8f44741b516` |
| `PP-OCRv6_small_rec` | `inference.onnx` | 10624362 | `3d994c22285b8dba95d3e92add80191640054e92c316bb04b6b303a562947743` | `PP-OCRv6_small_rec.onnx` | `5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634` |
| `PP-OCRv6_small_rec` | `inference.yml` | 150579 | `ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1` | `PP-OCRv6_small_rec.yml` | `ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1` |
| `PP-OCRv6_tiny_det` | `inference.onnx` | 927431 | `ff8cc3111288b0b1c2c364a5c9c0f4187278a701c9874718ce6eccbc00e76a8f` | `PP-OCRv6_tiny_det.onnx` | `193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8` |
| `PP-OCRv6_tiny_det` | `inference.yml` | 883 | `3ac018be6f97499a08faa3bbdeb33640968d9307f6736d152902747a9f259593` | `PP-OCRv6_tiny_det.yml` | `3ac018be6f97499a08faa3bbdeb33640968d9307f6736d152902747a9f259593` |
| `PP-OCRv6_tiny_rec` | `inference.onnx` | 2253959 | `4831ab3e84fc176b8a0839da81076a550301a7468f3c3eb3e9b3cdb8e8721cad` | `PP-OCRv6_tiny_rec.onnx` | `9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6` |
| `PP-OCRv6_tiny_rec` | `inference.yml` | 55571 | `66170210bad538e83fff3c4a3867e547d6bf20b50d64b20347c4b913f3034ea1` | `PP-OCRv6_tiny_rec.yml` | `66170210bad538e83fff3c4a3867e547d6bf20b50d64b20347c4b913f3034ea1` |
| `arabic_PP-OCRv5_mobile_rec` | `inference.onnx` | 4040757 | `c02343e2bc220ef58e608eeec727479577c000734e56acbbe32c4a918c5ac4af` | `arabic_PP-OCRv5_mobile_rec.onnx` | `799113ebf267fbe742deb99eb36e8d42c9ddc5291ceacf92add41b4d52a59110` |
| `arabic_PP-OCRv5_mobile_rec` | `inference.yml` | 6165 | `21368419e6c016c31db55d316d59e11c128e1913e6e6fe10287084710043d3a6` | `arabic_PP-OCRv5_mobile_rec.yml` | `21368419e6c016c31db55d316d59e11c128e1913e6e6fe10287084710043d3a6` |
| `PP-LCNet_x1_0_doc_ori` | `inference.onnx` | 3413141 | `552057248332dde371c3685526fa3e3376e1a6bf5d69e2a340960222f114b659` | `PP-LCNet_x1_0_doc_ori.onnx` | `af9a0a4f317ff0709ce752067807f819cb15d883f8ecad89f28df1c6ee2d9c92` |
| `PP-LCNet_x1_0_doc_ori` | `inference.yml` | 766 | `9e195eb729a8173588cd0e8a852c8b373aa606e79e77b4ac7d8346f5426caf26` | `PP-LCNet_x1_0_doc_ori.yml` | `9e195eb729a8173588cd0e8a852c8b373aa606e79e77b4ac7d8346f5426caf26` |

### Conversion recipe and status

The pinned recipe in `.github/release/prepare-models.sh` (git blob `04139dd53d1270b405294b645b392f8e37bf4d4c`,
8,497 bytes) uses `float16.convert_float_to_float16(model, keep_io_types=True, disable_shape_infer=True)` and converts
each FP32 source twice, requiring bit-identical output before the target SHA-256 check. The pinned
`.github/workflows/release-models.yml` installs `onnx==1.23.2`, `onnxconverter-common==1.16.0`, `numpy==2.5.5`,
`protobuf==7.36.2`, `ml-dtypes==0.7.0`, `packaging==26.4` and `typing-extensions==4.16.0`.

An independent implementation of that recipe **reproduced all six FP16 models offline** on CPython 3.12.3,
Linux x86_64 with glibc. Each model produced identical bytes in two isolated runs, matching the published
target. The conversion record is 88,148 bytes, SHA-256
`21fde22e31ef336371de2f1b6f462b210d2fe9fa4b67197331309ccf27801a1c`. This result covers the retained prerelease
inputs and the pinned toolchain. The check did not run the upstream script or assess OCR inference or quality.

The separate offline OCR inventory proof is
47,161 bytes, SHA-256 `ad23e2283a94d4fd89c9a9b790d274055880a49ba38b54d64f05109066d1c1e1`, with 17 checks passing and
target-set SHA-256 `819793eeff1708247b8d5fd0e8db81c72d9dbe67ce21c6caaf8953205dcdbbb6`. Its metadata and the Darkline CLI
evidence are identity inputs recorded in [manifest/native-assets.json](manifest/native-assets.json), not acceptance or
a legal compliance determination.
