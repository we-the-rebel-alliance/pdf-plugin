# Contract

What this repository is for, what it is not for, what it publishes, what it consumes and who runs it.

- **For:** local workspace PDF inspection, text extraction, OCR, search, rendering, comparison, transformation, export,
  annotation, form filling, and redaction in OpenCode via Darkline (`darkline` CLI).
- **Not for:** network scanner discovery, outbound HTTP form submission, remote PDF services, or plain text and image
  editing outside PDF workflows.
- **Publishes:** a GitHub Release holding:
  - the packed plugin tarball (`capabilities.version` 2, package version `0.0.0-beta`, on plugin-contract
    v0.0.0-beta.1);
  - `conformance.json`, the `plugin-kit conformance --json` report;
  - `SHA256SUMS`, bare-filename SHA-256 digests.
- **Consumes:**
  - `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta.1, pinned in `package-lock.json` to commit
    `db6f0b6c3d407022e0ec8527df9063589a33fc10`;
  - OpenCode `@opencode/plugin` 2.6.7 and `@opencode/sdk` 2.6.7 with exact host `opencode: "2.6.7"` and `tested: []`
    pending stock binary verification;
  - host-installed or configured `darkline` CLI (`anomalyco/darkline` commit `9709f6dc7c79`, Darkline 1.2.0) and
    optional local FP16 PP-OCR models.
- **Run by:** OpenCode `2.6.7`; `deploy` does not run it. The plugin is account-free and presents no sign-in.

## Plugin artwork

The folded sheet in `assets/icon.svg` identifies the PDF plugin.
The original artwork and its 128 and 256 pixel PNGs ship under the repository's MIT licence.
Hosts resolve these files through `presentation.v1.json`, which stays at schema version 1 and omits `connection`
because the plugin has no accounts.
