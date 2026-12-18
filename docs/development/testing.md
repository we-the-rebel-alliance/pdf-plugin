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
| `test/unit/confine.test.ts` | workspace path confinement, `projectDirectory`, `.git` refusal, and symlink/traversal rejection |
| `test/unit/runner.test.ts` | allowlisted subcommands, `--` separation, scrubbed env, exit-code mapping, NDJSON parsing, and `scan` refusal |
| `test/unit/handlers.test.ts` | `status` diagnostics, untrusted read handlers, and all 6 preview-then-commit action pairs |
| `test/unit/manifest.test.ts` | manifest validity, 17 methods, 6 actions, titled inputs, and inner output schemas |
| `test/unit/notice.test.ts` | every package inlined into the bundle has its licence in `NOTICE` |
| `test/unit/lockfile.test.ts` | no installed `cross-spawn` below 7.1.0, and zero `git+ssh:` resolutions |
| `test/unit/telemetry.test.ts` | `register()` telemetry wiring on tools-only `status` calls |
| `test/unit/skills.test.ts` | `skills/pdf/SKILL.md` frontmatter parsing and registration |
| `test/unit/grants.test.ts` | Ed25519 grant key reading and single-use `jti` ledger |
| `test/unit/docs-drift.test.ts` | OpenCode version, contract pin, nav coverage, error table, and test suite list |
| `test/conformance/fixture.test.ts` | recorded `fixtures/conformance.json` status and all 6 actions replay cleanly |
| `test/host/act.test.ts` | all 6 actions preview and commit end-to-end via `act()` and `register()`, plus `read-only` / `ask` rules |
| `test/host/entry.test.ts` | `Plugin.define` `setup()` wires grant verification and drives `pdf.redact` against fake `darkline` CLI |
| `test/host/host.test.ts` | host compatibility gate (`>=2.4.5 <2.6.0`, tested on `2.5.1`, `allowUntestedHost`) |
| `test/host/skills.test.ts` | `skills/pdf/SKILL.md` loads in the real OpenCode 2.5.1 host |
