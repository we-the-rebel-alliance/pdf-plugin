# Testing

CI checks the archive and executable digests for Darkline 1.9.14, then downloads and verifies the 12 model files.
To repeat the native tests locally, set `DARKLINE_BIN` to the verified executable and `DARKLINE_TEST_MODELS`
to the directory containing the model folders, then run `npm test`. The native tests read back the form, redaction,
hidden text, table cell, carried markup and measurement, validate the PDF overlay and check the input bytes.
An illustrated PDF exercises Markdown export. The test opens each linked figure and checks the reported paths
for default and custom folders, including spaces, parentheses, a hash and a per cent sign.
The OCR test renders a synthetic label, builds an image-only PDF, checks that plain extraction returns no text
and requires OCR to recover the label. The release measurements and CLI smoke summary are in `test/evidence/`.

The generic conformance worker has no local Darkline executable, so it reports six `T1.replay-safe` warnings.
CI tests these cases in `test/host/act.test.ts` with the pinned executable. Each registered action runs once
and then receives the same `planId` again. The test compares the answers, output inode and change time, and
the original PDF bytes. The drawing tests cover both calibrated and uncalibrated measurements.

The tests prove path confinement, subprocess hygiene, schema validation, grant verification, optional OCR handling,
effect-free previews, synthetic file changes and real OpenCode 2.6.7 host loading. They use synthetic files, a strict
fake `darkline` CLI whose command table mirrors the pinned upstream clap definitions, and disposable temporary stores.
The real-binary integration suite runs when `DARKLINE_BIN` names an executable pinned Darkline binary. Its OCR case
reads `DARKLINE_TEST_MODELS` or `READER_OCR_MODELS` when set and otherwise skips with the missing model names.
They make no provider calls, use no accounts or credentials and never touch an active host store.

## Run them

```sh
npm ci --ignore-scripts
npm test
```

## What each test proves

| Suite | Proves |
|---|---|
| `test/unit/confine.test.ts` | workspace path confinement, `projectDirectory`, `.git` refusal, symlink/traversal rejection, and a dangling symlink refused for writes |
| `test/unit/runner.test.ts` | allowlisted commands and flags, `--` separation, scrubbed env, command-aware schema and strict stream NDJSON parsing with uniform grep envelopes, structured `reader.error/1` mapping without argv leaks, network command refusal, host-neutral binary and OCR model resolution, and `maxOutputBytes`/`timeoutMs` bounds |
| `test/unit/handlers.test.ts` | `status` diagnostics including optional OCR readiness, untrusted read handlers, all 6 preview-then-commit action pairs, overwrite notices, and that a redaction preview names every target |
| `test/unit/behaviour.test.ts` | all 17 methods and 6 actions, effect-free previews with unchanged workspace snapshots, synthetic file changes for render/transform/export/annotate/form/redaction, render/split template expansion including padded `{n}`, `{start}`/`{end}`, repeated placeholders, selectors, page-metadata part bounds and exact commit sets, overwrite identity binding against same-byte inode replacement and same-size same-mtime edits, deterministic staging interleavings (including forced quarantine failure, held-writer backup edits, post-install replacement, cleanup-phase output replacement, full held-file prevalidation before the first unlink, held-descriptor backup edits during the destination drift scan before the final unlink guard, link-metadata-only refresh across remaining aliases, edited quarantined outputs, changed partial-rollback backups and preserved unknown files) with precise metadata guards and atomic no-replace installs, symbolic-link refusal, exact form/metadata/header/whitespace values, accessibility BCP 47 and whitespace locator validation without echoing control input, redaction hidden-copy/fill/allowIncomplete/id behaviour, Markdown figure-link and result-path rewriting, invalid variants, staged failure and rollback, changed input uncertainty, page citations, optional OCR absent and present, path escapes, and pinned Darkline/OCR metadata |
| `test/unit/provider-parity.test.ts` | the upstream clap parity of the exposed subset: `search`/`find` placing the confined file first, streamed `text`/`words`/`grep` schemas and uniform grep no-match envelopes, `render` format inference and sizing conflicts, `export` options and unsupported `json` refusal, `form fill --no-scripts`, `redact` options and hidden-copy warnings, `annotate add`/`link add`/`metadata set`, `diff` change/visual/text modes, `resize --size`, `compress --quality`, `repair --check`, and `split` templates |
| `test/unit/manifest.test.ts` | manifest wire version 2 validity, 17 methods, 6 actions, action effects, reversibility declarations, titled inputs, inner output schemas, tool description and namespace budgets, no sign-in and exact 2.6.7 pins |
| `test/unit/notice.test.ts` | every package inlined into the bundle has its licence in `NOTICE` |
| `test/unit/native-assets.test.ts` | host-supplied native asset boundary, `manifest/darkline.json`, pinned CLI archives and executables, OCR targets and upstream FP32 sources, source-revision/run/manifest identities, conversion toolchain and recipe, immutable verbatim notices, licence texts, addendum correction, package file list and documentation pins |
| `test/unit/lockfile.test.ts` | no installed `cross-spawn` below 7.1.0, and zero `git+ssh:` resolutions |
| `test/unit/telemetry.test.ts` | `register()` telemetry wiring on tools-only `status` calls with a disposable data root |
| `test/unit/skills.test.ts` | `skills/pdf/SKILL.md` frontmatter parsing, registration, citation guidance, optional OCR, permission guidance and workspace limits |
| `test/unit/grants.test.ts` | Ed25519 grant key reading and single-use `jti` ledger |
| `test/unit/docs-drift.test.ts` | exact OpenCode 2.6.7 host and package pins, contract pin, nav coverage, error table, and test suite list |
| `test/conformance/fixture.test.ts` | recorded `fixtures/conformance.json` status and all 6 actions replay cleanly |
| `test/integration/real-darkline.test.ts` | the pinned Darkline binary on a generated two-page synthetic PDF with one fillable field and an image-only scanned control: form fill reopened by an independent PDF reader with the original digest unchanged, redaction text and rendered pixel checks with the control page readable, optional OCR on the scanned page, and interruption, restart and replay of all six file actions with no duplicate or partial outputs |
| `test/host/bundle.test.ts` | the shipped `dist/index.js` itself: the pinned OCR model names are inlined, and `status` stays correct with the required pair, every model, and detection alone |
| `test/host/act.test.ts` | all 6 actions preview and commit end-to-end via `act()` and `register()`, effect-free redaction preview, refused commit, allowed redaction and form-fill file changes, plus allow-by-default `all`, `ask-changes`, and `read-only` rules, a refused commit, and refused missing, mis-signed and replayed grants |
| `test/host/entry.test.ts` | `Plugin.define` `setup()` wires grant verification and drives `pdf.redact` against fake `darkline` CLI |
| `test/host/host.test.ts` | exact host compatibility gate (`2.6.7`, empty `tested`, no option override) |
| `test/host/skills.test.ts` | `skills/pdf/SKILL.md` loads in the real OpenCode 2.6.7 host |
