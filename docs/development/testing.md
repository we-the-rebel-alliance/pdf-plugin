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

## Programmatic synthetic fixture

`test/conformance/synthetic-fixture.ts` is the public programmatic fixture module. It exports
`createFixture(factory = syntheticProviderFixture, controls?, verifyTrust?)` and `pdfSyntheticFixture`. The fixture
declares no accounts, no provider state and no `expectedEffects`: PDF's six actions write local files through the
documented fake `darkline` boundary, so claiming a generic provider effect or a state transition would be false. It
provides exact positive inputs for `status`, `info`, `text`, `search`, `diff` and all six preview methods, answers
permission asks only for the declared methods and default-account resources, and supplies a fail-closed synthetic
network adapter that refuses every request with no state or effect. Newer-kit `options` and `mcpStatus` inputs are
opt-in and validated; authority options are refused, and a returned fixture may carry only their expected values or
the default `{}` shape.

The factory is called once with one argument. `createFixture` captures an immutable independent reference and a
complete frozen specification, including callback identities and opt-in controls, before that call. It checks exact
own data descriptors, rejects accessors, symbol keys, extra fields, undeclared uncertainty, `null` accounts, sparse
arrays, non-index array properties, extra undefined nested values and mutable top-level or nested content, and
compares plugin identity, accounts, state, inputs, effects and optional controls with the immutable pre-factory
copy even when the caller mutates its controls during the factory call. The pinned factory result is checked with the pinned trust
check. A genuinely separate public factory works with one argument and its own module checks trust; an optional
explicit verifier is still honoured. An injected local wrapper returning a locally trusted fixture is refused because
the public fixture result omits hidden callbacks and this module cannot verify them.

Which checks belong to which side is explicit. `createFixture` validates ownership trust, the public fixture data,
descriptors and the unchanged specification. Tests use a disposable exact copy of the contract distribution, with one
test-only observer export in its own chunk, to prove the matching module's returned adapters and MCP tool declarations:
adapter identity against `pdfAnswerAsk` and `pdfFixtureFetch`, zero undeclared MCP tools, and exercised refusal and
network-rejection callbacks. A hidden callback, fetch or tool substitution that leaves the public fixture object
unchanged is rejected by that caller-side observer test, not claimed as visible from `createFixture`; every such test
also proves the original specification stayed intact.

The focused offline proofs are:

- `node --test test/conformance/synthetic-fixture.test.ts`: immutable reference validation, one-argument foreign
  factory support, caller-side adapter and MCP declaration observation with actual callback exercise, hidden
  substitution rejection at the caller boundary, descriptor and recursive freeze checks, opt-in controls, exact
  inputs for every read and preview, strict ask answers, fail-closed network refusal, no fabricated provider effect
  and malformed factory results.
- `node --test test/host/synthetic-fixture.test.ts`: the byte-checked packed entry (`dist/index.js` from an offline
  `npm pack`) loaded through the plugin's public setup and the contract's faithful public registration harness with a
  durable execution journal, over synthetic minimal PDFs in disposable workspaces and the documented strict
  `test/support/fake-darkline.mjs` boundary wrapped to record ordered spawn attempts and completed permission events.
  All six actions prove exact output paths and bytes, complete responses including warnings and verification fields,
  a full workspace tree delta with stable root metadata and no staging leftovers, complete structured refusals
  compared from every own error field before projection with only standard Error name, message and stack handled
  specially, malformed and wrong-alias refusals before and after the write, complete RPC registration tables and
  identity including undeclared methods, parent-side records of every attempted executable dispatch synchronously at
  `execFile` (including missing or wrong targets during disposal) so child startup cannot hide an earlier dispatch,
  temporal order of completed permission events before every spawn, fresh per-call ask decisions including an explicit
  allow rule, declined and approved commits, replay before and after disposal and reopening against the original
  approved snapshot, complete trace and both workspace snapshots after each disposal, and negative controls that
  inject faulty pre-capture errors and observations into the actual response, read, permission, refusal, registration,
  tree, bytes, root-mode, dispatch and approval-order validators.

The generic `runConformance` and `t1` worker still has no local CLI or filesystem effect transport, so it continues to
report the six `T1.replay-safe` warnings for these actions and this fixture cannot suppress them or turn them into
generic provider effects; full generic conformance for local file writes still needs shared host support. PDF declares
no accounts, aliases, events sources or cursors, so alias-routing and cursor checks are not applicable and sibling
isolation is shown with two disposable workspaces instead. The real-binary integration suite still requires
`DARKLINE_BIN`. These synthetic fixture tests do not qualify a release, call real Darkline, use a real user file,
service, provider, credential or model turn, or replace the pinned real-binary evidence.

The tests prove path confinement, subprocess hygiene, schema validation, grant verification, optional OCR handling,
effect-free previews, synthetic file changes and real OpenCode 2.6.7 host loading. They use synthetic files, a strict
fake `darkline` CLI whose command table mirrors the pinned upstream clap definitions, and disposable temporary stores.
The real-binary integration suite runs when `DARKLINE_BIN` names an executable pinned Darkline binary.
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
| `test/conformance/synthetic-fixture.test.ts` | public programmatic fixture identity and immutable reference validation, separate loaded factory trust, opt-in controls, exact positive inputs, strict ask answers, fail-closed network refusal and no fabricated provider effect |
| `test/host/synthetic-fixture.test.ts` | byte-checked packed entry through public setup and faithful registration over synthetic PDFs and the strict fake CLI boundary: all 6 actions with exact paths and bytes, full tree delta, ordered refusals and attempts, fresh ask decisions, restart replay, sibling isolation and negative controls |
| `test/integration/real-darkline.test.ts` | the pinned Darkline binary on a two-page synthetic PDF built from the upstream minimal PDF helper with one attached fillable field and an image-only scanned control: independent AcroForm field-to-value check with the original digest unchanged, redaction text and rendered target-region checks with the control page readable, and interruption after the Darkline runtime starts followed by durable journal reopening and replay of all six file actions with no duplicate or partial outputs |
| `test/host/bundle.test.ts` | the shipped `dist/index.js` itself: the pinned OCR model names are inlined, and `status` stays correct with the required pair, every model, and detection alone |
| `test/host/act.test.ts` | all 6 actions preview and commit end-to-end via `act()` and `register()`, effect-free redaction preview, refused commit, allowed redaction and form-fill file changes, plus allow-by-default `all`, `ask-changes`, and `read-only` rules, a refused commit, and refused missing, mis-signed and replayed grants |
| `test/host/entry.test.ts` | `Plugin.define` `setup()` wires grant verification and drives `pdf.redact` against fake `darkline` CLI |
| `test/host/host.test.ts` | exact host compatibility gate (`2.6.7`, empty `tested`, no option override) |
| `test/host/skills.test.ts` | `skills/pdf/SKILL.md` loads in the real OpenCode 2.6.7 host |
