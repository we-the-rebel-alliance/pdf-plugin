# Contract

What this repository is for, what it is not for, what it publishes, what it consumes and who runs it.

- **For:** local workspace PDF inspection, text extraction, OCR, search, rendering, comparison, transformation, export, annotation, form filling, and redaction in OpenCode via Darkline (`darkline` CLI).
- **Not for:** network scanner discovery (`scan`), outbound HTTP form submission, or external cloud PDF APIs.
- **Publishes:** a GitHub Release for each `v<version>` tag holding:
  - the packed plugin tarball (`capabilities.version` 1, on plugin-contract v0.0.0-beta);
  - `conformance.json`, the `plugin-kit conformance --json` report;
  - `SHA256SUMS`, bare-filename SHA-256 digests.
- **Consumes:**
  - `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta, pinned in `package-lock.json` to commit `06404083bb6a9f201e05c95410afefcbee0ca570`;
  - OpenCode `@opencode/plugin` 2.6.4 and `@opencode/sdk` 2.6.4 (host range `>=2.5.1 <2.7.0`, tested on `2.6.4`);
  - host-installed or configured `darkline` CLI (`anomalyco/darkline` commit `9709f6dc7c79`, Darkline 1.2.0) and optional local FP16 PP-OCR models.
- **Run by:** OpenCode hosts that install the plugin; `deploy` does not run it.

## Plugin artwork

The folded sheet in `assets/icon.svg` identifies the PDF plugin.
The original artwork and its 128 and 256 pixel PNGs ship under the repository's MIT licence.
Hosts can resolve these files through `presentation.v1.json` as plugin artwork.
