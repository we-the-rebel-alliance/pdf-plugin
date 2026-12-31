# Changelog

All notable changes to `@we-the-rebel-alliance/pdf-plugin` are recorded in this file.

## [0.0.9] - 2026-12-31

- Fix Markdown exports with figures. Darkline 1.9.14 writes links relative to the temporary document. The plugin
  now resolves them from the saved Markdown file, escapes folder names and reports the installed image paths.
- Check the links against the staged files before installing the export. Test real illustrated PDFs with the default
  and custom folders. A missing figure leaves the workspace unchanged.

## [0.0.8] - 2026-12-31

- Update the host-supplied Darkline pin to 1.9.14 and the plugin contract to v0.8.4. Verify the signed sums,
  four platform archives, executable digests and 12 unchanged PP-OCR model files.
- Inspect hidden text, signed revisions, links, scripts, images, embedded models, text blocks, page scales and
  measurement takeoffs through `info`. Signature inspection makes no signer trust decision.
- Preview and commit revision overlays, page replacement with markups, table cell edits and length measurements.
  Keep both inputs bound to the preview and stage each output in the workspace.
- Exercise the new workflows and image-only OCR in CI with the real Linux binary. Confirm that replaying a
  completed plan for each of the six actions returns the same result without writing again.

## [0.0.7] - 2026-12-30

- **Documentation unification:** aligns `README.md` to the canonical ten-section layout, moves the native assets
  boundary to `docs/reference/native-assets.md` and links it from the README and the docs navigation, pins the
  install example to `#v0.0.7`, removes stale approval wording so every page reflects allow-by-default under
  `options.access: "all"` alongside `ask-changes` and `read-only`, and keeps the skill complete over all four read
  methods (`info`, `text`, `search`, `diff`) and all six actions (`render`, `transform`, `export`, `annotate`, `form`,
  `redact`).
- **Release:** prepares plain version `0.0.7` in `package.json`, `package-lock.json`, docs and the conformance
  fixture; `dist/index.js` and `fixtures/conformance.json` are regenerated from the updated sources and pins.

## [0.0.6] - 2026-12-30

- **Contract:** moves `@we-the-rebel-alliance/plugin-contract` to `plugin-contract` v0.8.3, commit
  `cccf84a31421717b335bde9f7d06bf86e5a863ec`, over `git+https://`, and rebuilds `dist/index.js`, `fixtures/conformance.json`
  and `NOTICE`.
- **Allow-by-default permissions:** under `options.access: "all"` every non-denied method runs by default under the
  person's OpenCode permission rules; `ask-changes` asks before every mutating method (`render`, `transform`, `export`,
  `annotate`, `form`, `redact`), `read-only` denies them with no prompt, and manifest `effect: "deny"` and explicit user
  `ask` or `deny` rules always apply. Removes the inert `effect: "ask"` declarations from the `export` and `redact`
  methods, refreshes the access option text, tool descriptions, preview wording, skill and docs to match the contract.
- **Sources and actions audit:** verified all 4 read methods (`info`, `text`, `search`, `diff`), 6 preview-then-commit
  actions (`pdf.render`, `pdf.transform`, `pdf.export`, `pdf.annotate`, `pdf.form`, `pdf.redact`) and the Darkline
  1.2.0 command surface. The plugin stays actions-only over user-specified workspace PDF paths with `sources: []`: it
  has no accounts, cursors, external feeds or snapshot provider, and every operation requires an explicit confined
  path. The six actions cover the local render, transform, export, annotate, form and redact command families, with
  preview/commit validation, staging, rollback and untrusted framing; network `scan`, outbound `submit`, encryption,
  low-level authoring and remaining read-only metadata commands stay out of scope by design and no fake source or
  action is declared.
- **Release:** prepares plain version `0.0.6` and tag `v0.0.6`; the custom `release.yml` creates a normal
  non-prerelease release for any tag without a hyphen, and its version check accepts `v0.0.6`. Updates README, docs,
  skills and tests to plain release tags and removes stale beta pins.

## 0.0.0-beta.3 (2026-12-28)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.6, commit `c8fbd1b6d9af4bdb8459ef82f6979051c16aed23`.

## 0.0.0-beta.2 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- **Tests and CI:** downloads and SHA-256 verifies the pinned Darkline 1.2.0 (`linux-x64-musl`) binary in CI and adds a real-binary test covering form filling and redaction while verifying the original PDF stays unchanged.

## [0.0.0-beta.1] - 2026-12-27

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- **Storage of previews:** the content of a preview is deleted from the local file when its commit ends, or at the next
  preview or start after its 15 minutes if nobody commits it. The answer of a successful commit stays for at least seven
  days, so a repeated commit gets the same answer and nothing runs twice.

## [0.0.0-beta] - 2026-12-27

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.

`v0.0.0-beta` is a beta release for OpenCode 2.6.7.

- Initial `@we-the-rebel-alliance/pdf-plugin` implementation wrapping Darkline's headless `darkline` CLI (`info`, `text`, `search`, `diff`, `pdf.render`, `pdf.transform`, `pdf.export`, `pdf.annotate`, `pdf.form`, `pdf.redact`) with strict workspace path confinement, untrusted data framing, and static `musl` + FP16 PP-OCR packaging workflow.
- **OpenCode baseline bump:** raise the beta host baseline from OpenCode `2.6.6` to `2.6.7`, keeping `tested: []`,
  and refresh the `@opencode/plugin` and `@opencode/sdk` `2.6.7`
  development pins without changing the contract pin.
- **Release cleanup:** remove unused helpers, limit the runner allowlist to commands and flags the provider sends,
  tighten tool descriptions, skill routing and the namespace line with clear boundaries against text, image, document,
  GWS and Notion plugins, correct access and option documentation, and use British English consistently.
- Name the required detector or recogniser missing from an OCR installation, even when the directory path is long.
- Record separate evidence for the Linux x64 CLI smoke test and two offline conversions of each of the six
  pinned OCR models. Both conversions matched the published bytes. OCR inference remains untested.
- **Host-supplied native assets boundary:** keep beta binaries and OCR models host-supplied with no binary or model
  distribution and no release workflow change; add `manifest/native-assets.json` with separate pins for every CLI
  archive and executable, OCR target and upstream FP32 source, source-revision/run/manifest identity and conversion
  toolchain/recipe, preserve the verbatim upstream OCR notice with a separate `disable_shape_infer=True` addendum,
  add exact pinned `LICENSE-MIT` and `LICENSE-APACHE` texts, and add lightweight drift, package and documentation checks.
- **v2 manifest and exact host beta:** set the package version to `0.0.0-beta`, manifest wire
  `capabilities.version: 2`, host `opencode: "2.6.6"` with `tested: []`, and exact
  `@opencode/plugin` and `@opencode/sdk` `2.6.6` development pins.
- **Action metadata:** replace each action's single `effect` with the v2 `effects` list. `pdf.render`,
  `pdf.transform`, `pdf.export`, `pdf.annotate` and `pdf.form` declare `["local"]`; `pdf.redact` declares
  `["irreversible"]`. All six actions declare `reversible: false` because no tested undo action is exposed, and
  `redact` keeps method `effect: "ask"`.
- **No sign-in:** the account-free plugin omits `accounts` and keeps presentation v1 without `connection`; `status`
  answers `accounts: []`.
- **Preview, approval and synthetic file tests:** prove all 17 methods and 6 actions, effect-free previews with unchanged
  workspace snapshots, declined and unapproved redaction leaving no output, approved redaction and form-fill file
  changes, page citations, optional OCR absent and present, path escapes, output/timeout bounds, and the pinned
  Darkline/OCR metadata against disposable synthetic files and a strict fake CLI.
- **Refreshed skill and docs:** add page citation guidance, optional OCR handling, approval and decline rules, workspace
  limits and examples to `skills/pdf/SKILL.md` and regenerate the manifest-derived documentation.
- **Review follow-up:** freeze the exact split page count, names, source pages and digest in the preview plan and refuse a changed count at commit even with unchanged bytes; pack/report every split output and overwrite within the 20-line/500-character plan limits or explicitly refuse oversized plans; record precise bigint inode/size/mtimeNs/ctimeNs metadata around each content hash, verify completion with short opposite-order metadata sweeps instead of heavy re-reads, guard each known file immediately before destructive cleanup, and never recursively delete unknown entries; preserve modified backups, replaced outputs, edited quarantined files and unknown entries in a retained private work directory with actionable recovery guidance, with regressions for all these interleavings.
- **Cleanup guard review:** validate every held private file and installed destination before the first cleanup unlink; sweep installed destinations before the final private-file metadata guard immediately at each unlink (documenting the unavoidable final-instant assumption without filesystem locking); refresh only expected link-count ctimeNs across remaining hard-link aliases without restamping mutable metadata or content; keep changed partial-rollback backups uncertain and available in the retained work directory while restoring them best-effort; add deterministic regressions for held-file prevalidation preserving later backups, held-descriptor backup edits during the destination drift scan, mutated aliases during cleanup, committed outputs and changed backups.
- **Upstream reconciliation:** mirror split `{n}` zero-padding, `{start}`/`{end}`, repeated placeholders, `every`/`at`/`ranges` selectors and exact commit sets bounded at preview from read-only page metadata and frozen inputs; parse stream commands (`text`, `words`, `grep`) as strict NDJSON with uniform `{schema, records}` envelopes, expected schema IDs and a uniform grep no-match answer; label Markdown as `pdf.markdown/1` with upstream HTML page comments; expose redaction `removeHidden` (default true), `fill`, `id`, `allowIncomplete`, positive area sizes, Rust-regex pass-through, hidden-copy/incomplete warnings and `redaction_incomplete` error mapping; validate BCP 47 language and upstream whitespace locators; reject extra files for single-input transforms; rewrite final result paths and Markdown figure links; map structured `reader.error/1` without argv; expose diff change/visual/text modes and render format inference/controls plus export options; narrow and document unsupported options. Harden staging by creating private directories before moving originals, revalidating moved backups and installed destinations immediately before success, and preserving concurrent-writer edits as uncertain outcomes without cleanup deletion.
- **Review edge hardening:** bind approved overwrites to the reviewed device, inode, size, SHA-256, mtime, ctime and
  mode; install new outputs with atomic no-replace hard links from the adjacent private work directory and fail closed
  without a cross-device copy fallback; verify moved backups and quarantine rollback paths before removing only this
  transaction's exact file, preserving externally changed content and the previous file in the retained private work
  directory with an uncertain outcome and no automatic retry; reject repeated/ambiguous split placeholders and
  non-contiguous or missing split part numbers; reject empty object, scalar and malformed NDJSON CLI responses with
  command-aware checks; preserve exact reviewed accessibility alt text and decorative entries, reject whitespace-only alt
  text, and never echo rejected control-bearing input.
- The `@we-the-rebel-alliance/plugin-contract` dependency is pinned by git tag and lock entry.
- **Review hardening:** centralise request validation for previews and commits; reject invalid command variants and
  malformed redaction areas before confirmation; resolve and verify render and split template expansions, existing
  files, symbolic links and overwrite intent at preview and commit; show exact form, metadata and header/footer values
  within plan limits; require confirmation for `pdf.export`; stage commits in a private workspace work directory with
  bounded filenames, file count, aggregate bytes and time, input hash checks and safe rollback/uncertain outcome;
  correct OCR status documentation and skill guidance.

## [0.0.5] - 2026-12-20

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## [0.0.4] - 2026-12-20

- **Darkline `1.2.0` upstream pin (`anomalyco/darkline@9709f6dc7c79`):** updates `manifest/darkline.json` from `4bb67b36ad79` to `9709f6dc7c790b9cce61b83821996efe228cff5f` (picking up Darkline `1.0.0` through `1.2.0` rendering, font/ToUnicode/CJK, BrotliDecode, form script, and borderless table export fixes), and updates `licenses/darkline-NOTICE.txt` and `THIRD-PARTY-NOTICES.md` (`image-webp =0.2.5`, root `LICENSE-MIT` / `LICENSE-APACHE`).
- **New Darkline CLI capabilities:** adds `sizes`, `colors`, and `standards` flags plus `standards` and `watermarks` sections to `info`; adds `webp` format and `darkPages` to `pdf.render`; adds `linearize` to `compress` and new `pdf.transform` operations (`nup`, `booklet`, `margins`, `greyscale`, `pdfa` with `checkOnly`, `remove_watermarks`, `accessibility_repair`); adds `header_footer` to `pdf.annotate`; and adds `annotations` to `form flatten`.

## [0.0.3] - 2026-12-19

- **OpenCode 2.6.4 and contract pin (`v0.9.0`):** upgrades `@opencode/plugin` and `@opencode/sdk` to `2.6.4`, sets `host.opencode` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4", "2.5.1"]`), and pins `@we-the-rebel-alliance/plugin-contract` (`plugin-contract` v0.9.0) at commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a` over `git+https://`.

## 0.0.2 (2026-12-19)

- The Release workflow now packs `conformance.json` with `plugin-kit conformance --json` and fails when the report's
  `ok` is not `true`, so the pack step no longer stops with `KIT_USAGE: check takes no positional arguments`.

