# Testing

The tests prove path confinement, subprocess hygiene, schema validation, grant verification, and real OpenCode 2.5.1
host loading without network calls or credentials.

## Run them

```sh
npm ci --ignore-scripts
npm test
```

## What each test proves

| Suite | Proves |
|---|---|
| `test/unit/confine.test.ts` | workspace path confinement, `projectDirectory`, `.git` refusal, symlink/traversal rejection, and a dangling symlink refused for writes |
| `test/unit/runner.test.ts` | allowlisted commands and flags, `--` separation, scrubbed env, exit-code mapping, NDJSON parsing, `scan` refusal, and host-neutral binary and OCR model resolution |
| `test/unit/handlers.test.ts` | `status` diagnostics including the OCR model report, untrusted read handlers, all 6 preview-then-commit action pairs, overwrite notices, and that a redaction preview names every target |
| `test/unit/provider-parity.test.ts` | the exact upstream clap parity of every command: `search`/`find` placing the confined file first, `render -o`/`--sheet`, `text --format markdown`, `export --to`/`--images`, `form fill --no-scripts`, `redact --text`/`--pattern`/`--regex`/`--area`, `annotate add`/`link add`/`metadata set`, `resize --size`, `compress --quality`, `repair --check`, `split` templates, and `grep` exit status 1 as an empty result |
| `test/unit/manifest.test.ts` | manifest validity, 17 methods, 6 actions, titled inputs, and inner output schemas |
| `test/unit/notice.test.ts` | every package inlined into the bundle has its licence in `NOTICE` |
| `test/unit/lockfile.test.ts` | no installed `cross-spawn` below 7.1.0, and zero `git+ssh:` resolutions |
| `test/unit/telemetry.test.ts` | `register()` telemetry wiring on tools-only `status` calls |
| `test/unit/skills.test.ts` | `skills/pdf/SKILL.md` frontmatter parsing and registration |
| `test/unit/grants.test.ts` | Ed25519 grant key reading and single-use `jti` ledger |
| `test/unit/docs-drift.test.ts` | OpenCode version, contract pin, nav coverage, error table, and test suite list |
| `test/conformance/fixture.test.ts` | recorded `fixtures/conformance.json` status and all 6 actions replay cleanly |
| `test/host/bundle.test.ts` | the shipped `dist/index.js` itself: the pinned OCR models are inlined, so `status` reports them once installed, with the pair alone and with every model |
| `test/host/act.test.ts` | all 6 actions preview and commit end-to-end via `act()` and `register()`, plus `read-only` / `ask` rules, a refused `ask-changes` commit, and refused missing, mis-signed and replayed grants |
| `test/host/entry.test.ts` | `Plugin.define` `setup()` wires grant verification and drives `pdf.redact` against fake `darkline` CLI |
| `test/host/host.test.ts` | host compatibility gate (`>=2.4.5 <2.6.0`, tested on `2.5.1`, `allowUntestedHost`) |
| `test/host/skills.test.ts` | `skills/pdf/SKILL.md` loads in the real OpenCode 2.5.1 host |
