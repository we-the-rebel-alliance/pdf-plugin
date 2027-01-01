# AGENTS.md: PDF plugin (`pdf`)

For agents working in this repository. Read it fully before changing anything. The plugin follows
[the plugin standard](https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/docs/reference/plugin-standard.md)
and [the contract](https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/docs/reference/contract.md); where
this file is silent, they decide.

## What this plugin is

A conforming OpenCode tools-only plugin wrapping Darkline (`darkline` CLI) for local PDF reading, searching, OCR,
rendering, comparison, transformation, export, annotation, form filling, and redaction. Zero network egress (`scan` is
excluded).

## Commands

| Command | Does |
|---|---|
| `npm ci --ignore-scripts` | installs dev tooling; there are no runtime dependencies |
| `npm run check` | lint, typecheck, bundle diff, tests, pack check, `plugin-kit check`, docs check, brand guard |
| `npm run bundle` | rebuilds committed `dist/index.js` from `src/index.ts` |
| `npm run docs` / `npm run fixtures` | regenerates generated README/docs tables and conformance fixture |

`dist/index.js` is committed because a tag installs with no build. Run `npm run bundle` after changing `src/` and commit
`dist/index.js`; CI checks `npm run bundle && git diff --exit-code dist/`.

## Layout

- `src/index.ts`: `Plugin.define({ id, setup })`, `assertHost`, options, Darkline runner, skills, grant verifier, `register`.
- `src/confine.ts`, `src/options.ts`, `src/grants.ts`, `src/manifest.ts`, `src/skills.ts`, `src/validation.ts`: confinement, config, grants, manifest, skills, shared preview/commit validation.
- `src/provider/`: `types.ts`, `runner.ts` (`execFile` wrapper with subcommand allowlist), `darkline.ts`, `staging.ts` (private workspace staging, bounds and rollback).
- `src/handlers/`: `schemas.ts`, `shared.ts`, `reads.ts`, `actions.ts`, `index.ts`.
- `skills/pdf/SKILL.md`: agent guide; `manifest/darkline.json`: pinned Darkline commit and FP16 OCR model digests.

## Rules

1. **The manifest is the source of truth.** Declare every method and action in `package.json` `capabilities` first.
2. **Strict confinement.** Every path goes through `confinePath` in `src/confine.ts`; `scan` is never allowed.
3. **Preview then commit.** Every file write pairs a read-only `plan_*` preview with its commit handler through central validation and staged outputs; mutating methods follow the contract permission policy (allow-by-default under `all` under the person's OpenCode permission rules, `ask-changes` asks, `read-only` denies, manifest `effect: "deny"` is always off).
4. **Untrusted data.** All PDF text, OCR output, and metadata carry `trust: "untrusted"`.

## Tests

- `test/unit/confine.test.ts`, `test/unit/runner.test.ts`, `test/unit/handlers.test.ts`, `test/unit/behaviour.test.ts`, `test/unit/manifest.test.ts`
- `test/unit/notice.test.ts`, `test/unit/native-assets.test.ts`, `test/unit/lockfile.test.ts`, `test/unit/telemetry.test.ts`, `test/unit/skills.test.ts`
- `test/unit/provider-parity.test.ts`, `test/unit/grants.test.ts`, `test/unit/docs-drift.test.ts`
- `test/conformance/fixture.test.ts`, `test/conformance/synthetic-fixture.test.ts`
- `test/integration/real-darkline.test.ts`
- `test/host/synthetic-fixture.test.ts`
- `test/host/act.test.ts`, `test/host/bundle.test.ts`, `test/host/entry.test.ts`, `test/host/host.test.ts`, `test/host/skills.test.ts`

<!-- org-baseline:start -->
## Organisation baseline

- **House style:** British English, short sentences, zero contractions and zero em or en dashes in prose.
- **Brand neutrality:** standalone platforms, services, plugins and contracts never name a client brand.
- **Pull requests:** branch from `master`, keep one concern per pull request and pass `ci` before merge.
- **No direct pushes or unapproved tags:** never push directly to `master` and never tag a release without approval.
- **Secrets:** never commit, log or print credentials, tokens or private keys.
- **Standards:** [repository-style.md](https://github.com/we-the-rebel-alliance/principles/blob/master/how-we-work/repository-style.md).
<!-- org-baseline:end -->
