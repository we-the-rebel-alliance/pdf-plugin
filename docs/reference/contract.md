# Contract

What this repository is for, what it is not for, what it publishes, what it consumes and who runs it.

- **For:** local workspace PDF inspection, text extraction, OCR, search, rendering, comparison, transformation, export, annotation, form filling, and redaction in OpenCode via Darkline (`darkline` CLI).
- **Not for:** network scanner discovery (`scan`), outbound HTTP form submission, or external cloud PDF APIs.
- **Publishes:** a GitHub Release for each `v<version>` tag holding:
  - the packed plugin tarball (`capabilities.version` 1, on plugin-contract v0.9.0);
  - `conformance.json`, the `plugin-kit conformance --json` report;
  - `SHA256SUMS`, bare-filename SHA-256 digests.
- **Consumes:**
  - `@we-the-rebel-alliance/plugin-contract` v0.9.0, pinned in `package-lock.json` to commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a`;
  - OpenCode `@opencode/plugin` 2.6.4 and `@opencode/sdk` 2.6.4 (host range `>=2.5.1 <2.7.0`, tested on `2.6.4`);
  - host-installed or configured `darkline` CLI (`anomalyco/darkline` commit `9709f6dc7c79`, Darkline 1.2.0) and optional local FP16 PP-OCR models.
- **Run by:** OpenCode hosts that install the plugin; `deploy` does not run it.
